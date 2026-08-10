/** 插件抓到的一次真实请求，主动翻页时按这个模板重放 */
export interface RequestTemplate {
  method: string;
  url: string;
  headers: Record<string, string>;
  body: string | null;
  bodyType: 'json' | 'form' | 'none';
  capturedAt: string;
}

export interface PagingHint {
  /** 候选页码字段名，按优先级 */
  pageKeys: string[];
  /** 候选每页条数字段名 */
  sizeKeys: string[];
  /** 首页页码，多数是 1，少数是 0 */
  pageStart: number;
  /** 主动拉取时使用的每页条数 */
  pageSize: number;
  /** 安全上限，防止死循环 */
  maxPages: number;
}

export interface SiteConfig {
  key: string;
  name: string;
  /** content script 匹配范围 */
  matches: string[];
  /** 登录页地址，若未登录时需要先打开登录页 */
  loginUrl?: string;
  /** 订单页地址，主动拉取时若无已打开标签页则打开它 */
  pageUrl: string;
  /** 目标接口 URL 里包含的特征串 */
  apiIncludes: string[];
  paging: PagingHint;
  /** 用于判断登录页或订单页的辅助 URL 片段 */
  loginPathIncludes?: string[];
  /** 订单页就绪后页面中会出现的元素选择器 */
  readySelector?: string;
  /** 需要自动关闭的弹窗/遮罩选择器 */
  dismissSelectors?: string[];
}

export interface Settings {
  /** 后端地址，如 http://localhost:4000 */
  apiBase: string;
  /** 与后端 .env 里的 API_KEY 一致 */
  apiKey: string;
  /** 总开关 */
  enabled: boolean;
  /** 各站点单独开关 */
  siteEnabled: Record<string, boolean>;
  /** 定时主动拉取间隔（分钟），0 表示关闭 */
  autoPullMinutes: number;
  /** 主动拉取每页条数 */
  pullPageSize: number;
  /** 每页之间的随机延迟区间（毫秒） */
  pullDelayMin: number;
  pullDelayMax: number;
}

export interface SiteState {
  lastInterceptAt: number | null;
  lastPullAt: number | null;
  lastError: string | null;
  totalUploaded: number;
  hasTemplate: boolean;
  pulling: boolean;
  pullProgress: { page: number; fetched: number; total: number } | null;
}

/** 页面注入脚本 -> content script 的消息 */
export interface CapturedPayload {
  source: 'ORDER_COLLECTOR_INJECTED';
  kind: 'API_RESPONSE';
  api: string;
  method: string;
  headers: Record<string, string>;
  body: string | null;
  bodyType: 'json' | 'form' | 'none';
  status: number;
  response: any;
  pageUrl: string;
  at: number;
}
