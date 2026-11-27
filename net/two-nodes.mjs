// Two minimal nodes (the kernel's built-in busybox shell) on one virtual switch: ping, then a TCP exchange.
//   UNKERNEL=/path/to/unkernel KERNEL=/path/to/kernel.wasm node net/two-nodes.mjs
import { readFileSync } from 'node:fs';
import { VirtualSwitch } from './switch.mjs';

const { createKernel } = await import(process.env.UNKERNEL + '/js/node.ts');
const kernel = readFileSync(process.env.KERNEL);
const sw = new VirtualSwitch();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function node(name, n) {
  const vm = await createKernel({ kernel, net: sw.port(name, [0x52, 0x54, 0, 0x0b, 0, n]), memoryMiB: 128, memoryFallbackMiB: [], cmdline: 'console=hvc0 rdinit=/init' });
  let out = ''; const dec = new TextDecoder();
  vm.onOutput((b) => { out += dec.decode(b, { stream: true }); });
  let seq = 0;
  const sh = async (cmd, limit = 60000) => {
    const id = ++seq, from = out.length;
    // the marker is split in the typed text, so the echo of the command cannot match it
    vm.write(`${cmd}; echo __E""ND${id}__\n`);
    const t0 = Date.now();
    while (!out.slice(from).includes(`__END${id}__`)) { if (Date.now() - t0 > limit) throw new Error(`${name}: timeout: ${cmd}\n${out.slice(-600)}`); await sleep(100); }
    const s = out.slice(from, out.indexOf(`__END${id}__`, from)).replace(/\r/g, '').replace(/\x1b\[[0-9;?]*[a-zA-Z]/g, '');
    return s.slice(s.indexOf('\n') + 1).trim();
  };
  const t0 = Date.now(); while (!/[#$] ?$/.test(out.replace(/\x1b\[[0-9;?]*[a-zA-Z]/g, '').trimEnd() + ' ') && Date.now() - t0 < 30000) await sleep(100);
  await sh(`ip addr flush dev eth0 2>/dev/null; ip link set eth0 up && ip addr add 10.9.0.${n}/24 dev eth0`);
  const total = +(await sh("awk '/MemTotal/{print int($2/1024)}' /proc/meminfo"));
  if (!(total > 64 && total <= 128)) throw new Error(`${name}: asked for 128 MiB, the node sees ${total} MiB`);
  console.log(`${name}: ${total} MiB total`);
  return { vm, sh, name };
}

const a = await node('a', 1);
const b = await node('b', 2);
console.log('a:', await a.sh('ip -4 -o addr show eth0'));
console.log('b:', await b.sh('ip -4 -o addr show eth0'));
console.log('--- b pings a'); console.log(await b.sh('ping -c 4 -W 3 10.9.0.1'));
console.log('--- a pings b'); console.log(await a.sh('ping -c 4 -W 3 10.9.0.2'));
console.log('--- TCP: 4 MiB from a to b, compared by checksum');
await b.sh('(nc -l -p 5000 > /tmp/rx &) ; sleep 1');
console.log('sent    ', await a.sh('dd if=/dev/urandom of=/tmp/tx bs=1M count=4 2>/dev/null; read t0 x < /proc/uptime; nc -w 3 10.9.0.2 5000 < /tmp/tx; read t1 x < /proc/uptime; echo seconds-including-nc-wait $t0 $t1; sha256sum < /tmp/tx', 120000));
await sleep(3000);
console.log('received', await b.sh('wc -c < /tmp/rx; sha256sum < /tmp/rx'));
console.log('--- link down on port b, ping must fail');
sw.ports[1].up = false; console.log(await a.sh('ping -c 2 -W 2 10.9.0.2 | tail -2'));
sw.ports[1].up = true; console.log(await a.sh('ping -c 2 -W 2 10.9.0.2 | tail -2'));
console.log('switch stats', JSON.stringify(sw.stats));
process.exit(0);
