// Simulated peripherals on a node, used through the ordinary tools and libraries: the virtual board's GPIO chip
// (gpio-sim, set up by guest/board.sh) and an I2C device (i2c-stub at 0x48). The node installs i2c-tools and
// smbus2 from the internet through the bench router. Needs a kernel built with kernel/iot.config.
//   UNKERNEL=... KERNEL=tabboard-kernel.wasm IMG=out/rpios-node.ext4 node net/periph.mjs
import { readFileSync } from 'node:fs';
import { VirtualSwitch } from './switch.mjs';
import { nodeConsole, PI_CMDLINE } from './console.mjs';
import { attachRouter } from './router.mjs';

const { createKernel, openDisk, NetStack, directBackend } = await import(process.env.UNKERNEL + '/js/node.ts');
const MEM = +(process.env.MEM ?? 384);
const sw = new VirtualSwitch();
attachRouter(sw, { NetStack, backend: directBackend() });
const vm = await createKernel({
  kernel: readFileSync(process.env.KERNEL), initrd: null, cmdline: PI_CMDLINE, memoryMiB: MEM, memoryFallbackMiB: [],
  net: sw.port('node', [0x52, 0x54, 0, 0x0b, 5, 1]), disks: [await openDisk(process.env.IMG, { snapshot: true })],
});
const con = nodeConsole('node', (s) => vm.write(s));
vm.onOutput(con.feed);
const t0 = Date.now(), at = () => ((Date.now() - t0) / 1000).toFixed(0).padStart(4) + 's';
console.log(at(), 'ready', JSON.stringify(await con.piReady('10.9.0.8', MEM)));
const step = async (title, cmd, limit = 120000) => { const s = Date.now(); const out = await con.sh(cmd, limit); console.log(at(), `== ${title} (${((Date.now() - s) / 1000).toFixed(1)}s)\n${out.split('\n').slice(-12).join('\n')}`); return out; };
const [dev, chip] = (await con.sh('cat /run/tabboard/gpio')).trim().split(/\s+/);
const line = (n) => `/sys/devices/platform/${dev}/${chip}/sim_gpio${n}`;
await step('the virtual board', `systemctl is-active apt-daily.timer unattended-upgrades 2>&1 | tr '\n' ' '; echo; cat /run/tabboard/gpio; grep -E '^(Model|Revision)' /proc/cpuinfo; gpioinfo -c ${chip} 2>/dev/null | sed -n '1,4p'; dmesg | grep -i -E 'i2c|stub' | tail -4; ls /dev/i2c-* /sys/bus/i2c/devices 2>&1`);
await step('libgpiod: a program holds GPIO17 high, the bench reads it', `(gpioset -c ${chip} GPIO17=1 &) ; sleep 1.5; cat ${line(17)}/value; pkill gpioset; sleep 0.5`);
await step('edge events: gpiomon sees the bench toggle GPIO22', `(timeout 4 gpiomon -c ${chip} -n 2 GPIO22 > /tmp/mon.txt 2>&1 &) ; sleep 1; echo pull-up > ${line(22)}/pull; grep -i -E 'gpio|sim' /proc/interrupts | cut -c1-90; sleep 0.5; echo pull-down > ${line(22)}/pull; sleep 3; cat /tmp/mon.txt; dmesg | grep -c -i warning`);
await step('gpiozero LED and Button (default pin factory)', `cat > /tmp/g.py <<'PY'
import time
from gpiozero import LED, Button, Device
led = LED(17); btn = Button(27, pull_up=None, active_state=True)
print('pin factory', type(Device.pin_factory).__name__)
led.on(); time.sleep(0.2); print('led on, the bench sees', open('${line(17)}/value').read().strip())
led.off(); time.sleep(0.2); print('led off, the bench sees', open('${line(17)}/value').read().strip())
open('${line(27)}/pull', 'w').write('pull-up'); time.sleep(0.3); print('bench pulls GPIO27 up: pressed =', btn.is_pressed)
open('${line(27)}/pull', 'w').write('pull-down'); time.sleep(0.3); print('bench pulls it down: pressed =', btn.is_pressed)
PY
python3 /tmp/g.py 2>&1 | tail -6`);
await step('install i2c-tools and smbus2 from the internet', 'DEBIAN_FRONTEND=noninteractive apt-get -o Acquire::Retries=2 -o DPkg::Lock::Timeout=60 update -qq 2>&1 | tail -2; DEBIAN_FRONTEND=noninteractive apt-get install -o DPkg::Lock::Timeout=60 -y -qq --no-install-recommends i2c-tools python3-smbus2 2>&1 | tail -2', 1800000);
await step('I2C: a register-based temperature sensor at 0x48', `i2cdetect -y 0 2>&1 | sed -n '1p;6p'; i2cset -y 0 0x48 0x00 0x1a20 w; i2cget -y 0 0x48 0x00 w; python3 -c "from smbus2 import SMBus; b = SMBus(0); w = b.read_word_data(0x48, 0); print('smbus2 reads', hex(w))" 2>&1 | tail -1`);
process.exit(0);
