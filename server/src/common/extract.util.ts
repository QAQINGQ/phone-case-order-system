import { createHash } from 'crypto';
import type { SourceProfile } from './profiles';

/** 常见分页容器里存放列表的字段名，按优先级排列 */
const LIST_KEYS = [
  'records',
  'list',
  'rows',
  'items',
  'content',
  'dataList',
  'resultList',
  'orderList',
  'data',
  'result',
];

/** 常见总数字段名 */
const TOTAL_KEYS = [
  'total',
  'totalCount',
  'totalNum',
  'totalElements',
  'rowCount',
  'count',
  'recordsTotal',
  'totalRow',
];

/** 常见订单号字段名，按优先级排列 */
const ORDER_NO_KEYS = [
  'orderNo',
  'orderNum',
  'orderNumber',
  'orderCode',
  'orderSn',
  'order_no',
  'order_sn',
  'orderId',
  'order_id',
  'tradeNo',
  'tradeSn',
  'tid',
  'sn',
  'code',
  'no',
  'id',
  '_id',
];

/** 常见时间字段名 */
const TIME_KEYS = [
  'createTime',
  'createdTime',
  'createDate',
  'orderTime',
  'payTime',
  'gmtCreate',
  'create_time',
  'created_at',
  'createdAt',
  'created',
  'addTime',
  'submitTime',
];

