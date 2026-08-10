import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

/* ============ 销售站点 salesSites（需求1 站点定义） ============ */
@Schema({ collection: 'salesSites', timestamps: true })
export class SalesSite {
  /** 站点编码：1=多鸿 2=汉森 */
  @Prop({ required: true, unique: true })
  code: string;

  /** 站点名称：多鸿 / 汉森 */
  @Prop({ required: true })
  name: string;

  /** 对应采集源：obrase / hosonshop */
  @Prop({ required: true })
  source: string;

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
