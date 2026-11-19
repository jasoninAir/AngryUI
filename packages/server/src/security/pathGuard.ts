import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import {
  BinaryFileError,
  FileTooLargeError,
  NotFoundError,
  SecurityError,
  ValidationError,
} from '../errors.js';

const SESSION_ID_PATTERN = /^[a-zA-Z0-9_-]{1,128}$/;

/** Validates a session ID against safe identifier characters (blocks path traversal). */
export function validateSessionId(sessionId: string): string {
  if (typeof sessionId !== 'string' || !SESSION_ID_PATTERN.test(sessionId)) {
    throw new ValidationError('Invalid session ID format');
  }
  return sessionId;
}

function isWithinRoot(candidate: string, root: string): boolean {
  if (candidate === root) {
    return true;
  }
  const prefix = root === path.sep ? root : `${root}${path.sep}`;
  return candidate.startsWith(prefix);
}

async function resolveExistingRoots(allowedRoots: string[]): Promise<string[]> {
  if (!Array.isArray(allowedRoots) || allowedRoots.length === 0) {
    throw new SecurityError('No allowed root directories configured');
  }
  const resolved: string[] = [];
  for (const root of allowedRoots) {
    if (!root || root.includes('\0')) continue;
    try {
      const real = await fs.realpath(root);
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
      const realAncestor = await fs.realpath(cursor);
      const allowed = resolvedRoots.some((root) => isWithinRoot(realAncestor, root));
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

  const resolvedRoots = await resolveExistingRoots(allowedRoots);
  const candidateAbs = path.resolve(targetPath);

  try {
    const resolvedTarget = await fs.realpath(candidateAbs);
    const allowed = resolvedRoots.some((root) => isWithinRoot(resolvedTarget, root));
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
