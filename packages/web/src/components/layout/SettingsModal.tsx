import { RefreshCw, Server, X } from 'lucide-react';
import { useAppStore } from '../../stores/appStore';

export function SettingsModal() {
  const settingsOpen = useAppStore((s) => s.settingsOpen);
  const setSettingsOpen = useAppStore((s) => s.setSettingsOpen);
  const health = useAppStore((s) => s.health);
  const wsStatus = useAppStore((s) => s.wsStatus);
  const refreshHealth = useAppStore((s) => s.refreshHealth);

  if (!settingsOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 backdrop-blur-xs sm:items-center">
      <div className="safe-bottom flex max-h-[85dvh] w-full max-w-md flex-col rounded-t-2xl border border-slate-800 bg-slate-900 shadow-2xl sm:rounded-2xl">
        <div className="flex items-center justify-between border-b border-slate-800 px-4 py-3">
          <div className="flex items-center gap-2">
            <Server className="h-4 w-4 text-sky-400" />
            <h3 className="text-sm font-semibold text-white">服务健康与连接状态</h3>
          </div>
          <button
            type="button"
            onClick={() => setSettingsOpen(false)}
            className="flex h-10 w-10 items-center justify-center rounded-full text-slate-400 hover:bg-slate-800"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="space-y-3 overflow-y-auto p-4 text-xs">
          <div className="grid grid-cols-2 gap-2 rounded-xl border border-slate-800 bg-slate-950 p-3">
            <div className="text-slate-400">WebSocket 状态</div>
            <div className="text-right font-mono text-slate-100">{wsStatus}</div>
            <div className="text-slate-400">Agent Server</div>
            <div className="text-right font-medium text-slate-100">
              {health?.agentInfo ? `${health.agentInfo.name} v${health.agentInfo.version}` : '未知'}
            </div>
            <div className="text-slate-400">ACP 协议版本</div>
            <div className="text-right font-mono text-slate-100">
              {health?.protocolVersion ?? '-'}
            </div>
            <div className="text-slate-400">登录态健康</div>
            <div
              className={`text-right font-medium ${
                health?.authHealthy ? 'text-emerald-400' : 'text-amber-400'
              }`}
            >
              {health?.authHealthy ? '正常' : '异常（需执行 agy acp --login）'}
            </div>
            <div className="text-slate-400">活跃 Worker 数</div>
            <div className="text-right font-mono text-slate-100">
              {health?.activeSessionCount ?? 0}
            </div>
            <div className="text-slate-400">空闲回收阈值</div>
            <div className="text-right font-mono text-slate-100">
              {health?.configSummary.idleTimeoutMinutes ?? 30} 分钟
            </div>
          </div>

          {health?.agyBinPath && (
            <div className="rounded-xl border border-slate-800 bg-slate-950 p-3">
              <div className="mb-1 text-slate-400">agy 二进制路径</div>
              <div className="break-all font-mono text-[11px] text-slate-200">
                {health.agyBinPath}
              </div>
            </div>
          )}

          {health?.agentCapabilities && (
            <div className="rounded-xl border border-slate-800 bg-slate-950 p-3">
              <div className="mb-1 text-slate-400">ACP 探测能力集</div>
              <pre className="max-h-48 overflow-auto font-mono text-[11px] text-slate-300">
                {JSON.stringify(health.agentCapabilities, null, 2)}
              </pre>
            </div>
          )}
        </div>

        <div className="flex justify-end gap-2 border-t border-slate-800 p-3">
          <button
            type="button"
            onClick={() => void refreshHealth()}
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-sky-500 px-4 text-xs font-semibold text-slate-950 hover:bg-sky-400"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            重新探测
          </button>
        </div>
      </div>
    </div>
  );
}
