// Run a project's tests headless, for CI. Exit code 0 only if every test passed.
//   UNKERNEL=/path/to/unkernel KERNEL=/path/to/kernel.wasm IMG=out/rpios-node.ext4 \
//     node lab/cli.mjs projects/greenhouse [tests/x.json ...] [--use sensor/app.py=other.py] [--json result.json]
import { readFileSync, writeFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { VirtualSwitch } from '../net/switch.mjs';
import { nodeConsole, PI_CMDLINE } from '../net/console.mjs';
import { Bench } from './bench.mjs';
import { lineReader, PERIPH_PORT } from './parts.mjs';
import { attachRouter } from '../net/router.mjs';
import { evidenceChains } from './evidence.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const opt = (name) => { const i = args.indexOf(name); return i < 0 ? null : args.splice(i, 2)[1]; };
const uses = []; for (let u; (u = opt('--use'));) uses.push(u);
const jsonOut = opt('--json');
// --record FILE: everything each scenario recorded (events, frames, screen pictures, logs, evidence), for the page
// to replay without booting anything: web/index.html?project=...&runs=URL
const recordOut = opt('--record');
const dir = args.shift();
if (!dir) { console.error('usage: node lab/cli.mjs PROJECT_DIR [TEST ...] [--use FILE=REPLACEMENT] [--json OUT]'); process.exit(2); }
const project = JSON.parse(readFileSync(path.join(dir, 'project.json'), 'utf8'));
const files = new Map();
const walk = (d) => { for (const n of readdirSync(path.join(dir, d))) { const rel = d ? `${d}/${n}` : n; if (statSync(path.join(dir, rel)).isDirectory()) walk(rel); else files.set(rel, readFileSync(path.join(dir, rel), 'utf8')); } };
walk('');
for (const u of uses) { const [k, v] = u.split('='); if (!files.has(k)) throw new Error(`--use: no ${k} in the project`); files.set(k, readFileSync(v, 'utf8')); }
const tests = (args.length ? args : project.tests).map((t) => ({ file: t, ...JSON.parse(files.get(t)) }));

const { createKernel, openDisk, NetStack, directBackend } = await import(path.join(process.env.UNKERNEL, 'js/node.ts'));
const kernel = readFileSync(process.env.KERNEL);
const MEM = +(process.env.MEM ?? 256);
const sw = new VirtualSwitch({ seed: +(process.env.SEED ?? 1) });
const t0 = Date.now(), at = () => ((Date.now() - t0) / 1000).toFixed(0).padStart(4) + 's';
const nodes = {}, vms = {};
if (process.env.INTERNET !== '0') attachRouter(sw, { NetStack, backend: directBackend() });
let n = 0;
const picos = {};
for (const [name, spec] of Object.entries(project.nodes)) {
  if (spec.kind === 'pico') {
    // a microcontroller: MicroPython on an emulated RP2040, no Linux and no network port (its UART is wired)
    const { PicoNode, picoWiring } = await import('./pico.mjs');
    const dir = process.env.PICO_DIR ?? path.join(ROOT, 'out/pico');
    const rp = await import(pathToFileURL(path.join(ROOT, 'web/node_modules/rp2040js/dist/esm/index.js')).href);
    const node = new PicoNode({ rp, bootrom: readFileSync(path.join(dir, 'bootrom-b1.bin')), firmware: readFileSync(path.join(dir, 'micropython-pico.uf2')), wiring: picoWiring(project.parts ?? [], name) });
    picos[name] = node;
    nodes[name] = { con: node, ready: node.boot() };
    continue;
  }
  n++;
  const vm = await createKernel({
    kernel, initrd: null, cmdline: PI_CMDLINE, memoryMiB: MEM, memoryFallbackMiB: [],
    net: sw.port(name, [0x52, 0x54, 0, 0x0b, 3, n]), disks: [await openDisk(process.env.IMG, { snapshot: true })],
  });
  const con = nodeConsole(name, (s) => vm.write(s));
  vm.onOutput(con.feed);
  vms[name] = vm;
  nodes[name] = { con, ready: con.piReady(spec.ip, MEM) };
}
for (const [name, { ready }] of Object.entries(nodes)) console.log(at(), name, 'ready', JSON.stringify(await ready));
const bench = new Bench({ sw, nodes: Object.fromEntries(Object.entries(nodes).map(([k, v]) => [k, v.con])), project, files });
for (const [name, vm] of Object.entries(vms)) {
  vm.vsock.listen(PERIPH_PORT, async (conn) => {
    const w = conn.writable.getWriter(), enc = new TextEncoder();
    const feed = lineReader(bench.connectPeriph(name, (m) => w.write(enc.encode(JSON.stringify(m) + '\n'))));
    for await (const chunk of conn.readable) feed(chunk);
    bench.parts.disconnect(name);
  });
}
for (const [name, node] of Object.entries(picos)) {
  node.onBoard = bench.connectPeriph(name, (m) => node.board.message(m));
  node.board.hello();
}
let screens = [];
const records = [];
bench.on((e) => {
  if (e.kind === 'test' && e.state === 'begin') screens = [];          // the bench clock restarts with each test
  if (e.kind === 'screen') { screens.push({ t: e.t, id: e.id, fb: e.fb, on: e.on, invert: e.invert }); return; }
  if (e.kind === 'frame' || e.kind === 'gpio' || e.kind === 'plant') return;
  const d = { ...e }; delete d.t; delete d.kind;
  console.log(`      ${String(e.t).padStart(5)}  ${e.kind.padEnd(7)} ${JSON.stringify(d)}`);
});
const results = [];
for (const t of tests) {
  console.log(at(), '== test', t.file, '-', t.name);
  for (const p of Object.values(picos)) p.speed();
  const r = await bench.runTest(t);
  const speedOf = Object.fromEntries(Object.entries(picos).map(([n, p]) => [n, p.speed() ?? 0]));
  const speeds = Object.entries(speedOf).map(([n, s]) => `${n} ran at ${s.toFixed(2)}x real time`);
  // the physical model runs in real time; a microcontroller emulated far slower than that reacts late through no
  // fault of its code, so a failed physical promise then says more about the host's load than about the system
  const slow = Object.entries(speedOf).filter(([, s]) => s > 0 && s < 0.25).map(([n]) => n);
  if (slow.length && project.plant?.length) r.slowHost = slow;
  results.push({ file: t.file, ...r });
  console.log(at(), r.pass ? 'PASS' : 'FAIL', t.name, `received ${r.received.length}, missing [${r.missing}], duplicates ${r.duplicates}`, speeds.length ? `(${speeds.join(', ')})` : '');
  if (r.slowHost && !r.pass) console.log(`        ! ${slow.join(', ')} 模拟得比实时慢 4 倍以上（主机太忙），跟物理量有关的承诺这次判得不可靠，请在空闲时重跑`);
  const promiseText = Object.fromEntries((project.promises ?? []).map((p) => [p.id, p.text]));
  for (const c of r.checks) console.log(`        ${c.pass ? '✓' : '✗'} ${promiseText[c.promise] ?? c.promise ?? ''}  ${JSON.stringify({ ...c, pass: undefined, promise: undefined })}`);
  const logs = {};
  if (!r.pass || recordOut) for (const name of Object.keys(project.nodes)) logs[name] = await bench.logs(name, 40);
  const chains = evidenceChains({ project, test: t, result: r, events: bench.events, logs });
  if (!r.pass) {
    for (const name of Object.keys(project.nodes)) console.log(`---- ${name} log\n` + logs[name].split('\n').slice(-15).join('\n'));
    for (const chain of chains) {
      console.log(`---- evidence: ${promiseText[chain.promise] ?? chain.promise ?? 'check'}`);
      for (const s of chain.steps) console.log(`  ${s.broken ? '✗' : s.end ? '⇒' : '·'} ${String(s.t.toFixed(1)).padStart(6)}s [${s.lane}] ${s.text}${s.file ? `  (${s.file}:${s.line})` : ''}${s.data ? `  | ${s.data}` : ''}`);
    }
  }
  if (recordOut) records.push({ file: t.file, result: r, events: bench.events.slice(), frames: bench.frames.slice(), screens, logs, chains });
}
if (jsonOut) writeFileSync(jsonOut, JSON.stringify(results, null, 2));
if (recordOut) writeFileSync(recordOut, JSON.stringify({ project: project.name, recorded: new Date().toISOString(), uses, runs: records }));
console.log(results.map((r) => `${r.pass ? 'PASS' : 'FAIL'}  ${r.file}`).join('\n'));
process.exit(results.every((r) => r.pass) ? 0 : 1);
