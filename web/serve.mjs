// Server for the bench page: static files with Range requests (node disks are read on demand), cross-origin
// isolation, and the AI agent under /agent/. Listens on localhost only.
//   KERNEL=kernel.wasm IMG=out/rpios-node.ext4 node web/serve.mjs
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const PORT = +(process.env.PORT ?? 8770);
const PICO = process.env.PICO_DIR ?? path.join(ROOT, 'out/pico'); // scripts/get-pico.sh
const ASSETS = process.env.ASSET_DIR ?? path.join(ROOT, 'out/assets'); // scripts/get-assets.sh
const ALIAS = { '/web/kernel.wasm': process.env.KERNEL, '/web/node.img': process.env.IMG ?? path.join(ROOT, 'out/rpios-node.ext4'),
  '/web/pico/bootrom.bin': path.join(PICO, 'bootrom-b1.bin'), '/web/pico/micropython.uf2': path.join(PICO, 'micropython-pico.uf2') };
const SERVED = ['web/', 'net/', 'lab/', 'projects/', 'examples/'];
const HIDDEN = /^web\/node_modules\/(?!three\/)/; // only three.js is needed by the page
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.wasm': 'application/wasm', '.jpg': 'image/jpeg', '.png': 'image/png', '.hdr': 'application/octet-stream', '.py': 'text/plain; charset=utf-8' };
let agent = null;
try { agent = await import('./agentd.mjs'); } catch (e) { console.log('AI agent disabled:', e.message); }
// the nodes' internet access from the page goes through this Wisp relay (public addresses only, see wisp-server.mjs)
let wisp = null;
if (process.env.INTERNET !== '0') { try { wisp = (await import('./wisp-server.mjs')).wispServer({ log: console.log }); } catch (e) { console.log('internet relay disabled:', e.message); } }

const server = http.createServer(async (req, res) => {
  let url;
  try { url = new URL(req.url, 'http://x'); url.pathname = decodeURIComponent(url.pathname); } catch { res.writeHead(400).end(); return; }
  const p = url.pathname;
  if (p === '/') { res.writeHead(302, { location: '/web/index.html' }).end(); return; }
  if (p === '/api/projects') {
    // the projects on disk, for the page's project switcher
    const dir = path.join(ROOT, 'projects'), list = [];
    for (const id of fs.readdirSync(dir).sort()) {
      try { const j = JSON.parse(fs.readFileSync(path.join(dir, id, 'project.json'), 'utf8')); list.push({ id, name: j.name ?? id, nodes: Object.keys(j.nodes ?? {}).length }); } catch {}
    }
    res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }).end(JSON.stringify(list)); return;
  }
  if (p.startsWith('/agent/')) {
    if (agent && await agent.handle(req, res, p, url)) return;
    res.writeHead(503, { 'content-type': 'application/json' }).end(JSON.stringify({ error: 'AI agent is not available on this server' })); return;
  }
  let file = ALIAS[p];
  // the 3D scene's photo assets (scripts/get-assets.sh): plain file names only
  if (!file && /^\/web\/assets\/[\w.-]+\.(hdr|jpg)$/.test(p)) file = path.join(ASSETS, path.basename(p));
  if (!file) {
    const rel = path.posix.normalize(p).slice(1);
    if (!SERVED.some((d) => rel.startsWith(d)) || HIDDEN.test(rel) || rel.includes('..')) { res.writeHead(404).end(); return; }
    file = path.join(ROOT, rel);
  }
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) { res.writeHead(404).end(); return; }
    const headers = {
      'content-type': TYPES[path.extname(p)] ?? 'application/octet-stream', 'accept-ranges': 'bytes', 'cache-control': 'no-store',
      'cross-origin-opener-policy': 'same-origin', 'cross-origin-embedder-policy': 'require-corp',
      // the page names a node's saved overlay after the image version, so a new image never meets an old overlay
      etag: `"${st.size.toString(36)}-${Math.floor(st.mtimeMs).toString(36)}"`,
    };
    const m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range ?? '');
    let start = 0, end = st.size - 1, status = 200;
    if (m && (m[1] || m[2])) {
      start = m[1] ? +m[1] : Math.max(0, st.size - +m[2]);
      end = m[1] && m[2] ? Math.min(+m[2], st.size - 1) : st.size - 1;
      if (start > end) { res.writeHead(416, { 'content-range': `bytes */${st.size}` }).end(); return; }
      status = 206; headers['content-range'] = `bytes ${start}-${end}/${st.size}`;
    }
    headers['content-length'] = end - start + 1;
    res.writeHead(status, headers);
    if (req.method === 'HEAD') res.end(); else fs.createReadStream(file, { start, end }).on('error', () => res.destroy()).pipe(res);
  });
});
server.on('upgrade', (req, socket, head) => {
  if (wisp && new URL(req.url, 'http://x').pathname === '/wisp/') wisp.upgrade(req, socket, head); else socket.destroy();
});
server.listen(PORT, '127.0.0.1', () => console.log(`Tabboard: http://127.0.0.1:${PORT}/${wisp ? ' (nodes can reach the internet)' : ''}`));
