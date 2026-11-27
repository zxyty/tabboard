// The page: two Linux nodes, the switch between them, and an MQTT demo. window.lab drives it from tests.
import { VirtualSwitch } from '../net/switch.mjs';
import { nodeConsole, clean, PI_CMDLINE } from '../net/console.mjs';

const $ = (id) => document.getElementById(id);
const MEM = +(new URLSearchParams(location.search).get('mem') || 256);
const SPECS = [{ name: 'gateway', n: 1 }, { name: 'sensor', n: 2 }];
const sw = new VirtualSwitch();
const nodes = {};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function say(text, kind = '') {
  const line = document.createElement('div');
  line.className = kind;
  line.textContent = `${new Date().toLocaleTimeString()}  ${text}`;
  $('events').append(line);
  $('events').scrollTop = $('events').scrollHeight;
}
const state = (name, text, kind) => { const el = $(`state-${name}`); el.textContent = text; el.dataset.kind = kind; };

function startNode({ name, n }) {
  const worker = new Worker('./node-worker.js', { type: 'module' });
  const port = sw.port(name, [0x52, 0x54, 0, 0x0b, 2, n]);
  port.attach({ receiveFrame: (f) => worker.postMessage({ t: 'frame', f }, [f.buffer]) });
  const con = nodeConsole(name, (s) => worker.postMessage({ t: 'input', s }));
  const term = $(`term-${name}`);
  let paint = 0, shownFrom = 0, banner = '', failed;
  const render = () => {
    paint = 0;
    const tail = clean(con.output.slice(Math.max(shownFrom, con.output.length - 6000))).split('\n').filter((l) => !/__END/.test(l)).join('\n').replace(/\n{3,}/g, '\n\n');
    term.textContent = (banner + tail).split('\n').slice(-60).join('\n');
    term.scrollTop = term.scrollHeight;
  };
  const failure = new Promise((_, reject) => { failed = reject; });
  worker.onmessage = ({ data: m }) => {
    if (m.t === 'frame') { port.send(m.f); $('frames').textContent = sw.stats.frames; }
    else if (m.t === 'out') {
      con.feed(m.b);
      if (!paint) paint = setTimeout(render, 150);
    } else if (m.t === 'error') failed(new Error(`${name}: ${m.message}`));
  };
  worker.onerror = (e) => failed(new Error(`${name}: worker error ${e.message ?? ''}`));
  worker.postMessage({
    t: 'start', mac: [...port.mac], memory: MEM, cmdline: PI_CMDLINE,
    kernel: new URL('./kernel.wasm', location.href).href, disk: new URL('./node.img', location.href).href,
  });
  nodes[name] = { con, port, worker, address: `10.9.0.${n}` };
  state(name, '开机中', 'run');
  return Promise.race([con.piReady(`10.9.0.${n}`, MEM), failure]).then((info) => {
    // from here on show only what you and the demo run, not the start-up log and the setup commands
    shownFrom = con.output.length;
    banner = `节点已就绪（内核时间 ${info.bootSeconds} 秒走完启动流程）。\n`;
    render();
    state(name, '已就绪', 'ok');
    $(`meta-${name}`).textContent = `10.9.0.${n} · ${info.totalMiB} MB`;
    return info;
  }, (e) => { state(name, '失败', 'bad'); throw e; });
}

async function start() {
  $('start').disabled = true;
  const t0 = performance.now();
  say(`启动两个节点，每个 ${MEM} MB`);
  try {
    const infos = await Promise.all(SPECS.map(startNode));
    const seconds = Math.round((performance.now() - t0) / 1000);
    say(`两个节点就绪，用时 ${seconds} 秒`, 'ok');
    for (const id of ['demo', 'cable']) $(id).disabled = false;
    return { seconds, nodes: infos };
  } catch (e) { say(e.message.split('\n')[0], 'bad'); throw e; }
}

async function ping() {
  const out = await nodes.sensor.con.sh(`ping -c 3 -W 2 ${nodes.gateway.address} | tail -3`);
  return +(out.match(/(\d+)% packet loss/)?.[1] ?? NaN);
}

let prepared = false;
async function demo() {
  $('demo').disabled = true;
  try {
    const { gateway, sensor } = nodes;
    say(`sensor ping gateway：丢包 ${await ping()}%`);
    if (!prepared) {
      const source = new Uint8Array(await (await fetch('../examples/mqtt/mqttlite.py')).arrayBuffer());
      const b64 = btoa(String.fromCharCode(...source));
      for (const node of [gateway, sensor]) await node.con.putFile('/tmp/mqttlite.py', b64);
      await gateway.con.sh('python3 /tmp/mqttlite.py broker > /tmp/broker.log 2>&1 & sleep 3');
      prepared = true;
    }
    await gateway.con.sh("python3 /tmp/mqttlite.py sub 127.0.0.1 'bench/#' 5 > /tmp/sub.log 2>&1 & sleep 3");
    say('sensor 发布 5 条温度数据');
    await sensor.con.sh(`python3 /tmp/mqttlite.py pub ${gateway.address} bench/sensor/temp 5`);
    await sleep(4000);
    const got = await gateway.con.sh('cat /tmp/sub.log');
    const readings = got.split('\n').filter((l) => l.includes('"seq"'));
    for (const line of readings) say(`gateway 收到 ${line.slice(line.indexOf('{'))}`, 'msg');
    say(`收到 ${readings.length} / 5 条`, readings.length === 5 ? 'ok' : 'bad');
    return { received: readings.length };
  } finally { $('demo').disabled = false; }
}

function cable(up = !nodes.sensor.port.up) {
  nodes.sensor.port.up = up;
  $('cable').textContent = up ? '拔掉 sensor 网线' : '插回 sensor 网线';
  $('wire').dataset.up = up;
  say(up ? '网线已插回' : '已拔掉 sensor 的网线', up ? '' : 'bad');
}

$('start').onclick = () => start().catch(() => {});
$('demo').onclick = () => demo().catch((e) => say(e.message.split('\n')[0], 'bad'));
$('cable').onclick = () => cable();
for (const { name } of SPECS) {
  $(`form-${name}`).onsubmit = (e) => {
    e.preventDefault();
    const input = e.target.elements[0];
    if (nodes[name] && $(`state-${name}`).dataset.kind === 'ok' && input.value) {
      nodes[name].con.sh(`echo "$ ${input.value.replace(/["\\$`]/g, '\\$&')}"; ${input.value}`).catch((err) => say(err.message.split('\n')[0], 'bad'));
      input.value = '';
    }
  };
}
if (!crossOriginIsolated || !('Suspending' in WebAssembly)) { say('这个浏览器不支持：需要 Chrome 或 Edge 137 以上，并通过 serve.mjs 打开', 'bad'); $('start').disabled = true; }
window.lab = { start, demo, cable, ping, stats: () => sw.stats, run: (name, cmd) => nodes[name].con.sh(cmd) };
