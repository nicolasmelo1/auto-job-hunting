$ErrorActionPreference = "Stop"

$RepoSlug = if ($env:AUTO_JOB_HUNTING_REPO_SLUG) { $env:AUTO_JOB_HUNTING_REPO_SLUG } else { "nicolasmelo1/auto-job-hunting" }
$RepoUrl = if ($env:AUTO_JOB_HUNTING_REPO) { $env:AUTO_JOB_HUNTING_REPO } else { "https://github.com/$RepoSlug.git" }
$ZipUrl = "https://github.com/$RepoSlug/archive/refs/heads/main.zip"
$InstallDir = if ($env:AUTO_JOB_HUNTING_DIR) { $env:AUTO_JOB_HUNTING_DIR } else { Join-Path $env:USERPROFILE ".auto-job-hunting" }

function Require-Cmd($Name, $Hint) {
  if (-not (Get-Command $Name -ErrorAction SilentlyContinue)) {
    Write-Error "Error: '$Name' is required. $Hint"
    exit 1
  }
}

Write-Host "==> Installing auto-job-hunting into $InstallDir"
if (-not (Get-Command "node" -ErrorAction SilentlyContinue)) {
  Write-Host "==> Installing Node.js LTS"
  Require-Cmd "winget" "Install Node.js 22+ manually: https://nodejs.org"
  winget install --id OpenJS.NodeJS.LTS -e --source winget --accept-package-agreements --accept-source-agreements
  $env:Path = [System.Environment]::GetEnvironmentVariable("Path", "Machine") + ";" + [System.Environment]::GetEnvironmentVariable("Path", "User") + ";C:\Program Files\nodejs"
  Require-Cmd "node" "Node.js was installed — please close and reopen PowerShell, then re-run this command."
}

if (-not (Get-Command "pnpm.cmd" -ErrorAction SilentlyContinue)) {
  Write-Host "==> Installing pnpm"
  if (Get-Command "corepack.cmd" -ErrorAction SilentlyContinue) {
    corepack.cmd enable
    corepack.cmd prepare pnpm@12.23.0 --activate
  } else {
    npm.cmd install -g pnpm@12.23.0
  }
}

if (-not (Get-Command "amy" -ErrorAction SilentlyContinue)) {
  Write-Host "==> Installing amy"
  npm.cmd install -g @amykit/cli
}

if (-not (Get-Command "sf" -ErrorAction SilentlyContinue)) {
  Write-Host "==> Installing software-factory (sf)"
  $SfBinDir = Join-Path $env:USERPROFILE ".local\bin"
  $SfExe = Join-Path $SfBinDir "sf.exe"
  New-Item -ItemType Directory -Path $SfBinDir -Force | Out-Null
  try {
    Invoke-WebRequest -Uri "https://github.com/nicolasmelo1/software-factory/releases/latest/download/sf-x86_64-pc-windows-msvc.exe" -OutFile $SfExe
    $env:Path = "$SfBinDir;$env:Path"
  } catch {
    if (Get-Command "cargo" -ErrorAction SilentlyContinue) {
      cargo install --git https://github.com/nicolasmelo1/software-factory --tag v0.4.4 --locked
    } else {
      Write-Warning "Prebuilt Windows binary for 'sf' is not published yet and 'cargo' is not installed. Continuing without 'sf' (see https://github.com/nicolasmelo1/software-factory/issues/80)."
    }
  }
}

if (Get-Command "git" -ErrorAction SilentlyContinue) {
  if (Test-Path (Join-Path $InstallDir ".git")) {
    Write-Host "==> Updating existing checkout in $InstallDir"
    git -C $InstallDir pull --ff-only
  } else {
    Write-Host "==> Cloning $RepoUrl"
    if (Test-Path $InstallDir) { Remove-Item -Recurse -Force $InstallDir }
    git clone --depth 1 $RepoUrl $InstallDir
  }
} else {
  Write-Host "==> Downloading archive (git not required)"
  $TmpDir = Join-Path ([System.IO.Path]::GetTempPath()) ("auto-job-hunting-" + [System.Guid]::NewGuid().ToString("N"))
  New-Item -ItemType Directory -Path $TmpDir | Out-Null
  try {
    $ZipPath = Join-Path $TmpDir "repo.zip"
    Invoke-WebRequest -Uri $ZipUrl -OutFile $ZipPath
    Expand-Archive -Path $ZipPath -DestinationPath $TmpDir -Force
    $Extracted = Get-ChildItem -Path $TmpDir -Directory | Where-Object { $_.Name -like "auto-job-hunting-*" } | Select-Object -First 1
    if (Test-Path $InstallDir) { Remove-Item -Recurse -Force $InstallDir }
    Move-Item -Path $Extracted.FullName -Destination $InstallDir
  } finally {
    Remove-Item -Recurse -Force $TmpDir -ErrorAction SilentlyContinue
  }
}

Set-Location $InstallDir
Write-Host "==> Installing workspace dependencies"
pnpm.cmd install --frozen-lockfile

Write-Host "==> Starting interactive setup"
pnpm.cmd setup
