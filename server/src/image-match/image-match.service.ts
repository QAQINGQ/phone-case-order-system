import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import sharp from 'sharp';
import { createHash, randomUUID } from 'crypto';
import { createReadStream } from 'fs';
import { promises as fs } from 'fs';
import * as path from 'path';
import { execFile } from 'child_process';
import { promisify } from 'util';
import { ImageConfig, ImageConfigDocument, ImageIndex, ImageIndexDocument } from './image-match.schemas';
import { EmbeddingService, cosineSimilarity } from './embedding.service';
import { Order, OrderDocument } from '../orders/schemas/order.schema';

const CFG_KEY = 'main';
const FEATURE_VERSION = 3;
const IMAGE_EXT = new Set(['.jpg', '.jpeg', '.png', '.webp', '.gif', '.bmp']);
const DEFAULT_AUTO_THRESHOLD = 0.84;
const DEFAULT_REVIEW_THRESHOLD = 0.45;
const execFileAsync = promisify(execFile);
// 当用户选择的图库为只读目录时，人工补图保存在服务自身可写目录，并以虚拟相对路径纳入同一图库。
const ORDER_UPLOAD_PREFIX = '__order_uploads__/';
/** 无 embedding（模型未就绪/加载失败）时回退旧特征，融合权重见 rankCandidate */

/** 平均哈希：64 个 8bit 灰度值 → 取平均 → 每位 = 灰度 > 平均 ? 1 : 0，拼成 16 进制字符串 */
export function grayToHash(gray: number[]): string {
  if (!Array.isArray(gray) || gray.length !== 64) {
    throw new BadRequestException('gray 必须是 64 个数值');
  }
  return grayToAverageHash(gray);
}

function grayToAverageHash(gray: number[]): string {
  const avg = gray.reduce((a, b) => a + b, 0) / gray.length;
  let hex = '';
  for (let i = 0; i < gray.length; i += 4) {
    const bits = gray.slice(i, i + 4).map((v) => (v >= avg ? '1' : '0')).join('').padEnd(4, '0');
    hex += parseInt(bits, 2).toString(16);
  }
  return hex;
}

/** 汉明距离（两个 16 进制 hash 的位差数） */
export function hamming(a = '', b = ''): number {
  let d = 0;
  for (let i = 0; i < a.length && i < b.length; i++) {
    const x = parseInt(a[i], 16) ^ parseInt(b[i], 16);
    d += (x & 1) + ((x >> 1) & 1) + ((x >> 2) & 1) + ((x >> 3) & 1);
  }
  return d + Math.abs(a.length - b.length) * 4;
}

async function imageBufferFromUrl(url: string): Promise<Buffer> {
  const resp = await fetch(url, {
    headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' },
    redirect: 'follow',
  });
  if (!resp.ok) throw new BadRequestException(`图片拉取失败：${resp.status}`);
  return Buffer.from(await resp.arrayBuffer());
}

/** 把远程图片(URL)下载并转成 64 个灰度值，供旧哈希比对 */
export async function grayFromUrl(url: string): Promise<number[]> {
  const buf = await imageBufferFromUrl(url);
  const { data, info } = await sharp(buf, { failOn: 'none' })
    .rotate()
    .flatten({ background: '#fff' })
    .resize(8, 8, { fit: 'fill' })
    .greyscale()
    .raw()
    .toBuffer({ resolveWithObject: true });
  if (info.channels !== 1) throw new BadRequestException('图片灰度转换失败');
  return Array.from(data);
}

export interface MatchCandidate {
  relPath: string;
  fileName: string;
  distance: number;
  similarity: number; // 1 - distance/64
}

interface ImageFeatures {
  hash: string;
  hash16: string;
  dHash: string;
  gray16: number[];
  color16: number[];
  embedding?: number[] | null;
  width: number;
  height: number;
}

interface RankedCandidate {
  relPath: string;
  fileName: string;
  score: number;
  visualScore: number;
  hashScore: number;
  dHashScore: number;
  colorScore: number;
  textScore: number;
  embeddingScore: number | null;
  distance: number;
  width?: number;
  height?: number;
  reason: string;
}

interface IndexJob {
  running: boolean;
  cancelled: boolean;
  phase: string;
  total: number;
  done: number;
  indexed: number;
  skipped: number;
  failed: number;
  current: string;
  startedAt: string;
  finishedAt?: string;
  error?: string;
}

async function normalizedImageBuffer(buffer: Buffer): Promise<Buffer> {
  const base = sharp(buffer, { failOn: 'none' })
    .rotate()
    .flatten({ background: '#fff' })
    .toColourspace('srgb');
  try {
    return await base
      .clone()
      .trim({ background: '#fff', threshold: 10 })
      .resize(256, 256, { fit: 'contain', background: '#fff' })
      .removeAlpha()
      .png()
      .toBuffer();
  } catch {
    return await base
      .clone()
      .resize(256, 256, { fit: 'contain', background: '#fff' })
      .removeAlpha()
      .png()
      .toBuffer();
  }
}

function buildDHash(gray9x8: number[]): string {
  let hex = '';
  const bits: string[] = [];
  for (let y = 0; y < 8; y++) {
    for (let x = 0; x < 8; x++) {
      bits.push(gray9x8[y * 9 + x] > gray9x8[y * 9 + x + 1] ? '1' : '0');
    }
  }
  for (let i = 0; i < bits.length; i += 4) {
    hex += parseInt(bits.slice(i, i + 4).join(''), 2).toString(16);
  }
  return hex;
}

