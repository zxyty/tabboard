// Boot MicroPython on the emulated Pico and check every bus from Python, through the same path the bench uses:
// project parts -> board messages -> PicoNode. Exit code 0 only if every check passes.
//   PICO_DIR=out/pico node lab/picotest.mjs        (run scripts/get-pico.sh first; needs web/node_modules)
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { PicoNode, picoWiring } from './pico.mjs';
import { Parts } from './parts.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dir = process.env.PICO_DIR ?? path.join(ROOT, 'out/pico');
const rp = await import(pathToFileURL(path.join(ROOT, 'web/node_modules/rp2040js/dist/esm/index.js')).href);
const t0 = Date.now(), T = () => ((Date.now() - t0) / 1000).toFixed(1).padStart(5) + 's';

const parts = [
  { id: 'air', node: 'probe', type: 'tmp102', bus: 0, addr: '0x48', sda: 4, scl: 5, value: 24.5 },
  { id: 'soil', node: 'probe', type: 'analog', pin: 26, dry: 2.8, wet: 1.2, value: 50 },
  { id: 'pipe', node: 'probe', type: 'max31855', bus: 0, cs: 17, value: 31.25 },
  { id: 'heater', node: 'probe', type: 'relay', pin: 15 },
];
const events = [];
const P = new Parts(parts, (kind, e) => events.push({ kind, ...e }));
let serialOut = '';
const node = new PicoNode({ rp, bootrom: readFileSync(path.join(dir, 'bootrom-b1.bin')), firmware: readFileSync(path.join(dir, 'micropython-pico.uf2')), wiring: picoWiring(parts, 'probe') });
node.onBoard = (m) => (m.t === 'uart' ? (serialOut += atob(m.data)) : P.message('probe', m));
P.connect('probe', (m) => node.board.message(m));

let failed = 0;
const check = (name, ok, got) => { console.log(T(), ok ? 'ok  ' : 'FAIL', name, got ?? ''); if (!ok) failed++; };
const run = async (code) => (await node.exec(code)).trim();

console.log(T(), 'boot', JSON.stringify(await node.boot()));
check('i2c scan sees the TMP102', (await run('from machine import I2C,Pin\ni=I2C(0,sda=Pin(4),scl=Pin(5))\nprint(i.scan())')) === '[72]');
check('i2c read 24.5 C', (await run('b=i.readfrom_mem(0x48,0,2)\nprint(((b[0]<<4)|(b[1]>>4))*0.0625)')) === '24.5');
P.set('air', -3.5);
check('i2c negative -3.5 C', (await run('b=i.readfrom_mem(0x48,0,2)\nr=(b[0]<<4)|(b[1]>>4)\nr=r-4096 if r&0x800 else r\nprint(r*0.0625)')) === '-3.5');
const soil = await run('from machine import ADC\nv=ADC(26).read_u16()*3.3/65535\nprint(round((2.8-v)/(2.8-1.2)*100))');
check('adc soil 50%', Math.abs(+soil - 50) <= 1, soil);
const spi = 'from machine import SPI,Pin\ns=SPI(0,sck=Pin(18),mosi=Pin(19),miso=Pin(16))\ncs=Pin(17,Pin.OUT,value=1)\ndef tc():\n cs(0); d=s.read(4); cs(1)\n v=int.from_bytes(d,"big")\n if v&0x10000: return None\n t=(v>>18)&0x3fff\n return (t-0x4000 if t&0x2000 else t)*0.25\nprint(tc())';
const spiOut = await run(spi + '\ncs(0)\nprint(s.read(4))\ncs(1)');
check('spi thermocouple 31.25 C', spiOut.split(/\s+/)[0] === '31.25', spiOut);
P.set('pipe', -2);
check('spi negative -2 C', (await run('print(tc())')) === '-2.0');
P.list.find((p) => p.id === 'pipe').fault = true; P.set('pipe', 0);
check('spi open-circuit fault', (await run('print(tc())')) === 'None');
await run('from machine import Pin\nh=Pin(15,Pin.OUT)\nh.on()');
check('relay on GP15 seen by the bench', P.get('heater') === 1);
await run('h.off()');
check('relay off', P.get('heater') === 0);
await run('from machine import UART\nu=UART(0,115200,tx=Pin(0),rx=Pin(1))\nu.write(b"T=21.5*3F\\n")\nimport time\ntime.sleep_ms(20)');
await new Promise((r) => setTimeout(r, 50));
check('uart tx reaches the bench', serialOut === 'T=21.5*3F\n', JSON.stringify(serialOut));
node.board.message({ t: 'uart', data: btoa('HEAT 1\n') });
check('uart rx from the bench', (await run('time.sleep_ms(20)\nprint(u.readline())')) === "b'HEAT 1\\n'");
await node.putFile('main.py', 'import time\nprint("main.py running")\nwhile True:\n    time.sleep(1)\n');
await node.start();
const t = Date.now(); while (!node.logs().includes('main.py running') && Date.now() - t < 10000) await new Promise((r) => setTimeout(r, 50));
check('main.py runs after reset', node.logs().includes('main.py running'));
await node.stop();
check('Ctrl-C stops it', /KeyboardInterrupt/.test(node.logs()), node.logs(3).replace(/\n/g, ' | '));
node.pico.stop();
console.log(failed ? `${failed} FAILED` : 'all passed');
process.exit(failed ? 1 : 0);
