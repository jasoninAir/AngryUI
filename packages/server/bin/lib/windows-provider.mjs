/**
 * The Windows service provider.
 *
 * A console app cannot be kept alive by launchd or systemd on Windows, and a
 * real Windows service needs administrator rights. The default therefore is a
 * per-user Scheduled Task: it starts at logon, has no 72-hour execution limit,
 * runs on battery, and comes back after a crash. When a GPO blocks
 * `schtasks`, the same command falls back to the per-user Run key. A WinSW
 * service template is shipped for machines that do want a supervised service.
 */
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import {
  c,
  health,
  linkGlobalCommand,
  marks,
  readConfig,
  REPO_ROOT,
  resolveNodeBin,
  run,
  tailFile,
} from './shared.mjs';

export const TASK_NAME = 'agy-acp';
export const RUN_KEY = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run';
export const RUN_VALUE = 'agy-acp';
export const DEFAULT_LOG_DIR = path.join(os.homedir(), '.agy-acp', 'logs');
const TASK_XML_PATH = path.join(os.homedir(), '.agy-acp', 'agy-acp.task.xml');
const ACTIVE_LOG = path.join(DEFAULT_LOG_DIR, 'agy-acp.log');
const SERVER_PID = path.join(os.homedir(), '.agy-acp', 'server.pid');
const SERVER_SCRIPT = path.join(REPO_ROOT, 'packages', 'server', 'dist', 'index.js');
const LAUNCHER = path.join(REPO_ROOT, 'packages', 'server', 'bin', 'lib', 'windows-launcher.mjs');

/** `10.0.22631.4890` → 22631; `6.3.9600` → 9600. */
export function windowsBuild(release) {
  const parts = String(release ?? '').split('.').map(Number);
  const build = parts[2];
  return Number.isInteger(build) && build > 0 ? build : 0;
}

/** Windows 10 1809 / Server 2019 and newer get the full feature set. */
export function windowsTier(build) {
  return build >= 17763 ? 1 : 2;
}

export function escapeXml(text) {
  return String(text)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;');
}

/** `--mode startup|service|task`; `task` is the default. */
export function parseMode(args) {
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (arg === '--mode') return normaliseMode(args[index + 1]);
    if (arg.startsWith('--mode=')) return normaliseMode(arg.slice('--mode='.length));
  }
  return 'task';
}

function normaliseMode(value) {
  return value === 'task' || value === 'startup' || value === 'service' ? value : null;
}

function quoteWin(value) {
  return `"${value}"`;
}

function psQuote(value) {
  return `'${String(value).replaceAll("'", "''")}'`;
}

/** The HKCU Run value, with every path quoted so spaces survive. */
export function renderRunKeyCommand({ nodeBin, launcherPath, logDir }) {
  return [
    quoteWin(nodeBin),
    quoteWin(launcherPath),
    '--log-dir',
    quoteWin(logDir),
  ].join(' ');
}

/**
 * The Scheduled Task definition.
 *
 * The action runs PowerShell inside conhost with a hidden window. Wrapping it
 * in `conhost.exe` keeps the process on the legacy console host: when Windows
 * Terminal is the default terminal, a bare `powershell -WindowStyle Hidden`
 * is handed off and draws a visible window. No `.vbs` launcher is involved.
 */
