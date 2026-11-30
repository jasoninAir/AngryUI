import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';

import {
  AppError,
  BinaryFileError,
  FileTooLargeError,
  NotFoundError,
  SecurityError,
  ValidationError,
} from '../src/errors.js';
import {
  assertPathWithinRoots,
  isBinaryBuffer,
  readSafeTextFile,
  validateSessionId,
} from '../src/security/pathGuard.js';

/* -------------------------------------------------------------------------- */
/* Helpers                                                                    */
/* -------------------------------------------------------------------------- */

/** Runs `promise` and returns the rejection reason, failing if it resolves. */
async function captureError(promise: Promise<unknown>): Promise<any> {
  try {
    await promise;
  } catch (err) {
    return err;
  }
  throw new Error('Expected the promise to reject, but it resolved');
}

/** Asserts the rejection is an AppError of the given class/code/status. */
function expectAppError(err: unknown, ctor: typeof AppError, code: string, status: number) {
  expect(err).toBeInstanceOf(AppError);
  expect(err).toBeInstanceOf(ctor);
  expect((err as AppError).code).toBe(code);
  expect((err as AppError).statusCode).toBe(status);
  expect((err as Error).message).toBeTruthy();
}

/* -------------------------------------------------------------------------- */
/* Fixtures                                                                   */
/* -------------------------------------------------------------------------- */

/**
 * Layout created under a fresh temp dir (all paths are already realpath'd,
 * which matters on macOS where os.tmpdir() is a symlink):
 *
 *   <tmp>/
 *     root/                       <- allowed root
 *       file.txt
 *       empty.txt
 *       unicode.txt               (CJK + emoji)
 *       binary.bin                (NUL bytes)
 *       large.txt                 (300 KB)
 *       sub/nested.txt
 *       realdir/inner.txt
 *       dirlink -> realdir
 *       filelink -> file.txt
 *       escape -> ../outside/secret.txt          (symlink escaping the root)
 *       broken-escape -> ../outside/missing.txt   (broken symlink escaping)
 *       inside-broken -> ./missing-inside.txt    (broken symlink staying inside)
 *       outside-escape-link -> /etc/hosts         (absolute symlink outside)
 *     root-evil/                  <- sibling directory sharing the root prefix
 *       secret.txt
 *     outside/
 *       secret.txt
 */
let tmp: string;
let root: string;
let sibling: string;
let outside: string;

beforeAll(async () => {
  const raw = await fs.mkdtemp(path.join(os.tmpdir(), 'agy-acp-security-'));
  tmp = await fs.realpath(raw);

  root = path.join(tmp, 'root');
  sibling = path.join(tmp, 'root-evil');
  outside = path.join(tmp, 'outside');

  await fs.mkdir(path.join(root, 'sub'), { recursive: true });
  await fs.mkdir(path.join(root, 'realdir'), { recursive: true });
  await fs.mkdir(sibling, { recursive: true });
  await fs.mkdir(outside, { recursive: true });

  await fs.writeFile(path.join(root, 'file.txt'), 'hello world\n', 'utf8');
  await fs.writeFile(path.join(root, 'empty.txt'), '', 'utf8');
  await fs.writeFile(path.join(root, 'unicode.txt'), '你好，世界 🌍 こんにちは', 'utf8');
  await fs.writeFile(path.join(root, 'binary.bin'), Buffer.from([0x41, 0x00, 0x42, 0x00]));
  await fs.writeFile(path.join(root, 'large.txt'), 'x'.repeat(300 * 1024), 'utf8');
  await fs.writeFile(path.join(root, 'sub', 'nested.txt'), 'nested content', 'utf8');
  await fs.writeFile(path.join(root, 'realdir', 'inner.txt'), 'inner content', 'utf8');
  await fs.writeFile(path.join(sibling, 'secret.txt'), 'sibling secret', 'utf8');
  await fs.writeFile(path.join(outside, 'secret.txt'), 'outside secret', 'utf8');

  await fs.symlink(path.join(root, 'realdir'), path.join(root, 'dirlink'), 'dir');
  await fs.symlink(path.join(root, 'file.txt'), path.join(root, 'filelink'), 'file');
  await fs.symlink(path.join(outside, 'secret.txt'), path.join(root, 'escape'), 'file');
  await fs.symlink(path.join(outside, 'missing.txt'), path.join(root, 'broken-escape'), 'file');
  await fs.symlink(path.join(root, 'missing-inside.txt'), path.join(root, 'inside-broken'), 'file');
  await fs.symlink('/etc/hosts', path.join(root, 'outside-escape-link'), 'file');
});

