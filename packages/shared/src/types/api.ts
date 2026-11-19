import type { AgyConfig, ServerConfig, Workspace } from './config.js';
import type { SessionListItem, WorkspaceSessionGroup } from './session.js';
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
