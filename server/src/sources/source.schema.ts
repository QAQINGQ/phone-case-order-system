import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type SourceDocument = HydratedDocument<Source>;

/**
 * 采集源。除了基础信息，还保存插件在页面上「拦截到的最近一次真实请求」，
 * 主动翻页拉全量时直接复用这份模板，避免手写签名/加密参数。
 */
@Schema({ collection: 'sources', timestamps: true, minimize: false })
export class Source {
  @Prop({ required: true, unique: true })
  key: string;

  @Prop({ required: true })
  name: string;

  @Prop({ default: '' })
  pageUrl: string;

  @Prop({ default: '' })
  apiPattern: string;

  @Prop({ default: true })
  enabled: boolean;

  /** 插件抓到的真实请求模板 */
  @Prop({
    type: Object,
    default: null,
  })
  requestTemplate: {
    method: string;
    url: string;
    headers: Record<string, string>;
    body: string | null;
    bodyType: 'json' | 'form' | 'none';
    capturedAt: string;
  } | null;

  /** 翻页参数所在位置与字段名 */
  @Prop({
    type: Object,
    default: {},
  })
  paging: {
    location?: 'query' | 'body-json' | 'body-form';
    pageKey?: string;
    sizeKey?: string;
    pageStart?: number;
    pageSize?: number;
    maxPages?: number;
  };

  /** 字段映射：统一语义名 -> 原始记录里的字段路径 */
  @Prop({ type: Object, default: {} })
  fieldMap: Record<string, string>;

  /** 后台表格列配置 */
  @Prop({ type: [Object], default: [] })
  columns: Array<{ key: string; title: string; width?: number; visible?: boolean }>;

  @Prop({ type: Date, default: null })
  lastCollectedAt: Date | null;

  @Prop({ default: 0 })
  totalCollected: number;
}

export const SourceSchema = SchemaFactory.createForClass(Source);
