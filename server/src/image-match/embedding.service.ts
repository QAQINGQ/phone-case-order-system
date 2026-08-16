import { Injectable, Logger } from '@nestjs/common';

/**
 * CLIP 语义向量服务（阶段 1：预训练向量直接替代感知哈希）。
 *
 * - 懒加载：服务启动时不加载模型，首次调用时才下载/加载，避免拖慢启动。
 * - 降级：模型下载失败或推理失败时返回 null，调用方自动回退传统特征。
 * - 可配置：CLIP_MODEL_ID 指定模型（默认 Xenova/clip-vit-base-patch32 量化版），
 *   CLIP_CACHE_DIR 指定模型缓存目录（默认 transformers.js 默认缓存）。
 *
 * 模型能力：对"同款图案在不同角度/光线/镜像/水印"保持稳定，能区分"同底色不同印花"，
 * 这正是感知哈希的判别力天花板所在。
 */

const MODEL_ID = process.env.CLIP_MODEL_ID || 'Xenova/clip-vit-base-patch32';
const CACHE_DIR = process.env.CLIP_CACHE_DIR || '';
/** 可选：Siamese 微调投影头 ONNX 路径（train_siamese.py 产物），设置后自动启用 */
const SIAMESE_MODEL = process.env.SIAMESE_MODEL || '';
const EMBEDDING_DIM = 512;

interface ClipModule {
  AutoModel: any;
  AutoProcessor: any;
  RawImage: any;
  CLIPVisionModelWithProjection: any;
}

let clipModule: ClipModule | null = null;
async function loadClip(): Promise<ClipModule> {
  if (!clipModule) {
    clipModule = (await import('@huggingface/transformers')) as unknown as ClipModule;
    // 镜像源：国内网络 HuggingFace 直连不通时，可用 HF_ENDPOINT 指向镜像
    // （如 https://hf-mirror.com），与 transformers 社区惯例一致
    const { env } = clipModule as any;
    const endpoint = process.env.HF_ENDPOINT;
    if (endpoint && env && env.remoteHost) {
      try {
        const base = endpoint.trim().replace(/\/+$/, '');
        env.remoteHost = `${base}/`;
        env.remotePathTemplate = '{model}/resolve/{revision}/';
      } catch {
        /* 忽略非法镜像地址 */
      }
    }
  }
  return clipModule;
}

/** L2 归一化：余弦相似度退化为点积，检索更快更稳 */
export function l2Normalize(vec: number[]): number[] {
  let sum = 0;
  for (const v of vec) sum += v * v;
  const norm = Math.sqrt(sum) || 1;
  return vec.map((v) => v / norm);
}

/** 余弦相似度（输入已 L2 归一化时即点积），[-1, 1] */
export function cosineSimilarity(a: number[], b: number[]): number {
  const n = Math.min(a.length, b.length);
  if (!n) return 0;
  let dot = 0;
  for (let i = 0; i < n; i++) dot += Number(a[i]) * Number(b[i]);
  return dot;
}

@Injectable()
export class EmbeddingService {
  private readonly logger = new Logger(EmbeddingService.name);
  private model: any = null;
  private processor: any = null;
  private loading: Promise<void> | null = null;
  private failed = false;
  /** Siamese 微调投影头（ONNX Runtime），设置 SIAMESE_MODEL 后启用 */
  private projSession: any = null;
  private projFailed = false;
  /** 已加载向量维度（模型输出可能 >512，裁剪到统一维度） */
  private dim = EMBEDDING_DIM;

  get ready(): boolean {
    return !!this.model;
  }

  get embeddingDim(): number {
    return this.dim;
  }

  private async ensureLoaded(): Promise<void> {
    if (this.model || this.failed) return;
    if (this.loading) return this.loading;
    this.loading = this.loadModel().finally(() => {
      this.loading = null;
    });
    return this.loading;
  }

  private async ensureProjection(): Promise<void> {
    if (!SIAMESE_MODEL || this.projSession || this.projFailed) return;
    try {
      const ort = await import('onnxruntime-node');
      this.projSession = await ort.InferenceSession.create(SIAMESE_MODEL);
      this.logger.log(`Siamese 投影头加载成功: ${SIAMESE_MODEL}`);
    } catch (err: any) {
      this.projFailed = true;
      this.logger.error(`Siamese 投影头加载失败，回退纯 CLIP: ${err?.message || err}`);
    }
  }

  /** CLIP 向量经 Siamese 投影头微调（若有），否则原样返回 */
  private async project(vec: number[]): Promise<number[]> {
    await this.ensureProjection();
    if (!this.projSession) return vec;
    try {
      const ort = await import('onnxruntime-node');
      const input = new ort.Tensor('float32', new Float32Array(vec), [1, vec.length]);
      const feeds: Record<string, any> = { embedding: input };
      const out = await this.projSession.run(feeds);
      const projected = Array.from(out.projected.data as Float32Array);
      return l2Normalize(projected);
    } catch (err: any) {
      this.logger.warn(`投影头推理失败，回退 CLIP 原始向量: ${err?.message || err}`);
      return vec;
    }
  }

  private async loadModel(): Promise<void> {
    try {
      const clip = await loadClip();
      const options: Record<string, unknown> = { quantized: true, dtype: 'q8' };
      if (CACHE_DIR) options.cache_dir = CACHE_DIR;
      // 只用视觉塔（CLIPVisionModelWithProjection），模型更小更快，输出即 image_embeds
      const [model, processor] = await Promise.all([
        clip.CLIPVisionModelWithProjection.from_pretrained(MODEL_ID, options),
        clip.AutoProcessor.from_pretrained(MODEL_ID, options),
      ]);
      this.model = model;
      this.processor = processor;
      this.logger.log(`CLIP embedding 模型加载成功: ${MODEL_ID}`);
    } catch (err: any) {
      this.failed = true;
      this.logger.error(`CLIP embedding 模型加载失败，将回退传统特征: ${err?.message || err}`);
    }
  }

  /** 计算单张图片的 CLIP 向量（512 维 L2 归一化）；模型不可用时返回 null */
  async imageEmbedding(buffer: Buffer): Promise<number[] | null> {
    try {
      await this.ensureLoaded();
      if (!this.model || !this.processor) return null;
      const clip = await loadClip();
      // Buffer 转干净 ArrayBuffer，避免 SharedArrayBuffer 类型不兼容
      const ab = new ArrayBuffer(buffer.byteLength);
      new Uint8Array(ab).set(buffer);
      const image = await clip.RawImage.fromBlob(new Blob([ab]));
      const inputs = await this.processor(image);
      const out = await this.model({ pixel_values: inputs.pixel_values });
      const vec = Array.from(out.image_embeds.data as Float32Array).slice(0, this.dim);
      return l2Normalize(await this.project(vec));
    } catch (err: any) {
      this.logger.warn(`embedding 计算失败: ${err?.message || err}`);
      return null;
    }
  }

  /** 批量顺序计算（避免并发推爆 CPU）；返回与输入等长的数组，失败项为 null */
  async batchEmbedding(buffers: Buffer[]): Promise<(number[] | null)[]> {
    await this.ensureLoaded();
    if (!this.model) return buffers.map(() => null);
    const out: (number[] | null)[] = [];
    for (const buf of buffers) {
      out.push(await this.imageEmbedding(buf));
    }
    return out;
  }
}
