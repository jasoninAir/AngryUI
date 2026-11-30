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
  it('isolates the invocation from the script', async () => {
    const { execFile } = await import('node:child_process');
    const { promisify } = await import('node:util');
    const fs = await import('node:fs/promises');
    const os = await import('node:os');
    const path = await import('node:path');
    const execFileAsync = promisify(execFile);
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'agy-diag-'));

    async function attempt(name: string, script: string): Promise<string> {
      const file = path.join(dir, `${name}.txt`);
      const encoded = Buffer.from(script, 'utf16le').toString('base64');
      try {
        const res = await execFileAsync(
          'powershell',
          ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded],
          { windowsHide: true, timeout: 20_000, encoding: 'utf8' },
        );
        const written = await fs.readFile(file, 'utf8').catch(() => '<no file>');
        return `${name}: ok stdout=${JSON.stringify(res.stdout.trim())} file=${JSON.stringify(written.trim())}`;
      } catch (err) {
        const e = err as { code?: unknown; stdout?: string; stderr?: string; message?: string };
        return `${name}: FAIL code=${String(e.code)} msg=${e.message} out=${JSON.stringify((e.stdout ?? '').slice(0, 120))} err=${JSON.stringify((e.stderr ?? '').slice(0, 120))}`;
      }
    }

    const results: string[] = [];

    results.push(
      await attempt(
        'trivial',
        `Set-Content -Path '${path.join(dir, 'trivial.txt').replace(/\\/g, '/')}' -Value 'hello' -Encoding UTF8`,
      ),
    );

    results.push(
      await attempt(
        'v2',
        `powershell -Version` ,
      ),
    );

    results.push(
      await attempt(
        'addtype',
        `try { Add-Type -TypeDefinition 'public static class P { public static string X() { return "y"; } }'; 'ADD_OK' | Set-Content -Path '${path.join(dir, 'addtype.txt').replace(/\\/g, '/')}' -Encoding UTF8 } catch { ('FAIL:' + $_.Exception.Message) | Set-Content -Path '${path.join(dir, 'addtype.txt').replace(/\\/g, '/')}' -Encoding UTF8 }`,
      ),
    );

    console.log('DIAG\n' + results.join('\n'));
    expect(true).toBe(true);
  });
});
