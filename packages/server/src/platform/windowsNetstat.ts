import { execFile } from 'node:child_process';
import * as net from 'node:net';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

/**
 * Reading the owner of a listening TCP port on Windows.
 *
 * `netstat -ano` prints the state in the language of the machine, so the
 * state column cannot be matched against an English word. A listening socket
 * is recognised by its foreign address instead: it has no peer, so the
 * foreign port is zero.
 */

export interface NetstatRow {
  protocol: string;
  localAddress: string;
  foreignAddress: string;
  pid: number | null;
}

/** Parses `netstat -ano` output into rows. */
export function parseNetstatRows(output: string): NetstatRow[] {
  const rows: NetstatRow[] = [];
  for (const line of output.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const parts = trimmed.split(/\s+/);
    // Proto, Local, Foreign, State, PID
    if (parts.length < 5) continue;
    if (!/^tcp/i.test(parts[0]!)) continue;
    const pid = Number(parts[4]);
    rows.push({
      protocol: parts[0]!,
      localAddress: parts[1]!,
      foreignAddress: parts[2]!,
      pid: Number.isInteger(pid) && pid > 0 ? pid : null,
    });
  }
  return rows;
}

/** The port a `host:port` pair ends with, or `null` when it has none. */
function portOf(address: string): number | null {
  const match = address.match(/:(\d+)$/);
  if (!match) return null;
  const port = Number(match[1]);
  return Number.isInteger(port) ? port : null;
}

/**
 * The pids listening on a port.
 *
 * A listening socket has no peer, which is how it is told apart from an
 * established connection without reading a translated state column.
 */
export function findListeningPidsInNetstat(output: string, port: number): number[] {
  const pids: number[] = [];
  for (const row of parseNetstatRows(output)) {
    if (portOf(row.localAddress) !== port) continue;
    if (portOf(row.foreignAddress) !== 0) continue;
    if (row.pid !== null && !pids.includes(row.pid)) pids.push(row.pid);
  }
  return pids;
}

/**
 * The process name for a pid, from `tasklist`.
 *
 * `tasklist` prints CSV, so the name is the second field of the first data
 * row. The output is localised, but the CSV shape is not.
 */
export function parseTasklistName(output: string): string | null {
  for (const line of output.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed.startsWith('"')) continue;
    const fields = trimmed.split('","');
    if (fields.length < 2) continue;
    const name = fields[0]!.replace(/^"/, '').trim();
    return name || null;
  }
  return null;
}

/** The pids listening on a port, according to `netstat -ano`. */
export async function findListeningPidsViaNetstat(port: number): Promise<number[]> {
  try {
    const { stdout } = await execFileAsync(
      'netstat',
      ['-ano', '-p', 'TCP'],
      { timeout: 5000, encoding: 'utf8', windowsHide: true },
    );
    return findListeningPidsInNetstat(stdout, port);
  } catch {
    return [];
  }
}

/** Whether a port can be bound exclusively on Windows. */
export function tryListenExclusive(port: number, host: string): Promise<boolean> {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.once('error', () => resolve(false));
    server.once('listening', () => {
      server.close(() => resolve(true));
    });
    server.listen({ port, host, exclusive: true });
  });
}
