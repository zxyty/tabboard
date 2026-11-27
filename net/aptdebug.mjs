// Watch an apt install through the bench router: apt runs in the background inside the node, and every
// 10 s we print its last lines, the node's TCP connections and processes, and the router's counters.
import { readFileSync } from 'node:fs';
import { VirtualSwitch } from './switch.mjs';
import { nodeConsole, PI_CMDLINE } from './console.mjs';
import { attachRouter } from './router.mjs';

const { createKernel, openDisk, NetStack, directBackend } = await import(process.env.UNKERNEL + '/js/node.ts');
const sw = new VirtualSwitch();
const logs = [];
const router = attachRouter(sw, { NetStack, backend: directBackend(), log: (m) => logs.push(m) });
const vm = await createKernel({
  kernel: readFileSync(process.env.KERNEL), initrd: null, cmdline: PI_CMDLINE, memoryMiB: 384, memoryFallbackMiB: [],
  net: sw.port('node', [0x52, 0x54, 0, 0x0b, 7, 1]), disks: [await openDisk(process.env.IMG, { snapshot: true })],
});
const con = nodeConsole('node', (s) => vm.write(s));
vm.onOutput(con.feed);
const t0 = Date.now(), at = () => ((Date.now() - t0) / 1000).toFixed(0).padStart(4) + 's';
console.log(at(), 'ready', JSON.stringify(await con.piReady('10.9.0.10', 384)));
await con.sh("(export DEBIAN_FRONTEND=noninteractive; apt-get -o DPkg::Lock::Timeout=60 update; echo UPDATE-EXIT=$?; apt-get -o DPkg::Lock::Timeout=60 install -y --no-install-recommends i2c-tools python3-smbus2; echo INSTALL-EXIT=$?) > /tmp/apt.log 2>&1 &");
let last = '';
for (let i = 0; i < 90; i++) {
  await new Promise((r) => setTimeout(r, 10000));
  const out = await con.sh("tail -n 2 /tmp/apt.log | cut -c1-140; echo '-- tcp'; ss -tn state established state syn-sent 2>/dev/null | tail -n +2 | awk '{print $1, $4, $5, $2, $3}' | head -5; echo '-- top'; ps -eo pcpu,stat,args --sort=-pcpu | sed -n '2,4p' | cut -c1-90", 60000);
  if (out !== last) { console.log(at(), '\n' + out); last = out; } else console.log(at(), '(no change)');
  console.log('   router', JSON.stringify(router.stats()), logs.slice(-2).join(' | '));
  if (/INSTALL-EXIT/.test(out)) break;
}
console.log((await con.sh('cat /tmp/apt.log | tail -n 15')).slice(-2000));
process.exit(0);
