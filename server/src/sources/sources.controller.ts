import { Body, Controller, Get, Param, Put } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { Source, SourceDocument } from './source.schema';

@Controller('api/sources')
export class SourcesController {
  constructor(@InjectModel(Source.name) private readonly model: Model<SourceDocument>) {}

  @Get()
  list() {
    return this.model.find().sort({ key: 1 }).lean();
  }

  @Get(':key')
  detail(@Param('key') key: string) {
    return this.model.findOne({ key }).lean();
  }

  /** 后台保存字段映射 / 列配置 / 翻页参数 */
  @Put(':key')
  async update(@Param('key') key: string, @Body() body: Partial<Source>) {
    const allowed: any = {};
    for (const field of ['name', 'enabled', 'fieldMap', 'columns', 'paging', 'pageUrl'] as const) {
      if (body[field] !== undefined) allowed[field] = body[field];
    }
    await this.model.updateOne({ key }, { $set: allowed }, { upsert: true });
    return this.model.findOne({ key }).lean();
  }
}
