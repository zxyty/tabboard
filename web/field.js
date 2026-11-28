// Design mock-up of the "field" view: the devices as they look on site, their screens, a plain-language event
// feed, a night chart and a debug drawer. Driven by a scripted demo (no nodes); ?s=cold&at=40 jumps ahead.
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';

const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);
const MONO = 'ui-monospace, Menlo, Consolas, monospace', SANS = 'system-ui, "PingFang SC", "Microsoft YaHei", sans-serif';

// ── screens (canvas textures) ─────────────────────────
// SSD1306 128x64: drawn small, then thresholded to 1 bit so it looks like the real panel
const oled = document.createElement('canvas'); oled.width = 128; oled.height = 64;
function drawOLED(s) {
  const g = oled.getContext('2d');
  g.fillStyle = '#000'; g.fillRect(0, 0, 128, 64);
  g.fillStyle = '#fff'; g.textBaseline = 'top';
  g.font = `bold 10px ${MONO}`; g.fillText('PIPE', 2, 2); g.fillText(`#${s.seq}`, 92, 2);
  g.fillRect(0, 14, 128, 1);
  g.font = `bold 22px ${MONO}`; const big = s.pipe == null ? '--.-' : `${s.pipe.toFixed(1)}`; g.fillText(big, 2, 18);
  const w = g.measureText(big).width;
  g.font = `bold 10px ${MONO}`; g.fillText(s.pipe == null ? 'FAULT' : 'C', 5 + w, 20);
  g.fillText(`AIR ${s.air.toFixed(1)}  SOIL ${Math.round(s.soil)}%`, 2, 44);
  if (s.heat) { g.fillRect(84, 30, 44, 12); g.fillStyle = '#000'; g.fillText('HEAT', 92, 31); }
  else { g.strokeStyle = '#fff'; g.strokeRect(84.5, 30.5, 43, 11); g.fillText('HEAT', 92, 31); }
  const d = g.getImageData(0, 0, 128, 64);
  for (let i = 0; i < d.data.length; i += 4) { const on = d.data[i] > 110; d.data[i] = on ? 160 : 0; d.data[i + 1] = on ? 232 : 0; d.data[i + 2] = on ? 255 : 0; d.data[i + 3] = 255; }
  g.putImageData(d, 0, 0);
}
// the gateway's 3.5" touch screen: its local web dashboard
const gwc = document.createElement('canvas'); gwc.width = 480; gwc.height = 320;
function drawGateway(s, hist) {
  const g = gwc.getContext('2d');
  g.fillStyle = '#0e141c'; g.fillRect(0, 0, 480, 320);
  g.fillStyle = '#1a2330'; g.fillRect(0, 0, 480, 44);
  g.fillStyle = '#e6ebf2'; g.font = `600 20px ${SANS}`; g.fillText('管道防冻 · 网关', 16, 29);
  g.fillStyle = s.online ? '#6ee7a8' : '#ff7b7b'; g.beginPath(); g.arc(452, 22, 7, 0, 7); g.fill();
  g.fillStyle = '#97a3b4'; g.font = `15px ${SANS}`; g.fillText('管道温度', 18, 80);
  g.fillStyle = s.pipe == null ? '#ff7b7b' : s.pipe < 3 ? '#7fdcff' : '#e6ebf2';
  g.font = `700 64px ${MONO}`; g.fillText(s.pipe == null ? '未知' : s.pipe.toFixed(1) + '°', 16, 148);
  g.fillStyle = s.heat ? '#ffb547' : '#2a3442'; roundRect(g, 260, 64, 200, 84, 14); g.fill();
  g.fillStyle = s.heat ? '#1b1205' : '#97a3b4'; g.font = `700 30px ${SANS}`; g.fillText(s.heat ? '加热中' : '加热关', 300, 116);
  // sparkline of the pipe temperature
  g.strokeStyle = '#2a3442'; g.strokeRect(16, 176, 448, 96);
  g.strokeStyle = '#3a4a5c'; g.setLineDash([4, 4]); const y3 = 272 - ((3 + 6) / 18) * 96; g.beginPath(); g.moveTo(16, y3); g.lineTo(464, y3); g.stroke(); g.setLineDash([]);
  g.strokeStyle = '#7fdcff'; g.lineWidth = 3; g.beginPath();
  hist.slice(-60).forEach((v, i, a) => { if (v == null) return; const x = 16 + (i / Math.max(1, a.length - 1)) * 448, y = 272 - ((v + 6) / 18) * 96; i ? g.lineTo(x, y) : g.moveTo(x, y); }); g.stroke(); g.lineWidth = 1;
  g.fillStyle = '#6c788a'; g.font = `14px ${SANS}`; g.fillText(`探头 ${s.online ? '在线' : '离线'} · 今晚收到 ${s.seq} 条 · 坏行 ${s.bad}`, 16, 300);
}
function roundRect(g, x, y, w, h, r) { g.beginPath(); g.roundRect ? g.roundRect(x, y, w, h, r) : g.rect(x, y, w, h); }

