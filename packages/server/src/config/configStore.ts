import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import * as crypto from 'node:crypto';
import type { AppConfig, ProxyEnvConfig, QuotaConfig } from '@agy-acp/shared';
import {
  DEFAULT_IDLE_TIMEOUT_MINUTES,
  MAX_IDLE_TIMEOUT_MINUTES,
  MIN_IDLE_TIMEOUT_MINUTES,
} from '@agy-acp/shared';
import { ValidationError } from '../errors.js';
import { resolveAgyBinPath } from '../platform/executable.js';
import {
  DEFAULT_KEYCHAIN_ACCOUNT,
  DEFAULT_KEYCHAIN_SERVICE,
  DEFAULT_QUOTA_ENDPOINT,
  defaultQuotaTokenPath,
} from '../quota/quotaService.js';

export const DEFAULT_APP_CONFIG: AppConfig = {
  server: {
    host: '0.0.0.0',
    port: 8787,
    idleTimeoutMinutes: DEFAULT_IDLE_TIMEOUT_MINUTES,
  },
  agy: {
    binPath: 'agy',
    proxyEnv: {
      HTTP_PROXY: '',
      HTTPS_PROXY: '',
      ALL_PROXY: '',
      NO_PROXY: 'localhost,127.0.0.1',
    },
    dangerouslySkipPermissions: false,
  },
  quota: {
    enabled: true,
    tokenPath: defaultQuotaTokenPath(),
    keychainService: DEFAULT_KEYCHAIN_SERVICE,
    keychainAccount: DEFAULT_KEYCHAIN_ACCOUNT,
    endpoint: DEFAULT_QUOTA_ENDPOINT,
    cacheTtlSeconds: 60,
  },
  workspaces: [],
  sessionWorkspaceMap: {},
  sessionAdditionalDirs: {},
  archivedSessionIds: [],
  sessionDefaults: {
    model: 'gemini-4-hydrogen',
    thought_level: 'medium',
    mode: 'auto',
  },
  sessionConfigs: {},
  sessionTitleOverrides: {},
  features: { stepCountWarning: false },
};

function cloneDefaultConfig(): AppConfig {
  return {
    server: { ...DEFAULT_APP_CONFIG.server },
    agy: {
      binPath: DEFAULT_APP_CONFIG.agy.binPath,
      proxyEnv: { ...DEFAULT_APP_CONFIG.agy.proxyEnv },
      dangerouslySkipPermissions: DEFAULT_APP_CONFIG.agy.dangerouslySkipPermissions,
    },
    quota: { ...DEFAULT_APP_CONFIG.quota! },
    workspaces: [],
    sessionWorkspaceMap: {},
    sessionAdditionalDirs: {},
    archivedSessionIds: [],
    starredSessionIds: [],
    starredWorkspaceIds: [],
    skipPermissionsSessionIds: [],
    sessionDefaults: { ...DEFAULT_APP_CONFIG.sessionDefaults },
    sessionConfigs: {},
    sessionTitleOverrides: {},
    features: { ...DEFAULT_APP_CONFIG.features },
  };
}

function mergeQuotaConfig(
  raw: Partial<QuotaConfig> | null | undefined,
  defaults: QuotaConfig,
): QuotaConfig {
  return {
    enabled: typeof raw?.enabled === 'boolean' ? raw.enabled : defaults.enabled,
    tokenPath:
      typeof raw?.tokenPath === 'string' && raw.tokenPath.trim()
        ? raw.tokenPath.trim()
        : defaults.tokenPath,
    keychainService:
      typeof raw?.keychainService === 'string' && raw.keychainService.trim()
        ? raw.keychainService.trim()
        : defaults.keychainService,
    keychainAccount:
      typeof raw?.keychainAccount === 'string' && raw.keychainAccount.trim()
        ? raw.keychainAccount.trim()
        : defaults.keychainAccount,
    endpoint:
      typeof raw?.endpoint === 'string' && raw.endpoint.trim()
        ? raw.endpoint.trim()
        : defaults.endpoint,
    cacheTtlSeconds:
      typeof raw?.cacheTtlSeconds === 'number' &&
      Number.isFinite(raw.cacheTtlSeconds) &&
      raw.cacheTtlSeconds >= 0
        ? raw.cacheTtlSeconds
        : defaults.cacheTtlSeconds,
  };
}

