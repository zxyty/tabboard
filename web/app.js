// The bench page: editor, nodes in Web Workers, the virtual switch, tests, the timeline, the 3D view and the AI agent.
import { VirtualSwitch } from '../net/switch.mjs';
import { nodeConsole, clean, PI_CMDLINE } from '../net/console.mjs';
import { Bench } from '../lab/bench.mjs';
import { attachRouter } from '../net/router.mjs';
import { lineReader } from '../lab/parts.mjs';
import { createScene } from './scene.js';

const $ = (id) => document.getElementById(id);
const el = (tag, attrs = {}, ...kids) => { const e = document.createElement(tag); for (const [k, v] of Object.entries(attrs)) { if (k === 'class') e.className = v; else if (k.startsWith('on')) e[k] = v; else if (v != null && v !== false) e.setAttribute(k, v === true ? '' : v); } for (const k of kids) if (k != null) e.append(k); return e; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const params = new URLSearchParams(location.search);
const PROJECT = (params.get('project') || 'greenhouse').replace(/[^\w-]/g, '');
const MEM = +(params.get('mem') || 256);
const BASE = `../projects/${PROJECT}/`;

function toast(text, ms = 3500) { const t = $('toast'); t.textContent = text; t.hidden = false; clearTimeout(toast.h); toast.h = setTimeout(() => { t.hidden = true; }, ms); }

// ── project ─────────────────────────────────────────────
const project = await (await fetch(BASE + 'project.json')).json();
const NODES = Object.keys(project.nodes);
const paths = [...new Set([...NODES.flatMap((n) => Object.values(project.nodes[n].files)), ...project.tests])];
const files = new Map(), original = new Map();
await Promise.all(paths.map(async (p) => { const t = await (await fetch(BASE + p)).text(); files.set(p, t); original.set(p, t); }));
const tests = project.tests.map((file) => ({ file, ...JSON.parse(files.get(file)) }));
const results = {};
$('projName').textContent = project.name;

// ── state ───────────────────────────────────────────────
const state = { ready: false, booting: false, current: files.has(project.open) ? project.open : paths.find((p) => !p.startsWith('tests/')), selected: NODES[NODES.length - 1], busy: null, power: {}, faults: {}, app: {} };
for (const n of NODES) { state.power[n] = { power: 'off', progress: 0 }; state.faults[n] = { up: true, loss: 0, delayMs: 0 }; state.app[n] = 'stopped'; }

const sw = new VirtualSwitch({ seed: 1 });
const cons = {}, workers = {};
let bench = null;

// ── 3D ──────────────────────────────────────────────────
let scene = null;
// the 3D bench models the gateway + sensor pair; other projects go without it for now
if (project.nodes.gateway && project.nodes.sensor) try { scene = createScene($('scene'), { compact: true, onPick: (id) => { if (project.nodes[id]) selectNode(id); else if (id.startsWith('cable:')) selectNode(id.slice(6)); } }); }
catch { $('scene').replaceWith(el('div', { class: 'dim', style: 'padding:20px' }, '这个浏览器打不开 3D 视图。')); }
const readings = [];
let probe = null;
function syncScene() {
  scene?.set({ nodes: state.power, cable: Object.fromEntries(NODES.map((n) => [n, state.faults[n].up])), readings: readings.slice(-5), probe, selected: state.selected, view: 'overview' });
}
syncScene();
if (!scene) document.querySelector('.stage').classList.add('flat');
let flying = 0;
function fly(f) {
  if (!scene || flying > 5 || !project.nodes[f.from] || !project.nodes[f.to]) return;
  const kind = f.proto === 'MQTT' ? 'mqtt' : f.proto === 'ICMP' ? 'icmp' : f.proto === 'ARP' ? 'arp' : null;
  if (!kind) return;
  const label = f.proto === 'MQTT' ? (f.text.match(/"temp_c": ?([\d.]+)/)?.[1] ? f.text.match(/"temp_c": ?([\d.]+)/)[1] + ' °C' : f.text.split(' ')[0]) : null;
  flying++; scene.packet({ from: f.from, to: f.to, kind, label, duration: 0.9 }).finally(() => flying--);
}

// ── header chips ────────────────────────────────────────
function renderChips() {
  $('nodeChips').replaceChildren(...NODES.map((n) => {
    const p = state.power[n].power, cut = !state.faults[n].up;
    const cls = cut ? 'bad' : p === 'ready' ? 'ok' : p === 'boot' ? 'run' : '';
    const text = cut ? '网线已拔' : p === 'ready' ? (state.app[n] === 'running' ? '程序运行中' : '已就绪') : p === 'boot' ? `开机 ${Math.round(state.power[n].progress * 100)}%` : '未启动';
    return el('button', { class: 'chip ' + cls, onclick: () => selectNode(n), 'aria-label': `${n}：${text}` }, el('i'), `${n} · ${text}`);
  }));
}

// ── files and editor ────────────────────────────────────
const usedBy = (p) => NODES.filter((n) => Object.values(project.nodes[n].files).includes(p));
function renderTree() {
  const stale = bench?.stale() ?? {};
  const items = [];
  for (const n of NODES) {
    items.push(el('li', { class: 'node' }, n, el('span', {}, project.nodes[n].ip)));
    for (const p of [...new Set(Object.values(project.nodes[n].files))]) {
      const dirty = stale[n]?.includes(p) && bench?.deployed[n];
      items.push(el('li', {}, el('button', { 'aria-current': String(p === state.current && !p.startsWith('tests/')), onclick: () => openFile(p) }, el('span', { class: 'mono' }, p.split('/').pop()), el('span', { class: 'dim', style: 'font-size:12px' }, p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : ''), dirty ? el('span', { class: 'dot', title: '有修改还没部署' }) : null)));
    }
  }
  $('fileTree').replaceChildren(...items);
}
let marks = new Set();
function lineDiff(a, b) {
  const A = a.split('\n'), B = b.split('\n'), m = A.length, n = B.length;
  const L = Array.from({ length: m + 1 }, () => new Uint16Array(n + 1));
  for (let i = m - 1; i >= 0; i--) for (let j = n - 1; j >= 0; j--) L[i][j] = A[i] === B[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
  const changed = new Set(); let i = 0, j = 0, removed = 0;
  while (i < m || j < n) { if (i < m && j < n && A[i] === B[j]) { i++; j++; } else if (j < n && (i >= m || L[i][j + 1] >= L[i + 1][j])) { changed.add(j); j++; } else { removed++; i++; } }
  return { changed, added: changed.size, removed };
}
function renderGutter() {
  const n = $('code').value.split('\n').length;
  $('gutter').innerHTML = Array.from({ length: n }, (_, i) => marks.has(i) ? `<span class="chg">${i + 1}</span>` : String(i + 1)).join('\n');
  $('code').style.height = 'auto'; $('code').style.height = $('code').scrollHeight + 'px';
}
function renderEditorState() {
  if (!state.current) { renderTree(); return; }
  const p = state.current, nodes = usedBy(p);
  $('edPath').textContent = p;
  $('edNodes').textContent = nodes.length ? '部署到 ' + nodes.map((n) => `${n} (${project.nodes[n].ip})`).join('、') : '测试定义';
  const stale = bench ? nodes.some((n) => bench.stale()[n]?.includes(p)) : false;
  const deployed = bench && nodes.length && nodes.every((n) => bench.deployed[n]);
  const b = $('edState');
  if (nodes.length && stale && deployed) { b.className = 'badge dirty'; b.textContent = '有修改，未部署'; }
  else if (nodes.length && deployed) { b.className = 'badge live'; b.textContent = '节点上是这一版'; }
  else { b.className = 'badge'; b.textContent = files.get(p) !== original.get(p) ? '已修改' : ''; }
  $('revert').disabled = files.get(p) === original.get(p);
  $('deployBtn').disabled = !state.ready || !!state.busy || !nodes.length;
  renderTree();
}
function openFile(p, highlight) {
  state.current = p; marks = highlight ?? new Set();
  $('code').value = files.get(p); $('code').readOnly = p.startsWith('tests/') && false;
  renderGutter(); renderEditorState();
}
$('code').addEventListener('input', () => { files.set(state.current, $('code').value); marks = new Set(); renderGutter(); renderEditorState(); });
$('code').addEventListener('keydown', (e) => {
  if (e.key === 'Tab') { e.preventDefault(); const t = e.target, s = t.selectionStart; t.setRangeText('    ', s, t.selectionEnd, 'end'); t.dispatchEvent(new Event('input')); }
});
$('revert').onclick = () => { files.set(state.current, original.get(state.current)); openFile(state.current); $('agentEdit').hidden = true; toast('已恢复为项目里的原始版本'); };
$('deployBtn').onclick = async () => {
  const nodes = usedBy(state.current); $('deployBtn').disabled = true;
  try { for (const n of nodes) await bench.deploy(n); toast('已部署到 ' + nodes.join('、')); } catch (e) { toast('部署失败：' + e.message); }
  renderEditorState();
};

// ── tests ───────────────────────────────────────────────
function renderTests() {
  $('testList').replaceChildren(...tests.map((t) => {
    const r = results[t.file], running = state.busy === t.file;
    const st = running ? ['run', '运行中'] : r ? (r.pass ? ['pass', '通过'] : ['fail', '失败']) : ['', '未运行'];
    return el('li', {}, el('button', { disabled: !state.ready || !!state.busy, onclick: () => runTest(t.file), title: t.about },
      el('span', { class: 'row' }, el('span', {}, t.name), el('span', { class: 'st ' + st[0] }, st[1])),
      el('span', { class: 'about' }, r && !r.pass ? `缺 ${fmtSeq(r.missing)}` : t.file.replace('tests/', ''))));
  }));
  $('runAll').disabled = !state.ready || !!state.busy;
}
const fmtSeq = (a) => { if (!a.length) return '无'; const out = []; for (let i = 0; i < a.length; i++) { let j = i; while (j + 1 < a.length && a[j + 1] === a[j] + 1) j++; out.push(i === j ? `#${a[i]}` : `#${a[i]}–#${a[j]}`); i = j; } return out.join(' '); };
async function runTest(file) {
  if (!state.ready || state.busy) return { error: 'busy' };
  const t = tests.find((x) => x.file === file); if (!t) return { error: 'no such test: ' + file };
  state.busy = file; readings.length = 0; probe = null; syncScene(); refreshControls(); renderTests();
  $('tlTitle').textContent = '时间轴 · ' + t.name; setVerdict('run', '运行中…'); tlEvents = []; tlResult = null; tlTest = t; drawTimeline();
  try {
    const r = await bench.runTest({ ...JSON.parse(files.get(file)), file });
    results[file] = r; tlResult = r;
    setVerdict(r.pass ? 'pass' : 'fail', (r.pass ? '✓ 通过：' : '✗ 失败：') + r.checks.map((c) => describeCheck(c, r)).join('；'));
    return r;
  } catch (e) { setVerdict('fail', '运行出错：' + e.message.split('\n')[0]); return { error: e.message }; }
  finally { state.busy = null; for (const n of NODES) state.app[n] = 'stopped'; refreshControls(); renderTests(); renderEditorState(); renderChips(); drawTimeline(); }
}
$('runAll').onclick = async () => { for (const t of tests) await runTest(t.file); };
const recvOf = (t) => (Array.isArray(t.expect) ? t.expect : [t.expect]).find((x) => x.file);
function describeCheck(c, r) {
  const name = (id) => (project.parts ?? []).find((p) => p.id === id)?.label ?? id;
  if (c.part) {
    const what = `${name(c.part)} ${c.value ? '变为开' : '变为关'}`;
    const when = c.never ? '从不' : c.between ? `在 ${c.between[0]}–${c.between[1]} 秒内` : '';
    return `${c.pass ? '' : '没有做到：'}${c.never ? `${name(c.part)}${when}变为 ${c.value}` : when + what}`;
  }
  return c.pass ? `数据全部收到${r.duplicates ? `（重复 ${r.duplicates} 条，已去重）` : ''}` : `收到 ${r.received.length} 条，缺 ${fmtSeq(r.missing)}`;
}
function setVerdict(kind, text) { const v = $('tlVerdict'); v.className = 'verdict ' + kind; v.textContent = text; }
$('ciBtn').onclick = async () => {
  const cmd = `UNKERNEL=/path/to/unkernel KERNEL=/path/to/kernel.wasm IMG=out/rpios-node.ext4 node lab/cli.mjs projects/${PROJECT}`;
  try { await navigator.clipboard.writeText(cmd); } catch {}
  toast('已复制命令：' + cmd + '。它读磁盘上的项目文件，页面里的修改要先存回项目目录。', 9000);
};

// ── timeline ────────────────────────────────────────────
let tlEvents = [], tlResult = null, tlTest = null, tlPending = false;
function drawTimeline() {
  if (tlPending) return; tlPending = true;
  requestAnimationFrame(() => {
    tlPending = false;
    const svg = $('tl'), W = svg.clientWidth || 600, H = svg.clientHeight || 140;
    svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
    const left = 92, right = 14, span = Math.max(20, tlTest?.timeout ? Math.min(tlTest.timeout, Math.max(24, (tlEvents.at(-1)?.t ?? 0) + 4)) : 24);
    const x = (t) => left + (Math.min(t, span) / span) * (W - left - right);
    const senders = [...new Set(tlEvents.filter((e) => e.kind === 'publish').map((e) => e.node))];
    const recvX = tlTest ? recvOf(tlTest) : null;
    const partIds = [...new Set(tlEvents.filter((e) => e.kind === 'part').map((e) => e.id))];
    const partName = (id) => (project.parts ?? []).find((p) => p.id === id)?.label ?? id;
    const lanes = ['故障', ...senders.map((s) => s + ' 发出'), ...(recvX ? [`${recvX.node} 收到`] : []), ...partIds.map(partName)];
    const lh = Math.min(30, (H - 26) / lanes.length), y = (i) => 8 + i * lh + lh / 2;
    let s = '';
    lanes.forEach((name, i) => { s += `<text x="8" y="${y(i) + 4}" fill="#97a3b4" font-size="12">${name}</text><line x1="${left}" x2="${W - right}" y1="${y(i)}" y2="${y(i)}" stroke="#1d2533"/>`; });
    for (let t = 0; t <= span; t += 5) s += `<line x1="${x(t)}" x2="${x(t)}" y1="6" y2="${H - 18}" stroke="#161d29"/><text x="${x(t)}" y="${H - 4}" fill="#6f7c8f" font-size="11" text-anchor="middle">${t}s</text>`;
    // faults
    const open = {};
    for (const e of tlEvents.filter((e) => e.kind === 'fault')) {
      if (e.state === 'begin') open[e.node + e.fault] = e;
      else { const b = open[e.node + e.fault]; if (b) { s += bar(b, e.t); delete open[e.node + e.fault]; } }
    }
    for (const b of Object.values(open)) s += bar(b, tlEvents.at(-1)?.t ?? b.t);
    function bar(b, end) {
      const name = { restart: '重启', unplug: '拔网线', loss: '丢包', delay: '延迟' }[b.fault] ?? b.fault;
      return `<rect x="${x(b.t)}" y="${y(0) - 9}" width="${Math.max(3, x(end) - x(b.t))}" height="18" rx="4" fill="rgba(255,123,123,.28)" stroke="#ff7b7b" stroke-opacity=".6"/><text x="${x(b.t) + 6}" y="${y(0) + 4}" fill="#ffc2c2" font-size="11">${b.node} ${name}</text>`;
    }
    // app start / stop
    for (const e of tlEvents.filter((e) => e.kind === 'app')) {
      const li = senders.indexOf(e.node) + 1 || lanes.length - 1;
      s += `<path d="M${x(e.t)} ${y(li) - 11} l4 -6 h-8z" fill="${e.state === 'started' ? '#6ee7a8' : '#ff7b7b'}"><title>${e.node} 程序${e.state === 'started' ? '启动' : '停止'}</title></path>`;
    }
    // publishes and what arrived
    const recv = senders.length + 1, firstArrive = {}, lastSent = {};
    for (const e of tlEvents.filter((e) => e.kind === 'publish')) {
      const li = senders.indexOf(e.node) + 1;
      if (e.dropped) s += `<path d="M${x(e.t) - 4} ${y(li) - 4} l8 8 M${x(e.t) + 4} ${y(li) - 4} l-8 8" stroke="#ff7b7b" stroke-width="2"><title>#${e.seq} 被交换机丢弃</title></path>`;
      else s += `<circle cx="${x(e.t)}" cy="${y(li)}" r="4.5" fill="#ffb547"><title>${e.node} 发出 #${e.seq ?? '?'}</title></circle>`;
      if (e.seq != null) { lastSent[e.seq] = e.t; if (!e.dropped && firstArrive[e.seq] == null) firstArrive[e.seq] = e.t; }
      if (e.seq != null && lh >= 22) s += `<text x="${x(e.t)}" y="${y(li) - 8}" fill="#8a7550" font-size="9" text-anchor="middle">${e.seq}</text>`;
    }
    // parts: a step line per part, value labels where it changes
    partIds.forEach((id, k) => {
      const li = lanes.length - partIds.length + k, ev = tlEvents.filter((e) => e.kind === 'part' && e.id === id);
      let prevX = left, prevV = null;
      for (const e of ev) {
        const v = typeof e.value === 'number' && !Number.isInteger(e.value) || (typeof e.value === 'number' && e.value > 1) ? e.value : null;
        const on = v == null && e.value;
        s += `<line x1="${prevX}" x2="${x(e.t)}" y1="${y(li)}" y2="${y(li)}" stroke="${prevV ? '#ffb547' : '#2b3546'}" stroke-width="${prevV ? 4 : 2}"/>`;
        s += `<circle cx="${x(e.t)}" cy="${y(li)}" r="3.5" fill="${e.set ? '#7fdcff' : on ? '#ffb547' : '#97a3b4'}"><title>${partName(id)} ${e.set ? '被设为' : '变为'} ${e.value}</title></circle>`;
        s += `<text x="${x(e.t) + 5}" y="${y(li) - 6}" fill="#c3cddb" font-size="10">${v != null ? v + (id && (project.parts ?? []).find((p) => p.id === id)?.type === 'tmp102' ? '°C' : '') : on ? '开' : '关'}</text>`;
        prevX = x(e.t); prevV = v == null ? on : null;
      }
      if (ev.length) s += `<line x1="${prevX}" x2="${x(tlEvents.at(-1)?.t ?? 0)}" y1="${y(li)}" y2="${y(li)}" stroke="${prevV ? '#ffb547' : '#2b3546'}" stroke-width="${prevV ? 4 : 2}"/>`;
    });
    const want = recvX ? Array.from({ length: recvX.seq[1] - recvX.seq[0] + 1 }, (_, i) => recvX.seq[0] + i) : [];
    for (const q of want) {
      const got = tlResult?.received.includes(q);
      if (tlResult && !got) { const t = lastSent[q] ?? firstArrive[q]; if (t != null) s += `<circle cx="${x(t)}" cy="${y(recv)}" r="5" fill="none" stroke="#ff7b7b" stroke-width="2"><title>#${q} 没有到达</title></circle><text x="${x(t)}" y="${y(recv) - 9}" fill="#ff9a9a" font-size="10" text-anchor="middle">${q}</text>`; }
      else if (firstArrive[q] != null) s += `<circle cx="${x(firstArrive[q])}" cy="${y(recv)}" r="4.5" fill="${tlResult ? '#6ee7a8' : '#3d7a5c'}"><title>#${q} 到达网关的网卡${tlResult ? '，并被程序记录' : ''}</title></circle>`;
    }
    if (tlResult) {
      // sequence numbers that were never put on the wire at all, e.g. because the sender's program exited
      const unsent = want.filter((q) => !tlResult.received.includes(q) && lastSent[q] == null);
      if (unsent.length) {
        const sx = Math.min(W - 240, x(Math.max(0, ...Object.values(lastSent)) + 1.5)), li = senders.length || 1;
        s += `<text x="${sx}" y="${y(li) + 4}" fill="#ff9a9a" font-size="12">${fmtSeq(unsent)} 根本没有发出</text>`;
      }
    }
    if (!tlTest) s += `<text x="${(W + left) / 2}" y="${H / 2}" fill="#6f7c8f" font-size="13" text-anchor="middle">运行一个测试后，这里显示每条数据什么时候发出、有没有到达，以及故障发生的时间</text>`;
    svg.innerHTML = s;
  });
}
new ResizeObserver(drawTimeline).observe($('tl'));
drawTimeline();

// ── frames, logs, shell ─────────────────────────────────
let frameFilter = '', frameDirty = false;
function renderFrames() {
  if (frameDirty) return; frameDirty = true;
  requestAnimationFrame(() => {
    frameDirty = false;
    const list = (bench?.frames ?? []).filter((f) => !frameFilter || (frameFilter === 'drop' ? f.dropped : f.proto === frameFilter)).slice(-400);
    $('frameCount').textContent = bench ? `${bench.frames.length}` : '';
    if ($('frames').closest('[hidden]')) return;
    const box = $('frames'), stick = box.scrollTop + box.clientHeight > box.scrollHeight - 30;
    box.innerHTML = list.map((f) => `<div class="f p-${f.proto}${f.dropped ? ' drop' : ''}"><span class="t">${f.t.toFixed(1)}</span><span class="r">${f.from}→${f.to || '广播'}</span><span>${f.proto}</span><span title="${esc(f.text)}">${f.dropped ? '[丢弃：' + (f.dropped === 'unplugged' ? '网线已拔' : '丢包') + '] ' : ''}${esc(f.text)}</span></div>`).join('') || '<div class="dim">还没有报文。</div>';
    if (stick) box.scrollTop = box.scrollHeight;
  });
}
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
document.querySelectorAll('[data-p]').forEach((b) => { b.onclick = () => { frameFilter = b.dataset.p; document.querySelectorAll('[data-p]').forEach((x) => x.setAttribute('aria-pressed', String(x === b))); renderFrames(); }; });
let logNode = NODES[0], shellNode = NODES[NODES.length - 1];
const pick = (box, cur, set) => { $(box).replaceChildren(...NODES.map((n) => el('button', { 'aria-pressed': String(n === cur()), onclick: () => { set(n); pick(box, cur, set); } }, n))); };
pick('logNodes', () => logNode, (n) => { logNode = n; refreshLogs(); });
pick('shellNodes', () => shellNode, (n) => { shellNode = n; });
async function refreshLogs() { if (!state.ready || $('logs').closest('[hidden]')) return; const t = await bench.logs(logNode, 80).catch((e) => e.message); $('logs').textContent = t || '（日志是空的。程序启动后会写在 /var/log/tb/app.log）'; $('logs').scrollTop = 1e9; }
setInterval(refreshLogs, 2500);
$('shellForm').onsubmit = async (e) => {
  e.preventDefault(); const cmd = $('shellIn').value.trim(); if (!cmd || !state.ready) return; $('shellIn').value = '';
  $('shellOut').textContent += `${shellNode}# ${cmd}\n`;
  const out = await cons[shellNode].sh(cmd, 30000).catch((err) => '出错：' + err.message.split('\n')[0]);
  $('shellOut').textContent += out + '\n'; $('shellOut').scrollTop = 1e9;
};
document.querySelectorAll('[data-tab]').forEach((b) => { b.onclick = () => { document.querySelectorAll('[data-tab]').forEach((x) => x.setAttribute('aria-selected', String(x === b))); document.querySelectorAll('[data-panel]').forEach((p) => { p.hidden = p.dataset.panel !== b.dataset.tab; }); renderFrames(); refreshLogs(); }; });

// ── manual faults on the selected node ──────────────────
function selectNode(n) { state.selected = n; $('selName').textContent = n; syncScene(); refreshControls(); }
function refreshControls() {
  const n = state.selected, f = state.faults[n], off = !state.ready || !!state.busy;
  for (const [id, on, label] of [['fUnplug', !f.up, f.up ? '拔网线' : '插回网线'], ['fLoss', f.loss > 0, '丢包 30%'], ['fDelay', f.delayMs > 0, '延迟 300ms']]) { $(id).disabled = off; $(id).setAttribute('aria-pressed', String(on)); $(id).textContent = label; }
  $('fApp').disabled = off; $('fApp').textContent = state.app[n] === 'running' ? '停止程序' : '启动程序';
  renderChips();
}
$('fUnplug').onclick = () => bench.link(state.selected, { up: !state.faults[state.selected].up });
$('fLoss').onclick = () => bench.link(state.selected, { loss: state.faults[state.selected].loss ? 0 : 0.3 });
$('fDelay').onclick = () => bench.link(state.selected, { delayMs: state.faults[state.selected].delayMs ? 0 : 300 });
$('fApp').onclick = async () => {
  const n = state.selected; $('fApp').disabled = true;
  try { if (state.app[n] === 'running') await bench.stop(n); else { if (bench.stale()[n] || !bench.deployed[n]) await bench.deploy(n); await bench.start(n); } } catch (e) { toast(e.message); }
  refreshControls(); renderEditorState();
};

// ── boot ────────────────────────────────────────────────
async function boot() {
  if (state.booting || state.ready) return;
  state.booting = true; $('boot').disabled = true; $('boot').textContent = '开机中…';
  const t0 = performance.now();
  const tick = setInterval(() => { for (const n of NODES) if (state.power[n].power === 'boot') state.power[n] = { power: 'boot', progress: Math.min(0.95, (performance.now() - t0) / 55000) }; syncScene(); renderChips(); }, 500);
  let i = 0;
  const ready = NODES.map((name) => {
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
    worker.postMessage({ t: 'start', mac: [...port.mac], memory: MEM, cmdline: PI_CMDLINE, kernel: new URL('./kernel.wasm', location.href).href, disk: new URL('./node.img', location.href).href });
    workers[name] = worker; cons[name] = con; state.power[name] = { power: 'boot', progress: 0 };
    return Promise.race([con.piReady(project.nodes[name].ip, MEM), failure]).then((info) => { state.power[name] = { power: 'ready', progress: 1 }; return info; });
  });
  // the router at 10.9.0.254 takes the nodes to the internet through the server's Wisp relay
  try {
    const { NetStack, wispBackend } = await import('./uk/web.mjs');
    const wispUrl = new URL('/wisp/', location.href); wispUrl.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
    attachRouter(sw, { NetStack, backend: wispBackend(wispUrl.href) });
  } catch (e) { toast('节点暂时上不了外网：' + e.message); }
  bench = new Bench({ sw, nodes: cons, project, files });
  bench.on(onBenchEvent);
  try {
    await Promise.all(ready);
    state.ready = true; clearInterval(tick);
    $('boot').textContent = `已就绪（${Math.round((performance.now() - t0) / 1000)} 秒）`;
    $('askBtn').disabled = false; $('ciBtn').disabled = false;
    toast('两个节点已就绪。点左边的测试运行，或者让 AI 助手帮你调试。');
    pollAgent();
  } catch (e) { clearInterval(tick); $('boot').textContent = '开机失败'; toast(e.message.split('\n')[0], 10000); }
  syncScene(); refreshControls(); renderTests(); renderEditorState(); refreshLogs();
}
$('boot').onclick = boot;

function renderParts() {
  const box = $('parts'); if (!box) return;
  const list = bench?.parts.list ?? (project.parts ?? []);
  box.hidden = !list.length;
  box.replaceChildren(...list.map((p) => {
    const linked = !!bench?.parts.links[p.node];
    const head = el('span', { class: 'pname' }, p.label ?? p.id, el('span', { class: 'dim' }, ` ${p.node} · ${p.type}${p.pin != null ? ' GPIO' + p.pin : ''}${p.addr ? ' ' + p.addr : ''}`));
    let ctl;
    if (p.type === 'tmp102') {
      const input = el('input', { type: 'number', step: '0.5', value: p.value ?? 21, 'aria-label': (p.label ?? p.id) + ' 温度', disabled: !linked || !!state.busy });
      input.onchange = () => { try { bench.parts.set(p.id, +input.value); } catch (err) { toast(err.message); } };
      ctl = el('span', { class: 'pctl' }, input, ' °C');
    } else if (p.type === 'button' || p.type === 'switch') {
      ctl = el('button', { 'aria-pressed': String(!!p.value), disabled: !linked || !!state.busy, onclick: () => { bench.parts.set(p.id, p.value ? 0 : 1); } }, p.value ? '按下中' : '按下');
    } else ctl = el('span', { class: 'lamp' + (p.value ? ' on' : ''), role: 'img', 'aria-label': p.value ? '开' : '关' }, p.value ? '开' : '关');
    return el('div', { class: 'part' + (linked ? '' : ' off') }, head, ctl);
  }));
}
function onBenchEvent(e) {
  if (e.kind === 'part' || e.kind === 'board') renderParts();
  if (e.kind === 'frame') { renderFrames(); if (!e.dropped) fly(e); return; }
  if (state.busy) { tlEvents.push(e); drawTimeline(); }
  if (e.kind === 'link') { state.faults[e.node] = { up: e.up, loss: e.loss, delayMs: e.delayMs }; syncScene(); refreshControls(); }
  if (e.kind === 'app') { state.app[e.node] = e.state === 'started' ? 'running' : 'stopped'; refreshControls(); }
  if (e.kind === 'deploy') renderEditorState();
  if (e.kind === 'publish' && e.seq != null) {
    const temp = (bench.frames.at(-1)?.text.match(/"temp_c": ?([\d.]+)/) ?? [])[1];
    if (temp) { probe = +temp; syncScene(); }
  }
  // the gateway screen shows what its program actually recorded, not what reached its network card
  if (e.kind === 'received') { readings.length = 0; readings.push(...e.last.map((r) => r.temp_c).filter((v) => typeof v === 'number')); syncScene(); }
}

// ── AI agent ────────────────────────────────────────────
const sid = (crypto.randomUUID?.() ?? String(Math.random()).slice(2)).replace(/[^\w-]/g, '').slice(0, 32);
fetch('/agent/info?sid=' + sid).then((r) => r.json()).then((i) => { $('aiInfo').textContent = i.key ? `模型：${i.model}（密钥只在服务器上）` : '服务器上没有配置 API 密钥，AI 助手不可用。'; }).catch(() => { $('aiInfo').textContent = 'AI 服务不可用。'; });
const shorten = (r) => {
  const keep = new Set(['test', 'fault', 'app', 'publish', 'deploy', 'link']);
  return (bench?.events ?? []).filter((e) => keep.has(e.kind)).slice(-120).map((e) => { const d = { ...e }; delete d.kind; delete d.t; return `${e.t}s ${e.kind} ${JSON.stringify(d)}`; }).join('\n');
};
const TOOLS = {
  async project_overview() {
    return { project: project.name, about: project.about, nodes: project.nodes, files: paths, tests: tests.map((t) => ({ file: t.file, name: t.name, about: t.about, last: results[t.file] ? { pass: results[t.file].pass, missing: results[t.file].missing } : null })), undeployed: bench.stale() };
  },
  async read_file({ path }) { if (!files.has(path)) return { ok: false, error: 'no such file; files: ' + paths.join(', ') }; return { ok: true, content: files.get(path) }; },
  async write_file({ path, content }) {
    if (!files.has(path)) return { ok: false, error: 'only existing project files can be written: ' + paths.join(', ') };
    const before = files.get(path), d = lineDiff(before, content);
    files.set(path, content); openFile(path, d.changed);
    const box = $('agentEdit'); box.hidden = false;
    box.replaceChildren(`AI 修改了 ${path}：+${d.added} / −${d.removed} 行（改动的行号标成了黄色）`, el('span', { class: 'grow' }),
      el('button', { onclick: () => { files.set(path, before); openFile(path); box.hidden = true; toast('已撤销 AI 对 ' + path + ' 的修改'); } }, '撤销这次修改'));
    return { ok: true, added: d.added, removed: d.removed };
  },
  async deploy({ node }) { if (!project.nodes[node]) return { ok: false, error: 'no such node' }; await bench.deploy(node); return { ok: true }; },
  async run_test({ test }) {
    const r = await runTest(test);
    if (r.error) return { ok: false, error: r.error };
    const logs = {}; for (const n of NODES) logs[n] = await bench.logs(n, 15);
    return { ok: true, result: r, timeline: shorten(), app_logs: logs };
  },
  async get_frames({ protocol, contains, limit = 60 }) {
    return { frames: (bench.frames).filter((f) => (!protocol || f.proto === protocol.toUpperCase()) && (!contains || f.text.includes(contains))).slice(-Math.min(200, limit)).map((f) => `${f.t}s ${f.from}->${f.to} ${f.proto} ${f.dropped ? '[DROPPED ' + f.dropped + '] ' : ''}${f.text}`) };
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
        else if (m.type === 'answer') chat.append(el('div', { class: 'msg ai' }, m.text));
        else if (m.type === 'error') chat.append(el('div', { class: 'msg ai err' }, '出错：' + m.text));
        chat.scrollTop = 1e9;
      }
    }
  } catch (e) { chat.append(el('div', { class: 'msg ai err' }, '出错：' + e.message)); }
  $('askBtn').disabled = false;
}
$('ask').onsubmit = (e) => { e.preventDefault(); const t = $('askText').value; $('askText').value = ''; ask(t); };
$('askText').addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); $('ask').requestSubmit(); } });
document.querySelectorAll('[data-q]').forEach((b) => { b.onclick = () => { if (!state.ready) { toast('先点右上角“启动节点”，大约需要一分钟。'); return; } ask(b.dataset.q); }; });

if (state.current) openFile(state.current); else { $('edPath').textContent = '（这个项目还没有文件）'; $('code').readOnly = true; renderTree(); }
renderTests(); renderChips(); selectNode(state.selected); renderParts();
// quick prompts come from the project when it has its own
if (project.prompts?.length) document.querySelector('.prompts').replaceChildren(...project.prompts.map((q) => {
  const b = el('button', { 'data-q': q.ask ?? q }, q.label ?? q); b.onclick = () => { if (!state.ready) { toast('先点右上角“启动节点”，大约需要一分钟。'); return; } ask(b.dataset.q); }; return b;
}));
if (!crossOriginIsolated || !('Suspending' in WebAssembly)) { $('boot').disabled = true; toast('这个浏览器不支持：需要 Chrome 或 Edge 137 以上，并通过 serve.mjs 打开', 15000); }
window.tb = { boot, runTest, ask, state, results, files, sh: (n, c, limit = 600000) => cons[n].sh(c, limit), get bench() { return bench; } };