// ── 3D scene ───────────────────────────────────────────
const canvas = $('scene');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true });
renderer.setPixelRatio(Math.min(2, devicePixelRatio)); renderer.shadowMap.enabled = true; renderer.outputColorSpace = THREE.SRGBColorSpace;
const scene = new THREE.Scene(); scene.background = new THREE.Color(0x0a1220); scene.fog = new THREE.Fog(0x0a1220, 16, 34);
const camera = new THREE.PerspectiveCamera(40, 1, 0.1, 100); camera.position.set(-3.5, 6.2, 11.5);
const controls = new OrbitControls(camera, canvas); controls.target.set(0.6, 0.8, 0.6); controls.enableDamping = true; controls.maxPolarAngle = 1.45; controls.minDistance = 5; controls.maxDistance = 22;
scene.add(new THREE.HemisphereLight(0x8fb2ff, 0x1a1208, 0.55));
const moon = new THREE.DirectionalLight(0xbfd4ff, 1.1); moon.position.set(-6, 10, 4); moon.castShadow = true; moon.shadow.mapSize.set(1024, 1024); Object.assign(moon.shadow.camera, { left: -10, right: 10, top: 10, bottom: -10 }); scene.add(moon);
const lamp = new THREE.PointLight(0xffc27a, 14, 9, 1.6); lamp.position.set(4.6, 3.1, -0.6); scene.add(lamp);
const std = (color, rough = 0.7, metal = 0.1, extra = {}) => new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: metal, ...extra });
const add = (geo, mat, x, y, z, parent = scene) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.castShadow = m.receiveShadow = true; parent.add(m); return m; };

// ground: soil beds with crop rows, frost tint follows the air temperature
const groundMat = std(0x2b2116, 0.95, 0);
const ground = add(new THREE.PlaneGeometry(40, 40), groundMat, 0, 0, 0); ground.rotation.x = -Math.PI / 2;
const leaf = std(0x3f7d3a, 0.8, 0);
for (let row = 0; row < 3; row++) for (let i = 0; i < 16; i++) {
  const p = add(new THREE.ConeGeometry(0.16 + Math.random() * 0.06, 0.45 + Math.random() * 0.2, 6), leaf, -7 + i * 0.95 + Math.random() * 0.2, 0.25, -2.6 + row * 1.2 + Math.random() * 0.15);
  p.rotation.y = Math.random() * 3;
}
// greenhouse tunnel: arches and a faint film
const archMat = std(0xb8c2cc, 0.4, 0.8);
for (let i = 0; i < 6; i++) {
  const curve = new THREE.EllipseCurve(0, 0, 4.6, 3.4, 0, Math.PI);
  const pts = curve.getPoints(40).map((p) => new THREE.Vector3(-8 + i * 3.2, p.y, p.x - 0.6));
  add(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 60, 0.035, 6), archMat, 0, 0, 0);
}
const film = new THREE.Mesh(new THREE.CylinderGeometry(4.6, 4.6, 16, 40, 1, true, 0, Math.PI), new THREE.MeshStandardMaterial({ color: 0x9fc4e8, transparent: true, opacity: 0.06, side: THREE.DoubleSide, depthWrite: false }));
film.rotation.set(0, 0, Math.PI / 2); film.scale.set(1, 1, 3.4 / 4.6); film.position.set(0, 0, -0.6); scene.add(film);

