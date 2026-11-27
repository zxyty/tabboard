#!/bin/bash
# Build the Tabboard node kernel: the Tabdroid kernel (unkernel fd204d3 with Tabdroid's patches and options)
# plus simulated GPIO and I2C (iot.config) and tabboard-kernel.patch:
#   - asm/irq.h, irq.c: 32 host-wired interrupts plus room for interrupts allocated at run time, so gpio-sim
#     lines can report edges (gpiomon, gpiozero Button); run-time allocations stay above the host numbers
#   - i2c/Kconfig: i2c-stub may be built in (the kernel has no modules)
# Usage: TABDROID=/path/to/tabdroid kernel/build.sh   ->  out/tabboard-kernel.wasm
set -euo pipefail
HERE=$(cd "$(dirname "$0")" && pwd); OUT=${OUT:-$HERE/../out}; mkdir -p "$OUT"; OUT=$(cd "$OUT" && pwd)
TABDROID=${TABDROID:?set TABDROID to a checkout of https://github.com/zxyty/tabdroid}
"$TABDROID/scripts/build-kernel.sh"                          # unkernel + Tabdroid patches -> $TABDROID/out/unkernel
UK=${UK:-$TABDROID/out/unkernel}; K=$UK/vendor/src/linux-wasm-kernel
if git -C "$K" apply --reverse --check "$HERE/tabboard-kernel.patch" 2>/dev/null; then echo "tabboard-kernel.patch already applied"
else git -C "$K" apply "$HERE/tabboard-kernel.patch"; fi
python3 - "$K/arch/wasm/configs/kw_defconfig" "$HERE/iot.config" <<'EOF'
import sys
p, frag = sys.argv[1], open(sys.argv[2]).read()
s = open(p).read(); mark = '# --- tabboard iot ---\n'
open(p, 'w').write(s.split(mark)[0] + mark + frag)
EOF
touch "$K/arch/wasm/configs/kw_defconfig"   # the unkernel build regenerates .config only when the defconfig is newer
(cd "$UK" && KW_SMP=0 kernel/build.sh kernel)
grep -q '^CONFIG_I2C_STUB=y' "$UK/vendor/build/kernel/.config" || { echo "CONFIG_I2C_STUB did not stick" >&2; exit 1; }
cp "$UK/vendor/build/bundle/unkernel.wasm" "$OUT/tabboard-kernel.wasm"
echo "wrote $OUT/tabboard-kernel.wasm"