export function renderTaskXml({
  nodeBin,
  scriptPath,
  workingDir,
  logDir,
  userId,
  conhostBin = path.join(
    process.env.SystemRoot ?? process.env.SYSTEMROOT ?? 'C:\\Windows',
    'System32',
    'conhost.exe',
  ),
  powershellBin = path.join(
    process.env.SystemRoot ?? process.env.SYSTEMROOT ?? 'C:\\Windows',
    'System32',
    'WindowsPowerShell',
    'v1.0',
    'powershell.exe',
  ),
  taskName = TASK_NAME,
}) {
  const argumentsText = `${quoteWin(powershellBin)} -NoProfile -NonInteractive -WindowStyle Hidden -Command "& ${psQuote(nodeBin)} ${psQuote(scriptPath)} --log-dir ${psQuote(logDir)}"`;
  const command = conhostBin;

  return `<?xml version="1.0" encoding="UTF-16"?>
<Task version="1.2" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">
  <RegistrationInfo>
    <Description>AngryUI — Antigravity ACP web console</Description>
    <URI>\\${escapeXml(taskName)}</URI>
  </RegistrationInfo>
  <Triggers>
    <LogonTrigger>
      <Enabled>true</Enabled>
      <UserId>${escapeXml(userId)}</UserId>
    </LogonTrigger>
  </Triggers>
  <Principals>
    <Principal id="Author">
      <UserId>${escapeXml(userId)}</UserId>
      <LogonType>InteractiveToken</LogonType>
      <RunLevel>LeastPrivilege</RunLevel>
    </Principal>
  </Principals>
  <Settings>
    <MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy>
    <DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries>
    <StopIfGoingOnBatteries>false</StopIfGoingOnBatteries>
    <AllowHardTerminate>true</AllowHardTerminate>
    <StartWhenAvailable>true</StartWhenAvailable>
    <RunOnlyIfNetworkAvailable>false</RunOnlyIfNetworkAvailable>
    <IdleSettings>
      <StopOnIdleEnd>false</StopOnIdleEnd>
      <RestartOnIdle>false</RestartOnIdle>
    </IdleSettings>
    <AllowStartOnDemand>true</AllowStartOnDemand>
    <Enabled>true</Enabled>
    <Hidden>true</Hidden>
    <RunOnlyIfIdle>false</RunOnlyIfIdle>
    <WakeToRun>false</WakeToRun>
    <ExecutionTimeLimit>PT0S</ExecutionTimeLimit>
    <Priority>7</Priority>
    <RestartOnFailure>
      <Interval>PT1M</Interval>
      <Count>999</Count>
    </RestartOnFailure>
  </Settings>
  <Actions Context="Author">
    <Exec>
      <Command>${escapeXml(command)}</Command>
      <Arguments>${escapeXml(argumentsText)}</Arguments>
      <WorkingDirectory>${escapeXml(workingDir)}</WorkingDirectory>
    </Exec>
  </Actions>
</Task>
`;
}

function isProcessAlive(pid) {
  if (!pid) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    // A process owned by another user still exists; access is just denied.
    return err?.code === 'EPERM';
  }
}

async function readServerPid() {
  try {
    const pid = Number((await fs.readFile(SERVER_PID, 'utf8')).trim());
    return Number.isInteger(pid) && pid > 0 ? pid : null;
  } catch {
    return null;
  }
}

async function hasScheduledTask() {
  return (await run('schtasks', ['/Query', '/TN', TASK_NAME], { timeout: 5000 })).code === 0;
}

async function hasRunValue() {
  return (await run('reg', ['query', RUN_KEY, '/v', RUN_VALUE], { timeout: 5000 })).code === 0;
}

function currentUserId() {
  const user = os.userInfo().username;
  return process.env.USERDOMAIN ? `${process.env.USERDOMAIN}\\${user}` : user;
}

/** A `schtasks` failure that a restricted or GPO-managed machine produces. */
function looksDenied(detail) {
  return /access is denied|access denied|拒绝访问|0x80070005|disabled by|已被禁用|not allowed|不允许/i.test(
    detail,
  );
}

export class WindowsServiceProvider {
  constructor(args = []) {
    this.id = TASK_NAME;
    this.managerName = 'Task Scheduler';
    this.logHint = ACTIVE_LOG;
    this.mode = parseMode(args);
  }

  invalidMode() {
    console.error(c.red(`✗ 未知的安装模式: ${process.argv.find((arg) => arg.includes('--mode')) ?? ''}`));
    console.error(c.dim('  可用: --mode task（默认）、--mode startup、--mode service'));
    process.exit(1);
  }

  /** Starts the console detached from this short-lived CLI process. */
  async launch() {
    await fs.mkdir(DEFAULT_LOG_DIR, { recursive: true });
    const child = spawn(resolveNodeBin(), [LAUNCHER, '--log-dir', DEFAULT_LOG_DIR], {
      cwd: REPO_ROOT,
      detached: true,
      stdio: 'ignore',
      windowsHide: true,
    });
    child.unref();
  }

