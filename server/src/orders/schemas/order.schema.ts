import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type OrderDocument = HydratedDocument<Order>;

@Schema({ collection: 'orders', timestamps: true, minimize: false })
export class Order {
  /** 采集源标识，如 obrase / hosonshop */
  @Prop({ required: true, index: true })
  source: string;

  /** 去重键：优先业务订单号，取不到时退化为内容哈希 */
  @Prop({ required: true })
  dedupKey: string;

  /** 业务订单号 */
  @Prop({ default: null, index: true })
  orderNo: string | null;

  /** 下单时间 */
  @Prop({ type: Date, default: null, index: true })
  orderTime: Date | null;

  /**
   * 标准化摘要字段。
   * 各站点字段名千差万别，统一到同一套语义名后，
   * 后台的默认列、筛选、搜索、导出才能跨源复用。
   */
  @Prop({ type: Object, default: {} })
  norm: Record<string, any>;

  /** 商品明细（主单下的子单） */
  @Prop({ type: [Object], default: [] })
  items: Array<Record<string, any>>;

  /** 采集来源页面 */
  @Prop({ default: '' })
  pageUrl: string;

  /** 数据来自哪个接口 */
  @Prop({ default: '' })
  apiUrl: string;

  /** intercept = 页面拦截，pull = 后台主动翻页，manual = 手工导入 */
  @Prop({ default: 'intercept' })
  collectMode: string;

  /** 销售站点（按来源从不同字段取：多鸿取 shopName、汉森取 platformShopName） */
  @Prop({ default: null, index: true })
  salesSite: string | null;

  /**
   * 订单收货国家归属到的主数据站点（美国站点、欧洲站点等）。
   * 在入库/重处理时物化保存，列表筛选与统计不再逐条动态解析国家。
   */
  @Prop({ default: null, index: true })
  assignedSite: string | null;

  /** 本地工作流状态：pending_review 待审核 / pending_design 待作图 / pending_push 待推送 / pushed 已推送 / done 完成 / exception 异常 */
  @Prop({ default: 'pending_review', index: true })
  workflowStatus: string;

  /** 推单人员（随插件同步订单时记录） */
  @Prop({ default: null, index: true })
  pusher: string | null;

  /** 是否首单（首单才生成五段编码） */
  @Prop({ default: false, index: true })
  isFirstOrder: boolean;

  /** 五段编码结果 */
  @Prop({ default: null, index: true })
  encode: string | null;

  /** 五段编码明细：材质、机型、颜色、匹配图片文件名、面单模板 */
  @Prop({ type: Object, default: {} })
  encodeParts: Record<string, string>;

  /** 最近一次自动编码的命中说明，便于人工核对和修正 */
  @Prop({ type: Object, default: {} })
  encodeMatch: Record<string, any>;

  /** 编码状态：unencoded 未编码 / encoded 已编码 / pushed 已回传 */
  @Prop({ default: 'unencoded' })
  encodeStatus: string;

  /** 绑定工厂（由店铺绑定解析） */
  @Prop({ default: null, index: true })
  factoryId: string | null;

  /** 匹配快递（由地址规则解析） */
  @Prop({ default: null, index: true })
  courierId: string | null;

  /** 根据平台、国家及州/省规则匹配出的面单模板 */
  @Prop({ default: null, index: true })
  shippingTemplateRuleId: string | null;

  @Prop({ default: null })
  shippingTemplateName: string | null;

  @Prop({ default: null })
  shippingWarehouse: string | null;

  @Prop({ default: null })
  shippingTemplateMatchType: string | null;

  /** 编码回传时间 */
  @Prop({ type: Date, default: null })
  pushbackAt: Date | null;

  /** 图片匹配：匹配到的本地图库相对路径 */
  @Prop({ default: null })
  matchImage: string | null;

  /** 图片匹配状态：pending 未处理 / review 待确认 / unmatched 未匹配 / matched 已匹配 / no_image 无订单图 */
  @Prop({ default: 'pending', index: true })
  matchStatus: string;

  /** 匹配相似度/综合分，越接近 1 越相似 */
  @Prop({ type: Number, default: null })
  matchSimilarity: number | null;

  /** 订单图计算出的哈希（避免重复下载计算） */
  @Prop({ default: null })
  matchHash: string | null;

  /** Top 候选列表，供人工二次确认 */
  @Prop({ type: [Object], default: [] })
  matchCandidates: Array<Record<string, any>>;

  /** Top1 与 Top2 的分数差，差距越大越可信 */
  @Prop({ type: Number, default: null })
  matchConfidenceGap: number | null;

  /** 匹配来源：legacy_ahash / local_multi_feature / clip_faiss 等 */
  @Prop({ default: null })
  matchSource: string | null;

  /** 是否人工确认过匹配结果 */
  @Prop({ default: false })
  matchConfirmed: boolean;

  /** 人工确认时间 */
  @Prop({ type: Date, default: null })
  matchConfirmedAt: Date | null;

  /** 人工标错/拒绝时间 */
  @Prop({ type: Date, default: null })
  matchRejectedAt: Date | null;

  /** 被人工拒绝过的本地图路径（难负样本，供 Siamese 微调训练） */
  @Prop({ type: [String], default: [] })
  matchRejectedImages: string[];

  /** 人工确认时未选中的候选路径（难负样本，供 Siamese 微调训练） */
  @Prop({ type: [String], default: [] })
  matchNegativeSamples: string[];

  /** 最近一次匹配时间 */
  @Prop({ type: Date, default: null })
  matchedAt: Date | null;

  /** 接口返回的原始单条记录，字段不固定 */
  @Prop({ type: Object, required: true })
  raw: Record<string, any>;

  /** 剔除易变字段后的内容哈希，用于判断这一单有没有实质变化 */
  @Prop({ required: true, index: true })
  contentHash: string;

  /** 首次采集时间 */
  @Prop({ type: Date, default: Date.now })
  firstSeenAt: Date;

  /** 最近一次采集到的时间 */
  @Prop({ type: Date, default: Date.now, index: true })
  lastSeenAt: Date;

  /** 内容发生实质变化的次数 */
  @Prop({ default: 0 })
  updateCount: number;

  /** 最近一次实质变化的时间 */
  @Prop({ type: Date, default: null })
  lastChangedAt: Date | null;
}

export const OrderSchema = SchemaFactory.createForClass(Order);

// 同一个源下 dedupKey 唯一，重复采集走 upsert
OrderSchema.index({ source: 1, dedupKey: 1 }, { unique: true });
OrderSchema.index({ source: 1, lastSeenAt: -1 });
OrderSchema.index({ source: 1, orderTime: -1 });
OrderSchema.index({ 'norm.payTime': -1 });
OrderSchema.index({ 'norm.status': 1 });
OrderSchema.index({ 'norm.country': 1 });
OrderSchema.index({ 'norm.trackingNo': 1 });
OrderSchema.index({ salesSite: 1 });
OrderSchema.index({ source: 1, assignedSite: 1, workflowStatus: 1, orderTime: -1 });
OrderSchema.index({ assignedSite: 1, orderTime: -1 });
OrderSchema.index({ workflowStatus: 1 });
OrderSchema.index({ pusher: 1 });
OrderSchema.index({ factoryId: 1 });
OrderSchema.index({ courierId: 1 });
OrderSchema.index({ shippingTemplateRuleId: 1 });
OrderSchema.index({ encode: 1 });
