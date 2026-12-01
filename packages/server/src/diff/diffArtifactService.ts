import { execFile } from 'node:child_process';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { promisify } from 'node:util';
import type {
  ArtifactContentResponse,
  ArtifactEntry,
  ArtifactsListResponse,
  DiffFileSummary,
  DiffSummaryResponse,
  FileDiffResponse,
  FileWriteResponse,
  GitFileStatus,
} from '@agy-acp/shared';
import { FileTooLargeError, NotFoundError, SecurityError, ValidationError } from '../errors.js';
import { resolveGitBinPath } from '../platform/executable.js';
import {
  assertPathWithinRoots,
  hashContent,
  isBinaryBuffer,
  validateSessionId,
  writeSafeTextFile,
} from '../security/pathGuard.js';

const execFileAsync = promisify(execFile);

export const MAX_DIFF_LINES = 2000;
export const MAX_ARTIFACT_BYTES = 2 * 1024 * 1024;
const MAX_ARTIFACT_ENTRIES = 5000;
const GIT_MAX_BUFFER = 10 * 1024 * 1024;

interface GitNumstat {
  additions: number;
  deletions: number;
  isBinary: boolean;
}

function hasSystemGeneratedSegment(relPath: string): boolean {
  return relPath
    .replace(/\\/g, '/')
    .split('/')
    .filter(Boolean)
    .some((seg) => seg.toLowerCase() === '.system_generated');
}

async function runGit(
  cwd: string,
  args: string[],
): Promise<{ stdout: string; stderr: string }> {
  // Always invoke git via execFile array args (shell: false) with literal pathspecs.
  // `core.quotepath=false` keeps non-ASCII paths as UTF-8 instead of octal-escaping
  // them, so a diff header for a Chinese filename matches the path the rest of
  // the service works with.
  return execFileAsync(
    resolveGitBinPath(),
    ['-c', 'core.quotepath=false', '--literal-pathspecs', ...args],
    {
      cwd,
      shell: false,
      maxBuffer: GIT_MAX_BUFFER,
      encoding: 'utf8',
      windowsHide: true,
      env: {
        ...process.env,
        GIT_TERMINAL_PROMPT: '0',
      },
    },
  );
}

function validateRelativeRepoPath(relPath: string): string {
  if (typeof relPath !== 'string' || relPath.trim() === '') {
    throw new ValidationError('File path must not be empty');
  }
  if (relPath.includes('\0')) {
    throw new SecurityError('Path contains NUL byte');
  }
  if (path.isAbsolute(relPath)) {
    throw new SecurityError('Relative repository path cannot be absolute');
  }
  const normalized = path.posix.normalize(relPath.replace(/\\/g, '/'));
  if (normalized === '..' || normalized.startsWith('../') || normalized.split('/').includes('..')) {
    throw new SecurityError('Path traversal is not allowed');
  }
  return relPath;
}

function mapPorcelainStatus(xy: string): GitFileStatus {
  const x = xy[0] ?? ' ';
  const y = xy[1] ?? ' ';
  if (x === '?' && y === '?') return 'untracked';
  if (x === 'D' || y === 'D') return 'deleted';
  if (x === 'R' || y === 'R') return 'renamed';
  if (x === 'C' || y === 'C') return 'copied';
  if (x === 'A' || y === 'A') return 'added';
  return 'modified';
}

function parseNumstatZ(output: string, statsMap: Map<string, GitNumstat>): void {
  if (!output) return;
  const tokens = output.split('\0');
  let i = 0;
  while (i < tokens.length) {
    const entry = tokens[i];
    if (!entry) {
      i += 1;
      continue;
    }
    const firstTab = entry.indexOf('\t');
    const secondTab = firstTab === -1 ? -1 : entry.indexOf('\t', firstTab + 1);
    if (firstTab === -1 || secondTab === -1) {
      i += 1;
      continue;
    }
    const addStr = entry.slice(0, firstTab);
    const delStr = entry.slice(firstTab + 1, secondTab);
    const restPath = entry.slice(secondTab + 1);
    const isBinary = addStr === '-' || delStr === '-';
    const additions = isBinary ? 0 : Number.parseInt(addStr, 10) || 0;
    const deletions = isBinary ? 0 : Number.parseInt(delStr, 10) || 0;

    if (restPath === '') {
      // Rename/copy format in `-z`: `add\tdel\t\0oldPath\0newPath\0`
      const newPath = tokens[i + 2];
      if (newPath) {
        statsMap.set(newPath, { additions, deletions, isBinary });
      }
      i += 3;
    } else {
      statsMap.set(restPath, { additions, deletions, isBinary });
      i += 1;
    }
  }
}

