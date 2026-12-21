#!/usr/bin/env bash
# Fetch or copy helper CLI tools (ripgrep, fd, agent-browser) into
# resources/<os>-<arch>/tools. MoteBench prepends this directory to PATH for
# the bundled Mote runtime, so shell commands, grep searches, browser control,
# and agent workflows work without system installs of rg/fd/agent-browser.
#
# Usage:
#   ./scripts/package-tools.sh [--os darwin|windows|linux] [--arch arm64|amd64] [--force]
#
# Env overrides:
#   RG_BIN / FD_BIN / AGENT_BROWSER_BIN  copy specific local binaries for this target
#   RG_VERSION / FD_VERSION / AGENT_BROWSER_VERSION  pinned release versions (defaults below)
#   RG_SHA256 / FD_SHA256 / AGENT_BROWSER_SHA256  expected SHA-256 (required when overriding versions)
#   MOTE_TOOLS_ALLOW_UNVERIFIED=1 allow unpinned versions without SHA-256
#   MOTE_TOOLS_CACHE_DIR         download cache (default .cache/tools)
#   MOTE_TOOLS_PREFER_LOCAL=1    prefer matching host binaries over downloads
set -euo pipefail
cd "$(dirname "$0")/.."

TARGET_OS=""
TARGET_ARCH=""
FORCE=0
RG_VERSION="${RG_VERSION:-14.1.1}"
FD_VERSION="${FD_VERSION:-10.2.0}"
AGENT_BROWSER_VERSION="${AGENT_BROWSER_VERSION:-0.45.1}"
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

ab_asset=""
case "$TARGET_OS/$TARGET_ARCH" in
  darwin/arm64) rg_target="aarch64-apple-darwin"; fd_target="aarch64-apple-darwin"; ab_asset="agent-browser-darwin-arm64" ;;
  darwin/amd64) rg_target="x86_64-apple-darwin"; fd_target="x86_64-apple-darwin"; ab_asset="agent-browser-darwin-x64" ;;
  linux/amd64) rg_target="x86_64-unknown-linux-musl"; fd_target="x86_64-unknown-linux-musl"; ab_asset="agent-browser-linux-x64" ;;
  linux/arm64) rg_target="aarch64-unknown-linux-musl"; fd_target="aarch64-unknown-linux-musl"; ab_asset="agent-browser-linux-arm64" ;;
  windows/amd64) rg_target="x86_64-pc-windows-msvc"; fd_target="x86_64-pc-windows-msvc"; ab_asset="agent-browser-win32-x64.exe" ;;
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

sha256_file() {
  local file="$1"
  if command -v sha256sum >/dev/null 2>&1; then
    sha256sum "$file" | awk '{print $1}'
  elif command -v shasum >/dev/null 2>&1; then
    shasum -a 256 "$file" | awk '{print $1}'
  else
    echo "error: neither sha256sum nor shasum is available" >&2
    return 1
  fi
}

pinned_sha256() {
  local asset="$1" version="${2:-}"
  case "$asset" in
    ripgrep-14.1.1-aarch64-apple-darwin.tar.gz) echo "24ad76777745fbff131c8fbc466742b011f925bfa4fffa2ded6def23b5b937be" ;;
    ripgrep-14.1.1-x86_64-pc-windows-msvc.zip) echo "d0f534024c42afd6cb4d38907c25cd2b249b79bbe6cc1dbee8e3e37c2b6e25a1" ;;
    fd-v10.2.0-aarch64-apple-darwin.tar.gz) echo "ae6327ba8c9a487cd63edd8bddd97da0207887a66d61e067dfe80c1430c5ae36" ;;
    fd-v10.2.0-x86_64-pc-windows-msvc.zip) echo "92ac9e6b0a0c6ecdab638ffe210dc786403fff4c66373604cf70df27be45e4fe" ;;
    agent-browser-*)
      if [[ "$version" == "0.45.1" ]]; then
        case "$asset" in
          agent-browser-darwin-arm64) echo "2d066f18d715ef7e89eb5bd4026cd2a266e9532c9e1dcd07fe018bdf87183fc7" ;;
          agent-browser-darwin-x64) echo "8bedfd15ffc822f171ea835272d2afb0524489ecbf1204ea4d52d8c8dcf17e7b" ;;
          agent-browser-linux-x64) echo "02a8212b11c45807eea77cee4dd3cd394f5b7574106d3b7f9d289fc23b934603" ;;
          agent-browser-linux-arm64) echo "dfb777dc8730ed24ddbb9f832265307d3027c302660a04bd6c83f60fc7dc78c3" ;;
          agent-browser-win32-x64.exe) echo "a90d64f8b010b0fcba570b4835ccbf8e5b6ca3b0ac9bc325ecb03fa96b19fa29" ;;
          *) echo "" ;;
        esac
      else
        echo ""
      fi
      ;;
    *) echo "" ;;
  esac
}

verify_sha256() {
  local file="$1" asset="$2" expected="$3" version="${4:-}"
  if [[ -z "$expected" ]]; then
    expected="$(pinned_sha256 "$asset" "$version")"
  fi
  if [[ -z "$expected" ]]; then
    if [[ "${MOTE_TOOLS_ALLOW_UNVERIFIED:-0}" == "1" ]]; then
      echo "warning: skipping SHA-256 verification for unpinned asset $asset" >&2
      return 0
    fi
    echo "error: no pinned SHA-256 for $asset (set RG_SHA256/FD_SHA256/AGENT_BROWSER_SHA256 or MOTE_TOOLS_ALLOW_UNVERIFIED=1)" >&2
    return 1
  fi
  local actual
  actual="$(sha256_file "$file")" || return 1
  if [[ "$actual" != "$expected" ]]; then
    echo "error: SHA-256 mismatch for $asset: got $actual, want $expected" >&2
    return 1
  fi
}

