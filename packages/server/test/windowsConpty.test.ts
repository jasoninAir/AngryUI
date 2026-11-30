import { describe, expect, it } from 'vitest';
import { spawn } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { buildWindowsCommandLine } from '../src/quota/cliStatusline.js';
import {
  PS_CONPTY_SCRIPT,
  buildCaptureScript,
  runConptyProbe,
  shortPath,
  supportsConpty,
  windowsBuildNumber,
} from '../src/platform/windowsConpty.js';

const tempDirs: string[] = [];

function tempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-acp-conpty-'));
  tempDirs.push(dir);
  return dir;
}

/** Runs a script with `stdin` and resolves when it exits. */
function runWithStdin(
  command: string,
  args: string[],
  stdin: string,
): Promise<{ code: number | null; stderr: string }> {
  return new Promise((resolve) => {
    const child = spawn(command, args, { stdio: ['pipe', 'pipe', 'pipe'] });
    let stderr = '';
    child.stderr.on('data', (chunk: Buffer) => {
      stderr += chunk.toString('utf8');
    });
    child.on('close', (code) => resolve({ code, stderr }));
    child.stdin.end(stdin);
  });
}

describe('supportsConpty', () => {
  it('accepts Windows 10 1809 and newer', () => {
    expect(supportsConpty(17763)).toBe(true);
    expect(supportsConpty(22631)).toBe(true);
  });

  it('rejects the older builds that have no pseudoconsole', () => {
    expect(supportsConpty(17134)).toBe(false);
    expect(supportsConpty(0)).toBe(false);
  });
});

describe('windowsBuildNumber', () => {
  it('reads the build number out of a Windows release string', () => {
    expect(windowsBuildNumber('10.0.22631.4890')).toBe(22631);
    expect(windowsBuildNumber('10.0.19045.5131')).toBe(19045);
    expect(windowsBuildNumber('6.3.9600')).toBe(9600);
    expect(windowsBuildNumber('')).toBe(0);
  });
});

describe('buildCaptureScript', () => {
  it('writes a frame that carries quota buckets', async () => {
    const dir = tempDir();
    const capturePath = path.join(dir, 'capture.json');
    const scriptPath = path.join(dir, 'capture-statusline.cjs');
    fs.writeFileSync(scriptPath, buildCaptureScript(capturePath));

    const payload = JSON.stringify({ quota: { '5h': { remaining_fraction: 0.5 } } });
    const result = await runWithStdin(process.execPath, [scriptPath], payload);
    expect(result.code).toBe(0);

    const written = JSON.parse(fs.readFileSync(capturePath, 'utf8'));
    expect(written.quota['5h'].remaining_fraction).toBe(0.5);
  });

  it('ignores a frame without quota buckets', async () => {
    const dir = tempDir();
    const capturePath = path.join(dir, 'capture.json');
    const scriptPath = path.join(dir, 'capture-statusline.cjs');
    fs.writeFileSync(scriptPath, buildCaptureScript(capturePath));

    const result = await runWithStdin(
      process.execPath,
      [scriptPath],
      JSON.stringify({ model: 'gemini-4-hydrogen' }),
    );
    expect(result.code).toBe(0);
    expect(fs.existsSync(capturePath)).toBe(false);
  });
});

describe('buildWindowsCommandLine', () => {
  it('quotes every path', () => {
    const line = buildWindowsCommandLine('C:\\Program Files\\agy\\agy.exe', [
      '--settings',
      'C:\\Users\\Jason\\settings.json',
    ]);
    expect(line).toBe(
      '"C:\\Program Files\\agy\\agy.exe" "--settings" "C:\\Users\\Jason\\settings.json"',
    );
  });

  it('runs a batch file through the command interpreter', () => {
    // `CreateProcess` cannot start a `.cmd` on its own.
    const line = buildWindowsCommandLine('C:\\npm\\agy.cmd', ['--settings', 'C:\\s.json']);
    expect(line).toContain('/d /s /c ""C:\\npm\\agy.cmd"');
    expect(line.endsWith('""')).toBe(true);
  });
});

