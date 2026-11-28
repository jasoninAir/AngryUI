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
  Cpu,
  ChevronDown,
  ChevronRight,
  FileCode2,
  FileDiff,
  FileText,
  Folder,
  FolderTree,
  GitBranch,
  Image as ImageIcon,
  ListTree,
  Loader2,
  Package,
  Pin,
  PinOff,
  RefreshCw,
  Sparkles,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { useT } from '../../i18n';
import { useAutoHideScrollbar } from '../../lib/useAutoHideScrollbar';
import { useMediaQuery } from '../../lib/useMediaQuery';
import { useModalDialog } from '../../lib/useModalDialog';
import { useResizableWidth } from '../../lib/useResizableWidth';
import { api } from '../../services/api';
import { useAppStore, type InspectorTab } from '../../stores/appStore';
import { SafeImage } from '../common/SafeImage';
import { MarkdownRenderer } from '../markdown/MarkdownRenderer';
import { ScrollablePre } from '../markdown/ScrollablePre';
import { OutlinePanel } from '../outline/OutlinePanel';
import { SkillsPanel } from '../skills/SkillsPanel';
import { WorkerPanel } from './WorkerPanel';
import { UnifiedDiffViewer } from './UnifiedDiffViewer';

const STATUS_BADGE: Record<DiffFileSummary['status'], { label: string; cls: string }> = {
  modified: { label: 'M', cls: 'bg-warning/20 text-warning' },
  added: { label: 'A', cls: 'bg-success/20 text-success' },
  untracked: { label: 'U', cls: 'bg-success/20 text-success' },
  deleted: { label: 'D', cls: 'bg-danger/20 text-danger' },
  renamed: { label: 'R', cls: 'bg-accent/20 text-accent' },
  copied: { label: 'C', cls: 'bg-accent/20 text-accent' },
};

