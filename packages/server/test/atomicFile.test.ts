import { describe, expect, it } from 'vitest';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { isTransientWriteError, renameWithRetry } from '../src/platform/atomicFile.js';

describe('isTransientWriteError', () => {
  it('recognises the codes that mean the file is held open', () => {
    for (const code of ['EPERM', 'EACCES', 'EBUSY']) {
      expect(isTransientWriteError(Object.assign(new Error('locked'), { code }))).toBe(true);
    }
  });

  it('does not treat other failures as transient', () => {
    expect(isTransientWriteError(Object.assign(new Error('nope'), { code: 'ENOENT' }))).toBe(false);
    expect(isTransientWriteError(new Error('nope'))).toBe(false);
  });
});

describe('renameWithRetry', () => {
  it('replaces the target file', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'agy-atomic-'));
    try {
      const target = path.join(dir, 'file.txt');
      const tmp = path.join(dir, '.tmp-file.txt');
      await fs.writeFile(target, 'old');
      await fs.writeFile(tmp, 'new');

      await renameWithRetry(tmp, target);

      expect(await fs.readFile(target, 'utf8')).toBe('new');
      await expect(fs.stat(tmp)).rejects.toThrow();
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });

  it('gives up on a failure that is not a lock', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'agy-atomic-'));
    try {
      const missing = path.join(dir, 'does-not-exist.tmp');
      const target = path.join(dir, 'file.txt');
      await fs.writeFile(target, 'old');

      await expect(renameWithRetry(missing, target, { attempts: 2 })).rejects.toThrow();
      expect(await fs.readFile(target, 'utf8')).toBe('old');
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });

  it('retries while the file is locked and then succeeds', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'agy-atomic-'));
    try {
      const target = path.join(dir, 'file.txt');
      const tmp = path.join(dir, '.tmp-file.txt');
      await fs.writeFile(target, 'old');
      await fs.writeFile(tmp, 'new');

      let attempts = 0;
      // The target is "locked" for the first two tries.
      const rename = async (from: string, to: string) => {
        attempts += 1;
        if (attempts <= 2) {
          throw Object.assign(new Error('locked'), { code: 'EBUSY' });
        }
        await fs.rename(from, to);
      };

      await renameWithRetry(tmp, target, { backoffMs: 1, rename });

      expect(attempts).toBe(3);
      expect(await fs.readFile(target, 'utf8')).toBe('new');
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });
});