function truncateDiffLines(rawDiff: string): {
  diff: string;
  truncated: boolean;
  totalLines: number;
} {
  if (!rawDiff) {
    return { diff: '', truncated: false, totalLines: 0 };
  }
  const lines = rawDiff.split('\n');
  const totalLines = lines.length;
  if (totalLines <= MAX_DIFF_LINES) {
    return { diff: rawDiff, truncated: false, totalLines };
  }
  return {
    diff: lines.slice(0, MAX_DIFF_LINES).join('\n'),
    truncated: true,
    totalLines,
  };
}

const MIME_BY_EXT: Record<string, string> = {
  '.md': 'text/markdown',
  '.markdown': 'text/markdown',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.json': 'application/json',
  '.txt': 'text/plain',
  '.log': 'text/plain',
  '.ts': 'text/plain',
  '.tsx': 'text/plain',
  '.js': 'text/plain',
  '.jsx': 'text/plain',
  '.py': 'text/plain',
  '.yaml': 'text/plain',
  '.yml': 'text/plain',
  '.css': 'text/css',
  '.html': 'text/html',
};

const RASTER_IMAGE_MIMES = new Set(['image/png', 'image/jpeg', 'image/webp']);

function getMimeTypeForArtifact(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  return MIME_BY_EXT[ext] ?? 'text/plain';
}

export interface DiffArtifactServiceOptions {
  brainBaseDir?: string;
}

/** Provides read-only Git diff inspection and session artifact browsing with strict path guards. */
export class DiffArtifactService {
  private readonly brainBaseDir: string;

  constructor(options?: DiffArtifactServiceOptions) {
    this.brainBaseDir =
      options?.brainBaseDir ?? path.join(os.homedir(), '.gemini', 'antigravity-cli', 'brain');
  }

  private async isGitRepo(cwd: string): Promise<boolean> {
    try {
      const { stdout } = await runGit(cwd, ['rev-parse', '--is-inside-work-tree']);
      return stdout.trim() === 'true';
    } catch {
      return false;
    }
  }

  private async hasHeadCommit(cwd: string): Promise<boolean> {
    try {
      await runGit(cwd, ['rev-parse', '--verify', 'HEAD']);
      return true;
    } catch {
      return false;
    }
  }

  private async getBranchName(cwd: string): Promise<string | null> {
    try {
      const { stdout } = await runGit(cwd, ['symbolic-ref', '--short', 'HEAD']);
      if (stdout.trim()) return stdout.trim();
    } catch {
      // Fall through to detached / unborn checks
    }
    try {
      const { stdout } = await runGit(cwd, ['rev-parse', '--short', 'HEAD']);
      if (stdout.trim()) return stdout.trim();
    } catch {
      // Unborn HEAD
    }
    return 'HEAD';
  }

