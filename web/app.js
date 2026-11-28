// The bench page. What the developer sees first is what the system promises and whether each scenario kept it;
// for a broken promise, the evidence chain from the scenario's fault to the consequence across devices, the
// devices themselves at any moment of the run (3D view, their screens, the physical quantities), and the raw
// data behind it. Underneath: nodes in Web Workers (Linux) and rp2040js (Pico), the virtual switch, the
// bench (lab/bench.mjs), the code editor in a drawer, and the AI agent.
import { VirtualSwitch } from '../net/switch.mjs';
import { nodeConsole, PI_CMDLINE } from '../net/console.mjs';
import { Bench } from '../lab/bench.mjs';
import { attachRouter } from '../net/router.mjs';
import { lineReader } from '../lab/parts.mjs';
import { picoWiring } from '../lab/pico.mjs';
import { evidenceChains } from '../lab/evidence.mjs';
import { createScene } from './scene.js';
import { createEditor } from './vendor/editor.js';
import { markdown } from './markdown.js';

const $ = (id) => document.getElementById(id);
const el = (tag, attrs = {}, ...kids) => { const e = document.createElement(tag); for (const [k, v] of Object.entries(attrs)) { if (k === 'class') e.className = v; else if (k.startsWith('on')) e[k] = v; else if (v != null && v !== false) e.setAttribute(k, v === true ? '' : v); } for (const k of kids) if (k != null) e.append(k); return e; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const params = new URLSearchParams(location.search);
const PROJECT = (params.get('project') || 'frost-guard').replace(/[^\w-]/g, '');
const MEM = +(params.get('mem') || 224);
const BASE = `../projects/${PROJECT}/`;
function toast(text, ms = 3500) { const t = $('toast'); t.textContent = text; t.hidden = false; clearTimeout(toast.h); toast.h = setTimeout(() => { t.hidden = true; }, ms); }

// ── project ─────────────────────────────────────────────
const project = await (await fetch(BASE + 'project.json')).json();
const NODES = Object.keys(project.nodes);
const PARTS = project.parts ?? [];
const PLANT = project.plant ?? [];
const paths = [...new Set([...NODES.flatMap((n) => Object.values(project.nodes[n].files)), ...project.tests])];
const files = new Map(), original = new Map();
await Promise.all(paths.map(async (p) => { const t = await (await fetch(BASE + p)).text(); files.set(p, t); original.set(p, t); }));
const tests = project.tests.map((file) => ({ file, ...JSON.parse(files.get(file)) }));
const results = {};
document.title = `${project.name} · Tabboard`;
fetch('/api/projects').then((r) => r.json()).then((list) => {
  $('projectSel').replaceChildren(...list.map((p) => el('option', { value: p.id, selected: p.id === PROJECT }, `${p.name}（${p.nodes} 台设备）`)));
}).catch(() => { $('projectSel').replaceChildren(el('option', {}, project.name)); });
$('projectSel').onchange = (e) => { location.search = `?project=${encodeURIComponent(e.target.value)}`; };
const isPico = (n) => project.nodes[n]?.kind === 'pico';
const partOf = (id) => PARTS.find((p) => p.id === id);

// ── promises: what the system must do, checked in each scenario ──
// A project can name them ("promises", and "promise" on each expectation). Otherwise they are derived from the
// kinds of expectations its tests have, so every project gets the same view.
const checkKey = (x) => x.promise ?? (x.plant ? `plant:${x.plant}` : x.alive ? `alive:${x.node}` : x.file ? `recv:${x.node}` : x.part ? `${x.never ? 'never' : 'act'}:${x.part}` : 'other');
const PROMISES = project.promises ?? (() => {
  const seen = new Map();
  for (const t of tests) for (const x of [t.expect].flat()) {
    const k = checkKey(x); if (seen.has(k)) continue;
    const label = partOf(x.part)?.label ?? x.part;
    seen.set(k, x.plant ? { id: k, text: `${PLANT.find((p) => p.id === x.plant)?.label ?? x.plant}不低于 ${x.min}`, detail: '' }
      : x.alive ? { id: k, text: `${x.node} 的程序一直在运行`, detail: '' }
      : x.file ? { id: k, text: `${x.node} 收到的数据一条不少`, detail: '' }
      : x.never ? { id: k, text: `${label}不该动作时不动作`, detail: '' }
      : { id: k, text: `${label}按时动作`, detail: '' });
  }
  return [...seen.values()];
})();
const promiseText = (id) => PROMISES.find((p) => p.id === id)?.text ?? id;
const hasCheck = (t, pid) => [t.expect].flat().some((x) => checkKey(x) === pid);

// ── state ───────────────────────────────────────────────
const state = { ready: false, booting: false, selected: NODES[0], busy: null, power: {}, faults: {}, app: {}, setup: {}, tabs: [], current: null, review: {} };
for (const n of [...NODES, 'router']) { state.power[n] = { power: 'off', progress: 0 }; state.faults[n] = { up: true, loss: 0, delayMs: 0 }; state.app[n] = 'stopped'; }
const sw = new VirtualSwitch({ seed: 1 });
const cons = {}, workers = {}, picoWorkers = {};
let bench = null;
// one record per scenario run: everything recorded, so it can be replayed afterwards
const runs = {};                 // test file -> { result, events, frames, screens, logs, chains, test }
let live = null;                 // the run in progress: { file, screens }
let sel = { promise: PROMISES[0]?.id, file: null }, cursor = null;   // cursor: bench seconds, null = follow live
const aiChains = {};             // `${file}:${promise}` -> steps the AI assistant gave

// ── 3D: the frost-guard site as it really looks, or the generic bench of boards ──
const FIELD = project.scene === 'frost-field';
const oledCanvas = Object.assign(document.createElement('canvas'), { width: 128, height: 64, className: 'px' });
const gwCanvas = Object.assign(document.createElement('canvas'), { width: 480, height: 288 });
let scene = null, field = null;
try {
  if (FIELD) {
    const { createField } = await import('./field3d.js');
    field = createField($('scene'), { oled: oledCanvas, gwScreen: gwCanvas, assets: './assets/', onPick: (v) => setView(v) });
    $('views').replaceChildren(...[['site', '全景'], ['probe', '探头'], ['gw', '网关'], ['pipe', '管道']].map(([v, t]) => el('button', { 'data-v': v, 'aria-pressed': String(v === 'site'), onclick: () => setView(v) }, t)));
  } else {
    scene = createScene($('scene'), {
      nodes: NODES.map((id) => ({ id, role: project.nodes[id].role, ip: project.nodes[id].ip, kind: project.nodes[id].kind, uart: project.nodes[id].uart })), parts: PARTS,
      onPick: (id) => { const n = id.startsWith('cable:') ? id.slice(6) : id; if (project.nodes[n] || n === 'router') selectNode(n); },
    });
  }
} catch (e) { console.error(e); $('scene').replaceWith(el('div', { class: 'dim', style: 'padding:20px' }, '这个浏览器打不开 3D 视图。')); }
function setView(v) { field?.focus(v); document.querySelectorAll('[data-v]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.v === v))); }
const partValue = (id) => { const p = bench?.parts.list.find((x) => x.id === id); return p ? p.value : partOf(id)?.value; };
function syncScene() {
  if (field) { renderMoment(); return; }
  scene?.set({
    nodes: Object.fromEntries(NODES.map((n) => [n, { ...state.power[n], app: state.app[n] === 'running' }])),
    cable: Object.fromEntries([...NODES, 'router'].map((n) => [n, state.faults[n].up])), selected: state.selected,
    parts: Object.fromEntries(PARTS.map((p) => [p.id, partValue(p.id)])),
  });
}
let flying = 0;
function fly(f) {
  if (field) { if (f.proto === 'UART') field.pulse(f.injected ? 'bad' : isPico(f.from) ? 'up' : 'down'); return; }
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
addEventListener('keydown', (e) => { if (e.key === 'Escape') { closeMenu(); if (!$('codePanel').hidden) closeCode(); } });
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
    const lp = bench?.parts.list.find((x) => x.id === p.id), cur = partValue(p.id), broken = !!lp?.fault || (p.type === 'max31855' && cur === null);
    const v = cur ?? lastGood[p.id] ?? p.value ?? (min + max) / 2;
    const val = el('span', { class: 'val' }, broken ? '断线' : `${(+v).toFixed(digits)} ${unit}`);
    const range = el('input', { type: 'range', min, max, step, value: v, disabled: off || broken, 'aria-label': `${p.label ?? p.id}（${unit}）` });
    range.oninput = () => { val.textContent = `${(+range.value).toFixed(digits)} ${unit}`; };
    range.onchange = () => { try { bench.parts.set(p.id, +range.value); } catch (err) { toast(err.message); } };
    if (p.type !== 'max31855') return [range, val];
    const cut = el('button', { class: 'mini', 'aria-pressed': String(broken), disabled: off, title: '模拟热电偶断线（MAX31855 报故障）',
      onclick: () => { bench.parts.setFault(p.id, !broken); renderDevices(); } }, broken ? '接上' : '断线');
    return [range, el('span', { class: 'valgroup' }, val, cut)];
  }
  if (p.type === 'button' || p.type === 'switch') {
    const v = partValue(p.id);
    return [el('button', { 'aria-pressed': String(!!v), disabled: off, onclick: () => bench.parts.set(p.id, v ? 0 : 1) }, v ? '松开' : '按下')];
  }
  if (p.type === 'ssd1306') return [el('span', { class: 'lamp' }, '屏幕')];
  const v = partValue(p.id);
  return [el('span', { class: 'lamp' + (v ? ' on' : ''), role: 'img', 'aria-label': `${p.label ?? p.id}：${v ? '开' : '关'}` }, v ? '开' : '关')];
}
// the left rail: one line per device; the selected one in full in the inspector's 设备 tab
function renderDevices() {
  const ready = NODES.filter((n) => state.power[n].power === 'ready').length;
  $('nodeSummary').textContent = state.booting || state.ready ? `${ready} / ${NODES.length} 已就绪` : `${NODES.length} 台`;
  $('devices').replaceChildren(...NODES.map((n) => {
    const spec = project.nodes[n], [cls, text] = nodeStatus(n);
    const stale = [...new Set(Object.values(spec.files))].some((p) => isStale(n, p));
    return el('button', { class: 'devrow' + (state.selected === n ? ' sel' : ''), 'aria-pressed': String(state.selected === n), title: `${n} · ${spec.role ?? ''}`,
      onclick: () => { selectNode(n); setRight('dev'); } },
      el('span', { class: 'dot ' + cls }), el('span', { class: 'name' }, n), el('span', { class: 'role' }, (spec.role ?? '').replace(/（.*/, '')),
      stale ? el('span', { class: 'fdot', title: '有修改还没部署' }) : null, el('span', { class: 'st ' + (cls === 'app' ? 'ok' : cls) }, text));
  }));
  renderDevDetail();
}
function renderDevDetail() {
  const box = $('devDetail');
  box.replaceChildren(...[state.selected].filter((n) => project.nodes[n]).map((n) => {
    const spec = project.nodes[n], [cls, text] = nodeStatus(n), canAct = state.ready && !state.busy;
    const running = state.app[n] === 'running';
    const runBtn = el('button', { class: 'iconbtn', disabled: !canAct, title: running ? '停止程序' : '部署并启动程序', 'aria-label': running ? `停止 ${n} 的程序` : `部署并启动 ${n} 的程序`,
      onclick: (e) => { e.stopPropagation(); toggleApp(n); } }, running ? '■' : '▶');
    const moreBtn = el('button', { class: 'iconbtn', title: '更多', 'aria-label': `${n} 的更多操作`, 'aria-haspopup': 'menu',
      onclick: (e) => { e.stopPropagation(); openMenu(e.currentTarget, [
        ['部署代码到这台设备', () => deployNode(n)],
        [isPico(n) ? '打开 MicroPython 交互' : '打开终端', () => { openShell(n); }],
        ['查看程序日志', () => { logNode = n; pick('logNodes', () => logNode, (x) => { logNode = x; refreshLogs(); }); showTab('logs'); }],
        ...(isPico(n) ? [] : [['重置（清掉安装的软件和改动）', () => { if (confirm(`把 ${n} 恢复成干净的系统？已安装的软件包和改动都会丢掉，页面会重新加载。`)) resetNode(n); }, 'danger']]),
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
      const sub = ['relay', 'led', 'button', 'switch'].includes(p.type) ? `${pin}${p.pin}` : p.type === 'analog' ? `ADC${p.adc ?? p.pin - 26}` : p.type === 'max31855' ? `SPI${p.bus ?? 0} CS${p.cs}` : `I2C ${p.addr}`;
      const [ctl, val] = partControl(p, linked);
      const analog = ANALOG.includes(p.type);
      return el('div', { class: 'part' + (analog ? ' analog' : '') + (linked || !state.ready ? '' : ' off'), title: `${p.type} · ${sub}` },
        el('span', { class: 'pname' }, p.label ?? p.id, el('span', { class: 'psub' }, sub)), analog ? val : ctl, analog ? ctl : null);
    })) : null;
    const filesBox = el('ul', { class: 'files' }, ...[...new Set(Object.values(spec.files))].map((p) => el('li', {}, el('button', { 'aria-current': String(p === state.current && !$('codePanel').hidden), onclick: () => openTab(p), title: `部署到 ${Object.entries(spec.files).find(([, s]) => s === p)[0]}` },
      el('span', { class: 'mono' }, p.split('/').pop()), el('span', { class: 'fdir' }, p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : ''), isStale(n, p) ? el('span', { class: 'fdot', title: '有修改还没部署' }) : null))));
    const logBox = el('pre', { class: 'term mono minilog' }, runOf()?.logs?.[n]?.split('\n').slice(-12).join('\n') || (state.ready ? '（看完整日志：数据 › 日志）' : '（设备还没启动）'));
    return el('section', { class: 'dev', 'aria-label': `${n}（${spec.role}）` },
      el('header', {}, el('span', { class: 'dot ' + cls }), el('span', { class: 'name' }, n), el('span', { class: 'role' }, spec.role), el('span', { class: 'grow' }), runBtn, moreBtn),
      meta, el('h3', {}, '接的元件'), partsBox ?? el('p', { class: 'dim' }, '没有接元件'), el('h3', {}, '部署的文件'), filesBox, el('h3', {}, '最近的输出'), logBox);
  }));
}
function selectNode(n, focus = true) {
  state.selected = n; $('selName').textContent = n === 'router' ? '路由器（上外网）' : n;
  if (field && focus) setView(isPico(n) ? 'probe' : 'gw');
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

// ── code drawer ─────────────────────────────────────────
const editor = createEditor($('cm'), {
  onChange: (path, text) => { files.set(path, text); renderTabs(); renderEditorBar(); renderDevicesSoon(); },
  onReviewDone: (path) => { delete state.review[path]; editor.endReview(); renderEditorBar(); toast('改动审阅完了'); },
});
let devTimer = 0;
const renderDevicesSoon = () => { clearTimeout(devTimer); devTimer = setTimeout(renderDevices, 300); };
function openCode() { $('codePanel').hidden = false; $('codeBtn').setAttribute('aria-pressed', 'true'); if (!state.current) { const first = files.has(project.open) ? project.open : paths.find((p) => !p.startsWith('tests/')); if (first) openTab(first); } }
function closeCode() { $('codePanel').hidden = true; $('codeBtn').setAttribute('aria-pressed', 'false'); renderDevices(); }
$('codeBtn').onclick = () => ($('codePanel').hidden ? openCode() : closeCode());
$('codeClose').onclick = closeCode;
function openTab(p) {
  if (!state.tabs.includes(p)) state.tabs.push(p);
  state.current = p; editor.open(p, files.get(p));
  $('codePanel').hidden = false;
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
  $('edNodes').textContent = nodes.length ? '→ ' + nodes.map((n) => `${n}:${Object.entries(project.nodes[n].files).find(([, s]) => s === p)[0]}`).join('、') : '情景定义';
  const deployed = nodes.length && nodes.every((n) => bench?.deployed[n]), stale = nodes.some((n) => isStale(n, p));
  const b = $('edState');
  if (stale) { b.className = 'badge dirty'; b.textContent = '有修改，未部署'; }
  else if (deployed) { b.className = 'badge live'; b.textContent = '设备上是这一版'; }
  else { b.className = 'badge' + (files.get(p) !== original.get(p) ? ' dirty' : ''); b.textContent = files.get(p) !== original.get(p) ? '已修改' : ''; }
  $('revert').disabled = files.get(p) === original.get(p);
  $('deployBtn').disabled = !state.ready || !!state.busy || !nodes.length;
  $('deployBtn').textContent = nodes.length > 1 ? `部署到 ${nodes.length} 台` : nodes.length ? `部署到 ${nodes[0]}` : '部署到设备';
  const rv = state.review[p], pending = rv ? editor.pending() : 0;
  $('review').hidden = !pending;
  if (pending) $('reviewText').textContent = `AI 改了这个文件：${pending} 处等你审阅。逐处接受或撤销（改动旁有按钮），也可以一次全部处理。情景用的已经是新代码。`;
}
$('acceptAll').onclick = () => { editor.acceptAll(); };
$('rejectAll').onclick = () => { editor.rejectAll(); };
$('revert').onclick = () => { const p = state.current; if (!confirm(`把 ${p} 恢复成项目里的原始版本？`)) return; files.set(p, original.get(p)); delete state.review[p]; editor.set(p, original.get(p)); editor.open(p, original.get(p)); renderAll(); };
$('deployBtn').onclick = async () => {
  const nodes = usedBy(state.current); $('deployBtn').disabled = true;
  try { for (const n of nodes) await bench.deploy(n); toast('已部署到 ' + nodes.join('、')); } catch (e) { toast('部署失败：' + e.message); }
  renderAll();
};
addEventListener('keydown', (e) => { if ((e.ctrlKey || e.metaKey) && e.key === 's' && !$('codePanel').hidden) { e.preventDefault(); if (!$('deployBtn').disabled) $('deployBtn').click(); } });

// ── promises × scenarios ────────────────────────────────
const shortName = (t) => t.short ?? t.name.replace(/^(正常的|网关 )/, '').slice(0, 5);
function cellState(pid, t) {
  if (state.busy === t.file && hasCheck(t, pid)) return 'run';
  if (!hasCheck(t, pid)) return 'na';
  const r = runs[t.file]?.result; if (!r) return 'none';
  const cs = r.checks.filter((c) => checkKey(c) === pid);
  return cs.length && cs.every((c) => c.pass) ? 'ok' : 'bad';
}
function renderPromises() {
  const m = $('matrix');
  m.style.gridTemplateColumns = `minmax(0, 1fr) repeat(${tests.length}, 30px)`;
  const head = [el('span', {}), ...tests.map((t) => el('div', { class: 'sh', title: t.name }, el('span', {}, shortName(t)),
    el('button', { disabled: !state.ready || !!state.busy, title: `运行情景：${t.name}`, 'aria-label': `运行情景：${t.name}`, onclick: () => runTest(t.file) }, state.busy === t.file ? '…' : '▶')))];
  let kept = 0, judged = 0;
  const rows = PROMISES.flatMap((p) => [
    el('div', { class: 'pt' }, p.text, p.detail ? el('small', {}, p.detail) : null),
    ...tests.map((t) => {
      const s = cellState(p.id, t);
      if (s === 'ok' || s === 'bad') { judged++; if (s === 'ok') kept++; }
      const cur = sel.promise === p.id && sel.file === t.file;
      return el('button', { class: `cell ${s}${cur ? ' cur' : ''}`, disabled: s === 'na', title: `${p.text} · ${t.name}：${{ ok: '守住了', bad: '被打破', none: '还没跑', run: '正在跑', na: '这个情景不检查这条' }[s]}`,
        onclick: () => selectCell(p.id, t.file) }, { ok: '✓', bad: '✕', none: '·', run: '…', na: '' }[s]);
    }),
  ]);
  m.replaceChildren(...head, ...rows);
  $('kept').textContent = judged ? `${kept} / ${judged}` : '— / —';
  $('keptSub').textContent = judged ? (kept === judged ? '跑过的情景里承诺全部守住' : `跑过的情景里 ${judged - kept} 处被打破`) : '还没有跑过情景';
  $('score').className = 'score' + (judged ? (kept === judged ? ' good' : ' bad') : '');
  const c = 2 * Math.PI * 14; $('ringArc').setAttribute('stroke-dasharray', `${judged ? (kept / judged) * c : 0} ${c}`);
  $('runAll').disabled = !state.ready || !!state.busy;
}
function selectCell(pid, file) {
  sel = { promise: pid, file };
  const ch = currentChain(); cursor = ch?.steps.find((s) => s.broken)?.t ?? ch?.steps[0]?.t ?? null;
  renderStory();
}

// ── the selected cell: headline, moment, chain ──────────
const runOf = () => (sel.file && runs[sel.file]) || null;
// what to show: the selected run, or the live one while it is running
function data() {
  if (live && (!sel.file || sel.file === live.file)) return { events: bench?.events ?? [], frames: bench?.frames ?? [], screens: live.screens, readyAt: bench?.events.find((e) => e.kind === 'ready')?.at ?? 0, live: true };
  const r = runOf(); if (r) return { events: r.events, frames: r.frames, screens: r.screens, readyAt: r.result.readyAt ?? 0, live: false };
  return { events: [], frames: [], screens: Object.values(idleScreens).map((f) => ({ ...f, t: 0 })), readyAt: 0, live: false, empty: true };
}
function currentChain() {
  const r = runOf(); if (!r || !sel.file) return null;
  const ai = aiChains[`${sel.file}:${sel.promise}`];
  if (ai) return { steps: ai, ai: true };
  return r.chains.find((c) => checkKey(c.check) === sel.promise) ?? null;
}
const fmt1 = (v) => (v == null ? '—' : (Math.round(v * 10) / 10).toFixed(1));
const relT = (t, d = data()) => `第 ${Math.max(0, t - (d.readyAt ?? 0)).toFixed(1)} 秒`;
function renderHead() {
  const p = PROMISES.find((x) => x.id === sel.promise), t = tests.find((x) => x.file === sel.file), r = runOf();
  const badge = $('hBadge');
  if (!p) { $('hTitle').textContent = '这个项目没有承诺'; return; }
  if (!t) { badge.className = 'badge'; badge.textContent = '·'; $('hTitle').textContent = p.text; $('hSub').textContent = '在左边选一个情景的格子，或者点列头的 ▶ 跑那个情景。'; $('hChips').replaceChildren(); return; }
  const s = cellState(p.id, t);
  badge.className = 'badge ' + ({ ok: 'ok', bad: 'bad', run: 'run' }[s] ?? ''); badge.textContent = { ok: '✓', bad: '✕', run: '…' }[s] ?? '·';
  $('hTitle').textContent = `${{ ok: '守住了', bad: '被打破', run: '正在验证', none: '还没跑', na: '不检查' }[s]}：${p.text}`;
  const chips = [`情景 <b>${esc(t.name)}</b>`];
  if (r) {
    const ev = r.events;
    for (const pl of PLANT) {
      const vals = ev.filter((e) => e.kind === 'plant' && e.id === pl.id);
      if (vals.length) chips.push(`${esc(pl.label ?? pl.id)}全程最低 <b>${fmt1(Math.min(...vals.map((e) => e.value)))}</b>`);
      const airs = vals.map((e) => e.air).filter((v) => v != null); if (airs.length) chips.push(`${esc(partOf(pl.follows)?.label?.replace(/ .*/, '') ?? '外界')}全程最低 <b>${fmt1(Math.min(...airs))}</b>`);
    }
    for (const o of PARTS.filter((x) => x.type === 'relay')) {
      let on = null, total = 0; for (const e of ev.filter((e) => e.kind === 'part' && e.id === o.id && !e.set)) { if (e.value && on == null) on = e.t; if (!e.value && on != null) { total += e.t - on; on = null; } }
      if (on != null) total += (ev.at(-1)?.t ?? on) - on;
      chips.push(`${esc(o.label?.replace(/继电器.*/, '') ?? o.id)}开了 <b>${total.toFixed(0)} 秒</b>`);
    }
    chips.push(`用时 <b>${r.result.seconds.toFixed(0)} 秒</b>`);
  }
  $('hChips').innerHTML = chips.map((c) => `<span class="chip2">${c}</span>`).join('');
  const ch = currentChain();
  $('hSub').textContent = s === 'run' ? `“${t.name}”正在跑：${t.about ?? ''}` : !r ? `${t.about ?? ''}` : s === 'ok' ? `“${t.name}”里这条承诺成立。拖时间轴看过程。` : `“${t.name}”里：${ch?.steps.find((x) => x.end)?.text ?? '没做到'}${ch?.steps.find((x) => x.end)?.data ? `（${ch.steps.find((x) => x.end).data}）` : ''}。下面是从源头到后果的每一环。`;
}

// the moment at the cursor: the 3D site, the faces (physical values, screens, gateway, outputs)
const atT = (list, t) => { let v = null; for (const e of list) { if (e.t > t) break; v = e; } return v; };
function momentAt(t) {
  const d = data(), ev = d.events;
  const m = { t, plant: {}, parts: {}, screen: {}, lastUp: null, lastDown: null, alive: true };
  for (const pl of PLANT) { const e = atT(ev.filter((x) => x.kind === 'plant' && x.id === pl.id), t); m.plant[pl.id] = e; }
  for (const p of PARTS) { const e = atT(ev.filter((x) => x.kind === 'part' && x.id === p.id), t); m.parts[p.id] = e ? e : { value: p.value }; }
  for (const s of d.screens) { if (s.t > t) break; m.screen[s.id] = s; }
  for (const e of ev) { if (e.t > t) break; if (e.kind === 'serial' && !e.injected) { if (isPico(e.node)) m.lastUp = e; else m.lastDown = e; } }
  const crash = d.live ? null : runOf()?.chains.flatMap((c) => c.steps).find((s) => s.kind === 'crash');
  if (crash && t >= crash.t) m.alive = false;
  return m;
}
function drawOled(frame, canvas) {
  const g = canvas.getContext('2d'), img = g.createImageData(128, 64);
  const fb = frame ? Uint8Array.from(atob(frame.fb), (c) => c.charCodeAt(0)) : null;
  for (let y = 0; y < 64; y++) for (let x = 0; x < 128; x++) {
    const on = fb && frame.on && ((fb[(y >> 3) * 128 + x] >> (y & 7)) & 1) !== (frame.invert ? 1 : 0);
    const i = (y * 128 + x) * 4; img.data[i] = on ? 150 : 2; img.data[i + 1] = on ? 232 : 4; img.data[i + 2] = on ? 255 : 8; img.data[i + 3] = 255;
  }
  g.putImageData(img, 0, 0);
}
// the gateway's touch screen: what gw.py knows at that moment (the last reading it was sent, the last command it sent)
function drawGateway(m) {
  const g = gwCanvas.getContext('2d'), W = 480, H = 288;
  const grd = g.createLinearGradient(0, 0, 0, H); grd.addColorStop(0, '#121a26'); grd.addColorStop(1, '#151518'); g.fillStyle = grd; g.fillRect(0, 0, W, H);
  g.fillStyle = '#1b2533'; g.fillRect(0, 0, W, 44); g.fillStyle = '#cfd8e3'; g.font = '600 22px system-ui, "Microsoft YaHei", sans-serif'; g.fillText(`${project.name.replace(/（.*/, '')} · 网关`, 16, 30);
  g.fillStyle = m.alive ? '#5fe3a1' : '#ff6b7d'; g.beginPath(); g.arc(W - 22, 22, 8, 0, 7); g.fill();
  if (!m.alive) { g.fillStyle = '#ff6b7d'; g.font = '700 40px system-ui, "Microsoft YaHei", sans-serif'; g.fillText('程序已退出', 20, 140); g.fillStyle = '#6b6b74'; g.font = '20px system-ui, sans-serif'; g.fillText('屏幕停在最后一帧', 20, 180); return; }
  const pipe = m.lastUp?.text.match(/"pipe_c": ?(-?[\d.]+|null)/)?.[1], seq = m.lastUp?.text.match(/"seq": ?(\d+)/)?.[1];
  const heat = m.lastDown ? /HEAT,1/.test(m.lastDown.text) : false;
  g.fillStyle = '#8b97a8'; g.font = '20px system-ui, "Microsoft YaHei", sans-serif'; g.fillText('探头报的管道温度', 20, 86);
  g.fillStyle = pipe === 'null' ? '#ff6b7d' : '#eaf0f7'; g.font = '700 72px ui-monospace, Menlo, monospace'; g.fillText(pipe == null ? '—' : pipe === 'null' ? '未知' : `${(+pipe).toFixed(1)}°`, 18, 170);
  g.fillStyle = heat ? '#ffb547' : '#263140'; g.beginPath(); g.roundRect?.(300, 70, 160, 80, 16); g.fill();
  g.fillStyle = heat ? '#1b1205' : '#8b97a8'; g.font = '700 30px system-ui, "Microsoft YaHei", sans-serif'; g.fillText(heat ? '加热中' : '加热关', 335, 121);
  g.fillStyle = '#6b6b74'; g.font = '18px system-ui, "Microsoft YaHei", sans-serif'; g.fillText(seq ? `已收到 #${seq}` : '还没收到读数', 20, 250);
}
function renderMoment() {
  const d = data(), t = cursor ?? (d.live ? bench?.now() ?? 0 : d.events.at(-1)?.t ?? 0);
  const m = momentAt(t);
  // faces
  const faces = [];
  for (const pl of PLANT) {
    const e = m.plant[pl.id], v = e?.value ?? pl.start;
    faces.push(`<div class="face" style="--c:#6fd8ff"><div class="nm"><i></i>${esc(pl.label ?? pl.id)}</div><div class="val" style="color:${v < 0 ? 'var(--red)' : v < 3 ? 'var(--cyan)' : 'var(--text)'}">${fmt1(v)}<small>°C</small></div><div class="therm"><b style="left:${Math.max(0, Math.min(100, ((v + 8) / 20) * 100))}%"></b></div><div class="sub">${e?.air != null ? `外界 ${fmt1(e.air)}°C` : '　'}${v < 0 ? ' · 正在结冰' : ''}</div></div>`);
  }
  for (const p of PARTS.filter((x) => x.type === 'ssd1306')) faces.push(`<div class="face" style="--c:#7ef0b0"><div class="nm"><i></i>${esc(p.node)} · ${esc(p.label ?? 'OLED')}</div><div data-screen="${p.id}"></div><div class="sub">${m.screen[p.id] ? 'main.py 画的这一帧' : '还没有画面'}</div></div>`);
  if (FIELD) faces.push(`<div class="face" style="--c:#b49bff"><div class="nm"><i></i>网关 · 屏幕</div><div data-gw></div><div class="sub">${m.alive ? 'gw.py 当时收到的' : 'gw.py 已退出'}</div></div>`);
  for (const o of PARTS.filter((x) => x.type === 'relay' || x.type === 'led')) {
    const on = !!m.parts[o.id]?.value, need = PLANT.find((pl) => pl.boost?.part === o.id), cold = need && (m.plant[need.id]?.value ?? 9) < 3;
    faces.push(`<div class="face" style="--c:#ff9d5c"><div class="nm"><i></i>${esc(o.label ?? o.id)}</div><div class="relay"><div class="bulb${on ? ' on' : ''}"></div><div><div class="val" style="margin:0;font-size:20px;color:${on ? '#ff9d5c' : 'var(--dim)'}">${on ? '开' : '关'}</div><div class="sub" style="margin:0;color:${!on && cold ? 'var(--red)' : ''}">${on ? '在加热' : cold ? '该开却没开' : '不需要'}</div></div></div></div>`);
  }
  const fc = $('faces'); fc.innerHTML = faces.join('');
  for (const p of PARTS.filter((x) => x.type === 'ssd1306')) { drawOled(m.screen[p.id], oledCanvas); fc.querySelector(`[data-screen="${p.id}"]`)?.append(oledCanvas); }
  if (FIELD) { drawGateway(m); fc.querySelector('[data-gw]')?.append(gwCanvas); }
  // the 3D site
  if (field) {
    const pl = PLANT[0], pe = pl && m.plant[pl.id], heater = PARTS.find((x) => x.type === 'relay');
    const sensor = pl && partOf(pl.sensor), sensorEv = sensor && m.parts[sensor.id];
    field.set({ air: pe?.air ?? partValue(pl?.follows) ?? 5, pipe: pe?.value ?? pl?.start ?? 6, heat: !!(heater && m.parts[heater.id]?.value), alive: m.alive, probeOk: !sensorEv?.fault });
    field.screensChanged();
  }
  const mo = $('moment');
  if (d.empty && !d.live) mo.hidden = true;
  else { mo.hidden = false; mo.innerHTML = `${d.live && cursor == null ? '实时' : relT(t, d)}<small>${PLANT[0] && m.plant[PLANT[0].id] ? `外界 ${fmt1(m.plant[PLANT[0].id].air)}°C · ${esc(PLANT[0].label)} ${fmt1(m.plant[PLANT[0].id].value)}°C` : esc(tests.find((x) => x.file === (sel.file ?? live?.file))?.name ?? '')}</small>`; }
  renderScrub(t);
  renderChainState(t);
  renderFrames(t);
}

// the time line under the moment: the physical quantity (or message lanes), outputs, scenario faults, the chain
function renderScrub(t) {
  const svg = $('scrub'), W = svg.clientWidth || 700, H = svg.clientHeight || 110, L = 40, R = 12, T = 12, B = 22, d = data(), ev = d.events;
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
  const end = Math.max(20, ev.at(-1)?.t ?? 0, (tests.find((x) => x.file === (sel.file ?? live?.file))?.timeout ?? 0) * (d.live ? 1 : 0));
  const x = (s) => L + (Math.max(0, Math.min(end, s)) / end) * (W - L - R);
  let s = '';
  const pl = PLANT[0], pev = pl ? ev.filter((e) => e.kind === 'plant' && e.id === pl.id) : [];
  const legend = [];
  if (pev.length) {
    const vals = pev.flatMap((e) => [e.value, e.air ?? e.value]), lo = Math.min(-2, ...vals) - 1, hi = Math.max(8, ...vals) + 1;
    const y = (v) => T + ((hi - v) / (hi - lo)) * (H - T - B);
    s += `<defs><linearGradient id="fp" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="rgba(111,216,255,.28)"/><stop offset="1" stop-color="rgba(111,216,255,0)"/></linearGradient></defs>`;
    const minCheck = tests.flatMap((tt) => [tt.expect].flat()).find((e) => e.plant === pl.id && e.min != null);
    if (minCheck) s += `<rect x="${L}" y="${y(minCheck.min)}" width="${W - L - R}" height="${Math.max(0, H - B - y(minCheck.min))}" fill="rgba(255,107,125,.08)"/><text x="${W - R - 4}" y="${y(minCheck.min) + 12}" fill="rgba(255,107,125,.75)" font-size="10" text-anchor="end">${minCheck.min}°C 以下：承诺被打破</text>`;
    for (let v = Math.ceil(lo / 4) * 4; v <= hi; v += 4) s += `<line x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}" stroke="rgba(255,255,255,.05)"/><text x="${L - 6}" y="${y(v) + 3}" fill="#6b6b74" font-size="10" text-anchor="end">${v}°</text>`;
    const path = (get) => pev.map((e, i) => `${i ? 'L' : 'M'}${x(e.t).toFixed(1)} ${y(get(e)).toFixed(1)}`).join('');
    // heater bands
    const heater = PARTS.find((p) => p.id === pl.boost?.part);
    if (heater) { let on = null; for (const e of ev.filter((e) => e.kind === 'part' && e.id === heater.id && !e.set)) { if (e.value && on == null) on = e.t; if (!e.value && on != null) { s += `<rect x="${x(on)}" y="${T}" width="${x(e.t) - x(on)}" height="${H - T - B}" fill="rgba(255,157,92,.12)" rx="4"/>`; on = null; } } if (on != null) s += `<rect x="${x(on)}" y="${T}" width="${x(ev.at(-1).t) - x(on)}" height="${H - T - B}" fill="rgba(255,157,92,.12)" rx="4"/>`; legend.push(`<span><i style="background:rgba(255,157,92,.6);height:8px"></i>${esc(heater.label?.replace(/继电器.*/, '') ?? heater.id)}开着</span>`); }
    s += `<path d="${path((e) => e.value)}L${x(pev.at(-1).t)} ${H - B}L${x(pev[0].t)} ${H - B}Z" fill="url(#fp)"/><path d="${path((e) => e.value)}" fill="none" stroke="#6fd8ff" stroke-width="2.4"/>`;
    s += `<path d="${path((e) => e.air ?? e.value)}" fill="none" stroke="#97a3b4" stroke-width="1.4" stroke-dasharray="5 4"/>`;
    legend.unshift(`<span><i style="background:#6fd8ff"></i>${esc(pl.label ?? pl.id)}</span>`, `<span><i style="background:#97a3b4"></i>${esc(partOf(pl.follows)?.label ?? pl.follows)}</span>`);
  } else {
    // no physical model: who sent what, and what arrived
    const sends = ev.filter((e) => e.kind === 'publish' || (e.kind === 'serial' && !e.injected));
    const senders = [...new Set(sends.map((e) => e.node))].slice(0, 4), lh = (H - T - B) / Math.max(1, senders.length);
    senders.forEach((n, i) => { const yy = T + lh * (i + 0.5); s += `<text x="4" y="${yy + 3}" fill="#6b6b74" font-size="10">${esc(n)}</text><line x1="${L}" x2="${W - R}" y1="${yy}" y2="${yy}" stroke="rgba(255,255,255,.05)"/>`;
      for (const e of sends.filter((e) => e.node === n)) s += e.dropped ? `<path d="M${x(e.t) - 3} ${yy - 3} l6 6 M${x(e.t) + 3} ${yy - 3} l-6 6" stroke="#ff6b7d" stroke-width="2"/>` : `<circle cx="${x(e.t)}" cy="${yy}" r="3" fill="#ffb547"/>`; });
    legend.push('<span><i style="background:#ffb547"></i>发出的数据</span>', '<span><i style="background:#ff6b7d"></i>被丢掉的</span>');
  }
  for (const e of ev.filter((e) => e.kind === 'fault' && e.state === 'begin')) s += `<line x1="${x(e.t)}" x2="${x(e.t)}" y1="${T}" y2="${H - B}" stroke="rgba(255,181,71,.5)" stroke-dasharray="2 3"/><text x="${x(e.t) + 3}" y="${T + 10}" fill="#ffb547" font-size="10">${esc(e.label || e.fault)}</text>`;
  for (const e of ev.filter((e) => e.kind === 'part' && e.fault)) s += `<line x1="${x(e.t)}" x2="${x(e.t)}" y1="${T}" y2="${H - B}" stroke="rgba(255,181,71,.5)" stroke-dasharray="2 3"/><text x="${x(e.t) + 3}" y="${T + 10}" fill="#ffb547" font-size="10">${esc(partOf(e.id)?.label?.replace(/（.*/, '') ?? e.id)}坏了</text>`;
  const ch = currentChain();
  for (const st of ch?.steps ?? []) s += `<circle cx="${x(st.t)}" cy="${T + 4}" r="${st.broken ? 6 : 4}" fill="${st.broken ? '#ff6b7d' : 'rgba(255,107,125,.55)'}" stroke="#151518" stroke-width="2"/>`;
  if (ch?.steps?.length) legend.push('<span><i style="background:#ff6b7d"></i>证据链上的事件</span>');
  if (d.readyAt) s += `<line x1="${x(d.readyAt)}" x2="${x(d.readyAt)}" y1="${T}" y2="${H - B}" stroke="#6fd8ff" stroke-opacity=".5" stroke-dasharray="3 3"/>`;
  for (let k = 0; k <= 4; k++) { const tt = (end * k) / 4; s += `<text x="${x(tt)}" y="${H - 6}" fill="#6b6b74" font-size="10" text-anchor="${k ? (k === 4 ? 'end' : 'middle') : 'start'}">${Math.max(0, tt - (d.readyAt ?? 0)).toFixed(0)}s</text>`; }
  if (ev.length) { const cx = x(t), lx = Math.max(L + 30, Math.min(W - 30, cx)); s += `<line x1="${cx}" x2="${cx}" y1="${T}" y2="${H - B}" stroke="#fff" stroke-width="1.5"/><rect x="${lx - 30}" y="${H - B + 2}" width="60" height="16" rx="8" fill="#fff"/><text x="${lx}" y="${H - B + 14}" fill="#0a0e14" font-size="10.5" font-weight="700" text-anchor="middle">${Math.max(0, t - (d.readyAt ?? 0)).toFixed(1)}s</text>`; }
  else s += `<text x="${W / 2}" y="${H / 2}" fill="#6b6b74" font-size="13" text-anchor="middle">${state.ready ? '跑一个情景，这里会显示整个过程，拖动就能回到任意时刻' : '先启动设备，再跑情景'}</text>`;
  svg.innerHTML = s;
  legend.push('<span style="margin-left:auto;color:var(--mute)">拖动时间轴，上面的现场和设备回到那一刻</span>');
  $('legend').innerHTML = legend.join('');
  svg._x = { L, R, end, W };
}
{
  const svg = $('scrub'); let drag = false;
  const toT = (e) => { const r = svg.getBoundingClientRect(), k = svg._x; if (!k) return 0; return Math.max(0, Math.min(k.end, (((e.clientX - r.left) * (k.W / r.width)) - k.L) / (k.W - k.L - k.R) * k.end)); };
  svg.addEventListener('pointerdown', (e) => { if (!data().events.length) return; drag = true; svg.setPointerCapture(e.pointerId); cursor = toT(e); renderMoment(); });
  svg.addEventListener('pointermove', (e) => { if (drag) { cursor = toT(e); renderMoment(); } });
  svg.addEventListener('pointerup', () => { drag = false; });
  svg.addEventListener('dblclick', () => { cursor = null; renderMoment(); });
}

// the evidence chain: a subway map, one line per lane (the physical world, each device), stops in time order
const LANE_COLORS = ['#6fd8ff', '#7ef0b0', '#b49bff', '#ffd27a', '#ff9d5c', '#ff8fb1'];
const LANES = [['plant', PLANT.length ? '现场 / 传感器' : '情景'], ...NODES.map((n) => [n, `${n}${project.nodes[n].role ? ' · ' + project.nodes[n].role.replace(/（.*/, '') : ''}`])];
const laneColor = (id) => LANE_COLORS[Math.max(0, LANES.findIndex((l) => l[0] === id)) % LANE_COLORS.length];
const TRACK = (i) => 18 + i * 22;
function renderChain() {
  const box = $('lanes'), ch = currentChain(), r = runOf(), t = tests.find((x) => x.file === sel.file);
  box.querySelectorAll('.row,.empty').forEach((n) => n.remove());
  box.style.setProperty('--trackw', `${TRACK(LANES.length) + 24}px`);
  $('laneKey').innerHTML = LANES.map(([id, name]) => `<span style="--c:${laneColor(id)}"><i></i>${esc(name)}</span>`).join('');
  const s = t ? cellState(sel.promise, t) : 'none';
  $('askChain').hidden = !(ch && !ch.ai && ch.steps.some((x) => x.broken && !x.file)) || !state.ready;
  $('laneKey').hidden = !ch;
  if (!ch) {
    $('chainSub').textContent = '';
    if (r && s === 'ok') {
      // a kept promise: what was checked, and the moments that kept it (scenario faults, outputs switching)
      $('chainSub').textContent = '这条承诺在这个情景里成立。下面是这次检查了什么、关键时刻发生了什么。';
      const checks = r.result.checks.map((c) => el('div', { class: 'okline' + (c.pass ? '' : ' bad') }, el('b', {}, c.pass ? '✓' : '✕'), el('span', {}, promiseText(checkKey(c))),
        el('small', {}, c.plant ? `最低 ${fmt1(c.lowest?.value)}°C` : c.file ? `收到 ${r.result.received?.length ?? 0} 条` : c.alive ? '一直在运行' : '')));
      const seenRamp = new Set(), firstRamp = (e) => !seenRamp.has(e.id) && seenRamp.add(e.id);
      const moments = r.events.filter((e) => (e.kind === 'part' && (e.fault || (e.ramp && firstRamp(e)) || (!e.set && ['relay', 'led'].includes(partOf(e.id)?.type)))) || (e.kind === 'serial' && e.injected) || (e.kind === 'fault' && e.state === 'begin'))
        .slice(0, 12).map((e) => {
          const p = partOf(e.id), text = e.kind === 'serial' ? '串口上混进一段乱码' : e.kind === 'fault' ? (e.label || e.fault) : e.fault ? `${p?.label ?? e.id} 坏了` : e.ramp ? `${p?.label ?? e.id} 开始变到 ${fmt1(e.ramp.to)}` : `${p?.label ?? e.id} ${e.value ? '打开' : '关闭'}`;
          return el('button', { class: 'moment-row', onclick: () => { cursor = e.t; renderMoment(); } }, el('span', { class: 'mono' }, relT(e.t)), el('span', {}, text));
        });
      box.append(el('div', { class: 'empty okbox' }, el('h4', {}, '这次检查'), ...checks, el('h4', {}, '关键时刻（点一下跳过去）'), ...(moments.length ? moments : [el('p', { class: 'dim' }, '这个情景里没有注入故障，输出也没有动作。')])));
      drawWires(); return;
    }
    box.append(el('div', { class: 'empty' }, !r ? '这个情景跑完以后，这里会列出从情景里发生的事到结果的每一环。' : '这条承诺这次没有被检查。'));
    drawWires(); return;
  }
  $('chainSub').textContent = ch.ai ? 'AI 根据这次运行的数据和代码补全的证据链（代码是项目里的真实行）' : '从这次运行记录的数据自动整理';
  ch.steps.forEach((st, i) => {
    const lane = LANES.find((l) => l[0] === st.lane) ?? [st.lane, st.lane];
    const src = st.file && files.get(st.file)?.split('\n');
    const code = src && st.line ? `<code>${[st.line - 1, st.line].filter((n) => n >= 1 && n <= src.length).map((n) => `<span class="ln">${n}</span>${n === st.line ? `<span class="hl">${esc(src[n - 1])}</span>` : esc(src[n - 1])}`).join('\n')}</code>` : '';
    const row = el('div', { class: 'row' }, el('div'));
    const card = el('div', { class: `step${st.broken ? ' broken' : ''}${st.ok ? ' okstep' : ''}${st.end ? ' end' : ''}`, 'data-i': i, 'data-lane': st.lane, style: `--c:${laneColor(st.lane)}` });
    card.innerHTML = `<div class="tm"><span><em class="who">${esc(lane[1])}</em>${relT(st.t)}${st.by === 'ai' ? '<span class="by">AI 补充</span>' : ''}</span><b>${st.ok ? '✓ 这一环没问题' : st.end ? '后果' : ''}</b></div><div class="tx">${esc(st.text)}</div>${code}${st.data ? `<span class="data" title="${esc(st.data)}">${esc(st.data)}</span>` : ''}`;
    if (st.file) card.append(el('button', { class: 'open', onclick: (e) => { e.stopPropagation(); openTab(st.file); } }, `打开 ${st.file.split('/').pop()}${st.line ? ` 第 ${st.line} 行` : ''}`));
    card.onclick = () => { cursor = st.t; if (field) setView(st.lane === 'plant' ? 'pipe' : isPico(st.lane) ? 'probe' : NODES.includes(st.lane) ? 'gw' : 'site'); renderMoment(); };
    row.append(card); box.append(row);
  });
  requestAnimationFrame(drawWires);
}
function renderChainState(t) {
  const ch = currentChain(); if (!ch) return;
  let best = -1, dist = 0.8; ch.steps.forEach((st, i) => { const dd = Math.abs(t - st.t); if (dd <= dist) { dist = dd; best = i; } });
  document.querySelectorAll('.step').forEach((el) => el.classList.toggle('on', +el.dataset.i === best));
}
function drawWires() {
  const svg = $('wires'), box = $('lanes'), b = box.getBoundingClientRect(), w = TRACK(LANES.length) + 10;
  svg.setAttribute('width', w); svg.setAttribute('height', b.height);
  const steps = [...box.querySelectorAll('.step')];
  if (!steps.length) { svg.innerHTML = ''; return; }
  let s = '';
  LANES.forEach(([id], i) => { s += `<line x1="${TRACK(i)}" x2="${TRACK(i)}" y1="0" y2="${b.height}" stroke="${laneColor(id)}" stroke-opacity=".16" stroke-width="3" stroke-linecap="round"/>`; });
  const pts = steps.map((el) => { const r = el.getBoundingClientRect(), li = Math.max(0, LANES.findIndex((l) => l[0] === el.dataset.lane)); return { x: TRACK(li), y: r.top - b.top + 22, c: laneColor(el.dataset.lane), el }; });
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], c = pts[i], bad = c.el.classList.contains('broken') || a.el.classList.contains('broken'), my = (a.y + c.y) / 2;
    s += `<path d="M${a.x} ${a.y} C ${a.x} ${my}, ${c.x} ${my}, ${c.x} ${c.y}" fill="none" stroke="${bad ? '#ff6b7d' : 'rgba(220,232,245,.75)'}" stroke-width="${bad ? 3 : 2.2}" ${bad ? 'stroke-dasharray="7 6"' : ''} stroke-linecap="round"/>`;
  }
  for (const p of pts) {
    const broken = p.el.classList.contains('broken');
    s += `<circle cx="${p.x}" cy="${p.y}" r="6" fill="#151518" stroke="${broken ? '#ff6b7d' : p.c}" stroke-width="3"/><path d="M${p.x + 9} ${p.y} H ${w}" stroke="${p.c}" stroke-opacity=".35" stroke-width="1.5" stroke-dasharray="2 4"/>`;
  }
  svg.innerHTML = s;
}
new ResizeObserver(() => { drawWires(); momentSoon(); }).observe($('lanes'));
function renderStory() { renderPromises(); renderHead(); renderChain(); renderMoment(); }
$('askChain').onclick = () => {
  const p = promiseText(sel.promise), t = tests.find((x) => x.file === sel.file);
  ask(`请为承诺“${p}”在情景“${t?.name}”（${sel.file}）里的证据链补上断开那一环对应的代码行：先看这次运行的数据和相关代码，然后调用 show_evidence_chain 给出完整的证据链（每步写节点、时间、一句说明；跟代码有关的步骤写文件和行号）。这一步只解释，不要改代码。`);
};

// ── raw data: frames and serial lines around the cursor, logs, terminal ──
let frameFilter = '';
function renderFrames(t) {
  const d = data(), list = d.frames.filter((f) => !frameFilter || (frameFilter === 'drop' ? f.dropped : f.proto === frameFilter));
  $('frameCount').textContent = d.frames.length ? String(d.frames.length) : '';
  if ($('frames').closest('[hidden]')) return;
  const box = $('frames');
  let near = -1; if (t != null && cursor != null) { let best = 1.2; list.forEach((f, i) => { const dd = Math.abs(f.t - t); if (dd < best) { best = dd; near = i; } }); }
  const from = near >= 0 ? Math.max(0, near - 150) : Math.max(0, list.length - 300), shown = list.slice(from, from + 300);
  box.innerHTML = shown.map((f, i) => `<div class="f p-${f.proto}${f.dropped ? ' drop' : ''}${from + i === near ? ' hit' : ''}"><span class="t">${Math.max(0, f.t - (d.readyAt ?? 0)).toFixed(1)}</span><span class="r">${esc(f.from)}→${esc(f.to || '广播')}</span><span>${f.proto}</span><span title="${esc(f.text)}">${f.dropped ? '[丢弃：' + (f.dropped === 'unplugged' ? '网线已拔' : '丢包') + '] ' : ''}${f.injected ? '[情景注入] ' : ''}${esc(f.text)}</span></div>`).join('') || '<div class="dim">还没有报文。</div>';
  const hit = box.querySelector('.hit'); if (hit) hit.scrollIntoView({ block: 'center' }); else if (d.live) box.scrollTop = box.scrollHeight;
}
document.querySelectorAll('[data-p]').forEach((b) => { b.onclick = () => { frameFilter = b.dataset.p; document.querySelectorAll('[data-p]').forEach((x) => x.setAttribute('aria-pressed', String(x === b))); renderFrames(cursor); }; });
let logNode = NODES[0], shellNode = NODES[0];
const pick = (box, cur, set) => { $(box).replaceChildren(...NODES.map((n) => el('button', { 'aria-pressed': String(n === cur()), onclick: () => { set(n); pick(box, cur, set); } }, n))); };
pick('logNodes', () => logNode, (n) => { logNode = n; refreshLogs(); });
const shellHint = () => { $('shellIn').placeholder = isPico(shellNode) ? '在 Pico 上执行 MicroPython，例如：import machine; print(machine.freq())' : '在节点里执行命令'; };
const setShell = (n) => { shellNode = n; shellHint(); };
pick('shellNodes', () => shellNode, setShell);
shellHint();
function openShell(n) { setShell(n); pick('shellNodes', () => shellNode, setShell); showTab('shell'); }
async function refreshLogs() {
  if ($('logs').closest('[hidden]')) return;
  const r = runOf();
  // a finished run shows the logs it ended with; otherwise the live log
  if (r && !live && r.logs?.[logNode] != null) { $('logs').textContent = r.logs[logNode] || '（这次运行没有输出）'; return; }
  if (!state.ready) return;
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
// the right column: evidence chain, AI, raw data
let rightTab = 'chain';
function setRight(name) {
  rightTab = name;
  document.querySelectorAll('[data-rt]').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.rt === name)));
  document.querySelectorAll('[data-rp]').forEach((p) => { p.hidden = p.dataset.rp !== name; });
  if (name === 'ai') $('aiDot').hidden = true;
  if (name === 'chain') requestAnimationFrame(drawWires);
  if (name === 'raw') { renderFrames(cursor); refreshLogs(); }
  if (name === 'dev') renderDevDetail();
}
document.querySelectorAll('[data-rt]').forEach((b) => { b.onclick = () => setRight(b.dataset.rt); });
function showTab(name) {
  if (rightTab !== 'raw') setRight('raw'); document.querySelectorAll('[data-tab]').forEach((x) => x.setAttribute('aria-selected', String(x.dataset.tab === name))); document.querySelectorAll('[data-panel]').forEach((p) => { p.hidden = p.dataset.panel !== name; }); renderFrames(cursor); refreshLogs(); }
document.querySelectorAll('[data-tab]').forEach((b) => { b.onclick = () => showTab(b.dataset.tab); });

// ── manual faults on the selected device ────────────────
function refreshControls() {
  const n = state.selected, f = state.faults[n], off = !state.ready || !!state.busy || isPico(n);
  for (const [id, on, label] of [['fUnplug', !f.up, f.up ? '拔网线' : '插回网线'], ['fLoss', f.loss > 0, '丢包 30%'], ['fDelay', f.delayMs > 0, '延迟 300ms']]) { $(id).disabled = off; $(id).setAttribute('aria-pressed', String(on)); $(id).textContent = label; }
}
$('fUnplug').onclick = () => bench.link(state.selected, { up: !state.faults[state.selected].up });
$('fLoss').onclick = () => bench.link(state.selected, { loss: state.faults[state.selected].loss ? 0 : 0.3 });
$('fDelay').onclick = () => bench.link(state.selected, { delayMs: state.faults[state.selected].delayMs ? 0 : 300 });

// ── running scenarios ───────────────────────────────────
async function runTest(file) {
  if (!state.ready || state.busy) return { error: 'busy' };
  const t = tests.find((x) => x.file === file); if (!t) return { error: 'no such test: ' + file };
  state.busy = file; live = { file, screens: [] };
  if (!hasCheck(t, sel.promise)) sel.promise = PROMISES.find((p) => hasCheck(t, p.id))?.id ?? sel.promise;
  sel.file = file; cursor = null; delete aiChains[`${file}:${sel.promise}`];
  renderAll(); renderStory();
  try {
    const r = await bench.runTest({ ...JSON.parse(files.get(file)), file });
    const logs = {}; for (const n of NODES) logs[n] = await bench.logs(n, 40).catch(() => '');
    const chains = evidenceChains({ project, test: t, result: r, events: bench.events, logs });
    runs[file] = { result: r, events: bench.events.slice(), frames: bench.frames.slice(), screens: live.screens, logs, chains, test: t };
    results[file] = r;
    for (const k of Object.keys(aiChains)) if (k.startsWith(file + ':')) delete aiChains[k];
    live = null;
    // land on what matters: a broken promise in this scenario, at its broken link
    const broken = PROMISES.find((p) => cellState(p.id, t) === 'bad');
    if (broken && cellState(sel.promise, t) !== 'bad') sel.promise = broken.id;
    const ch = currentChain(); cursor = ch?.steps.find((s) => s.broken)?.t ?? ch?.steps[0]?.t ?? null;
    if (broken && !aiBusy) setRight('chain');
    return r;
  } catch (e) { toast('运行出错：' + e.message.split('\n')[0], 8000); return { error: e.message }; }
  finally { live = null; state.busy = null; for (const n of NODES) state.app[n] = 'stopped'; renderAll(); renderStory(); syncAll(); }
}
$('runAll').onclick = async () => { for (const t of tests) await runTest(t.file); };
$('ciBtn').onclick = async () => {
  const cmd = `UNKERNEL=/path/to/unkernel KERNEL=/path/to/tabboard-kernel.wasm IMG=out/rpios-node.ext4 node lab/cli.mjs projects/${PROJECT}`;
  try { await navigator.clipboard.writeText(cmd); } catch {}
  toast('已复制：' + cmd + '。命令行读磁盘上的项目文件，页面里的修改要先存回项目目录。', 9000);
};

// ── saved node state ────────────────────────────────────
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
  return ['ok', '设备上的改动保存在本浏览器'];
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
  } catch (e) { toast('设备暂时上不了外网：' + e.message); }
  bench = new Bench({ sw, nodes: cons, project, files });
  bench.on(onBenchEvent);
  for (const n of NODES) if (isPico(n)) cons[n].attach();
  try {
    await Promise.all(ready);
    state.ready = true; clearInterval(tick);
    $('boot').textContent = `已就绪（${Math.round((performance.now() - t0) / 1000)} 秒）`;
    $('askBtn').disabled = false;
    renderAll(); renderStory();
    Promise.all(NODES.map((n) => bench.setup(n).catch((e) => toast(e.message.split('\n')[0], 8000)))).then(syncAll);
    if (persistTag) { setInterval(syncAll, 30000); addEventListener('pagehide', () => { for (const w of Object.values(workers)) w.postMessage({ t: 'sync', id: 0 }); }); }
    pollAgent();
  } catch (e) { clearInterval(tick); $('boot').textContent = '开机失败'; toast(e.message.split('\n')[0], 10000); }
  renderAll();
}
$('boot').onclick = boot;

