import * as fs from 'node:fs/promises';

/**
 * Replacing a file by renaming a temporary one over it.
 *
 * On Windows the rename can fail while another process holds the file open —
 * a virus scanner indexing the file, a search service, an editor with the
 * document open. Those failures are transient, so the rename is retried a few
 * times with a growing pause before it is reported as an error.
 */

/** Errors that mean "something else has the file open right now". */
const TRANSIENT_CODES = new Set(['EPERM', 'EACCES', 'EBUSY']);

export interface AtomicWriteOptions {
  /** How many times to try before giving up. */
  attempts?: number;
  /** Pause before the first retry, in milliseconds. */
  backoffMs?: number;
  /** The largest pause between attempts, in milliseconds. */
  maxBackoffMs?: number;
  /** The rename to perform. Defaults to `fs.rename`. */
  rename?: (from: string, to: string) => Promise<void>;
}

export function isTransientWriteError(err: unknown): boolean {
  const code = (err as NodeJS.ErrnoException | undefined)?.code;
  return typeof code === 'string' && TRANSIENT_CODES.has(code);
}

/**
 * Renames `tmpPath` over `targetPath`, retrying while the file is locked.
 */
export async function renameWithRetry(
  tmpPath: string,
  targetPath: string,
  options: AtomicWriteOptions = {},
): Promise<void> {
  const { attempts = 6, backoffMs = 20, maxBackoffMs = 300 } = options;
  const rename = options.rename ?? fs.rename;

  let lastError: unknown;
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    try {
      await rename(tmpPath, targetPath);
      return;
    } catch (err) {
      lastError = err;
      if (!isTransientWriteError(err) || attempt === attempts - 1) break;
      const wait = Math.min(maxBackoffMs, backoffMs * 2 ** attempt);
      await new Promise((resolve) => setTimeout(resolve, wait));
    }
  }
  throw lastError;
}
