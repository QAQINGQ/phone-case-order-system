import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, PipelineStage } from 'mongoose';
import { Order, OrderDocument } from './schemas/order.schema';
import { ProductSkuEncodingRule, ProductSkuEncodingRuleDocument } from './schemas/product-sku-encoding-rule.schema';
import { Source, SourceDocument } from '../sources/source.schema';
import {
  FactoryProductSpec,
  FactoryProductSpecDocument,
  Factory,
  FactoryDocument,
  Material,
  MaterialDocument,
  SalesSite,
  SalesSiteDocument,
  ShippingTemplateRule,
  ShippingTemplateRuleDocument,
} from '../master/master.schemas';
import { QueryDto, UploadDto } from './dto/upload.dto';
import { getProfile, NORM_LABELS, PROFILES } from '../common/profiles';
import {
  buildItems,
  buildNorm,
  contentHashOf,
  flattenKeys,
  pickOrderNo,
  pickOrderTime,
  pickRecords,
  readPath,
} from '../common/extract.util';

export interface UploadResult {
  source: string;
  received: number;
  inserted: number;
  updated: number;
  unchanged: number;
  /** 没能取到业务订单号的条数，大于 0 说明该源的 idKeys 配置需要调整 */
  noOrderNo: number;
}

/** 工作流状态：待审核 → 待作图 → 待推送 → 已推送 → 完成，外加 异常 */
export const WORKFLOW_STATES = [
  'pending_review',
  'pending_design',
  'pending_push',
  'pushed',
  'done',
  'exception',
] as const;

export const WORKFLOW_LABELS: Record<string, string> = {
  pending_review: '待审核',
  pending_design: '待作图',
  pending_push: '待推送',
  pushed: '已推送',
  done: '完成',
  exception: '异常',
};

/** 允许的流转方向（人工触发，后端校验合法性） */
export const WORKFLOW_TRANSITIONS: Record<string, string[]> = {
  pending_review: ['pending_design', 'exception'],
  pending_design: ['pending_push', 'exception'],
  // 图片无法匹配时，允许人工退回待作图补图后再继续流转。
  pending_push: ['pending_design', 'pushed', 'exception'],
  pushed: ['pending_design', 'done', 'exception'],
  done: ['pending_design', 'exception'],
  exception: ['pending_review', 'pending_design', 'pending_push'],
};

// 面单模板是订单的独立字段，不再拼进生产编码。多鸿订单额外以前置工厂编码开头。
const ENCODE_PART_KEYS = ['factoryCode', 'material', 'model', 'color', 'imageFileName', 'giftMaterial', 'shippingTemplate'] as const;
type EncodePartKey = typeof ENCODE_PART_KEYS[number];
type EncodeParts = Record<EncodePartKey, string>;
type ProductRuleParts = Pick<EncodeParts, 'material' | 'model' | 'color' | 'imageFileName' | 'giftMaterial'>;

type MaterialLengthCheck = {
  sourceCode: string;
  codeLetterCount: number;
  materialName: string;
  materialChineseCount: number;
  matched: boolean | null;
  confirmed: boolean;
};

const COUNTRY_SITE_LABELS: Array<{ site: string; countries: string[] }> = [
  { site: '美国站点', countries: ['unitedstates', 'usa', 'us', '美国'] },
  { site: '日本站点', countries: ['japan', 'jp', '日本'] },
  { site: '墨西哥站点', countries: ['mexico', 'mx', '墨西哥'] },
  { site: '英国站点', countries: ['unitedkingdom', 'uk', 'greatbritain', '英国'] },
  { site: '巴西站点', countries: ['brazil', 'br', '巴西'] },
  { site: '欧洲站点', countries: ['germany', 'deutschland', 'france', 'spain', 'italy', 'poland', 'austria', 'romania', 'portugal', 'switzerland', 'belgium', 'czechrepublic', 'hungary', 'slovakia', 'slovenia', 'croatia', 'bulgaria', '德国', '法国', '西班牙', '意大利', '波兰', '奥地利', '罗马尼亚', '葡萄牙', '瑞士', '比利时', '捷克', '匈牙利', '斯洛伐克', '斯洛文尼亚', '克罗地亚', '保加利亚'] },
];
const COLOR_ALIASES: Record<string, string> = {
  'winered': '酒红色', burgundy: '酒红色', maroon: '酒红色', red: '红色', pink: '粉色', blue: '蓝色', green: '绿色', yellow: '黄色', orange: '橙色', purple: '紫色', black: '黑色', white: '白色', gold: '金色', silver: '银色', gray: '灰色', grey: '灰色', transparent: '透明', clear: '透明', '酒红': '酒红色',
};
const COUNTRY_ALIASES: Record<string, string> = {
  unitedstates: '美国', usa: '美国', us: '美国', japan: '日本', jp: '日本', mexico: '墨西哥', mx: '墨西哥', unitedkingdom: '英国', uk: '英国', greatbritain: '英国', brazil: '巴西', br: '巴西', germany: '德国', de: '德国', deutschland: '德国', france: '法国', fr: '法国', spain: '西班牙', es: '西班牙', italy: '意大利', it: '意大利', poland: '波兰', pl: '波兰', austria: '奥地利', at: '奥地利', romania: '罗马尼亚', ro: '罗马尼亚', portugal: '葡萄牙', pt: '葡萄牙', switzerland: '瑞士', ch: '瑞士', belgium: '比利时', be: '比利时', czechrepublic: '捷克', cz: '捷克', hungary: '匈牙利', hu: '匈牙利', slovakia: '斯洛伐克', sk: '斯洛伐克', slovenia: '斯洛文尼亚', si: '斯洛文尼亚', croatia: '克罗地亚', hr: '克罗地亚', bulgaria: '保加利亚', bg: '保加利亚',
};

function normalized(value: unknown): string {
  return String(value ?? '').normalize('NFKC').toLowerCase().replace(/[\s_\-—–,.，、/\\()[\]{}]+/g, '');
}

function normalizedModel(value: unknown): string {
  return normalized(value)
    .replace(/iphone/g, '苹果')
    // IP13 / IPX / IPXR / IPXS 等均是工厂常用的苹果机型缩写。
    .replace(/\bip(?=\d|x(?:r|s|max)?)/g, '苹果')
    .replace(/苹果手机/g, '苹果')
    .replace(/型号|手机壳|phonecase/g, '')
    .replace(/promax/g, 'promax');
}

/**
 * 统一三星/ Galaxy 系列的核心型号：Galaxy S25、三星S25、SMS25 均为 S25。
 * 后缀是型号的一部分，S25、S25 Ultra、S25+、S25 FE 必须严格区分。
 */
function samsungModelCore(value: unknown): string {
  const key = normalized(value);
  const match = key.match(/(?:galaxy|samsung|三星|sm)?s(\d+)(ultra|plus|fe|edge|\+)?/i);
  if (!match) return '';
  const suffix = String(match[2] || '').toLowerCase() === 'plus' ? '+' : String(match[2] || '').toLowerCase();
  return `s${match[1]}${suffix}`;
}

function modelMatchScore(left: unknown, right: unknown): number {
  const leftKey = normalizedModel(left);
  const rightKey = normalizedModel(right);
  if (!leftKey || !rightKey) return 0;
  if (leftKey === rightKey) return 1;
  const leftSamsung = samsungModelCore(leftKey);
  const rightSamsung = samsungModelCore(rightKey);
  // 例如 Galaxy S25 ↔ SMS25；仅在完整核心号（含 Ultra / + / FE 等后缀）一致时成立。
  if (leftSamsung && rightSamsung && leftSamsung === rightSamsung) return 0.96;
  return fuzzyScore(leftKey, rightKey);
}

function normalizedColor(value: unknown): string {
  const valueKey = normalized(value);
  return COLOR_ALIASES[valueKey] || valueKey;
}

/**
 * 订单往往只有颜色大类（如“黑色”），主数据则可能记录为“透黑”“磨砂黑”。
 * 同一大类可用于定位规格，最终仍回填主数据中的精确颜色名，避免丢失工艺信息。
 */
function colorFamily(value: unknown): string {
  const key = normalizedColor(value);
  const families: Array<[string, string[]]> = [
    ['black', ['black', '黑']],
    ['white', ['white', '白']],
    ['blue', ['blue', '蓝']],
    ['red', ['red', '红', 'burgundy', 'maroon', 'wine']],
    ['pink', ['pink', '粉']],
    ['green', ['green', '绿']],
    ['yellow', ['yellow', '黄']],
    ['orange', ['orange', '橙']],
    ['purple', ['purple', '紫']],
    ['gold', ['gold', '金']],
    ['silver', ['silver', '银']],
    ['gray', ['gray', 'grey', '灰']],
    ['transparent', ['transparent', 'clear', '透明', '透']],
  ];
  return families.find(([, terms]) => terms.some((term) => key.includes(term)))?.[0] || key;
}

function colorMatchScore(left: unknown, right: unknown): number {
  const leftKey = normalizedColor(left);
  const rightKey = normalizedColor(right);
  if (!leftKey || !rightKey) return 0;
  if (leftKey === rightKey) return 1;
  // “黑色”与“透黑”这类同色系差异给予足够高的匹配分，随后输出主数据的“透黑”。
  if (colorFamily(leftKey) === colorFamily(rightKey)) return 0.82;
  return fuzzyScore(leftKey, rightKey);
}

