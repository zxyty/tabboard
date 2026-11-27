// Static server for the page: Range requests (the disk is read on demand) and cross-origin isolation.
// Listens on localhost only.   KERNEL=kernel.wasm IMG=out/rpios-node.ext4 node web/serve.mjs
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const PORT = +(process.env.PORT ?? 8770);
const ALIAS = { '/web/kernel.wasm': process.env.KERNEL, '/web/node.img': process.env.IMG ?? path.join(ROOT, 'out/rpios-node.ext4') };
const SERVED = ['web/', 'net/', 'examples/'];
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.wasm': 'application/wasm', '.py': 'text/plain; charset=utf-8' };

http.createServer((req, res) => {
  let url;
  try { url = decodeURIComponent(new URL(req.url, 'http://x').pathname); } catch { res.writeHead(400).end(); return; }
  if (url === '/') { res.writeHead(302, { location: '/web/index.html' }).end(); return; }
  let file = ALIAS[url];
  if (!file) {
    const rel = path.posix.normalize(url).slice(1);
    if (!SERVED.some((d) => rel.startsWith(d))) { res.writeHead(404).end(); return; }
    file = path.join(ROOT, rel);
  }
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) { res.writeHead(404).end(); return; }
    const headers = {
      'content-type': TYPES[path.extname(url)] ?? 'application/octet-stream', 'accept-ranges': 'bytes', 'cache-control': 'no-store',
      'cross-origin-opener-policy': 'same-origin', 'cross-origin-embedder-policy': 'require-corp',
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
}).listen(PORT, '127.0.0.1', () => console.log(`Tabboard: http://127.0.0.1:${PORT}/`));
