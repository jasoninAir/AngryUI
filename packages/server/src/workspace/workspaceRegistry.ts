import * as crypto from 'node:crypto';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import type {
  AppConfig,
  FileMatch,
  ListDirsResponse,
  SearchFilesResponse,
  Workspace,
} from '@agy-acp/shared';
import type { ConfigStore } from '../config/configStore.js';
import { ConflictError, NotFoundError, SecurityError, ValidationError } from '../errors.js';
import { assertPathWithinRoots, validateSessionId } from '../security/pathGuard.js';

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
}