function countryKeys(value: unknown): string[] {
  const key = normalized(value);
  const aliases = Object.entries(COUNTRY_ALIASES)
    // “保加利亚(BG)”这类值去除括号后会变成“保加利亚bg”，需从中识别国家名称；
    // 两位国家码只允许精确命中，避免在普通英文单词中误命中。
    .filter(([alias]) => key === alias || (alias.length >= 3 && key.includes(alias)))
    .map(([, country]) => country);
  // 中文国家名通常还会携带两位代码，如“保加利亚(BG)”。国家中文名本身
  // 不是 COUNTRY_ALIASES 的 key，故需要从所有别名值中再次识别一次。
  const embeddedCountryNames = [...new Set(Object.values(COUNTRY_ALIASES))]
    .filter((country) => normalized(country).length >= 2 && key.includes(normalized(country)));
  return [...new Set([key, ...aliases, ...embeddedCountryNames])];
}

/** 多鸿的 skuPropertiesName 常为“iPhone 16 Pro / 黑色”，从中拆出机型和颜色。 */
function splitSkuProperties(value: unknown): { model: string; color: string } {
  const parts = String(value || '')
    .split(/\s*[/|,，;；]+\s*/)
    .map((part) => part.trim())
    .filter(Boolean);
  if (!parts.length) return { model: '', color: '' };
  const modelIndex = parts.findIndex((part) => /iphone|\bip\d|galaxy|samsung|三星|苹果|华为|huawei|redmi|xiaomi|小米|oppo|vivo|pixel/i.test(part));
  const index = modelIndex >= 0 ? modelIndex : 0;
  return {
    model: parts[index] || '',
    color: parts.find((_, partIndex) => partIndex !== index) || '',
  };
}

/**
 * 汉森规格形如“Black + Lanyard, iPhone 12 Pro”：加号后的首段是赠品材质编码。
 * 只截取到下一个中英文逗号，避免将机型等后续规格误并入赠品编码。
 */
function hansenGiftMaterialCode(value: unknown): string {
  const match = String(value || '').match(/\+\s*([^,，]+)/);
  return String(match?.[1] || '').trim();
}

/** 同一平台在不同采集源的名称可能不同，例如 temu_semi 与 TEMU。 */
function platformKeys(value: unknown): string[] {
  const key = normalized(value);
  const aliases = [key];
  if (key.includes('temu')) aliases.push('temu');
  if (key.includes('tiktok')) aliases.push('tiktok');
  if (key.includes('shein')) aliases.push('shein');
  return [...new Set(aliases.filter(Boolean))];
}

function editDistance(left: string, right: string): number {
  const previous = Array.from({ length: right.length + 1 }, (_, index) => index);
  for (let i = 1; i <= left.length; i += 1) {
    let diagonal = previous[0];
    previous[0] = i;
    for (let j = 1; j <= right.length; j += 1) {
      const above = previous[j];
      previous[j] = left[i - 1] === right[j - 1] ? diagonal : Math.min(diagonal, above, previous[j - 1]) + 1;
      diagonal = above;
    }
  }
  return previous[right.length];
}

function fuzzyScore(left: string, right: string): number {
  if (!left || !right) return 0;
  if (left === right) return 1;
  if (left.includes(right) || right.includes(left)) return Math.min(left.length, right.length) / Math.max(left.length, right.length) * 0.2 + 0.8;
  return Math.max(0, 1 - editDistance(left, right) / Math.max(left.length, right.length));
}

function fileNameOf(relPath?: string | null): string {
  return String(relPath || '').replace(/\\/g, '/').split('/').filter(Boolean).pop() || '';
}

@Injectable()
export class OrdersService {
  private readonly logger = new Logger(OrdersService.name);

  constructor(
    @InjectModel(Order.name) private readonly orderModel: Model<OrderDocument>,
    @InjectModel(ProductSkuEncodingRule.name) private readonly productSkuEncodingRuleModel: Model<ProductSkuEncodingRuleDocument>,
    @InjectModel(Source.name) private readonly sourceModel: Model<SourceDocument>,
    @InjectModel(ShippingTemplateRule.name)
    private readonly shippingRuleModel: Model<ShippingTemplateRuleDocument>,
    @InjectModel(SalesSite.name)
    private readonly salesSiteModel: Model<SalesSiteDocument>,
    @InjectModel(Factory.name)
    private readonly factoryModel: Model<FactoryDocument>,
    @InjectModel(Material.name)
    private readonly materialModel: Model<MaterialDocument>,
    @InjectModel(FactoryProductSpec.name)
    private readonly specModel: Model<FactoryProductSpecDocument>,
  ) {}

  private shippingTemplate(salesSite: string | null, source: string, norm: Record<string, any>, items: any[], rules: any[]) {
    const comparable = (value: unknown) => String(value ?? '').trim().toLowerCase().replace(/站$/, '');
    const equal = (left: unknown, right: unknown) => comparable(left) === comparable(right);
    const country = norm.country;
    const state = norm.province;
    const channel = norm.channel;
    const materialText = JSON.stringify({ norm, items }).toLowerCase();
    const countryMatches = (rule: any) => [rule.countryCode, rule.countryName, ...(rule.countryAliases || [])].some((value) => equal(value, country));
    const sitePlatformRules = rules.filter((rule) =>
      rule.matchType === 'sitePlatform' && equal(rule.site, salesSite) && (equal(rule.platform, source) || equal(rule.platform, channel)),
    );
    const scopedRules = sitePlatformRules.filter((rule) => countryMatches(rule));
    const matched =
      scopedRules.find((rule) => (rule.applicableMaterials || []).some((value: string) => materialText.includes(String(value).toLowerCase()))) ||
      scopedRules.find((rule) => !(rule.applicableMaterials || []).length) ||
      sitePlatformRules.find((rule) => !rule.countryName && !rule.countryCode && !(rule.applicableMaterials || []).length) ||
      rules.find((rule) => rule.matchType === 'site' && equal(rule.site, salesSite)) ||
      rules.find((rule) => rule.matchType === 'platform' && (equal(rule.platform, source) || equal(rule.platform, channel))) ||
      rules.find((rule) => rule.matchType === 'countryState' && countryMatches(rule) && (rule.states || []).some((value: string) => equal(value, state))) ||
      rules.find((rule) => (rule.matchType === 'country' || !rule.matchType) && countryMatches(rule));
    return matched ? {
      shippingTemplateRuleId: String(matched._id),
      shippingTemplateName: matched.templateName,
      shippingWarehouse: matched.warehouse || null,
      shippingTemplateMatchType: matched.matchType || 'country',
    } : {
      shippingTemplateRuleId: null,
      shippingTemplateName: null,
      shippingWarehouse: null,
      shippingTemplateMatchType: null,
    };
  }

