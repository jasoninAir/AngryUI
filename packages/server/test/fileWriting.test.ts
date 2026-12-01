import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ConfigStore } from '../src/config/configStore.js';
import { DiffArtifactService } from '../src/diff/diffArtifactService.js';
import {
  ConflictError,
  FileTooLargeError,
  SecurityError,
  ValidationError,
} from '../src/errors.js';
import { hashContent, writeSafeTextFile } from '../src/security/pathGuard.js';
import { WorkspaceRegistry } from '../src/workspace/workspaceRegistry.js';

describe('writeSafeTextFile', () => {
  let tmpRoot: string;
  let allowedRoot: string;
  let outsideRoot: string;

  beforeEach(async () => {
    tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'agy-acp-write-test-'));
    allowedRoot = path.join(tmpRoot, 'allowed');
    outsideRoot = path.join(tmpRoot, 'outside');
    await fs.mkdir(allowedRoot, { recursive: true });
    await fs.mkdir(outsideRoot, { recursive: true });
  });

  afterEach(async () => {
    await fs.rm(tmpRoot, { recursive: true, force: true });
  });

  it('writes the file and reports size and hash', async () => {
    const target = path.join(allowedRoot, 'note.md');
    await fs.writeFile(target, 'old');

    const result = await writeSafeTextFile(target, [allowedRoot], 'new content');

    expect(result.size).toBe(Buffer.byteLength('new content'));
    expect(result.hash).toBe(hashContent('new content'));
    expect(await fs.readFile(target, 'utf8')).toBe('new content');
  });

  it('refuses to write outside the allowed roots', async () => {
    const target = path.join(outsideRoot, 'secret.txt');
    await fs.writeFile(target, 'keep');

    await expect(writeSafeTextFile(target, [allowedRoot], 'overwritten')).rejects.toBeInstanceOf(
      SecurityError,
    );
    expect(await fs.readFile(target, 'utf8')).toBe('keep');
  });

  it('refuses content above the byte limit and leaves the file untouched', async () => {
    const target = path.join(allowedRoot, 'big.txt');
    await fs.writeFile(target, 'keep');

    await expect(
      writeSafeTextFile(target, [allowedRoot], 'x'.repeat(100), { maxBytes: 10 }),
    ).rejects.toBeInstanceOf(FileTooLargeError);
    expect(await fs.readFile(target, 'utf8')).toBe('keep');
  });

  it('rejects the write when the file changed since it was read', async () => {
    const target = path.join(allowedRoot, 'shared.py');
    await fs.writeFile(target, 'original');

    await expect(
      writeSafeTextFile(target, [allowedRoot], 'mine', { baseHash: hashContent('original') }),
    ).resolves.toMatchObject({ size: 4 });

    await expect(
      writeSafeTextFile(target, [allowedRoot], 'mine', { baseHash: hashContent('original') }),
    ).rejects.toBeInstanceOf(ConflictError);
    expect(await fs.readFile(target, 'utf8')).toBe('mine');
  });

  it('keeps the original file mode and leaves no temporary files behind', async () => {
    const target = path.join(allowedRoot, 'secret.sh');
    await fs.writeFile(target, 'old', { mode: 0o600 });
    await fs.chmod(target, 0o600);

    await writeSafeTextFile(target, [allowedRoot], 'new');

    const stat = await fs.stat(target);
    // NTFS has no POSIX permission bits.
    if (process.platform !== 'win32') {
      expect(stat.mode & 0o777).toBe(0o600);
    }
    expect((await fs.readdir(allowedRoot)).filter((name) => name.startsWith('.agy-acp-tmp'))).toEqual(
      [],
    );
  });
});

describe('WorkspaceRegistry.writeWorkspaceFile', () => {
  let tmpRoot: string;
  let allowedRoot: string;
  let registry: WorkspaceRegistry;

  beforeEach(async () => {
    tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'agy-acp-wswrite-test-'));
    allowedRoot = path.join(tmpRoot, 'allowed');
    await fs.mkdir(path.join(allowedRoot, 'sub'), { recursive: true });
    const configStore = new ConfigStore(path.join(tmpRoot, 'cfg', 'config.json'));
    registry = new WorkspaceRegistry(configStore, { defaultAllowedRoots: [allowedRoot] });
  });

  afterEach(async () => {
    await fs.rm(tmpRoot, { recursive: true, force: true });
  });

  it('round-trips a file through read, write and read again', async () => {
    await fs.writeFile(path.join(allowedRoot, 'sub', 'app.py'), 'print(1)\n');

    const preview = await registry.readWorkspaceFilePreview([allowedRoot], 0, 'sub/app.py');
    expect(preview.content).toBe('print(1)\n');
    expect(preview.hash).toBe(hashContent('print(1)\n'));

    const written = await registry.writeWorkspaceFile(
      [allowedRoot],
      0,
      'sub/app.py',
      'print(2)\n',
      preview.hash,
    );
    expect(written.relativePath).toBe('sub/app.py');
    expect(written.size).toBe(9);

    const reread = await registry.readWorkspaceFilePreview([allowedRoot], 0, 'sub/app.py');
    expect(reread.content).toBe('print(2)\n');
  });

  it('rejects a stale base hash', async () => {
    await fs.writeFile(path.join(allowedRoot, 'a.txt'), 'one');
    const preview = await registry.readWorkspaceFilePreview([allowedRoot], 0, 'a.txt');
    await fs.writeFile(path.join(allowedRoot, 'a.txt'), 'two');

    await expect(
      registry.writeWorkspaceFile([allowedRoot], 0, 'a.txt', 'three', preview.hash),
    ).rejects.toBeInstanceOf(ConflictError);
    expect(await fs.readFile(path.join(allowedRoot, 'a.txt'), 'utf8')).toBe('two');
  });

  it('blocks .system_generated and invalid root indexes', async () => {
    await fs.mkdir(path.join(allowedRoot, '.system_generated'), { recursive: true });
    await fs.writeFile(path.join(allowedRoot, '.system_generated', 'x.txt'), 'secret');

    await expect(
      registry.writeWorkspaceFile([allowedRoot], 0, '.system_generated/x.txt', 'leak'),
    ).rejects.toBeInstanceOf(SecurityError);
    await expect(
      registry.writeWorkspaceFile([allowedRoot], 5, 'a.txt', 'x'),
    ).rejects.toBeInstanceOf(ValidationError);
  });

  it('refuses writes that escape the workspace root', async () => {
    const outside = path.join(tmpRoot, 'outside.txt');
    await fs.writeFile(outside, 'keep');

    await expect(
      registry.writeWorkspaceFile([allowedRoot], 0, '../outside.txt', 'overwritten'),
    ).rejects.toBeInstanceOf(SecurityError);
    expect(await fs.readFile(outside, 'utf8')).toBe('keep');
  });
});

