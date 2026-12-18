#!/usr/bin/env bash
# Fetch or copy helper CLI tools (ripgrep + fd) into resources/<os>-<arch>/tools.
# MoteBench prepends this directory to PATH for the bundled Mote runtime, so
# shell commands, grep searches, and agent workflows work without system
# installs of rg/fd.
#
# Usage:
#   ./scripts/package-tools.sh [--os darwin|windows|linux] [--arch arm64|amd64] [--force]
#
# Env overrides:
#   RG_BIN / FD_BIN              copy specific local binaries for this target
#   RG_VERSION / FD_VERSION      pinned release versions (defaults below)
#   MOTE_TOOLS_CACHE_DIR         download cache (default .cache/tools)
#   MOTE_TOOLS_PREFER_LOCAL=1    prefer matching host binaries over downloads
set -euo pipefail
cd "$(dirname "$0")/.."

TARGET_OS=""
TARGET_ARCH=""
FORCE=0
RG_VERSION="${RG_VERSION:-14.1.1}"
FD_VERSION="${FD_VERSION:-10.2.0}"
CACHE_DIR="${MOTE_TOOLS_CACHE_DIR:-$PWD/.cache/tools}"

while [[ $# -gt 0 ]]; do
  case "$1" in
    --os) TARGET_OS="$2"; shift 2 ;;
    --arch) TARGET_ARCH="$2"; shift 2 ;;
    --force) FORCE=1; shift ;;
    *) echo "unknown flag: $1" >&2; exit 1 ;;
  esac
done

if [[ -z "$TARGET_OS" ]]; then TARGET_OS="$(go env GOHOSTOS)"; fi
if [[ -z "$TARGET_ARCH" ]]; then TARGET_ARCH="$(go env GOHOSTARCH)"; fi
case "$TARGET_ARCH" in
  x86_64) TARGET_ARCH="amd64" ;;
  aarch64) TARGET_ARCH="arm64" ;;
esac

exe=""
if [[ "$TARGET_OS" == "windows" ]]; then exe=".exe"; fi

case "$TARGET_OS/$TARGET_ARCH" in
  darwin/arm64) rg_target="aarch64-apple-darwin"; fd_target="aarch64-apple-darwin" ;;
  darwin/amd64) rg_target="x86_64-apple-darwin"; fd_target="x86_64-apple-darwin" ;;
  linux/amd64) rg_target="x86_64-unknown-linux-musl"; fd_target="x86_64-unknown-linux-musl" ;;
  linux/arm64) rg_target="aarch64-unknown-linux-musl"; fd_target="aarch64-unknown-linux-musl" ;;
  windows/amd64) rg_target="x86_64-pc-windows-msvc"; fd_target="x86_64-pc-windows-msvc" ;;
  windows/arm64) rg_target="aarch64-pc-windows-msvc"; fd_target="aarch64-pc-windows-msvc" ;;
  *) echo "unsupported tool target: $TARGET_OS/$TARGET_ARCH" >&2; exit 1 ;;
esac

# Map this build host to a target triple so local binaries can be reused.
host_os="$(uname -s | tr '[:upper:]' '[:lower:]')"
case "$host_os" in
  darwin) host_os="darwin" ;;
  linux) host_os="linux" ;;
  mingw*|msys*|cygwin*) host_os="windows" ;;
esac
host_arch="$(uname -m)"
case "$host_arch" in
  x86_64) host_arch="amd64" ;;
  arm64|aarch64) host_arch="arm64" ;;
esac
host_matches=0
if [[ "$host_os" == "$TARGET_OS" && "$host_arch" == "$TARGET_ARCH" ]]; then host_matches=1; fi

out="$PWD/resources/$TARGET_OS-$TARGET_ARCH/tools"
mkdir -p "$out"

ensure_license() {
  local name="$1" url="$2"
  local dest="$PWD/licenses/$name"
  if [[ -s "$dest" ]]; then return 0; fi
  if command -v curl >/dev/null 2>&1; then
    curl -fsSL --max-time 30 "$url" -o "$dest" || echo "warning: could not fetch license $name" >&2
  fi
}

