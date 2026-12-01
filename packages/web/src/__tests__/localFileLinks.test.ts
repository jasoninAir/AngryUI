import { describe, expect, it } from 'vitest';
import {
  normalizePathForCompare,
  parseLocalFileTarget,
  resolveAgainstRoots,
} from '../lib/localFileLinks';

const ORIGIN = 'http://127.0.0.1:8787';

describe('parseLocalFileTarget', () => {
  it('reads a file:// link', () => {
    expect(parseLocalFileTarget('file:///Users/me/project/src/index.ts', ORIGIN)).toEqual({
      path: '/Users/me/project/src/index.ts',
    });
  });

  it('reads a file:// link on a Windows drive', () => {
    expect(parseLocalFileTarget('file:///C:/work/project/src/index.ts', ORIGIN)).toEqual({
      path: 'C:/work/project/src/index.ts',
    });
  });

  it('decodes a percent encoded path', () => {
    expect(parseLocalFileTarget('file:///Users/me/My%20Project/a.ts', ORIGIN)).toEqual({
      path: '/Users/me/My Project/a.ts',
    });
  });

  it('reads the line range of an anchor', () => {
    expect(parseLocalFileTarget('src/index.ts#L42', ORIGIN)).toEqual({
      path: 'src/index.ts',
      startLine: 42,
    });
    expect(parseLocalFileTarget('src/index.ts#L10-L20', ORIGIN)).toEqual({
      path: 'src/index.ts',
      startLine: 10,
      endLine: 20,
    });
  });

  it('keeps a path that carries an anchor it cannot read', () => {
    expect(parseLocalFileTarget('src/index.ts#section', ORIGIN)).toEqual({
      path: 'src/index.ts',
    });
  });

  it('treats absolute and relative paths as local', () => {
    expect(parseLocalFileTarget('/Users/me/project/a.ts', ORIGIN)?.path).toBe(
      '/Users/me/project/a.ts',
    );
    expect(parseLocalFileTarget('C:\\work\\a.ts', ORIGIN)?.path).toBe('C:\\work\\a.ts');
    expect(parseLocalFileTarget('docs/readme.md', ORIGIN)?.path).toBe('docs/readme.md');
  });

  it('treats a link to the console itself as local', () => {
    expect(parseLocalFileTarget(`${ORIGIN}/src/index.ts`, ORIGIN)?.path).toBe('/src/index.ts');
  });

  it('leaves an api route of the console alone', () => {
    expect(parseLocalFileTarget(`${ORIGIN}/api/sessions`, ORIGIN)).toBeNull();
  });

  it('leaves a link to the internet alone', () => {
    expect(parseLocalFileTarget('https://example.com/a.ts', ORIGIN)).toBeNull();
    expect(parseLocalFileTarget('http://example.com/a.ts', ORIGIN)).toBeNull();
    expect(parseLocalFileTarget('//example.com/a.ts', ORIGIN)).toBeNull();
    expect(parseLocalFileTarget('mailto:me@example.com', ORIGIN)).toBeNull();
  });

  it('leaves a pure anchor alone', () => {
    expect(parseLocalFileTarget('#section', ORIGIN)).toBeNull();
  });
});

describe('resolveAgainstRoots', () => {
  const roots = [
    { index: 0, path: '/Users/me/project' },
    { index: 1, path: '/Users/me/other' },
  ];

  it('finds the root a path belongs to', () => {
    expect(resolveAgainstRoots('/Users/me/project/src/index.ts', roots)).toEqual({
      rootIndex: 0,
      relativePath: 'src/index.ts',
    });
    expect(resolveAgainstRoots('/Users/me/other/a.ts', roots)).toEqual({
      rootIndex: 1,
      relativePath: 'a.ts',
    });
  });

  it('compares without caring about the separator or the case', () => {
    expect(resolveAgainstRoots('C:\\Work\\Project\\src\\a.ts', [
      { index: 0, path: 'c:/work/project' },
    ])).toEqual({ rootIndex: 0, relativePath: 'src\\a.ts' });
  });

  it('reports a path outside every root', () => {
    expect(resolveAgainstRoots('/etc/passwd', roots)).toBeNull();
  });
});

describe('normalizePathForCompare', () => {
  it('drops the trailing separator and the case', () => {
    expect(normalizePathForCompare('C:\\Work\\Project\\')).toBe('c:/work/project');
  });
});