// the irrigation pipe with its heating tape (a helix that glows when on)
const pipeMat = std(0x8d969e, 0.55, 0.2);
const pipe = add(new THREE.CylinderGeometry(0.18, 0.18, 15, 24), pipeMat, 0, 0.3, 2.2); pipe.rotation.z = Math.PI / 2;
const helix = []; for (let i = 0; i <= 600; i++) { const t = i / 600, a = t * Math.PI * 2 * 38; helix.push(new THREE.Vector3(-7.5 + t * 15, 0.3 + Math.sin(a) * 0.2, 2.2 + Math.cos(a) * 0.2)); }
const tapeMat = new THREE.MeshStandardMaterial({ color: 0x5a2a12, emissive: 0xff6a1a, emissiveIntensity: 0, roughness: 0.6 });
add(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(helix), 1600, 0.022, 5), tapeMat, 0, 0, 0);
const tapeGlow = new THREE.PointLight(0xff7a2a, 0, 6, 2); tapeGlow.position.set(0, 0.6, 2.4); scene.add(tapeGlow);

// the field probe: a Pico in a grey IP65 box on a post, OLED behind the clear lid, thermocouple to the pipe
const probe = new THREE.Group(); probe.position.set(-2.4, 0, 3.4); scene.add(probe);
add(new THREE.CylinderGeometry(0.06, 0.06, 1.5, 10), std(0x5b6470, 0.5, 0.7), 0, 0.75, 0, probe);
add(new RoundedBoxGeometry(0.95, 0.7, 0.4, 3, 0.06), std(0xc9ced4, 0.45, 0.05), 0, 1.6, 0.05, probe);
add(new RoundedBoxGeometry(0.8, 0.55, 0.04, 2, 0.02), std(0x1c2a1f, 0.6, 0), 0, 1.6, 0.21, probe); // the Pico board behind
const oledTex = new THREE.CanvasTexture(oled); oledTex.magFilter = THREE.NearestFilter; oledTex.colorSpace = THREE.SRGBColorSpace;
const oledMesh = add(new THREE.PlaneGeometry(0.52, 0.26), new THREE.MeshBasicMaterial({ map: oledTex }), 0, 1.66, 0.262, probe); oledMesh.castShadow = false;
add(new THREE.BoxGeometry(0.6, 0.34, 0.01), std(0x111111, 0.3, 0), 0, 1.66, 0.256, probe);
const probeLed = add(new THREE.SphereGeometry(0.03, 10, 8), new THREE.MeshStandardMaterial({ color: 0x113311, emissive: 0x6ee7a8, emissiveIntensity: 2 }), 0.36, 1.38, 0.26, probe);
// thermocouple lead from the box down to a clamp on the pipe
const tcWire = new THREE.CatmullRomCurve3([new THREE.Vector3(-2.3, 1.25, 3.45), new THREE.Vector3(-2.2, 0.7, 3.2), new THREE.Vector3(-2.1, 0.5, 2.5), new THREE.Vector3(-2.05, 0.52, 2.38)]);
add(new THREE.TubeGeometry(tcWire, 30, 0.015, 6), std(0xd9a02b, 0.5, 0), 0, 0, 0);
add(new THREE.CylinderGeometry(0.21, 0.21, 0.12, 20), std(0x9aa3ad, 0.3, 0.9), -2.05, 0.3, 2.2).rotation.z = Math.PI / 2;

// the gateway: a control box on a post with a touch screen, antenna and status LED
const gw = new THREE.Group(); gw.position.set(4.4, 0, -0.2); gw.rotation.y = -0.35; scene.add(gw);
add(new THREE.BoxGeometry(0.16, 2.2, 0.16), std(0x55606c, 0.6, 0.5), 0, 1.1, -0.25, gw);
add(new RoundedBoxGeometry(1.6, 1.15, 0.38, 3, 0.06), std(0x2c333d, 0.5, 0.3), 0, 2.0, 0, gw);
const gwTex = new THREE.CanvasTexture(gwc); gwTex.colorSpace = THREE.SRGBColorSpace;
const gwScreen = add(new THREE.PlaneGeometry(1.2, 0.8), new THREE.MeshBasicMaterial({ map: gwTex }), 0, 2.04, 0.195, gw); gwScreen.castShadow = false;
add(new THREE.CylinderGeometry(0.02, 0.02, 0.6, 8), std(0x15181e, 0.6, 0.3), 0.65, 2.85, -0.05, gw);
const gwLed = add(new THREE.SphereGeometry(0.035, 10, 8), new THREE.MeshStandardMaterial({ color: 0x113311, emissive: 0x6ee7a8, emissiveIntensity: 2 }), -0.68, 1.54, 0.2, gw);
gw.updateMatrixWorld(); probe.updateMatrixWorld();
// serial cable along the ground from the probe to the gateway
const a = new THREE.Vector3(-2.4, 1.3, 3.3), b = gw.localToWorld(new THREE.Vector3(0, 1.45, 0));
const cablePath = new THREE.CatmullRomCurve3([a, new THREE.Vector3(-2.4, 0.04, 3.2), new THREE.Vector3(0, 0.04, 2.9), new THREE.Vector3(3.2, 0.04, 1.2), new THREE.Vector3(b.x, 0.04, b.z + 0.2), b]);
add(new THREE.TubeGeometry(cablePath, 120, 0.025, 6), std(0x1d2026, 0.7, 0.1), 0, 0, 0);