  async upload(dto: UploadDto): Promise<UploadResult> {
    const source = dto.source.trim();
    const profile = getProfile(source);

    const records =
      Array.isArray(dto.records) && dto.records.length
        ? dto.records
        : pickRecords(dto.payload, profile);

    const result: UploadResult = {
      source,
      received: records.length,
      inserted: 0,
      updated: 0,
      unchanged: 0,
      noOrderNo: 0,
    };

    await this.rememberSource(dto, records.length);
    if (!records.length) return result;

    const now = new Date();
    const [shippingRules, sites] = await Promise.all([
      this.shippingRuleModel.find({ enabled: { $ne: false } }).lean(),
      this.salesSiteModel.find({ enabled: { $ne: false } }, { name: 1 }).lean(),
    ]);

    // 同批次内先按 dedupKey 收敛，后出现的覆盖先出现的
    const staged = new Map<string, any>();
    for (const record of records) {
      if (!record || typeof record !== 'object') continue;
      const contentHash = contentHashOf(record, profile);
      const orderNo = pickOrderNo(record, profile);
      if (!orderNo) result.noOrderNo++;
      const dedupKey = orderNo || contentHash;
      const salesSiteRaw = profile?.salesSiteKey ? readPath(record, profile.salesSiteKey) : null;
      const salesSite =
        salesSiteRaw != null && String(salesSiteRaw).trim() !== ''
          ? String(salesSiteRaw).trim()
          : null;
      staged.set(dedupKey, {
        dedupKey,
        orderNo,
        contentHash,
        salesSite,
        pusher: dto.pusher?.trim() || null,
        orderTime: pickOrderTime(record, profile),
        norm: buildNorm(record, profile?.normMap),
        items: buildItems(record, profile),
        raw: record,
      });
    }

    const keys = [...staged.keys()];
    const existing = await this.orderModel
      .find({ source, dedupKey: { $in: keys } }, { dedupKey: 1, contentHash: 1, items: 1 })
      .lean();
    const existingMap = new Map(existing.map((doc: any) => [doc.dedupKey, doc]));

    const ops: any[] = [];
    for (const item of staged.values()) {
      const previous: any = existingMap.get(item.dedupKey);
      const prevHash = previous?.contentHash;
      // 插件重复采集时，源商品字段以新数据为准；已确认图片、候选和编码按稳定子单号保留。
      const previousItems = new Map((previous?.items || []).map((row: any) => [String(row?.itemId || '').trim(), row]));
      const mergedItems = item.items.map((next: any) => {
        const old = previousItems.get(String(next?.itemId || '').trim());
        if (!old) return next;
        const processing = ['matchHash', 'matchStatus', 'matchImage', 'matchSimilarity', 'matchCandidates', 'matchConfidenceGap', 'matchSource', 'matchConfirmed', 'matchConfirmedAt', 'matchedAt', 'matchNegativeSamples', 'matchRejectedImages', 'encode', 'encodeParts', 'encodeMatch', 'encodeStatus'];
        return { ...next, ...Object.fromEntries(processing.filter((key) => old[key] !== undefined).map((key) => [key, old[key]])) };
      });
      const base = {
        source,
        orderNo: item.orderNo,
        orderTime: item.orderTime,
        salesSite: item.salesSite,
        assignedSite: this.siteForCountry(item.norm?.country || item.raw?.receiverCountry || item.raw?.idCard || '', sites) || null,
        norm: item.norm,
        ...this.shippingTemplate(item.salesSite, source, item.norm, mergedItems, shippingRules),
        items: mergedItems,
        pageUrl: dto.pageUrl || '',
        apiUrl: dto.apiUrl || '',
        collectMode: dto.collectMode || 'intercept',
        raw: item.raw,
        contentHash: item.contentHash,
        lastSeenAt: now,
      };

      if (prevHash === undefined) {
        result.inserted++;
        ops.push({
          updateOne: {
            filter: { source, dedupKey: item.dedupKey },
            update: {
              $set: base,
              $unset: { shippingTemplateCode: '' },
              $setOnInsert: {
                firstSeenAt: now,
                updateCount: 0,
                workflowStatus: 'pending_review',
                pusher: item.pusher,
              },
            },
            upsert: true,
          },
        });
      } else if (prevHash !== item.contentHash) {
        result.updated++;
        ops.push({
          updateOne: {
            filter: { source, dedupKey: item.dedupKey },
            update: { $set: { ...base, lastChangedAt: now }, $unset: { shippingTemplateCode: '' }, $inc: { updateCount: 1 } },
          },
        });
      } else {
        // 内容没变，只刷新「最近见到」的时间，避免无意义的写放大
        result.unchanged++;
        ops.push({
          updateOne: {
            filter: { source, dedupKey: item.dedupKey },
            update: { $set: { lastSeenAt: now, ...this.shippingTemplate(item.salesSite, source, item.norm, item.items, shippingRules) }, $unset: { shippingTemplateCode: '' } },
          },
        });
      }
    }

    if (ops.length) {
      await this.orderModel.bulkWrite(ops, { ordered: false });
    }

    this.logger.log(
      `[${source}] 收到 ${result.received} 条 → 新增 ${result.inserted} / 更新 ${result.updated} / 无变化 ${result.unchanged}`,
    );
    if (result.noOrderNo > 0) {
      this.logger.warn(
        `[${source}] 有 ${result.noOrderNo} 条取不到订单号，已退化为内容哈希去重，请检查 profile.idKeys`,
      );
    }
    return result;
  }

  private async rememberSource(dto: UploadDto, count: number) {
    const profile = getProfile(dto.source);
    const update: any = {
      $set: { lastCollectedAt: new Date() },
      $setOnInsert: {
        key: dto.source,
        name: profile?.name || dto.source,
        enabled: true,
        fieldMap: {},
        columns: [],
        paging: {},
      },
      $inc: { totalCollected: count },
    };
    if (dto.pageUrl) update.$set.pageUrl = dto.pageUrl;
    if (dto.apiUrl) update.$set.apiPattern = dto.apiUrl.split('?')[0];
    if (dto.requestTemplate?.url) {
      update.$set.requestTemplate = {
        ...dto.requestTemplate,
        capturedAt: new Date().toISOString(),
      };
    }
    await this.sourceModel.updateOne({ key: dto.source }, update, { upsert: true });
  }

  async list(query: QueryDto) {
    const page = Math.max(1, Number(query.page) || 1);
    const pageSize = Math.min(500, Math.max(1, Number(query.pageSize) || 20));
    const filter: any = {};

    if (query.source) filter.source = query.source;
    if (query.status) filter['norm.status'] = query.status;
    if (query.salesSite) filter.salesSite = query.salesSite;
    if (query.site) filter.assignedSite = query.site;
    if (query.workflowStatus) filter.workflowStatus = query.workflowStatus;
    if (query.matchStatus) filter.matchStatus = query.matchStatus;
    if (query.country) filter['norm.country'] = query.country;

    if (query.dateFrom || query.dateTo) {
      filter.orderTime = {};
      if (query.dateFrom) filter.orderTime.$gte = new Date(query.dateFrom);
      if (query.dateTo) filter.orderTime.$lte = new Date(query.dateTo);
    }

    if (query.keyword?.trim()) {
      const kw = escapeRegExp(query.keyword.trim());
      const re = new RegExp(kw, 'i');
      filter.$or = [
        { orderNo: re },
        { 'norm.trackingNo': re },
        { 'norm.buyerName': re },
        { 'norm.phone': re },
        { 'norm.city': re },
        { 'items.title': re },
        { 'items.skuCode': re },
        // raw 是对象时 $toString 会抛错；安全转换失败时返回空字符串。
        { $expr: { $regexMatch: { input: { $convert: { input: '$raw', to: 'string', onError: '', onNull: '' } }, regex: kw, options: 'i' } } },
      ];
    }

    // 订单处理优先级以实际付款时间为准；缺少付款时间的历史订单再按下单时间兜底。
    const sortField = query.sortBy || 'norm.payTime';
    const sortDir = query.sortOrder === 'asc' ? 1 : -1;
    const sort: any = sortField === 'norm.payTime'
      ? { 'norm.payTime': sortDir, orderTime: sortDir, _id: -1 }
      : { [sortField]: sortDir, _id: -1 };

    const [items, total] = await Promise.all([
      this.orderModel
        .find(filter)
        .sort(sort)
        .skip((page - 1) * pageSize)
        .limit(pageSize)
        .lean(),
      this.orderModel.countDocuments(filter),
    ]);

    return { items, total, page, pageSize };
  }

  /**
   * 返回该源的列定义：
   * - normFields：标准化字段（有中文名，推荐用这些）
   * - rawFields：原始字段全集（想看什么细节都能加）
   */
  async fields(source?: string) {
    const filter = source ? { source } : {};
    const samples = await this.orderModel.find(filter).sort({ lastSeenAt: -1 }).limit(200).lean();
    const profile = source ? getProfile(source) : undefined;

    // 标准化字段
    const normCounter = new Map<string, { count: number; sample: any }>();
    for (const doc of samples) {
      for (const [key, value] of Object.entries(doc.norm || {})) {
        const entry = normCounter.get(key) || { count: 0, sample: value };
        entry.count++;
        if (entry.sample === undefined || entry.sample === '') entry.sample = value;
        normCounter.set(key, entry);
      }
    }

    // 原始字段
    const rawCounter = new Map<string, { count: number; sample: any }>();
    for (const doc of samples) {
      for (const key of flattenKeys(doc.raw)) {
        const value = readPath(doc.raw, key);
        const entry = rawCounter.get(key) || { count: 0, sample: value };
        entry.count++;
        if (entry.sample === undefined || entry.sample === null || entry.sample === '') {
          entry.sample = value;
        }
        rawCounter.set(key, entry);
      }
    }

    const denom = samples.length || 1;

    // 默认列：指定源用该源的 profile；"全部"则合并所有已知源的默认列（去重）
    let defaultCols: string[] = [];
    if (profile?.defaultColumns?.length) {
      defaultCols = profile.defaultColumns;
    } else {
      // 合并所有已配置采集源的 defaultColumns，保持顺序、去重
      const seen = new Set<string>();
      for (const p of Object.values(PROFILES)) {
        for (const col of p.defaultColumns || []) {
          if (!seen.has(col)) { seen.add(col); defaultCols.push(col); }
        }
      }
      // 兜底：没有任何 profile 时也给一套通用列
      if (!defaultCols.length) {
        defaultCols = ['orderNo', 'status', 'orderTime', 'buyerName', 'country', 'trackingNo', 'amount'];
      }
    }

    return {
      source: source || 'all',
      sampledDocs: samples.length,
      defaultColumns: defaultCols,
      labels: NORM_LABELS,
      normFields: [...normCounter.entries()]
        .map(([key, v]) => ({
          key,
          label: NORM_LABELS[key] || key,
          coverage: v.count / denom,
          sample: v.sample,
        }))
        .sort((a, b) => b.coverage - a.coverage || a.key.localeCompare(b.key)),
      rawFields: [...rawCounter.entries()]
        .map(([key, v]) => ({ key, coverage: v.count / denom, sample: v.sample }))
        // 全空的字段没有展示价值，排到最后
        .sort((a, b) => scoreField(b) - scoreField(a) || a.key.localeCompare(b.key)),
    };
  }

