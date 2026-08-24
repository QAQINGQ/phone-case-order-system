import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, PipelineStage } from 'mongoose';
import { Order, OrderDocument } from './schemas/order.schema';
import { Source, SourceDocument } from '../sources/source.schema';
import { ShippingTemplateRule, ShippingTemplateRuleDocument } from '../master/master.schemas';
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
  pending_push: ['pushed', 'exception'],
  pushed: ['done', 'exception'],
  done: ['exception'],
  exception: ['pending_review', 'pending_design', 'pending_push'],
};

@Injectable()
export class OrdersService {
  private readonly logger = new Logger(OrdersService.name);

  constructor(
    @InjectModel(Order.name) private readonly orderModel: Model<OrderDocument>,
    @InjectModel(Source.name) private readonly sourceModel: Model<SourceDocument>,
    @InjectModel(ShippingTemplateRule.name)
    private readonly shippingRuleModel: Model<ShippingTemplateRuleDocument>,
  ) {}

  private shippingTemplate(salesSite: string | null, source: string, norm: Record<string, any>, items: any[], rules: any[]) {
    const comparable = (value: unknown) => String(value ?? '').trim().toLowerCase().replace(/站$/, '');
    const equal = (left: unknown, right: unknown) => comparable(left) === comparable(right);
    const country = norm.country;
    const state = norm.province;
    const channel = norm.channel;
    const materialText = JSON.stringify({ norm, items }).toLowerCase();
    const countryMatches = (rule: any) => [rule.countryCode, rule.countryName, ...(rule.countryAliases || [])].some((value) => equal(value, country));
    const scopedRules = rules.filter((rule) => rule.matchType === 'sitePlatform' && equal(rule.site, salesSite) && (equal(rule.platform, source) || equal(rule.platform, channel)) && countryMatches(rule));
    const matched =
      scopedRules.find((rule) => (rule.applicableMaterials || []).some((value: string) => materialText.includes(String(value).toLowerCase()))) ||
      scopedRules.find((rule) => !(rule.applicableMaterials || []).length) ||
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
    const shippingRules = await this.shippingRuleModel.find({ enabled: { $ne: false } }).lean();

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
      .find({ source, dedupKey: { $in: keys } }, { dedupKey: 1, contentHash: 1 })
      .lean();
    const existingMap = new Map(existing.map((doc) => [doc.dedupKey, doc.contentHash]));

    const ops: any[] = [];
    for (const item of staged.values()) {
      const prevHash = existingMap.get(item.dedupKey);
      const base = {
        source,
        orderNo: item.orderNo,
        orderTime: item.orderTime,
        salesSite: item.salesSite,
        norm: item.norm,
        ...this.shippingTemplate(item.salesSite, source, item.norm, item.items, shippingRules),
        items: item.items,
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
        // 兜底：整条原始记录做正则，慢但能搜到任意字段
        { $expr: { $regexMatch: { input: { $toString: '$raw' }, regex: kw, options: 'i' } } },
      ];
    }

    const sortField = query.sortBy || 'orderTime';
    const sortDir = query.sortOrder === 'asc' ? 1 : -1;
    const sort: any = { [sortField]: sortDir, _id: -1 };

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

    const [status, country, carrier, shop, salesSite, workflow] = await Promise.all([
      this.orderModel.aggregate(build('norm.status')),
      this.orderModel.aggregate(build('norm.country')),
      this.orderModel.aggregate(build('norm.carrier')),
      this.orderModel.aggregate(build('norm.shop')),
      this.orderModel.aggregate(build('salesSite')),
      this.orderModel.aggregate(build('workflowStatus')),
    ]);

    const map = (rows: any[]) => rows.map((r) => ({ value: r._id, count: r.count }));
    return {
      status: map(status),
      country: map(country),
      carrier: map(carrier),
      shop: map(shop),
      salesSite: map(salesSite),
      workflowStatus: map(workflow),
    };
  }

  async stats() {
    const bySourcePipeline: PipelineStage[] = [
      { $group: { _id: '$source', count: { $sum: 1 }, lastSeenAt: { $max: '$lastSeenAt' } } },
      { $sort: { count: -1 } },
    ];

    const since = new Date(Date.now() - 29 * 86400_000);
    const byDayPipeline: PipelineStage[] = [
      { $match: { firstSeenAt: { $gte: since } } },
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
      { $group: { _id: { source: '$source', status: '$norm.status' }, count: { $sum: 1 } } },
      { $match: { '_id.status': { $nin: [null, ''] } } },
      { $sort: { count: -1 } },
      { $limit: 30 },
    ];

    const [total, bySource, byDay, byStatus] = await Promise.all([
      this.orderModel.countDocuments(),
      this.orderModel.aggregate(bySourcePipeline),
      this.orderModel.aggregate(byDayPipeline),
      this.orderModel.aggregate(byStatusPipeline),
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
    const shippingRules = await this.shippingRuleModel.find({ enabled: { $ne: false } }).lean();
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
