// The bench: a project's nodes on one switch, deploying code, running apps, injecting faults and running tests.
// Runs the same under Node.js (lab/cli.mjs) and in the page. No imports beyond our own files.
import { parseFrame, describe } from '../net/frames.mjs';

const enc = new TextEncoder();
export function b64(text) {
  const b = enc.encode(text); let s = '';
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(s);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const q = (s) => "'" + String(s).replace(/'/g, "'\\''") + "'";

export class Bench {
  /**
   * sw: VirtualSwitch; nodes: { name: { sh, putFile } } (net/console.mjs); project: parsed project.json;
   * files: Map of project path -> text (the editor's buffers)
   */
  constructor({ sw, nodes, project, files }) {
    Object.assign(this, { sw, nodes, project, files });
    this.events = []; this.frames = []; this.listeners = new Set(); this.t0 = performance.now(); this.running = null;
    this.deployed = {};
    const names = { '10.9.0.254': 'router', ...Object.fromEntries(Object.entries(project.nodes).map(([n, d]) => [d.ip, n])) };
    this.nameOf = (ip) => names[ip] ?? ip;
    sw.onFrame = (frame, info) => this.capture(frame, info);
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

  async start(name) {
    const { run } = this.project.nodes[name];
    await this.nodes[name].sh(`${run} >> /var/log/tb/app.log 2>&1 & echo $! > /run/tb-app.pid`);
    this.emit('app', { node: name, state: 'started' });
  }
  async stop(name, quiet) {
    await this.nodes[name].sh('[ -f /run/tb-app.pid ] && kill $(cat /run/tb-app.pid) 2>/dev/null; rm -f /run/tb-app.pid; sleep 0.3; true');
    if (!quiet) this.emit('app', { node: name, state: 'stopped' });
  }
  async logs(name, lines = 40) { return this.nodes[name].sh(`tail -n ${lines} /var/log/tb/app.log 2>/dev/null`); }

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

  async step(s) {
    if (s.start) return this.start(s.start);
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

  /** Run one test: reset, deploy what changed, follow the steps on schedule, check the expectation. */
  async runTest(test) {
    if (this.running) throw new Error('a test is already running');
    const names = Object.keys(this.project.nodes), e = test.expect;
    this.running = test.name;
    try {
      this.sw.heal();
      for (const n of names) await this.stop(n, true);
      await this.nodes[e.node].sh(`rm -f ${q(e.file)}`);
      for (const n of names) await this.nodes[n].sh(': > /var/log/tb/app.log 2>/dev/null; true');
      for (const n of names) if (this.stale()[n] || !this.deployed[n]) await this.deploy(n);
      this.t0 = performance.now(); this.events = []; this.frames = [];
      this.emit('test', { name: test.name, state: 'begin', expect: e });
      const steps = test.steps.map((s) => sleep(s.at * 1000).then(() => this.step(s)));
      const all = Promise.all(steps);
      let stepsDone = false; all.then(() => { stepsDone = true; });
      const want = []; for (let i = e.seq[0]; i <= e.seq[1]; i++) want.push(i);
      let got = [];
      const deadline = performance.now() + (test.timeout ?? 40) * 1000;
      while (performance.now() < deadline) {
        await sleep(1500);
        const before = got.length;
        got = await this.received(e);
        if (got.length !== before) this.emit('received', { node: e.node, count: got.length, last: this.recorded.slice(-5) });
        if (stepsDone && want.every((s) => got.includes(s))) break;
      }
      await all;
      const missing = want.filter((s) => !got.includes(s));
      const dupes = got.length - new Set(got).size;
      const result = { name: test.name, pass: missing.length === 0, seconds: this.now(), received: [...new Set(got)].sort((a, b) => a - b), missing, duplicates: dupes };
      this.emit('test', { name: test.name, state: 'end', ...result });
      return result;
    } finally {
      for (const n of names) await this.stop(n, true).catch(() => {});
      this.sw.heal();
      this.running = null;
    }
  }
}
