import * as crypto from 'node:crypto';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { mimeTypeForFileName } from '@agy-acp/shared';
import type {
  AppConfig,
  FileMatch,
  ListDirsResponse,
  SearchFilesResponse,
  Workspace,
  WorkspaceFilePreviewResponse,
  WorkspaceTreeEntry,
  WorkspaceTreeResponse,
  WorkspaceTreeRootInfo,
  FileWriteResponse,
} from '@agy-acp/shared';
import type { ConfigStore } from '../config/configStore.js';
import { ConflictError, NotFoundError, SecurityError, ValidationError } from '../errors.js';
import {
  assertPathWithinRoots,
  hashContent,
  readSafeTextFile,
  validateSessionId,
  writeSafeTextFile,
} from '../security/pathGuard.js';

const IGNORED_SEARCH_DIRS = new Set([
  '.git',
  'node_modules',
  'dist',
  '.next',
  '__pycache__',
  '.venv',
  'build',
  'coverage',
  '.cache',
]);

const MAX_SCAN_ENTRIES = 20_000;
const MAX_TREE_ENTRIES = 1_000;
const MAX_PREVIEW_BYTES = 256 * 1024;

/** True when a path contains the internal `.system_generated` segment. */
export function hasSystemGeneratedSegment(relOrAbsPath: string): boolean {
  const normalized = relOrAbsPath.replace(/\\/g, '/');
  return normalized
    .split('/')
    .some((segment) => segment.toLowerCase() === '.system_generated');
}

export interface WorkspaceRegistryOptions {
  defaultAllowedRoots?: string[];
}

function makeWorkspaceId(dirName: string): string {
  const slug = dirName
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 24);
  const suffix = crypto.randomBytes(3).toString('hex');
  return slug ? `ws-${slug}-${suffix}` : `ws-${suffix}`;
}

function isWithinResolvedRoot(candidateReal: string, rootReal: string): boolean {
  if (candidateReal === rootReal) {
    return true;
  }
  const prefix = rootReal === path.sep ? rootReal : `${rootReal}${path.sep}`;
  return candidateReal.startsWith(prefix);
}

function scoreMatch(relativePath: string, name: string, queryLower: string): number | null {
  if (!queryLower) {
    return 1;
  }
  const nameLower = name.toLowerCase();
  const relLower = relativePath.toLowerCase();

  if (nameLower === queryLower) return 1000;
  if (nameLower.startsWith(queryLower)) return 800 - (nameLower.length - queryLower.length) * 0.1;
  const nameIdx = nameLower.indexOf(queryLower);
  if (nameIdx !== -1) return 600 - nameIdx * 0.5;
  const relIdx = relLower.indexOf(queryLower);
  if (relIdx !== -1) return 400 - relIdx * 0.25;

  // Ordered subsequence fuzzy match
  let qIdx = 0;
  let gapPenalty = 0;
  let lastMatchIdx = -1;
  for (let i = 0; i < relLower.length && qIdx < queryLower.length; i += 1) {
    if (relLower[i] === queryLower[qIdx]) {
      if (lastMatchIdx !== -1) {
        gapPenalty += i - lastMatchIdx - 1;
      }
      lastMatchIdx = i;
      qIdx += 1;
    }
  }
  if (qIdx === queryLower.length) {
    return Math.max(10, 200 - gapPenalty);
  }
  return null;
}

/** Manages registered workspaces, session bindings, directory browsing, and workspace file indexing. */
export class WorkspaceRegistry {
  private readonly configStore: ConfigStore;
  private readonly defaultAllowedRoots: string[];

  constructor(configStore: ConfigStore, options?: WorkspaceRegistryOptions) {
    this.configStore = configStore;
    this.defaultAllowedRoots =
      options?.defaultAllowedRoots && options.defaultAllowedRoots.length > 0
        ? options.defaultAllowedRoots
        : [os.homedir()];
  }

  private effectiveAllowedRoots(config: AppConfig): string[] {
    return config.allowedRoots && config.allowedRoots.length > 0
      ? config.allowedRoots
      : this.defaultAllowedRoots;
  }

