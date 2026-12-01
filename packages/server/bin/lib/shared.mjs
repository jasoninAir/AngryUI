/**
 * Shared helpers for the `agy-acp` service CLI.
 *
 * The parts that do not depend on the service manager live here: talking to
 * the console's health endpoint, reading its configuration, building it and
 * tailing a log file.
 */
import { execFile, execFileSync, spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';

const BIN_DIR = path.dirname(fileURLToPath(import.meta.url));
export const SERVER_DIR = path.resolve(BIN_DIR, '..', '..');
export const REPO_ROOT = path.resolve(SERVER_DIR, '..', '..');

/**
 * Whether the console understands ANSI escapes and Unicode symbols.
 *
 * Windows Terminal, ConEmu and ANSICON handle both. A legacy conhost window
 * only does once its code page is UTF-8 (65001); otherwise the CLI falls back
 * to plain ASCII markers so the output stays readable.
 */
function detectWindowsCodePage() {
  if (process.platform !== 'win32' || !process.stdout.isTTY) return 65001;
  try {
    const out = execFileSync(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', 'chcp'], {
      encoding: 'utf8',
      windowsHide: true,
      timeout: 3000,
    });
    return Number(out.trim().match(/(\d+)\s*$/)?.[1] ?? 0) || 65001;
  } catch {
    return 65001;
  }
}

const WINDOWS_CODE_PAGE = detectWindowsCodePage();
const MODERN_WINDOWS_TERMINAL = Boolean(
  process.env.WT_SESSION ||
    process.env.TERM_PROGRAM ||
    process.env.ConEmuANSI === 'ON' ||
    process.env.ANSICON ||
    process.env.WEZTERM_PANE,
);
const USE_COLOR =
  Boolean(process.stdout.isTTY) &&
  !process.env.NO_COLOR &&
  (process.platform !== 'win32' || MODERN_WINDOWS_TERMINAL || WINDOWS_CODE_PAGE === 65001);

/** Status markers that survive a legacy Windows console. */
export const marks =
  process.platform !== 'win32' || MODERN_WINDOWS_TERMINAL || WINDOWS_CODE_PAGE === 65001
    ? { ok: '✓', warn: '!', fail: '✗', alert: '⚠' }
    : { ok: 'OK', warn: '!', fail: 'ERR', alert: '!' };

const paint = (code) => (text) => (USE_COLOR ? `\u001b[${code}m${text}\u001b[0m` : text);

export const c = {
  dim: paint(2),
  bold: paint(1),
  green: paint(32),
  yellow: paint(33),
  red: paint(31),
  cyan: paint(36),
};

/**
 * Display width of a string, counting CJK characters as two columns. `padEnd`
 * counts code units, so Chinese labels would otherwise sit out of line with
 * the ASCII ones next to them.
 */
export function displayWidth(text) {
  let width = 0;
  for (const ch of text) {
    const cp = ch.codePointAt(0);
    const wide =
      cp >= 0x1100 &&
      (cp <= 0x115f ||
        cp === 0x2329 ||
        cp === 0x232a ||
        (cp >= 0x2e80 && cp <= 0xa4cf) ||
        (cp >= 0xac00 && cp <= 0xd7a3) ||
        (cp >= 0xf900 && cp <= 0xfaff) ||
        (cp >= 0xfe30 && cp <= 0xfe6f) ||
        (cp >= 0xff00 && cp <= 0xff60) ||
        (cp >= 0xffe0 && cp <= 0xffe6) ||
        (cp >= 0x20000 && cp <= 0x3fffd));
    width += wide ? 2 : 1;
  }
  return width;
}

/** Pads a string to a display width. */
export function padDisplay(text, width) {
  return text + ' '.repeat(Math.max(0, width - displayWidth(text)));
}

/** Runs a command and resolves with its exit code and output. */
export function run(cmd, args, options = {}) {
  return new Promise((resolve) => {
    execFile(
      cmd,
      args,
      { encoding: 'utf8', windowsHide: true, ...options },
      (error, stdout, stderr) => {
        resolve({ code: error ? (error.code ?? 1) : 0, stdout, stderr });
      },
    );
  });
}