describe('DiffArtifactService.writeArtifact', () => {
  let tmpRoot: string;
  let service: DiffArtifactService;

  beforeEach(async () => {
    tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'agy-acp-artwrite-test-'));
    service = new DiffArtifactService({ brainBaseDir: path.join(tmpRoot, 'brain') });
    await fs.mkdir(path.join(tmpRoot, 'brain', 'sess-1'), { recursive: true });
  });

  afterEach(async () => {
    await fs.rm(tmpRoot, { recursive: true, force: true });
  });

  it('round-trips an artifact through read, write and read again', async () => {
    const artifactPath = path.join(tmpRoot, 'brain', 'sess-1', 'report.md');
    await fs.writeFile(artifactPath, '# old\n');

    const artifact = await service.readArtifact('sess-1', 'report.md');
    expect(artifact.hash).toBe(hashContent('# old\n'));

    const written = await service.writeArtifact('sess-1', 'report.md', '# new\n', artifact.hash);
    expect(written.relativePath).toBe('report.md');

    const reread = await service.readArtifact('sess-1', 'report.md');
    expect(reread.content).toBe('# new\n');
    expect(reread.hash).toBe(hashContent('# new\n'));
  });

  it('rejects a stale base hash', async () => {
    const artifactPath = path.join(tmpRoot, 'brain', 'sess-1', 'notes.txt');
    await fs.writeFile(artifactPath, 'one');
    const artifact = await service.readArtifact('sess-1', 'notes.txt');
    await fs.writeFile(artifactPath, 'two');

    await expect(
      service.writeArtifact('sess-1', 'notes.txt', 'three', artifact.hash),
    ).rejects.toBeInstanceOf(ConflictError);
    expect(await fs.readFile(artifactPath, 'utf8')).toBe('two');
  });

  it('blocks path traversal and .system_generated artifacts', async () => {
    await expect(service.writeArtifact('sess-1', '../escape.txt', 'x')).rejects.toBeInstanceOf(
      SecurityError,
    );
    await expect(
      service.writeArtifact('sess-1', '.system_generated/x.txt', 'x'),
    ).rejects.toBeInstanceOf(SecurityError);
  });
});

describe('line endings', () => {
  let tmpRoot: string;
  let allowedRoot: string;

  beforeEach(async () => {
    tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'agy-acp-eol-test-'));
    allowedRoot = path.join(tmpRoot, 'allowed');
    await fs.mkdir(allowedRoot, { recursive: true });
  });

  afterEach(async () => {
    await fs.rm(tmpRoot, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  });

  it('keeps the CRLF ending of a Windows file when the editor sends LF', async () => {
    const target = path.join(allowedRoot, 'windows.ts');
    await fs.writeFile(target, 'const a = 1;\r\nconst b = 2;\r\n');

    await writeSafeTextFile(target, [allowedRoot], 'const a = 1;\nconst b = 3;\n', {
      preserveLineEnding: true,
    });

    expect(await fs.readFile(target, 'utf8')).toBe('const a = 1;\r\nconst b = 3;\r\n');
  });

  it('keeps the LF ending of a Unix file', async () => {
    const target = path.join(allowedRoot, 'unix.ts');
    await fs.writeFile(target, 'const a = 1;\n');

    await writeSafeTextFile(target, [allowedRoot], 'const a = 2;\n', {
      preserveLineEnding: true,
    });

    expect(await fs.readFile(target, 'utf8')).toBe('const a = 2;\n');
  });

  it('rejects a stale hash even when the line ending is preserved', async () => {
    const target = path.join(allowedRoot, 'stale.ts');
    await fs.writeFile(target, 'a\r\n');

    await expect(
      writeSafeTextFile(target, [allowedRoot], 'b\n', {
        baseHash: hashContent('something else'),
        preserveLineEnding: true,
      }),
    ).rejects.toBeInstanceOf(ConflictError);
    expect(await fs.readFile(target, 'utf8')).toBe('a\r\n');
  });
});
