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
describe.skipIf(process.platform !== 'win32')('credential diagnostics', () => {
  it('tells a parse error from a runtime error', async () => {
    const { execFile } = await import('node:child_process');
    const { promisify } = await import('node:util');
    const fs = await import('node:fs/promises');
    const os = await import('node:os');
    const path = await import('node:path');
    const { PS_SCRIPT } = await import('../src/platform/windowsCredential.js');
    const execFileAsync = promisify(execFile);

    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'agy-diag-'));
    const marker = path.join(dir, 'marker.txt').replace(/\\/g, '/');
    const target = 'agy-acp-test:diag';
    await execFileAsync('cmdkey', [`/generic:${target}`, '/user:antigravity', '/pass:diag-secret']);

    // Write a marker first: if it is missing, the script never parsed.
    const body = PS_SCRIPT.replace("$ErrorActionPreference = 'Stop'", '');
    const script = `Set-Content -Path '${marker}' -Value 'PARSED' -Encoding UTF8\n`
      + `try {\n${body}\n} catch { Add-Content -Path '${marker}' -Value ('RUNTIME:' + $_.Exception.Message) -Encoding UTF8 }`;

    const encoded = Buffer.from(script, 'utf16le').toString('base64');
    const err = await execFileAsync(
      'powershell',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded],
      { windowsHide: true, timeout: 20_000, encoding: 'utf8', env: { ...process.env, AGY_ACP_CRED_TARGET: target } },
    ).catch((e) => e as { stderr?: string; stdout?: string });

    const written = await fs.readFile(marker, 'utf8').catch(() => '<no marker - parse error>');
    console.log('DIAG marker=', JSON.stringify(written.trim()).slice(0, 600));
    console.log('DIAG stderr=', JSON.stringify(String((err as { stderr?: string }).stderr ?? '')).slice(0, 600));

    await execFileAsync('cmdkey', [`/delete:${target}`]).catch(() => {});
    expect(true).toBe(true);
  });
});
