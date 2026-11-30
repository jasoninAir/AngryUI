import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  CredentialKeeper,
  isCliTokenFileContent,
  parseCredential,
  readCliTokenFile,
  readOsCredential,
  readSecretServiceCredential,
  writeCliTokenFile,
} from '../src/auth/credential.js';

const JWT = [
  Buffer.from(JSON.stringify({ alg: 'RS256' })).toString('base64'),
  Buffer.from(JSON.stringify({ exp: 1893456000, sub: 'test' })).toString('base64'),
  'signature',
].join('.');

describe('parseCredential', () => {
  it('reads the CLI envelope', () => {
    const credential = parseCredential(
      JSON.stringify({ token: { access_token: 'ya29.abc', expiry: '2030-01-01T00:00:00.000Z' } }),
    );
    expect(credential.accessToken).toBe('ya29.abc');
    expect(credential.expiry).toBe(Date.parse('2030-01-01T00:00:00.000Z'));
  });

  it('reads a bare access token and derives the expiry from the JWT', () => {
    const credential = parseCredential(JWT);
    expect(credential.accessToken).toBe(JWT);
    expect(credential.expiry).toBe(1893456000 * 1000);
  });

  it('decodes the go-keyring-base64 wrapper', () => {
    const payload = Buffer.from(
      JSON.stringify({ token: { access_token: 'ya29.wrapped', expiry: '2030-01-01T00:00:00.000Z' } }),
    ).toString('base64');
    const credential = parseCredential(`go-keyring-base64:${payload}`);
    expect(credential.accessToken).toBe('ya29.wrapped');
    expect(credential.expiry).toBe(Date.parse('2030-01-01T00:00:00.000Z'));
  });

  it('rejects file content the CLI itself cannot read', () => {
    expect(isCliTokenFileContent('go-keyring-base64:abc')).toBe(false);
    expect(isCliTokenFileContent('not json')).toBe(false);
    expect(
      isCliTokenFileContent(JSON.stringify({ token: { access_token: 'go-keyring-base64:abc' } })),
    ).toBe(false);
    expect(isCliTokenFileContent(JSON.stringify({ token: { access_token: 'ya29.ok' } }))).toBe(true);
  });

  it('returns nothing for garbage', () => {
    expect(parseCredential('').accessToken).toBeNull();
    expect(parseCredential('{not json').accessToken).toBeNull();
  });
});

describe('CredentialKeeper', () => {
  let tmpDir: string;
  let tokenPath: string;

  beforeEach(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'agy-cred-'));
    tokenPath = path.join(tmpDir, 'antigravity-oauth-token');
  });

  afterEach(async () => {
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  it('restores the CLI token file from the keychain credential', async () => {
    const keeper = new CredentialKeeper({
      tokenPath,
      now: () => 1_000_000,
      readCredential: async () => ({ accessToken: 'ya29.fresh', expiry: 2_000_000 }),
    });
    expect(await keeper.syncIfNeeded()).toBe(true);

    const written = JSON.parse(await fs.readFile(tokenPath, 'utf8'));
    expect(written.token.access_token).toBe('ya29.fresh');
    expect(written.token.expiry).toBe(new Date(2_000_000).toISOString());
    expect(written.auth_method).toBe('consumer');

    const stat = await fs.stat(tokenPath);
    // NTFS has no POSIX permission bits.
    if (process.platform !== 'win32') {
      expect(stat.mode & 0o777).toBe(0o600);
    }
  });

  it('leaves a still-valid file untouched', async () => {
    await writeCliTokenFile({ accessToken: 'ya29.valid', expiry: 2_000_000 }, tokenPath);
    const before = await fs.stat(tokenPath);
    const keeper = new CredentialKeeper({
      tokenPath,
      now: () => 1_000_000,
      readCredential: async () => ({ accessToken: 'ya29.other', expiry: 3_000_000 }),
    });
    expect(await keeper.syncIfNeeded()).toBe(false);
    expect((await readCliTokenFile(tokenPath)).accessToken).toBe('ya29.valid');
    expect((await fs.stat(tokenPath)).mtimeMs).toBe(before.mtimeMs);
  });

  it('replaces an expired file', async () => {
    await writeCliTokenFile({ accessToken: 'ya29.stale', expiry: 500 }, tokenPath);
    const keeper = new CredentialKeeper({
      tokenPath,
      now: () => 1_000_000,
      readCredential: async () => ({ accessToken: 'ya29.fresh', expiry: 2_000_000 }),
    });
    expect(await keeper.syncIfNeeded()).toBe(true);
    expect((await readCliTokenFile(tokenPath)).accessToken).toBe('ya29.fresh');
  });

  it('replaces a file the CLI cannot read', async () => {
    await fs.writeFile(tokenPath, 'go-keyring-base64:abc', 'utf8');
    const keeper = new CredentialKeeper({
      tokenPath,
      now: () => 1_000_000,
      readCredential: async () => ({ accessToken: 'ya29.fresh', expiry: 2_000_000 }),
    });
    expect(await keeper.syncIfNeeded()).toBe(true);
    expect((await readCliTokenFile(tokenPath)).accessToken).toBe('ya29.fresh');
  });

  it('does nothing when the keychain credential is unavailable', async () => {
    const keeper = new CredentialKeeper({
      tokenPath,
      readCredential: async () => ({ accessToken: null, expiry: null }),
    });
    expect(await keeper.syncIfNeeded()).toBe(false);
    await expect(fs.stat(tokenPath)).rejects.toThrow();
  });
});

describe('readOsCredential', () => {
  it('returns nothing on a platform without a secret store', async () => {
    if (process.platform === 'darwin' || process.platform === 'linux') {
      // The dispatcher is expected to reach the platform store here.
      return;
    }
    await expect(readOsCredential('gemini', 'antigravity')).resolves.toEqual({
      accessToken: null,
      expiry: null,
    });
  });

  it('never throws when the secret store is unavailable', async () => {
    // A service without secret-tool, or without a D-Bus session, simply has
    // no credential to offer.
    await expect(readSecretServiceCredential('agy-acp-missing', 'agy-acp-missing')).resolves.toEqual({
      accessToken: null,
      expiry: null,
    });
  });
});