/** Whether a command exists on `PATH`. */
export function commandExists(cmd, env = process.env, platform = process.platform, exists = existsSync) {
  const join = platform === 'win32' ? path.win32.join : path.join;
  const separator = platform === 'win32' ? ';' : path.delimiter;
  const dirs = (env.PATH ?? env.Path ?? '')
    .split(separator)
    .filter(Boolean);
  if (platform !== 'win32') return dirs.some((dir) => exists(join(dir, cmd)));

  // Windows resolves a bare name through PATHEXT, so `git` lives in `git.exe`.
  const exts = (env.PATHEXT ?? '.COM;.EXE;.BAT;.CMD')
    .split(';')
    .map((ext) => ext.trim())
    .filter(Boolean);
  const names = /\.[^\\/]+$/.test(cmd) ? [cmd] : exts.map((ext) => `${cmd}${ext.toLowerCase()}`);
  return dirs.some((dir) => names.some((name) => exists(join(dir, name))));
}

/** The console's configuration file, or `null` when it has none yet. */
/** The config file, honouring `--config` and `AGY_ACP_CONFIG` like the server. */
export function configPathFromArgs(argv = process.argv.slice(2)) {
  const flag = argv.findIndex((arg) => arg === '--config' || arg.startsWith('--config='));
  if (flag !== -1) {
    const inline = argv[flag].slice('--config='.length);
    if (argv[flag].startsWith('--config=') && inline) return path.resolve(inline);
    const next = argv[flag + 1];
    if (!argv[flag].startsWith('--config=') && next) return path.resolve(next);
  }
  const envPath = process.env.AGY_ACP_CONFIG?.trim();
  if (envPath) return path.resolve(envPath);
  return path.join(os.homedir(), '.agy-acp', 'config.json');
}