  /** 状态、国家等枚举值，供后台下拉筛选 */
  async facets(source?: string) {
    const match: any = source ? { source } : {};
    const build = (field: string): PipelineStage[] => [
      { $match: match },
      { $group: { _id: `$${field}`, count: { $sum: 1 } } },
      { $match: { _id: { $nin: [null, ''] } } },
      { $sort: { count: -1 } },
      { $limit: 50 },
    ];

    const statusPipeline: PipelineStage[] = source
      ? build('norm.status')
      : [
          { $match: match },
          { $group: { _id: { value: '$norm.status', source: '$source' }, count: { $sum: 1 } } },
          { $match: { '_id.value': { $nin: [null, ''] } } },
          { $sort: { count: -1 } },
          { $limit: 50 },
        ];
    const [status, country, carrier, shop, salesSite, workflow] = await Promise.all([
      this.orderModel.aggregate(statusPipeline),
      this.orderModel.aggregate(build('norm.country')),
      this.orderModel.aggregate(build('norm.carrier')),
      this.orderModel.aggregate(build('norm.shop')),
      this.orderModel.aggregate(build('salesSite')),
      this.orderModel.aggregate(build('workflowStatus')),
    ]);

    const map = (rows: any[]) => rows.map((r) => ({ value: r._id, count: r.count }));
    return {
      // 全部来源时保留来源，避免汉森 COMPLETE 与多鸿“已完成”在界面上重名。
      status: source
        ? map(status)
        : status.map((r: any) => ({ value: r._id.value, count: r.count, source: r._id.source })),
      country: map(country),
      carrier: map(carrier),
      shop: map(shop),
      salesSite: map(salesSite),
      workflowStatus: map(workflow),
    };
  }

  /**
   * assignedSite 是为了让站点筛选、计数可以走索引而持久化的字段。
   * 旧订单在字段上线前已入库，因此首次打开订单页时补齐缺失字段；
   * 已写入 null 的未知国家不会再次参与回填，避免每次统计反复扫描。
   */
  private async backfillMissingAssignedSites(): Promise<number> {
    const orders = await this.orderModel
      .find(
        { assignedSite: { $exists: false } },
        { _id: 1, norm: 1, raw: 1 },
      )
      .limit(2000)
      .lean();
    if (!orders.length) return 0;

    const sites = await this.salesSiteModel.find({ enabled: { $ne: false } }, { name: 1 }).lean();
    const operations = orders.map((order: any) => ({
      updateOne: {
        filter: { _id: order._id },
        update: {
          $set: {
            assignedSite: this.siteForCountry(
              order.norm?.country || order.raw?.receiverCountry || order.raw?.idCard || '',
              sites,
            ) || null,
          },
        },
      },
    }));
    await this.orderModel.bulkWrite(operations);
    this.logger.log(`已为 ${orders.length} 条历史订单回填站点归属`);
    return orders.length;
  }

  /**
   * 订单页页签的统计口径：保留用户正在使用的其它筛选条件，
   * 但统计采集源时忽略当前采集源，统计站点时忽略当前站点，
   * 这样页签既能反映当前工作流，也仍可用来切换维度。
   */
  private statsFilter(query: QueryDto, ignored: Array<'source' | 'site'> = []): Record<string, any> {
    const filter: Record<string, any> = {};
    const skip = new Set(ignored);
    if (!skip.has('source') && query.source) filter.source = query.source;
    if (!skip.has('site') && query.site) filter.assignedSite = query.site;
    if (query.status) filter['norm.status'] = query.status;
    if (query.salesSite) filter.salesSite = query.salesSite;
    if (query.workflowStatus) filter.workflowStatus = query.workflowStatus;
    if (query.matchStatus) filter.matchStatus = query.matchStatus;
    if (query.country) filter['norm.country'] = query.country;
    if (query.dateFrom || query.dateTo) {
      filter.orderTime = {};
      if (query.dateFrom) filter.orderTime.$gte = new Date(query.dateFrom);
      if (query.dateTo) filter.orderTime.$lte = new Date(query.dateTo);
    }
    return filter;
  }

  async stats(query: QueryDto = {}) {
    // 兼容字段上线前的历史订单：回填只发生一次，之后统计直接命中 assignedSite 索引。
    await this.backfillMissingAssignedSites();
    const baseFilter = this.statsFilter(query);
    const sourceFilter = this.statsFilter(query, ['source']);
    const siteFilter = this.statsFilter(query, ['site']);
    const bySourcePipeline: PipelineStage[] = [
      { $match: sourceFilter },
      { $group: { _id: '$source', count: { $sum: 1 }, lastSeenAt: { $max: '$lastSeenAt' } } },
      { $sort: { count: -1 } },
    ];

    const since = new Date(Date.now() - 29 * 86400_000);
    const byDayPipeline: PipelineStage[] = [
      { $match: { ...baseFilter, firstSeenAt: { $gte: since } } },
      {
        $group: {
          _id: {
            day: { $dateToString: { format: '%Y-%m-%d', date: '$firstSeenAt' } },
            source: '$source',
          },
          count: { $sum: 1 },
        },
      },
      { $sort: { '_id.day': 1 } },
    ];

    const byStatusPipeline: PipelineStage[] = [
      { $match: baseFilter },
      { $group: { _id: { source: '$source', status: '$norm.status' }, count: { $sum: 1 } } },
      { $match: { '_id.status': { $nin: [null, ''] } } },
      { $sort: { count: -1 } },
      { $limit: 30 },
    ];
    const bySitePipeline: PipelineStage[] = [
      { $match: { ...siteFilter, assignedSite: { $nin: [null, ''] } } },
      { $group: { _id: { site: '$assignedSite', source: '$source' }, count: { $sum: 1 } } },
      { $sort: { count: -1 } },
    ];

    const [total, bySource, byDay, byStatus, bySite] = await Promise.all([
      this.orderModel.countDocuments(baseFilter),
      this.orderModel.aggregate(bySourcePipeline),
      this.orderModel.aggregate(byDayPipeline),
      this.orderModel.aggregate(byStatusPipeline),
      this.orderModel.aggregate(bySitePipeline),
    ]);

    return {
      total,
      knownSources: Object.values(PROFILES).map((p) => ({ key: p.key, name: p.name })),
      bySource: bySource.map((s) => ({ source: s._id, count: s.count, lastSeenAt: s.lastSeenAt })),
      byDay: byDay.map((d) => ({ day: d._id.day, source: d._id.source, count: d.count })),
      byStatus: byStatus.map((s) => ({
        source: s._id.source,
        status: s._id.status,
        count: s.count,
      })),
      bySite: bySite.map((s) => ({ site: s._id.site, source: s._id.source, count: s.count })),
    };
  }

  /**
   * 导出 CSV。
   * mode=order 一行一个订单，商品列合并成一段文本
   * mode=item  一行一个商品，订单信息重复填充，方便做发货/生产统计
   */
  async exportCsv(query: QueryDto): Promise<string> {
    const filter: any = {};
    if (query.source) filter.source = query.source;
    if (query.status) filter['norm.status'] = query.status;

    const docs = await this.orderModel.find(filter).sort({ orderTime: -1 }).limit(50000).lean();
    if (!docs.length) return '\uFEFF没有数据\n';

    const normKeys = new Set<string>();
    docs.forEach((d) => Object.keys(d.norm || {}).forEach((k) => normKeys.add(k)));
    const ordered = orderNormKeys([...normKeys], query.source);

    const itemMode = query.mode === 'item';
    const itemKeys = new Set<string>();
    docs.forEach((d) => (d.items || []).forEach((i) => Object.keys(i).forEach((k) => itemKeys.add(k))));
    const itemCols = [...itemKeys];

    const header = itemMode
      ? ['采集源', ...ordered.map((k) => NORM_LABELS[k] || k), ...itemCols.map((k) => `商品_${k}`)]
      : ['采集源', ...ordered.map((k) => NORM_LABELS[k] || k), '商品明细', '最近采集'];

    const lines = [header.map(csvCell).join(',')];

    for (const doc of docs) {
      const normCells = ordered.map((k) => doc.norm?.[k] ?? '');
      if (itemMode) {
        const items = doc.items?.length ? doc.items : [{}];
        for (const item of items) {
          lines.push(
            [doc.source, ...normCells, ...itemCols.map((k) => item[k] ?? '')]
              .map(csvCell)
              .join(','),
          );
        }
      } else {
        const itemText = (doc.items || [])
          .map((i) => `${i.title || ''}${i.sku ? ` [${i.sku}]` : ''}${i.qty ? ` ×${i.qty}` : ''}`)
          .join(' | ');
        lines.push(
          [
            doc.source,
            ...normCells,
            itemText,
            doc.lastSeenAt ? formatTime(doc.lastSeenAt) : '',
          ]
            .map(csvCell)
            .join(','),
        );
      }
    }
    return '\uFEFF' + lines.join('\r\n');
  }

  async remove(id: string) {
    await this.orderModel.deleteOne({ _id: id });
    return { ok: true };
  }