describe('PS_CONPTY_SCRIPT', () => {
  it('creates a pseudoconsole and kills the tree through a job object', () => {
    expect(PS_CONPTY_SCRIPT).toContain('CreatePseudoConsole');
    expect(PS_CONPTY_SCRIPT).toContain('PROC_THREAD_ATTRIBUTE_PSEUDOCONSOLE');
    expect(PS_CONPTY_SCRIPT).toContain('JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE');
    expect(PS_CONPTY_SCRIPT).toContain('AssignProcessToJobObject');
  });

  it('uses the same terminal size as the POSIX probe', () => {
    expect(PS_CONPTY_SCRIPT).toContain('size.X = 120;');
    expect(PS_CONPTY_SCRIPT).toContain('size.Y = 30;');
  });

  it('keeps the statusLine command a single token', () => {
    // The command is the batch file, addressed by its 8.3 name.
    expect(PS_CONPTY_SCRIPT).toContain('ShortPath');
    expect(PS_CONPTY_SCRIPT).toContain('capture-statusline.cmd');
  });
});

describe.skipIf(process.platform !== 'win32')('the ConPTY probe on Windows', () => {
  it('shortens a path so the command stays one token', () => {
    const dir = tempDir();
    const file = path.join(dir, 'capture-statusline.cmd');
    fs.writeFileSync(file, '@echo off\r\n');
    const shortened = shortPath(file);
    expect(shortened).not.toMatch(/\s/);
    expect(fs.existsSync(shortened)).toBe(true);
  });

  it('runs a program under a pseudoconsole and collects its payload', async () => {
    const dir = tempDir();
    const capturePath = path.join(dir, 'capture.json');
    const settingsPath = path.join(dir, 'settings.json');
    const pidFile = path.join(dir, 'child.pid');
    const fakeCli = path.join(dir, 'fake-cli.cjs');

    // Stands in for the Antigravity CLI: it reports its pid and then waits to
    // be killed, the way the real TUI does.
    fs.writeFileSync(
      fakeCli,
      [
        "const fs = require('node:fs');",
        'const [capture, pidFile] = process.argv.slice(2);',
        'fs.writeFileSync(pidFile, String(process.pid));',
        `fs.writeFileSync(capture, JSON.stringify({ quota: { '5h': { remaining_fraction: 0.25 } } }));`,
        'setInterval(() => {}, 1000);',
      ].join('\n'),
    );
    fs.writeFileSync(path.join(dir, 'capture-statusline.cjs'), buildCaptureScript(capturePath));

    const result = await runConptyProbe({
      commandLine: `"${process.execPath}" "${fakeCli}" "${capturePath}" "${pidFile}"`,
      capturePath,
      settingsPath,
      nodePath: process.execPath,
      cwd: dir,
      timeoutMs: 20_000,
      scriptPath: path.join(dir, 'agy-conpty-probe.ps1'),
      env: process.env,
    });

    if (!result.captured) {
      throw new Error(`probe failed: ${result.error} (exit ${result.exitCode})`);
    }
    expect(JSON.parse(fs.readFileSync(capturePath, 'utf8')).quota['5h'].remaining_fraction).toBe(
      0.25,
    );
    // The settings file the probe writes points the CLI at the capture script.
    const settings = JSON.parse(fs.readFileSync(settingsPath, 'utf8'));
    expect(settings.statusLine.type).toBe('command');
    // The command is one token: the batch file, addressed by its 8.3 name,
    // which shortens the file name as well as the directories.
    const command = settings.statusLine.command.replace(/^"|"$/g, '');
    expect(command).toMatch(/\.cmd$/i);
    expect(command).not.toMatch(/\s/);
    expect(fs.existsSync(command)).toBe(true);

    // The job object took the child process with it.
    const childPid = Number(fs.readFileSync(pidFile, 'utf8'));
    let alive = true;
    for (let attempt = 0; attempt < 30 && alive; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 100));
      try {
        process.kill(childPid, 0);
      } catch {
        alive = false;
      }
    }
    expect(alive).toBe(false);
  });
});
