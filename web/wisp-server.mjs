// A minimal Wisp v1 server (https://github.com/MercuryWorkshop/wisp-protocol), TCP only, for the bench page:
// the browser has no raw sockets, so the nodes' outbound TCP is relayed here. Node.js only.
// Policy: public IPv4 addresses only (no loopback, private, link-local, carrier-grade NAT or cloud metadata
// ranges), so a node cannot reach this server's own services or the machine's LAN; port 25 is refused.
import net from 'node:net';
import dns from 'node:dns/promises';
import { WebSocketServer } from 'ws';

const CREDIT = 128;
const BLOCKED = [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12],
  ['192.0.0.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['224.0.0.0', 3]];
const toInt = (ip) => ip.split('.').reduce((a, b) => (a << 8) + +b, 0) >>> 0;
const isPublic = (ip) => net.isIPv4(ip) && !BLOCKED.some(([n, bits]) => ((toInt(ip) ^ toInt(n)) >>> (32 - bits)) === 0);

function packet(type, id, payload = new Uint8Array(0)) {
  const b = Buffer.alloc(5 + payload.length);
  b[0] = type; b.writeUInt32LE(id, 1); Buffer.from(payload.buffer, payload.byteOffset, payload.length).copy(b, 5);
  return b;
}

export function wispServer({ log = () => {} } = {}) {
  const wss = new WebSocketServer({ noServer: true, perMessageDeflate: false });
  wss.on('connection', (ws) => {
    const streams = new Map();
    ws.send(packet(0x03, 0, Buffer.from(Uint32Array.of(CREDIT).buffer)));
    const close = (id, reason) => { const s = streams.get(id); if (!s) return; streams.delete(id); s.sock?.destroy(); if (ws.readyState === 1) ws.send(packet(0x04, id, Uint8Array.of(reason))); };
    ws.on('message', async (data) => {
      const m = Buffer.isBuffer(data) ? data : Buffer.from(data);
      if (m.length < 5) return;
      const type = m[0], id = m.readUInt32LE(1);
      if (type === 0x01) {
        if (m.length < 8 || m[5] !== 1) return ws.send(packet(0x04, id, Uint8Array.of(0x41)));
        const port = m.readUInt16LE(6), host = m.subarray(8).toString('utf8');
        const s = { sock: null, pending: [], got: 0 }; streams.set(id, s);
        if (port === 25) return close(id, 0x48);
        let addr;
        try { addr = net.isIPv4(host) ? host : (await dns.lookup(host, { family: 4, all: true })).map((a) => a.address).find(isPublic) ?? (await dns.lookup(host, { family: 4 })).address; }
        catch { return close(id, 0x42); }
        if (!isPublic(addr)) { log(`[wisp] blocked ${host}:${port} (${addr})`); return close(id, 0x48); }
        if (!streams.has(id)) return;
        const sock = net.connect({ host: addr, port });
        s.sock = sock;
        sock.setNoDelay(true);
        sock.on('connect', () => { for (const p of s.pending) sock.write(p); s.pending = []; });
        sock.on('data', (d) => { if (ws.readyState === 1) ws.send(packet(0x02, id, d)); });
        sock.on('error', (e) => close(id, e.code === 'ECONNREFUSED' ? 0x44 : e.code === 'ETIMEDOUT' ? 0x43 : 0x03));
        sock.on('close', () => close(id, 0x02));
      } else if (type === 0x02) {
        const s = streams.get(id); if (!s) return;
        const d = m.subarray(5);
        if (s.sock?.readyState === 'open') s.sock.write(d); else s.pending.push(d);
        // hand the client more credit every half buffer
        if (++s.got % (CREDIT / 2) === 0) ws.send(packet(0x03, id, Buffer.from(Uint32Array.of(CREDIT).buffer)));
      } else if (type === 0x04) {
        const s = streams.get(id); streams.delete(id); s?.sock?.end();
      }
    });
    ws.on('close', () => { for (const s of streams.values()) s.sock?.destroy(); streams.clear(); });
  });
  return { upgrade: (req, socket, head) => wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, req)) };
}
