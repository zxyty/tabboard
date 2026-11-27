#!/bin/bash
# Download Raspberry Pi OS Lite (arm64), check it, and extract the root file system.
# Output: out/rpios.ext4 (about 2.4 GB). Downloads about 550 MB. No root needed.
set -euo pipefail
HERE=$(cd "$(dirname "$0")/.." && pwd); OUT=${OUT:-$HERE/out}; DL=$OUT/download
VER=2026-10-06
NAME=$VER-raspios-trixie-arm64-lite.img.xz
URL=https://downloads.raspberrypi.com/raspios_lite_arm64/images/raspios_lite_arm64-$VER/$NAME
mkdir -p "$DL"
cd "$DL"
curl -fsSL --retry 5 -o "$NAME.sha256" "$URL.sha256"
sha256sum -c "$NAME.sha256" >/dev/null 2>&1 || { curl -fL -C - --retry 5 -o "$NAME" "$URL"; sha256sum -c "$NAME.sha256"; }
W=$(mktemp -d "$OUT/unpack.XXXX"); trap 'rm -rf "$W"' EXIT
xz -dc -T0 "$NAME" > "$W/disk.img"
read -r START SIZE < <(sfdisk -d "$W/disk.img" | awk -F'[=,]' '/disk\.img2/{gsub(/ /,""); print $2, $4}')
dd if="$W/disk.img" of="$OUT/rpios.ext4" bs=512 skip="$START" count="$SIZE" conv=sparse status=none
echo "wrote $OUT/rpios.ext4"
