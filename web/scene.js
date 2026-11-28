// Tabboard 3D bench, for any project: the nodes stand on an arc in front of the virtual switch, the router to the
// internet sits beside it, and each node's virtual parts are mounted on its board. State in, picture out: the
// page calls set() with what is true and packet() for frames the switch really forwarded. Original designs.
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';

const C = { cyan: 0x4de1ff, green: 0x6ee7a8, amber: 0xffb547, red: 0xff6b6b, violet: 0xb59bff, ink: 0x07090d };
const KIND = { arp: C.violet, icmp: C.cyan, mqtt: C.amber, tcp: 0x9fb4ff, http: 0x7fe9ff, serial: 0xffd27a, noise: C.red };
const SANS = 'Inter, "Noto Sans SC", "Microsoft YaHei", system-ui, sans-serif';
const MONO = '"JetBrains Mono", ui-monospace, Consolas, monospace';
const PCB = ['#0d3b3d', '#15294d', '#2b1d47', '#3b2a12', '#123a24', '#3a1626'];
const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

function canvasTex(w, h, draw, scale = 3) {
  const c = document.createElement('canvas'); c.width = w * scale; c.height = h * scale;
  const g = c.getContext('2d'); g.scale(scale, scale);
  const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 8;
  const redraw = (...a) => { g.clearRect(0, 0, w, h); draw(g, w, h, ...a); tex.needsUpdate = true; };
  redraw();
  return { tex, redraw };
}
const rr = (g, x, y, w, h, r) => { g.beginPath(); g.roundRect(x, y, w, h, r); };
const std = (color, rough = 0.55, metal = 0.2, extra = {}) => new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: metal, ...extra });
function mesh(geo, mat, x = 0, y = 0, z = 0, parent) { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.castShadow = true; m.receiveShadow = true; parent?.add(m); return m; }
function sprite(tex, w, h, opts = {}) {
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false, depthWrite: false, ...opts }));
  s.scale.set(w, h, 1); s.renderOrder = 10; return s;
}

