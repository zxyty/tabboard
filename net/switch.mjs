// A learning Ethernet switch between unkernel nodes. Plain JavaScript with no imports, so the same file runs
// under Node.js and in a page. A port is an unkernel NetDevice: pass it as createKernel({ net: port }).
const key = (b, at) => Array.from(b.subarray(at, at + 6), (x) => x.toString(16).padStart(2, '0')).join(':');

export class VirtualSwitch {
  constructor() { this.ports = []; this.table = new Map(); this.stats = { frames: 0, flooded: 0, dropped: 0 }; }

  /** A new port. `mac` is six bytes and must be unique on this switch. */
  port(name, mac) {
    const sw = this;
    const p = {
      name, mac: Uint8Array.from(mac), kernel: null, up: true,
      attach(kernel) { this.kernel = kernel; },
      send(frame) { sw.forward(this, frame); },
      close() { this.kernel = null; },
    };
    if (this.ports.some((q) => key(q.mac, 0) === key(p.mac, 0))) throw new Error('duplicate MAC on switch');
    this.ports.push(p);
    return p;
  }

  forward(from, frame) {
    if (frame.length < 14 || !from.up) { this.stats.dropped++; return; }
    this.stats.frames++;
    this.table.set(key(frame, 6), from);
    const known = frame[0] & 1 ? undefined : this.table.get(key(frame, 0)); // bit 0: broadcast / multicast
    if (!known) this.stats.flooded++;
    for (const to of known ? [known] : this.ports) {
      if (to === from || !to.up || !to.kernel) continue;
      // deliver on a later turn: a node must not re-enter while another is still inside send()
      const copy = frame.slice();
      queueMicrotask(() => to.kernel?.receiveFrame(copy));
    }
  }
}
