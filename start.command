#!/bin/bash
# BenchFig launcher for macOS: double-click in Finder. Keep this window open while you work.
cd "$(dirname "$0")" || exit 1
URL="http://127.0.0.1:4173/"

# Open BenchFig in its own window (no tabs or address bar) when a Chromium browser is installed.
open_window() {
  for browser in "Google Chrome" "Microsoft Edge" "Brave Browser" "Chromium"; do
    if open -Ra "$browser" 2>/dev/null; then open -na "$browser" --args --app="$URL"; return; fi
  done
  open "$URL"
}

# Prefer a Node 24+ over whatever is first on PATH (CCP4 ships Node 16).
NODE=""
for candidate in "$HOME"/.local/node-v24*/bin/node "$HOME"/.nvm/versions/node/v2[4-9]*/bin/node /opt/homebrew/bin/node /usr/local/bin/node "$(command -v node)"; do
  [ -x "$candidate" ] || continue
  major=$("$candidate" -p 'process.versions.node.split(".")[0]' 2>/dev/null)
  if [ "${major:-0}" -ge 24 ]; then NODE="$candidate"; break; fi
done
if [ -z "$NODE" ]; then
  MESSAGE="BenchFig needs Node.js 24 or newer. Install it from https://nodejs.org and try again."
  if [ -t 0 ]; then echo "$MESSAGE"; read -r -p "Press Return to close." _
  else osascript -e "display alert \"BenchFig\" message \"$MESSAGE\"" >/dev/null; fi
  exit 1
fi

if curl -s -o /dev/null "$URL"; then
  echo "BenchFig is already running."; open_window; exit 0
fi
echo "Starting BenchFig with $("$NODE" -v). Close this window or press Ctrl+C to stop."
( for _ in $(seq 1 50); do curl -s -o /dev/null "$URL" && { open_window; exit; }; sleep 0.2; done ) &
exec "$NODE" scripts/serve-local.mjs
