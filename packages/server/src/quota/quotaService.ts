import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import type { QuotaBucket, QuotaGroup, QuotaSnapshot } from '@agy-acp/shared';
import { quotaGroupId } from '@agy-acp/shared';
import {
  DEFAULT_KEYCHAIN_ACCOUNT,
  DEFAULT_KEYCHAIN_SERVICE,
  readCliTokenFile,
  readKeychainCredential,
} from '../auth/credential.js';
import { discoverLocalHub, fetchLocalQuota, type LocalHub } from './localHub.js';

export const DEFAULT_QUOTA_ENDPOINT =
  'https://cloudcode-pa.googleapis.com/v1internal:retrieveUserQuotaSummary';

/**
 * Where the last snapshot taken from the desktop hub is cached, so the console
 * can still show the real balance after the desktop app is closed.
 */
export function defaultQuotaSnapshotPath(): string {
  return path.join(os.homedir(), '.agy-acp', 'quota-snapshot.json');
}

export function defaultQuotaTokenPath(): string {
  return path.join(os.homedir(), '.gemini', 'antigravity-cli', 'antigravity-oauth-token');
}

export { DEFAULT_KEYCHAIN_ACCOUNT, DEFAULT_KEYCHAIN_SERVICE };

export interface QuotaServiceOptions {
  enabled?: boolean;
  /** Where the last desktop-hub quota snapshot is cached. */
  snapshotPath?: string;
  /** Read the quota from the running Antigravity desktop hub (authoritative). */
  useLocalHub?: boolean;
  /** Injection point for tests. */
  discoverHub?: () => Promise<LocalHub | null>;
  tokenPath?: string;
  keychainService?: string;
  keychainAccount?: string;
  endpoint?: string;
  cacheTtlMs?: number;
  timeoutMs?: number;
  /** Antigravity CLI version, used for the account API client identity. */
  clientVersion?: string | (() => Promise<string | null>);
  fetchImpl?: typeof fetch;
  now?: () => number;
}

interface QuotaTokenFile {
  accessToken: string | null;
  expiry: number | null;
}

interface RawQuotaBucket {
  bucketId?: unknown;
  displayName?: unknown;
  window?: unknown;
  remainingFraction?: unknown;
  resetTime?: unknown;
  disabled?: unknown;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function clampFraction(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  return Math.max(0, Math.min(1, value));
}

function normalizeIsoTime(value: unknown): string | null {
  if (typeof value !== 'string' || !value.trim()) return null;
  const ms = Date.parse(value);
  if (!Number.isFinite(ms)) return null;
  return new Date(ms).toISOString();
}

/** Maps the account API payload onto the shared quota DTO. */
export function normalizeQuotaPayload(payload: unknown): QuotaGroup[] {
  if (!isObject(payload)) return [];
  // The desktop hub wraps the payload in `{ response: { groups } }`.
  const source = isObject(payload.response) ? payload.response : payload;
  const rawGroups = Array.isArray(source.groups) ? source.groups : [];
  const groups: QuotaGroup[] = [];
  for (const rawGroup of rawGroups) {
    if (!isObject(rawGroup)) continue;
    const rawBuckets = Array.isArray(rawGroup.buckets) ? rawGroup.buckets : [];
    const buckets: QuotaBucket[] = [];
    for (const rawBucket of rawBuckets as RawQuotaBucket[]) {
      if (!isObject(rawBucket)) continue;
      const id = typeof rawBucket.bucketId === 'string' ? rawBucket.bucketId.trim() : '';
      if (!id) continue;
      const window =
        typeof rawBucket.window === 'string' && rawBucket.window.trim()
          ? rawBucket.window.trim()
          : id.endsWith('-weekly')
            ? 'weekly'
            : id.endsWith('-5h')
              ? '5h'
              : 'unknown';
      buckets.push({
        id,
        label:
          typeof rawBucket.displayName === 'string' && rawBucket.displayName.trim()
            ? rawBucket.displayName.trim()
            : id,
        window,
        remaining: clampFraction(rawBucket.remainingFraction),
        resetAt: normalizeIsoTime(rawBucket.resetTime),
        disabled: rawBucket.disabled === true,
      });
    }
    if (buckets.length === 0) continue;
    const name =
      typeof rawGroup.displayName === 'string' && rawGroup.displayName.trim()
        ? rawGroup.displayName.trim()
        : buckets[0]!.id;
    groups.push({
      id: quotaGroupId(
        buckets.map((b) => b.id),
        name,
      ),
      name,
      description:
        typeof rawGroup.description === 'string' && rawGroup.description.trim()
          ? rawGroup.description.trim()
          : null,
      buckets,
    });
  }
  return groups;
}

/**
 * Reads the Antigravity account quota.
 *
 * The account API is the Antigravity CLI's own endpoint and only answers
 * clients that identify as the Antigravity CLI, so the request carries the
 * CLI user agent and the credential the CLI already stored on this machine.
 * The credential is never returned to the browser nor written to logs.
 */
export class QuotaService {
  private readonly enabled: boolean;
  private readonly snapshotPath: string;
  private readonly useLocalHub: boolean;
  private readonly discoverHub: () => Promise<LocalHub | null>;
  private readonly tokenPath: string;
  private readonly keychainService: string;
  private readonly keychainAccount: string;
  private readonly endpoint: string;
  private readonly cacheTtlMs: number;
  private readonly timeoutMs: number;
  private readonly clientVersion: string | (() => Promise<string | null>);
  private readonly fetchImpl: typeof fetch;
  private readonly now: () => number;

