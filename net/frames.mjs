// Decode what crosses the switch: Ethernet, ARP, IPv4, ICMP, UDP, TCP, and MQTT carried on TCP port 1883.
// Best effort per frame: an MQTT packet split across TCP segments shows as partial. No imports.
const ip = (b, i) => `${b[i]}.${b[i + 1]}.${b[i + 2]}.${b[i + 3]}`;
const dec = new TextDecoder();
const MQTT = { 1: 'CONNECT', 2: 'CONNACK', 3: 'PUBLISH', 4: 'PUBACK', 8: 'SUBSCRIBE', 9: 'SUBACK', 12: 'PINGREQ', 13: 'PINGRESP', 14: 'DISCONNECT' };

function mqtt(b) {
  const out = [];
  let i = 0;
  while (i < b.length) {
    const first = b[i], type = MQTT[first >> 4];
    if (!type) return out.length ? out : null;
    let len = 0, mul = 1, j = i + 1, byte;
    do { if (j >= b.length) return out; byte = b[j++]; len += (byte & 127) * mul; mul *= 128; } while (byte & 128);
    const body = b.subarray(j, j + len);
    if (body.length < len) { out.push({ type, partial: true }); break; }
    const m = { type };
    if (type === 'PUBLISH') {
      m.qos = (first >> 1) & 3;
      const tl = (body[0] << 8) | body[1];
      m.topic = dec.decode(body.subarray(2, 2 + tl));
      let k = 2 + tl;
      if (m.qos) { m.pid = (body[k] << 8) | body[k + 1]; k += 2; }
      m.payload = dec.decode(body.subarray(k)).slice(0, 300);
    } else if (type === 'PUBACK') m.pid = (body[0] << 8) | body[1];
    else if (type === 'CONNECT') { const n = (body[10] << 8) | body[11]; m.client = dec.decode(body.subarray(12, 12 + n)); }
    else if (type === 'CONNACK') m.code = body[1];
    out.push(m);
    i = j + len;
  }
  return out;
}

export function parseFrame(f) {
  const type = (f[12] << 8) | f[13];
  if (type === 0x0806) return { proto: 'ARP', op: f[21] === 1 ? 'request' : 'reply', src: ip(f, 28), dst: ip(f, 38) };
  if (type !== 0x0800) return { proto: 'ETH', ethertype: type };
  const ihl = (f[14] & 15) * 4, total = (f[16] << 8) | f[17], p = f[23], off = 14 + ihl;
  const r = { src: ip(f, 26), dst: ip(f, 30) };
  if (p === 1) return { ...r, proto: 'ICMP', kind: f[off] === 8 ? 'echo request' : f[off] === 0 ? 'echo reply' : 'type ' + f[off] };
  const sport = (f[off] << 8) | f[off + 1], dport = (f[off + 2] << 8) | f[off + 3];
  if (p === 17) return { ...r, proto: 'UDP', sport, dport };
  if (p !== 6) return { ...r, proto: 'IP', ipProto: p };
  const flagBits = f[off + 13], doff = (f[off + 12] >> 4) * 4;
  const flags = ['FIN', 'SYN', 'RST', 'PSH', 'ACK'].filter((_, i) => flagBits & (1 << i));
  const payload = f.subarray(off + doff, 14 + total);
  const t = { ...r, proto: 'TCP', sport, dport, flags, len: payload.length };
  if (payload.length && (sport === 1883 || dport === 1883)) { const m = mqtt(payload); if (m?.length) { t.proto = 'MQTT'; t.mqtt = m; } }
  return t;
}

/** One line for a frame list. */
export function describe(p) {
  if (p.proto === 'ARP') return p.op === 'request' ? `who-has ${p.dst} tell ${p.src}` : `${p.src} is-at …`;
  if (p.proto === 'ICMP') return p.kind;
  if (p.proto === 'MQTT') return p.mqtt.map((m) => m.type === 'PUBLISH' ? `PUBLISH q${m.qos}${m.pid ? ' #' + m.pid : ''} ${m.topic} ${m.payload}` : m.type + (m.pid ? ' #' + m.pid : '') + (m.partial ? ' (partial)' : '')).join(' · ');
  if (p.proto === 'TCP') return `${p.sport} → ${p.dport} [${p.flags.join(',')}]${p.len ? ' ' + p.len + ' B' : ''}`;
  if (p.proto === 'UDP') return `${p.sport} → ${p.dport}`;
  return p.proto;
}