// name tags
function tag(text, sub, pos) {
  const c = document.createElement('canvas'); c.width = 360; c.height = 84; const g = c.getContext('2d');
  g.fillStyle = 'rgba(10,14,20,.86)'; roundRect(g, 2, 2, 356, 80, 18); g.fill(); g.strokeStyle = 'rgba(160,190,220,.35)'; g.stroke();
  g.fillStyle = '#e6ebf2'; g.font = `600 28px ${SANS}`; g.fillText(text, 18, 38); g.fillStyle = '#97a3b4'; g.font = `20px ${SANS}`; g.fillText(sub, 18, 66);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: t, depthTest: false })); s.scale.set(1.9, 0.44, 1); s.position.copy(pos); scene.add(s); return s;
}
tag('田间探头', 'Pico · MicroPython', new THREE.Vector3(-2.4, 2.45, 3.4));
tag('网关控制箱', '树莓派 · Debian', new THREE.Vector3(4.4, 3.35, -0.2));
tag('灌溉管 + 加热带', '要防的就是它结冰', new THREE.Vector3(3.2, 0.95, 2.8));

// snow when it freezes
const snowN = 900, snowGeo = new THREE.BufferGeometry(), snowPos = new Float32Array(snowN * 3);
for (let i = 0; i < snowN; i++) { snowPos[i * 3] = (Math.random() - 0.5) * 26; snowPos[i * 3 + 1] = Math.random() * 9; snowPos[i * 3 + 2] = (Math.random() - 0.5) * 18 + 3; }
snowGeo.setAttribute('position', new THREE.BufferAttribute(snowPos, 3));
const snow = new THREE.Points(snowGeo, new THREE.PointsMaterial({ color: 0xe8f2ff, size: 0.05, transparent: true, opacity: 0 })); scene.add(snow);

// data pulses on the serial cable: readings toward the gateway, commands back
const pulses = [];
function pulse(back, color) {
  const m = new THREE.Mesh(new THREE.SphereGeometry(0.07, 12, 10), new THREE.MeshBasicMaterial({ color }));
  scene.add(m); pulses.push({ m, back, t0: performance.now() });
}

// picking: which device the side panel shows
const ray = new THREE.Raycaster(), mouse = new THREE.Vector2();
canvas.addEventListener('click', (e) => {
  const r = canvas.getBoundingClientRect(); mouse.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
  ray.setFromCamera(mouse, camera);
  const hit = ray.intersectObjects([...probe.children, ...gw.children], false)[0];
  if (hit) { selected = gw.children.includes(hit.object) ? 'gw' : 'probe'; renderPanel(); }
});

function resize() {
  const w = canvas.clientWidth, h = canvas.clientHeight; if (!w || !h) return;
  renderer.setSize(w, h, false); camera.aspect = w / h;
  camera.fov = w / h < 1 ? 58 : 40; camera.updateProjectionMatrix();
}
new ResizeObserver(resize).observe(canvas);

