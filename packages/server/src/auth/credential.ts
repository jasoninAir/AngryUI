import { execFile } from 'node:child_process';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { promisify } from 'node:util';
import { findExecutable } from '../platform/executable.js';
import { readWindowsCredential } from '../platform/windowsCredential.js';

const execFileAsync = promisify(execFile);

/** Where the Antigravity CLI keeps the credential it migrated out of the file store. */
export const DEFAULT_KEYCHAIN_SERVICE = 'gemini';
export const DEFAULT_KEYCHAIN_ACCOUNT = 'antigravity';

export interface AntigravityCredential {
  accessToken: string | null;
  /** Absolute expiry timestamp in ms, when known. */
  expiry: number | null;
}

export function defaultCliTokenPath(): string {
  return path.join(os.homedir(), '.gemini', 'antigravity-cli', 'antigravity-oauth-token');
}

/** Extracts the expiry from a Google access token JWT (seconds since epoch). */
function expiryFromJwt(accessToken: string): number | null {
  try {
    const payload = accessToken.split('.')[1];
    if (!payload) return null;
    const decoded = JSON.parse(Buffer.from(payload, 'base64').toString('utf8'));
    if (typeof decoded.exp === 'number') return decoded.exp * 1000;
  } catch {
    /* unknown expiry */
  }
  return null;
}

/**
 * Parses a credential payload. Accepts the CLI's JSON envelope
 * (`{ token: { access_token, expiry } }`), a bare JSON token object, or a raw
 * access token string.
 */
export function parseCredential(raw: string): AntigravityCredential {
  let trimmed = raw.trim();
  if (!trimmed) return { accessToken: null, expiry: null };
  // The Go keyring library stores secrets as `go-keyring-base64:<base64 payload>`.
  if (trimmed.startsWith('go-keyring-base64:')) {
    const encoded = trimmed.slice('go-keyring-base64:'.length);
    try {
      trimmed = Buffer.from(encoded, 'base64').toString('utf8').trim();
    } catch {
      return { accessToken: null, expiry: null };
    }
  }
  if (!trimmed.startsWith('{')) {
    return { accessToken: trimmed, expiry: expiryFromJwt(trimmed) };
  }
  try {
    const parsed = JSON.parse(trimmed);
    if (!parsed || typeof parsed !== 'object') return { accessToken: null, expiry: null };
    const token = (parsed as Record<string, unknown>).token;
    const source =
      token && typeof token === 'object' ? (token as Record<string, unknown>) : (parsed as Record<string, unknown>);
    const accessToken =
      typeof source.access_token === 'string'
        ? source.access_token
        : typeof source.accessToken === 'string'
          ? source.accessToken
          : null;
    const expiryRaw = source.expiry;
    const parsedExpiry = typeof expiryRaw === 'string' ? Date.parse(expiryRaw) : NaN;
    return {
      accessToken,
      expiry: Number.isFinite(parsedExpiry)
        ? parsedExpiry
        : accessToken
          ? expiryFromJwt(accessToken)
          : null,
    };
  } catch {
    return { accessToken: null, expiry: null };
  }
}

/**
 * Reads the credential from the macOS keychain.
 *
 * `security` exits with 36 (errSecInteractionNotAllowed) unless the user has
 * granted `/usr/bin/security` persistent access to the item.
 */
export async function readKeychainCredential(
  service = DEFAULT_KEYCHAIN_SERVICE,
  account = DEFAULT_KEYCHAIN_ACCOUNT,
): Promise<AntigravityCredential> {
  if (process.platform !== 'darwin') return { accessToken: null, expiry: null };
  try {
    const { stdout } = await execFileAsync(
      '/usr/bin/security',
      ['find-generic-password', '-s', service, '-a', account, '-w'],
      { timeout: 5000, encoding: 'utf8' },
    );
    return parseCredential(stdout);
  } catch {
    return { accessToken: null, expiry: null };
  }
}

/**
 * Reads a credential from the platform's secret store.
 *
 * macOS has the login keychain. On Linux the equivalent is the freedesktop
 * Secret Service (GNOME Keyring, KWallet), reachable through `secret-tool`
 * when it and a D-Bus session are available. Both are optional: the CLI's own
 * token file is the primary source and the keyring is only a fallback.
 */
export async function readOsCredential(
  service = DEFAULT_KEYCHAIN_SERVICE,
  account = DEFAULT_KEYCHAIN_ACCOUNT,
): Promise<AntigravityCredential> {
  if (process.platform === 'darwin') return readKeychainCredential(service, account);
  if (process.platform === 'linux') return readSecretServiceCredential(service, account);
  if (process.platform === 'win32') return readWindowsKeychainCredential(service, account);
  return { accessToken: null, expiry: null };
}

/**
 * Reads a credential from the Windows Credential Manager.
 *
 * The CLI's Go keyring stores it as a generic credential named
 * `<service>:<account>`; a missing entry, or a machine policy that forbids the
 * PowerShell shim, is simply "no credential here".
 */
export async function readWindowsKeychainCredential(
  service = DEFAULT_KEYCHAIN_SERVICE,
  account = DEFAULT_KEYCHAIN_ACCOUNT,
): Promise<AntigravityCredential> {
  const secret = await readWindowsCredential(`${service}:${account}`);
  return secret ? parseCredential(secret) : { accessToken: null, expiry: null };
}

/**
 * Reads a credential from the freedesktop Secret Service, if it is reachable.
 *
 * `secret-tool` is not installed everywhere and needs a running D-Bus session,
 * so every failure is a silent "no credential here".
 */
