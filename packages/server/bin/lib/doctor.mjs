/**
 * `agy-acp doctor` — one screen that explains what is wrong with a setup.
 *
 * Every check reports what it looked for, so an operator can tell "not
 * installed" from "installed but not reachable" without reading the source.
 */
import { existsSync } from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { c, commandExists, health, padDisplay, readConfig, run } from './shared.mjs';
import { busLooksUnavailable } from './linux-provider.mjs';
import {
  CLI_TOKEN_FILE,
  credentialHint,
  readCliTokenState,
  readOsCredential,
  secretStoreLabel,
} from './credentials.mjs';

let warnings = 0;

function ok(label, detail) {
  console.log(`  ${c.green('✓')} ${padDisplay(label, 18)} ${c.dim(detail ?? '')}`);
}

function warn(label, detail) {
  warnings += 1;
  console.log(`  ${c.yellow('!')} ${padDisplay(label, 18)} ${c.dim(detail ?? '')}`);
}

function fail(label, detail) {
  warnings += 1;
  console.log(`  ${c.red('✗')} ${padDisplay(label, 18)} ${c.dim(detail ?? '')}`);
}

function section(title) {
  console.log('');
  console.log(c.bold(title));
}

/** Locates the Antigravity CLI the way the server does. */
function resolveAgy() {
  const home = os.homedir();
  const candidates = [
    path.join(home, '.local', 'bin', 'agy'),
    '/opt/homebrew/bin/agy',
    '/usr/local/bin/agy',
    '/usr/bin/agy',
  ];
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate;
  }
  return null;
}

/** Runs the CLI once to confirm it works, not just that it exists. */
async function probeAgy(bin) {
  if (!bin) return { ok: false, detail: '未找到 agy' };
  const result = await run(bin, ['--version'], { timeout: 5000 });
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
  const osName = platform === 'darwin' ? 'macOS' : platform === 'linux' ? 'Linux' : platform;
  console.log(`  ${padDisplay(osName, 18)} ${c.dim(`${os.release()} (${os.arch()})`)}`);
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
  }

  const proxy = config?.agy?.proxyEnv ?? {};
  const proxySet = Object.entries(proxy).filter(([, v]) => typeof v === 'string' && v.trim());
  if (proxySet.length > 0) {
    ok('proxyEnv', proxySet.map(([k]) => k).join(', '));
  } else {
    console.log(`  ${'proxyEnv'.padEnd(18)} ${c.dim('未配置')}`);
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
