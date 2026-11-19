import { useEffect, useState } from 'react';
import type { SessionListItem, Workspace } from '@agy-acp/shared';
import {
  ChevronDown,
  ChevronRight,
  Folder,
  FolderOpen,
  FolderPlus,
  Loader2,
  Plus,
  Power,
  RefreshCw,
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

function StatusBadge({ session }: { session: SessionListItem }) {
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
        <Loader2 className="h-2.5 w-2.5 animate-spin" />
        运行中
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
  if (session.isLoaded) {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-medium text-emerald-300">
        已加载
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
  const setSidebarOpen = useAppStore((s) => s.setSidebarOpen);
  const workspaces = useAppStore((s) => s.workspaces);
  const homeDir = useAppStore((s) => s.homeDir);
  const sessionGroups = useAppStore((s) => s.sessionGroups);
  const activeSessionId = useAppStore((s) => s.activeSessionId);
  const loadingSessionId = useAppStore((s) => s.loadingSessionId);
  const snapshots = useAppStore((s) => s.snapshots);

  const refreshSessions = useAppStore((s) => s.refreshSessions);
  const addWorkspace = useAppStore((s) => s.addWorkspace);
  const removeWorkspace = useAppStore((s) => s.removeWorkspace);
  const createNewSession = useAppStore((s) => s.createNewSession);
  const selectSession = useAppStore((s) => s.selectSession);
  const closeActiveWorker = useAppStore((s) => s.closeActiveWorker);
  const bindSessionWorkspace = useAppStore((s) => s.bindSessionWorkspace);
  const updateAdditionalDirs = useAppStore((s) => s.updateAdditionalDirs);

  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>({});
  const [addWsOpen, setAddWsOpen] = useState(false);
  const [bindingSessionId, setBindingSessionId] = useState<string | null>(null);
  const [dirsModalSession, setDirsModalSession] = useState<{
    sessionId: string;
    dirs: string[];
  } | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  if (!sidebarOpen) return null;

  const toggleGroup = (id: string) =>
    setCollapsedGroups((prev) => ({ ...prev, [id]: !prev[id] }));

  const handleRefresh = async () => {
    setRefreshing(true);
    await refreshSessions();
    setRefreshing(false);
  };

  return (
    <div className="fixed inset-0 z-40 flex">
      <div
        className="fixed inset-0 bg-black/60 backdrop-blur-xs"
        onClick={() => setSidebarOpen(false)}
      />
      <aside className="safe-top safe-bottom relative z-10 flex h-full w-[86vw] max-w-sm flex-col border-r border-slate-800 bg-slate-950 shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-800 px-3 py-2.5">
          <div className="flex items-center gap-2">
            <span className="text-sm font-semibold text-white">工作区与会话</span>
          </div>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => void handleRefresh()}
              className="flex h-10 w-10 items-center justify-center rounded-xl text-slate-400 hover:bg-slate-800 hover:text-white"
              aria-label="刷新会话列表"
            >
              <RefreshCw className={`h-4 w-4 ${refreshing ? 'animate-spin' : ''}`} />
            </button>
            <button
              type="button"
              onClick={() => setAddWsOpen(true)}
              className="inline-flex h-10 items-center gap-1 rounded-xl bg-sky-500/15 px-2.5 text-xs font-medium text-sky-300 hover:bg-sky-500/25"
            >
              <Plus className="h-4 w-4" />
              工作区
            </button>
            <button
              type="button"
              onClick={() => setSidebarOpen(false)}
              className="flex h-10 w-10 items-center justify-center rounded-xl text-slate-400 hover:bg-slate-800"
              aria-label="关闭侧边栏"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        {/* Workspace -> Sessions tree */}
        <div className="flex-1 space-y-3 overflow-y-auto p-3">
          {workspaces.length === 0 && (
            <button
              type="button"
              onClick={() => setAddWsOpen(true)}
              className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl border border-dashed border-sky-500/40 bg-sky-500/5 px-3 py-3 text-xs font-medium text-sky-300 hover:bg-sky-500/15"
            >
              <FolderPlus className="h-4 w-4" />
              添加第一个本地工作区目录
            </button>
          )}
          {sessionGroups.map((group) => {
            const collapsed = collapsedGroups[group.id] ?? false;
            return (
              <div
                key={group.id}
                className="overflow-hidden rounded-xl border border-slate-800/90 bg-slate-900/50"
              >
                <div className="flex items-center justify-between gap-1 px-2.5 py-2">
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
                    <div className="min-w-0">
                      <div className="truncate text-xs font-semibold text-slate-100">
                        {group.name}
                      </div>
                      {group.path && (
                        <div className="truncate font-mono text-[10px] text-slate-500">
                          {group.path}
                        </div>
                      )}
                    </div>
                  </button>

                  {!group.isUnassigned && (
                    <div className="flex shrink-0 items-center gap-1">
                      <button
                        type="button"
                        disabled={loadingSessionId === '__new__'}
                        onClick={() => {
                          void createNewSession(group.id).catch(() => {});
                        }}
                        className="inline-flex h-9 items-center gap-1 rounded-lg bg-sky-500 px-2.5 text-[11px] font-semibold text-slate-950 hover:bg-sky-400 disabled:opacity-50"
                      >
                        <Plus className="h-3.5 w-3.5" />
                        新建
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          if (window.confirm(`确定移除工作区「${group.name}」吗？（不会删除本地文件）`)) {
                            void removeWorkspace(group.id).catch(() => {});
                          }
                        }}
                        className="flex h-9 w-9 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-800 hover:text-rose-400"
                        title="移除工作区（不删除本地文件）"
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
                            <div className="flex items-start justify-between gap-2">
                              <button
                                type="button"
                                onClick={() => {
                                  void selectSession(s.sessionId).catch(() => {});
                                }}
                                className="min-w-0 flex-1 text-left"
                              >
                                <div className="flex items-center gap-1.5">
                                  {isLoading && (
                                    <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-sky-400" />
                                  )}
                                  <span className="truncate text-xs font-medium text-slate-100">
                                    {s.title}
                                  </span>
                                </div>
                                <div className="mt-1 flex flex-wrap items-center gap-1.5">
                                  <StatusBadge session={s} />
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
                                {group.isUnassigned && workspaces.length > 0 && (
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
                                  onClick={() =>
                                    setDirsModalSession({
                                      sessionId: s.sessionId,
                                      dirs: extraDirs,
                                    })
                                  }
                                  className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-800 hover:text-slate-100"
                                  title="附加目录"
                                  aria-label="管理附加目录"
                                >
                                  <FolderPlus className="h-3.5 w-3.5" />
                                </button>
                                {s.isLoaded && (
                                  <button
                                    type="button"
                                    onClick={() => void closeActiveWorker(s.sessionId)}
                                    className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-800 hover:text-rose-400"
                                    title="关闭活跃 Worker（保留历史）"
                                    aria-label="关闭活跃会话进程"
                                  >
                                    <Power className="h-3.5 w-3.5" />
                                  </button>
                                )}
                              </div>
                            </div>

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
      </aside>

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
    </div>
  );
}
