/**
 * The macOS service provider: a launchd agent in the user's LaunchAgents
 * directory, kept alive with `KeepAlive` and started at boot with
 * `RunAtLoad`.
 */
import { existsSync } from 'node:fs';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import {
  c,
  health,
  linkGlobalCommand,
  readConfig,
  REPO_ROOT,
  resolveNodeBin,
  run,
  tailFile,
} from './shared.mjs';

const LABEL = 'com.agy-acp.server';
const PLIST_SRC = path.join(REPO_ROOT, 'deploy', `${LABEL}.plist`);
const PLIST_TARGET = path.join(os.homedir(), 'Library', 'LaunchAgents', `${LABEL}.plist`);
const LOG_DIR = path.join(os.homedir(), 'Library', 'Logs');
const STDOUT_LOG = path.join(LOG_DIR, 'agy-acp.stdout.log');
const STDERR_LOG = path.join(LOG_DIR, 'agy-acp.stderr.log');
const UID = process.getuid?.() ?? 501;
const DOMAIN = `gui/${UID}`;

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

export class DarwinLaunchdProvider {
  constructor() {
    this.id = LABEL;
    this.managerName = 'launchd';
    this.logHint = STDOUT_LOG;
  }

  async install() {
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

    await linkGlobalCommand();

    console.log('');
    console.log(c.bold('下一步:'));
    console.log(`  ${c.cyan('agy-acp status')}   查看运行状态`);
    console.log(`  ${c.cyan('agy-acp logs -f')} 跟踪服务日志`);
  }

  async uninstall() {
    const result = await run('launchctl', ['bootout', `${DOMAIN}/${LABEL}`]);
    if (result.code !== 0 && !isNotLoaded(result)) {
      console.error(c.red(`✗ 卸载失败: ${result.stderr.trim()}`));
      process.exit(1);
    }
    try {
      await fs.rm(PLIST_TARGET, { force: true });
      console.log(c.green(`✓ 已移除 ${PLIST_TARGET}`));
    } catch {
      console.log(c.dim(`  plist 不存在: ${PLIST_TARGET}`));
    }
    console.log(c.green('✓ 服务已卸载'));
  }

  async start() {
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

  async stop() {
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

  async restart() {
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

  async status() {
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

  async logs(args) {
    const follow = args.includes('-f') || args.includes('--follow');
    await tailFile(existsSync(STDOUT_LOG) ? STDOUT_LOG : STDERR_LOG, follow);
  }
}