function mergeWithDefaults(raw: Partial<AppConfig> | null | undefined): AppConfig {  const defaults = cloneDefaultConfig();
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
          ? Math.min(
              MAX_IDLE_TIMEOUT_MINUTES,
              Math.max(MIN_IDLE_TIMEOUT_MINUTES, Math.round(raw.server.idleTimeoutMinutes)),
            )
          : defaults.server.idleTimeoutMinutes,
    },
    agy: {
      binPath: raw.agy?.binPath ?? defaults.agy.binPath,
      proxyEnv,
      dangerouslySkipPermissions:
        typeof raw.agy?.dangerouslySkipPermissions === 'boolean'
          ? raw.agy.dangerouslySkipPermissions
          : defaults.agy.dangerouslySkipPermissions,
      autoCompactOverride:
        typeof raw.agy?.autoCompactOverride === 'string'
          ? raw.agy.autoCompactOverride.trim()
          : defaults.agy.autoCompactOverride,
    },
    quota: mergeQuotaConfig(raw.quota, defaults.quota!),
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
    starredSessionIds: Array.isArray(raw.starredSessionIds)
      ? Array.from(
          new Set(
            raw.starredSessionIds.filter((x): x is string => typeof x === 'string' && x.length > 0),
          ),
        )
      : [],
    starredWorkspaceIds: Array.isArray(raw.starredWorkspaceIds)
      ? Array.from(
          new Set(
            raw.starredWorkspaceIds.filter(
              (x): x is string => typeof x === 'string' && x.length > 0,
            ),
          ),
        )
      : [],
    sessionStepCounts:
      raw.sessionStepCounts && typeof raw.sessionStepCounts === 'object'
        ? Object.fromEntries(
            Object.entries(raw.sessionStepCounts).filter(
              (entry): entry is [string, number] =>
                typeof entry[1] === 'number' && Number.isFinite(entry[1]) && entry[1] >= 0,
            ),
          )
        : {},
    skipPermissionsSessionIds: Array.isArray(raw.skipPermissionsSessionIds)
      ? Array.from(
          new Set(
            raw.skipPermissionsSessionIds.filter(
              (x): x is string => typeof x === 'string' && x.length > 0,
            ),
          ),
        )
      : [],
    sessionDefaults:
      raw.sessionDefaults && typeof raw.sessionDefaults === 'object'
        ? Object.fromEntries(
            Object.entries(raw.sessionDefaults).filter(
              (entry): entry is [string, string] => typeof entry[1] === 'string' && entry[1].length > 0,
            ),
          )
        : { ...(defaults.sessionDefaults ?? {}) },
    sessionConfigs:
      raw.sessionConfigs && typeof raw.sessionConfigs === 'object'
        ? Object.fromEntries(
            Object.entries(raw.sessionConfigs)
              .filter(([k, v]) => typeof k === 'string' && v && typeof v === 'object')
              .map(([k, v]) => [
                k,
                Object.fromEntries(
                  Object.entries(v as Record<string, unknown>).filter(
                    (entry): entry is [string, string] =>
                      typeof entry[1] === 'string' && entry[1].length > 0,
                  ),
                ),
              ]),
          )
        : {},
    sessionTitleOverrides:
      raw.sessionTitleOverrides && typeof raw.sessionTitleOverrides === 'object'
        ? Object.fromEntries(
            Object.entries(raw.sessionTitleOverrides).filter(
              (entry): entry is [string, string] => typeof entry[1] === 'string',
            ),
          )
        : {},
    allowedRoots: Array.isArray(raw.allowedRoots) ? [...raw.allowedRoots] : undefined,
    features: {
      stepCountWarning:
        typeof raw.features?.stepCountWarning === 'boolean'
          ? raw.features.stepCountWarning
          : defaults.features?.stepCountWarning ?? false,
    },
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
  /** Redirect stdout/stderr to a rotating file (used by the Windows service). */
  logDir?: string;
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
    } else if (arg === '--log-dir' && i + 1 < argv.length) {
      result.logDir = argv[++i];
    } else if (arg.startsWith('--log-dir=')) {
      result.logDir = arg.slice('--log-dir='.length);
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
  // A background service runs with a much smaller PATH than an interactive
  // shell, so the CLI is looked up in the usual install prefixes too.
  const binPath = resolveAgyBinPath(env.AGY_ACP_BIN?.trim() || fileConfig.agy.binPath);
  const quotaTokenPath = env.AGY_ACP_QUOTA_TOKEN_PATH?.trim() || fileConfig.quota?.tokenPath;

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
    quota: {
      ...(fileConfig.quota ?? DEFAULT_APP_CONFIG.quota!),
      ...(quotaTokenPath ? { tokenPath: quotaTokenPath } : {}),
    },
  };
}
