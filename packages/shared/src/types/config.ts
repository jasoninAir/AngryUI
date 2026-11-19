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
}

export interface Workspace {
  id: string;
  name: string;
  path: string;
}

export interface AppConfig {
  server: ServerConfig;
  agy: AgyConfig;
  workspaces: Workspace[];
  sessionWorkspaceMap: Record<string, string>;
  sessionAdditionalDirs?: Record<string, string[]>;
  archivedSessionIds?: string[];
  sessionTitleOverrides?: Record<string, string>;
  allowedRoots?: string[];
}
