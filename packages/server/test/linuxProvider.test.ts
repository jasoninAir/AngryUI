import { describe, expect, it } from 'vitest';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');

/**
 * `agy-acp` ships as plain ESM in `bin/`, so it is exercised through node
 * rather than imported: that is also how it actually runs.
 */
async function evalModule(expression: string): Promise<unknown> {
  const { execFile } = await import('node:child_process');
  const { promisify } = await import('node:util');
  const { pathToFileURL } = await import('node:url');
  const mod = path.join(REPO_ROOT, 'packages', 'server', 'bin', 'lib', 'linux-provider.mjs');
  // `import()` reads a specifier as a URL, so an absolute Windows path would be
  // taken as the scheme "c:" — it has to be a file URL.
  const script = `import(${JSON.stringify(pathToFileURL(mod).href)}).then((m) => process.stdout.write(JSON.stringify(${expression})))`;
  const { stdout } = await promisify(execFile)(process.execPath, ['-e', script], {
    encoding: 'utf8',
  });
  return JSON.parse(stdout);
}

async function busUnavailable(result: unknown): Promise<boolean> {
  return (await evalModule(
    `m.busLooksUnavailable(${JSON.stringify(result)})`,
  )) as boolean;
}

async function unitStatus(stdout: string): Promise<unknown> {
  return evalModule(`m.parseUnitStatus(${JSON.stringify(stdout)})`);
}

describe.skipIf(process.platform === 'win32')('busLooksUnavailable', () => {
  it('detects a container where systemd is not PID 1', async () => {
    expect(
      await busUnavailable({
        code: 1,
        stdout: '',
        stderr:
          "System has not been booted with systemd as init system (PID 1). Can't operate.\nFailed to connect to bus: Host is down",
      }),
    ).toBe(true);
  });

  it('detects the user manager reporting itself offline', async () => {
    // The binaries exist but nothing is running: `is-system-running` prints
    // `offline` and exits 1, with no error text at all.
    expect(await busUnavailable({ code: 1, stdout: 'offline', stderr: '' })).toBe(true);
    expect(await busUnavailable({ code: 1, stdout: 'offline\n', stderr: '' })).toBe(true);
  });

  it('detects the missing D-Bus session', async () => {
    expect(
      await busUnavailable({
        code: 1,
        stdout: '',
        stderr:
          'Failed to connect to bus: $DBUS_SESSION_BUS_ADDRESS and $XDG_RUNTIME_DIR not defined',
      }),
    ).toBe(true);
  });

  it('treats a running or degraded user manager as available', async () => {
    // `degraded` also exits non-zero, so the exit code cannot be the signal.
    expect(await busUnavailable({ code: 0, stdout: 'running', stderr: '' })).toBe(false);
    expect(await busUnavailable({ code: 1, stdout: 'degraded', stderr: '' })).toBe(false);
    expect(await busUnavailable({ code: 1, stdout: 'starting', stderr: '' })).toBe(false);
  });

  it('does not confuse a unit name containing "offline" for the state', async () => {
    expect(await busUnavailable({ code: 0, stdout: 'running', stderr: 'note: offline-mode' })).toBe(
      false,
    );
  });
});

describe.skipIf(process.platform === 'win32')('parseUnitStatus', () => {
  it('reads a running unit', async () => {
    expect(await unitStatus('ActiveState=active\nSubState=running\nMainPID=4242\n')).toEqual({
      active: 'active',
      pid: 4242,
      running: true,
    });
  });

  it('reports an installed but stopped unit', async () => {
    expect(await unitStatus('ActiveState=inactive\nSubState=dead\nMainPID=0\n')).toEqual({
      active: 'inactive',
      pid: null,
      running: false,
    });
  });

  it('returns null when systemctl printed a message instead of a state', async () => {
    // In a chroot systemctl exits 0 while printing this, with no properties.
    expect(
      await unitStatus("Running in chroot, ignoring command 'show'\n"),
    ).toBeNull();
  });

  it('returns null for empty output', async () => {
    expect(await unitStatus('')).toBeNull();
  });
});