  private buildEncode(parts: EncodeParts, source?: string): string | null {
    const keys: EncodePartKey[] = source === 'obrase'
      ? ['factoryCode', 'material', 'model', 'color', 'imageFileName']
      : ['material', 'model', 'color', 'imageFileName'];
    const values = keys.map((key) => key === 'imageFileName'
      ? [parts.imageFileName, parts.giftMaterial].filter(Boolean).join('★')
      : parts[key]);
    return values.some(Boolean) ? values.join('-') : null;
  }

  private emptyEncodeParts(): EncodeParts {
    return { factoryCode: '', material: '', model: '', color: '', imageFileName: '', giftMaterial: '', shippingTemplate: '' };
  }

  private countrySiteName(country: unknown): string {
    const value = normalized(country);
    // 先复用国家别名解析：可正确把“德国(DE)”归成“德国”。
    // 不能单纯以长度过滤中文名，否则“德国”等两字国家会被遗漏。
    const keys = countryKeys(country);
    return COUNTRY_SITE_LABELS.find((item) => item.countries.some((candidate) =>
      keys.includes(candidate) || candidate === value || (candidate.length >= 3 && value.includes(candidate)),
    ))?.site || '';
  }

  /**
   * 根据收货国家归属主数据站点。优先匹配用户新增的“国家站点”，
   * 再回退到既有的欧洲等区域站点，因此新增德国站点后会覆盖欧洲站点的兜底归属。
   */
  private siteForCountry(country: unknown, sites: Array<{ name?: string; enabled?: boolean }>): string {
    const countryValues = countryKeys(country).map(normalized).filter(Boolean);
    const directSite = sites.find((site) => {
      const siteKey = normalized(site.name).replace(/站点$/, '');
      return siteKey.length >= 2 && countryValues.some((value) => value === siteKey || value.includes(siteKey) || siteKey.includes(value));
    });
    return directSite?.name || this.countrySiteName(country);
  }

  private primaryRawItem(order: any, index = 0): any {
    const raw = order.raw || {};
    return raw.goodsList?.[index] || raw.orders?.[index] || raw.items?.[index] || raw.orderItems?.[index] || raw.productList?.[index] || {};
  }

  /**
   * 商品 SKU 是可复用编码规则的业务主键。
   * 同一平台的不同店铺可能存在相同商品 ID，因此店铺也必须参与识别。
   */
  private productRuleIdentity(order: any, itemIndex: number, rawItem?: any, item?: any) {
    const raw = rawItem || this.primaryRawItem(order, itemIndex);
    const currentItem = item || order.items?.[itemIndex] || {};
    const isObrase = order.source === 'obrase';
    const salesSite = String(order.salesSite || order.norm?.shop || order.raw?.shopName || order.raw?.platformShopName || '').trim();
    const productId = String(isObrase
      ? (raw.numIid || currentItem.itemId)
      : (raw.id || currentItem.itemId)
      || '').trim();
    const skuId = String(isObrase
      ? (raw.skuId || currentItem.skuId)
      : (raw.platformSkuId || currentItem.skuId)
      || '').trim();
    // 少数历史订单没有店铺字段，仍可按平台 + 商品ID + SKUID 复用；新订单有店铺时会更严格隔离。
    if (!order.source || !productId || !skuId) return null;
    return { source: String(order.source), salesSite, productId, skuId };
  }

  /** 当前订单的原始材质编码。多鸿与汉森字段不同，统一到一个用于校验的字符串。 */
  private materialSourceCode(order: any, rawItem: any, item: any): string {
    if (order.source === 'obrase') {
      return String(rawItem?.sourceOutSkuId || rawItem?.outerIid || rawItem?.outerSkuId || item?.skuCode || '').trim();
    }
    return String(rawItem?.outerId || rawItem?.mappingSkuCode || item?.skuCode || '').trim();
  }

  /** 中文材质名的字数应与海外平台材质编码中的字母数一致；未取到任一侧时不做异常判断。 */
  private materialLengthCheck(sourceCode: unknown, materialName: unknown, confirmed = false): MaterialLengthCheck {
    const code = String(sourceCode || '').trim();
    const name = String(materialName || '').trim();
    const codeLetterCount = (code.match(/[A-Za-z]/g) || []).length;
    const materialChineseCount = (name.match(/[\u3400-\u9fff]/g) || []).length;
    return {
      sourceCode: code,
      codeLetterCount,
      materialName: name,
      materialChineseCount,
      matched: codeLetterCount && materialChineseCount ? codeLetterCount === materialChineseCount : null,
      confirmed,
    };
  }

  private productRuleParts(parts: EncodeParts): ProductRuleParts {
    return {
      material: parts.material || '',
      model: parts.model || '',
      color: parts.color || '',
      imageFileName: parts.imageFileName || '',
      giftMaterial: parts.giftMaterial || '',
    };
  }