const idleScreens = {};          // the latest picture of each screen while no scenario runs
let momentTimer = 0;
const momentSoon = () => { if (!momentTimer) momentTimer = setTimeout(() => { momentTimer = 0; renderMoment(); }, 250); };
function onBenchEvent(e) {
  if (e.kind === 'frame') { if (!e.dropped) fly(e); momentSoon(); return; }
  if (e.kind === 'screen') { const f = { t: e.t, id: e.id, fb: e.fb, on: e.on, invert: e.invert }; if (live) { live.screens.push(f); if (live.screens.length > 800) live.screens.splice(0, 200); } else idleScreens[e.id] = f; momentSoon(); return; }
  if (e.kind === 'link') { state.faults[e.node] = { up: e.up, loss: e.loss, delayMs: e.delayMs }; syncScene(); refreshControls(); renderDevices(); }
  if (e.kind === 'app') { state.app[e.node] = e.state === 'started' ? 'running' : 'stopped'; syncScene(); renderDevices(); }
  if (e.kind === 'setup') { state.setup[e.node] = e.state; renderDevices(); }
  if (e.kind === 'deploy') { renderDevices(); renderTabs(); renderEditorBar(); }
  if (e.kind === 'part' || e.kind === 'board') { syncScene(); renderDevicesSoon(); }
  if (e.kind === 'test' || e.kind === 'ready') renderHead();
  if (live) momentSoon();
}
function renderAll() { renderDevices(); renderTabs(); renderEditorBar(); renderPromises(); refreshControls(); syncScene(); }

