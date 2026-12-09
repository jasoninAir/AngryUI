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
  /** `process.platform` of the host, e.g. `darwin` / `linux` / `win32`. */
  hostPlatform?: string;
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
  /** Context size at which the agent compresses the conversation on its own. */
  autoCompactOverride: string;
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

/**
 * A plain-language reading of what the agent's own log says went wrong.
 * The agent writes upstream rejections to its log, never to the console, so
 * without this the user only sees a bare HTTP status.
 */
export type WorkerVerdictKind = 'region' | 'auth' | 'quota' | 'unknown';

export interface WorkerVerdict {
  kind: WorkerVerdictKind;
  /** The raw log line the verdict came from, shown verbatim. */
  detail: string;
}

/**
 * What the console knows about the `agy acp` worker behind one session.
 *
 * Every session gets its own worker process; the process is what actually
 * talks to Google. When a turn fails, the reason usually lives in that
 * process — not in the console — so the drawer surfaces it here.
 */
export interface SessionDiagnostics {
  sessionId: string;
  cwd: string;
  worker: {
    /** Whether a worker process is alive for this session right now. */
    running: boolean;
    /** The OS process id of the worker, for `ps` and log-file lookups. */
    pid: number | null;
    /** The argument list the worker was spawned with. */
    args: string[];
    spawnedAt: string | null;
    lastActivityAt: string | null;
    /** Server-wide idle threshold after which the worker is reclaimed. */
    idleTimeoutMinutes: number;
    /** Cumulative steps (user prompts + tool calls) in this session. */
    stepCount?: number;
    /** Seconds until this worker is reclaimed for idling; null when not running. */
    reapsInSeconds: number | null;
    /** The tail of the worker's stderr. */
    stderr: string[];
  };
  agent: {
    name: string | null;
    version: string | null;
    protocolVersion: number | null;
    authHealthy: boolean;
    authErrorMessage?: string;
  };
  /** The model / thinking level / mode currently applied to the session. */
  config: Record<string, string>;
  /** The last error the session reported, if any. */
  lastError: { message: string; timestamp: string; isAuthError?: boolean } | null;
  /** What the agent's log says went wrong, in plain terms. */
  verdict: WorkerVerdict | null;
  /**
   * The agent's own log file for this worker, with the lines that explain a
   * failure. The agent writes upstream errors there, not to stderr.
   */
  agentLog: {
    path: string;
    /** Error-ish lines from the tail of that log. */
    errors: string[];
    /** The last lines of the log, whatever they are. */
    tail: string[];
  } | null;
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
  /** sha256 of the decoded bytes; only present for utf-8 text (editable) artifacts. */
  hash?: string;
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
  /** MIME type derived from the extension, so the client knows how to preview it. */
  mimeType?: string;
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
  /** sha256 of the file bytes; sent back on save so the server can detect outside edits. */
  hash: string;
}

/** Body of a file write request. */
export interface FileWriteRequest {
  content: string;
  /** sha256 of the content the client last read; the server rejects the write when it no longer matches. */
  baseHash?: string;
}

/** Result of a successful file write. */
export interface FileWriteResponse {
  path: string;
  relativePath: string;
  size: number;
  hash: string;
}

export type { AgyConfig, ServerConfig };

/** One MCP server the Antigravity CLI is configured with. */
export interface McpServerInfo {
  name: string;
  type: 'stdio' | 'http' | 'sse';
  /** The command line of a stdio server, the URL of an http or sse one. */
  target: string;
}

export interface McpServersResponse {
  servers: McpServerInfo[];
  /** The file the list was read from. */
  configPath: string;
  /** Why the list could not be read, when it could not. */
  error?: string;
}

/** Global agent prompt file (`~/.gemini/config/GEMINI.md`) metadata and contents. */
export interface GlobalPromptResponse {
  path: string;
  exists: boolean;
  content: string;
  size: number;
  hash: string;
}