  async getAllowedRoots(): Promise<string[]> {
    const config = await this.configStore.load();
    return this.effectiveAllowedRoots(config);
  }

  async listWorkspaces(): Promise<Workspace[]> {
    const config = await this.configStore.load();
    return config.workspaces;
  }

  async getWorkspace(id: string): Promise<Workspace> {
    const config = await this.configStore.load();
    const ws = config.workspaces.find((w) => w.id === id);
    if (!ws) {
      throw new NotFoundError(`Workspace not found: ${id}`);
    }
    return ws;
  }

  async addWorkspace(input: { path: string; name?: string }): Promise<Workspace> {
    if (!input.path || input.path.trim() === '') {
      throw new ValidationError('Workspace path is required');
    }
    const currentConfig = await this.configStore.load();
    const allowedRoots = this.effectiveAllowedRoots(currentConfig);
    const resolvedPath = await assertPathWithinRoots(input.path.trim(), allowedRoots);

    const stat = await fs.stat(resolvedPath);
    if (!stat.isDirectory()) {
      throw new ValidationError('Workspace path must be a directory');
    }

    const displayName = input.name?.trim() || path.basename(resolvedPath) || resolvedPath;

    let created!: Workspace;
    await this.configStore.update((cfg) => {
      const duplicate = cfg.workspaces.find((w) => w.path === resolvedPath);
      if (duplicate) {
        throw new ConflictError(`Workspace already registered: ${resolvedPath}`);
      }
      created = {
        id: makeWorkspaceId(path.basename(resolvedPath)),
        name: displayName,
        path: resolvedPath,
      };
      return {
        ...cfg,
        workspaces: [...cfg.workspaces, created],
      };
    });

    return created;
  }

  async renameWorkspace(id: string, name: string): Promise<Workspace> {
    const trimmed = typeof name === 'string' ? name.trim() : '';
    if (!trimmed) {
      throw new ValidationError('Workspace name cannot be empty');
    }
    if (trimmed.length > 100) {
      throw new ValidationError('Workspace name is too long (max 100 chars)');
    }
    let updated!: Workspace;
    await this.configStore.update((cfg) => {
      const idx = cfg.workspaces.findIndex((w) => w.id === id);
      if (idx === -1) {
        throw new NotFoundError(`Workspace not found: ${id}`);
      }
      updated = { ...cfg.workspaces[idx]!, name: trimmed };
      const nextWorkspaces = [...cfg.workspaces];
      nextWorkspaces[idx] = updated;
      return {
        ...cfg,
        workspaces: nextWorkspaces,
      };
    });
    return updated;
  }

  async setSessionTitle(sessionId: string, title: string): Promise<string> {
    validateSessionId(sessionId);
    const trimmed = typeof title === 'string' ? title.trim() : '';
    if (!trimmed) {
      throw new ValidationError('Session title cannot be empty');
    }
    if (trimmed.length > 200) {
      throw new ValidationError('Session title is too long (max 200 chars)');
    }
    await this.configStore.update((cfg) => ({
      ...cfg,
      sessionTitleOverrides: {
        ...(cfg.sessionTitleOverrides ?? {}),
        [sessionId]: trimmed,
      },
    }));
    return trimmed;
  }

  async setSessionsArchived(sessionIds: string[], archived: boolean): Promise<string[]> {
    const validIds = Array.from(new Set(sessionIds.map((id) => validateSessionId(id))));
    if (validIds.length === 0) {
      const cfg = await this.configStore.load();
      return cfg.archivedSessionIds ?? [];
    }
    let nextArchived: string[] = [];
    await this.configStore.update((cfg) => {
      const current = new Set(cfg.archivedSessionIds ?? []);
      for (const sid of validIds) {
        if (archived) {
          current.add(sid);
        } else {
          current.delete(sid);
        }
      }
      nextArchived = Array.from(current);
      return {
        ...cfg,
        archivedSessionIds: nextArchived,
      };
    });
    return nextArchived;
  }

