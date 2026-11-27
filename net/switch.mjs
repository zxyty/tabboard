// A learning Ethernet switch between unkernel nodes. Plain JavaScript with no imports, so the same file runs
// under Node.js and in a page. A port is an unkernel NetDevice: pass it as createKernel({ net: port }).
// Every port can be unplugged, slowed down or made lossy; `onFrame` sees every frame and what happened to it.
const key = (b, at) => Array.from(b.subarray(at, at + 6), (x) => x.toString(16).padStart(2, '0')).join(':');

// small seeded generator, so a lossy run can be repeated
function rng(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

export class VirtualSwitch {
  constructor({ seed = 1 } = {}) {
    this.ports = []; this.table = new Map(); this.random = rng(seed);
    this.stats = { frames: 0, flooded: 0, dropped: 0 };
    /** (frame, { from, to: [names], dropped: [{ to, reason }] }) for every frame a port sends */
    this.onFrame = null;
  }

  /** A new port. `mac` is six bytes and must be unique on this switch. */
  port(name, mac) {
    const sw = this;
    const p = {
      name, mac: Uint8Array.from(mac), kernel: null,
      up: true, loss: 0, delayMs: 0,
      attach(kernel) { this.kernel = kernel; },
      send(frame) { sw.forward(this, frame); },
      close() { this.kernel = null; },
    };
    if (this.ports.some((q) => key(q.mac, 0) === key(p.mac, 0))) throw new Error('duplicate MAC on switch');
    this.ports.push(p);
    return p;
  }

  /** Back to a plain cable on every port. */
  heal() { for (const p of this.ports) Object.assign(p, { up: true, loss: 0, delayMs: 0 }); }

  forward(from, frame) {
    if (frame.length < 14) return;
    this.stats.frames++;
    const info = { from: from.name, to: [], dropped: [] };
    if (!from.up) {
      this.stats.dropped++; info.dropped.push({ to: null, reason: 'unplugged' });
      this.onFrame?.(frame, info);
      return;
    }
    this.table.set(key(frame, 6), from);
    const known = frame[0] & 1 ? undefined : this.table.get(key(frame, 0)); // bit 0: broadcast / multicast
    if (!known) this.stats.flooded++;
    for (const to of known ? [known] : this.ports) {
      if (to === from || !to.kernel) continue;
      if (!to.up) { info.dropped.push({ to: to.name, reason: 'unplugged' }); continue; }
      const loss = Math.max(from.loss, to.loss);
      if (loss && this.random() < loss) { info.dropped.push({ to: to.name, reason: 'loss' }); continue; }
      info.to.push(to.name);
      const copy = frame.slice(), delay = from.delayMs + to.delayMs;
      // deliver on a later turn: a node must not re-enter while another is still inside send()
      if (delay) setTimeout(() => to.kernel?.receiveFrame(copy), delay);
      else queueMicrotask(() => to.kernel?.receiveFrame(copy));
    }
    if (info.dropped.length) this.stats.dropped++;
    this.onFrame?.(frame, info);
  }
}