// ── the scripted night ─────────────────────────────────
// one tick = one reading = 8 minutes of night (22:00 -> 06:00 in 60 ticks)
const SCEN = {
  night: { name: '正常的一夜', air: (k) => 6 - k * 0.05 },
  cold: { name: '寒潮来了', air: (k) => (k < 12 ? 6 - k * 0.15 : Math.max(-6, 4.2 - (k - 12) * 0.38)) },
  noise: { name: '线缆受干扰', air: (k) => 5 - k * 0.04, noiseAt: 18 },
  tc: { name: '热电偶松了', air: (k) => 3.5 - k * 0.08, tcAt: 20 },
};
let scen = params.get('s') || 'cold', st, hist, events, raws, selected = 'probe', timer = null;
const cs = (s) => { let x = 0; for (const c of s) x ^= c.charCodeAt(0); return x.toString(16).toUpperCase().padStart(2, '0'); };
const clock = (k) => { const m = 22 * 60 + k * 8; return `${String(Math.floor(m / 60) % 24).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`; };
function reset() {
  st = { k: 0, air: 6, pipe: 7.5, soil: 41, heat: false, seq: 0, bad: 0, online: true, tcOk: true };
  hist = []; events = []; raws = []; $('events').replaceChildren(); $('verdict').textContent = '';
}
function event(kind, icon, text, detail) {
  events.push({ t: clock(st.k), kind, icon, text, detail });
  const li = document.createElement('li'); li.className = `ev ${kind} new`;
  li.innerHTML = `<span class="t">${clock(st.k)}</span><span class="i">${icon}</span><span class="m">${text}${detail ? `<small>${detail}</small>` : ''}</span>`;
  $('events').prepend(li);
}
function raw(line) { raws.push(`${clock(st.k)}  ${line}`); if (raws.length > 200) raws.shift(); }
function tick() {
  const S = SCEN[scen];
  st.k++; st.air = S.air(st.k);
  // the pipe follows the air with a lag; the heater pushes it up
  const target = st.heat ? Math.max(st.air + 9, 6.5) : st.air + 1.2;
  st.pipe += (target - st.pipe) * 0.16;
  st.soil += (Math.random() - 0.5) * 0.3;
  st.seq++;
  const tcBroken = S.tcAt && st.k >= S.tcAt;
  const pipeRead = tcBroken ? null : Math.round(st.pipe * 4) / 4;
  hist.push(pipeRead);
  const body = `TLM,${JSON.stringify({ seq: st.seq, air_c: +st.air.toFixed(2), soil_pct: Math.round(st.soil), pipe_c: pipeRead })}`;
  raw(`probe → gateway  $${body}*${cs(body)}`); pulse(false, 0x7fdcff);
  if (st.k === 1) event('info', '●', '探头开始上报，每 8 分钟一条（演示里加速了）', `$${body.slice(0, 46)}…`);
  if (S.noiseAt && st.k === S.noiseAt) {
    raw('probe → gateway  \\x00\\xff$TLM,{"seq":   ← 线缆上的干扰'); st.bad++; pulse(false, 0xff7b7b);
    event('warn', '!', '串口上来了一行乱码（像是线缆受了干扰），网关把它丢掉，继续工作', '\\x00\\xff$TLM,{"seq":  校验和不对');
  }
  if (tcBroken && st.k === S.tcAt) {
    event('bad', '!', '热电偶断线：探头报告管温未知（MAX31855 故障位）', 'pipe_c: null');
  }
  // the gateway's rule, as it reads
  const want = pipeRead == null ? true : pipeRead < 3 ? true : pipeRead > 6 ? false : st.heat;
  if (want !== st.heat) {
    st.heat = want;
    const cmd = `CMD,HEAT,${want ? 1 : 0}`; raw(`gateway → probe  $${cmd}*${cs(cmd)}`); pulse(true, 0xffb547);
    if (pipeRead == null) event('warn', '▲', '管温未知，按安全的一边处理：网关让探头打开加热带', `$${cmd}`);
    else event(want ? 'warn' : 'ok', want ? '▲' : '▼', want ? `管温降到 ${pipeRead.toFixed(1)}°C（低于 3°C）→ 网关让探头打开加热带` : `管温回到 ${pipeRead.toFixed(1)}°C（高于 6°C）→ 加热带关闭`, `$${cmd}`);
  }
  if (st.k === 30 && S === SCEN.cold) event('info', '●', `室外 ${st.air.toFixed(1)}°C，管道在加热带下稳在 ${st.pipe.toFixed(1)}°C`);
  if (st.k >= 60) { stop(); verdict(); }
  render();
}
function verdict() {
  const min = Math.min(...hist.filter((v) => v != null));
  const ok = min > 0;
  $('verdict').innerHTML = ok ? `<span style="color:var(--green)">✓ 整夜管温最低 ${min.toFixed(1)}°C，没有结冰</span>` : `<span style="color:var(--red)">✗ 管温到过 ${min.toFixed(1)}°C，会结冰</span>`;
  event(ok ? 'ok' : 'bad', ok ? '✓' : '✗', ok ? `情景结束：06:00，管道整夜没低于 ${min.toFixed(1)}°C` : '情景结束：管道结冰');
}
function stop() { clearInterval(timer); timer = null; $('run').textContent = '▶ 运行情景'; }
function start() { reset(); render(); timer = setInterval(tick, 700); $('run').textContent = '■ 停止'; }
$('run').onclick = () => (timer ? stop() : start());
document.querySelectorAll('[data-s]').forEach((b) => { b.onclick = () => { scen = b.dataset.s; document.querySelectorAll('[data-s]').forEach((x) => x.setAttribute('aria-pressed', String(x === b))); stop(); start(); }; });

