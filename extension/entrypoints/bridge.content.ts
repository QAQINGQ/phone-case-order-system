import { MSG_CMD, MSG_CMD_RESULT, MSG_DATA, MSG_READY } from '@/utils/hook-core';
import { SITES } from '@/utils/sites';

/**
 * 桥接层（隔离世界）。
 * 页面主世界拿不到 chrome.*，后台又发不了 window 消息，中间靠它转发。
 */
export default defineContentScript({
  matches: SITES.flatMap((s) => s.matches),
  runAt: 'document_start',
  main() {
    let hookReady = false;
    const pending = new Map<string, (value: any) => void>();

    const findCurrentSite = () => {
      const url = location.href;
      return SITES.find((site) =>
        site.matches.some((pattern) => {
          const host = pattern.replace('https://', '').replace('http://', '').replace('/*', '');
          try {
            return new URL(url).host === host;
          } catch {
            return false;
          }
        }),
      );
    };

    const closePopups = (selectors?: string[]) => {
      if (!selectors?.length) return false;
      let closed = false;
      for (const selector of selectors) {
        for (const element of Array.from(document.querySelectorAll<HTMLElement>(selector))) {
          try {
            if (typeof element.click === 'function') {
              element.click();
              closed = true;
            }
            if (element.parentElement) {
              element.remove();
              closed = true;
            }
          } catch {
            /* ignore */
          }
        }
      }
      return closed;
    };

    const getPageStatus = () => {
      const site = findCurrentSite();
      const url = location.href;
      const isLogin = site?.loginPathIncludes
        ? site.loginPathIncludes.some((part) => url.includes(part))
        : url.includes('/login');
      const ready = !!(site?.readySelector && document.querySelector(site.readySelector));
      const dismissed = closePopups(site?.dismissSelectors);
      return {
        ok: true,
        hookReady,
        url,
        siteKey: site?.key,
        isLogin,
        ready,
        dismissed,
      };
    };

    const scheduleDismiss = () => {
      const site = findCurrentSite();
      if (!site || !site.dismissSelectors?.length) return;
      const attempt = () => closePopups(site.dismissSelectors);
      attempt();
      window.addEventListener('load', attempt);
      let count = 0;
      const interval = setInterval(() => {
        attempt();
        count += 1;
        if (count >= 8) clearInterval(interval);
      }, 1000);
    };

    window.addEventListener('message', (event: MessageEvent) => {
      if (event.source !== window) return;
      const data: any = event.data;
      if (!data || typeof data !== 'object') return;

      if (data.__collector === MSG_READY) {
        hookReady = true;
        return;
      }

      if (data.__collector === MSG_DATA && data.detail) {
        chrome.runtime
          .sendMessage({ type: 'CAPTURED', detail: data.detail })
          .catch(() => void 0);
        return;
      }

      if (data.__collector === MSG_CMD_RESULT && pending.has(data.id)) {
        pending.get(data.id)!(data);
        pending.delete(data.id);
      }
    });

    // world:'MAIN' 不生效时退回 <script> 注入
    setTimeout(() => {
      if (hookReady) return;
      try {
        const el = document.createElement('script');
        el.src = chrome.runtime.getURL('/injected.js');
        el.onload = () => el.remove();
        (document.head || document.documentElement).appendChild(el);
      } catch (err) {
        console.warn('[订单采集] 注入拦截脚本失败', err);
      }
    }, 1200);

    scheduleDismiss();

    chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
      if (msg?.type === 'PING_BRIDGE') {
        sendResponse(getPageStatus());
        return false;
      }

      if (msg?.type === 'REPLAY') {
        const id = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
        const timer = setTimeout(() => {
          if (pending.has(id)) {
            pending.delete(id);
            sendResponse({ ok: false, error: '页面请求超时（30s）' });
          }
        }, 30_000);

        pending.set(id, (result) => {
          clearTimeout(timer);
          sendResponse(result);
        });

        window.postMessage({ __collector: MSG_CMD, id, request: msg.request }, '*');
        return true; // 异步响应
      }

      return false;
    });

    chrome.runtime.sendMessage({ type: 'BRIDGE_READY', url: location.href }).catch(() => void 0);
  },
});