function isPlainObject(v: any): v is Record<string, any> {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

function isRecordArray(v: any): boolean {
  return Array.isArray(v) && v.length > 0 && v.every((x) => isPlainObject(x));
}

/** 按 a.b.c 读取嵌套值 */
export function readPath(obj: any, path: string): any {
  if (!path) return undefined;
  return path.split('.').reduce((acc, key) => (acc == null ? undefined : acc[key]), obj);
}

/**
 * 从接口响应里挖出记录数组。
 * 有 profile.listPath 就走精确路径，取不到再回退到自动探测。
 */
export function pickRecords(payload: any, profile?: SourceProfile, maxDepth = 6): any[] {
  if (!payload) return [];

  if (profile?.listPath) {
    const exact = readPath(payload, profile.listPath);
    if (Array.isArray(exact)) return exact.filter(isPlainObject);
  }

  if (isRecordArray(payload)) return payload;
  if (!isPlainObject(payload)) return [];

  const queue: Array<{ node: any; depth: number }> = [{ node: payload, depth: 0 }];
  while (queue.length) {
    const { node, depth } = queue.shift()!;
    if (depth > maxDepth || !isPlainObject(node)) continue;
    for (const key of LIST_KEYS) {
      if (isRecordArray(node[key])) return node[key];
    }
    for (const value of Object.values(node)) {
      if (isPlainObject(value)) queue.push({ node: value, depth: depth + 1 });
    }
  }

  let best: any[] = [];
  let bestScore = 0;
  const walk = (node: any, depth: number) => {
    if (depth > maxDepth || !node || typeof node !== 'object') return;
    if (isRecordArray(node)) {
      const avgKeys =
        node.reduce((sum: number, item: any) => sum + Object.keys(item).length, 0) / node.length;
      const score = node.length * avgKeys;
      if (score > bestScore) {
        bestScore = score;
        best = node;
      }
      return;
    }
    if (Array.isArray(node)) return;
    for (const value of Object.values(node)) walk(value, depth + 1);
  };
  walk(payload, 0);
  return best;
}

/** 读出总记录数 */
export function pickTotal(payload: any, profile?: SourceProfile, fallback = 0): number {
  if (profile?.totalPath) {
    const num = toNumber(readPath(payload, profile.totalPath));
    if (num !== null) return num;
  }
  const queue: any[] = [payload];
  let guard = 0;
  while (queue.length && guard++ < 200) {
    const node = queue.shift();
    if (!isPlainObject(node)) continue;
    for (const key of TOTAL_KEYS) {
      const num = toNumber(node[key]);
      if (num !== null && num >= 0) return num;
    }
    for (const value of Object.values(node)) {
      if (isPlainObject(value)) queue.push(value);
    }
  }
  return fallback;
}

/** 读出总页数，没有就返回 null */
export function pickPageCount(payload: any, profile?: SourceProfile): number | null {
  if (profile?.pageCountPath) {
    const num = toNumber(readPath(payload, profile.pageCountPath));
    if (num !== null) return num;
  }
  for (const key of ['pageCount', 'pages', 'totalPage', 'totalPages', 'pageTotal']) {
    const num = toNumber(readPath(payload, `data.${key}`)) ?? toNumber(payload?.[key]);
    if (num !== null) return num;
  }
  return null;
}

function toNumber(raw: any): number | null {
  const num = typeof raw === 'string' ? Number(raw) : raw;
  return typeof num === 'number' && Number.isFinite(num) ? num : null;
}

/** 从单条记录里取出业务订单号 */
export function pickOrderNo(record: Record<string, any>, profile?: SourceProfile): string | null {
  const candidates = profile?.idKeys?.length ? profile.idKeys : ORDER_NO_KEYS;

  for (const key of candidates) {
    const value = key.includes('.') ? readPath(record, key) : record?.[key];
    if (value !== undefined && value !== null && String(value).trim() !== '') {
      return String(value).trim();
    }
  }

  // 有 profile 时不做模糊匹配，避免误取到别的字段导致去重错乱
  if (profile?.idKeys?.length) return null;

  const normalized = new Map<string, string>();
  for (const key of Object.keys(record || {})) {
    normalized.set(key.toLowerCase().replace(/[_-]/g, ''), key);
  }
  for (const key of ORDER_NO_KEYS) {
    const hit = normalized.get(key.toLowerCase().replace(/[_-]/g, ''));
    if (hit && record[hit] != null && String(record[hit]).trim() !== '') {
      return String(record[hit]).trim();
    }
  }
  return null;
}

/** 从单条记录里取出下单时间 */
export function pickOrderTime(record: Record<string, any>, profile?: SourceProfile): Date | null {
  const candidates = profile?.timeKeys?.length ? profile.timeKeys : TIME_KEYS;
  for (const key of candidates) {
    const value = key.includes('.') ? readPath(record, key) : record?.[key];
    if (value == null || value === '') continue;
    const date = parseDateLoose(value);
    if (date) return date;
  }
  return null;
}

export function parseDateLoose(value: any): Date | null {
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value;
  if (typeof value === 'number') {
    const ms = value < 1e11 ? value * 1000 : value;
    const date = new Date(ms);
    return Number.isNaN(date.getTime()) ? null : date;
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return null;
    if (/^\d{10}$/.test(trimmed)) return new Date(Number(trimmed) * 1000);
    if (/^\d{13}$/.test(trimmed)) return new Date(Number(trimmed));
    // "20260805174633" 这种紧凑格式
    if (/^\d{14}$/.test(trimmed)) {
      const iso = `${trimmed.slice(0, 4)}-${trimmed.slice(4, 6)}-${trimmed.slice(6, 8)}T${trimmed.slice(8, 10)}:${trimmed.slice(10, 12)}:${trimmed.slice(12, 14)}`;
      const date = new Date(iso);
      return Number.isNaN(date.getTime()) ? null : date;
    }
    // "2026-08-07 10:00:00" 在部分环境解析异常，统一转 ISO 风格
    const date = new Date(trimmed.replace(' ', 'T'));
    if (!Number.isNaN(date.getTime())) return date;
    const fallback = new Date(trimmed);
    return Number.isNaN(fallback.getTime()) ? null : fallback;
  }
  return null;
}

/**
 * 内容哈希。
 * profile.volatileKeys 里的字段会被剔除，否则「这一单有没有真的变化」永远判断为真。
 */
export function contentHashOf(record: any, profile?: SourceProfile): string {
  const volatile = new Set(profile?.volatileKeys || []);
  return createHash('sha256').update(canonicalize(record, volatile)).digest('hex');
}

export function stableHash(value: any): string {
  return createHash('sha256').update(canonicalize(value, new Set())).digest('hex');
}

function canonicalize(value: any, skip: Set<string>): string {
  if (value === null || value === undefined) return 'null';
  if (Array.isArray(value)) return `[${value.map((v) => canonicalize(v, skip)).join(',')}]`;
  if (typeof value === 'object') {
    const keys = Object.keys(value)
      .filter((k) => !skip.has(k))
      .sort();
    return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalize(value[k], skip)}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

/** 按映射表把原始记录提炼成统一语义的摘要字段 */
export function buildNorm(
  record: Record<string, any>,
  normMap: Record<string, string[]> = {},
): Record<string, any> {
  const out: Record<string, any> = {};
  for (const [name, candidates] of Object.entries(normMap)) {
    for (const key of candidates) {
      const value = key.includes('.') ? readPath(record, key) : record?.[key];
      if (value === undefined || value === null) continue;
      const text = typeof value === 'object' ? value : String(value).trim();
      if (text === '' || text === 'null') continue;
      // 时间类字段统一解析成 ISO 字符串，避免把 "20260805174633" 这种紧凑格式直接塞进库
      out[name] = TIME_NORM_FIELDS.has(name) ? parseDateLoose(text)?.toISOString() || text : text;
      break;
    }
  }
  return out;
}

/** 会被 buildNorm 当成时间解析的标准化字段名 */
const TIME_NORM_FIELDS = new Set(['orderTime', 'payTime', 'shipTime', 'lastChangedAt']);

/** 抽取子单明细 */
export function buildItems(
  record: Record<string, any>,
  profile?: SourceProfile,
): Array<Record<string, any>> {
  if (!profile?.itemsKey) return [];
  const list = readPath(record, profile.itemsKey);
  if (!Array.isArray(list)) return [];

  return list.filter(isPlainObject).map((item) => {
    const out: Record<string, any> = {};
    for (const [name, candidates] of Object.entries(profile.itemMap || {})) {
      for (const key of candidates) {
        const value = key.includes('.') ? readPath(item, key) : item?.[key];
        if (value === undefined || value === null || String(value).trim() === '') continue;
        let text = String(value).trim();
        // 图片相对路径补成完整域名（防盗链代理也要求绝对地址）
        if (name === 'image' && text.startsWith('/') && profile.imageBase) {
          text = profile.imageBase.replace(/\/$/, '') + text;
        }
        out[name] = text;
        break;
      }
    }
    return out;
  });
}

/** 把嵌套对象拍平成 a.b.c 形式，供后台动态表格列使用 */
export function flattenKeys(record: any, prefix = '', depth = 0, out = new Set<string>()): string[] {
  if (depth > 3 || !isPlainObject(record)) return [...out];
  for (const [key, value] of Object.entries(record)) {
    const full = prefix ? `${prefix}.${key}` : key;
    if (isPlainObject(value)) {
      flattenKeys(value, full, depth + 1, out);
    } else if (Array.isArray(value)) {
      // 子单这类数组不展开成列，标记一下即可
      out.add(full);
    } else {
      out.add(full);
    }
  }
  return [...out];
}