async function imageFeaturesFromBuffer(buffer: Buffer): Promise<ImageFeatures> {
  const meta: any = await sharp(buffer, { failOn: 'none' }).metadata().catch(() => ({}));
  const normalized = await normalizedImageBuffer(buffer);
  const base = sharp(normalized, { failOn: 'none' });

  const gray8 = Array.from(
    await base.clone().resize(8, 8, { fit: 'fill' }).greyscale().raw().toBuffer(),
  );
  const gray16 = Array.from(
    await base.clone().resize(16, 16, { fit: 'fill' }).greyscale().raw().toBuffer(),
  );
  const gray9x8 = Array.from(
    await base.clone().resize(9, 8, { fit: 'fill' }).greyscale().raw().toBuffer(),
  );
  const color16 = Array.from(
    await base
      .clone()
      .resize(4, 4, { fit: 'fill' })
      .toColourspace('srgb')
      .removeAlpha()
      .raw()
      .toBuffer(),
  );

  return {
    hash: grayToAverageHash(gray8),
    hash16: grayToAverageHash(gray16),
    dHash: buildDHash(gray9x8),
    gray16,
    color16,
    width: meta.width || 0,
    height: meta.height || 0,
  };
}

function vectorSimilarity(a: number[] = [], b: number[] = []): number {
  const n = Math.min(a.length, b.length);
  if (!n) return 0;
  let diff = 0;
  for (let i = 0; i < n; i++) diff += Math.abs(Number(a[i]) - Number(b[i]));
  return clamp01(1 - diff / (n * 255));
}

function clamp01(value: number): number {
  return Math.max(0, Math.min(1, value));
}

function roundScore(value: number): number {
  return Math.round(clamp01(value) * 10000) / 10000;
}

function normalizeText(value: unknown): string {
  return String(value || '').trim().toLowerCase();
}

