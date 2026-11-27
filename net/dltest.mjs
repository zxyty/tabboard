// Download test through the bench router: the same file several times, with a stall watchdog per transfer.
import { readFileSync } from 'node:fs';
import { VirtualSwitch } from './switch.mjs';
import { nodeConsole, PI_CMDLINE } from './console.mjs';
import { attachRouter } from './router.mjs';

const { createKernel, openDisk, NetStack, directBackend } = await import(process.env.UNKERNEL + '/js/node.ts');
const sw = new VirtualSwitch();
const logs = [];
const router = attachRouter(sw, { NetStack, backend: directBackend(), log: (m) => logs.push(m) });
let frames = { toRouter: 0, fromRouter: 0, bytesFrom: 0 };
sw.onFrame = (f, info) => { if (info.from === 'router') { frames.fromRouter++; frames.bytesFrom += f.length; } else if (info.to.includes('router')) frames.toRouter++; };
const vm = await createKernel({
  kernel: readFileSync(process.env.KERNEL), initrd: null, cmdline: PI_CMDLINE, memoryMiB: 384, memoryFallbackMiB: [],
  net: sw.port('node', [0x52, 0x54, 0, 0x0b, 6, 1]), disks: [await openDisk(process.env.IMG, { snapshot: true })],
});
const con = nodeConsole('node', (s) => vm.write(s));
vm.onOutput(con.feed);
const t0 = Date.now(), at = () => ((Date.now() - t0) / 1000).toFixed(0).padStart(4) + 's';
console.log(at(), 'ready', JSON.stringify(await con.piReady('10.9.0.9', 384)));
setInterval(() => console.log(at(), 'frames', JSON.stringify(frames), 'stacks', JSON.stringify(router.stats())), 15000).unref();
const URL_ = process.env.DL ?? 'http://deb.debian.org/debian/pool/main/m/mosquitto/mosquitto_2.0.21-1_arm64.deb';
for (let i = 1; i <= 4; i++) {
  const out = await con.sh(`curl -s -o /dev/null --max-time 120 -w "%{http_code} %{size_download} bytes %{time_total}s %{speed_download}B/s" ${URL_} ; echo " exit=$?"`, 200000);
  console.log(at(), `download ${i}:`, out.split('\n').pop());
}
console.log(at(), 'big file:', (await con.sh('curl -s -o /dev/null --max-time 300 -w "%{http_code} %{size_download} %{time_total}s %{speed_download}B/s" http://deb.debian.org/debian/dists/trixie/main/binary-arm64/Packages.xz; echo " exit=$?"', 400000)).split('\n').pop());
console.log('router log:', logs.slice(-10).join(' | '));
process.exit(0);
