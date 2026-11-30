import { describe, expect, it } from 'vitest';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');

/**
 * `agy-acp` ships as plain ESM in `bin/`, so the Windows provider's pure
 * helpers are exercised through node, the same way the CLI runs them.
 */
async function evalModule(moduleFile: string, expression: string): Promise<unknown> {
  const { execFile } = await import('node:child_process');
  const { promisify } = await import('node:util');
  const { pathToFileURL } = await import('node:url');
  const mod = path.join(REPO_ROOT, 'packages', 'server', 'bin', 'lib', moduleFile);
  const script = `import(${JSON.stringify(pathToFileURL(mod).href)}).then((m) => process.stdout.write(JSON.stringify(${expression})))`;
  const { stdout } = await promisify(execFile)(process.execPath, ['-e', script], {
    encoding: 'utf8',
  });
  return JSON.parse(stdout);
}

const CALL = {
  nodeBin: 'C:\\Program Files\\nodejs\\node.exe',
  scriptPath: 'C:\\Users\\Jason & Co\\agy_acp\\packages\\server\\dist\\index.js',
  workingDir: 'C:\\Users\\Jason & Co\\agy_acp',
  logDir: 'C:\\Users\\Jason & Co\\.agy-acp\\logs',
  userId: 'DESKTOP-7\\Jason',
  conhostBin: 'C:\\Windows\\System32\\conhost.exe',
  powershellBin: 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe',
};

async function renderXml(overrides: Record<string, unknown> = {}): Promise<string> {
  return (await evalModule(
    'windows-provider.mjs',
    `m.renderTaskXml(${JSON.stringify({ ...CALL, ...overrides })})`,
  )) as string;
}

describe('windowsBuild', () => {
  it('reads the build number out of a Windows release string', async () => {
    const build = (release: string) =>
      evalModule('windows-provider.mjs', `m.windowsBuild(${JSON.stringify(release)})`);
    expect(await build('10.0.22631.4890')).toBe(22631);
    expect(await build('10.0.19045.5131')).toBe(19045);
    expect(await build('6.3.9600')).toBe(9600);
    expect(await build('')).toBe(0);
  });
});

describe('windowsTier', () => {
  it('puts 1809 (17763) and newer in Tier 1, older builds in Tier 2', async () => {
    const tier = (build: number) =>
      evalModule('windows-provider.mjs', `m.windowsTier(${build})`);
    expect(await tier(17763)).toBe(1);
    expect(await tier(22631)).toBe(1);
    expect(await tier(17762)).toBe(2);
    expect(await tier(17134)).toBe(2);
  });
});

describe('parseMode', () => {
  it('defaults to the scheduled task and understands --mode', async () => {
    const mode = (args: string[]) =>
      evalModule('windows-provider.mjs', `m.parseMode(${JSON.stringify(args)})`);
    expect(await mode([])).toBe('task');
    expect(await mode(['--mode', 'startup'])).toBe('startup');
    expect(await mode(['--mode=service'])).toBe('service');
    expect(await mode(['--mode', 'task'])).toBe('task');
    expect(await mode(['--mode', 'bogus'])).toBeNull();
  });
});

describe('renderTaskXml', () => {
  it('keeps the console alive and restarts it after a crash', async () => {
    const xml = await renderXml();
    // The default 72-hour execution limit would kill a long-lived service.
    expect(xml).toContain('<ExecutionTimeLimit>PT0S</ExecutionTimeLimit>');
    expect(xml).toContain('<DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries>');
    expect(xml).toContain('<StopIfGoingOnBatteries>false</StopIfGoingOnBatteries>');
    expect(xml).toContain('<RestartOnFailure>');
    expect(xml).toContain('<Hidden>true</Hidden>');
    expect(xml).toContain('<LogonTrigger>');
    expect(xml).toContain('<RunLevel>LeastPrivilege</RunLevel>');
    expect(xml).not.toMatch(/\.vbs/i);
  });

  it('escapes paths and user names for XML', async () => {
    const xml = await renderXml();
    expect(xml).toContain('C:\\Users\\Jason &amp; Co\\agy_acp');
    expect(xml).not.toContain('Jason & Co\\agy_acp\\packages\\server\\dist\\index.js');
    expect(xml).toContain('DESKTOP-7\\Jason');
  });

  it('passes the log directory to the server', async () => {
    const xml = await renderXml();
    expect(xml).toContain('--log-dir');
    expect(xml).toContain('\\.agy-acp\\logs');
  });

  it('hides the window through PowerShell on the legacy console host', async () => {
    const xml = await renderXml();
    // `conhost.exe powershell -WindowStyle Hidden ...` keeps the process on
    // conhost instead of handing it off to Windows Terminal, where the hidden
    // window style is ignored. This works on 24H2 and older builds without a
    // .vbs launcher.
    expect(xml).toContain('<Command>C:\\Windows\\System32\\conhost.exe</Command>');
    expect(xml).toContain('powershell.exe');
    expect(xml).toContain('-WindowStyle Hidden');
    expect(xml).not.toMatch(/\.vbs/i);
  });

  it('passes the server path and log directory through to PowerShell', async () => {
    const xml = await renderXml();
    expect(xml).toContain('index.js');
    expect(xml).toContain('--log-dir');
  });

  it('starts at logon for the current user without elevation', async () => {
    const xml = await renderXml();
    expect(xml).toContain('<LogonType>InteractiveToken</LogonType>');
    expect(xml).toContain('<UserId>DESKTOP-7\\Jason</UserId>');
  });
});

describe('renderRunKeyCommand', () => {
  it('quotes every path so the Run key survives spaces', async () => {
    const command = (await evalModule(
      'windows-provider.mjs',
      `m.renderRunKeyCommand(${JSON.stringify({
        nodeBin: 'C:\\Program Files\\nodejs\\node.exe',
        launcherPath: 'C:\\Program Files\\agy_acp\\launcher.mjs',
        logDir: 'C:\\Users\\Jason & Co\\.agy-acp\\logs',
      })})`,
    )) as string;
    expect(command.startsWith('"C:\\Program Files\\nodejs\\node.exe"')).toBe(true);
    expect(command).toContain('"C:\\Program Files\\agy_acp\\launcher.mjs"');
    expect(command).toContain('--log-dir');
    expect(command).toContain('"C:\\Users\\Jason & Co\\.agy-acp\\logs"');
  });
});

describe('escapeXml', () => {
  it('escapes the characters that would break a task definition', async () => {
    const escaped = (text: string) =>
      evalModule('windows-provider.mjs', `m.escapeXml(${JSON.stringify(text)})`);
    expect(await escaped('a & b <c> "d"')).toBe('a &amp; b &lt;c&gt; "d"');
  });
});