  private cached: { snapshot: QuotaSnapshot; expiresAt: number } | null = null;
  private inFlight: Promise<QuotaSnapshot> | null = null;

  constructor(options: QuotaServiceOptions = {}) {
    this.enabled = options.enabled ?? true;
    this.snapshotPath = options.snapshotPath ?? defaultQuotaSnapshotPath();
    this.useLocalHub = options.useLocalHub ?? true;
    this.discoverHub = options.discoverHub ?? discoverLocalHub;
    this.tokenPath = options.tokenPath ?? defaultQuotaTokenPath();
    this.keychainService = options.keychainService ?? DEFAULT_KEYCHAIN_SERVICE;
    this.keychainAccount = options.keychainAccount ?? DEFAULT_KEYCHAIN_ACCOUNT;
    this.endpoint = options.endpoint ?? DEFAULT_QUOTA_ENDPOINT;
    this.cacheTtlMs = options.cacheTtlMs ?? 60_000;
    this.timeoutMs = options.timeoutMs ?? 10_000;
    this.clientVersion = options.clientVersion ?? 'unknown';
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.now = options.now ?? Date.now;
  }

  private unavailable(
    reason: NonNullable<QuotaSnapshot['reason']>,
    message: string,
    updatedAt: string | null = null,
  ): QuotaSnapshot {
    return { available: false, reason, message, groups: [], updatedAt };
  }

  private async readToken(): Promise<QuotaTokenFile> {
    const keychain = await readKeychainCredential(
      this.keychainService,
      this.keychainAccount,
    );
    if (keychain.accessToken) {
      return { accessToken: keychain.accessToken, expiry: keychain.expiry };
    }
    const file = await readCliTokenFile(this.tokenPath);
    return { accessToken: file.accessToken, expiry: file.expiry };
  }

  private async resolveUserAgent(): Promise<string> {
    if (typeof this.clientVersion === 'function') {
      const version = await this.clientVersion().catch(() => null);
      return `antigravity/cli/${version ?? 'unknown'}`;
    }
    return `antigravity/cli/${this.clientVersion}`;
  }

