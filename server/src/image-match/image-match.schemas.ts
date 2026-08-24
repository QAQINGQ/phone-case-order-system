import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type ImageIndexDocument = HydratedDocument<ImageIndex>;
export type ImageConfigDocument = HydratedDocument<ImageConfig>;

/**
 * 图片索引：浏览器端把本地图库每张图缩成 8×8 灰度后上报，
 * 后端统一算平均哈希(aHash)存这里。图片本体不落后端。
 */
@Schema({ collection: 'image_index', timestamps: true })
export class ImageIndex {
  /** 图库标识（前端选择的文件夹 id，每次扫描同一标识覆盖式重建） */
  @Prop({ required: true, index: true })
  galleryId: string;

  /** 相对图库根目录的路径，如 新品/ABC.jpg */
  @Prop({ required: true })
  relPath: string;

  /** 文件名（不含目录） */
  @Prop({ required: true })
  fileName: string;

  /** 64 位平均哈希，16 进制字符串 */
  @Prop({ required: true, index: true })
  hash: string;

  /** 本地图库绝对路径（仅本地索引模式使用，不对外展示） */
  @Prop({ default: '' })
  absPath: string;

  /** 256 位灰度哈希（16×16），用于更细的二次重排 */
  @Prop({ default: '' })
  hash16: string;

  /** 64 位差值哈希，补充边缘/纹理判断 */
  @Prop({ default: '' })
  dHash: string;

  /** 16×16 标准化灰度向量，0-255 */
  @Prop({ type: [Number], default: [] })
  gray16: number[];

  /** 4×4 RGB 颜色向量，0-255 */
  @Prop({ type: [Number], default: [] })
  color16: number[];

  /** CLIP 语义向量（512 维 L2 归一化），featureVersion>=3 时生成 */
  @Prop({ type: [Number], default: [] })
  embedding: number[];

  /** 图片宽度 */
  @Prop({ default: 0 })
  width: number;

  /** 图片高度 */
  @Prop({ default: 0 })
  height: number;

  /** 特征版本，后续切 CLIP/FAISS 时可增量重建 */
  @Prop({ default: 1 })
  featureVersion: number;

  /** 文件字节大小 */
  @Prop({ required: true })
  size: number;

  /** 文件修改时间(ms)，用于增量判断是否变化 */
  @Prop({ required: true })
  mtimeMs: number;
}

export const ImageIndexSchema = SchemaFactory.createForClass(ImageIndex);
ImageIndexSchema.index({ galleryId: 1, relPath: 1 }, { unique: true });

/** 图片匹配配置，单文档（key 固定 main） */
@Schema({ collection: 'image_config', timestamps: true })
export class ImageConfig {
  @Prop({ required: true, unique: true, default: 'main' })
  key: string;

  /** 图库标识（前端文件夹 id，仅用于区分） */
  @Prop({ default: '' })
  galleryId: string;

  /** 图库名称（展示用） */
  @Prop({ default: '' })
  galleryName: string;

  /** 本地图库根路径（方案 B：本地索引服务） */
  @Prop({ default: '' })
  rootPath: string;

  /** 索引模式：browser = 旧浏览器句柄模式，local = 本地后端读取路径 */
  @Prop({ default: 'browser' })
  indexMode: string;

  /** 匹配阈值：汉明距离 ≤ 该值视为命中（0-64，越小越严格） */
  @Prop({ default: 10 })
  maxDistance: number;

  /** 综合分达到该值且领先明显时自动匹配 */
  @Prop({ default: 0.84 })
  autoThreshold: number;

  /** 综合分达到该值时进入待确认；低于该值仍会保留候选给人工查看 */
  @Prop({ default: 0.45 })
  reviewThreshold: number;
}

export const ImageConfigSchema = SchemaFactory.createForClass(ImageConfig);
