import type { RequestTemplate, Settings, SiteState } from './types';
import { SITES } from './sites';

export const DEFAULT_SETTINGS: Settings = {
  apiBase: 'http://localhost:4000',
  apiKey: 'change-me-to-a-long-random-string',
  enabled: true,
  siteEnabled: Object.fromEntries(SITES.map((s) => [s.key, true])),
  autoPullMinutes: 0,
  pullPageSize: 0, // 0 = 用站点默认值
  pullDelayMin: 800,
  pullDelayMax: 2200,
};

const emptyState = (): SiteState => ({
  lastInterceptAt: null,
  lastPullAt: null,
  lastError: null,
  totalUploaded: 0,
  hasTemplate: false,
  pulling: false,
  pullProgress: null,
});

export async function getSettings(): Promise<Settings> {
  const stored = await chrome.storage.local.get('settings');
  return { ...DEFAULT_SETTINGS, ...(stored.settings || {}) };
}

export async function saveSettings(patch: Partial<Settings>): Promise<Settings> {
  const next = { ...(await getSettings()), ...patch };
  await chrome.storage.local.set({ settings: next });
  return next;
}

export async function getStates(): Promise<Record<string, SiteState>> {
  const stored = await chrome.storage.local.get('states');
  const states: Record<string, SiteState> = stored.states || {};
  for (const site of SITES) {
    states[site.key] = { ...emptyState(), ...(states[site.key] || {}) };
  }
  return states;
}

export async function patchState(key: string, patch: Partial<SiteState>): Promise<void> {
  const states = await getStates();
  states[key] = { ...states[key], ...patch };
  await chrome.storage.local.set({ states });
}

export async function saveTemplate(key: string, template: RequestTemplate): Promise<void> {
  const stored = await chrome.storage.local.get('templates');
  const templates = stored.templates || {};
  templates[key] = template;
  await chrome.storage.local.set({ templates });
  await patchState(key, { hasTemplate: true });
}

export async function getTemplate(key: string): Promise<RequestTemplate | null> {
  const stored = await chrome.storage.local.get('templates');
  return stored.templates?.[key] || null;
}

/** 最近采集到的样例，方便在 Options 里直接复制 JSON 给字段映射用 */
export async function saveSample(key: string, records: any[]): Promise<void> {
  const stored = await chrome.storage.local.get('samples');
  const samples = stored.samples || {};
  samples[key] = { at: Date.now(), count: records.length, first: records.slice(0, 2) };
  await chrome.storage.local.set({ samples });
}

export async function getSamples(): Promise<Record<string, any>> {
  const stored = await chrome.storage.local.get('samples');
  return stored.samples || {};
}

export async function pushLog(text: string): Promise<void> {
  const stored = await chrome.storage.local.get('logs');
  const logs: Array<{ at: number; text: string }> = stored.logs || [];
  logs.unshift({ at: Date.now(), text });
  await chrome.storage.local.set({ logs: logs.slice(0, 200) });
}

export async function getLogs(): Promise<Array<{ at: number; text: string }>> {
  const stored = await chrome.storage.local.get('logs');
  return stored.logs || [];
}