  /** Marks sessions as starred (重点会话); the flag is persisted in the config store. */
  async setSessionsStarred(sessionIds: string[], starred: boolean): Promise<string[]> {
    const validIds = Array.from(new Set(sessionIds.map((id) => validateSessionId(id))));
    if (validIds.length === 0) {
      const cfg = await this.configStore.load();
      return cfg.starredSessionIds ?? [];
    }
    let nextStarred: string[] = [];
    await this.configStore.update((cfg) => {
      const current = new Set(cfg.starredSessionIds ?? []);
      for (const sid of validIds) {
        if (starred) {
          current.add(sid);
        } else {
          current.delete(sid);
        }
      }
      nextStarred = Array.from(current);
      return {
        ...cfg,
        starredSessionIds: nextStarred,
      };
    });
    return nextStarred;
  }

  /** Marks a workspace as starred, so the sidebar keeps it at the top. */
  async setWorkspaceStarred(workspaceId: string, starred: boolean): Promise<string[]> {
    if (typeof workspaceId !== 'string' || workspaceId.trim() === '') {
      throw new ValidationError('workspaceId must be a non-empty string');
    }
    let next: string[] = [];
    await this.configStore.update((cfg) => {
      if (!cfg.workspaces.some((w) => w.id === workspaceId)) {
        throw new NotFoundError(`Workspace not found: ${workspaceId}`);
      }
      const current = new Set(cfg.starredWorkspaceIds ?? []);
      if (starred) {
        current.add(workspaceId);
      } else {
        current.delete(workspaceId);
      }
      next = Array.from(current);
      return { ...cfg, starredWorkspaceIds: next };
    });
    return next;
  }

  /** Marks sessions as exempt from per-command approval. */
  async setSessionsSkipPermissions(sessionIds: string[], enabled: boolean): Promise<string[]> {
    const validIds = Array.from(new Set(sessionIds.map((id) => validateSessionId(id))));
    if (validIds.length === 0) {
      const cfg = await this.configStore.load();
      return cfg.skipPermissionsSessionIds ?? [];
    }
    let next: string[] = [];
    await this.configStore.update((cfg) => {
      const current = new Set(cfg.skipPermissionsSessionIds ?? []);
      for (const sid of validIds) {
        if (enabled) {
          current.add(sid);
        } else {
          current.delete(sid);
        }
      }
      next = Array.from(current);
      return { ...cfg, skipPermissionsSessionIds: next };
    });
    return next;
  }