function textTokens(value: string): string[] {
  return [...new Set((value.match(/[a-z0-9\u4e00-\u9fff]+/gi) || []).map((x) => x.toLowerCase()).filter((x) => x.length >= 2))];
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function candidatePrefilterTokens(order?: any): string[] {
  if (!order) return [];
  const item = order.items?.[0] || {};
  const strongWhole = [item.skuCode, item.itemId].map(normalizeText).filter((x) => x.length >= 4);
  const strongParts = textTokens(normalizeText(item.skuCode))
    .filter((x) => x.length >= 4)
    .filter((x) => !/^\d{1,6}$/.test(x))
    .filter((x) => !/^(iphone|samsung|galaxy|phone|case|cover|clear|black|white|pro|max|plus)$/i.test(x));
  return [...new Set([...strongWhole, ...strongParts])].slice(0, 10);
}

function textScoreFor(row: any, order?: any): number {
  if (!order) return 0;
  const item = order.items?.[0] || {};
  const target = normalizeText(`${row.relPath || ''} ${row.fileName || ''}`);
  const skuCode = normalizeText(item.skuCode);
  if (skuCode && target.includes(skuCode)) return 1;

  const skuTokens = textTokens(skuCode)
    .filter((token) => token.length >= 4)
    .filter((token) => !/^\d{1,6}$/.test(token));
  const skuHits = skuTokens.filter((token) => target.includes(token)).length;
  if (skuHits >= 2) return 0.9;
  if (skuHits === 1) return 0.68;

  const hints = [
    item.skuCode,
    item.sku,
    item.title,
    item.itemId,
    order.orderNo,
  ].map(normalizeText).filter(Boolean);
  const hintTokens = textTokens(hints.join(' ')).filter((token) => token.length >= 3);
  if (!hintTokens.length) return 0;
  const hits = hintTokens.filter((token) => target.includes(token)).length;
  return clamp01((hits / Math.min(8, hintTokens.length)) * 0.75);
}

function candidateReason(score: RankedCandidate): string {
  const parts: string[] = [];
  if (score.textScore >= 0.9) parts.push('SKU/文件名命中');
  else if (score.textScore >= 0.65) parts.push('SKU/文件名部分命中');
  if (score.embeddingScore != null && score.embeddingScore >= 0.72) parts.push('CLIP 语义接近');
  if (score.visualScore >= 0.65) parts.push('视觉特征接近');
  if (score.hashScore >= 0.65) parts.push('结构哈希接近');
  if (score.colorScore >= 0.72) parts.push('颜色接近');
  return parts.join('，') || '综合相似';
}

function contentTypeFor(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  if (ext === '.png') return 'image/png';
  if (ext === '.webp') return 'image/webp';
  if (ext === '.gif') return 'image/gif';
  if (ext === '.bmp') return 'image/bmp';
  return 'image/jpeg';
}

function safeGalleryId(rootPath: string): string {
  return `local-${createHash('sha1').update(rootPath).digest('hex').slice(0, 12)}`;
}

@Injectable()
export class ImageMatchService {
  private readonly logger = new Logger(ImageMatchService.name);
  private indexJob: IndexJob | null = null;

  constructor(
    @InjectModel(ImageIndex.name) private readonly indexModel: Model<ImageIndexDocument>,
    @InjectModel(ImageConfig.name) private readonly cfgModel: Model<ImageConfigDocument>,
    @InjectModel(Order.name) private readonly orderModel: Model<OrderDocument>,
    private readonly embeddingService: EmbeddingService,
  ) {}

  // ---------- 配置 ----------

  async getConfig() {
    const doc = await this.cfgModel.findOne({ key: CFG_KEY }).lean();
    const galleryId = doc?.galleryId || '';
    return {
      galleryId,
      galleryName: doc?.galleryName || '',
      rootPath: doc?.rootPath || '',
      indexMode: doc?.indexMode || 'browser',
      maxDistance: doc?.maxDistance ?? 10,
      autoThreshold: doc?.autoThreshold ?? DEFAULT_AUTO_THRESHOLD,
      reviewThreshold: doc?.reviewThreshold ?? DEFAULT_REVIEW_THRESHOLD,
      indexed: galleryId ? await this.indexModel.countDocuments({ galleryId }) : await this.indexModel.countDocuments(),
    };
  }

  async saveConfig(body: {
    galleryId?: string;
    galleryName?: string;
    rootPath?: string;
    indexMode?: string;
    maxDistance?: number;
    autoThreshold?: number;
    reviewThreshold?: number;
  }) {
    const $set: Record<string, any> = {};
    for (const key of ['galleryId', 'galleryName', 'rootPath', 'indexMode'] as const) {
      if (body[key] !== undefined) $set[key] = String(body[key] || '');
    }
    if (body.maxDistance !== undefined) $set.maxDistance = Math.max(1, Math.min(64, Number(body.maxDistance) || 10));
    if (body.autoThreshold !== undefined) $set.autoThreshold = clamp01(Number(body.autoThreshold) || DEFAULT_AUTO_THRESHOLD);
    if (body.reviewThreshold !== undefined) $set.reviewThreshold = clamp01(Number(body.reviewThreshold) || DEFAULT_REVIEW_THRESHOLD);

    await this.cfgModel.findOneAndUpdate(
      { key: CFG_KEY },
      { $set: { key: CFG_KEY, ...$set } },
      { new: true, upsert: true },
    );
    return this.getConfig();
  }

  async configureLocalGallery(body: { rootPath?: string; galleryName?: string; autoThreshold?: number; reviewThreshold?: number }) {
    const rootPath = path.resolve(String(body.rootPath || '').trim());
    if (!rootPath) throw new BadRequestException('缺少图库路径');
    const stat = await fs.stat(rootPath).catch(() => null);
    if (!stat?.isDirectory()) throw new BadRequestException('图库路径不存在或不是文件夹');

    const galleryId = safeGalleryId(rootPath);
    return this.saveConfig({
      galleryId,
      galleryName: body.galleryName || path.basename(rootPath),
      rootPath,
      indexMode: 'local',
      autoThreshold: body.autoThreshold,
      reviewThreshold: body.reviewThreshold,
    });
  }

  /** 在运行本地后端的 Windows 电脑上打开原生文件夹选择器。 */
  async pickLocalFolder(initialPath?: string) {
    if (process.platform !== 'win32') {
      throw new BadRequestException('文件夹选择器仅支持 Windows 本地部署环境');
    }
    const script = [
      'Add-Type -AssemblyName System.Windows.Forms',
      '$dialog = New-Object System.Windows.Forms.FolderBrowserDialog',
      '$dialog.Description = "选择本地图片图库文件夹"',
      initialPath ? `$dialog.SelectedPath = '${String(initialPath).replace(/'/g, "''")}'` : '',
      'if ($dialog.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) { Write-Output $dialog.SelectedPath }',
    ].filter(Boolean).join('; ');
    try {
      const { stdout } = await execFileAsync(
        'powershell.exe',
        ['-NoProfile', '-STA', '-Command', script],
        { timeout: 5 * 60_000, windowsHide: false },
      );
      const rootPath = String(stdout || '').trim();
      return { cancelled: !rootPath, rootPath };
    } catch (error: any) {
      throw new BadRequestException(`打开文件夹选择器失败：${error?.message || '未知错误'}`);
    }
  }

  /**
   * 将人工上传的图片保存到当前本地图根目录的“订单上传”子目录，
   * 写入同一套索引并直接确认给当前订单。
   */
  async uploadAndConfirm(orderId: string, file: any) {
    if (!file?.buffer || !file?.originalname) throw new BadRequestException('请选择需要上传的图片');
    if (Number(file.size || 0) > 15 * 1024 * 1024) throw new BadRequestException('图片不能超过 15MB');

    const cfg = await this.getConfig();
    if (cfg.indexMode !== 'local' || !cfg.rootPath || !cfg.galleryId) {
      throw new BadRequestException('请先选择并配置本地图库文件夹');
    }
    const sourceExt = path.extname(String(file.originalname)).toLowerCase();
    const mimeExt: Record<string, string> = {
      'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp', 'image/gif': '.gif', 'image/bmp': '.bmp',
    };
    const ext = IMAGE_EXT.has(sourceExt) ? sourceExt : mimeExt[String(file.mimetype || '').toLowerCase()];
    if (!ext || !IMAGE_EXT.has(ext)) throw new BadRequestException('仅支持 JPG、PNG、WEBP、GIF、BMP 图片');

    const root = path.resolve(cfg.rootPath);
    const originalBase = path.basename(String(file.originalname), sourceExt)
      .replace(/[^a-zA-Z0-9_\-\u4e00-\u9fff.]+/g, '_')
      .slice(0, 80) || '订单图片';
    const fileName = `${originalBase}-${Date.now()}-${randomUUID().slice(0, 8)}${ext}`;
    let absPath = path.join(root, '订单上传', fileName);
    let relPath = path.relative(root, absPath).replace(/\\/g, '/');
    let storedInFallback = false;
    let storedInGalleryRoot = false;

    try {
      // 优先与用户图库保存在一起，便于用户在资源管理器内直接查看。
      await fs.mkdir(path.dirname(absPath), { recursive: true });
      await fs.writeFile(absPath, file.buffer);
    } catch (error: any) {
      // 某些图库（如受保护盘符、同步盘或只读共享目录）允许索引读取但禁止创建文件。
      // 此时回退到应用自己的可写目录，仍写入当前图库的索引并可正常预览、匹配。
      if (!['EPERM', 'EACCES', 'EROFS'].includes(String(error?.code || ''))) {
        throw new BadRequestException(`图片写入失败：${error?.message || '无法创建上传目录'}`);
      }
      // 用户要求不创建子目录时，先直接尝试写入图库根目录。
      absPath = path.join(root, fileName);
      relPath = fileName;
      try {
        await fs.writeFile(absPath, file.buffer);
        storedInGalleryRoot = true;
        this.logger.warn(`图库不允许创建子目录，订单上传图片已直接保存至图库根目录：${absPath}`);
      } catch (rootWriteError: any) {
        // 若根目录也没有写权限，再兜底到应用自己的可写目录，保证上传功能不中断。
        storedInFallback = true;
        absPath = path.join(process.cwd(), '.data', 'order-uploads', cfg.galleryId, fileName);
        relPath = `${ORDER_UPLOAD_PREFIX}${cfg.galleryId}/${fileName}`;
        try {
          await fs.mkdir(path.dirname(absPath), { recursive: true });
          await fs.writeFile(absPath, file.buffer);
        } catch (fallbackError: any) {
          throw new BadRequestException(`图库根目录不可写，应用上传目录也不可写：${fallbackError?.message || rootWriteError?.message || '无法保存图片'}`);
        }
        this.logger.warn(`图库根目录不可写，订单上传图片已保存至应用目录：${absPath}`);
      }
    }

    try {
      const stat = await fs.stat(absPath);
      const features = await imageFeaturesFromBuffer(file.buffer);
      const embedding = await this.embeddingService.imageEmbedding(file.buffer);
      await this.indexModel.updateOne(
        { galleryId: cfg.galleryId, relPath },
        {
          $set: {
            fileName,
            absPath,
            hash: features.hash,
            hash16: features.hash16,
            dHash: features.dHash,
            gray16: features.gray16,
            color16: features.color16,
            embedding: embedding || [],
            width: features.width,
            height: features.height,
            size: stat.size,
            mtimeMs: stat.mtimeMs,
            featureVersion: FEATURE_VERSION,
          },
        },
        { upsert: true },
      );
      await this.confirmCandidate(orderId, relPath);
      return { ok: true, orderId, relPath, fileName, storedInFallback, storedInGalleryRoot };
    } catch (error: any) {
      await fs.unlink(absPath).catch(() => undefined);
      // 上传失败时给前端可操作的原因，同时把完整堆栈保留在后端控制台。
      this.logger.error(`订单图片上传处理失败：${error?.message || error}`, error?.stack);
      if (error instanceof BadRequestException || error instanceof NotFoundException) throw error;
      throw new BadRequestException(`图片处理失败：${error?.message || '无法写入图库或生成图片特征'}`);
    }
  }

  // ---------- 旧浏览器句柄索引 ----------

  /**
   * 批量上报索引：前端遍历图库后把每张图的 64 灰度值发来。
   * galleryId 变化时先清掉旧的（覆盖式重建）。保留为兼容模式。
   */
  async ingest(galleryId: string, files: { relPath: string; fileName: string; gray: number[]; size: number; mtimeMs: number }[]) {
    if (!galleryId) throw new BadRequestException('缺少 galleryId');
    if (!Array.isArray(files)) throw new BadRequestException('files 必须是数组');

    const prev = await this.indexModel.distinct('galleryId');
    if (prev.length && !prev.includes(galleryId)) {
      await this.indexModel.deleteMany({});
    }

    let upserted = 0;
    const batchSize = 500;
    for (let i = 0; i < files.length; i += batchSize) {
      const chunk = files.slice(i, i + batchSize);
      await this.indexModel.bulkWrite(
        chunk.map((f) => ({
          updateOne: {
            filter: { galleryId, relPath: f.relPath },
            update: {
              $set: {
                fileName: f.fileName,
                hash: grayToHash(f.gray),
                size: f.size,
                mtimeMs: f.mtimeMs,
                featureVersion: 1,
              },
            },
            upsert: true,
          },
        })),
        { ordered: false },
      );
      upserted += chunk.length;
    }
    return { galleryId, upserted, total: await this.indexModel.countDocuments({ galleryId }) };
  }

  // ---------- 本地路径索引 ----------

  async startLocalIndex() {
    if (this.indexJob?.running) return this.indexJob;
    const cfg = await this.getConfig();
    if (cfg.indexMode !== 'local' || !cfg.rootPath || !cfg.galleryId) {
      throw new BadRequestException('请先配置本地图库路径');
    }
    this.indexJob = {
      running: true,
      cancelled: false,
      phase: '准备扫描',
      total: 0,
      done: 0,
      indexed: 0,
      skipped: 0,
      failed: 0,
      current: '',
      startedAt: new Date().toISOString(),
    };
    void this.runLocalIndex(cfg).catch((err) => {
      if (this.indexJob) {
        this.indexJob.running = false;
        this.indexJob.phase = '失败';
        this.indexJob.error = err?.message || String(err);
        this.indexJob.finishedAt = new Date().toISOString();
      }
      this.logger.error(err);
    });
    return this.indexJob;
  }

  async cancelLocalIndex() {
    if (this.indexJob?.running) {
      this.indexJob.cancelled = true;
      this.indexJob.phase = '正在取消';
    }
    return this.indexJob || { running: false };
  }

  async indexProgress() {
    const cfg = await this.getConfig();
    return {
      ...(this.indexJob || {
        running: false,
        phase: '空闲',
        total: 0,
        done: 0,
        indexed: 0,
        skipped: 0,
        failed: 0,
        current: '',
      }),
      indexedTotal: cfg.indexed,
    };
  }

  private async runLocalIndex(cfg: any) {
    const job = this.indexJob!;
    job.phase = '遍历图库';
    const files = await this.walkLocalImages(cfg.rootPath);
    job.total = files.length;

    const existingRows = await this.indexModel
      .find({ galleryId: cfg.galleryId })
      .select('relPath size mtimeMs featureVersion')
      .lean()
      .exec();
    const existing = new Map(existingRows.map((row: any) => [row.relPath, row]));

    job.phase = '提取图片特征';
    for (const file of files) {
      if (job.cancelled) break;
      job.current = file.relPath;
      try {
        const prev: any = existing.get(file.relPath);
        if (prev && prev.size === file.size && prev.mtimeMs === file.mtimeMs && prev.featureVersion === FEATURE_VERSION) {
          job.skipped++;
          job.done++;
          continue;
        }

        const buffer = await fs.readFile(file.absPath);
        const features = await imageFeaturesFromBuffer(buffer);
        // CLIP 语义向量（模型未就绪时返回 null，存空数组不阻塞索引）
        const embedding = await this.embeddingService.imageEmbedding(buffer);
        await this.indexModel.updateOne(
          { galleryId: cfg.galleryId, relPath: file.relPath },
          {
            $set: {
              fileName: path.basename(file.relPath),
              absPath: file.absPath,
              hash: features.hash,
              hash16: features.hash16,
              dHash: features.dHash,
              gray16: features.gray16,
              color16: features.color16,
              embedding: embedding || [],
              width: features.width,
              height: features.height,
              size: file.size,
              mtimeMs: file.mtimeMs,
              featureVersion: FEATURE_VERSION,
            },
          },
          { upsert: true },
        );
        job.indexed++;
      } catch (err) {
        job.failed++;
        this.logger.warn(`索引失败：${file.relPath} ${err?.message || err}`);
      } finally {
        job.done++;
      }
    }

    job.running = false;
    job.phase = job.cancelled ? '已取消' : '完成';
    job.finishedAt = new Date().toISOString();
  }

  private async walkLocalImages(rootPath: string) {
    const out: { absPath: string; relPath: string; size: number; mtimeMs: number }[] = [];
    const walk = async (dir: string) => {
      const entries = await fs.readdir(dir, { withFileTypes: true });
      for (const entry of entries) {
        if (this.indexJob?.cancelled) break;
        const absPath = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          await walk(absPath);
        } else if (entry.isFile() && IMAGE_EXT.has(path.extname(entry.name).toLowerCase())) {
          const stat = await fs.stat(absPath);
          out.push({
            absPath,
            relPath: path.relative(rootPath, absPath).replace(/\\/g, '/'),
            size: stat.size,
            mtimeMs: stat.mtimeMs,
          });
        }
      }
    };
    await walk(rootPath);
    return out;
  }

  async clearIndex() {
    const cfg = await this.getConfig();
    const filter = cfg.galleryId ? { galleryId: cfg.galleryId } : {};
    const res = await this.indexModel.deleteMany(filter);
    return { deleted: res.deletedCount };
  }

  async stats() {
    const cfg = await this.getConfig();
    const filter = cfg.galleryId ? { galleryId: cfg.galleryId } : {};
    const [total, galleryId] = await Promise.all([
      this.indexModel.countDocuments(filter),
      this.indexModel.distinct('galleryId', filter),
    ]);
    const sizeAgg = await this.indexModel.aggregate<{ totalSize: number }>([
      { $match: filter },
      { $group: { _id: null, totalSize: { $sum: '$size' } } },
    ]);
    return {
      total,
      galleryId: galleryId[0] || '',
      totalSize: sizeAgg[0]?.totalSize || 0,
    };
  }

  // ---------- 匹配 ----------

  /** 浏览器兼容扫描仅有平均哈希特征，也应保留多个候选，避免相同图片被“第一条”吞掉。 */
  private async matchHashCandidates(hash: string, maxDistance: number, limit = 5): Promise<MatchCandidate[]> {
    const cfg = await this.getConfig();
    const rows = await this.indexModel
      .find(cfg.galleryId ? { galleryId: cfg.galleryId } : {})
      .select('relPath fileName hash')
      .lean()
      .exec();
    const candidates: MatchCandidate[] = [];
    for (const r of rows) {
      const d = hamming(hash, r.hash);
      if (d <= maxDistance) candidates.push({ relPath: r.relPath, fileName: r.fileName, distance: d, similarity: 1 - d / 64 });
    }
    return candidates.sort((a, b) => a.distance - b.distance || a.relPath.localeCompare(b.relPath)).slice(0, limit);
  }

  private async matchHash(hash: string, maxDistance: number): Promise<MatchCandidate | null> {
    return (await this.matchHashCandidates(hash, maxDistance, 1))[0] || null;
  }

  private rankCandidate(query: ImageFeatures, row: any, order?: any): RankedCandidate {
    const distance = hamming(query.hash, row.hash || '');
    const hash64Score = 1 - distance / 64;
    const hash16Score = row.hash16 ? 1 - hamming(query.hash16, row.hash16) / 256 : hash64Score;
    const dHashScore = row.dHash ? 1 - hamming(query.dHash, row.dHash) / 64 : hash64Score;
    const grayScore = vectorSimilarity(query.gray16, row.gray16 || []);
    const colorScore = vectorSimilarity(query.color16, row.color16 || []);
    const hashScore = clamp01(hash16Score * 0.65 + hash64Score * 0.35);
    // CLIP 语义相似度：模型未就绪/无向量时为 null，走旧特征
    const embeddingScore =
      query.embedding && row.embedding && row.embedding.length
        ? clamp01((cosineSimilarity(query.embedding, row.embedding) + 1) / 2)
        : null;
    const legacyVisual = grayScore * 0.36 + hashScore * 0.26 + dHashScore * 0.20 + colorScore * 0.18;
    const visualScore =
      embeddingScore != null
        ? clamp01(embeddingScore * 0.8 + legacyVisual * 0.2)
        : clamp01(legacyVisual);
    const textScore = textScoreFor(row, order);
    let score =
      embeddingScore != null
        ? clamp01(visualScore * 0.88 + textScore * 0.12)
        : clamp01(visualScore * 0.72 + textScore * 0.28);
    if (textScore >= 0.9) score = Math.max(score, clamp01(0.78 + visualScore * 0.18));
    else if (textScore >= 0.65) score = Math.max(score, clamp01(0.68 + visualScore * 0.16));
    const ranked: RankedCandidate = {
      relPath: row.relPath,
      fileName: row.fileName,
      score: roundScore(score),
      visualScore: roundScore(visualScore),
      hashScore: roundScore(hashScore),
      dHashScore: roundScore(dHashScore),
      colorScore: roundScore(colorScore),
      textScore: roundScore(textScore),
      embeddingScore: embeddingScore != null ? roundScore(embeddingScore) : null,
      distance,
      width: row.width,
      height: row.height,
      reason: '',
    };
    ranked.reason = candidateReason(ranked);
    return ranked;
  }

  private async matchLocalFeatures(query: ImageFeatures, cfg: any, order?: any, topK = 5) {
    // embedding 语义模式：跳过 SKU 文本预过滤，全库余弦扫描，避免真匹配被 token 排除
    const rows = await this.loadCandidateRows(cfg, order, !!query.embedding);
    if (!rows.length) return [];

    return rows
      .map((row) => this.rankCandidate(query, row, order))
      .sort((a, b) => b.score - a.score)
      .slice(0, topK);
  }

  private async loadCandidateRows(cfg: any, order?: any, preferFullScan = false) {
    const projection = 'relPath fileName hash hash16 dHash gray16 color16 embedding width height';
    const tokens = candidatePrefilterTokens(order);
    if (!preferFullScan && tokens.length) {
      const or = tokens.flatMap((token) => {
        const re = new RegExp(escapeRegExp(token), 'i');
        return [{ relPath: re }, { fileName: re }];
      });
      const scoped = await this.indexModel
        .find({ galleryId: cfg.galleryId, $or: or })
        .select(projection)
        .limit(500)
        .lean()
        .exec();
      if (scoped.length) return scoped;
    }
    return this.indexModel
      .find({ galleryId: cfg.galleryId })
      .select(projection)
      .lean()
      .exec();
  }

  /** 根据图片 URL 匹配本地图库 */
  async matchUrl(url: string) {
    if (!url) throw new BadRequestException('缺少图片 url');
    const cfg = await this.getConfig();
    if (cfg.indexMode === 'local') {
      const buffer = await imageBufferFromUrl(url);
      const query = await imageFeaturesFromBuffer(buffer);
      query.embedding = await this.embeddingService.imageEmbedding(buffer);
      const candidates = await this.matchLocalFeatures(query, cfg, null, 5);
      const top = candidates[0] || null;
      return { matched: !!top && top.score >= cfg.autoThreshold, review: !!top, candidate: top, candidates, maxDistance: cfg.maxDistance };
    }

    const hash = grayToHash(await grayFromUrl(url));
    const candidates = await this.matchHashCandidates(hash, cfg.maxDistance);
    const hit = candidates[0] || null;
    return { hash, matched: !!hit, candidate: hit, candidates, maxDistance: cfg.maxDistance };
  }

  /** 根据订单 id 匹配并保存结果到订单 */
  async matchOrder(orderId: string, itemId?: string) {
    const order = await this.orderModel.findById(orderId);
    if (!order) throw new NotFoundException('订单不存在');
    const item = itemId
      ? (order.items || []).find((row: any) => String(row?.itemId || '') === itemId)
      : order.items?.[0];
    if (itemId && !item) throw new NotFoundException('子单不存在或已更新，请刷新订单后重试');
    const url = item?.image || null;
    if (!url) {
      await this.updateOrderMatch(orderId, { matchStatus: 'no_image', matchedAt: new Date() }, itemId);
      return { orderId, itemId, matched: false, reason: 'no_image' };
    }
    const cfg = await this.getConfig();

    if (cfg.indexMode === 'local') {
      const buffer = await imageBufferFromUrl(url);
      const query = await imageFeaturesFromBuffer(buffer);
      query.embedding = await this.embeddingService.imageEmbedding(buffer);
      const candidates = await this.matchLocalFeatures(query, cfg, order, 5);
      const top = candidates[0] || null;
      const gap = top && candidates[1] ? top.score - candidates[1].score : top?.score || 0;
      const autoReady =
        !!top &&
        top.score >= cfg.autoThreshold &&
        gap >= 0.05 &&
        (top.textScore >= 0.9 || top.visualScore >= 0.68);
      const status =
        autoReady
          ? 'matched'
          : top
            ? 'review'
            : 'pending';

      await this.updateOrderMatch(orderId, {
        matchHash: query.hash,
        matchStatus: status,
        // 待确认候选只能保存在 matchCandidates，不能抢先写入正式匹配图；
        // 否则后续编码会把候选第一名误当作人工确认结果。
        matchImage: status === 'matched' ? top?.relPath || null : null,
        matchSimilarity: top?.score || null,
        matchCandidates: candidates,
        matchConfidenceGap: roundScore(gap),
        matchSource: query.embedding ? 'local_clip_multi_feature' : 'local_multi_feature',
        matchConfirmed: status === 'matched',
        matchedAt: new Date(),
      }, itemId);
      return {
        orderId,
        itemId,
        matched: status === 'matched',
        review: status === 'review',
        status,
        candidate: top,
        candidates,
        score: top?.score || null,
        gap: roundScore(gap),
      };
    }

    const hash = grayToHash(await grayFromUrl(url));
    const candidates = await this.matchHashCandidates(hash, cfg.maxDistance);
    const hit = candidates[0] || null;
    // 同一哈希下有多张图片时必须交给用户选择，不能悄悄把第一张写成已确认。
    const status = hit && candidates.length === 1 ? 'matched' : hit ? 'review' : 'pending';
    await this.updateOrderMatch(orderId, {
      matchHash: hash,
      matchStatus: status,
      matchImage: status === 'matched' ? hit?.relPath || null : null,
      matchSimilarity: hit ? hit.similarity : null,
      matchCandidates: candidates,
      matchSource: 'legacy_ahash',
      matchConfirmed: status === 'matched',
      matchedAt: new Date(),
    }, itemId);
    return {
      orderId,
      itemId,
      matched: status === 'matched',
      review: status === 'review',
      status,
      candidate: hit,
      candidates,
      score: hit?.similarity ?? null,
      hash,
      maxDistance: cfg.maxDistance,
    };
  }

  /**
   * 页面级批量检索。图片下载、特征提取和 CLIP 推理都较重，限制为两个并发任务，
   * 避免一次导入大量订单时把本地内存或模型进程压满。
   */
  async matchOrders(orderIds: string[]) {
    const ids = [...new Set((Array.isArray(orderIds) ? orderIds : [])
      .map((id) => String(id || '').trim())
      .filter(Boolean))].slice(0, 100);
    if (!ids.length) throw new BadRequestException('请至少传入一条订单');

    const orders = await this.orderModel.find({ _id: { $in: ids } }, { _id: 1, items: 1 }).lean();
    const taskGroups = orders.map((order: any) => {
      const items = Array.isArray(order.items) && order.items.length ? order.items : [{}];
      return {
        orderId: String(order._id),
        itemIds: items.map((item: any) => String(item?.itemId || '').trim() || undefined),
      };
    });
    const results: any[] = [];
    let cursor = 0;
    const worker = async () => {
      while (true) {
        const index = cursor++;
        if (index >= taskGroups.length) return;
        const { orderId, itemIds } = taskGroups[index];
        // 同一主单的子单必须串行写入，避免并发覆盖 items 数组中的相邻匹配结果。
        for (const itemId of itemIds) {
          try {
            results.push(await this.matchOrder(orderId, itemId));
          } catch (error: any) {
            results.push({
              orderId,
              itemId,
              matched: false,
              review: false,
              status: 'failed',
              error: error?.message || '图片匹配失败',
            });
          }
        }
      }
    };
    await Promise.all(Array.from({ length: Math.min(2, taskGroups.length) }, () => worker()));

    return {
      total: results.length,
      matched: results.filter((item) => item?.matched).length,
      review: results.filter((item) => item?.review).length,
      failed: results.filter((item) => item?.status === 'failed').length,
      results,
    };
  }

  async candidates(orderId: string, itemId?: string) {
    const order = await this.orderModel.findById(orderId).lean();
    if (!order) throw new NotFoundException('订单不存在');
    const item = itemId ? (order.items || []).find((row: any) => String(row?.itemId || '') === itemId) : null;
    if (itemId && !item) throw new NotFoundException('子单不存在或已更新，请刷新订单后重试');
    const match = item || order;
    return {
      orderId,
      itemId,
      status: match.matchStatus,
      matchImage: match.matchImage,
      matchSimilarity: match.matchSimilarity,
      candidates: match.matchCandidates || [],
    };
  }

  async confirmCandidate(orderId: string, relPath: string, itemId?: string) {
    const cfg = await this.getConfig();
    const candidate = await this.indexModel.findOne({ galleryId: cfg.galleryId, relPath }).lean();
    if (!candidate) throw new NotFoundException('候选图片不存在');
    const order = await this.orderModel.findById(orderId).lean();
    if (!order) throw new NotFoundException('订单不存在');
    const targetItem = itemId ? (order.items || []).find((item: any) => String(item?.itemId || '') === itemId) : null;
    if (itemId && !targetItem) throw new NotFoundException('子单不存在或已更新，请刷新订单后重试');
    const match = targetItem || order;
    const stored = (match.matchCandidates || []).find((item: any) => item.relPath === relPath);
    // 数据闭环：确认时未选中的候选 = 难负样本，沉淀供后续 Siamese 微调
    const negativeSamples = (match.matchCandidates || [])
      .map((item: any) => item.relPath)
      .filter((p: string) => p && p !== relPath);
    const prevNegatives = new Set(match.matchNegativeSamples || []);
    for (const p of negativeSamples) prevNegatives.add(p);
    await this.updateOrderMatch(orderId, {
      matchStatus: 'matched',
      matchImage: relPath,
      matchSimilarity: stored?.score ?? match.matchSimilarity ?? null,
      matchConfirmed: true,
      matchConfirmedAt: new Date(),
      matchedAt: new Date(),
      matchNegativeSamples: [...prevNegatives],
    }, itemId);
    return { ok: true, orderId, itemId, relPath };
  }

  async rejectMatch(orderId: string) {
    const order = await this.orderModel.findById(orderId).lean();
    if (!order) throw new NotFoundException('订单不存在');
    // 数据闭环：被拒的候选列表 = 难负样本，沉淀供后续 Siamese 微调
    const rejected = (order.matchCandidates || [])
      .map((item: any) => item.relPath)
      .filter((p: string) => p && p !== order.matchImage);
    if (order.matchImage) rejected.unshift(order.matchImage);
    const prevRejected = new Set(order.matchRejectedImages || []);
    for (const p of rejected) prevRejected.add(p);
    await this.updateOrderMatch(orderId, {
      matchStatus: 'pending',
      matchImage: null,
      matchSimilarity: null,
      matchConfirmed: false,
      matchRejectedAt: new Date(),
      matchRejectedImages: [...prevRejected],
    });
    return { ok: true, orderId };
  }

  /** 关闭候选窗口但不把候选标记为负样本；仅撤销当前图片段，保留后续继续选择的候选。 */
  async dismissReview(orderId: string) {
    const order = await this.orderModel.findById(orderId).lean();
    if (!order) throw new NotFoundException('订单不存在');
    await this.updateOrderMatch(orderId, {
      matchStatus: (order.matchCandidates || []).length ? 'review' : 'pending',
      matchImage: null,
      matchSimilarity: null,
      matchConfirmed: false,
    });
    return { ok: true, orderId };
  }

  /** 撤回确认：已匹配 → 回到待确认，保留候选数据，供重新选择 */
  async undoConfirm(orderId: string, itemId?: string) {
    const order = await this.orderModel.findById(orderId).lean();
    if (!order) throw new NotFoundException('订单不存在');
    const item = itemId ? (order.items || []).find((row: any) => String(row?.itemId || '') === itemId) : null;
    if (itemId && !item) throw new NotFoundException('子单不存在或已更新，请刷新订单后重试');
    await this.updateOrderMatch(orderId, {
      matchStatus: 'review',
      matchConfirmed: false,
      matchImage: null,
      matchSimilarity: null,
      matchConfirmedAt: null,
      matchedAt: new Date(),
    }, itemId);
    return { ok: true, orderId, itemId, status: 'review' };
  }

  async resolveLocalImage(relPath: string) {
    const cfg = await this.getConfig();
    if (cfg.indexMode !== 'local' || !cfg.rootPath) throw new BadRequestException('未启用本地图库模式');
    const requestedPath = String(relPath || '').replace(/\\/g, '/');
    let root = path.resolve(cfg.rootPath);
    let relativePath = requestedPath;
    if (requestedPath.startsWith(ORDER_UPLOAD_PREFIX)) {
      const prefix = `${ORDER_UPLOAD_PREFIX}${cfg.galleryId}/`;
      if (!requestedPath.startsWith(prefix)) throw new BadRequestException('非法上传图片路径');
      root = path.resolve(process.cwd(), '.data', 'order-uploads', cfg.galleryId);
      relativePath = requestedPath.slice(prefix.length);
    }
    const absPath = path.resolve(root, relativePath);
    const relative = path.relative(root, absPath);
    if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) {
      throw new BadRequestException('非法图片路径');
    }
    const stat = await fs.stat(absPath).catch(() => null);
    if (!stat?.isFile()) throw new NotFoundException('图片不存在');
    return { stream: createReadStream(absPath), contentType: contentTypeFor(absPath), size: stat.size };
  }

  private async updateOrderMatch(orderId: string, patch: Record<string, any>, itemId?: string) {
    if (!itemId) {
      await this.orderModel.updateOne({ _id: orderId }, { $set: patch });
      return;
    }
    const order = await this.orderModel.findById(orderId, { items: 1 }).lean();
    const index = (order?.items || []).findIndex((item: any) => String(item?.itemId || '') === itemId);
    if (index < 0) throw new NotFoundException('子单不存在或已更新，请刷新订单后重试');
    const items = [...(order?.items || [])];
    items[index] = { ...items[index], ...patch };
    await this.orderModel.updateOne({ _id: orderId }, { $set: { items } });
  }
}