  /**
   * 订单编码采用可解释的主数据检索：编码精确命中 → 机型/兼容机型评分 → 颜色别名 → 已匹配图片 → 面单模板。
   * 词义差异由兼容机型和颜色别名承接，避免让不可控的大模型直接决定生产字段。
   */
  async autoEncode(id: string, itemId?: string) {
    const order = await this.orderModel.findById(id).lean();
    if (!order) throw new NotFoundException('订单不存在');
    const parts = this.emptyEncodeParts();
    // 新数据始终以子单为处理单元；未传 itemId 的旧调用自动落到第一件，兼容历史接口。
    const resolvedItemId = itemId || String(order.items?.[0]?.itemId || '').trim() || undefined;
    const itemIndex = resolvedItemId ? (order.items || []).findIndex((item: any) => String(item?.itemId || '') === resolvedItemId) : 0;
    if (itemIndex < 0) throw new NotFoundException('子单不存在或已更新，请刷新订单后重试');
    const rawItem = this.primaryRawItem(order, itemIndex);
    const item = order.items?.[itemIndex] || {};
    const isObrase = order.source === 'obrase';
    const ruleIdentity = this.productRuleIdentity(order, itemIndex, rawItem, item);
    // 汉森使用 outerId；多鸿优先 sourceOutSkuId，缺失时改用 outerIid / outerSkuId。
    // 同时保留所有候选串参与材质判断，兼容前后带随机内容的 SKU。
    const materialSources = isObrase
      ? [rawItem.sourceOutSkuId, rawItem.outerIid, rawItem.outerSkuId, item.skuId, item.skuCode]
      : [rawItem.outerId, rawItem.mappingSkuCode, item.skuCode];
    const outerId = materialSources.map((value) => String(value || '').trim()).find(Boolean) || '';
    const materialSourceCode = this.materialSourceCode(order, rawItem, item);
    const propertyParts = splitSkuProperties(rawItem.skuPropertiesName || item.sku || '');
    const currentSpecification = String((isObrase ? (rawItem.skuPropertiesName || item.sku) : (rawItem.specification || item.sku)) || '').trim();
    const giftMaterialCode = isObrase ? '' : hansenGiftMaterialCode(currentSpecification);
    const modelCode = isObrase
      ? propertyParts.model
      : String(rawItem.modelCode || item.modelCode || '').trim();
    const colorCode = isObrase
      ? propertyParts.color
      : String(rawItem.colorCode || item.colorCode || '').trim();
    const country = String(order.norm?.country || order.raw?.receiverCountry || '').trim();
    const platform = String(order.raw?.platformType || order.norm?.channel || order.source || '').trim();

    const [sites, materials, giftMaterials, shippingRules, confirmedRule] = await Promise.all([
      this.salesSiteModel.find({ enabled: { $ne: false } }).lean(),
      this.materialModel.find({ enabled: { $ne: false }, $or: [{ type: 'material' }, { type: { $exists: false } }] }).lean(),
      this.materialModel.find({ enabled: { $ne: false }, type: 'gift' }).lean(),
      this.shippingRuleModel.find({ enabled: { $ne: false } }).lean(),
      ruleIdentity ? this.productSkuEncodingRuleModel.findOne(ruleIdentity).lean() : Promise.resolve(null),
    ]);
    const siteLabel = this.siteForCountry(country, sites);
    const site = sites.find((row: any) => normalized(row.name) === normalized(siteLabel)) || null;
    // 同一 SKU 的原始编码或规格发生变化时，不可静默复用旧人工规则；回退自动匹配并等待再次确认。
    const ruleChanged = Boolean(confirmedRule && (
      (String((confirmedRule as any).originalCode || '').trim() && normalized((confirmedRule as any).originalCode) !== normalized(materialSourceCode))
      || (String((confirmedRule as any).specification || '').trim() && normalized((confirmedRule as any).specification) !== normalized(currentSpecification))
    ));
    const applicableRule = confirmedRule && !ruleChanged ? confirmedRule : null;
    const factory = site?.factoryId
      ? await this.factoryModel.findById(site.factoryId, { code: 1 }).lean()
      : null;
    // 多鸿的首段必须来自“国家 → 站点工厂 → 工厂编码”的主数据映射，
    // 例如 保加利亚(BG) 会被归入欧洲站点，再取欧洲站点绑定工厂的编码。
    if (order.source === 'obrase') parts.factoryCode = String((factory as any)?.code || '').trim();
    const materialText = materialSources.map((value) => String(value || '')).filter(Boolean).join(' | ');
    const upperOuterId = materialText.toUpperCase();
    const outerTokens = upperOuterId.split(/[^A-Z0-9]+/).filter((value) => /[A-Z]/.test(value));
    const normalizedMaterialText = normalized(materialText);
    const materialMatches = applicableRule ? [] : materials.filter((row: any) => {
      const codes = [row.code, ...(row.codeAliases || [])].map((value) => String(value).toUpperCase());
      const names = [row.name, ...(row.aliases || [])].map(normalized).filter((value) => value.length >= 2);
      return codes.some((code) => outerTokens.includes(code) || upperOuterId.includes(code))
        || names.some((name) => normalizedMaterialText.includes(name));
    });
    let material: any = materialMatches[0] || null;
    if (applicableRule) {
      // 人工确认的商品规则优先于文本猜测；工厂和面单不在这里套用，仍按当前国家/站点重算。
      const ruleParts = (applicableRule as any).parts || {};
      for (const key of ['material', 'model', 'color', 'imageFileName', 'giftMaterial'] as const) parts[key] = String(ruleParts[key] || '').trim();
      material = parts.material
        ? materials.find((row: any) => String(row.name) === parts.material) || null
        : null;
    } else if (material) {
      parts.material = material.name;
    }

    let selectedSpec: any = null;
    let selectedModelScore = 0;
    let selectedColorScore = 0;
    if (!applicableRule && site?.factoryId && materialMatches.length) {
      const specs = await this.specModel.find({
        factoryId: site.factoryId,
        materialId: { $in: materialMatches.map((row: any) => row._id) },
        enabled: { $ne: false },
      }).populate('materialId', 'name').lean();
      const queryModel = normalizedModel(modelCode);
      const queryColor = normalizedColor(colorCode);
      for (const spec of specs as any[]) {
        const modelAliases = [spec.model, ...(spec.compatibleModels || []), ...String(spec.compatibleModel || '').split(/[,，、;；/\n]/)]
          .map(normalizedModel)
          .filter(Boolean);
        const modelScore = Math.max(0, ...modelAliases.map((value) => modelMatchScore(queryModel, value)));
        const colorAliases = String(spec.color || '').split(/[,，、;；/\n]/).map(normalizedColor).filter(Boolean);
        const colorScore = Math.max(0, ...colorAliases.map((value) => colorMatchScore(queryColor, value)));
        const score = modelScore * 0.75 + colorScore * 0.25;
        if (score > selectedModelScore * 0.75 + selectedColorScore * 0.25) {
          selectedSpec = spec;
          selectedModelScore = modelScore;
          selectedColorScore = colorScore;
        }
      }
      if (selectedSpec && selectedModelScore >= 0.62) {
        parts.material = selectedSpec.materialId?.name || parts.material;
        parts.model = selectedSpec.model || '';
        if (selectedColorScore >= 0.62) parts.color = selectedSpec.color || '';
      }
    }

    // 汉森赠品不参与产品规格匹配，仅按“+”后的赠品编码在独立赠品主数据中精确检索。
    // 赠品材质作为图片段的第二个组成部分保存，最终输出时由 buildEncode 拼成“图片名★赠品材质”。
    const normalizedGiftCode = giftMaterialCode.toUpperCase();
    const giftMaterial = !applicableRule && normalizedGiftCode
      ? giftMaterials.find((row: any) => [row.code, ...(row.codeAliases || [])]
        .some((code) => String(code || '').trim().toUpperCase() === normalizedGiftCode)) || null
      : null;
    if (giftMaterial) parts.giftMaterial = String((giftMaterial as any).name || '').trim();

    // 只有高置信自动命中或人工确认后的本地匹配图才能进入生产编码。
    // review 状态仅代表“有候选待人工选择”，绝不能把候选第一名带入图片段。
    if (!applicableRule || !parts.imageFileName) {
      parts.imageFileName = item.matchConfirmed || item.matchStatus === 'matched' || (!resolvedItemId && (order.matchConfirmed || order.matchStatus === 'matched'))
        ? fileNameOf(item.matchImage || order.matchImage)
        : '';
    }
    const countryValues = countryKeys(country);
    const platformValues = platformKeys(platform);
    const siteValue = normalized(siteLabel);
    const shippingRule = shippingRules
      .map((rule: any) => {
        // 面单规则必须以订单真实的平台类型与国家推导出的站点作为范围；
        // 不能用订单自身的 source/channel 参与“规则平台”比较，否则所有 TikTok
        // 订单都会误把任意规则视为平台匹配。
        const platformScore = platformValues.includes(normalized(rule.platform)) ? 1 : 0;
        const siteScore = !normalized(rule.site) || normalized(rule.site) === siteValue ? 1 : 0;
        const ruleCountries = [rule.countryName, rule.countryCode, ...(rule.countryAliases || [])].flatMap(countryKeys).filter(Boolean);
        const countryScore = ruleCountries.some((value) => countryValues.includes(value)) ? 1 : (!ruleCountries.length ? 0.5 : 0);
        return { rule, platformScore, siteScore, countryScore, score: platformScore + siteScore + countryScore };
      })
      .filter((item) => item.platformScore && item.siteScore && item.countryScore)
      // 国家明确匹配优先于站点内的默认规则；其余并列时保持规则创建顺序。
      .sort((left, right) => right.countryScore - left.countryScore)[0]?.rule;
    if (shippingRule) parts.shippingTemplate = shippingRule.templateName || '';

    const encode = this.buildEncode(parts, order.source);
    const materialLengthCheck = this.materialLengthCheck(materialSourceCode, parts.material, Boolean(applicableRule));
    const encodeMatch = {
      auto: true,
      source: { outerId, modelCode, colorCode, receiverCountry: country, platformType: platform },
      site: site ? { id: String(site._id), name: site.name, factoryId: String(site.factoryId || ''), factoryCode: parts.factoryCode } : null,
      materialMatched: material ? { id: String(material._id), code: material.code, name: material.name } : null,
      giftMatched: giftMaterialCode ? {
        sourceCode: giftMaterialCode,
        id: giftMaterial ? String((giftMaterial as any)._id) : '',
        code: giftMaterial ? String((giftMaterial as any).code || '') : '',
        name: parts.giftMaterial || '',
      } : null,
      materialLengthCheck,
      ruleApplied: applicableRule ? {
        id: String((applicableRule as any)._id),
        confirmedAt: (applicableRule as any).confirmedAt,
        identity: ruleIdentity,
      } : null,
      ruleConflict: ruleChanged ? {
        id: String((confirmedRule as any)._id),
        reason: '原始编码或规格已变化',
        previous: { originalCode: (confirmedRule as any).originalCode || '', specification: (confirmedRule as any).specification || '' },
        current: { originalCode: materialSourceCode, specification: currentSpecification },
      } : null,
      specMatched: selectedSpec ? { id: String(selectedSpec._id), modelScore: Number(selectedModelScore.toFixed(3)), colorScore: Number(selectedColorScore.toFixed(3)) } : null,
      shippingRuleMatched: shippingRule ? { id: String(shippingRule._id), templateName: shippingRule.templateName } : null,
      matchedAt: new Date().toISOString(),
    };
    if (resolvedItemId) {
      const items = [...(order.items || [])];
      items[itemIndex] = { ...items[itemIndex], encode, encodeParts: parts, encodeMatch, encodeStatus: encode ? 'encoded' : 'unencoded' };
      await this.orderModel.updateOne({ _id: id }, { $set: { items } });
      return { ok: true, orderId: id, itemId: resolvedItemId, encode, parts, encodeMatch };
    }
    await this.orderModel.updateOne({ _id: id }, { $set: { encode, encodeParts: parts, encodeMatch, encodeStatus: encode ? 'encoded' : 'unencoded' } });
    return { ok: true, orderId: id, encode, parts, encodeMatch };
  }

