import { useEffect, useState } from 'react';
import type { SessionListItem, Workspace } from '@agy-acp/shared';
import {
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
  Github,
  Loader2,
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
import { useT, type Locale } from '../../i18n';
import { useResizableWidth } from '../../lib/useResizableWidth';
import { api } from '../../services/api';
import { useAppStore } from '../../stores/appStore';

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
        className="h-3.5 w-3.5 shrink-0 animate-pulse text-rose-400"
        aria-label={t('status.iconAwaiting')}
      />
    );
  }
  if (session.status === 'running') {
    return (
      <Loader2
        className="h-3.5 w-3.5 shrink-0 animate-spin text-sky-400"
        aria-label={t('status.iconWorking')}
      />
    );
  }
  if (session.status === 'error') {
    return <AlertCircle className="h-3.5 w-3.5 shrink-0 text-amber-400" aria-label={t('status.iconError')} />;
  }
  if (unread || session.hasCompletedWork) {
    return (
      <span className="relative flex shrink-0 items-center justify-center">
        <CheckCircle2
          className={`h-3.5 w-3.5 ${unread ? 'text-emerald-400' : 'text-emerald-500/85'}`}
          aria-label={t('status.iconCompleted')}
        />
        {unread && (
          <span className="absolute -top-0.5 -right-0.5 h-2 w-2 rounded-full bg-emerald-400 ring-2 ring-slate-950" />
        )}
      </span>
    );
  }
  if (session.isLoaded) {
    return (
      <span
        className="inline-block h-2 w-2 shrink-0 rounded-full bg-sky-400/80"
        aria-label={t('status.iconLoaded')}
      />
    );
  }
  if (session.archived) {
    return <Archive className="h-3.5 w-3.5 shrink-0 text-slate-500" aria-label={t('status.archived')} />;
  }
  return (
    <CheckCircle2
      className="h-3.5 w-3.5 shrink-0 text-slate-500/75"
      aria-label={t('status.iconHistory')}
    />
  );
}

