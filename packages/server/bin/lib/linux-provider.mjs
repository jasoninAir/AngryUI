/**
 * The Linux service provider: a `systemd --user` unit.
 *
 * A user unit runs as the logged-in user and needs no root, which is what
 * makes it the natural counterpart to launchd. Two details matter for a
 * machine that stays on: the unit has to be enabled so it starts at boot,
 * and the user session has to linger, otherwise systemd stops the unit when
 * the last SSH session closes.
 */
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import {
  c,
  commandExists,
  health,
  linkGlobalCommand,
  nodeBinDir,
  readConfig,
  REPO_ROOT,
  resolveNodeBin,
  run,
} from './shared.mjs';

const UNIT = 'agy-acp.service';
const UNIT_DIR = path.join(os.homedir(), '.config', 'systemd', 'user');
const UNIT_PATH = path.join(UNIT_DIR, UNIT);

/** The unit file written at install time. */
export function renderUnit(repoRoot = REPO_ROOT) {
  const nodeBin = resolveNodeBin();
  const pathEntries = [
    nodeBinDir(),
    path.join(os.homedir(), '.local', 'bin'),
    '/usr/local/bin',
    '/usr/bin',
    '/bin',
  ];
  return `[Unit]
Description=AngryUI — Antigravity ACP web console

[Service]
Type=simple
WorkingDirectory=${repoRoot}
ExecStart=${nodeBin} ${repoRoot}/packages/server/dist/index.js
Restart=always
RestartSec=3
Environment=NODE_ENV=production
Environment=PATH=${pathEntries.join(':')}

[Install]
WantedBy=default.target
`;
}

/**
 * Whether a `systemctl --user` call failed because there is no user manager.
 *
 * Three shapes turn up in practice: an error naming the bus, a "not been
 * booted with systemd" message from a container, and `is-system-running`
 * printing `offline` (with exit code 1) when the binaries exist but nothing
 * is running. The exit code alone is not enough — `degraded` is also non-zero
 * on a perfectly usable machine.
 */
export function busLooksUnavailable(result) {
  const stdout = result.stdout ?? '';
  const stderr = result.stderr ?? '';
  if (/^\s*offline\s*$/i.test(stdout.trim())) return true;
  return /Failed to connect to bus|not been booted with systemd|Connection refused|Host is down|No such file or directory/i.test(
    `${stderr}${stdout}`,
  );
}

/** Whether a systemd user bus is reachable at all. */
async function hasUserBus() {
  if (!commandExists('systemctl')) return false;
  const result = await run('systemctl', ['--user', 'is-system-running'], { timeout: 5000 });
  return !busLooksUnavailable(result);
}

/** Whether the user session survives the last logout. */
async function readLinger() {
  const result = await run('loginctl', ['show-user', os.userInfo().username, '-p', 'Linger'], {
    timeout: 5000,
  });
  const value = result.stdout.match(/Linger=(\w+)/)?.[1];
  // `null` means "cannot tell" — a container has no logind to ask.
  if (!value) return null;
  return value === 'yes';
}

/**
 * Parses `systemctl show` output.
 *
 * In a chroot or a container systemctl can exit 0 while printing
 * "Running in chroot, ignoring command 'show'" and no properties at all.
 * A missing `ActiveState` therefore means "no service here", not "unknown
 * state".
 */
export function parseUnitStatus(stdout) {
  const active = stdout.match(/ActiveState=(\S+)/)?.[1];
  if (!active) return null;
  const pid = Number(stdout.match(/MainPID=(\d+)/)?.[1] ?? 0);
  return { active, pid: pid || null, running: active === 'active' };
}

async function unitStatus() {
  const result = await run(
    'systemctl',
    ['--user', 'show', '-p', 'ActiveState', '-p', 'SubState', '-p', 'MainPID', UNIT],
    { timeout: 5000 },
  );
  if (result.code !== 0) return null;
  return parseUnitStatus(result.stdout);
}

export class LinuxSystemdProvider {
  constructor() {
    this.id = UNIT;
    this.managerName = 'systemd --user';
    this.logHint = `journalctl --user -u ${UNIT}`;
  }