  async install() {
    const mode = this.mode ?? this.invalidMode();
    if (mode === 'service') {
      console.log(c.bold('可选的管理员服务模式'));
      console.log('  Task Scheduler 模式已经免管理员满足了开机自启。');
      console.log('  如果确实需要由服务控制管理器托管，请用管理员 PowerShell 执行：');
      console.log(
        c.cyan(
          `    "${path.join(REPO_ROOT, 'deploy', 'windows', 'install-service.ps1')}" -RepoRoot "${REPO_ROOT}" -ServiceAccount "<专用账号>"`,
        ),
      );
      console.log(c.dim('  该脚本默认拒绝 LocalSystem，并要求单独提供运行账号。'));
      return;
    }
    if (!existsSync(SERVER_SCRIPT)) {
      console.error(c.red(`✗ 找不到 ${SERVER_SCRIPT}`));
      console.error(c.dim('  请先执行: npm run build'));
      process.exit(1);
    }
    if (mode === 'startup') return this.installStartup();
    if (await hasRunValue()) {
      await run('reg', ['delete', RUN_KEY, '/v', RUN_VALUE, '/f']);
      console.log(c.dim('  已移除旧的登录启动项'));
    }

    const xml = renderTaskXml({
      nodeBin: resolveNodeBin(),
      scriptPath: SERVER_SCRIPT,
      workingDir: REPO_ROOT,
      logDir: DEFAULT_LOG_DIR,
      userId: currentUserId(),
    });
    await fs.mkdir(path.dirname(TASK_XML_PATH), { recursive: true });
    // `schtasks /XML` expects a Unicode XML document.
    await fs.writeFile(TASK_XML_PATH, `\ufeff${xml}`, 'utf16le');
    console.log(c.green(`${marks.ok} 已写入 ${TASK_XML_PATH}`));

    const created = await run('schtasks', [
      '/Create',
      '/TN',
      TASK_NAME,
      '/XML',
      TASK_XML_PATH,
      '/F',
    ]);
    if (created.code !== 0) {
      const detail = `${created.stderr}${created.stdout}`.trim();
      if (looksDenied(detail)) {
        console.log(c.yellow(`${marks.warn} Task Scheduler 被组策略拒绝，回退到登录启动项。`));
        if (detail) console.log(c.dim(`  ${detail.split('\n')[0]}`));
        return this.installStartup();
      }
      console.error(c.red(`${marks.fail} 创建计划任务失败: ${detail}`));
      process.exit(1);
    }
    console.log(c.green(`${marks.ok} 已注册计划任务 ${TASK_NAME}（登录时自启，免管理员）`));

    const started = await run('schtasks', ['/Run', '/TN', TASK_NAME]);
    if (started.code !== 0) {
      console.log(c.yellow(`${marks.warn} 任务已注册，但立即启动失败: ${started.stderr.trim()}`));
      console.log(c.dim('  下次登录时会自动启动，或稍后执行 agy-acp start。'));
    }

    await linkGlobalCommand();
    this.printNextSteps();
  }

  async installStartup() {
    // Switching modes must not leave both a task and a Run value behind:
    // two launchers would race for the same port.
    if (await hasScheduledTask()) {
      await run('schtasks', ['/Delete', '/TN', TASK_NAME, '/F']);
      console.log(c.dim(`  已移除旧的计划任务 ${TASK_NAME}`));
    }
    const command = renderRunKeyCommand({
      nodeBin: resolveNodeBin(),
      launcherPath: LAUNCHER,
      logDir: DEFAULT_LOG_DIR,
    });
    const added = await run('reg', [
      'add',
      RUN_KEY,
      '/v',
      RUN_VALUE,
      '/t',
      'REG_SZ',
      '/d',
      command,
      '/f',
    ]);
    if (added.code !== 0) {
      console.error(c.red(`${marks.fail} 写入登录启动项失败: ${added.stderr.trim()}`));
      process.exit(1);
    }
    console.log(c.green(`${marks.ok} 已注册登录启动项 HKCU\\...\\Run\\${RUN_VALUE}`));
    console.log(c.dim('  该模式在下次登录时生效，并使用隐藏的后台启动器拉起服务。'));

    await linkGlobalCommand();
    await this.launch();
    console.log(c.dim(`  已尝试立即启动，日志: ${ACTIVE_LOG}`));
    this.printNextSteps();
  }

  printNextSteps() {
    console.log('');
    console.log(c.bold('下一步:'));
    console.log(`  ${c.cyan('agy-acp status')}   查看运行状态`);
    console.log(`  ${c.cyan('agy-acp logs -f')} 跟踪服务日志`);
  }

