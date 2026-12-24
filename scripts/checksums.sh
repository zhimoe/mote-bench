#!/bin/sh
# Run from the repository root after a successful platform build.
set -eu
tmp=$(mktemp dist/.SHA256SUMS.XXXXXX)
trap 'rm -f "$tmp"' EXIT
for file in dist/darwin-*/*.dmg dist/windows-*/mote-bench-setup-*.exe; do
  [ -f "$file" ] || continue
  if command -v sha256sum >/dev/null 2>&1; then
    sha256sum "$file"
  else
    shasum -a 256 "$file"
  fi
done > "$tmp"
chmod 644 "$tmp"
mv -f "$tmp" dist/SHA256SUMS
