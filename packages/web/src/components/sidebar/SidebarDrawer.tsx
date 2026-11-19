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
  Loader2,
  Pencil,
  Pin,
  PinOff,
  Plus,
  Power,
  RefreshCw,
  ShieldAlert,
  Trash2,
  X,
} from 'lucide-react';
import { api } from '../../services/api';
import { useAppStore } from '../../stores/appStore';

function formatSessionTime(updatedAt: string | null): string {
  if (!updatedAt) return '时间未知';
  const date = new Date(updatedAt);
  if (Number.isNaN(date.getTime()) || date.getUTCFullYear() <= 1) return '时间未知';
  const now = Date.now();
  const diffMin = Math.floor((now - date.getTime()) / 60_000);
  if (diffMin < 1) return '刚刚';
  if (diffMin < 60) return `${diffMin} 分钟前`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr} 小时前`;
  return date.toLocaleDateString('zh-CN', { month: 'numeric', day: 'numeric' });
}

function SessionStatusIcon({
  session,
  unread,
}: {
  session: SessionListItem;
  unread: boolean;
}) {
  if (session.status === 'awaiting_permission' || session.pendingPermissionCount > 0) {
    return (
      <ShieldAlert
        className="h-3.5 w-3.5 shrink-0 animate-pulse text-rose-400"
        aria-label="等待审批"
      />
    );
  }
  if (session.status === 'running') {
    return (
      <Loader2
        className="h-3.5 w-3.5 shrink-0 animate-spin text-sky-400"
        aria-label="正在工作"
      />
    );
  }
  if (session.status === 'error') {
    return <AlertCircle className="h-3.5 w-3.5 shrink-0 text-amber-400" aria-label="异常" />;
  }
  if (unread || session.hasCompletedWork) {
    return (
      <span className="relative flex shrink-0 items-center justify-center">
        <CheckCircle2
          className={`h-3.5 w-3.5 ${unread ? 'text-emerald-400' : 'text-emerald-500/85'}`}
          aria-label="已完成"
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
        aria-label="已加载待命"
      />
    );
  }
  if (session.archived) {
    return <Archive className="h-3.5 w-3.5 shrink-0 text-slate-500" aria-label="已归档" />;
  }
  return (
    <CheckCircle2
      className="h-3.5 w-3.5 shrink-0 text-slate-500/75"
      aria-label="历史对话"
    />
  );
}

function StatusBadge({ session, unread }: { session: SessionListItem; unread: boolean }) {
  if (session.status === 'awaiting_permission' || session.pendingPermissionCount > 0) {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-rose-500/20 px-1.5 py-0.5 text-[10px] font-medium text-rose-300">
        <span className="h-1.5 w-1.5 animate-ping rounded-full bg-rose-400" />
        待审批
      </span>
    );
  }
  if (session.status === 'running') {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-sky-500/20 px-1.5 py-0.5 text-[10px] font-medium text-sky-300">
        工作中
      </span>
    );
  }
  if (session.status === 'error') {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-medium text-amber-300">
        异常
      </span>
    );
  }
  if (unread) {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/20 px-1.5 py-0.5 text-[10px] font-medium text-emerald-300">
        新成果
      </span>
    );
  }
  if (session.hasCompletedWork) {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-medium text-emerald-300">
        已完成
      </span>
    );
  }
  if (session.isLoaded) {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-sky-500/10 px-1.5 py-0.5 text-[10px] font-medium text-sky-300">
        待命
      </span>
    );
  }
  if (session.archived) {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-slate-800 px-1.5 py-0.5 text-[10px] font-medium text-slate-400">
        已归档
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
      setError(err instanceof Error ? err.message : '读取目录失败');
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
      setError(err instanceof Error ? err.message : '操作失败');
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
          <label className="block text-[11px] font-medium text-slate-400">目录路径</label>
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
              跳转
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
              <span>.. (返回上级)</span>
            </button>
          )}
          {loading ? (
            <div className="flex items-center justify-center py-8 text-xs text-slate-400">
              <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              读取目录中...
            </div>
          ) : dirs.length === 0 ? (
            <div className="py-8 text-center text-xs text-slate-500">当前目录下没有子文件夹</div>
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
            取消
          </button>
          <button
            type="button"
            disabled={loading}
            onClick={() => void handleConfirm()}
            className="min-h-[44px] rounded-xl bg-sky-500 px-4 text-xs font-semibold text-slate-950 hover:bg-sky-400 disabled:opacity-50"
          >
            选择当前目录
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
  const [selectedPath, setSelectedPath] = useState(homeDir || '');
  const [name, setName] = useState('');
  const [pickerOpen, setPickerOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedPath.trim()) {
      setError('请输入工作区目录绝对路径');
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      await onAdd(selectedPath.trim(), name.trim() || undefined);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : '添加工作区失败');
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
            <h3 className="text-sm font-semibold text-white">添加本地工作区</h3>
            <button
              type="button"
              onClick={onClose}
              className="flex h-10 w-10 items-center justify-center rounded-full text-slate-400 hover:bg-slate-800"
            >
              <X className="h-5 w-5" />
            </button>
          </div>

          <div className="space-y-1.5">
            <label className="block text-xs font-medium text-slate-300">工作区绝对路径</label>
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
                浏览目录
              </button>
            </div>
          </div>

          <div className="space-y-1.5">
            <label className="block text-xs font-medium text-slate-300">显示别名（可选）</label>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="留空则使用文件夹名"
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
              取消
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="min-h-[44px] rounded-xl bg-sky-500 px-5 text-xs font-semibold text-slate-950 hover:bg-sky-400 disabled:opacity-50"
            >
              {submitting ? '添加中...' : '确认添加'}
            </button>
          </div>
        </form>
      </div>

      {pickerOpen && (
        <DirBrowserModal
          title="选择工作区目录"
          initialPath={selectedPath || homeDir}
          onPick={(p) => setSelectedPath(p)}
          onClose={() => setPickerOpen(false)}
        />
      )}
    </>
  );
}

function AdditionalDirsModal({
  sessionId,
  initialDirs,
  homeDir,
  onSave,
  onClose,
}: {
  sessionId: string;
  initialDirs: string[];
  homeDir: string;
  onSave: (dirs: string[]) => Promise<void>;
  onClose: () => void;
}) {
  const [dirs, setDirs] = useState<string[]>(initialDirs);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSave = async () => {
    setSaving(true);
    setError(null);
    try {
      await onSave(dirs);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : '更新附加目录失败');
      setSaving(false);
    }
  };

  return (
    <>
      <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 backdrop-blur-xs sm:items-center">
        <div className="safe-bottom flex max-h-[80dvh] w-full max-w-md flex-col rounded-t-2xl border border-slate-800 bg-slate-900 p-4 shadow-2xl sm:rounded-2xl">
          <div className="flex items-center justify-between pb-3">
            <div>
              <h3 className="text-sm font-semibold text-white">会话附加工作目录</h3>
              <p className="text-[11px] text-slate-400">
                扩展当前会话的 @ 文件检索与访问作用域（{sessionId.slice(0, 8)}）
              </p>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="flex h-10 w-10 items-center justify-center rounded-full text-slate-400 hover:bg-slate-800"
            >
              <X className="h-5 w-5" />
            </button>
          </div>

          <div className="flex-1 space-y-2 overflow-y-auto py-2">
            {dirs.length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-700 p-4 text-center text-xs text-slate-400">
                暂未配置附加目录
              </div>
            ) : (
              dirs.map((d) => (
                <div
                  key={d}
                  className="flex items-center justify-between gap-2 rounded-xl border border-slate-800 bg-slate-950 px-3 py-2 text-xs text-slate-200"
                >
                  <span className="truncate font-mono">{d}</span>
                  <button
                    type="button"
                    onClick={() => setDirs((prev) => prev.filter((x) => x !== d))}
                    className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-800 hover:text-rose-400"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              ))
            )}
          </div>

          {error && <div className="pt-2 text-xs text-rose-400">{error}</div>}

          <div className="flex items-center justify-between gap-2 pt-3">
            <button
              type="button"
              onClick={() => setPickerOpen(true)}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-800 px-3 text-xs text-slate-200 hover:bg-slate-700"
            >
              <FolderPlus className="h-4 w-4" />
              追加目录
            </button>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={onClose}
                className="min-h-[44px] rounded-xl px-3 text-xs text-slate-300 hover:bg-slate-800"
              >
                取消
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={() => void handleSave()}
                className="min-h-[44px] rounded-xl bg-sky-500 px-4 text-xs font-semibold text-slate-950 hover:bg-sky-400 disabled:opacity-50"
              >
                {saving ? '保存中...' : '保存并应用'}
              </button>
            </div>
          </div>
        </div>
      </div>

      {pickerOpen && (
        <DirBrowserModal
          title="选择附加目录"
          initialPath={homeDir}
          onPick={(p) => setDirs((prev) => (prev.includes(p) ? prev : [...prev, p]))}
          onClose={() => setPickerOpen(false)}
        />
      )}
    </>
  );
}

export function SidebarDrawer() {
  const sidebarOpen = useAppStore((s) => s.sidebarOpen);
  const sidebarPinned = useAppStore((s) => s.sidebarPinned);
  const showArchived = useAppStore((s) => s.showArchived);
  const unreadCompletedIds = useAppStore((s) => s.unreadCompletedIds);
  const setSidebarOpen = useAppStore((s) => s.setSidebarOpen);
  const setSidebarPinned = useAppStore((s) => s.setSidebarPinned);
  const setShowArchived = useAppStore((s) => s.setShowArchived);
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
  const closeActiveWorker = useAppStore((s) => s.closeActiveWorker);
  const bindSessionWorkspace = useAppStore((s) => s.bindSessionWorkspace);
  const updateAdditionalDirs = useAppStore((s) => s.updateAdditionalDirs);

  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>({});
  const [addWsOpen, setAddWsOpen] = useState(false);
  const [bindingSessionId, setBindingSessionId] = useState<string | null>(null);
  const [editingWorkspaceId, setEditingWorkspaceId] = useState<string | null>(null);
  const [editingWorkspaceName, setEditingWorkspaceName] = useState('');
  const [editingSessionId, setEditingSessionId] = useState<string | null>(null);
  const [editingSessionTitle, setEditingSessionTitle] = useState('');
  const [dirsModalSession, setDirsModalSession] = useState<{
    sessionId: string;
    dirs: string[];
  } | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const totalArchivedCount = sessionGroups.reduce(
    (sum, g) => sum + g.sessions.filter((s) => s.archived).length,
    0,
  );

  const visibleGroups = sessionGroups
    .map((group) => {
      const filteredSessions = group.sessions.filter((s) =>
        showArchived ? Boolean(s.archived) : !s.archived,
      );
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
      return true;
    });

  const toggleGroup = (id: string) =>
    setCollapsedGroups((prev) => ({ ...prev, [id]: !prev[id] }));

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
      <div className="flex items-center justify-between border-b border-slate-800 px-3 py-2.5">
        <div className="flex min-w-0 items-center gap-2">
          <span className="truncate text-sm font-semibold text-white">工作区与会话</span>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={() => setShowArchived(!showArchived)}
            className={`inline-flex h-9 items-center gap-1 rounded-xl px-2 text-[11px] font-medium transition-colors ${
              showArchived
                ? 'bg-amber-500/20 text-amber-200 ring-1 ring-amber-500/40'
                : 'text-slate-400 hover:bg-slate-800 hover:text-slate-200'
            }`}
            title={showArchived ? '返回活跃会话' : '查看已归档会话'}
          >
            <Archive className="h-3.5 w-3.5" />
            <span>{showArchived ? '活跃' : `归档${totalArchivedCount > 0 ? `(${totalArchivedCount})` : ''}`}</span>
          </button>
          <button
            type="button"
            onClick={() => void handleRefresh()}
            className="flex h-9 w-9 items-center justify-center rounded-xl text-slate-400 hover:bg-slate-800 hover:text-white"
            aria-label="刷新会话列表"
          >
            <RefreshCw className={`h-4 w-4 ${refreshing ? 'animate-spin' : ''}`} />
          </button>
          <button
            type="button"
            onClick={() => setAddWsOpen(true)}
            className="inline-flex h-9 items-center gap-1 rounded-xl bg-sky-500/15 px-2 text-xs font-medium text-sky-300 hover:bg-sky-500/25"
          >
            <Plus className="h-4 w-4" />
            工作区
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
            className={`hidden h-9 w-9 items-center justify-center rounded-xl lg:flex ${
              sidebarPinned
                ? 'bg-sky-500/15 text-sky-300 hover:bg-sky-500/25'
                : 'text-slate-400 hover:bg-slate-800 hover:text-white'
            }`}
            title={sidebarPinned ? '取消固定左侧栏' : '固定左侧栏'}
            aria-label={sidebarPinned ? '取消固定左侧栏' : '固定左侧栏'}
          >
            {sidebarPinned ? <Pin className="h-4 w-4" /> : <PinOff className="h-4 w-4" />}
          </button>
          <button
            type="button"
            onClick={() => setSidebarOpen(false)}
            className={`flex h-9 w-9 items-center justify-center rounded-xl text-slate-400 hover:bg-slate-800 ${
              sidebarPinned ? 'lg:hidden' : ''
            }`}
            aria-label="关闭侧边栏"
          >
            <X className="h-5 w-5" />
          </button>
        </div>
      </div>

      {/* Workspace -> Sessions tree */}
      <div className="flex-1 space-y-3 overflow-y-auto p-3">
        {!showArchived && workspaces.length === 0 && (
          <button
            type="button"
            onClick={() => setAddWsOpen(true)}
            className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl border border-dashed border-sky-500/40 bg-sky-500/5 px-3 py-3 text-xs font-medium text-sky-300 hover:bg-sky-500/15"
          >
            <FolderPlus className="h-4 w-4" />
            添加第一个本地工作区目录
          </button>
        )}
        {showArchived && visibleGroups.length === 0 && (
          <div className="rounded-xl border border-slate-800 bg-slate-900/40 p-6 text-center text-xs text-slate-500">
            暂无已归档的会话
          </div>
        )}
        {visibleGroups.map((group) => {
          const collapsed = collapsedGroups[group.id] ?? false;
          const runningCount = group.sessions.filter((s) => s.status === 'running').length;
          const permCount = group.sessions.filter(
            (s) => s.status === 'awaiting_permission' || s.pendingPermissionCount > 0,
          ).length;
          const unreadCount = group.sessions.filter((s) => unreadCompletedIds[s.sessionId]).length;

          return (
            <div
              key={group.id}
              className="overflow-hidden rounded-xl border border-slate-800/90 bg-slate-900/50"
            >
              <div className="flex items-center justify-between gap-1 px-2.5 py-2">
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
                      aria-label="工作区新名称"
                    />
                    <button
                      type="submit"
                      className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-sky-500 text-slate-950"
                      aria-label="保存工作区名称"
                    >
                      <Check className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditingWorkspaceId(null)}
                      className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-800"
                      aria-label="取消重命名"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </form>
                ) : (
                  <button
                    type="button"
                    onClick={() => toggleGroup(group.id)}
                    className="flex min-h-[36px] min-w-0 flex-1 items-center gap-1.5 text-left"
                  >
                    {collapsed ? (
                      <ChevronRight className="h-4 w-4 shrink-0 text-slate-400" />
                    ) : (
                      <ChevronDown className="h-4 w-4 shrink-0 text-slate-400" />
                    )}
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <span className="truncate text-xs font-semibold text-slate-100">
                          {group.name}
                        </span>
                        {permCount > 0 && (
                          <span className="shrink-0 rounded-full bg-rose-500/20 px-1.5 py-0.2 text-[9px] font-semibold text-rose-300">
                            {permCount} 待审批
                          </span>
                        )}
                        {runningCount > 0 && (
                          <span className="shrink-0 rounded-full bg-sky-500/20 px-1.5 py-0.2 text-[9px] font-semibold text-sky-300">
                            {runningCount} 工作中
                          </span>
                        )}
                        {unreadCount > 0 && (
                          <span className="shrink-0 rounded-full bg-emerald-500/20 px-1.5 py-0.2 text-[9px] font-semibold text-emerald-300">
                            {unreadCount} 新成果
                          </span>
                        )}
                      </div>
                      {group.path && (
                        <div className="truncate font-mono text-[10px] text-slate-500">
                          {group.path}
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
                      className="inline-flex h-8 items-center gap-1 rounded-lg bg-sky-500 px-2 text-[11px] font-semibold text-slate-950 hover:bg-sky-400 disabled:opacity-50"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      新建
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setEditingWorkspaceId(group.id);
                        setEditingWorkspaceName(group.name);
                      }}
                      className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-800 hover:text-slate-100"
                      title="重命名工作区"
                      aria-label={`重命名工作区 ${group.name}`}
                    >
                      <Pencil className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        if (
                          window.confirm(
                            `确定移除工作区「${group.name}」并归档其下全部 ${group.totalSessionCount} 个会话吗？（不会删除本地代码文件，可在「归档」视图中恢复会话）`,
                          )
                        ) {
                          void removeWorkspace(group.id).catch(() => {});
                        }
                      }}
                      className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-800 hover:text-rose-400"
                      title="移除工作区并归档其下全部会话"
                      aria-label={`移除工作区 ${group.name}`}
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
                      暂无会话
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
                                aria-label="会话新标题"
                              />
                              <button
                                type="submit"
                                className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-sky-500 text-slate-950"
                                aria-label="保存会话标题"
                              >
                                <Check className="h-3.5 w-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => setEditingSessionId(null)}
                                className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-800"
                                aria-label="取消重命名会话"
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
                                  <span className="truncate text-xs font-medium text-slate-100">
                                    {s.title}
                                  </span>
                                </div>
                                <div className="mt-1 flex flex-wrap items-center gap-1.5 pl-5">
                                  <StatusBadge session={s} unread={isUnread} />
                                  <span className="text-[10px] text-slate-500">
                                    {formatSessionTime(s.updatedAt)}
                                  </span>
                                  {extraDirs.length > 0 && (
                                    <span className="text-[10px] text-slate-400">
                                      +{extraDirs.length} 目录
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
                                    归类
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() => {
                                    setEditingSessionId(s.sessionId);
                                    setEditingSessionTitle(s.title);
                                  }}
                                  className="flex h-7 w-7 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-800 hover:text-slate-100"
                                  title="重命名会话"
                                  aria-label={`重命名会话 ${s.title}`}
                                >
                                  <Pencil className="h-3.5 w-3.5" />
                                </button>
                                {!s.archived && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setDirsModalSession({
                                        sessionId: s.sessionId,
                                        dirs: extraDirs,
                                      })
                                    }
                                    className="flex h-7 w-7 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-800 hover:text-slate-100"
                                    title="附加目录"
                                    aria-label="管理附加目录"
                                  >
                                    <FolderPlus className="h-3.5 w-3.5" />
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() => {
                                    void archiveSession(s.sessionId, !s.archived).catch(() => {});
                                  }}
                                  className="flex h-7 w-7 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-800 hover:text-amber-300"
                                  title={s.archived ? '取消归档' : '归档（仅隐藏，不删底层记录）'}
                                  aria-label={s.archived ? `取消归档 ${s.title}` : `归档 ${s.title}`}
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
                                    className="flex h-7 w-7 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-800 hover:text-rose-400"
                                    title="关闭活跃 Worker（保留历史）"
                                    aria-label="关闭活跃会话进程"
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
    </>
  );

  return (
    <>
      {sidebarPinned && (
        <aside className="hidden h-full w-80 shrink-0 flex-col border-r border-slate-800 bg-slate-950 lg:flex">
          {sidebarBody}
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

      {dirsModalSession && (
        <AdditionalDirsModal
          sessionId={dirsModalSession.sessionId}
          initialDirs={dirsModalSession.dirs}
          homeDir={homeDir}
          onSave={(dirs) => updateAdditionalDirs(dirsModalSession.sessionId, dirs)}
          onClose={() => setDirsModalSession(null)}
        />
      )}
    </>
  );
}
