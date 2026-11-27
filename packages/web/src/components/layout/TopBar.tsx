import { useMemo } from 'react';
import { AlertTriangle, EllipsisVertical, Menu, ShieldAlert, X } from 'lucide-react';
import { useT } from '../../i18n';
import { useMediaQuery } from '../../lib/useMediaQuery';
import { useAppStore } from '../../stores/appStore';

export function TopBar() {
  const t = useT();
  const wsStatus = useAppStore((s) => s.wsStatus);
  const health = useAppStore((s) => s.health);
  const activeSessionId = useAppStore((s) => s.activeSessionId);
  const snapshots = useAppStore((s) => s.snapshots);
  const overviewBySession = useAppStore((s) => s.overviewBySession);
  const diffSummary = useAppStore((s) => s.diffSummary);
  const globalError = useAppStore((s) => s.globalError);
  const setSidebarOpen = useAppStore((s) => s.setSidebarOpen);
  const setInspectorOpen = useAppStore((s) => s.setInspectorOpen);
  const inspectorPinned = useAppStore((s) => s.inspectorPinned);
  const setInspectorPinned = useAppStore((s) => s.setInspectorPinned);
  const setSettingsOpen = useAppStore((s) => s.setSettingsOpen);
  const selectSession = useAppStore((s) => s.selectSession);
  const refreshHealth = useAppStore((s) => s.refreshHealth);
  const clearError = useAppStore((s) => s.clearError);

  const activeSnapshot = activeSessionId ? snapshots[activeSessionId] : undefined;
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

  // The drawer only docks on a wide screen; below that it is a sheet.
  const isWide = useMediaQuery('(min-width: 1024px)');
  const drawerDocked = inspectorPinned && isWide;

  const showAuthBanner =
    health?.authHealthy === false || activeSnapshot?.error?.isAuthError === true;

  const wsDotColor =
    wsStatus === 'connected'
      ? 'bg-success'
      : wsStatus === 'reconnecting' || wsStatus === 'connecting'
        ? 'bg-warning animate-pulse'
        : 'bg-danger';

  return (
    <header
      data-topbar="true"
      className="safe-top topbar-fade absolute inset-x-0 top-0 z-30"
    >
      <div className="flex h-10 items-center justify-between gap-3 px-3 sm:px-5">
        {/* Left: Sidebar trigger — on wide screens the drawer (or its icon
            rail) carries its own button, so the top bar stays out of the way. */}
        <button
          type="button"
          onClick={() => setSidebarOpen(true)}
          className="relative flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-ink-2 transition-colors hover:bg-veil hover:text-ink lg:hidden"
          aria-label={t('topbar.menu')}
        >
          <Menu className="h-5 w-5" />
          {totalPendingPermissions > 0 && (
            <span className="absolute top-1 right-1 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-danger px-1 text-[0.625rem] font-bold text-white shadow-sm">
              {totalPendingPermissions}
            </span>
          )}
        </button>

        {/* Center: the session title. It opens the service panel, where the
            session's status and settings live. */}
        <button
          type="button"
          onClick={() => setSettingsOpen(true)}
          className="flex min-w-0 flex-1 items-center justify-center rounded-xl px-2 py-1 transition-colors hover:bg-veil"
        >
          <div className="flex max-w-full items-center gap-2">
            <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${wsDotColor}`} />
            <span className="truncate text-subhead font-semibold tracking-tight text-ink">
              {activeSnapshot?.title || t('app.remoteTitle')}
            </span>
          </div>
        </button>

        {/* Right: the inspector drawer. Three dots rather than the diff icon,
            which the drawer's own Changes tab already uses.

            On a wide screen the button docks the drawer next to the
            conversation. Once it is docked there is nothing left for the
            button to do, so it slides away and the drawer's own unpin
            button takes over. */}
        <div className="flex shrink-0 items-center gap-1">
          {activeSnapshot && (
            <button
              type="button"
              onClick={() => {
                if (isWide) {
                  setInspectorPinned(true);
                  setInspectorOpen(true);
                  return;
                }
                setInspectorOpen(true);
              }}
              className={`relative flex h-10 items-center justify-center rounded-full text-ink-2 transition-all duration-200 ease-out hover:bg-veil hover:text-ink ${
                drawerDocked ? 'pointer-events-none w-0 opacity-0' : 'w-10 opacity-100'
              }`}
              aria-label={isWide ? t('topbar.inspectorPin') : t('topbar.inspector')}
              tabIndex={drawerDocked ? -1 : 0}
            >
              <EllipsisVertical className="h-5 w-5" />
              {changedFileCount > 0 && (
                <span className="absolute top-1 right-1 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-accent px-1 text-[0.625rem] font-bold text-on-accent">
                  {changedFileCount}
                </span>
              )}
            </button>
          )}
        </div>
      </div>

      {/* Cross-session pending permission jump banner */}
      {otherPendingSession && (
        <button
          type="button"
          onClick={() => {
            void selectSession(otherPendingSession.sessionId).catch(() => {});
          }}
          className="flex w-full items-center justify-between gap-2 border-t border-danger/20 bg-danger/10 px-4 py-2 text-left text-xs text-danger hover:bg-danger/15"
        >
          <span className="flex min-w-0 items-center gap-1.5 truncate font-medium">
            <ShieldAlert className="h-4 w-4 shrink-0 animate-pulse text-danger" />
            <span className="truncate">
              {t('topbar.pendingBanner', { title: otherPendingSession.title })}
            </span>
          </span>
          <span className="shrink-0 rounded-md bg-danger px-2 py-0.5 font-medium text-white">
            {t('topbar.viewNow')}
          </span>
        </button>
      )}

      {/* Auth error banner */}
      {showAuthBanner && (
        <div className="flex items-center justify-between gap-2 border-t border-warning/20 bg-warning/10 px-4 py-2 text-xs text-warning">
          <div className="flex items-center gap-1.5 min-w-0">
            <AlertTriangle className="h-4 w-4 shrink-0 text-warning" />
            <span className="truncate">
              {t('topbar.authFailed')}{' '}
              <code className="rounded bg-black/30 px-1 font-mono text-ink">
                agy acp --login
              </code>
            </span>
          </div>
          <button
            type="button"
            onClick={() => void refreshHealth()}
            className="shrink-0 rounded border border-warning/40 px-2 py-0.5 text-warning hover:bg-warning/20"
          >
            {t('topbar.recheck')}
          </button>
        </div>
      )}

      {/* Global non-fatal toast */}
      {globalError && (
        <div className="flex items-center justify-between gap-2 border-t border-danger/20 bg-danger/12 px-4 py-2 text-xs text-danger">
          <span className="truncate">{globalError}</span>
          <button
            type="button"
            onClick={clearError}
            className="shrink-0 rounded p-1 text-danger hover:bg-danger"
            aria-label={t('topbar.dismissError')}
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}
    </header>
  );
}
