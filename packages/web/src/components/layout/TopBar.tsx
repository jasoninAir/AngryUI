import { useMemo, useState } from 'react';
import type { ConfigOption } from '@agy-acp/shared';
import {
  AlertTriangle,
  Check,
  ChevronDown,
  FileDiff,
  Menu,
  Settings,
  ShieldAlert,
  X,
} from 'lucide-react';
import { useAppStore } from '../../stores/appStore';

function formatTokenCount(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1).replace(/\.0$/, '')}M`;
  if (n >= 1_000) return `${Math.round(n / 1_000)}k`;
  return String(n);
}

function ConfigPickerSheet({
  option,
  onSelect,
  onClose,
}: {
  option: ConfigOption;
  onSelect: (value: string) => void;
  onClose: () => void;
}) {
  const grouped = useMemo(() => {
    const groups = new Map<string, typeof option.options>();
    for (const item of option.options) {
      const key = item.group || '';
      const arr = groups.get(key) ?? [];
      arr.push(item);
      groups.set(key, arr);
    }
    return Array.from(groups.entries());
  }, [option.options]);

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 backdrop-blur-xs sm:items-center">
      <div className="safe-bottom flex max-h-[75dvh] w-full max-w-lg flex-col rounded-t-2xl border border-slate-800 bg-slate-900 shadow-2xl sm:rounded-2xl">
        <div className="flex items-center justify-between border-b border-slate-800 px-4 py-3">
          <div>
            <h3 className="text-sm font-semibold text-white">{option.name}</h3>
            {option.description && (
              <p className="text-xs text-slate-400">{option.description}</p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="flex h-10 w-10 items-center justify-center rounded-full text-slate-400 hover:bg-slate-800 hover:text-white"
            aria-label="关闭"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="overflow-y-auto p-3 space-y-3">
          {grouped.map(([groupName, items]) => (
            <div key={groupName || '__default'} className="space-y-1">
              {groupName && (
                <div className="px-2 py-1 text-[11px] font-semibold tracking-wider text-slate-400 uppercase">
                  {groupName}
                </div>
              )}
              {items.map((item) => {
                const selected = item.value === option.currentValue;
                return (
                  <button
                    key={item.value}
                    type="button"
                    onClick={() => {
                      onSelect(item.value);
                      onClose();
                    }}
                    className={`flex min-h-[44px] w-full items-center justify-between rounded-xl px-3 py-2.5 text-left transition-colors ${
                      selected
                        ? 'border border-sky-500/40 bg-sky-500/15 text-sky-100'
                        : 'border border-transparent bg-slate-800/40 text-slate-200 hover:bg-slate-800'
                    }`}
                  >
                    <div className="min-w-0 pr-3">
                      <div className="truncate text-sm font-medium">{item.name}</div>
                      {item.description && (
                        <div className="line-clamp-2 text-xs text-slate-400">
                          {item.description}
                        </div>
                      )}
                    </div>
                    {selected && <Check className="h-4 w-4 shrink-0 text-sky-400" />}
                  </button>
                );
              })}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

export function TopBar() {
  const wsStatus = useAppStore((s) => s.wsStatus);
  const health = useAppStore((s) => s.health);
  const workspaces = useAppStore((s) => s.workspaces);
  const activeSessionId = useAppStore((s) => s.activeSessionId);
  const snapshots = useAppStore((s) => s.snapshots);
  const overviewBySession = useAppStore((s) => s.overviewBySession);
  const diffSummary = useAppStore((s) => s.diffSummary);
  const globalError = useAppStore((s) => s.globalError);
  const setSidebarOpen = useAppStore((s) => s.setSidebarOpen);
  const setInspectorOpen = useAppStore((s) => s.setInspectorOpen);
  const setSettingsOpen = useAppStore((s) => s.setSettingsOpen);
  const setConfigOption = useAppStore((s) => s.setConfigOption);
  const selectSession = useAppStore((s) => s.selectSession);
  const refreshHealth = useAppStore((s) => s.refreshHealth);
  const clearError = useAppStore((s) => s.clearError);

  const [editingOption, setEditingOption] = useState<ConfigOption | null>(null);

  const activeSnapshot = activeSessionId ? snapshots[activeSessionId] : undefined;
  const activeWorkspace = activeSnapshot?.workspaceId
    ? workspaces.find((w) => w.id === activeSnapshot.workspaceId)
    : undefined;

  const totalPendingPermissions = useMemo(
    () =>
      Object.values(overviewBySession).reduce(
        (sum, item) => sum + (item.pendingPermissionCount || 0),
        0,
      ),
    [overviewBySession],
  );

  const otherPendingSession = useMemo(
    () =>
      Object.values(overviewBySession).find(
        (item) => item.sessionId !== activeSessionId && item.pendingPermissionCount > 0,
      ),
    [overviewBySession, activeSessionId],
  );

  const changedFileCount = diffSummary?.isGitRepo ? diffSummary.files.length : 0;
  const usagePercent =
    activeSnapshot?.usage && activeSnapshot.usage.size > 0
      ? Math.min(100, Math.round((activeSnapshot.usage.used / activeSnapshot.usage.size) * 100))
      : 0;

  const showAuthBanner =
    health?.authHealthy === false || activeSnapshot?.error?.isAuthError === true;

  const wsDotColor =
    wsStatus === 'connected'
      ? 'bg-emerald-400'
      : wsStatus === 'reconnecting' || wsStatus === 'connecting'
        ? 'bg-amber-400 animate-pulse'
        : 'bg-rose-500';

  return (
    <header className="safe-top flex-none border-b border-slate-800/90 bg-slate-950/95 backdrop-blur-md">
      <div className="flex h-12 items-center justify-between gap-2 px-2 sm:px-3">
        {/* Left: Sidebar trigger */}
        <button
          type="button"
          onClick={() => setSidebarOpen(true)}
          className="relative flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-slate-200 hover:bg-slate-800/80 active:bg-slate-800"
          aria-label="打开工作区与会话菜单"
        >
          <Menu className="h-5 w-5" />
          {totalPendingPermissions > 0 && (
            <span className="absolute top-1.5 right-1.5 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-rose-500 px-1 text-[10px] font-bold text-white shadow-sm">
              {totalPendingPermissions}
            </span>
          )}
        </button>

        {/* Center: Title + Workspace + WS status */}
        <button
          type="button"
          onClick={() => setSettingsOpen(true)}
          className="flex min-w-0 flex-1 flex-col items-center justify-center rounded-lg px-2 py-1 hover:bg-slate-900/70"
        >
          <div className="flex max-w-full items-center gap-1.5">
            <span className={`h-2 w-2 shrink-0 rounded-full ${wsDotColor}`} />
            <span className="truncate text-sm font-semibold text-white">
              {activeSnapshot?.title || 'Antigravity Remote'}
            </span>
          </div>
          <span className="max-w-full truncate text-[11px] text-slate-400">
            {activeWorkspace
              ? activeWorkspace.name
              : activeSnapshot
                ? '本机历史'
                : health?.agentInfo
                  ? `${health.agentInfo.name} v${health.agentInfo.version}`
                  : '未选择会话'}
          </span>
        </button>

        {/* Right: Inspector & Settings */}
        <div className="flex shrink-0 items-center gap-1">
          {activeSnapshot && (
            <button
              type="button"
              onClick={() => setInspectorOpen(true)}
              className="relative flex h-11 w-11 items-center justify-center rounded-xl text-slate-200 hover:bg-slate-800/80 active:bg-slate-800"
              aria-label="查看代码变更与产物"
            >
              <FileDiff className="h-5 w-5" />
              {changedFileCount > 0 && (
                <span className="absolute top-1.5 right-1 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-sky-500 px-1 text-[10px] font-bold text-slate-950">
                  {changedFileCount}
                </span>
              )}
            </button>
          )}
          <button
            type="button"
            onClick={() => setSettingsOpen(true)}
            className="flex h-11 w-11 items-center justify-center rounded-xl text-slate-400 hover:bg-slate-800/80 hover:text-slate-100"
            aria-label="服务状态与设置"
          >
            <Settings className="h-5 w-5" />
          </button>
        </div>
      </div>

      {/* Dynamic ACP Config Capsules + Context Usage Bar */}
      {activeSnapshot && (activeSnapshot.configOptions.length > 0 || activeSnapshot.usage) && (
        <div className="flex items-center justify-between gap-2 border-t border-slate-800/60 px-3 py-1.5">
          <div className="flex min-w-0 flex-1 items-center gap-1.5 overflow-x-auto">
            {activeSnapshot.configOptions.map((opt) => {
              const currentLabel =
                opt.options.find((o) => o.value === opt.currentValue)?.name ?? opt.currentValue;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setEditingOption(opt)}
                  className="inline-flex min-h-[32px] shrink-0 items-center gap-1 rounded-full border border-slate-700/80 bg-slate-900 px-2.5 py-1 text-xs text-slate-200 hover:border-sky-500/50 hover:bg-slate-800 active:bg-slate-700"
                >
                  <span className="text-slate-400">{opt.name}:</span>
                  <span className="max-w-[120px] truncate font-medium text-sky-300">
                    {currentLabel}
                  </span>
                  <ChevronDown className="h-3 w-3 text-slate-500" />
                </button>
              );
            })}
          </div>

          {activeSnapshot.usage && (
            <div className="flex shrink-0 items-center gap-1.5 text-[11px] text-slate-400">
              <div className="h-1.5 w-12 overflow-hidden rounded-full bg-slate-800">
                <div
                  className={`h-full transition-all ${
                    usagePercent > 85 ? 'bg-rose-500' : 'bg-sky-500'
                  }`}
                  style={{ width: `${usagePercent}%` }}
                />
              </div>
              <span className="tabular-nums">
                {formatTokenCount(activeSnapshot.usage.used)} /{' '}
                {formatTokenCount(activeSnapshot.usage.size)}
              </span>
            </div>
          )}
        </div>
      )}

      {/* Cross-session pending permission jump banner */}
      {otherPendingSession && (
        <button
          type="button"
          onClick={() => {
            void selectSession(otherPendingSession.sessionId).catch(() => {});
          }}
          className="flex w-full items-center justify-between gap-2 border-t border-rose-500/30 bg-rose-500/15 px-3 py-2 text-left text-xs text-rose-200 hover:bg-rose-500/20"
        >
          <span className="flex min-w-0 items-center gap-1.5 truncate font-medium">
            <ShieldAlert className="h-4 w-4 shrink-0 animate-pulse text-rose-400" />
            <span className="truncate">
              后台会话「{otherPendingSession.title}」正在等待工具权限审批
            </span>
          </span>
          <span className="shrink-0 rounded bg-rose-500 px-2 py-0.5 font-semibold text-white">
            立即查看
          </span>
        </button>
      )}

      {/* Auth error banner */}
      {showAuthBanner && (
        <div className="flex items-center justify-between gap-2 border-t border-amber-500/30 bg-amber-500/15 px-3 py-2 text-xs text-amber-200">
          <div className="flex items-center gap-1.5 min-w-0">
            <AlertTriangle className="h-4 w-4 shrink-0 text-amber-400" />
            <span className="truncate">
              Antigravity 登录态失效，请在载体机终端运行{' '}
              <code className="rounded bg-black/30 px-1 font-mono text-amber-100">
                agy acp --login
              </code>
            </span>
          </div>
          <button
            type="button"
            onClick={() => void refreshHealth()}
            className="shrink-0 rounded border border-amber-400/40 px-2 py-0.5 text-amber-100 hover:bg-amber-500/20"
          >
            重检
          </button>
        </div>
      )}

      {/* Global non-fatal toast */}
      {globalError && (
        <div className="flex items-center justify-between gap-2 border-t border-rose-500/30 bg-rose-950/80 px-3 py-1.5 text-xs text-rose-200">
          <span className="truncate">{globalError}</span>
          <button
            type="button"
            onClick={clearError}
            className="shrink-0 rounded p-1 text-rose-300 hover:bg-rose-900"
            aria-label="关闭错误提示"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {editingOption && activeSnapshot && (
        <ConfigPickerSheet
          option={editingOption}
          onSelect={(val) => setConfigOption(activeSnapshot.sessionId, editingOption.id, val)}
          onClose={() => setEditingOption(null)}
        />
      )}
    </header>
  );
}
