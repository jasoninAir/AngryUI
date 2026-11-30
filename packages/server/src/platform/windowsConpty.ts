import { execFileSync, spawn } from 'node:child_process';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';

/**
 * Running the Antigravity CLI under a Windows pseudo-terminal.
 *
 * The quota probe needs a real TTY: the CLI's `statusLine` hook is only fed
 * when it believes it is attached to a terminal. On POSIX that is a kernel
 * PTY; on Windows it is ConPTY, which has no scripting-friendly API and has
 * to be reached through `kernel32.dll`.
 *
 * The whole probe therefore lives in one self-contained PowerShell script: a
 * C# shim compiled with `Add-Type` creates the pseudoconsole, starts the CLI
 * attached to it, drains its output, and kills the whole process tree through
 * a Job Object. When `Add-Type` is unavailable — a Constrained Language or
 * AppLocker policy — the script fails and the caller falls back to the passive
 * payload, which is the Tier 2 behaviour the plan asks for.
 */

/** Windows 10 1809 / Server 2019 introduced ConPTY. */
export const CONPTY_MIN_BUILD = 17763;

/** The probe talks to the CLI through a 120x30 terminal, like the POSIX one. */
export const CONPTY_COLUMNS = 120;
export const CONPTY_ROWS = 30;

/** The build number out of a Windows release string, e.g. `10.0.22631.4890`. */
export function windowsBuildNumber(release: string = os.release()): number {
  const build = Number(String(release).split('.')[2]);
  return Number.isInteger(build) && build > 0 ? build : 0;
}

/** Whether this Windows build can create a pseudoconsole at all. */
export function supportsConpty(build: number = windowsBuildNumber()): boolean {
  return build >= CONPTY_MIN_BUILD;
}

/**
 * The script the CLI runs for its `statusLine` hook.
 *
 * The output path is baked in, so the command line stays a single token and
 * does not depend on how the CLI splits it.
 */
export function buildCaptureScript(capturePath: string): string {
  return [
    '// Captures the Antigravity statusLine frame that carries the real quota',
    '// buckets. The payload arrives on stdin; only a frame with a non-empty',
    '// "quota" object is written out.',
    "const fs = require('node:fs');",
    "const path = require('node:path');",
    '',
    `const output = ${JSON.stringify(capturePath)};`,
    'let raw = "";',
    '',
    'function flush() {',
    '  if (!output || !raw.includes(\'"quota"\')) return;',
    '  let parsed;',
    '  try {',
    '    parsed = JSON.parse(raw);',
    '  } catch {',
    '    // A partial frame: wait for the rest.',
    '    return;',
    '  }',
    '  if (!parsed || typeof parsed !== "object" || !parsed.quota) return;',
    '  try {',
    '    fs.mkdirSync(path.dirname(output), { recursive: true });',
    '    const tmp = `${output}.${process.pid}.tmp`;',
    '    fs.writeFileSync(tmp, `${JSON.stringify(parsed)}\\n`);',
    '    fs.renameSync(tmp, output);',
    '  } catch {',
    '    // The probe gives up quietly; the payload simply stays missing.',
    '  }',
    '}',
    '',
    "process.stdin.setEncoding('utf8');",
    "process.stdin.on('data', (chunk) => {",
    '  raw += chunk;',
    '  flush();',
    '});',
    "process.stdin.on('end', flush);",
    "process.stdin.on('error', () => process.exit(0));",
    '',
  ].join('\n');
}

/**
 * The 8.3 name of a file, when the volume has short names.
 *
 * A short path has no spaces, which is what a `statusLine` command needs to
 * stay a single token. The path is returned unchanged when there is no short
 * name or the file does not exist.
 */
export function shortPath(filePath: string): string {
  if (process.platform !== 'win32') return filePath;
  try {
    const out = execFileSync(
      process.env.ComSpec || 'cmd.exe',
      ['/d', '/s', '/c', `for %I in ("${filePath}") do @echo %~sI`],
      { encoding: 'utf8', windowsHide: true, timeout: 5000 },
    );
    const trimmed = out.trim();
    return trimmed && !/\s/.test(trimmed) ? trimmed : filePath;
  } catch {
    return filePath;
  }
}

/**
 * The probe runner.
 *
 * The C# shim is compiled by `Add-Type` at run time, so it has to stay
 * compatible with the C# 5 compiler that PowerShell 5.1 ships: no string
 * interpolation, no `out` variable declarations and no expression-bodied
 * members.
 */
