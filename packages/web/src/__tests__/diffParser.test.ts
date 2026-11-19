import { describe, expect, it } from 'vitest';

import { parseUnifiedDiff, type DiffLine } from '../components/drawer/diffParser';

const SAMPLE_DIFF = [
  'diff --git a/src/app.ts b/src/app.ts',
  'index 1234567..89abcde 100644',
  '--- a/src/app.ts',
  '+++ b/src/app.ts',
  '@@ -1,4 +1,5 @@ export function main() {',
  ' const a = 1;',
  '-const b = 2;',
  '+const b = 20;',
  '+const c = 3;',
  ' return a;',
  ' }',
].join('\n');

function types(lines: DiffLine[]): DiffLine['type'][] {
  return lines.map((line) => line.type);
}

function find(lines: DiffLine[], type: DiffLine['type']): DiffLine[] {
  return lines.filter((line) => line.type === type);
}

describe('parseUnifiedDiff', () => {
  it('returns an empty array for empty input', () => {
    expect(parseUnifiedDiff('')).toEqual([]);
  });

  it('does not throw on non-diff text', () => {
    const lines = parseUnifiedDiff('just some text\nand more text');
    expect(lines).toHaveLength(2);
    expect(types(lines)).toEqual(['meta', 'meta']);
    expect(lines[0]).toEqual({ type: 'meta', content: 'just some text', oldLine: null, newLine: null });
  });

  it('classifies file headers as meta lines without line numbers', () => {
    const lines = parseUnifiedDiff(SAMPLE_DIFF);
    const header = lines.slice(0, 4);
    expect(types(header)).toEqual(['meta', 'meta', 'meta', 'meta']);
    for (const line of header) {
      expect(line.oldLine).toBeNull();
      expect(line.newLine).toBeNull();
    }
    expect(header.map((line) => line.content)).toEqual([
      'diff --git a/src/app.ts b/src/app.ts',
      'index 1234567..89abcde 100644',
      '--- a/src/app.ts',
      '+++ b/src/app.ts',
    ]);
  });

  it('parses the hunk header and keeps its section heading', () => {
    const lines = parseUnifiedDiff(SAMPLE_DIFF);
    const hunk = find(lines, 'hunk');
    expect(hunk).toHaveLength(1);
    expect(hunk[0]?.content).toBe('@@ -1,4 +1,5 @@ export function main() {');
    expect(hunk[0]?.oldLine).toBe(1);
    expect(hunk[0]?.newLine).toBe(1);
  });

  it('assigns accurate old/new line numbers to context, add and del rows', () => {
    const lines = parseUnifiedDiff(SAMPLE_DIFF);

    const context = find(lines, 'context');
    expect(context.map((line) => [line.oldLine, line.newLine])).toEqual([
      [1, 1],
      [3, 4],
      [4, 5],
    ]);

    const del = find(lines, 'del');
    expect(del).toHaveLength(1);
    expect(del[0]?.oldLine).toBe(2);
    expect(del[0]?.newLine).toBeNull();

    const add = find(lines, 'add');
    expect(add.map((line) => line.oldLine)).toEqual([null, null]);
    expect(add.map((line) => line.newLine)).toEqual([2, 3]);
  });

  it('strips the leading marker from the row content', () => {
    const lines = parseUnifiedDiff(SAMPLE_DIFF);
    expect(find(lines, 'del')[0]?.content).toBe('const b = 2;');
    expect(find(lines, 'add')[0]?.content).toBe('const b = 20;');
    expect(find(lines, 'context')[0]?.content).toBe('const a = 1;');
  });

  it('keeps leading whitespace of the original row content', () => {
    const lines = parseUnifiedDiff(SAMPLE_DIFF);
    expect(find(lines, 'context')[0]?.content).toBe('const a = 1;');
    const indented = parseUnifiedDiff('@@ -1,1 +1,1 @@\n     indented\n');
    expect(find(indented, 'context')[0]?.content).toBe('    indented');
  });

  it('handles a hunk header without explicit counts', () => {
    const lines = parseUnifiedDiff('@@ -5 +5 @@\n-old\n+new\n');
    expect(lines[0]?.type).toBe('hunk');
    expect(lines[0]?.oldLine).toBe(5);
    expect(lines[0]?.newLine).toBe(5);
    expect(lines[1]).toEqual({ type: 'del', content: 'old', oldLine: 5, newLine: null });
    expect(lines[2]).toEqual({ type: 'add', content: 'new', oldLine: null, newLine: 5 });
  });

  it('treats "\\ No newline at end of file" as meta without shifting counters', () => {
    const diff = [
      'diff --git a/a.txt b/a.txt',
      '--- a/a.txt',
      '+++ b/a.txt',
      '@@ -1,2 +1,2 @@',
      ' first',
      '-second',
      '\\ No newline at end of file',
      '+third',
      '\\ No newline at end of file',
    ].join('\n');

    const lines = parseUnifiedDiff(diff);
    const markers = lines.filter((line) => line.content.startsWith('\\'));
    expect(markers).toHaveLength(2);
    for (const marker of markers) {
      expect(marker.type).toBe('meta');
      expect(marker.oldLine).toBeNull();
      expect(marker.newLine).toBeNull();
    }

    // The deleted row keeps old line 2 and the added row continues at new line 2.
    expect(lines.filter((line) => line.type === 'del')[0]).toEqual({
      type: 'del',
      content: 'second',
      oldLine: 2,
      newLine: null,
    });
    expect(lines.filter((line) => line.type === 'add')[0]).toEqual({
      type: 'add',
      content: 'third',
      oldLine: null,
      newLine: 2,
    });
  });

  it('does not shift line numbers when the marker follows an added row', () => {
    const diff = [
      '@@ -0,0 +1,2 @@',
      '+alpha',
      '\\ No newline at end of file',
      '+beta',
    ].join('\n');

    const lines = parseUnifiedDiff(diff);
    const adds = find(lines, 'add');
    expect(adds.map((line) => line.newLine)).toEqual([1, 2]);
  });

  it('handles a newly created file', () => {
    const diff = [
      'diff --git a/new.txt b/new.txt',
      'new file mode 100644',
      'index 0000000..e69de29',
      '--- /dev/null',
      '+++ b/new.txt',
      '@@ -0,0 +1,3 @@',
      '+one',
      '+two',
      '+three',
    ].join('\n');

    const lines = parseUnifiedDiff(diff);
    expect(types(lines)).toEqual([
      'meta',
      'meta',
      'meta',
      'meta',
      'meta',
      'hunk',
      'add',
      'add',
      'add',
    ]);
    const adds = find(lines, 'add');
    expect(adds.map((line) => line.newLine)).toEqual([1, 2, 3]);
    expect(adds.every((line) => line.oldLine === null)).toBe(true);
  });

  it('handles a deleted file', () => {
    const diff = [
      'diff --git a/gone.txt b/gone.txt',
      'deleted file mode 100644',
      'index e69de29..0000000',
      '--- a/gone.txt',
      '+++ /dev/null',
      '@@ -1,3 +0,0 @@',
      '-one',
      '-two',
      '-three',
    ].join('\n');

    const lines = parseUnifiedDiff(diff);
    const dels = find(lines, 'del');
    expect(dels.map((line) => line.oldLine)).toEqual([1, 2, 3]);
    expect(dels.every((line) => line.newLine === null)).toBe(true);
  });

  it('resets counters for every hunk of the same file', () => {
    const diff = [
      '@@ -1,2 +1,2 @@',
      ' one',
      '-two',
      '@@ -10,2 +10,2 @@',
      ' ten',
      '-eleven',
    ].join('\n');

    const lines = parseUnifiedDiff(diff);
    const dels = find(lines, 'del');
    expect(dels.map((line) => line.oldLine)).toEqual([2, 11]);
    expect(dels.map((line) => line.newLine)).toEqual([null, null]);
    expect(find(lines, 'context').map((line) => [line.oldLine, line.newLine])).toEqual([
      [1, 1],
      [10, 10],
    ]);
  });

  it('resets counters for every file in a multi-file diff', () => {
    const diff = [
      'diff --git a/first.txt b/first.txt',
      '--- a/first.txt',
      '+++ b/first.txt',
      '@@ -1,2 +1,2 @@',
      ' keep',
      '-drop',
      'diff --git a/second.txt b/second.txt',
      '--- a/second.txt',
      '+++ b/second.txt',
      '@@ -1,2 +1,2 @@',
      ' keep too',
      '-drop too',
    ].join('\n');

    const lines = parseUnifiedDiff(diff);
    const dels = find(lines, 'del');
    expect(dels.map((line) => line.oldLine)).toEqual([2, 2]);
    expect(dels.map((line) => line.content)).toEqual(['drop', 'drop too']);
    expect(types(lines).filter((type) => type === 'hunk')).toHaveLength(2);
  });

  it('does not confuse a deleted row that looks like a file header with a header', () => {
    const diff = ['@@ -1,2 +1,1 @@', '--- not a header', '+replacement'].join('\n');
    const lines = parseUnifiedDiff(diff);
    expect(lines[1]?.type).toBe('del');
    expect(lines[1]?.content).toBe('-- not a header');
    expect(lines[1]?.oldLine).toBe(1);
  });

  it('parses CRLF formatted diffs', () => {
    const diff = '@@ -1,2 +1,2 @@\r\n keep\r\n-drop\r\n';
    const lines = parseUnifiedDiff(diff);
    expect(lines).toHaveLength(3);
    expect(lines[1]).toEqual({ type: 'context', content: 'keep', oldLine: 1, newLine: 1 });
    expect(lines[2]).toEqual({ type: 'del', content: 'drop', oldLine: 2, newLine: null });
  });

  it('ignores the trailing newline of the diff text', () => {
    const withNewline = parseUnifiedDiff('@@ -1,1 +1,1 @@\n keep\n');
    const withoutNewline = parseUnifiedDiff('@@ -1,1 +1,1 @@\n keep');
    expect(withNewline).toHaveLength(2);
    expect(withNewline).toEqual(withoutNewline);
  });

  it('treats a blank body row as an empty context row', () => {
    const diff = ['@@ -1,3 +1,3 @@', ' first', '', ' third'].join('\n');
    const lines = parseUnifiedDiff(diff);
    const context = find(lines, 'context');
    expect(context).toHaveLength(3);
    expect(context[1]).toEqual({ type: 'context', content: '', oldLine: 2, newLine: 2 });
    expect(context[2]?.oldLine).toBe(3);
    expect(context[2]?.newLine).toBe(3);
  });

  it('classifies binary and mode headers as meta lines', () => {
    const diff = [
      'diff --git a/logo.png b/logo.png',
      'old mode 100644',
      'new mode 100755',
      'index 1234567..89abcde',
      'Binary files a/logo.png and b/logo.png differ',
    ].join('\n');

    const lines = parseUnifiedDiff(diff);
    expect(types(lines)).toEqual(['meta', 'meta', 'meta', 'meta', 'meta']);
  });

  it('keeps working on a diff without any hunk header', () => {
    const lines = parseUnifiedDiff('--- a/x.txt\n+++ b/x.txt\n+added\n-removed\n');
    expect(types(lines)).toEqual(['meta', 'meta', 'meta', 'meta']);
    expect(lines.every((line) => line.oldLine === null && line.newLine === null)).toBe(true);
  });

  it('produces one entry per source line for a large diff', () => {
    const body = Array.from({ length: 500 }, (_, index) => `+line ${index}`).join('\n');
    const lines = parseUnifiedDiff(`@@ -0,0 +1,500 @@\n${body}\n`);
    expect(lines).toHaveLength(501);
    const adds = find(lines, 'add');
    expect(adds).toHaveLength(500);
    expect(adds[0]?.newLine).toBe(1);
    expect(adds[499]?.newLine).toBe(500);
  });
});
