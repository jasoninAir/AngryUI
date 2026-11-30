#!/usr/bin/env node
/**
 * agy-acp — unified service control for the Antigravity ACP web console.
 *
 * The console normally runs as a supervised background service so it is
 * already there when the phone opens the page. Which supervisor that is
 * depends on the platform: launchd on macOS, `systemd --user` on Linux.
 *
 *   agy-acp install    install the background service and link this command
 *   agy-acp uninstall  remove the background service
 *   agy-acp start      start the service
 *   agy-acp stop       stop the service
 *   agy-acp restart    restart the service
 *   agy-acp status     show service / port / health state
 *   agy-acp logs       show or follow the service log
 *   agy-acp doctor     check everything the console needs on this machine
 *   agy-acp build      rebuild shared + server + web bundles
 */
import * as fs from 'node:fs/promises';
import { c, cmdBuild, padDisplay, REPO_ROOT } from './lib/shared.mjs';
import { DarwinLaunchdProvider } from './lib/darwin-provider.mjs';
import { LinuxSystemdProvider } from './lib/linux-provider.mjs';
import { WindowsServiceProvider } from './lib/windows-provider.mjs';
import { cmdDoctor } from './lib/doctor.mjs';
import {
  CLI_TOKEN_FILE,
  credentialHint,
  readCliTokenState,
  readOsCredential,
  secretStoreLabel,
  writeCliToken,
} from './lib/credentials.mjs';

/** Picks the service supervisor for this platform. */
function selectProvider(args) {
  if (process.platform === 'darwin') return new DarwinLaunchdProvider();
  if (process.platform === 'linux') return new LinuxSystemdProvider();
  if (process.platform === 'win32') return new WindowsServiceProvider(args);
  return null;
}

async function cmdAuthSync() {
  const credential = await readOsCredential();
  if (!credential.ok) {
    console.error(c.red('✗ 无法从系统密钥环读取凭证。'));
    console.error(c.dim(`  ${secretStoreLabel()}`));
    console.error(c.dim(`  ${credential.error}`));
    console.error('');
    console.error(c.yellow(credentialHint()));
    process.exit(1);
  }
  await writeCliToken(credential.value);
  console.log(c.green(`✓ 已写入 ${CLI_TOKEN_FILE}`));
  console.log(c.dim('  Antigravity CLI 的无头进程将回退读取该文件，重启服务后生效：agy-acp restart'));
}

async function cmdAuthStatus() {
  console.log(c.bold('Antigravity 凭证状态'));
  const credential = await readOsCredential();
  console.log(
    `  ${padDisplay('系统密钥环', 14)}: ${
      credential.ok
        ? c.green('可读')
        : c.yellow('不可读') + c.dim(` → ${credential.error}`)
    }`,
  );
  const tokenState = await readCliTokenState();
  const label =
    tokenState.state === 'valid'
      ? c.green(`有效${tokenState.expiry ? ` (到期 ${tokenState.expiry})` : ''}`)
      : tokenState.state === 'expired'
        ? c.yellow(`已过期 (${tokenState.expiry})`)
        : c.red('缺失');
  console.log(`  ${padDisplay('CLI 文件', 14)}: ${label} ${c.dim(CLI_TOKEN_FILE)}`);
}

const HELP = `${c.bold('agy-acp')} — Antigravity ACP 远程控制台 服务管理

  ${c.cyan('install')}      安装后台服务并链接全局命令
  ${c.cyan('uninstall')}    卸载后台服务
  ${c.cyan('start')}        启动服务
  ${c.cyan('stop')}         停止服务
  ${c.cyan('restart')}      重启服务
  ${c.cyan('status')}       查看服务 / 端口 / 健康状态
  ${c.cyan('logs')} [-f]    查看或跟踪服务日志
  ${c.cyan('doctor')}       体检：依赖、凭证、服务、网络、代理
  ${c.cyan('build')}        重新构建 shared + server + web
  ${c.cyan('auth:sync')}    从系统密钥环回写 Antigravity CLI 凭证文件
  ${c.cyan('auth:status')}  查看 Antigravity 凭证状态

仓库: ${REPO_ROOT}`;

/** Commands that do not need a service supervisor. */
const PLATFORM_FREE = new Set(['doctor', 'build', 'auth:sync', 'auth:status', 'help', '--help', '-h']);

/** Commands that drive the background service. */
const SERVICE_COMMANDS = new Set(['install', 'uninstall', 'start', 'stop', 'restart', 'status', 'logs']);

async function main() {
  const [command, ...args] = process.argv.slice(2);

  if (command === undefined || PLATFORM_FREE.has(command)) {
    switch (command) {
      case 'doctor':
        await cmdDoctor();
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
      default:
        console.log(HELP);
    }
    return;
  }

  if (!SERVICE_COMMANDS.has(command)) {
    console.error(c.red(`✗ 未知命令: ${command}`));
    console.log(HELP);
    process.exit(1);
  }

  const provider = selectProvider(args);
  if (!provider) {
    console.error(c.red(`✗ 当前平台 (${process.platform}) 暂不支持服务管理。`));
    console.error(c.dim('  npm start 仍可在前台运行服务。'));
    process.exit(1);
  }

  switch (command) {
    case 'install':
      await provider.install();
      break;
    case 'uninstall':
      await provider.uninstall();
      break;
    case 'start':
      await provider.start();
      break;
    case 'stop':
      await provider.stop();
      break;
    case 'restart':
      await provider.restart();
      break;
    case 'status':
      await provider.status();
      break;
    case 'logs':
      await provider.logs(args);
      break;
  }
}

main().catch((err) => {
  console.error(c.red(`✗ ${err instanceof Error ? err.message : String(err)}`));
  process.exit(1);
});
