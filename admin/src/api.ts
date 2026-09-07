import axios from 'axios';

const TOKEN_KEY = 'collector_token';
const BASE_KEY = 'collector_api_base';

export function getApiBase(): string {
  return localStorage.getItem(BASE_KEY) || '';
}

export function setApiBase(base: string) {
  localStorage.setItem(BASE_KEY, base.replace(/\/$/, ''));
}

export function getToken(): string {
  return localStorage.getItem(TOKEN_KEY) || '';
}

export function setToken(token: string) {
  localStorage.setItem(TOKEN_KEY, token);
}

export function clearToken() {
  localStorage.removeItem(TOKEN_KEY);
}

/** 把电商站点图片地址转成经过后端代理的地址，规避防盗链 */
export function imgProxy(url?: string | null): string {
  if (!url) return '';
  const base = getApiBase();
  return `${base}/api/image-proxy?url=${encodeURIComponent(url)}`;
}

/** 本地图库图片预览：后端只读取已配置图库根目录下的相对路径 */
export function localImageUrl(relPath?: string | null): string {
  if (!relPath) return '';
  const base = getApiBase();
  return `${base}/api/image-match/local-image?relPath=${encodeURIComponent(relPath)}`;
}

export const http = axios.create({ timeout: 60_000 });

http.interceptors.request.use((config) => {
  const base = getApiBase();
  if (base && config.url?.startsWith('/api')) {
    config.baseURL = base;
  }
  const token = getToken();
  if (token) config.headers.Authorization = `Bearer ${token}`;
  return config;
});

http.interceptors.response.use(
  (res) => res,
  (err) => {
    if (err?.response?.status === 401 && !location.hash.includes('/login')) {
      clearToken();
      location.hash = '#/login';
    }
    return Promise.reject(err);
  },
);

export interface OrderRow {
  _id: string;
  source: string;
  orderNo: string | null;
  orderTime: string | null;
  salesSite: string | null;
  workflowStatus: string;
  pusher: string | null;
  isFirstOrder?: boolean;
  encode?: string | null;
  encodeStatus?: string;
  encodeParts?: { factoryCode?: string; material?: string; model?: string; color?: string; imageFileName?: string; giftMaterial?: string; shippingTemplate?: string };
  encodeMatch?: Record<string, any>;
  matchImage?: string | null;
  matchStatus?: string;
  matchSimilarity?: number | null;
  matchHash?: string | null;
  matchCandidates?: any[];
  matchConfidenceGap?: number | null;
  matchConfirmed?: boolean;
  norm: Record<string, any>;
  items: any[];
  raw: Record<string, any>;
  contentHash: string;
  collectMode: string;
  firstSeenAt: string;
  lastSeenAt: string;
  lastChangedAt?: string;
  updateCount: number;
  /** 多件订单中当前正在展示的子单标识，仅用于前端编辑定位。 */
  subItemId?: string;
}

export interface FieldInfo {
  key: string;
  label?: string;
  coverage: number;
  sample: any;
  kind?: 'norm' | 'raw';
}

export interface FieldsResp {
  source: string;
  sampledDocs: number;
  defaultColumns: string[];
  labels: Record<string, string>;
  normFields: FieldInfo[];
  rawFields: FieldInfo[];
}

export interface FacetResp {
  status: { value: string; count: number; source?: string }[];
  country: { value: string; count: number }[];
  carrier: { value: string; count: number }[];
  shop: { value: string; count: number }[];
  salesSite: { value: string; count: number }[];
  workflowStatus: { value: string; count: number }[];
}

/** 主数据通用 CRUD 工厂 */
function crudApi(base: string) {
  return {
    list: (params?: Record<string, unknown>) => http.get(base, { params }).then((r) => r.data),
    create: (body: any) => http.post(base, body).then((r) => r.data),
    update: (id: string, body: any) => http.put(`${base}/${id}`, body).then((r) => r.data),
    remove: (id: string) => http.delete(`${base}/${id}`).then((r) => r.data),
  };
}

