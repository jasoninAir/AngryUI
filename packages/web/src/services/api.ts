import type {
  ArtifactContentResponse,
  ArtifactsListResponse,
  DiffSummaryResponse,
  FileDiffResponse,
  FileWriteResponse,
  GlobalPromptResponse,
  HealthResponse,
  ListDirsResponse,
  McpServersResponse,
  QuotaSnapshot,
  SearchFilesResponse,
  SessionActionResponse,
  SessionDiagnostics,
  SessionSnapshot,
  SessionsListResponse,
  SkillToggleResponse,
  SkillsListResponse,
  Workspace,
  WorkspaceFilePreviewResponse,
  WorkspaceTreeResponse,
  WorkspacesResponse,
} from '@agy-acp/shared';

import { notifyAuthWall } from '../lib/authWall';

export class ApiError extends Error {
  readonly statusCode: number;
  readonly code: string;

  constructor(message: string, statusCode: number, code: string) {
    super(message);
    this.name = 'ApiError';
    this.statusCode = statusCode;
    this.code = code;
  }
}

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...init,
    // Follow no redirect: an expired Cloudflare Access session answers with a
    // 302 to its login page, and following it hands back HTML instead of the
    // JSON we asked for. An opaque redirect is the tell.
    redirect: 'manual',
    headers: {
      ...(init?.body ? { 'Content-Type': 'application/json' } : {}),
      ...(init?.headers ?? {}),
    },
  });

  if (res.type === 'opaqueredirect') {
    notifyAuthWall();
    throw new ApiError('Access session expired — sign in again.', 401, 'AUTH_EXPIRED');
  }

  if (!res.ok) {
    let message = `HTTP ${res.status}`;
    let code = 'HTTP_ERROR';
    try {
      const errJson = (await res.json()) as { error?: string; code?: string };
      if (errJson.error) message = errJson.error;
      if (errJson.code) code = errJson.code;
    } catch {
      // Ignore parse failure
    }
    throw new ApiError(message, res.status, code);
  }

  return (await res.json()) as T;
}