  /**
   * Auto-discovers workspaces from real session CWDs inside allowedRoots and binds
   * unbound non-archived sessions to matching workspaces automatically.
   */
  async syncAutoWorkspaces(
    entries: Array<{ sessionId: string; cwd: string }>,
  ): Promise<void> {
    if (entries.length === 0) return;

    const currentCfg = await this.configStore.load();
    const allowedRoots = this.effectiveAllowedRoots(currentCfg);
    const archivedSet = new Set(currentCfg.archivedSessionIds ?? []);
    const workspaceIds = new Set(currentCfg.workspaces.map((w) => w.id));

    const resolvedCandidates: Array<{ sessionId: string; resolvedCwd: string }> = [];
    const cwdResolutionCache = new Map<string, string | null>();

    for (const entry of entries) {
      if (archivedSet.has(entry.sessionId)) continue;
      const existingWsId = Object.hasOwn(currentCfg.sessionWorkspaceMap, entry.sessionId)
        ? currentCfg.sessionWorkspaceMap[entry.sessionId]
        : undefined;
      if (existingWsId && workspaceIds.has(existingWsId)) continue;

      const rawCwd = entry.cwd?.trim();
      if (!rawCwd) continue;

      let resolvedCwd: string | null | undefined = cwdResolutionCache.get(rawCwd);
      if (resolvedCwd === undefined) {
        resolvedCwd = null;
        try {
          const candidate = await assertPathWithinRoots(rawCwd, allowedRoots);
          const stat = await fs.stat(candidate);
          if (stat.isDirectory()) {
            resolvedCwd = candidate;
          }
        } catch {
          resolvedCwd = null;
        }
        cwdResolutionCache.set(rawCwd, resolvedCwd);
      }

      if (resolvedCwd) {
        resolvedCandidates.push({ sessionId: entry.sessionId, resolvedCwd });
      }
    }

    if (resolvedCandidates.length === 0) return;

    const existingRealPaths = new Map<string, string>();
    for (const ws of currentCfg.workspaces) {
      try {
        existingRealPaths.set(ws.id, await fs.realpath(ws.path));
      } catch {
        existingRealPaths.set(ws.id, path.resolve(ws.path));
      }
    }

    await this.configStore.update((cfg) => {
      const nextWorkspaces = [...cfg.workspaces];
      const nextMap = { ...cfg.sessionWorkspaceMap };
      const wsByRealPath = new Map<string, Workspace>();
      for (const ws of nextWorkspaces) {
        const real = existingRealPaths.get(ws.id) ?? path.resolve(ws.path);
        wsByRealPath.set(real, ws);
      }

      const cfgWsIds = new Set(nextWorkspaces.map((w) => w.id));
      const cfgArchived = new Set(cfg.archivedSessionIds ?? []);
      let changed = false;

      for (const item of resolvedCandidates) {
        if (cfgArchived.has(item.sessionId)) continue;
        const boundId = Object.hasOwn(nextMap, item.sessionId)
          ? nextMap[item.sessionId]
          : undefined;
        if (boundId && cfgWsIds.has(boundId)) continue;

        let targetWs = wsByRealPath.get(item.resolvedCwd);
        if (!targetWs) {
          targetWs = {
            id: makeWorkspaceId(path.basename(item.resolvedCwd)),
            name: path.basename(item.resolvedCwd) || item.resolvedCwd,
            path: item.resolvedCwd,
          };
          nextWorkspaces.push(targetWs);
          cfgWsIds.add(targetWs.id);
          wsByRealPath.set(item.resolvedCwd, targetWs);
          changed = true;
        }
        if (nextMap[item.sessionId] !== targetWs.id) {
          nextMap[item.sessionId] = targetWs.id;
          changed = true;
        }
      }

      if (!changed) {
        return cfg;
      }
      return {
        ...cfg,
        workspaces: nextWorkspaces,
        sessionWorkspaceMap: nextMap,
      };
    });
  }

  async removeWorkspace(id: string): Promise<void> {
    await this.configStore.update((cfg) => {
      const exists = cfg.workspaces.some((w) => w.id === id);
      if (!exists) {
        throw new NotFoundError(`Workspace not found: ${id}`);
      }
      const nextMap: Record<string, string> = {};
      for (const [sid, wid] of Object.entries(cfg.sessionWorkspaceMap)) {
        if (wid !== id) {
          nextMap[sid] = wid;
        }
      }
      return {
        ...cfg,
        workspaces: cfg.workspaces.filter((w) => w.id !== id),
        sessionWorkspaceMap: nextMap,
      };
    });
  }

  async getWorkspaceIdForSession(sessionId: string): Promise<string | null> {
    const config = await this.configStore.load();
    return Object.hasOwn(config.sessionWorkspaceMap, sessionId)
      ? (config.sessionWorkspaceMap[sessionId] ?? null)
      : null;
  }

  async bindSessionToWorkspace(sessionId: string, workspaceId: string): Promise<void> {
    validateSessionId(sessionId);
    await this.configStore.update((cfg) => {
      const wsExists = cfg.workspaces.some((w) => w.id === workspaceId);
      if (!wsExists) {
        throw new NotFoundError(`Workspace not found: ${workspaceId}`);
      }
      return {
        ...cfg,
        sessionWorkspaceMap: {
          ...cfg.sessionWorkspaceMap,
          [sessionId]: workspaceId,
        },
      };
    });
  }

