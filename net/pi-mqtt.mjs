// Two Raspberry Pi OS nodes on one virtual switch: "gateway" runs an MQTT broker and a subscriber,
// "sensor" publishes readings. Both open the same system image; each keeps its own writes in memory.
//   UNKERNEL=/path/to/unkernel KERNEL=/path/to/kernel.wasm IMG=out/rpios-node.ext4 node net/pi-mqtt.mjs
import { readFileSync } from 'node:fs';
import { VirtualSwitch } from './switch.mjs';

const { createKernel, openDisk } = await import(process.env.UNKERNEL + '/js/node.ts');
const kernel = readFileSync(process.env.KERNEL);
const broker = readFileSync(new URL('../examples/mqtt/mqttlite.py', import.meta.url)).toString('base64');
const MEM = +(process.env.MEM ?? 256);
const sw = new VirtualSwitch();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const t0 = Date.now(), at = () => ((Date.now() - t0) / 1000).toFixed(0) + 's';
const clean = (s) => s.replace(/\x1b\[[0-9;?]*[a-zA-Z]/g, '').replace(/\x1b\][^\x07]*\x07/g, '').replace(/[\r\0]/g, '');
let peakMB = 0;
setInterval(() => { try { peakMB = Math.max(peakMB, +readFileSync('/proc/self/smaps_rollup', 'utf8').match(/^Pss:\s+(\d+)/m)[1] / 1024); } catch {} }, 1000).unref();

async function node(name, n) {
  const vm = await createKernel({
    kernel, initrd: null, memoryMiB: MEM, memoryFallbackMiB: [], net: sw.port(name, [0x52, 0x54, 0, 0x0b, 1, n]),
    disks: [await openDisk(process.env.IMG, { snapshot: true })],
    cmdline: 'console=hvc0 loglevel=3 root=/dev/wda rw init=/usr/lib/systemd/systemd systemd.unit=multi-user.target systemd.show_status=0',
  });
  let out = ''; const dec = new TextDecoder();
  vm.onOutput((b) => { out += dec.decode(b, { stream: true }); });
  const until = async (text, limit, from = 0) => {
    const s = Date.now();
    while (!clean(out.slice(from)).includes(text)) { if (Date.now() - s > limit) throw new Error(`${name}: no "${text}"\n${clean(out).slice(-1500)}`); await sleep(200); }
  };
  // the node image logs root in on the console (scripts/pi-prepare.sh); the boot report ends with UKR-END
  await until('UKR-END', 300000);
  await until(':~# ', 60000);
  vm.write("\nbind 'set enable-bracketed-paste off' 2>/dev/null; stty -echo; PS1=''; export PATH=/usr/sbin:/usr/bin:/sbin:/bin\n");
  await sleep(2000);
  let seq = 0;
  const sh = async (cmd, limit = 90000) => {
    const id = ++seq, from = out.length;
    vm.write(`${cmd}\necho __END""${id}__\n`);
    await until(`__END${id}__`, limit, from);
    const s = clean(out.slice(from));
    return s.slice(0, s.indexOf(`__END${id}__`)).trim();
  };
  // wait until start-up has settled ("starting" is systemd's state until then)
  const state = await sh('i=0; while [ $i -lt 60 ]; do s=$(systemctl is-system-running 2>/dev/null); case $s in running|degraded) break;; esac; i=$((i+1)); sleep 3; done; echo "state=$s uptime=$(cut -d" " -f1 /proc/uptime)"', 400000);
  console.log(at(), name, 'booted:', state.match(/state=\S+ uptime=\S+/)?.[0]);
  await sh(`hostname ${name}; nmcli device set eth0 managed no; sleep 2; ip addr flush dev eth0; ip link set eth0 up; ip addr add 10.9.0.${n}/24 dev eth0`);
  // a misspelt SDK option is silently ignored (the default is 2048 MiB), so check what the node really got
  const total = +(await sh("awk '/MemTotal/{print int($2/1024)}' /proc/meminfo"));
  if (!(total > MEM * 0.8 && total <= MEM)) throw new Error(`${name}: asked for ${MEM} MiB, the node sees ${total} MiB`);
  return { sh, name };
}

const [gateway, sensor] = [await node('gateway', 1), await node('sensor', 2)];
for (const n of [gateway, sensor]) console.log(n.name, await n.sh("grep PRETTY /etc/os-release; ip -4 -o addr show eth0 | awk '{print $4}'; free -m | awk '/Mem/{print \"total\",$2,\"used\",$3,\"available\",$7}'"));
console.log('--- sensor pings gateway'); console.log(await sensor.sh('ping -c 3 -W 3 10.9.0.1 | tail -3'));
for (const n of [gateway, sensor]) {
  await n.sh('rm -f /tmp/m.b64');
  for (let i = 0; i < broker.length; i += 800) await n.sh(`echo ${broker.slice(i, i + 800)} >> /tmp/m.b64`);
  await n.sh('base64 -d /tmp/m.b64 > /tmp/mqttlite.py');
}
await gateway.sh('python3 /tmp/mqttlite.py broker > /tmp/broker.log 2>&1 & sleep 3');
await gateway.sh("python3 /tmp/mqttlite.py sub 127.0.0.1 'bench/#' 5 > /tmp/sub.log 2>&1 & sleep 3");
console.log('--- sensor publishes'); console.log(await sensor.sh('python3 /tmp/mqttlite.py pub 10.9.0.1 bench/sensor/temp 5'));
await sleep(4000);
console.log('--- gateway subscriber received'); console.log(await gateway.sh('cat /tmp/sub.log'));
console.log(at(), 'switch stats', JSON.stringify(sw.stats), `| two nodes of ${MEM} MiB, peak PSS of this node process: ${Math.round(peakMB)} MiB`);
process.exit(0);
