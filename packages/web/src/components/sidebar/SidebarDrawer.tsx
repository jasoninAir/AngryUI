import { useEffect, useRef, useState } from 'react';
import type { SessionListItem, Workspace } from '@agy-acp/shared';
import { LONG_SESSION_STEP_THRESHOLD } from '@agy-acp/shared';
import {
  Activity,
  AlertCircle,
  Archive,
  ArchiveRestore,
  ArrowLeft,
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
  MoreVertical,
  Pencil,
  Plus,
  Power,
  RefreshCw,
  Settings,
  ShieldAlert,
  Star,
  Trash2,
  X,
} from 'lucide-react';
import { M3AlertDialog } from '../common/M3AlertDialog';
import { BrandLogo } from '../common/BrandLogo';
import { useT, type Locale } from '../../i18n';
import { useAutoHideScrollbar } from '../../lib/useAutoHideScrollbar';
import { useMediaQuery } from '../../lib/useMediaQuery';
import { useModalDialog } from '../../lib/useModalDialog';
import { useResizableWidth } from '../../lib/useResizableWidth';
import { api } from '../../services/api';
import { useAppStore } from '../../stores/appStore';
import { isActiveSession } from './sessionFilters';
import {
  initialGroupExpansion,
  isGroupCollapsed,
  scopeFor,
  toggleGroup as toggleGroupExpansion,
  type GroupExpansionState,
} from './groupExpansion';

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
        className="h-4 w-4 shrink-0 animate-pulse text-error"
        aria-label={t('status.iconAwaiting')}
      />
    );
  }
  if (session.status === 'running') {
    return (
      <Loader2
        className="h-4 w-4 shrink-0 animate-spin text-primary"
        aria-label={t('status.iconWorking')}
      />
    );
  }
  if (session.status === 'error') {
    return <AlertCircle className="h-4 w-4 shrink-0 text-warning" aria-label={t('status.iconError')} />;
  }
  if (unread || session.hasCompletedWork) {
    return (
      <span className="relative flex shrink-0 items-center justify-center">
        <CheckCircle2
          className="h-4 w-4 text-success"
          aria-label={t('status.iconCompleted')}
        />
        {unread && (
          <span className="absolute -top-0.5 -right-0.5 h-2 w-2 rounded-full bg-success ring-2 ring-surface-container-low" />
        )}
      </span>
    );
  }
  if (session.isLoaded) {
    return (
      <span
        className="inline-block h-2.5 w-2.5 shrink-0 rounded-full bg-primary"
        aria-label={t('status.iconLoaded')}
      />
    );
  }
  if (session.archived) {
    return <Archive className="h-4 w-4 shrink-0 text-on-surface-variant" aria-label={t('status.archived')} />;
  }
  return (
    <CheckCircle2
      className="h-4 w-4 shrink-0 text-on-surface-variant"
      aria-label={t('status.iconHistory')}
    />
  );
}

function StatusBadge({ session, unread }: { session: SessionListItem; unread: boolean }) {
  const t = useT();
  if (session.status === 'awaiting_permission' || session.pendingPermissionCount > 0) {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-error-container px-2 py-0.5 text-label-small font-medium text-on-error-container">
        <span className="h-1.5 w-1.5 animate-ping rounded-full bg-error" />
        {t('status.awaitingPermission')}
      </span>
    );
  }
  if (session.status === 'running') {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-primary-container px-2 py-0.5 text-label-small font-medium text-on-primary-container">
        {t('status.running')}
      </span>
    );
  }
  if (session.status === 'error') {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-warning-container px-2 py-0.5 text-label-small font-medium text-on-warning-container">
        {t('status.error')}
      </span>
    );
  }
  if (unread) {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-success-container px-2 py-0.5 text-label-small font-medium text-on-success-container">
        {t('status.newResult')}
      </span>
    );
  }
  if (session.hasCompletedWork) {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-success-container px-2 py-0.5 text-label-small font-medium text-on-success-container">
        {t('status.completed')}
      </span>
    );
  }
  if (session.isLoaded) {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-secondary-container px-2 py-0.5 text-label-small font-medium text-on-secondary-container">
        {t('status.standby')}
      </span>
    );
  }
  if (session.archived) {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-surface-container-highest px-2 py-0.5 text-label-small font-medium text-on-surface-variant">
        {t('status.archived')}
      </span>
    );
  }
  return null;
}