function StatusBadge({ session, unread }: { session: SessionListItem; unread: boolean }) {
  const t = useT();
  if (session.status === 'awaiting_permission' || session.pendingPermissionCount > 0) {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-rose-500/20 px-1.5 py-0.5 text-[10px] font-medium text-rose-300">
        <span className="h-1.5 w-1.5 animate-ping rounded-full bg-rose-400" />
        {t('status.awaitingPermission')}
      </span>
    );
  }
  if (session.status === 'running') {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-sky-500/20 px-1.5 py-0.5 text-[10px] font-medium text-sky-300">
        {t('status.running')}
      </span>
    );
  }
  if (session.status === 'error') {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-medium text-amber-300">
        {t('status.error')}
      </span>
    );
  }
  if (unread) {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/20 px-1.5 py-0.5 text-[10px] font-medium text-emerald-300">
        {t('status.newResult')}
      </span>
    );
  }
  if (session.hasCompletedWork) {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-medium text-emerald-300">
        {t('status.completed')}
      </span>
    );
  }
  if (session.isLoaded) {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-sky-500/10 px-1.5 py-0.5 text-[10px] font-medium text-sky-300">
        {t('status.standby')}
      </span>
    );
  }
  if (session.archived) {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-slate-800 px-1.5 py-0.5 text-[10px] font-medium text-slate-400">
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
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 backdrop-blur-xs sm:items-center">
      <div className="safe-bottom flex max-h-[85dvh] w-full max-w-lg flex-col rounded-t-2xl border border-slate-800 bg-slate-900 shadow-2xl sm:rounded-2xl">
        <div className="flex items-center justify-between border-b border-slate-800 px-4 py-3">
          <h3 className="text-sm font-semibold text-white">{title}</h3>
          <button
            type="button"
            onClick={onClose}
            className="flex h-10 w-10 items-center justify-center rounded-full text-slate-400 hover:bg-slate-800"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="space-y-2 border-b border-slate-800 p-3">
          <label className="block text-[11px] font-medium text-slate-400">{t('dirBrowser.pathLabel')}</label>
          <div className="flex gap-2">
            <input
              type="text"
              value={manualPath}
              onChange={(e) => setManualPath(e.target.value)}
              placeholder="/Users/..."
              className="min-h-[40px] flex-1 rounded-lg border border-slate-700 bg-slate-950 px-3 text-xs text-slate-100 outline-none focus:border-sky-500"
            />
            <button
              type="button"
              onClick={() => void loadDir(manualPath)}
              className="min-h-[40px] rounded-lg border border-slate-700 bg-slate-800 px-3 text-xs text-slate-200 hover:bg-slate-700"
            >
              {t('dirBrowser.go')}
            </button>
          </div>
          {error && <div className="text-xs text-rose-400">{error}</div>}
        </div>

        <div className="flex-1 overflow-y-auto p-2 space-y-1">
          {parentPath && (
            <button
              type="button"
              onClick={() => void loadDir(parentPath)}
              className="flex min-h-[44px] w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-xs text-sky-300 hover:bg-slate-800"
            >
              <FolderOpen className="h-4 w-4 shrink-0" />
              <span>{t('dirBrowser.parent')}</span>
            </button>
          )}
          {loading ? (
            <div className="flex items-center justify-center py-8 text-xs text-slate-400">
              <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              {t('dirBrowser.loading')}
            </div>
          ) : dirs.length === 0 ? (
            <div className="py-8 text-center text-xs text-slate-500">{t('dirBrowser.empty')}</div>
          ) : (
            dirs.map((dir) => (
              <button
                key={dir.path}
                type="button"
                onClick={() => void loadDir(dir.path)}
                className="flex min-h-[44px] w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-xs text-slate-200 hover:bg-slate-800 active:bg-slate-700"
              >
                <Folder className="h-4 w-4 shrink-0 text-amber-400/80" />
                <span className="truncate">{dir.name}</span>
              </button>
            ))
          )}
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-slate-800 p-3">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[44px] rounded-xl px-4 text-xs font-medium text-slate-300 hover:bg-slate-800"
          >
            {t('common.cancel')}
          </button>
          <button
            type="button"
            disabled={loading}
            onClick={() => void handleConfirm()}
            className="min-h-[44px] rounded-xl bg-sky-500 px-4 text-xs font-semibold text-slate-950 hover:bg-sky-400 disabled:opacity-50"
          >
            {t('dirBrowser.select')}
          </button>
        </div>
      </div>
    </div>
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
      <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 backdrop-blur-xs sm:items-center">
        <form
          onSubmit={(e) => void handleSubmit(e)}
          className="safe-bottom w-full max-w-md space-y-4 rounded-t-2xl border border-slate-800 bg-slate-900 p-4 shadow-2xl sm:rounded-2xl"
        >
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-white">{t('addWs.title')}</h3>
            <button
              type="button"
              onClick={onClose}
              className="flex h-10 w-10 items-center justify-center rounded-full text-slate-400 hover:bg-slate-800"
            >
              <X className="h-5 w-5" />
            </button>
          </div>

          <div className="space-y-1.5">
            <label className="block text-xs font-medium text-slate-300">{t('addWs.pathLabel')}</label>
            <div className="flex gap-2">
              <input
                type="text"
                value={selectedPath}
                onChange={(e) => setSelectedPath(e.target.value)}
                placeholder="/Users/jason/myprojects/..."
                className="min-h-[44px] flex-1 rounded-xl border border-slate-700 bg-slate-950 px-3 text-xs text-slate-100 outline-none focus:border-sky-500"
              />
              <button
                type="button"
                onClick={() => setPickerOpen(true)}
                className="min-h-[44px] shrink-0 rounded-xl border border-slate-700 bg-slate-800 px-3 text-xs font-medium text-slate-200 hover:bg-slate-700"
              >
                {t('addWs.browse')}
              </button>
            </div>
          </div>

          <div className="space-y-1.5">
            <label className="block text-xs font-medium text-slate-300">{t('addWs.aliasLabel')}</label>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={t('addWs.aliasPlaceholder')}
              className="min-h-[44px] w-full rounded-xl border border-slate-700 bg-slate-950 px-3 text-xs text-slate-100 outline-none focus:border-sky-500"
            />
          </div>

          {error && <div className="text-xs text-rose-400">{error}</div>}

          <div className="flex justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[44px] rounded-xl px-4 text-xs text-slate-300 hover:bg-slate-800"
            >
              {t('common.cancel')}
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="min-h-[44px] rounded-xl bg-sky-500 px-5 text-xs font-semibold text-slate-950 hover:bg-sky-400 disabled:opacity-50"
            >
              {submitting ? t('addWs.adding') : t('addWs.confirm')}
            </button>
          </div>
        </form>
      </div>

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
  const sidebarResize = useResizableWidth({
    storageKey: 'agy_acp_sidebar_width',
    initial: 320,
    min: 240,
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
        if (sessionFilter === 'active') {
          return (
            s.status === 'running' ||
            s.status === 'awaiting_permission' ||
            s.pendingPermissionCount > 0
          );
        }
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

  const sidebarBody = (
    <>
      {/* Header */}
      <div className="flex items-center justify-between border-b border-line px-3.5 py-3">
        <div className="flex min-w-0 items-center gap-2">
          <img
            src="/icon.png"
            alt={t('sidebar.title')}
            title={t('sidebar.title')}
            className="h-8 w-8 shrink-0"
          />
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={() => setShowArchived(!showArchived)}
            className={`relative flex h-8 w-8 items-center justify-center rounded-md transition-colors ${
              showArchived
                ? 'bg-amber-500/15 text-amber-200'
                : 'text-ink-3 hover:bg-veil hover:text-ink-2'
            }`}
            aria-label={showArchived ? t('sidebar.active') : t('sidebar.archived')}
            title={
              showArchived
                ? t('sidebar.active')
                : totalArchivedCount > 0
                  ? t('sidebar.archivedCount', { count: totalArchivedCount })
                  : t('sidebar.archived')
            }
          >
            <Archive className="h-3.5 w-3.5" />
            {totalArchivedCount > 0 && !showArchived && (
              <span className="absolute -top-0.5 -right-0.5 flex h-3.5 min-w-[14px] items-center justify-center rounded-full bg-amber-500 px-1 text-[9px] font-bold text-slate-950">
                {totalArchivedCount}
              </span>
            )}
          </button>
          <button
            type="button"
            onClick={() => void handleRefresh()}
            className="flex h-8 w-8 items-center justify-center rounded-md text-ink-3 transition-colors hover:bg-veil hover:text-ink"
            aria-label={t('sidebar.refresh')}
          >
            <RefreshCw className={`h-4 w-4 ${refreshing ? 'animate-spin' : ''}`} />
          </button>
          <button
            type="button"
            onClick={() => setAddWsOpen(true)}
            className="inline-flex h-8 items-center gap-1 rounded-md px-2 text-[11px] font-medium text-accent transition-colors hover:bg-accent-soft"
          >
            <Plus className="h-3.5 w-3.5" />
            {t('sidebar.addWorkspace')}
          </button>
          <button
            type="button"
            onClick={() => {
              const nextPinned = !sidebarPinned;
              setSidebarPinned(nextPinned);
              if (nextPinned) {
                setSidebarOpen(false);
              }
            }}
            className={`hidden h-8 w-8 items-center justify-center rounded-md transition-colors lg:flex ${
              sidebarPinned
                ? 'bg-accent-soft text-accent'
                : 'text-ink-3 hover:bg-veil hover:text-ink'
            }`}
            title={sidebarPinned ? t('sidebar.unpin') : t('sidebar.pin')}
            aria-label={sidebarPinned ? t('sidebar.unpin') : t('sidebar.pin')}
          >
            {sidebarPinned ? <Pin className="h-4 w-4" /> : <PinOff className="h-4 w-4" />}
          </button>
          <button
            type="button"
            onClick={() => setSidebarOpen(false)}
            className={`flex h-8 w-8 items-center justify-center rounded-md text-ink-3 transition-colors hover:bg-veil hover:text-ink ${
              sidebarPinned ? 'lg:hidden' : ''
            }`}
            aria-label={t('sidebar.close')}
          >
            <X className="h-5 w-5" />
          </button>
        </div>
      </div>

      {/* Filter row */}
      {!showArchived && (
        <div className="flex items-center gap-1 border-b border-line px-3.5 py-2">
          {(
            [
              { id: 'all', label: t('sidebar.filterAll') },
              { id: 'starred', label: t('sidebar.filterStarred') },
              { id: 'active', label: t('sidebar.filterActive') },
            ] as const
          ).map((item) => {
            const selected = sessionFilter === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setSessionFilter(item.id)}
                className={`rounded-md px-2 py-1 text-[11px] transition-colors ${
                  selected ? 'bg-veil-strong text-ink' : 'text-ink-3 hover:text-ink-2'
                }`}
                aria-pressed={selected}
              >
                {item.label}
              </button>
            );
          })}
          {sessionFilter !== 'all' && (
            <span className="ml-auto text-[10px] text-ink-3">
              {sessionFilter === 'starred' ? t('sidebar.filterStarredHint') : t('sidebar.filterActiveHint')}
            </span>
          )}
        </div>
      )}

      {/* Workspace -> Sessions tree */}
      <div className="flex-1 space-y-5 overflow-y-auto px-3.5 py-4">
        {!showArchived && workspaces.length === 0 && (
          <button
            type="button"
            onClick={() => setAddWsOpen(true)}
            className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl border border-dashed border-sky-500/40 bg-sky-500/5 px-3 py-3 text-xs font-medium text-sky-300 hover:bg-sky-500/15"
          >
            <FolderPlus className="h-4 w-4" />
            {t('sidebar.addFirstWorkspace')}
          </button>
        )}
        {showArchived && visibleGroups.length === 0 && (
          <div className="rounded-xl border border-slate-800 bg-slate-900/40 p-6 text-center text-xs text-slate-500">
            {t('sidebar.noArchived')}
          </div>
        )}
        {visibleGroups.map((group) => {
          const collapsed = isGroupCollapsed(group.id, group.isUnassigned);
          const runningCount = group.sessions.filter((s) => s.status === 'running').length;
          const permCount = group.sessions.filter(
            (s) => s.status === 'awaiting_permission' || s.pendingPermissionCount > 0,
          ).length;
          const unreadCount = group.sessions.filter((s) => unreadCompletedIds[s.sessionId]).length;

          return (
            <div key={group.id} className="overflow-hidden">
              <div className="flex items-center justify-between gap-1 px-0.5 pb-1.5">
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
                      className="min-w-0 flex-1 rounded-lg border border-sky-500/60 bg-slate-950 px-2 py-1 text-xs text-white outline-none"
                      aria-label={t('sidebar.newWorkspaceName')}
                    />
                    <button
                      type="submit"
                      className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-sky-500 text-slate-950"
                      aria-label={t('sidebar.saveWorkspaceName')}
                    >
                      <Check className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditingWorkspaceId(null)}
                      className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-800"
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
                      <ChevronRight className="h-4 w-4 shrink-0 text-slate-400" />
                    ) : (
                      <ChevronDown className="h-4 w-4 shrink-0 text-slate-400" />
                    )}
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <span className="truncate text-[13px] font-medium tracking-tight text-ink">
                          {group.name}
                        </span>
                        {permCount > 0 && (
                          <span className="shrink-0 rounded bg-rose-500/15 px-1.5 py-0.2 text-[9px] font-medium text-rose-300">
                            {t('sidebar.pendingBadge', { count: permCount })}
                          </span>
                        )}
                        {runningCount > 0 && (
                          <span className="shrink-0 rounded bg-accent-soft px-1.5 py-0.2 text-[9px] font-medium text-accent">
                            {t('sidebar.runningBadge', { count: runningCount })}
                          </span>
                        )}
                        {unreadCount > 0 && (
                          <span className="shrink-0 rounded bg-emerald-500/15 px-1.5 py-0.2 text-[9px] font-medium text-emerald-300">
                            {t('sidebar.unreadBadge', { count: unreadCount })}
                          </span>
                        )}
                      </div>
                      {group.path && (
                        <div className="truncate text-right font-mono text-[10px] text-ink-3">
                          {displayPath(group.path)}
                        </div>
                      )}
                    </div>
                  </button>
                )}

                {!group.isUnassigned && !showArchived && editingWorkspaceId !== group.id && (
                  <div className="flex shrink-0 items-center gap-0.5">
                    <button
                      type="button"
                      disabled={loadingSessionId === '__new__'}
                      onClick={() => {
                        void createNewSession(group.id).catch(() => {});
                      }}
                      aria-label={t('sidebar.new')}
                      title={t('sidebar.new')}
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
                      title={t('sidebar.renameWorkspace')}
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
                      className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-800 hover:text-rose-400"
                      title={t('sidebar.removeWorkspace')}
                      aria-label={t('sidebar.removeWorkspaceAria', { name: group.name })}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                )}
              </div>

              {!collapsed && (
                <div className="space-y-1 border-t border-slate-800/70 p-1.5">
                  {group.sessions.length === 0 ? (
                    <div className="px-2 py-2 text-center text-[11px] text-slate-500">
                      {t('sidebar.noSessions')}
                    </div>
                  ) : (
                    group.sessions.map((s) => {
                      const isActive = s.sessionId === activeSessionId;
                      const isLoading = loadingSessionId === s.sessionId;
                      const isUnread = Boolean(unreadCompletedIds[s.sessionId]);
                      const snap = snapshots[s.sessionId];
                      const extraDirs = snap?.additionalDirectories ?? s.additionalDirectories ?? [];
                      return (
                        <div
                          key={s.sessionId}
                          className={`rounded-lg p-1.5 transition-colors ${
                            isActive
                              ? 'border border-sky-500/40 bg-sky-500/15'
                              : 'border border-transparent hover:bg-slate-800/60'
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
                                className="min-w-0 flex-1 rounded-lg border border-sky-500/60 bg-slate-950 px-2 py-1 text-xs text-white outline-none"
                                aria-label={t('sidebar.sessionTitle')}
                              />
                              <button
                                type="submit"
                                className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-sky-500 text-slate-950"
                                aria-label={t('sidebar.saveSessionTitle')}
                              >
                                <Check className="h-3.5 w-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => setEditingSessionId(null)}
                                className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-800"
                                aria-label={t('sidebar.cancelRename')}
                              >
                                <X className="h-3.5 w-3.5" />
                              </button>
                            </form>
                          ) : (
                            <div className="flex items-start justify-between gap-1.5">
                              <button
                                type="button"
                                onClick={() => {
                                  void selectSession(s.sessionId).catch(() => {});
                                }}
                                className="min-w-0 flex-1 text-left"
                              >
                                <div className="flex items-center gap-1.5">
                                  {isLoading ? (
                                    <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-sky-400" />
                                  ) : (
                                    <SessionStatusIcon session={s} unread={isUnread} />
                                  )}
                                  <span className="truncate text-[13px] font-medium text-ink">
                                    {s.title || t('chat.newSession')}
                                  </span>
                                </div>
                                <div className="mt-1 flex flex-wrap items-center gap-1.5 pl-5">
                                  <StatusBadge session={s} unread={isUnread} />
                                  <span className="text-[10px] text-ink-3">
                                    {formatSessionTime(t, locale, s.updatedAt)}
                                  </span>
                                  {s.skipPermissions && (
                                    <span className="text-[10px] text-amber-300/90">{t('sidebar.skipPermissions')}</span>
                                  )}
                                  {extraDirs.length > 0 && (
                                    <span className="text-[10px] text-ink-3">
                                      {t('sidebar.dirsCount', { count: extraDirs.length })}
                                    </span>
                                  )}
                                </div>
                              </button>

                              <div className="flex shrink-0 items-center gap-0.5">
                                {group.isUnassigned && !s.archived && workspaces.length > 0 && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setBindingSessionId(
                                        bindingSessionId === s.sessionId ? null : s.sessionId,
                                      )
                                    }
                                    className="rounded px-1.5 py-1 text-[10px] text-sky-300 hover:bg-slate-800"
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
                                  className="flex h-7 w-7 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-800 hover:text-slate-100"
                                  title={t('sidebar.renameSession')}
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
                                      ? 'text-amber-300 hover:bg-amber-500/10'
                                      : 'text-slate-500 hover:bg-slate-800 hover:text-amber-200'
                                  }`}
                                  title={s.starred ? t('sidebar.unstar') : t('sidebar.star')}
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
                                  className="flex h-7 w-7 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-800 hover:text-amber-300"
                                  title={s.archived ? t('sidebar.unarchive') : t('sidebar.archive')}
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
                                    className="flex h-7 w-7 items-center justify-center rounded-md text-ink-3 transition-colors hover:bg-veil hover:text-rose-400"
                                    title={t('sidebar.closeWorker')}
                                    aria-label={t('sidebar.closeWorkerAria')}
                                  >
                                    <Power className="h-3.5 w-3.5" />
                                  </button>
                                )}
                              </div>
                            </div>
                          )}

                          {bindingSessionId === s.sessionId && (
                            <div className="mt-2 flex flex-wrap gap-1 border-t border-slate-800 pt-2">
                              {workspaces.map((ws) => (
                                <button
                                  key={ws.id}
                                  type="button"
                                  onClick={() => {
                                    setBindingSessionId(null);
                                    void bindSessionWorkspace(s.sessionId, ws.id);
                                  }}
                                  className="rounded-md border border-slate-700 bg-slate-800 px-2 py-1 text-[11px] text-slate-200 hover:border-sky-500"
                                >
                                  {ws.name}
                                </button>
                              ))}
                            </div>
                          )}
                        </div>
                      );
                    })
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* Footer: settings on the left, project link on the right */}
      <div className="flex items-center justify-between gap-2 border-t border-line px-2.5 py-2">
        <button
          type="button"
          onClick={() => setSettingsOpen(true)}
          className="inline-flex min-h-[34px] items-center gap-1.5 rounded-md px-2 text-[11px] text-ink-2 transition-colors hover:bg-veil hover:text-ink"
          title={t('sidebar.settings')}
        >
          <Settings className="h-3.5 w-3.5" />
          {t('sidebar.settings')}
        </button>
        <a
          href={GITHUB_REPO_URL}
          target="_blank"
          rel="noreferrer"
          className="inline-flex min-h-[34px] items-center gap-1.5 rounded-md px-2 text-[11px] text-ink-3 transition-colors hover:bg-veil hover:text-ink"
          title={GITHUB_REPO_URL}
        >
          <Github className="h-3.5 w-3.5" />
          GitHub
        </a>
      </div>
    </>
  );

  return (
    <>
      {sidebarPinned && (
        <aside
          className="relative hidden h-full shrink-0 flex-col border-r border-slate-800 bg-slate-950 lg:flex"
          style={{ width: sidebarResize.width }}
        >
          {sidebarBody}
          <div
            {...sidebarResize.handleProps}
            role="separator"
            aria-orientation="vertical"
            aria-label={t('common.resize')}
            title={t('common.resize')}
            className="absolute top-0 right-0 z-20 h-full w-1.5 cursor-col-resize touch-none transition-colors hover:bg-accent/40"
          />
        </aside>
      )}

      {sidebarOpen && (
        <div className={`fixed inset-0 z-40 flex ${sidebarPinned ? 'lg:hidden' : ''}`}>
          <div
            className="fixed inset-0 bg-black/60 backdrop-blur-xs"
            onClick={() => setSidebarOpen(false)}
          />
          <aside className="safe-top safe-bottom relative z-10 flex h-full w-[86vw] max-w-sm flex-col border-r border-slate-800 bg-slate-950 shadow-2xl">
            {sidebarBody}
          </aside>
        </div>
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
