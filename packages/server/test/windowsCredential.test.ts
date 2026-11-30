import { describe, expect, it } from 'vitest';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { decodeCredentialBlob, readWindowsCredential } from '../src/platform/windowsCredential.js';

const execFileAsync = promisify(execFile);

describe('decodeCredentialBlob', () => {
  it('decodes the UTF-8 blob the Go keyring writes', () => {
    const blob = Buffer.from('ya29.token-value', 'utf8');
    expect(decodeCredentialBlob(blob)).toBe('ya29.token-value');
  });

  it('decodes the UTF-16LE blob cmdkey writes', () => {
    const blob = Buffer.from('ya29.token-value\u0000', 'utf16le');
    expect(decodeCredentialBlob(blob)).toBe('ya29.token-value');
  });

  it('keeps a go-keyring-base64 wrapper intact', () => {
    const blob = Buffer.from('go-keyring-base64:QUJD', 'utf8');
    expect(decodeCredentialBlob(blob)).toBe('go-keyring-base64:QUJD');
  });

  it('returns an empty string for an empty blob', () => {
    expect(decodeCredentialBlob(Buffer.alloc(0))).toBe('');
  });
});

/**
 * The real path can only be exercised on Windows: it needs the Win32
 * Credential Manager and PowerShell. `cmdkey` is the built-in way to write an
 * entry, so the test writes one, reads it back through the same API the app
 * uses, and removes it again.
 */
describe.skipIf(process.platform !== 'win32')('Windows Credential Manager', () => {
  const target = 'agy-acp-test:antigravity';
  const secret = 'ya29.test-credential-value';

  it('reads back a credential written with cmdkey', async () => {
    await execFileAsync('cmdkey', [`/generic:${target}`, '/user:antigravity', `/pass:${secret}`]);
    try {
      expect(await readWindowsCredential(target)).toBe(secret);
    } finally {
      await execFileAsync('cmdkey', [`/delete:${target}`]).catch(() => {});
    }
  });

  it('returns null for a credential that does not exist', async () => {
    expect(await readWindowsCredential('agy-acp-test:definitely-missing')).toBeNull();
  });
});
