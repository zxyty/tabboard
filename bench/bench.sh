#!/bin/sh
# Same three workloads everywhere, three rounds (needs busybox and /proc).
# "procs" checks that the 200 programs really started as processes.
pc(){ awk '/^processes/{print $2}' /proc/stat; }; up(){ cut -d' ' -f1 /proc/uptime; }
r=1; while [ $r -le 3 ]; do
  a=$(up); i=0; while [ $i -lt 100000 ]; do i=$((i+1)); done
  b=$(up); dd if=/dev/zero bs=1M count=32 2>/dev/null | sha256sum >/dev/null
  c=$(up); p0=$(pc); i=0; while [ $i -lt 200 ]; do /bin/busybox true; i=$((i+1)); done
  d=$(up); p1=$(pc)
  echo "R$r loop $a $b sha $c spawn $d procs $((p1-p0))"; r=$((r+1))
done
