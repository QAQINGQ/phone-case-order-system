import { useEffect, useState } from 'react';
import { SITES } from '@/utils/sites';
import { DEFAULT_SETTINGS, getLogs, getSamples, getSettings, saveSettings } from '@/utils/storage';
import { pingBackend } from '@/utils/api';
import type { Settings } from '@/utils/types';

export default function App() {
  const [settings, setSettings] = useState<Settings>(DEFAULT_SETTINGS);
  const [samples, setSamples] = useState<Record<string, any>>({});
  const [logs, setLogs] = useState<Array<{ at: number; text: string }>>([]);
  const [testing, setTesting] = useState(false);
  const [message, setMessage] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  useEffect(() => {
    (async () => {
      setSettings(await getSettings());
      setSamples(await getSamples());
      setLogs(await getLogs());
    })();
  }, []);

  const update = async (patch: Partial<Settings>) => {
    const next = await saveSettings(patch);
    setSettings(next);
  };

  const test = async () => {
    setTesting(true);
    setMessage(null);
    try {
      await ensurePermission(settings.apiBase);
      const text = await pingBackend(settings.apiBase, settings.apiKey);
      setMessage({ type: 'ok', text });
    } catch (err: any) {
      setMessage({ type: 'err', text: `连接失败：${err?.message || err}` });
    } finally {
      setTesting(false);
    }
  };

  return (
    <div className="mx-auto max-w-3xl p-6">
      <h1 className="text-lg font-semibold">订单采集助手 · 设置</h1>
      <p className="mt-1 text-sm text-gray-500">
        插件负责采集，数据统一存进后端，管理后台在浏览器里单独打开。
      </p>

      <section className="card mt-5">
        <h2 className="mb-3 text-sm font-semibold">后端连接</h2>
        <div className="grid grid-cols-2 gap-4">
          <div>
            <label className="label">后端地址</label>
            <input
              className="field"
              value={settings.apiBase}
              placeholder="http://localhost:4000"
              onChange={(e) => update({ apiBase: e.target.value.trim() })}
            />
          </div>
          <div>
            <label className="label">API Key（与后端 .env 中的 API_KEY 一致）</label>
            <input
              className="field"
              type="password"
              value={settings.apiKey}
              onChange={(e) => update({ apiKey: e.target.value.trim() })}
            />
          </div>
        </div>
        <div className="mt-3 flex items-center gap-3">
          <button className="btn-primary" onClick={test} disabled={testing}>
            {testing ? '测试中…' : '测试连接'}
          </button>
          {message && (
            <span className={message.type === 'ok' ? 'text-sm text-green-600' : 'text-sm text-red-600'}>
              {message.text}
            </span>
          )}
        </div>
      </section>

      <section className="card mt-4">
        <h2 className="mb-3 text-sm font-semibold">采集行为</h2>
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={settings.enabled}
            onChange={(e) => update({ enabled: e.target.checked })}
          />
          启用采集（关闭后拦截与定时同步都会停止）
        </label>

        <div className="mt-3 space-y-2">
          {SITES.map((site) => (
            <label key={site.key} className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={settings.siteEnabled[site.key] !== false}
                onChange={(e) =>
                  update({
                    siteEnabled: { ...settings.siteEnabled, [site.key]: e.target.checked },
                  })
                }
              />
              {site.name}
              <span className="text-xs text-gray-400">{site.apiIncludes[0]}</span>
            </label>
          ))}
        </div>

        <div className="mt-4 grid grid-cols-3 gap-4">
          <div>
            <label className="label">自动同步间隔（分钟，0 = 关闭）</label>
            <input
              className="field"
              type="number"
              min={0}
              value={settings.autoPullMinutes}
              onChange={(e) => update({ autoPullMinutes: Number(e.target.value) || 0 })}
            />
          </div>
          <div>
            <label className="label">每页条数（0 = 用站点默认）</label>
            <input
              className="field"
              type="number"
              min={0}
              value={settings.pullPageSize}
              onChange={(e) => update({ pullPageSize: Number(e.target.value) || 0 })}
            />
          </div>
          <div>
            <label className="label">翻页随机间隔（毫秒）</label>
            <div className="flex items-center gap-2">
              <input
                className="field"
                type="number"
                value={settings.pullDelayMin}
                onChange={(e) => update({ pullDelayMin: Number(e.target.value) || 0 })}
              />
              <span className="text-gray-400">~</span>
              <input
                className="field"
                type="number"
                value={settings.pullDelayMax}
                onChange={(e) => update({ pullDelayMax: Number(e.target.value) || 0 })}
              />
            </div>
          </div>
        </div>
        <p className="mt-2 text-xs text-gray-400">
          随机间隔用于避免固定节奏触发风控，建议不要低于 800 毫秒。
        </p>
      </section>

      <section className="card mt-4">
        <h2 className="mb-1 text-sm font-semibold">字段样例</h2>
        <p className="mb-3 text-xs text-gray-500">
          插件最近一次采集到的原始记录。把它复制给我，就能做精确的字段映射和表格列。
        </p>
        {SITES.map((site) => (
          <div key={site.key} className="mt-3">
            <div className="mb-1 flex items-center justify-between">
              <span className="text-xs font-medium text-gray-700">{site.name}</span>
              {samples[site.key] && (
                <button
                  className="btn-ghost !py-0.5 !text-xs"
                  onClick={() =>
                    navigator.clipboard.writeText(
                      JSON.stringify(samples[site.key].first, null, 2),
                    )
                  }
                >
                  复制 JSON
                </button>
              )}
            </div>
            <pre className="max-h-52 overflow-auto rounded-md bg-gray-900 p-3 text-[11px] leading-relaxed text-gray-100">
              {samples[site.key]
                ? JSON.stringify(samples[site.key].first, null, 2)
                : '暂无样例，打开该站点订单页查询一次即可自动捕获'}
            </pre>
          </div>
        ))}
      </section>

      <section className="card mt-4">
        <h2 className="mb-3 text-sm font-semibold">运行日志</h2>
        <div className="max-h-64 overflow-auto">
          {logs.length === 0 && <p className="text-xs text-gray-400">暂无日志</p>}
          <ul className="space-y-1">
            {logs.map((log, i) => (
              <li key={i} className="text-xs text-gray-600">
                <span className="text-gray-400">
                  {new Date(log.at).toLocaleString('zh-CN', { hour12: false })}
                </span>{' '}
                {log.text}
              </li>
            ))}
          </ul>
        </div>
      </section>
    </div>
  );
}

/** 后端不在 localhost 时，需要动态申请该域名的访问权限 */
async function ensurePermission(apiBase: string) {
  if (!apiBase) throw new Error('请先填写后端地址');
  let origin: string;
  try {
    origin = `${new URL(apiBase).origin}/*`;
  } catch {
    throw new Error('后端地址格式不正确');
  }
  const has = await chrome.permissions.contains({ origins: [origin] });
  if (has) return;
  const granted = await chrome.permissions.request({ origins: [origin] });
  if (!granted) throw new Error('未授权访问该后端地址');
}