export function createScene(canvas, { nodes = [], parts = [], onPick, insetBottom = 0, preserve = false } = {}) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, preserveDrawingBuffer: preserve });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.38;
  const scene = new THREE.Scene(); scene.fog = new THREE.Fog(C.ink, 26, 60);
  const camera = new THREE.PerspectiveCamera(34, 1, 0.1, 140);
  const glow = canvasTex(64, 64, (g) => { const r = g.createRadialGradient(32, 32, 0, 32, 32, 32); r.addColorStop(0, 'rgba(255,255,255,1)'); r.addColorStop(0.25, 'rgba(255,255,255,0.55)'); r.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = r; g.fillRect(0, 0, 64, 64); }, 2).tex;

  scene.add(new THREE.HemisphereLight(0xcfe0ff, 0x1a2232, 1.7));
  const sun = new THREE.DirectionalLight(0xffffff, 2.1); sun.position.set(6, 14, 8); sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, { left: -16, right: 16, top: 16, bottom: -16 }); sun.shadow.radius = 5; sun.shadow.bias = -0.0004; scene.add(sun);
  const fill = new THREE.DirectionalLight(0x9fc8ff, 0.7); fill.position.set(-6, 5, 9); scene.add(fill);
  for (const [c, x] of [[C.cyan, -10], [0x8f6bff, 10]]) { const l = new THREE.PointLight(c, 30, 22); l.position.set(x, 3, -6); scene.add(l); }

  // layout: nodes on an arc in front of the switch; wider arcs for more nodes
  const n = Math.max(1, nodes.length), R = 6.2 + Math.max(0, n - 2) * 0.9, span = Math.min(Math.PI * 0.95, 0.75 + (n - 1) * 0.5);
  const at = (i) => { const a = n === 1 ? 0 : -span / 2 + (span * i) / (n - 1); return new THREE.Vector3(Math.sin(a) * R, 0, Math.cos(a) * R * 0.62 + 0.6); };
  const radius = R + 4;

  const floorTex = canvasTex(512, 512, (g, w, h) => {
    g.fillStyle = '#0b0f16'; g.fillRect(0, 0, w, h); g.strokeStyle = 'rgba(120,160,210,0.16)'; g.lineWidth = 1;
    for (let i = 0; i <= w; i += 32) { g.beginPath(); g.moveTo(i, 0); g.lineTo(i, h); g.stroke(); g.beginPath(); g.moveTo(0, i); g.lineTo(w, i); g.stroke(); }
    const f = g.createRadialGradient(w / 2, h / 2, w * 0.12, w / 2, h / 2, w / 2); f.addColorStop(0, 'rgba(7,9,13,0)'); f.addColorStop(1, 'rgba(7,9,13,1)'); g.fillStyle = f; g.fillRect(0, 0, w, h);
  }, 2).tex;
  const floor = new THREE.Mesh(new THREE.CircleGeometry(radius + 4, 96), new THREE.MeshStandardMaterial({ map: floorTex, roughness: 0.9, metalness: 0.1, transparent: true }));
  floor.rotation.x = -Math.PI / 2; floor.position.y = -0.14; floor.receiveShadow = true; scene.add(floor);

  const pickables = [];
  const tag = (obj, id) => { obj.traverse((o) => { o.userData.pick = id; }); pickables.push(obj); };

  function pcbTexture(base, seed) {
    return canvasTex(340, 240, (g, w, h) => {
      g.fillStyle = base; g.fillRect(0, 0, w, h); let s = seed; const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;
      g.strokeStyle = 'rgba(150,230,215,0.17)'; g.lineWidth = 1.2;
      for (let i = 0; i < 70; i++) { let x = rnd() * w, y = rnd() * h; g.beginPath(); g.moveTo(x, y); for (let k = 0; k < 3; k++) { if (rnd() > 0.5) x += (rnd() - 0.5) * 110; else y += (rnd() - 0.5) * 90; g.lineTo(x, y); } g.stroke(); g.fillStyle = 'rgba(230,200,120,0.45)'; g.beginPath(); g.arc(x, y, 1.8, 0, 7); g.fill(); }
    }, 3).tex;
  }
  function nameplate() {
    let data = { title: '', sub: '', chip: '', color: '#7d8590' };
    const t = canvasTex(300, 76, (g) => {
      rr(g, 1, 1, 298, 74, 16); g.fillStyle = 'rgba(14,18,26,0.92)'; g.fill(); g.strokeStyle = 'rgba(148,163,184,0.28)'; g.stroke();
      g.fillStyle = '#eef2f7'; g.font = `600 22px ${SANS}`; g.textBaseline = 'middle'; g.fillText(data.title, 18, 27, 170);
      g.fillStyle = '#9aa6b5'; g.font = `400 14px ${MONO}`; g.fillText(data.sub, 18, 55, 264);
      g.font = `600 13px ${SANS}`; const cw = g.measureText(data.chip).width + 30;
      rr(g, 282 - cw, 15, cw, 25, 12.5); g.fillStyle = data.color + '24'; g.fill(); g.fillStyle = data.color; g.beginPath(); g.arc(282 - cw + 13, 27.5, 4, 0, 7); g.fill(); g.fillText(data.chip, 282 - cw + 22, 28);
    });
    const s = sprite(t.tex, 3.0, 0.76);
    s.userData.update = (d) => { if (JSON.stringify(d) !== JSON.stringify(data)) { data = d; t.redraw(); } };
    return s;
  }
  function valueTag(text, accent) {
    let v = text;
    const t = canvasTex(180, 50, (c) => { rr(c, 1, 1, 178, 48, 12); c.fillStyle = 'rgba(14,18,26,0.9)'; c.fill(); c.strokeStyle = accent + '88'; c.stroke(); c.fillStyle = accent; c.font = `700 18px ${MONO}`; c.fillText(v.split('\n')[0], 12, 22, 156); c.fillStyle = '#8a93a2'; c.font = `500 11px ${SANS}`; c.fillText(v.split('\n')[1] ?? '', 12, 40, 156); });
    const s = sprite(t.tex, 1.7, 0.47); s.userData.set = (x) => { if (x !== v) { v = x; t.redraw(); } }; return s;
  }

  const led = (g, px, py, pz, color) => {
    const m = mesh(new THREE.SphereGeometry(0.065, 16, 12), new THREE.MeshStandardMaterial({ color: 0x2a2f36, emissive: color, emissiveIntensity: 0 }), px, py, pz, g);
    const halo = sprite(glow, 0.55, 0.55, { color, blending: THREE.AdditiveBlending, opacity: 0, depthTest: true }); halo.position.set(px, py + 0.03, pz); g.add(halo);
    return (v) => { m.material.emissiveIntensity = v * 3.2; halo.material.opacity = v * 0.85; };
  };
  const selectRing = (g, r) => {
    const ring = new THREE.Mesh(new THREE.RingGeometry(r, r + 0.06, 96, 1, 0, 0.001), new THREE.MeshBasicMaterial({ color: C.amber, transparent: true, side: THREE.DoubleSide }));
    ring.rotation.x = -Math.PI / 2; ring.position.y = -0.11; g.add(ring);
    const pad = new THREE.Mesh(new THREE.RingGeometry(r, r + 0.015, 96), new THREE.MeshBasicMaterial({ color: 0x2b3a52, transparent: true, opacity: 0.9 })); pad.rotation.x = -Math.PI / 2; pad.position.y = -0.12; g.add(pad);
    return { ring, pad };
  };
  // A Raspberry Pi Pico on a breadboard: the microcontroller sits at the back, its parts on the breadboard in front.
  // No network jack: its UART goes by a serial cable to another board (node.uart).
  function picoBoard(node, g) {
    const bb = mesh(new RoundedBoxGeometry(3.6, 0.22, 3.0, 3, 0.06), std(0xe9e4d8, 0.75, 0.0), 0, 0.02, 0.15, g);
    bb.receiveShadow = true;
    const holes = canvasTex(360, 300, (c) => {
      c.fillStyle = '#e9e4d8'; c.fillRect(0, 0, 360, 300);
      c.fillStyle = '#b9b2a2'; for (let x = 14; x < 350; x += 13) for (const y0 of [18, 168]) for (let k = 0; k < 9; k++) c.fillRect(x, y0 + k * 13, 5, 5);
      c.fillStyle = '#d9534f'; c.fillRect(8, 6, 344, 2); c.fillStyle = '#3b6fd8'; c.fillRect(8, 292, 344, 2);
    }, 2);
    const top = mesh(new THREE.PlaneGeometry(3.5, 2.9), std(0xffffff, 0.8, 0.0, { map: holes.tex }), 0, 0.135, 0.15, g); top.rotation.x = -Math.PI / 2; top.castShadow = false;
    const green = 0x1f8a46;
    mesh(new RoundedBoxGeometry(2.7, 0.1, 1.05, 2, 0.04), std(green, 0.5, 0.3), 0, 0.2, -0.75, g);
    const pinGeo = new THREE.BoxGeometry(0.06, 0.06, 0.08), pinMat = std(0xe3bf63, 0.25, 0.95);
    for (let k = 0; k < 20; k++) for (const dz of [-0.5, 0.5]) mesh(pinGeo, pinMat, -1.24 + k * 0.13, 0.25, -0.75 + dz, g);
    mesh(new RoundedBoxGeometry(0.5, 0.07, 0.5, 2, 0.02), std(0x1b1f26, 0.35, 0.6), 0.15, 0.28, -0.75, g);
    const lbl = canvasTex(120, 120, (c) => { c.fillStyle = '#c8d2de'; c.textAlign = 'center'; c.font = `700 24px ${MONO}`; c.fillText('RP2040', 60, 62); c.fillStyle = '#7f8b9b'; c.font = `500 14px ${SANS}`; c.fillText('MicroPython', 60, 86); });
    const l = mesh(new THREE.PlaneGeometry(0.46, 0.46), new THREE.MeshBasicMaterial({ map: lbl.tex, transparent: true }), 0.15, 0.317, -0.75, g); l.rotation.x = -Math.PI / 2; l.castShadow = false;
    mesh(new RoundedBoxGeometry(0.32, 0.18, 0.4, 2, 0.03), std(0xbac2cd, 0.28, 0.92), -1.3, 0.3, -0.75, g);   // micro-USB
    mesh(new THREE.BoxGeometry(0.3, 0.06, 0.3), std(0x2b2f36, 0.5, 0.2), -0.6, 0.27, -0.75, g);              // BOOTSEL
    const { ring, pad } = selectRing(g, 2.3);
    const plate = nameplate(); plate.position.set(0, 2.25, -0.3); g.add(plate);
    tag(g, node.id);
    // the serial cable lands on the Pico's GP0/GP1 pins
    const jack = g.localToWorld(new THREE.Vector3(-1.24, 0.3, -1.25));
    return { node, group: g, power: led(g, 0.95, 0.28, -0.95, C.green), act: led(g, -0.95, 0.28, -0.95, C.cyan), ring, pad, plate, actUntil: 0, jack, ringArc: -1, partSlots: 0, pico: true };
  }

  const boards = {};
  nodes.forEach((node, i) => {
    const pos = at(i), g = new THREE.Group(); g.position.copy(pos);
    g.rotation.y = Math.atan2(pos.x, pos.z + 1.6);   // face away from the switch, the back (with the jack) toward it
    scene.add(g); g.updateMatrixWorld();
    const color = PCB[i % PCB.length];
    if (node.kind === 'pico') { boards[node.id] = picoBoard(node, g); return; }
    for (const px of [-1.5, 1.5]) for (const pz of [-1.02, 1.02]) mesh(new THREE.CylinderGeometry(0.09, 0.11, 0.26, 16), std(0xc9a24a, 0.35, 0.85), px, 0.0, pz, g);
    mesh(new RoundedBoxGeometry(3.4, 0.16, 2.4, 3, 0.07), std(new THREE.Color(color), 0.55, 0.35), 0, 0.2, 0, g);
    const top = mesh(new THREE.PlaneGeometry(3.3, 2.3), std(0xffffff, 0.6, 0.25, { map: pcbTexture(color, 7 + i * 13) }), 0, 0.2815, 0, g); top.rotation.x = -Math.PI / 2; top.castShadow = false;
    mesh(new RoundedBoxGeometry(0.92, 0.14, 0.92, 2, 0.03), std(0x2a303a, 0.32, 0.8), -0.3, 0.36, -0.1, g);
    const lbl = canvasTex(120, 120, (c) => { c.fillStyle = '#c8d2de'; c.textAlign = 'center'; c.font = `700 22px ${MONO}`; c.fillText('ARM64', 60, 56); c.fillStyle = '#7f8b9b'; c.font = `500 15px ${SANS}`; c.fillText('虚拟节点', 60, 82); });
    const l = mesh(new THREE.PlaneGeometry(0.84, 0.84), new THREE.MeshBasicMaterial({ map: lbl.tex, transparent: true }), -0.3, 0.434, -0.1, g); l.rotation.x = -Math.PI / 2; l.castShadow = false;
    mesh(new THREE.BoxGeometry(2.3, 0.1, 0.26), std(0x101216, 0.7, 0.2), -0.2, 0.34, -0.94, g);
    const pinGeo = new THREE.BoxGeometry(0.035, 0.24, 0.035), pinMat = std(0xe3bf63, 0.25, 0.95);
    for (let k = 0; k < 20; k++) for (const dz of [-0.062, 0.062]) mesh(pinGeo, pinMat, -1.26 + k * 0.112, 0.46, -0.94 + dz, g);
    // network jack at the back, toward the switch
    mesh(new RoundedBoxGeometry(0.62, 0.46, 0.66, 2, 0.04), std(0xbac2cd, 0.28, 0.92), 1.25, 0.51, -1.05, g);
    const led = (px, color) => {
      const m = mesh(new THREE.SphereGeometry(0.065, 16, 12), new THREE.MeshStandardMaterial({ color: 0x2a2f36, emissive: color, emissiveIntensity: 0 }), px, 0.33, 1.05, g);
      const halo = sprite(glow, 0.55, 0.55, { color, blending: THREE.AdditiveBlending, opacity: 0, depthTest: true }); halo.position.set(px, 0.36, 1.05); g.add(halo);
      return (v) => { m.material.emissiveIntensity = v * 3.2; halo.material.opacity = v * 0.85; };
    };
    const ring = new THREE.Mesh(new THREE.RingGeometry(2.34, 2.4, 96, 1, 0, 0.001), new THREE.MeshBasicMaterial({ color: C.amber, transparent: true, side: THREE.DoubleSide }));
    ring.rotation.x = -Math.PI / 2; ring.position.y = -0.11; g.add(ring);
    const pad = new THREE.Mesh(new THREE.RingGeometry(2.34, 2.355, 96), new THREE.MeshBasicMaterial({ color: 0x2b3a52, transparent: true, opacity: 0.9 })); pad.rotation.x = -Math.PI / 2; pad.position.y = -0.12; g.add(pad);
    const plate = nameplate(); plate.position.set(0, 2.25, -0.3); g.add(plate);
    tag(g, node.id);
    const jack = g.localToWorld(new THREE.Vector3(1.25, 0.5, -1.4));
    boards[node.id] = { node, group: g, power: led(-1.3, C.green), act: led(-1.05, C.cyan), ring, pad, plate, actUntil: 0, jack, ringArc: -1, partSlots: 0 };
  });

  // parts on their boards
  const partViews = {};
  for (const p of parts) {
    const b = boards[p.node]; if (!b) continue;
    const k = b.partSlots++, x = 1.05 - k * 0.95, g = b.group;
    if (['tmp102', 'ads1115', 'analog', 'max31855'].includes(p.type)) {
      const temp = p.type === 'tmp102' || p.type === 'max31855';
      const accent = p.type === 'max31855' ? '#ff9c7a' : temp ? '#ffce7a' : '#7fe9ff';
      mesh(new RoundedBoxGeometry(0.62, 0.1, 0.42, 2, 0.03), std(p.type === 'max31855' ? 0x8a2a2a : temp ? 0x1d4a7a : 0x5a2a6a, 0.5, 0.3), x, 0.33, 0.55, g);
      mesh(new THREE.BoxGeometry(0.18, 0.06, 0.18), std(0x14171d, 0.4, 0.5), x, 0.4, 0.55, g);
      const probe = new THREE.Group(); probe.position.set(x, 0.18, 1.85); g.add(probe);
      mesh(new THREE.CylinderGeometry(p.type === 'max31855' ? 0.05 : 0.09, 0.09, 0.6, 20), std(temp ? 0xd6dde6 : 0x2d3440, 0.22, temp ? 0.95 : 0.3), 0, 0, 0, probe).rotation.x = Math.PI / 2;
      const wire = new THREE.CatmullRomCurve3([new THREE.Vector3(x, 0.34, 0.78), new THREE.Vector3(x, 0.5, 1.25), new THREE.Vector3(x, 0.2, 1.55)]);
      mesh(new THREE.TubeGeometry(wire, 20, 0.025, 8), std(p.type === 'max31855' ? 0xb8862b : 0x1c2028, 0.6, 0.3), 0, 0, 0, g);
      const tagS = valueTag('--', accent); tagS.position.set(x, 1.05, 1.85); g.add(tagS);
      const fmt = (v) => v == null ? (p.type === 'max31855' ? '断线' : '--') : temp ? (+v).toFixed(1) + ' °C' : p.type === 'analog' && p.dry == null ? (+v).toFixed(2) + ' V' : Math.round(+v) + ' %';
      partViews[p.id] = { set: (v) => tagS.userData.set(`${fmt(v)}\n${p.label ?? p.id}`) };
      tag(probe, p.node);
    } else if (p.type === 'relay' || p.type === 'led') {
      mesh(new RoundedBoxGeometry(0.62, 0.36, 0.5, 2, 0.04), std(p.type === 'relay' ? 0x1f4fb3 : 0x2b2f36, 0.4, 0.3), x, 0.46, 0.55, g);
      const lamp = mesh(new THREE.SphereGeometry(0.09, 16, 12), new THREE.MeshStandardMaterial({ color: 0x2a2f36, emissive: C.amber, emissiveIntensity: 0 }), x, 0.7, 0.72, g);
      const halo = sprite(glow, 1.0, 1.0, { color: C.amber, blending: THREE.AdditiveBlending, opacity: 0, depthTest: true }); halo.position.set(x, 0.75, 0.72); g.add(halo);
      const tagS = valueTag('关', '#ffb547'); tagS.position.set(x, 1.3, 0.9); g.add(tagS);
      partViews[p.id] = { set: (v) => { lamp.material.emissiveIntensity = v ? 3.4 : 0; halo.material.opacity = v ? 0.9 : 0; tagS.userData.set(`${v ? '开' : '关'}\n${p.label ?? p.id}`); } };
    } else if (p.type === 'button' || p.type === 'switch') {
      mesh(new RoundedBoxGeometry(0.5, 0.12, 0.5, 2, 0.04), std(0x20252e, 0.5, 0.3), x, 0.34, 0.6, g);
      const cap = mesh(new THREE.CylinderGeometry(0.15, 0.15, 0.12, 20), std(0xd94c4c, 0.4, 0.2), x, 0.46, 0.6, g);
      partViews[p.id] = { set: (v) => { cap.position.y = v ? 0.41 : 0.46; } };
    }
    partViews[p.id]?.set(p.value);
  }

  // the switch and the router
  const swW = Math.max(2.9, n * 0.7 + 1.2);
  const sw = new THREE.Group(); sw.position.set(0, 0, -1.6); scene.add(sw);
  mesh(new RoundedBoxGeometry(swW, 0.62, 1.5, 4, 0.14), std(0x46536b, 0.42, 0.55, { emissive: 0x111a2a }), 0, 0.24, 0, sw);
  const strip = mesh(new THREE.BoxGeometry(swW - 0.4, 0.035, 0.03), new THREE.MeshStandardMaterial({ color: 0x0a0d12, emissive: C.cyan, emissiveIntensity: 1.4 }), 0, 0.2, 0.76, sw);
  const swTop = canvasTex(250, 62, (c) => { rr(c, 1, 1, 248, 60, 15); c.fillStyle = 'rgba(14,18,26,0.92)'; c.fill(); c.strokeStyle = 'rgba(125,220,255,0.38)'; c.stroke(); c.textAlign = 'center'; c.fillStyle = '#eef2f7'; c.font = `600 20px ${SANS}`; c.fillText('虚拟交换机', 125, 27); c.fillStyle = '#9fc4dc'; c.font = `500 12px ${MONO}`; c.fillText('10.9.0.0/24', 125, 48); });
  { const s = sprite(swTop.tex, 2.5, 0.62); s.position.set(0, 1.55, 0); sw.add(s); }
  tag(sw, 'switch');
  const router = new THREE.Group(); router.position.set(swW / 2 + 2.4, 0, -3.4); scene.add(router);
  mesh(new RoundedBoxGeometry(1.5, 0.42, 1.0, 3, 0.1), std(0x2a3a52, 0.4, 0.5), 0, 0.14, 0, router);
  for (const dx of [-0.45, 0.45]) mesh(new THREE.CylinderGeometry(0.04, 0.04, 0.9, 10), std(0x15181e, 0.6, 0.3), dx, 0.75, -0.35, router);
  const routerLed = mesh(new THREE.SphereGeometry(0.06, 12, 10), new THREE.MeshStandardMaterial({ color: 0x20262e, emissive: C.cyan, emissiveIntensity: 0 }), 0.5, 0.36, 0.5, router);
  const rTag = canvasTex(250, 62, (c) => { rr(c, 1, 1, 248, 60, 15); c.fillStyle = 'rgba(14,18,26,0.92)'; c.fill(); c.strokeStyle = 'rgba(181,155,255,0.4)'; c.stroke(); c.textAlign = 'center'; c.fillStyle = '#eef2f7'; c.font = `600 20px ${SANS}`; c.fillText('路由器 · 互联网', 125, 27); c.fillStyle = '#b9a8e8'; c.font = `500 12px ${MONO}`; c.fillText('10.9.0.254', 125, 48); });
  { const s = sprite(rTag.tex, 2.3, 0.57); s.position.set(0, 1.45, 0); router.add(s); }
  tag(router, 'router');

  // cables: switch port -> board jack (or the router)
  const portX = (i) => (n === 1 ? 0 : -((n - 1) * 0.6) / 2 + i * 0.6);
  const swPort = {};
  // a Pico's "cable" is its serial line, from the peer board's GPIO header (UART pins) to the Pico
  const serialOf = (id) => { const nd = nodes.find((x) => x.id === id); return nd?.kind === 'pico' && boards[nd.uart] ? nd.uart : null; };
  nodes.forEach((node, i) => {
    const peer = serialOf(node.id);
    swPort[node.id] = peer ? (boards[peer].pico ? boards[peer].jack.clone() : boards[peer].group.localToWorld(new THREE.Vector3(-0.98, 0.55, -0.94))) : new THREE.Vector3(portX(i), 0.25, -1.6 + 0.76);
  });
  swPort.router = new THREE.Vector3(swW / 2, 0.25, -1.6);
  const ends = { ...Object.fromEntries(nodes.map((nd) => [nd.id, boards[nd.id].jack])), router: new THREE.Vector3(router.position.x - 0.75, 0.22, router.position.z) };
  const cables = {};
  for (const id of Object.keys(ends)) {
    const plug = new THREE.Group(); scene.add(plug);
    mesh(new RoundedBoxGeometry(0.36, 0.2, 0.26, 2, 0.03), std(0xdfe8f2, 0.18, 0.1, { transparent: true, opacity: 0.85 }), 0, 0, 0, plug);
    const serial = !!serialOf(id), col = serial ? 0xd99a2b : 0x2f6f9f;
    const mat = std(col, 0.5, 0.25, { emissive: col, emissiveIntensity: 0.22 });
    const m = new THREE.Mesh(new THREE.BufferGeometry(), mat); m.castShadow = true; scene.add(m);
    tag(m, 'cable:' + id); tag(plug, 'cable:' + id);
    if (serial) plug.visible = false;
    cables[id] = { mesh: m, plug, mat, t: 0, goal: 0, built: -1, curve: null, serial };
  }
  function buildCable(id) {
    const c = cables[id], a = swPort[id], jack = ends[id], k = ease(c.t);
    if (c.serial) {
      const mid = a.clone().lerp(jack, 0.5).setY(Math.max(a.y, jack.y) + 0.9);
      c.curve = new THREE.CatmullRomCurve3([a.clone(), a.clone().setY(a.y + 0.4), mid, jack.clone().setY(jack.y + 0.4), jack.clone()], false, 'centripetal');
      c.mesh.geometry.dispose(); c.mesh.geometry = new THREE.TubeGeometry(c.curve, 72, 0.035, 8);
      c.built = c.t;
      return;
    }
    const dir = new THREE.Vector3(jack.x - a.x, 0, jack.z - a.z).normalize();
    const end = jack.clone().add(dir.clone().multiplyScalar(-0.9 * k)).add(new THREE.Vector3(0, 0.7 * k, 0));
    const startOut = id === 'router' ? new THREE.Vector3(0.4, -0.05, 0) : new THREE.Vector3(0, -0.08, 0.4);
    const mid = a.clone().lerp(end, 0.5).setY(-0.04);
    c.curve = new THREE.CatmullRomCurve3([a.clone(), a.clone().add(startOut), mid, end.clone().add(dir.clone().multiplyScalar(-0.45)).setY(end.y - 0.05), end], false, 'centripetal');
    c.mesh.geometry.dispose(); c.mesh.geometry = new THREE.TubeGeometry(c.curve, 72, 0.06, 10);
    c.plug.position.copy(end); c.plug.quaternion.setFromUnitVectors(new THREE.Vector3(1, 0, 0), c.curve.getTangent(1));
    c.built = c.t;
  }
  for (const id of Object.keys(cables)) buildCable(id);

  // packets
  const packets = [], dot = new THREE.SphereGeometry(0.11, 16, 12);
  function labelSprite(text, color) {
    const hex = '#' + color.toString(16).padStart(6, '0');
    const t = canvasTex(180, 34, (c) => { rr(c, 1, 1, 178, 32, 16); c.fillStyle = 'rgba(10,13,19,0.92)'; c.fill(); c.strokeStyle = hex + 'aa'; c.stroke(); c.fillStyle = hex; c.textAlign = 'center'; c.font = `600 14px ${MONO}`; c.fillText(text, 90, 22, 166); });
    return sprite(t.tex, 1.7, 0.32);
  }
  const at01 = (curve, k) => curve.getPointAt(Math.min(1, Math.max(0, k)));
  function pathPoint(p, t) {
    const u = Math.min(1, Math.max(0, t)), split = 0.45;
    if (cables[p.from]?.serial && serialOf(p.from) === p.to) return at01(cables[p.from].curve, 1 - u);  // Pico -> its peer
    if (cables[p.to]?.serial && serialOf(p.to) === p.from) return at01(cables[p.to].curve, u);          // peer -> Pico
    if (u < split) return at01(cables[p.from].curve, 1 - u / split);
    if (u < 1 - split) return swPort[p.from].clone().lerp(swPort[p.to], (u - split) / (1 - 2 * split)).setY(0.78);
    return at01(cables[p.to].curve, (u - (1 - split)) / split);
  }
  function packet({ from, to, kind = 'tcp', label, duration = 1.2 }) {
    if (!cables[from] || !cables[to] || from === to) return Promise.resolve(false);
    const color = KIND[kind] ?? KIND.tcp, group = new THREE.Group(); scene.add(group);
    const trail = []; for (let i = 0; i < 8; i++) { const s = sprite(glow, 0.6 - i * 0.055, 0.6 - i * 0.055, { color, blending: THREE.AdditiveBlending, opacity: 0.95 - i * 0.11 }); group.add(s); trail.push(s); }
    const core = new THREE.Mesh(dot, new THREE.MeshBasicMaterial({ color: 0xffffff })); group.add(core);
    const tagSprite = label ? labelSprite(label, color) : null; if (tagSprite) group.add(tagSprite);
    return new Promise((done) => packets.push({ from, to, group, trail, core, tagSprite, start: performance.now(), duration: duration * 1000, done, started: false }));
  }

  // camera
  const controls = new OrbitControls(camera, canvas);
  Object.assign(controls, { enableDamping: true, dampingFactor: 0.08, enablePan: false, minDistance: 6, maxDistance: 80, minPolarAngle: 0.3, maxPolarAngle: 1.32 });
  let view = 'overview', gliding = true, size = { w: 1, h: 1 };
  const goal = () => {
    const free = insetBottom && size.h > insetBottom + 120 ? size.h - insetBottom : size.h, aspect = size.w / free;
    if (view !== 'overview' && boards[view]) {
      const p = boards[view].group.position, target = new THREE.Vector3(p.x, 0.5, p.z);
      const away = new THREE.Vector3(p.x, 0, p.z + 1.6).normalize();
      return { target, pos: target.clone().add(away.multiplyScalar(6 * Math.max(1, 1.3 / aspect))).add(new THREE.Vector3(0, 5.5, 0)) };
    }
    // fit the whole arc (boards, switch, router) into the frame, whatever the canvas shape
    const halfW = Math.max(R * Math.sin(span / 2) + 2.6, swW / 2 + 4.2), depth = R * 0.62 + 3.5;
    const vfov = (camera.fov * Math.PI) / 180, hfov = 2 * Math.atan(Math.tan(vfov / 2) * aspect);
    const dist = Math.max(halfW / Math.tan(hfov / 2), depth / Math.tan(vfov / 2)) * 1.12;
    const target = new THREE.Vector3(0, 0.2, R * 0.2);
    return { target, pos: target.clone().add(new THREE.Vector3(0, 0.6, 0.8).normalize().multiplyScalar(dist)) };
  };
  controls.addEventListener('start', () => { gliding = false; });
  { const g = goal(); camera.position.copy(g.pos); controls.target.copy(g.target); }
  function resize() {
    const w = canvas.clientWidth || canvas.parentElement.clientWidth, h = canvas.clientHeight || canvas.parentElement.clientHeight;
    if (!w || !h) return;
    size = { w, h }; renderer.setSize(w, h, false); camera.aspect = w / h;
    if (insetBottom && h > insetBottom + 120) camera.setViewOffset(w, h, 0, insetBottom / 2, w, h); else camera.clearViewOffset();
    camera.updateProjectionMatrix(); gliding = true;
  }
  const ro = new ResizeObserver(resize); ro.observe(canvas); resize();
  const ray = new THREE.Raycaster(), mouse = new THREE.Vector2(); let down = null;
  const hit = (e) => { const r = canvas.getBoundingClientRect(); mouse.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1); ray.setFromCamera(mouse, camera); return ray.intersectObjects(pickables, true)[0]?.object.userData.pick ?? null; };
  const onDown = (e) => { down = [e.clientX, e.clientY]; };
  const onUp = (e) => { if (down && Math.hypot(e.clientX - down[0], e.clientY - down[1]) < 6) { const id = hit(e); if (id) onPick?.(id); } down = null; };
  const onMove = (e) => { canvas.style.cursor = down ? 'grabbing' : hit(e) ? 'pointer' : 'grab'; };
  canvas.addEventListener('pointerdown', onDown); canvas.addEventListener('pointerup', onUp); canvas.addEventListener('pointermove', onMove);

  let state = { nodes: {}, cable: {}, selected: null };
  function set(next) {
    if (next.view && next.view !== view) { view = next.view; gliding = true; }
    state = { ...state, ...next };
    for (const node of nodes) {
      const b = boards[node.id], s = state.nodes[node.id] ?? { power: 'off', progress: 0 }, cut = state.cable[node.id] === false;
      const chip = cut ? ['网线已拔', '#ff6b6b'] : s.power === 'ready' ? (s.app ? ['运行中', '#6ee7a8'] : ['已就绪', '#6ee7a8']) : s.power === 'boot' ? [`开机 ${Math.round((s.progress ?? 0) * 100)}%`, '#ffb547'] : ['未上电', '#8b95a4'];
      b.plate.userData.update({ title: node.id, sub: `${node.role ?? ''} · ${node.ip ?? (node.kind === 'pico' ? '串口 → ' + node.uart : '')}`, chip: chip[0], color: chip[1] });
      const arc = s.power === 'off' ? 0 : s.power === 'ready' ? 1 : s.progress ?? 0;
      if (Math.abs(arc - b.ringArc) > 0.004) { b.ringArc = arc; b.ring.geometry.dispose(); b.ring.geometry = new THREE.RingGeometry(2.34, 2.41, 96, 1, Math.PI / 2, Math.max(0.0001, arc * Math.PI * 2)); }
      b.ring.visible = arc > 0.001; b.ring.material.color.set(cut ? C.red : s.power === 'ready' ? C.green : C.amber);
      b.pad.material.color.set(state.selected === node.id ? 0x9fd8ff : 0x2b3a52);
    }
    for (const id of Object.keys(cables)) {
      if (cables[id].serial) continue;
      const up = state.cable[id] !== false; cables[id].goal = up ? 0 : 1;
      const col = up ? 0x2f6f9f : 0x8d3b3b; cables[id].mat.color.set(col); cables[id].mat.emissive.set(col);
    }
    for (const [id, v] of Object.entries(next.parts ?? {})) partViews[id]?.set(v);
  }
  set({});
  document.fonts?.ready.then(() => { swTop.redraw(); rTag.redraw(); for (const b of Object.values(boards)) b.plate.userData.update({ title: '', sub: '', chip: '', color: '#000000' }); set({}); });

  let raf = 0, last = performance.now();
  const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  function frame(now) {
    raf = requestAnimationFrame(frame);
    const dt = Math.min(0.05, (now - last) / 1000); last = now;
    for (const [id, c] of Object.entries(cables)) { if (c.t !== c.goal) c.t = c.goal > c.t ? Math.min(c.goal, c.t + dt * 1.6) : Math.max(c.goal, c.t - dt * 1.6); if (c.built !== c.t) buildCable(id); }
    for (const node of nodes) {
      const b = boards[node.id], s = state.nodes[node.id] ?? {};
      b.power(s.power && s.power !== 'off' ? (s.power === 'boot' ? 0.55 + 0.45 * Math.sin(now / 130) : 1) : 0);
      b.act(now < b.actUntil ? 1 : s.power === 'boot' && Math.sin(now / 47) + Math.sin(now / 113) > 0.9 ? 0.8 : 0);
    }
    routerLed.material.emissiveIntensity = packets.some((p) => p.from === 'router' || p.to === 'router') ? 3 : 0.6;
    strip.material.emissiveIntensity = 1.1 + (packets.length ? 1.3 : 0.25 * Math.sin(now / 900));
    for (let i = packets.length - 1; i >= 0; i--) {
      const p = packets[i], u = Math.min(1, Math.max(0, (now - p.start) / p.duration));
      if (!p.started) { p.started = true; if (boards[p.from]) boards[p.from].actUntil = now + 260; }
      const head = pathPoint(p, u); p.core.position.copy(head).y += 0.06;
      p.trail.forEach((s, k) => { s.position.copy(pathPoint(p, u - k * 0.016)).y += 0.06; });
      if (p.tagSprite) p.tagSprite.position.copy(head).add(new THREE.Vector3(0, 0.6, 0));
      if (u >= 1) { if (boards[p.to]) boards[p.to].actUntil = now + 420; scene.remove(p.group); packets.splice(i, 1); p.done(true); }
    }
    if (gliding) { const g = goal(), k = reduce ? 1 : 1 - Math.pow(0.0016, dt); camera.position.lerp(g.pos, k); controls.target.lerp(g.target, k); if (camera.position.distanceTo(g.pos) < 0.02) gliding = false; }
    controls.update(); renderer.render(scene, camera);
  }
  raf = requestAnimationFrame(frame);
  return { set, packet, resize, dispose() { cancelAnimationFrame(raf); ro.disconnect(); canvas.removeEventListener('pointerdown', onDown); canvas.removeEventListener('pointerup', onUp); canvas.removeEventListener('pointermove', onMove); controls.dispose(); renderer.dispose(); } };
}