# Bash disables errexit inside an if condition. Propagate each failure.
fetch_and_extract() (
  local tool="$1" version="$2" asset="$3" binary="$4" dest="$5" repo="$6" tag="$7" expected_sha="${8:-}"
  local cache="$CACHE_DIR"
  mkdir -p "$cache" || return 1
  if [[ "$tool" == "agent-browser" ]]; then cache="$cache/$version"; mkdir -p "$cache" || return 1; fi
  local archive="$cache/$asset"
  local tmp part="" staged=""
  tmp="$(mktemp -d)" || return 1
  trap 'rm -rf "$tmp"; if [[ -n "$part" ]]; then rm -f "$part"; fi; if [[ -n "$staged" ]]; then rm -f "$staged"; fi' EXIT
  if [[ ! -s "$archive" ]]; then
    echo "==> downloading $tool $version ($asset)" >&2
    part="$(mktemp "$archive.XXXXXX")" || return 1
    curl -fsSL --retry 3 --max-time 180 "https://github.com/${repo}/releases/download/${tag}/${asset}" -o "$part" || return 1
  fi
  local src="$archive"
  if [[ -n "$part" ]]; then src="$part"; fi
  verify_sha256 "$src" "$asset" "$expected_sha" "$version" || return 1
  case "$archive" in
    *.zip)
      if command -v unzip >/dev/null 2>&1; then
        unzip -qo "$src" -d "$tmp" || return 1
      else
        tar -xf "$src" -C "$tmp" || return 1
      fi
      ;;
    *.tar.gz|*.tgz) tar -xzf "$src" -C "$tmp" || return 1 ;;
    *)
      # Raw executable release asset (e.g. agent-browser); stage it under the
      # expected binary name so the lookup below works the same way.
      cp "$src" "$tmp/$binary" || return 1
      ;;
  esac
  local found
  found="$(find "$tmp" -type f -name "$binary" | head -n 1 || true)"
  if [[ -z "$found" || ! -s "$found" ]]; then
    echo "error: $binary not found in $asset" >&2
    return 1
  fi
  if [[ -n "$part" ]]; then mv -f "$part" "$archive" || return 1; fi
  staged="$(mktemp "$dest.XXXXXX")" || return 1
  cp "$found" "$staged" && chmod 755 "$staged" && mv -f "$staged" "$dest"
)

yes_no() { [[ "$1" == "1" ]]; }

install_tool() {
  local tool="$1" version="$2" repo="$3" tag="$4" asset="$5" binary="$6" dest="$7" local_override="$8" local_name="$9" expected_sha="${10:-}"
  if [[ -x "$dest" && "$FORCE" -ne 1 && -z "$local_override" ]]; then
    if [[ "$tool" == agent-browser ]] && ! verify_sha256 "$dest" "$asset" "$expected_sha" "$version"; then
      echo "==> replacing stale agent-browser" >&2
    else
      echo "==> $tool already present: $dest"
      return 0
    fi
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
  if fetch_and_extract "$tool" "$version" "$asset" "$binary" "$dest" "$repo" "$tag" "$expected_sha"; then
    echo "==> packaged $tool $version -> $dest"
    return 0
  fi
  if [[ "$tool" != agent-browser ]] && yes_no "$host_matches" && command -v "$local_name" >/dev/null 2>&1; then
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

install_tool "ripgrep" "$RG_VERSION" "BurntSushi/ripgrep" "${RG_VERSION}" "$rg_asset" "rg${exe}" "$out/rg${exe}" "${RG_BIN:-}" "rg" "${RG_SHA256:-}"
install_tool "fd" "$FD_VERSION" "sharkdp/fd" "v${FD_VERSION}" "$fd_asset" "fd${exe}" "$out/fd${exe}" "${FD_BIN:-}" "fd" "${FD_SHA256:-}"
if [[ -n "$ab_asset" ]]; then
  install_tool "agent-browser" "$AGENT_BROWSER_VERSION" "vercel-labs/agent-browser" "v${AGENT_BROWSER_VERSION}" "$ab_asset" "agent-browser${exe}" "$out/agent-browser${exe}" "${AGENT_BROWSER_BIN:-}" "agent-browser" "${AGENT_BROWSER_SHA256:-}"
else
  echo "warning: agent-browser has no prebuilt binary for $TARGET_OS/$TARGET_ARCH; skipping" >&2
fi

ensure_license "ripgrep-LICENSE-MIT.txt" "https://raw.githubusercontent.com/BurntSushi/ripgrep/${RG_VERSION}/LICENSE-MIT"
ensure_license "ripgrep-COPYING.txt" "https://raw.githubusercontent.com/BurntSushi/ripgrep/${RG_VERSION}/COPYING"
ensure_license "fd-LICENSE-MIT.txt" "https://raw.githubusercontent.com/sharkdp/fd/v${FD_VERSION}/LICENSE-MIT"
ensure_license "fd-LICENSE-APACHE.txt" "https://raw.githubusercontent.com/sharkdp/fd/v${FD_VERSION}/LICENSE-APACHE"
ensure_license "agent-browser-LICENSE" "https://raw.githubusercontent.com/vercel-labs/agent-browser/v${AGENT_BROWSER_VERSION}/LICENSE"

echo "==> tools ready in $out"
ls -lh "$out"