// ── AI agent ────────────────────────────────────────────
const sid = (crypto.randomUUID?.() ?? String(Math.random()).slice(2)).replace(/[^\w-]/g, '').slice(0, 32);
fetch('/agent/info?sid=' + sid).then((r) => r.json()).then((i) => { $('aiInfo').textContent = i.key ? `模型 ${i.model} · 密钥只在服务器上` : '服务器上没有配置 API 密钥，AI 助手不可用。'; }).catch(() => { $('aiInfo').textContent = 'AI 服务不可用。'; });
const shorten = () => {
  const keep = new Set(['test', 'fault', 'app', 'publish', 'serial', 'ready', 'deploy', 'link', 'part', 'received']);
  const ev = bench?.events ?? [];
  // the physical quantities once every 3 s is enough to see the trend
  const plant = ev.filter((e) => e.kind === 'plant').filter((_, i) => i % 3 === 0);
  return [...ev.filter((e) => keep.has(e.kind)), ...plant].sort((a, b) => a.t - b.t).slice(-200).map((e) => { const d = { ...e }; delete d.kind; delete d.t; return `${e.t}s ${e.kind} ${JSON.stringify(d)}`; }).join('\n');
};
const TOOLS = {
  async project_overview() {
    return { project: project.name, about: project.about, nodes: project.nodes, parts: PARTS, plant: PLANT, promises: PROMISES, files: paths,
      scenarios: tests.map((t) => ({ file: t.file, name: t.name, about: t.about, last: runs[t.file] ? { pass: runs[t.file].result.pass, checks: runs[t.file].result.checks } : null })), undeployed: bench.stale() };
  },
  async read_file({ path }) { if (!files.has(path)) return { ok: false, error: 'no such file; files: ' + paths.join(', ') }; return { ok: true, content: files.get(path), lines: files.get(path).split('\n').length }; },
  async write_file({ path, content }) {
    if (!files.has(path)) return { ok: false, error: 'only existing project files can be written: ' + paths.join(', ') };
    if (path.startsWith('tests/')) return { ok: false, error: 'scenarios and promises are the specification: change the application, not the tests' };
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
    const run = runs[test];
    return { ok: true, result: r, timeline: shorten(), app_logs: run?.logs, evidence: run?.chains.map((c) => ({ promise: c.promise, steps: c.steps.map((s) => ({ ...s, t: +(s.t - (r.readyAt ?? 0)).toFixed(1) })) })) };
  },
  async get_frames({ protocol, contains, limit = 60 }) {
    const fr = bench.frames.length ? bench.frames : runOf()?.frames ?? [];
    return { frames: fr.filter((f) => (!protocol || f.proto === protocol.toUpperCase()) && (!contains || f.text.includes(contains))).slice(-Math.min(200, limit)).map((f) => `${f.t}s ${f.from}->${f.to} ${f.proto} ${f.dropped ? '[DROPPED ' + f.dropped + '] ' : ''}${f.injected ? '[INJECTED] ' : ''}${f.text}`) };
  },
  async get_logs({ node, lines = 40 }) { return { log: await bench.logs(node, Math.min(200, lines)) }; },
  async shell({ node, command }) { if (!cons[node]) return { ok: false, error: 'no such node' }; return { output: (await cons[node].sh(command, 60000)).slice(-6000) }; },
  // the AI's version of an evidence chain; code lines are checked against the project files and shown from them
  async show_evidence_chain({ test, promise, steps }) {
    const r = runs[test]; if (!r) return { ok: false, error: 'run that scenario first: ' + test };
    if (!PROMISES.some((p) => p.id === promise)) return { ok: false, error: 'no such promise; promises: ' + PROMISES.map((p) => p.id).join(', ') };
    const ready = r.result.readyAt ?? 0, out = [];
    for (const s of steps ?? []) {
      const lane = s.node && (NODES.includes(s.node) ? s.node : 'plant');
      if (s.file && !files.has(s.file)) return { ok: false, error: `no file ${s.file}; files: ${paths.join(', ')}` };
      if (s.file && s.line && !(s.line >= 1 && s.line <= files.get(s.file).split('\n').length)) return { ok: false, error: `${s.file} has no line ${s.line}` };
      out.push({ lane: lane ?? 'plant', t: ready + (+s.t || 0), text: String(s.text ?? '').slice(0, 200), data: s.data ? String(s.data).slice(0, 160) : undefined, file: s.file, line: s.line, broken: !!s.broken, ok: !!s.ok, end: !!s.end, by: 'ai' });
    }
    out.sort((a, b) => a.t - b.t);
    aiChains[`${test}:${promise}`] = out;
    sel = { promise, file: test }; cursor = out.find((s) => s.broken)?.t ?? out[0]?.t ?? null; renderStory();
    return { ok: true, note: 'shown to the developer next to the scenario' };
  },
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
const TOOL_NAMES = { project_overview: '看项目', read_file: '读文件', write_file: '改文件', deploy: '部署', run_test: '跑情景', get_frames: '看报文', get_logs: '看日志', shell: '执行命令', show_evidence_chain: '画证据链' };
async function ask(text) {
  if (!state.ready || !text.trim()) return;
  $('hello').hidden = true; $('askBtn').disabled = true; aiBusy = true; setRight('ai');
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
        if (m.type === 'tool') add(el('div', { class: 'tool' }, el('b', {}, TOOL_NAMES[m.name] ?? m.name), ' ', Object.values(m.args ?? {}).filter((v) => typeof v !== 'object').map((v) => String(v).slice(0, 60)).join(' ')));
        else if (m.type === 'tool_result') add(el('div', { class: 'res' }, '→ ' + m.text.replace(/\s+/g, ' ').slice(0, 140)));
        else if (m.type === 'thought') add(el('div', { class: 'think' }, m.text));
        else if (m.type === 'answer') { const d = el('div', { class: 'msg ai md' }); d.innerHTML = markdown(m.text); chat.append(d); }
        else if (m.type === 'error') chat.append(el('div', { class: 'msg ai err' }, '出错：' + m.text));
        chat.scrollTop = 1e9;
      }
    }
  } catch (e) { chat.append(el('div', { class: 'msg ai err' }, '出错：' + e.message)); }
  $('askBtn').disabled = false; aiBusy = false;
  if (rightTab !== 'ai') $('aiDot').hidden = false;      // an answer is waiting
}
let aiBusy = false;
$('ask').onsubmit = (e) => { e.preventDefault(); const t = $('askText').value; $('askText').value = ''; ask(t); };
$('askText').addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); $('ask').requestSubmit(); } });
document.querySelector('.prompts').replaceChildren(...(project.prompts ?? []).map((q) => el('button', { onclick: () => { if (!state.ready) { toast('先点右上角“启动全部设备”。'); return; } ask(q.ask ?? q); } }, q.label ?? q)));

