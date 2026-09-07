import { Controller, Delete, Get, Param } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { ProductSkuEncodingRule, ProductSkuEncodingRuleDocument } from './schemas/product-sku-encoding-rule.schema';

/** 已确认商品 SKU 规则的维护入口；新增/更新统一从订单页“确认并记住”产生。 */
@Controller('api/product-sku-encoding-rules')
export class ProductSkuEncodingRulesController {
  constructor(
    @InjectModel(ProductSkuEncodingRule.name) private readonly model: Model<ProductSkuEncodingRuleDocument>,
  ) {}

  @Get()
  list() {
    return this.model.find().sort({ confirmedAt: -1, updatedAt: -1 }).lean();
  }

  @Delete(':id')
  remove(@Param('id') id: string) {
    return this.model.findByIdAndDelete(id).lean();
  }
}
