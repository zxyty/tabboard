#!/bin/bash
# Boot the node image on unkernel under Node.js until the boot report appears. The image is not modified (--snapshot).
#   UNKERNEL=dir with an unkernel checkout   KERNEL=kernel .wasm   MEM=guest MiB (default 256)
set -euo pipefail
HERE=$(cd "$(dirname "$0")/.." && pwd); OUT=${OUT:-$HERE/out}
: "${UNKERNEL:?set UNKERNEL to an unkernel checkout}" "${KERNEL:?set KERNEL to a kernel .wasm}"
IMG=${IMG:-$OUT/rpios-node.ext4}; MEM=${MEM:-256}; LIMIT=${LIMIT:-540}; LOG=${LOG:-pi-boot.log}
START=$(date +%s)
: > "$LOG"
node "$UNKERNEL/js/cli.ts" --kernel "$KERNEL" --distro none --initrd none --no-net --mem "$MEM" --snapshot --disk "$IMG" \
  --timeout "$LIMIT" --input "{$LIMIT}" \
  --append "console=hvc0 loglevel=4 root=/dev/wda rw init=/usr/lib/systemd/systemd systemd.unit=multi-user.target systemd.show_status=1" > "$LOG" 2>&1 &
PID=$!; trap 'kill $PID 2>/dev/null || true' EXIT
PEAK=0
while kill -0 $PID 2>/dev/null && ! grep -aq UKR-END "$LOG"; do
  P=$(awk '/^Pss:/{print int($2/1024)}' /proc/$PID/smaps_rollup 2>/dev/null || true); [ "${P:-0}" -gt "$PEAK" ] && PEAK=$P
  sleep 2
done
tr -d '\r\000' < "$LOG" | sed 's/\x1b\[[0-9;?]*[a-zA-Z]//g' | grep -a UKR || true
grep -aq UKR-END "$LOG" || { echo "no boot report within ${LIMIT}s, see $LOG" >&2; exit 1; }
echo "wall clock: $(( $(date +%s) - START ))s, guest memory: ${MEM} MiB, peak host memory (PSS) of node: ${PEAK} MiB"
