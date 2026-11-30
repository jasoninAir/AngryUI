import { existsSync, readFileSync } from 'node:fs';
import * as path from 'node:path';

/**
 * Launching a Windows command shim.
 *
 * npm, Scoop and Volta install a command as a `.cmd` wrapper around a real
 * `node.exe <script.js>` or an `.exe`. Node refuses to spawn a `.cmd` with
 * `shell: false` (EINVAL since the CVE-2024-27980 fix), and using a shell
 * would mean quoting every argument by hand. The wrapper is unpacked instead:
 * the underlying command is started directly, with the arguments passed as an
 * array, so nothing is reinterpreted by a shell.
 */

export interface SpawnSpec {
  command: string;
  args: string[];
}

/** Resolves `%dp0%`-relative paths against the shim's own directory. */
function resolveDp0(shimDir: string, relative: string): string {
  return path.resolve(shimDir, relative.replace(/%dp0%[\\/]/i, ''));
}

/**
 * Extracts the command a `.cmd` shim actually runs.
 *
 * Only two shapes are recognised, both of which name an absolute target:
 * `"%dp0%\...\cli.js"` (npm style) and `"%dp0%\...\app.exe"`. Anything else —
 * a hand-written batch file, for instance — returns `null`, and the caller
 * falls back to a shell with fixed arguments rather than guessing at the
 * contents of an arbitrary script.
 */
export function parseWindowsShim(
  shimPath: string,
  contents: string,
  options: { nodePath?: string; exists?: (file: string) => boolean } = {},
): SpawnSpec | null {
  const shimDir = path.dirname(shimPath);
  const exists = options.exists ?? existsSync;

  // npm / npx: "%_prog%"  "%dp0%\node_modules\...\cli.js" %*
  const jsTarget = contents.match(/"?%dp0%[\\/]([^"%\r\n]+\.(?:js|cjs|mjs))"?/i);
  if (jsTarget?.[1]) {
    const script = resolveDp0(shimDir, jsTarget[1]);
    if (!exists(script)) return null;
    // The shim prefers a node next to itself, then falls back to PATH. A real
    // next-to-shim node is used as-is; otherwise the node running this process
    // is a known-good interpreter.
    const localNode = path.join(shimDir, 'node.exe');
    const command = exists(localNode) ? localNode : options.nodePath ?? process.execPath;
    return { command, args: [script] };
  }

  // A shim that forwards straight to an executable.
  const exeTarget = contents.match(/"?%dp0%[\\/]([^"%\r\n]+\.exe)"?/i);
  if (exeTarget?.[1]) {
    const exe = resolveDp0(shimDir, exeTarget[1]);
    if (!exists(exe)) return null;
    return { command: exe, args: [] };
  }

  return null;
}

/**
 * The command and arguments to spawn for `binPath`.
 *
 * On Windows a `.cmd` / `.bat` path is unpacked; everything else is spawned
 * as given.
 */
export function spawnSpecFor(binPath: string, args: string[]): SpawnSpec {
  if (process.platform !== 'win32') return { command: binPath, args };
  if (!/\.(cmd|bat)$/i.test(binPath)) return { command: binPath, args };

  let contents: string;
  try {
    contents = readFileSync(binPath, 'utf8');
  } catch {
    return { command: binPath, args };
  }

  const unpacked = parseWindowsShim(binPath, contents);
  if (!unpacked) return { command: binPath, args };
  return { command: unpacked.command, args: [...unpacked.args, ...args] };
}