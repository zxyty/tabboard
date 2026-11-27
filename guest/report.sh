#!/bin/sh
# Runs inside the node. The report is collected in a file first: the login prompt resets the console,
# which cuts off any writer that opened it earlier.
echo "UKR script-start $(cut -d' ' -f1 /proc/uptime)"
{
n=0; while [ $n -lt 20 ]; do s=$(systemctl is-system-running 2>/dev/null); [ "$s" = starting ] || break; n=$((n+1)); sleep 5; done
echo "UKR state=$s at $(cut -d' ' -f1 /proc/uptime)"
grep PRETTY_NAME /etc/os-release | sed 's/^/UKR /'; echo "UKR kernel $(uname -r) $(uname -m)"
echo "UKR failed units:"; systemctl --failed --no-legend --plain 2>&1 | awk '{print "UKR   " $1}'
echo "UKR running services: $(systemctl list-units --type=service --state=running --no-legend | wc -l)"
systemctl list-units --type=service --state=running --no-legend --plain | awk '{print $1}' | tr '\n' ' ' | sed 's/^/UKR   /'; echo
free -m | sed 's/^/UKR /'
python3 -c 'import sys, gpiozero, lgpio; print("UKR python", sys.version.split()[0], "- gpiozero and lgpio import")' 2>&1 | tail -1
echo UKR-END
} > /run/tabboard-report.txt 2>&1
cat /run/tabboard-report.txt > /dev/hvc0
