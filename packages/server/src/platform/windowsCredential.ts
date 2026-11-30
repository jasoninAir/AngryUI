import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

/**
 * Reading a secret from the Windows Credential Manager.
 *
 * There is no `security`-style command to print a stored secret, so the
 * Win32 API is called through PowerShell. The script is passed as
 * `-EncodedCommand`, which keeps it out of the process command line and away
 * from any quoting rules, and the secret itself is only ever written to
 * stdout as base64 — never to the command line, never to a log.
 *
 * `Add-Type` compiles the C# shim at run time, so an AppLocker or
 * Constrained Language policy that blocks it simply yields "no credential",
 * and the caller falls back to the CLI's own token file.
 */

export const PS_SCRIPT = String.raw`
$ErrorActionPreference = 'Stop'
$target = $env:AGY_ACP_CRED_TARGET
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using System.Text;

public static class AgyCredReader {
  // The field order is the one in wincred.h. Getting it wrong still lets
  // CredRead succeed, but CredentialBlobSize then reads as zero.
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  struct CREDENTIAL {
    public int Flags;
    public int Type;
    [MarshalAs(UnmanagedType.LPWStr)] public string TargetName;
    [MarshalAs(UnmanagedType.LPWStr)] public string Comment;
    public System.Runtime.InteropServices.ComTypes.FILETIME LastWritten;
    public int CredentialBlobSize;
    public IntPtr CredentialBlob;
    public int Persist;
    public int AttributeCount;
    public IntPtr Attributes;
    [MarshalAs(UnmanagedType.LPWStr)] public string TargetAlias;
    [MarshalAs(UnmanagedType.LPWStr)] public string UserName;
  }

  [DllImport("advapi32.dll", EntryPoint = "CredReadW", CharSet = CharSet.Unicode, SetLastError = true)]
  static extern bool CredRead(string target, int type, int reserved, out IntPtr credential);

  [DllImport("advapi32.dll", EntryPoint = "CredFree")]
  static extern void CredFree(IntPtr credential);

  public static string Read(string target) {
    IntPtr ptr;
    if (!CredRead(target, 1, 0, out ptr)) return null;
    try {
      var cred = (CREDENTIAL)Marshal.PtrToStructure(ptr, typeof(CREDENTIAL));
      if (cred.CredentialBlob == IntPtr.Zero || cred.CredentialBlobSize == 0) return "";
      var bytes = new byte[cred.CredentialBlobSize];
      Marshal.Copy(cred.CredentialBlob, bytes, 0, bytes.Length);
      return Convert.ToBase64String(bytes);
    } finally {
      CredFree(ptr);
    }
  }
}
'@
$value = [AgyCredReader]::Read($target)
if ($null -eq $value) { exit 1 }
[Console]::Out.Write($value)
`;


/**
 * Decodes the blob a credential entry holds.
 *
 * The Go keyring used by the CLI stores UTF-8, while a credential created by
 * `cmdkey` is UTF-16LE, so both are tried. A UTF-8 decode that produces NUL
 * characters means the bytes were UTF-16LE all along.
 */
export function decodeCredentialBlob(bytes: Buffer): string {
  const asUtf8 = bytes.toString('utf8');
  const text = asUtf8.includes('\u0000') ? bytes.toString('utf16le') : asUtf8;
  return text.replace(/\u0000+$/, '').trim();
}

/** Reads a generic credential, or `null` when there is none. */
export async function readWindowsCredential(target: string): Promise<string | null> {
  if (process.platform !== 'win32') return null;
  const encoded = Buffer.from(PS_SCRIPT, 'utf16le').toString('base64');
  try {
    const { stdout } = await execFileAsync(
      'powershell',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded],
      {
        timeout: 15_000,
        encoding: 'utf8',
        windowsHide: true,
        env: { ...process.env, AGY_ACP_CRED_TARGET: target },
      },
    );
    const value = stdout.trim();
    if (!value) return null;
    return decodeCredentialBlob(Buffer.from(value, 'base64'));
  } catch {
    // No such credential, no PowerShell, or a policy that forbids Add-Type.
    return null;
  }
}