#!/usr/bin/env sh
set -eu

REPO_SLUG="${AUTO_JOB_HUNTING_REPO_SLUG:-nicolasmelo1/auto-job-hunting}"
REPO_URL="${AUTO_JOB_HUNTING_REPO:-https://github.com/$REPO_SLUG.git}"
TARBALL_URL="https://github.com/$REPO_SLUG/archive/refs/heads/main.tar.gz"
INSTALL_DIR="${AUTO_JOB_HUNTING_DIR:-$HOME/.auto-job-hunting}"

need_cmd() {
  if ! command -v "$1" >/dev/null 2>&1; then
    echo "Error: '$1' is required. $2" >&2
    exit 1
  fi
}

echo "==> Installing auto-job-hunting into $INSTALL_DIR"
if ! command -v node >/dev/null 2>&1; then
  echo "==> Installing Node.js"
  if command -v brew >/dev/null 2>&1; then
    brew install node
  elif command -v curl >/dev/null 2>&1; then
    curl -fsSL https://fnm.vercel.app/install | sh -s -- --skip-shell
    export PATH="$HOME/.local/share/fnm:$HOME/.fnm:$PATH"
    eval "$(fnm env)"
    fnm install 22
    fnm use 22
  else
    echo "Error: 'node' is required. Install Node.js 22+: https://nodejs.org" >&2
    exit 1
  fi
fi

if ! command -v pnpm >/dev/null 2>&1; then
  echo "==> Installing pnpm"
  if command -v corepack >/dev/null 2>&1; then
    corepack enable
    corepack prepare pnpm@12.23.0 --activate
  else
    npm install -g pnpm@12.23.0
  fi
fi

if ! command -v amy >/dev/null 2>&1; then
  echo "==> Installing amy"
  if command -v curl >/dev/null 2>&1; then
    curl -fsSL https://raw.githubusercontent.com/nicolasmelo1/amy/main/install.sh | sh
  else
    npm install -g @amykit/cli
  fi
  export PATH="$HOME/.local/bin:$PATH"
fi

if ! command -v sf >/dev/null 2>&1; then
  echo "==> Installing software-factory (sf)"
  OS="$(uname -s)"
  ARCH="$(uname -m)"
  SF_ASSET=""
  if [ "$OS" = "Darwin" ] && [ "$ARCH" = "arm64" ]; then
    SF_ASSET="sf-aarch64-apple-darwin"
  elif [ "$OS" = "Darwin" ] && [ "$ARCH" = "x86_64" ]; then
    SF_ASSET="sf-x86_64-apple-darwin"
  elif [ "$OS" = "Linux" ] && [ "$ARCH" = "x86_64" ]; then
    SF_ASSET="sf-x86_64-unknown-linux-gnu"
  fi
  if [ -n "$SF_ASSET" ]; then
    mkdir -p "$HOME/.local/bin"
    curl -fsSL "https://github.com/nicolasmelo1/software-factory/releases/download/v0.4.4/$SF_ASSET" -o "$HOME/.local/bin/sf"
    chmod +x "$HOME/.local/bin/sf"
    export PATH="$HOME/.local/bin:$PATH"
  else
    if ! command -v cargo >/dev/null 2>&1; then
      curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh -s -- -y
      export PATH="$HOME/.cargo/bin:$PATH"
    fi
    cargo install --git https://github.com/nicolasmelo1/software-factory --tag v0.4.4 --locked
    export PATH="$HOME/.cargo/bin:$PATH"
  fi
fi

if command -v git >/dev/null 2>&1; then
  if [ -d "$INSTALL_DIR/.git" ]; then
    echo "==> Updating existing checkout in $INSTALL_DIR"
    git -C "$INSTALL_DIR" pull --ff-only
  else
    echo "==> Cloning $REPO_URL"
    rm -rf "$INSTALL_DIR"
    git clone --depth 1 "$REPO_URL" "$INSTALL_DIR"
  fi
else
  echo "==> Downloading archive (git not required)"
  TMP_DIR="$(mktemp -d)"
  trap 'rm -rf "$TMP_DIR"' EXIT
  curl -fsSL "$TARBALL_URL" | tar -xz -C "$TMP_DIR"
  rm -rf "$INSTALL_DIR"
  mv "$TMP_DIR"/auto-job-hunting-* "$INSTALL_DIR"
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
