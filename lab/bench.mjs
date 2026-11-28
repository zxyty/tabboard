// The bench: a project's nodes on one switch, deploying code, running apps, injecting faults and running tests.
// Runs the same under Node.js (lab/cli.mjs) and in the page. No imports beyond our own files.
import { parseFrame, describe } from '../net/frames.mjs';
import { Parts } from './parts.mjs';

const enc = new TextEncoder();
export function b64(text) {
  const b = enc.encode(text); let s = '';
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(s);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const hash = (s) => { let h = 5381; for (const c of s) h = (h * 33 + c.charCodeAt(0)) >>> 0; return h.toString(36); };
const atobText = (data) => new TextDecoder().decode(Uint8Array.from(atob(data), (c) => c.charCodeAt(0)));
const q = (s) => "'" + String(s).replace(/'/g, "'\\''") + "'";

export class Bench {
  /**
   * sw: VirtualSwitch; nodes: { name: { sh, putFile } } (net/console.mjs) for Linux nodes, or a PicoNode
   * (lab/pico.mjs, or its worker proxy) for nodes with "kind": "pico"; project: parsed project.json;
   * files: Map of project path -> text (the editor's buffers)
   */
  constructor({ sw, nodes, project, files }) {
    Object.assign(this, { sw, nodes, project, files });
    this.events = []; this.frames = []; this.listeners = new Set(); this.t0 = performance.now(); this.running = null;
    this.deployed = {};
    const names = { '10.9.0.254': 'router', ...Object.fromEntries(Object.entries(project.nodes).map(([n, d]) => [d.ip, n])) };
    this.nameOf = (ip) => names[ip] ?? ip;
    sw.onFrame = (frame, info) => this.capture(frame, info);
    // virtual parts on the nodes' simulated boards; connectPeriph() links each node's daemon
    this.parts = new Parts(project.parts ?? [], (kind, e) => this.emit(kind, e));
  }

  /** A node's peripheral daemon connected (guest/periphd.py over vsock): `send(obj)` writes to it. */
  connectPeriph(node, send) {
    this.parts.connect(node, send);
    return (m) => (m.t === 'uart' ? this.serial(node, m.data) : m.t === 'screen' ? this.screen(node, m) : this.parts.message(node, m));
  }

  /** A display part sent a new picture (e.g. an SSD1306 on a Pico): kept as the latest frame per screen and passed
   *  to listeners, but not put in the event log (frames are big and frequent). */
  screen(node, m) {
    (this.screens ??= {})[m.id] = { node, ...m };
    for (const fn of this.listeners) fn({ ...m, kind: 'screen', t: this.now(), node });   // m.t is the message type
  }

  isPico(name) { return this.project.nodes[name]?.kind === 'pico'; }
  /** The other end of a node's serial line: a Pico's "uart": "gateway" wires its UART0 to gateway's /dev/ttyTB0. */
  uartPeer(name) {
    const spec = this.project.nodes[name];
    if (spec?.uart) return spec.uart;
    return Object.keys(this.project.nodes).find((n) => this.project.nodes[n].uart === name) ?? null;
  }
  /** Bytes a node sent on its serial line: pass them to the peer, and log whole lines for the timeline. */
  serial(from, data, injected) {
    const to = this.uartPeer(from);
    if (to) this.parts.links[to]?.({ t: 'uart', data });
    const text = (this.serialBuf ??= {})[from] = (this.serialBuf[from] ?? '') + atobText(data);
    const lines = text.split('\n');
    this.serialBuf[from] = lines.pop().slice(-2000);
    for (const line of lines) {
      const text = line.replace(/\r$/, '').slice(0, 300);
      this.emit('serial', { node: from, to, text, injected: !!injected });
      // also a frame, so serial lines show up next to the network traffic
      const f = { t: this.now(), from, to: to ?? '', proto: 'UART', text, dropped: null, injected: !!injected };
      this.frames.push(f); if (this.frames.length > 3000) this.frames.splice(0, 1000);
      for (const fn of this.listeners) fn({ kind: 'frame', ...f });
    }
  }

  on(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  now() { return Math.round((performance.now() - this.t0) / 100) / 10; }
  emit(kind, data = {}) {
    const e = { t: this.now(), kind, ...data };
    this.events.push(e); if (this.events.length > 4000) this.events.splice(0, 1000);
    for (const fn of this.listeners) fn(e);
    return e;
  }

  capture(frame, info) {
    const p = parseFrame(frame);
    const dropped = info.dropped.length && !info.to.length ? info.dropped[0].reason : null;
    const f = { t: this.now(), from: info.from, to: info.to.join(',') || (p.dst ? this.nameOf(p.dst) : ''), proto: p.proto, text: describe(p), dropped };
    this.frames.push(f); if (this.frames.length > 3000) this.frames.splice(0, 1000);
    for (const fn of this.listeners) fn({ kind: 'frame', ...f });
    for (const m of p.mqtt ?? []) {
      if (m.type !== 'PUBLISH') continue;
      let seq; try { seq = JSON.parse(m.payload).seq; } catch {}
      this.emit('publish', { node: info.from, to: this.nameOf(p.dst), topic: m.topic, qos: m.qos, seq, dropped });
    }
  }

  /** Copy the node's files from the editor buffers into the node. */
  async deploy(name) {
    const n = this.project.nodes[name], con = this.nodes[name];
    if (this.isPico(name)) {
      for (const [dest, src] of Object.entries(n.files)) {
        if (!this.files.has(src)) throw new Error(`no file ${src} in the project`);
        await con.putFile(dest, this.files.get(src));
      }
      this.deployed[name] = Object.fromEntries(Object.values(n.files).map((src) => [src, this.files.get(src)]));
      this.emit('deploy', { node: name, files: Object.values(n.files) });
      return;
    }
    const dirs = [...new Set(Object.keys(n.files).map((d) => d.slice(0, d.lastIndexOf('/'))))];
    await con.sh(`mkdir -p ${dirs.join(' ')} /var/log/tb`);
    for (const [dest, src] of Object.entries(n.files)) {
      if (!this.files.has(src)) throw new Error(`no file ${src} in the project`);
      await con.putFile(dest, b64(this.files.get(src)));
    }
    this.deployed[name] = Object.fromEntries(Object.values(n.files).map((src) => [src, this.files.get(src)]));
    this.emit('deploy', { node: name, files: Object.values(n.files) });
  }
  /** Files changed in the editor since the last deploy, per node. */
  stale() {
    const out = {};
    for (const [name, n] of Object.entries(this.project.nodes)) {
      const changed = Object.values(n.files).filter((src) => this.deployed[name]?.[src] !== this.files.get(src));
      if (changed.length) out[name] = changed;
    }
    return out;
  }

  /** Install the node's apt packages once; a marker file keeps it from running again (saved with the node's disk). */
  async setup(name) {
    const pk = this.project.nodes[name].packages ?? [];
    if (!pk.length || this.setupDone?.[name]) return;
    const marker = `/var/lib/tabboard/setup-${hash(pk.join(' '))}`;
    this.emit('setup', { node: name, state: 'begin', packages: pk });
    const out = await this.nodes[name].sh(`if [ -f ${marker} ]; then echo cached; else export DEBIAN_FRONTEND=noninteractive; apt-get -o DPkg::Lock::Timeout=120 update -qq >/dev/null 2>&1; apt-get -o DPkg::Lock::Timeout=120 install -y -qq --no-install-recommends ${pk.join(' ')} >/tmp/tb-setup.log 2>&1 && mkdir -p /var/lib/tabboard && touch ${marker} && echo installed || { echo failed; tail -n 5 /tmp/tb-setup.log; }; fi`, 1200000);
    const ok = /cached|installed/.test(out);
    (this.setupDone ??= {})[name] = ok;
    this.emit('setup', { node: name, state: ok ? (out.includes('cached') ? 'cached' : 'installed') : 'failed', packages: pk, detail: ok ? '' : out.slice(-400) });
    if (!ok) throw new Error(`${name}: installing ${pk.join(' ')} failed: ${out.slice(-200)}`);
  }

  async start(name) {
    if (this.isPico(name)) { await this.nodes[name].start(); this.emit('app', { node: name, state: 'started' }); return; }
    const { run, before } = this.project.nodes[name];
    if (before) await this.nodes[name].sh(before, 120000);
    await this.nodes[name].sh(`${run} >> /var/log/tb/app.log 2>&1 & echo $! > /run/tb-app.pid`);
    this.emit('app', { node: name, state: 'started' });
  }
  async stop(name, quiet) {
    if (this.isPico(name)) await this.nodes[name].stop();
    else await this.nodes[name].sh('[ -f /run/tb-app.pid ] && kill $(cat /run/tb-app.pid) 2>/dev/null; rm -f /run/tb-app.pid; sleep 0.3; true');
    if (!quiet) this.emit('app', { node: name, state: 'stopped' });
  }
  async logs(name, lines = 40) {
    if (this.isPico(name)) return this.nodes[name].logs(lines);
    return this.nodes[name].sh(`tail -n ${lines} /var/log/tb/app.log 2>/dev/null`);
  }

  link(name, opts) {
    const port = this.sw.ports.find((p) => p.name === name);
    Object.assign(port, opts);
    this.emit('link', { node: name, up: port.up, loss: port.loss, delayMs: port.delayMs });
  }

  async received(expect) {
    const text = await this.nodes[expect.node].sh(`cat ${q(expect.file)} 2>/dev/null`);
    const seqs = [];
    this.recorded = [];
    for (const line of text.split('\n')) {
      try { const p = JSON.parse(JSON.parse(line).payload); if (Number.isInteger(p.seq)) { seqs.push(p.seq); this.recorded.push(p); } } catch {}
    }
    return seqs;
  }

  /** Is the node's app still running? (A Pico's main.py counts as running while its console shows no traceback.) */
  async isRunning(name) {
    if (this.isPico(name)) return !/Traceback/.test(await this.nodes[name].logs(30));
    return /alive/.test(await this.nodes[name].sh('[ -f /run/tb-app.pid ] && kill -0 $(cat /run/tb-app.pid) 2>/dev/null && echo alive; true'));
  }

  /** The physical world around the devices, as the project describes it ("plant"). Each quantity relaxes toward
   *  the value its inputs set, with a time constant, e.g. the pipe temperature follows the outdoor air, and the
   *  heater relay (an output the devices drive) pushes it up:
   *    { "id": "pipe_temp", "label": "管道实际温度", "start": 7.5, "follows": "air", "offset": 1.2,
   *      "boost": { "part": "heater", "by": 12 }, "tau": 25, "sensor": "pipe" }
   *  The sensor part (here the thermocouple) reads the quantity unless it is faulted. Recorded once a second. */
  startPlant() {
    this.stopPlant();
    const plant = this.project.plant ?? [];
    if (!plant.length) return;
    const state = Object.fromEntries(plant.map((p) => [p.id, p.start ?? this.parts.get(p.follows) ?? 0]));
    let last = performance.now(), lastEmit = 0;
    this.plantTimer = setInterval(() => {
      const now = performance.now(), dt = (now - last) / 1000; last = now;
      for (const p of plant) {
        const air = this.parts.get(p.follows) ?? 0, on = p.boost ? (this.parts.get(p.boost.part) ? 1 : 0) : 0;
        const target = air + (p.offset ?? 0) + on * (p.boost?.by ?? 0);
        state[p.id] += (target - state[p.id]) * Math.min(1, dt / (p.tau ?? 20));
        if (p.sensor) this.parts.set(p.sensor, Math.round(state[p.id] * 4) / 4, true);
      }
      if (now - lastEmit >= 1000) {
        lastEmit = now;
        for (const p of plant) this.emit('plant', { id: p.id, value: Math.round(state[p.id] * 100) / 100, air: this.parts.get(p.follows), boost: p.boost ? !!this.parts.get(p.boost.part) : undefined });
      }
    }, 250);
    this.plantState = state;
  }
  stopPlant() { clearInterval(this.plantTimer); this.plantTimer = null; }

  async step(s) {
    if (s.part && 'fault' in s) { this.parts.setFault(s.part, !!s.fault); return; }   // a sensor breaks (or is fixed)
    if (s.part && s.to !== undefined) {
      // a gradual change, e.g. the outdoor temperature falling: {"part": "air", "to": -6, "over": 30}
      const from = this.parts.get(s.part) ?? s.to, over = Math.max(0.5, s.over ?? 10), t0 = performance.now();
      this.emit('part', { id: s.part, value: from, set: true, ramp: { to: s.to, over } });
      for (let k = 0; ; k++) {
        const f = Math.min(1, (performance.now() - t0) / (over * 1000));
        this.parts.set(s.part, Math.round((from + (s.to - from) * f) * 100) / 100, true);
        if (f >= 1) break;
        await sleep(500);
      }
      this.emit('part', { id: s.part, value: s.to, set: true });
      return;
    }
    if (s.part) { this.parts.set(s.part, s.value); return; }
    if (s.serial) {
      // line noise / a stray message on a serial line, as if `s.serial` had sent it
      this.emit('fault', { node: s.serial, fault: 'serial', label: s.label ?? '串口干扰', state: 'begin' });
      this.serial(s.serial, b64(s.inject ?? '\u0000\u00ff#~garbage~\n'), true);
      this.emit('fault', { node: s.serial, fault: 'serial', label: s.label ?? '串口干扰', state: 'end' });
      return;
    }
    if (s.exec) {
      this.emit('fault', { node: s.node, fault: 'exec', label: s.label ?? s.exec, state: 'begin' });
      await this.nodes[s.node].sh(s.exec, 120000);
      this.emit('fault', { node: s.node, fault: 'exec', label: s.label ?? s.exec, state: 'end' });
      return;
    }
    if (s.start) {
      // "after": {"node": "gateway", "log": "listening on"} waits until that node's app has said it is ready
      if (s.after) {
        const end = performance.now() + (s.after.timeout ?? 120) * 1000;
        while (performance.now() < end && !(await this.logs(s.after.node, 40).catch(() => '')).includes(s.after.log)) await sleep(500);
      }
      return this.start(s.start);
    }
    if (s.stop) return this.stop(s.stop);
    if (s.restart) {
      this.emit('fault', { node: s.restart, fault: 'restart', state: 'begin', seconds: s.down });
      await this.stop(s.restart); await sleep((s.down ?? 3) * 1000); await this.start(s.restart);
      this.emit('fault', { node: s.restart, fault: 'restart', state: 'end' });
      return;
    }
    if (s.link) {
      const change = 'down' in s ? { up: false } : { loss: s.loss ?? 0, delayMs: s.delay ?? 0 };
      const fault = 'down' in s ? 'unplug' : s.loss ? 'loss' : 'delay';
      this.emit('fault', { node: s.link, fault, state: 'begin', seconds: s.down ?? s.for, ...change });
      this.link(s.link, change);
      await sleep((s.down ?? s.for ?? 3) * 1000);
      this.link(s.link, { up: true, loss: 0, delayMs: 0 });
      this.emit('fault', { node: s.link, fault, state: 'end' });
    }
  }

  /** Run one test: reset, deploy what changed, follow the steps on schedule, check the expectations.
   *  expect (one or a list):
   *    { node, file, seq: [first, last] }          every sequence number recorded in the file on that node
   *    { part, value, between: [from, to] }        the part reaches the value within that window (seconds)
   *    { part, value, never: true }                the part never takes that value */
  async runTest(test) {
    if (this.running) throw new Error('a test is already running');
    const names = Object.keys(this.project.nodes);
    const expects = Array.isArray(test.expect) ? test.expect : [test.expect];
    const recv = expects.find((x) => x.file);
    this.running = test.name;
    try {
      this.sw.heal();
      for (const n of names) await this.stop(n, true);
      if (recv) await this.nodes[recv.node].sh(`rm -f ${q(recv.file)}`);
      for (const n of names) if (this.isPico(n)) this.nodes[n].clearLogs(); else await this.nodes[n].sh(': > /var/log/tb/app.log 2>/dev/null; true');
      this.serialBuf = {};
      await Promise.all(names.map((n) => this.setup(n)));
      for (const n of names) if (this.stale()[n] || !this.deployed[n]) await this.deploy(n);
      for (const p of this.parts.list) p.fault = false;                       // a sensor broken by the last test works again
      for (const p of this.project.parts ?? []) if (p.value != null && this.parts.isInput(p.id)) this.parts.set(p.id, p.value, true);
      await sleep(300);
      this.t0 = performance.now(); this.events = []; this.frames = [];
      this.emit('test', { name: test.name, state: 'begin', expect: test.expect, ready: test.ready });
      this.startPlant();
      // `ready: { topic }` starts the scenario clock at the first message on that topic, so fault and
      // part times mean "N seconds into normal operation" however long the apps take to come up.
      // Start steps always run on the wall clock from the beginning of the test.
      let readyAt = 0;
      const startSteps = test.steps.filter((s) => s.start), later = test.steps.filter((s) => !s.start);
      const run = (list, base) => Promise.all(list.map((s) => sleep(Math.max(0, base + s.at - this.now()) * 1000).then(() => this.step(s))));
      const starting = run(startSteps, 0);
      if (test.ready) {
        const limit = performance.now() + (test.ready.timeout ?? 180) * 1000;
        const isReady = (e) => (e.kind === 'publish' && e.topic === test.ready.topic && !e.dropped) || (e.kind === 'serial' && e.node === test.ready.serial && !e.injected);
        while (!this.events.some(isReady)) {
          const what = test.ready.topic ?? `${test.ready.serial} 的串口`;
          if (performance.now() > limit) {
            await starting;
            const result = { name: test.name, pass: false, seconds: this.now(), readyAt: null,
              checks: [{ ready: what, pass: false, detail: `${test.ready.timeout ?? 180} 秒内 ${what} 上没有任何消息，系统没起来` }],
              received: [], missing: [], duplicates: 0 };
            this.emit('test', { name: test.name, state: 'end', ...result });
            return result;
          }
          await sleep(200);
        }
        readyAt = this.events.find(isReady).t;
        this.emit('ready', { topic: test.ready.topic ?? test.ready.serial, at: readyAt });
      }
      const all = Promise.all([starting, run(later, readyAt)]);
      let stepsDone = false; all.then(() => { stepsDone = true; });
      const want = []; if (recv) for (let i = recv.seq[0]; i <= recv.seq[1]; i++) want.push(i);
      let got = [];
      const partOk = (x) => {
        const hits = this.events.filter((e) => e.kind === 'part' && e.id === x.part && e.value === x.value).map((e) => e.t - readyAt);
        const inWindow = (t) => t >= (x.between?.[0] ?? 0) && t <= (x.between?.[1] ?? Infinity);
        if (x.never) return !hits.some(inWindow);
        return hits.some(inWindow);
      };
      // {plant, min, between}: the physical quantity never went below `min` in the window
      const plantLow = (x) => this.events.filter((e) => e.kind === 'plant' && e.id === x.plant && e.t - readyAt >= (x.between?.[0] ?? 0) && e.t - readyAt <= (x.between?.[1] ?? Infinity))
        .reduce((lo, e) => (lo && lo.value <= e.value ? lo : e), null);
      const plantOk = (x) => { const lo = plantLow(x); return !lo || lo.value >= x.min; };
      const lastWindow = readyAt + Math.max(0, ...expects.map((x) => x.between?.[1] ?? 0));
      const deadline = performance.now() + (test.timeout ?? 40) * 1000;
      while (performance.now() < deadline) {
        await sleep(1500);
        if (recv) {
          const before = got.length;
          got = await this.received(recv);
          if (got.length !== before) this.emit('received', { node: recv.node, count: got.length, last: this.recorded.slice(-5) });
        }
        // `never` and `between` can only be judged once their window has passed
        if (stepsDone && this.now() >= lastWindow && want.every((s) => got.includes(s)) && expects.filter((x) => x.part).every(partOk)) break;
      }
      await all;
      this.stopPlant();
      const missing = want.filter((s) => !got.includes(s));
      // {node, alive: true}: the node's app is still running at the end (it did not crash)
      const aliveNow = {};
      for (const x of expects.filter((e) => e.alive)) aliveNow[x.node] = await this.isRunning(x.node);
      const checks = expects.map((x) => {
        const base = { promise: x.promise };
        if (x.plant) { const lo = plantLow(x); return { ...base, plant: x.plant, min: x.min, between: x.between, pass: plantOk(x), lowest: lo && { value: lo.value, t: lo.t } }; }
        if (x.alive) return { ...base, node: x.node, alive: true, pass: aliveNow[x.node] };
        if (x.part) return { ...base, part: x.part, value: x.value, between: x.between, never: x.never, pass: partOk(x) };
        return { ...base, node: x.node, file: x.file, pass: missing.length === 0 };
      });
      const result = { name: test.name, pass: checks.every((c) => c.pass), seconds: this.now(), readyAt, checks,
        received: [...new Set(got)].sort((a, b) => a - b), missing, duplicates: got.length - new Set(got).size };
      this.emit('test', { name: test.name, state: 'end', ...result });
      return result;
    } finally {
      this.stopPlant();
      for (const n of names) await this.stop(n, true).catch(() => {});
      this.sw.heal();
      this.running = null;
    }
  }
}
