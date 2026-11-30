import { execFile } from 'node:child_process';
import * as net from 'node:net';
import { promisify } from 'node:util';
import {
  findListeningPidsViaLsof,
  findListeningPidsViaSs,
} from '../platform/processControl.js';
import {
  findListeningPidsViaNetstat,
  parseTasklistName,
} from '../platform/windowsNetstat.js';

const execFileAsync = promisify(execFile);

export interface PortConflict {
  port: number;
  /** PID of the process already listening on the port, when identifiable. */
  pid: number | null;
  /** launchd label owning that PID, when the holder is the launchd service. */
  launchdLabel: string | null;
  /** Raw holder description, e.g. `node (pid 12467)`. */
  holder: string | null;
  /** systemd unit owning that PID, when the holder is the user service. */
  systemdUnit: string | null;
}

const LAUNCHD_LABEL = 'com.agy-acp.server';
const SYSTEMD_UNIT = 'agy-acp.service';

function tryListen(port: number, host: string): Promise<{ free: boolean; error?: NodeJS.ErrnoException }> {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.once('error', (error: NodeJS.ErrnoException) => {
      resolve({ free: false, error });
    });
    server.once('listening', () => {
      server.close(() => resolve({ free: true }));
    });
    server.listen(port, host);
  });
}

/**
 * Finds the PID listening on a TCP port.
 *
 * `ss` ships with `iproute2` and is present on essentially every Linux
 * install, while `lsof` lives in different places per platform (macOS:
 * /usr/sbin, most Linux distros: /usr/bin) and is missing from some minimal
 * images. Both are tried and a miss simply yields no PID — the conflict
 * message degrades to "port in use" rather than breaking.
 */
async function findListeningPid(port: number): Promise<{ pid: number | null; holder: string | null }> {
  if (process.platform === 'win32') {
    const pids = await findListeningPidsViaNetstat(port);
    const pid = pids[0];
    if (pid !== undefined) {
      return { pid, holder: await describeWindowsProcess(pid) };
    }
    return { pid: null, holder: null };
  }

  if (process.platform === 'linux') {
    const pids = await findListeningPidsViaSs(port);
    const ssPid = pids[0];
    if (ssPid !== undefined) {
      return { pid: ssPid, holder: await describeProcess(ssPid) };
    }
  }

  const args = ['-nP', `-iTCP:${port}`, '-sTCP:LISTEN', '-Fpc'];
  for (const lsof of ['/usr/sbin/lsof', '/usr/bin/lsof', 'lsof']) {
    try {
      const { stdout } = await execFileAsync(lsof, args, { timeout: 5000, encoding: 'utf8', windowsHide: true });
      const pid = Number(stdout.match(/^p(\d+)/m)?.[1] ?? 0);
      const command = stdout.match(/^c(\S+)/m)?.[1] ?? null;
      return { pid: pid || null, holder: command ? `${command} (pid ${pid})` : null };
    } catch {
      /* try the next candidate */
    }
  }

  const pids = await findListeningPidsViaLsof(port);
  const lsofPid = pids[0];
  if (lsofPid !== undefined) {
    return { pid: lsofPid, holder: await describeProcess(lsofPid) };
  }
  return { pid: null, holder: null };
}

/** The name of a Windows process, from `tasklist`. */
async function describeWindowsProcess(pid: number): Promise<string> {
  try {
    const { stdout } = await execFileAsync(
      'tasklist',
      ['/FI', `PID eq ${pid}`, '/FO', 'CSV', '/NH'],
      { timeout: 5000, encoding: 'utf8', windowsHide: true },
    );
    const name = parseTasklistName(stdout);
    return name ? `${name} (pid ${pid})` : `pid ${pid}`;
  } catch {
    return `pid ${pid}`;
  }
}

/** A short description of a process, e.g. `node (pid 12467)`. */
async function describeProcess(pid: number): Promise<string> {
  try {
    const { stdout } = await execFileAsync('ps', ['-o', 'comm=', '-p', String(pid)], {
      timeout: 5000,
      encoding: 'utf8',
    });
    const name = stdout.trim();
    if (name) return `${name} (pid ${pid})`;
  } catch {
    /* ps is not available everywhere */
  }
  return `pid ${pid}`;
}

/** Returns the launchd label when the given PID belongs to the agy-acp agent. */
async function findLaunchdLabel(pid: number | null): Promise<string | null> {
  if (!pid || process.platform !== 'darwin') return null;
  const uid = process.getuid?.();
  if (!uid) return null;
  try {
    const { stdout } = await execFileAsync(
      'launchctl',
      ['print', `gui/${uid}/${LAUNCHD_LABEL}`],
      { timeout: 5000, windowsHide: true },
    );
    const agentPid = Number(stdout.match(/^\s*pid = (\d+)/m)?.[1] ?? 0);
    return agentPid && agentPid === pid ? LAUNCHD_LABEL : null;
  } catch {
    return null;
  }
}

/**
 * Returns the systemd unit when the given PID belongs to the agy-acp user
 * service.
 */
async function findSystemdUnit(pid: number | null): Promise<string | null> {
  if (!pid || process.platform !== 'linux') return null;
  try {
    const { stdout } = await execFileAsync(
      'systemctl',
      ['--user', 'show', '-p', 'MainPID', SYSTEMD_UNIT],
      { timeout: 5000, encoding: 'utf8', windowsHide: true },
    );
    const agentPid = Number(stdout.match(/MainPID=(\d+)/)?.[1] ?? 0);
    return agentPid && agentPid === pid ? SYSTEMD_UNIT : null;
  } catch {
    return null;
  }
}

/**
 * Detects whether the requested port is already taken, so a foreground start
 * can explain the conflict instead of crashing with a raw EADDRINUSE.
 */
export async function detectPortConflict(port: number, host: string): Promise<PortConflict | null> {
  const { free } = await tryListen(port, host);
  if (free) return null;
  const { pid, holder } = await findListeningPid(port);
  const launchdLabel = await findLaunchdLabel(pid);
  const systemdUnit = launchdLabel ? null : await findSystemdUnit(pid);
  return { port, pid, launchdLabel, systemdUnit, holder };
}

/** Renders the operator-facing explanation for a detected port conflict. */
export function formatPortConflict(conflict: PortConflict): string {
  const lines: string[] = [];
  lines.push(`⚠️  端口 ${conflict.port} 已被占用。`);
  if (conflict.launchdLabel) {
    lines.push(
      `   占用进程: ${conflict.holder ?? 'unknown'} — 由 launchd 常驻服务 ${conflict.launchdLabel} 持有。`,
    );
    lines.push('   该服务已设为开机自启，如需前台调试请先停止它：');
    lines.push('     agy-acp stop');
    lines.push('   或改用其它端口：');
    lines.push('     npm start -- --port 8788');
  } else if (conflict.systemdUnit) {
    lines.push(
      `   占用进程: ${conflict.holder ?? 'unknown'} — 由 systemd --user 常驻服务 ${conflict.systemdUnit} 持有。`,
    );
    lines.push('   该服务已设为开机自启，如需前台调试请先停止它：');
    lines.push('     agy-acp stop');
    lines.push('   或改用其它端口：');
    lines.push('     npm start -- --port 8788');
  } else {
    lines.push(`   占用进程: ${conflict.holder ?? 'unknown'}`);
    lines.push('   请先释放该端口，或改用其它端口：');
    lines.push('     npm start -- --port 8788');
  }
  return lines.join('\n');
}
