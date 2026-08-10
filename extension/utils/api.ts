import { getSettings } from './storage';
import type { RequestTemplate } from './types';

export interface UploadPayload {
  source: string;
  pageUrl?: string;
  apiUrl?: string;
  collectMode: 'intercept' | 'pull';
  records: any[];
  requestTemplate?: RequestTemplate;
}

export interface UploadResult {
  source: string;
  received: number;
  inserted: number;
  updated: number;
  unchanged: number;
}

export async function uploadRecords(payload: UploadPayload): Promise<UploadResult> {
  const settings = await getSettings();
  if (!settings.apiBase) throw new Error('未配置后端地址，请到 Options 页面填写');
  if (!settings.apiKey) throw new Error('未配置 API Key，请到 Options 页面填写');

  const res = await fetch(`${settings.apiBase.replace(/\/$/, '')}/api/orders/upload`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Api-Key': settings.apiKey,
    },
    body: JSON.stringify(payload),
  });

  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`上报失败 HTTP ${res.status} ${text.slice(0, 200)}`);
  }
  return res.json();
}

export async function pingBackend(apiBase: string, apiKey: string): Promise<string> {
  const res = await fetch(`${apiBase.replace(/\/$/, '')}/api/orders/stats`, {
    headers: { 'X-Api-Key': apiKey },
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const data = await res.json();
  return `连接正常，后端现有 ${data.total} 条订单`;
}
