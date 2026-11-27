// End-to-end check of the bench page in headless Chromium (Linux: memory is read from /proc).
//   CHROME=/path/to/chrome-headless-shell node web/test.mjs [--agent] [url]
// Boots the nodes, runs the gateway-restart test with the original code (it must fail), and with --agent
// asks the AI agent to fix it, then checks that every test passes and that no test file was changed.
import { spawn } from 'node:child_process';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';

const withAgent = process.argv.includes('--agent');
const url = process.argv.find((a) => a.startsWith('http')) ?? 'http://127.0.0.1:8770/web/index.html';
const shotDir = process.env.SHOTS ?? '.';
const W = +(process.env.WIDTH ?? 1440), H = +(process.env.HEIGHT ?? 900);
const profile = '/tmp/tabboard-chrome-' + Date.now();
const chrome = spawn(process.env.CHROME ?? 'chrome-headless-shell', ['--remote-debugging-port=9335', '--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--user-data-dir=' + profile, `--window-size=${W},${H}`, 'about:blank'], { stdio: 'ignore' });
process.on('exit', () => chrome.kill());
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const J = async (p) => (await fetch('http://127.0.0.1:9335' + p)).json();
for (let i = 0; i < 50; i++) { try { await J('/json/version'); break; } catch { await sleep(200); } }
const ws = new WebSocket((await J('/json/list')).find((t) => t.type === 'page').webSocketDebuggerUrl);
await new Promise((r) => (ws.onopen = r));
let id = 0; const pending = new Map();
ws.onmessage = (m) => {
  const d = JSON.parse(m.data);
  if (d.id) { pending.get(d.id)?.(d); pending.delete(d.id); }
  else if (d.method === 'Runtime.exceptionThrown') console.log('page error:', (d.params.exceptionDetails.exception?.description ?? d.params.exceptionDetails.text).slice(0, 400));
};
const send = (method, params = {}) => new Promise((r) => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
let peak = 0;
setInterval(() => {
  const parent = new Map();
  for (const p of readdirSync('/proc')) { if (!/^\d+$/.test(p)) continue; try { const st = readFileSync(`/proc/${p}/stat`, 'utf8'); parent.set(+p, +st.slice(st.lastIndexOf(')') + 2).split(' ')[1]); } catch {} }
  const inTree = (p) => { for (let i = 0; p && i < 32; i++, p = parent.get(p)) if (p === chrome.pid) return true; return false; };
  let kb = 0; for (const p of parent.keys()) if (inTree(p)) { try { kb += +(readFileSync(`/proc/${p}/smaps_rollup`, 'utf8').match(/^Pss:\s+(\d+)/m)?.[1] ?? 0); } catch {} }
  peak = Math.max(peak, Math.round(kb / 1024));
}, 3000).unref();
const evaluate = async (expression) => {
  const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  if (r.result?.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description?.slice(0, 1500) ?? 'evaluation failed');
  return r.result?.result?.value;
};
const shot = async (name) => { const r = await send('Page.captureScreenshot', { format: 'png' }); writeFileSync(`${shotDir}/${name}.png`, Buffer.from(r.result.data, 'base64')); console.log('shot', name); };
const t0 = Date.now(), at = () => `${Math.round((Date.now() - t0) / 1000)}s`;

await send('Runtime.enable'); await send('Page.enable');
await send('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: 1, mobile: false });
await send('Page.navigate', { url }); await sleep(3000);
await shot('0-start');
let ok = true;
try {
  const tests0 = await evaluate("JSON.stringify([...tb.files].filter(([k]) => k.startsWith('tests/')))");
  await evaluate('tb.boot()');
  console.log(at(), 'boot:', await evaluate("document.getElementById('boot').textContent"), '| ready', await evaluate('tb.state.ready'));
  if (process.argv.includes('--all')) {
    const tests = JSON.parse(await evaluate("(async () => JSON.stringify((await (await fetch(new URL('../projects/' + (new URLSearchParams(location.search).get('project') || 'greenhouse') + '/project.json', location.href))).json()).tests))()"));
    if (process.argv.includes('--mesh')) {
      for (const [from, to] of [['n1', '10.9.0.4'], ['n4', '10.9.0.1'], ['n2', '10.9.0.3']]) console.log(at(), `${from} ping ${to}:`, (await evaluate(`tb.sh('${from}', 'ping -c 3 -W 3 ${to} | tail -2 | head -1')`)).trim());
      console.log(at(), 'n3 reaches the internet:', (await evaluate("tb.sh('n3', 'getent hosts deb.debian.org | head -1')")).trim());
    }
    for (const f of tests) { const r = await evaluate(`tb.runTest(${JSON.stringify(f)})`); console.log(at(), f, r.pass ? 'PASS' : 'FAIL', JSON.stringify(r.checks ?? r)); ok = ok && r.pass; }
    await sleep(1500); await shot('all-done');
    await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true }); await sleep(1500);
    console.log('390px wide: horizontal overflow =', await evaluate('document.documentElement.scrollWidth - innerWidth'), 'px'); await shot('all-mobile');
    console.log(`peak browser memory (PSS): ${peak} MB`); console.log(ok ? 'PASS' : 'FAIL'); process.exit(ok ? 0 : 1);
  }
  if (process.argv.includes('--net')) {
    for (const [title, cmd] of [['DNS', 'getent hosts pypi.org deb.debian.org | head -3'], ['HTTPS', "python3 -c \"import urllib.request as u; r = u.urlopen(u.Request('https://pypi.org/simple/paho-mqtt/', headers={'User-Agent': 'tabboard'}), timeout=60); print(r.status, len(r.read()))\" 2>&1 | tail -1"],
      ['apt install', 'python3 -m pip --version 2>&1 | tail -1; DEBIAN_FRONTEND=noninteractive apt-get update -qq 2>&1 | tail -1; DEBIAN_FRONTEND=noninteractive apt-get install -y -qq --no-install-recommends mosquitto-clients 2>&1 | tail -1; mosquitto_pub --help 2>&1 | head -1'], ['blocked: the server itself', "python3 -c \"import urllib.request as u; u.urlopen('http://10.9.0.254:8770/', timeout=10)\" 2>&1 | tail -1"]]) {
      const s0 = Date.now(); const out = await evaluate(`tb.sh('sensor', ${JSON.stringify(cmd)})`);
      console.log(at(), `== ${title} (${((Date.now() - s0) / 1000).toFixed(1)}s)`);
      console.log(out.split('\n').slice(-4).join('\n'));
    }
    await evaluate("document.querySelector('[data-tab=frames]').click()"); await sleep(800); await shot('net-frames');
    process.exit(0);
  }
  const r1 = await evaluate("tb.runTest('tests/gateway-restart.json')");
  console.log(at(), 'gateway-restart with the original code:', JSON.stringify(r1));
  await sleep(1500); await shot('1-failed');
  if (r1.pass) { console.log('UNEXPECTED: the original code passed'); ok = false; }
  await evaluate("document.querySelector('[data-tab=frames]').click()"); await sleep(800); await shot('2-frames');
  await evaluate("document.querySelector('[data-tab=ai]').click()");
  if (withAgent) {
    await evaluate("tb.ask('网关重启这个测试为什么失败？找出原因并修好，然后跑一遍全部测试。')");
    await sleep(2000); await shot('3-agent');
    console.log(at(), '--- chat\n' + (await evaluate("document.getElementById('chat').innerText")).slice(-3500));
    const results = JSON.parse(await evaluate('JSON.stringify(Object.fromEntries(Object.entries(tb.results).map(([k, v]) => [k, v.pass])))'));
    console.log(at(), 'results after the agent:', JSON.stringify(results));
    const testsUntouched = (await evaluate("JSON.stringify([...tb.files].filter(([k]) => k.startsWith('tests/')))")) === tests0;
    console.log('test files untouched:', testsUntouched);
    ok = ok && testsUntouched && Object.keys(results).length === 3 && Object.values(results).every(Boolean);
    writeFileSync(`${shotDir}/agent-app.py`, await evaluate("tb.files.get('sensor/app.py')"));
  }
  await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true }); await sleep(1500);
  console.log('390px wide: horizontal overflow =', await evaluate('document.documentElement.scrollWidth - innerWidth'), 'px');
  await shot('4-mobile');
} catch (e) { ok = false; console.log('FAILED:', e.message); await shot('x-failed'); }
console.log(`peak browser memory (PSS): ${peak} MB`);
console.log(ok ? 'PASS' : 'FAIL');
process.exit(ok ? 0 : 1);
