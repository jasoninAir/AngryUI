import { useEffect, useState } from 'react';
import type {
  ArtifactContentResponse,
  ArtifactEntry,
  DiffFileSummary,
  FileDiffResponse,
  WorkspaceFilePreviewResponse,
  WorkspaceTreeEntry,
  WorkspaceTreeRootInfo,
} from '@agy-acp/shared';
import {
  ArrowLeft,
  ChevronDown,
  ChevronRight,
  FileCode2,
  FileText,
  Folder,
  GitBranch,
  Image as ImageIcon,
  Loader2,
  RefreshCw,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { api } from '../../services/api';
import { useAppStore } from '../../stores/appStore';
import { MarkdownRenderer } from '../markdown/MarkdownRenderer';
import { UnifiedDiffViewer } from './UnifiedDiffViewer';

const STATUS_BADGE: Record<DiffFileSummary['status'], { label: string; cls: string }> = {
  modified: { label: 'M', cls: 'bg-amber-500/20 text-amber-300' },
  added: { label: 'A', cls: 'bg-emerald-500/20 text-emerald-300' },
  untracked: { label: 'U', cls: 'bg-emerald-500/20 text-emerald-300' },
  deleted: { label: 'D', cls: 'bg-rose-500/20 text-rose-300' },
  renamed: { label: 'R', cls: 'bg-sky-500/20 text-sky-300' },
  copied: { label: 'C', cls: 'bg-sky-500/20 text-sky-300' },
};

function ArtifactTree({
  entries,
  onSelect,
}: {
  entries: ArtifactEntry[];
  onSelect: (entry: ArtifactEntry) => void;
}) {
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});

  return (
    <div className="space-y-1">
      {entries.map((entry) => {
        if (entry.kind === 'dir') {
          const isClosed = collapsed[entry.relativePath] ?? false;
          return (
            <div key={entry.relativePath}>
              <button
                type="button"
                onClick={() =>
                  setCollapsed((prev) => ({
                    ...prev,
                    [entry.relativePath]: !isClosed,
                  }))
                }
                className="flex min-h-[40px] w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-xs font-medium text-slate-200 hover:bg-slate-800/70"
              >
                {isClosed ? (
                  <ChevronRight className="h-3.5 w-3.5 shrink-0 text-slate-500" />
                ) : (
                  <ChevronDown className="h-3.5 w-3.5 shrink-0 text-slate-500" />
                )}
                <Folder className="h-4 w-4 shrink-0 text-amber-400/80" />
                <span className="truncate">{entry.name}</span>
              </button>
              {!isClosed && entry.children && entry.children.length > 0 && (
                <div className="ml-4 border-l border-slate-800 pl-2">
                  <ArtifactTree entries={entry.children} onSelect={onSelect} />
                </div>
              )}
            </div>
          );
        }

        const isImage = entry.mimeType?.startsWith('image/');
        const isMd = entry.mimeType === 'text/markdown';
        return (
          <button
            key={entry.relativePath}
            type="button"
            onClick={() => onSelect(entry)}
            className="flex min-h-[44px] w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-xs text-slate-200 hover:bg-slate-800/70"
          >
            <div className="flex min-w-0 items-center gap-2">
              {isImage ? (
                <ImageIcon className="h-4 w-4 shrink-0 text-sky-400" />
              ) : isMd ? (
                <FileText className="h-4 w-4 shrink-0 text-emerald-400" />
              ) : (
                <FileCode2 className="h-4 w-4 shrink-0 text-slate-400" />
              )}
              <span className="truncate font-mono">{entry.name}</span>
            </div>
            {entry.size !== undefined && (
              <span className="shrink-0 text-[10px] text-slate-500">
                {entry.size < 1024 ? `${entry.size}B` : `${Math.round(entry.size / 1024)}KB`}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}

function ProjectDirTree({
  entriesByDir,
  expandedDirs,
  loadingDirs,
  relativePath,
  onToggleDir,
  onSelectFile,
}: {
  entriesByDir: Record<string, WorkspaceTreeEntry[]>;
  expandedDirs: Record<string, boolean>;
  loadingDirs: Record<string, boolean>;
  relativePath: string;
  onToggleDir: (relPath: string) => void;
  onSelectFile: (entry: WorkspaceTreeEntry) => void;
}) {
  const entries = entriesByDir[relativePath] ?? [];
  return (
    <div className="space-y-0.5">
      {entries.map((entry) => {
        if (entry.kind === 'dir') {
          const isOpen = expandedDirs[entry.relativePath] ?? false;
          const isLoading = loadingDirs[entry.relativePath] ?? false;
          return (
            <div key={entry.relativePath}>
              <button
                type="button"
                onClick={() => onToggleDir(entry.relativePath)}
                className="flex min-h-[38px] w-full items-center gap-2 rounded-lg px-2 py-1 text-left text-xs font-medium text-slate-200 hover:bg-slate-800/70"
              >
                {isLoading ? (
                  <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-sky-400" />
                ) : isOpen ? (
                  <ChevronDown className="h-3.5 w-3.5 shrink-0 text-slate-500" />
                ) : (
                  <ChevronRight className="h-3.5 w-3.5 shrink-0 text-slate-500" />
                )}
                <Folder className="h-4 w-4 shrink-0 text-amber-400/80" />
                <span className="truncate font-mono">{entry.name}</span>
              </button>
              {isOpen && (
                <div className="ml-4 border-l border-slate-800 pl-2">
                  {entriesByDir[entry.relativePath] &&
                  entriesByDir[entry.relativePath]!.length === 0 ? (
                    <div className="px-2 py-1 text-[11px] text-slate-500">空目录</div>
                  ) : (
                    <ProjectDirTree
                      entriesByDir={entriesByDir}
                      expandedDirs={expandedDirs}
                      loadingDirs={loadingDirs}
                      relativePath={entry.relativePath}
                      onToggleDir={onToggleDir}
                      onSelectFile={onSelectFile}
                    />
                  )}
                </div>
              )}
            </div>
          );
        }

        const isMd = /\.(md|mdx|markdown)$/i.test(entry.name);
        return (
          <button
            key={entry.relativePath}
            type="button"
            onClick={() => onSelectFile(entry)}
            className="flex min-h-[40px] w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs text-slate-200 hover:bg-slate-800/70"
          >
            <div className="flex min-w-0 items-center gap-2">
              {isMd ? (
                <FileText className="h-4 w-4 shrink-0 text-emerald-400" />
              ) : (
                <FileCode2 className="h-4 w-4 shrink-0 text-slate-400" />
              )}
              <span className="truncate font-mono">{entry.name}</span>
            </div>
            {entry.size !== undefined && (
              <span className="shrink-0 text-[10px] text-slate-500">
                {entry.size < 1024 ? `${entry.size}B` : `${Math.round(entry.size / 1024)}KB`}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}

export function InspectorDrawer() {
  const inspectorOpen = useAppStore((s) => s.inspectorOpen);
  const inspectorTab = useAppStore((s) => s.inspectorTab);
  const setInspectorOpen = useAppStore((s) => s.setInspectorOpen);
  const activeSessionId = useAppStore((s) => s.activeSessionId);
  const diffSummary = useAppStore((s) => s.diffSummary);
  const refreshDiffSummary = useAppStore((s) => s.refreshDiffSummary);

  const [selectedFile, setSelectedFile] = useState<string | null>(null);
  const [fileDiff, setFileDiff] = useState<FileDiffResponse | null>(null);
  const [diffLoading, setDiffLoading] = useState(false);
  const [diffError, setDiffError] = useState<string | null>(null);

  const [artifactsExists, setArtifactsExists] = useState(false);
  const [artifactEntries, setArtifactEntries] = useState<ArtifactEntry[]>([]);
  const [artifactsLoading, setArtifactsLoading] = useState(false);
  const [selectedArtifact, setSelectedArtifact] = useState<ArtifactContentResponse | null>(null);
  const [artifactError, setArtifactError] = useState<string | null>(null);
  const [imageZoom, setImageZoom] = useState(1);

  const [treeRootIndex, setTreeRootIndex] = useState(0);
  const [treeRoots, setTreeRoots] = useState<WorkspaceTreeRootInfo[]>([]);
  const [treeEntriesByDir, setTreeEntriesByDir] = useState<Record<string, WorkspaceTreeEntry[]>>(
    {},
  );
  const [expandedTreeDirs, setExpandedTreeDirs] = useState<Record<string, boolean>>({});
  const [loadingTreeDirs, setLoadingTreeDirs] = useState<Record<string, boolean>>({});
  const [treeLoading, setTreeLoading] = useState(false);
  const [treeError, setTreeError] = useState<string | null>(null);
  const [selectedProjectFile, setSelectedProjectFile] =
    useState<WorkspaceFilePreviewResponse | null>(null);

  useEffect(() => {
    setSelectedFile(null);
    setFileDiff(null);
    setDiffError(null);
    setSelectedArtifact(null);
    setArtifactError(null);
    setArtifactEntries([]);
    setArtifactsExists(false);
    setTreeRootIndex(0);
    setTreeRoots([]);
    setTreeEntriesByDir({});
    setExpandedTreeDirs({});
    setLoadingTreeDirs({});
    setTreeError(null);
    setSelectedProjectFile(null);
  }, [activeSessionId]);

  const loadRootTree = (sid: string, rootIdx: number) => {
    setTreeLoading(true);
    setTreeError(null);
    api
      .fetchSessionTree(sid, rootIdx, '')
      .then((res) => {
        setTreeRoots(res.roots);
        setTreeEntriesByDir({ '': res.entries });
      })
      .catch((err) => {
        setTreeError(err instanceof Error ? err.message : '读取项目目录树失败');
      })
      .finally(() => setTreeLoading(false));
  };

  useEffect(() => {
    if (!inspectorOpen || !activeSessionId) return;
    if (inspectorTab === 'changes') {
      void refreshDiffSummary(activeSessionId);
    } else if (inspectorTab === 'artifacts') {
      setArtifactsLoading(true);
      setArtifactError(null);
      api
        .fetchArtifacts(activeSessionId)
        .then((res) => {
          setArtifactsExists(res.exists);
          setArtifactEntries(res.entries);
        })
        .catch((err) => {
          setArtifactError(err instanceof Error ? err.message : '加载产物列表失败');
        })
        .finally(() => setArtifactsLoading(false));
    } else if (inspectorTab === 'files') {
      loadRootTree(activeSessionId, treeRootIndex);
    }
  }, [inspectorOpen, inspectorTab, activeSessionId, treeRootIndex, refreshDiffSummary]);

  if (!inspectorOpen || !activeSessionId) return null;

  const openFileDiff = async (filePath: string) => {
    setSelectedFile(filePath);
    setDiffLoading(true);
    setDiffError(null);
    try {
      const res = await api.fetchSessionFileDiff(activeSessionId, filePath);
      setFileDiff(res);
    } catch (err) {
      setDiffError(err instanceof Error ? err.message : '读取 Diff 失败');
    } finally {
      setDiffLoading(false);
    }
  };

  const openArtifact = async (entry: ArtifactEntry) => {
    setArtifactsLoading(true);
    setArtifactError(null);
    setImageZoom(1);
    try {
      const res = await api.fetchArtifactContent(activeSessionId, entry.relativePath);
      setSelectedArtifact(res);
    } catch (err) {
      setArtifactError(err instanceof Error ? err.message : '读取产物失败');
    } finally {
      setArtifactsLoading(false);
    }
  };

  const toggleProjectDir = async (relPath: string) => {
    const nextOpen = !expandedTreeDirs[relPath];
    setExpandedTreeDirs((prev) => ({ ...prev, [relPath]: nextOpen }));
    if (nextOpen && !treeEntriesByDir[relPath]) {
      setLoadingTreeDirs((prev) => ({ ...prev, [relPath]: true }));
      try {
        const res = await api.fetchSessionTree(activeSessionId, treeRootIndex, relPath);
        setTreeEntriesByDir((prev) => ({ ...prev, [relPath]: res.entries }));
      } catch (err) {
        setTreeError(err instanceof Error ? err.message : '加载子目录失败');
      } finally {
        setLoadingTreeDirs((prev) => ({ ...prev, [relPath]: false }));
      }
    }
  };

  const openProjectFile = async (entry: WorkspaceTreeEntry) => {
    setTreeLoading(true);
    setTreeError(null);
    try {
      const preview = await api.fetchSessionFile(
        activeSessionId,
        treeRootIndex,
        entry.relativePath,
      );
      setSelectedProjectFile(preview);
    } catch (err) {
      setTreeError(err instanceof Error ? err.message : '读取文件内容失败');
    } finally {
      setTreeLoading(false);
    }
  };

  const handleRefresh = () => {
    if (inspectorTab === 'changes') {
      void refreshDiffSummary(activeSessionId).catch(() => {});
      if (selectedFile) void openFileDiff(selectedFile);
    } else if (inspectorTab === 'artifacts') {
      setArtifactsLoading(true);
      setArtifactError(null);
      api
        .fetchArtifacts(activeSessionId)
        .then((res) => {
          setArtifactsExists(res.exists);
          setArtifactEntries(res.entries);
        })
        .catch((err) => {
          setArtifactError(err instanceof Error ? err.message : '加载产物失败');
        })
        .finally(() => setArtifactsLoading(false));
    } else if (inspectorTab === 'files') {
      setExpandedTreeDirs({});
      setTreeEntriesByDir({});
      loadRootTree(activeSessionId, treeRootIndex);
      if (selectedProjectFile) {
        void api
          .fetchSessionFile(activeSessionId, treeRootIndex, selectedProjectFile.relativePath)
          .then((res) => setSelectedProjectFile(res))
          .catch(() => {});
      }
    }
  };

  return (
    <div className="fixed inset-0 z-40 flex justify-end">
      <div
        className="fixed inset-0 bg-black/60 backdrop-blur-xs"
        onClick={() => setInspectorOpen(false)}
      />
      <section className="safe-top safe-bottom relative z-10 flex h-full w-full max-w-2xl flex-col border-l border-slate-800 bg-slate-950 shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-800 px-3 py-2">
          <div className="flex items-center gap-1 rounded-xl bg-slate-900 p-1">
            <button
              type="button"
              onClick={() => setInspectorOpen(true, 'changes')}
              className={`min-h-[36px] rounded-lg px-2.5 text-xs font-semibold transition-colors ${
                inspectorTab === 'changes'
                  ? 'bg-sky-500 text-slate-950'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              Changes {diffSummary?.isGitRepo ? `(${diffSummary.files.length})` : ''}
            </button>
            <button
              type="button"
              onClick={() => setInspectorOpen(true, 'artifacts')}
              className={`min-h-[36px] rounded-lg px-2.5 text-xs font-semibold transition-colors ${
                inspectorTab === 'artifacts'
                  ? 'bg-sky-500 text-slate-950'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              Artifacts
            </button>
            <button
              type="button"
              onClick={() => setInspectorOpen(true, 'files')}
              className={`min-h-[36px] rounded-lg px-2.5 text-xs font-semibold transition-colors ${
                inspectorTab === 'files'
                  ? 'bg-sky-500 text-slate-950'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              目录树
            </button>
          </div>

          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={handleRefresh}
              className="flex h-10 w-10 items-center justify-center rounded-xl text-slate-400 hover:bg-slate-800 hover:text-white"
              aria-label="刷新"
            >
              <RefreshCw className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => setInspectorOpen(false)}
              className="flex h-10 w-10 items-center justify-center rounded-xl text-slate-400 hover:bg-slate-800 hover:text-white"
              aria-label="关闭检查抽屉"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-3">
          {inspectorTab === 'changes' ? (
            !diffSummary ? (
              <div className="flex items-center justify-center py-12 text-xs text-slate-400">
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                正在检测 Git 变更...
              </div>
            ) : !diffSummary.isGitRepo ? (
              <div className="rounded-2xl border border-slate-800 bg-slate-900/50 p-6 text-center text-xs text-slate-400">
                当前工作区不是 Git 仓库，无代码 Diff 可展示。
              </div>
            ) : selectedFile ? (
              <div className="space-y-3">
                <button
                  type="button"
                  onClick={() => {
                    setSelectedFile(null);
                    setFileDiff(null);
                  }}
                  className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-slate-800 bg-slate-900 px-3 text-xs text-slate-200 hover:bg-slate-800"
                >
                  <ArrowLeft className="h-3.5 w-3.5" />
                  返回文件列表
                </button>
                <div className="truncate font-mono text-xs font-medium text-sky-300">
                  {selectedFile}
                </div>
                {diffLoading ? (
                  <div className="flex items-center gap-2 py-8 text-xs text-slate-400">
                    <Loader2 className="h-4 w-4 animate-spin" />
                    加载 Diff 中...
                  </div>
                ) : diffError ? (
                  <div className="rounded-xl border border-rose-500/40 bg-rose-950/30 p-3 text-xs text-rose-300">
                    {diffError}
                  </div>
                ) : (
                  fileDiff && (
                    <UnifiedDiffViewer
                      diff={fileDiff.diff}
                      isBinary={fileDiff.isBinary}
                      truncated={fileDiff.truncated}
                      totalLines={fileDiff.totalLines}
                    />
                  )
                )}
              </div>
            ) : (
              <div className="space-y-3">
                <div className="flex items-center gap-2 rounded-xl border border-slate-800 bg-slate-900/60 px-3 py-2 text-xs text-slate-300">
                  <GitBranch className="h-4 w-4 text-sky-400" />
                  <span className="font-mono">{diffSummary.branch || 'HEAD'}</span>
                  <span className="text-slate-500">·</span>
                  <span>{diffSummary.files.length} 个变更文件</span>
                </div>

                {diffSummary.files.length === 0 ? (
                  <div className="rounded-2xl border border-slate-800 bg-slate-900/40 p-6 text-center text-xs text-slate-500">
                    工作区干净，暂无未提交变更。
                  </div>
                ) : (
                  <div className="space-y-1.5">
                    {diffSummary.files.map((f) => {
                      const badge = STATUS_BADGE[f.status];
                      return (
                        <button
                          key={f.path}
                          type="button"
                          onClick={() => void openFileDiff(f.path)}
                          className="flex min-h-[44px] w-full items-center justify-between gap-2 rounded-xl border border-slate-800/80 bg-slate-900/50 px-3 py-2 text-left text-xs hover:border-sky-500/40 hover:bg-slate-900"
                        >
                          <div className="flex min-w-0 items-center gap-2">
                            <span
                              className={`flex h-5 w-5 shrink-0 items-center justify-center rounded font-mono text-[11px] font-bold ${badge.cls}`}
                            >
                              {badge.label}
                            </span>
                            <span className="truncate font-mono text-slate-200">{f.path}</span>
                          </div>
                          <div className="flex shrink-0 items-center gap-1.5 font-mono text-[11px]">
                            {f.isBinary ? (
                              <span className="text-slate-500">binary</span>
                            ) : (
                              <>
                                {f.additions > 0 && (
                                  <span className="text-emerald-400">+{f.additions}</span>
                                )}
                                {f.deletions > 0 && (
                                  <span className="text-rose-400">-{f.deletions}</span>
                                )}
                              </>
                            )}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            )
          ) : inspectorTab === 'files' ? (
            selectedProjectFile ? (
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedProjectFile(null);
                      setTreeError(null);
                    }}
                    className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-slate-800 bg-slate-900 px-3 text-xs text-slate-200 hover:bg-slate-800"
                  >
                    <ArrowLeft className="h-3.5 w-3.5" />
                    返回目录树
                  </button>
                  <span className="text-[11px] text-slate-500">
                    {selectedProjectFile.size < 1024
                      ? `${selectedProjectFile.size} B`
                      : `${Math.round(selectedProjectFile.size / 1024)} KB`}
                  </span>
                </div>
                <div className="truncate font-mono text-xs font-medium text-sky-300">
                  {selectedProjectFile.relativePath}
                </div>
                {/\.(md|mdx|markdown)$/i.test(selectedProjectFile.relativePath) ? (
                  <div className="rounded-xl border border-slate-800 bg-slate-900/50 p-3">
                    <MarkdownRenderer content={selectedProjectFile.content} />
                  </div>
                ) : (
                  <pre className="overflow-x-auto rounded-xl border border-slate-800 bg-slate-950 p-3 font-mono text-xs text-slate-200">
                    {selectedProjectFile.content}
                  </pre>
                )}
              </div>
            ) : (
              <div className="space-y-3">
                {treeRoots.length > 1 && (
                  <div className="flex flex-wrap gap-1.5">
                    {treeRoots.map((root) => (
                      <button
                        key={root.index}
                        type="button"
                        onClick={() => {
                          setTreeRootIndex(root.index);
                          setExpandedTreeDirs({});
                          setTreeEntriesByDir({});
                          setSelectedProjectFile(null);
                        }}
                        className={`rounded-lg px-2.5 py-1 text-[11px] font-medium transition-colors ${
                          treeRootIndex === root.index
                            ? 'bg-sky-500 text-slate-950'
                            : 'border border-slate-800 bg-slate-900 text-slate-300 hover:bg-slate-800'
                        }`}
                      >
                        {root.index === 0 ? `主目录: ${root.label}` : `附加: ${root.label}`}
                      </button>
                    ))}
                  </div>
                )}

                {treeRoots[treeRootIndex] && (
                  <div className="truncate rounded-xl border border-slate-800/80 bg-slate-900/50 px-3 py-1.5 font-mono text-[11px] text-slate-400">
                    {treeRoots[treeRootIndex]!.path}
                  </div>
                )}

                {treeError && (
                  <div className="rounded-xl border border-rose-500/40 bg-rose-950/30 p-3 text-xs text-rose-300">
                    {treeError}
                  </div>
                )}

                {treeLoading && !treeEntriesByDir[''] ? (
                  <div className="flex items-center justify-center py-12 text-xs text-slate-400">
                    <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                    加载项目目录树中...
                  </div>
                ) : (treeEntriesByDir[''] ?? []).length === 0 ? (
                  <div className="rounded-2xl border border-slate-800 bg-slate-900/40 p-6 text-center text-xs text-slate-500">
                    当前目录为空。
                  </div>
                ) : (
                  <ProjectDirTree
                    entriesByDir={treeEntriesByDir}
                    expandedDirs={expandedTreeDirs}
                    loadingDirs={loadingTreeDirs}
                    relativePath=""
                    onToggleDir={(rel) => void toggleProjectDir(rel)}
                    onSelectFile={(entry) => void openProjectFile(entry)}
                  />
                )}
              </div>
            )
          ) : selectedArtifact ? (
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => setSelectedArtifact(null)}
                  className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-slate-800 bg-slate-900 px-3 text-xs text-slate-200 hover:bg-slate-800"
                >
                  <ArrowLeft className="h-3.5 w-3.5" />
                  返回目录
                </button>
                {selectedArtifact.encoding === 'base64' &&
                  selectedArtifact.mimeType.startsWith('image/') && (
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => setImageZoom((z) => Math.max(0.5, z - 0.25))}
                        className="flex h-9 w-9 items-center justify-center rounded-lg border border-slate-800 bg-slate-900 text-slate-200"
                      >
                        <ZoomOut className="h-4 w-4" />
                      </button>
                      <span className="w-12 text-center font-mono text-xs text-slate-400">
                        {Math.round(imageZoom * 100)}%
                      </span>
                      <button
                        type="button"
                        onClick={() => setImageZoom((z) => Math.min(3, z + 0.25))}
                        className="flex h-9 w-9 items-center justify-center rounded-lg border border-slate-800 bg-slate-900 text-slate-200"
                      >
                        <ZoomIn className="h-4 w-4" />
                      </button>
                    </div>
                  )}
              </div>

              <div className="truncate font-mono text-xs font-medium text-sky-300">
                {selectedArtifact.relativePath}
              </div>

              {selectedArtifact.mimeType === 'text/markdown' ? (
                <div className="rounded-xl border border-slate-800 bg-slate-900/50 p-3">
                  <MarkdownRenderer content={selectedArtifact.content} />
                </div>
              ) : selectedArtifact.mimeType.startsWith('image/') ? (
                <div className="overflow-auto rounded-xl border border-slate-800 bg-slate-900/60 p-3 text-center">
                  {selectedArtifact.encoding === 'base64' ? (
                    <img
                      src={`data:${selectedArtifact.mimeType};base64,${selectedArtifact.content}`}
                      alt={selectedArtifact.relativePath}
                      style={{ transform: `scale(${imageZoom})`, transformOrigin: 'top center' }}
                      className="mx-auto max-w-full rounded transition-transform"
                    />
                  ) : (
                    <img
                      src={`/api/sessions/${encodeURIComponent(activeSessionId)}/artifacts/content?path=${encodeURIComponent(selectedArtifact.relativePath)}&raw=1`}
                      alt={selectedArtifact.relativePath}
                      style={{ transform: `scale(${imageZoom})`, transformOrigin: 'top center' }}
                      className="mx-auto max-w-full rounded transition-transform"
                    />
                  )}
                </div>
              ) : selectedArtifact.encoding === 'utf-8' ? (
                <pre className="overflow-x-auto rounded-xl border border-slate-800 bg-slate-950 p-3 font-mono text-xs text-slate-200">
                  {selectedArtifact.content}
                </pre>
              ) : (
                <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-4 text-xs text-slate-400">
                  二进制产物 ({selectedArtifact.mimeType}, {selectedArtifact.size} bytes)
                </div>
              )}
            </div>
          ) : artifactsLoading ? (
            <div className="flex items-center justify-center py-12 text-xs text-slate-400">
              <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              读取 Artifacts 中...
            </div>
          ) : artifactError ? (
            <div className="rounded-xl border border-rose-500/40 bg-rose-950/30 p-3 text-xs text-rose-300">
              {artifactError}
            </div>
          ) : !artifactsExists || artifactEntries.length === 0 ? (
            <div className="rounded-2xl border border-slate-800 bg-slate-900/40 p-6 text-center text-xs text-slate-500">
              当前会话目录（brain/{activeSessionId.slice(0, 8)}...）暂无产物文件。
            </div>
          ) : (
            <ArtifactTree entries={artifactEntries} onSelect={(e) => void openArtifact(e)} />
          )}
        </div>
      </section>
    </div>
  );
}
