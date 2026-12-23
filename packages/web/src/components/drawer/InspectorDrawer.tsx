import { useEffect, useRef, useState } from 'react';
import {
  isBinaryPreviewMime,
  type ArtifactContentResponse,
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
  Cpu,
  FileCode2,
  FileDiff,
  FileText,
  FileType,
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
import { countUnseenChanges } from '../../lib/diffSeen';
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
import { resolveAgainstRoots } from '../../lib/localFileLinks';
import { BinaryFilePreview } from './BinaryFilePreview';
import { FileViewer } from './FileViewer';
import { LineAnchoredCode } from './LineAnchoredCode';
import { UnifiedDiffViewer } from './UnifiedDiffViewer';
import { WorkerPanel } from './WorkerPanel';

const STATUS_BADGE: Record<DiffFileSummary['status'], { label: string; cls: string }> = {
  modified: { label: 'M', cls: 'bg-warning-container text-on-warning-container' },
  added: { label: 'A', cls: 'bg-success-container text-on-success-container' },
  untracked: { label: 'U', cls: 'bg-success-container text-on-success-container' },
  deleted: { label: 'D', cls: 'bg-error-container text-on-error-container' },
  renamed: { label: 'R', cls: 'bg-primary-container text-on-primary-container' },
  copied: { label: 'C', cls: 'bg-primary-container text-on-primary-container' },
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
                className="m3-touch-y m3-state-surface flex min-h-[40px] w-full items-center gap-2 rounded-xl px-2.5 py-1.5 text-left text-body-medium font-medium text-on-surface"
              >
                {isClosed ? (
                  <ChevronRight className="h-4 w-4 shrink-0 text-on-surface-variant" />
                ) : (
                  <ChevronDown className="h-4 w-4 shrink-0 text-on-surface-variant" />
                )}
                <Folder className="h-4 w-4 shrink-0 text-warning" />
                <span className="truncate">{entry.name}</span>
              </button>
              {!isClosed && entry.children && entry.children.length > 0 && (
                <div className="ml-4 border-l border-outline-variant pl-2">
                  <ArtifactTree entries={entry.children} onSelect={onSelect} />
                </div>
              )}
            </div>
          );
        }

        const isImage = entry.mimeType?.startsWith('image/');
        const isMd = entry.mimeType === 'text/markdown';
        const isPdf = entry.mimeType === 'application/pdf';
        return (
          <button
            key={entry.relativePath}
            type="button"
            onClick={() => onSelect(entry)}
            className="m3-touch-y m3-state-surface flex min-h-[44px] w-full items-center justify-between gap-2 rounded-xl px-2.5 py-2 text-left text-body-medium text-on-surface"
          >
            <div className="flex min-w-0 items-center gap-2">
              {isImage ? (
                <ImageIcon className="h-4 w-4 shrink-0 text-primary" />
              ) : isMd ? (
                <FileText className="h-4 w-4 shrink-0 text-success" />
              ) : isPdf ? (
                <FileType className="h-4 w-4 shrink-0 text-error" />
              ) : (
                <FileCode2 className="h-4 w-4 shrink-0 text-on-surface-variant" />
              )}
              <span className="truncate font-mono">{entry.name}</span>
            </div>
            {entry.size !== undefined && (
              <span className="shrink-0 text-label-small text-on-surface-variant">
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
  selectedPath,
  onToggleDir,
  onSelectFile,
}: {
  entriesByDir: Record<string, WorkspaceTreeEntry[]>;
  expandedDirs: Record<string, boolean>;
  loadingDirs: Record<string, boolean>;
  relativePath: string;
  /** The entry the tree highlights, e.g. the one a chat message linked to. */
  selectedPath: string | null;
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
                className={`m3-touch-y m3-state-surface flex min-h-[40px] w-full items-center gap-2 rounded-xl px-2.5 py-1.5 text-left text-body-medium font-medium ${
                  selectedPath === entry.relativePath
                    ? 'bg-secondary-container text-on-secondary-container'
                    : 'text-on-surface'
                }`}
              >
                {isLoading ? (
                  <Loader2 className="h-4 w-4 shrink-0 animate-spin text-primary" />
                ) : isOpen ? (
                  <ChevronDown className="h-4 w-4 shrink-0 text-on-surface-variant" />
                ) : (
                  <ChevronRight className="h-4 w-4 shrink-0 text-on-surface-variant" />
                )}
                <Folder className="h-4 w-4 shrink-0 text-warning" />
                <span className="truncate font-mono">{entry.name}</span>
              </button>
              {isOpen && (
                <div className="ml-4 border-l border-outline-variant pl-2">
                  {entriesByDir[entry.relativePath] &&
                  entriesByDir[entry.relativePath]!.length === 0 ? (
                    <div className="px-2 py-1 text-body-small text-on-surface-variant">
                      {t('inspector.emptySubDir')}
                    </div>
                  ) : (
                    <ProjectDirTree
                      entriesByDir={entriesByDir}
                      expandedDirs={expandedDirs}
                      loadingDirs={loadingDirs}
                      relativePath={entry.relativePath}
                      selectedPath={selectedPath}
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
        const isImage = entry.mimeType?.startsWith('image/');
        const isPdf = entry.mimeType === 'application/pdf';
        return (
          <button
            key={entry.relativePath}
            type="button"
            onClick={() => onSelectFile(entry)}
            className={`m3-touch-y m3-state-surface flex min-h-[44px] w-full items-center justify-between gap-2 rounded-xl px-2.5 py-1.5 text-left text-body-medium ${
              selectedPath === entry.relativePath
                ? 'bg-secondary-container text-on-secondary-container'
                : 'text-on-surface'
            }`}
          >
            <div className="flex min-w-0 items-center gap-2">
              {isImage ? (
                <ImageIcon className="h-4 w-4 shrink-0 text-primary" />
              ) : isMd ? (
                <FileText className="h-4 w-4 shrink-0 text-success" />
              ) : isPdf ? (
                <FileType className="h-4 w-4 shrink-0 text-error" />
              ) : (
                <FileCode2 className="h-4 w-4 shrink-0 text-on-surface-variant" />
              )}
              <span className="truncate font-mono">{entry.name}</span>
            </div>
            {entry.size !== undefined && (
              <span className="shrink-0 text-label-small text-on-surface-variant">
                {entry.size < 1024 ? `${entry.size}B` : `${Math.round(entry.size / 1024)}KB`}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}

/** Title row of a panel that owns its own refresh action. */
function PanelHeader({ title, onRefresh }: { title: string; onRefresh: () => void }) {
  const t = useT();
  return (
    <div className="mb-3 flex items-center justify-between gap-2 px-1">
      <span className="text-title-small font-medium text-on-surface">{title}</span>
      <button
        type="button"
        onClick={onRefresh}
        className="m3-touch m3-state-surface flex h-8 w-8 items-center justify-center rounded-full text-on-surface-variant"
        aria-label={t('common.refresh')}
        data-tip={t('common.refresh')}
      >
        <RefreshCw className="h-4 w-4" />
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
  const setInspectorPinned = useAppStore((s) => s.setInspectorPinned);
  const isWide = useMediaQuery('(min-width: 1024px)');
  const inspectorDialogRef = useModalDialog<HTMLDialogElement>(inspectorOpen);
  const drawerVisible = inspectorOpen || (inspectorPinned && isWide);
  const inspectorResize = useResizableWidth({
    storageKey: 'agy_acp_inspector_width',
    initial: 560,
    min: 320,
    max: 960,
    direction: -1,
  });
  const activeSessionId = useAppStore((s) => s.activeSessionId);
  const pendingTreeTarget = useAppStore((s) => s.pendingTreeTarget);
  const clearPendingTreeTarget = useAppStore((s) => s.clearPendingTreeTarget);
  const diffSummary = useAppStore((s) => s.diffSummary);
  const refreshDiffSummary = useAppStore((s) => s.refreshDiffSummary);
  const acknowledgedDiffBySession = useAppStore((s) => s.acknowledgedDiffBySession);
  const acknowledgeDiffSummary = useAppStore((s) => s.acknowledgeDiffSummary);

  const [selectedFile, setSelectedFile] = useState<string | null>(null);
  /** A workspace file whose bytes are not text, previewed from the asset endpoint. */
  const [selectedBinaryFile, setSelectedBinaryFile] = useState<{
    relativePath: string;
    size: number;
    mimeType: string;
    /** Bumped on reload, so the bytes are fetched again despite the cache. */
    token: number;
  } | null>(null);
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
  /** The root whose listing is on screen; -1 while nothing is loaded. */
  const [loadedTreeRoot, setLoadedTreeRoot] = useState(-1);
  const [treeEntriesByDir, setTreeEntriesByDir] = useState<Record<string, WorkspaceTreeEntry[]>>(
    {},
  );
  const [expandedTreeDirs, setExpandedTreeDirs] = useState<Record<string, boolean>>({});
  const [loadingTreeDirs, setLoadingTreeDirs] = useState<Record<string, boolean>>({});
  const [treeLoading, setTreeLoading] = useState(false);
  const [treeError, setTreeError] = useState<string | null>(null);
  const [selectedProjectFile, setSelectedProjectFile] =
    useState<WorkspaceFilePreviewResponse | null>(null);
  /** The file the tree highlights, e.g. the one a chat message linked to. */
  const [selectedTreePath, setSelectedTreePath] = useState<string | null>(null);
  /** The line a linked file is opened at. */
  const [focusLine, setFocusLine] = useState<number | undefined>(undefined);
  /** A short note about a link that could not be followed. */
  const [treeHint, setTreeHint] = useState<string | null>(null);
  /** Guards the navigation so one link is not followed twice. */
  const navigatingRef = useRef(false);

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
    setLoadedTreeRoot(-1);
    setTreeEntriesByDir({});
    setExpandedTreeDirs({});
    setLoadingTreeDirs({});
    setTreeError(null);
    setSelectedProjectFile(null);
    setSelectedTreePath(null);
    setFocusLine(undefined);
    setTreeHint(null);
  }, [activeSessionId]);

  const loadRootTree = (sid: string, rootIdx: number) => {
    setTreeLoading(true);
    setTreeError(null);
    api
      .fetchSessionTree(sid, rootIdx, '')
      .then((res) => {
        setTreeRoots(res.roots);
        setTreeEntriesByDir({ '': res.entries });
        setLoadedTreeRoot(rootIdx);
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

  useEffect(() => {
    if (
      drawerVisible &&
      activeSessionId &&
      inspectorTab === 'changes' &&
      diffSummary?.isGitRepo &&
      diffSummary.files.length > 0
    ) {
      acknowledgeDiffSummary(activeSessionId);
    }
  }, [drawerVisible, activeSessionId, inspectorTab, diffSummary, acknowledgeDiffSummary]);

  // A file the chat linked to: open the tree on it, or say why that is not
  // possible instead of jumping somewhere else.
  useEffect(() => {
    if (!pendingTreeTarget || navigatingRef.current || !activeSessionId) return;
    const target = pendingTreeTarget;
    // The roots and the listing have to be known before a path can be
    // matched; without them every link would look like it is outside.
    if (treeRoots.length === 0 || loadedTreeRoot !== treeRootIndex) return;
    const roots = treeRoots.map((root) => ({ index: root.index, path: root.path }));
    const isAbsolute = target.path.startsWith('/') || /^[a-z]:[\\/]/i.test(target.path);
    const resolved = isAbsolute
      ? resolveAgainstRoots(target.path, roots)
      : { rootIndex: 0, relativePath: target.path };

    if (!resolved) {
      setTreeHint(t('inspector.linkOutsideProject'));
      clearPendingTreeTarget();
      return;
    }
    if (resolved.rootIndex !== treeRootIndex) {
      setTreeRootIndex(resolved.rootIndex);
      return;
    }

    navigatingRef.current = true;
    clearPendingTreeTarget();
    void expandToPath(activeSessionId, resolved.rootIndex, resolved.relativePath, target)
      .catch(() => setTreeHint(t('inspector.linkMissing')))
      .finally(() => {
        navigatingRef.current = false;
      });
  }, [
    pendingTreeTarget,
    treeRoots,
    treeRootIndex,
    loadedTreeRoot,
    treeEntriesByDir,
    activeSessionId,
    t,
    clearPendingTreeTarget,
  ]);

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

  /** Keeps the tree listing's file size in sync after an in-place edit. */
  const updateTreeFileSize = (relativePath: string, size: number) => {
    setTreeEntriesByDir((prev) => {
      const next: Record<string, WorkspaceTreeEntry[]> = {};
      for (const [dir, entries] of Object.entries(prev)) {
        next[dir] = entries.map((entry) =>
          entry.relativePath === relativePath ? { ...entry, size } : entry,
        );
      }
      return next;
    });
  };

  /** Keeps the artifact listing's file size in sync after an in-place edit. */
  const updateArtifactFileSize = (relativePath: string, size: number) => {
    const patch = (entries: ArtifactEntry[]): ArtifactEntry[] =>
      entries.map((entry) => {
        if (entry.relativePath === relativePath) return { ...entry, size };
        return entry.children ? { ...entry, children: patch(entry.children) } : entry;
      });
    setArtifactEntries(patch);
  };

  const openProjectFile = async (entry: WorkspaceTreeEntry) => {
    setTreeLoading(true);
    setTreeError(null);
    try {
      // A PDF or an image is not text: the text endpoint would reject it, so
      // the bytes are previewed from the asset endpoint instead.
      if (isBinaryPreviewMime(entry.mimeType)) {
        setSelectedProjectFile(null);
        setSelectedBinaryFile({
          relativePath: entry.relativePath,
          size: entry.size ?? 0,
          mimeType: entry.mimeType ?? 'application/octet-stream',
          token: 0,
        });
        return;
      }
      const preview = await api.fetchSessionFile(
        activeSessionId,
        treeRootIndex,
        entry.relativePath,
      );
      setSelectedBinaryFile(null);
      setSelectedProjectFile(preview);
    } catch (err) {
      setTreeError(err instanceof Error ? err.message : t('inspector.errFile'));
    } finally {
      setTreeLoading(false);
    }
  };

  /**
   * Walks the directory tree down to a file the chat linked to.
   *
   * Every ancestor is opened on the way, so the file shows up in the tree
   * instead of the drawer jumping to a preview of something the user never
   * navigated to.
   */
  const expandToPath = async (
    sid: string,
    rootIdx: number,
    relativePath: string,
    anchor: { startLine?: number },
  ) => {
    const segments = relativePath.split('/').filter(Boolean);
    if (segments.length === 0) return;
    const fileName = segments.pop()!;
    let currentDir = '';
    let parentEntries = treeEntriesByDir[''] ?? [];

    for (const segment of segments) {
      const dirPath = currentDir ? `${currentDir}/${segment}` : segment;
      setExpandedTreeDirs((prev) => ({ ...prev, [dirPath]: true }));
      try {
        const res = await api.fetchSessionTree(sid, rootIdx, dirPath);
        setTreeEntriesByDir((prev) => ({ ...prev, [dirPath]: res.entries }));
        parentEntries = res.entries;
      } catch (err) {
        setTreeError(err instanceof Error ? err.message : t('inspector.errSubDir'));
        return;
      }
      currentDir = dirPath;
    }

    const entry = parentEntries.find(
      (e) => e.name === fileName || e.relativePath === relativePath,
    );
    if (!entry) {
      setTreeHint(t('inspector.linkMissing'));
      return;
    }

    setSelectedTreePath(entry.relativePath);
    if (entry.kind === 'dir') {
      setExpandedTreeDirs((prev) => ({ ...prev, [entry.relativePath]: true }));
      try {
        const res = await api.fetchSessionTree(sid, rootIdx, entry.relativePath);
        setTreeEntriesByDir((prev) => ({ ...prev, [entry.relativePath]: res.entries }));
      } catch {
        // The directory stays selected even when its listing fails.
      }
      return;
    }

    setTreeLoading(true);
    try {
      const preview = await api.fetchSessionFile(sid, rootIdx, entry.relativePath);
      setSelectedProjectFile(preview);
      setFocusLine(anchor.startLine);
    } catch (err) {
      // A binary or oversized file cannot be previewed; the tree keeps the
      // selection so the user still sees where the link pointed.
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
    { id: 'skills', label: t('skills.tab'), Icon: Sparkles },
    { id: 'artifacts', label: t('inspector.artifacts'), Icon: Package },
    { id: 'files', label: t('inspector.files'), Icon: FolderTree },
    { id: 'changes', label: t('inspector.changes'), Icon: FileDiff },
    { id: 'worker', label: t('worker.tab'), Icon: Cpu },
  ] as const;

  const unseenChangedFileCount = countUnseenChanges(
    diffSummary,
    activeSessionId ? acknowledgedDiffBySession[activeSessionId] : undefined,
  );

  const switchTab = (tab: InspectorTab) => {
    const apply = () => setInspectorOpen(true, tab);
    const reduced =
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (document.startViewTransition && !reduced) {
      const transition = document.startViewTransition(apply);
      transition.finished.catch(() => {});
    } else {
      apply();
    }
  };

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
    <section className="safe-top safe-bottom relative z-10 flex h-full w-full flex-col bg-surface-container-low">
      {/* M3 Primary Tabs (icon + label) + Pin/Close action */}
      <div className="flex items-center gap-1 border-b border-outline-variant px-2">
        <div
          role="tablist"
          aria-label={t('inspector.tabsLabel')}
          onKeyDown={handleTabKeyDown}
          className="grid min-w-0 flex-1 grid-cols-6"
        >
          {TABS.map(({ id, label, Icon }) => {
            const selected = inspectorTab === id;
            return (
              <button
                key={id}
                id={`inspector-tab-${id}`}
                type="button"
                role="tab"
                aria-selected={selected}
                tabIndex={selected ? 0 : -1}
                onClick={() => switchTab(id)}
                aria-label={label}
                data-tip={label}
                className={`relative flex min-h-[52px] w-full flex-col items-center justify-center gap-0.5 rounded-lg px-1 transition-colors ${
                  selected
                    ? 'text-primary'
                    : 'm3-state-surface text-on-surface-variant hover:text-on-surface'
                }`}
              >
                <Icon className="h-[18px] w-[18px] shrink-0" />
                {id === 'changes' && unseenChangedFileCount > 0 && (
                  <span className="absolute top-1 right-1 min-w-[16px] rounded-full bg-primary-container px-1 text-center text-label-small leading-[15px] font-medium text-on-primary-container">
                    {unseenChangedFileCount}
                  </span>
                )}
                <span className="max-w-full truncate text-label-small">{label}</span>
                {selected && (
                  <span className="absolute bottom-0 left-1/2 h-[3px] w-6 -translate-x-1/2 rounded-t-full bg-primary" />
                )}
              </button>
            );
          })}
        </div>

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
          className={`m3-touch flex h-10 w-10 shrink-0 items-center justify-center rounded-full transition-colors ${
            inspectorPinned && isWide
              ? 'm3-state-tonal bg-secondary-container text-on-secondary-container'
              : 'm3-state-surface text-on-surface-variant'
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

      {/* Body */}
      <div
        role="tabpanel"
        aria-labelledby={`inspector-tab-${inspectorTab}`}
        className="flex-1 overflow-y-auto p-3.5"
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
            <div className="flex items-center justify-center py-12 text-body-small text-on-surface-variant">
              <Loader2 className="mr-2 h-4 w-4 animate-spin text-primary" />
              {t('inspector.detecting')}
            </div>
          ) : !diffSummary.isGitRepo ? (
            <div className="rounded-2xl bg-surface-container p-6 text-center text-body-small text-on-surface-variant">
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
                className="m3-touch-y m3-state-tonal inline-flex min-h-[34px] items-center gap-1.5 rounded-full bg-surface-container px-3.5 text-label-medium font-medium text-on-surface-variant transition-colors hover:text-on-surface"
              >
                <ArrowLeft className="h-4 w-4" />
                {t('inspector.backToList')}
              </button>
              <div className="truncate font-mono text-body-small font-medium text-primary">
                {selectedFile}
              </div>
              {diffLoading ? (
                <div className="flex items-center gap-2 py-8 text-body-small text-on-surface-variant">
                  <Loader2 className="h-4 w-4 animate-spin text-primary" />
                  {t('inspector.loadingDiff')}
                </div>
              ) : diffError ? (
                <div className="rounded-2xl bg-error-container p-3.5 text-body-small text-on-error-container">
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
              <div className="flex items-center gap-2 rounded-2xl bg-surface-container px-3.5 py-2.5 text-body-small text-on-surface-variant">
                <GitBranch className="h-4 w-4 text-primary" />
                <span className="font-mono font-medium text-on-surface">
                  {diffSummary.branch || 'HEAD'}
                </span>
                <span>·</span>
                <span>{t('inspector.changedFiles', { count: diffSummary.files.length })}</span>
              </div>

              {diffSummary.files.length === 0 ? (
                <div className="rounded-2xl bg-surface-container p-6 text-center text-body-small text-on-surface-variant">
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
                        className="m3-touch-y m3-state-surface flex min-h-[44px] w-full items-center justify-between gap-2 rounded-xl bg-surface-container px-3.5 py-2 text-left text-body-medium"
                      >
                        <div className="flex min-w-0 items-center gap-2.5">
                          <span
                            className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-md font-mono text-label-small font-semibold ${badge.cls}`}
                          >
                            {badge.label}
                          </span>
                          <span className="truncate font-mono text-on-surface">{f.path}</span>
                        </div>
                        <div className="flex shrink-0 items-center gap-1.5 font-mono text-label-small">
                          {f.isBinary ? (
                            <span className="text-on-surface-variant">binary</span>
                          ) : (
                            <>
                              {f.additions > 0 && (
                                <span className="text-success">+{f.additions}</span>
                              )}
                              {f.deletions > 0 && (
                                <span className="text-error">-{f.deletions}</span>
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
          selectedBinaryFile ? (
            <FileViewer
              key={`binary:${selectedBinaryFile.relativePath}:${selectedBinaryFile.token}`}
              relativePath={selectedBinaryFile.relativePath}
              size={selectedBinaryFile.size}
              editable={false}
              content=""
              binaryUrl={`${api.sessionAssetUrl(
                activeSessionId,
                selectedBinaryFile.relativePath,
                treeRootIndex,
              )}&t=${selectedBinaryFile.token}`}
              renderBinaryPreview={(url) => (
                <BinaryFilePreview
                  mimeType={selectedBinaryFile.mimeType}
                  url={url}
                  label={selectedBinaryFile.relativePath}
                />
              )}
              backLabel={t('inspector.backToTree')}
              onBack={() => {
                setSelectedBinaryFile(null);
                setFocusLine(undefined);
                setTreeError(null);
              }}
              onReload={async () => {
                setSelectedBinaryFile((prev) =>
                  prev ? { ...prev, token: prev.token + 1 } : prev,
                );
              }}
            />
          ) : selectedProjectFile ? (
            <FileViewer
              key={`file:${selectedProjectFile.relativePath}`}
              relativePath={selectedProjectFile.relativePath}
              size={selectedProjectFile.size}
              hash={selectedProjectFile.hash}
              editable
              content={selectedProjectFile.content}
              backLabel={t('inspector.backToTree')}
              renderPreview={(text) =>
                focusLine !== undefined ? (
                  // A link that names a line wants the line, not a rendering
                  // of the file: the lines are shown as they are.
                  <LineAnchoredCode
                    content={text}
                    focusLine={focusLine}
                    className="max-h-[70vh] rounded-2xl bg-code-bg py-3.5 text-code-ink"
                  />
                ) : /\.(md|mdx|markdown)$/i.test(selectedProjectFile.relativePath) ? (
                  <div className="rounded-2xl bg-surface-container p-4">
                    <MarkdownRenderer content={text} className="markdown-compact" />
                  </div>
                ) : (
                  <ScrollablePre
                    label={t('md.codeBlockRegion', { lang: 'text' })}
                    className="overflow-x-auto rounded-2xl bg-code-bg p-3.5 font-mono text-body-small text-code-ink"
                  >
                    {text}
                  </ScrollablePre>
                )
              }
              onBack={() => {
                setSelectedProjectFile(null);
                setFocusLine(undefined);
                setTreeError(null);
              }}
              onReload={async () => {
                const res = await api.fetchSessionFile(
                  activeSessionId,
                  treeRootIndex,
                  selectedProjectFile.relativePath,
                );
                setSelectedProjectFile(res);
              }}
              onSave={async (content, baseHash) => {
                const res = await api.saveSessionFile(
                  activeSessionId,
                  treeRootIndex,
                  selectedProjectFile.relativePath,
                  content,
                  baseHash,
                );
                setSelectedProjectFile((prev) =>
                  prev ? { ...prev, content, size: res.size, hash: res.hash } : prev,
                );
                updateTreeFileSize(selectedProjectFile.relativePath, res.size);
                void refreshDiffSummary(activeSessionId);
              }}
            />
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
                      className={`m3-touch-y rounded-full px-3 py-1 text-label-medium font-medium transition-colors ${
                        treeRootIndex === root.index
                          ? 'bg-secondary-container text-on-secondary-container'
                          : 'm3-state-surface bg-surface-container text-on-surface-variant'
                      }`}
                    >
                      {root.index === 0
                        ? t('inspector.mainDir', { label: root.label })
                        : t('inspector.extraDir', { label: root.label })}
                    </button>
                  ))}
                </div>
              )}

              {treeRoots[treeRootIndex] && (
                <div className="truncate rounded-xl bg-surface-container px-3 py-2 font-mono text-label-small text-on-surface-variant">
                  {treeRoots[treeRootIndex]!.path}
                </div>
              )}

              {treeError && (
                <div className="rounded-2xl bg-error-container p-3.5 text-body-small text-on-error-container">
                  {treeError}
                </div>
              )}

              {treeHint && (
                <div className="rounded-2xl bg-warning-container p-3.5 text-body-small text-on-warning-container">
                  {treeHint}
                </div>
              )}

              {treeLoading && !treeEntriesByDir[''] ? (
                <div className="flex items-center justify-center py-12 text-body-small text-on-surface-variant">
                  <Loader2 className="mr-2 h-4 w-4 animate-spin text-primary" />
                  {t('inspector.loadingTree')}
                </div>
              ) : (treeEntriesByDir[''] ?? []).length === 0 ? (
                <div className="rounded-2xl bg-surface-container p-6 text-center text-body-small text-on-surface-variant">
                  {t('inspector.emptyDir')}
                </div>
              ) : (
                <ProjectDirTree
                  entriesByDir={treeEntriesByDir}
                  expandedDirs={expandedTreeDirs}
                  loadingDirs={loadingTreeDirs}
                  relativePath=""
                  selectedPath={selectedTreePath}
                  onToggleDir={(rel) => void toggleProjectDir(rel)}
                  onSelectFile={(entry) => void openProjectFile(entry)}
                />
              )}
            </div>
          )
        ) : selectedArtifact ? (
          selectedArtifact.encoding === 'utf-8' &&
          !selectedArtifact.mimeType.startsWith('image/') ? (
            <FileViewer
              key={`artifact:${selectedArtifact.relativePath}`}
              relativePath={selectedArtifact.relativePath}
              size={selectedArtifact.size}
              hash={selectedArtifact.hash}
              editable
              content={selectedArtifact.content}
              backLabel={t('inspector.backToDir')}
              renderPreview={(text) =>
                selectedArtifact.mimeType === 'text/markdown' ? (
                  <div className="rounded-2xl bg-surface-container p-4">
                    <MarkdownRenderer content={text} className="markdown-compact" />
                  </div>
                ) : (
                  <ScrollablePre
                    label={t('md.codeBlockRegion', { lang: 'text' })}
                    className="overflow-x-auto rounded-2xl bg-code-bg p-3.5 font-mono text-body-small text-code-ink"
                  >
                    {text}
                  </ScrollablePre>
                )
              }
              onBack={() => setSelectedArtifact(null)}
              onReload={async () => {
                const res = await api.fetchArtifactContent(
                  activeSessionId,
                  selectedArtifact.relativePath,
                );
                setSelectedArtifact(res);
              }}
              onSave={async (content, baseHash) => {
                const res = await api.saveArtifactContent(
                  activeSessionId,
                  selectedArtifact.relativePath,
                  content,
                  baseHash,
                );
                setSelectedArtifact((prev) =>
                  prev ? { ...prev, content, size: res.size, hash: res.hash } : prev,
                );
                updateArtifactFileSize(selectedArtifact.relativePath, res.size);
              }}
            />
          ) : (
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => setSelectedArtifact(null)}
                  className="m3-touch-y m3-state-tonal inline-flex min-h-[34px] items-center gap-1.5 rounded-full bg-surface-container px-3.5 text-label-medium font-medium text-on-surface-variant transition-colors hover:text-on-surface"
                >
                  <ArrowLeft className="h-4 w-4" />
                  {t('inspector.backToDir')}
                </button>
                {selectedArtifact.encoding === 'base64' &&
                  selectedArtifact.mimeType.startsWith('image/') && (
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => setImageZoom((z) => Math.max(0.5, z - 0.25))}
                        className="m3-touch m3-state-tonal flex h-8 w-8 items-center justify-center rounded-full bg-surface-container text-on-surface-variant hover:text-on-surface"
                      >
                        <ZoomOut className="h-4 w-4" />
                      </button>
                      <span className="w-12 text-center font-mono text-label-medium text-on-surface-variant">
                        {Math.round(imageZoom * 100)}%
                      </span>
                      <button
                        type="button"
                        onClick={() => setImageZoom((z) => Math.min(3, z + 0.25))}
                        className="m3-touch m3-state-tonal flex h-8 w-8 items-center justify-center rounded-full bg-surface-container text-on-surface-variant hover:text-on-surface"
                      >
                        <ZoomIn className="h-4 w-4" />
                      </button>
                    </div>
                  )}
              </div>

              <div className="truncate font-mono text-body-small font-medium text-primary">
                {selectedArtifact.relativePath}
              </div>

              {selectedArtifact.mimeType.startsWith('image/') ? (
                <div className="overflow-auto rounded-2xl bg-surface-container p-3 text-center">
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
              ) : selectedArtifact.mimeType === 'application/pdf' ? (
                <BinaryFilePreview
                  mimeType={selectedArtifact.mimeType}
                  base64={
                    selectedArtifact.encoding === 'base64'
                      ? selectedArtifact.content
                      : undefined
                  }
                  label={selectedArtifact.relativePath}
                />
              ) : (
                <div className="rounded-2xl bg-surface-container p-4 text-body-small text-on-surface-variant">
                  {t('inspector.binaryArtifact', {
                    mime: selectedArtifact.mimeType,
                    size: selectedArtifact.size,
                  })}
                </div>
              )}
            </div>
          )
        ) : artifactsLoading ? (
          <div className="flex items-center justify-center py-12 text-body-small text-on-surface-variant">
            <Loader2 className="mr-2 h-4 w-4 animate-spin text-primary" />
            {t('inspector.loadingArtifacts')}
          </div>
        ) : artifactError ? (
          <div className="rounded-2xl bg-error-container p-3.5 text-body-small text-on-error-container">
            {artifactError}
          </div>
        ) : !artifactsExists || artifactEntries.length === 0 ? (
          <div className="rounded-2xl bg-surface-container p-6 text-center text-body-small text-on-surface-variant">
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
          className="absolute top-0 left-0 z-20 h-full w-1.5 cursor-col-resize touch-none transition-colors hover:bg-primary/40"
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
      className="fixed inset-0 m-0 h-full max-h-none w-full max-w-none bg-transparent p-0"
    >
      <div className="relative ml-auto h-full w-full max-w-2xl overflow-hidden rounded-l-2xl bg-surface-container-low shadow-level-2">
        {panel}
      </div>
    </dialog>
  );
}
