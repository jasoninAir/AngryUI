/**
 * Shared helpers for the `agy-acp` service CLI.
 *
 * The parts that do not depend on the service manager live here: talking to
 * the console's health endpoint, reading its configuration, building it and
 * tailing a log file.
 */
import { execFile, spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';

const BIN_DIR = path.dirname(fileURLToPath(import.meta.url));
export const SERVER_DIR = path.resolve(BIN_DIR, '..', '..');
export const REPO_ROOT = path.resolve(SERVER_DIR, '..', '..');

const USE_COLOR = Boolean(process.stdout.isTTY) && !process.env.NO_COLOR;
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
    execFile(cmd, args, { encoding: 'utf8', ...options }, (error, stdout, stderr) => {
      resolve({ code: error ? (error.code ?? 1) : 0, stdout, stderr });
    });
  });
}

/** Whether a command exists on `PATH`. */
export function commandExists(cmd) {
  const dirs = (process.env.PATH ?? '').split(path.delimiter).filter(Boolean);
  return dirs.some((dir) => existsSync(path.join(dir, cmd)));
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
 * Prefers a stable node symlink over the version-pinned Homebrew Cellar path:
 * the agent must survive a `brew upgrade node`. Version managers (nvm, fnm,
 * volta) are covered by the `PATH` the service is given.
 */
export function resolveNodeBin() {
  for (const candidate of ['/opt/homebrew/bin/node', '/usr/local/bin/node', '/usr/bin/node']) {
    if (existsSync(candidate)) return candidate;
  }
  return process.execPath;
}

/** The directory the node binary lives in, added to the service `PATH`. */
export function nodeBinDir() {
  return path.dirname(resolveNodeBin());
}

/** Rebuilds the shared, server and web bundles. */
export async function cmdBuild() {
  const result = await run('npm', ['run', 'build'], { cwd: REPO_ROOT });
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
 * Used where the platform has no journal (a container, or macOS before the
 * launchd log exists).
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
  const child = spawn('tail', ['-f', file], { stdio: 'inherit' });
  child.on('exit', (code) => process.exit(code ?? 0));
}

/** Links the CLI globally so `agy-acp` is on the PATH. */
export async function linkGlobalCommand() {
  console.log(c.dim('  链接全局命令 agy-acp ...'));
  const link = await run('npm', ['link'], { cwd: SERVER_DIR });
  if (link.code !== 0) {
    console.error(c.yellow(`⚠ 全局链接失败，可手动执行: cd ${SERVER_DIR} && npm link`));
    return false;
  }
  console.log(c.green('✓ 全局命令已就绪: agy-acp'));
  return true;
}
