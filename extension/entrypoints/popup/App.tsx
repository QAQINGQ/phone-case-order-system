import { useEffect, useState } from 'react';
import type { Settings, SiteState } from '@/utils/types';
import { getLogs } from '@/utils/storage';

interface Status {
  settings: Settings;
  states: Record<string, SiteState>;
  sites: Array<{ key: string; name: string; pageUrl: string }>;
}

export default function App() {
  const [status, setStatus] = useState<Status | null>(null);
  const [logs, setLogs] = useState<Array<{ at: number; text: string }>>([]);
  const [busy, setBusy] = useState<string | null>(null);

  const refresh = async () => {
    const res = await chrome.runtime.sendMessage({ type: 'GET_STATUS' });
    setStatus(res);
    setLogs((await getLogs()).slice(0, 6));
  };

  useEffect(() => {
    refresh();
    const timer = setInterval(refresh, 1500);
    return () => clearInterval(timer);
  }, []);

  if (!status) {
    return <div className="p-6 text-center text-sm text-gray-500">加载中…</div>;
  }

  const configured = !!status.settings.apiBase && !!status.settings.apiKey;

  const sync = async (key: string) => {
    setBusy(key);
    await chrome.runtime.sendMessage({ type: 'START_PULL', siteKey: key });
    setBusy(null);
    refresh();
  };

  return (
    <div className="flex flex-col gap-3 p-3">
      <header className="flex items-center justify-between">
        <div>
          <h1 className="text-sm font-semibold">订单采集助手</h1>
          <p className="text-xs text-gray-500">
            {status.settings.enabled ? '采集已开启' : '采集已暂停'}
            {status.settings.autoPullMinutes
              ? ` · 每 ${status.settings.autoPullMinutes} 分钟自动同步`
              : ''}
          </p>
        </div>
        <button className="btn-ghost" onClick={() => chrome.runtime.openOptionsPage()}>
          设置
        </button>
      </header>

      {!configured && (
        <div className="rounded-md border border-amber-200 bg-amber-50 p-2 text-xs text-amber-800">
          还没配置后端地址或 API Key，数据无法上报。点右上角「设置」填写。
        </div>
      )}

      {status.sites.map((site) => {
        const state = status.states[site.key];
        return (
          <div key={site.key} className="card flex flex-col gap-2">
            <div className="flex items-center justify-between">
              <span className="text-sm font-medium">{site.name}</span>
              <span
                className={`rounded px-1.5 py-0.5 text-[11px] ${
                  state.hasTemplate
                    ? 'bg-green-50 text-green-700'
                    : 'bg-gray-100 text-gray-500'
                }`}
              >
                {state.hasTemplate ? '模板已捕获' : '待捕获'}
              </span>
            </div>

            <dl className="grid grid-cols-2 gap-x-2 gap-y-1 text-[11px] text-gray-500">
              <div>累计上报：{state.totalUploaded}</div>
              <div>最近拦截：{fmt(state.lastInterceptAt)}</div>
              <div>最近同步：{fmt(state.lastPullAt)}</div>
              <div>
                {state.pulling && state.pullProgress
                  ? `第 ${state.pullProgress.page} 页 / 已取 ${state.pullProgress.fetched}`
                  : ''}
              </div>
            </dl>

            {state.lastError && (
              <p className="rounded bg-red-50 px-2 py-1 text-[11px] text-red-600">
                {state.lastError}
              </p>
            )}

            <div className="flex gap-2">
              <button
                className="btn-primary flex-1"
                disabled={state.pulling || busy === site.key}
                onClick={() => sync(site.key)}
              >
                {state.pulling || busy === site.key ? '同步中…' : '同步全量'}
              </button>
              <button
                className="btn-ghost"
                onClick={() => chrome.runtime.sendMessage({ type: 'OPEN_SITE', siteKey: site.key })}
              >
                打开订单页
              </button>
            </div>
          </div>
        );
      })}

      {logs.length > 0 && (
        <div className="card">
          <h2 className="mb-1 text-xs font-medium text-gray-600">最近动态</h2>
          <ul className="space-y-1">
            {logs.map((log, i) => (
              <li key={i} className="text-[11px] leading-relaxed text-gray-500">
                <span className="text-gray-400">{new Date(log.at).toLocaleTimeString()}</span>{' '}
                {log.text}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

function fmt(ts: number | null) {
  if (!ts) return '—';
  const diff = Date.now() - ts;
  if (diff < 60_000) return '刚刚';
  if (diff < 3600_000) return `${Math.floor(diff / 60_000)} 分钟前`;
  return new Date(ts).toLocaleString('zh-CN', { hour12: false }).slice(5, 16);
}