// ── start ───────────────────────────────────────────────
const first = files.has(project.open) ? project.open : paths.find((p) => !p.startsWith('tests/'));
if (first) { state.tabs.push(first); state.current = first; editor.open(first, files.get(first)); }
sel.file = tests.find((t) => hasCheck(t, sel.promise))?.file ?? null;
if (FIELD) document.querySelector('.stagebar').hidden = true;   // the site's one network node; faults come from scenarios
// ?runs=URL: runs recorded by `node lab/cli.mjs ... --record FILE`, replayed without booting anything
if (params.get('runs')) {
  try {
    const rec = await (await fetch(params.get('runs'))).json();
    for (const r of rec.runs ?? []) { const t = tests.find((x) => x.file === r.file); if (t) runs[r.file] = { ...r, test: t }; }
    const broken = tests.flatMap((t) => PROMISES.filter((p) => cellState(p.id, t) === 'bad').map((p) => [p.id, t.file]))[0];
    if (broken) sel = { promise: broken[0], file: broken[1] };
    const ch = currentChain(); cursor = ch?.steps.find((s) => s.broken)?.t ?? ch?.steps[0]?.t ?? null;
    const when = rec.recorded ? new Date(rec.recorded).toLocaleString('zh-CN', { hour12: false }).slice(0, -3) : '';
    $('persistChip').className = 'chip ok'; $('persistChip').lastChild.textContent = `回放录像 · ${when}`;
    $('persistChip').title = `命令行 --record 录下的 ${rec.runs?.length ?? 0} 个情景${rec.uses?.length ? `，用了替换文件：${rec.uses.join('、')}` : ''}。不用开机就能看；点“启动全部设备”可以自己重跑。`;
  } catch (e) { toast('录像加载失败：' + e.message); }
}
selectNode(state.selected, false); renderAll(); renderStory();
if (!crossOriginIsolated || !('Suspending' in WebAssembly)) { $('boot').disabled = true; toast('这个浏览器不支持：需要 Chrome 或 Edge 137 以上，并通过 serve.mjs 打开', 15000); }
window.tb = { boot, runTest, ask, state, results, runs, files, project, syncAll, resetNode, editor, sh: (n, c, limit = 600000) => cons[n].sh(c, limit), get bench() { return bench; },
  changed: () => [...files.keys()].filter((p) => files.get(p) !== original.get(p)), openTab, selectCell, get sel() { return sel; }, aiChains,
  // for frame-by-frame capture (video): set the moment, the camera and the right panel directly
  setCursor: (t) => { cursor = t; renderMoment(); }, get cursor() { return cursor; }, setRight, setView,
  pose: (from, to, k) => { field?.pose(from, to, k); field?.renderNow(); }, get field() { return field; }, renderStory };
