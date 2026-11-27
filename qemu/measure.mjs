// Open a QEMU-wasm page in headless Chromium: log the terminal timeline and browser memory, then run test commands.
// Usage: CHROME=/path/to/chrome-headless-shell node measure.mjs URL MAX_SECONDS   (Linux only: reads /proc)
import { spawn } from 'node:child_process';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
const url = process.argv[2], maxSec = +(process.argv[3] ?? 600);
const BIN = process.env.CHROME ?? 'chrome-headless-shell';
const prof = '/tmp/qwprof' + Date.now();
const ch = spawn(BIN, ['--remote-debugging-port=9334', '--no-sandbox', '--user-data-dir=' + prof, '--window-size=1280,900', 'about:blank'], { stdio: 'ignore' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const J = async (p) => (await fetch('http://127.0.0.1:9334' + p)).json();
for (let i = 0; i < 50; i++) { try { await J('/json/version'); break; } catch { await sleep(200); } }
const page = (await J('/json/list')).find((t) => t.type === 'page');
const ws = new WebSocket(page.webSocketDebuggerUrl); let id = 0; const pend = new Map(); const net = new Map();
await new Promise((r) => (ws.onopen = r));
let bytes = 0;
ws.onmessage = (m) => { const d = JSON.parse(m.data); if (d.id) { pend.get(d.id)?.(d); pend.delete(d.id); return; }
  if (d.method === 'Network.responseReceived') net.set(d.params.requestId, d.params.response.url);
  if (d.method === 'Network.loadingFinished') { const n = d.params.encodedDataLength; bytes += n; if (n > 100000) console.log(t(), 'loaded', (n / 1e6).toFixed(1), 'MB', (net.get(d.params.requestId) ?? '').split('/').pop()); }
  if (d.method === 'Runtime.exceptionThrown') console.log(t(), 'page error:', (d.params.exceptionDetails.exception?.description ?? d.params.exceptionDetails.text).slice(0, 300)); };
const send = (method, params = {}) => new Promise((r) => { const i = ++id; pend.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
const ev = async (expression) => (await send('Runtime.evaluate', { expression, returnByValue: true })).result?.result?.value;
const t0 = Date.now(); const t = () => ((Date.now() - t0) / 1000).toFixed(0).padStart(4) + 's';
// PSS summed over all browser processes (shared pages counted proportionally)
let peak = 0;
const mem = () => { let kb = 0; for (const p of readdirSync('/proc')) { if (!/^\d+$/.test(p)) continue; try { if (!readFileSync(`/proc/${p}/cmdline`, 'utf8').includes('chrome-headless-shell')) continue; kb += +(readFileSync(`/proc/${p}/smaps_rollup`, 'utf8').match(/^Pss:\s+(\d+)/m)?.[1] ?? 0); } catch {} } peak = Math.max(peak, kb); return Math.round(kb / 1024); };
await send('Runtime.enable'); await send('Page.enable'); await send('Network.enable');
await send('Page.navigate', { url });
const screen = async () => (await ev("document.querySelector('.xterm-rows') ? [...document.querySelector('.xterm-rows').children].map(e => e.textContent.replace(/\\s+$/,'')).join('\\n') : ''")) ?? '';
const type = async (s) => { await ev("document.querySelector('.xterm-helper-textarea')?.focus()"); await send('Input.insertText', { text: s }); await sleep(300); for (const type of ['keyDown', 'keyUp']) await send('Input.dispatchKeyEvent', { type, key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, ...(type === 'keyDown' ? { text: '\r' } : {}) }); };
const lines = (s) => s.split('\n').filter((l) => l.trim());
let seen = new Set(), lastLog = 0, firstOut = 0, shellAt = 0, nudged = 0, lastNew = Date.now();
const note = (s, all) => { const fresh = lines(s).filter((l) => !seen.has(l)); if (fresh.length) lastNew = Date.now(); for (const l of fresh) seen.add(l); if (fresh.length && (all || Date.now() - lastLog > 8000)) { lastLog = Date.now(); for (const l of fresh.slice(all ? -40 : -2)) console.log(t(), '|', l.slice(0, 160)); } };
while (Date.now() - t0 < maxSec * 1000) {
  await sleep(2000);
  const s = await screen(); if (!firstOut && s.trim()) { firstOut = Date.now(); console.log(t(), 'FIRST-OUTPUT'); }
  note(s); const m = mem();
  const tail = lines(s).slice(-1)[0] ?? '';
  if (/(\/|~) ?[#$] ?$/.test(tail)) { shellAt = Date.now(); console.log(t(), 'SHELL', JSON.stringify(tail), 'mem', m, 'MB'); break; }
  if (/Please press Enter/.test(s) && Date.now() - nudged > 15000) { nudged = Date.now(); console.log(t(), 'press Enter'); await type(''); }
  else if (firstOut && Date.now() - lastNew > 40000 && Date.now() - nudged > 40000) { nudged = Date.now(); console.log(t(), 'quiet, press Enter; mem', m, 'MB'); await type(''); }
}
if (shellAt) {
  const cmds = [
    "uname -r -m; cat /proc/device-tree/model; echo; ls /dev/gpiochip* /dev/i2c* /dev/spidev* 2>&1; grep -E 'MemTotal' /proc/meminfo; nproc",
    "up(){ cut -d' ' -f1 /proc/uptime; }; echo BA $(up); i=0; while [ $i -lt 100000 ]; do i=$((i+1)); done; echo BB $(up)",
    "dd if=/dev/zero bs=1M count=32 2>/dev/null | sha256sum; echo BC $(up)",
    "i=0; while [ $i -lt 200 ]; do /bin/busybox true; i=$((i+1)); done; echo BD $(up); echo BE$((1+1))",
  ];
  for (const c of cmds) await type(c), await sleep(1500);
  const s0 = Date.now();
  while (Date.now() - s0 < 300000) { await sleep(2000); const s = await screen(); note(s, true); mem(); if (/^BE2/m.test(s)) { console.log(t(), 'BENCH-DONE'); break; } }
}
console.log('== final screen'); console.log(lines(await screen()).slice(-22).join('\n'));
console.log('== summary: first output', firstOut ? ((firstOut - t0) / 1000).toFixed(0) + 's' : 'none', '| shell', shellAt ? ((shellAt - t0) / 1000).toFixed(0) + 's' : 'not reached', '| peak browser PSS', Math.round(peak / 1024), 'MB');
const shot = await send('Page.captureScreenshot', { format: 'png' }); writeFileSync(process.env.SHOT ?? 'qemu.png', Buffer.from(shot.result.data, 'base64'));
ws.close(); ch.kill(); process.exit(0);