  async batchAutoEncode(query: QueryDto) {
    const selectedIds = [...new Set((query.ids || []).map((id) => String(id || '').trim()).filter(Boolean))];
    if (!selectedIds.length) throw new BadRequestException('请先勾选需要自动匹配的订单');
    if (selectedIds.length > 500) throw new BadRequestException('单次最多自动匹配 500 条订单');

    const filter: any = {};
    // 批量操作只能处理用户明确勾选的订单，避免因当前筛选范围过大而误处理历史数据。
    filter._id = { $in: selectedIds };
    if (query.source) filter.source = query.source;
    if (query.status) filter['norm.status'] = query.status;
    if (query.salesSite) filter.salesSite = query.salesSite;
    if (query.site) filter.assignedSite = query.site;
    if (query.workflowStatus) filter.workflowStatus = query.workflowStatus;
    if (query.matchStatus) filter.matchStatus = query.matchStatus;
    if (query.country) filter['norm.country'] = query.country;
    if (query.dateFrom || query.dateTo) {
      filter.orderTime = {};
      if (query.dateFrom) filter.orderTime.$gte = new Date(query.dateFrom);
      if (query.dateTo) filter.orderTime.$lte = new Date(query.dateTo);
    }
    if (query.keyword?.trim()) {
      const kw = escapeRegExp(query.keyword.trim());
      const re = new RegExp(kw, 'i');
      filter.$or = [
        { orderNo: re }, { 'norm.trackingNo': re }, { 'norm.buyerName': re }, { 'norm.phone': re },
        { 'norm.city': re }, { 'items.title': re }, { 'items.skuCode': re },
        { $expr: { $regexMatch: { input: { $convert: { input: '$raw', to: 'string', onError: '', onNull: '' } }, regex: kw, options: 'i' } } },
      ];
    }

    const orders = await this.orderModel
      .find(filter, { _id: 1, items: 1 })
      .sort({ orderTime: -1, _id: -1 })
      .limit(selectedIds.length)
      .lean();
    let encoded = 0;
    let unencoded = 0;
    let processed = 0;
    let failed = 0;
    const failures: string[] = [];
    const concurrency = 5;
    for (let index = 0; index < orders.length; index += concurrency) {
      const batch = orders.slice(index, index + concurrency);
      const results = await Promise.all(batch.map(async (order: any) => {
        try {
          const itemIds = (order.items || []).map((item: any) => String(item?.itemId || '').trim()).filter(Boolean);
          const itemResults: any[] = [];
          if (itemIds.length) {
            // 同一主单内的 items 是整体写回，子单编码需串行，避免并发覆盖相邻子单的结果。
            for (const itemId of itemIds) itemResults.push(await this.autoEncode(String(order._id), itemId));
          } else {
            itemResults.push(await this.autoEncode(String(order._id)));
          }
          return { ok: true, encoded: itemResults.filter((item) => Boolean(item.encode)).length, total: itemResults.length };
        } catch (error: any) {
          return { ok: false, id: String(order._id), message: error?.message || '自动匹配失败' };
        }
      }));
      for (const result of results) {
        if (!result.ok) {
          failed += 1;
          if (failures.length < 20) failures.push(`${result.id}：${result.message}`);
        } else {
          processed += result.total;
          encoded += result.encoded;
          unencoded += result.total - result.encoded;
        }
      }
    }
    return { ok: true, total: processed, encoded, unencoded, failed, failures };
  }

  /**
   * 将勾选主单下的每个子单分别沉淀为商品 SKU 规则。
   * 主单只是勾选载体，真正的确认单位始终是子单，避免一单多件互相覆盖。
   */
  async batchConfirmProductSkuEncodingRules(query: QueryDto) {
    const selectedIds = [...new Set((query.ids || []).map((id) => String(id || '').trim()).filter(Boolean))];
    if (!selectedIds.length) throw new BadRequestException('请先勾选需要确认并记住的订单');
    if (selectedIds.length > 500) throw new BadRequestException('单次最多确认 500 条订单');
    const orders = await this.orderModel.find({ _id: { $in: selectedIds } }, { _id: 1, orderNo: 1, items: 1 }).lean();
    let total = 0;
    let confirmed = 0;
    let skipped = 0;
    const skippedReasons: string[] = [];

    // 同一主单内会整体写回 items，必须串行处理子单；不同主单则按小批并行提升速度。
    const concurrency = 5;
    for (let index = 0; index < orders.length; index += concurrency) {
      const results = await Promise.all(orders.slice(index, index + concurrency).map(async (order: any) => {
        const itemIds = (order.items || []).map((item: any) => String(item?.itemId || '').trim()).filter(Boolean);
        const targets = itemIds.length ? itemIds : [undefined];
        const local = { total: targets.length, confirmed: 0, skipped: 0, reasons: [] as string[] };
        for (const itemId of targets) {
          try {
            await this.confirmProductSkuEncodingRule(String(order._id), itemId);
            local.confirmed += 1;
          } catch (error: any) {
            local.skipped += 1;
            if (local.reasons.length < 10) local.reasons.push(`订单 ${order.orderNo || order._id}${itemId ? ` / 子单 ${itemId}` : ''}：${error?.message || '确认失败'}`);
          }
        }
        return local;
      }));
      for (const result of results) {
        total += result.total;
        confirmed += result.confirmed;
        skipped += result.skipped;
        skippedReasons.push(...result.reasons);
      }
    }
    return { ok: true, total, confirmed, skipped, skippedReasons: skippedReasons.slice(0, 20) };
  }

  private async learnCompatibleModel(order: any, parts: EncodeParts) {
    const rawItem = this.primaryRawItem(order);
    const item = order.items?.[0] || {};
    const originalModel = order.source === 'obrase'
      ? splitSkuProperties(rawItem.skuPropertiesName || item.sku || '').model
      : String(rawItem.modelCode || item.modelCode || '').trim();
    if (!originalModel || !parts.model || normalizedModel(originalModel) === normalizedModel(parts.model)) {
      return { added: 0, reason: '订单原始机型为空，或与已选工厂机型相同' };
    }

    const sites = await this.salesSiteModel.find({ enabled: { $ne: false } }).lean();
    const siteLabel = this.siteForCountry(order.norm?.country || order.raw?.receiverCountry || order.raw?.idCard || '', sites);
    const site = sites.find((row: any) => normalized(row.name) === normalized(siteLabel));
    const material = await this.materialModel.findOne({ name: parts.material, enabled: { $ne: false } }).lean();
    if (!site?.factoryId || !material) {
      return { added: 0, reason: '未能定位订单对应的工厂或材质主数据' };
    }

    const specs = await this.specModel.find({
      factoryId: { $in: [site.factoryId, String(site.factoryId)] },
      materialId: { $in: [(material as any)._id, String((material as any)._id)] },
      enabled: { $ne: false },
    }).lean();
    // 用户已选工厂机型可能来自下拉框，也可能直接输入；使用严格标准化/核心号匹配定位实际规格。
    const targetSpecs = (specs as any[]).filter((spec) => modelMatchScore(parts.model, spec.model) >= 0.96);
    let added = 0;
    for (const spec of targetSpecs) {
      const existing = [
        ...(spec.compatibleModels || []),
        ...String(spec.compatibleModel || '').split(/[,，、;；/\n]/),
      ].map((value) => String(value).trim()).filter(Boolean);
      if (existing.some((value) => normalizedModel(value) === normalizedModel(originalModel))) continue;
      await this.specModel.updateOne({ _id: spec._id }, { $set: { compatibleModels: [...new Set([...existing, originalModel])] } });
      added += 1;
    }
    return {
      added,
      originalModel,
      factoryModel: parts.model,
      reason: targetSpecs.length ? undefined : '未找到对应的工厂产品规格',
    };
  }

  async updateEncode(id: string, input: Record<string, unknown>, learnCompatibleModel = false, itemId?: string) {
    const order = await this.orderModel.findById(id).lean();
    if (!order) throw new NotFoundException('订单不存在');
    const parts = this.emptyEncodeParts();
    for (const key of ENCODE_PART_KEYS) parts[key] = String(input?.[key] || '').trim();
    const encode = this.buildEncode(parts, order.source);
    const itemIndex = itemId
      ? (order.items || []).findIndex((item: any) => String(item?.itemId || '').trim() === itemId)
      : 0;
    if (itemId && itemIndex < 0) throw new NotFoundException('子单不存在或已更新，请刷新订单后重试');
    const rawItem = this.primaryRawItem(order, itemIndex);
    const currentItem = order.items?.[itemIndex] || {};
    // 人工修改后重新校验，不沿用旧规则的“已确认”状态；用户需明确点击“确认并记住”才会更新商品规则。
    const materialLengthCheck = this.materialLengthCheck(this.materialSourceCode(order, rawItem, currentItem), parts.material);
    if (itemId) {
      const items = [...(order.items || [])];
      const encodeMatch = {
        ...(items[itemIndex]?.encodeMatch || {}),
        manualUpdatedAt: new Date().toISOString(),
        materialLengthCheck,
        ruleApplied: null,
      };
      items[itemIndex] = {
        ...items[itemIndex],
        encode,
        encodeParts: parts,
        encodeStatus: encode ? 'encoded' : 'unencoded',
        encodeMatch,
      };
      await this.orderModel.updateOne({ _id: id }, { $set: { items } });
      return { ok: true, orderId: id, itemId, encode, parts, encodeMatch };
    }
    const encodeMatch = {
      ...(order.encodeMatch || {}),
      manualUpdatedAt: new Date().toISOString(),
      materialLengthCheck,
      ruleApplied: null,
    };
    await this.orderModel.updateOne({ _id: id }, { $set: { encode, encodeParts: parts, encodeStatus: encode ? 'encoded' : 'unencoded', encodeMatch } });
    const compatibilityLearning = learnCompatibleModel ? await this.learnCompatibleModel(order, parts) : undefined;
    return { ok: true, orderId: id, encode, parts, encodeMatch, compatibilityLearning };
  }

