import * as crypto from 'node:crypto';
import * as fs from 'node:fs/promises';
import { realpath } from 'node:fs';
import { promisify } from 'node:util';
import * as path from 'node:path';
import {
  BinaryFileError,
  ConflictError,
  FileTooLargeError,
  NotFoundError,
  SecurityError,
  ValidationError,
} from '../errors.js';
import { renameWithRetry } from '../platform/atomicFile.js';
import { isPathWithinRoot, pathSafetyProblems } from '../platform/pathCompat.js';

const SESSION_ID_PATTERN = /^[a-zA-Z0-9_-]{1,128}$/;

/** `fs.realpath.native` is the platform's own resolver; the promise API has no native variant. */
const realpathNative = promisify(realpath.native);

/** Validates a session ID against safe identifier characters (blocks path traversal). */
export function validateSessionId(sessionId: string): string {
  if (typeof sessionId !== 'string' || !SESSION_ID_PATTERN.test(sessionId)) {
    throw new ValidationError('Invalid session ID format');
  }
  return sessionId;
}

/**
 * Resolves a path the way the platform sees it.
 *
 * `realpath.native` is the Windows implementation, which expands 8.3 short
 * names (`PROGRA~1`) and follows junctions to their real target. The plain
 * `realpath` resolves them the same way on POSIX.
 */
async function realpathOf(target: string): Promise<string> {
  return realpathNative(target);
}

/** NTFS reports a junction's target with this prefix, which is not a path. */
function stripDevicePrefix(target: string): string {
  // The prefix is a single backslash, two question marks and a backslash.
  return target.startsWith('\\??\\') ? target.slice(4) : target;
}

async function resolveExistingRoots(allowedRoots: string[]): Promise<string[]> {
  if (!Array.isArray(allowedRoots) || allowedRoots.length === 0) {
    throw new SecurityError('No allowed root directories configured');
  }
  const resolved: string[] = [];
  for (const root of allowedRoots) {
    if (!root || root.includes('\0')) continue;
    try {
      const real = stripDevicePrefix(await realpathOf(root));
      resolved.push(real);
    } catch {
      // Ignore non-existent configured roots
    }
  }
  if (resolved.length === 0) {
    throw new SecurityError('No accessible allowed root directories exist');
  }
  return resolved;
}

async function resolveAncestorWithinRoots(
  candidateAbs: string,
  resolvedRoots: string[],
): Promise<{ resolvedAncestor: string; remaining: string[] }> {
  const remaining: string[] = [];
  let cursor = candidateAbs;

  while (true) {
    try {
      const realAncestor = stripDevicePrefix(await realpathOf(cursor));
      const allowed = resolvedRoots.some((root) => isPathWithinRoot(realAncestor, root));
      if (!allowed) {
        throw new SecurityError('Target path escapes allowed root directories');
      }
      return { resolvedAncestor: realAncestor, remaining };
    } catch (err) {
      if (err instanceof SecurityError) {
        throw err;
      }
      // If cursor itself is an intermediate broken symlink, verify its link target stays inside roots
      try {
        const lstat = await fs.lstat(cursor);
        if (lstat.isSymbolicLink()) {
          const linkTarget = await fs.readlink(cursor);
          const resolvedLinkAbs = path.resolve(path.dirname(cursor), linkTarget);
          await resolveAncestorWithinRoots(resolvedLinkAbs, resolvedRoots);
        }
      } catch (lstatErr) {
        if (lstatErr instanceof SecurityError) {
          throw lstatErr;
        }
      }
      const parent = path.dirname(cursor);
      if (parent === cursor) {
        throw new SecurityError('Target path has no accessible ancestor inside allowed roots');
      }
      const segment = path.basename(cursor);
      if (segment === '..' || segment.includes('\0')) {
        throw new SecurityError('Invalid path segment');
      }
      remaining.unshift(segment);
      cursor = parent;
    }
  }
}

export interface PathGuardOptions {
  allowNonExistentLeaf?: boolean;
}

/**
 * Resolves `targetPath` via `realpath` and verifies strict containment within `allowedRoots`.
 * Checks ancestor containment before reporting missing files to avoid existence leaks.
 */
