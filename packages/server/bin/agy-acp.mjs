#!/usr/bin/env node
/**
 * agy-acp — unified service control for the Antigravity ACP web console.
 *
 * The server normally runs as a macOS launchd agent (KeepAlive + RunAtLoad),
 * so every subcommand here drives that agent instead of spawning a second
 * copy that would fight it for the TCP port.
 *
 *   agy-acp install    install the launchd agent and link this command globally
 *   agy-acp start      start (or restart) the service
 *   agy-acp stop       stop the service
 *   agy-acp restart    restart the service
 *   agy-acp status     show service / port / health state
 *   agy-acp logs       tail the service log (-f to follow)
 *   agy-acp build      rebuild shared + server + web bundles
 */
import { execFile, execFileSync, spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';

const LABEL = 'com.agy-acp.server';
const BIN_DIR = path.dirname(fileURLToPath(import.meta.url));
const SERVER_DIR = path.resolve(BIN_DIR, '..');
const REPO_ROOT = path.resolve(SERVER_DIR, '..', '..');
const PLIST_SRC = path.join(REPO_ROOT, 'deploy', `${LABEL}.plist`);
const PLIST_TARGET = path.join(os.homedir(), 'Library', 'LaunchAgents', `${LABEL}.plist`);
const LOG_DIR = path.join(os.homedir(), 'Library', 'Logs');
const STDOUT_LOG = path.join(LOG_DIR, 'agy-acp.stdout.log');
const STDERR_LOG = path.join(LOG_DIR, 'agy-acp.stderr.log');
const UID = process.getuid?.() ?? 501;
const DOMAIN = `gui/${UID}`;

const USE_COLOR = Boolean(process.stdout.isTTY) && !process.env.NO_COLOR;
const paint = (code) => (text) => (USE_COLOR ? `\u001b[${code}m${text}\u001b[0m` : text);

const c = {
  dim: paint(2),
  bold: paint(1),
  green: paint(32),
  yellow: paint(33),
  red: paint(31),
  cyan: paint(36),
};

function run(cmd, args, options = {}) {
  return new Promise((resolve) => {
    execFile(cmd, args, { encoding: 'utf8', ...options }, (error, stdout, stderr) => {
      resolve({ code: error ? (error.code ?? 1) : 0, stdout, stderr });
    });
  });
}

/** launchctl exit status 113/37 mean "not loaded" in different macOS versions. */
function isNotLoaded(result) {
  return (
    result.code !== 0 &&
    /not found|No such process|Boolean error|does not exist|not loaded/i.test(
      `${result.stderr}${result.stdout}`,
    )
  );
}

async function jobStatus() {
  const result = await run('launchctl', ['print', `${DOMAIN}/${LABEL}`]);
  if (result.code !== 0) return null;
  const pid = Number(result.stdout.match(/^\s*pid = (\d+)/m)?.[1] ?? 0);
  const state = result.stdout.match(/^\s*state = (\S+)/m)?.[1] ?? 'unknown';
  return { loaded: true, pid: pid || null, state };
}

async function readConfig() {
  try {
    const raw = await fs.readFile(path.join(os.homedir(), '.agy-acp', 'config.json'), 'utf8');
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

async function health() {
  const config = await readConfig();
  const port = config?.server?.port ?? 8787;
  try {
    const res = await fetch(`http://127.0.0.1:${port}/api/health`, {
      signal: AbortSignal.timeout(3000),
    });
    if (!res.ok) return { ok: false, port, detail: `HTTP ${res.status}` };
    const body = await res.json();
    return {
      ok: true,
      port,
      detail: `${body.agentInfo?.name ?? 'unknown'} v${body.agentInfo?.version ?? '?'}`,
      agentInfo: body.agentInfo,
      authHealthy: body.authHealthy,
    };
  } catch (err) {
    return { ok: false, port, detail: err instanceof Error ? err.message : 'unreachable' };
  }
}

/**
 * Prefers a stable node symlink over the version-pinned Homebrew Cellar path:
 * the agent must survive a `brew upgrade node`.
 */
function resolveNodeBin() {
  for (const candidate of ['/opt/homebrew/bin/node', '/usr/local/bin/node', '/usr/bin/node']) {
    if (existsSync(candidate)) return candidate;
  }
  return process.execPath;
}

/**
 * The service commands drive a macOS launchd agent. On other platforms there
 * is no launchd to talk to, so say so plainly instead of failing with a
 * missing `~/Library/LaunchAgents` or an unknown `launchctl` error.
 */
const LAUNCHD_ONLY = new Set(['install', 'start', 'stop', 'restart', 'status', 'logs']);

function requireLaunchd(command) {
  if (process.platform === 'darwin' || !LAUNCHD_ONLY.has(command)) return;
  console.error(c.red(`✗ \`agy-acp ${command}\` 只支持 macOS（launchd 常驻服务）。`));
  console.error(c.dim('  Linux 请使用 systemd --user 单元：'));
  console.error(c.dim('    cp deploy/agy-acp.service ~/.config/systemd/user/'));
  console.error(c.dim('    systemctl --user enable --now agy-acp.service'));
  console.error(c.dim('  其余子命令（build / auth:* / help）在所有平台可用。'));
  process.exit(1);
}

async function cmdInstall() {
  let template;
  try {
    template = await fs.readFile(PLIST_SRC, 'utf8');
  } catch {
    console.error(c.red(`✗ 找不到 plist 模板: ${PLIST_SRC}`));
    process.exit(1);
  }

  const nodeBin = resolveNodeBin();
  const filled = template
    .replaceAll('/Users/YOUR_USER', os.homedir())
    .replaceAll('YOUR_REPO_ROOT', REPO_ROOT)
    .replaceAll('/opt/homebrew/bin/node', nodeBin);

  await fs.mkdir(path.dirname(PLIST_TARGET), { recursive: true });
  await fs.writeFile(PLIST_TARGET, filled, 'utf8');
  console.log(c.green(`✓ 已写入 ${PLIST_TARGET}`));

  const existing = await jobStatus();
  if (existing) {
    // Already registered: keep the loaded job and let it pick up the new plist.
    console.log(c.dim('  服务已注册，重启以应用新的 plist ...'));
    const kick = await run('launchctl', ['kickstart', '-k', `${DOMAIN}/${LABEL}`]);
    if (kick.code !== 0) {
      console.error(c.red(`✗ 重启失败: ${kick.stderr.trim()}`));
      process.exit(1);
    }
  } else {
    const boot = await run('launchctl', ['bootstrap', DOMAIN, PLIST_TARGET]);
    if (boot.code !== 0) {
      console.error(c.red(`✗ launchctl bootstrap 失败: ${boot.stderr.trim()}`));
      process.exit(1);
    }
  }
  console.log(c.green(`✓ 已注册 launchd 服务 ${LABEL}`));

  console.log(c.dim('  链接全局命令 agy-acp ...'));
  const link = await run('npm', ['link'], { cwd: SERVER_DIR });
  if (link.code !== 0) {
    console.error(c.yellow(`⚠ 全局链接失败，可手动执行: cd ${SERVER_DIR} && npm link`));
  } else {
    console.log(c.green('✓ 全局命令已就绪: agy-acp'));
  }

  console.log('');
  console.log(c.bold('下一步:'));
  console.log(`  ${c.cyan('agy-acp status')}   查看运行状态`);
  console.log(`  ${c.cyan('agy-acp logs -f')} 跟踪服务日志`);
}

async function cmdStart() {
  let status = await jobStatus();
  if (!status) {
    // bootout unloads the agent; the plist stays on disk, so re-register it.
    if (!existsSync(PLIST_TARGET)) {
      console.error(c.red(`✗ 服务未安装。先执行: agy-acp install`));
      process.exit(1);
    }
    const boot = await run('launchctl', ['bootstrap', DOMAIN, PLIST_TARGET]);
    if (boot.code !== 0 && !/already bootstrapped|service already/i.test(boot.stderr)) {
      console.error(c.red(`✗ 注册服务失败: ${boot.stderr.trim()}`));
      process.exit(1);
    }
    status = await jobStatus();
  }
  const result = await run('launchctl', ['kickstart', `${DOMAIN}/${LABEL}`]);
  if (result.code !== 0) {
    console.error(c.red(`✗ 启动失败: ${result.stderr.trim()}`));
    process.exit(1);
  }
  console.log(c.green('✓ 服务已启动'));
}

async function cmdStop() {
  const result = await run('launchctl', ['bootout', `${DOMAIN}/${LABEL}`]);
  if (result.code !== 0) {
    if (isNotLoaded(result)) {
      console.log(c.yellow('服务本来就未在运行'));
      return;
    }
    console.error(c.red(`✗ 停止失败: ${result.stderr.trim()}`));
    process.exit(1);
  }
  console.log(c.green('✓ 服务已停止') + c.dim(` (plist 已保留: ${PLIST_TARGET})`));
}

async function cmdRestart() {
  let status = await jobStatus();
  if (!status) {
    if (!existsSync(PLIST_TARGET)) {
      console.error(c.red(`✗ 服务未安装。先执行: agy-acp install`));
      process.exit(1);
    }
    const boot = await run('launchctl', ['bootstrap', DOMAIN, PLIST_TARGET]);
    if (boot.code !== 0 && !/already bootstrapped|service already/i.test(boot.stderr)) {
      console.error(c.red(`✗ 注册服务失败: ${boot.stderr.trim()}`));
      process.exit(1);
    }
    status = await jobStatus();
  }
  const result = await run('launchctl', ['kickstart', '-k', `${DOMAIN}/${LABEL}`]);
  if (result.code !== 0) {
    console.error(c.red(`✗ 重启失败: ${result.stderr.trim()}`));
    process.exit(1);
  }
  console.log(c.green('✓ 服务已重启'));
}

async function cmdStatus() {
  const status = await jobStatus();
  const check = await health();
  const config = await readConfig();

  console.log(c.bold('agy-acp 服务状态'));
  console.log(`  服务    : ${LABEL}`);
  if (!status) {
    const installed = existsSync(PLIST_TARGET);
    console.log(
      installed
        ? `  状态    : ${c.yellow('已停止')}  ${c.dim('(已卸载，plist 已保留 → agy-acp start)')}`
        : `  状态    : ${c.yellow('未安装')}  ${c.dim('→ agy-acp install')}`,
    );
  } else {
    const running = status.state === 'running';
    console.log(
      `  状态    : ${running ? c.green('running') : c.yellow(status.state)}${status.pid ? c.dim(` (pid ${status.pid})`) : ''}`,
    );
  }
  console.log(
    `  监听    : ${c.dim(`${config?.server?.host ?? '0.0.0.0'}:${config?.server?.port ?? 8787}`)}`,
  );
  console.log(
    `  健康    : ${check.ok ? c.green('ok') : c.yellow('unreachable')} ${c.dim(check.detail)}`,
  );
  console.log(`  日志    : ${c.dim(STDOUT_LOG)}`);
}

/* -------------------------------------------------------------------------- */
/* Credentials                                                                */
/* -------------------------------------------------------------------------- */

const KEYCHAIN_SERVICE = 'gemini';
const KEYCHAIN_ACCOUNT = 'antigravity';
const CLI_TOKEN_FILE = path.join(
  os.homedir(),
  '.gemini',
  'antigravity-cli',
  'antigravity-oauth-token',
);

/** Reads the Antigravity CLI credential from the macOS keychain. */
async function readKeychainToken() {
  const result = await run('/usr/bin/security', [
    'find-generic-password',
    '-s',
    KEYCHAIN_SERVICE,
    '-a',
    KEYCHAIN_ACCOUNT,
    '-w',
  ]);
  if (result.code !== 0) {
    return { ok: false, error: (result.stderr || '').trim() };
  }
  return { ok: true, value: result.stdout.trim() };
}

/** Builds the CLI's on-disk token envelope from a raw access token. */
function toTokenEnvelope(raw) {
  let accessToken = raw;
  let expiry = null;
  if (raw.startsWith('{')) {
    try {
      const parsed = JSON.parse(raw);
      const token = parsed?.token ?? parsed;
      if (typeof token?.access_token === 'string') {
        accessToken = token.access_token;
        expiry = typeof token.expiry === 'string' ? token.expiry : null;
      }
    } catch {
      /* fall through: treat the value as a bare token */
    }
  }
  if (!expiry) {
    // The JWT payload carries the real expiry.
    try {
      const payload = JSON.parse(Buffer.from(accessToken.split('.')[1], 'base64').toString('utf8'));
      if (typeof payload.exp === 'number') expiry = new Date(payload.exp * 1000).toISOString();
    } catch {
      /* expiry stays unknown */
    }
  }
  return {
    token: {
      access_token: accessToken,
      token_type: 'Bearer',
      ...(expiry ? { expiry } : {}),
    },
    auth_method: 'consumer',
  };
}

async function cmdAuthSync() {
  const keychain = await readKeychainToken();
  if (!keychain.ok) {
    console.error(c.red('✗ 无法从 macOS 钥匙串读取凭证。'));
    console.error(c.dim(`  service=${KEYCHAIN_SERVICE} account=${KEYCHAIN_ACCOUNT}`));
    console.error(c.dim(`  ${keychain.error}`));
    console.error('');
    console.error(
      c.yellow('  请在你自己的终端里执行一次并点「始终允许」：') +
        `\n    security find-generic-password -s ${KEYCHAIN_SERVICE} -a ${KEYCHAIN_ACCOUNT} -w`,
    );
    process.exit(1);
  }
  const envelope = toTokenEnvelope(keychain.value);
  await fs.mkdir(path.dirname(CLI_TOKEN_FILE), { recursive: true });
  await fs.writeFile(CLI_TOKEN_FILE, `${JSON.stringify(envelope, null, 2)}\n`, {
    encoding: 'utf8',
    mode: 0o600,
  });
  console.log(c.green(`✓ 已写入 ${CLI_TOKEN_FILE}`));
  console.log(c.dim('  Antigravity CLI 的无头进程将回退读取该文件，重启服务后生效：agy-acp restart'));
}

async function cmdAuthStatus() {
  const keychain = await readKeychainToken();
  console.log(c.bold('Antigravity 凭证状态'));
  console.log(
    `  钥匙串  : ${
      keychain.ok
        ? c.green('可读')
        : c.yellow('不可读') + c.dim(' → 需要在终端执行一次 security find-generic-password ...')
    }`,
  );
  let fileState = c.red('缺失');
  try {
    const parsed = JSON.parse(await fs.readFile(CLI_TOKEN_FILE, 'utf8'));
    const expiry = parsed?.token?.expiry;
    const expired = expiry ? Date.parse(expiry) <= Date.now() : false;
    fileState = expired
      ? c.yellow(`已过期 (${expiry})`)
      : c.green(`有效${expiry ? ` (到期 ${expiry})` : ''}`);
  } catch {
    /* keep the default state */
  }
  console.log(`  CLI 文件: ${fileState} ${c.dim(CLI_TOKEN_FILE)}`);
}



async function cmdLogs(args) {
  const follow = args.includes('-f') || args.includes('--follow');
  const file = existsSync(STDOUT_LOG) ? STDOUT_LOG : STDERR_LOG;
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

async function cmdBuild() {
  const result = await run('npm', ['run', 'build'], { cwd: REPO_ROOT });
  process.stdout.write(result.stdout);
  if (result.code !== 0) {
    process.stderr.write(result.stderr);
    process.exit(result.code);
  }
  console.log(c.green('✓ 构建完成'));
}

const HELP = `${c.bold('agy-acp')} — Antigravity ACP 移动端遥控台 服务管理

  ${c.cyan('install')}      安装 launchd 服务并链接全局命令
  ${c.cyan('start')}        启动服务
  ${c.cyan('stop')}         停止服务
  ${c.cyan('restart')}      重启服务
  ${c.cyan('status')}       查看服务 / 端口 / 健康状态
  ${c.cyan('logs')} [-f]    查看或跟踪服务日志
  ${c.cyan('build')}        重新构建 shared + server + web
  ${c.cyan('auth:sync')}    从 macOS 钥匙串回写 Antigravity CLI 凭证文件
  ${c.cyan('auth:status')}  查看 Antigravity 凭证状态

仓库: ${REPO_ROOT}`;

async function main() {
  const [command, ...args] = process.argv.slice(2);
  requireLaunchd(command ?? '');
  switch (command) {
    case 'install':
      await cmdInstall();
      break;
    case 'start':
      await cmdStart();
      break;
    case 'stop':
      await cmdStop();
      break;
    case 'restart':
      await cmdRestart();
      break;
    case 'status':
      await cmdStatus();
      break;
    case 'logs':
      await cmdLogs(args);
      break;
    case 'build':
      await cmdBuild();
      break;
    case 'auth:sync':
      await cmdAuthSync();
      break;
    case 'auth:status':
      await cmdAuthStatus();
      break;
    case 'help':
    case '--help':
    case '-h':
    case undefined:
      console.log(HELP);
      break;
    default:
      console.error(c.red(`✗ 未知命令: ${command}`));
      console.log(HELP);
      process.exit(1);
  }
}

main().catch((err) => {
  console.error(c.red(`✗ ${err instanceof Error ? err.message : String(err)}`));
  process.exit(1);
});
