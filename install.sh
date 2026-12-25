#!/usr/bin/env sh
set -eu

REPO_URL="${AUTO_JOB_HUNTING_REPO:-https://github.com/nicolasmelo1/auto-job-hunting.git}"
INSTALL_DIR="${AUTO_JOB_HUNTING_DIR:-$HOME/.auto-job-hunting}"

need_cmd() {
  if ! command -v "$1" >/dev/null 2>&1; then
    echo "Error: '$1' is required. $2" >&2
    exit 1
  fi
}

echo "==> Installing auto-job-hunting into $INSTALL_DIR"
need_cmd git "Install Git: https://git-scm.com/downloads"
need_cmd node "Install Node.js 22+: https://nodejs.org"

if ! command -v pnpm >/dev/null 2>&1; then
  if command -v corepack >/dev/null 2>&1; then
    echo "==> Enabling pnpm via corepack"
    corepack enable
    corepack prepare pnpm@12.23.0 --activate
  else
    echo "Error: 'pnpm' is required. Install it from https://pnpm.io/installation" >&2
    exit 1
  fi
fi

if [ -d "$INSTALL_DIR/.git" ]; then
  echo "==> Updating existing checkout in $INSTALL_DIR"
  git -C "$INSTALL_DIR" pull --ff-only
else
  echo "==> Cloning $REPO_URL"
  git clone --depth 1 "$REPO_URL" "$INSTALL_DIR"
fi

cd "$INSTALL_DIR"
echo "==> Installing workspace dependencies"
pnpm install --frozen-lockfile

echo "==> Starting interactive setup"
if [ -r /dev/tty ]; then
  pnpm setup </dev/tty
else
  pnpm setup
fi
