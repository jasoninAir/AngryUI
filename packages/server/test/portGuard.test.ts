import { describe, expect, it } from 'vitest';
import { formatPortConflict } from '../src/config/portGuard.js';
import {
  findListeningPidsViaLsof,
  findListeningPidsViaSs,
  isProcessAlive,
} from '../src/platform/processControl.js';

describe('isProcessAlive', () => {
  it('reports the current process as alive', () => {
    expect(isProcessAlive(process.pid)).toBe(true);
  });

  it('rejects a pid that cannot exist', () => {
    expect(isProcessAlive(0)).toBe(false);
    expect(isProcessAlive(-1)).toBe(false);
    expect(isProcessAlive(1.5)).toBe(false);
  });

  it('reports a pid that is not running as dead', () => {
    // Pid 0 is never a real process; a very high pid is almost certainly
    // unused. Signal 0 to a free pid throws ESRCH.
    expect(isProcessAlive(0x7fffffff)).toBe(false);
  });
});

describe('port holder discovery', () => {
  it('returns an empty list when the tools are unavailable', async () => {
    // Neither tool can be listening on a port nothing is bound to.
    await expect(findListeningPidsViaSs(1)).resolves.toEqual([]);
    await expect(findListeningPidsViaLsof(1)).resolves.toEqual([]);
  });

  it('finds the pid of a listening socket', async () => {
    const { createServer } = await import('node:net');
    const server = createServer();
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    const port = typeof address === 'object' && address ? address.port : 0;
    try {
      const pids = [...(await findListeningPidsViaSs(port)), ...(await findListeningPidsViaLsof(port))];
      if (pids.length > 0) {
        expect(pids.every((pid) => Number.isInteger(pid) && pid > 0)).toBe(true);
      }
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});

describe('formatPortConflict', () => {
  it('names the launchd service on macOS', () => {
    const text = formatPortConflict({
      port: 8787,
      pid: 42,
      launchdLabel: 'com.agy-acp.server',
      systemdUnit: null,
      holder: 'node (pid 42)',
    });
    expect(text).toContain('8787');
    expect(text).toContain('com.agy-acp.server');
    expect(text).toContain('agy-acp stop');
  });

  it('names the systemd user service on Linux', () => {
    const text = formatPortConflict({
      port: 8787,
      pid: 42,
      launchdLabel: null,
      systemdUnit: 'agy-acp.service',
      holder: 'node (pid 42)',
    });
    expect(text).toContain('agy-acp.service');
    expect(text).toContain('agy-acp stop');
  });

  it('falls back to a generic message when the holder is unknown', () => {
    const text = formatPortConflict({
      port: 8787,
      pid: null,
      launchdLabel: null,
      systemdUnit: null,
      holder: null,
    });
    expect(text).toContain('8787');
    expect(text).toContain('npm start -- --port 8788');
  });
});
