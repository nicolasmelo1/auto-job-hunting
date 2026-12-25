$ErrorActionPreference = "Stop"

$RepoUrl = if ($env:AUTO_JOB_HUNTING_REPO) { $env:AUTO_JOB_HUNTING_REPO } else { "https://github.com/nicolasmelo1/auto-job-hunting.git" }
$InstallDir = if ($env:AUTO_JOB_HUNTING_DIR) { $env:AUTO_JOB_HUNTING_DIR } else { Join-Path $env:USERPROFILE ".auto-job-hunting" }

function Require-Cmd($Name, $Hint) {
  if (-not (Get-Command $Name -ErrorAction SilentlyContinue)) {
    Write-Error "Error: '$Name' is required. $Hint"
    exit 1
  }
}

Write-Host "==> Installing auto-job-hunting into $InstallDir"
Require-Cmd "git" "Install Git: https://git-scm.com/downloads"
Require-Cmd "node" "Install Node.js 22+: https://nodejs.org"

if (-not (Get-Command "pnpm" -ErrorAction SilentlyContinue)) {
  if (Get-Command "corepack" -ErrorAction SilentlyContinue) {
    Write-Host "==> Enabling pnpm via corepack"
    corepack enable
    corepack prepare pnpm@12.23.0 --activate
  } else {
    Write-Error "Error: 'pnpm' is required. Install it from https://pnpm.io/installation"
    exit 1
  }
}

if (Test-Path (Join-Path $InstallDir ".git")) {
  Write-Host "==> Updating existing checkout in $InstallDir"
  git -C $InstallDir pull --ff-only
} else {
  Write-Host "==> Cloning $RepoUrl"
  git clone --depth 1 $RepoUrl $InstallDir
}

Set-Location $InstallDir
Write-Host "==> Installing workspace dependencies"
pnpm install --frozen-lockfile

Write-Host "==> Starting interactive setup"
pnpm setup