  async getSessionAdditionalDirs(sessionId: string): Promise<string[]> {
    const config = await this.configStore.load();
    const map = config.sessionAdditionalDirs;
    if (!map || !Object.hasOwn(map, sessionId)) {
      return [];
    }
    return map[sessionId] ?? [];
  }

  async validateAdditionalDirs(dirs: string[]): Promise<string[]> {
    const config = await this.configStore.load();
    const allowedRoots = this.effectiveAllowedRoots(config);

    const resolvedUnique: string[] = [];
    const seen = new Set<string>();
    for (const dir of dirs) {
      if (typeof dir !== 'string' || !dir.trim()) {
        throw new ValidationError('Directory path must not be empty');
      }
      const resolved = await assertPathWithinRoots(dir.trim(), allowedRoots);
      const stat = await fs.stat(resolved);
      if (!stat.isDirectory()) {
        throw new ValidationError(`Additional directory is not a directory: ${dir}`);
      }
      if (!seen.has(resolved)) {
        seen.add(resolved);
        resolvedUnique.push(resolved);
      }
    }
    return resolvedUnique;
  }

  async setSessionAdditionalDirs(sessionId: string, dirs: string[]): Promise<string[]> {
    validateSessionId(sessionId);
    const resolvedUnique = await this.validateAdditionalDirs(dirs);

    await this.configStore.update((cfg) => ({
      ...cfg,
      sessionAdditionalDirs: {
        ...(cfg.sessionAdditionalDirs ?? {}),
        [sessionId]: resolvedUnique,
      },
    }));

    return resolvedUnique;
  }

  async listSubdirectories(dirPath?: string): Promise<ListDirsResponse> {
    const config = await this.configStore.load();
    const allowedRoots = this.effectiveAllowedRoots(config);
    const target = dirPath?.trim() || allowedRoots[0];
    if (!target) {
      throw new SecurityError('No allowed root directory available');
    }

    const resolvedCurrent = await assertPathWithinRoots(target, allowedRoots);
    const stat = await fs.stat(resolvedCurrent);
    if (!stat.isDirectory()) {
      throw new ValidationError('Target path is not a directory');
    }

    const entries = await fs.readdir(resolvedCurrent, { withFileTypes: true });
    const dirs: Array<{ name: string; path: string }> = [];

    for (const entry of entries) {
      const fullPath = path.join(resolvedCurrent, entry.name);
      if (entry.isDirectory()) {
        dirs.push({ name: entry.name, path: fullPath });
      } else if (entry.isSymbolicLink()) {
        try {
          const resolvedSub = await assertPathWithinRoots(fullPath, allowedRoots);
          const subStat = await fs.stat(resolvedSub);
          if (subStat.isDirectory()) {
            dirs.push({ name: entry.name, path: fullPath });
          }
        } catch {
          // Skip symlinks outside allowedRoots or broken symlinks
        }
      }
    }

    dirs.sort((a, b) => {
      const aHidden = a.name.startsWith('.');
      const bHidden = b.name.startsWith('.');
      if (aHidden !== bHidden) return aHidden ? 1 : -1;
      return a.name.localeCompare(b.name);
    });

    let parentPath: string | null = null;
    const candidateParent = path.dirname(resolvedCurrent);
    if (candidateParent !== resolvedCurrent) {
      try {
        parentPath = await assertPathWithinRoots(candidateParent, allowedRoots);
      } catch {
        parentPath = null;
      }
    }

    return {
      currentPath: resolvedCurrent,
      parentPath,
      dirs,
    };
  }

