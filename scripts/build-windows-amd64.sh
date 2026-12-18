#!/bin/sh
set -eu
cd "$(dirname "$0")/.."

# Cross-compile the bundled Mote runtime for Windows when no prebuilt binary
# exists yet and the sibling ../mote checkout is available.
if [ -z "${MOTE_BIN:-}" ] && [ ! -f ../mote/dist/mote-windows-amd64.exe ] && [ -f ../mote/go.mod ]; then
  (cd ../mote && CGO_ENABLED=0 GOOS=windows GOARCH=amd64 \
    go build -trimpath -ldflags "-s -w" -o dist/mote-windows-amd64.exe ./cmd/mote)
fi

./scripts/package-runtime.sh --os windows --arch amd64
./scripts/package-tools.sh --os windows --arch amd64
(cd webapp && npm install --no-audit --no-fund >/dev/null && npm run build >/dev/null)
rm -rf dist/windows-amd64

# Build the NSIS installer when makensis is available (on Windows mygo fetches
# NSIS itself); otherwise produce the portable folder only.
need_skip=0
case "$(uname -s)" in
  MINGW*|MSYS*|CYGWIN*) ;;
  *)
    if ! command -v makensis >/dev/null 2>&1; then need_skip=1; fi
    ;;
esac
if [ "${MOTE_SKIP_INSTALLER:-}" = "1" ]; then need_skip=1; fi
if [ "$need_skip" = "1" ]; then
  echo "NSIS (makensis) not available or MOTE_SKIP_INSTALLER=1 — building portable exe only." >&2
  go tool mygo build -platform windows/amd64 -skip-installer "$@"
else
  go tool mygo build -platform windows/amd64 "$@"
fi
