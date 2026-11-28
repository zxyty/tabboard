// The bench page: device cards, the code editor, nodes in Web Workers, the virtual switch, tests, the timeline,
// the 3D view and the AI agent.
import { VirtualSwitch } from '../net/switch.mjs';
import { nodeConsole, PI_CMDLINE } from '../net/console.mjs';
import { Bench } from '../lab/bench.mjs';
import { attachRouter } from '../net/router.mjs';
import { lineReader } from '../lab/parts.mjs';
import { picoWiring } from '../lab/pico.mjs';
import { createScene } from './scene.js';
import { createEditor } from './vendor/editor.js';
import { markdown } from './markdown.js';

const $ = (id) => document.getElementById(id);
const el = (tag, attrs = {}, ...kids) => { const e = document.createElement(tag); for (const [k, v] of Object.entries(attrs)) { if (k === 'class') e.className = v; else if (k.startsWith('on')) e[k] = v; else if (v != null && v !== false) e.setAttribute(k, v === true ? '' : v); } for (const k of kids) if (k != null) e.append(k); return e; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const params = new URLSearchParams(location.search);
const PROJECT = (params.get('project') || 'smart-greenhouse').replace(/[^\w-]/g, '');
const MEM = +(params.get('mem') || 224);
const BASE = `../projects/${PROJECT}/`;
function toast(text, ms = 3500) { const t = $('toast'); t.textContent = text; t.hidden = false; clearTimeout(toast.h); toast.h = setTimeout(() => { t.hidden = true; }, ms); }

// ── project ─────────────────────────────────────────────
const project = await (await fetch(BASE + 'project.json')).json();
const NODES = Object.keys(project.nodes);
const PARTS = project.parts ?? [];
const paths = [...new Set([...NODES.flatMap((n) => Object.values(project.nodes[n].files)), ...project.tests])];
const files = new Map(), original = new Map();
await Promise.all(paths.map(async (p) => { const t = await (await fetch(BASE + p)).text(); files.set(p, t); original.set(p, t); }));
const tests = project.tests.map((file) => ({ file, ...JSON.parse(files.get(file)) }));
const results = {};
document.title = `${project.name} · Tabboard`;
fetch('/api/projects').then((r) => r.json()).then((list) => {
  $('projectSel').replaceChildren(...list.map((p) => el('option', { value: p.id, selected: p.id === PROJECT }, `${p.name}（${p.nodes} 个节点）`)));
}).catch(() => { $('projectSel').replaceChildren(el('option', {}, project.name)); });
$('projectSel').onchange = (e) => { location.search = `?project=${encodeURIComponent(e.target.value)}`; };

// ── state ───────────────────────────────────────────────
const state = { ready: false, booting: false, selected: NODES[0], busy: null, power: {}, faults: {}, app: {}, setup: {}, tabs: [], current: null, review: {} };
for (const n of [...NODES, 'router']) { state.power[n] = { power: 'off', progress: 0 }; state.faults[n] = { up: true, loss: 0, delayMs: 0 }; state.app[n] = 'stopped'; }
const sw = new VirtualSwitch({ seed: 1 });
const cons = {}, workers = {}, picoWorkers = {};
let bench = null;

// ── 3D ──────────────────────────────────────────────────
let scene = null;
try {
  scene = createScene($('scene'), {
    nodes: NODES.map((id) => ({ id, role: project.nodes[id].role, ip: project.nodes[id].ip, kind: project.nodes[id].kind, uart: project.nodes[id].uart })), parts: PARTS,
    onPick: (id) => { const n = id.startsWith('cable:') ? id.slice(6) : id; if (project.nodes[n] || n === 'router') selectNode(n); },
  });
} catch { $('scene').replaceWith(el('div', { class: 'dim', style: 'padding:20px' }, '这个浏览器打不开 3D 视图。')); }
const partValue = (id) => { const p = bench?.parts.list.find((x) => x.id === id); return p ? p.value : PARTS.find((x) => x.id === id)?.value; };
function syncScene() {
  scene?.set({
    nodes: Object.fromEntries(NODES.map((n) => [n, { ...state.power[n], app: state.app[n] === 'running' }])),
    cable: Object.fromEntries([...NODES, 'router'].map((n) => [n, state.faults[n].up])), selected: state.selected,
    parts: Object.fromEntries(PARTS.map((p) => [p.id, partValue(p.id)])),
  });
}
syncScene();
let flying = 0;
function fly(f) {
  if (!scene || flying > 6 || !f.to || f.to.includes(',')) return;
  if (f.proto === 'UART') {
    const pipe = f.text.match(/"pipe_c": ?(-?[\d.]+|null)/)?.[1], cmd = f.text.match(/^\$CMD,(\w+),(\w+)/);
    const label = f.injected ? '乱码' : cmd ? `${cmd[1] === 'HEAT' ? '加热' : cmd[1]} ${cmd[2] === '1' ? '开' : cmd[2] === '0' ? '关' : cmd[2]}` : pipe ? (pipe === 'null' ? '管温 ?' : `管 ${(+pipe).toFixed(1)}°C`) : f.text.slice(0, 12);
    flying++; scene.packet({ from: f.from, to: f.to, kind: f.injected ? 'noise' : 'serial', label, duration: 0.8 }).finally(() => flying--);
    return;
  }
  const kind = f.proto === 'MQTT' ? 'mqtt' : f.proto === 'ICMP' ? 'icmp' : f.proto === 'ARP' ? null : f.proto === 'TCP' && /→ (80|8080|443) |^(80|8080|443) →/.test(f.text) && !/\[ACK\]$/.test(f.text) ? 'http' : null;
  if (!kind) return;
  const temp = f.text.match(/"temp_c": ?([\d.]+)/)?.[1];
  const label = f.proto === 'MQTT' ? (temp ? temp + ' °C' : f.text.split(' ')[0]) : kind === 'http' ? 'HTTP' : null;
  flying++; scene.packet({ from: f.from, to: f.to, kind, label, duration: 1.0 }).finally(() => flying--);
}

// ── device cards ────────────────────────────────────────
const lastGood = {};
const isPico = (n) => project.nodes[n]?.kind === 'pico';
const picoSpeed = {};
const speedText = (n) => (picoSpeed[n] == null ? '速度 …' : `速度 ×${picoSpeed[n] >= 0.995 ? '1.0' : picoSpeed[n].toFixed(2)}`);
setInterval(() => {
  if (!state.ready) return;
  for (const n of NODES) if (isPico(n)) cons[n].speed().then((r) => {
    if (r == null) return;
    picoSpeed[n] = Math.min(1, r);
    const s = document.querySelector(`[data-speed="${n}"]`); if (s) { s.textContent = speedText(n); s.classList.toggle('slow', r < 0.5); }
  }).catch(() => {});
}, 3000);
const usedBy = (p) => NODES.filter((n) => Object.values(project.nodes[n].files).includes(p));
const isStale = (n, p) => !!bench?.deployed[n] && bench.deployed[n][p] !== files.get(p);
let menu = null;
function closeMenu() { menu?.remove(); menu = null; }
addEventListener('pointerdown', (e) => { if (menu && !menu.contains(e.target)) closeMenu(); });
addEventListener('keydown', (e) => { if (e.key === 'Escape') closeMenu(); });
function openMenu(anchor, items) {
  closeMenu();
  const r = anchor.getBoundingClientRect();
  menu = el('div', { class: 'menu', role: 'menu' }, ...items.map(([label, fn, cls]) => el('button', { role: 'menuitem', class: cls ?? '', onclick: () => { closeMenu(); fn(); } }, label)));
  document.body.append(menu);
  menu.style.top = Math.min(innerHeight - menu.offsetHeight - 8, r.bottom + 4) + 'px';
  menu.style.left = Math.max(8, Math.min(innerWidth - menu.offsetWidth - 8, r.right - menu.offsetWidth)) + 'px';
  menu.querySelector('button')?.focus();
}
function nodeStatus(n) {
  const p = state.power[n], cut = !isPico(n) && !state.faults[n].up;
  if (p.power === 'boot') return ['run', `开机 ${Math.round(p.progress * 100)}%`];
  if (p.power !== 'ready') return ['', '未启动'];
  if (cut) return ['bad', '网线已拔'];
  return state.app[n] === 'running' ? ['app', '程序运行中'] : ['ok', '已就绪'];
}
const ANALOG = ['tmp102', 'ads1115', 'analog', 'max31855'];
function partControl(p, linked) {
  const off = !linked || !!state.busy;
  if (ANALOG.includes(p.type)) {
    const volts = p.type === 'analog' && p.dry == null;
    const [min, max, step, unit, digits] = p.type === 'tmp102' ? [-10, 50, 0.5, '°C', 1] : p.type === 'max31855' ? [-20, 60, 0.25, '°C', 2] : volts ? [0, 3.3, 0.05, 'V', 2] : [0, 100, 1, '%', 0];
    const cur = partValue(p.id), broken = p.type === 'max31855' && cur === null;
    const v = cur ?? lastGood[p.id] ?? PARTS.find((x) => x.id === p.id)?.value ?? (min + max) / 2;
    const val = el('span', { class: 'val' }, broken ? '断线' : `${(+v).toFixed(digits)} ${unit}`);
    const range = el('input', { type: 'range', min, max, step, value: v, disabled: off || broken, 'aria-label': `${p.label ?? p.id}（${unit}）` });
    range.oninput = () => { val.textContent = `${(+range.value).toFixed(digits)} ${unit}`; };
    range.onchange = () => { try { bench.parts.set(p.id, +range.value); } catch (err) { toast(err.message); } };
    if (p.type !== 'max31855') return [range, val];
    // a thermocouple can come loose: the MAX31855 then reports an open-circuit fault
    const cut = el('button', { class: 'mini', 'aria-pressed': String(broken), disabled: off, title: '模拟热电偶断线（MAX31855 报故障）',
      onclick: () => { if (broken) bench.parts.set(p.id, lastGood[p.id] ?? v); else { lastGood[p.id] = +range.value; bench.parts.set(p.id, null); } renderDevices(); } }, broken ? '接上' : '断线');
    return [range, el('span', { class: 'valgroup' }, val, cut)];
  }
  if (p.type === 'button' || p.type === 'switch') {
    const v = partValue(p.id);
    return [el('button', { 'aria-pressed': String(!!v), disabled: off, onclick: () => bench.parts.set(p.id, v ? 0 : 1) }, v ? '松开' : '按下')];
  }
  const v = partValue(p.id);
  return [el('span', { class: 'lamp' + (v ? ' on' : ''), role: 'img', 'aria-label': `${p.label ?? p.id}：${v ? '开' : '关'}` }, v ? '开' : '关')];
}
function renderDevices() {
  const ready = NODES.filter((n) => state.power[n].power === 'ready').length;
  $('nodeSummary').textContent = state.booting || state.ready ? `${ready} / ${NODES.length} 已就绪` : `${NODES.length} 个节点`;
  $('devices').replaceChildren(...NODES.map((n) => {
    const spec = project.nodes[n], [cls, text] = nodeStatus(n), canAct = state.ready && !state.busy;
    const running = state.app[n] === 'running';
    const runBtn = el('button', { class: 'iconbtn', disabled: !canAct, title: running ? '停止程序' : '部署并启动程序', 'aria-label': running ? `停止 ${n} 的程序` : `部署并启动 ${n} 的程序`,
      onclick: (e) => { e.stopPropagation(); toggleApp(n); } }, running ? '■' : '▶');
    const moreBtn = el('button', { class: 'iconbtn', title: '更多', 'aria-label': `${n} 的更多操作`, 'aria-haspopup': 'menu',
      onclick: (e) => { e.stopPropagation(); openMenu(e.currentTarget, [
        ['部署代码到这个节点', () => deployNode(n)],
        [isPico(n) ? '打开 MicroPython 交互' : '打开终端', () => { openShell(n); }],
        ['查看程序日志', () => { logNode = n; pick('logNodes', () => logNode, (x) => { logNode = x; refreshLogs(); }); showTab('logs'); }],
        ...(isPico(n) ? [] : [['重置节点（清掉安装的软件和改动）', () => { if (confirm(`把 ${n} 恢复成干净的系统？已安装的软件包和节点上的改动都会丢掉，页面会重新加载。`)) resetNode(n); }, 'danger']]),
      ]); } }, '⋯');
    const pk = spec.packages ?? [], su = state.setup[n];
    const where = isPico(n) ? el('span', { class: 'ip', title: `UART0（GP0/GP1）接到 ${spec.uart} 的 /dev/ttyTB0` }, `MicroPython · 串口→${spec.uart}`) : el('span', { class: 'ip' }, spec.ip);
    const speed = isPico(n) && state.ready ? el('span', { class: 'speed', 'data-speed': n, title: '模拟的 RP2040 相对真实时间的速度。MicroPython 的时钟是模拟时间，主机忙时会变慢。' }, speedText(n)) : null;
    const meta = el('div', { class: 'meta' }, el('span', { class: cls === 'app' ? 'ok' : cls }, text), where, speed,
      pk.length ? el('span', { title: pk.join(' ') }, '依赖 ', el('span', { class: su === 'failed' ? 'bad' : su === 'begin' ? 'run' : su ? 'ok' : '' }, su === 'begin' ? '安装中…' : su === 'failed' ? '安装失败' : su === 'cached' || su === 'installed' ? '已安装' : `${pk.length} 个包`)) : null);
    const myParts = PARTS.filter((p) => p.node === n);
    const partsBox = myParts.length ? el('div', { class: 'parts' }, ...myParts.map((p) => {
      const linked = !!bench?.parts.links[n];
      const pin = isPico(n) ? 'GP' : 'GPIO';
      const sub = p.type === 'relay' || p.type === 'led' || p.type === 'button' || p.type === 'switch' ? `${pin}${p.pin}`
        : p.type === 'analog' ? `ADC${p.adc ?? p.pin - 26}` : p.type === 'max31855' ? `SPI${p.bus ?? 0} CS${p.cs}` : `I2C ${p.addr}`;
      const [ctl, val] = partControl(p, linked);
      const analog = ANALOG.includes(p.type);
      return el('div', { class: 'part' + (analog ? ' analog' : '') + (linked || !state.ready ? '' : ' off'), title: `${p.type} · ${sub}` },
        el('span', { class: 'pname' }, p.label ?? p.id, el('span', { class: 'psub' }, sub)), analog ? val : ctl, analog ? ctl : null);
    })) : null;
    const filesBox = el('ul', { class: 'files' }, ...[...new Set(Object.values(spec.files))].map((p) => el('li', {}, el('button', { 'aria-current': String(p === state.current), onclick: () => openTab(p), title: `部署到 ${Object.entries(spec.files).find(([, s]) => s === p)[0]}` },
      el('span', { class: 'mono' }, p.split('/').pop()), el('span', { class: 'fdir' }, p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : ''), isStale(n, p) ? el('span', { class: 'fdot', title: '有修改还没部署' }) : null))));
    const card = el('section', { class: 'dev' + (state.selected === n ? ' sel' : ''), 'aria-label': `${n}（${spec.role}）` },
      el('header', { onclick: () => selectNode(n) }, el('span', { class: 'dot ' + cls }), el('span', { class: 'name' }, n), el('span', { class: 'role' }, spec.role), el('span', { class: 'grow' }), runBtn, moreBtn),
      meta, partsBox, filesBox);
    return card;
  }));
}
function selectNode(n) {
  state.selected = n; $('selName').textContent = n === 'router' ? '路由器（上外网）' : n;
  syncScene(); renderDevices(); refreshControls();
}
async function toggleApp(n) {
  try {
    if (state.app[n] === 'running') await bench.stop(n);
    else { await bench.setup(n); if (bench.stale()[n] || !bench.deployed[n]) await bench.deploy(n); await bench.start(n); }
  } catch (e) { toast(e.message.split('\n')[0], 6000); }
  renderAll();
}
async function deployNode(n) {
  try { await bench.deploy(n); toast(`已部署到 ${n}`); } catch (e) { toast('部署失败：' + e.message); }
  renderAll();
}

// ── editor ──────────────────────────────────────────────
const editor = createEditor($('cm'), {
  onChange: (path, text) => { files.set(path, text); renderTabs(); renderEditorBar(); renderDevicesSoon(); },
  onReviewDone: (path) => { delete state.review[path]; editor.endReview(); renderEditorBar(); toast('改动审阅完了'); },
});
let devTimer = 0;
const renderDevicesSoon = () => { clearTimeout(devTimer); devTimer = setTimeout(renderDevices, 300); };
function openTab(p) {
  if (!state.tabs.includes(p)) state.tabs.push(p);
  state.current = p; editor.open(p, files.get(p));
  renderTabs(); renderEditorBar(); renderDevices();
}
function closeTab(p) {
  state.tabs = state.tabs.filter((x) => x !== p);
  if (state.current === p) { const next = state.tabs.at(-1); if (next) openTab(next); else { state.current = null; editor.open('', ''); editor.setReadOnly(true); } }
  renderTabs(); renderEditorBar(); renderDevices();
}
function renderTabs() {
  $('fileTabs').replaceChildren(...state.tabs.map((p) => {
    const dirty = usedBy(p).some((n) => isStale(n, p)) || (!bench?.deployed[usedBy(p)[0]] && files.get(p) !== original.get(p));
    return el('div', { class: 'ftab', role: 'tab', tabindex: 0, 'aria-selected': String(p === state.current), title: p, onclick: () => openTab(p), onkeydown: (e) => { if (e.key === 'Enter') openTab(p); } },
      p.split('/').pop(), dirty || state.review[p] ? el('span', { class: 'fdot', title: state.review[p] ? '有 AI 改动待审阅' : '有修改' }) : null,
      el('button', { class: 'x', 'aria-label': `关闭 ${p}`, onclick: (e) => { e.stopPropagation(); closeTab(p); } }, '×'));
  }));
}
function renderEditorBar() {
  const p = state.current;
  if (!p) { $('edPath').textContent = '没有打开的文件'; $('edNodes').textContent = ''; $('edState').textContent = ''; $('deployBtn').disabled = true; $('revert').disabled = true; $('review').hidden = true; return; }
  const nodes = usedBy(p);
  $('edPath').textContent = p;
  $('edNodes').textContent = nodes.length ? '→ ' + nodes.map((n) => `${n}:${Object.entries(project.nodes[n].files).find(([, s]) => s === p)[0]}`).join('、') : '测试定义';
  const deployed = nodes.length && nodes.every((n) => bench?.deployed[n]), stale = nodes.some((n) => isStale(n, p));
  const b = $('edState');
  if (stale) { b.className = 'badge dirty'; b.textContent = '有修改，未部署'; }
  else if (deployed) { b.className = 'badge live'; b.textContent = '节点上是这一版'; }
  else { b.className = 'badge' + (files.get(p) !== original.get(p) ? ' dirty' : ''); b.textContent = files.get(p) !== original.get(p) ? '已修改' : ''; }
  $('revert').disabled = files.get(p) === original.get(p);
  $('deployBtn').disabled = !state.ready || !!state.busy || !nodes.length;
  $('deployBtn').textContent = nodes.length > 1 ? `部署到 ${nodes.length} 个节点` : nodes.length ? `部署到 ${nodes[0]}` : '部署到节点';
  const rv = state.review[p], pending = rv ? editor.pending() : 0;
  $('review').hidden = !pending;
  if (pending) $('reviewText').textContent = `AI 修改了这个文件：${pending} 处改动待审阅。逐处接受或撤销（改动旁边有按钮），也可以一次全部处理。测试用的已经是新代码。`;
}
$('acceptAll').onclick = () => { editor.acceptAll(); };
$('rejectAll').onclick = () => { editor.rejectAll(); };
$('revert').onclick = () => { const p = state.current; if (!confirm(`把 ${p} 恢复成项目里的原始版本？`)) return; files.set(p, original.get(p)); delete state.review[p]; editor.set(p, original.get(p)); editor.open(p, original.get(p)); renderAll(); };
$('deployBtn').onclick = async () => {
  const nodes = usedBy(state.current); $('deployBtn').disabled = true;
  try { for (const n of nodes) await bench.deploy(n); toast('已部署到 ' + nodes.join('、')); } catch (e) { toast('部署失败：' + e.message); }
  renderAll();
};
addEventListener('keydown', (e) => { if ((e.ctrlKey || e.metaKey) && e.key === 's') { e.preventDefault(); if (!$('deployBtn').disabled) $('deployBtn').click(); } });

// ── tests ───────────────────────────────────────────────
const fmtSeq = (a) => { if (!a.length) return '无'; const out = []; for (let i = 0; i < a.length; i++) { let j = i; while (j + 1 < a.length && a[j + 1] === a[j] + 1) j++; out.push(i === j ? `#${a[i]}` : `#${a[i]}–#${a[j]}`); i = j; } return out.join(' '); };
function renderTests() {
  const done = Object.values(results), pass = done.filter((r) => r.pass).length;
  $('testSummary').textContent = done.length ? `${pass} / ${tests.length} 通过` : `${tests.length} 个`;
  $('testList').replaceChildren(...tests.map((t) => {
    const r = results[t.file], running = state.busy === t.file;
    const st = running ? ['run', '运行中…'] : r ? (r.pass ? ['pass', '通过'] : ['fail', '失败']) : ['', '未运行'];
    return el('li', { class: 'test' },
      el('span', { class: 'tname' }, t.name),
      el('span', { class: 'row' }, el('span', { class: 'st ' + st[0] }, st[1]), el('button', { disabled: !state.ready || !!state.busy, onclick: () => runTest(t.file), 'aria-label': `运行测试：${t.name}` }, '运行')),
      el('span', { class: 'tabout' }, r && !r.pass ? r.checks.filter((c) => !c.pass).map((c) => describeCheck(c, r)).join('；') : t.about));
  }));
  $('runAll').disabled = !state.ready || !!state.busy;
}
const recvOf = (t) => (Array.isArray(t.expect) ? t.expect : [t.expect]).find((x) => x.file);
function describeCheck(c, r) {
  const name = (id) => PARTS.find((p) => p.id === id)?.label ?? id;
  if (c.part) {
    if (c.never) return `${c.pass ? '' : '出错：'}${name(c.part)}${c.pass ? '没有' : ''}变为${c.value ? '开' : '关'}`;
    return `${c.pass ? '' : '没有做到：'}${c.between ? `${c.between[0]}–${c.between[1]} 秒内` : ''}${name(c.part)}变为${c.value ? '开' : '关'}`;
  }
  return c.pass ? `${c.node} 收到全部数据${r.duplicates ? `（重复 ${r.duplicates} 条已去重）` : ''}` : `${c.node} 收到 ${r.received.length} 条，缺 ${fmtSeq(r.missing)}`;
}
async function runTest(file) {
  if (!state.ready || state.busy) return { error: 'busy' };
  const t = tests.find((x) => x.file === file); if (!t) return { error: 'no such test: ' + file };
  state.busy = file; renderAll();
  $('tlTitle').textContent = '时间轴 · ' + t.name; setVerdict('run', '运行中…'); tlEvents = []; tlResult = null; tlTest = t; drawTimeline();
  try {
    const r = await bench.runTest({ ...JSON.parse(files.get(file)), file });
    results[file] = r; tlResult = r;
    setVerdict(r.pass ? 'pass' : 'fail', (r.pass ? '✓ 通过：' : '✗ 失败：') + r.checks.map((c) => describeCheck(c, r)).join('；'));
    return r;
  } catch (e) { setVerdict('fail', '运行出错：' + e.message.split('\n')[0]); return { error: e.message }; }
  finally { state.busy = null; for (const n of NODES) state.app[n] = 'stopped'; renderAll(); drawTimeline(); syncAll(); }
}
$('runAll').onclick = async () => { for (const t of tests) await runTest(t.file); };
function setVerdict(kind, text) { const v = $('tlVerdict'); v.className = 'verdict ' + kind; v.textContent = text; }
$('ciBtn').onclick = async () => {
  const cmd = `UNKERNEL=/path/to/unkernel KERNEL=/path/to/tabboard-kernel.wasm IMG=out/rpios-node.ext4 node lab/cli.mjs projects/${PROJECT}`;
  try { await navigator.clipboard.writeText(cmd); } catch {}
  toast('已复制：' + cmd + '。命令行读磁盘上的项目文件，页面里的修改要先存回项目目录。', 9000);
};

// ── timeline ────────────────────────────────────────────
let tlEvents = [], tlResult = null, tlTest = null, tlPending = false;
const FAULT = { restart: '重启程序', unplug: '拔网线', loss: '丢包', delay: '延迟', exec: '', serial: '串口干扰' };
function drawTimeline() {
  if (tlPending) return; tlPending = true;
  requestAnimationFrame(() => {
    tlPending = false;
    const svg = $('tl'), W = svg.clientWidth || 600, H = svg.clientHeight || 140;
    svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
    const readyEv = tlEvents.find((e) => e.kind === 'ready'), readyT = readyEv?.at ?? 0;
    const left = 120, right = 14, span = Math.max(20, tlTest?.timeout ? Math.min(tlTest.timeout + readyT, Math.max(24, (tlEvents.at(-1)?.t ?? 0) + 4)) : 24);
    const x = (t) => left + (Math.min(t, span) / span) * (W - left - right);
    // what nodes sent: MQTT publishes, and readings on a serial line (lines carrying a "seq")
    const sends = tlEvents.filter((e) => e.kind === 'publish' || (e.kind === 'serial' && !e.injected && /"seq": ?\d+/.test(e.text)))
      .map((e) => (e.kind === 'publish' ? e : { ...e, seq: +e.text.match(/"seq": ?(\d+)/)[1] }));
    const senders = [...new Set(sends.map((e) => e.node))];
    const recvX = tlTest ? recvOf(tlTest) : null;
    const partIds = [...new Set(tlEvents.filter((e) => e.kind === 'part').map((e) => e.id))];
    const partName = (id) => PARTS.find((p) => p.id === id)?.label ?? id;
    const lanes = ['故障', ...senders.map((s) => s + ' 发出'), ...(recvX ? [`${recvX.node} 收到`] : []), ...partIds.map(partName)];
    const lh = Math.min(28, (H - 26) / lanes.length), y = (i) => 8 + i * lh + lh / 2;
    let s = '';
    lanes.forEach((name, i) => { s += `<text x="8" y="${y(i) + 4}" fill="#97a3b4" font-size="12">${esc(name.length > 14 ? name.slice(0, 13) + '…' : name)}</text><line x1="${left}" x2="${W - right}" y1="${y(i)}" y2="${y(i)}" stroke="#1d2533"/>`; });
    for (let t = 0; t <= span; t += 5) s += `<line x1="${x(t)}" x2="${x(t)}" y1="6" y2="${H - 18}" stroke="#161d29"/><text x="${x(t)}" y="${H - 4}" fill="#6f7c8f" font-size="11" text-anchor="middle">${t}s</text>`;
    const open = {}, bar = (b, end) => `<rect x="${x(b.t)}" y="${y(0) - 9}" width="${Math.max(3, x(end) - x(b.t))}" height="18" rx="4" fill="rgba(255,123,123,.28)" stroke="#ff7b7b" stroke-opacity=".6"/><text x="${x(b.t) + 6}" y="${y(0) + 4}" fill="#ffc2c2" font-size="11">${esc(b.node + ' ' + (b.label ?? FAULT[b.fault] ?? b.fault))}</text>`;
    for (const e of tlEvents.filter((e) => e.kind === 'fault')) { const k = e.node + e.fault; if (e.state === 'begin') open[k] = e; else if (open[k]) { s += bar(open[k], Math.max(e.t, open[k].t + 0.6)); delete open[k]; } }
    for (const b of Object.values(open)) s += bar(b, tlEvents.at(-1)?.t ?? b.t);
    const recv = senders.length + 1, firstArrive = {}, lastSent = {};
    if (readyEv) s += `<line x1="${x(readyT)}" x2="${x(readyT)}" y1="6" y2="${H - 18}" stroke="#7fdcff" stroke-dasharray="3 3" stroke-opacity=".7"/><text x="${x(readyT) + 4}" y="${H - 20}" fill="#7fdcff" font-size="10">开始计时</text>`;
    for (const e of sends) {
      const li = senders.indexOf(e.node) + 1;
      if (e.dropped) s += `<path d="M${x(e.t) - 4} ${y(li) - 4} l8 8 M${x(e.t) + 4} ${y(li) - 4} l-8 8" stroke="#ff7b7b" stroke-width="2"><title>#${e.seq} 被交换机丢弃</title></path>`;
      else s += `<circle cx="${x(e.t)}" cy="${y(li)}" r="4" fill="#ffb547"><title>${esc(e.node)} 发出 #${e.seq ?? '?'}</title></circle>`;
      if (e.seq != null) { lastSent[e.seq] = e.t; if (!e.dropped && firstArrive[e.seq] == null) firstArrive[e.seq] = e.t; }
    }
    partIds.forEach((id, k) => {
      const li = lanes.length - partIds.length + k, ev = tlEvents.filter((e) => e.kind === 'part' && e.id === id), type = PARTS.find((p) => p.id === id)?.type;
      const p = PARTS.find((q) => q.id === id), analog = ANALOG.includes(type);
      const unit = type === 'tmp102' || type === 'max31855' ? '°C' : type === 'ads1115' || (type === 'analog' && p?.dry != null) ? '%' : type === 'analog' ? 'V' : '';
      let prevX = left, on = false;
      for (const e of ev) {
        s += `<line x1="${prevX}" x2="${x(e.t)}" y1="${y(li)}" y2="${y(li)}" stroke="${on ? '#ffb547' : '#2b3546'}" stroke-width="${on ? 4 : 2}"/>`;
        s += `<circle cx="${x(e.t)}" cy="${y(li)}" r="3.5" fill="${e.set ? '#7fdcff' : e.value ? '#ffb547' : '#97a3b4'}"><title>${esc(partName(id))} ${e.set ? '被设为' : '变为'} ${e.value}</title></circle>`;
        s += `<text x="${x(e.t) + 5}" y="${y(li) - 6}" fill="#c3cddb" font-size="10">${analog ? (e.value == null ? '断线' : e.value + unit) : e.value ? '开' : '关'}</text>`;
        prevX = x(e.t); on = !analog && !!e.value;
      }
      if (ev.length) s += `<line x1="${prevX}" x2="${x(tlEvents.at(-1)?.t ?? 0)}" y1="${y(li)}" y2="${y(li)}" stroke="${on ? '#ffb547' : '#2b3546'}" stroke-width="${on ? 4 : 2}"/>`;
    });
    if (recvX) {
      const want = Array.from({ length: recvX.seq[1] - recvX.seq[0] + 1 }, (_, i) => recvX.seq[0] + i);
      for (const q of want) {
        const got = tlResult?.received.includes(q), t = firstArrive[q] ?? lastSent[q];
        if (t == null) continue;
        if (tlResult && !got) s += `<circle cx="${x(t)}" cy="${y(recv)}" r="5" fill="none" stroke="#ff7b7b" stroke-width="2"><title>#${q} 没有到达 ${esc(recvX.node)}</title></circle><text x="${x(t)}" y="${y(recv) - 8}" fill="#ff9a9a" font-size="10" text-anchor="middle">${q}</text>`;
        else s += `<circle cx="${x(t)}" cy="${y(recv)}" r="4" fill="${tlResult ? '#6ee7a8' : '#3d7a5c'}"><title>#${q}${tlResult ? ' 已记录' : ''}</title></circle>`;
      }
      if (tlResult) { const unsent = want.filter((q) => !tlResult.received.includes(q) && lastSent[q] == null); if (unsent.length) s += `<text x="${Math.min(W - 240, x(Math.max(0, ...Object.values(lastSent)) + 1.5))}" y="${y(Math.max(1, senders.length)) + 4}" fill="#ff9a9a" font-size="12">${fmtSeq(unsent)} 根本没有发出</text>`; }
    }
    for (const e of tlEvents.filter((e) => e.kind === 'app')) s += `<path d="M${x(e.t)} ${H - 22} l4 -6 h-8z" fill="${e.state === 'started' ? '#6ee7a8' : '#ff7b7b'}"><title>${esc(e.node)} 程序${e.state === 'started' ? '启动' : '停止'}</title></path>`;
    if (!tlTest) s += `<text x="${(W + left) / 2}" y="${H / 2}" fill="#6f7c8f" font-size="13" text-anchor="middle">运行一个测试：这里会显示每条数据的去向、故障发生的时间和元件的变化</text>`;
    svg.innerHTML = s;
  });
}
new ResizeObserver(drawTimeline).observe($('tl'));
drawTimeline();

// ── frames, logs, shell, tabs ───────────────────────────
let frameFilter = '', frameDirty = false;
function renderFrames() {
  if (frameDirty) return; frameDirty = true;
  requestAnimationFrame(() => {
    frameDirty = false;
    $('frameCount').textContent = bench ? `${bench.frames.length}` : '';
    if ($('frames').closest('[hidden]')) return;
    const list = (bench?.frames ?? []).filter((f) => !frameFilter || (frameFilter === 'drop' ? f.dropped : f.proto === frameFilter)).slice(-400);
    const box = $('frames'), stick = box.scrollTop + box.clientHeight > box.scrollHeight - 30;
    box.innerHTML = list.map((f) => `<div class="f p-${f.proto}${f.dropped ? ' drop' : ''}"><span class="t">${f.t.toFixed(1)}</span><span class="r">${esc(f.from)}→${esc(f.to || '广播')}</span><span>${f.proto}</span><span title="${esc(f.text)}">${f.dropped ? '[丢弃：' + (f.dropped === 'unplugged' ? '网线已拔' : '丢包') + '] ' : ''}${esc(f.text)}</span></div>`).join('') || '<div class="dim">还没有报文。</div>';
    if (stick) box.scrollTop = box.scrollHeight;
  });
}
document.querySelectorAll('[data-p]').forEach((b) => { b.onclick = () => { frameFilter = b.dataset.p; document.querySelectorAll('[data-p]').forEach((x) => x.setAttribute('aria-pressed', String(x === b))); renderFrames(); }; });
let logNode = NODES[0], shellNode = NODES[0];
const pick = (box, cur, set) => { $(box).replaceChildren(...NODES.map((n) => el('button', { 'aria-pressed': String(n === cur()), onclick: () => { set(n); pick(box, cur, set); } }, n))); };
pick('logNodes', () => logNode, (n) => { logNode = n; refreshLogs(); });
// a Linux node's terminal runs shell commands; a Pico's runs MicroPython (raw REPL), like mpremote exec
const shellHint = () => { $('shellIn').placeholder = isPico(shellNode) ? '在 Pico 上执行 MicroPython，例如：import machine; print(machine.freq())' : '在节点里执行命令'; };
const setShell = (n) => { shellNode = n; shellHint(); };
pick('shellNodes', () => shellNode, setShell);
shellHint();
function openShell(n) { setShell(n); pick('shellNodes', () => shellNode, setShell); showTab('shell'); }
async function refreshLogs() {
  if (!state.ready || $('logs').closest('[hidden]')) return;
  const t = await bench.logs(logNode, 80).catch((e) => e.message);
  $('logs').textContent = t || (isPico(logNode) ? '（还没有输出。main.py 里 print 的内容会显示在这里，就是 USB 串口上的输出）' : '（日志是空的。程序启动后会写在 /var/log/tb/app.log）');
  $('logs').scrollTop = 1e9;
}
setInterval(refreshLogs, 2500);
$('shellForm').onsubmit = async (e) => {
  e.preventDefault(); const cmd = $('shellIn').value.trim(); if (!cmd || !state.ready) return; $('shellIn').value = '';
  $('shellOut').textContent += `${shellNode}${isPico(shellNode) ? ' >>>' : '#'} ${cmd}\n`;
  const out = await cons[shellNode].sh(cmd, 120000).catch((err) => '出错：' + err.message.split('\n').slice(-1)[0]);
  $('shellOut').textContent += out + '\n'; $('shellOut').scrollTop = 1e9;
};
function showTab(name) { document.querySelectorAll('[data-tab]').forEach((x) => x.setAttribute('aria-selected', String(x.dataset.tab === name))); document.querySelectorAll('[data-panel]').forEach((p) => { p.hidden = p.dataset.panel !== name; }); renderFrames(); refreshLogs(); }
document.querySelectorAll('[data-tab]').forEach((b) => { b.onclick = () => showTab(b.dataset.tab); });

// ── manual faults on the selected node ──────────────────
function refreshControls() {
  const n = state.selected, f = state.faults[n], off = !state.ready || !!state.busy || isPico(n);   // a Pico has no network port
  for (const [id, on, label] of [['fUnplug', !f.up, f.up ? '拔网线' : '插回网线'], ['fLoss', f.loss > 0, '丢包 30%'], ['fDelay', f.delayMs > 0, '延迟 300ms']]) { $(id).disabled = off; $(id).setAttribute('aria-pressed', String(on)); $(id).textContent = label; }
}
$('fUnplug').onclick = () => bench.link(state.selected, { up: !state.faults[state.selected].up });
$('fLoss').onclick = () => bench.link(state.selected, { loss: state.faults[state.selected].loss ? 0 : 0.3 });
$('fDelay').onclick = () => bench.link(state.selected, { delayMs: state.faults[state.selected].delayMs ? 0 : 300 });

// ── saved node state ────────────────────────────────────
// Each node's disk overlay lives in IndexedDB, named after the project, the node and the image version. One tab per
// project may own it (two writers would corrupt it); another tab runs without saving.
let persistTag = null;
const persistName = (n) => persistTag && `tabboard/${PROJECT}/${n}/${persistTag}`;
async function setupPersistence() {
  if (params.get('persist') === '0' || typeof indexedDB === 'undefined') return ['', '不保存（已关闭）'];
  const tag = (await fetch('./node.img', { method: 'HEAD' })).headers.get('etag')?.replace(/\W/g, '');
  if (!tag) return ['bad', '不保存（拿不到镜像版本）'];
  const got = await new Promise((resolve) => navigator.locks?.request(`tabboard/${PROJECT}`, { ifAvailable: true }, (lock) => { resolve(!!lock); return lock ? new Promise(() => {}) : null; }) ?? resolve(true));
  if (!got) return ['bad', '不保存：这个项目在另一个标签页开着'];
  persistTag = tag;
  const resetList = JSON.parse(sessionStorage.getItem('tabboard-reset') ?? '[]');
  if (resetList.length) {
    const { resetHttpDisk } = await import('./uk/web.mjs');
    for (const n of resetList) await resetHttpDisk(persistName(n));
    sessionStorage.removeItem('tabboard-reset');
    toast('已把 ' + resetList.join('、') + ' 恢复成干净的系统');
  }
  return ['ok', '节点改动保存在本浏览器'];
}
let syncId = 0;
function syncAll() {
  if (!persistTag) return Promise.resolve();
  return Promise.all(Object.values(workers).map((w) => new Promise((resolve) => {
    const id = ++syncId, on = ({ data: m }) => { if (m.t === 'synced' && m.id === id) { w.removeEventListener('message', on); resolve(m.ok); } };
    w.addEventListener('message', on); w.postMessage({ t: 'sync', id }); setTimeout(resolve, 25000);
  })));
}
function resetNode(n) {
  const list = JSON.parse(sessionStorage.getItem('tabboard-reset') ?? '[]'); list.push(n);
  sessionStorage.setItem('tabboard-reset', JSON.stringify([...new Set(list)]));
  location.reload();
}

// ── boot ────────────────────────────────────────────────
// A Pico runs in its own worker (rp2040js + MicroPython); `cons[name]` is a proxy with the PicoNode methods the
// bench calls, and `sh` runs MicroPython for the terminal.
function bootPico(name) {
  const worker = new Worker('./vendor/pico-worker.js', { type: 'module' });
  let seq = 0, onBoard = () => {}, resolveReady, failed;
  const pending = new Map(), ready = new Promise((res, rej) => { resolveReady = res; failed = rej; });
  const call = (fn, ...args) => new Promise((resolve, reject) => { const id = ++seq; pending.set(id, { resolve, reject }); worker.postMessage({ t: 'call', id, fn, args }); });
  worker.onmessage = ({ data: m }) => {
    if (m.t === 'result') { const p = pending.get(m.id); pending.delete(m.id); if (m.error) p?.reject(new Error(m.error)); else p?.resolve(m.value); }
    else if (m.t === 'board') onBoard(m.m);
    else if (m.t === 'ready') resolveReady(m.info);
    else if (m.t === 'error') failed(new Error(`${name}: ${m.message}`));
  };
  worker.onerror = (e) => failed(new Error(`${name}: ${e.message ?? 'worker error'}`));
  worker.postMessage({ t: 'start', bootrom: new URL('./pico/bootrom.bin', location.href).href, firmware: new URL('./pico/micropython.uf2', location.href).href, wiring: picoWiring(PARTS, name) });
  cons[name] = {
    putFile: (p, t) => call('putFile', p, t), start: () => call('start'), stop: () => call('stop'),
    logs: (n) => call('logs', n), clearLogs: () => call('clearLogs'), sh: (code) => call('exec', code), speed: () => call('speed'),
    attach: () => { onBoard = bench.connectPeriph(name, (msg) => worker.postMessage({ t: 'board', m: msg })); call('hello'); },
  };
  picoWorkers[name] = worker; state.power[name] = { power: 'boot', progress: 0 };
  return ready.then((info) => { state.power[name] = { power: 'ready', progress: 1 }; renderDevices(); syncScene(); return info; });
}
async function boot() {
  if (state.booting || state.ready) return;
  state.booting = true; $('boot').disabled = true; $('boot').textContent = '开机中…';
  const [pcls, ptext] = await setupPersistence();
  $('persistChip').className = 'chip ' + pcls; $('persistChip').lastChild.textContent = ptext;
  const t0 = performance.now();
  const tick = setInterval(() => { for (const n of NODES) if (state.power[n].power === 'boot') state.power[n] = { power: 'boot', progress: Math.min(0.95, (performance.now() - t0) / (45000 + NODES.length * 12000)) }; syncScene(); renderDevices(); }, 700);
  let i = 0;
  const ready = NODES.map((name) => {
    if (isPico(name)) return bootPico(name);
    i++;
    const worker = new Worker('./node-worker.js', { type: 'module' });
    const port = sw.port(name, [0x52, 0x54, 0, 0x0b, 2, i]);
    port.attach({ receiveFrame: (f) => worker.postMessage({ t: 'frame', f }, [f.buffer]) });
    const con = nodeConsole(name, (s) => worker.postMessage({ t: 'input', s }));
    let failed; const failure = new Promise((_, rej) => { failed = rej; });
    let periphFeed = null;
    worker.onmessage = ({ data: m }) => {
      if (m.t === 'frame') port.send(m.f);
      else if (m.t === 'out') con.feed(m.b);
      else if (m.t === 'periph-open') periphFeed = lineReader(bench.connectPeriph(name, (msg) => worker.postMessage({ t: 'periph-send', m: msg })));
      else if (m.t === 'periph-data') periphFeed?.(m.b);
      else if (m.t === 'periph-close') { periphFeed = null; bench.parts.disconnect(name); }
      else if (m.t === 'error') failed(new Error(`${name}: ${m.message}`));
    };
    worker.onerror = (e) => failed(new Error(`${name}: ${e.message ?? 'worker error'}`));
    worker.postMessage({ t: 'start', mac: [...port.mac], memory: MEM, cmdline: PI_CMDLINE, kernel: new URL('./kernel.wasm', location.href).href, disk: new URL('./node.img', location.href).href, persist: persistName(name) });
    workers[name] = worker; cons[name] = con; state.power[name] = { power: 'boot', progress: 0 };
    return Promise.race([con.piReady(project.nodes[name].ip, MEM), failure]).then((info) => { state.power[name] = { power: 'ready', progress: 1 }; renderDevices(); syncScene(); return info; });
  });
  try {
    const { NetStack, wispBackend } = await import('./uk/web.mjs');
    const wispUrl = new URL('/wisp/', location.href); wispUrl.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
    attachRouter(sw, { NetStack, backend: wispBackend(wispUrl.href) });
    state.power.router = { power: 'ready', progress: 1 };
  } catch (e) { toast('节点暂时上不了外网：' + e.message); }
  bench = new Bench({ sw, nodes: cons, project, files });
  bench.on(onBenchEvent);
  for (const n of NODES) if (isPico(n)) cons[n].attach();
  try {
    await Promise.all(ready);
    state.ready = true; clearInterval(tick);
    $('boot').textContent = `已就绪（${Math.round((performance.now() - t0) / 1000)} 秒）`;
    $('askBtn').disabled = false;
    renderAll();
    // install the nodes' packages in the background (once; kept with the saved node state)
    Promise.all(NODES.map((n) => bench.setup(n).catch((e) => toast(e.message.split('\n')[0], 8000)))).then(syncAll);
    if (persistTag) { setInterval(syncAll, 30000); addEventListener('pagehide', () => { for (const w of Object.values(workers)) w.postMessage({ t: 'sync', id: 0 }); }); }
    pollAgent();
  } catch (e) { clearInterval(tick); $('boot').textContent = '开机失败'; toast(e.message.split('\n')[0], 10000); }
  renderAll();
}
$('boot').onclick = boot;

function onBenchEvent(e) {
  if (e.kind === 'frame') { renderFrames(); if (!e.dropped) fly(e); return; }
  if (state.busy) { tlEvents.push(e); drawTimeline(); }
  if (e.kind === 'link') { state.faults[e.node] = { up: e.up, loss: e.loss, delayMs: e.delayMs }; syncScene(); refreshControls(); renderDevices(); }
  if (e.kind === 'app') { state.app[e.node] = e.state === 'started' ? 'running' : 'stopped'; syncScene(); renderDevices(); }
  if (e.kind === 'setup') { state.setup[e.node] = e.state; renderDevices(); }
  if (e.kind === 'deploy') { renderDevices(); renderTabs(); renderEditorBar(); }
  if (e.kind === 'part' || e.kind === 'board') { syncScene(); renderDevicesSoon(); }
}
function renderAll() { renderDevices(); renderTabs(); renderEditorBar(); renderTests(); refreshControls(); syncScene(); }

// ── AI agent ────────────────────────────────────────────
const sid = (crypto.randomUUID?.() ?? String(Math.random()).slice(2)).replace(/[^\w-]/g, '').slice(0, 32);
fetch('/agent/info?sid=' + sid).then((r) => r.json()).then((i) => { $('aiInfo').textContent = i.key ? `模型：${i.model}（密钥只在服务器上）` : '服务器上没有配置 API 密钥，AI 助手不可用。'; }).catch(() => { $('aiInfo').textContent = 'AI 服务不可用。'; });
const shorten = () => {
  const keep = new Set(['test', 'fault', 'app', 'publish', 'serial', 'ready', 'deploy', 'link', 'part', 'received']);
  return (bench?.events ?? []).filter((e) => keep.has(e.kind)).slice(-150).map((e) => { const d = { ...e }; delete d.kind; delete d.t; return `${e.t}s ${e.kind} ${JSON.stringify(d)}`; }).join('\n');
};
const TOOLS = {
  async project_overview() {
    return { project: project.name, about: project.about, nodes: project.nodes, parts: PARTS, files: paths,
      tests: tests.map((t) => ({ file: t.file, name: t.name, about: t.about, last: results[t.file] ? { pass: results[t.file].pass, checks: results[t.file].checks } : null })), undeployed: bench.stale() };
  },
  async read_file({ path }) { if (!files.has(path)) return { ok: false, error: 'no such file; files: ' + paths.join(', ') }; return { ok: true, content: files.get(path) }; },
  async write_file({ path, content }) {
    if (!files.has(path)) return { ok: false, error: 'only existing project files can be written: ' + paths.join(', ') };
    if (path.startsWith('tests/')) return { ok: false, error: 'tests are the specification: change the application, not the tests' };
    const before = files.get(path);
    files.set(path, content);
    state.review[path] = true;
    if (!state.tabs.includes(path)) state.tabs.push(path);
    editor.set(path, content, { reviewAgainst: before });
    openTab(path);
    return { ok: true, note: 'applied; the developer reviews it in the editor' };
  },
  async deploy({ node }) { if (!project.nodes[node]) return { ok: false, error: 'no such node' }; await bench.deploy(node); return { ok: true }; },
  async run_test({ test }) {
    const r = await runTest(test);
    if (r.error) return { ok: false, error: r.error };
    const logs = {}; for (const n of NODES) logs[n] = await bench.logs(n, 15);
    return { ok: true, result: r, timeline: shorten(), app_logs: logs };
  },
  async get_frames({ protocol, contains, limit = 60 }) {
    return { frames: bench.frames.filter((f) => (!protocol || f.proto === protocol.toUpperCase()) && (!contains || f.text.includes(contains))).slice(-Math.min(200, limit)).map((f) => `${f.t}s ${f.from}->${f.to} ${f.proto} ${f.dropped ? '[DROPPED ' + f.dropped + '] ' : ''}${f.text}`) };
  },
  async get_logs({ node, lines = 40 }) { return { log: await bench.logs(node, Math.min(200, lines)) }; },
  async shell({ node, command }) { if (!cons[node]) return { ok: false, error: 'no such node' }; return { output: (await cons[node].sh(command, 60000)).slice(-6000) }; },
};
async function pollAgent() {
  for (;;) {
    try {
      const r = await fetch('/agent/poll?sid=' + sid);
      if (r.status === 204) continue;
      if (!r.ok) { await sleep(3000); continue; }
      const job = await r.json();
      let result;
      try { result = await (TOOLS[job.name] ?? (async () => ({ ok: false, error: 'unknown tool' })))(job.args ?? {}); } catch (e) { result = { ok: false, error: String(e.message ?? e).slice(0, 500) }; }
      await fetch('/agent/result?sid=' + sid, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: job.id, result }) });
    } catch { await sleep(3000); }
  }
}
const TOOL_NAMES = { project_overview: '看项目', read_file: '读文件', write_file: '改文件', deploy: '部署', run_test: '运行测试', get_frames: '看报文', get_logs: '看日志', shell: '执行命令' };
async function ask(text) {
  if (!state.ready || !text.trim()) return;
  $('hello').hidden = true; $('askBtn').disabled = true;
  const chat = $('chat');
  chat.append(el('div', { class: 'msg me' }, text));
  const steps = el('div', { class: 'steps' }); chat.append(steps); chat.scrollTop = 1e9;
  const add = (node) => { steps.append(node); chat.scrollTop = 1e9; };
  try {
    const r = await fetch('/agent/chat?sid=' + sid, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text }) });
    const reader = r.body.getReader(), dec = new TextDecoder(); let buf = '';
    for (;;) {
      const { value, done } = await reader.read(); if (done) break;
      buf += dec.decode(value, { stream: true });
      let k; while ((k = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, k); buf = buf.slice(k + 1); if (!line) continue;
        const m = JSON.parse(line);
        if (m.type === 'tool') add(el('div', { class: 'tool' }, el('b', {}, TOOL_NAMES[m.name] ?? m.name), ' ', Object.values(m.args ?? {}).map((v) => String(v).slice(0, 60)).join(' ')));
        else if (m.type === 'tool_result') add(el('div', { class: 'res' }, '→ ' + m.text.replace(/\s+/g, ' ').slice(0, 140)));
        else if (m.type === 'thought') add(el('div', { class: 'think' }, m.text));
        else if (m.type === 'answer') { const d = el('div', { class: 'msg ai md' }); d.innerHTML = markdown(m.text); chat.append(d); }
        else if (m.type === 'error') chat.append(el('div', { class: 'msg ai err' }, '出错：' + m.text));
        chat.scrollTop = 1e9;
      }
    }
  } catch (e) { chat.append(el('div', { class: 'msg ai err' }, '出错：' + e.message)); }
  $('askBtn').disabled = false;
}
$('ask').onsubmit = (e) => { e.preventDefault(); const t = $('askText').value; $('askText').value = ''; ask(t); };
$('askText').addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); $('ask').requestSubmit(); } });
document.querySelector('.prompts').replaceChildren(...(project.prompts ?? []).map((q) => el('button', { onclick: () => { if (!state.ready) { toast('先点右上角“启动全部节点”。'); return; } ask(q.ask ?? q); } }, q.label ?? q)));

// ── start ───────────────────────────────────────────────
const first = files.has(project.open) ? project.open : paths.find((p) => !p.startsWith('tests/'));
if (first) openTab(first); else { editor.setReadOnly(true); renderEditorBar(); }
selectNode(state.selected); renderAll();
if (!crossOriginIsolated || !('Suspending' in WebAssembly)) { $('boot').disabled = true; toast('这个浏览器不支持：需要 Chrome 或 Edge 137 以上，并通过 serve.mjs 打开', 15000); }
window.tb = { boot, runTest, ask, state, results, files, project, syncAll, resetNode, editor, sh: (n, c, limit = 600000) => cons[n].sh(c, limit), get bench() { return bench; },
  changed: () => [...files.keys()].filter((p) => files.get(p) !== original.get(p)), openTab };
