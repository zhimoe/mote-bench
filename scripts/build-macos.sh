#!/bin/sh
set -eu
cd "$(dirname "$0")/.."

case "$(uname -m)" in
  arm64) platform=arm64 ;;
  x86_64) platform=amd64 ;;
  *) echo "Unsupported macOS architecture" >&2; exit 1 ;;
esac

if [ -z "${MOTE_BIN:-}" ] && [ -f ../mote/go.mod ]; then
  (cd ../mote && go build -trimpath -o bin/mote ./cmd/mote)
  export MOTE_BIN="../mote/bin/mote"
fi

./scripts/package-runtime.sh --os darwin --arch "$platform"
./scripts/package-tools.sh --os darwin --arch "$platform"
# MoteBench's version always follows the bundled Mote runtime.
mote_version="$(tar -xOzf "resources/darwin-$platform/mote-runtime.tar.gz" ./VERSION | tr -d '\r\n')"
if [ -z "$mote_version" ]; then
  echo "Could not read Mote version from resources/darwin-$platform/mote-runtime.tar.gz" >&2
  exit 1
fi
(cd webapp && npm ci --no-audit --no-fund >/dev/null && npm run build >/dev/null)
rm -rf "dist/darwin-$platform"
go tool mygo build -platform "darwin/$platform" -version "$mote_version" "$@"
sh scripts/checksums.sh
