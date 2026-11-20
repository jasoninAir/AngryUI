import { useMemo } from 'react';
import {
  AlertTriangle,
  FileDiff,
  Menu,
  Settings,
  ShieldAlert,
  X,
} from 'lucide-react';
import { useT } from '../../i18n';
import { useAppStore } from '../../stores/appStore';

export function TopBar() {
  const t = useT();
  const wsStatus = useAppStore((s) => s.wsStatus);
  const health = useAppStore((s) => s.health);
  const workspaces = useAppStore((s) => s.workspaces);
  const activeSessionId = useAppStore((s) => s.activeSessionId);
  const snapshots = useAppStore((s) => s.snapshots);
  const overviewBySession = useAppStore((s) => s.overviewBySession);
  const diffSummary = useAppStore((s) => s.diffSummary);
  const globalError = useAppStore((s) => s.globalError);
  const sidebarPinned = useAppStore((s) => s.sidebarPinned);
  const setSidebarOpen = useAppStore((s) => s.setSidebarOpen);
  const setInspectorOpen = useAppStore((s) => s.setInspectorOpen);
  const setSettingsOpen = useAppStore((s) => s.setSettingsOpen);
  const selectSession = useAppStore((s) => s.selectSession);
  const refreshHealth = useAppStore((s) => s.refreshHealth);
  const clearError = useAppStore((s) => s.clearError);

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

  const showAuthBanner =
    health?.authHealthy === false || activeSnapshot?.error?.isAuthError === true;

  const wsDotColor =
    wsStatus === 'connected'
      ? 'bg-emerald-400'
      : wsStatus === 'reconnecting' || wsStatus === 'connecting'
        ? 'bg-amber-400 animate-pulse'
        : 'bg-rose-500';

  return (
    <header className="safe-top flex-none border-b border-line bg-canvas/85 backdrop-blur-xl">
      <div className="flex h-14 items-center justify-between gap-3 px-3 sm:px-5">
        {/* Left: Sidebar trigger */}
        <button
          type="button"
          onClick={() => setSidebarOpen(true)}
          className={`relative flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-ink-2 transition-colors hover:bg-white/5 hover:text-ink ${
            sidebarPinned ? 'lg:hidden' : ''
          }`}
          aria-label={t('topbar.menu')}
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
          className="flex min-w-0 flex-1 flex-col items-center justify-center rounded-lg px-2 py-1 transition-colors hover:bg-white/[0.03]"
        >
          <div className="flex max-w-full items-center gap-2">
            <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${wsDotColor}`} />
            <span className="truncate text-[13px] font-medium tracking-tight text-ink">
              {activeSnapshot?.title || t('app.remoteTitle')}
            </span>
          </div>
          <span className="max-w-full truncate text-[11px] leading-tight text-ink-3">
            {activeWorkspace
              ? activeWorkspace.name
              : activeSnapshot
                ? t('topbar.localHistory')
                : health?.agentInfo
                  ? `${health.agentInfo.name} v${health.agentInfo.version}`
                  : t('topbar.noSession')}
          </span>
        </button>

        {/* Right: Inspector & Settings */}
        <div className="flex shrink-0 items-center gap-1">
          {activeSnapshot && (
            <button
              type="button"
              onClick={() => setInspectorOpen(true)}
              className="relative flex h-10 w-10 items-center justify-center rounded-lg text-ink-2 transition-colors hover:bg-white/5 hover:text-ink"
              aria-label={t('topbar.inspector')}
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
            className="flex h-10 w-10 items-center justify-center rounded-lg text-ink-2 transition-colors hover:bg-white/5 hover:text-ink"
            aria-label={t('topbar.settings')}
          >
            <Settings className="h-5 w-5" />
          </button>
        </div>
      </div>

      {/* Cross-session pending permission jump banner */}
      {otherPendingSession && (
        <button
          type="button"
          onClick={() => {
            void selectSession(otherPendingSession.sessionId).catch(() => {});
          }}
          className="flex w-full items-center justify-between gap-2 border-t border-rose-500/20 bg-rose-500/10 px-4 py-2 text-left text-xs text-rose-200 hover:bg-rose-500/15"
        >
          <span className="flex min-w-0 items-center gap-1.5 truncate font-medium">
            <ShieldAlert className="h-4 w-4 shrink-0 animate-pulse text-rose-400" />
            <span className="truncate">
              {t('topbar.pendingBanner', { title: otherPendingSession.title })}
            </span>
          </span>
          <span className="shrink-0 rounded-md bg-rose-500/90 px-2 py-0.5 font-medium text-white">
            {t('topbar.viewNow')}
          </span>
        </button>
      )}

      {/* Auth error banner */}
      {showAuthBanner && (
        <div className="flex items-center justify-between gap-2 border-t border-amber-500/20 bg-amber-500/10 px-4 py-2 text-xs text-amber-200">
          <div className="flex items-center gap-1.5 min-w-0">
            <AlertTriangle className="h-4 w-4 shrink-0 text-amber-400" />
            <span className="truncate">
              {t('topbar.authFailed')}{' '}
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
            {t('topbar.recheck')}
          </button>
        </div>
      )}

      {/* Global non-fatal toast */}
      {globalError && (
        <div className="flex items-center justify-between gap-2 border-t border-rose-500/20 bg-rose-950/60 px-4 py-2 text-xs text-rose-200">
          <span className="truncate">{globalError}</span>
          <button
            type="button"
            onClick={clearError}
            className="shrink-0 rounded p-1 text-rose-300 hover:bg-rose-900"
            aria-label={t('topbar.dismissError')}
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}
    </header>
  );
}
