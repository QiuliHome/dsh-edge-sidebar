#Requires -Version 5.1
$ErrorActionPreference = "Stop"
Set-Location $PSScriptRoot
Write-Host "== DSH Edge Sidebar -> GitHub one-click publish ==" -ForegroundColor Cyan

# 1. login (skip if already logged in)
$ok = $false
try { gh auth status 2>&1 | Out-Null; if ($LASTEXITCODE -eq 0) { $ok = $true } } catch {}
if (-not $ok) {
  Write-Host "`n[1/6] GitHub login - a device code will appear, follow the instructions:" -ForegroundColor Yellow
  gh auth login --web --git-protocol https --hostname github.com
  if ($LASTEXITCODE -ne 0) { throw "Login failed. Re-run this script and try again." }
} else { Write-Host "[1/6] already logged in" -ForegroundColor Green }

# 2. git identity
$name = git config --global user.name
$email = git config --global user.email
if (-not $name -or -not $email) {
  $me = gh api user --jq '.login + " | " + (.email // "")' 2>$null
  Write-Host "GitHub user: $me"
  $defaultName = ($me -split '\|')[0].Trim()
  $defaultEmail = ($me -split '\|')[1].Trim()
  if (-not $defaultEmail) { $defaultEmail = "$defaultName@users.noreply.github.com" }
  git config --global user.name $defaultName
  git config --global user.email $defaultEmail
  Write-Host "[2/6] git identity set: $defaultName <$defaultEmail>" -ForegroundColor Green
} else { Write-Host "[2/6] git identity already set" -ForegroundColor Green }

# 3. init + commit
if (-not (Test-Path ".git")) { git init }
git add -A
$changes = git status --porcelain
if ($changes) { git commit -m "feat: DSH Edge Sidebar v2.0.0 - side panel + browser bridge" }
Write-Host "[3/6] committed" -ForegroundColor Green

# 4. repo name
$repo = "dsh-edge-sidebar"
$existing = gh repo view $repo --jq .name 2>$null
if (-not $existing) {
  gh repo create $repo --public --source=. --remote=origin --push
  Write-Host "[4/6] repo created + pushed" -ForegroundColor Green
} else {
  git remote add origin "https://github.com/$(gh api user --jq .login)/$repo.git" 2>$null
  git push -u origin HEAD:main
  Write-Host "[4/6] existing repo, pushed" -ForegroundColor Green
}

# 5. tag
git tag v2.0.0 2>$null
git push origin v2.0.0 -f
Write-Host "[5/6] tag v2.0.0 pushed -> Actions will build the Release" -ForegroundColor Green

# 6. watch
Write-Host "`n[6/6] watching build..." -ForegroundColor Yellow
gh run watch
Write-Host "`n== done ==" -ForegroundColor Green
Write-Host "Release URL: https://github.com/$(gh api user --jq .login)/$repo/releases/tag/v2.0.0"
