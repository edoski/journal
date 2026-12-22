#!/bin/sh
# Builds Chiron 2 and puts it in /Applications, or in the folder given. The copy it replaces is kept beside it, as
# "Chiron 2.previous": to go back, quit the app and give that folder the name "Chiron 2.app".
set -eu
name="Chiron 2"
dest=$(mkdir -p "${1:-/Applications}" && cd "${1:-/Applications}" && pwd)
cd "$(dirname "$0")"
app="$dest/$name.app"

stop() {
  echo "$1" >&2
  exit 1
}
closed() {
  ! pgrep -qf "^$app/Contents/MacOS/" || stop "$name is open. Quit it, then run this again."
}
[ "$(uname -m)" = arm64 ] || stop "$name is built for Apple Silicon."
[ -x /opt/homebrew/bin/pdftotext ] || stop "Chiron reads PDFs with poppler: brew install poppler"
[ -d node_modules/electron/dist ] || stop "Run npm ci here first."
closed

rm -rf out
npm run build --silent >/dev/null
new=$(mktemp -d "$dest/.chiron.XXXXXX") # on the same disk, so the swap at the end is two renames
trap 'rm -rf "$new"' EXIT
cp -cR node_modules/electron/dist/Electron.app "$new/app"
inside="$new/app/Contents"
rm "$inside/Resources/default_app.asar"
# Electron takes a program still called "Electron" for a run from source.
mv "$inside/MacOS/Electron" "$inside/MacOS/$name"
set_() { plutil -replace "$1" -string "$2" "$inside/Info.plist"; }
set_ CFBundleExecutable "$name"
set_ CFBundleName "$name"
set_ CFBundleDisplayName "$name"
set_ CFBundleIdentifier com.edo.chiron2 # its own until the old app goes: notification permission follows it
set_ CFBundleShortVersionString "$(node -p 'require("./package.json").version')"
plutil -remove ElectronAsarIntegrity "$inside/Info.plist"
cp ../learnharness/build/icon.icns "$inside/Resources/electron.icns"

sdk=node_modules/@anthropic-ai/claude-agent-sdk-darwin-arm64 # Claude itself; every other package is built in
files="$inside/Resources/app"
mkdir -p "$files/src" "$files/$(dirname "$sdk")"
cp package.json LICENSE "$files/"
plutil -insert productName -string "$name" "$files/package.json" # for the menu
cp -R out "$files/out"
cp src/preload.cjs "$files/src/"
cp -cR "$sdk" "$files/$sdk"

# A real identity keeps his folder permissions from one install to the next.
who=$(security find-identity -p codesigning -v | awk -F'"' '/Apple Development/ { print $2; exit }')
codesign --force --deep --sign "${who:--}" "$new/app" 2>/dev/null # deep: Electron ships its own parts half signed
codesign --verify --deep "$new/app"

closed
if [ -e "$app" ]; then
  rm -rf "$dest/$name.previous"
  mv "$app" "$dest/$name.previous"
fi
mv "$new/app" "$app"
echo "$app"
