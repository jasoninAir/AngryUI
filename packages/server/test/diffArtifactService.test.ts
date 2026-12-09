import { execFile } from 'node:child_process';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { promisify } from 'node:util';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { DiffArtifactService, MAX_ARTIFACT_BYTES, MAX_DIFF_LINES } from '../src/diff/diffArtifactService.js';
import { FileTooLargeError, SecurityError } from '../src/errors.js';

const execFileAsync = promisify(execFile);

async function git(cwd: string, args: string[]): Promise<void> {
  await execFileAsync('git', args, {
    cwd,
    shell: false,
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: 'Test User',
      GIT_AUTHOR_EMAIL: 'test@example.com',
      GIT_COMMITTER_NAME: 'Test User',
      GIT_COMMITTER_EMAIL: 'test@example.com',
    },
  });
}

describe('DiffArtifactService', () => {
  let tmpRoot: string;
  let service: DiffArtifactService;

  beforeEach(async () => {
    tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'agy-acp-diff-test-'));
    service = new DiffArtifactService({ brainBaseDir: path.join(tmpRoot, 'brain') });
  });

  afterEach(async () => {
    await fs.rm(tmpRoot, { recursive: true, force: true });
  });

  it('returns non-git summary safely when directory is not a git repo', async () => {
    const plainDir = path.join(tmpRoot, 'plain');
    await fs.mkdir(plainDir);
    const summary = await service.getDiffSummary(plainDir);
    expect(summary).toEqual({ isGitRepo: false, branch: null, files: [] });
  });

  it('handles unborn HEAD repositories cleanly', async () => {
    const repoDir = path.join(tmpRoot, 'unborn');
    await fs.mkdir(repoDir);
    await git(repoDir, ['init']);
    await fs.writeFile(path.join(repoDir, 'staged.txt'), 'line1\nline2\n');
    await git(repoDir, ['add', 'staged.txt']);
    await fs.writeFile(path.join(repoDir, 'untracked.txt'), 'hello\n');

    const summary = await service.getDiffSummary(repoDir);
    expect(summary.isGitRepo).toBe(true);
    expect(summary.files.find((f) => f.path === 'staged.txt')).toMatchObject({
      status: 'added',
      additions: 2,
      deletions: 0,
    });
    expect(summary.files.find((f) => f.path === 'untracked.txt')).toMatchObject({
      status: 'untracked',
      additions: 1,
      deletions: 0,
    });

    const stagedDiff = await service.getFileDiff(repoDir, 'staged.txt');
    expect(stagedDiff.diff).toContain('+line1');
    const untrackedDiff = await service.getFileDiff(repoDir, 'untracked.txt');
    expect(untrackedDiff.status).toBe('untracked');
    expect(untrackedDiff.diff).toContain('+hello');
  });

  it('computes diffs for modified, deleted, renamed, untracked, Chinese, and shell-metacharacter filenames', async () => {
    const repoDir = path.join(tmpRoot, 'repo');
    const outsideFile = path.join(tmpRoot, 'outside.txt');
    await fs.mkdir(repoDir);
    await fs.writeFile(outsideFile, 'secret');

    await git(repoDir, ['init']);
    await git(repoDir, ['config', 'core.quotePath', 'false']);
    await fs.writeFile(path.join(repoDir, 'mod.txt'), 'a\nb\n');
    await fs.writeFile(path.join(repoDir, 'del.txt'), 'remove me\n');
    await fs.writeFile(path.join(repoDir, 'old.txt'), 'same line\n');
    await git(repoDir, ['add', '.']);
    await git(repoDir, ['commit', '-m', 'init']);

    await fs.writeFile(path.join(repoDir, 'mod.txt'), 'a\nb-edited\nc\n');
    await fs.unlink(path.join(repoDir, 'del.txt'));
    await git(repoDir, ['mv', 'old.txt', 'renamed.txt']);
    await fs.writeFile(path.join(repoDir, '测试文档.md'), '# 标题\n内容\n');
    await fs.writeFile(path.join(repoDir, 'a$(id);b.txt'), 'safe content\n');
    await fs.writeFile(path.join(repoDir, '--output=evil'), 'flag-like name\n');
    await fs.symlink(outsideFile, path.join(repoDir, 'escape.txt'));

    const summary = await service.getDiffSummary(repoDir);
    expect(summary.isGitRepo).toBe(true);
    expect(summary.branch).toBeTruthy();

    expect(summary.files.find((f) => f.path === 'mod.txt')).toMatchObject({
      status: 'modified',
      additions: 2,
      deletions: 1,
    });
    expect(summary.files.find((f) => f.path === 'del.txt')).toMatchObject({
      status: 'deleted',
      deletions: 1,
    });
    expect(summary.files.find((f) => f.path === 'renamed.txt')).toMatchObject({
      status: 'renamed',
      oldPath: 'old.txt',
    });
    expect(summary.files.find((f) => f.path === '测试文档.md')).toMatchObject({
      status: 'untracked',
      additions: 2,
    });
    expect(summary.files.find((f) => f.path === 'a$(id);b.txt')).toMatchObject({
      status: 'untracked',
    });
    expect(summary.files.find((f) => f.path === '--output=evil')).toMatchObject({
      status: 'untracked',
    });

    const specialDiff = await service.getFileDiff(repoDir, 'a$(id);b.txt');
    expect(specialDiff.diff).toContain('+safe content');
    const flagDiff = await service.getFileDiff(repoDir, '--output=evil');
    expect(flagDiff.diff).toContain('+flag-like name');
    const cjkDiff = await service.getFileDiff(repoDir, '测试文档.md');
    expect(cjkDiff.diff).toContain('+# 标题');

    // Path traversal & symlink escapes rejected
    await expect(service.getFileDiff(repoDir, '../outside.txt')).rejects.toThrow(SecurityError);
    await expect(service.getFileDiff(repoDir, 'escape.txt')).rejects.toThrow(SecurityError);
  });

  it('keeps non-ASCII paths unescaped even when the repository leaves core.quotePath on', async () => {
    // Git escapes non-ASCII paths as octal by default. The diff header must
    // still carry the real path, or it cannot be matched against the path the
    // rest of the service works with.
    const repoDir = path.join(tmpRoot, 'cjk-quotepath');
    await fs.mkdir(repoDir, { recursive: true });
    await git(repoDir, ['init']);
    await fs.writeFile(path.join(repoDir, '测试文档.md'), '# 标题\n');
    await git(repoDir, ['add', '.']);
    await git(repoDir, ['commit', '-m', 'init']);
    await fs.writeFile(path.join(repoDir, '测试文档.md'), '# 标题\n\n新增一行\n');

    const diff = await service.getFileDiff(repoDir, '测试文档.md');
    expect(diff.diff).toContain('diff --git a/测试文档.md b/测试文档.md');
    expect(diff.diff).toContain('+新增一行');
    expect(diff.diff).not.toContain('\\346');
  });

  it('truncates diffs exceeding 2000 lines', async () => {
    const repoDir = path.join(tmpRoot, 'big-diff');
    await fs.mkdir(repoDir);
    await git(repoDir, ['init']);
    const lines = Array.from({ length: 2200 }, (_, i) => `line-${i}`).join('\n');
    await fs.writeFile(path.join(repoDir, 'huge.txt'), `${lines}\n`);

    const diffRes = await service.getFileDiff(repoDir, 'huge.txt');
    expect(diffRes.truncated).toBe(true);
    expect(diffRes.totalLines).toBeGreaterThan(MAX_DIFF_LINES);
    expect(diffRes.diff.split('\n')).toHaveLength(MAX_DIFF_LINES);
  });

  it('lists and reads session artifacts while blocking .system_generated, escapes, and >2MB files', async () => {
    const sid = 'session-123';
    const brainSessionDir = path.join(tmpRoot, 'brain', sid);
    await fs.mkdir(path.join(brainSessionDir, '.system_generated', 'logs'), { recursive: true });
    await fs.mkdir(path.join(brainSessionDir, 'scratch', '.system_generated'), { recursive: true });

    await fs.writeFile(path.join(brainSessionDir, 'plan.md'), '# Plan\n- step 1', 'utf8');
    await fs.writeFile(path.join(brainSessionDir, 'scratch', 'notes.txt'), 'scratch note', 'utf8');
    await fs.writeFile(
      path.join(brainSessionDir, '.system_generated', 'logs', 'secret.log'),
      'internal',
    );
    await fs.writeFile(
      path.join(brainSessionDir, 'scratch', '.system_generated', 'hidden.txt'),
      'internal2',
    );

    const pngHeader = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x01]);
    await fs.writeFile(path.join(brainSessionDir, 'chart.png'), pngHeader);

    const hugePath = path.join(brainSessionDir, 'huge.bin');
    await fs.writeFile(hugePath, Buffer.alloc(MAX_ARTIFACT_BYTES + 10, 0x61));

    const outside = path.join(tmpRoot, 'outside-secret.txt');
    await fs.writeFile(outside, 'outside');
    await fs.symlink(outside, path.join(brainSessionDir, 'leak.txt'));

    const missing = await service.listArtifacts('non-existent-session');
    expect(missing.exists).toBe(false);

    const list = await service.listArtifacts(sid);
    expect(list.exists).toBe(true);
    const names = list.entries.map((e) => e.name);
    expect(names).not.toContain('.system_generated');
    expect(names).not.toContain('leak.txt');
    expect(names).toContain('scratch');
    expect(names).toContain('plan.md');
    expect(names).toContain('chart.png');
    const scratchDir = list.entries.find((e) => e.name === 'scratch');
    expect(scratchDir?.children?.map((c) => c.name)).toEqual(['notes.txt']);

    const md = await service.readArtifact(sid, 'plan.md');
    expect(md.encoding).toBe('utf-8');
    expect(md.mimeType).toBe('text/markdown');
    expect(md.content).toContain('# Plan');

    const img = await service.readArtifact(sid, 'chart.png');
    expect(img.encoding).toBe('base64');
    expect(img.mimeType).toBe('image/png');
    expect(Buffer.from(img.content, 'base64')).toEqual(pngHeader);

    // A PDF is binary too, but it keeps its own MIME type so the client can
    // tell it apart from an arbitrary blob.
    const pdfBytes = Buffer.from('%PDF-1.7\nartifact', 'utf8');
    await fs.writeFile(path.join(brainSessionDir, 'report.pdf'), pdfBytes);
    const pdf = await service.readArtifact(sid, 'report.pdf');
    expect(pdf.encoding).toBe('base64');
    expect(pdf.mimeType).toBe('application/pdf');
    expect(Buffer.from(pdf.content, 'base64')).toEqual(pdfBytes);
    const listed = await service.listArtifacts(sid);
    expect(listed.entries.find((e) => e.name === 'report.pdf')?.mimeType).toBe('application/pdf');

    await expect(service.readArtifact(sid, '.system_generated/logs/secret.log')).rejects.toThrow(
      SecurityError,
    );
    await expect(service.readArtifact(sid, 'scratch/.system_generated/hidden.txt')).rejects.toThrow(
      SecurityError,
    );
    await expect(service.readArtifact(sid, '../outside-secret.txt')).rejects.toThrow(SecurityError);
    await expect(service.readArtifact(sid, 'leak.txt')).rejects.toThrow(SecurityError);
    await expect(service.readArtifact(sid, 'huge.bin')).rejects.toThrow(FileTooLargeError);
  });

  it('blocks case-variant .System_Generated, symlinked .system_generated, symlink cycles, and handles bracketed git paths', async () => {
    const sid = 'session-sec-edge';
    const brainSessionDir = path.join(tmpRoot, 'brain', sid);
    await fs.mkdir(path.join(brainSessionDir, '.System_Generated', 'logs'), { recursive: true });
    await fs.writeFile(
      path.join(brainSessionDir, '.System_Generated', 'logs', 'trace.txt'),
      'case-hidden',
      'utf8',
    );
    await fs.mkdir(path.join(brainSessionDir, '.system_generated', 'logs'), { recursive: true });
    await fs.writeFile(
      path.join(brainSessionDir, '.system_generated', 'logs', 'real-secret.txt'),
      'real-hidden',
      'utf8',
    );
    await fs.mkdir(path.join(brainSessionDir, 'sub'), { recursive: true });
    await fs.writeFile(path.join(brainSessionDir, 'sub', 'ok.md'), '# ok', 'utf8');

    // Symlink pointing directly into .system_generated and a symlink cycle
    await fs.symlink(
      path.join(brainSessionDir, '.system_generated'),
      path.join(brainSessionDir, 'alias-sys'),
    );
    await fs.symlink(
      path.join(brainSessionDir, '.system_generated', 'logs', 'real-secret.txt'),
      path.join(brainSessionDir, 'alias-file.txt'),
    );
    await fs.symlink(brainSessionDir, path.join(brainSessionDir, 'sub', 'loop'));

    const list = await service.listArtifacts(sid);
    expect(list.exists).toBe(true);
    const topNames = list.entries.map((e) => e.name);
    expect(topNames).not.toContain('.System_Generated');
    expect(topNames).not.toContain('alias-sys');
    expect(topNames).not.toContain('alias-file.txt');
    const subEntry = list.entries.find((e) => e.name === 'sub');
    expect(subEntry?.children?.map((c) => c.name)).toEqual(['ok.md']);

    await expect(
      service.readArtifact(sid, '.System_Generated/logs/trace.txt'),
    ).rejects.toThrow(SecurityError);
    await expect(service.readArtifact(sid, 'alias-sys/logs/real-secret.txt')).rejects.toThrow(
      SecurityError,
    );
    await expect(service.readArtifact(sid, 'alias-file.txt')).rejects.toThrow(SecurityError);

    // Bracketed pathspecs (e.g. Next.js pages/[id].tsx) must be treated literally by git
    const repoDir = path.join(tmpRoot, 'bracket-repo');
    await fs.mkdir(path.join(repoDir, 'pages'), { recursive: true });
    await git(repoDir, ['init']);
    await fs.writeFile(path.join(repoDir, 'pages', '[id].tsx'), 'export const a = 1;\n', 'utf8');
    await git(repoDir, ['add', '--all']);
    await git(repoDir, ['commit', '-m', 'init']);
    await fs.writeFile(path.join(repoDir, 'pages', '[id].tsx'), 'export const a = 2;\n', 'utf8');

    const diff = await service.getFileDiff(repoDir, 'pages/[id].tsx');
    expect(diff.status).toBe('modified');
    expect(diff.diff).toContain('-export const a = 1;');
    expect(diff.diff).toContain('+export const a = 2;');
  });
});

describe('untracked files with CRLF endings', () => {
  it('synthesizes a diff without the carriage returns', async () => {
    const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'agy-acp-crlf-diff-'));
    try {
      const repoDir = path.join(tmpRoot, 'repo');
      await fs.mkdir(repoDir);
      await git(repoDir, ['init']);
      await fs.writeFile(path.join(repoDir, 'windows.txt'), 'first\r\nsecond\r\n');

      const service = new DiffArtifactService();
      const diff = await service.getFileDiff(repoDir, 'windows.txt');

      expect(diff.status).toBe('untracked');
      expect(diff.diff).toContain('+first');
      expect(diff.diff).toContain('+second');
      expect(diff.diff).not.toContain('\r');
    } finally {
      await fs.rm(tmpRoot, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    }
  });
});
