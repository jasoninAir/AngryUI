import { spawn } from 'node:child_process';
import * as crypto from 'node:crypto';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import type { ProxyEnvConfig } from '@agy-acp/shared';
import { findPythonBinPath, resolveAgyBinPath } from '../platform/executable.js';

/**
 * CLI-native quota source using Antigravity's official `statusLine` contract.
 *
 * Unlike `cloudcode-pa ...retrieveUserQuotaSummary` (which returns the Code Assist
 * view with `remainingFraction: 1`), Antigravity CLI's TUI passes the real quota
 * buckets (`remaining_fraction`, `reset_time`, `reset_in_seconds`) to `statusLine`
 * over stdin.
 *
 * We run `agy --settings <ephemeral-settings.json>` inside an isolated temp dir
 * under a real `120x30` kernel PTY (via `python3`'s stdlib `pty`), wait until a
 * `statusLine` frame containing a non-empty `quota` object lands, persist it
 * atomically, and terminate the entire process group before any turn is started.
 * This never touches `~/.gemini/antigravity-cli/settings.json` and leaves zero
 * session residue in `session/list`.
 */
export const CLI_SETTINGS_PATH = () =>
  path.join(os.homedir(), '.gemini', 'antigravity-cli', 'settings.json');

export const STATUSLINE_PAYLOAD_PATH = () =>
  path.join(os.homedir(), '.agy-acp', 'statusline.json');

const DUMP_SCRIPT_PATH = () => path.join(os.homedir(), '.agy-acp', 'dump-statusline.sh');

const PTY_RUNNER_PY = [
  'import fcntl, json, os, pty, signal, struct, subprocess, sys, termios, time',
  'bin_path, settings_path, capture_path, probe_cwd, timeout_ms_s = sys.argv[1:6]',
  'timeout_s = max(1.0, int(timeout_ms_s) / 1000.0)',
  'master, slave = pty.openpty()',
  'fcntl.ioctl(slave, termios.TIOCSWINSZ, struct.pack("HHHH", 30, 120, 0, 0))',
  'proc = subprocess.Popen(',
  '    [bin_path, "--settings", settings_path],',
  '    cwd=probe_cwd,',
  '    stdin=slave, stdout=slave, stderr=slave,',
  '    close_fds=True,',
  '    start_new_session=True,',
  ')',
  'os.close(slave)',
  'os.set_blocking(master, False)',
  'deadline = time.monotonic() + timeout_s',
  'found = False',
  'try:',
  '    while time.monotonic() < deadline:',
  '        try:',
  '            while os.read(master, 8192):',
  '                pass',
  '        except (BlockingIOError, OSError):',
  '            pass',
  '        if os.path.exists(capture_path) and os.path.getsize(capture_path) > 0:',
  '            try:',
  '                with open(capture_path, "r", encoding="utf-8") as fh:',
  '                    obj = json.load(fh)',
  '                if isinstance(obj, dict) and isinstance(obj.get("quota"), dict) and len(obj["quota"]) > 0:',
  '                    found = True',
  '                    break',
  '            except Exception:',
  '                pass',
  '        if proc.poll() is not None:',
  '            break',
  '        time.sleep(0.2)',
  'finally:',
  '    for sig in (signal.SIGTERM, signal.SIGKILL):',
  '        if proc.poll() is not None:',
  '            break',
  '        try:',
  '            os.killpg(proc.pid, sig)',
  '        except Exception:',
  '            pass',
  '        time.sleep(0.15)',
  '    try:',
  '        proc.wait(timeout=0.5)',
  '    except Exception:',
  '        pass',
  '    try:',
  '        os.close(master)',
  '    except Exception:',
  '        pass',
  'sys.exit(0 if found else 1)',
].join('\n');

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Returns true only when the parsed statusLine JSON contains non-empty quota buckets. */
export function hasValidQuotaField(payload: unknown): payload is Record<string, unknown> {
  if (!isPlainObject(payload)) return false;
  if (!isPlainObject(payload.quota)) return false;
  return Object.keys(payload.quota).length > 0;
}

