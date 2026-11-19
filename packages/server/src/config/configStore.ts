import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import * as crypto from 'node:crypto';
import type { AppConfig, ProxyEnvConfig } from '@agy-acp/shared';
import { ValidationError } from '../errors.js';

export const DEFAULT_APP_CONFIG: AppConfig = {
  server: {
    host: '0.0.0.0',
    port: 8787,
    idleTimeoutMinutes: 30,
  },
  agy: {
    binPath: '/Users/jason/.local/bin/agy',
    proxyEnv: {
      HTTP_PROXY: '',
      HTTPS_PROXY: '',
      ALL_PROXY: '',
      NO_PROXY: 'localhost,127.0.0.1',
    },
  },
  workspaces: [],
  sessionWorkspaceMap: {},
  sessionAdditionalDirs: {},
  archivedSessionIds: [],
  sessionTitleOverrides: {},
};

function cloneDefaultConfig(): AppConfig {
  return {
    server: { ...DEFAULT_APP_CONFIG.server },
    agy: {
      binPath: DEFAULT_APP_CONFIG.agy.binPath,
      proxyEnv: { ...DEFAULT_APP_CONFIG.agy.proxyEnv },
    },
    workspaces: [],
    sessionWorkspaceMap: {},
    sessionAdditionalDirs: {},
    archivedSessionIds: [],
    sessionTitleOverrides: {},
  };
}

function mergeWithDefaults(raw: Partial<AppConfig> | null | undefined): AppConfig {
  const defaults = cloneDefaultConfig();
  if (!raw || typeof raw !== 'object') {
    return defaults;
  }

  const proxyEnv: ProxyEnvConfig = {
    ...defaults.agy.proxyEnv,
    ...(raw.agy?.proxyEnv ?? {}),
  };

  return {
    server: {
      host: raw.server?.host ?? defaults.server.host,
      port:
        typeof raw.server?.port === 'number' && Number.isInteger(raw.server.port)
          ? raw.server.port
          : defaults.server.port,
      idleTimeoutMinutes:
        typeof raw.server?.idleTimeoutMinutes === 'number' && raw.server.idleTimeoutMinutes > 0
          ? raw.server.idleTimeoutMinutes
          : defaults.server.idleTimeoutMinutes,
    },
    agy: {
      binPath: raw.agy?.binPath ?? defaults.agy.binPath,
      proxyEnv,
    },
    workspaces: Array.isArray(raw.workspaces) ? raw.workspaces.map((w) => ({ ...w })) : [],
    sessionWorkspaceMap:
      raw.sessionWorkspaceMap && typeof raw.sessionWorkspaceMap === 'object'
        ? { ...raw.sessionWorkspaceMap }
        : {},
    sessionAdditionalDirs:
      raw.sessionAdditionalDirs && typeof raw.sessionAdditionalDirs === 'object'
        ? Object.fromEntries(
            Object.entries(raw.sessionAdditionalDirs).map(([k, v]) => [
              k,
              Array.isArray(v) ? [...v] : [],
            ]),
          )
        : {},
    archivedSessionIds: Array.isArray(raw.archivedSessionIds)
      ? Array.from(
          new Set(
            raw.archivedSessionIds.filter((x): x is string => typeof x === 'string' && x.length > 0),
          ),
        )
      : [],
    sessionTitleOverrides:
      raw.sessionTitleOverrides && typeof raw.sessionTitleOverrides === 'object'
        ? Object.fromEntries(
            Object.entries(raw.sessionTitleOverrides).filter(
              (entry): entry is [string, string] => typeof entry[1] === 'string',
            ),
          )
        : {},
    allowedRoots: Array.isArray(raw.allowedRoots) ? [...raw.allowedRoots] : undefined,
  };
}

export function getDefaultConfigPath(): string {
  return path.join(os.homedir(), '.agy-acp', 'config.json');
}

/** Atomic JSON configuration store with mutex-serialized read-modify-write updates. */
export class ConfigStore {
  private readonly configPath: string;
  private mutex: Promise<void> = Promise.resolve();

