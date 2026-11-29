import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';

/**
 * Local Antigravity hub (desktop language server) endpoint.
 *
 * The CLI's own account endpoint (`cloudcode-pa …retrieveUserQuotaSummary`)
 * reports the Code Assist quota and always answers `remainingFraction: 1`.
 * The desktop language server answers the same RPC with the real Antigravity
 * AI Code quota, so it is the authoritative source.
 */
export interface LocalHub {
  pid: number;
  httpPort: number;
  csrfToken: string;
}

export const QUOTA_RPC_PATH =
  '/exa.language_server_pb.LanguageServerService/RetrieveUserQuotaSummary';

function isProcessAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    // EPERM means the process exists but belongs to another user, which is not
    // the same as "not running".
    return (err as NodeJS.ErrnoException).code === 'EPERM';
  }
}

function hubDirectory(): string {
  return path.join(os.homedir(), '.gemini', 'antigravity', 'daemon');
}

/**
 * Finds the running desktop language server. The hub writes a discovery file
 * (`hub_<port>.json`) next to its log, containing the HTTP port and the CSRF
 * token the local API requires.
 */
export async function discoverLocalHub(): Promise<LocalHub | null> {
  let files: string[];
  try {
    files = await fs.readdir(hubDirectory());
  } catch {
    return null;
  }
  const candidates = files.filter((name) => /^hub_\d+\.json$/.test(name)).sort().reverse();
  for (const name of candidates) {
    try {
      const raw = JSON.parse(await fs.readFile(path.join(hubDirectory(), name), 'utf8')) as {
        pid?: unknown;
        httpPort?: unknown;
        csrfToken?: unknown;
      };
      if (typeof raw.httpPort !== 'number' || typeof raw.csrfToken !== 'string') continue;
      if (typeof raw.pid === 'number' && !isProcessAlive(raw.pid)) continue;
      return { pid: Number(raw.pid ?? 0), httpPort: raw.httpPort, csrfToken: raw.csrfToken };
    } catch {
      /* try the next candidate */
    }
  }
  return null;
}

/** Calls the local quota RPC and returns the raw response body. */
export async function fetchLocalQuota(
  hub: LocalHub,
  timeoutMs = 8000,
): Promise<unknown> {
  const response = await fetch(`http://127.0.0.1:${hub.httpPort}${QUOTA_RPC_PATH}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Connect-Protocol-Version': '1',
      'x-codeium-csrf-token': hub.csrfToken,
    },
    body: '{}',
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!response.ok) {
    throw new Error(`local quota RPC returned ${response.status}`);
  }
  return response.json();
}
