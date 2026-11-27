// Two Raspberry Pi OS nodes on one virtual switch: "gateway" runs an MQTT broker and a subscriber,
// "sensor" publishes readings. Both open the same system image; each keeps its own writes in memory.
//   UNKERNEL=/path/to/unkernel KERNEL=/path/to/kernel.wasm IMG=out/rpios-node.ext4 node net/pi-mqtt.mjs
import { readFileSync } from 'node:fs';
import { VirtualSwitch } from './switch.mjs';
import { nodeConsole, PI_CMDLINE } from './console.mjs';

const { createKernel, openDisk } = await import(process.env.UNKERNEL + '/js/node.ts');
const kernel = readFileSync(process.env.KERNEL);
const mqtt = readFileSync(new URL('../examples/mqtt/mqttlite.py', import.meta.url)).toString('base64');
const MEM = +(process.env.MEM ?? 256);
const sw = new VirtualSwitch();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const t0 = Date.now(), at = () => ((Date.now() - t0) / 1000).toFixed(0) + 's';
let peakMB = 0;
setInterval(() => { try { peakMB = Math.max(peakMB, +readFileSync('/proc/self/smaps_rollup', 'utf8').match(/^Pss:\s+(\d+)/m)[1] / 1024); } catch {} }, 1000).unref();

async function node(name, n) {
  const vm = await createKernel({
    kernel, initrd: null, cmdline: PI_CMDLINE, memoryMiB: MEM, memoryFallbackMiB: [],
    net: sw.port(name, [0x52, 0x54, 0, 0x0b, 1, n]), disks: [await openDisk(process.env.IMG, { snapshot: true })],
  });
  const con = nodeConsole(name, (s) => vm.write(s));
  vm.onOutput(con.feed);
  const info = await con.piReady(`10.9.0.${n}`, MEM);
  console.log(at(), name, `ready: start-up settled at ${info.bootSeconds}s of node uptime, ${info.totalMiB} MiB total`);
  return con;
}

const [gateway, sensor] = [await node('gateway', 1), await node('sensor', 2)];
for (const n of [gateway, sensor]) console.log(n.name, await n.sh("grep PRETTY /etc/os-release; ip -4 -o addr show eth0 | awk '{print $4}'; free -m | awk '/Mem/{print \"used\",$3,\"available\",$7}'"));
console.log('--- sensor pings gateway'); console.log(await sensor.sh('ping -c 3 -W 3 10.9.0.1 | tail -3'));
for (const n of [gateway, sensor]) await n.putFile('/tmp/mqttlite.py', mqtt);
await gateway.sh('python3 /tmp/mqttlite.py broker > /tmp/broker.log 2>&1 & sleep 3');
await gateway.sh("python3 /tmp/mqttlite.py sub 127.0.0.1 'bench/#' 5 > /tmp/sub.log 2>&1 & sleep 3");
console.log('--- sensor publishes'); console.log(await sensor.sh('python3 /tmp/mqttlite.py pub 10.9.0.1 bench/sensor/temp 5'));
await sleep(4000);
const got = await gateway.sh('cat /tmp/sub.log');
console.log('--- gateway subscriber received'); console.log(got);
const count = (got.match(/"seq": /g) ?? []).length;
console.log(at(), 'switch stats', JSON.stringify(sw.stats), `| two nodes of ${MEM} MiB, peak PSS of this node process: ${Math.round(peakMB)} MiB`);
console.log(count === 5 ? 'PASS: 5 of 5 messages' : `FAIL: ${count} of 5 messages`);
process.exit(count === 5 ? 0 : 1);
