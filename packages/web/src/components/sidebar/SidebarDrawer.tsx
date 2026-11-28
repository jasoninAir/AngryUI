import { useEffect, useState } from 'react';
import type { SessionListItem, Workspace } from '@agy-acp/shared';
import {
  Activity,
  AlertCircle,
  Archive,
  ArchiveRestore,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Folder,
  FolderOpen,
  FolderPlus,
  FolderTree,
  Github,
  Loader2,
  Menu,
  Pencil,
  Pin,
  PinOff,
  Plus,
  Power,
  RefreshCw,
  Settings,
  ShieldAlert,
  Star,
  Trash2,
  X,
} from 'lucide-react';
import { SafeImage } from '../common/SafeImage';
import { useT, type Locale } from '../../i18n';
import { useAutoHideScrollbar } from '../../lib/useAutoHideScrollbar';
import { useMediaQuery } from '../../lib/useMediaQuery';
import { useModalDialog } from '../../lib/useModalDialog';
import { useResizableWidth } from '../../lib/useResizableWidth';
import { api } from '../../services/api';
import { useAppStore } from '../../stores/appStore';
import { isActiveSession } from './sessionFilters';

type Translate = ReturnType<typeof useT>;

const GITHUB_REPO_URL = 'https://github.com/jasoninAir/AngryUI';

function formatSessionTime(t: Translate, locale: Locale, updatedAt: string | null): string {
  if (!updatedAt) return t('time.unknown');
  const date = new Date(updatedAt);
  if (Number.isNaN(date.getTime()) || date.getUTCFullYear() <= 1) return t('time.unknown');
  const now = Date.now();
  const diffMin = Math.floor((now - date.getTime()) / 60_000);
  if (diffMin < 1) return t('time.justNow');
  if (diffMin < 60) return t('time.minutes', { count: diffMin });
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return t('time.hours', { count: diffHr });
  return date.toLocaleDateString(locale, { month: 'numeric', day: 'numeric' });
}

function SessionStatusIcon({
  session,
  unread,
}: {
  session: SessionListItem;
  unread: boolean;
}) {
  const t = useT();
  if (session.status === 'awaiting_permission' || session.pendingPermissionCount > 0) {
    return (
      <ShieldAlert
        className="h-3.5 w-3.5 shrink-0 animate-pulse text-danger"
        aria-label={t('status.iconAwaiting')}
      />
    );
  }
  if (session.status === 'running') {
    return (
      <Loader2
        className="h-3.5 w-3.5 shrink-0 animate-spin text-accent"
        aria-label={t('status.iconWorking')}
      />
    );
  }
  if (session.status === 'error') {
    return <AlertCircle className="h-3.5 w-3.5 shrink-0 text-warning" aria-label={t('status.iconError')} />;
  }
  if (unread || session.hasCompletedWork) {
    return (
      <span className="relative flex shrink-0 items-center justify-center">
        <CheckCircle2
          className={`h-3.5 w-3.5 ${unread ? 'text-success' : 'text-success/85'}`}
          aria-label={t('status.iconCompleted')}
        />
        {unread && (
          <span className="absolute -top-0.5 -right-0.5 h-2 w-2 rounded-full bg-success ring-2 ring-canvas" />
        )}
      </span>
    );
  }
  if (session.isLoaded) {
    return (
      <span
        className="inline-block h-2 w-2 shrink-0 rounded-full bg-accent/80"
        aria-label={t('status.iconLoaded')}
      />
    );
  }
  if (session.archived) {
    return <Archive className="h-3.5 w-3.5 shrink-0 text-ink-3" aria-label={t('status.archived')} />;
  }
  return (
    <CheckCircle2
      className="h-3.5 w-3.5 shrink-0 text-ink-3/75"
      aria-label={t('status.iconHistory')}
    />
  );
}

function StatusBadge({ session, unread }: { session: SessionListItem; unread: boolean }) {
  const t = useT();
  if (session.status === 'awaiting_permission' || session.pendingPermissionCount > 0) {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-danger/20 px-1.5 py-0.5 text-caption-3 font-medium text-danger">
        <span className="h-1.5 w-1.5 animate-ping rounded-full bg-danger" />
        {t('status.awaitingPermission')}
      </span>
    );
  }
  if (session.status === 'running') {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-accent/20 px-1.5 py-0.5 text-caption-3 font-medium text-accent">
        {t('status.running')}
      </span>
    );
  }
  if (session.status === 'error') {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-warning/20 px-1.5 py-0.5 text-caption-3 font-medium text-warning">
        {t('status.error')}
      </span>
    );
  }
  if (unread) {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-success/20 px-1.5 py-0.5 text-caption-3 font-medium text-success">
        {t('status.newResult')}
      </span>
    );
  }
  if (session.hasCompletedWork) {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-success/15 px-1.5 py-0.5 text-caption-3 font-medium text-success">
        {t('status.completed')}
      </span>
    );
  }
  if (session.isLoaded) {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-accent/10 px-1.5 py-0.5 text-caption-3 font-medium text-accent">
        {t('status.standby')}
      </span>
    );
  }
  if (session.archived) {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-fill px-1.5 py-0.5 text-caption-3 font-medium text-ink-2">
        {t('status.archived')}
      </span>
    );
  }
  return null;
}

