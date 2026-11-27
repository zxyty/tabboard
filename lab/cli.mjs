// Run a project's tests headless, for CI. Exit code 0 only if every test passed.
//   UNKERNEL=/path/to/unkernel KERNEL=/path/to/kernel.wasm IMG=out/rpios-node.ext4 \
//     node lab/cli.mjs projects/greenhouse [tests/x.json ...] [--use sensor/app.py=other.py] [--json result.json]
import { readFileSync, writeFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { VirtualSwitch } from '../net/switch.mjs';
import { nodeConsole, PI_CMDLINE } from '../net/console.mjs';
import { Bench } from './bench.mjs';
import { lineReader, PERIPH_PORT } from './parts.mjs';
import { attachRouter } from '../net/router.mjs';

const args = process.argv.slice(2);
const opt = (name) => { const i = args.indexOf(name); return i < 0 ? null : args.splice(i, 2)[1]; };
const uses = []; for (let u; (u = opt('--use'));) uses.push(u);
const jsonOut = opt('--json');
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
for (const [name, spec] of Object.entries(project.nodes)) {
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
bench.on((e) => {
  if (e.kind === 'frame') return;
  const d = { ...e }; delete d.t; delete d.kind;
  console.log(`      ${String(e.t).padStart(5)}  ${e.kind.padEnd(7)} ${JSON.stringify(d)}`);
});
const results = [];
for (const t of tests) {
  console.log(at(), '== test', t.file, '-', t.name);
  const r = await bench.runTest(t);
  results.push({ file: t.file, ...r });
  console.log(at(), r.pass ? 'PASS' : 'FAIL', t.name, `received ${r.received.length}, missing [${r.missing}], duplicates ${r.duplicates}`);
  if (!r.pass) for (const name of Object.keys(project.nodes)) console.log(`---- ${name} log\n` + (await bench.logs(name, 15)));
}
if (jsonOut) writeFileSync(jsonOut, JSON.stringify(results, null, 2));
console.log(results.map((r) => `${r.pass ? 'PASS' : 'FAIL'}  ${r.file}`).join('\n'));
process.exit(results.every((r) => r.pass) ? 0 : 1);
