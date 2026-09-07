import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  Param,
  Post,
  Put,
  Query,
  Res,
} from '@nestjs/common';
import type { Response } from 'express';
import { OrdersService } from './orders.service';
import { QueryDto, UploadDto } from './dto/upload.dto';

@Controller('api/orders')
export class OrdersController {
  constructor(private readonly orders: OrdersService) {}

  /** 插件上报采集数据（批量） */
  @Post('upload')
  upload(@Body() dto: UploadDto) {
    return this.orders.upload(dto);
  }

  /** 分页查询 */
  @Get()
  list(@Query() query: QueryDto) {
    return this.orders.list(query);
  }

  /** 字段探测：返回该源出现过的所有字段与样例值 */
  @Get('fields')
  fields(@Query('source') source?: string) {
    return this.orders.fields(source);
  }

  /** 状态 / 国家 / 承运商 / 店铺 等枚举值，供后台下拉筛选 */
  @Get('facets')
  facets(@Query('source') source?: string) {
    return this.orders.facets(source);
  }

  @Get('stats')
  stats(@Query() query: QueryDto) {
    return this.orders.stats(query);
  }

  @Get('export')
  @Header('Content-Type', 'text/csv; charset=utf-8')
  async export(@Query() query: QueryDto, @Res() res: Response) {
    const csv = await this.orders.exportCsv(query);
    const name = `orders-${query.source || 'all'}-${Date.now()}.csv`;
    res.setHeader('Content-Disposition', `attachment; filename="${name}"`);
    res.send(csv);
  }

  @Delete('clear')
  clear(@Query('source') source?: string) {
    return this.orders.clear(source);
  }

  /** 用当前 profile 重算历史数据的标准化字段/子单/内容哈希（改了画像后不用重新采集） */
  @Post('reprocess')
  reprocess(@Body('source') source?: string) {
    return this.orders.reprocess(source);
  }

  /** 工作流状态流转（人工） */
  @Post(':id/transition')
  transition(@Param('id') id: string, @Body('to') to: string) {
    return this.orders.transition(id, to);
  }

  /** 按用户在订单页明确勾选的订单批量重算编码 */
  @Post('encode/auto/batch')
  batchAutoEncode(@Body() query: QueryDto) {
    return this.orders.batchAutoEncode(query);
  }

  /** 按勾选订单批量确认商品 SKU 编码规则；一单多件会逐个子单保存。 */
  @Post('encode/confirm-rule/batch')
  batchConfirmProductSkuEncodingRules(@Body() query: QueryDto) {
    return this.orders.batchConfirmProductSkuEncodingRules(query);
  }

  /** 按订单原始字段、主数据和本地匹配图自动生成订单编码 */
  @Post(':id/encode/auto')
  autoEncode(@Param('id') id: string, @Body('itemId') itemId?: string) {
    return this.orders.autoEncode(id, String(itemId || '').trim() || undefined);
  }

  /** 人工修正订单编码或独立面单模板 */
  @Put(':id/encode')
  updateEncode(@Param('id') id: string, @Body() body: Record<string, unknown>) {
    return this.orders.updateEncode(
      id,
      (body.parts || {}) as Record<string, unknown>,
      Boolean(body.learnCompatibleModel),
      String(body.itemId || '').trim() || undefined,
    );
  }

  /** 人工确认当前商品 SKU 的编码结果，并沉淀为后续订单可复用的规则 */
  @Post(':id/encode/confirm-rule')
  confirmProductSkuEncodingRule(@Param('id') id: string, @Body('itemId') itemId?: string) {
    return this.orders.confirmProductSkuEncodingRule(id, String(itemId || '').trim() || undefined);
  }

  /** 取消当前商品 SKU 的确认规则 */
  @Delete(':id/encode/confirm-rule')
  removeProductSkuEncodingRule(@Param('id') id: string, @Body('itemId') itemId?: string) {
    return this.orders.removeProductSkuEncodingRule(id, String(itemId || '').trim() || undefined);
  }

  @Delete(':id')
  remove(@Param('id') id: string) {
    return this.orders.remove(id);
  }
}
