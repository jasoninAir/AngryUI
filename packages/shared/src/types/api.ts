import type { AgyConfig, ServerConfig, Workspace } from './config.js';
import type {
  ConfigOption,
  SessionListItem,
  WorkspaceSessionGroup,
} from './session.js';
import type { SessionSnapshot } from './snapshot.js';

export interface HealthResponse {
  ok: boolean;
  serverVersion: string;
  agyBinPath: string;
  agentInfo: {
    name: string;
    version: string;
    title?: string;
  } | null;
  protocolVersion: number | null;
  agentCapabilities: Record<string, unknown> | null;
  authHealthy: boolean;
  authErrorMessage?: string;
  /** Whether new `agy acp` workers run with --dangerously-skip-permissions. */
  dangerouslySkipPermissions: boolean;
  /** Config-option ids applied right after session/new (empty = follow the agent default). */
  sessionDefaults: Record<string, string>;
  /** Last known catalog of selectable config options (model / thought level / mode). */
  configOptionCatalog: ConfigOption[];
  activeSessionCount: number;
  configSummary: {
    host: string;
    port: number;
    idleTimeoutMinutes: number;
  };
}

export interface WorkspacesResponse {
  workspaces: Workspace[];
  homeDir: string;
}

export interface CreateWorkspaceRequest {
  path: string;
  name?: string;
}

export interface ListDirsResponse {
  currentPath: string;
  parentPath: string | null;
  dirs: Array<{ name: string; path: string }>;
}

export interface FileMatch {
  path: string;
  relativePath: string;
  name: string;
  rootIndex: number;
}

export interface SearchFilesResponse {
  files: FileMatch[];
  truncated: boolean;
}

export interface SessionsListResponse {
  groups: WorkspaceSessionGroup[];
  sessions: SessionListItem[];
}

export interface CreateSessionRequest {
  workspaceId: string;
  additionalDirectories?: string[];
}

export interface SessionActionResponse {
  snapshot: SessionSnapshot;
}

export interface BindSessionWorkspaceRequest {
  workspaceId: string;
}

export interface UpdateSessionDirsRequest {
  additionalDirectories: string[];
}

export type GitFileStatus = 'modified' | 'added' | 'untracked' | 'deleted' | 'renamed' | 'copied';

export interface DiffFileSummary {
  path: string;
  oldPath?: string;
  status: GitFileStatus;
  additions: number;
  deletions: number;
  isBinary?: boolean;
}

export interface DiffSummaryResponse {
  isGitRepo: boolean;
  branch: string | null;
  files: DiffFileSummary[];
}

export interface FileDiffResponse {
  path: string;
  status: GitFileStatus | 'clean';
  diff: string;
  isBinary: boolean;
  truncated: boolean;
  totalLines: number;
}

export interface ArtifactEntry {
  name: string;
  relativePath: string;
  kind: 'file' | 'dir';
  size?: number;
  mimeType?: string;
  children?: ArtifactEntry[];
}

export interface ArtifactsListResponse {
  sessionId: string;
  exists: boolean;
  entries: ArtifactEntry[];
}

export interface ArtifactContentResponse {
  relativePath: string;
  mimeType: string;
  size: number;
  encoding: 'utf-8' | 'base64';
  content: string;
}

export interface RenameWorkspaceRequest {
  name: string;
}

/** Single quota window (e.g. 5h rolling window, weekly window) of an account quota group. */
export interface QuotaBucket {
  /** Stable bucket identifier reported by the account API, e.g. `gemini-5h`. */
  id: string;
  /** Human readable window label, e.g. `Five Hour Limit Remaining`. */
  label: string;
  /** Window kind reported by the account API: `5h`, `weekly`, ... */
  window: string;
  /** Remaining share of the window in [0, 1]; null when the account did not report it. */
  remaining: number | null;
  /** ISO timestamp when the window resets; null when unknown. */
  resetAt: string | null;
  disabled: boolean;
}

/** Models sharing one quota pool, e.g. `Gemini Models`. */
export interface QuotaGroup {
  id: string;
  name: string;
  description: string | null;
  buckets: QuotaBucket[];
}

export type QuotaUnavailableReason =
  | 'not_configured'
  | 'not_signed_in'
  | 'token_expired'
  | 'upstream_error'
  | 'network_error'
  | 'invalid_response';

export interface QuotaSnapshot {
  /** True when usable quota data was returned. */
  available: boolean;
  /**
   * Where the numbers came from:
   * - `app`: the running Antigravity desktop hub (fast local RPC)
   * - `cli_statusline`: live Antigravity CLI TUI `statusLine` payload (headless PTY, no desktop app or session residue)
   * - `cli`: legacy HTTP CLI account endpoint fallback (Code Assist view; may always read 100%)
   */
  source?: 'app' | 'cli_statusline' | 'cli';
  /**
   * True when live sources (`app` / `cli_statusline`) failed and the numbers
   * come from the last persisted snapshot on disk.
   */
  stale?: boolean;
  reason?: QuotaUnavailableReason;
  message?: string;
  groups: QuotaGroup[];
  /** ISO timestamp of the last successful account query. */
  updatedAt: string | null;
}

export interface RenameSessionRequest {
  title: string;
}

export interface ArchiveSessionRequest {
  archived: boolean;
}

export interface WorkspaceTreeEntry {
  name: string;
  relativePath: string;
  kind: 'dir' | 'file';
  size?: number;
}

export interface WorkspaceTreeRootInfo {
  index: number;
  label: string;
  path: string;
}

export interface WorkspaceTreeResponse {
  rootIndex: number;
  roots: WorkspaceTreeRootInfo[];
  relativePath: string;
  entries: WorkspaceTreeEntry[];
  truncated: boolean;
}

export interface WorkspaceFilePreviewResponse {
  rootIndex: number;
  path: string;
  relativePath: string;
  size: number;
  content: string;
}

export type { AgyConfig, ServerConfig };
