// A node reaches the internet through the bench router: DNS, HTTPS, then installs real packages with apt.
//   UNKERNEL=/path/to/unkernel KERNEL=/path/to/kernel.wasm IMG=out/rpios-node.ext4 node net/internet.mjs
import { readFileSync } from 'node:fs';
import { VirtualSwitch } from './switch.mjs';
import { nodeConsole, PI_CMDLINE } from './console.mjs';
import { attachRouter } from './router.mjs';

const { createKernel, openDisk, NetStack, directBackend } = await import(process.env.UNKERNEL + '/js/node.ts');
const MEM = +(process.env.MEM ?? 512);
const sw = new VirtualSwitch();
const router = attachRouter(sw, { NetStack, backend: directBackend() });
let dropped = 0; sw.onFrame = (f, info) => { if (info.dropped.length) dropped++; };
const vm = await createKernel({
  kernel: readFileSync(process.env.KERNEL), initrd: null, cmdline: PI_CMDLINE, memoryMiB: MEM, memoryFallbackMiB: [],
  net: sw.port('node', [0x52, 0x54, 0, 0x0b, 4, 1]), disks: [await openDisk(process.env.IMG, { snapshot: true })],
});
const con = nodeConsole('node', (s) => vm.write(s));
vm.onOutput(con.feed);
const t0 = Date.now(), at = () => ((Date.now() - t0) / 1000).toFixed(0).padStart(4) + 's';
console.log(at(), 'ready', JSON.stringify(await con.piReady('10.9.0.7', MEM)));
const step = async (title, cmd, limit = 900000) => {
  const s = Date.now(); const out = await con.sh(cmd, limit);
  console.log(at(), `== ${title} (${((Date.now() - s) / 1000).toFixed(1)}s)\n${out.split('\n').slice(-8).join('\n')}`);
  return out;
};
await step('route and DNS', 'ip route | head -2; cat /etc/resolv.conf; getent hosts deb.debian.org archive.raspberrypi.com');
await step('HTTPS', 'python3 -c "import urllib.request as u; r = u.urlopen(\'https://www.raspberrypi.com/\', timeout=30); print(r.status, len(r.read()))"');
await step('apt-get update', 'apt-get update -o Acquire::Retries=2 2>&1 | tail -4');
await step('apt-get install', 'DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends mosquitto mosquitto-clients python3-paho-mqtt 2>&1 | tail -3');
await step('use them', "dpkg -l mosquitto python3-paho-mqtt | tail -2 | awk '{print $2, $3}'; mosquitto -h | head -1; python3 -c 'import paho.mqtt; print(\"paho\", paho.mqtt.__version__)'");
await step('the server itself is not reachable', 'python3 -c "import socket; s = socket.socket(); s.settimeout(5); s.connect((\'10.9.0.254\', 22))" 2>&1 | tail -1');
console.log(at(), 'router stats', JSON.stringify(router.stats()), 'dropped frames', dropped);
process.exit(0);