  async searchFiles(
    roots: string[],
    query: string,
    limit = 30,
  ): Promise<SearchFilesResponse> {
    const clampedLimit = Math.max(1, Math.min(100, limit));
    const uniqueRoots: string[] = [];
    const seenRoots = new Set<string>();

    for (const r of roots) {
      if (!r) continue;
      try {
        const real = await fs.realpath(r);
        const stat = await fs.stat(real);
        if (stat.isDirectory() && !seenRoots.has(real)) {
          seenRoots.add(real);
          uniqueRoots.push(real);
        }
      } catch {
        // Ignore missing or inaccessible root
      }
    }

    const collected: Array<{ match: FileMatch; score: number }> = [];
    const visitedDirs = new Set<string>();
    const queryLower = query.trim().toLowerCase();
    let totalEntries = 0;
    let truncated = false;

    for (let rootIndex = 0; rootIndex < uniqueRoots.length; rootIndex += 1) {
      if (truncated) break;
      const rootReal = uniqueRoots[rootIndex]!;
      const queue: string[] = [rootReal];
      visitedDirs.add(rootReal);

      while (queue.length > 0) {
        if (totalEntries >= MAX_SCAN_ENTRIES) {
          truncated = true;
          break;
        }
        const currentDir = queue.shift()!;
        let entries;
        try {
          entries = await fs.readdir(currentDir, { withFileTypes: true });
        } catch {
          continue;
        }

        for (const entry of entries) {
          if (totalEntries >= MAX_SCAN_ENTRIES) {
            truncated = true;
            break;
          }
          totalEntries += 1;
          const fullPath = path.join(currentDir, entry.name);

          if (entry.isDirectory()) {
            if (IGNORED_SEARCH_DIRS.has(entry.name)) continue;
            try {
              const realDir = await fs.realpath(fullPath);
              if (isWithinResolvedRoot(realDir, rootReal) && !visitedDirs.has(realDir)) {
                visitedDirs.add(realDir);
                queue.push(fullPath);
              }
            } catch {
              // Skip unreadable directory
            }
          } else if (entry.isFile()) {
            const rel = path.relative(rootReal, fullPath).split(path.sep).join('/');
            const score = scoreMatch(rel, entry.name, queryLower);
            if (score !== null) {
              collected.push({
                match: {
                  path: fullPath,
                  relativePath: rel,
                  name: entry.name,
                  rootIndex,
                },
                score,
              });
            }
          } else if (entry.isSymbolicLink()) {
            try {
              const realTarget = await fs.realpath(fullPath);
              if (!isWithinResolvedRoot(realTarget, rootReal)) {
                continue;
              }
              const stat = await fs.stat(realTarget);
              if (stat.isDirectory()) {
                if (!IGNORED_SEARCH_DIRS.has(entry.name) && !visitedDirs.has(realTarget)) {
                  visitedDirs.add(realTarget);
                  queue.push(fullPath);
                }
              } else if (stat.isFile()) {
                const rel = path.relative(rootReal, fullPath).split(path.sep).join('/');
                const score = scoreMatch(rel, entry.name, queryLower);
                if (score !== null) {
                  collected.push({
                    match: {
                      path: fullPath,
                      relativePath: rel,
                      name: entry.name,
                      rootIndex,
                    },
                    score,
                  });
                }
              }
            } catch {
              // Skip broken symlinks
            }
          }
        }
      }
    }

    collected.sort((a, b) => {
      if (queryLower) {
        if (b.score !== a.score) return b.score - a.score;
      } else {
        const depthA = a.match.relativePath.split('/').length;
        const depthB = b.match.relativePath.split('/').length;
        if (depthA !== depthB) return depthA - depthB;
      }
      return a.match.relativePath.localeCompare(b.match.relativePath);
    });

    return {
      files: collected.slice(0, clampedLimit).map((item) => item.match),
      truncated,
    };
  }

  private async resolveValidRoots(
    roots: string[],
  ): Promise<Array<{ info: WorkspaceTreeRootInfo; realPath: string }>> {
    const out: Array<{ info: WorkspaceTreeRootInfo; realPath: string }> = [];
    const seen = new Set<string>();

    for (const r of roots) {
      if (!r) continue;
      try {
        const real = await fs.realpath(r);
        const stat = await fs.stat(real);
        if (stat.isDirectory() && !seen.has(real)) {
          seen.add(real);
          const idx = out.length;
          out.push({
            info: {
              index: idx,
              label: path.basename(real) || real,
              path: real,
            },
            realPath: real,
          });
        }
      } catch {
        // Skip invalid root
      }
    }
    return out;
  }