  async getDiffSummary(cwd: string): Promise<DiffSummaryResponse> {
    if (!(await this.isGitRepo(cwd))) {
      return { isGitRepo: false, branch: null, files: [] };
    }

    const [branch, hasHead, statusRes] = await Promise.all([
      this.getBranchName(cwd),
      this.hasHeadCommit(cwd),
      runGit(cwd, ['status', '--porcelain=v1', '-z', '-uall']),
    ]);

    const numstatMap = new Map<string, GitNumstat>();
    if (hasHead) {
      try {
        const res = await runGit(cwd, ['diff', '--numstat', '-z', 'HEAD']);
        parseNumstatZ(res.stdout, numstatMap);
      } catch {
        // Ignore numstat error on unusual repo state
      }
    } else {
      try {
        const cached = await runGit(cwd, ['diff', '--numstat', '-z', '--cached']);
        parseNumstatZ(cached.stdout, numstatMap);
        const unstaged = await runGit(cwd, ['diff', '--numstat', '-z']);
        parseNumstatZ(unstaged.stdout, numstatMap);
      } catch {
        // Ignore
      }
    }

    const tokens = statusRes.stdout.split('\0');
    const files: DiffFileSummary[] = [];

    for (let i = 0; i < tokens.length; i += 1) {
      const record = tokens[i];
      if (!record || record.length < 4) continue;
      const xy = record.slice(0, 2);
      const filePath = record.slice(3);
      const status = mapPorcelainStatus(xy);
      let oldPath: string | undefined;

      if (status === 'renamed' || status === 'copied') {
        oldPath = tokens[i + 1];
        i += 1;
      }

      let additions = 0;
      let deletions = 0;
      let isBinary = false;

      if (status === 'untracked') {
        try {
          const resolved = await assertPathWithinRoots(path.resolve(cwd, filePath), [cwd]);
          const stat = await fs.stat(resolved);
          if (stat.isFile() && stat.size <= MAX_ARTIFACT_BYTES) {
            const buf = await fs.readFile(resolved);
            if (isBinaryBuffer(buf)) {
              isBinary = true;
            } else {
              const text = buf.toString('utf8');
              if (text.length > 0) {
                const lines = text.split('\n');
                additions = text.endsWith('\n') ? lines.length - 1 : lines.length;
              }
            }
          }
        } catch {
          // Skip unreadable or symlink-escaping untracked entry safely
        }
      } else {
        const stat = numstatMap.get(filePath);
        if (stat) {
          additions = stat.additions;
          deletions = stat.deletions;
          isBinary = stat.isBinary;
        }
      }

      files.push({
        path: filePath,
        oldPath,
        status,
        additions,
        deletions,
        isBinary,
      });
    }

    return {
      isGitRepo: true,
      branch,
      files,
    };
  }

  async getFileDiff(cwd: string, relPath: string): Promise<FileDiffResponse> {
    validateRelativeRepoPath(relPath);
    const resolvedPath = await assertPathWithinRoots(path.resolve(cwd, relPath), [cwd], {
      allowNonExistentLeaf: true,
    });

    if (!(await this.isGitRepo(cwd))) {
      throw new ValidationError('Directory is not a Git repository');
    }

    const untrackedRes = await runGit(cwd, [
      'ls-files',
      '--others',
      '--exclude-standard',
      '--',
      relPath,
    ]);
    const isUntracked = untrackedRes.stdout.trim().length > 0;

    if (isUntracked) {
      const stat = await fs.stat(resolvedPath);
      if (!stat.isFile()) {
        throw new NotFoundError('Untracked file not found');
      }
      if (stat.size > MAX_ARTIFACT_BYTES) {
        throw new FileTooLargeError(
          `Untracked file exceeds ${MAX_ARTIFACT_BYTES} bytes preview limit`,
        );
      }
      const buf = await fs.readFile(resolvedPath);
      if (isBinaryBuffer(buf)) {
        return {
          path: relPath,
          status: 'untracked',
          diff: '',
          isBinary: true,
          truncated: false,
          totalLines: 0,
        };
      }
      const text = buf.toString('utf8');
      // Git strips the CR of a CRLF line, so the synthetic diff has to as
      // well; otherwise every line of a Windows file looks changed.
      const rawLines = (text === '' ? [] : text.split('\n')).map((l) =>
        l.endsWith('\r') ? l.slice(0, -1) : l,
      );
      if (text.endsWith('\n') && rawLines.length > 0) {
        rawLines.pop();
      }
      const lineCount = rawLines.length;
      const bodyLines = rawLines.map((l) => `+${l}`);
      const header = [
        `diff --git a/${relPath} b/${relPath}`,
        'new file mode 100644',
        '--- /dev/null',
        `+++ b/${relPath}`,
        `@@ -0,0 +1,${lineCount} @@`,
      ];
      const syntheticDiff = [...header, ...bodyLines].join('\n');
      const { diff, truncated, totalLines } = truncateDiffLines(syntheticDiff);
      return {
        path: relPath,
        status: 'untracked',
        diff,
        isBinary: false,
        truncated,
        totalLines,
      };
    }

    const hasHead = await this.hasHeadCommit(cwd);
    let rawDiff = '';
    if (hasHead) {
      const res = await runGit(cwd, ['diff', '--no-color', 'HEAD', '--', relPath]);
      rawDiff = res.stdout;
    } else {
      const [cachedRes, worktreeRes] = await Promise.all([
        runGit(cwd, ['diff', '--no-color', '--cached', '--', relPath]),
        runGit(cwd, ['diff', '--no-color', '--', relPath]),
      ]);
      rawDiff = [cachedRes.stdout, worktreeRes.stdout].filter(Boolean).join('\n');
    }

    const statusRes = await runGit(cwd, ['status', '--porcelain=v1', '-z', '--', relPath]);
    const firstRecord = statusRes.stdout.split('\0')[0];
    const fileStatus: FileDiffResponse['status'] =
      firstRecord && firstRecord.length >= 2
        ? mapPorcelainStatus(firstRecord.slice(0, 2))
        : rawDiff
          ? 'modified'
          : 'clean';

    const isBinary =
      /^Binary files .* differ$/m.test(rawDiff) || /^GIT binary patch$/m.test(rawDiff);
    if (isBinary) {
      return {
        path: relPath,
        status: fileStatus === 'clean' ? 'modified' : fileStatus,
        diff: '',
        isBinary: true,
        truncated: false,
        totalLines: 0,
      };
    }

    const { diff, truncated, totalLines } = truncateDiffLines(rawDiff);
    return {
      path: relPath,
      status: fileStatus,
      diff,
      isBinary: false,
      truncated,
      totalLines,
    };
  }

