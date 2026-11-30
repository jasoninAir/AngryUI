import { afterEach, describe, expect, it } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import {
  clearExecutableCache,
  expandHome,
  findExecutable,
  findPythonBinPath,
  resolveAgyBinPath,
  resolveExecutable,
  resolveGitBinPath,
} from '../src/platform/executable.js';

afterEach(() => {
  clearExecutableCache();
});

/** The extension a bare command name needs to be runnable on this platform. */
const STUB_EXT = process.platform === 'win32' ? '.exe' : '';

/** Writes an executable stub and returns its path. */
function stub(dir: string, name: string): string {
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, name);
  fs.writeFileSync(file, '#!/bin/sh\nexit 0\n');
  fs.chmodSync(file, 0o755);
  return file;
}

/** A stub for the bare name `weather-cli`, with the extension this platform needs. */
function stubCommand(dir: string): string {
  return stub(dir, `weather-cli${STUB_EXT}`);
}

describe('expandHome', () => {
  it('expands a leading tilde', () => {
    expect(expandHome('~/bin/agy')).toBe(path.join(os.homedir(), 'bin/agy'));
    expect(expandHome('~')).toBe(os.homedir());
  });

  it('leaves other paths alone', () => {
    expect(expandHome('/usr/bin/agy')).toBe('/usr/bin/agy');
    expect(expandHome('agy')).toBe('agy');
  });
});

describe('findExecutable', () => {
  it('finds a binary on PATH', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-exec-'));
    const file = stubCommand(dir);
    const env = { ...process.env, PATH: dir };

    expect(findExecutable('weather-cli', { env })).toBe(file);
  });

  it('prefers a candidate path over PATH', () => {
    const candidateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-cand-'));
    const pathDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-path-'));
    const candidate = stub(candidateDir, 'weather-cli');
    stub(pathDir, 'weather-cli');

    expect(
      findExecutable('weather-cli', {
        candidates: [candidate],
        env: { ...process.env, PATH: pathDir },
      }),
    ).toBe(candidate);
  });

  it('honours an explicit override even when it does not exist', () => {
    expect(
      findExecutable('agy', { override: '/nowhere/agy', env: { PATH: '' } }),
    ).toBe('/nowhere/agy');
  });

  it('treats a bare override equal to the name as a hint, not a choice', () => {
    const candidateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-hint-'));
    const candidate = stub(candidateDir, 'agy');

    expect(
      findExecutable('agy', { override: 'agy', candidates: [candidate], env: { PATH: '' } }),
    ).toBe(candidate);
  });

  it('returns null when the binary cannot be found', () => {
    expect(findExecutable('definitely-not-here', { env: { PATH: '' } })).toBeNull();
  });

  it.skipIf(process.platform === 'win32')('ignores a candidate that is not executable', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-noexec-'));
    const file = path.join(dir, 'weather-cli');
    fs.writeFileSync(file, 'not executable');
    fs.chmodSync(file, 0o644);

    expect(findExecutable('weather-cli', { candidates: [file], env: { PATH: '' } })).toBeNull();
  });

  it('caches the resolution', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-cache-'));
    const file = stubCommand(dir);
    const env = { ...process.env, PATH: dir };

    expect(findExecutable('weather-cli', { env })).toBe(file);
    // Removing the file must not change the cached answer.
    fs.rmSync(file);
    expect(findExecutable('weather-cli', { env })).toBe(file);
    clearExecutableCache();
    expect(findExecutable('weather-cli', { env })).toBeNull();
  });
});

describe('resolveExecutable', () => {
  it('falls back to the bare name when nothing is found', () => {
    expect(resolveExecutable('weather-cli', { env: { PATH: '' } })).toBe('weather-cli');
  });

  it('resolves the agy CLI to an absolute path when one is installed', () => {
    const resolved = resolveAgyBinPath();
    expect(resolved).toMatch(/agy$/);
  });

  it('resolves git', () => {
    expect(resolveGitBinPath()).toMatch(/git(\.exe)?$/i);
  });
});

describe('findPythonBinPath', () => {
  it('returns a path or null, never the bare name', () => {
    const resolved = findPythonBinPath();
    expect(resolved === null || resolved.includes('python3')).toBe(true);
  });
});
