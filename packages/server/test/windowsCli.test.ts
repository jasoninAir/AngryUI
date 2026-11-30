import { describe, expect, it } from 'vitest';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');

/**
 * The service CLI is plain ESM; its Windows-specific node/npm discovery is
 * exercised through node with the platform, environment and filesystem
 * injected, so the Windows branch is covered on every CI runner.
 */
async function evalModule(expression: string): Promise<unknown> {
  const { execFile } = await import('node:child_process');
  const { promisify } = await import('node:util');
  const { pathToFileURL } = await import('node:url');
  const mod = path.join(REPO_ROOT, 'packages', 'server', 'bin', 'lib', 'shared.mjs');
  const script = `import(${JSON.stringify(pathToFileURL(mod).href)}).then((m) => process.stdout.write(JSON.stringify(${expression})))`;
  const { stdout } = await promisify(execFile)(process.execPath, ['-e', script], {
    encoding: 'utf8',
  });
  return JSON.parse(stdout);
}

describe('resolveNodeBin on Windows', () => {
  it('prefers the stable nvm-windows symlink over a version-pinned path', async () => {
    const bin = await evalModule(`m.resolveNodeBin('win32', {
      NVM_SYMLINK: 'C:\\\\nvm4w\\\\nodejs',
      ProgramFiles: 'C:\\\\Program Files',
    }, (p) => p === 'C:\\\\nvm4w\\\\nodejs\\\\node.exe')`);
    expect(bin).toBe('C:\\nvm4w\\nodejs\\node.exe');
  });

  it('falls back to the machine-wide node install', async () => {
    const bin = await evalModule(`m.resolveNodeBin('win32', {
      ProgramFiles: 'C:\\\\Program Files',
    }, (p) => p === 'C:\\\\Program Files\\\\nodejs\\\\node.exe')`);
    expect(bin).toBe('C:\\Program Files\\nodejs\\node.exe');
  });
});

describe('npmInvocation on Windows', () => {
  it('runs npm-cli.js with node instead of spawning npm.cmd', async () => {
    // npm.cmd through execFile fails with EINVAL on Node >= 20.12.2, so the
    // CLI must drive npm's JS entry point directly.
    const invocation = await evalModule(`m.npmInvocation({
      platform: 'win32',
      nodeBin: 'C:\\\\nodejs\\\\node.exe',
      env: { ComSpec: 'C:\\\\Windows\\\\System32\\\\cmd.exe' },
      exists: (p) => p === 'C:\\\\nodejs\\\\node_modules\\\\npm\\\\bin\\\\npm-cli.js',
    })`);
    expect(invocation).toEqual({
      command: 'C:\\nodejs\\node.exe',
      args: ['C:\\nodejs\\node_modules\\npm\\bin\\npm-cli.js'],
    });
  });

  it('falls back to a fixed cmd /d /s /c npm command', async () => {
    const invocation = await evalModule(`m.npmInvocation({
      platform: 'win32',
      nodeBin: 'C:\\\\nodejs\\\\node.exe',
      env: { ComSpec: 'C:\\\\Windows\\\\System32\\\\cmd.exe' },
      exists: () => false,
    })`);
    expect(invocation).toEqual({
      command: 'C:\\Windows\\System32\\cmd.exe',
      args: ['/d', '/s', '/c', 'npm'],
    });
  });
});

describe('commandExists on Windows', () => {
  it('honours PATHEXT and the semicolon PATH separator', async () => {
    const exists = (cmd: string) =>
      evalModule(`m.commandExists(${JSON.stringify(cmd)}, {
        PATH: 'C:\\\\tools;C:\\\\Windows',
        PATHEXT: '.COM;.EXE;.BAT;.CMD',
      }, 'win32', (p) => p === 'C:\\\\tools\\\\git.exe')`);
    expect(await exists('git')).toBe(true);
    expect(await exists('node')).toBe(false);
  });
});
