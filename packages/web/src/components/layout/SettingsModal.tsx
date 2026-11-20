import { useEffect, useMemo, useState } from 'react';
import { RefreshCw, Server, ShieldOff, X } from 'lucide-react';
import { useAppStore } from '../../stores/appStore';

const CONFIG_LABELS: Record<string, string> = {
  model: '模型',
  thought_level: '思考等级',
  mode: '模式',
};

export function SettingsModal() {
  const settingsOpen = useAppStore((s) => s.settingsOpen);
  const setSettingsOpen = useAppStore((s) => s.setSettingsOpen);
  const health = useAppStore((s) => s.health);
  const wsStatus = useAppStore((s) => s.wsStatus);
  const refreshHealth = useAppStore((s) => s.refreshHealth);
  const setDangerouslySkipPermissions = useAppStore((s) => s.setDangerouslySkipPermissions);
  const setSessionDefaults = useAppStore((s) => s.setSessionDefaults);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savingDefaults, setSavingDefaults] = useState(false);
  const [savedHint, setSavedHint] = useState<string | null>(null);
  const [draftDefaults, setDraftDefaults] = useState<Record<string, string>>(
    () => health?.sessionDefaults ?? {},
  );

  const catalogOptions = useMemo(
    () =>
      (health?.configOptionCatalog ?? []).filter(
        (option) => option.id === 'model' || option.id === 'thought_level' || option.id === 'mode',
      ),
    [health?.configOptionCatalog],
  );

  const saveDefaults = async () => {
    setSavingDefaults(true);
    setSavedHint(null);
    try {
      const cleaned = Object.fromEntries(
        Object.entries(draftDefaults).filter(([, value]) => value.length > 0),
      );
      await setSessionDefaults(cleaned);
      setSavedHint('已保存，新会话生效');
      setTimeout(() => setSavedHint(null), 2500);
    } catch (err) {
      setError(err instanceof Error ? err.message : '保存失败');
    } finally {
      setSavingDefaults(false);
    }
  };

  useEffect(() => {
    if (!settingsOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setSettingsOpen(false);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [settingsOpen, setSettingsOpen]);

  if (!settingsOpen) return null;

  const skipPermissions = health?.dangerouslySkipPermissions ?? true;

  const toggleSkipPermissions = async () => {
    setSaving(true);
    setError(null);
    try {
      await setDangerouslySkipPermissions(!skipPermissions);
      await refreshHealth();
    } catch (err) {
      setError(err instanceof Error ? err.message : '保存失败');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 backdrop-blur-sm sm:items-center">
      <div className="safe-bottom flex max-h-[85dvh] w-full max-w-md flex-col overflow-hidden rounded-t-2xl border border-line bg-surface shadow-2xl shadow-black/50 sm:rounded-2xl">
        <div className="flex items-center justify-between border-b border-line px-5 py-3.5">
          <div className="flex items-center gap-2">
            <Server className="h-4 w-4 text-accent" />
            <h3 className="text-[13px] font-medium tracking-tight text-ink">服务健康与连接状态</h3>
          </div>
          <button
            type="button"
            onClick={() => setSettingsOpen(false)}
            className="flex h-8 w-8 items-center justify-center rounded-md text-ink-3 transition-colors hover:bg-white/5 hover:text-ink"
            aria-label="关闭设置"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-3 overflow-y-auto p-4 text-xs">
          <div className="grid grid-cols-2 gap-y-2 rounded-xl border border-line bg-canvas/40 p-3.5">
            <div className="text-ink-3">WebSocket 状态</div>
            <div className="text-right font-mono text-ink">{wsStatus}</div>
            <div className="text-ink-3">Agent Server</div>
            <div className="text-right font-medium text-ink">
              {health?.agentInfo ? `${health.agentInfo.name} v${health.agentInfo.version}` : '未知'}
            </div>
            <div className="text-ink-3">ACP 协议版本</div>
            <div className="text-right font-mono text-ink">
              {health?.protocolVersion ?? '-'}
            </div>
            <div className="text-ink-3">登录态健康</div>
            <div
              className={`text-right font-medium ${
                health?.authHealthy ? 'text-emerald-400' : 'text-amber-400'
              }`}
            >
              {health?.authHealthy ? '正常' : '异常（需执行 agy acp --login）'}
            </div>
            <div className="text-ink-3">活跃 Worker 数</div>
            <div className="text-right font-mono text-ink">
              {health?.activeSessionCount ?? 0}
            </div>
            <div className="text-ink-3">空闲回收阈值</div>
            <div className="text-right font-mono text-ink">
              {health?.configSummary.idleTimeoutMinutes ?? 30} 分钟
            </div>
          </div>

          <div className="rounded-xl border border-line bg-canvas/40 p-3.5">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="flex items-center gap-1.5 text-ink">
                  <ShieldOff className="h-3.5 w-3.5 text-amber-300" />
                  所有会话免审批
                </div>
                <div className="mt-1 text-[11px] leading-relaxed text-ink-3">
                  总闸：为所有会话以 <code className="text-ink-2">--dangerously-skip-permissions</code>{' '}
                  启动 <code className="text-ink-2">agy acp</code>。默认关闭 —— 单个会话的免审批请用输入框右侧的
                  「免审批」开关，更可控。
                </div>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={skipPermissions}
                aria-label="免审批模式"
                disabled={saving}
                onClick={() => void toggleSkipPermissions()}
                className={`relative mt-0.5 h-6 w-11 shrink-0 rounded-full transition-colors disabled:opacity-50 ${
                  skipPermissions ? 'bg-sky-500' : 'bg-slate-700'
                }`}
              >
                <span
                  className={`absolute top-0.5 h-5 w-5 rounded-full bg-white transition-all ${
                    skipPermissions ? 'left-[22px]' : 'left-0.5'
                  }`}
                />
              </button>
            </div>
            <div className="mt-2 text-[11px] text-ink-3">
              当前：{skipPermissions ? '所有会话都不请求审批' : '按会话单独开启（默认逐条审批）'}
            </div>
            {error && <div className="mt-1 text-[11px] text-rose-400">{error}</div>}
          </div>

          <div className="rounded-xl border border-line bg-canvas/40 p-3.5">
            <div className="mb-2 text-ink">新会话默认配置</div>
            <div className="mb-2 text-[11px] leading-relaxed text-ink-3">
              ACP 协议不允许在建会话时指定模型，创建后由服务端自动补一次切换。留空 = 跟随 CLI 默认
              （当前实测默认：Gemini 4 Neon · High · Default）。
            </div>
            <div className="space-y-2">
              {catalogOptions.map((option) => (
                <div key={option.id} className="flex items-center justify-between gap-3">
                  <span className="shrink-0 text-[11px] text-ink-3">
                    {CONFIG_LABELS[option.id] ?? option.name}
                  </span>
                  <select
                    value={draftDefaults[option.id] ?? ''}
                    onChange={(e) =>
                      setDraftDefaults((prev) => ({ ...prev, [option.id]: e.target.value }))
                    }
                    className="min-w-0 flex-1 rounded-md border border-line bg-surface px-2 py-1.5 text-[11px] text-ink outline-none"
                  >
                    <option value="">跟随 CLI 默认</option>
                    {option.options.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.name}
                      </option>
                    ))}
                  </select>
                </div>
              ))}
              {catalogOptions.length === 0 && (
                <div className="text-[11px] text-ink-3">
                  还没有可选配置项，先在左侧新建一个会话即可读取到模型 / 思考等级 / 模式列表。
                </div>
              )}
            </div>
            <div className="mt-3 flex items-center justify-end gap-2">
              {savedHint && <span className="text-[11px] text-emerald-400">{savedHint}</span>}
              <button
                type="button"
                disabled={savingDefaults}
                onClick={() => void saveDefaults()}
                className="rounded-md border border-line px-2.5 py-1 text-[11px] text-ink-2 transition-colors hover:bg-white/5 hover:text-ink disabled:opacity-50"
              >
                保存默认值
              </button>
            </div>
          </div>

          {health?.agyBinPath && (
            <div className="rounded-xl border border-line bg-canvas/40 p-3.5">
              <div className="mb-1 text-ink-3">agy 二进制路径</div>
              <div className="break-all font-mono text-[11px] text-ink-2">
                {health.agyBinPath}
              </div>
            </div>
          )}

          {health?.agentCapabilities && (
            <div className="rounded-xl border border-line bg-canvas/40 p-3.5">
              <div className="mb-1 text-ink-3">ACP 探测能力集</div>
              <pre className="max-h-48 overflow-auto font-mono text-[11px] text-ink-2">
                {JSON.stringify(health.agentCapabilities, null, 2)}
              </pre>
            </div>
          )}
        </div>

        <div className="flex justify-end gap-2 border-t border-line p-3">
          <button
            type="button"
            onClick={() => void refreshHealth()}
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg bg-accent px-4 text-xs font-medium text-canvas hover:brightness-110"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            重新探测
          </button>
        </div>
      </div>
    </div>
  );
}
