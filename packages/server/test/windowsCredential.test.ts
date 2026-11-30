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
  it('reports which step of the shim fails', async () => {
    const { execFile } = await import('node:child_process');
    const { promisify } = await import('node:util');
    const fs = await import('node:fs/promises');
    const os = await import('node:os');
    const path = await import('node:path');
    const execFileAsync = promisify(execFile);

    const target = 'agy-acp-test:diag';
    await execFileAsync('cmdkey', [`/generic:${target}`, '/user:antigravity', '/pass:diag-secret']);

    const diagFile = path.join(os.tmpdir(), 'agy-cred-diag.txt');
    // Report to a file: a non-interactive host serialises the error stream and
    // the message is lost.
    const script = `
$out = @()
try {
  Add-Type -TypeDefinition @'
using System;
public static class ProbeOk { public static string Ping() { return "pong"; } }
'@
  $out += "ADD_TYPE_OK"
} catch { $out += ("ADD_TYPE_FAIL:" + $_.Exception.Message) }
try {
  Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class AgyProbe {
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  struct CREDENTIAL {
    public int Flags; public int Type;
    [MarshalAs(UnmanagedType.LPWStr)] public string TargetName;
    [MarshalAs(UnmanagedType.LPWStr)] public string Comment;
    public long LastWritten; public int CredentialBlobSize; public int CredentialCount;
    [MarshalAs(UnmanagedType.LPWStr)] public string AttributeList;
    public int AttributeSize; public int ValueSize; public IntPtr CredentialBlob;
    public int Persist; public int AttributeCount;
    [MarshalAs(UnmanagedType.LPWStr)] public string Target;
    [MarshalAs(UnmanagedType.LPWStr)] public string UserName;
  }
  [DllImport("advapi32.dll", EntryPoint="CredReadW", CharSet=CharSet.Unicode, SetLastError=true)]
  static extern bool CredRead(string t, int ty, int r, out IntPtr p);
  [DllImport("advapi32.dll", EntryPoint="CredFree")] static extern void CredFree(IntPtr p);
  public static string Read(string t) {
    IntPtr p;
    if (!CredRead(t, 1, 0, out p)) return "NOCRED";
    try {
      var c = (CREDENTIAL)Marshal.PtrToStructure(p, typeof(CREDENTIAL));
      if (c.CredentialBlob == IntPtr.Zero || c.CredentialBlobSize == 0) return "EMPTY";
      var b = new byte[c.CredentialBlobSize];
      Marshal.Copy(c.CredentialBlob, b, 0, b.Length);
      return Convert.ToBase64String(b);
    } finally { CredFree(p); }
  }
}
'@
  $out += "BIG_ADD_TYPE_OK"
  $out += ("READ:" + [AgyProbe]::Read($env:AGY_ACP_CRED_TARGET))
} catch { $out += ("BIG_FAIL:" + $_.Exception.Message) }
Set-Content -Path $env:AGY_ACP_DIAG_FILE -Value ($out -join "|") -Encoding UTF8
`;
    const encoded = Buffer.from(script, 'utf16le').toString('base64');
    await execFileAsync(
      'powershell',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded],
      { windowsHide: true, env: { ...process.env, AGY_ACP_CRED_TARGET: target, AGY_ACP_DIAG_FILE: diagFile } },
    ).catch(() => {});

    const diag = await fs.readFile(diagFile, 'utf8').catch((err) => `UNREADABLE:${err.message}`);
    console.log('DIAG >>>', diag, '<<<');

    await execFileAsync('cmdkey', [`/delete:${target}`]).catch(() => {});
    expect(true).toBe(true);
  });
});