export async function readSecretServiceCredential(
  service = DEFAULT_KEYCHAIN_SERVICE,
  account = DEFAULT_KEYCHAIN_ACCOUNT,
): Promise<AntigravityCredential> {
  const secretTool = findExecutable('secret-tool');
  if (!secretTool) return { accessToken: null, expiry: null };
  try {
    const { stdout } = await execFileAsync(
      secretTool,
      ['lookup', 'service', service, 'account', account],
      { timeout: 5000, encoding: 'utf8' },
    );
    const secret = stdout.trim();
    return secret ? parseCredential(secret) : { accessToken: null, expiry: null };
  } catch {
    return { accessToken: null, expiry: null };
  }
}

/** Reads the CLI's on-disk credential file (the fallback the headless agent uses). */
export async function readCliTokenFile(
  tokenPath = defaultCliTokenPath(),
): Promise<AntigravityCredential> {
  try {
    return parseCredential(await fs.readFile(tokenPath, 'utf8'));
  } catch {
    return { accessToken: null, expiry: null };
  }
}

/** Writes the credential in the envelope shape the Antigravity CLI expects. */
export async function writeCliTokenFile(
  credential: AntigravityCredential,
  tokenPath = defaultCliTokenPath(),
): Promise<boolean> {
  if (!credential.accessToken) return false;
  const envelope = {
    token: {
      access_token: credential.accessToken,
      token_type: 'Bearer',
      ...(credential.expiry ? { expiry: new Date(credential.expiry).toISOString() } : {}),
    },
    auth_method: 'consumer',
  };
  await fs.mkdir(path.dirname(tokenPath), { recursive: true });
  const tmpPath = `${tokenPath}.${process.pid}.tmp`;
  await fs.writeFile(tmpPath, `${JSON.stringify(envelope, null, 2)}\n`, {
    encoding: 'utf8',
    mode: 0o600,
  });
  await fs.rename(tmpPath, tokenPath);
  return true;
}

/**
 * True when the raw file content is a usable CLI token envelope.
 *
 * The check is on the raw content on purpose: a file that still holds the
 * `go-keyring-base64:` wrapper parses into a valid token, but the CLI itself
 * cannot read that form and would fall back to an empty credential.
 */
export function isCliTokenFileContent(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed.startsWith('{')) return false;
  try {
    const parsed = JSON.parse(trimmed) as { token?: { access_token?: unknown } };
    const accessToken = parsed?.token?.access_token;
    if (typeof accessToken !== 'string' || accessToken.length === 0) return false;
    // The CLI cannot use a wrapped blob as an access token.
    return !accessToken.startsWith('go-keyring-base64:');
  } catch {
    return false;
  }
}

/**
 * Keeps the CLI credential file in sync with the keychain.
 *
 * The Antigravity CLI refreshes its token into the macOS keychain and removes
 * the legacy JSON file, which leaves headless `agy acp` workers unauthenticated.
 * This mirrors the keychain credential back into that file.
 */
export class CredentialKeeper {
  private readonly tokenPath: string;
  private readonly keychainService: string;
  private readonly keychainAccount: string;
  private readonly intervalMs: number;
  private readonly now: () => number;
  private readonly readCredential: () => Promise<AntigravityCredential>;
  private timer: NodeJS.Timeout | null = null;

  constructor(options: {
    tokenPath?: string;
    keychainService?: string;
    keychainAccount?: string;
    intervalMs?: number;
    now?: () => number;
    /** Injection point for tests; defaults to the macOS keychain reader. */
    readCredential?: () => Promise<AntigravityCredential>;
  } = {}) {
    this.tokenPath = options.tokenPath ?? defaultCliTokenPath();
    this.keychainService = options.keychainService ?? DEFAULT_KEYCHAIN_SERVICE;
    this.keychainAccount = options.keychainAccount ?? DEFAULT_KEYCHAIN_ACCOUNT;
    this.intervalMs = options.intervalMs ?? 5 * 60_000;
    this.now = options.now ?? Date.now;
    this.readCredential =
      options.readCredential ??
      (() => readOsCredential(this.keychainService, this.keychainAccount));
  }

  /** Rewrites the file when it is missing, malformed or expired. Returns true when it wrote. */
  async syncIfNeeded(): Promise<boolean> {
    let raw = '';
    try {
      raw = await fs.readFile(this.tokenPath, 'utf8');
    } catch {
      raw = '';
    }
    if (isCliTokenFileContent(raw)) {
      const existing = parseCredential(raw);
      const valid =
        existing.accessToken !== null && (existing.expiry === null || existing.expiry > this.now());
      if (valid) return false;
    }

    const keychain = await this.readCredential();
    if (!keychain.accessToken) {
      console.warn(
        process.platform === 'darwin'
          ? '[CredentialKeeper] keychain credential unavailable; run `agy-acp auth:sync` from a terminal to grant access'
          : '[CredentialKeeper] no system credential found; run `agy acp --login` on this machine to sign in',
      );
      return false;
    }
    const written = await writeCliTokenFile(keychain, this.tokenPath);
    if (written) console.log('[CredentialKeeper] refreshed CLI credential file from keychain');
    return written;
  }

  start(): void {
    if (this.timer) return;
    void this.syncIfNeeded();
    this.timer = setInterval(() => {
      void this.syncIfNeeded();
    }, this.intervalMs);
    this.timer.unref?.();
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }
}
