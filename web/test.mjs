// End-to-end check of the page in headless Chromium (Linux: memory is read from /proc).
//   CHROME=/path/to/chrome-headless-shell node web/test.mjs [url]
import { spawn } from 'node:child_process';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';

const url = process.argv[2] ?? 'http://127.0.0.1:8770/web/index.html';
const profile = '/tmp/tabboard-chrome-' + Date.now();
const chrome = spawn(process.env.CHROME ?? 'chrome-headless-shell', ['--remote-debugging-port=9335', '--no-sandbox', '--user-data-dir=' + profile, '--window-size=1280,820', 'about:blank'], { stdio: 'ignore' });
process.on('exit', () => chrome.kill());
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const J = async (p) => (await fetch('http://127.0.0.1:9335' + p)).json();
for (let i = 0; i < 50; i++) { try { await J('/json/version'); break; } catch { await sleep(200); } }
const page = (await J('/json/list')).find((t) => t.type === 'page');
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((r) => (ws.onopen = r));
let id = 0; const pending = new Map();
ws.onmessage = (m) => {
  const d = JSON.parse(m.data);
  if (d.id) { pending.get(d.id)?.(d); pending.delete(d.id); }
  else if (d.method === 'Runtime.exceptionThrown') console.log('page error:', (d.params.exceptionDetails.exception?.description ?? d.params.exceptionDetails.text).slice(0, 400));
};
const send = (method, params = {}) => new Promise((r) => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
let peak = 0, processes = 0;
// the whole process tree under the browser we started: renderer processes do not carry its command line
const sample = () => {
  const parent = new Map();
  for (const p of readdirSync('/proc')) {
    if (!/^\d+$/.test(p)) continue;
    try { const st = readFileSync(`/proc/${p}/stat`, 'utf8'); parent.set(+p, +st.slice(st.lastIndexOf(')') + 2).split(' ')[1]); } catch {}
  }
  const inTree = (p) => { for (let i = 0; p && i < 32; i++, p = parent.get(p)) if (p === chrome.pid) return true; return false; };
  let kb = 0, count = 0;
  for (const p of parent.keys()) {
    if (!inTree(p)) continue;
    try { kb += +(readFileSync(`/proc/${p}/smaps_rollup`, 'utf8').match(/^Pss:\s+(\d+)/m)?.[1] ?? 0); count++; } catch {}
  }
  if (Math.round(kb / 1024) > peak) { peak = Math.round(kb / 1024); processes = count; }
};
setInterval(sample, 2000).unref();
const evaluate = async (expression) => {
  const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  if (r.result?.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description?.slice(0, 1500) ?? 'evaluation failed');
  return r.result?.result?.value;
};
const shot = async (file) => { const r = await send('Page.captureScreenshot', { format: 'png' }); writeFileSync(file, Buffer.from(r.result.data, 'base64')); };

await send('Runtime.enable'); await send('Page.enable');
await send('Page.navigate', { url }); await sleep(2000);
let ok = false;
try {
  console.log('start:', JSON.stringify(await evaluate('lab.start()')));
  console.log('demo:', JSON.stringify(await evaluate('lab.demo()')));
  await sleep(1500);
  await shot(process.env.SHOT ?? 'tabboard.png');
  await send('Emulation.setDeviceMetricsOverride', { width: 375, height: 812, deviceScaleFactor: 1, mobile: true }); await sleep(800);
  console.log('375px wide: horizontal overflow =', await evaluate('document.documentElement.scrollWidth - innerWidth'), 'px');
  if (process.env.SHOT) await shot(process.env.SHOT.replace('.png', '-375.png'));
  await send('Emulation.clearDeviceMetricsOverride');
  await evaluate('lab.cable(false)');
  const down = await evaluate('lab.ping()');
  await evaluate('lab.cable(true)');
  const up = await evaluate('lab.ping()');
  const again = await evaluate('lab.demo()');
  console.log(`cable out: ${down}% loss; back: ${up}% loss; demo again: ${JSON.stringify(again)}`);
  console.log('switch:', JSON.stringify(await evaluate('lab.stats()')));
  ok = down === 100 && up === 0 && again.received === 5;
} catch (e) {
  console.log('FAILED:', e.message);
  await shot(process.env.SHOT ?? 'tabboard.png');
  console.log(await evaluate("[...document.querySelectorAll('#events div')].map(e => e.textContent).join('\\n') + '\\n--- gateway\\n' + document.getElementById('term-gateway').textContent.slice(-800)"));
}
console.log(`peak browser memory (PSS, ${processes} processes): ${peak} MB`);
console.log(ok ? 'PASS' : 'FAIL');
process.exit(ok ? 0 : 1);