function DirBrowserModal({
  title,
  initialPath,
  onPick,
  onClose,
}: {
  title: string;
  initialPath?: string;
  onPick: (selectedPath: string) => Promise<void> | void;
  onClose: () => void;
}) {
  const t = useT();
  const [currentPath, setCurrentPath] = useState(initialPath || '');
  const [parentPath, setParentPath] = useState<string | null>(null);
  const [dirs, setDirs] = useState<Array<{ name: string; path: string }>>([]);
  const [manualPath, setManualPath] = useState(initialPath || '');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const dirDialogRef = useModalDialog<HTMLDialogElement>(true);

  const loadDir = async (target?: string) => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.listDirs(target);
      setCurrentPath(res.currentPath);
      setParentPath(res.parentPath);
      setDirs(res.dirs);
      setManualPath(res.currentPath);
    } catch (err) {
      setError(err instanceof Error ? err.message : t('dirBrowser.readFailed'));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadDir(initialPath);
  }, [initialPath]);

  const handleConfirm = async () => {
    setLoading(true);
    setError(null);
    try {
      await onPick(manualPath.trim() || currentPath);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : t('dirBrowser.actionFailed'));
      setLoading(false);
    }
  };

  return (
    <dialog
      ref={dirDialogRef}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => {
        if (e.target === dirDialogRef.current) onClose();
      }}
      className="fixed inset-0 m-0 flex h-full max-h-none w-full max-w-none items-end justify-center bg-transparent p-0 sm:items-center"
    >
      <div className="safe-bottom flex max-h-[85dvh] w-full max-w-lg flex-col rounded-t-2xl bg-surface shadow-2xl sm:rounded-2xl">
        <div className="flex items-center justify-between px-4 py-3">
          <h3 className="text-sm font-semibold text-ink">{title}</h3>
          <button
            type="button"
            onClick={onClose}
            className="flex h-10 w-10 items-center justify-center rounded-full text-ink-2 hover:bg-fill"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="space-y-2 p-3">
          <label className="block text-[0.6875rem] font-medium text-ink-2">{t('dirBrowser.pathLabel')}</label>
          <div className="flex gap-2">
            <input
              type="text"
              value={manualPath}
              onChange={(e) => setManualPath(e.target.value)}
              placeholder="/Users/..."
              className="min-h-[40px] flex-1 rounded-lg border border-line-strong bg-fill px-3 text-xs text-ink outline-none focus:border-accent"
            />
            <button
              type="button"
              onClick={() => void loadDir(manualPath)}
              className="min-h-[40px] rounded-lg border border-line-strong bg-fill px-3 text-xs text-ink hover:bg-raised"
            >
              {t('dirBrowser.go')}
            </button>
          </div>
          {error && <div className="text-xs text-danger">{error}</div>}
        </div>

        <div className="flex-1 overflow-y-auto p-2 space-y-1">
          {parentPath && (
            <button
              type="button"
              onClick={() => void loadDir(parentPath)}
              className="flex min-h-[44px] w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-xs text-accent hover:bg-fill"
            >
              <FolderOpen className="h-4 w-4 shrink-0" />
              <span>{t('dirBrowser.parent')}</span>
            </button>
          )}
          {loading ? (
            <div className="flex items-center justify-center py-8 text-xs text-ink-2">
              <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              {t('dirBrowser.loading')}
            </div>
          ) : dirs.length === 0 ? (
            <div className="py-8 text-center text-xs text-ink-3">{t('dirBrowser.empty')}</div>
          ) : (
            dirs.map((dir) => (
              <button
                key={dir.path}
                type="button"
                onClick={() => void loadDir(dir.path)}
                className="flex min-h-[44px] w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-xs text-ink hover:bg-fill active:bg-raised"
              >
                <Folder className="h-4 w-4 shrink-0 text-warning/80" />
                <span className="truncate">{dir.name}</span>
              </button>
            ))
          )}
        </div>

        <div className="flex items-center justify-end gap-2 p-3">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[44px] rounded-xl px-4 text-xs font-medium text-ink-2 hover:bg-fill"
          >
            {t('common.cancel')}
          </button>
          <button
            type="button"
            disabled={loading}
            onClick={() => void handleConfirm()}
            className="min-h-[44px] rounded-xl bg-accent px-4 text-xs font-semibold text-on-accent hover:bg-accent/85 disabled:opacity-50"
          >
            {t('dirBrowser.select')}
          </button>
        </div>
      </div>
    </dialog>
  );
}

