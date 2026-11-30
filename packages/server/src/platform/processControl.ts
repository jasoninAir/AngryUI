import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

export interface TerminateProcessTreeOptions {
  /** Grace period before the tree is killed outright, in milliseconds. */
  graceMs?: number;
  /** Force the kill even if the process is still alive after the grace period. */
  force?: boolean;
}

/**
 * Terminates a child process and everything it spawned.
 *
 * The Antigravity CLI starts tools and MCP servers of its own. Killing only
 * the direct child leaves those behind, and on a machine that runs the
 * console 24/7 they accumulate. Spawning the child as its own process group
 * lets the whole group be signalled at once.
 */
export function terminateProcessTree(
  proc: {
    pid?: number;
    killed: boolean;
    exitCode?: number | null;
    kill(signal?: NodeJS.Signals | number): boolean;
  },
  options: TerminateProcessTreeOptions = {},
): void {
  const { graceMs = 2000, force = true } = options;
  if (!proc.pid) return;
  // A pid that has already been reaped can be handed to another process, so
  // nothing is signalled once the child is known to be gone.
  if (proc.exitCode !== null && proc.exitCode !== undefined) return;

  const pid = proc.pid;
  const isPosix = process.platform !== 'win32';

  if (isPosix) {
    // The child was spawned detached, so it leads its own process group and the
    // negative pid addresses every process in it.
    try {
      process.kill(-pid, 'SIGTERM');
    } catch {
      try {
        proc.kill('SIGTERM');
      } catch {
        /* the process is already gone */
      }
    }
  } else if (force) {
    // Windows has no process groups and no graceful signal: TerminateProcess
    // ends the direct child only, leaving the CLI's own tools behind, and a
    // tree can only be walked while its root is still alive. So the tree is
    // killed now, while the pid is certainly still ours — waiting first would
    // risk signalling a pid the OS has already handed to another process.
    execFileAsync('taskkill', ['/PID', String(pid), '/T', '/F'], {
      timeout: 10_000,
      windowsHide: true,
    }).catch(() => {
      /* the process already exited, or taskkill is unavailable */
    });
    return;
  } else {
    try {
      proc.kill('SIGTERM');
    } catch {
      /* the process is already gone */
    }
  }

  if (!force) return;

  const timer = setTimeout(() => {
    if (isPosix) {
      try {
        process.kill(-pid, 'SIGKILL');
        return;
      } catch {
        /* fall through to the single-process kill */
      }
      try {
        proc.kill('SIGKILL');
      } catch {
        /* the process is already gone */
      }
    }
  }, graceMs);
  timer.unref();
}

/**
 * Whether a process with this pid exists.
 *
 * `process.kill(pid, 0)` throws `EPERM` when the process exists but belongs
 * to another user, which is not the same as "not running" — mistaking it for
 * a dead process makes the desktop quota probe look for a language server
 * that is actually up.
 */
export function isProcessAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === 'EPERM';
  }
}

/** Lists the pids of the processes listening on a TCP port, via `ss`. */
export async function findListeningPidsViaSs(port: number): Promise<number[]> {
  try {
    const { stdout } = await execFileAsync(
      'ss',
      ['-tlnp', `sport = :${port}`],
      { timeout: 5000, encoding: 'utf8', windowsHide: true },
    );
    const pids: number[] = [];
    for (const match of stdout.matchAll(/pid=(\d+)/g)) {
      const pid = Number(match[1]);
      if (Number.isInteger(pid) && pid > 0 && !pids.includes(pid)) pids.push(pid);
    }
    return pids;
  } catch {
    return [];
  }
}

/** Lists the pids of the processes listening on a TCP port, via `lsof`. */
export async function findListeningPidsViaLsof(port: number): Promise<number[]> {
  try {
    const { stdout } = await execFileAsync(
      '/usr/bin/lsof',
      ['-nP', `-iTCP:${port}`, '-sTCP:LISTEN', '-Fpc'],
      { timeout: 5000, encoding: 'utf8', windowsHide: true },
    );
    const pids: number[] = [];
    for (const match of stdout.matchAll(/^p(\d+)/gm)) {
      const pid = Number(match[1]);
      if (Number.isInteger(pid) && pid > 0 && !pids.includes(pid)) pids.push(pid);
    }
    return pids;
  } catch {
    return [];
  }
}
