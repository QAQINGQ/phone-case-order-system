import type { PagingHint, RequestTemplate } from './types';

export interface PagedRequest {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: string | null;
  /** 页码参数最终写到了哪里，用于日志排查 */
  location: 'query' | 'body-json' | 'body-form' | 'query-added';
  pageKey: string;
  sizeKey: string | null;
}

/**
 * 基于「页面上抓到的真实请求」派生出第 N 页的请求。
 *
 * 这样做的好处是不用逆向站点的签名/加密参数：token、时间戳、业务筛选条件
 * 全部原样保留，只替换页码和每页条数。
 */
export function buildPagedRequest(
  template: RequestTemplate,
  hint: PagingHint,
  pageNo: number,
  pageSize: number,
): PagedRequest {
  const url = new URL(template.url);
  const query = url.searchParams;

  const headers = { ...template.headers };
  let body = template.body;

  // 1) 页码在 URL query 里（hosonshop 的 ?current=1&size=500 就是这种）
  const queryPageKey = hint.pageKeys.find((k) => query.has(k));
  if (queryPageKey) {
    query.set(queryPageKey, String(pageNo));
    const querySizeKey = hint.sizeKeys.find((k) => query.has(k));
    if (querySizeKey) query.set(querySizeKey, String(pageSize));
    url.search = query.toString();
    return {
      url: url.toString(),
      method: template.method,
      headers,
      body,
      location: 'query',
      pageKey: queryPageKey,
      sizeKey: querySizeKey || null,
    };
  }

  // 2) 页码在 JSON body 里
  if (template.bodyType === 'json' && body) {
    try {
      const json = JSON.parse(body);
      const hit = setNested(json, hint.pageKeys, pageNo);
      if (hit) {
        const sizeHit = setNested(json, hint.sizeKeys, pageSize);
        return {
          url: url.toString(),
          method: template.method,
          headers,
          body: JSON.stringify(json),
          location: 'body-json',
          pageKey: hit,
          sizeKey: sizeHit,
        };
      }
    } catch {
      /* body 不是合法 JSON，继续往下走 */
    }
  }

  // 3) 页码在表单 body 里（.do 接口常见）
  if (template.bodyType === 'form' && body) {
    const form = new URLSearchParams(body);
    const formPageKey = hint.pageKeys.find((k) => form.has(k));
    if (formPageKey) {
      form.set(formPageKey, String(pageNo));
      const formSizeKey = hint.sizeKeys.find((k) => form.has(k));
      if (formSizeKey) form.set(formSizeKey, String(pageSize));
      return {
        url: url.toString(),
        method: template.method,
        headers,
        body: form.toString(),
        location: 'body-form',
        pageKey: formPageKey,
        sizeKey: formSizeKey || null,
      };
    }
  }

  // 4) 原请求里压根没有分页参数，按约定补一组到 query 上
  query.set(hint.pageKeys[0], String(pageNo));
  query.set(hint.sizeKeys[0], String(pageSize));
  url.search = query.toString();
  return {
    url: url.toString(),
    method: template.method,
    headers,
    body,
    location: 'query-added',
    pageKey: hint.pageKeys[0],
    sizeKey: hint.sizeKeys[0],
  };
}

/** 在对象里按候选键名找到第一个存在的键并赋值，最多下探两层 */
function setNested(obj: any, candidates: string[], value: number): string | null {
  if (!obj || typeof obj !== 'object') return null;
  for (const key of candidates) {
    if (Object.prototype.hasOwnProperty.call(obj, key)) {
      obj[key] = value;
      return key;
    }
  }
  for (const [k, v] of Object.entries(obj)) {
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      for (const key of candidates) {
        if (Object.prototype.hasOwnProperty.call(v, key)) {
          (v as any)[key] = value;
          return `${k}.${key}`;
        }
      }
    }
  }
  return null;
}

export function randomDelay(min: number, max: number): Promise<void> {
  const ms = min + Math.random() * Math.max(0, max - min);
  return new Promise((resolve) => setTimeout(resolve, ms));
}