fetch_and_extract() {
  local tool="$1" version="$2" asset="$3" binary="$4" dest="$5"
  local cache="$CACHE_DIR"
  mkdir -p "$cache"
  local archive="$cache/$asset"
  if [[ ! -s "$archive" ]]; then
    echo "==> downloading $tool $version ($asset)" >&2
    curl -fsSL --retry 3 --max-time 180 "https://github.com/${6}/releases/download/${7}/${asset}" -o "$archive"
  fi
  local tmp
  tmp="$(mktemp -d)"
  case "$archive" in
    *.zip)
      if command -v unzip >/dev/null 2>&1; then
        unzip -qo "$archive" -d "$tmp"
      else
        tar -xf "$archive" -C "$tmp"
      fi
      ;;
    *) tar -xzf "$archive" -C "$tmp" ;;
  esac
  local found
  found="$(find "$tmp" -type f -name "$binary" | head -n 1 || true)"
  if [[ -z "$found" ]]; then
    rm -rf "$tmp"
    echo "error: $binary not found in $asset" >&2
    return 1
  fi
  cp "$found" "$dest"
  chmod 755 "$dest"
  rm -rf "$tmp"
}

yes_no() { [[ "$1" == "1" ]]; }

install_tool() {
  local tool="$1" version="$2" repo="$3" tag="$4" asset="$5" binary="$6" dest="$7" local_override="$8" local_name="$9"
  if [[ -x "$dest" && "$FORCE" -ne 1 ]]; then
    echo "==> $tool already present: $dest"
    return 0
  fi
  if [[ -n "$local_override" ]]; then
    if [[ ! -f "$local_override" ]]; then
      echo "error: $local_override does not exist" >&2
      return 1
    fi
    cp "$local_override" "$dest"
    chmod 755 "$dest"
    echo "==> copied $tool from $local_override -> $dest"
    return 0
  fi
  if yes_no "$host_matches" && [[ "${MOTE_TOOLS_PREFER_LOCAL:-0}" == "1" ]] && command -v "$local_name" >/dev/null 2>&1; then
    cp "$(command -v "$local_name")" "$dest"
    chmod 755 "$dest"
    echo "==> copied local $tool -> $dest"
    return 0
  fi
  if fetch_and_extract "$tool" "$version" "$asset" "$binary" "$dest" "$repo" "$tag"; then
    echo "==> packaged $tool $version -> $dest"
    return 0
  fi
  if yes_no "$host_matches" && command -v "$local_name" >/dev/null 2>&1; then
    echo "warning: download failed; falling back to local $tool" >&2
    cp "$(command -v "$local_name")" "$dest"
    chmod 755 "$dest"
    return 0
  fi
  echo "error: could not obtain $tool for $TARGET_OS/$TARGET_ARCH" >&2
  return 1
}

rg_asset="ripgrep-${RG_VERSION}-${rg_target}.tar.gz"
fd_asset="fd-v${FD_VERSION}-${fd_target}.tar.gz"
if [[ "$TARGET_OS" == "windows" ]]; then
  rg_asset="ripgrep-${RG_VERSION}-${rg_target}.zip"
  fd_asset="fd-v${FD_VERSION}-${fd_target}.zip"
fi

install_tool "ripgrep" "$RG_VERSION" "BurntSushi/ripgrep" "${RG_VERSION}" "$rg_asset" "rg${exe}" "$out/rg${exe}" "${RG_BIN:-}" "rg"
install_tool "fd" "$FD_VERSION" "sharkdp/fd" "v${FD_VERSION}" "$fd_asset" "fd${exe}" "$out/fd${exe}" "${FD_BIN:-}" "fd"

ensure_license "ripgrep-LICENSE-MIT.txt" "https://raw.githubusercontent.com/BurntSushi/ripgrep/${RG_VERSION}/LICENSE-MIT"
ensure_license "ripgrep-COPYING.txt" "https://raw.githubusercontent.com/BurntSushi/ripgrep/${RG_VERSION}/COPYING"
ensure_license "fd-LICENSE-MIT.txt" "https://raw.githubusercontent.com/sharkdp/fd/v${FD_VERSION}/LICENSE-MIT"
ensure_license "fd-LICENSE-APACHE.txt" "https://raw.githubusercontent.com/sharkdp/fd/v${FD_VERSION}/LICENSE-APACHE"

echo "==> tools ready in $out"
ls -lh "$out"
