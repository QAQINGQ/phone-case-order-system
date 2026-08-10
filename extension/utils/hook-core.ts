/**
 * 页面主世界（MAIN world）里执行的拦截核心。
 *
 * 只做三件事：
 * 1. 劫持 fetch / XMLHttpRequest，把目标接口的响应体连同请求参数一起抛给桥接层
 * 2. 记录最近一次真实请求，作为主动翻页的模板
 * 3. 接受桥接层的「重放」指令，在页面上下文里发起翻页请求（同源 + 原生 Cookie，绕开所有跨域问题）
 *
 * 注意：这个文件里不能出现任何 chrome.* API，它运行在页面上下文。
 */

export const MSG_DATA = 'ORDER_COLLECTOR_DATA';
export const MSG_CMD = 'ORDER_COLLECTOR_CMD';
export const MSG_CMD_RESULT = 'ORDER_COLLECTOR_CMD_RESULT';
export const MSG_READY = 'ORDER_COLLECTOR_READY';

const FLAG = '__ORDER_COLLECTOR_HOOKED__';

export interface HookOptions {
  /** 命中即采集的 URL 子串 */
  needles: string[];
}

export function installHook(options: HookOptions): void {
  const win = window as any;
  if (win[FLAG]) return;
  win[FLAG] = true;

  const { needles } = options;
  const originalFetch = window.fetch.bind(window);

  const hit = (url: string) => !!url && needles.some((n) => url.includes(n));

  const emit = (detail: any) => {
    try {
      window.postMessage({ __collector: MSG_DATA, detail }, '*');
    } catch {
      /* 序列化失败就放弃这一条，不影响页面 */
    }
  };

  const safeParse = (text: string): any => {
    if (!text) return null;
    try {
      return JSON.parse(text);
    } catch {
      return null;
    }
  };

  const toAbsolute = (url: string): string => {
    try {
      return new URL(url, location.href).toString();
    } catch {
      return url;
    }
  };

  const guessBodyType = (
    headers: Record<string, string>,
    body: string | null,
  ): 'json' | 'form' | 'none' => {
    if (!body) return 'none';
    const ct = (headers['content-type'] || headers['Content-Type'] || '').toLowerCase();
    if (ct.includes('json')) return 'json';
    if (ct.includes('form-urlencoded')) return 'form';
    return body.trim().startsWith('{') || body.trim().startsWith('[') ? 'json' : 'form';
  };

  // ---------------- fetch 劫持 ----------------
  window.fetch = async function (input: any, init?: RequestInit): Promise<Response> {
    const response: Response = await originalFetch(input, init);
    try {
      const isRequest = typeof Request !== 'undefined' && input instanceof Request;
      const rawUrl = isRequest ? input.url : String(input);
      const url = toAbsolute(rawUrl);
      if (hit(url)) {
        const method = (init?.method || (isRequest ? input.method : 'GET') || 'GET').toUpperCase();
        const headers = normalizeHeaders(isRequest ? input.headers : init?.headers);
        let body: string | null = null;
        if (init?.body && typeof init.body === 'string') body = init.body;
        else if (isRequest) body = await input.clone().text().catch(() => null);

        const clone = response.clone();
        clone
          .text()
          .then((text) => {
            emit({
              kind: 'API_RESPONSE',
              api: url,
              method,
              headers,
              body,
              bodyType: guessBodyType(headers, body),
              status: response.status,
              response: safeParse(text),
              pageUrl: location.href,
              at: Date.now(),
            });
          })
          .catch(() => void 0);
      }
    } catch {
      /* 拦截失败绝不能影响页面本身的请求 */
    }
    return response;
  };

  // ---------------- XMLHttpRequest 劫持 ----------------
  const OrigOpen = XMLHttpRequest.prototype.open;
  const OrigSend = XMLHttpRequest.prototype.send;
  const OrigSetHeader = XMLHttpRequest.prototype.setRequestHeader;

  XMLHttpRequest.prototype.open = function (method: string, url: string, ...rest: any[]) {
    (this as any).__cMethod = (method || 'GET').toUpperCase();
    (this as any).__cUrl = toAbsolute(url);
    (this as any).__cHeaders = {};
    return OrigOpen.call(this, method, url, ...(rest as [boolean?, string?, string?]));
  };

  XMLHttpRequest.prototype.setRequestHeader = function (key: string, value: string) {
    try {
      (this as any).__cHeaders = (this as any).__cHeaders || {};
      (this as any).__cHeaders[key] = value;
    } catch {
      /* ignore */
    }
    return OrigSetHeader.call(this, key, value);
  };

  XMLHttpRequest.prototype.send = function (body?: any) {
    const self = this as any;
    const url: string = self.__cUrl || '';
    if (hit(url)) {
      self.__cBody = typeof body === 'string' ? body : null;
      this.addEventListener('load', function () {
        try {
          let payload: any = null;
          if (self.responseType === '' || self.responseType === 'text') {
            payload = safeParse(self.responseText);
          } else if (self.responseType === 'json') {
            payload = self.response;
          }
          if (payload == null) return;
          const headers: Record<string, string> = self.__cHeaders || {};
          emit({
            kind: 'API_RESPONSE',
            api: url,
            method: self.__cMethod || 'GET',
            headers,
            body: self.__cBody,
            bodyType: guessBodyType(headers, self.__cBody),
            status: self.status,
            response: payload,
            pageUrl: location.href,
            at: Date.now(),
          });
        } catch {
          /* ignore */
        }
      });
    }
    return OrigSend.call(this, body);
  };

  // ---------------- 重放指令：在页面上下文里翻页 ----------------
  window.addEventListener('message', async (event: MessageEvent) => {
    const data: any = event.data;
    if (!data || data.__collector !== MSG_CMD) return;
    const { id, request } = data;
    try {
      const init: RequestInit = {
        method: request.method || 'GET',
        credentials: 'include',
        headers: request.headers || {},
      };
      if (request.body && init.method !== 'GET' && init.method !== 'HEAD') {
        init.body = request.body;
      }
      // 用原生 fetch，避免重放请求又被自己拦截一遍造成重复上报
      const res = await originalFetch(request.url, init);
      const text = await res.text();
      window.postMessage(
        {
          __collector: MSG_CMD_RESULT,
          id,
          ok: res.ok,
          status: res.status,
          response: safeParse(text),
        },
        '*',
      );
    } catch (err: any) {
      window.postMessage(
        { __collector: MSG_CMD_RESULT, id, ok: false, status: 0, error: String(err?.message || err) },
        '*',
      );
    }
  });

  window.postMessage({ __collector: MSG_READY, at: Date.now() }, '*');
}

function normalizeHeaders(headers: any): Record<string, string> {
  const out: Record<string, string> = {};
  if (!headers) return out;
  try {
    if (typeof Headers !== 'undefined' && headers instanceof Headers) {
      headers.forEach((value, key) => {
        out[key] = value;
      });
      return out;
    }
    if (Array.isArray(headers)) {
      for (const [key, value] of headers) out[String(key)] = String(value);
      return out;
    }
    for (const [key, value] of Object.entries(headers)) out[key] = String(value);
  } catch {
    /* ignore */
  }
  return out;
}
