#Requires -Version 5.1
param([switch]$KeepFiles)
Write-Host "== DSH Edge Sidebar uninstaller ==" -ForegroundColor Cyan
try {
  Unregister-ScheduledTask -TaskName "DSH Browser Bridge" -Confirm:$false -ErrorAction Stop
  Write-Host "  scheduled task removed"
} catch { Write-Host "  no scheduled task" }
# registry leftovers from earlier experiments
foreach ($k in @(
  "HKCU:\Software\Microsoft\Edge\Extensions\kliemcpmdjbldglbepbfpanbgickcifh",
  "HKCU:\Software\Microsoft\Edge\NativeMessagingHosts\com.dsh.browser_bridge")) {
  if (Test-Path $k) { Remove-Item $k -Recurse -Force; Write-Host "  registry $k removed" }
}
$desktop = [Environment]::GetFolderPath("Desktop")
foreach ($l in @("DSH Webextensions.lnk", "Edge (DSH 侧边栏).lnk")) {
  if (Test-Path "$desktop\$l") { Remove-Item "$desktop\$l" -Force; Write-Host "  shortcut $l removed" }
}
if (-not $KeepFiles) {
  $dest = Join-Path $env:USERPROFILE ".dsh-webextensions"
  if (Test-Path $dest) { Remove-Item $dest -Recurse -Force; Write-Host "  files removed: $dest" }
  $old = Join-Path $env:USERPROFILE ".dsh-browser-ext"
  if (Test-Path $old) { Remove-Item $old -Recurse -Force; Write-Host "  legacy files removed: $old" }
}
Write-Host "== done ==" -ForegroundColor Green