  /**
   * 将当前子单最终确认的商品级编码段沉淀为 SKU 规则。
   * 同一 SKU 再次确认时覆盖旧结果，使规则始终反映最后一次人工确认。
   */
  async confirmProductSkuEncodingRule(id: string, itemId?: string) {
    const order = await this.orderModel.findById(id).lean();
    if (!order) throw new NotFoundException('订单不存在');
    const resolvedItemId = itemId || String(order.items?.[0]?.itemId || '').trim() || undefined;
    const itemIndex = resolvedItemId
      ? (order.items || []).findIndex((item: any) => String(item?.itemId || '').trim() === resolvedItemId)
      : 0;
    if (itemIndex < 0) throw new NotFoundException('子单不存在或已更新，请刷新订单后重试');
    const rawItem = this.primaryRawItem(order, itemIndex);
    const item = order.items?.[itemIndex] || {};
    const identity = this.productRuleIdentity(order, itemIndex, rawItem, item);
    if (!identity) throw new BadRequestException('当前子单缺少商品ID或SKUID，暂时无法建立可复用的商品编码规则');
    const itemParts = item.encodeParts && Object.keys(item.encodeParts).length ? item.encodeParts : undefined;
    const parts: EncodeParts = {
      ...this.emptyEncodeParts(),
      ...(itemParts || (!resolvedItemId ? order.encodeParts : {}) || {}),
    };
    if (!parts.material) throw new BadRequestException('请先完成材质匹配后再确认并记住');

    const materialLengthCheck = this.materialLengthCheck(this.materialSourceCode(order, rawItem, item), parts.material, true);
    const isObrase = order.source === 'obrase';
    const title = String(rawItem?.tittle || rawItem?.title || item.title || '').trim();
    const specification = String((isObrase ? (rawItem?.skuPropertiesName || item.sku) : (rawItem?.specification || item.sku)) || '').trim();
    const originalCode = this.materialSourceCode(order, rawItem, item);
    const now = new Date();
    const rule = await this.productSkuEncodingRuleModel.findOneAndUpdate(
      identity,
      {
        $set: {
          ...identity,
          originalCode,
          specification,
          title,
          parts: this.productRuleParts(parts),
          materialLengthCheck,
          confirmedAt: now,
        },
      },
      { upsert: true, new: true, setDefaultsOnInsert: true },
    ).lean();
    const encodeMatch = {
      ...(item.encodeMatch || order.encodeMatch || {}),
      materialLengthCheck,
      ruleApplied: { id: String((rule as any)._id), confirmedAt: now.toISOString(), identity },
      ruleConfirmedAt: now.toISOString(),
    };
    const encode = this.buildEncode(parts, order.source);
    if (resolvedItemId) {
      const items = [...(order.items || [])];
      items[itemIndex] = { ...items[itemIndex], encode, encodeParts: parts, encodeMatch, encodeStatus: encode ? 'encoded' : 'unencoded' };
      await this.orderModel.updateOne({ _id: id }, { $set: { items } });
      return { ok: true, orderId: id, itemId: resolvedItemId, encode, parts, encodeMatch, rule: { id: String((rule as any)._id), identity } };
    }
    await this.orderModel.updateOne({ _id: id }, { $set: { encode, encodeParts: parts, encodeMatch, encodeStatus: encode ? 'encoded' : 'unencoded' } });
    return { ok: true, orderId: id, encode, parts, encodeMatch, rule: { id: String((rule as any)._id), identity } };
  }

  /** 取消当前子单对应 SKU 的人工确认，让后续订单重新进入自动匹配流程。 */
  async removeProductSkuEncodingRule(id: string, itemId?: string) {
    const order = await this.orderModel.findById(id).lean();
    if (!order) throw new NotFoundException('订单不存在');
    const resolvedItemId = itemId || String(order.items?.[0]?.itemId || '').trim() || undefined;
    const itemIndex = resolvedItemId
      ? (order.items || []).findIndex((item: any) => String(item?.itemId || '').trim() === resolvedItemId)
      : 0;
    if (itemIndex < 0) throw new NotFoundException('子单不存在或已更新，请刷新订单后重试');
    const rawItem = this.primaryRawItem(order, itemIndex);
    const item = order.items?.[itemIndex] || {};
    const identity = this.productRuleIdentity(order, itemIndex, rawItem, item);
    if (!identity) throw new BadRequestException('当前子单缺少商品ID或SKUID，无法定位确认规则');
    const removed = await this.productSkuEncodingRuleModel.findOneAndDelete(identity).lean();
    const itemParts = item.encodeParts && Object.keys(item.encodeParts).length ? item.encodeParts : undefined;
    const parts: EncodeParts = { ...this.emptyEncodeParts(), ...(itemParts || (!resolvedItemId ? order.encodeParts : {}) || {}) };
    const encode = this.buildEncode(parts, order.source);
    const encodeMatch = {
      ...(item.encodeMatch || order.encodeMatch || {}),
      ruleApplied: null,
      ruleCancelledAt: new Date().toISOString(),
    };
    if (resolvedItemId) {
      const items = [...(order.items || [])];
      items[itemIndex] = { ...items[itemIndex], encode, encodeParts: parts, encodeMatch, encodeStatus: encode ? 'encoded' : 'unencoded' };
      await this.orderModel.updateOne({ _id: id }, { $set: { items } });
      return { ok: true, removed: Boolean(removed), orderId: id, itemId: resolvedItemId, encode, parts, encodeMatch };
    }
    await this.orderModel.updateOne({ _id: id }, { $set: { encode, encodeParts: parts, encodeMatch, encodeStatus: encode ? 'encoded' : 'unencoded' } });
    return { ok: true, removed: Boolean(removed), orderId: id, encode, parts, encodeMatch };
  }

  async clear(source?: string) {
    const filter = source ? { source } : {};
    const res = await this.orderModel.deleteMany(filter);
    return { ok: true, deleted: res.deletedCount };
  }

  /**
   * 工作流状态流转（人工触发）。
   * 校验目标状态合法且从当前状态可达，避免非法跳变。
   */
  async transition(id: string, to: string): Promise<{ ok: boolean; from: string; to: string }> {
    if (!(WORKFLOW_STATES as readonly string[]).includes(to)) {
      throw new BadRequestException(`非法工作流状态: ${to}`);
    }
    const doc = await this.orderModel.findById(id).lean();
    if (!doc) throw new NotFoundException('订单不存在');
    const from = doc.workflowStatus || 'pending_review';
    if (from !== to && !WORKFLOW_TRANSITIONS[from]?.includes(to)) {
      throw new BadRequestException(`不允许从「${WORKFLOW_LABELS[from] || from}」直接流转到「${WORKFLOW_LABELS[to] || to}」`);
    }
    const update: any = { workflowStatus: to };
    if (to === 'pushed') update.encodeStatus = 'pushed';
    if (to === 'pending_review') update.encodeStatus = doc.encode ? 'encoded' : 'unencoded';
    await this.orderModel.updateOne({ _id: id }, { $set: update });
    this.logger.log(`订单 ${id} 工作流: ${from} → ${to}`);
    return { ok: true, from, to };
  }

  /**
   * 用最新的 profile 规则重算历史数据。
   * 调整过字段映射后不用重新采集，跑一次这个就行。
   */
  async reprocess(source?: string) {
    const filter = source ? { source } : {};
    const docs = await this.orderModel.find(filter).lean();
    const [shippingRules, sites] = await Promise.all([
      this.shippingRuleModel.find({ enabled: { $ne: false } }).lean(),
      this.salesSiteModel.find({ enabled: { $ne: false } }, { name: 1 }).lean(),
    ]);
    let changed = 0;
    const ops: any[] = [];

    for (const doc of docs) {
      const profile = getProfile(doc.source);
      const orderNo = pickOrderNo(doc.raw, profile);
      const salesSiteRaw = profile?.salesSiteKey ? readPath(doc.raw, profile.salesSiteKey) : null;
      const salesSite =
        salesSiteRaw != null && String(salesSiteRaw).trim() !== ''
          ? String(salesSiteRaw).trim()
          : null;
      const norm = buildNorm(doc.raw, profile?.normMap);
      const next = {
        orderNo,
        orderTime: pickOrderTime(doc.raw, profile),
        salesSite,
        assignedSite: this.siteForCountry(norm?.country || doc.raw?.receiverCountry || doc.raw?.idCard || '', sites) || null,
        norm,
        ...this.shippingTemplate(salesSite, doc.source, norm, buildItems(doc.raw, profile), shippingRules),
        items: buildItems(doc.raw, profile),
        contentHash: contentHashOf(doc.raw, profile),
      };
      ops.push({ updateOne: { filter: { _id: doc._id }, update: { $set: next, $unset: { shippingTemplateCode: '' } } } });
      changed++;
    }

    if (ops.length) await this.orderModel.bulkWrite(ops, { ordered: false });
    return { ok: true, processed: changed };
  }
}

/** 默认列在前，其余按字母序 */
function orderNormKeys(keys: string[], source?: string): string[] {
  const preferred = (source && getProfile(source)?.defaultColumns) || [
    'orderNo',
    'status',
    'orderTime',
    'buyerName',
    'country',
    'trackingNo',
  ];
  const head = preferred.filter((k) => keys.includes(k));
  const tail = keys.filter((k) => !head.includes(k)).sort();
  return [...head, ...tail];
}

function formatTime(value: any): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

function scoreField(f: { coverage: number; sample: any }): number {
  const hasValue = f.sample !== undefined && f.sample !== null && f.sample !== '';
  return f.coverage + (hasValue ? 1 : 0);
}

function csvCell(value: any): string {
  if (value === null || value === undefined) return '';
  const text = typeof value === 'object' ? JSON.stringify(value) : String(value);
  return `"${text.replace(/"/g, '""')}"`;
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
