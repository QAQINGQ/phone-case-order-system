import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types } from 'mongoose';

/* ============ 销售站点 salesSites（需求1 站点定义） ============ */
@Schema({ collection: 'salesSites', timestamps: true })
export class SalesSite {
  /** 站点编码：1=多鸿 2=汉森 */
  @Prop({ required: true, unique: true })
  code: string;

  /** 站点名称：多鸿 / 汉森 */
  @Prop({ required: true, unique: true })
  name: string;

  /** 对应采集源：obrase / hosonshop */
  @Prop({ required: true })
  source: string;

  /** 一个站点只绑定一家工厂 */
  @Prop({ type: Types.ObjectId, ref: 'Factory', default: null, index: true })
  factoryId: Types.ObjectId | null;

  @Prop({ default: true })
  enabled: boolean;

  @Prop({ default: '' })
  remark: string;
}
export const SalesSiteSchema = SchemaFactory.createForClass(SalesSite);
export type SalesSiteDocument = HydratedDocument<SalesSite>;

/* ============ 工厂 factories（需求5 店铺绑定 + 需求6 工厂资料） ============ */
@Schema({ collection: 'factories', timestamps: true })
export class Factory {
  /** 工厂编码（用于五段编码段值） */
  @Prop({ required: true, unique: true })
  code: string;

  @Prop({ required: true })
  name: string;

  /** 联系方式 */
  @Prop({ default: '' })
  contact: string;

  /** 产品型号（需求6） */
  @Prop({ type: [String], default: [] })
  models: string[];

  /** 颜色（需求6） */
  @Prop({ type: [String], default: [] })
  colors: string[];

  /** 店铺↔工厂绑定：site+shop（需求5） */
  @Prop({
    type: [
      {
        site: { type: String, default: '' },
        shop: { type: String, default: '' },
      },
    ],
    default: [],
  })
  shopBindings: Array<{ site: string; shop: string }>;

  @Prop({ default: '' })
  remark: string;
}
export const FactorySchema = SchemaFactory.createForClass(Factory);
export type FactoryDocument = HydratedDocument<Factory>;

/* ============ 公共材质主数据 ============ */
@Schema({ collection: 'materials', timestamps: true })
export class Material {
  /** material 用于产品规格及订单编码；gift 为独立赠品主数据。 */
  @Prop({ default: 'material', index: true })
  type: 'material' | 'gift';

  /** 中文名称拼音首字母，创建时可由服务端自动生成 */
  @Prop({ required: true, unique: true, uppercase: true, trim: true })
  code: string;

  @Prop({ required: true, unique: true, trim: true })
  name: string;

  @Prop({ type: [String], default: [] })
  aliases: string[];

  @Prop({ type: [String], default: [] })
  codeAliases: string[];

  @Prop({ default: true })
  enabled: boolean;

  @Prop({ default: '' })
  remark: string;
}
export const MaterialSchema = SchemaFactory.createForClass(Material);
export type MaterialDocument = HydratedDocument<Material>;

/* ============ 工厂产品规格（工厂 + 材质 + 机型 + 颜色） ============ */
@Schema({ collection: 'factoryProductSpecs', timestamps: true })
export class FactoryProductSpec {
  @Prop({ type: Types.ObjectId, ref: 'Factory', required: true, index: true })
  factoryId: Types.ObjectId;

  @Prop({ type: Types.ObjectId, ref: 'Material', required: true, index: true })
  materialId: Types.ObjectId;

  @Prop({ required: true, trim: true, index: true })
  model: string;

  /** 兼容旧数据：单个/分隔字符串形式的兼容机型 */
  @Prop({ default: '', trim: true })
  compatibleModel: string;

  /** 电商平台展示/订单传入的多个兼容机型；工厂实际接收的仍是 model */
  @Prop({ type: [String], default: [], index: true })
  compatibleModels: string[];

  @Prop({ required: true, trim: true, index: true })
  color: string;

  @Prop({ default: true })
  enabled: boolean;

  @Prop({ default: '' })
  remark: string;
}
export const FactoryProductSpecSchema = SchemaFactory.createForClass(FactoryProductSpec);
FactoryProductSpecSchema.index(
  { factoryId: 1, materialId: 1, model: 1, color: 1 },
  { unique: true },
);
export type FactoryProductSpecDocument = HydratedDocument<FactoryProductSpec>;

