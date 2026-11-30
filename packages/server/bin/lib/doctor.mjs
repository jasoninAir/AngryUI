/**
 * `agy-acp doctor` — one screen that explains what is wrong with a setup.
 *
 * Every check reports what it looked for, so an operator can tell "not
 * installed" from "installed but not reachable" without reading the source.
 */
import { existsSync } from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { c, commandExists, health, marks, padDisplay, readConfig, run } from './shared.mjs';
import { busLooksUnavailable } from './linux-provider.mjs';
import {
  RUN_KEY,
  RUN_VALUE,
  TASK_NAME,
  windowsBuild,
  windowsTier,
} from './windows-provider.mjs';
import {
  CLI_TOKEN_FILE,
  credentialHint,
  readCliTokenState,
  readOsCredential,
  secretStoreLabel,
} from './credentials.mjs';

let warnings = 0;

function ok(label, detail) {
  console.log(`  ${c.green(marks.ok)} ${padDisplay(label, 18)} ${c.dim(detail ?? '')}`);
}

function warn(label, detail) {
  warnings += 1;
  console.log(`  ${c.yellow(marks.warn)} ${padDisplay(label, 18)} ${c.dim(detail ?? '')}`);
}

function fail(label, detail) {
  warnings += 1;
  console.log(`  ${c.red(marks.fail)} ${padDisplay(label, 18)} ${c.dim(detail ?? '')}`);
}

function section(title) {
  console.log('');
  console.log(c.bold(title));
}

/** Looks a bare executable name up on `PATH`, honouring PATHEXT on Windows. */
function findOnPath(name) {
  const win32 = process.platform === 'win32';
  const separator = win32 ? ';' : path.delimiter;
  const exts = win32 ? (process.env.PATHEXT ?? '.COM;.EXE;.BAT;.CMD').split(';') : [''];
  for (const dir of (process.env.PATH ?? '').split(separator).filter(Boolean)) {
    for (const ext of exts) {
      const candidate = path.join(dir, `${name}${ext.toLowerCase()}`);
      if (existsSync(candidate)) return candidate;
    }
  }
  return null;
}

/** Locates the Antigravity CLI the way the server does. */
function resolveAgy() {
  const home = os.homedir();
  const candidates =
    process.platform === 'win32'
      ? [
          process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'agy', 'bin', 'agy.exe'),
          path.join(home, '.local', 'bin', 'agy.exe'),
          process.env.LOCALAPPDATA &&
            path.join(process.env.LOCALAPPDATA, 'Programs', 'agy', 'agy.exe'),
          process.env.USERPROFILE && path.join(process.env.USERPROFILE, 'scoop', 'shims', 'agy.exe'),
          process.env.APPDATA && path.join(process.env.APPDATA, 'npm', 'agy.cmd'),
          process.env.ProgramData &&
            path.join(process.env.ProgramData, 'chocolatey', 'bin', 'agy.exe'),
        ]
      : [
          path.join(home, '.local', 'bin', 'agy'),
          '/opt/homebrew/bin/agy',
          '/usr/local/bin/agy',
          '/usr/bin/agy',
        ];
  for (const candidate of candidates.filter(Boolean)) {
    if (existsSync(candidate)) return candidate;
  }
  return findOnPath('agy');
}

/**
 * Runs the CLI once to confirm it works, not just that it exists.
 *
 * The Windows CLI may be an npm `.cmd` shim; passing that to `execFile`
 * without a shell fails with EINVAL, so it is run through `cmd /d /s /c` with
 * fixed arguments.
 */
async function probeAgy(bin) {
  if (!bin) return { ok: false, detail: '未找到 agy' };
  const result =
    process.platform === 'win32' && /\.(cmd|bat)$/i.test(bin)
      ? await run(
          process.env.ComSpec || 'cmd.exe',
          ['/d', '/s', '/c', `"${bin}" --version`],
          { timeout: 10000 },
        )
      : await run(bin, ['--version'], { timeout: 5000 });
  if (result.code !== 0) {
    return { ok: false, detail: `执行失败: ${(result.stderr || '').trim().split('\n')[0]}` };
  }
  const version = result.stdout.trim().split('\n')[0];
  return { ok: true, detail: version || bin };
}

