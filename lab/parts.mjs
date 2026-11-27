// Virtual parts wired to a node's simulated board, as a project declares them:
//   { "id": "probe", "node": "sensor", "type": "tmp102", "bus": 0, "addr": "0x48", "value": 21.5, "label": "温度探头" }
//   { "id": "fan", "node": "gateway", "type": "relay", "pin": 17, "label": "风扇" }      output, read from the board
//   { "id": "led", "node": "gateway", "type": "led", "pin": 18 }                          output
//   { "id": "door", "node": "sensor", "type": "button", "pin": 27, "value": 0 }           input, driven by the bench
// The bench talks to guest/periphd.py in each node (newline-delimited JSON over vsock port 5600). No imports.
export const PERIPH_PORT = 5600;

const TYPES = {
  // TMP102: 12-bit temperature register 0x00, 0.0625 °C per step, MSB first on the bus. An SMBus word read
  // returns the low byte first, so a driver swaps the bytes, exactly as with the real chip.
  tmp102: { input: true, write(p, celsius) {
    const raw = (Math.round(celsius / 0.0625) & 0xfff) << 4;
    return { t: 'i2c_word', bus: p.bus ?? 0, addr: Number(p.addr ?? 0x48), reg: 0, value: ((raw & 0xff) << 8) | (raw >> 8) };
  } },
  button: { input: true, write(p, v) { return { t: 'pull', line: p.pin, value: v ? 1 : 0 }; } },
  switch: { input: true, write(p, v) { return { t: 'pull', line: p.pin, value: v ? 1 : 0 }; } },
  relay: { output: true }, led: { output: true },
};

export class Parts {
  constructor(parts = [], emit = () => {}) {
    this.list = parts.map((p) => ({ ...p, kind: TYPES[p.type] ? p.type : 'unknown' }));
    this.links = {}; this.gpio = {}; this.emit = emit;
  }
  /** A node's daemon connected: `send(obj)` writes one message to it. */
  connect(node, send) { this.links[node] = send; }
  disconnect(node) { delete this.links[node]; this.emit('board', { node, connected: false }); }
  /** One message from a node's daemon. */
  message(node, m) {
    if (m.t === 'hello') {
      this.gpio[node] = m.gpio.slice();
      this.emit('board', { node, connected: true, lines: m.lines });
      for (const p of this.list) if (p.node === node && TYPES[p.type]?.input && p.value != null) this.set(p.id, p.value, true);
      for (const p of this.list) if (p.node === node && TYPES[p.type]?.output) this.emit('part', { id: p.id, node, value: this.gpio[node][p.pin] });
    } else if (m.t === 'gpio') {
      (this.gpio[node] ??= [])[m.line] = m.value;
      this.emit('gpio', { node, line: m.line, value: m.value });
      for (const p of this.list) if (p.node === node && TYPES[p.type]?.output && p.pin === m.line) { p.value = m.value; this.emit('part', { id: p.id, node, value: m.value }); }
    } else if (m.t === 'error') this.emit('board', { node, error: m.error });
  }
  /** Set an input part: the temperature a sensor reads, a button pressed or not. */
  set(id, value, quiet) {
    const p = this.list.find((x) => x.id === id);
    if (!p) throw new Error(`no part ${id}`);
    const type = TYPES[p.type];
    if (!type?.input) throw new Error(`${id} is an output; the node's program sets it`);
    p.value = value;
    const send = this.links[p.node];
    if (send) send(type.write(p, value));
    if (!quiet) this.emit('part', { id, node: p.node, value, set: true });
    return !!send;
  }
  get(id) { return this.list.find((x) => x.id === id)?.value; }
}

/** Split a byte stream into JSON messages. */
export function lineReader(onMessage) {
  let buf = '';
  const dec = new TextDecoder();
  return (bytes) => {
    buf += dec.decode(bytes, { stream: true });
    let i;
    while ((i = buf.indexOf('\n')) >= 0) { const line = buf.slice(0, i); buf = buf.slice(i + 1); if (line) { try { onMessage(JSON.parse(line)); } catch {} } }
  };
}