  private async walkArtifacts(
    dirPath: string,
    sessionRootReal: string,
    visitedDirs: Set<string>,
    state: { count: number },
  ): Promise<ArtifactEntry[]> {
    const entries = await fs.readdir(dirPath, { withFileTypes: true });
    const result: ArtifactEntry[] = [];

    for (const entry of entries) {
      if (state.count >= MAX_ARTIFACT_ENTRIES) {
        break;
      }
      if (entry.name.toLowerCase() === '.system_generated') {
        continue;
      }
      const fullPath = path.join(dirPath, entry.name);
      let resolvedPath: string;
      try {
        resolvedPath = await assertPathWithinRoots(fullPath, [sessionRootReal]);
      } catch {
        continue;
      }

      const resolvedRel = path.relative(sessionRootReal, resolvedPath).split(path.sep).join('/');
      if (hasSystemGeneratedSegment(resolvedRel)) {
        continue;
      }

      const relPath = path.relative(sessionRootReal, fullPath).split(path.sep).join('/');
      let stat;
      try {
        stat = await fs.stat(resolvedPath);
      } catch {
        continue;
      }

      if (stat.isDirectory()) {
        if (visitedDirs.has(resolvedPath)) {
          continue;
        }
        visitedDirs.add(resolvedPath);
        state.count += 1;
        const children = await this.walkArtifacts(resolvedPath, sessionRootReal, visitedDirs, state);
        result.push({
          name: entry.name,
          relativePath: relPath,
          kind: 'dir',
          children,
        });
      } else if (stat.isFile()) {
        state.count += 1;
        result.push({
          name: entry.name,
          relativePath: relPath,
          kind: 'file',
          size: stat.size,
          mimeType: getMimeTypeForArtifact(entry.name),
        });
      }
    }

    result.sort((a, b) => {
      if (a.kind !== b.kind) return a.kind === 'dir' ? -1 : 1;
      return a.name.localeCompare(b.name);
    });

    return result;
  }

  async listArtifacts(
    sessionId: string,
    brainBaseDirOverride?: string,
  ): Promise<ArtifactsListResponse> {
    validateSessionId(sessionId);
    const baseDir = brainBaseDirOverride ?? this.brainBaseDir;
    const sessionDir = path.join(baseDir, sessionId);

    let sessionRootReal: string;
    try {
      sessionRootReal = await assertPathWithinRoots(sessionDir, [baseDir]);
      const stat = await fs.stat(sessionRootReal);
      if (!stat.isDirectory()) {
        return { sessionId, exists: false, entries: [] };
      }
    } catch {
      return { sessionId, exists: false, entries: [] };
    }

    const entries = await this.walkArtifacts(
      sessionRootReal,
      sessionRootReal,
      new Set([sessionRootReal]),
      { count: 0 },
    );
    return {
      sessionId,
      exists: true,
      entries,
    };
  }

