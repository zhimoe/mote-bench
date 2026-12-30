#!/bin/sh
set -eu
cd "$(dirname "$0")/.."

# Prefer the current sibling source over stale bin/mote.exe or dist files.
if [ -z "${MOTE_BIN:-}" ] && [ -f ../mote/go.mod ]; then
  (cd ../mote && CGO_ENABLED=0 GOOS=windows GOARCH=amd64 \
    go build -trimpath -ldflags "-s -w" -o dist/mote-windows-amd64.exe ./cmd/mote)
  export MOTE_BIN="../mote/dist/mote-windows-amd64.exe"
fi

./scripts/package-runtime.sh --os windows --arch amd64
./scripts/package-tools.sh --os windows --arch amd64
# MoteBench's version always follows the bundled Mote runtime.
mote_version="$(tar -xOzf resources/windows-amd64/mote-runtime.tar.gz ./VERSION | tr -d '\r\n')"
if [ -z "$mote_version" ]; then
  echo "Could not read Mote version from resources/windows-amd64/mote-runtime.tar.gz" >&2
  exit 1
fi
(cd webapp && npm ci --no-audit --no-fund >/dev/null && npm run build >/dev/null)
rm -rf dist/windows-amd64

# Always build the portable (install-free) Windows directory by default; skip
# the NSIS setup.exe installer.
go tool mygo build -platform windows/amd64 -version "$mote_version" -skip-installer "$@"
sh scripts/checksums.sh
