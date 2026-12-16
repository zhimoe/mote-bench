#!/usr/bin/env bash
# Package the native Mote binary into resources/<os>-<arch>/mote-runtime.tar.gz.
# Sources the local sibling checkout ../mote by default (or MOTE_BIN / --bin).
set -euo pipefail
cd "$(dirname "$0")/.."

TARGET_OS=""
TARGET_ARCH=""
BIN="${MOTE_BIN:-}"

while [[ $# -gt 0 ]]; do
  case "$1" in
    --os) TARGET_OS="$2"; shift 2 ;;
    --arch) TARGET_ARCH="$2"; shift 2 ;;
    --bin) BIN="$2"; shift 2 ;;
    *) echo "unknown flag: $1" >&2; exit 1 ;;
  esac
done

if [[ -z "$TARGET_OS" ]]; then TARGET_OS="$(go env GOHOSTOS)"; fi
if [[ -z "$TARGET_ARCH" ]]; then TARGET_ARCH="$(go env GOHOSTARCH)"; fi

exe=""
if [[ "$TARGET_OS" == "windows" ]]; then exe=".exe"; fi

if [[ -z "$BIN" ]]; then
  candidates=(
    "../mote/bin/mote$exe"
    "../mote/dist/mote-$TARGET_OS-$TARGET_ARCH$exe"
    "../mote/mote"
  )
  for c in "${candidates[@]}"; do
    if [[ -x "$c" || -f "$c" ]]; then BIN="$c"; break; fi
  done
fi
if [[ -z "$BIN" || ! -f "$BIN" ]]; then
  echo "Mote binary not found for $TARGET_OS/$TARGET_ARCH." >&2
  echo "Build it in ../mote or pass --bin /path/to/mote (or set MOTE_BIN)." >&2
  exit 1
fi

out="$PWD/resources/$TARGET_OS-$TARGET_ARCH"
mkdir -p "$out"
stage="$(mktemp -d)"
trap 'rm -rf "$stage"' EXIT
mkdir -p "$stage/bin"
cp "$BIN" "$stage/bin/mote$exe"
chmod 755 "$stage/bin/mote$exe"

version=""
if [[ "$TARGET_OS" == "$(go env GOHOSTOS)" && "$TARGET_ARCH" == "$(go env GOHOSTARCH)" ]]; then
  version="$("$stage/bin/mote$exe" --version 2>/dev/null | awk '{print $NF}' | sed 's/^v//' || true)"
fi
if [[ -z "$version" ]]; then
  version="$(grep -E '^const Version = ' ../mote/internal/version/version.go 2>/dev/null | sed -E 's/.*"([^"]+)".*/\1/' || true)"
fi
if [[ -z "$version" ]]; then version="dev"; fi
printf '%s\n' "$version" > "$stage/VERSION"

if find "$stage" -type f \( -name node -o -name node.exe \) | grep -q .; then
  echo "unexpected Node.js executable in Mote runtime" >&2
  exit 1
fi

COPYFILE_DISABLE=1 tar -czf "$out/mote-runtime.tar.gz" -C "$stage" .
echo "==> packaged $out/mote-runtime.tar.gz (mote $version, $(du -h "$out/mote-runtime.tar.gz" | cut -f1))"
