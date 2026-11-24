#!/bin/bash
# Rebuilds BenchFig.app: an AppleScript applet that runs start.command without a Terminal window.
# An applet, not a shell-script bundle, because macOS lets applets read a repo kept in ~/Documents.
set -euo pipefail
cd "$(dirname "$0")/.."
ICON_SOURCE=app/dist/icon.svg
WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT
rm -rf BenchFig.app
# shortcut: the server keeps running after the window closes, until logout or `pkill -f serve-local.mjs`; add an idle shutdown if that bothers anyone.
osacompile -o BenchFig.app -e '
set here to do shell script "dirname " & quoted form of POSIX path of (path to me)
do shell script quoted form of (here & "/start.command") & " > \"${TMPDIR:-/tmp}/benchfig.log\" 2>&1 < /dev/null &"'
qlmanage -t -s 1024 -o "$WORK" "$ICON_SOURCE" >/dev/null 2>&1
mkdir "$WORK/BenchFig.iconset"
for n in 16 32 128 256 512; do
  sips -z $n $n "$WORK/icon.svg.png" --out "$WORK/BenchFig.iconset/icon_${n}x${n}.png" >/dev/null
  sips -z $((n*2)) $((n*2)) "$WORK/icon.svg.png" --out "$WORK/BenchFig.iconset/icon_${n}x${n}@2x.png" >/dev/null
done
iconutil -c icns "$WORK/BenchFig.iconset" -o BenchFig.app/Contents/Resources/applet.icns
# The applet's default icon lives in Assets.car and would win over applet.icns.
rm -f BenchFig.app/Contents/Resources/Assets.car
plutil -remove CFBundleIconName BenchFig.app/Contents/Info.plist 2>/dev/null || true
plutil -replace CFBundleIdentifier -string edu.stanford.benchfig.launcher BenchFig.app/Contents/Info.plist
plutil -replace CFBundleShortVersionString -string "$(node -p 'require("./app/package.json").version' 2>/dev/null || echo 0.1.0)" BenchFig.app/Contents/Info.plist
codesign --force -s - BenchFig.app
echo "Built BenchFig.app"