// ── panels ─────────────────────────────────────────────
function renderPanel() {
  const shown = { ...st, pipe: hist.at(-1) ?? st.pipe };
  const big = $('devScreen'), g = big.getContext('2d'); g.imageSmoothingEnabled = false;
  if (selected === 'probe') {
    $('devName').textContent = '田间探头'; $('devKind').textContent = 'Raspberry Pi Pico · MicroPython 1.29 · 屏幕 SSD1306';
    big.width = 256; big.height = 128; g.imageSmoothingEnabled = false; g.drawImage(oled, 0, 0, 256, 128);
    facts([['管温', shown.pipe == null ? '未知（热电偶故障）' : shown.pipe.toFixed(2) + ' °C'], ['气温', st.air.toFixed(1) + ' °C'], ['加热带', st.heat ? '开（GP15 继电器）' : '关'], ['已发', `${st.seq} 条 → 网关（UART0）`]]);
  } else {
    $('devName').textContent = '网关控制箱'; $('devKind').textContent = '树莓派系统 · gw.py + 本地看板';
    big.width = 480; big.height = 320; g.drawImage(gwc, 0, 0);
    facts([['串口', '/dev/ttyTB0 ← 探头'], ['已记', `${st.seq} 条 · 坏行 ${st.bad}`], ['规则', '<3°C 开 · >6°C 关 · 未知就开'], ['看板', 'http://gateway:8080（就是这块屏）']]);
  }
}
function facts(list) { $('devFacts').innerHTML = list.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join(''); }
function render() {
  const shown = { ...st, pipe: hist.at(-1) === undefined ? st.pipe : hist.at(-1) };
  drawOLED(shown); oledTex.needsUpdate = true;
  drawGateway(shown, hist); gwTex.needsUpdate = true;
  $('wxTemp').textContent = `${st.air.toFixed(1)}°`; $('wxTime').textContent = clock(st.k);
  tapeMat.emissiveIntensity = st.heat ? 2.4 : 0; tapeGlow.intensity = st.heat ? 9 : 0;
  const frost = Math.max(0, Math.min(1, (2 - (shown.pipe ?? st.air)) / 4));
  pipeMat.color.setRGB(0.55 + frost * 0.35, 0.59 + frost * 0.33, 0.62 + frost * 0.36);
  groundMat.color.setRGB(0.17 + Math.max(0, -st.air) * 0.05, 0.13 + Math.max(0, -st.air) * 0.06, 0.09 + Math.max(0, -st.air) * 0.08);
  snow.material.opacity = st.air < 1 ? Math.min(0.9, (1 - st.air) / 4) : 0;
  renderPanel(); chart();
  $('raw').textContent = raws.slice(-60).reverse().join('\n') || '（运行情景后，这里是串口上的原始行和网络报文；平时不用看）';
}
function chart() {
  const svg = $('chart'), W = svg.clientWidth || 600, H = svg.clientHeight || 140; svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
  const L = 34, R = 10, T = 8, B = 20, x = (k) => L + (k / 60) * (W - L - R), y = (v) => T + ((14 - v) / 22) * (H - T - B);
  let s = '';
  for (const v of [-6, 0, 6, 12]) s += `<line x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}" stroke="#1a2230"/><text x="${L - 6}" y="${y(v) + 4}" fill="#6c788a" font-size="10" text-anchor="end">${v}°</text>`;
  for (let k = 0; k <= 60; k += 15) s += `<text x="${x(k)}" y="${H - 4}" fill="#6c788a" font-size="10" text-anchor="${k === 0 ? 'start' : k === 60 ? 'end' : 'middle'}">${clock(k)}</text>`;
  s += `<line x1="${L}" x2="${W - R}" y1="${y(3)}" y2="${y(3)}" stroke="#7fdcff" stroke-dasharray="4 4" opacity=".5"/><text x="${W - R}" y="${y(3) - 4}" fill="#7fdcff" font-size="10" text-anchor="end" opacity=".8">3° 开加热</text>`;
  s += `<line x1="${L}" x2="${W - R}" y1="${y(0)}" y2="${y(0)}" stroke="#ff7b7b" stroke-dasharray="2 4" opacity=".5"/>`;
  // heater bands, replayed from the readings with the gateway's rule
  const evHeat = []; let cur = false; hist.forEach((v, i) => { const want = v == null ? true : v < 3 ? true : v > 6 ? false : cur; if (want !== cur) { evHeat.push([i + 1, want]); cur = want; } });
  cur = false; let from = 0; for (const [k, w] of evHeat) { if (w) from = k; else s += `<rect x="${x(from)}" y="${T}" width="${x(k) - x(from)}" height="${H - T - B}" fill="rgba(255,181,71,.1)"/>`; cur = w; }
  if (cur) s += `<rect x="${x(from)}" y="${T}" width="${x(hist.length) - x(from)}" height="${H - T - B}" fill="rgba(255,181,71,.1)"/><text x="${x(from) + 4}" y="${T + 12}" fill="#ffb547" font-size="10">加热中</text>`;
  const line = (arr, color, dash) => { let d = '', pen = false; arr.forEach((v, i) => { if (v == null) { pen = false; return; } d += `${pen ? 'L' : 'M'}${x(i + 1).toFixed(1)} ${y(v).toFixed(1)} `; pen = true; }); return `<path d="${d}" fill="none" stroke="${color}" stroke-width="2" ${dash ? 'stroke-dasharray="5 4"' : ''}/>`; };
  const airs = hist.map((_, i) => SCEN[scen].air(i + 1));
  s += line(airs, '#6c788a', true) + line(hist, '#7fdcff');
  s += `<text x="${L + 6}" y="${T + 12}" fill="#7fdcff" font-size="11">— 管温</text><text x="${L + 60}" y="${T + 12}" fill="#97a3b4" font-size="11">- - 室外</text>`;
  svg.innerHTML = s;
}
new ResizeObserver(chart).observe($('chart'));

