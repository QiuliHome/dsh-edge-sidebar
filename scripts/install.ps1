#Requires -Version 5.1
<#
.SYNOPSIS
  One-click installer for DSH Edge Sidebar.
  - Copies files to %USERPROFILE%\.dsh-webextensions
  - Creates desktop shortcuts
  - Registers a scheduled task for the bridge service (auto-start at logon)
#>
param(
  [switch]$NoShortcut,
  [switch]$NoAutostart
)
$ErrorActionPreference = "Stop"
$src = $PSScriptRoot
$dest = Join-Path $env:USERPROFILE ".dsh-webextensions"

Write-Host "== DSH Edge Sidebar installer ==" -ForegroundColor Cyan

# 1. copy files
New-Item -ItemType Directory -Force -Path "$dest\extension","$dest\bridge" | Out-Null
Copy-Item "$src\extension\*" "$dest\extension\" -Recurse -Force
Copy-Item "$src\bridge\bridge.js","$src\bridge\BRIDGE.md" "$dest\bridge\" -Force
if (-not (Test-Path "$dest\bridge\bridge-token")) {
  # token 会在桥接服务首次启动时自动生成
  Write-Host "  files copied -> $dest"
} else {
  Copy-Item "$src\bridge\bridge-token" "$dest\bridge\" -Force -ErrorAction SilentlyContinue
  Write-Host "  files copied (token preserved) -> $dest"
}

# 2. find node
$node = Get-Command node -ErrorAction SilentlyContinue
if (-not $node) {
  $candidates = @(
    "$env:ProgramFiles\nodejs\node.exe",
    "${env:ProgramFiles(x86)}\nodejs\node.exe",
    "$env:LOCALAPPDATA\Programs\nodejs\node.exe"
  )
  $node = $candidates | Where-Object { Test-Path $_ } | Select-Object -First 1
  if ($node) { $node = (Get-Item $node).FullName }
} else { $node = $node.Source }
if (-not $node) {
  Write-Warning "Node.js not found. Install from https://nodejs.org then re-run, or start the bridge manually."
} else {
  Write-Host "  node: $node"
}

# 3. shortcuts
if (-not $NoShortcut) {
  $ws = New-Object -ComObject WScript.Shell
  $desktop = [Environment]::GetFolderPath("Desktop")
  $lnk = $ws.CreateShortcut("$desktop\DSH Webextensions.lnk")
  $lnk.TargetPath = "$dest\start-all.cmd"
  $lnk.WorkingDirectory = $dest
  $lnk.Description = "Start DSH browser bridge + Edge with extension"
  $lnk.Save()
  Write-Host "  desktop shortcut created"
}

# 4. scheduled task (bridge autostart)
if (-not $NoAutostart -and $node) {
  $startAll = @()
  $startAll += "@echo off"
  $startAll += "start ""DSH Browser Bridge"" /min ""$node"" ""$dest\bridge\bridge.js"""
  $startAll | Set-Content "$dest\start-bridge.cmd" -Encoding ASCII
  $startEdge = @()
  $startEdge += "@echo off"
  $startEdge += "start """" ""C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe"" --load-extension=""$dest\extension"" --disable-features=DisableLoadExtensionCommandLineSwitch %*"
  $startEdge | Set-Content "$dest\start-edge-with-dsh.cmd" -Encoding ASCII
  $startAllCmd = "@echo off`r`ncall ""$dest\start-bridge.cmd""`r`ntimeout /t 1 /nobreak >nul`r`ncall ""$dest\start-edge-with-dsh.cmd""`r`n"
  $startAllCmd | Set-Content "$dest\start-all.cmd" -Encoding ASCII

  try {
    $action = New-ScheduledTaskAction -Execute $node -Argument """$dest\bridge\bridge.js"""
    $trigger = New-ScheduledTaskTrigger -AtLogOn -User $env:USERNAME
    $settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit ([TimeSpan]::Zero) -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 1)
    $principal = New-ScheduledTaskPrincipal -UserId $env:USERNAME -LogonType Interactive
    Register-ScheduledTask -TaskName "DSH Browser Bridge" -Action $action -Trigger $trigger -Settings $settings -Principal $principal -Force | Out-Null
    Write-Host "  scheduled task registered (bridge auto-starts at logon)"
  } catch {
    Write-Warning "scheduled task registration failed: $($_.Exception.Message)"
  }
}

Write-Host ""
Write-Host "== done ==" -ForegroundColor Green
Write-Host "Next steps:"
Write-Host "  1. Edge -> edge://extensions -> Developer mode -> Load unpacked -> $dest\extension"
Write-Host "  2. Open the token URL printed by DSH once, or paste the secret in the extension settings"
Write-Host "  3. Click the DSH icon in the toolbar to open the side panel"