export async function cmdDoctor() {
  console.log(c.bold('agy-acp doctor'));
  console.log(`  ${c.dim('检查这台机器上远程控制台运行所需的一切')}`);

  section('运行环境');
  const platform = process.platform;
  const isWin32 = platform === 'win32';
  const build = isWin32 ? windowsBuild(os.release()) : 0;
  const osName = platform === 'darwin' ? 'macOS' : platform === 'linux' ? 'Linux' : 'Windows';
  const osDetail = isWin32
    ? `build ${build} (${os.arch()}) · Tier ${windowsTier(build)}`
    : `${os.release()} (${os.arch()})`;
  console.log(`  ${padDisplay(osName, 18)} ${c.dim(osDetail)}`);
  console.log(`  ${'Node'.padEnd(18)} ${c.dim(`${process.version} (${process.execPath})`)}`);

  section('依赖');
  const agy = resolveAgy();
  const agyProbe = await probeAgy(agy);
  if (agyProbe.ok) {
    ok('agy', `${agy} — ${agyProbe.detail}`);
  } else if (agy) {
    fail('agy', agyProbe.detail);
  } else {
    fail('agy', '未找到，请安装 Antigravity CLI 并登录：agy acp --login');
  }

  if (commandExists('git')) {
    ok('git', '可用');
  } else {
    warn('git', '未找到，变更列表会不可用');
  }

  if (platform !== 'win32') {
    if (commandExists('python3')) {
      ok('python3', '可用');
    } else {
      warn('python3', '未找到，额度面板将回退到本地快照');
    }
  }

  section('凭证');
  const tokenState = await readCliTokenState();
  if (tokenState.state === 'valid') {
    ok('CLI 凭证', tokenState.expiry ? `有效，到期 ${tokenState.expiry}` : '有效');
  } else if (tokenState.state === 'expired') {
    warn('CLI 凭证', `已过期 (${tokenState.expiry})`);
  } else {
    warn('CLI 凭证', `缺失 ${CLI_TOKEN_FILE}`);
  }
  if (platform === 'darwin' || platform === 'linux') {
    const osCred = await readOsCredential();
    if (osCred.ok) {
      ok('系统密钥环', `${secretStoreLabel()} — 可读`);
    } else {
      console.log(`  ${'系统密钥环'.padEnd(18)} ${c.dim(`${secretStoreLabel()} — ${osCred.error}`)}`);
    }
  } else if (isWin32) {
    // `cmdkey` lists the target name without ever printing the secret; the
    // actual read happens inside the server through CredReadW.
    const creds = await run('cmdkey', ['/list'], { timeout: 5000 });
    if (creds.code === 0 && creds.stdout.includes('gemini:antigravity')) {
      ok('系统密钥环', 'Windows 凭据管理器 — 找到 gemini:antigravity');
    } else {
      console.log(
        `  ${'系统密钥环'.padEnd(18)} ${c.dim('Windows 凭据管理器 — 未找到条目（以 CLI token 文件为准）')}`,
      );
    }
  } else {
    console.log(`  ${'系统密钥环'.padEnd(18)} ${c.dim('当前平台不可用')}`);
  }

  section('服务');
  const config = await readConfig();
  const port = config?.server?.port ?? 8787;
  const check = await health();
  if (check.ok) {
    ok('控制台', `http://127.0.0.1:${port} — ${check.detail}`);
  } else {
    warn('控制台', `未响应 (${check.detail})，若需常驻请执行 agy-acp install`);
  }

  if (platform === 'linux') {
    const bus = commandExists('systemctl')
      ? await run('systemctl', ['--user', 'is-system-running'], { timeout: 5000 })
      : { code: 1, stdout: '', stderr: 'systemctl not found' };
    const hasBus = commandExists('systemctl') && !busLooksUnavailable(bus);
    if (hasBus) {
      ok('systemd --user', '可用');
      const linger = await run('loginctl', ['show-user', os.userInfo().username, '-p', 'Linger'], {
        timeout: 5000,
      });
      if (/Linger=yes/.test(linger.stdout)) {
        ok('linger', '已启用，SSH 断开后服务继续运行');
      } else if (/Linger=no/.test(linger.stdout)) {
        warn('linger', `未启用，SSH 断开后服务会被停止：loginctl enable-linger ${os.userInfo().username}`);
      } else {
        console.log(`  ${padDisplay('linger', 18)} ${c.dim('loginctl 不可用，无法判断')}`);
      }
    } else {
      warn('systemd --user', '不可用（容器 / WSL1 / 精简镜像），请用 npm start 前台运行');
    }
  } else if (platform === 'darwin') {
    const launchd = await run('launchctl', ['print', `gui/${process.getuid?.() ?? 501}/com.agy-acp.server`], {
      timeout: 5000,
    });
    if (launchd.code === 0) {
      ok('launchd', '服务已注册');
    } else {
      warn('launchd', '服务未注册，如需常驻请执行 agy-acp install');
    }
  } else if (isWin32) {
    const task = await run('schtasks', ['/Query', '/TN', TASK_NAME], { timeout: 5000 });
    const startup = await run('reg', ['query', RUN_KEY, '/v', RUN_VALUE], { timeout: 5000 });
    if (task.code === 0) {
      ok('计划任务', `已注册 ${TASK_NAME}（登录时自启）`);
    } else if (startup.code === 0) {
      ok('计划任务', '未使用；已注册登录启动项 HKCU Run');
    } else {
      warn('服务自启', '未注册，如需常驻请执行 agy-acp install');
    }
  }

  section('网络');
  const host = config?.server?.host ?? '0.0.0.0';
  if (host === '0.0.0.0') {
    console.log(`  ${'监听'.padEnd(18)} ${c.dim('0.0.0.0 — 局域网内可直接访问')}`);
  } else {
    console.log(`  ${'监听'.padEnd(18)} ${c.dim(host)}`);
  }
  if (platform === 'linux') {
    const ufw = await run('ufw', ['status'], { timeout: 5000 });
    if (ufw.code === 0) {
      const active = /Status:\s*active/i.test(ufw.stdout);
      if (active) {
        warn('ufw', '已启用，需放行端口：sudo ufw allow ' + port + '/tcp');
      } else {
        ok('ufw', '未启用');
      }
    } else {
      ok('ufw', '未安装');
    }
    const firewalld = await run('firewall-cmd', ['--state'], { timeout: 5000 });
    if (firewalld.code === 0 && /running/i.test(firewalld.stdout)) {
      warn('firewalld', '运行中，需放行端口：sudo firewall-cmd --add-port=' + port + '/tcp --permanent');
    }
  } else if (isWin32) {
    const rule = await run('netsh', ['advfirewall', 'firewall', 'show', 'rule', 'name=agy-acp'], {
      timeout: 8000,
    });
    if (rule.code === 0 && /agy-acp/i.test(rule.stdout)) {
      ok('防火墙', '已存在放行规则 agy-acp');
    } else {
      warn(
        '防火墙',
        `未找到放行规则（或需管理员查询）：netsh advfirewall firewall add rule name="agy-acp" dir=in action=allow protocol=TCP localport=${port} profile=private`,
      );
    }
  }

  const proxy = config?.agy?.proxyEnv ?? {};
  const proxySet = Object.entries(proxy).filter(([, v]) => typeof v === 'string' && v.trim());
  if (proxySet.length > 0) {
    ok('proxyEnv', proxySet.map(([k]) => k).join(', '));
  } else {
    console.log(`  ${'proxyEnv'.padEnd(18)} ${c.dim('未配置')}`);
  }

  if (isWin32) {
    section('Windows 兼容性');
    const tier = windowsTier(build);

    const longPaths = await run(
      'reg',
      [
        'query',
        'HKLM\\SYSTEM\\CurrentControlSet\\Control\\FileSystem',
        '/v',
        'LongPathsEnabled',
      ],
      { timeout: 5000 },
    );
    if (/\b0x1\b/.test(longPaths.stdout)) {
      ok('长路径', 'LongPathsEnabled=1');
    } else {
      warn(
        '长路径',
        '未启用（超过 260 字符的路径可能失败）：reg add HKLM\\SYSTEM\\CurrentControlSet\\Control\\FileSystem /v LongPathsEnabled /t REG_DWORD /d 1 /f（需管理员）',
      );
    }

    if (tier === 1) {
      ok('ConPTY', '可用（Tier 1）');
    } else {
      warn('ConPTY', '不可用（Tier 2）');
    }

    const ps = await run(
      'powershell',
      ['-NoProfile', '-NonInteractive', '-Command', '$ExecutionContext.SessionState.LanguageMode'],
      { timeout: 8000 },
    );
    const languageMode = ps.stdout.trim();
    if (ps.code === 0 && /FullLanguage/i.test(languageMode)) {
      ok('PowerShell', `全文语言模式（${languageMode}）`);
    } else if (ps.code === 0) {
      warn(
        'PowerShell',
        `受限语言模式（${languageMode || 'unknown'}），Credential Manager 直读与实时探针将降级`,
      );
    } else {
      warn('PowerShell', '无法执行，Credential Manager 直读与实时探针将降级');
    }
  }

  console.log('');
  if (warnings === 0) {
    console.log(c.green('一切就绪。'));
  } else {
    console.log(c.yellow(`${warnings} 项需要关注。`));
    console.log(c.dim(credentialHint()));
  }
  console.log('');
}
