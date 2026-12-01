#!/bin/zsh
# Double-click to start Agent Hub
cd "$(dirname "$0")"
export PATH="$HOME/.local/bin:$HOME/.local/node/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"
if lsof -iTCP:3131 -sTCP:LISTEN >/dev/null 2>&1; then open http://localhost:3131; exit 0; fi
node server.js --open
