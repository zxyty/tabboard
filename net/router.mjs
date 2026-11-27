// The bench's router: a port on the virtual switch at 10.9.0.254 that takes the nodes to the internet.
// Each node gets its own unkernel NetStack (a small user-mode NAT), re-addressed to the bench subnet, so the
// node sees an ordinary default gateway and DNS server. Frames to and from the router cross the switch, so
// they show in the frame list and the router's port can be unplugged, slowed down or made lossy like any other.
// No imports: pass the NetStack class and a backend (directBackend() under Node.js, wispBackend(url) in a page).
const ip4 = (s) => s.split('.').reduce((a, b) => (a << 8) + +b, 0) >>> 0;
export const ROUTER = { ip: '10.9.0.254', net: '10.9.0.0', mask: '255.255.255.0', mac: [0x52, 0x54, 0, 0x0b, 0xfe, 0xfe] };

export function attachRouter(sw, { NetStack, backend, log }) {
  const port = sw.port('router', ROUTER.mac);
  const gw = ip4(ROUTER.ip), stacks = new Map();
  const stackFor = (ip) => {
    let s = stacks.get(ip);
    if (!s) {
      s = new NetStack({ backend, log });
      // re-address it: the node is the "guest", the router answers as gateway and as DNS server
      Object.assign(s, { net: ip4(ROUTER.net), mask: ip4(ROUTER.mask), gw, dns: gw, guest: ip, gwMac: Uint8Array.from(ROUTER.mac) });
      s.output = (frame) => queueMicrotask(() => port.up && sw.forward(port, frame));
      stacks.set(ip, s);
    }
    return s;
  };
  // frames the switch delivers to the router port
  port.attach({
    receiveFrame(f) {
      if (f.length < 34) return;
      const type = (f[12] << 8) | f[13];
      const dv = new DataView(f.buffer, f.byteOffset, f.byteLength);
      if (type === 0x0806) {
        // answer only who-has 10.9.0.254: node-to-node ARP is flooded here too and must be left alone
        if (dv.getUint16(20) === 1 && dv.getUint32(38) === gw) stackFor(dv.getUint32(28)).send(f);
        return;
      }
      if (type !== 0x0800) return;
      // IP only when it was sent to the router's MAC (the node routes it via its default gateway)
      for (let i = 0; i < 6; i++) if (f[i] !== ROUTER.mac[i]) return;
      stackFor(dv.getUint32(26)).send(f);
    },
  });
  return { port, stats: () => [...stacks.values()].map((s) => s.stats), close: () => { for (const s of stacks.values()) s.close(); } };
}
