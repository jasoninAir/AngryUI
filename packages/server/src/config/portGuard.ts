import { execFile } from 'node:child_process';
import * as net from 'node:net';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

export interface PortConflict {
  port: number;
  /** PID of the process already listening on the port, when identifiable. */
  pid: number | null;
  /** launchd label owning that PID, when the holder is the launchd service. */
  launchdLabel: string | null;
  /** Raw holder description, e.g. `node (pid 12467)`. */
  holder: string | null;
}

const LAUNCHD_LABEL = 'com.agy-acp.server';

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
 * `lsof` lives in different places per platform (macOS: /usr/sbin, most Linux
 * distros: /usr/bin) and is not installed at all on some minimal images, so
 * the candidates are tried in turn and a miss simply yields no PID — the
 * conflict message degrades to "port in use" rather than breaking.
 */
async function findListeningPid(port: number): Promise<{ pid: number | null; holder: string | null }> {
  const args = ['-nP', `-iTCP:${port}`, '-sTCP:LISTEN', '-Fpc'];
  for (const lsof of ['/usr/sbin/lsof', '/usr/bin/lsof', 'lsof']) {
    try {
      const { stdout } = await execFileAsync(lsof, args, { timeout: 5000 });
      const pid = Number(stdout.match(/^p(\d+)/m)?.[1] ?? 0);
      const command = stdout.match(/^c(\S+)/m)?.[1] ?? null;
      return { pid: pid || null, holder: command ? `${command} (pid ${pid})` : null };
    } catch {
      /* try the next candidate */
    }
  }
  return { pid: null, holder: null };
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
      { timeout: 5000 },
    );
    const agentPid = Number(stdout.match(/^\s*pid = (\d+)/m)?.[1] ?? 0);
    return agentPid && agentPid === pid ? LAUNCHD_LABEL : null;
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
  return { port, pid, launchdLabel, holder };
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
  } else {
    lines.push(`   占用进程: ${conflict.holder ?? 'unknown'}`);
    lines.push('   请先释放该端口，或改用其它端口：');
    lines.push('     npm start -- --port 8788');
  }
  return lines.join('\n');
}