export async function readConfig() {
  try {
    const raw = await fs.readFile(configPathFromArgs(), 'utf8');
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

/** The port the console listens on. */
export async function resolvePort() {
  const config = await readConfig();
  return config?.server?.port ?? 8787;
}

/** Asks the console whether it is up. */
export async function health() {
  const port = await resolvePort();
  try {
    const res = await fetch(`http://127.0.0.1:${port}/api/health`, {
      signal: AbortSignal.timeout(3000),
    });
    if (!res.ok) return { ok: false, port, detail: `HTTP ${res.status}` };
    const body = await res.json();
    // The console can be up while the agent is not (no `agy`, not signed in),
    // so say which it is instead of "unknown v?".
    const agent = body.agentInfo;
    const detail = agent
      ? `${agent.name} v${agent.version ?? '?'}`
      : 'console up, agent unavailable';
    return {
      ok: true,
      port,
      detail,
      agentInfo: body.agentInfo,
      authHealthy: body.authHealthy,
    };
  } catch (err) {
    return { ok: false, port, detail: err instanceof Error ? err.message : 'unreachable' };
  }
}

/**
 * Prefers a stable node path over the one the current shell happens to use:
 * the service must survive `brew upgrade node` and a switch of nvm/fnm
 * version. Version managers (nvm-windows, fnm, Volta) are covered by their
 * stable shims and aliases.
 */
export function resolveNodeBin(platform = process.platform, env = process.env, exists = existsSync) {
  if (platform === 'win32') {
    const join = path.win32.join;
    const candidates = [
      env.NVM_SYMLINK && join(env.NVM_SYMLINK, 'node.exe'),
      env.ProgramFiles && join(env.ProgramFiles, 'nodejs', 'node.exe'),
      env.LOCALAPPDATA && join(env.LOCALAPPDATA, 'Volta', 'bin', 'node.exe'),
      env.APPDATA && join(env.APPDATA, 'fnm', 'aliases', 'default', 'node.exe'),
    ].filter(Boolean);
    for (const candidate of candidates) {
      if (exists(candidate)) return candidate;
    }
    return process.execPath;
  }
  for (const candidate of ['/opt/homebrew/bin/node', '/usr/local/bin/node', '/usr/bin/node']) {
    if (exists(candidate)) return candidate;
  }
  return process.execPath;
}

/**
 * How to invoke npm.
 *
 * On Windows npm is a `.cmd` shim, and spawning it without a shell throws
 * EINVAL on Node >= 20.12.2. Driving `npm-cli.js` with the same node binary
 * avoids the shim entirely; if that layout is unknown, a fixed `cmd /d /s /c
 * npm` is used, never interpolating user input into the command line.
 */
export function npmInvocation({
  platform = process.platform,
  nodeBin = resolveNodeBin(platform),
  env = process.env,
  exists = existsSync,
} = {}) {
  if (platform !== 'win32') return { command: 'npm', args: [] };

  const join = path.win32.join;
  const candidates = [
    join(path.win32.dirname(nodeBin), 'node_modules', 'npm', 'bin', 'npm-cli.js'),
    env.APPDATA && join(env.APPDATA, 'npm', 'node_modules', 'npm', 'bin', 'npm-cli.js'),
  ].filter(Boolean);
  for (const candidate of candidates) {
    if (exists(candidate)) return { command: nodeBin, args: [candidate] };
  }
  return {
    command: env.ComSpec || 'cmd.exe',
    args: ['/d', '/s', '/c', 'npm'],
  };
}

/** The directory the node binary lives in, added to the service `PATH`. */
export function nodeBinDir() {
  return path.dirname(resolveNodeBin());
}

/** Rebuilds the shared, server and web bundles. */
export async function cmdBuild() {
  // An installed release ships the bundles already; only a checkout has
  // something to build.
  if (!existsSync(path.join(REPO_ROOT, 'packages', 'server', 'src'))) {
    console.log(
      c.yellow('! 已安装的发行版自带构建产物，无需重建；升级请用 npm i -g angryui@latest'),
    );
    return;
  }
  const npm = npmInvocation();
  const result = await run(npm.command, [...npm.args, 'run', 'build'], { cwd: REPO_ROOT });
  process.stdout.write(result.stdout);
  if (result.code !== 0) {
    process.stderr.write(result.stderr);
    process.exit(result.code);
  }
  console.log(c.green('✓ 构建完成'));
}

/**
 * Prints the last lines of a log file, or follows it.
 *
 * Used where the platform has no journal (a container, Windows, or macOS
 * before the launchd log exists). Windows has no `tail`, so following there is
 * done in pure Node by polling the file and reading only the new bytes.
 */
export async function tailFile(file, follow) {
  if (!existsSync(file)) {
    console.error(c.red(`✗ 日志不存在: ${file}`));
    process.exit(1);
  }
  if (!follow) {
    const content = await fs.readFile(file, 'utf8');
    console.log(content.split('\n').slice(-80).join('\n'));
    return;
  }
  if (process.platform === 'win32') {
    await followFileNode(file);
    return;
  }
  const child = spawn('tail', ['-f', file], { stdio: 'inherit' });
  child.on('exit', (code) => process.exit(code ?? 0));
}

/** Follows a file through appends and rotation without relying on `tail`. */
async function followFileNode(file) {
  const content = await fs.readFile(file, 'utf8');
  process.stdout.write(`${content.split('\n').slice(-80).join('\n')}\n`);
  let offset = Buffer.byteLength(content, 'utf8');

  const timer = setInterval(async () => {
    try {
      const stat = await fs.stat(file);
      // A rotation renames the file and creates a smaller one: start over.
      if (stat.size < offset) offset = 0;
      if (stat.size === offset) return;
      const handle = await fs.open(file, 'r');
      try {
        const length = stat.size - offset;
        const buffer = Buffer.alloc(length);
        await handle.read(buffer, 0, length, offset);
        offset = stat.size;
        process.stdout.write(buffer.toString('utf8'));
      } finally {
        await handle.close();
      }
    } catch {
      // The file can disappear for a moment while it is rotated.
    }
  }, 500);

  const stop = () => {
    clearInterval(timer);
    process.exit(0);
  };
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
}

/** Links the CLI globally so `agy-acp` is on the PATH. */
export async function linkGlobalCommand() {
  // An installed package brings the command with it; only a checkout has to
  // be linked, and linking inside node_modules would be wrong.
  if (REPO_ROOT.includes(`${path.sep}node_modules${path.sep}`)) {
    if (commandExists('agy-acp')) {
      console.log(c.green('✓ 全局命令已就绪: agy-acp'));
      return true;
    }
    console.error(
      c.yellow('⚠ 全局命令不在 PATH 上；请把 npm 的全局 bin 目录加入 PATH，或重新安装本包。'),
    );
    return false;
  }

  console.log(c.dim('  链接全局命令 agy-acp ...'));
  const npm = npmInvocation();
  const link = await run(npm.command, [...npm.args, 'link'], { cwd: SERVER_DIR });
  if (link.code !== 0) {
    console.error(c.yellow(`⚠ 全局链接失败，可手动执行: cd ${SERVER_DIR} && npm link`));
    return false;
  }
  console.log(c.green('✓ 全局命令已就绪: agy-acp'));
  if (process.platform === 'win32') {
    console.log(c.dim('  若新终端里仍找不到 agy-acp，请重新打开终端（PATH 由 npm 安装目录提供）。'));
  }
  return true;
}
