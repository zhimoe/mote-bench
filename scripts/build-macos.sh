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
(cd webapp && npm ci --no-audit --no-fund >/dev/null && npm run build >/dev/null)
rm -rf "dist/darwin-$platform"
go tool mygo build -platform "darwin/$platform" "$@"
sh scripts/checksums.sh