export const api = {
  login: (username: string, password: string) =>
    http.post('/api/auth/login', { username, password }).then((r) => r.data),

  orders: (params: Record<string, any>) =>
    http
      .get<{ items: OrderRow[]; total: number; page: number; pageSize: number }>('/api/orders', {
        params,
      })
      .then((r) => r.data),

  fields: (source?: string) =>
    http.get<FieldsResp>('/api/orders/fields', { params: { source } }).then((r) => r.data),

  facets: (source?: string) =>
    http.get<FacetResp>('/api/orders/facets', { params: { source } }).then((r) => r.data),

  stats: (params: Record<string, any> = {}) => http.get('/api/orders/stats', { params }).then((r) => r.data),

  sources: () => http.get('/api/sources').then((r) => r.data),

  saveSource: (key: string, body: any) =>
    http.put(`/api/sources/${key}`, body).then((r) => r.data),

  removeOrder: (id: string) => http.delete(`/api/orders/${id}`).then((r) => r.data),

  clearSource: (source?: string) =>
    http.delete('/api/orders/clear', { params: { source } }).then((r) => r.data),

  reprocess: (source?: string) =>
    http.post('/api/orders/reprocess', source ? { source } : {}).then((r) => r.data),

  transition: (id: string, to: string) =>
    http.post(`/api/orders/${id}/transition`, { to }).then((r) => r.data),

  autoEncode: (id: string, itemId?: string) => http.post(`/api/orders/${id}/encode/auto`, { itemId }).then((r) => r.data),

  batchAutoEncode: (query: Record<string, unknown>) =>
    http.post('/api/orders/encode/auto/batch', query, { timeout: 10 * 60_000 }).then((r) => r.data),

  updateEncode: (id: string, parts: Record<string, string>, learnCompatibleModel = false, itemId?: string) =>
    http.put(`/api/orders/${id}/encode`, { parts, learnCompatibleModel, itemId }).then((r) => r.data),

  confirmProductSkuEncodingRule: (id: string, itemId?: string) =>
    http.post(`/api/orders/${id}/encode/confirm-rule`, { itemId }).then((r) => r.data),

  removeProductSkuEncodingRule: (id: string, itemId?: string) =>
    http.delete(`/api/orders/${id}/encode/confirm-rule`, { data: { itemId } }).then((r) => r.data),

  batchConfirmProductSkuEncodingRules: (ids: string[]) =>
    http.post('/api/orders/encode/confirm-rule/batch', { ids }).then((r) => r.data),

  exportUrl: (source?: string) => {
    const base = getApiBase();
    const query = new URLSearchParams();
    if (source) query.set('source', source);
    return `${base}/api/orders/export?${query.toString()}`;
  },

  exportCsv: async (opts: {
    source?: string;
    status?: string;
    country?: string;
    mode?: 'order' | 'item';
  } = {}) => {
    const res = await http.get('/api/orders/export', {
      params: {
        source: opts.source,
        status: opts.status,
        country: opts.country,
        mode: opts.mode,
      },
      responseType: 'blob',
    });
    const url = URL.createObjectURL(res.data);
    const a = document.createElement('a');
    const tag = [opts.source || 'all', opts.mode || 'order'].join('-');
    a.href = url;
    a.download = `orders-${tag}-${Date.now()}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  },

  /** 主数据 CRUD（M0：销售站点 / 工厂 / 快递规则 / 编码规则） */
  master: {
    salesSites: crudApi('/api/sales-sites'),
    factories: crudApi('/api/factories'),
    materials: crudApi('/api/materials'),
    factoryProductSpecs: {
      list: (factoryId?: string) => http.get('/api/factory-product-specs', { params: { factoryId } }).then((r) => r.data),
      create: (body: any) => http.post('/api/factory-product-specs', body).then((r) => r.data),
      update: (id: string, body: any) => http.put(`/api/factory-product-specs/${id}`, body).then((r) => r.data),
      remove: (id: string) => http.delete(`/api/factory-product-specs/${id}`).then((r) => r.data),
    },
    importFactoryProductSpecs: (factoryId: string, fileName: string, base64: string) =>
      http.post('/api/factory-product-specs/import', { factoryId, fileName, base64 }, { timeout: 10 * 60_000 }).then((r) => r.data),
    downloadFactoryProductSpecTemplate: async () => {
      const anchor = document.createElement('a');
      const base = import.meta.env.BASE_URL || '/';
      anchor.href = `${base}factory-product-spec-import-template.xlsx`;
      anchor.download = '工厂产品规格导入模板.xlsx';
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
    },
    shippingTemplateRules: crudApi('/api/shipping-template-rules'),
    productSkuEncodingRules: crudApi('/api/product-sku-encoding-rules'),
    importShippingTemplateRules: (fileName: string, base64: string) =>
      http.post('/api/shipping-template-rules/import', { fileName, base64 }, { timeout: 10 * 60_000 }).then((r) => r.data),
    downloadShippingTemplateImportTemplate: async () => {
      const response = await http.get('/api/shipping-template-rules/import-template', { responseType: 'blob' });
      const url = URL.createObjectURL(response.data);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = '国家面单模板导入模板.xlsx';
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      URL.revokeObjectURL(url);
    },
    shippingTemplateNameSimilarity: (name: string, excludeId?: string) =>
      http.get('/api/shipping-template-rules/name-similarity', { params: { name, excludeId } }).then((r) => r.data),
    materialCodePreview: (name: string) =>
      http.get('/api/materials/code-preview', { params: { name } }).then((r) => r.data),
    importMaterials: (fileName: string, base64: string, type: 'material' | 'gift' = 'material') =>
      http.post('/api/materials/import', { fileName, base64, type }, { timeout: 10 * 60_000 }).then((r) => r.data),
    downloadMaterialImportTemplate: async () => {
      const anchor = document.createElement('a');
      const base = import.meta.env.BASE_URL || '/';
      anchor.href = `${base}material-code-import-template.xlsx`;
      anchor.download = '材质编码导入模板.xlsx';
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
    },
    importExcel: (fileName: string, base64: string) =>
      http.post('/api/master-data/import', { fileName, base64 }, { timeout: 10 * 60_000 }).then((r) => r.data),
    downloadImportTemplate: async () => {
      const anchor = document.createElement('a');
      const base = import.meta.env.BASE_URL || '/';
      anchor.href = `${base}site-factory-import-template.xlsx`;
      anchor.download = '站点工厂关系导入模板.xlsx';
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
    },
    courierRules: crudApi('/api/courier-rules'),
    encodeRules: crudApi('/api/encode-rules'),
  },

  /** 图片匹配（图库哈希索引 + 订单匹配） */
  imageMatch: {
    config: () => http.get('/api/image-match/config').then((r) => r.data),
    saveConfig: (body: {
      galleryId?: string;
      galleryName?: string;
      rootPath?: string;
      indexMode?: string;
      maxDistance?: number;
      autoThreshold?: number;
      reviewThreshold?: number;
    }) =>
      http.put('/api/image-match/config', body).then((r) => r.data),
    saveLocalGallery: (body: { rootPath: string; galleryName?: string; autoThreshold?: number; reviewThreshold?: number }) =>
      http.put('/api/image-match/local-gallery', body).then((r) => r.data),
    pickLocalFolder: (initialPath?: string) => http.post('/api/image-match/pick-local-folder', { initialPath }).then((r) => r.data),
    uploadAndConfirm: (orderId: string, file: File) => {
      const form = new FormData();
      form.append('orderId', orderId);
      form.append('file', file);
      return http.post('/api/image-match/upload-confirm', form, { timeout: 2 * 60_000 }).then((r) => r.data);
    },
    startIndex: () => http.post('/api/image-match/index/start').then((r) => r.data),
    indexProgress: () => http.get('/api/image-match/index/progress').then((r) => r.data),
    cancelIndex: () => http.post('/api/image-match/index/cancel').then((r) => r.data),
    ingest: (galleryId: string, files: { relPath: string; fileName: string; gray: number[]; size: number; mtimeMs: number }[]) =>
      http
        .post('/api/image-match/ingest', { galleryId, files }, { timeout: 10 * 60_000 })
        .then((r) => r.data),
    stats: () => http.get('/api/image-match/stats').then((r) => r.data),
    clearIndex: () => http.delete('/api/image-match/index').then((r) => r.data),
    matchUrl: (url: string) => http.post('/api/image-match/match-url', { url }).then((r) => r.data),
    matchOrder: (orderId: string, itemId?: string) =>
      http.post('/api/image-match/match-order', { orderId, itemId }, { timeout: 60_000 }).then((r) => r.data),
    matchOrders: (orderIds: string[]) =>
      http.post('/api/image-match/match-orders', { orderIds }, { timeout: 10 * 60_000 }).then((r) => r.data),
    candidates: (orderId: string, itemId?: string) => http.get(`/api/image-match/candidates/${orderId}`, { params: { itemId } }).then((r) => r.data),
    confirm: (orderId: string, relPath: string, itemId?: string) => http.post('/api/image-match/confirm', { orderId, relPath, itemId }).then((r) => r.data),
    reject: (orderId: string) => http.post('/api/image-match/reject', { orderId }).then((r) => r.data),
    dismiss: (orderId: string) => http.post('/api/image-match/dismiss', { orderId }).then((r) => r.data),
    undo: (orderId: string, itemId?: string) => http.post('/api/image-match/undo', { orderId, itemId }).then((r) => r.data),
  },
};
