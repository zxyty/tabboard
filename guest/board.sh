#!/bin/sh
# Tabboard virtual board, set up at boot (tabboard-board.service). Needs a kernel built with kernel/iot.config.
#  - a GPIO chip with the 28 lines of the 40-pin header (GPIO0..GPIO27), made with gpio-sim: programs use it
#    through /dev/gpiochip0 like on a Raspberry Pi 4; the bench drives inputs and reads outputs through sysfs
#  - board information in /proc/cpuinfo, which gpiozero and similar libraries look up. It says plainly that
#    this is a virtual board with the Raspberry Pi 4 pin layout.
SIM=/sys/kernel/config/gpio-sim
mountpoint -q /sys/kernel/config || mount -t configfs none /sys/kernel/config
if [ -d "$SIM" ] && [ ! -d "$SIM/board" ]; then
  mkdir -p "$SIM/board/gpio-bank0"
  echo 28 > "$SIM/board/gpio-bank0/num_lines"
  i=0; while [ $i -lt 28 ]; do mkdir -p "$SIM/board/gpio-bank0/line$i"; echo "GPIO$i" > "$SIM/board/gpio-bank0/line$i/name"; i=$((i+1)); done
  echo 1 > "$SIM/board/live"
fi
mkdir -p /run/tabboard
if [ -f "$SIM/board/dev_name" ]; then
  printf '%s %s\n' "$(cat $SIM/board/dev_name)" "$(cat $SIM/board/gpio-bank0/chip_name)" > /run/tabboard/gpio
fi
if ! grep -q '^Revision' /proc/cpuinfo; then
  { cat /proc/cpuinfo
    printf 'Hardware\t: Tabboard virtual board\nRevision\t: c03114\nSerial\t\t: 000000007ab0a2d0\nModel\t\t: Tabboard virtual board (Raspberry Pi 4 Model B pin layout)\n'
  } > /run/tabboard/cpuinfo
  mount --bind /run/tabboard/cpuinfo /proc/cpuinfo
fi
