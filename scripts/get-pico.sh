#!/bin/sh
# Fetch what a Pico node needs into out/pico/, from the official sources, checked against pinned hashes:
#   micropython-pico.uf2  MicroPython v1.29.0 for the Raspberry Pi Pico (MIT), from micropython.org
#   bootrom-b1.bin        the RP2040 boot ROM, revision B1 (BSD-3-Clause, raspberrypi/pico-bootrom), as packaged
#                         in the rp2040js repository; converted from its TypeScript array to raw bytes
set -eu
HERE=$(cd "$(dirname "$0")/.." && pwd)
OUT=${PICO_DIR:-$HERE/out/pico}
mkdir -p "$OUT"
cd "$OUT"

UF2_URL=https://micropython.org/resources/firmware/RPI_PICO-20260824-v1.29.0.uf2
UF2_SHA=e1160e602e277d85920adb5fe741435edccba9ba6ecadc85fdab75252eeff4e9
ROM_URL=https://raw.githubusercontent.com/wokwi/rp2040js/v1.4.1/demo/bootrom.ts
ROM_TS_SHA=99f8a1f813ce3aa9415884de3fb6c5b962d3c6fa0394b05413ad3c7b3c39ec62
ROM_SHA=90b31e108faedfa6bbcfcc33ba05dac61e645108cfbbdc385f8dafc71fde44ae

check() { echo "$2  $1" | sha256sum -c --quiet - || { echo "checksum mismatch: $1" >&2; rm -f "$1"; exit 1; }; }

[ -f micropython-pico.uf2 ] || curl -fsSL --retry 3 -o micropython-pico.uf2 "$UF2_URL"
check micropython-pico.uf2 "$UF2_SHA"

if [ ! -f bootrom-b1.bin ]; then
  curl -fsSL --retry 3 -o bootrom.ts "$ROM_URL"
  check bootrom.ts "$ROM_TS_SHA"
  node -e '
    const fs = require("fs");
    const m = fs.readFileSync("bootrom.ts", "utf8").match(/new Uint32Array\(\[([\s\S]*?)\]\)/);
    const words = m[1].split(",").map((x) => x.trim()).filter(Boolean).map(Number);
    const b = Buffer.alloc(words.length * 4);
    words.forEach((v, i) => b.writeUInt32LE(v >>> 0, i * 4));
    fs.writeFileSync("bootrom-b1.bin", b);'
  rm -f bootrom.ts
fi
check bootrom-b1.bin "$ROM_SHA"
echo "Pico files ready in $OUT"
