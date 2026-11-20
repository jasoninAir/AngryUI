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
  /** Sessions whose worker runs with --dangerously-skip-permissions. */
  skipPermissionsSessionIds?: string[];
  sessionTitleOverrides?: Record<string, string>;
  allowedRoots?: string[];
}
