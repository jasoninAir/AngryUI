import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

/**
 * File logging for the supervised service.
 *
 * On Windows the console is started directly by Task Scheduler, with no
 * journal or launchd log to fall back on, so the server writes its own stdout
 * and stderr to a size-bounded set of files. This deliberately lives inside
 * the main process: a separate logging daemon would cost tens of megabytes of
 * resident memory for something the process can do in a few lines.
 */

export const DEFAULT_MAX_LOG_BYTES = 10 * 1024 * 1024;
export const DEFAULT_LOG_FILES = 3;

export interface RotatingFileLogOptions {
  dir: string;
  /** File base name; the active file is `<base>.log`. Defaults to `agy-acp`. */
  baseName?: string;
  /** Rotate once the active file reaches this size. Defaults to 10 MB. */
  maxBytes?: number;
  /** Total files kept, including the active one. Defaults to 3. */
  keep?: number;
}

export class RotatingFileLog {
  private readonly dir: string;
  private readonly baseName: string;
  private readonly basePath: string;
  private readonly maxBytes: number;
  private readonly keep: number;
  private size = 0;
  private fd: number | null = null;

  constructor(options: RotatingFileLogOptions) {
    this.dir = path.resolve(options.dir);
    this.baseName = options.baseName ?? 'agy-acp';
    this.basePath = path.join(this.dir, `${this.baseName}.log`);
    this.maxBytes = options.maxBytes ?? DEFAULT_MAX_LOG_BYTES;
    this.keep = Math.max(1, options.keep ?? DEFAULT_LOG_FILES);

    fs.mkdirSync(this.dir, { recursive: true });
    this.fd = fs.openSync(this.basePath, 'a');
    this.size = fs.fstatSync(this.fd).size;
    if (this.size >= this.maxBytes) this.rotate();
  }

  private indexPath(index: number): string {
    return path.join(this.dir, `${this.baseName}.${index}.log`);
  }

  private rotate(): void {
    this.close();
    try {
      for (let index = this.keep - 1; index >= 1; index -= 1) {
        const target = this.indexPath(index);
        if (index === this.keep - 1) {
          fs.rmSync(target, { force: true });
        }
        const previous = index === 1 ? this.basePath : this.indexPath(index - 1);
        try {
          fs.renameSync(previous, target);
        } catch (err) {
          // The older generation may not exist yet (first rotation).
          if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
        }
      }
    } catch {
      // A file locked by another reader (an open `logs -f`) must not stop the
      // server: fall through and keep appending to the active file.
    }
    this.fd = fs.openSync(this.basePath, 'a');
    this.size = fs.fstatSync(this.fd).size;
  }

  write(chunk: string | Buffer | Uint8Array): void {
    if (this.fd === null) return;
    const data = typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : Buffer.from(chunk);
    if (this.size > 0 && this.size + data.length > this.maxBytes) this.rotate();
    if (this.fd === null) return;
    try {
      fs.writeSync(this.fd, data);
      this.size += data.length;
      if (this.size >= this.maxBytes) this.rotate();
    } catch {
      // Logging must never take the console down with it.
    }
  }

  close(): void {
    if (this.fd === null) return;
    try {
      fs.closeSync(this.fd);
    } catch {
      /* already closed */
    }
    this.fd = null;
  }
}

export function defaultServerPidPath(): string {
  return path.join(os.homedir(), '.agy-acp', 'server.pid');
}

export interface ServiceLogOptions {
  logDir: string;
  pidFile?: string;
  maxBytes?: number;
  keep?: number;
}

export interface ServiceLogHandle {
  log: RotatingFileLog;
  close(): void;
}

/**
 * Redirects this process's stdout and stderr into a rotating file, and drops a
 * pid file so `agy-acp status` / `stop` can find the service.
 */
export function startServiceLog(options: ServiceLogOptions): ServiceLogHandle {
  const log = new RotatingFileLog({
    dir: options.logDir,
    maxBytes: options.maxBytes,
    keep: options.keep,
  });
  const pidFile = path.resolve(options.pidFile ?? defaultServerPidPath());
  fs.mkdirSync(path.dirname(pidFile), { recursive: true });
  fs.writeFileSync(pidFile, String(process.pid), { encoding: 'utf8', mode: 0o600 });

  const rawOut = process.stdout.write;
  const rawErr = process.stderr.write;
  const tee =
    (stream: NodeJS.WriteStream, original: typeof process.stdout.write) =>
    ((chunk: string | Uint8Array, encoding?: BufferEncoding | ((err?: Error | null) => void), callback?: (err?: Error | null) => void) => {
      log.write(chunk);
      return original.call(stream, chunk, encoding as BufferEncoding, callback);
    }) as typeof process.stdout.write;

  process.stdout.write = tee(process.stdout, rawOut);
  process.stderr.write = tee(process.stderr, rawErr);

  let closed = false;
  const close = (): void => {
    if (closed) return;
    closed = true;
    process.stdout.write = rawOut;
    process.stderr.write = rawErr;
    process.removeListener('exit', close);
    log.close();
    try {
      if (fs.readFileSync(pidFile, 'utf8') === String(process.pid)) {
        fs.rmSync(pidFile, { force: true });
      }
    } catch {
      /* another instance already cleaned up, or the file never existed */
    }
  };

  process.once('exit', close);
  return { log, close };
}
