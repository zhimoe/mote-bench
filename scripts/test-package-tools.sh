#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
mkdir -p "$tmp/scripts" "$tmp/bin" "$tmp/cache" "$tmp/fixtures"
cp scripts/package-tools.sh "$tmp/scripts/"
cp -R licenses "$tmp/"
export MOTE_TOOLS_CACHE_DIR="$tmp/cache"
export PATH="$tmp/bin:$PATH"
unset RG_BIN FD_BIN AGENT_BROWSER_BIN RG_VERSION FD_VERSION AGENT_BROWSER_VERSION RG_SHA256 FD_SHA256 AGENT_BROWSER_SHA256 MOTE_TOOLS_PREFER_LOCAL MOTE_TOOLS_ALLOW_UNVERIFIED

target=windows
arch=amd64
exe=.exe
case "$(uname -s)" in MINGW*|MSYS*|CYGWIN*) target=darwin; arch=arm64; exe="";; esac

# 1. Partial/failed download must leave neither cache nor published binary.
cat > "$tmp/bin/curl" <<'STUB'
#!/usr/bin/env bash
printf partial > "${!#}"
exit 1
STUB
chmod +x "$tmp/bin/curl"
if bash "$tmp/scripts/package-tools.sh" --os "$target" --arch "$arch"; then exit 1; fi
[[ -z "$(find "$tmp/cache" "$tmp/resources" -type f -print)" ]]

# 2. Checksum mismatch on downloaded archive must be rejected cleanly.
mkdir -p "$tmp/fixtures/rg" "$tmp/fixtures/fd"
printf '#!/bin/sh\necho rg\n' > "$tmp/fixtures/rg/rg${exe}"
printf '#!/bin/sh\necho fd\n' > "$tmp/fixtures/fd/fd${exe}"
printf '#!/bin/sh\necho agent-browser\n' > "$tmp/fixtures/ab.bin"
if [[ "$target" == "windows" ]]; then
  (cd "$tmp/fixtures/rg" && zip -q "$tmp/fixtures/rg.pkg" "rg${exe}")
  (cd "$tmp/fixtures/fd" && zip -q "$tmp/fixtures/fd.pkg" "fd${exe}")
else
  tar -czf "$tmp/fixtures/rg.pkg" -C "$tmp/fixtures/rg" "rg${exe}"
  tar -czf "$tmp/fixtures/fd.pkg" -C "$tmp/fixtures/fd" "fd${exe}"
fi
cat > "$tmp/bin/curl" <<STUB
#!/usr/bin/env bash
out="\${!#}"
case "\$*" in
  *ripgrep*) cp "$tmp/fixtures/rg.pkg" "\$out" ;;
  *fd*) cp "$tmp/fixtures/fd.pkg" "\$out" ;;
  *agent-browser*) cp "$tmp/fixtures/ab.bin" "\$out" ;;
  *) exit 1 ;;
esac
STUB
chmod +x "$tmp/bin/curl"
if bash "$tmp/scripts/package-tools.sh" --os "$target" --arch "$arch"; then exit 1; fi
[[ -z "$(find "$tmp/cache" "$tmp/resources" -type f -print)" ]]

# 3. Matching explicit SHA-256 succeeds and publishes cache + binaries.
sha_of() {
  if command -v sha256sum >/dev/null 2>&1; then sha256sum "$1" | awk '{print $1}'; else shasum -a 256 "$1" | awk '{print $1}'; fi
}
RG_SHA256="$(sha_of "$tmp/fixtures/rg.pkg")" \
FD_SHA256="$(sha_of "$tmp/fixtures/fd.pkg")" \
AGENT_BROWSER_SHA256="$(sha_of "$tmp/fixtures/ab.bin")" \
  bash "$tmp/scripts/package-tools.sh" --os "$target" --arch "$arch"
[[ -x "$tmp/resources/$target-$arch/tools/rg${exe}" ]]
[[ -x "$tmp/resources/$target-$arch/tools/fd${exe}" ]]
[[ -x "$tmp/resources/$target-$arch/tools/agent-browser${exe}" ]]
[[ "$(cat "$tmp/resources/$target-$arch/tools/agent-browser${exe}")" == "#!/bin/sh"* ]]

# A stale executable must be replaced even without --force.
for tool in rg fd; do
  printf stale > "$tmp/resources/$target-$arch/tools/$tool${exe}"
done
RG_SHA256="$(sha_of "$tmp/fixtures/rg.pkg")"
FD_SHA256="$(sha_of "$tmp/fixtures/fd.pkg")"
export RG_SHA256 FD_SHA256
printf 'stale' > "$tmp/resources/$target-$arch/tools/agent-browser${exe}"
AGENT_BROWSER_SHA256="$(sha_of "$tmp/fixtures/ab.bin")" \
  bash "$tmp/scripts/package-tools.sh" --os "$target" --arch "$arch"
for tool in rg fd; do
  cmp "$tmp/fixtures/$tool/$tool${exe}" "$tmp/resources/$target-$arch/tools/$tool${exe}"
done
cmp "$tmp/fixtures/ab.bin" "$tmp/resources/$target-$arch/tools/agent-browser${exe}"

# 4. Tampered cache file must be rejected when forcing repackage.
while IFS= read -r f; do printf 'corrupt' > "$f"; done < <(find "$tmp/cache" -type f)
if RG_SHA256="$(sha_of "$tmp/fixtures/rg.pkg")" \
   FD_SHA256="$(sha_of "$tmp/fixtures/fd.pkg")" \
   AGENT_BROWSER_SHA256="$(sha_of "$tmp/fixtures/ab.bin")" \
   bash "$tmp/scripts/package-tools.sh" --os "$target" --arch "$arch" --force; then
  exit 1
fi
