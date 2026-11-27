#!/bin/bash
# Make a node image from out/rpios.ext4. Run as root (it loop-mounts a copy). The original is not modified.
#   TRIM=0  keep every service (only the fstab change and the boot report)
set -euo pipefail
HERE=$(cd "$(dirname "$0")/.." && pwd); OUT=${OUT:-$HERE/out}
SRC=$OUT/rpios.ext4; DST=$OUT/rpios-node.ext4
[ -f "$SRC" ] || { echo "no $SRC: run scripts/pi-image.sh first" >&2; exit 1; }
cp --sparse=always "$SRC" "$DST"
M=$(mktemp -d); mount -o loop "$DST" "$M"; trap 'umount "$M"; rmdir "$M"' EXIT
# 1. the two Raspberry Pi partitions do not exist here
sed -i '/^PARTUUID=/s/^/# tabboard: no Pi partitions here  /' "$M/etc/fstab"
# 2. a boot report, printed on the console once start-up has settled
install -m 755 "$HERE/guest/report.sh" "$M/usr/local/bin/tabboard-report.sh"
install -m 644 "$HERE/guest/tabboard-report.service" "$M/etc/systemd/system/tabboard-report.service"
mkdir -p "$M/etc/systemd/system/multi-user.target.wants"
ln -sf ../tabboard-report.service "$M/etc/systemd/system/multi-user.target.wants/tabboard-report.service"
# 3. root is logged in on the virtual console, so a script (or you) can drive the node. The console is only
#    reachable by whoever runs the emulator; set CONSOLE_LOGIN=0 to keep the normal login prompt
if [ "${CONSOLE_LOGIN:-1}" = 1 ]; then
  mkdir -p "$M/etc/systemd/system/serial-getty@hvc0.service.d"
  printf '[Service]
ExecStart=
ExecStart=-/usr/sbin/agetty --autologin root --keep-baud 115200,57600,38400,9600 - xterm
' > "$M/etc/systemd/system/serial-getty@hvc0.service.d/autologin.conf"
fi
# 4. services that wait for hardware or a network this virtual node does not have
if [ "${TRIM:-1}" = 1 ]; then
  for u in systemd-networkd-wait-online.service userconfig.service rpi-eeprom-update.service dev-zram0.swap systemd-zram-setup@zram0.service; do
    ln -sf /dev/null "$M/etc/systemd/system/$u"
  done
  touch "$M/etc/cloud/cloud-init.disabled"
fi
echo "wrote $DST (TRIM=${TRIM:-1})"
