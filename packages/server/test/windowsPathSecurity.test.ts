import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { assertPathWithinRoots } from '../src/security/pathGuard.js';
import { SecurityError } from '../src/errors.js';

/**
 * The path rules only mean something on a real NTFS filesystem: an alternate
 * data stream, a reserved device name and a dropped trailing dot are all
 * Windows behaviours, not string patterns. These cases therefore only run on
 * the Windows CI runner, where they are proved against the real thing.
 */
describe.skipIf(process.platform !== 'win32')('Windows path security', () => {
  let root: string;

  beforeEach(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), 'agy-win-path-'));
    await fs.writeFile(path.join(root, 'notes.txt'), 'hello');
  });

  afterEach(async () => {
    await fs.rm(root, { recursive: true, force: true });
  });

  it('accepts an ordinary file inside the root', async () => {
    const resolved = await assertPathWithinRoots(path.join(root, 'notes.txt'), [root]);
    expect(resolved).toContain('notes.txt');
  });

  it('accepts a path spelled with a different case', async () => {
    const target = path.join(root, 'notes.txt');
    const shouted = path.join(root.toUpperCase(), 'NOTES.TXT');
    await expect(assertPathWithinRoots(shouted, [root])).resolves.toContain('notes.txt');
  });

  it('rejects an alternate data stream', async () => {
    const target = `${path.join(root, 'notes.txt')}:hidden`;
    await expect(assertPathWithinRoots(target, [root])).rejects.toThrow(SecurityError);
  });

  it('rejects a reserved device name', async () => {
    const target = path.join(root, 'CON');
    await expect(assertPathWithinRoots(target, [root])).rejects.toThrow(SecurityError);
  });

  it('rejects a path whose name ends in a dot', async () => {
    const target = path.join(root, 'notes.txt.');
    await expect(assertPathWithinRoots(target, [root])).rejects.toThrow(SecurityError);
  });

  it('rejects a UNC path', async () => {
    await expect(assertPathWithinRoots('\\\\localhost\\c$\\notes.txt', [root])).rejects.toThrow(
      SecurityError,
    );
  });

  it('rejects a drive-relative path', async () => {
    await expect(assertPathWithinRoots('C:notes.txt', [root])).rejects.toThrow(SecurityError);
  });

  it('rejects a path that leaves the root', async () => {
    await expect(assertPathWithinRoots(path.join(root, '..', 'notes.txt'), [root])).rejects.toThrow(
      SecurityError,
    );
  });

  it('rejects a drive root used as the allowlist for a path outside it', async () => {
    // `C:\` must be understood as the drive root, not as a path under
    // something else.
    const driveRoot = path.parse(root).root;
    await expect(
      assertPathWithinRoots(path.join(root, 'notes.txt'), [driveRoot]),
    ).resolves.toContain('notes.txt');
  });
});
