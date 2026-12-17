#!/bin/sh
# Closet: double-click to start (macOS), or run ./start.command. The first time it installs what it needs.
cd "$(dirname "$0")" || exit 1
command -v node >/dev/null || { echo "Node.js is needed: install the LTS version from https://nodejs.org, then run this again."; exit 1; }
if [ ! -d node_modules ]; then
  echo "Installing, one time only..."
  npm install || exit 1
  npx playwright install chromium
fi
( sleep 2; open http://localhost:5190 2>/dev/null || xdg-open http://localhost:5190 2>/dev/null ) &
exec node server/launch.js