export const api = {
  fetchHealth(): Promise<HealthResponse> {
    return requestJson<HealthResponse>('/api/health');
  },

  fetchQuota(force = false): Promise<QuotaSnapshot> {
    return requestJson<QuotaSnapshot>(force ? '/api/quota?refresh=1' : '/api/quota');
  },

  fetchWorkspaces(): Promise<WorkspacesResponse> {
    return requestJson<WorkspacesResponse>('/api/workspaces');
  },

  addWorkspace(path: string, name?: string): Promise<{ workspace: Workspace }> {
    return requestJson<{ workspace: Workspace }>('/api/workspaces', {
      method: 'POST',
      body: JSON.stringify({ path, name }),
    });
  },

  renameWorkspace(id: string, name: string): Promise<{ workspace: Workspace }> {
    return requestJson<{ workspace: Workspace }>(`/api/workspaces/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify({ name }),
    });
  },

  removeWorkspace(id: string): Promise<{ ok: boolean; archivedSessionIds?: string[] }> {
    return requestJson<{ ok: boolean; archivedSessionIds?: string[] }>(
      `/api/workspaces/${encodeURIComponent(id)}`,
      {
        method: 'DELETE',
      },
    );
  },

  listDirs(dirPath?: string): Promise<ListDirsResponse> {
    const qs = dirPath ? `?path=${encodeURIComponent(dirPath)}` : '';
    return requestJson<ListDirsResponse>(`/api/fs/dirs${qs}`);
  },

  searchWorkspaceFiles(
    workspaceId: string,
    q: string,
    sessionId?: string,
  ): Promise<SearchFilesResponse> {
    const params = new URLSearchParams({ q });
    if (sessionId) params.set('sessionId', sessionId);
    return requestJson<SearchFilesResponse>(
      `/api/workspaces/${encodeURIComponent(workspaceId)}/files?${params.toString()}`,
    );
  },

  searchSessionFiles(sessionId: string, q: string): Promise<SearchFilesResponse> {
    const params = new URLSearchParams({ q });
    return requestJson<SearchFilesResponse>(
      `/api/sessions/${encodeURIComponent(sessionId)}/files?${params.toString()}`,
    );
  },

  listSkills(workspaceId?: string): Promise<SkillsListResponse> {
    const query = workspaceId ? `?workspaceId=${encodeURIComponent(workspaceId)}` : '';
    return requestJson<SkillsListResponse>(`/api/skills${query}`);
  },

  listMcpServers(): Promise<McpServersResponse> {
    return requestJson<McpServersResponse>('/api/mcp');
  },

  fetchGlobalPrompt(): Promise<GlobalPromptResponse> {
    return requestJson<GlobalPromptResponse>('/api/prompts/global');
  },

  saveGlobalPrompt(content: string, baseHash?: string): Promise<GlobalPromptResponse> {
    return requestJson<GlobalPromptResponse>('/api/prompts/global', {
      method: 'PUT',
      body: JSON.stringify({ content, baseHash }),
    });
  },

  toggleSkill(path: string, enabled: boolean, workspaceId?: string): Promise<SkillToggleResponse> {
    return requestJson<SkillToggleResponse>('/api/skills/toggle', {
      method: 'POST',
      body: JSON.stringify({ path, enabled, workspaceId }),
    });
  },

  fetchSessions(): Promise<SessionsListResponse> {
    return requestJson<SessionsListResponse>('/api/sessions');
  },

  createSession(
    workspaceId: string,
    additionalDirectories?: string[],
  ): Promise<SessionActionResponse> {
    return requestJson<SessionActionResponse>('/api/sessions', {
      method: 'POST',
      body: JSON.stringify({ workspaceId, additionalDirectories }),
    });
  },

  loadSession(sessionId: string, workspaceId?: string): Promise<SessionActionResponse> {
    return requestJson<SessionActionResponse>(
      `/api/sessions/${encodeURIComponent(sessionId)}/load`,
      {
        method: 'POST',
        body: workspaceId ? JSON.stringify({ workspaceId }) : undefined,
      },
    );
  },

  getSessionMessages(
    sessionId: string,
    beforeId?: string,
    limit = 40,
  ): Promise<{ messages: import('@agy-acp/shared').ChatMessage[]; hasMoreMessages: boolean; totalMessages: number }> {
    const params = new URLSearchParams({ limit: String(limit) });
    if (beforeId) params.set('beforeId', beforeId);
    return requestJson(`/api/sessions/${encodeURIComponent(sessionId)}/messages?${params.toString()}`);
  },

  closeSession(sessionId: string): Promise<{ ok: boolean }> {
    return requestJson<{ ok: boolean }>(
      `/api/sessions/${encodeURIComponent(sessionId)}/close`,
      { method: 'POST' },
    );
  },

  recoverSession(sessionId: string): Promise<SessionActionResponse> {
    return requestJson<SessionActionResponse>(
      `/api/sessions/${encodeURIComponent(sessionId)}/recover`,
      { method: 'POST' },
    );
  },

  bindSessionWorkspace(sessionId: string, workspaceId: string): Promise<{ ok: boolean }> {
    return requestJson<{ ok: boolean }>(
      `/api/sessions/${encodeURIComponent(sessionId)}/workspace`,
      {
        method: 'PATCH',
        body: JSON.stringify({ workspaceId }),
      },
    );
  },

  updateSessionDirectories(
    sessionId: string,
    additionalDirectories: string[],
  ): Promise<{ snapshot: SessionSnapshot | null; additionalDirectories: string[] }> {
    return requestJson<{ snapshot: SessionSnapshot | null; additionalDirectories: string[] }>(
      `/api/sessions/${encodeURIComponent(sessionId)}/directories`,
      {
        method: 'PATCH',
        body: JSON.stringify({ additionalDirectories }),
      },
    );
  },

  fetchSessionDiff(sessionId: string): Promise<DiffSummaryResponse> {
    return requestJson<DiffSummaryResponse>(
      `/api/sessions/${encodeURIComponent(sessionId)}/diff`,
    );
  },

  fetchSessionFileDiff(sessionId: string, filePath: string): Promise<FileDiffResponse> {
    const params = new URLSearchParams({ path: filePath });
    return requestJson<FileDiffResponse>(
      `/api/sessions/${encodeURIComponent(sessionId)}/diff/file?${params.toString()}`,
    );
  },

  fetchArtifacts(sessionId: string): Promise<ArtifactsListResponse> {
    return requestJson<ArtifactsListResponse>(
      `/api/sessions/${encodeURIComponent(sessionId)}/artifacts`,
    );
  },

  fetchSessionDiagnostics(sessionId: string): Promise<SessionDiagnostics> {
    return requestJson<SessionDiagnostics>(
      `/api/sessions/${encodeURIComponent(sessionId)}/diagnostics`,
    );
  },

  fetchArtifactContent(sessionId: string, relPath: string): Promise<ArtifactContentResponse> {
    const params = new URLSearchParams({ path: relPath });
    return requestJson<ArtifactContentResponse>(
      `/api/sessions/${encodeURIComponent(sessionId)}/artifacts/content?${params.toString()}`,
    );
  },

  renameSession(sessionId: string, title: string): Promise<{ ok: boolean; title: string }> {
    return requestJson<{ ok: boolean; title: string }>(
      `/api/sessions/${encodeURIComponent(sessionId)}/title`,
      {
        method: 'PATCH',
        body: JSON.stringify({ title }),
      },
    );
  },

  setSessionSkipPermissions(
    sessionId: string,
    enabled: boolean,
  ): Promise<{ ok: boolean; skipPermissions: boolean }> {
    return requestJson<{ ok: boolean; skipPermissions: boolean }>(
      `/api/sessions/${encodeURIComponent(sessionId)}/skip-permissions`,
      {
        method: 'PATCH',
        body: JSON.stringify({ enabled }),
      },
    );
  },

  setWorkspaceStar(
    workspaceId: string,
    starred: boolean,
  ): Promise<{ ok: boolean; starred: boolean }> {
    return requestJson<{ ok: boolean; starred: boolean }>(
      `/api/workspaces/${encodeURIComponent(workspaceId)}/star`,
      { method: 'PATCH', body: JSON.stringify({ starred }) },
    );
  },

  updateSettings(options: {
    dangerouslySkipPermissions?: boolean;
    sessionDefaults?: Record<string, string>;
    idleTimeoutMinutes?: number;
    autoCompactOverride?: string;
  }): Promise<{
    ok: boolean;
    dangerouslySkipPermissions: boolean;
    sessionDefaults: Record<string, string>;
    idleTimeoutMinutes: number;
    autoCompactOverride: string;
  }> {
    return requestJson('/api/settings', {
      method: 'PATCH',
      body: JSON.stringify(options),
    });
  },

  archiveSession(sessionId: string, archived: boolean): Promise<{ ok: boolean; archived: boolean }> {
    return requestJson<{ ok: boolean; archived: boolean }>(
      `/api/sessions/${encodeURIComponent(sessionId)}/archive`,
      {
        method: 'PATCH',
        body: JSON.stringify({ archived }),
      },
    );
  },

  fetchSessionTree(
    sessionId: string,
    rootIndex = 0,
    relativePath = '',
  ): Promise<WorkspaceTreeResponse> {
    const params = new URLSearchParams({ rootIndex: String(rootIndex) });
    if (relativePath) params.set('path', relativePath);
    return requestJson<WorkspaceTreeResponse>(
      `/api/sessions/${encodeURIComponent(sessionId)}/tree?${params.toString()}`,
    );
  },

  fetchSessionFile(
    sessionId: string,
    rootIndex: number,
    relativePath: string,
  ): Promise<WorkspaceFilePreviewResponse> {
    const params = new URLSearchParams({
      rootIndex: String(rootIndex),
      path: relativePath,
    });
    return requestJson<WorkspaceFilePreviewResponse>(
      `/api/sessions/${encodeURIComponent(sessionId)}/file?${params.toString()}`,
    );
  },

  /** The URL of the raw bytes of a binary file in the session workspace. */
  sessionAssetUrl(sessionId: string, relativePath: string, rootIndex = 0): string {
    const params = new URLSearchParams({
      rootIndex: String(rootIndex),
      path: relativePath,
    });
    return `/api/sessions/${encodeURIComponent(sessionId)}/asset?${params.toString()}`;
  },

  saveSessionFile(
    sessionId: string,
    rootIndex: number,
    relativePath: string,
    content: string,
    baseHash?: string,
    createIfMissing = false,
  ): Promise<FileWriteResponse> {
    const params = new URLSearchParams({
      rootIndex: String(rootIndex),
      path: relativePath,
    });
    return requestJson<FileWriteResponse>(
      `/api/sessions/${encodeURIComponent(sessionId)}/file?${params.toString()}`,
      {
        method: 'PUT',
        body: JSON.stringify({
          content,
          baseHash,
          ...(createIfMissing ? { createIfMissing: true } : {}),
        }),
      },
    );
  },

  saveArtifactContent(
    sessionId: string,
    relativePath: string,
    content: string,
    baseHash?: string,
  ): Promise<FileWriteResponse> {
    const params = new URLSearchParams({ path: relativePath });
    return requestJson<FileWriteResponse>(
      `/api/sessions/${encodeURIComponent(sessionId)}/artifacts/content?${params.toString()}`,
      {
        method: 'PUT',
        body: JSON.stringify({ content, baseHash }),
      },
    );
  },
};