function buildFilteredDumpScript(outputPath: string): string {
  const tmpPath = `${outputPath}.tmp.$$`;
  return [
    '#!/bin/sh',
    'RAW="$(cat)"',
    'case "$RAW" in',
    `  *'"quota"'*) printf '%s\\n' "$RAW" > ${JSON.stringify(tmpPath)} 2>/dev/null && mv -f ${JSON.stringify(tmpPath)} ${JSON.stringify(outputPath)} 2>/dev/null ;;`,
    'esac',
    'exit 0',
    '',
  ].join('\n');
}

async function writeJsonAtomic(filePath: string, value: unknown, mode = 0o600): Promise<void> {
  await fs.mkdir(path.dirname(filePath), { recursive: true, mode: 0o700 });
  const tmp = `${filePath}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  await fs.writeFile(tmp, `${JSON.stringify(value, null, 2)}\n`, { encoding: 'utf8', mode });
  await fs.rename(tmp, filePath);
}

/**
 * Optionally installs (or removes) a passive statusLine command in global CLI settings.
 * Note: `refreshStatuslinePayload` passes `--settings` per ephemeral probe so it works
 * cleanly even without modifying global settings.
 */
export async function installStatuslineCommand(options: {
  settingsPath?: string;
  payloadPath?: string;
  enabled?: boolean;
}): Promise<{ changed: boolean }> {
  const settingsPath = options.settingsPath ?? CLI_SETTINGS_PATH();
  const payloadPath = options.payloadPath ?? STATUSLINE_PAYLOAD_PATH();
  const enabled = options.enabled ?? true;

  let config: Record<string, unknown> = {};
  try {
    config = JSON.parse(await fs.readFile(settingsPath, 'utf8')) as Record<string, unknown>;
  } catch {
    config = {};
  }

  const previous = config.statusLine;
  if (!enabled) {
    if (!previous) return { changed: false };
    delete config.statusLine;
    await writeJsonAtomic(settingsPath, config);
    return { changed: true };
  }

  await fs.mkdir(path.dirname(payloadPath), { recursive: true, mode: 0o700 });
  const script = DUMP_SCRIPT_PATH();
  await fs.writeFile(script, buildFilteredDumpScript(payloadPath), {
    encoding: 'utf8',
    mode: 0o700,
  });

  const next = {
    ...(isPlainObject(previous) ? previous : {}),
    type: 'command',
    command: script,
    enabled: true,
    stack_with_default: true,
  };
  if (JSON.stringify(previous) === JSON.stringify(next)) return { changed: false };
  config.statusLine = next;
  await writeJsonAtomic(settingsPath, config);
  return { changed: true };
}

export interface StoredStatuslinePayload {
  payload: Record<string, unknown>;
  mtimeMs: number;
}

/** Reads the persisted statusLine payload if it exists and carries valid `quota` buckets. */
export async function readStatuslinePayloadWithMeta(
  payloadPath = STATUSLINE_PAYLOAD_PATH(),
): Promise<StoredStatuslinePayload | null> {
  try {
    const [raw, stat] = await Promise.all([
      fs.readFile(payloadPath, 'utf8'),
      fs.stat(payloadPath),
    ]);
    const parsed: unknown = JSON.parse(raw);
    if (!hasValidQuotaField(parsed)) return null;
    return { payload: parsed, mtimeMs: stat.mtimeMs };
  } catch {
    return null;
  }
}

/** Reads the last persisted statusLine payload containing `quota`. */
export async function readStatuslinePayload(
  payloadPath = STATUSLINE_PAYLOAD_PATH(),
): Promise<Record<string, unknown> | null> {
  const res = await readStatuslinePayloadWithMeta(payloadPath);
  return res?.payload ?? null;
}

function buildProbeEnv(proxyEnv?: ProxyEnvConfig): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env, TERM: 'xterm-256color' };
  if (proxyEnv) {
    for (const [key, value] of Object.entries(proxyEnv)) {
      if (typeof value === 'string' && value.trim() !== '') {
        env[key] = value.trim();
      }
    }
  }
  return env;
}

export interface RefreshStatuslineOptions {
  binPath?: string;
  /** Overrides the Python interpreter used for the pseudo-terminal probe. */
  pythonBinPath?: string;
  proxyEnv?: ProxyEnvConfig;
  payloadPath?: string;
  timeoutMs?: number;
  probeRunner?: (params: {
    binPath: string;
    settingsPath: string;
    capturePath: string;
    probeCwd: string;
    timeoutMs: number;
    env: NodeJS.ProcessEnv;
  }) => Promise<void>;
}

async function runPythonPtyProbe(params: {
  binPath: string;
  settingsPath: string;
  capturePath: string;
  probeCwd: string;
  timeoutMs: number;
  env: NodeJS.ProcessEnv;
}): Promise<void> {
  // macOS ships /usr/bin/python3, but several Linux distros only expose it on
  // PATH (and some ship python3.11/3.12 under a versioned name), so fall back
  // through the common spellings before giving up.
  const resolvedPython = findPythonBinPath();
  const pythonCandidates = [
    ...(resolvedPython ? [resolvedPython] : []),
    ...(process.platform === 'darwin' ? ['/usr/bin/python3', 'python3'] : ['python3']),
  ];

  const args = [
    '-c',
    PTY_RUNNER_PY,
    params.binPath,
    params.settingsPath,
    params.capturePath,
    params.probeCwd,
    String(params.timeoutMs),
  ];

  let lastError: Error | null = null;
  for (const pythonBin of pythonCandidates) {
    try {
      await new Promise<void>((resolve, reject) => {
        const child = spawn(pythonBin, args, {
          cwd: params.probeCwd,
          shell: false,
          stdio: ['ignore', 'ignore', 'pipe'],
          env: params.env,
        });

        const timer = setTimeout(() => {
          try {
            child.kill('SIGTERM');
          } catch {
            // Ignore kill failures
          }
        }, params.timeoutMs + 2000);
        timer.unref();

        child.once('error', (err) => {
          clearTimeout(timer);
          reject(err);
        });
        child.once('close', () => {
          clearTimeout(timer);
          resolve();
        });
      });
      return;
    } catch (err) {
      // ENOENT means this spelling does not exist on this machine — try the
      // next one. Anything else is a real failure worth reporting.
      lastError = err as Error;
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
    }
  }
  throw lastError ?? new Error('no python3 interpreter found');
}

/**
 * Briefly starts the Antigravity CLI TUI under a `120x30` pseudo-terminal using an
 * ephemeral `--settings` file, waits for a `statusLine` payload carrying real `quota`
 * buckets, persists it atomically to `payloadPath`, and terminates cleanly without
 * modifying global CLI settings or leaving session residue.
 */
export async function refreshStatuslinePayload(
  options: RefreshStatuslineOptions = {},
): Promise<Record<string, unknown> | null> {
  if (process.platform === 'win32') {
    return readStatuslinePayload(options.payloadPath);
  }

  // The probe drives a pseudo-terminal through Python. A minimal container
  // image often has no python3 at all, and the quota panel then falls back to
  // the local snapshot instead of failing.
  if (!findPythonBinPath(options.pythonBinPath)) {
    return null;
  }

  const binPath = resolveAgyBinPath(options.binPath);
  const payloadPath = options.payloadPath ?? STATUSLINE_PAYLOAD_PATH();
  const timeoutMs = options.timeoutMs ?? 15_000;
  const env = buildProbeEnv(options.proxyEnv);

  const probeDir = await fs.mkdtemp(path.join(os.tmpdir(), 'agy-acp-quota-'));
  const capturePath = path.join(probeDir, 'capture.json');
  const scriptPath = path.join(probeDir, 'capture-statusline.sh');
  const settingsPath = path.join(probeDir, 'settings.json');

  try {
    await fs.writeFile(scriptPath, buildFilteredDumpScript(capturePath), {
      encoding: 'utf8',
      mode: 0o700,
    });
    await fs.writeFile(
      settingsPath,
      JSON.stringify({
        statusLine: {
          type: 'command',
          command: scriptPath,
          enabled: true,
          stack_with_default: true,
        },
      }),
      { encoding: 'utf8', mode: 0o600 },
    );

    const runner = options.probeRunner ?? runPythonPtyProbe;
    await runner({
      binPath,
      settingsPath,
      capturePath,
      probeCwd: probeDir,
      timeoutMs,
      env,
    });

    try {
      const raw = await fs.readFile(capturePath, 'utf8');
      const parsed: unknown = JSON.parse(raw);
      if (hasValidQuotaField(parsed)) {
        await writeJsonAtomic(payloadPath, parsed);
        return parsed;
      }
    } catch {
      // Probe timed out or did not produce a valid quota frame
    }
    return null;
  } finally {
    await fs.rm(probeDir, { recursive: true, force: true }).catch(() => {});
  }
}