  constructor(configPath?: string) {
    this.configPath = configPath ?? process.env.AGY_ACP_CONFIG ?? getDefaultConfigPath();
  }

  getConfigPath(): string {
    return this.configPath;
  }

  private runSerialized<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.mutex.then(fn, fn);
    this.mutex = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }

  private async readFromDisk(): Promise<AppConfig> {
    try {
      const rawText = await fs.readFile(this.configPath, 'utf8');
      const parsed = JSON.parse(rawText) as Partial<AppConfig>;
      return mergeWithDefaults(parsed);
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (code === 'ENOENT') {
        return cloneDefaultConfig();
      }
      throw err;
    }
  }

  private async writeAtomically(config: AppConfig): Promise<void> {
    const dir = path.dirname(this.configPath);
    await fs.mkdir(dir, { recursive: true, mode: 0o700 });
    const tmpPath = path.join(
      dir,
      `.${path.basename(this.configPath)}.${process.pid}.${crypto.randomBytes(6).toString('hex')}.tmp`,
    );
    const serialized = `${JSON.stringify(config, null, 2)}\n`;
    await fs.writeFile(tmpPath, serialized, { encoding: 'utf8', mode: 0o600 });
    await fs.rename(tmpPath, this.configPath);
  }

  async load(): Promise<AppConfig> {
    return this.readFromDisk();
  }

  async save(config: AppConfig): Promise<void> {
    return this.runSerialized(async () => {
      await this.writeAtomically(mergeWithDefaults(config));
    });
  }

  async update(updater: (current: AppConfig) => AppConfig | Promise<AppConfig>): Promise<AppConfig> {
    return this.runSerialized(async () => {
      const current = await this.readFromDisk();
      const updated = mergeWithDefaults(await updater(current));
      await this.writeAtomically(updated);
      return updated;
    });
  }
}

export interface CliArgs {
  host?: string;
  port?: number;
  configPath?: string;
}

function parsePort(raw: string, source: string): number {
  if (!/^\d+$/.test(raw.trim())) {
    throw new ValidationError(`Invalid port from ${source}: ${raw}`);
  }
  const num = Number(raw.trim());
  if (!Number.isInteger(num) || num < 1 || num > 65535) {
    throw new ValidationError(`Port out of range (1-65535) from ${source}: ${raw}`);
  }
  return num;
}

/** Parses CLI flags (--host, --port, --config) in `--key val` or `--key=val` syntax. */
export function parseCliArgs(argv: string[]): CliArgs {
  const result: CliArgs = {};
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]!;
    if (arg === '--host' && i + 1 < argv.length) {
      result.host = argv[++i];
    } else if (arg.startsWith('--host=')) {
      result.host = arg.slice('--host='.length);
    } else if (arg === '--port' && i + 1 < argv.length) {
      result.port = parsePort(argv[++i]!, '--port');
    } else if (arg.startsWith('--port=')) {
      result.port = parsePort(arg.slice('--port='.length), '--port');
    } else if (arg === '--config' && i + 1 < argv.length) {
      result.configPath = argv[++i];
    } else if (arg.startsWith('--config=')) {
      result.configPath = arg.slice('--config='.length);
    }
  }
  return result;
}

/** Resolves effective runtime configuration: CLI > Environment > config.json > defaults. */
export function resolveRuntimeConfig(
  cliArgs: CliArgs,
  env: NodeJS.ProcessEnv,
  fileConfig: AppConfig,
): AppConfig {
  const envPort = env.AGY_ACP_PORT ? parsePort(env.AGY_ACP_PORT, 'AGY_ACP_PORT') : undefined;
  const host = cliArgs.host?.trim() || env.AGY_ACP_HOST?.trim() || fileConfig.server.host;
  const port = cliArgs.port ?? envPort ?? fileConfig.server.port;
  const binPath = env.AGY_ACP_BIN?.trim() || fileConfig.agy.binPath;

  return {
    ...fileConfig,
    server: {
      ...fileConfig.server,
      host,
      port,
    },
    agy: {
      ...fileConfig.agy,
      binPath,
      proxyEnv: { ...fileConfig.agy.proxyEnv },
    },
  };
}
