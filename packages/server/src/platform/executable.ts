import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

/**
 * Locating the external binaries the console depends on.
 *
 * A console that runs as a background service inherits a much smaller
 * environment than an interactive shell: `launchd` and `systemd --user` both
 * hand the process a minimal `PATH`, so a binary that works when typed by hand
 * is not found when the service starts it. Every lookup therefore tries the
 * well-known install locations first and only then falls back to `PATH`.
 */

export interface ResolveExecutableOptions {
  /**
   * The value the user configured explicitly (config file or environment).
   * A bare name equal to `name` means "find it for me"; anything else is a
   * deliberate choice and is honoured as given.
   */
  override?: string | undefined;
  /** Absolute paths to try, in order, before falling back to `PATH`. */
  candidates?: readonly string[];
  /** Environment used for the `PATH` scan. Defaults to `process.env`. */
  env?: NodeJS.ProcessEnv;
  /** Cache the result. Defaults to true. */
  cache?: boolean;
}

const resolutionCache = new Map<string, string | null>();

/** True when the path is a regular file the current user may execute. */
function isExecutableFile(file: string): boolean {
  try {
    if (!fs.statSync(file).isFile()) return false;
    fs.accessSync(file, fs.constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

/** Expands a leading `~` to the current user's home directory. */
export function expandHome(file: string): string {
  if (file === '~') return os.homedir();
  if (file.startsWith('~/')) return path.join(os.homedir(), file.slice(2));
  return file;
}

/**
 * The extensions Windows appends when resolving a bare command name, most
 * likely first. `.exe` before the script shims, as `cmd` itself does.
 */
export function windowsPathExts(env: NodeJS.ProcessEnv = process.env): string[] {
  const raw = (env.PATHEXT ?? '.COM;.EXE;.BAT;.CMD').split(';').filter(Boolean);
  const order = ['.exe', '.cmd', '.bat', '.com'];
  const normalised = raw.map((ext) => ext.toLowerCase());
  return [...order.filter((ext) => normalised.includes(ext)), ...normalised.filter((ext) => !order.includes(ext))];
}

/** Looks a bare executable name up in every directory on `PATH`. */
export function scanPath(name: string, env: NodeJS.ProcessEnv = process.env): string | null {
  const dirs = (env.PATH ?? '').split(path.delimiter).filter(Boolean);
  const exts = process.platform === 'win32' ? windowsPathExts(env) : [''];

  for (const dir of dirs) {
    for (const ext of exts) {
      const candidate = path.join(dir, `${name}${ext}`);
      if (isExecutableFile(candidate)) return candidate;
    }
  }
  return null;
}

function resolveUncached(
  name: string,
  override: string | undefined,
  candidates: readonly string[],
  env: NodeJS.ProcessEnv,
): string | null {
  const explicit = override?.trim();
  if (explicit && explicit !== name) {
    // A deliberate override wins even when it does not exist, so the failure
    // message names the path the user actually configured.
    return path.isAbsolute(explicit) ? explicit : scanPath(explicit, env) ?? explicit;
  }
  for (const candidate of candidates) {
    const expanded = expandHome(candidate);
    if (isExecutableFile(expanded)) return expanded;
  }
  return scanPath(name, env);
}

/**
 * Resolves an executable to an absolute path, or returns `null` when it
 * cannot be found anywhere.
 */
export function findExecutable(
  name: string,
  options: ResolveExecutableOptions = {},
): string | null {
  const { override, candidates = [], env = process.env, cache: useCache = true } = options;
  const key = `${name}|${override ?? ''}|${candidates.join(',')}|${env.PATH ?? ''}`;
  if (useCache) {
    const hit = resolutionCache.get(key);
    if (hit !== undefined) return hit;
  }
  const resolved = resolveUncached(name, override, candidates, env);
  if (useCache) resolutionCache.set(key, resolved);
  return resolved;
}

/**
 * Resolves an executable, falling back to the bare name so the operating
 * system can still resolve it on `PATH` at spawn time.
 */
export function resolveExecutable(
  name: string,
  options: ResolveExecutableOptions = {},
): string {
  return findExecutable(name, options) ?? options.override?.trim() ?? name;
}

/** Clears the resolution cache. Used by tests. */
export function clearExecutableCache(): void {
  resolutionCache.clear();
}

/** Where a Windows install of the CLI usually lands, most likely first. */
function agyCandidatesWindows(env: NodeJS.ProcessEnv): string[] {
  const localAppData = env.LOCALAPPDATA;
  const roamingAppData = env.APPDATA;
  const userProfile = env.USERPROFILE;
  const programData = env.ProgramData;
  const candidates: (string | undefined)[] = [
    localAppData && path.join(localAppData, 'agy', 'bin', 'agy.exe'),
    userProfile && path.join(userProfile, '.local', 'bin', 'agy.exe'),
    localAppData && path.join(localAppData, 'Programs', 'agy', 'agy.exe'),
    userProfile && path.join(userProfile, 'scoop', 'shims', 'agy.exe'),
    roamingAppData && path.join(roamingAppData, 'npm', 'agy.cmd'),
    programData && path.join(programData, 'chocolatey', 'bin', 'agy.exe'),
  ];
  return candidates.filter((c): c is string => Boolean(c));
}

function agyCandidates(env: NodeJS.ProcessEnv = process.env): string[] {
  if (process.platform === 'win32') return agyCandidatesWindows(env);
  const common = [
    '~/.local/bin/agy',
    '/usr/local/bin/agy',
    '/usr/bin/agy',
    '~/.npm-global/bin/agy',
  ];
  if (process.platform === 'darwin') {
    // Apple Silicon's Homebrew prefix, ahead of the Intel one.
    return ['~/.local/bin/agy', '/opt/homebrew/bin/agy', ...common.slice(1)];
  }
  return common;
}

/** Where a Windows install of git usually lands. */
function gitCandidatesWindows(env: NodeJS.ProcessEnv): string[] {
  const localAppData = env.LOCALAPPDATA;
  return [
    'C:\\Program Files\\Git\\cmd\\git.exe',
    'C:\\Program Files (x86)\\Git\\cmd\\git.exe',
    ...(localAppData ? [path.join(localAppData, 'Programs', 'Git', 'cmd', 'git.exe')] : []),
    ...(localAppData ? [path.join(localAppData, 'Git', 'cmd', 'git.exe')] : []),
  ];
}

/**
 * The Antigravity CLI. Configured as a bare `agy` it is looked up in the
 * usual install prefixes first, because a background service rarely has the
 * same `PATH` as an interactive shell.
 */
export function resolveAgyBinPath(override?: string): string {
  return resolveExecutable('agy', { override, candidates: agyCandidates() });
}

/** Git, for the diff view. */
export function resolveGitBinPath(override?: string): string {
  return resolveExecutable('git', {
    override,
    candidates:
      process.platform === 'win32'
        ? gitCandidatesWindows(process.env)
        : ['/usr/bin/git', '/usr/local/bin/git', '/opt/homebrew/bin/git', '~/.local/bin/git'],
  });
}

/**
 * Python 3, used by the headless quota probe. Returns `null` when it is not
 * installed, which is the normal case on a minimal container image.
 */
export function findPythonBinPath(override?: string): string | null {
  return findExecutable('python3', {
    override,
    candidates: ['/usr/bin/python3', '/usr/local/bin/python3'],
  });
}