/**
 * Single-dialog workspace creation with an inline directory browser view,
 * avoiding stacked modal dialogs per M3 overlay guidelines.
 */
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
  const [view, setView] = useState<'form' | 'browse'>('form');
  const [selectedPath, setSelectedPath] = useState(homeDir || '');
  const [name, setName] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [currentPath, setCurrentPath] = useState(homeDir || '');
  const [parentPath, setParentPath] = useState<string | null>(null);
  const [dirs, setDirs] = useState<Array<{ name: string; path: string }>>([]);
  const [manualPath, setManualPath] = useState(homeDir || '');
  const [browseLoading, setBrowseLoading] = useState(false);
  const [browseError, setBrowseError] = useState<string | null>(null);

  const addWsDialogRef = useModalDialog<HTMLDialogElement>(true);

  const loadDir = async (target?: string) => {
    setBrowseLoading(true);
    setBrowseError(null);
    try {
      const res = await api.listDirs(target);
      setCurrentPath(res.currentPath);
      setParentPath(res.parentPath);
      setDirs(res.dirs);
      setManualPath(res.currentPath);
    } catch (err) {
      setBrowseError(err instanceof Error ? err.message : t('dirBrowser.readFailed'));
    } finally {
      setBrowseLoading(false);
    }
  };

  useEffect(() => {
    if (view === 'browse') {
      void loadDir(selectedPath || homeDir);
    }
  }, [view]);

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
    <dialog
      ref={addWsDialogRef}
      onCancel={(e) => {
        e.preventDefault();
        if (view === 'browse') {
          setView('form');
          return;
        }
        onClose();
      }}
      onClick={(e) => {
        if (e.target === addWsDialogRef.current) onClose();
      }}
      className="fixed inset-0 m-0 flex h-full max-h-none w-full max-w-none items-end justify-center bg-transparent p-0 sm:items-center sm:p-4"
    >
      {view === 'form' ? (
        <form
          onSubmit={(e) => void handleSubmit(e)}
          className="safe-bottom [--safe-bottom-extra:1.5rem] flex max-h-[85dvh] w-full max-w-lg flex-col gap-4 overflow-hidden rounded-t-sheet bg-surface-container-high p-6 shadow-level-2 sm:rounded-sheet"
        >
          <div className="flex items-center justify-between">
            <h3 className="text-title-large font-medium text-on-surface">{t('addWs.title')}</h3>
            <button
              type="button"
              onClick={onClose}
              className="m3-touch m3-state-surface flex h-10 w-10 items-center justify-center rounded-full text-on-surface-variant"
              aria-label={t('common.close')}
            >
              <X className="h-5 w-5" />
            </button>
          </div>

          <div className="space-y-1.5">
            <label className="block text-label-medium font-medium text-on-surface-variant">
              {t('addWs.pathLabel')}
            </label>
            <div className="flex gap-2">
              <input
                type="text"
                value={selectedPath}
                onChange={(e) => setSelectedPath(e.target.value)}
                placeholder="/path/to/project/..."
                className="min-h-[44px] min-w-0 flex-1 rounded-xl border border-outline-variant bg-surface-container-lowest px-3 text-body-medium text-on-surface placeholder:text-on-surface-variant transition-shadow focus:border-outline focus:shadow-level-1"
              />
              <button
                type="button"
                onClick={() => setView('browse')}
                className="m3-touch m3-state-surface min-h-[44px] shrink-0 rounded-full bg-surface-container px-4 text-label-large font-medium text-primary"
              >
                {t('addWs.browse')}
              </button>
            </div>
          </div>

          <div className="space-y-1.5">
            <label className="block text-label-medium font-medium text-on-surface-variant">
              {t('addWs.aliasLabel')}
            </label>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={t('addWs.aliasPlaceholder')}
              className="min-h-[44px] w-full rounded-xl border border-outline-variant bg-surface-container-lowest px-3 text-body-medium text-on-surface placeholder:text-on-surface-variant transition-shadow focus:border-outline focus:shadow-level-1"
            />
          </div>

          {error && <div className="text-body-small text-error">{error}</div>}

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="m3-touch m3-state-surface min-h-[40px] rounded-full px-4 text-label-large font-medium text-primary"
            >
              {t('common.cancel')}
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="m3-touch m3-state-primary min-h-[40px] rounded-full bg-primary px-6 text-label-large font-medium text-on-primary disabled:bg-on-surface/12 disabled:text-on-surface/38"
            >
              {submitting ? t('addWs.adding') : t('addWs.confirm')}
            </button>
          </div>
        </form>
      ) : (
        <div className="safe-bottom flex max-h-[85dvh] w-full max-w-lg flex-col overflow-hidden rounded-t-sheet bg-surface-container-high shadow-level-2 sm:rounded-sheet">
          <div className="flex items-center justify-between gap-2 px-4 pt-4 pb-2">
            <div className="flex min-w-0 items-center gap-2">
              <button
                type="button"
                onClick={() => setView('form')}
                className="m3-touch m3-state-surface flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-on-surface-variant"
                aria-label={t('common.cancel')}
              >
                <ArrowLeft className="h-5 w-5" />
              </button>
              <h3 className="truncate text-title-large font-medium text-on-surface">
                {t('addWs.pickTitle')}
              </h3>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="m3-touch m3-state-surface flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-on-surface-variant"
              aria-label={t('common.close')}
            >
              <X className="h-5 w-5" />
            </button>
          </div>

          <div className="space-y-2 px-6 py-2">
            <label className="block text-label-medium font-medium text-on-surface-variant">
              {t('dirBrowser.pathLabel')}
            </label>
            <div className="flex gap-2">
              <input
                type="text"
                value={manualPath}
                onChange={(e) => setManualPath(e.target.value)}
                placeholder="/path/to/project/..."
                className="min-h-[44px] min-w-0 flex-1 rounded-xl border border-outline-variant bg-surface-container-lowest px-3 text-body-medium text-on-surface transition-shadow focus:border-outline focus:shadow-level-1"
              />
              <button
                type="button"
                onClick={() => void loadDir(manualPath)}
                className="m3-touch m3-state-surface min-h-[44px] shrink-0 rounded-full bg-surface-container px-4 text-label-large font-medium text-primary"
              >
                {t('dirBrowser.go')}
              </button>
            </div>
            {browseError && <div className="text-body-small text-error">{browseError}</div>}
          </div>

          <div className="flex-1 space-y-1 overflow-y-auto px-4 py-2">
            {parentPath && (
              <button
                type="button"
                onClick={() => void loadDir(parentPath)}
                className="m3-state-surface flex min-h-[44px] w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-body-medium font-medium text-primary"
              >
                <FolderOpen className="h-4 w-4 shrink-0" />
                <span>{t('dirBrowser.parent')}</span>
              </button>
            )}
            {browseLoading ? (
              <div className="flex items-center justify-center py-8 text-body-small text-on-surface-variant">
                <Loader2 className="mr-2 h-4 w-4 animate-spin text-primary" />
                {t('dirBrowser.loading')}
              </div>
            ) : dirs.length === 0 ? (
              <div className="py-8 text-center text-body-small text-on-surface-variant">
                {t('dirBrowser.empty')}
              </div>
            ) : (
              dirs.map((dir) => (
                <button
                  key={dir.path}
                  type="button"
                  onClick={() => void loadDir(dir.path)}
                  className="m3-state-surface flex min-h-[44px] w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-body-medium text-on-surface"
                >
                  <Folder className="h-4 w-4 shrink-0 text-warning" />
                  <span className="truncate">{dir.name}</span>
                </button>
              ))
            )}
          </div>

          <div className="flex items-center justify-end gap-2 border-t border-outline-variant/60 px-6 py-3">
            <button
              type="button"
              onClick={() => setView('form')}
              className="m3-touch m3-state-surface min-h-[40px] rounded-full px-4 text-label-large font-medium text-primary"
            >
              {t('common.cancel')}
            </button>
            <button
              type="button"
              disabled={browseLoading}
              onClick={() => {
                setSelectedPath(manualPath.trim() || currentPath);
                setError(null);
                setView('form');
              }}
              className="m3-touch m3-state-primary min-h-[40px] rounded-full bg-primary px-6 text-label-large font-medium text-on-primary disabled:bg-on-surface/12 disabled:text-on-surface/38"
            >
              {t('dirBrowser.select')}
            </button>
          </div>
        </div>
      )}
    </dialog>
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
  const toggleWorkspaceStar = useAppStore((s) => s.toggleWorkspaceStar);
  const closeActiveWorker = useAppStore((s) => s.closeActiveWorker);
  const bindSessionWorkspace = useAppStore((s) => s.bindSessionWorkspace);

  const [expansion, setExpansion] = useState<GroupExpansionState>(initialGroupExpansion);
  const [addWsOpen, setAddWsOpen] = useState(false);
  const [removingWorkspace, setRemovingWorkspace] = useState<{
    id: string;
    name: string;
    count: number;
  } | null>(null);
  const [removingBusy, setRemovingBusy] = useState(false);
  const [bindingSessionId, setBindingSessionId] = useState<string | null>(null);
  const [editingWorkspaceId, setEditingWorkspaceId] = useState<string | null>(null);
  const [editingWorkspaceName, setEditingWorkspaceName] = useState('');
  const [editingSessionId, setEditingSessionId] = useState<string | null>(null);
  const [editingSessionTitle, setEditingSessionTitle] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const [archivedUndo, setArchivedUndo] = useState<{
    sessionId: string;
    title: string;
  } | null>(null);
  const [swipeOpenSessionId, setSwipeOpenSessionId] = useState<string | null>(null);
  const [openWorkspaceId, setOpenWorkspaceId] = useState<string | null>(null);
  const swipeTouchRef = useRef<{ sessionId: string; x: number; y: number } | null>(null);
  const workspaceScroll = useAutoHideScrollbar<HTMLDivElement>();

  useEffect(() => {
    if (!archivedUndo) return;
    const timer = window.setTimeout(() => setArchivedUndo(null), 4000);
    return () => window.clearTimeout(timer);
  }, [archivedUndo]);

  const isExpanded = useMediaQuery('(min-width: 1024px)');
  const isMediumOrUp = useMediaQuery('(min-width: 768px)');
  const drawerDialogRef = useModalDialog<HTMLDialogElement>(sidebarOpen && !isExpanded);
  const sidebarResize = useResizableWidth({
    storageKey: 'agy_acp_sidebar_width',
    initial: 320,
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
      if (showArchived) return group.sessions.length > 0;
      if (group.isUnassigned) return group.sessions.length > 0;
      if (sessionFilter !== 'all') return group.sessions.length > 0;
      return true;
    })
    .sort((a, b) => {
      // Only the "all" view reorders; "active" keeps whatever is running.
      if (sessionFilter !== 'all') return 0;
      if (a.isUnassigned) return 1;
      if (b.isUnassigned) return -1;
      return Number(Boolean(b.starred)) - Number(Boolean(a.starred));
    });

  const groupScope = scopeFor(sessionFilter, showArchived);
  const groupCollapsed = (id: string, isUnassigned: boolean) =>
    isGroupCollapsed(expansion, groupScope, id, isUnassigned);

  const displayPath = (path: string): string => {
    const stripped =
      homeDir && path.startsWith(homeDir)
        ? path.slice(homeDir.length)
        : path.replace(/^\/(?:Users|home)\/[^/]+/, '');
    return stripped.replace(/^\//, '') || path;
  };

  const toggleGroup = (id: string, isUnassigned: boolean) =>
    setExpansion((prev) => toggleGroupExpansion(prev, groupScope, id, isUnassigned));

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

  const confirmRemoveWorkspace = async () => {
    if (!removingWorkspace) return;
    setRemovingBusy(true);
    try {
      await removeWorkspace(removingWorkspace.id);
    } catch {
      /* store handles errors */
    } finally {
      setRemovingBusy(false);
      setRemovingWorkspace(null);
    }
  };

  const toggleDrawerControl = () => {
    if (isExpanded) {
      setSidebarPinned(!sidebarPinned);
      setSidebarOpen(false);
    } else {
      setSidebarOpen(false);
    }
  };

  const filterChip = (
    id: 'all' | 'active',
    label: string,
    Icon: typeof FolderTree,
  ) => {
    const selected = sessionFilter === id;
    return (
      <button
        key={id}
        type="button"
        onClick={() => setSessionFilter(id)}
        className={`m3-touch flex h-9 w-9 shrink-0 items-center justify-center rounded-full transition-colors ${
          selected
            ? 'bg-secondary-container text-on-secondary-container'
            : 'm3-state-surface text-on-surface-variant hover:text-on-surface'
        }`}
        aria-label={label}
        data-tip={label}
        aria-pressed={selected}
      >
        <Icon className="h-4 w-4" />
      </button>
    );
  };

  const railDestination = (
    id: 'all' | 'active',
    label: string,
    Icon: typeof FolderTree,
  ) => {
    const selected = sessionFilter === id;
    return (
      <button
        key={id}
        type="button"
        onClick={() => {
          setSessionFilter(id);
          if (isExpanded) setSidebarPinned(true);
          else setSidebarOpen(true);
        }}
        className={`m3-touch flex h-10 w-10 items-center justify-center rounded-full transition-colors ${
          selected
            ? 'bg-secondary-container text-on-secondary-container'
            : 'm3-state-surface text-on-surface-variant hover:text-on-surface'
        }`}
        aria-label={label}
        data-tip={label}
        aria-pressed={selected}
      >
        <Icon className="h-5 w-5" />
      </button>
    );
  };

  const sidebarBody = (
    <>
      {/* Row 1 — drawer toggle/close and brand mark */}
      <div className="flex items-center gap-2.5 px-3.5 pt-3">
        <button
          type="button"
          onClick={toggleDrawerControl}
          className="m3-touch m3-state-surface flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-on-surface-variant"
          aria-label={
            isExpanded
              ? sidebarPinned
                ? t('sidebar.unpin')
                : t('sidebar.pin')
              : t('sidebar.close')
          }
          data-tip={
            isExpanded
              ? sidebarPinned
                ? t('sidebar.unpin')
                : t('sidebar.pin')
              : t('sidebar.close')
          }
        >
          {isExpanded ? <Menu className="h-5 w-5" /> : <X className="h-5 w-5" />}
        </button>
        <BrandLogo
          size={36}
          label={t('sidebar.title')}
          tip={t('sidebar.title')}
          className="h-9 w-9 shrink-0 text-primary"
        />
      </div>

      {/* Row 2 — Icon-only filter controls + refresh / add workspace */}
      <div className="flex items-center justify-between gap-1 px-3.5 pt-2 pb-1.5">
        <div className="flex items-center gap-1">
          {filterChip('all', t('sidebar.filterAll'), FolderTree)}
          {filterChip('active', t('sidebar.filterActive'), Activity)}
          <button
            type="button"
            onClick={() => setShowArchived(!showArchived)}
            className={`m3-touch flex h-9 w-9 shrink-0 items-center justify-center rounded-full transition-colors ${
              showArchived
                ? 'bg-secondary-container text-on-secondary-container'
                : 'm3-state-surface text-on-surface-variant hover:text-on-surface'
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
            <Archive className="h-4 w-4" />
          </button>
        </div>

        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => void handleRefresh()}
            className="m3-touch m3-state-surface flex h-9 w-9 items-center justify-center rounded-full text-on-surface-variant"
            aria-label={t('sidebar.refresh')}
            data-tip={t('sidebar.refresh')}
          >
            <RefreshCw className={`h-4 w-4 ${refreshing ? 'animate-spin' : ''}`} />
          </button>
          <button
            type="button"
            onClick={() => setAddWsOpen(true)}
            className="m3-touch m3-state-tonal flex h-9 w-9 items-center justify-center rounded-full text-primary hover:bg-primary-container/60"
            aria-label={t('sidebar.addWorkspace')}
            data-tip={t('sidebar.addWorkspace')}
          >
            <FolderPlus className="h-4.5 w-4.5" />
          </button>
        </div>
      </div>

      {/* Workspace -> Sessions tree */}
      <nav
        aria-label={t('sidebar.title')}
        className="flex-1 overflow-y-auto px-3 py-3"
        data-autohide-scrollbar=""
        ref={workspaceScroll.ref}
        onScroll={workspaceScroll.onScroll}
      >
        {!showArchived && workspaces.length === 0 && (
          <button
            type="button"
            onClick={() => setAddWsOpen(true)}
            className="m3-state-tonal flex min-h-[48px] w-full items-center justify-center gap-2 rounded-2xl border border-dashed border-primary/50 bg-primary-container/40 px-4 py-3 text-label-large font-medium text-primary"
          >
            <FolderPlus className="h-4 w-4" />
            {t('sidebar.addFirstWorkspace')}
          </button>
        )}
        {showArchived && visibleGroups.length === 0 && (
          <div className="rounded-2xl bg-surface-container p-6 text-center text-body-small text-on-surface-variant">
            {t('sidebar.noArchived')}
          </div>
        )}
        <ul className="list-none space-y-4">
          {visibleGroups.map((group) => {
            const collapsed = groupCollapsed(group.id, group.isUnassigned);
            const runningCount = group.sessions.filter((s) => s.status === 'running').length;
            const permCount = group.sessions.filter(
              (s) => s.status === 'awaiting_permission' || s.pendingPermissionCount > 0,
            ).length;
            const unreadCount = group.sessions.filter((s) => unreadCompletedIds[s.sessionId]).length;

            return (
              <li key={group.id} className="overflow-hidden">
                <div className="group/ws relative flex items-center justify-between gap-1 overflow-hidden px-1 pb-1.5">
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
                        className="min-h-[38px] min-w-0 flex-1 rounded-xl border border-outline-variant bg-surface-container-lowest px-2.5 py-1 text-body-medium text-on-surface transition-shadow focus:border-outline focus:shadow-level-1"
                        aria-label={t('sidebar.newWorkspaceName')}
                      />
                      <button
                        type="submit"
                        className="m3-touch m3-state-primary flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-primary text-on-primary"
                        aria-label={t('sidebar.saveWorkspaceName')}
                      >
                        <Check className="h-4 w-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditingWorkspaceId(null)}
                        className="m3-touch m3-state-surface flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-on-surface-variant"
                        aria-label={t('sidebar.cancelRename')}
                      >
                        <X className="h-4 w-4" />
                      </button>
                    </form>
                  ) : (
                    <button
                      type="button"
                      onClick={() => toggleGroup(group.id, group.isUnassigned)}
                      className="m3-touch-y flex min-h-[40px] min-w-0 flex-1 items-center gap-1.5 text-left"
                    >
                      {collapsed ? (
                        <ChevronRight className="h-4 w-4 shrink-0 text-on-surface-variant" />
                      ) : (
                        <ChevronDown className="h-4 w-4 shrink-0 text-on-surface-variant" />
                      )}
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <span className="truncate text-title-small font-medium text-on-surface">
                            {group.name}
                          </span>
                          {group.starred && (
                            <Star className="h-3.5 w-3.5 shrink-0 fill-current text-warning" />
                          )}
                          {permCount > 0 && (
                            <span className="shrink-0 rounded-full bg-error-container px-2 py-0.5 text-label-small font-medium text-on-error-container">
                              {t('sidebar.pendingBadge', { count: permCount })}
                            </span>
                          )}
                          {runningCount > 0 && (
                            <span className="shrink-0 rounded-full bg-primary-container px-2 py-0.5 text-label-small font-medium text-on-primary-container">
                              {t('sidebar.runningBadge', { count: runningCount })}
                            </span>
                          )}
                          {unreadCount > 0 && (
                            <span className="shrink-0 rounded-full bg-success-container px-2 py-0.5 text-label-small font-medium text-on-success-container">
                              {t('sidebar.unreadBadge', { count: unreadCount })}
                            </span>
                          )}
                        </div>
                        {group.path && (
                          <div className="truncate font-mono text-body-small text-on-surface-variant">
                            {displayPath(group.path)}
                          </div>
                        )}
                      </div>
                    </button>
                  )}

                  {!group.isUnassigned && !showArchived && editingWorkspaceId !== group.id && (
                    <button
                      type="button"
                      onClick={() =>
                        setOpenWorkspaceId(openWorkspaceId === group.id ? null : group.id)
                      }
                      className="touch-only m3-touch m3-state-surface shrink-0 items-center justify-center rounded-full text-on-surface-variant"
                      aria-label={t('sidebar.moreActions', { title: group.name })}
                      aria-expanded={openWorkspaceId === group.id}
                    >
                      <MoreVertical className="h-4 w-4" />
                    </button>
                  )}

                  {!group.isUnassigned && !showArchived && editingWorkspaceId !== group.id && (
                    <div
                      className="hover-actions absolute inset-y-0 right-0 flex translate-x-[calc(100%-2rem)] items-center gap-0.5 pl-2 transition-transform duration-200 group-hover/ws:translate-x-0"
                      style={
                        openWorkspaceId === group.id ? { transform: 'translateX(0)' } : undefined
                      }
                    >
                      <div
                        className={`hover-fade pointer-events-none absolute inset-y-0 right-0 -left-14 bg-gradient-to-l from-surface-container-low to-transparent transition-opacity duration-150 ${
                          openWorkspaceId === group.id ? 'opacity-100' : 'opacity-0'
                        } group-hover/ws:opacity-100`}
                      />
                      <button
                        type="button"
                        onClick={() => {
                          void toggleWorkspaceStar(group.id, !group.starred).catch(() => {});
                        }}
                        aria-label={
                          group.starred
                            ? t('sidebar.unstarAria', { title: group.name })
                            : t('sidebar.starAria', { title: group.name })
                        }
                        data-tip={group.starred ? t('sidebar.unstar') : t('sidebar.star')}
                        className={`m3-touch m3-state-surface relative flex h-8 w-8 items-center justify-center rounded-full ${
                          group.starred
                            ? 'text-warning'
                            : 'text-on-surface-variant hover:text-warning'
                        }`}
                      >
                        <Star className={`h-4 w-4 ${group.starred ? 'fill-current' : ''}`} />
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setEditingWorkspaceId(group.id);
                          setEditingWorkspaceName(group.name);
                        }}
                        className="m3-touch m3-state-surface relative flex h-8 w-8 items-center justify-center rounded-full text-on-surface-variant"
                        data-tip={t('sidebar.renameWorkspace')}
                        aria-label={t('sidebar.renameWorkspaceAria', { name: group.name })}
                      >
                        <Pencil className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setRemovingWorkspace({
                            id: group.id,
                            name: group.name,
                            count: group.totalSessionCount,
                          })
                        }
                        className="m3-touch m3-state-surface relative flex h-8 w-8 items-center justify-center rounded-full text-on-surface-variant hover:text-error"
                        data-tip={t('sidebar.removeWorkspace')}
                        aria-label={t('sidebar.removeWorkspaceAria', { name: group.name })}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  )}
                </div>

                {!collapsed && (
                  <ul className="mt-1 ml-1 list-none space-y-0.5">
                    {!group.isUnassigned && !showArchived && (
                      <li>
                        <button
                          type="button"
                          disabled={loadingSessionId === '__new__'}
                          onClick={() => {
                            void createNewSession(group.id).catch(() => {});
                          }}
                          className="m3-touch-y m3-state-surface flex min-h-[44px] w-full items-center gap-2 rounded-2xl px-3 py-2 text-left text-body-medium font-medium text-primary disabled:opacity-38"
                        >
                          {loadingSessionId === '__new__' ? (
                            <Loader2 className="h-4 w-4 shrink-0 animate-spin" />
                          ) : (
                            <Plus className="h-4 w-4 shrink-0" />
                          )}
                          <span className="truncate">{t('sidebar.newSessionRow')}</span>
                        </button>
                      </li>
                    )}
                    {group.sessions.length === 0 ? (
                      group.isUnassigned && (
                        <li className="px-3 py-2 text-center text-body-small text-on-surface-variant">
                          {t('sidebar.noSessions')}
                        </li>
                      )
                    ) : (
                      group.sessions.map((s) => {
                        const isActive = s.sessionId === activeSessionId;
                        const isLoading = loadingSessionId === s.sessionId;
                        const isUnread = Boolean(unreadCompletedIds[s.sessionId]);
                        const snap = snapshots[s.sessionId];
                        const extraDirs =
                          snap?.additionalDirectories ?? s.additionalDirectories ?? [];
                        return (
                          <li
                            key={s.sessionId}
                            className={`[contain-intrinsic-size:auto_60px] [content-visibility:auto] rounded-2xl px-3 py-2.5 transition-colors ${
                              isActive
                                ? 'bg-secondary-container text-on-secondary-container'
                                : 'm3-state-surface text-on-surface'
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
                                  className="min-h-[38px] min-w-0 flex-1 rounded-xl border border-outline-variant bg-surface-container-lowest px-2.5 py-1 text-body-medium text-on-surface transition-shadow focus:border-outline focus:shadow-level-1"
                                  aria-label={t('sidebar.sessionTitle')}
                                />
                                <button
                                  type="submit"
                                  className="m3-touch m3-state-primary flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-primary text-on-primary"
                                  aria-label={t('sidebar.saveSessionTitle')}
                                >
                                  <Check className="h-4 w-4" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setEditingSessionId(null)}
                                  className="m3-touch m3-state-surface flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-on-surface-variant"
                                  aria-label={t('sidebar.cancelRename')}
                                >
                                  <X className="h-4 w-4" />
                                </button>
                              </form>
                            ) : (
                              <div
                                style={{ touchAction: 'pan-y' }}
                                onTouchStart={(e) => {
                                  const touch = e.touches[0];
                                  if (touch) {
                                    swipeTouchRef.current = {
                                      sessionId: s.sessionId,
                                      x: touch.clientX,
                                      y: touch.clientY,
                                    };
                                  }
                                }}
                                onTouchMove={(e) => {
                                  const start = swipeTouchRef.current;
                                  const touch = e.touches[0];
                                  if (!start || start.sessionId !== s.sessionId || !touch) return;
                                  const dx = touch.clientX - start.x;
                                  const dy = touch.clientY - start.y;
                                  // The leftmost strip of the screen belongs to the
                                  // system back gesture, so a swipe only counts when
                                  // it starts well inside the row.
                                  if (start.x <= 40) return;
                                  if (Math.abs(dx) < 40 || Math.abs(dx) <= Math.abs(dy) * 1.2) return;
                                  if (dx < -40) {
                                    setSwipeOpenSessionId(s.sessionId);
                                    swipeTouchRef.current = null;
                                  } else if (dx > 40 && swipeOpenSessionId === s.sessionId) {
                                    setSwipeOpenSessionId(null);
                                    swipeTouchRef.current = null;
                                  }
                                }}
                                onTouchEnd={() => {
                                  swipeTouchRef.current = null;
                                }}
                                className="group/sess relative flex items-start justify-between gap-1.5 overflow-hidden"
                              >
                                <button
                                  type="button"
                                  onClick={() => {
                                    if (swipeOpenSessionId === s.sessionId) {
                                      setSwipeOpenSessionId(null);
                                      return;
                                    }
                                    setSwipeOpenSessionId(null);
                                    void selectSession(s.sessionId).catch(() => {});
                                  }}
                                  className="min-w-0 flex-1 text-left"
                                >
                                  <div className="flex items-center gap-2">
                                    {isLoading ? (
                                      <Loader2 className="h-4 w-4 shrink-0 animate-spin text-primary" />
                                    ) : (
                                      <SessionStatusIcon session={s} unread={isUnread} />
                                    )}
                                    <span
                                      className={`truncate text-body-medium font-medium ${
                                        isActive ? 'text-on-secondary-container' : 'text-on-surface'
                                      }`}
                                    >
                                      {s.title || t('chat.newSession')}
                                    </span>
                                  </div>
                                  <div className="mt-1 flex flex-wrap items-center gap-1.5 pl-6">
                                    <StatusBadge session={s} unread={isUnread} />
                                    <span className="text-body-small text-on-surface-variant">
                                      {formatSessionTime(t, locale, s.updatedAt)}
                                    </span>
                                    {s.skipPermissions && (
                                      <span className="inline-flex items-center gap-1 rounded-full bg-warning-container px-2 py-0.5 text-label-small font-medium text-on-warning-container">
                                        {t('sidebar.skipPermissions')}
                                      </span>
                                    )}
                                    {(s.stepCount ?? 0) >= LONG_SESSION_STEP_THRESHOLD && (
                                      <span className="inline-flex items-center gap-1 rounded-full bg-warning-container px-2 py-0.5 text-label-small font-medium text-on-warning-container">
                                        {t('sidebar.longSession', { count: s.stepCount ?? 0 })}
                                      </span>
                                    )}
                                    {extraDirs.length > 0 && (
                                      <span className="text-body-small text-on-surface-variant">
                                        {t('sidebar.dirsCount', { count: extraDirs.length })}
                                      </span>
                                    )}
                                  </div>
                                </button>

                                <button
                                  type="button"
                                  onClick={() =>
                                    setSwipeOpenSessionId(
                                      swipeOpenSessionId === s.sessionId ? null : s.sessionId,
                                    )
                                  }
                                  className="touch-only m3-touch m3-state-surface shrink-0 items-center justify-center rounded-full text-on-surface-variant"
                                  aria-label={t('sidebar.moreActions', { title: s.title })}
                                  aria-expanded={swipeOpenSessionId === s.sessionId}
                                >
                                  <MoreVertical className="h-4 w-4" />
                                </button>

                                <div
                                  className={`absolute inset-y-0 right-0 flex items-center gap-0.5 pl-2 transition-transform duration-200 group-hover/sess:translate-x-0 ${
                                    swipeOpenSessionId === s.sessionId
                                      ? `translate-x-0 ${isActive ? 'bg-secondary-container' : 'bg-surface-container-low'}`
                                      : 'translate-x-full'
                                  }`}
                                >
                                  <div
                                    className={`pointer-events-none absolute inset-y-0 right-0 -left-20 bg-gradient-to-l to-transparent transition-opacity duration-150 group-hover/sess:opacity-100 ${
                                      swipeOpenSessionId === s.sessionId ? 'opacity-100' : 'opacity-0'
                                    } ${
                                      isActive
                                        ? 'from-secondary-container'
                                        : 'from-surface-container-low'
                                    }`}
                                  />
                                  {group.isUnassigned && !s.archived && workspaces.length > 0 && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setBindingSessionId(
                                          bindingSessionId === s.sessionId ? null : s.sessionId,
                                        )
                                      }
                                      className="m3-touch-y m3-state-surface relative rounded-full px-2.5 py-1 text-label-medium font-medium text-primary"
                                    >
                                      {t('sidebar.classify')}
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setSwipeOpenSessionId(null);
                                      setEditingSessionId(s.sessionId);
                                      setEditingSessionTitle(s.title);
                                    }}
                                    className="m3-touch m3-state-surface relative flex h-8 w-8 items-center justify-center rounded-full text-on-surface-variant"
                                    data-tip={t('sidebar.renameSession')}
                                    aria-label={t('sidebar.renameSessionAria', { title: s.title })}
                                  >
                                    <Pencil className="h-3.5 w-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setSwipeOpenSessionId(null);
                                      const nextArchived = !s.archived;
                                      void archiveSession(s.sessionId, nextArchived)
                                        .then(() => {
                                          if (nextArchived) {
                                            setArchivedUndo({
                                              sessionId: s.sessionId,
                                              title: s.title || t('chat.newSession'),
                                            });
                                          }
                                        })
                                        .catch(() => {});
                                    }}
                                    className="m3-touch m3-state-surface relative flex h-8 w-8 items-center justify-center rounded-full text-on-surface-variant hover:text-warning"
                                    data-tip={
                                      s.archived ? t('sidebar.unarchive') : t('sidebar.archive')
                                    }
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
                                      onClick={() => {
                                        setSwipeOpenSessionId(null);
                                        void closeActiveWorker(s.sessionId);
                                      }}
                                      className="m3-touch m3-state-surface relative flex h-8 w-8 items-center justify-center rounded-full text-on-surface-variant hover:text-error"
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
                              <div className="mt-2 flex flex-wrap gap-1.5">
                                {workspaces.map((ws) => (
                                  <button
                                    key={ws.id}
                                    type="button"
                                    onClick={() => {
                                      setBindingSessionId(null);
                                      void bindSessionWorkspace(s.sessionId, ws.id);
                                    }}
                                    className="m3-touch-y m3-state-surface rounded-full bg-surface-container-high px-3 py-1 text-label-medium font-medium text-on-surface"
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

      {archivedUndo && (
        <div
          role="status"
          className="mx-3 mb-2 flex items-center justify-between gap-2 rounded-xl bg-inverse-surface px-3.5 py-2 text-body-small text-inverse-on-surface shadow-level-2"
        >
          <span className="min-w-0 truncate">
            {t('sidebar.archivedToast', { title: archivedUndo.title })}
          </span>
          <button
            type="button"
            onClick={() => {
              const targetId = archivedUndo.sessionId;
              setArchivedUndo(null);
              void archiveSession(targetId, false).catch(() => {});
            }}
            className="m3-touch-y shrink-0 text-label-large font-medium text-inverse-primary"
          >
            {t('common.undo')}
          </button>
        </div>
      )}

      {/* Footer: settings on the left, project link on the right */}
      <footer className="mt-auto flex items-center justify-between gap-2 px-3 py-2.5">
        <button
          type="button"
          onClick={() => setSettingsOpen(true)}
          className="m3-touch-y m3-state-surface inline-flex min-h-[36px] items-center gap-2 rounded-full px-3 text-label-medium font-medium text-on-surface-variant"
          data-tip={t('sidebar.settings')}
        >
          <Settings className="h-4 w-4" />
          {t('sidebar.settings')}
        </button>
        <a
          href={GITHUB_REPO_URL}
          target="_blank"
          rel="noreferrer"
          className="m3-touch-y m3-state-surface inline-flex min-h-[36px] items-center gap-2 rounded-full px-3 text-label-medium font-medium text-on-surface-variant"
          data-tip={GITHUB_REPO_URL}
        >
          <Github className="h-4 w-4" />
          GitHub
        </a>
      </footer>
    </>
  );

  const showRail = isMediumOrUp && (!isExpanded || !sidebarPinned);

  return (
    <>
      {/* Expanded layout, drawer pinned: resizable standard navigation drawer */}
      {isExpanded && sidebarPinned && (
        <aside
          className="relative hidden h-full shrink-0 flex-col bg-surface-container-low lg:flex"
          style={{ width: sidebarResize.width }}
        >
          {sidebarBody}
          <div
            {...sidebarResize.handleProps}
            role="separator"
            aria-orientation="vertical"
            aria-label={t('common.resize')}
            data-tip={t('common.resize')}
            className="absolute top-0 right-0 z-20 h-full w-1.5 cursor-col-resize touch-none transition-colors hover:bg-primary/40"
          />
        </aside>
      )}

      {/* Medium layout or unpinned Expanded layout: Icon-only Navigation Rail */}
      {showRail && (
        <aside className="relative hidden h-full w-16 shrink-0 flex-col items-center bg-surface-container-low py-3 md:flex">
          <button
            type="button"
            onClick={() => {
              if (isExpanded) setSidebarPinned(true);
              else setSidebarOpen(true);
            }}
            className="m3-touch m3-state-surface flex h-12 w-12 items-center justify-center rounded-full"
            aria-label={t('sidebar.pin')}
            data-tip={t('sidebar.pin')}
          >
            <BrandLogo
              size={32}
              label={t('sidebar.title')}
              tip={t('sidebar.title')}
              className="h-8 w-8 text-primary"
            />
          </button>

          <div className="mt-3 flex flex-col items-center gap-2">
            {railDestination('all', t('sidebar.filterAll'), FolderTree)}
            {railDestination('active', t('sidebar.filterActive'), Activity)}
            <button
              type="button"
              onClick={() => setAddWsOpen(true)}
              className="m3-touch m3-state-tonal flex h-10 w-10 items-center justify-center rounded-full text-primary hover:bg-primary-container/60"
              aria-label={t('sidebar.addWorkspace')}
              data-tip={t('sidebar.addWorkspace')}
            >
              <FolderPlus className="h-5 w-5" />
            </button>
          </div>

          <div className="mt-auto flex flex-col items-center gap-1.5">
            <button
              type="button"
              onClick={() => setSettingsOpen(true)}
              className="m3-touch m3-state-surface flex h-10 w-10 items-center justify-center rounded-full text-on-surface-variant"
              aria-label={t('sidebar.settings')}
              data-tip={t('sidebar.settings')}
            >
              <Settings className="h-5 w-5" />
            </button>
            <a
              href={GITHUB_REPO_URL}
              target="_blank"
              rel="noreferrer"
              className="m3-touch m3-state-surface flex h-10 w-10 items-center justify-center rounded-full text-on-surface-variant"
              data-tip={GITHUB_REPO_URL}
              aria-label="GitHub"
            >
              <Github className="h-5 w-5" />
            </a>
          </div>
        </aside>
      )}

      {/* Compact & Medium modal navigation drawer */}
      {sidebarOpen && !isExpanded && (
        <dialog
          ref={drawerDialogRef}
          {...({ closedby: 'any' } as Record<string, unknown>)}
          onCancel={(e) => {
            e.preventDefault();
            setSidebarOpen(false);
          }}
          onClick={(e) => {
            if (e.target === drawerDialogRef.current) setSidebarOpen(false);
          }}
          className="fixed inset-0 m-0 h-full max-h-none w-full max-w-none bg-transparent p-0"
        >
          <aside className="safe-top safe-bottom relative flex h-full w-[86vw] max-w-sm flex-col overflow-hidden rounded-r-2xl bg-surface-container-low shadow-level-2">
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

      <M3AlertDialog
        open={Boolean(removingWorkspace)}
        title={t('sidebar.removeWorkspace')}
        description={
          removingWorkspace
            ? t('sidebar.removeWorkspaceConfirm', {
                name: removingWorkspace.name,
                count: removingWorkspace.count,
              })
            : ''
        }
        confirmLabel={t('sidebar.removeWorkspaceAction')}
        cancelLabel={t('common.cancel')}
        destructive
        busy={removingBusy}
        onConfirm={confirmRemoveWorkspace}
        onCancel={() => setRemovingWorkspace(null)}
      />
    </>
  );
}
