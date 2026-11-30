<#
.SYNOPSIS
  Installs agy-acp as a Windows service through WinSW (optional Tier 3).

.DESCRIPTION
  The default `agy-acp install` uses a per-user Scheduled Task, which needs no
  administrator rights. Use this script only when the console really must be
  supervised by the Service Control Manager (for example on a shared machine
  that runs before anyone logs in).

  Requires an already downloaded WinSW binary, passed as -WinSWPath.

.EXAMPLE
  .\install-service.ps1 -RepoRoot C:\src\agy_acp -ServiceAccount ".\agy" -ServicePassword (Read-Host -AsSecureString)
#>
[CmdletBinding()]
param(
  [Parameter(Mandatory = $true)][string]$RepoRoot,
  [string]$NodeBin = (Get-Command node.exe -ErrorAction Stop).Source,
  [string]$LogDir = (Join-Path $env:USERPROFILE '.agy-acp\logs'),
  [Parameter(Mandatory = $true)][string]$ServiceAccount,
  [string]$ServicePassword,
  [string]$WinSWPath = (Join-Path $PSScriptRoot 'winsw.exe')
)

$ErrorActionPreference = 'Stop'

# Running as LocalSystem would hand every tool the console spawns machine-wide
# privileges. Refuse it rather than silently accepting the default.
if ($ServiceAccount -match '(?i)LocalSystem|SYSTEM') {
  throw '拒绝以 LocalSystem / SYSTEM 运行：请为控制台指定一个专用账号。'
}

$identity = [Security.Principal.WindowsIdentity]::GetCurrent()
$principal = New-Object Security.Principal.WindowsPrincipal($identity)
if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
  throw '需要管理员权限：请以管理员身份打开 PowerShell 后重新执行。'
}

if (-not (Test-Path (Join-Path $RepoRoot 'packages\server\dist\index.js'))) {
  throw "找不到构建产物，请先在 $RepoRoot 执行 npm run build。"
}
if (-not (Test-Path $WinSWPath)) {
  throw "找不到 WinSW 二进制: $WinSWPath（从 https://github.com/winsw/winsw/releases 下载后重命名为 winsw.exe）。"
}

$installDir = Join-Path $env:ProgramData 'agy-acp'
New-Item -ItemType Directory -Force -Path $installDir, $LogDir | Out-Null
Copy-Item $WinSWPath (Join-Path $installDir 'agy-acp.exe') -Force
$exe = Join-Path $installDir 'agy-acp.exe'

$template = Get-Content (Join-Path $PSScriptRoot 'agy-acp.winsw.xml') -Raw
$xml = $template
$xml = $xml -replace 'YOUR_REPO_ROOT', [Security.SecurityElement]::Escape($RepoRoot)
$xml = $xml -replace 'YOUR_NODE_BIN', [Security.SecurityElement]::Escape($NodeBin)
$xml = $xml -replace 'YOUR_LOG_DIR', [Security.SecurityElement]::Escape($LogDir)
$xml = $xml -replace 'YOUR_SERVICE_ACCOUNT', [Security.SecurityElement]::Escape($ServiceAccount)
if ($ServicePassword) {
  $xml = $xml -replace 'YOUR_SERVICE_PASSWORD', [Security.SecurityElement]::Escape($ServicePassword)
} else {
  # A built-in account has no password; remove the element entirely.
  $xml = $xml -replace '(?s)\s*<password>YOUR_SERVICE_PASSWORD</password>', ''
}
$xml | Set-Content -Path (Join-Path $installDir 'agy-acp.xml') -Encoding UTF8

& $exe install
if ($LASTEXITCODE -ne 0) { throw "服务安装失败 (exit $LASTEXITCODE)。" }
& $exe start

Write-Host "服务已安装: agy-acp (账号: $ServiceAccount)" -ForegroundColor Green
Write-Host "日志目录: $LogDir"
Write-Host "卸载: & '$exe' stop; & '$exe' uninstall"
