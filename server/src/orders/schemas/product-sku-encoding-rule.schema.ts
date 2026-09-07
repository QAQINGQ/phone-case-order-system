import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

/**
 * 已由人工确认的商品 SKU 编码档案。
 *
 * 订单只是一次交易记录；真正可复用的是同一平台、店铺、商品和 SKU
 * 对应的生产编码结果。因此该档案以商品 SKU 为唯一主体，而不是订单号。
 */
@Schema({ collection: 'productSkuEncodingRules', timestamps: true, minimize: false })
export class ProductSkuEncodingRule {
  @Prop({ required: true, index: true })
  source: string;

  @Prop({ required: true, default: '', index: true })
  salesSite: string;

  @Prop({ required: true, index: true })
  productId: string;

  @Prop({ required: true, index: true })
  skuId: string;

  /** 供人工核对和识别平台侧商品信息变化，不作为唯一键。 */
  @Prop({ default: '' })
  originalCode: string;

  @Prop({ default: '' })
  specification: string;

  @Prop({ default: '' })
  title: string;

  /** 材质、机型、颜色、已确认图片等商品级编码段。 */
  @Prop({ type: Object, default: {} })
  parts: Record<string, string>;

  /** 确认时的长度校验结果；不一致也可由人工明确确认。 */
  @Prop({ type: Object, default: {} })
  materialLengthCheck: Record<string, any>;

  @Prop({ type: Date, default: Date.now })
  confirmedAt: Date;
}

export type ProductSkuEncodingRuleDocument = HydratedDocument<ProductSkuEncodingRule>;
export const ProductSkuEncodingRuleSchema = SchemaFactory.createForClass(ProductSkuEncodingRule);

// 同一商品规格仅保留一条当前确认规则；再次确认即更新为最新人工结果。
ProductSkuEncodingRuleSchema.index({ source: 1, salesSite: 1, productId: 1, skuId: 1 }, { unique: true });