export async function assertPathWithinRoots(
  targetPath: string,
  allowedRoots: string[],
  options?: PathGuardOptions,
): Promise<string> {
  if (typeof targetPath !== 'string' || targetPath.trim() === '') {
    throw new ValidationError('Target path must not be empty');
  }
  if (targetPath.includes('\0')) {
    throw new SecurityError('Path contains NUL byte');
  }

  // A path that reaches outside the allowlist through a Windows-only trick
  // (an alternate data stream, a reserved device, a trailing dot) has to be
  // rejected before it is resolved, because resolving it would quietly turn
  // it into a different, allowed path.
  const problems = pathSafetyProblems(targetPath);
  if (problems.length > 0) {
    throw new SecurityError(`Path is not allowed on this platform: ${problems.join(', ')}`);
  }

  const resolvedRoots = await resolveExistingRoots(allowedRoots);
  const candidateAbs = path.resolve(targetPath);

  try {
    const resolvedTarget = stripDevicePrefix(await realpathOf(candidateAbs));
    const allowed = resolvedRoots.some((root) => isPathWithinRoot(resolvedTarget, root));
    if (!allowed) {
      throw new SecurityError('Target path is outside allowed roots');
    }
    return resolvedTarget;
  } catch (err) {
    if (err instanceof SecurityError) {
      throw err;
    }
    const code = (err as NodeJS.ErrnoException).code;
    if (code !== 'ENOENT' && code !== 'ENOTDIR') {
      throw err;
    }

    // Check if candidateAbs itself is a broken symlink pointing outside allowedRoots
    try {
      const lstat = await fs.lstat(candidateAbs);
      if (lstat.isSymbolicLink()) {
        const linkTarget = await fs.readlink(candidateAbs);
        const resolvedLinkAbs = path.resolve(path.dirname(candidateAbs), linkTarget);
        await resolveAncestorWithinRoots(resolvedLinkAbs, resolvedRoots);
      }
    } catch (lstatErr) {
      if (lstatErr instanceof SecurityError) {
        throw lstatErr;
      }
    }

    const { resolvedAncestor, remaining } = await resolveAncestorWithinRoots(
      candidateAbs,
      resolvedRoots,
    );
    if (!options?.allowNonExistentLeaf) {
      throw new NotFoundError('Target path does not exist');
    }
    return remaining.length === 0 ? resolvedAncestor : path.join(resolvedAncestor, ...remaining);
  }
}

/** Checks whether a buffer appears binary via NUL-byte scan and strict UTF-8 decoding. */
export function isBinaryBuffer(buf: Buffer): boolean {
  const scanLen = Math.min(buf.length, 8192);
  for (let i = 0; i < scanLen; i += 1) {
    if (buf[i] === 0) {
      return true;
    }
  }
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(buf);
    return false;
  } catch {
    return true;
  }
}

export interface SafeTextFileResult {
  resolvedPath: string;
  content: string;
  size: number;
}

/** Reads a UTF-8 text file safely within `allowedRoots`, enforcing a byte limit and rejecting binaries. */
export async function readSafeTextFile(
  targetPath: string,
  allowedRoots: string[],
  maxBytes = 256 * 1024,
): Promise<SafeTextFileResult> {
  const resolvedPath = await assertPathWithinRoots(targetPath, allowedRoots);
  const stat = await fs.stat(resolvedPath);
  if (!stat.isFile()) {
    throw new ValidationError('Target path is not a regular file');
  }
  if (stat.size > maxBytes) {
    throw new FileTooLargeError(`File exceeds ${maxBytes} bytes limit (${stat.size} bytes)`);
  }

  const buf = await fs.readFile(resolvedPath);
  if (buf.length > maxBytes) {
    throw new FileTooLargeError(`File exceeds ${maxBytes} bytes limit (${buf.length} bytes)`);
  }
  if (isBinaryBuffer(buf)) {
    throw new BinaryFileError('Binary file cannot be read as UTF-8 text');
  }

  return {
    resolvedPath,
    content: buf.toString('utf8'),
    size: buf.length,
  };
}

export interface SafeBinaryFileResult {
  resolvedPath: string;
  buffer: Buffer;
  size: number;
}