  async readArtifact(
    sessionId: string,
    relPath: string,
    brainBaseDirOverride?: string,
  ): Promise<ArtifactContentResponse> {
    validateSessionId(sessionId);
    validateRelativeRepoPath(relPath);

    const normalizedPosix = path.posix.normalize(relPath.replace(/\\/g, '/'));
    if (hasSystemGeneratedSegment(normalizedPosix)) {
      throw new SecurityError('Access to .system_generated artifacts is forbidden');
    }

    const baseDir = brainBaseDirOverride ?? this.brainBaseDir;
    const sessionDir = path.join(baseDir, sessionId);
    let sessionRootReal: string;
    try {
      sessionRootReal = await assertPathWithinRoots(sessionDir, [baseDir]);
    } catch (err) {
      if (err instanceof NotFoundError) {
        throw new NotFoundError('Session artifacts directory not found');
      }
      throw err;
    }

    const resolvedPath = await assertPathWithinRoots(
      path.resolve(sessionRootReal, relPath),
      [sessionRootReal],
    );
    const resolvedRel = path.relative(sessionRootReal, resolvedPath);
    if (hasSystemGeneratedSegment(resolvedRel)) {
      throw new SecurityError('Access to .system_generated artifacts is forbidden');
    }
    const stat = await fs.stat(resolvedPath);
    if (!stat.isFile()) {
      throw new ValidationError('Artifact path is not a regular file');
    }
    if (stat.size > MAX_ARTIFACT_BYTES) {
      throw new FileTooLargeError(
        `Artifact exceeds ${MAX_ARTIFACT_BYTES} bytes limit (${stat.size} bytes)`,
      );
    }

    const buf = await fs.readFile(resolvedPath);
    if (buf.length > MAX_ARTIFACT_BYTES) {
      throw new FileTooLargeError(
        `Artifact exceeds ${MAX_ARTIFACT_BYTES} bytes limit (${buf.length} bytes)`,
      );
    }

    const mimeType = getMimeTypeForArtifact(resolvedPath);
    if (RASTER_IMAGE_MIMES.has(mimeType)) {
      return {
        relativePath: relPath,
        mimeType,
        size: buf.length,
        encoding: 'base64',
        content: buf.toString('base64'),
      };
    }

    if (isBinaryBuffer(buf)) {
      return {
        relativePath: relPath,
        mimeType: 'application/octet-stream',
        size: buf.length,
        encoding: 'base64',
        content: buf.toString('base64'),
      };
    }

    return {
      relativePath: relPath,
      mimeType,
      size: buf.length,
      encoding: 'utf-8',
      content: buf.toString('utf8'),
      hash: hashContent(buf),
    };
  }

  /** Overwrites a UTF-8 session artifact, rejecting the write when it changed since it was read. */
  async writeArtifact(
    sessionId: string,
    relPath: string,
    content: string,
    baseHash?: string,
    brainBaseDirOverride?: string,
  ): Promise<FileWriteResponse> {
    validateSessionId(sessionId);
    validateRelativeRepoPath(relPath);

    const normalizedPosix = path.posix.normalize(relPath.replace(/\\/g, '/'));
    if (hasSystemGeneratedSegment(normalizedPosix)) {
      throw new SecurityError('Access to .system_generated artifacts is forbidden');
    }

    const baseDir = brainBaseDirOverride ?? this.brainBaseDir;
    const sessionDir = path.join(baseDir, sessionId);
    let sessionRootReal: string;
    try {
      sessionRootReal = await assertPathWithinRoots(sessionDir, [baseDir]);
    } catch (err) {
      if (err instanceof NotFoundError) {
        throw new NotFoundError('Session artifacts directory not found');
      }
      throw err;
    }

    const resolvedPath = await assertPathWithinRoots(
      path.resolve(sessionRootReal, relPath),
      [sessionRootReal],
    );
    const resolvedRel = path.relative(sessionRootReal, resolvedPath);
    if (hasSystemGeneratedSegment(resolvedRel)) {
      throw new SecurityError('Access to .system_generated artifacts is forbidden');
    }

    const result = await writeSafeTextFile(resolvedPath, [sessionRootReal], content, {
      maxBytes: MAX_ARTIFACT_BYTES,
      baseHash,
      preserveLineEnding: true,
    });

    return {
      path: result.resolvedPath,
      relativePath: relPath,
      size: result.size,
      hash: result.hash,
    };
  }
}