function AddWorkspaceModal({
  homeDir,
  onAdd,
  onClose,
}: {
  homeDir: string;
  onAdd: (path: string, name?: string) => Promise<Workspace>;
  onClose: () => void;
}) {
  const t = useT();
  const [selectedPath, setSelectedPath] = useState(homeDir || '');
  const [name, setName] = useState('');
  const [pickerOpen, setPickerOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const addWsDialogRef = useModalDialog<HTMLDialogElement>(true);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedPath.trim()) {
      setError(t('addWs.pathRequired'));
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      await onAdd(selectedPath.trim(), name.trim() || undefined);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : t('addWs.failed'));
      setSubmitting(false);
    }
  };

  return (
    <>
      <dialog
        ref={addWsDialogRef}
        onCancel={(e) => {
          e.preventDefault();
          onClose();
        }}
        onClick={(e) => {
          if (e.target === addWsDialogRef.current) onClose();
        }}
        className="fixed inset-0 m-0 flex h-full max-h-none w-full max-w-none items-end justify-center bg-transparent p-0 sm:items-center"
      >
        <form
          onSubmit={(e) => void handleSubmit(e)}
          className="safe-bottom w-full max-w-md space-y-4 rounded-t-2xl bg-surface p-4 shadow-2xl sm:rounded-2xl"
        >
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-ink">{t('addWs.title')}</h3>
            <button
              type="button"
              onClick={onClose}
              className="flex h-10 w-10 items-center justify-center rounded-full text-ink-2 hover:bg-fill"
            >
              <X className="h-5 w-5" />
            </button>
          </div>

          <div className="space-y-1.5">
            <label className="block text-xs font-medium text-ink-2">{t('addWs.pathLabel')}</label>
            <div className="flex gap-2">
              <input
                type="text"
                value={selectedPath}
                onChange={(e) => setSelectedPath(e.target.value)}
                placeholder="/Users/jason/myprojects/..."
                className="min-h-[44px] flex-1 rounded-xl border border-line-strong bg-fill px-3 text-xs text-ink outline-none focus:border-accent"
              />
              <button
                type="button"
                onClick={() => setPickerOpen(true)}
                className="min-h-[44px] shrink-0 rounded-xl border border-line-strong bg-fill px-3 text-xs font-medium text-ink hover:bg-raised"
              >
                {t('addWs.browse')}
              </button>
            </div>
          </div>

          <div className="space-y-1.5">
            <label className="block text-xs font-medium text-ink-2">{t('addWs.aliasLabel')}</label>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={t('addWs.aliasPlaceholder')}
              className="min-h-[44px] w-full rounded-xl border border-line-strong bg-fill px-3 text-xs text-ink outline-none focus:border-accent"
            />
          </div>

          {error && <div className="text-xs text-danger">{error}</div>}

          <div className="flex justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[44px] rounded-xl px-4 text-xs text-ink-2 hover:bg-fill"
            >
              {t('common.cancel')}
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="min-h-[44px] rounded-xl bg-accent px-5 text-xs font-semibold text-on-accent hover:bg-accent/85 disabled:opacity-50"
            >
              {submitting ? t('addWs.adding') : t('addWs.confirm')}
            </button>
          </div>
        </form>
      </dialog>

      {pickerOpen && (
        <DirBrowserModal
          title={t('addWs.pickTitle')}
          initialPath={selectedPath || homeDir}
          onPick={(p) => setSelectedPath(p)}
          onClose={() => setPickerOpen(false)}
        />
      )}
    </>
  );
}