export const PS_CONPTY_SCRIPT = String.raw`
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'

Add-Type -TypeDefinition @'
using System;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;

public static class AgyConptyProbe
{
    const uint EXTENDED_STARTUPINFO_PRESENT = 0x00080000;
    const int PROC_THREAD_ATTRIBUTE_PSEUDOCONSOLE = 0x00020016;
    const uint JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE = 0x00002000;
    const int JobObjectExtendedLimitInformation = 9;
    const int WAIT_OBJECT_0 = 0;

    [StructLayout(LayoutKind.Sequential)]
    public struct COORD { public short X; public short Y; }

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    public struct STARTUPINFO
    {
        public int cb;
        public string lpReserved;
        public string lpDesktop;
        public string lpTitle;
        public int dwX, dwY, dwXSize, dwYSize, dwXCountChars, dwYCountChars;
        public int dwFillAttribute, dwFlags;
        public short wShowWindow, cbReserved2;
        public IntPtr lpReserved2;
        public IntPtr hStdInput, hStdOutput, hStdError;
    }

    [StructLayout(LayoutKind.Sequential)]
    public struct STARTUPINFOEX
    {
        public STARTUPINFO StartupInfo;
        public IntPtr lpAttributeList;
    }

    [StructLayout(LayoutKind.Sequential)]
    public struct PROCESS_INFORMATION
    {
        public IntPtr hProcess, hThread;
        public int dwProcessId, dwThreadId;
    }

    [StructLayout(LayoutKind.Sequential)]
    public struct IO_COUNTERS
    {
        public ulong ReadOperationCount, WriteOperationCount, OtherOperationCount;
        public ulong ReadTransferCount, WriteTransferCount, OtherTransferCount;
    }

    [StructLayout(LayoutKind.Sequential)]
    public struct JOBOBJECT_BASIC_LIMIT_INFORMATION
    {
        public long PerProcessUserTimeLimit, PerJobUserTimeLimit;
        public uint LimitFlags;
        public UIntPtr MinimumWorkingSetSize, MaximumWorkingSetSize;
        public uint ActiveProcessLimit;
        public UIntPtr Affinity;
        public uint PriorityClass, SchedulingClass;
    }

    [StructLayout(LayoutKind.Sequential)]
    public struct JOBOBJECT_EXTENDED_LIMIT_INFORMATION
    {
        public JOBOBJECT_BASIC_LIMIT_INFORMATION BasicLimitInformation;
        public IO_COUNTERS IoInfo;
        public UIntPtr ProcessMemoryLimit, JobMemoryLimit, PeakProcessMemoryUsed, PeakJobMemoryUsed;
    }

    [DllImport("kernel32.dll", SetLastError = true)]
    static extern bool CreatePipe(out IntPtr hReadPipe, out IntPtr hWritePipe, IntPtr lpPipeAttributes, int nSize);

    [DllImport("kernel32.dll", SetLastError = true)]
    static extern bool CloseHandle(IntPtr hObject);

    // CreatePseudoConsole returns an HRESULT, not a BOOL: S_OK is zero, so a
    // BOOL signature would read a success as a failure.
    [DllImport("kernel32.dll", SetLastError = true)]
    static extern int CreatePseudoConsole(COORD size, IntPtr hInput, IntPtr hOutput, uint dwFlags, out IntPtr phPC);

    [DllImport("kernel32.dll", SetLastError = true)]
    static extern bool ClosePseudoConsole(IntPtr hPC);

    [DllImport("kernel32.dll", SetLastError = true)]
    static extern bool InitializeProcThreadAttributeList(IntPtr lpAttributeList, int dwAttributeCount, int dwFlags, ref IntPtr lpSize);

    [DllImport("kernel32.dll", SetLastError = true)]
    static extern bool UpdateProcThreadAttribute(IntPtr lpAttributeList, uint dwFlags, IntPtr attribute, IntPtr lpValue, IntPtr cbSize, IntPtr lpPreviousValue, IntPtr lpReturnSize);

    [DllImport("kernel32.dll", SetLastError = true)]
    static extern bool DeleteProcThreadAttributeList(IntPtr lpAttributeList);

    [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    static extern bool CreateProcess(string lpApplicationName, StringBuilder lpCommandLine, IntPtr lpProcessAttributes, IntPtr lpThreadAttributes, bool bInheritHandles, uint dwCreationFlags, IntPtr lpEnvironment, string lpCurrentDirectory, ref STARTUPINFOEX lpStartupInfo, out PROCESS_INFORMATION lpProcessInformation);

    [DllImport("kernel32.dll", SetLastError = true)]
    static extern bool PeekNamedPipe(IntPtr hNamedPipe, IntPtr lpBuffer, uint nBufferSize, IntPtr lpBytesRead, out uint lpTotalBytesAvail, IntPtr lpBytesLeftThisMessage);

    [DllImport("kernel32.dll", SetLastError = true)]
    static extern bool ReadFile(IntPtr hFile, byte[] lpBuffer, uint nNumberOfBytesToRead, out uint lpNumberOfBytesRead, IntPtr lpOverlapped);

    [DllImport("kernel32.dll", SetLastError = true)]
    static extern IntPtr CreateJobObject(IntPtr lpJobAttributes, string lpName);

    [DllImport("kernel32.dll", SetLastError = true)]
    static extern bool SetInformationJobObject(IntPtr hJob, int JobObjectInformationClass, IntPtr lpJobObjectInformation, uint cbJobObjectInformationLength);

    [DllImport("kernel32.dll", SetLastError = true)]
    static extern bool AssignProcessToJobObject(IntPtr hJob, IntPtr hProcess);

    [DllImport("kernel32.dll", SetLastError = true)]
    static extern bool TerminateProcess(IntPtr hProcess, uint uExitCode);

    [DllImport("kernel32.dll", SetLastError = true)]
    static extern uint WaitForSingleObject(IntPtr hHandle, uint dwMilliseconds);

    [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode, EntryPoint = "GetShortPathNameW")]
    static extern uint GetShortPathName(string lpszLongPath, StringBuilder lpszShortPath, uint cchBuffer);

    /**
     * The 8.3 name of a path, or the path itself when the volume has no short
     * names. A short path has no spaces, which is what the statusLine
     * command needs to stay a single token.
     */
    public static string ShortPath(string path)
    {
        StringBuilder buffer = new StringBuilder(1024);
        uint length = GetShortPathName(path, buffer, (uint)buffer.Capacity);
        if (length == 0) return path;
        return buffer.ToString();
    }

    /**
     * Runs the command under a pseudoconsole and returns 0 once the capture
     * file holds something, 1 when the command exited without producing it and
     * 2 on a setup failure.
     */
    public static int Run(string commandLine, string workingDirectory, string capturePath, int timeoutMs)
    {
        IntPtr hPC = IntPtr.Zero;
        IntPtr hInputRead = IntPtr.Zero;
        IntPtr hInputWrite = IntPtr.Zero;
        IntPtr hOutputRead = IntPtr.Zero;
        IntPtr hOutputWrite = IntPtr.Zero;
        IntPtr attributeList = IntPtr.Zero;
        IntPtr job = IntPtr.Zero;
        PROCESS_INFORMATION pi = new PROCESS_INFORMATION();
        bool started = false;

        try
        {
            if (!CreatePipe(out hInputRead, out hInputWrite, IntPtr.Zero, 0)) return 10;
            if (!CreatePipe(out hOutputRead, out hOutputWrite, IntPtr.Zero, 0)) return 11;

            COORD size = new COORD();
            size.X = 120;
            size.Y = 30;
            if (CreatePseudoConsole(size, hInputRead, hOutputWrite, 0, out hPC) < 0) return 12;

            // The console host owns these ends now.
            CloseHandle(hInputRead); hInputRead = IntPtr.Zero;
            CloseHandle(hOutputWrite); hOutputWrite = IntPtr.Zero;

            IntPtr attributeSize = IntPtr.Zero;
            InitializeProcThreadAttributeList(IntPtr.Zero, 1, 0, ref attributeSize);
            if (attributeSize == IntPtr.Zero) return 13;
            attributeList = Marshal.AllocHGlobal((int)attributeSize);
            if (!InitializeProcThreadAttributeList(attributeList, 1, 0, ref attributeSize)) return 13;
            // The attribute value is the pseudoconsole handle, so its size has
            // to be passed along with it.
            if (!UpdateProcThreadAttribute(attributeList, 0, (IntPtr)PROC_THREAD_ATTRIBUTE_PSEUDOCONSOLE, hPC, (IntPtr)IntPtr.Size, IntPtr.Zero, IntPtr.Zero)) return 14;

            STARTUPINFOEX startup = new STARTUPINFOEX();
            startup.StartupInfo.cb = Marshal.SizeOf(typeof(STARTUPINFOEX));
            startup.lpAttributeList = attributeList;

            StringBuilder command = new StringBuilder(commandLine);
            if (!CreateProcess(null, command, IntPtr.Zero, IntPtr.Zero, false, EXTENDED_STARTUPINFO_PRESENT, IntPtr.Zero, workingDirectory, ref startup, out pi))
                return 15;
            started = true;

            // A job with KILL_ON_JOB_CLOSE takes the CLI and every process it
            // spawned with it when the handle is closed.
            job = CreateJobObject(IntPtr.Zero, null);
            if (job != IntPtr.Zero)
            {
                int limitsSize = Marshal.SizeOf(typeof(JOBOBJECT_EXTENDED_LIMIT_INFORMATION));
                IntPtr limits = Marshal.AllocHGlobal(limitsSize);
                JOBOBJECT_EXTENDED_LIMIT_INFORMATION info = new JOBOBJECT_EXTENDED_LIMIT_INFORMATION();
                info.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
                Marshal.StructureToPtr(info, limits, false);
                SetInformationJobObject(job, JobObjectExtendedLimitInformation, limits, (uint)limitsSize);
                Marshal.FreeHGlobal(limits);
                AssignProcessToJobObject(job, pi.hProcess);
            }

            byte[] buffer = new byte[8192];
            DateTime deadline = DateTime.UtcNow.AddMilliseconds(timeoutMs);
            while (DateTime.UtcNow < deadline)
            {
                // Drain the terminal so the CLI never blocks on a full pipe.
                uint available;
                while (PeekNamedPipe(hOutputRead, IntPtr.Zero, 0, IntPtr.Zero, out available, IntPtr.Zero) && available > 0)
                {
                    uint toRead = available > (uint)buffer.Length ? (uint)buffer.Length : available;
                    uint read;
                    if (!ReadFile(hOutputRead, buffer, toRead, out read, IntPtr.Zero) || read == 0) break;
                }

                if (File.Exists(capturePath) && new FileInfo(capturePath).Length > 0) return 0;
                if (WaitForSingleObject(pi.hProcess, 0) == WAIT_OBJECT_0) return 1;
                Thread.Sleep(100);
            }
            return 1;
        }
        finally
        {
            if (job != IntPtr.Zero) CloseHandle(job);
            if (started && pi.hProcess != IntPtr.Zero) TerminateProcess(pi.hProcess, 1);
            if (pi.hThread != IntPtr.Zero) CloseHandle(pi.hThread);
            if (pi.hProcess != IntPtr.Zero) CloseHandle(pi.hProcess);
            if (attributeList != IntPtr.Zero)
            {
                DeleteProcThreadAttributeList(attributeList);
                Marshal.FreeHGlobal(attributeList);
            }
            if (hPC != IntPtr.Zero) ClosePseudoConsole(hPC);
            if (hInputWrite != IntPtr.Zero) CloseHandle(hInputWrite);
            if (hOutputRead != IntPtr.Zero) CloseHandle(hOutputRead);
            if (hInputRead != IntPtr.Zero) CloseHandle(hInputRead);
            if (hOutputWrite != IntPtr.Zero) CloseHandle(hOutputWrite);
        }
    }
}
'@

$commandLine = $env:AGY_ACP_PROBE_CMDLINE
$capturePath = $env:AGY_ACP_PROBE_CAPTURE
$settingsPath = $env:AGY_ACP_PROBE_SETTINGS
$nodePath = $env:AGY_ACP_PROBE_NODE
$workingDirectory = $env:AGY_ACP_PROBE_CWD
$timeoutMs = 0
if ($env:AGY_ACP_PROBE_TIMEOUT_MS) { $timeoutMs = [int]$env:AGY_ACP_PROBE_TIMEOUT_MS }

if (-not $commandLine -or -not $capturePath -or -not $settingsPath) { exit 2 }
if (-not $workingDirectory) { $workingDirectory = Split-Path -Parent $settingsPath }

try {
  # The statusLine command has to survive however the CLI splits it, so it is
  # a single token: a batch file that calls the Node capture script. The batch
  # file lives in the probe directory and is addressed by its 8.3 name, which
  # has no spaces even when the temporary directory does.
  $probeDir = Split-Path -Parent $settingsPath
  $captureScript = Join-Path $probeDir 'capture-statusline.cjs'
  $batchPath = Join-Path $probeDir 'capture-statusline.cmd'
  $crlf = [string][char]13 + [string][char]10
  $batch = '@echo off' + $crlf + '"' + $nodePath + '" "' + $captureScript + '"' + $crlf
  [IO.File]::WriteAllText($batchPath, $batch, (New-Object System.Text.ASCIIEncoding))

  $shortBatch = [AgyConptyProbe]::ShortPath($batchPath)
  if ($shortBatch -match '\s') { $shortBatch = '"' + $batchPath + '"' }

  $settings = @{
    statusLine = @{
      type = 'command'
      command = $shortBatch
      enabled = $true
      stack_with_default = $true
    }
  } | ConvertTo-Json -Depth 5
  [IO.File]::WriteAllText($settingsPath, $settings, (New-Object System.Text.UTF8Encoding($false)))

  $code = [AgyConptyProbe]::Run($commandLine, $workingDirectory, $capturePath, $timeoutMs)
  [Console]::Out.WriteLine('agy-conpty-probe: exit=' + $code)
  exit $code
}
catch {
  [Console]::Out.WriteLine('agy-conpty-probe: ' + $_.Exception.Message)
  exit 3
}
`;