function ArtifactTree({
  entries,
  onSelect,
}: {
  entries: ArtifactEntry[];
  onSelect: (entry: ArtifactEntry) => void;
}) {
  const t = useT();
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
                className="flex min-h-[40px] w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-footnote font-medium text-ink hover:bg-veil"
              >
                {isClosed ? (
                  <ChevronRight className="h-3.5 w-3.5 shrink-0 text-ink-3" />
                ) : (
                  <ChevronDown className="h-3.5 w-3.5 shrink-0 text-ink-3" />
                )}
                <Folder className="h-4 w-4 shrink-0 text-warning/80" />
                <span className="truncate">{entry.name}</span>
              </button>
              {!isClosed && entry.children && entry.children.length > 0 && (
                <div className="ml-4 border-l border-line pl-2">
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
            className="flex min-h-[44px] w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-footnote text-ink hover:bg-veil"
          >
            <div className="flex min-w-0 items-center gap-2">
              {isImage ? (
                <ImageIcon className="h-4 w-4 shrink-0 text-accent" />
              ) : isMd ? (
                <FileText className="h-4 w-4 shrink-0 text-success" />
              ) : (
                <FileCode2 className="h-4 w-4 shrink-0 text-ink-2" />
              )}
              <span className="truncate font-mono">{entry.name}</span>
            </div>
            {entry.size !== undefined && (
              <span className="shrink-0 text-[0.625rem] text-ink-3">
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
  const t = useT();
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
                className="flex min-h-[38px] w-full items-center gap-2 rounded-lg px-2 py-1 text-left text-xs font-medium text-ink hover:bg-veil"
              >
                {isLoading ? (
                  <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-accent" />
                ) : isOpen ? (
                  <ChevronDown className="h-3.5 w-3.5 shrink-0 text-ink-3" />
                ) : (
                  <ChevronRight className="h-3.5 w-3.5 shrink-0 text-ink-3" />
                )}
                <Folder className="h-4 w-4 shrink-0 text-warning/80" />
                <span className="truncate font-mono">{entry.name}</span>
              </button>
              {isOpen && (
                <div className="ml-4 border-l border-line pl-2">
                  {entriesByDir[entry.relativePath] &&
                  entriesByDir[entry.relativePath]!.length === 0 ? (
                    <div className="px-2 py-1 text-[0.6875rem] text-ink-3">{t('inspector.emptySubDir')}</div>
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
            className="flex min-h-[40px] w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs text-ink hover:bg-veil"
          >
            <div className="flex min-w-0 items-center gap-2">
              {isMd ? (
                <FileText className="h-4 w-4 shrink-0 text-success" />
              ) : (
                <FileCode2 className="h-4 w-4 shrink-0 text-ink-2" />
              )}
              <span className="truncate font-mono">{entry.name}</span>
            </div>
            {entry.size !== undefined && (
              <span className="shrink-0 text-[0.625rem] text-ink-3">
                {entry.size < 1024 ? `${entry.size}B` : `${Math.round(entry.size / 1024)}KB`}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}

/**
 * The title row of a panel that owns its data.
 *
 * Every panel that can go stale refreshes itself from here, so the drawer
 * header never repeats the same action on screen.
 */
function PanelHeader({ title, onRefresh }: { title: string; onRefresh: () => void }) {
  const t = useT();
  return (
    <div className="mb-2 flex items-center justify-between gap-2 px-1">
      <span className="text-xs font-medium text-ink">{title}</span>
      <button
        type="button"
        onClick={onRefresh}
        className="flex h-7 w-7 items-center justify-center rounded-lg text-ink-3 transition-colors hover:bg-veil hover:text-ink"
        aria-label={t('common.refresh')}
        data-tip={t('common.refresh')}
      >
        <RefreshCw className="h-3.5 w-3.5" />
      </button>
    </div>
  );
}

export function InspectorDrawer() {
  const t = useT();
  const inspectorOpen = useAppStore((s) => s.inspectorOpen);
  const inspectorTab = useAppStore((s) => s.inspectorTab);
  const setInspectorOpen = useAppStore((s) => s.setInspectorOpen);
  const inspectorPinned = useAppStore((s) => s.inspectorPinned);
  const bodyScroll = useAutoHideScrollbar<HTMLDivElement>();
  const setInspectorPinned = useAppStore((s) => s.setInspectorPinned);
  const isWide = useMediaQuery('(min-width: 1024px)');
  const inspectorDialogRef = useModalDialog<HTMLDialogElement>(inspectorOpen);
  // A pinned drawer stays docked across refreshes (`inspectorPinned` is
  // persisted, `inspectorOpen` is not). So "visible" means open, or
  // pinned-and-docked: the top bar only hides its button in that same case,
  // which keeps the two in lockstep.
  const drawerVisible = inspectorOpen || (inspectorPinned && isWide);
  const inspectorResize = useResizableWidth({
    storageKey: 'agy_acp_inspector_width',
    initial: 560,
    min: 320,
    max: 960,
    direction: -1,
  });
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
        setTreeError(err instanceof Error ? err.message : t('inspector.errTree'));
      })
      .finally(() => setTreeLoading(false));
  };

  useEffect(() => {
    if (!drawerVisible || !activeSessionId) return;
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
          setArtifactError(err instanceof Error ? err.message : t('inspector.errArtifacts'));
        })
        .finally(() => setArtifactsLoading(false));
    } else if (inspectorTab === 'files') {
      loadRootTree(activeSessionId, treeRootIndex);
    }
  }, [drawerVisible, inspectorTab, activeSessionId, treeRootIndex, refreshDiffSummary]);

  if (!drawerVisible || !activeSessionId) return null;

  const openFileDiff = async (filePath: string) => {
    setSelectedFile(filePath);
    setDiffLoading(true);
    setDiffError(null);
    try {
      const res = await api.fetchSessionFileDiff(activeSessionId, filePath);
      setFileDiff(res);
    } catch (err) {
      setDiffError(err instanceof Error ? err.message : t('inspector.errDiff'));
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
      setArtifactError(err instanceof Error ? err.message : t('inspector.errArtifact'));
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
        setTreeError(err instanceof Error ? err.message : t('inspector.errSubDir'));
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
      setTreeError(err instanceof Error ? err.message : t('inspector.errFile'));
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
          setArtifactError(err instanceof Error ? err.message : t('inspector.errArtifacts'));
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

  const TABS = [
    { id: 'outline', label: t('inspector.outline'), Icon: ListTree },
    { id: 'skills', label: t('skills.title'), Icon: Sparkles },
    { id: 'artifacts', label: t('inspector.artifacts'), Icon: Package },
    { id: 'files', label: t('inspector.files'), Icon: FolderTree },
    { id: 'changes', label: t('inspector.changes'), Icon: FileDiff },
    { id: 'worker', label: t('worker.tab'), Icon: Cpu },
  ] as const;


  /**
   * Switching tabs cross-fades instead of snapping. The View Transition API
   * is Chromium-only for now, so it stays an enhancement.
   */
  const switchTab = (tab: InspectorTab) => {
    const apply = () => setInspectorOpen(true, tab);
    const reduced =
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (document.startViewTransition && !reduced) {
      // A second change cancels the first transition; the API reports that
      // as a rejected promise, which is expected — swallow it.
      const transition = document.startViewTransition(apply);
      transition.finished.catch(() => {});
    } else {
      apply();
    }
  };

  /** Arrow keys move between the tabs; the selection follows the focus. */
  const handleTabKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const index = TABS.findIndex((tab) => tab.id === inspectorTab);
    if (index < 0) return;
    let next = -1;
    if (event.key === 'ArrowRight') next = (index + 1) % TABS.length;
    else if (event.key === 'ArrowLeft') next = (index - 1 + TABS.length) % TABS.length;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = TABS.length - 1;
    else return;
    event.preventDefault();
    const target = TABS[next]!;
    switchTab(target.id);
    document.getElementById(`inspector-tab-${target.id}`)?.focus();
  };

  const panel = (
    <section className="safe-top safe-bottom glass-frame glass-edge relative z-10 flex h-full w-full flex-col shadow-2xl">
        {/* Header: icon tabs (outline first) and a single close button.
            The dock toggle lives in the panel footer, so the header has one
            obvious way out.

            Nothing here is a plate of its own: no rule under it and no fill
            behind the tabs, so they read as floating on the drawer surface. */}
        <div className="flex items-center justify-between gap-2 px-3 py-2">
          <div
            role="tablist"
            aria-label={t('inspector.tabsLabel')}
            onKeyDown={handleTabKeyDown}
            className="flex items-center gap-1 rounded-xl p-1"
          >
            {TABS.map(({ id, label, Icon }) => (
              <button
                key={id}
                id={`inspector-tab-${id}`}
                type="button"
                role="tab"
                aria-selected={inspectorTab === id}
                tabIndex={inspectorTab === id ? 0 : -1}
                onClick={() => switchTab(id)}
                onFocus={() => switchTab(id)}
                aria-label={label}
                data-tip={label}
                className={`touch-44 flex h-9 w-9 items-center justify-center rounded-lg transition-colors ${
                  inspectorTab === id
                    ? 'bg-accent text-on-accent'
                    : 'text-ink-2 hover:bg-veil hover:text-ink'
                }`}
              >
                <Icon className="h-4 w-4" />
              </button>
            ))}
          </div>

          <div className="flex items-center gap-1">
            {/*
              One button for the whole header. Docking is what it does on a
              wide screen, and the close of a docked drawer comes from
              unpinning it. On a narrow screen the drawer is a sheet that
              cannot be docked, so the same button closes it.
            */}
            <button
              type="button"
              onClick={() => {
                if (!isWide) {
                  setInspectorOpen(false);
                  return;
                }
                if (inspectorPinned) {
                  setInspectorPinned(false);
                  setInspectorOpen(false);
                  return;
                }
                setInspectorPinned(true);
              }}
              className={`touch-44 flex h-10 w-10 items-center justify-center rounded-xl transition-colors ${
                inspectorPinned && isWide
                  ? 'bg-accent-soft text-accent'
                  : 'text-ink-2 hover:bg-veil hover:text-ink'
              }`}
              aria-label={
                !isWide
                  ? t('inspector.close')
                  : inspectorPinned
                    ? t('inspector.unpinClose')
                    : t('inspector.pin')
              }
              data-tip={
                !isWide
                  ? t('inspector.close')
                  : inspectorPinned
                    ? t('inspector.unpinClose')
                    : t('inspector.pin')
              }
            >
              {!isWide ? (
                <X className="h-5 w-5" />
              ) : inspectorPinned ? (
                <PinOff className="h-4 w-4" />
              ) : (
                <Pin className="h-4 w-4" />
              )}
            </button>
          </div>
        </div>

        {/* Body */}
        <div
          role="tabpanel"
          aria-labelledby={`inspector-tab-${inspectorTab}`}
          className="flex-1 overflow-y-auto p-3"
          data-autohide-scrollbar=""
          ref={bodyScroll.ref}
          onScroll={bodyScroll.onScroll}
        >
          {(inspectorTab === 'changes' ||
            inspectorTab === 'artifacts' ||
            inspectorTab === 'files') && (
            <PanelHeader
              title={t(
                inspectorTab === 'changes'
                  ? 'inspector.changes'
                  : inspectorTab === 'artifacts'
                    ? 'inspector.artifacts'
                    : 'inspector.files',
              )}
              onRefresh={handleRefresh}
            />
          )}
          {inspectorTab === 'outline' ? (
            <OutlinePanel />
          ) : inspectorTab === 'skills' ? (
            <SkillsPanel />
          ) : inspectorTab === 'worker' ? (
            <WorkerPanel />
          ) : inspectorTab === 'changes' ? (
            !diffSummary ? (
              <div className="flex items-center justify-center py-12 text-xs text-ink-2">
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                {t('inspector.detecting')}
              </div>
            ) : !diffSummary.isGitRepo ? (
              <div className="rounded-xl border border-line bg-surface/50 p-6 text-center text-xs text-ink-2">
                {t('inspector.notGit')}
              </div>
            ) : selectedFile ? (
              <div className="space-y-3">
                <button
                  type="button"
                  onClick={() => {
                    setSelectedFile(null);
                    setFileDiff(null);
                  }}
                  className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-line bg-surface px-3 text-xs text-ink hover:bg-veil"
                >
                  <ArrowLeft className="h-3.5 w-3.5" />
                  {t('inspector.backToList')}
                </button>
                <div className="truncate font-mono text-xs font-medium text-accent">
                  {selectedFile}
                </div>
                {diffLoading ? (
                  <div className="flex items-center gap-2 py-8 text-xs text-ink-2">
                    <Loader2 className="h-4 w-4 animate-spin" />
                    {t('inspector.loadingDiff')}
                  </div>
                ) : diffError ? (
                  <div className="rounded-xl border border-danger/40 bg-danger/30 p-3 text-xs text-danger">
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
                <div className="flex items-center gap-2 rounded-xl border border-line bg-surface/60 px-3 py-2 text-xs text-ink-2">
                  <GitBranch className="h-4 w-4 text-accent" />
                  <span className="font-mono">{diffSummary.branch || 'HEAD'}</span>
                  <span className="text-ink-3">·</span>
                  <span>{t('inspector.changedFiles', { count: diffSummary.files.length })}</span>
                </div>

                {diffSummary.files.length === 0 ? (
                  <div className="rounded-xl border border-line bg-surface/40 p-6 text-center text-xs text-ink-3">
                    {t('inspector.clean')}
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
                          className="flex min-h-[44px] w-full items-center justify-between gap-2 rounded-xl border border-line bg-surface/50 px-3 py-2 text-left text-footnote hover:border-accent/40 hover:bg-surface"
                        >
                          <div className="flex min-w-0 items-center gap-2">
                            <span
                              className={`flex h-5 w-5 shrink-0 items-center justify-center rounded font-mono text-[0.6875rem] font-bold ${badge.cls}`}
                            >
                              {badge.label}
                            </span>
                            <span className="truncate font-mono text-ink">{f.path}</span>
                          </div>
                          <div className="flex shrink-0 items-center gap-1.5 font-mono text-[0.6875rem]">
                            {f.isBinary ? (
                              <span className="text-ink-3">binary</span>
                            ) : (
                              <>
                                {f.additions > 0 && (
                                  <span className="text-success">+{f.additions}</span>
                                )}
                                {f.deletions > 0 && (
                                  <span className="text-danger">-{f.deletions}</span>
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
                    className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-line bg-surface px-3 text-xs text-ink hover:bg-veil"
                  >
                    <ArrowLeft className="h-3.5 w-3.5" />
                    {t('inspector.backToTree')}
                  </button>
                  <span className="text-[0.6875rem] text-ink-3">
                    {selectedProjectFile.size < 1024
                      ? `${selectedProjectFile.size} B`
                      : `${Math.round(selectedProjectFile.size / 1024)} KB`}
                  </span>
                </div>
                <div className="truncate font-mono text-xs font-medium text-accent">
                  {selectedProjectFile.relativePath}
                </div>
                {/\.(md|mdx|markdown)$/i.test(selectedProjectFile.relativePath) ? (
                  <div className="rounded-xl border border-line bg-surface/50 p-3">
                    <MarkdownRenderer content={selectedProjectFile.content} />
                  </div>
                ) : (
                  <ScrollablePre
                    label={t('md.codeBlockRegion', { lang: 'text' })}
                    className="overflow-x-auto rounded-xl border border-line bg-canvas p-3 font-mono text-xs text-ink"
                  >
                    {selectedProjectFile.content}
                  </ScrollablePre>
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
                        className={`rounded-lg px-2.5 py-1 text-[0.6875rem] font-medium transition-colors ${
                          treeRootIndex === root.index
                            ? 'bg-accent text-on-accent'
                            : 'border border-line bg-surface text-ink-2 hover:bg-veil'
                        }`}
                      >
                        {root.index === 0 ? t('inspector.mainDir', { label: root.label }) : t('inspector.extraDir', { label: root.label })}
                      </button>
                    ))}
                  </div>
                )}

                {treeRoots[treeRootIndex] && (
                  <div className="truncate rounded-xl border border-line bg-surface/50 px-3 py-1.5 font-mono text-[0.6875rem] text-ink-2">
                    {treeRoots[treeRootIndex]!.path}
                  </div>
                )}

                {treeError && (
                  <div className="rounded-xl border border-danger/40 bg-danger/30 p-3 text-xs text-danger">
                    {treeError}
                  </div>
                )}

                {treeLoading && !treeEntriesByDir[''] ? (
                  <div className="flex items-center justify-center py-12 text-xs text-ink-2">
                    <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                    {t('inspector.loadingTree')}
                  </div>
                ) : (treeEntriesByDir[''] ?? []).length === 0 ? (
                  <div className="rounded-xl border border-line bg-surface/40 p-6 text-center text-xs text-ink-3">
                    {t('inspector.emptyDir')}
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
                  className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-line bg-surface px-3 text-xs text-ink hover:bg-veil"
                >
                  <ArrowLeft className="h-3.5 w-3.5" />
                  {t('inspector.backToDir')}
                </button>
                {selectedArtifact.encoding === 'base64' &&
                  selectedArtifact.mimeType.startsWith('image/') && (
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => setImageZoom((z) => Math.max(0.5, z - 0.25))}
                        className="flex h-9 w-9 items-center justify-center rounded-lg border border-line bg-surface text-ink"
                      >
                        <ZoomOut className="h-4 w-4" />
                      </button>
                      <span className="w-12 text-center font-mono text-xs text-ink-2">
                        {Math.round(imageZoom * 100)}%
                      </span>
                      <button
                        type="button"
                        onClick={() => setImageZoom((z) => Math.min(3, z + 0.25))}
                        className="flex h-9 w-9 items-center justify-center rounded-lg border border-line bg-surface text-ink"
                      >
                        <ZoomIn className="h-4 w-4" />
                      </button>
                    </div>
                  )}
              </div>

              <div className="truncate font-mono text-xs font-medium text-accent">
                {selectedArtifact.relativePath}
              </div>

              {selectedArtifact.mimeType === 'text/markdown' ? (
                <div className="rounded-xl border border-line bg-surface/50 p-3">
                  <MarkdownRenderer content={selectedArtifact.content} />
                </div>
              ) : selectedArtifact.mimeType.startsWith('image/') ? (
                <div className="overflow-auto rounded-xl border border-line bg-surface/60 p-3 text-center">
                  {selectedArtifact.encoding === 'base64' ? (
                    <SafeImage
                      src={`data:${selectedArtifact.mimeType};base64,${selectedArtifact.content}`}
                      alt={selectedArtifact.relativePath}
                      lazy
                      style={{ transform: `scale(${imageZoom})`, transformOrigin: 'top center' }}
                      className="mx-auto max-w-full rounded transition-transform"
                    />
                  ) : (
                    <SafeImage
                      src={`/api/sessions/${encodeURIComponent(activeSessionId)}/artifacts/content?path=${encodeURIComponent(selectedArtifact.relativePath)}&raw=1`}
                      alt={selectedArtifact.relativePath}
                      lazy
                      style={{ transform: `scale(${imageZoom})`, transformOrigin: 'top center' }}
                      className="mx-auto max-w-full rounded transition-transform"
                    />
                  )}
                </div>
              ) : selectedArtifact.encoding === 'utf-8' ? (
                <ScrollablePre
                  label={t('md.codeBlockRegion', { lang: 'text' })}
                  className="overflow-x-auto rounded-xl border border-line bg-canvas p-3 font-mono text-xs text-ink"
                >
                  {selectedArtifact.content}
                </ScrollablePre>
              ) : (
                <div className="rounded-xl border border-line bg-surface/60 p-4 text-xs text-ink-2">
                  {t('inspector.binaryArtifact', {
                    mime: selectedArtifact.mimeType,
                    size: selectedArtifact.size,
                  })}
                </div>
              )}
            </div>
          ) : artifactsLoading ? (
            <div className="flex items-center justify-center py-12 text-xs text-ink-2">
              <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              {t('inspector.loadingArtifacts')}
            </div>
          ) : artifactError ? (
            <div className="rounded-xl border border-danger/40 bg-danger/30 p-3 text-xs text-danger">
              {artifactError}
            </div>
          ) : !artifactsExists || artifactEntries.length === 0 ? (
            <div className="rounded-xl border border-line bg-surface/40 p-6 text-center text-xs text-ink-3">
              {t('inspector.noArtifacts', { id: activeSessionId.slice(0, 8) })}
            </div>
          ) : (
            <ArtifactTree entries={artifactEntries} onSelect={(e) => void openArtifact(e)} />
          )}
        </div>

    </section>
  );

  if (inspectorPinned && isWide) {
    return (
      <div
        className="relative hidden h-full shrink-0 lg:flex"
        style={{ width: inspectorResize.width }}
      >
        {panel}
        <div
          {...inspectorResize.handleProps}
          role="separator"
          aria-orientation="vertical"
          aria-label={t('common.resize')}
          data-tip={t('common.resize')}
          className="absolute top-0 left-0 z-20 h-full w-1.5 cursor-col-resize touch-none transition-colors hover:bg-accent/40"
        />
      </div>
    );
  }

  return (
    <dialog
      ref={inspectorDialogRef}
      onCancel={(e) => {
        e.preventDefault();
        setInspectorOpen(false);
      }}
      onClick={(e) => {
        if (e.target === inspectorDialogRef.current) setInspectorOpen(false);
      }}
      className="canvas-backdrop fixed inset-0 m-0 h-full max-h-none w-full max-w-none bg-transparent p-0"
    >
      <div className="relative ml-auto h-full w-full max-w-2xl overflow-hidden rounded-l-2xl">
        {panel}
      </div>
    </dialog>
  );
}
