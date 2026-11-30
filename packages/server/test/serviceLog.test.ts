import { afterEach, describe, expect, it } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { parseCliArgs } from '../src/config/configStore.js';
import {
  RotatingFileLog,
  defaultServerPidPath,
  startServiceLog,
} from '../src/platform/serviceLog.js';

const tempDirs: string[] = [];

function tempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-acp-log-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('RotatingFileLog', () => {
  it('rotates before a write that would exceed the limit', () => {
    const dir = tempDir();
    const log = new RotatingFileLog({ dir, maxBytes: 10, keep: 3 });
    log.write('12345\n');
    log.write('67890\n');
    log.close();

    // The first chunk moves to .1 when the second one no longer fits.
    expect(fs.readFileSync(path.join(dir, 'agy-acp.1.log'), 'utf8')).toBe('12345\n');
    expect(fs.readFileSync(path.join(dir, 'agy-acp.log'), 'utf8')).toBe('67890\n');
  });

  it('keeps at most `keep` files and drops the oldest', () => {
    const dir = tempDir();
    const log = new RotatingFileLog({ dir, maxBytes: 10, keep: 3 });
    for (const chunk of ['aaaaa\n', 'bbbbb\n', 'ccccc\n', 'ddddd\n', 'eeeee\n']) {
      log.write(chunk);
    }
    log.close();

    const files = fs
      .readdirSync(dir)
      .filter((name) => name.startsWith('agy-acp'))
      .sort();
    expect(files).toEqual(['agy-acp.1.log', 'agy-acp.2.log', 'agy-acp.log']);
    // The oldest chunks are gone; the newest three survive.
    const contents = files.map((name) => fs.readFileSync(path.join(dir, name), 'utf8'));
    expect(contents.join('')).toContain('ccccc');
    expect(contents.join('')).toContain('ddddd');
    expect(contents.join('')).toContain('eeeee');
    expect(contents.join('')).not.toContain('aaaaa');
  });

  it('writes buffers and strings to the same file', () => {
    const dir = tempDir();
    const log = new RotatingFileLog({ dir, maxBytes: 1024, keep: 3 });
    log.write('plain ');
    log.write(Buffer.from('bytes\n'));
    log.close();
    expect(fs.readFileSync(path.join(dir, 'agy-acp.log'), 'utf8')).toBe('plain bytes\n');
  });
});

describe('startServiceLog', () => {
  it('writes the pid file and removes it on close', () => {
    const dir = tempDir();
    const pidFile = path.join(dir, 'server.pid');
    const handle = startServiceLog({ logDir: dir, pidFile, maxBytes: 1024 });
    expect(fs.readFileSync(pidFile, 'utf8')).toBe(String(process.pid));

    handle.close();
    expect(fs.existsSync(pidFile)).toBe(false);
  });

  it('tees console output into the log file', () => {
    const dir = tempDir();
    const handle = startServiceLog({ logDir: dir, pidFile: path.join(dir, 'server.pid') });
    // Vitest intercepts `console.log` itself, so write through the stream the
    // service actually uses.
    process.stdout.write('service-log-tee-marker\n');
    handle.close();

    expect(fs.readFileSync(path.join(dir, 'agy-acp.log'), 'utf8')).toContain(
      'service-log-tee-marker',
    );
  });
});

describe('defaultServerPidPath', () => {
  it('points at the config directory the other tools read', () => {
    expect(defaultServerPidPath()).toBe(path.join(os.homedir(), '.agy-acp', 'server.pid'));
  });
});

describe('parseCliArgs', () => {
  it('reads --log-dir in both syntaxes', () => {
    expect(parseCliArgs(['--log-dir', '/tmp/agy-logs']).logDir).toBe('/tmp/agy-logs');
    expect(parseCliArgs(['--log-dir=/tmp/agy-logs']).logDir).toBe('/tmp/agy-logs');
  });

  it('leaves logDir unset without the flag', () => {
    expect(parseCliArgs([]).logDir).toBeUndefined();
  });
});
