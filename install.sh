#!/bin/zsh
# Agent Hub — build from source and install to /Applications (Apple Silicon Mac).
# Usage:  ./install.sh
set -e
cd "$(dirname "$0")"
export PATH="$HOME/.local/bin:$HOME/.local/node/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"

say() { print -P "%F{magenta}▸%f $1"; }
fail() { print -P "%F{red}✗%f $1"; exit 1; }

[[ "$(uname -m)" == "arm64" ]] || fail "Agent Hub is built for Apple Silicon (M1/M2/M3/M4) Macs."

command -v node >/dev/null || fail "Node.js is missing. Install Node 22 or newer from https://nodejs.org and run again."
NODE_MAJOR=$(node -p 'process.versions.node.split(".")[0]')
(( NODE_MAJOR >= 22 )) || fail "Node $NODE_MAJOR found — Agent Hub needs Node 22 or newer (https://nodejs.org)."

if ! command -v claude >/dev/null; then
  print -P "%F{yellow}!%f Claude Code (the 'claude' command) is not installed. The app needs it to run bots."
  print "   Install:  curl -fsSL https://claude.ai/install.sh | bash   — then run 'claude' once and log in."
fi

say "Installing dependencies…"
npm install --no-audit --no-fund

say "Building the app (a minute or two)…"
npm run dist

APP=$(ls -d dist/mac-arm64/*.app | head -1)
[[ -d "$APP" ]] || fail "Build finished but no .app was found in dist/mac-arm64."

if pgrep -f "/Applications/Agent Hub.app" >/dev/null; then
  say "Closing the running Agent Hub…"
  osascript -e 'quit app "Agent Hub"' || true
  sleep 3
fi

say "Installing to /Applications…"
rm -rf "/Applications/Agent Hub.app"
ditto "$APP" "/Applications/Agent Hub.app"
xattr -dr com.apple.quarantine "/Applications/Agent Hub.app" 2>/dev/null || true

say "Done. Opening Agent Hub."
open "/Applications/Agent Hub.app"