/** Reads a binary file safely within `allowedRoots`, enforcing a byte limit. */
export async function readSafeBinaryFile(
  targetPath: string,
  allowedRoots: string[],
  maxBytes = 10 * 1024 * 1024,
): Promise<SafeBinaryFileResult> {
  const resolvedPath = await assertPathWithinRoots(targetPath, allowedRoots);
  const stat = await fs.stat(resolvedPath);
  if (!stat.isFile()) {
    throw new ValidationError('Target path is not a regular file');
  }
  if (stat.size > maxBytes) {
    throw new FileTooLargeError(`File exceeds ${maxBytes} bytes limit (${stat.size} bytes)`);
  }

  const buffer = await fs.readFile(resolvedPath);
  if (buffer.length > maxBytes) {
    throw new FileTooLargeError(`File exceeds ${maxBytes} bytes limit (${buffer.length} bytes)`);
  }

  return {
    resolvedPath,
    buffer,
    size: buffer.length,
  };
}

/** Computes the sha256 hex digest of the given content. */
export function hashContent(content: string | Buffer): string {
  return crypto.createHash('sha256').update(content).digest('hex');
}

export interface SafeTextWriteOptions {
  /** Maximum size of the written content in bytes. */
  maxBytes?: number;
  /** sha256 of the content the client last read; the write is rejected when the file changed since. */
  baseHash?: string;
  /** Keeps the line ending the file already uses instead of the one the editor sent. */
  preserveLineEnding?: boolean;
  /** Creates the target file when it does not exist yet (parent directory is created if needed). */
  createIfMissing?: boolean;
}

/**
 * Rewrites the content to the line ending the file already uses.
 *
 * A browser textarea normalises CRLF to LF, so saving a Windows file would
 * rewrite every single line and bury the real change in a whole-file diff.
 */
export function matchLineEnding(existing: Buffer, content: string): string {
  if (!existing.includes('\r\n')) return content;
  if (content.includes('\r\n')) return content;
  return content.replace(/\n/g, '\r\n');
}

export interface SafeTextWriteResult {
  resolvedPath: string;
  size: number;
  hash: string;
}

/**
 * Atomically overwrites a UTF-8 text file inside `allowedRoots`.
 *
 * The write goes through a temporary file in the same directory and is renamed
 * into place, so a crash mid-write can never leave a half-written file behind.
 * When `baseHash` is provided the current file content must still hash to it,
 * otherwise a `ConflictError` is raised and nothing is written.
 */
export async function writeSafeTextFile(
  targetPath: string,
  allowedRoots: string[],
  content: string,
  options?: SafeTextWriteOptions,
): Promise<SafeTextWriteResult> {
  const maxBytes = options?.maxBytes ?? 256 * 1024;
  if (options?.createIfMissing) {
    await fs.mkdir(path.dirname(targetPath), { recursive: true });
  }
  const resolvedPath = await assertPathWithinRoots(targetPath, allowedRoots, {
    allowNonExistentLeaf: options?.createIfMissing,
  });
  let stat: Awaited<ReturnType<typeof fs.stat>> | null = null;
  try {
    stat = await fs.stat(resolvedPath);
    if (!stat.isFile()) {
      throw new ValidationError('Target path is not a regular file');
    }
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === 'ENOENT' && options?.createIfMissing) {
      stat = null;
    } else {
      throw err;
    }
  }

  const existing =
    stat && (options?.baseHash || options?.preserveLineEnding)
      ? await fs.readFile(resolvedPath)
      : null;

  if (options?.baseHash) {
    if (!existing) {
      throw new ConflictError('File does not exist on disk; reload before saving');
    }
    if (hashContent(existing) !== options.baseHash) {
      throw new ConflictError('File was modified outside of this session; reload before saving');
    }
  }

  const text = options?.preserveLineEnding && existing
    ? matchLineEnding(existing, content)
    : content;
  const buf = Buffer.from(text, 'utf8');
  if (buf.length > maxBytes) {
    throw new FileTooLargeError(`File exceeds ${maxBytes} bytes limit (${buf.length} bytes)`);
  }

  const tmpPath = path.join(
    path.dirname(resolvedPath),
    `.agy-acp-tmp-${crypto.randomBytes(6).toString('hex')}`,
  );
  try {
    const mode = stat ? stat.mode & 0o777 : 0o644;
    const handle = await fs.open(tmpPath, 'wx', mode);
    try {
      await handle.writeFile(buf);
      await handle.sync();
    } finally {
      await handle.close();
    }
    await renameWithRetry(tmpPath, resolvedPath);
  } catch (err) {
    await fs.unlink(tmpPath).catch(() => {});
    throw err;
  }

  return {
    resolvedPath,
    size: buf.length,
    hash: hashContent(buf),
  };
}
