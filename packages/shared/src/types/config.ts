/** Idle reclaim threshold used when the config file does not set one. */
export const DEFAULT_IDLE_TIMEOUT_MINUTES = 60;
/** Bounds the settings API accepts for the idle reclaim threshold. */
export const MIN_IDLE_TIMEOUT_MINUTES = 5;
export const MAX_IDLE_TIMEOUT_MINUTES = 1440;

/** Step count from which a session is flagged as context-heavy. */
export const LONG_SESSION_STEP_THRESHOLD = 100;

export interface ProxyEnvConfig {
  HTTP_PROXY?: string;
  HTTPS_PROXY?: string;
  ALL_PROXY?: string;
  NO_PROXY?: string;
  [key: string]: string | undefined;
}

export interface ServerConfig {
  host: string;
  port: number;
  idleTimeoutMinutes: number;
}

export interface AgyConfig {
  binPath: string;
  proxyEnv: ProxyEnvConfig;
  /**
   * Spawns `agy acp` with `--dangerously-skip-permissions`, so the agent stops
   * asking for approval on every command or file edit. New sessions only.
   */
  dangerouslySkipPermissions?: boolean;
  /**
   * Context size at which the agent compresses the conversation on its own.
   * A token count (`250000`), a shorthand (`250K`, `0.5M`) or a window
   * percentage (`30%`). Empty leaves the decision to the CLI.
   */
  autoCompactOverride?: string;
}

/** Opt-in features that are not part of the default experience. */
export interface FeatureFlags {
  /**
   * Counts the steps of a session and warns when it grows long.
   *
   * Off by default: the console shows the context water level instead, which
   * says something about the cost of the session rather than about a count.
   */
  stepCountWarning?: boolean;
}

export interface QuotaConfig {
  /** Master switch for the account quota endpoint. */
  enabled: boolean;
  /** Legacy path of the Antigravity CLI OAuth token file (used when the keychain is unavailable). */
  tokenPath: string;
  /** macOS keychain service holding the Antigravity CLI credential. */
  keychainService: string;
  /** macOS keychain account holding the Antigravity CLI credential. */
  keychainAccount: string;
  /** Account quota endpoint (Antigravity internal API). */
  endpoint: string;
  /** Server-side cache lifetime in seconds. */
  cacheTtlSeconds: number;
}

export interface Workspace {
  id: string;
  name: string;
  path: string;
}

export interface AppConfig {
  server: ServerConfig;
  agy: AgyConfig;
  quota?: QuotaConfig;
  workspaces: Workspace[];
  sessionWorkspaceMap: Record<string, string>;
  sessionAdditionalDirs?: Record<string, string[]>;
  archivedSessionIds?: string[];
  /**
   * Config-option ids applied right after `session/new`, e.g. `{ model: 'gemini-4-argon' }`.
   * Missing ids follow whatever the agent chose by default.
   */
  sessionDefaults?: Record<string, string>;
  /**
   * Per-session config overrides, e.g. `{ [sessionId]: { model: 'gemini-4-hydrogen', thought_level: 'medium', mode: 'auto' } }`.
   * Preserved across worker restarts and restored in `loadSession`.
   */
  sessionConfigs?: Record<string, Record<string, string>>;
  starredSessionIds?: string[];
  /** Workspaces the user pinned to the top of the sidebar. */
  starredWorkspaceIds?: string[];
  /**
   * Cumulative step count per session, persisted so a session that is not
   * loaded can still show its size without reading the transcript files.
   */
  sessionStepCounts?: Record<string, number>;
  /** Sessions whose worker runs with --dangerously-skip-permissions. */
  skipPermissionsSessionIds?: string[];
  sessionTitleOverrides?: Record<string, string>;
  allowedRoots?: string[];
  features?: FeatureFlags;
}