  /**
   * Resolves the real path of the workspace root at `rootIndex`, using the
   * same indexing the directory tree hands out, so a relative path can be
   * resolved against the root the user is actually looking at.
   */
  async resolveWorkspaceRoot(roots: string[], rootIndex = 0): Promise<string> {
    const resolvedRoots = await this.resolveValidRoots(roots);
    if (resolvedRoots.length === 0) {
      throw new SecurityError('No valid workspace root directory available');
    }
    if (!Number.isInteger(rootIndex) || rootIndex < 0 || rootIndex >= resolvedRoots.length) {
      throw new ValidationError('Invalid rootIndex');
    }
    return resolvedRoots[rootIndex]!.realPath;
  }

  /** Lists direct children (directories first, then files) under a session root cleanly and safely. */
  async listDirectoryTree(
    roots: string[],
    rootIndex = 0,
    relativePath = '',
  ): Promise<WorkspaceTreeResponse> {
    const resolvedRoots = await this.resolveValidRoots(roots);
    if (resolvedRoots.length === 0) {
      throw new SecurityError('No valid workspace root directory available');
    }
    if (!Number.isInteger(rootIndex) || rootIndex < 0 || rootIndex >= resolvedRoots.length) {
      throw new ValidationError('Invalid rootIndex');
    }

    const cleanRel = relativePath.trim().replace(/^\/+/, '');
    if (cleanRel && hasSystemGeneratedSegment(cleanRel)) {
      throw new SecurityError('Access to .system_generated is prohibited');
    }

    const selected = resolvedRoots[rootIndex]!;
    const candidateAbs = cleanRel
      ? path.resolve(selected.realPath, cleanRel)
      : selected.realPath;
    const resolvedDir = await assertPathWithinRoots(candidateAbs, [selected.realPath]);
    const relAfterReal = path.relative(selected.realPath, resolvedDir);
    if (relAfterReal && hasSystemGeneratedSegment(relAfterReal)) {
      throw new SecurityError('Access to .system_generated is prohibited');
    }

    const dirStat = await fs.stat(resolvedDir);
    if (!dirStat.isDirectory()) {
      throw new ValidationError('Target path is not a directory');
    }

    const rawEntries = await fs.readdir(resolvedDir, { withFileTypes: true });
    const entries: WorkspaceTreeEntry[] = [];
    let truncated = false;

    for (const item of rawEntries) {
      if (item.name === '.git' || item.name.toLowerCase() === '.system_generated') {
        continue;
      }
      if (entries.length >= MAX_TREE_ENTRIES) {
        truncated = true;
        break;
      }

      const fullPath = path.join(resolvedDir, item.name);
      const itemRel = path.relative(selected.realPath, fullPath).split(path.sep).join('/');

      if (item.isDirectory()) {
        entries.push({ name: item.name, relativePath: itemRel, kind: 'dir' });
      } else if (item.isFile()) {
        let size: number | undefined;
        try {
          size = (await fs.stat(fullPath)).size;
        } catch {
          size = undefined;
        }
        entries.push({
          name: item.name,
          relativePath: itemRel,
          kind: 'file',
          size,
          mimeType: mimeTypeForFileName(item.name),
        });
      } else if (item.isSymbolicLink()) {
        try {
          const targetReal = await fs.realpath(fullPath);
          await assertPathWithinRoots(targetReal, [selected.realPath]);
          const relTarget = path.relative(selected.realPath, targetReal);
          if (hasSystemGeneratedSegment(relTarget)) {
            continue;
          }
          const targetStat = await fs.stat(targetReal);
          if (targetStat.isDirectory()) {
            entries.push({ name: item.name, relativePath: itemRel, kind: 'dir' });
          } else if (targetStat.isFile()) {
            entries.push({
              name: item.name,
              relativePath: itemRel,
              kind: 'file',
              size: targetStat.size,
              mimeType: mimeTypeForFileName(item.name),
            });
          }
        } catch {
          // Skip broken or escaping symlinks
        }
      }
    }

    entries.sort((a, b) => {
      if (a.kind !== b.kind) return a.kind === 'dir' ? -1 : 1;
      const aDot = a.name.startsWith('.');
      const bDot = b.name.startsWith('.');
      if (aDot !== bDot) return aDot ? 1 : -1;
      return a.name.localeCompare(b.name);
    });

    return {
      rootIndex,
      roots: resolvedRoots.map((r) => r.info),
      relativePath: relAfterReal.split(path.sep).join('/'),
      entries,
      truncated,
    };
  }

