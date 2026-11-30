import { describe, expect, it } from 'vitest';
import * as path from 'node:path';
import { parseWindowsShim, spawnSpecFor } from '../src/platform/windowsShim.js';

const SHIM = 'C:\\Users\\bob\\AppData\\Roaming\\npm\\agy.cmd';

/** An `exists` stub that reports the given paths as present. */
function existsOnly(...files: string[]): (file: string) => boolean {
  const set = new Set(files.map((f) => f.toLowerCase()));
  return (file) => set.has(file.toLowerCase());
}

describe('parseWindowsShim', () => {
  it('unpacks an npm-style shim into node plus its script', () => {
    const contents = [
      '@ECHO off',
      'SETLOCAL',
      'CALL :find_dp0',
      'IF EXIST "%dp0%\\node.exe" (',
      '  SET "_prog=%dp0%\\node.exe"',
      ') ELSE (',
      '  SET "_prog=node"',
      '  SET PATHEXT=%PATHEXT:;.JS;=;%',
      ')',
      'endLocal & goto #_undefined_# 2>NUL || title %COMSPEC% & "%_prog%"  "%dp0%\\node_modules\\antigravity\\bin\\agy.js" %*',
      '',
    ].join('\r\n');
    const script = path.resolve(path.dirname(SHIM), 'node_modules\\antigravity\\bin\\agy.js');

    const spec = parseWindowsShim(SHIM, contents, {
      nodePath: 'C:\\nodejs\\node.exe',
      exists: existsOnly(script),
    });

    expect(spec).toEqual({ command: 'C:\\nodejs\\node.exe', args: [script] });
  });

  it('prefers a node.exe sitting next to the shim', () => {
    const contents = '"%_prog%"  "%dp0%\\node_modules\\antigravity\\bin\\agy.js" %*';
    const dir = path.dirname(SHIM);
    const script = path.resolve(dir, 'node_modules\\antigravity\\bin\\agy.js');
    const localNode = path.join(dir, 'node.exe');

    const spec = parseWindowsShim(SHIM, contents, {
      nodePath: 'C:\\nodejs\\node.exe',
      exists: existsOnly(script, localNode),
    });

    expect(spec?.command).toBe(localNode);
    expect(spec?.args).toEqual([script]);
  });

  it('unpacks a shim that forwards to an executable', () => {
    const contents = '@echo off\r\n"%dp0%\\..\\lib\\agy.exe" %*\r\n';
    const exe = path.resolve(path.dirname(SHIM), '..\\lib\\agy.exe');

    const spec = parseWindowsShim(SHIM, contents, { exists: existsOnly(exe) });

    expect(spec).toEqual({ command: exe, args: [] });
  });

  it('returns null for a hand-written batch file it cannot understand', () => {
    const contents = '@echo off\r\necho starting agy\r\nagy --verbose %*\r\n';
    expect(parseWindowsShim(SHIM, contents, { exists: () => true })).toBeNull();
  });

  it('returns null when the target it names does not exist', () => {
    const contents = '"%_prog%"  "%dp0%\\missing\\agy.js" %*';
    expect(parseWindowsShim(SHIM, contents, { exists: () => false })).toBeNull();
  });
});

describe('spawnSpecFor', () => {
  it('passes a non-shim path through unchanged', () => {
    const spec = spawnSpecFor('/usr/local/bin/agy', ['acp', '--stdio']);
    expect(spec).toEqual({ command: '/usr/local/bin/agy', args: ['acp', '--stdio'] });
  });

  it('passes an .exe through unchanged on Windows', () => {
    const spec = spawnSpecFor('C:\\agy\\agy.exe', ['acp']);
    expect(spec).toEqual({ command: 'C:\\agy\\agy.exe', args: ['acp'] });
  });
});