// ── loop ───────────────────────────────────────────────
function frame(now) {
  requestAnimationFrame(frame);
  controls.update();
  const p = snow.geometry.attributes.position;
  if (snow.material.opacity > 0) { for (let i = 0; i < snowN; i++) { p.array[i * 3 + 1] -= 0.012; if (p.array[i * 3 + 1] < 0) p.array[i * 3 + 1] = 9; } p.needsUpdate = true; }
  for (let i = pulses.length - 1; i >= 0; i--) {
    const q = pulses[i], t = Math.max(0, (now - q.t0) / 650);   // rAF's timestamp can be a little older than t0
    if (t >= 1) { scene.remove(q.m); pulses.splice(i, 1); continue; }
    q.m.position.copy(cablePath.getPointAt(q.back ? 1 - t : t));
  }
  probeLed.material.emissiveIntensity = (now % 1400) < 120 ? 4 : 0.6;
  gwLed.material.emissiveIntensity = 1.2 + Math.sin(now / 500) * 0.4;
  renderer.render(scene, camera);
}
reset(); resize();
const at = +(params.get('at') ?? 0);
if (at) { document.querySelectorAll('[data-s]').forEach((x) => x.setAttribute('aria-pressed', String(x.dataset.s === scen))); for (let i = 0; i < at; i++) tick(); if (at < 60) { timer = setInterval(tick, 700); $('run').textContent = '■ 停止'; } }
else render();
if (params.get('sel') === 'gw') { selected = 'gw'; renderPanel(); }
requestAnimationFrame(frame);
