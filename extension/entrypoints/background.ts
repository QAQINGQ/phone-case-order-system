import { SITES, findSiteByUrl, matchApi } from '@/utils/sites';
import { pickRecords, pickTotal } from '@/utils/extract';
import { buildPagedRequest, randomDelay } from '@/utils/paging';
import { uploadRecords } from '@/utils/api';
import {
  getSettings,
  getStates,
  getTemplate,
  patchState,
  pushLog,
  saveSample,
  saveTemplate,
} from '@/utils/storage';
import type { CapturedPayload, RequestTemplate, SiteConfig } from '@/utils/types';

export default defineBackground(() => {
  const pulling = new Set<string>();

  // ---------------- 消息路由 ----------------
  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (msg?.type === 'CAPTURED') {
      handleCaptured(msg.detail, sender).catch((err) =>
        pushLog(`处理拦截数据出错：${err?.message || err}`),
      );
      return false;
    }

    if (msg?.type === 'START_PULL') {
      startPull(msg.siteKey)
        .then((res) => sendResponse(res))
        .catch((err) => sendResponse({ ok: false, error: String(err?.message || err) }));
      return true;
    }

    if (msg?.type === 'GET_STATUS') {
      buildStatus()
        .then(sendResponse)
        .catch((err) => sendResponse({ error: String(err?.message || err) }));
      return true;
    }

    if (msg?.type === 'OPEN_SITE') {
      const site = SITES.find((s) => s.key === msg.siteKey);
      if (site) chrome.tabs.create({ url: site.loginUrl || site.pageUrl });
      return false;
    }

    return false;
  });

  // ---------------- 被动拦截 ----------------
  async function handleCaptured(detail: CapturedPayload, sender: chrome.runtime.MessageSender) {
    const pageUrl = detail.pageUrl || sender.tab?.url || '';
    const site =
      SITES.find((s) => matchApi(s, detail.api)) || findSiteByUrl(pageUrl) || undefined;
    if (!site) return;

    const settings = await getSettings();
    if (!settings.enabled || settings.siteEnabled[site.key] === false) return;

    // 无论上报成不成功，都先把请求模板存下来，主动拉取靠它
    const template: RequestTemplate = {
      method: detail.method || 'GET',
      url: detail.api,
      headers: sanitizeHeaders(detail.headers),
      body: detail.body ?? null,
      bodyType: detail.bodyType || 'none',
      capturedAt: new Date().toISOString(),
    };
    await saveTemplate(site.key, template);

    const records = pickRecords(detail.response);
    if (!records.length) {
      await pushLog(`[${site.name}] 拦截到响应但没解析出记录，已保存请求模板`);
      await patchState(site.key, { lastInterceptAt: Date.now() });
      return;
    }

    await saveSample(site.key, records);

    try {
      const result = await uploadRecords({
        source: site.key,
        pageUrl,
        apiUrl: detail.api,
        collectMode: 'intercept',
        records,
        requestTemplate: template,
      });
      const states = await getStates();
      await patchState(site.key, {
        lastInterceptAt: Date.now(),
        lastError: null,
        totalUploaded: (states[site.key]?.totalUploaded || 0) + result.received,
      });
      await pushLog(
        `[${site.name}] 拦截 ${result.received} 条 → 新增 ${result.inserted} / 更新 ${result.updated}`,
      );
      badge(String(result.inserted || ''), '#16a34a');
    } catch (err: any) {
      await patchState(site.key, { lastError: String(err?.message || err) });
      await pushLog(`[${site.name}] 上报失败：${err?.message || err}`);
      badge('!', '#dc2626');
    }
  }

  // ---------------- 主动翻页拉取 ----------------
  async function startPull(siteKey: string) {
    const site = SITES.find((s) => s.key === siteKey);
    if (!site) throw new Error(`未知的采集源 ${siteKey}`);
    if (pulling.has(siteKey)) return { ok: false, error: '该源正在同步中' };

    const template = await getTemplate(siteKey);
    if (!template) {
      throw new Error('还没有请求模板：请先打开该站点的订单页并查询一次，插件会自动捕获');
    }

    pulling.add(siteKey);
    const keepAlive = setInterval(() => chrome.runtime.getPlatformInfo(), 20_000);
    await patchState(siteKey, { pulling: true, lastError: null, pullProgress: null });

    try {
      const settings = await getSettings();
      const pageSize = settings.pullPageSize || site.paging.pageSize;
      const tab = await ensureTab(site);

      let page = site.paging.pageStart;
      let fetched = 0;
      let total = 0;
      let inserted = 0;
      let updated = 0;

      for (let i = 0; i < site.paging.maxPages; i++) {
        const req = buildPagedRequest(template, site.paging, page, pageSize);
        if (i === 0) {
          await pushLog(`[${site.name}] 开始同步，页码参数 ${req.pageKey}（${req.location}）`);
        }

        const res: any = await chrome.tabs.sendMessage(tab.id!, {
          type: 'REPLAY',
          request: { url: req.url, method: req.method, headers: req.headers, body: req.body },
        });

        if (!res?.ok) throw new Error(res?.error || `第 ${page} 页请求失败`);

        const records = pickRecords(res.response);
        total = pickTotal(res.response, total);
        if (!records.length) break;

        const result = await uploadRecords({
          source: site.key,
          pageUrl: site.pageUrl,
          apiUrl: req.url,
          collectMode: 'pull',
          records,
        });
        fetched += records.length;
        inserted += result.inserted;
        updated += result.updated;

        await patchState(siteKey, { pullProgress: { page, fetched, total } });

        // 最后一页的判定：拿到的条数不足一页，或已经够了总数
        if (records.length < pageSize) break;
        if (total > 0 && fetched >= total) break;

        page++;
        await randomDelay(settings.pullDelayMin, settings.pullDelayMax);
      }

      const states = await getStates();
      await patchState(siteKey, {
        pulling: false,
        lastPullAt: Date.now(),
        pullProgress: null,
        totalUploaded: (states[siteKey]?.totalUploaded || 0) + fetched,
      });
      await pushLog(
        `[${site.name}] 同步完成，共 ${fetched} 条 → 新增 ${inserted} / 更新 ${updated}`,
      );
      badge(String(inserted || ''), '#16a34a');
      return { ok: true, fetched, inserted, updated, total };
    } catch (err: any) {
      const message = String(err?.message || err);
      await patchState(siteKey, { pulling: false, lastError: message, pullProgress: null });
      await pushLog(`[${site.name}] 同步失败：${message}`);
      badge('!', '#dc2626');
      return { ok: false, error: message };
    } finally {
      clearInterval(keepAlive);
      pulling.delete(siteKey);
    }
  }

  function isLoginPageStatus(res: any, site: SiteConfig) {
    if (!site.loginPathIncludes?.length) return false;
    return site.loginPathIncludes.some((part) => res.url.includes(part));
  }

  function isReadyPageStatus(res: any, site: SiteConfig) {
    if (site.readySelector) return !!res.ready;
    return !!res?.ok && !isLoginPageStatus(res, site);
  }

  async function sendPing(tabId: number): Promise<any> {
    try {
      return await chrome.tabs.sendMessage(tabId, { type: 'PING_BRIDGE' });
    } catch {
      return null;
    }
  }

  async function ensureTab(site: SiteConfig): Promise<chrome.tabs.Tab> {
    const host = new URL(site.pageUrl).host;
    const tabs = await chrome.tabs.query({ url: `*://${host}/*` });

    for (const tab of tabs) {
      if (!tab.id) continue;
      const res: any = await sendPing(tab.id);
      if (!res?.ok) continue;
      if (isReadyPageStatus(res, site)) return tab;
      if (!isLoginPageStatus(res, site)) return tab;
    }

    const created = await chrome.tabs.create({ url: site.pageUrl, active: false });
    for (let i = 0; i < 50; i++) {
      await new Promise((r) => setTimeout(r, 500));
      if (!created.id) break;
      const res: any = await sendPing(created.id);
      if (!res?.ok) continue;
      if (isLoginPageStatus(res, site)) {
        await patchState(site.key, {
          lastError: `当前 ${site.name} 需要先登录：请在新打开的页面完成登录，再重试`,
          pulling: false,
        });
        throw new Error(`当前 ${site.name} 需要先登录，请在新打开的页面完成登录后再试`);
      }
      if (isReadyPageStatus(res, site)) return created;
    }

    throw new Error('打开订单页超时，请手动打开页面并确认已登录后重试');
  }

  async function pingBridge(tabId: number): Promise<boolean> {
    try {
      const res: any = await chrome.tabs.sendMessage(tabId, { type: 'PING_BRIDGE' });
      return !!res?.ok;
    } catch {
      return false;
    }
  }

  // ---------------- 定时任务 ----------------
  chrome.runtime.onInstalled.addListener(() => {
    rescheduleAlarm();
    pushLog('插件已安装/更新，请到设置页填写后端地址与 API Key');
  });
  chrome.runtime.onStartup.addListener(rescheduleAlarm);
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes.settings) rescheduleAlarm();
  });

  chrome.alarms.onAlarm.addListener(async (alarm) => {
    if (alarm.name !== 'auto-pull') return;
    const settings = await getSettings();
    if (!settings.enabled || !settings.autoPullMinutes) return;
    for (const site of SITES) {
      if (settings.siteEnabled[site.key] === false) continue;
      await startPull(site.key).catch(() => void 0);
    }
  });

  async function rescheduleAlarm() {
    const settings = await getSettings();
    await chrome.alarms.clear('auto-pull');
    if (settings.enabled && settings.autoPullMinutes > 0) {
      chrome.alarms.create('auto-pull', {
        periodInMinutes: Math.max(1, settings.autoPullMinutes),
        delayInMinutes: Math.max(1, settings.autoPullMinutes),
      });
    }
  }

  async function buildStatus() {
    const [settings, states] = await Promise.all([getSettings(), getStates()]);
    return {
      settings,
      states,
      sites: SITES.map((s) => ({ key: s.key, name: s.name, pageUrl: s.pageUrl })),
    };
  }

  function badge(text: string, color: string) {
    try {
      chrome.action.setBadgeText({ text: text.slice(0, 4) });
      chrome.action.setBadgeBackgroundColor({ color });
      setTimeout(() => chrome.action.setBadgeText({ text: '' }), 6000);
    } catch {
      /* ignore */
    }
  }
});

/** 去掉重放时会被浏览器拒绝或引起歧义的头 */
function sanitizeHeaders(headers: Record<string, string> = {}): Record<string, string> {
  const banned = new Set([
    'host',
    'content-length',
    'connection',
    'cookie',
    'origin',
    'referer',
    'accept-encoding',
  ]);
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(headers || {})) {
    if (!banned.has(key.toLowerCase())) out[key] = value;
  }
  return out;
}
