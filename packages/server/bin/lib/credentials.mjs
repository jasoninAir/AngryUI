/**
 * Antigravity credential handling for the service CLI.
 *
 * The CLI's own token file is the primary source on every platform: it is
 * what a headless agent process reads anyway. The platform secret store is
 * only a fallback for when that file is missing.
 */
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { commandExists, c, run } from './shared.mjs';

export const KEYCHAIN_SERVICE = 'gemini';
export const KEYCHAIN_ACCOUNT = 'antigravity';
export const CLI_TOKEN_FILE = path.join(
  os.homedir(),
  '.gemini',
  'antigravity-cli',
  'antigravity-oauth-token',
);

/** Reads the credential from the platform's secret store, if there is one. */
export async function readOsCredential() {
  if (process.platform === 'darwin') {
    const result = await run('/usr/bin/security', [
      'find-generic-password',
      '-s',
      KEYCHAIN_SERVICE,
      '-a',
      KEYCHAIN_ACCOUNT,
      '-w',
    ]);
    if (result.code !== 0) {
      return { ok: false, error: (result.stderr || '').trim() };
    }
    return { ok: true, value: result.stdout.trim() };
  }

  if (process.platform === 'linux') {
    if (!commandExists('secret-tool')) {
      return { ok: false, error: 'secret-tool 不可用（未安装 freedesktop Secret Service 工具）' };
    }
    const result = await run('secret-tool', [
      'lookup',
      'service',
      KEYCHAIN_SERVICE,
      'account',
      KEYCHAIN_ACCOUNT,
    ]);
    if (result.code !== 0) {
      return { ok: false, error: (result.stderr || '').trim() };
    }
    const value = result.stdout.trim();
    return value
      ? { ok: true, value }
      : { ok: false, error: 'Secret Service 中没有该条目' };
  }

  return { ok: false, error: '当前平台没有可用的系统密钥环' };
}

/** Builds the CLI's on-disk token envelope from a raw access token. */
export function toTokenEnvelope(raw) {
  let accessToken = raw;
  let expiry = null;
  if (raw.startsWith('{')) {
    try {
      const parsed = JSON.parse(raw);
      const token = parsed?.token ?? parsed;
      if (typeof token?.access_token === 'string') {
        accessToken = token.access_token;
        expiry = typeof token.expiry === 'string' ? token.expiry : null;
      }
    } catch {
      /* fall through: treat the value as a bare token */
    }
  }
  if (!expiry) {
    // The JWT payload carries the real expiry.
    try {
      const payload = JSON.parse(Buffer.from(accessToken.split('.')[1], 'base64').toString('utf8'));
      if (typeof payload.exp === 'number') expiry = new Date(payload.exp * 1000).toISOString();
    } catch {
      /* expiry stays unknown */
    }
  }
  return {
    token: {
      access_token: accessToken,
      token_type: 'Bearer',
      ...(expiry ? { expiry } : {}),
    },
    auth_method: 'consumer',
  };
}

/** Writes the token envelope the Antigravity CLI expects. */
export async function writeCliToken(value) {
  const envelope = toTokenEnvelope(value);
  await fs.mkdir(path.dirname(CLI_TOKEN_FILE), { recursive: true });
  await fs.writeFile(CLI_TOKEN_FILE, `${JSON.stringify(envelope, null, 2)}\n`, {
    encoding: 'utf8',
    mode: 0o600,
  });
}

/** Reads the CLI token file and reports whether it is usable. */
export async function readCliTokenState() {
  try {
    const parsed = JSON.parse(await fs.readFile(CLI_TOKEN_FILE, 'utf8'));
    const expiry = parsed?.token?.expiry;
    const expired = expiry ? Date.parse(expiry) <= Date.now() : false;
    return expired
      ? { state: 'expired', expiry }
      : { state: 'valid', expiry: expiry ?? null };
  } catch {
    return { state: 'missing', expiry: null };
  }
}

/** Human-readable name of the platform's secret store. */
export function secretStoreLabel() {
  if (process.platform === 'darwin') return 'macOS 钥匙串';
  if (process.platform === 'linux') return 'Secret Service (secret-tool)';
  if (process.platform === 'win32') return 'Windows 凭据管理器';
  return '系统密钥环';
}

/** Platform-specific instructions for recovering the credential. */
export function credentialHint() {
  if (process.platform === 'darwin') {
    return (
      '请在你自己的终端里执行一次并点「始终允许」：\n' +
      `    security find-generic-password -s ${KEYCHAIN_SERVICE} -a ${KEYCHAIN_ACCOUNT} -w`
    );
  }
  return '请在本机执行一次：\n    agy acp --login';
}