  async install() {
    if (!(await hasUserBus())) {
      console.error(c.red('✗ 找不到可用的 systemd --user 总线。'));
      console.error(c.dim('  容器、WSL1 与精简镜像通常没有它。'));
      console.error(c.dim('  这些环境请直接前台运行: npm start'));
      process.exit(1);
    }

    await fs.mkdir(UNIT_DIR, { recursive: true });
    await fs.writeFile(UNIT_PATH, renderUnit(), 'utf8');
    console.log(c.green(`✓ 已写入 ${UNIT_PATH}`));

    const reload = await run('systemctl', ['--user', 'daemon-reload']);
    if (reload.code !== 0) {
      console.error(c.red(`✗ systemctl daemon-reload 失败: ${reload.stderr.trim()}`));
      process.exit(1);
    }

    const enable = await run('systemctl', ['--user', 'enable', '--now', UNIT]);
    if (enable.code !== 0) {
      console.error(c.red(`✗ 启用服务失败: ${enable.stderr.trim()}`));
      process.exit(1);
    }
    console.log(c.green(`✓ 已注册 systemd --user 服务 ${UNIT}`));

    // Without lingering, systemd stops the unit when the last session ends —
    // which on a headless server means the console dies with the SSH session.
    const linger = await readLinger();
    if (linger === true) {
      console.log(c.green('✓ 用户会话已配置 linger，SSH 断开后服务仍会运行'));
    } else if (linger === false) {
      console.log(c.yellow('⚠ 当前用户未启用 linger，SSH 断开后服务会被停止'));
      console.log(c.dim(`  执行一次即可持久生效: loginctl enable-linger ${os.userInfo().username}`));
    } else {
      console.log(c.dim('  linger 状态未知（loginctl 不可用），若服务随 SSH 退出而停止，请执行 loginctl enable-linger'));
    }

    await linkGlobalCommand();

    console.log('');
    console.log(c.bold('下一步:'));
    console.log(`  ${c.cyan('agy-acp status')}   查看运行状态`);
    console.log(`  ${c.cyan('agy-acp logs -f')} 跟踪服务日志`);
  }

  async uninstall() {
    const disable = await run('systemctl', ['--user', 'disable', '--now', UNIT]);
    if (disable.code !== 0) {
      console.error(c.yellow(`⚠ 停止服务失败: ${disable.stderr.trim()}`));
    }
    try {
      await fs.rm(UNIT_PATH, { force: true });
      console.log(c.green(`✓ 已移除 ${UNIT_PATH}`));
    } catch {
      console.log(c.dim(`  unit 文件不存在: ${UNIT_PATH}`));
    }
    await run('systemctl', ['--user', 'daemon-reload']);
    console.log(c.green('✓ 服务已卸载'));
  }

  async start() {
    const result = await run('systemctl', ['--user', 'start', UNIT]);
    if (result.code !== 0) {
      console.error(c.red(`✗ 启动失败: ${result.stderr.trim()}`));
      process.exit(1);
    }
    console.log(c.green('✓ 服务已启动'));
  }

  async stop() {
    const result = await run('systemctl', ['--user', 'stop', UNIT]);
    if (result.code !== 0) {
      const status = await unitStatus();
      if (!status || status.active === 'inactive' || status.active === 'failed') {
        console.log(c.yellow('服务本来就未在运行'));
        return;
      }
      console.error(c.red(`✗ 停止失败: ${result.stderr.trim()}`));
      process.exit(1);
    }
    console.log(c.green('✓ 服务已停止') + c.dim(` (unit 已保留: ${UNIT_PATH})`));
  }

  async restart() {
    const result = await run('systemctl', ['--user', 'restart', UNIT]);
    if (result.code !== 0) {
      console.error(c.red(`✗ 重启失败: ${result.stderr.trim()}`));
      process.exit(1);
    }
    console.log(c.green('✓ 服务已重启'));
  }

  async status() {
    const status = await unitStatus();
    const check = await health();
    const config = await readConfig();

    console.log(c.bold('agy-acp 服务状态'));
    console.log(`  服务    : ${UNIT}`);
    if (!status) {
      const installed = existsSync(UNIT_PATH);
      console.log(
        installed
          ? `  状态    : ${c.yellow('已停止')}  ${c.dim('(已卸载，unit 已保留 → agy-acp start)')}`
          : `  状态    : ${c.yellow('未安装')}  ${c.dim('→ agy-acp install')}`,
      );
    } else {
      console.log(
        `  状态    : ${status.running ? c.green(status.active) : c.yellow(status.active)}${status.pid ? c.dim(` (pid ${status.pid})`) : ''}`,
      );
    }
    console.log(
      `  监听    : ${c.dim(`${config?.server?.host ?? '0.0.0.0'}:${config?.server?.port ?? 8787}`)}`,
    );
    console.log(
      `  健康    : ${check.ok ? c.green('ok') : c.yellow('unreachable')} ${c.dim(check.detail)}`,
    );
    console.log(`  日志    : ${c.dim(this.logHint)}`);
    const linger = await readLinger();
    const lingerText =
      linger === null ? c.dim('不可用') : linger ? c.green('已启用') : c.yellow('未启用');
    console.log(`  linger  : ${lingerText} ${c.dim('(SSH 断开后服务是否继续运行)')}`);
  }

  async logs(args) {
    const follow = args.includes('-f') || args.includes('--follow');
    const journalArgs = ['--user', '-u', UNIT, '-n', '80', '--no-pager'];

    if (follow) {
      // Streaming has to inherit the terminal, or the output only arrives
      // when journalctl finally exits — which for a follow never happens.
      const child = spawn('journalctl', [...journalArgs, '-f'], { stdio: 'inherit' });
      child.on('exit', (code) => process.exit(code ?? 0));
      return;
    }

    const result = await run('journalctl', journalArgs, { timeout: 5000 });
    if (result.code !== 0) {
      console.error(c.red(`✗ 读取日志失败: ${(result.stderr || '').trim()}`));
      process.exit(1);
    }
    process.stdout.write(result.stdout);
  }
}