export function SidebarDrawer() {
  const t = useT();
  const locale = useAppStore((s) => s.locale);
  const sidebarOpen = useAppStore((s) => s.sidebarOpen);
  const sidebarPinned = useAppStore((s) => s.sidebarPinned);
  const showArchived = useAppStore((s) => s.showArchived);
  const sessionFilter = useAppStore((s) => s.sessionFilter);
  const unreadCompletedIds = useAppStore((s) => s.unreadCompletedIds);
  const setSidebarOpen = useAppStore((s) => s.setSidebarOpen);
  const setSettingsOpen = useAppStore((s) => s.setSettingsOpen);
  const setSidebarPinned = useAppStore((s) => s.setSidebarPinned);
  const setShowArchived = useAppStore((s) => s.setShowArchived);
  const setSessionFilter = useAppStore((s) => s.setSessionFilter);
  const workspaces = useAppStore((s) => s.workspaces);
  const homeDir = useAppStore((s) => s.homeDir);
  const sessionGroups = useAppStore((s) => s.sessionGroups);
  const activeSessionId = useAppStore((s) => s.activeSessionId);
  const loadingSessionId = useAppStore((s) => s.loadingSessionId);
  const snapshots = useAppStore((s) => s.snapshots);

  const refreshSessions = useAppStore((s) => s.refreshSessions);
  const addWorkspace = useAppStore((s) => s.addWorkspace);
  const renameWorkspace = useAppStore((s) => s.renameWorkspace);
  const removeWorkspace = useAppStore((s) => s.removeWorkspace);
  const createNewSession = useAppStore((s) => s.createNewSession);
  const selectSession = useAppStore((s) => s.selectSession);
  const renameSession = useAppStore((s) => s.renameSession);
  const archiveSession = useAppStore((s) => s.archiveSession);
  const toggleSessionStar = useAppStore((s) => s.toggleSessionStar);
  const closeActiveWorker = useAppStore((s) => s.closeActiveWorker);
  const bindSessionWorkspace = useAppStore((s) => s.bindSessionWorkspace);

  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>({});
  const [addWsOpen, setAddWsOpen] = useState(false);
  const [bindingSessionId, setBindingSessionId] = useState<string | null>(null);
  const [editingWorkspaceId, setEditingWorkspaceId] = useState<string | null>(null);
  const [editingWorkspaceName, setEditingWorkspaceName] = useState('');
  const [editingSessionId, setEditingSessionId] = useState<string | null>(null);
  const [editingSessionTitle, setEditingSessionTitle] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const workspaceScroll = useAutoHideScrollbar<HTMLDivElement>();
  /** Wide layout: the drawer either sits pinned beside the page or collapses
   *  into a narrow icon rail. Narrow layout: it slides over the page. */
  const isWide = useMediaQuery('(min-width: 1024px)');
  const drawerDialogRef = useModalDialog<HTMLDialogElement>(sidebarOpen && !isWide);
  const sidebarResize = useResizableWidth({
    storageKey: 'agy_acp_sidebar_width',
    initial: 320,
    // The header needs the logo plus four icon buttons; below this they collide.
    min: 248,
    max: 640,
  });

  const totalArchivedCount = sessionGroups.reduce(
    (sum, g) => sum + g.sessions.filter((s) => s.archived).length,
    0,
  );

  const visibleGroups = sessionGroups
    .map((group) => {
      const filteredSessions = group.sessions.filter((s) => {
        if (showArchived ? !s.archived : s.archived) return false;
        if (sessionFilter === 'starred') return Boolean(s.starred);
        if (sessionFilter === 'active') return isActiveSession(s);
        return true;
      });
      return {
        ...group,
        sessions: filteredSessions,
        totalSessionCount: group.sessions.length,
      };
    })
    .filter((group) => {
      if (showArchived) {
        return group.sessions.length > 0;
      }
      if (group.isUnassigned) {
        return group.sessions.length > 0;
      }
      if (sessionFilter !== 'all') {
        return group.sessions.length > 0;
      }
      return true;
    });

  // Workspace groups start collapsed (a tidy overview); sessions without a
  // workspace stay expanded so they remain reachable.
  const isGroupCollapsed = (id: string, isUnassigned: boolean) =>
    collapsedGroups[id] ?? !isUnassigned;

  /** Drops the repetitive home prefix so the deepest folder stays visible. */
  const displayPath = (path: string): string => {
    const stripped = homeDir && path.startsWith(homeDir)
      ? path.slice(homeDir.length)
      : path.replace(/^\/(?:Users|home)\/[^/]+/, '');
    return stripped.replace(/^\//, '') || path;
  };

  const toggleGroup = (id: string, isUnassigned: boolean) =>
    setCollapsedGroups((prev) => ({ ...prev, [id]: !isGroupCollapsed(id, isUnassigned) }));

  const handleRefresh = async () => {
    setRefreshing(true);
    await refreshSessions();
    setRefreshing(false);
  };

  const commitWorkspaceRename = async (workspaceId: string) => {
    const trimmed = editingWorkspaceName.trim();
    if (!trimmed) {
      setEditingWorkspaceId(null);
      return;
    }
    try {
      await renameWorkspace(workspaceId, trimmed);
    } finally {
      setEditingWorkspaceId(null);
    }
  };

  const commitSessionRename = async (sessionId: string) => {
    const trimmed = editingSessionTitle.trim();
    if (!trimmed) {
      setEditingSessionId(null);
      return;
    }
    try {
      await renameSession(sessionId, trimmed);
    } finally {
      setEditingSessionId(null);
    }
  };

  /**
   * The scope icons (tree / starred / active) are shared by the full drawer and
   * the collapsed rail, so both offer the same one-tap shortcuts.
   */
  const scopeIcon = (
    id: 'all' | 'starred' | 'active',
    label: string,
    Icon: typeof FolderTree,
    extra?: 'ml-auto',
  ) => {
    const selected = sessionFilter === id;
    return (
      <button
        key={id}
        type="button"
        onClick={() => {
          setSessionFilter(id);
          if (extra === 'ml-auto') return;
          // The rail only shows the icon; open the drawer so the list is visible.
          if (!sidebarPinned && isWide) setSidebarPinned(true);
          else if (!isWide) setSidebarOpen(true);
        }}
        className={`${extra ?? ''} touch-44 flex h-9 w-9 items-center justify-center rounded-lg transition-colors ${
          selected ? 'bg-accent-soft text-accent' : 'text-ink-3 hover:bg-veil hover:text-ink'
        }`}
        aria-label={label}
        data-tip={label}
        aria-pressed={selected}
      >
        <Icon className="h-[18px] w-[18px]" />
      </button>
    );
  };

  const toggleSidebar = () => {
    if (isWide) {
      setSidebarPinned(!sidebarPinned);
      setSidebarOpen(false);
    } else {
      setSidebarOpen(true);
    }
  };

  const sidebarBody = (
    <>
      {/* Row 1 — the menu button and the mark, nothing else */}
      <div className="flex items-center gap-2 px-3.5 pt-3">
        <button
          type="button"
          onClick={toggleSidebar}
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-ink-2 transition-colors hover:bg-veil hover:text-ink"
          aria-label={sidebarPinned ? t('sidebar.unpin') : t('sidebar.pin')}
          data-tip={sidebarPinned ? t('sidebar.unpin') : t('sidebar.pin')}
        >
          <Menu className="h-5 w-5" />
        </button>
        <SafeImage
          src="/icon.png"
          alt={t('sidebar.title')}
          tip={t('sidebar.title')}
          width={36}
          height={36}
          className="h-9 w-9 shrink-0"
        />
      </div>

      {/* Row 2 — scope filters on the left, the new-workspace button on the right */}
      <div className="flex items-center gap-0.5 px-3.5 pt-2 pb-2">
        {scopeIcon('all', t('sidebar.filterAll'), FolderTree)}
        {scopeIcon('starred', t('sidebar.filterStarred'), Star)}
        {scopeIcon('active', t('sidebar.filterActive'), Activity)}
        <button
          type="button"
          onClick={() => setShowArchived(!showArchived)}
          className={`flex h-9 w-9 items-center justify-center rounded-lg transition-colors ${
            showArchived ? 'bg-accent-soft text-accent' : 'text-ink-3 hover:bg-veil hover:text-ink'
          }`}
          aria-label={showArchived ? t('sidebar.active') : t('sidebar.archived')}
          data-tip={
            showArchived
              ? t('sidebar.active')
              : totalArchivedCount > 0
                ? t('sidebar.archivedCount', { count: totalArchivedCount })
                : t('sidebar.archived')
          }
          aria-pressed={showArchived}
        >
          <Archive className="h-[18px] w-[18px]" />
        </button>
        <button
          type="button"
          onClick={() => void handleRefresh()}
          className="flex h-9 w-9 items-center justify-center rounded-lg text-ink-3 transition-colors hover:bg-veil hover:text-ink"
          aria-label={t('sidebar.refresh')}
          data-tip={t('sidebar.refresh')}
        >
          <RefreshCw className={`h-4 w-4 ${refreshing ? 'animate-spin' : ''}`} />
        </button>
        <button
          type="button"
          onClick={() => setAddWsOpen(true)}
          className="ml-auto flex h-9 w-9 items-center justify-center rounded-lg text-accent transition-colors hover:bg-accent-soft"
          aria-label={t('sidebar.addWorkspace')}
          data-tip={t('sidebar.addWorkspace')}
        >
          <FolderPlus className="h-4 w-4" />
        </button>
      </div>

      {/* Workspace -> Sessions tree */}
      <nav
        aria-label={t('sidebar.title')}
        className="flex-1 overflow-y-auto px-3.5 py-4"
        data-autohide-scrollbar=""
        ref={workspaceScroll.ref}
        onScroll={workspaceScroll.onScroll}
      >
        {!showArchived && workspaces.length === 0 && (
          <button
            type="button"
            onClick={() => setAddWsOpen(true)}
            className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl border border-dashed border-accent/40 bg-accent/5 px-3 py-3 text-xs font-medium text-accent hover:bg-accent/15"
          >
            <FolderPlus className="h-4 w-4" />
            {t('sidebar.addFirstWorkspace')}
          </button>
        )}
        {showArchived && visibleGroups.length === 0 && (
          <div className="rounded-xl border border-line bg-surface/40 p-6 text-center text-xs text-ink-3">
            {t('sidebar.noArchived')}
          </div>
        )}
        <ul className="list-none space-y-5">
        {visibleGroups.map((group) => {
          const collapsed = isGroupCollapsed(group.id, group.isUnassigned);
          const runningCount = group.sessions.filter((s) => s.status === 'running').length;
          const permCount = group.sessions.filter(
            (s) => s.status === 'awaiting_permission' || s.pendingPermissionCount > 0,
          ).length;
          const unreadCount = group.sessions.filter((s) => unreadCompletedIds[s.sessionId]).length;

          return (
            <li key={group.id} className="overflow-hidden">
              <div className="group/ws relative flex items-center justify-between gap-1 overflow-hidden px-0.5 pb-1.5">
                {editingWorkspaceId === group.id ? (
                  <form
                    className="flex min-w-0 flex-1 items-center gap-1"
                    onSubmit={(e) => {
                      e.preventDefault();
                      void commitWorkspaceRename(group.id);
                    }}
                  >
                    <input
                      type="text"
                      autoFocus
                      value={editingWorkspaceName}
                      onChange={(e) => setEditingWorkspaceName(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Escape') setEditingWorkspaceId(null);
                      }}
                      className="min-w-0 flex-1 rounded-lg border border-accent/60 bg-fill px-2 py-1 text-xs text-ink outline-none"
                      aria-label={t('sidebar.newWorkspaceName')}
                    />
                    <button
                      type="submit"
                      className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-accent text-on-accent"
                      aria-label={t('sidebar.saveWorkspaceName')}
                    >
                      <Check className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditingWorkspaceId(null)}
                      className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-ink-2 hover:bg-fill"
                      aria-label={t('sidebar.cancelRename')}
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </form>
                ) : (
                  <button
                    type="button"
                    onClick={() => toggleGroup(group.id, group.isUnassigned)}
                    className="flex min-h-[36px] min-w-0 flex-1 items-center gap-1.5 text-left"
                  >
                    {collapsed ? (
                      <ChevronRight className="h-4 w-4 shrink-0 text-ink-2" />
                    ) : (
                      <ChevronDown className="h-4 w-4 shrink-0 text-ink-2" />
                    )}
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <span className="truncate text-subhead font-semibold tracking-tight text-ink">
                          {group.name}
                        </span>
                        {permCount > 0 && (
                          <span className="shrink-0 rounded bg-danger/15 px-1.5 py-0.2 text-[0.5625rem] font-medium text-danger">
                            {t('sidebar.pendingBadge', { count: permCount })}
                          </span>
                        )}
                        {runningCount > 0 && (
                          <span className="shrink-0 rounded bg-accent-soft px-1.5 py-0.2 text-[0.5625rem] font-medium text-accent">
                            {t('sidebar.runningBadge', { count: runningCount })}
                          </span>
                        )}
                        {unreadCount > 0 && (
                          <span className="shrink-0 rounded bg-success/15 px-1.5 py-0.2 text-[0.5625rem] font-medium text-success">
                            {t('sidebar.unreadBadge', { count: unreadCount })}
                          </span>
                        )}
                      </div>
                      {group.path && (
                        <div className="truncate font-mono text-caption-2 text-ink-3">
                          {displayPath(group.path)}
                        </div>
                      )}
                    </div>
                  </button>
                )}

                {!group.isUnassigned && !showArchived && editingWorkspaceId !== group.id && (
                  <div className="hover-actions absolute inset-y-0 right-0 flex items-center gap-0.5 pl-2 translate-x-[calc(100%-1.75rem)] group-hover/ws:translate-x-0 [@media(hover:none)]:static [@media(hover:none)]:translate-x-0">
                    <div className="hover-fade pointer-events-none absolute inset-y-0 right-0 -left-14 bg-linear bg-linear-to-l from-drawer to-transparent group-hover/ws:opacity-100" />
                    <button
                      type="button"
                      disabled={loadingSessionId === '__new__'}
                      onClick={() => {
                        void createNewSession(group.id).catch(() => {});
                      }}
                      aria-label={t('sidebar.new')}
                      data-tip={t('sidebar.new')}
                      className="flex h-7 w-7 items-center justify-center rounded-md text-accent transition-colors hover:bg-accent-soft disabled:opacity-50"
                    >
                      <Plus className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setEditingWorkspaceId(group.id);
                        setEditingWorkspaceName(group.name);
                      }}
                      className="flex h-7 w-7 items-center justify-center rounded-md text-ink-3 transition-colors hover:bg-veil hover:text-ink"
                      data-tip={t('sidebar.renameWorkspace')}
                      aria-label={t('sidebar.renameWorkspaceAria', { name: group.name })}
                    >
                      <Pencil className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        if (
                          window.confirm(
                            t('sidebar.removeWorkspaceConfirm', {
                              name: group.name,
                              count: group.totalSessionCount,
                            }),
                          )
                        ) {
                          void removeWorkspace(group.id).catch(() => {});
                        }
                      }}
                      className="flex h-7 w-7 items-center justify-center rounded-md text-ink-3 hover:bg-fill hover:text-danger"
                      data-tip={t('sidebar.removeWorkspace')}
                      aria-label={t('sidebar.removeWorkspaceAria', { name: group.name })}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                )}
              </div>

              {!collapsed && (
                <ul className="mt-1 ml-1.5 list-none space-y-0.5">
                  {group.sessions.length === 0 ? (
                    <li className="px-2 py-2 text-center text-caption text-ink-3">
                      {t('sidebar.noSessions')}
                    </li>
                  ) : (
                    group.sessions.map((s) => {
                      const isActive = s.sessionId === activeSessionId;
                      const isLoading = loadingSessionId === s.sessionId;
                      const isUnread = Boolean(unreadCompletedIds[s.sessionId]);
                      const snap = snapshots[s.sessionId];
                      const extraDirs = snap?.additionalDirectories ?? s.additionalDirectories ?? [];
                      return (
                        <li
                          key={s.sessionId}
                          className={`[contain-intrinsic-size:auto_60px] [content-visibility:auto] rounded-lg p-1.5 transition-colors ${
                            isActive
                              ? 'border border-accent/40 bg-accent/15'
                              : 'border border-transparent hover:bg-fill/60'
                          }`}
                        >
                          {editingSessionId === s.sessionId ? (
                            <form
                              className="flex items-center gap-1"
                              onSubmit={(e) => {
                                e.preventDefault();
                                void commitSessionRename(s.sessionId);
                              }}
                            >
                              <input
                                type="text"
                                autoFocus
                                value={editingSessionTitle}
                                onChange={(e) => setEditingSessionTitle(e.target.value)}
                                onKeyDown={(e) => {
                                  if (e.key === 'Escape') setEditingSessionId(null);
                                }}
                                className="min-w-0 flex-1 rounded-lg border border-accent/60 bg-fill px-2 py-1 text-xs text-ink outline-none"
                                aria-label={t('sidebar.sessionTitle')}
                              />
                              <button
                                type="submit"
                                className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-accent text-on-accent"
                                aria-label={t('sidebar.saveSessionTitle')}
                              >
                                <Check className="h-3.5 w-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => setEditingSessionId(null)}
                                className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-ink-2 hover:bg-fill"
                                aria-label={t('sidebar.cancelRename')}
                              >
                                <X className="h-3.5 w-3.5" />
                              </button>
                            </form>
                          ) : (
                            <div className="group/sess relative flex items-start justify-between gap-1.5 overflow-hidden">
                              <button
                                type="button"
                                onClick={() => {
                                  void selectSession(s.sessionId).catch(() => {});
                                }}
                                className="min-w-0 flex-1 text-left"
                              >
                                <div className="flex items-center gap-1.5">
                                  {isLoading ? (
                                    <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-accent" />
                                  ) : (
                                    <SessionStatusIcon session={s} unread={isUnread} />
                                  )}
                                  <span className="truncate text-subhead text-ink">
                                    {s.title || t('chat.newSession')}
                                  </span>
                                </div>
                                <div className="mt-1 flex flex-wrap items-center gap-1.5 pl-5">
                                  <StatusBadge session={s} unread={isUnread} />
                                  <span className="text-caption text-ink-3">
                                    {formatSessionTime(t, locale, s.updatedAt)}
                                  </span>
                                  {s.skipPermissions && (
                                    <span className="inline-flex items-center gap-1 rounded-full bg-warning/15 px-1.5 py-0.5 text-caption-3 font-medium text-warning">
                                      {t('sidebar.skipPermissions')}
                                    </span>
                                  )}
                                  {extraDirs.length > 0 && (
                                    <span className="text-caption text-ink-3">
                                      {t('sidebar.dirsCount', { count: extraDirs.length })}
                                    </span>
                                  )}
                                </div>
                              </button>

                              <div className="hover-actions absolute inset-y-0 right-0 flex items-center gap-0.5 pl-2 translate-x-full group-hover/sess:translate-x-0 [@media(hover:none)]:static [@media(hover:none)]:translate-x-0">
                                <div className="hover-fade pointer-events-none absolute inset-y-0 right-0 -left-20 bg-linear bg-linear-to-l from-drawer to-transparent group-hover/sess:opacity-100" />
                                {group.isUnassigned && !s.archived && workspaces.length > 0 && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setBindingSessionId(
                                        bindingSessionId === s.sessionId ? null : s.sessionId,
                                      )
                                    }
                                    className="rounded-full px-2 py-1 text-caption-2 text-accent hover:bg-fill"
                                  >
                                    {t('sidebar.classify')}
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() => {
                                    setEditingSessionId(s.sessionId);
                                    setEditingSessionTitle(s.title);
                                  }}
                                  className="flex h-7 w-7 items-center justify-center rounded-lg text-ink-2 hover:bg-fill hover:text-ink"
                                  data-tip={t('sidebar.renameSession')}
                                  aria-label={t('sidebar.renameSessionAria', { title: s.title })}
                                >
                                  <Pencil className="h-3.5 w-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    void toggleSessionStar(s.sessionId, !s.starred);
                                  }}
                                  className={`flex h-7 w-7 items-center justify-center rounded-lg transition-colors ${
                                    s.starred
                                      ? 'text-warning hover:bg-warning/10'
                                      : 'text-ink-3 hover:bg-fill hover:text-warning'
                                  }`}
                                  data-tip={s.starred ? t('sidebar.unstar') : t('sidebar.star')}
                                  aria-label={
                                    s.starred
                                      ? t('sidebar.unstarAria', { title: s.title })
                                      : t('sidebar.starAria', { title: s.title })
                                  }
                                >
                                  <Star
                                    className={`h-3.5 w-3.5 ${s.starred ? 'fill-current' : ''}`}
                                  />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    void archiveSession(s.sessionId, !s.archived).catch(() => {});
                                  }}
                                  className="flex h-7 w-7 items-center justify-center rounded-lg text-ink-2 hover:bg-fill hover:text-warning"
                                  data-tip={s.archived ? t('sidebar.unarchive') : t('sidebar.archive')}
                                  aria-label={
                                    s.archived
                                      ? t('sidebar.unarchiveAria', { title: s.title })
                                      : t('sidebar.archiveAria', { title: s.title })
                                  }
                                >
                                  {s.archived ? (
                                    <ArchiveRestore className="h-3.5 w-3.5" />
                                  ) : (
                                    <Archive className="h-3.5 w-3.5" />
                                  )}
                                </button>
                                {s.isLoaded && !s.archived && (
                                  <button
                                    type="button"
                                    onClick={() => void closeActiveWorker(s.sessionId)}
                                    className="flex h-7 w-7 items-center justify-center rounded-md text-ink-3 transition-colors hover:bg-veil hover:text-danger"
                                    data-tip={t('sidebar.closeWorker')}
                                    aria-label={t('sidebar.closeWorkerAria')}
                                  >
                                    <Power className="h-3.5 w-3.5" />
                                  </button>
                                )}
                              </div>
                            </div>
                          )}

                          {bindingSessionId === s.sessionId && (
                            <div className="mt-2 flex flex-wrap gap-1">
                              {workspaces.map((ws) => (
                                <button
                                  key={ws.id}
                                  type="button"
                                  onClick={() => {
                                    setBindingSessionId(null);
                                    void bindSessionWorkspace(s.sessionId, ws.id);
                                  }}
                                  className="rounded-md border border-line-strong bg-fill px-2 py-1 text-[0.6875rem] text-ink hover:border-accent"
                                >
                                  {ws.name}
                                </button>
                              ))}
                            </div>
                          )}
                        </li>
                      );
                    })
                  )}
                </ul>
              )}
            </li>
          );
        })}
        </ul>
      </nav>

      {/* Footer: settings on the left, project link on the right */}
      <footer className="mt-2 flex items-center justify-between gap-2 px-2.5 py-2">
        <button
          type="button"
          onClick={() => setSettingsOpen(true)}
          className="inline-flex min-h-[34px] items-center gap-1.5 rounded-full px-2 text-caption text-ink-2 transition-colors hover:bg-veil hover:text-ink"
          data-tip={t('sidebar.settings')}
        >
          <Settings className="h-3.5 w-3.5" />
          {t('sidebar.settings')}
        </button>
        <a
          href={GITHUB_REPO_URL}
          target="_blank"
          rel="noreferrer"
          className="inline-flex min-h-[34px] items-center gap-1.5 rounded-full px-2 text-caption text-ink-3 transition-colors hover:bg-veil hover:text-ink"
          data-tip={GITHUB_REPO_URL}
        >
          <Github className="h-3.5 w-3.5" />
          GitHub
        </a>
      </footer>
    </>
  );

  return (
    <>
      {/* Wide layout, drawer open: a resizable column beside the page */}
      {isWide && sidebarPinned && (
        <aside
          className="glass-frame glass-edge relative hidden h-full shrink-0 flex-col lg:flex"
          style={{ width: sidebarResize.width }}
        >
          {sidebarBody}
          <div
            {...sidebarResize.handleProps}
            role="separator"
            aria-orientation="vertical"
            aria-label={t('common.resize')}
            data-tip={t('common.resize')}
            className="absolute top-0 right-0 z-20 h-full w-1.5 cursor-col-resize touch-none transition-colors hover:bg-accent/40"
          />
        </aside>
      )}

      {/* Wide layout, drawer collapsed: a narrow icon rail that keeps the
          one-tap shortcuts reachable without giving up the reading width */}
      {isWide && !sidebarPinned && (
        <aside className="glass-frame glass-edge relative hidden h-full w-20 shrink-0 flex-col items-center lg:flex">
          {/* Collapsed rail: the mark opens the drawer again, so the three
              bars have no place here. */}
          <div className="mt-3 flex flex-col items-center gap-1">
            <button
              type="button"
              onClick={() => setSidebarPinned(true)}
              className="flex h-9 w-9 items-center justify-center rounded-lg transition-colors hover:bg-veil"
              aria-label={t('sidebar.pin')}
              data-tip={t('sidebar.pin')}
            >
              <SafeImage
                src="/icon.png"
                alt={t('sidebar.title')}
                tip={t('sidebar.title')}
                width={28}
                height={28}
                className="h-7 w-7"
              />
            </button>
            {scopeIcon('all', t('sidebar.filterAll'), FolderTree)}
            {scopeIcon('starred', t('sidebar.filterStarred'), Star)}
            {scopeIcon('active', t('sidebar.filterActive'), Activity)}
            {/* The same shortcut the open drawer offers, one tap away. */}
            <button
              type="button"
              onClick={() => setAddWsOpen(true)}
              className="flex h-9 w-9 items-center justify-center rounded-lg text-accent transition-colors hover:bg-accent-soft"
              aria-label={t('sidebar.addWorkspace')}
              data-tip={t('sidebar.addWorkspace')}
            >
              <FolderPlus className="h-4.5 w-4.5" />
            </button>
          </div>

          <div className="flex-1" />

          <div className="flex flex-col items-center gap-1 pb-3">
            <button
              type="button"
              onClick={() => setSettingsOpen(true)}
              className="flex h-9 w-9 items-center justify-center rounded-lg text-ink-3 transition-colors hover:bg-veil hover:text-ink"
              aria-label={t('sidebar.settings')}
              data-tip={t('sidebar.settings')}
            >
              <Settings className="h-4 w-4" />
            </button>
            <a
              href={GITHUB_REPO_URL}
              target="_blank"
              rel="noreferrer"
              className="flex h-9 w-9 items-center justify-center rounded-lg text-ink-3 transition-colors hover:bg-veil hover:text-ink"
              data-tip={GITHUB_REPO_URL}
              aria-label="GitHub"
            >
              <Github className="h-4 w-4" />
            </a>
          </div>
        </aside>
      )}

      {/* Narrow layout: the drawer slides over the page as a modal dialog, so
          the page behind it is inert and focus stays inside the drawer. */}
      {sidebarOpen && !isWide && (
        <dialog
          ref={drawerDialogRef}
          onCancel={(e) => {
            e.preventDefault();
            setSidebarOpen(false);
          }}
          onClick={(e) => {
            if (e.target === drawerDialogRef.current) setSidebarOpen(false);
          }}
          className="canvas-backdrop fixed inset-0 m-0 h-full max-h-none w-full max-w-none bg-transparent p-0"
        >
          <aside className="safe-top safe-bottom glass-frame glass-edge relative flex h-full w-[86vw] max-w-sm flex-col overflow-hidden rounded-r-2xl shadow-2xl">
            {sidebarBody}
          </aside>
        </dialog>
      )}

      {addWsOpen && (
        <AddWorkspaceModal
          homeDir={homeDir}
          onAdd={addWorkspace}
          onClose={() => setAddWsOpen(false)}
        />
      )}

    </>
  );
}
