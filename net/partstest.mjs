// The bench drives a node's virtual parts over vsock while ordinary programs in the node use them:
// a TMP102 read with smbus2, a relay switched with gpiozero, a button read with gpiozero.
//   UNKERNEL=... KERNEL=tabboard-kernel.wasm IMG=out/rpios-node.ext4 node net/partstest.mjs
import { readFileSync } from 'node:fs';
import { VirtualSwitch } from './switch.mjs';
import { nodeConsole, PI_CMDLINE } from './console.mjs';
import { Parts, lineReader, PERIPH_PORT } from '../lab/parts.mjs';

const { createKernel, openDisk } = await import(process.env.UNKERNEL + '/js/node.ts');
const sw = new VirtualSwitch();
const t0 = Date.now(), at = () => ((Date.now() - t0) / 1000).toFixed(1).padStart(6) + 's';
const parts = new Parts([
  { id: 'probe', node: 'n', type: 'tmp102', bus: 0, addr: '0x48', value: 21.5 },
  { id: 'fan', node: 'n', type: 'relay', pin: 17 },
  { id: 'door', node: 'n', type: 'button', pin: 27, value: 0 },
], (kind, e) => console.log(at(), 'bench event', kind, JSON.stringify(e)));
const vm = await createKernel({
  kernel: readFileSync(process.env.KERNEL), initrd: null, cmdline: PI_CMDLINE, memoryMiB: 256, memoryFallbackMiB: [],
  net: sw.port('n', [0x52, 0x54, 0, 0x0b, 8, 1]), disks: [await openDisk(process.env.IMG, { snapshot: true })],
});
vm.vsock.listen(PERIPH_PORT, async (conn) => {
  const w = conn.writable.getWriter(), enc = new TextEncoder();
  parts.connect('n', (m) => w.write(enc.encode(JSON.stringify(m) + '\n')));
  const feed = lineReader((m) => parts.message('n', m));
  for await (const chunk of conn.readable) feed(chunk);
  parts.disconnect('n');
});
const con = nodeConsole('n', (s) => vm.write(s));
vm.onOutput(con.feed);
console.log(at(), 'ready', JSON.stringify(await con.piReady('10.9.0.11', 256)));
for (let i = 0; i < 60 && !parts.gpio.n; i++) await new Promise((r) => setTimeout(r, 500));
console.log(at(), 'daemon connected:', !!parts.gpio.n);
const py = (code) => con.sh(`python3 - <<'PY'\n${code}\nPY`, 60000);
console.log(at(), 'smbus2 reads the probe:', await py("from smbus2 import SMBus\nw = SMBus(0).read_word_data(0x48, 0)\nraw = ((w & 0xff) << 8 | w >> 8) >> 4\nprint(raw * 0.0625, 'C')"));
parts.set('probe', 30.25); await new Promise((r) => setTimeout(r, 800));
console.log(at(), 'after the bench sets 30.25 C:', await py("from smbus2 import SMBus\nw = SMBus(0).read_word_data(0x48, 0)\nprint((((w & 0xff) << 8 | w >> 8) >> 4) * 0.0625, 'C')"));
console.log(at(), 'gpiozero switches the relay on, then off:');
await py("from gpiozero import OutputDevice\nimport time\nfan = OutputDevice(17)\nfan.on(); time.sleep(0.5); fan.off(); time.sleep(0.5)");
await new Promise((r) => setTimeout(r, 600));
console.log(at(), 'relay state at the bench:', parts.get('fan'));
parts.set('door', 1); await new Promise((r) => setTimeout(r, 600));
console.log(at(), 'bench presses the button; gpiozero sees:', await py("from gpiozero import Button\nprint('pressed' if Button(27, pull_up=None, active_state=True).is_pressed else 'released')"));
process.exit(0);
