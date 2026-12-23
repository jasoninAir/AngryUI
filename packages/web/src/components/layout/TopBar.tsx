import { useMemo } from 'react';
import { AlertTriangle, Menu, PanelRight, Settings, ShieldAlert } from 'lucide-react';
import { useT } from '../../i18n';
import { useMediaQuery } from '../../lib/useMediaQuery';
import { wsStatusLabel as wsStatusText } from '../../lib/wsStatusLabel';
import { countUnseenChanges } from '../../lib/diffSeen';
import { useAppStore } from '../../stores/appStore';

export function TopBar() {
  const t = useT();
  const wsStatus = useAppStore((s) => s.wsStatus);
  const health = useAppStore((s) => s.health);
  const activeSessionId = useAppStore((s) => s.activeSessionId);
  const snapshots = useAppStore((s) => s.snapshots);
  const overviewBySession = useAppStore((s) => s.overviewBySession);
  const diffSummary = useAppStore((s) => s.diffSummary);
  const acknowledgedDiffBySession = useAppStore((s) => s.acknowledgedDiffBySession);
  const setSidebarOpen = useAppStore((s) => s.setSidebarOpen);
  const setInspectorOpen = useAppStore((s) => s.setInspectorOpen);
  const inspectorPinned = useAppStore((s) => s.inspectorPinned);
  const setInspectorPinned = useAppStore((s) => s.setInspectorPinned);
  const setSettingsOpen = useAppStore((s) => s.setSettingsOpen);
  const selectSession = useAppStore((s) => s.selectSession);
  const refreshHealth = useAppStore((s) => s.refreshHealth);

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

  const unseenChangedFileCount = countUnseenChanges(
    diffSummary,
    activeSessionId ? acknowledgedDiffBySession[activeSessionId] : undefined,
  );

  const isWide = useMediaQuery('(min-width: 1024px)');
  const drawerDocked = inspectorPinned && isWide;

  const showAuthBanner =
    health?.authHealthy === false || activeSnapshot?.error?.isAuthError === true;

  const wsDotColor =
    wsStatus === 'connected'
      ? 'bg-success'
      : wsStatus === 'reconnecting' || wsStatus === 'connecting'
        ? 'bg-warning animate-pulse'
        : 'bg-error';

  const wsStatusLabel = wsStatusText(t, wsStatus);

  return (
    <header data-topbar="true" className="safe-top z-20 shrink-0 bg-surface">
      <div className="flex h-14 items-center justify-between gap-2 px-2 sm:px-4">
        {/* Compact-only menu trigger (Medium & Expanded show persistent rail/drawer) */}
        <button
          type="button"
          onClick={() => setSidebarOpen(true)}
          className="m3-touch m3-state-surface relative flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-on-surface-variant md:hidden"
          aria-label={t('topbar.menu')}
        >
          <Menu className="h-5 w-5" />
          {totalPendingPermissions > 0 && (
            <span className="absolute top-1 right-1 flex h-5 min-w-[20px] items-center justify-center rounded-full bg-error px-1 text-label-small font-medium text-on-error">
              {totalPendingPermissions}
            </span>
          )}
        </button>

        {/* Session title + live connection indicator */}
        <div className="flex min-w-0 flex-1 items-center gap-2.5 px-2">
          <span
            className={`h-2 w-2 shrink-0 rounded-full ${wsDotColor}`}
            role="status"
            aria-label={wsStatusLabel}
            data-tip={wsStatusLabel}
          />
          <span
            className="line-clamp-2 text-title-small leading-snug font-medium text-on-surface"
            data-tip={activeSnapshot?.title || t('app.remoteTitle')}
          >
            {activeSnapshot?.title || t('app.remoteTitle')}
          </span>
        </div>

        {/* Trailing utility actions */}
        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={() => setSettingsOpen(true)}
            className="m3-touch m3-state-surface flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-on-surface-variant md:hidden"
            aria-label={t('topbar.settings')}
            data-tip={t('topbar.settings')}
          >
            <Settings className="h-5 w-5" />
          </button>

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
              className={`m3-touch m3-state-surface relative flex h-10 items-center justify-center rounded-full text-on-surface-variant transition-all duration-200 ${
                drawerDocked ? 'pointer-events-none w-0 opacity-0' : 'w-10 opacity-100'
              }`}
              aria-label={isWide ? t('topbar.inspectorPin') : t('topbar.inspector')}
              tabIndex={drawerDocked ? -1 : 0}
            >
              <PanelRight className="h-5 w-5" />
              {unseenChangedFileCount > 0 && (
                <span className="absolute top-1 right-1 flex h-5 min-w-[20px] items-center justify-center rounded-full bg-primary px-1 text-label-small font-medium text-on-primary">
                  {unseenChangedFileCount}
                </span>
              )}
            </button>
          )}
        </div>
      </div>

      {/* Cross-session pending permission jump banner (in normal flow) */}
      {otherPendingSession && (
        <button
          type="button"
          onClick={() => {
            void selectSession(otherPendingSession.sessionId).catch(() => {});
          }}
          className="m3-state-tonal flex w-full items-center justify-between gap-3 bg-error-container px-4 py-2.5 text-left text-body-small text-on-error-container"
        >
          <span className="flex min-w-0 items-center gap-2 truncate font-medium">
            <ShieldAlert className="h-4 w-4 shrink-0 animate-pulse" />
            <span className="truncate">
              {t('topbar.pendingBanner', { title: otherPendingSession.title })}
            </span>
          </span>
          <span className="shrink-0 rounded-full bg-error px-3.5 py-1 text-label-medium font-medium text-on-error">
            {t('topbar.viewNow')}
          </span>
        </button>
      )}

      {/* Auth error banner (in normal flow) */}
      {showAuthBanner && (
        <div className="flex items-center justify-between gap-3 bg-warning-container px-4 py-2.5 text-body-small text-on-warning-container">
          <div className="flex min-w-0 items-center gap-2">
            <AlertTriangle className="h-4 w-4 shrink-0" />
            <span className="truncate">
              {t('topbar.authFailed')}{' '}
              <code className="rounded bg-surface/60 px-1.5 py-0.5 font-mono text-label-small text-on-surface">
                agy acp --login
              </code>
            </span>
          </div>
          <button
            type="button"
            onClick={() => void refreshHealth()}
            className="m3-touch-y m3-state-surface shrink-0 rounded-full border border-on-warning-container/40 px-3.5 py-1 text-label-medium font-medium text-on-warning-container"
          >
            {t('topbar.recheck')}
          </button>
        </div>
      )}
      {/* Upstream auth wall: the WebSocket handshake is answered by a login redirect. */}
      {wsStatus === 'unauthorized' && (
        <div className="flex items-center justify-between gap-3 bg-error-container px-4 py-2.5 text-body-small text-on-error-container">
          <div className="flex min-w-0 items-center gap-2">
            <ShieldAlert className="h-4 w-4 shrink-0" />
            <span className="truncate">{t('topbar.wsAuthExpired')}</span>
          </div>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="m3-touch-y m3-state-surface shrink-0 rounded-full border border-on-error-container/40 px-3.5 py-1 text-label-medium font-medium text-on-error-container"
          >
            {t('topbar.relogin')}
          </button>
        </div>
      )}
    </header>
  );
}