  async uninstall() {
    await this.stopService({ quiet: true });

    if (await hasScheduledTask()) {
      const deleted = await run('schtasks', ['/Delete', '/TN', TASK_NAME, '/F']);
      if (deleted.code !== 0) {
        console.error(c.yellow(`${marks.warn} 删除计划任务失败: ${deleted.stderr.trim()}`));
      } else {
        console.log(c.green(`${marks.ok} 已删除计划任务 ${TASK_NAME}`));
      }
    }
    if (await hasRunValue()) {
      const deleted = await run('reg', ['delete', RUN_KEY, '/v', RUN_VALUE, '/f']);
      if (deleted.code === 0) {
        console.log(c.green(`${marks.ok} 已删除登录启动项`));
      }
    }
    try {
      await fs.rm(TASK_XML_PATH, { force: true });
    } catch {
      /* nothing to remove */
    }
    console.log(c.green(`${marks.ok} 服务已卸载`));
  }

  async start() {
    if (await hasScheduledTask()) {
      const started = await run('schtasks', ['/Run', '/TN', TASK_NAME]);
      if (started.code !== 0) {
        console.error(c.red(`${marks.fail} 启动失败: ${started.stderr.trim()}`));
        process.exit(1);
      }
      console.log(c.green(`${marks.ok} 服务已启动`));
      return;
    }
    if (await hasRunValue()) {
      await this.launch();
      console.log(c.green(`${marks.ok} 服务已启动（登录启动项模式）`));
      return;
    }
    console.error(c.red(`${marks.fail} 服务未安装。先执行: agy-acp install`));
    process.exit(1);
  }

  async stop() {
    await this.stopService({ quiet: false });
  }

  async stopService({ quiet }) {
    const pid = await readServerPid();
    const registered = await hasScheduledTask();
    if (!registered && !(pid && isProcessAlive(pid))) {
      if (!quiet) console.log(c.yellow('服务本来就未在运行'));
      return;
    }

    if (registered) {
      const ended = await run('schtasks', ['/End', '/TN', TASK_NAME]);
      if (ended.code !== 0 && !quiet) {
        console.error(c.yellow(`${marks.warn} 结束计划任务失败: ${ended.stderr.trim()}`));
      }
    }
    // `/T` takes the agent's own child processes with it; a killed server
    // cannot clean up after itself, hence the pid file is removed here.
    if (pid && isProcessAlive(pid)) {
      const killed = await run('taskkill', ['/PID', String(pid), '/T', '/F']);
      if (killed.code !== 0 && !quiet) {
        console.error(c.yellow(`${marks.warn} 结束进程 ${pid} 失败: ${killed.stderr.trim()}`));
      }
    }
    await fs.rm(SERVER_PID, { force: true });
    if (!quiet) console.log(c.green(`${marks.ok} 服务已停止`));
  }

  async restart() {
    await this.stopService({ quiet: true });
    await this.start();
  }

  async status() {
    const pid = await readServerPid();
    const running = Boolean(pid && isProcessAlive(pid));
    const task = await hasScheduledTask();
    const startup = await hasRunValue();
    const check = await health();
    const config = await readConfig();

    console.log(c.bold('agy-acp 服务状态'));
    const registration = task
      ? 'Task Scheduler'
      : startup
        ? '登录启动项 (HKCU Run)'
        : '未注册';
    console.log(`  服务    : ${TASK_NAME} ${c.dim(`(${registration})`)}`);
    if (running) {
      console.log(`  状态    : ${c.green('running')}${c.dim(` (pid ${pid})`)}`);
    } else if (task || startup) {
      console.log(`  状态    : ${c.yellow('已安装，未运行')}  ${c.dim('→ agy-acp start')}`);
    } else {
      console.log(`  状态    : ${c.yellow('未安装')}  ${c.dim('→ agy-acp install')}`);
    }
    console.log(
      `  监听    : ${c.dim(`${config?.server?.host ?? '0.0.0.0'}:${config?.server?.port ?? 8787}`)}`,
    );
    console.log(
      `  健康    : ${check.ok ? c.green('ok') : c.yellow('unreachable')} ${c.dim(check.detail)}`,
    );
    console.log(`  日志    : ${c.dim(ACTIVE_LOG)}`);
  }

  async logs(args) {
    const follow = args.includes('-f') || args.includes('--follow');
    if (!existsSync(ACTIVE_LOG)) {
      console.error(c.red(`✗ 日志不存在: ${ACTIVE_LOG}`));
      console.error(c.dim('  只有通过 agy-acp install 启动的服务才会写这个文件；前台 npm start 没有日志。'));
      process.exit(1);
    }
    await tailFile(ACTIVE_LOG, follow);
  }
}