  /**
   * Reads the quota from the running Antigravity desktop hub. Returns null when
   * the desktop app is not running.
   */
  private async fetchFromLocalHub(): Promise<QuotaSnapshot | null> {
    if (!this.useLocalHub) return null;
    const hub = await this.discoverHub();
    if (!hub) return null;
    try {
      const payload = await fetchLocalQuota(hub);
      const groups = normalizeQuotaPayload(payload);
      if (groups.length === 0) return null;
      const snapshot: QuotaSnapshot = {
        available: true,
        source: 'app',
        groups,
        updatedAt: new Date(this.now()).toISOString(),
      };
      await this.writeSnapshot(snapshot);
      return snapshot;
    } catch {
      return null;
    }
  }

  /** Persists the last known desktop-hub snapshot (best effort). */
  private async writeSnapshot(snapshot: QuotaSnapshot): Promise<void> {
    try {
      await fs.mkdir(path.dirname(this.snapshotPath), { recursive: true });
      await fs.writeFile(this.snapshotPath, JSON.stringify(snapshot, null, 2), {
        encoding: 'utf8',
        mode: 0o600,
      });
    } catch {
      /* caching is best effort */
    }
  }

  /** Reads the cached snapshot so the console can show the last real balance. */
  private async readSnapshot(): Promise<QuotaSnapshot | null> {
    try {
      const raw = JSON.parse(await fs.readFile(this.snapshotPath, 'utf8')) as QuotaSnapshot;
      if (!raw?.available || !Array.isArray(raw.groups) || raw.groups.length === 0) return null;
      return { ...raw, source: 'app', stale: true };
    } catch {
      return null;
    }
  }

  private async fetchSnapshot(): Promise<QuotaSnapshot> {
    if (!this.enabled) {
      return this.unavailable('not_configured', '额度查询未启用');
    }

    const local = await this.fetchFromLocalHub();
    if (local) return local;

    const cached = await this.readSnapshot();
    if (cached) return cached;

    const token = await this.readToken();
    if (!token.accessToken) {
      return this.unavailable(
        'not_signed_in',
        '本机未找到 Antigravity 登录凭证。请执行 agy acp --login 重新登录；' +
          `若凭证已迁移到 macOS 钥匙串（service=${this.keychainService}, account=${this.keychainAccount}），` +
          '需在终端执行一次 security find-generic-password -s ' +
          `${this.keychainService} -a ${this.keychainAccount} -w 并选择「始终允许」`,
      );
    }
    if (token.expiry !== null && token.expiry <= this.now()) {
      return this.unavailable('token_expired', '本机 Antigravity 凭证已过期，请重新登录或重启 agy_acp');
    }

    let response: Response;
    try {
      response = await this.fetchImpl(this.endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token.accessToken}`,
          'User-Agent': await this.resolveUserAgent(),
        },
        body: '{}',
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch {
      return this.unavailable('network_error', '无法连接 Antigravity 账号接口');
    }

    if (response.status === 401 || response.status === 403) {
      return this.unavailable('token_expired', '本机 Antigravity 凭证已失效，请重新登录');
    }
    if (!response.ok) {
      return this.unavailable('upstream_error', `账号接口返回状态 ${response.status}`);
    }

    let payload: unknown;
    try {
      payload = await response.json();
    } catch {
      return this.unavailable('invalid_response', '账号接口返回了无法解析的数据');
    }

    const groups = normalizeQuotaPayload(payload);
    if (groups.length === 0) {
      return this.unavailable('invalid_response', '账号接口未返回额度数据');
    }

    return {
      available: true,
      source: 'cli',
      groups,
      updatedAt: new Date(this.now()).toISOString(),
    };
  }

  /** Returns the cached quota snapshot, refreshing it when the cache expired. */
  async getSnapshot(options: { force?: boolean } = {}): Promise<QuotaSnapshot> {
    const now = this.now();
    if (!options.force && this.cached && this.cached.expiresAt > now) {
      return this.cached.snapshot;
    }
    if (this.inFlight) return this.inFlight;

    this.inFlight = this.fetchSnapshot()
      .then((snapshot) => {
        this.cached = { snapshot, expiresAt: this.now() + this.cacheTtlMs };
        return snapshot;
      })
      .finally(() => {
        this.inFlight = null;
      });
    return this.inFlight;
  }
}
