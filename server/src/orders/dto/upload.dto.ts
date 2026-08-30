import { IsArray, IsIn, IsOptional, IsString, MaxLength } from 'class-validator';

export class UploadDto {
  @IsString()
  @MaxLength(64)
  source: string;

  @IsOptional()
  @IsString()
  pageUrl?: string;

  @IsOptional()
  @IsString()
  apiUrl?: string;

  @IsOptional()
  @IsIn(['intercept', 'pull', 'manual'])
  collectMode?: 'intercept' | 'pull' | 'manual';

  /** 推单人员（随插件同步时记录） */
  @IsOptional()
  @IsString()
  @MaxLength(64)
  pusher?: string;

  /** 接口原始响应体，后端自行抽取记录数组 */
  @IsOptional()
  payload?: any;

  /** 插件已抽好的记录数组，优先级高于 payload */
  @IsOptional()
  @IsArray()
  records?: any[];

  /** 顺带上报本次真实请求，供后台主动翻页复用 */
  @IsOptional()
  requestTemplate?: {
    method: string;
    url: string;
    headers: Record<string, string>;
    body: string | null;
    bodyType: 'json' | 'form' | 'none';
  };
}

export class QueryDto {
  /** 批量操作时由用户在订单页明确勾选的订单 ID；为空时禁止批量处理。 */
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  ids?: string[];

  @IsOptional()
  @IsString()
  source?: string;

  @IsOptional()
  @IsString()
  keyword?: string;

  @IsOptional()
  @IsString()
  status?: string;

  @IsOptional()
  @IsString()
  salesSite?: string;

  /** 按主数据站点归属筛选；由订单收货国家动态推导，不等同于原始销售店铺 */
  @IsOptional()
  @IsString()
  site?: string;

  @IsOptional()
  @IsString()
  workflowStatus?: string;

  @IsOptional()
  @IsString()
  matchStatus?: string;

  @IsOptional()
  @IsString()
  country?: string;

  @IsOptional()
  @IsString()
  dateFrom?: string;

  @IsOptional()
  @IsString()
  dateTo?: string;

  /** 导出粒度：order = 一行一单，item = 一行一商品 */
  @IsOptional()
  @IsIn(['order', 'item'])
  mode?: 'order' | 'item';

  @IsOptional()
  page?: number;

  @IsOptional()
  pageSize?: number;

  @IsOptional()
  @IsString()
  sortBy?: string;

  @IsOptional()
  @IsIn(['asc', 'desc'])
  sortOrder?: 'asc' | 'desc';
}