  /** Reads a UTF-8 workspace file preview safely (256 KB cap, binary & .system_generated blocked). */
  async readWorkspaceFilePreview(
    roots: string[],
    rootIndex = 0,
    relativePath: string,
  ): Promise<WorkspaceFilePreviewResponse> {
    const resolvedRoots = await this.resolveValidRoots(roots);
    if (resolvedRoots.length === 0) {
      throw new SecurityError('No valid workspace root directory available');
    }
    if (!Number.isInteger(rootIndex) || rootIndex < 0 || rootIndex >= resolvedRoots.length) {
      throw new ValidationError('Invalid rootIndex');
    }
    const cleanRel = relativePath.trim().replace(/^\/+/, '');
    if (!cleanRel) {
      throw new ValidationError('File path is required');
    }
    if (hasSystemGeneratedSegment(cleanRel)) {
      throw new SecurityError('Access to .system_generated is prohibited');
    }

    const selected = resolvedRoots[rootIndex]!;
    const candidateAbs = path.resolve(selected.realPath, cleanRel);
    const safeRes = await readSafeTextFile(candidateAbs, [selected.realPath], MAX_PREVIEW_BYTES);
    const relAfterReal = path.relative(selected.realPath, safeRes.resolvedPath);
    if (hasSystemGeneratedSegment(relAfterReal)) {
      throw new SecurityError('Access to .system_generated is prohibited');
    }

    return {
      rootIndex,
      path: safeRes.resolvedPath,
      relativePath: relAfterReal.split(path.sep).join('/'),
      size: safeRes.size,
      content: safeRes.content,
      hash: hashContent(safeRes.content),
    };
  }

  /** Overwrites a UTF-8 workspace file, rejecting the write when the file changed since it was read. */
  async writeWorkspaceFile(
    roots: string[],
    rootIndex = 0,
    relativePath: string,
    content: string,
    baseHash?: string,
    createIfMissing = false,
  ): Promise<FileWriteResponse> {
    const resolvedRoots = await this.resolveValidRoots(roots);
    if (resolvedRoots.length === 0) {
      throw new SecurityError('No valid workspace root directory available');
    }
    if (!Number.isInteger(rootIndex) || rootIndex < 0 || rootIndex >= resolvedRoots.length) {
      throw new ValidationError('Invalid rootIndex');
    }
    const cleanRel = relativePath.trim().replace(/^\/+/, '');
    if (!cleanRel) {
      throw new ValidationError('File path is required');
    }
    if (hasSystemGeneratedSegment(cleanRel)) {
      throw new SecurityError('Access to .system_generated is prohibited');
    }

    const selected = resolvedRoots[rootIndex]!;
    const candidateAbs = path.resolve(selected.realPath, cleanRel);
    const resolvedAbs = await assertPathWithinRoots(candidateAbs, [selected.realPath], {
      allowNonExistentLeaf: createIfMissing,
    });
    const relAfterReal = path.relative(selected.realPath, resolvedAbs);
    if (hasSystemGeneratedSegment(relAfterReal)) {
      throw new SecurityError('Access to .system_generated is prohibited');
    }

    const result = await writeSafeTextFile(resolvedAbs, [selected.realPath], content, {
      maxBytes: MAX_PREVIEW_BYTES,
      baseHash,
      preserveLineEnding: true,
      createIfMissing,
    });

    return {
      path: result.resolvedPath,
      relativePath: relAfterReal.split(path.sep).join('/'),
      size: result.size,
      hash: result.hash,
    };
  }
}