/* ============ 收货国家与快递面单模板 ============ */
@Schema({ collection: 'shippingTemplateRules', timestamps: true })
export class ShippingTemplateRule {
  /** 兼容旧数据：未设置时按国家默认规则处理 */
  @Prop({ enum: ['sitePlatform', 'site', 'platform', 'countryState', 'country'], default: 'sitePlatform', index: true })
  matchType: 'sitePlatform' | 'site' | 'platform' | 'countryState' | 'country';

  /** 在站点+平台范围内，按整国或州/区域匹配 */
  @Prop({ enum: ['country', 'stateRegion'], default: 'country', index: true })
  addressMatchType: 'country' | 'stateRegion';

  @Prop({ default: '', trim: true })
  regionName: string;

  @Prop({ default: '', trim: true })
  warehouse: string;

  /** 留空表示国家默认规则；填写后作为材质例外规则优先匹配 */
  @Prop({ type: [String], default: [] })
  applicableMaterials: string[];

  /** 站点固定模板规则使用，对应订单 salesSite */
  @Prop({ default: '', trim: true })
  site: string;

  /** 平台固定模板规则使用，对应订单 source */
  @Prop({ default: '', trim: true })
  platform: string;

  @Prop({ default: '', uppercase: true, trim: true })
  countryCode: string;

  @Prop({ default: '', trim: true })
  countryName: string;

  @Prop({ type: [String], default: [] })
  countryAliases: string[];

  /** 国家+州/省规则，可同时填写缩写和全称，例如 CA、California */
  @Prop({ type: [String], default: [] })
  states: string[];

  @Prop({ required: true, trim: true })
  templateName: string;

  @Prop({ default: true })
  enabled: boolean;

  @Prop({ default: '' })
  remark: string;
}
export const ShippingTemplateRuleSchema = SchemaFactory.createForClass(ShippingTemplateRule);
export type ShippingTemplateRuleDocument = HydratedDocument<ShippingTemplateRule>;

/* ============ 快递规则 courierRules（需求4 地址↔快递） ============ */
@Schema({ collection: 'courierRules', timestamps: true })
export class CourierRule {
  @Prop({ required: true })
  name: string;

  /** 匹配字段：收货国家 / 省 / 地址关键词 */
  @Prop({ required: true, enum: ['country', 'province', 'addressKeyword'] })
  matchField: 'country' | 'province' | 'addressKeyword';

  /** 匹配算子 */
  @Prop({ default: 'equals', enum: ['equals', 'contains', 'startsWith'] })
  op: 'equals' | 'contains' | 'startsWith';

  /** 匹配值 */
  @Prop({ required: true })
  value: string;

  /** 命中后使用的快递公司 */
  @Prop({ required: true })
  courier: string;

  /** 优先级，数值大优先 */
  @Prop({ default: 0 })
  priority: number;

  @Prop({ default: true })
  enabled: boolean;
}
export const CourierRuleSchema = SchemaFactory.createForClass(CourierRule);
export type CourierRuleDocument = HydratedDocument<CourierRule>;

/* ============ 编码规则 encodeRules（需求2 五段编码，先行建表） ============ */
export type EncodeSegType = 'const' | 'field' | 'seq';

@Schema({ collection: 'encodeRules', timestamps: true })
export class EncodeRule {
  @Prop({ required: true })
  name: string;

  /**
   * 五段编码规则。每段：
   * - seg: 段序号 1-5
   * - type: const(固定值) / field(取订单/商品字段) / seq(自增序号)
   * - value: const 的常量 或 field 的字段路径（siteCode/factoryCode/model/color...）
   */
  @Prop({
    type: [
      {
        seg: { type: Number, required: true },
        label: { type: String, default: '' },
        type: { type: String, enum: ['const', 'field', 'seq'], default: 'const' },
        value: { type: String, default: '' },
      },
    ],
    default: [],
  })
  segments: Array<{ seg: number; label: string; type: EncodeSegType; value: string }>;

  @Prop({ default: true })
  enabled: boolean;
}
export const EncodeRuleSchema = SchemaFactory.createForClass(EncodeRule);
export type EncodeRuleDocument = HydratedDocument<EncodeRule>;