export interface ConptyProbeParams {
  /** The full command line to run under the pseudoconsole. */
  commandLine: string;
  /** Where the CLI's `statusLine` hook writes its payload. */
  capturePath: string;
  /** Where the ephemeral `--settings` file is written. */
  settingsPath: string;
  /** The Node binary that runs the capture script. */
  nodePath: string;
  /** Working directory for the CLI process. */
  cwd: string;
  timeoutMs: number;
  /**
   * Where the PowerShell script is written for this run.
   *
   * The script is a file rather than an `-EncodedCommand` argument: it carries
   * a C# shim, and base64 of that does not fit on a Windows command line.
   */
  scriptPath: string;
  /** Environment for the PowerShell host and the CLI it starts. */
  env?: NodeJS.ProcessEnv;
}

export interface ConptyProbeResult {
  /** Whether the capture file holds a payload. */
  captured: boolean;
  /** The probe's exit code, or null when PowerShell itself failed. */
  exitCode: number | null;
  /** Why the probe could not run, when it could not. */
  error?: string;
}

/**
 * Runs the probe and reports whether the CLI produced a payload.
 *
 * A failure here is never fatal: the caller keeps the last known payload and
 * the quota panel falls back to the next source.
 */
export async function runConptyProbe(params: ConptyProbeParams): Promise<ConptyProbeResult> {
  const env = {
    ...(params.env ?? process.env),
    AGY_ACP_PROBE_CMDLINE: params.commandLine,
    AGY_ACP_PROBE_CAPTURE: params.capturePath,
    AGY_ACP_PROBE_SETTINGS: params.settingsPath,
    AGY_ACP_PROBE_NODE: params.nodePath,
    AGY_ACP_PROBE_CWD: params.cwd,
    AGY_ACP_PROBE_TIMEOUT_MS: String(params.timeoutMs),
  };

  // PowerShell 5.1 reads a script file as UTF-8 only when it carries a byte
  // order mark; without one it falls back to the ANSI code page.
  await fs.writeFile(params.scriptPath, `\ufeff${PS_CONPTY_SCRIPT}`, 'utf8');

  return new Promise((resolve) => {
    const child = spawn(
      'powershell',
      [
        '-NoProfile',
        '-NonInteractive',
        '-ExecutionPolicy',
        'Bypass',
        '-File',
        params.scriptPath,
      ],
      {
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
        env,
      },
    );

    let stderr = '';
    let stdout = '';
    child.stdout?.on('data', (chunk: Buffer) => {
      stdout += chunk.toString('utf8');
    });
    child.stderr?.on('data', (chunk: Buffer) => {
      stderr += chunk.toString('utf8');
    });

    child.once('error', (err) => {
      void fs.rm(params.scriptPath, { force: true });
      resolve({ captured: false, exitCode: null, error: err.message });
    });

    child.once('close', (code) => {
      void fs.rm(params.scriptPath, { force: true });
      const captured = code === 0;
      // The script reports its own exit code on stdout; the stderr of a
      // PowerShell host is mostly progress noise.
      const report = stdout
        .split('\n')
        .map((line) => line.trim())
        .filter((line) => line.startsWith('agy-conpty-probe:'))
        .pop();
      const fallback = stderr.trim().split('\n').slice(-1)[0];
      resolve({
        captured,
        exitCode: code,
        error: captured ? undefined : report ?? fallback ?? 'probe failed',
      });
    });
  });
}