afterAll(async () => {
  if (tmp) {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

/* -------------------------------------------------------------------------- */
/* validateSessionId                                                          */
/* -------------------------------------------------------------------------- */

describe('validateSessionId', () => {
  it('accepts alphanumeric session ids', () => {
    expect(validateSessionId('abc123')).toBe('abc123');
    expect(validateSessionId('a')).toBe('a');
    expect(validateSessionId('A1')).toBe('A1');
  });

  it('accepts dashes and underscores', () => {
    expect(validateSessionId('session-01_abc')).toBe('session-01_abc');
    expect(validateSessionId('_-_-')).toBe('_-_-');
  });

  it('returns the exact same string instance', () => {
    const id = 'session-xyz_123';
    expect(validateSessionId(id)).toBe(id);
  });

  it('accepts the maximum length of 128 characters', () => {
    const id = 'a'.repeat(128);
    expect(validateSessionId(id)).toBe(id);
  });

  it('rejects ids longer than 128 characters', async () => {
    const err = await captureError(Promise.resolve().then(() => validateSessionId('a'.repeat(129))));
    expectAppError(err, ValidationError, 'VALIDATION_ERROR', 400);
    expect(err.message).toMatch(/invalid session id/i);
  });

  it('rejects an empty string', async () => {
    const err = await captureError(Promise.resolve().then(() => validateSessionId('')));
    expectAppError(err, ValidationError, 'VALIDATION_ERROR', 400);
  });

  it('rejects path traversal sequences', async () => {
    for (const bad of ['..', '../etc/passwd', 'a/b', 'a\\b', 'a/b/c']) {
      const err = await captureError(Promise.resolve().then(() => validateSessionId(bad)));
      expectAppError(err, ValidationError, 'VALIDATION_ERROR', 400);
    }
  });

  it('rejects characters outside the safe identifier set', async () => {
    const bad = [
      'a b',
      'a.b',
      'a:b',
      'a*',
      'a?',
      'a$',
      'a!',
      'a@b',
      'a#b',
      'a+b',
      'a%b',
      'a;b',
      'a,b',
      "a'b",
      '"a"',
      'a(b)',
      'a[b]',
      'a{b}',
      'a|b',
      'a<b>',
      'a&b',
      'a=b',
      'a~b',
      'a^b',
      'a`b',
    ];
    for (const value of bad) {
      const err = await captureError(Promise.resolve().then(() => validateSessionId(value)));
      expectAppError(err, ValidationError, 'VALIDATION_ERROR', 400);
    }
  });

  it('rejects whitespace-only and whitespace-padded ids', async () => {
    for (const bad of [' ', '\t', '\n', ' abc', 'abc ', 'abc\n']) {
      const err = await captureError(Promise.resolve().then(() => validateSessionId(bad)));
      expectAppError(err, ValidationError, 'VALIDATION_ERROR', 400);
    }
  });

  it('rejects ids containing NUL bytes', async () => {
    const err = await captureError(Promise.resolve().then(() => validateSessionId('abc\0def')));
    expectAppError(err, ValidationError, 'VALIDATION_ERROR', 400);
  });

  it('rejects non-string inputs', async () => {
    for (const bad of [undefined, null, 42, {}, [], true, Symbol('s')]) {
      const err = await captureError(Promise.resolve().then(() => validateSessionId(bad as any)));
      expectAppError(err, ValidationError, 'VALIDATION_ERROR', 400);
    }
  });
});

/* -------------------------------------------------------------------------- */
/* assertPathWithinRoots                                                      */
/* -------------------------------------------------------------------------- */

describe('assertPathWithinRoots', () => {
  describe('happy paths', () => {
    it('resolves a file that lives directly inside an allowed root', async () => {
      const target = path.join(root, 'file.txt');
      await expect(assertPathWithinRoots(target, [root])).resolves.toBe(target);
    });

    it('resolves a nested file inside an allowed root', async () => {
      const target = path.join(root, 'sub', 'nested.txt');
      await expect(assertPathWithinRoots(target, [root])).resolves.toBe(target);
    });

    it('allows the root directory itself', async () => {
      await expect(assertPathWithinRoots(root, [root])).resolves.toBe(root);
    });

    it('allows a directory inside the root', async () => {
      const target = path.join(root, 'sub');
      await expect(assertPathWithinRoots(target, [root])).resolves.toBe(target);
    });

    it('accepts multiple allowed roots', async () => {
      const target = path.join(sibling, 'secret.txt');
      await expect(assertPathWithinRoots(target, [root, sibling])).resolves.toBe(target);
    });

    it('accepts a root configured with a trailing separator', async () => {
      const target = path.join(root, 'file.txt');
      await expect(assertPathWithinRoots(target, [`${root}${path.sep}`])).resolves.toBe(target);
    });

    it('resolves symlinks that stay inside the root', async () => {
      const target = path.join(root, 'filelink');
      await expect(assertPathWithinRoots(target, [root])).resolves.toBe(path.join(root, 'file.txt'));
    });

    it('resolves a file reached through a symlinked directory inside the root', async () => {
      const target = path.join(root, 'dirlink', 'inner.txt');
      await expect(assertPathWithinRoots(target, [root])).resolves.toBe(
        path.join(root, 'realdir', 'inner.txt'),
      );
    });

    it.skipIf(process.platform === 'win32')(
      'treats the filesystem root as an allowed root for any path',
      async () => {
        // On macOS `/etc` is a symlink to `/private/etc`, so compare against
        // the realpath. Windows has no single filesystem root, so the check
        // does not apply there.
        const realEtc = await fs.realpath('/etc');
        await expect(assertPathWithinRoots('/etc', [path.sep])).resolves.toBe(realEtc);
      },
    );
  });

  describe('input validation', () => {
    it('rejects an empty target path', async () => {
      const err = await captureError(assertPathWithinRoots('', [root]));
      expectAppError(err, ValidationError, 'VALIDATION_ERROR', 400);
      expect(err.message).toMatch(/must not be empty/i);
    });

    it('rejects a whitespace-only target path', async () => {
      const err = await captureError(assertPathWithinRoots('   ', [root]));
      expectAppError(err, ValidationError, 'VALIDATION_ERROR', 400);
    });

    it('rejects non-string target paths', async () => {
      for (const bad of [undefined, null, 42, {}]) {
        const err = await captureError(assertPathWithinRoots(bad as any, [root]));
        expectAppError(err, ValidationError, 'VALIDATION_ERROR', 400);
      }
    });

    it('rejects target paths containing a NUL byte', async () => {
      const err = await captureError(assertPathWithinRoots(`${root}/file.txt\0.png`, [root]));
      expectAppError(err, SecurityError, 'SECURITY_ERROR', 403);
      expect(err.message).toMatch(/nul/i);
    });
  });

  describe('allowed root configuration', () => {
    it('rejects an empty allowed roots list', async () => {
      const err = await captureError(assertPathWithinRoots(path.join(root, 'file.txt'), []));
      expectAppError(err, SecurityError, 'SECURITY_ERROR', 403);
      expect(err.message).toMatch(/no allowed root directories configured/i);
    });

    it('rejects a non-array allowed roots value', async () => {
      const err = await captureError(
        assertPathWithinRoots(path.join(root, 'file.txt'), undefined as any),
      );
      expectAppError(err, SecurityError, 'SECURITY_ERROR', 403);
    });

    it('rejects when none of the configured roots exist', async () => {
      const err = await captureError(
        assertPathWithinRoots(path.join(root, 'file.txt'), [path.join(tmp, 'does-not-exist')]),
      );
      expectAppError(err, SecurityError, 'SECURITY_ERROR', 403);
      expect(err.message).toMatch(/no accessible allowed root directories exist/i);
    });

    it('ignores non-existent roots but still uses the existing ones', async () => {
      const target = path.join(root, 'file.txt');
      await expect(
        assertPathWithinRoots(target, [path.join(tmp, 'missing-root'), root]),
      ).resolves.toBe(target);
    });

    it('ignores roots containing a NUL byte', async () => {
      const err = await captureError(assertPathWithinRoots(path.join(root, 'file.txt'), ['\0bad']));
      expectAppError(err, SecurityError, 'SECURITY_ERROR', 403);
      expect(err.message).toMatch(/no accessible allowed root directories exist/i);
    });
  });

  describe('path traversal', () => {
    it('rejects a "../" traversal that escapes the root', async () => {
      const target = path.join(root, '..', 'outside', 'secret.txt');
      const err = await captureError(assertPathWithinRoots(target, [root]));
      expectAppError(err, SecurityError, 'SECURITY_ERROR', 403);
      expect(err.message).toMatch(/outside allowed roots/i);
    });

    it('rejects a deep "../" traversal that escapes the root', async () => {
      const target = path.join(root, 'sub', '..', '..', 'outside', 'secret.txt');
      const err = await captureError(assertPathWithinRoots(target, [root]));
      expectAppError(err, SecurityError, 'SECURITY_ERROR', 403);
    });

    it('rejects an absolute path outside the root', async () => {
      const err = await captureError(assertPathWithinRoots(path.join(outside, 'secret.txt'), [root]));
      expectAppError(err, SecurityError, 'SECURITY_ERROR', 403);
    });

    it('allows a traversal that normalises back inside the root', async () => {
      // `root/../outside/../root/file.txt` normalises to a path inside the root.
      const target = path.join(root, '..', 'outside', '..', 'root', 'file.txt');
      await expect(assertPathWithinRoots(target, [root])).resolves.toBe(path.join(root, 'file.txt'));
    });

    it('rejects a non-existent target whose ancestors are all outside the root', async () => {
      const target = path.join(root, '..', 'brand-new-dir', 'file.txt');
      const err = await captureError(assertPathWithinRoots(target, [root]));
      expectAppError(err, SecurityError, 'SECURITY_ERROR', 403);
      expect(err.message).toMatch(/escapes allowed root directories|outside allowed roots/i);
    });
  });

  describe('sibling prefix trap', () => {
    it('does not treat a sibling directory sharing the root prefix as inside the root', async () => {
      const target = path.join(sibling, 'secret.txt');
      const err = await captureError(assertPathWithinRoots(target, [root]));
      expectAppError(err, SecurityError, 'SECURITY_ERROR', 403);
      expect(err.message).toMatch(/outside allowed roots/i);
    });

    it('does not treat the sibling directory itself as inside the root', async () => {
      const err = await captureError(assertPathWithinRoots(sibling, [root]));
      expectAppError(err, SecurityError, 'SECURITY_ERROR', 403);
    });

    it('rejects a sibling-prefix path that does not exist either', async () => {
      const target = path.join(sibling, 'nope.txt');
      const err = await captureError(assertPathWithinRoots(target, [root]));
      expectAppError(err, SecurityError, 'SECURITY_ERROR', 403);
    });

    it('allows the sibling when it is explicitly listed as a root', async () => {
      const target = path.join(sibling, 'secret.txt');
      await expect(assertPathWithinRoots(target, [sibling])).resolves.toBe(target);
    });
  });

  describe('symlink escapes', () => {
    it('rejects a symlink inside the root that points outside of it', async () => {
      const target = path.join(root, 'escape');
      const err = await captureError(assertPathWithinRoots(target, [root]));
      expectAppError(err, SecurityError, 'SECURITY_ERROR', 403);
      expect(err.message).toMatch(/outside allowed roots/i);
    });

    it('rejects a symlink that points outside via an absolute path', async () => {
      const target = path.join(root, 'outside-escape-link');
      const err = await captureError(assertPathWithinRoots(target, [root]));
      expectAppError(err, SecurityError, 'SECURITY_ERROR', 403);
    });

    it('rejects a broken symlink whose target is outside the root', async () => {
      const target = path.join(root, 'broken-escape');
      const err = await captureError(assertPathWithinRoots(target, [root]));
      expectAppError(err, SecurityError, 'SECURITY_ERROR', 403);
      expect(err.message).toMatch(/escapes allowed root directories/i);
    });

    it('rejects a broken symlink whose target is outside the root even with allowNonExistentLeaf', async () => {
      const target = path.join(root, 'broken-escape');
      const err = await captureError(
        assertPathWithinRoots(target, [root], { allowNonExistentLeaf: true }),
      );
      expectAppError(err, SecurityError, 'SECURITY_ERROR', 403);
    });

    it('allows a broken symlink whose target stays inside the root', async () => {
      const target = path.join(root, 'inside-broken');
      const err = await captureError(assertPathWithinRoots(target, [root]));
      expectAppError(err, NotFoundError, 'NOT_FOUND', 404);
    });

    it('rejects a symlinked directory chain that escapes the root', async () => {
      const target = path.join(root, 'escape', 'secret.txt');
      const err = await captureError(assertPathWithinRoots(target, [root]));
      expectAppError(err, SecurityError, 'SECURITY_ERROR', 403);
    });
  });

  describe('non-existent leaf', () => {
    it('throws NotFoundError when allowNonExistentLeaf is not set', async () => {
      const target = path.join(root, 'missing.txt');
      const err = await captureError(assertPathWithinRoots(target, [root]));
      expectAppError(err, NotFoundError, 'NOT_FOUND', 404);
      expect(err.message).toMatch(/does not exist/i);
    });

    it('returns the resolved path when allowNonExistentLeaf is set', async () => {
      const target = path.join(root, 'missing.txt');
      await expect(
        assertPathWithinRoots(target, [root], { allowNonExistentLeaf: true }),
      ).resolves.toBe(target);
    });

    it('returns a nested non-existent path when allowNonExistentLeaf is set', async () => {
      const target = path.join(root, 'new-dir', 'sub', 'file.txt');
      await expect(
        assertPathWithinRoots(target, [root], { allowNonExistentLeaf: true }),
      ).resolves.toBe(target);
    });

    it('resolves symlinked parents for a non-existent leaf', async () => {
      const target = path.join(root, 'dirlink', 'new.txt');
      await expect(
        assertPathWithinRoots(target, [root], { allowNonExistentLeaf: true }),
      ).resolves.toBe(path.join(root, 'realdir', 'new.txt'));
    });

    it('still rejects an escaping non-existent leaf when allowNonExistentLeaf is set', async () => {
      const target = path.join(root, '..', 'outside', 'missing.txt');
      const err = await captureError(
        assertPathWithinRoots(target, [root], { allowNonExistentLeaf: true }),
      );
      expectAppError(err, SecurityError, 'SECURITY_ERROR', 403);
    });

    it('does not leak existence information for paths outside the roots', async () => {
      // An existing file outside the roots is rejected with a security error…
      const existing = await captureError(
        assertPathWithinRoots(path.join(outside, 'secret.txt'), [root], {
          allowNonExistentLeaf: true,
        }),
      );
      expectAppError(existing, SecurityError, 'SECURITY_ERROR', 403);

      // …and so is a non-existent one: the error must not reveal whether it exists.
      const missing = await captureError(
        assertPathWithinRoots(path.join(outside, 'missing.txt'), [root], {
          allowNonExistentLeaf: true,
        }),
      );
      expectAppError(missing, SecurityError, 'SECURITY_ERROR', 403);
    });
  });
});

/* -------------------------------------------------------------------------- */
/* isBinaryBuffer                                                             */
/* -------------------------------------------------------------------------- */

describe('isBinaryBuffer', () => {
  it('returns false for plain ASCII text', () => {
    expect(isBinaryBuffer(Buffer.from('hello world', 'utf8'))).toBe(false);
  });

  it('returns false for an empty buffer', () => {
    expect(isBinaryBuffer(Buffer.alloc(0))).toBe(false);
  });

  it('returns false for valid UTF-8 CJK text', () => {
    expect(isBinaryBuffer(Buffer.from('你好，世界', 'utf8'))).toBe(false);
    expect(isBinaryBuffer(Buffer.from('こんにちは한국어', 'utf8'))).toBe(false);
  });

  it('returns false for UTF-8 emoji (multi-byte code points)', () => {
    expect(isBinaryBuffer(Buffer.from('🌍🚀', 'utf8'))).toBe(false);
  });

  it('returns false for text with a UTF-8 BOM', () => {
    expect(isBinaryBuffer(Buffer.from([0xef, 0xbb, 0xbf, 0x61]))).toBe(false);
  });

  it('returns true when a NUL byte is present', () => {
    expect(isBinaryBuffer(Buffer.from([0x41, 0x00, 0x42]))).toBe(true);
    expect(isBinaryBuffer(Buffer.from('abc\0def', 'utf8'))).toBe(true);
  });

  it('returns true for a buffer consisting only of NUL bytes', () => {
    expect(isBinaryBuffer(Buffer.alloc(64, 0))).toBe(true);
  });

  it('returns true for invalid UTF-8 byte sequences', () => {
    expect(isBinaryBuffer(Buffer.from([0xff, 0xfe, 0xfd]))).toBe(true);
    expect(isBinaryBuffer(Buffer.from([0xc3, 0x28]))).toBe(true);
  });

  it('returns true for an encoded lone surrogate', () => {
    expect(isBinaryBuffer(Buffer.from([0xed, 0xa0, 0x80]))).toBe(true);
  });

  it('returns true for UTF-16LE content (NUL bytes between ASCII chars)', () => {
    expect(isBinaryBuffer(Buffer.from('hello', 'utf16le'))).toBe(true);
  });

  it('detects a NUL byte inside the scanned window', () => {
    const buf = Buffer.concat([Buffer.from('a'.repeat(100)), Buffer.from([0]), Buffer.from('b')]);
    expect(isBinaryBuffer(buf)).toBe(true);
  });

  it('only scans the first 8192 bytes for NUL bytes', () => {
    // A NUL byte beyond the 8 KiB scan window is not detected by the byte scan;
    // NUL is still valid UTF-8, so such a buffer is not reported as binary.
    const buf = Buffer.concat([Buffer.from('a'.repeat(8192)), Buffer.from([0])]);
    expect(buf.length).toBe(8193);
    expect(isBinaryBuffer(buf)).toBe(false);
  });

  it('still detects invalid UTF-8 beyond the NUL scan window', () => {
    const buf = Buffer.concat([Buffer.from('a'.repeat(8192)), Buffer.from([0xff, 0xfe])]);
    expect(isBinaryBuffer(buf)).toBe(true);
  });
});

/* -------------------------------------------------------------------------- */
/* readSafeTextFile                                                           */
/* -------------------------------------------------------------------------- */

describe('readSafeTextFile', () => {
  it('reads a UTF-8 text file inside the root', async () => {
    const target = path.join(root, 'file.txt');
    const result = await readSafeTextFile(target, [root]);
    expect(result.content).toBe('hello world\n');
    expect(result.size).toBe(Buffer.byteLength('hello world\n', 'utf8'));
    expect(result.resolvedPath).toBe(target);
  });

  it('reads an empty file without treating it as binary', async () => {
    const result = await readSafeTextFile(path.join(root, 'empty.txt'), [root]);
    expect(result.content).toBe('');
    expect(result.size).toBe(0);
  });

  it('preserves CJK and emoji content byte-for-byte', async () => {
    const text = '你好，世界 🌍 こんにちは';
    const result = await readSafeTextFile(path.join(root, 'unicode.txt'), [root]);
    expect(result.content).toBe(text);
    expect(result.size).toBe(Buffer.byteLength(text, 'utf8'));
    expect(result.size).toBeGreaterThan(text.length);
  });

  it('reads a file through a symlink that stays inside the root', async () => {
    const result = await readSafeTextFile(path.join(root, 'filelink'), [root]);
    expect(result.content).toBe('hello world\n');
    expect(result.resolvedPath).toBe(path.join(root, 'file.txt'));
  });

  it('reads a nested file inside the root', async () => {
    const result = await readSafeTextFile(path.join(root, 'sub', 'nested.txt'), [root]);
    expect(result.content).toBe('nested content');
  });

  it('enforces the size cap', async () => {
    const target = path.join(root, 'large.txt');
    const err = await captureError(readSafeTextFile(target, [root], 1024));
    expectAppError(err, FileTooLargeError, 'FILE_TOO_LARGE', 413);
    expect(err.message).toMatch(/exceeds 1024 bytes limit/i);
  });

  it('allows a file whose size is exactly the limit', async () => {
    const target = path.join(root, 'sub', 'nested.txt');
    const size = (await fs.stat(target)).size;
    const result = await readSafeTextFile(target, [root], size);
    expect(result.content).toBe('nested content');
    expect(result.size).toBe(size);
  });

  it('enforces the default 256 KiB size cap', async () => {
    const err = await captureError(readSafeTextFile(path.join(root, 'large.txt'), [root]));
    expectAppError(err, FileTooLargeError, 'FILE_TOO_LARGE', 413);
    expect(err.message).toMatch(/exceeds 262144 bytes limit/i);
  });

  it('rejects binary files', async () => {
    const err = await captureError(readSafeTextFile(path.join(root, 'binary.bin'), [root]));
    expectAppError(err, BinaryFileError, 'BINARY_FILE', 400);
    expect(err.message).toMatch(/binary/i);
  });

  it('rejects directories', async () => {
    const err = await captureError(readSafeTextFile(path.join(root, 'sub'), [root]));
    expectAppError(err, ValidationError, 'VALIDATION_ERROR', 400);
    expect(err.message).toMatch(/not a regular file/i);
  });

  it('rejects the root directory itself', async () => {
    const err = await captureError(readSafeTextFile(root, [root]));
    expectAppError(err, ValidationError, 'VALIDATION_ERROR', 400);
  });

  it('throws NotFoundError for a missing file', async () => {
    const err = await captureError(readSafeTextFile(path.join(root, 'missing.txt'), [root]));
    expectAppError(err, NotFoundError, 'NOT_FOUND', 404);
  });

  it('rejects paths outside the allowed roots', async () => {
    const err = await captureError(readSafeTextFile(path.join(outside, 'secret.txt'), [root]));
    expectAppError(err, SecurityError, 'SECURITY_ERROR', 403);
  });

  it('rejects traversal out of the allowed roots', async () => {
    const err = await captureError(
      readSafeTextFile(path.join(root, '..', 'outside', 'secret.txt'), [root]),
    );
    expectAppError(err, SecurityError, 'SECURITY_ERROR', 403);
  });

  it('rejects symlink escapes out of the allowed roots', async () => {
    const err = await captureError(readSafeTextFile(path.join(root, 'escape'), [root]));
    expectAppError(err, SecurityError, 'SECURITY_ERROR', 403);
  });

  it('rejects an empty target path', async () => {
    const err = await captureError(readSafeTextFile('', [root]));
    expectAppError(err, ValidationError, 'VALIDATION_ERROR', 400);
  });

  it('rejects a target path containing a NUL byte', async () => {
    const err = await captureError(readSafeTextFile(`${root}/file.txt\0`, [root]));
    expectAppError(err, SecurityError, 'SECURITY_ERROR', 403);
  });
});
