// Tabboard 3D bench. State in, picture out: the page calls set() with what is true (node power, cables, what the
// gateway program recorded) and packet() for frames the switch really forwarded. Original device designs.
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';

const C = { cyan: 0x4de1ff, green: 0x6ee7a8, amber: 0xffb547, red: 0xff6b6b, violet: 0xb59bff, ink: 0x07090d };
const KIND = { arp: C.violet, icmp: C.cyan, mqtt: C.amber, tcp: 0x9fb4ff };
const SANS = 'Inter, "Noto Sans SC", "Microsoft YaHei", system-ui, sans-serif';
const MONO = '"JetBrains Mono", ui-monospace, Consolas, monospace';
const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

function canvasTex(w, h, draw, scale = 3) {
  const c = document.createElement('canvas');
  c.width = w * scale; c.height = h * scale;
  const g = c.getContext('2d'); g.scale(scale, scale);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 8;
  const redraw = (...a) => { g.clearRect(0, 0, w, h); draw(g, w, h, ...a); tex.needsUpdate = true; };
  redraw();
  return { tex, redraw };
}
const rr = (g, x, y, w, h, r) => { g.beginPath(); g.roundRect(x, y, w, h, r); };
const std = (color, rough = 0.55, metal = 0.2, extra = {}) => new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: metal, ...extra });
function mesh(geo, mat, x = 0, y = 0, z = 0, parent) {
  const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.castShadow = true; m.receiveShadow = true; parent?.add(m); return m;
}
function glowTexture() {
  return canvasTex(64, 64, (g) => {
    const r = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    r.addColorStop(0, 'rgba(255,255,255,1)'); r.addColorStop(0.25, 'rgba(255,255,255,0.55)'); r.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = r; g.fillRect(0, 0, 64, 64);
  }, 2).tex;
}
function sprite(tex, w, h, opts = {}) {
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false, depthWrite: false, ...opts }));
  s.scale.set(w, h, 1); s.renderOrder = 10; return s;
}

export function createScene(canvas, opts = {}) {
  const compact = !!opts.compact;
  const insetBottom = opts.insetBottom || 0; // pixels at the bottom that are covered by panels
  // on a narrow screen the devices stand closer together and their name plates are larger
  const SPREAD = compact ? 3.45 : 5.1, BACK = compact ? -2.5 : -1.7, PLATE = compact ? 1.36 : 1, DX = SPREAD - 5.1, DZ = BACK + 1.7;
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, preserveDrawingBuffer: !!opts.preserve });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.38;

  const scene = new THREE.Scene();
  scene.fog = new THREE.Fog(C.ink, 22, 46);
  const camera = new THREE.PerspectiveCamera(34, 1, 0.1, 100);
  const glow = glowTexture();

  scene.add(new THREE.HemisphereLight(0xcfe0ff, 0x1a2232, 1.7));
  const fill = new THREE.DirectionalLight(0x9fc8ff, 0.7); fill.position.set(-6, 5, 9); scene.add(fill);
  const sun = new THREE.DirectionalLight(0xffffff, 2.1);
  sun.position.set(5, 11, 6); sun.castShadow = true; sun.shadow.mapSize.set(1536, 1536);
  Object.assign(sun.shadow.camera, { left: -12, right: 12, top: 12, bottom: -12 }); sun.shadow.radius = 5; sun.shadow.bias = -0.0004;
  scene.add(sun);
  const rimA = new THREE.PointLight(C.cyan, 28, 18); rimA.position.set(-8, 3, -5); scene.add(rimA);
  const rimB = new THREE.PointLight(0x8f6bff, 22, 18); rimB.position.set(8, 3, -6); scene.add(rimB);

  // floor: a bench disc with a fading grid
  const floorTex = canvasTex(512, 512, (g, w, h) => {
    g.fillStyle = '#0b0f16'; g.fillRect(0, 0, w, h);
    g.strokeStyle = 'rgba(120,160,210,0.16)'; g.lineWidth = 1;
    for (let i = 0; i <= w; i += 32) { g.beginPath(); g.moveTo(i, 0); g.lineTo(i, h); g.stroke(); g.beginPath(); g.moveTo(0, i); g.lineTo(w, i); g.stroke(); }
    const f = g.createRadialGradient(w / 2, h / 2, w * 0.12, w / 2, h / 2, w / 2);
    f.addColorStop(0, 'rgba(7,9,13,0)'); f.addColorStop(1, 'rgba(7,9,13,1)'); g.fillStyle = f; g.fillRect(0, 0, w, h);
  }, 2).tex;
  const floor = new THREE.Mesh(new THREE.CircleGeometry(13, 72), new THREE.MeshStandardMaterial({ map: floorTex, roughness: 0.9, metalness: 0.1, transparent: true }));
  floor.rotation.x = -Math.PI / 2; floor.position.y = -0.14; floor.receiveShadow = true; scene.add(floor);
  const ringMat = new THREE.MeshBasicMaterial({ color: 0x1f3550, transparent: true, opacity: 0.8 });
  for (const r of [7.9, 8.05]) { const t = new THREE.Mesh(new THREE.RingGeometry(r, r + 0.015, 128), ringMat); t.rotation.x = -Math.PI / 2; t.position.y = -0.135; scene.add(t); }

  const pickables = [];
  const tag = (obj, id) => { obj.traverse((o) => { o.userData.pick = id; }); pickables.push(obj); };

  function pcbTexture(base, seed) {
    return canvasTex(340, 240, (g, w, h) => {
      g.fillStyle = base; g.fillRect(0, 0, w, h);
      let s = seed; const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;
      g.strokeStyle = 'rgba(150,230,215,0.17)'; g.lineWidth = 1.2;
      for (let i = 0; i < 70; i++) {
        let x = rnd() * w, y = rnd() * h; g.beginPath(); g.moveTo(x, y);
        for (let k = 0; k < 3; k++) { if (rnd() > 0.5) x += (rnd() - 0.5) * 110; else y += (rnd() - 0.5) * 90; g.lineTo(x, y); }
        g.stroke(); g.fillStyle = 'rgba(230,200,120,0.45)'; g.beginPath(); g.arc(x, y, 1.8, 0, 7); g.fill();
      }
    }, 3).tex;
  }

  function nameplate() {
    let data = { title: '', sub: '', chip: '', color: '#7d8590' };
    const t = canvasTex(300, 76, (g) => {
      rr(g, 1, 1, 298, 74, 16); g.fillStyle = 'rgba(14,18,26,0.92)'; g.fill(); g.strokeStyle = 'rgba(148,163,184,0.28)'; g.stroke();
      g.fillStyle = '#eef2f7'; g.font = `600 23px ${SANS}`; g.textBaseline = 'middle'; g.fillText(data.title, 18, 27);
      g.fillStyle = '#9aa6b5'; g.font = `400 14px ${MONO}`; g.fillText(data.sub, 18, 55);
      g.font = `600 13px ${SANS}`; const cw = g.measureText(data.chip).width + 30;
      rr(g, 282 - cw, 15, cw, 25, 12.5); g.fillStyle = data.color + '24'; g.fill();
      g.fillStyle = data.color; g.beginPath(); g.arc(282 - cw + 13, 27.5, 4, 0, 7); g.fill(); g.fillText(data.chip, 282 - cw + 22, 28);
    });
    const s = sprite(t.tex, 3.0, 0.76);
    s.userData.update = (d) => { if (JSON.stringify(d) !== JSON.stringify(data)) { data = d; t.redraw(); } };
    return s;
  }

  function board(id, x, z, facing, pcbColor, seed) {
    const g = new THREE.Group(); g.position.set(x, 0, z); scene.add(g);
    // stand-offs and PCB
    for (const px of [-1.5, 1.5]) for (const pz of [-1.02, 1.02]) mesh(new THREE.CylinderGeometry(0.09, 0.11, 0.26, 16), std(0xc9a24a, 0.35, 0.85), px, 0.0, pz, g);
    const body = mesh(new RoundedBoxGeometry(3.4, 0.16, 2.4, 3, 0.07), std(new THREE.Color(pcbColor), 0.55, 0.35), 0, 0.2, 0, g);
    const top = mesh(new THREE.PlaneGeometry(3.3, 2.3), std(0xffffff, 0.6, 0.25, { map: pcbTexture(pcbColor, seed) }), 0, 0.2815, 0, g);
    top.rotation.x = -Math.PI / 2; top.castShadow = false;
    for (const px of [-1.5, 1.5]) for (const pz of [-1.02, 1.02]) { const r = mesh(new THREE.TorusGeometry(0.1, 0.028, 8, 24), std(0xd9b25a, 0.3, 0.9), px, 0.29, pz, g); r.rotation.x = Math.PI / 2; }
    // processor with a label
    mesh(new RoundedBoxGeometry(0.92, 0.14, 0.92, 2, 0.03), std(0x2a303a, 0.32, 0.8), -0.25 * facing, 0.36, 0.02, g);
    const lbl = canvasTex(120, 120, (c) => { c.fillStyle = '#c8d2de'; c.textAlign = 'center'; c.font = `700 22px ${MONO}`; c.fillText('ARM64', 60, 56); c.fillStyle = '#7f8b9b'; c.font = `500 15px ${SANS}`; c.fillText('虚拟节点', 60, 82); });
    const l = mesh(new THREE.PlaneGeometry(0.84, 0.84), new THREE.MeshBasicMaterial({ map: lbl.tex, transparent: true }), -0.25 * facing, 0.434, 0.02, g); l.rotation.x = -Math.PI / 2; l.castShadow = false;
    mesh(new RoundedBoxGeometry(0.52, 0.1, 0.62, 2, 0.02), std(0x14171d, 0.45, 0.5), -1.05 * facing, 0.34, 0.1, g);
    for (let i = 0; i < 14; i++) mesh(new THREE.BoxGeometry(0.1, 0.07, 0.06), std(0x6d5536, 0.5, 0.4), -1.25 * facing + (i % 7) * 0.13 * facing, 0.32, i < 7 ? -0.45 : 0.66, g);
    // 40-pin header
    mesh(new THREE.BoxGeometry(2.3, 0.1, 0.26), std(0x101216, 0.7, 0.2), -0.2 * facing, 0.34, -0.94, g);
    const pinGeo = new THREE.BoxGeometry(0.035, 0.24, 0.035), pinMat = std(0xe3bf63, 0.25, 0.95);
    for (let i = 0; i < 20; i++) for (const dz of [-0.062, 0.062]) mesh(pinGeo, pinMat, -0.2 * facing - 1.06 + i * 0.112, 0.46, -0.94 + dz, g);
    // network jack on the side facing the switch
    const jx = 1.52 * facing;
    mesh(new RoundedBoxGeometry(0.62, 0.46, 0.66, 2, 0.04), std(0xbac2cd, 0.28, 0.92), jx, 0.51, -0.18, g);
    mesh(new THREE.BoxGeometry(0.05, 0.26, 0.4), std(0x07090c, 0.9, 0.1), jx + 0.31 * facing, 0.5, -0.18, g);
    for (const uz of [0.55]) { mesh(new RoundedBoxGeometry(0.56, 0.3, 0.46, 2, 0.03), std(0xaab3bf, 0.3, 0.9), jx, 0.43, uz, g); mesh(new THREE.BoxGeometry(0.05, 0.14, 0.32), std(0x1b2a44, 0.6, 0.3), jx + 0.28 * facing, 0.43, uz, g); }
    // LEDs
    const led = (px, color) => {
      const m = mesh(new THREE.SphereGeometry(0.065, 16, 12), new THREE.MeshStandardMaterial({ color: 0x2a2f36, emissive: color, emissiveIntensity: 0 }), px, 0.33, 0.95, g);
      const halo = sprite(glow, 0.55, 0.55, { color, blending: THREE.AdditiveBlending, opacity: 0, depthTest: true }); halo.position.set(px, 0.36, 0.95); g.add(halo);
      return (v) => { m.material.emissiveIntensity = v * 3.2; halo.material.opacity = v * 0.85; };
    };
    const power = led(-0.2, C.green), act = led(0.12, C.cyan);
    // boot ring around the board
    const ring = new THREE.Mesh(new THREE.RingGeometry(2.34, 2.4, 96, 1, 0, 0.001), new THREE.MeshBasicMaterial({ color: C.amber, transparent: true, side: THREE.DoubleSide }));
    ring.rotation.x = -Math.PI / 2; ring.position.y = -0.11; g.add(ring);
    const pad = new THREE.Mesh(new THREE.RingGeometry(2.34, 2.355, 96), new THREE.MeshBasicMaterial({ color: 0x2b3a52, transparent: true, opacity: 0.9 }));
    pad.rotation.x = -Math.PI / 2; pad.position.y = -0.12; g.add(pad);
    const plate = nameplate(); plate.position.set(compact ? -0.15 * facing : 0, compact ? 2.35 : 2.15, -0.3); plate.scale.multiplyScalar(PLATE); g.add(plate);
    tag(g, id);
    return { group: g, power, act, ring, pad, plate, body, actUntil: 0, jack: new THREE.Vector3(x + (1.52 + 0.34) * facing, 0.5, z - 0.18), ringArc: -1 };
  }

  const nodes = {
    gateway: board('gateway', -SPREAD, 0.9, 1, '#0d3b3d', 7),
    sensor: board('sensor', SPREAD, 0.9, -1, '#15294d', 23),
  };

  // gateway display: the last readings it received
  let screenRows = [];
  const screen = canvasTex(240, 140, (c, w, h) => {
    rr(c, 0, 0, w, h, 12); c.fillStyle = '#05080c'; c.fill();
    c.fillStyle = '#93a2b8'; c.font = `600 12px ${SANS}`; c.fillText('网关程序记录的读数', 12, 20);
    if (!screenRows.length) { c.fillStyle = '#93a2b8'; c.font = `500 16px ${SANS}`; c.fillText('等待 MQTT 消息…', 12, 78); return; }
    const last = screenRows[screenRows.length - 1];
    c.fillStyle = '#ffce7a'; c.font = `700 40px ${MONO}`; c.fillText(`${last.toFixed(1)}°`, 12, 66);
    c.fillStyle = '#64748b'; c.font = `500 12px ${MONO}`; c.fillText(`${screenRows.length} 条`, 180, 62);
    const min = 21, max = 23.6; c.strokeStyle = '#ffb547'; c.lineWidth = 2.5; c.beginPath();
    screenRows.forEach((v, i) => { const x = 16 + i * 48, y = 126 - ((v - min) / (max - min)) * 44; i ? c.lineTo(x, y) : c.moveTo(x, y); }); c.stroke();
    screenRows.forEach((v, i) => { c.fillStyle = '#ffd89a'; c.beginPath(); c.arc(16 + i * 48, 126 - ((v - min) / (max - min)) * 44, 3.2, 0, 7); c.fill(); });
  });
  {
    const g = new THREE.Group(); g.position.set(-0.35, -0.02, 2.4); g.rotation.x = -0.58; g.scale.setScalar(0.88); nodes.gateway.group.add(g);
    mesh(new RoundedBoxGeometry(2.1, 1.28, 0.1, 3, 0.05), std(0x161a21, 0.4, 0.6), 0, 0.42, 0, g);
    const face = mesh(new THREE.PlaneGeometry(1.96, 1.14), new THREE.MeshBasicMaterial({ map: screen.tex, toneMapped: false }), 0, 0.42, 0.056, g); face.castShadow = false;
    tag(g, 'gateway');
  }

  // sensor probe: the readings are simulated by the demo script, and the tag says so
  const probeTip = new THREE.Vector3(6.4 + DX, 0.2, 3.55);
  {
    const wire = new THREE.CatmullRomCurve3([new THREE.Vector3(5.5 + DX, 0.34, 1.75), new THREE.Vector3(5.9 + DX, 0.9, 2.6), new THREE.Vector3(6.0 + DX, 0.15, 3.1), new THREE.Vector3(6.2 + DX, 0.14, 3.5)]);
    mesh(new THREE.TubeGeometry(wire, 40, 0.035, 8), std(0x1c2028, 0.6, 0.3), 0, 0, 0, scene);
    const p = new THREE.Group(); p.position.copy(probeTip); p.rotation.z = Math.PI / 2; p.rotation.y = -0.35; scene.add(p);
    mesh(new THREE.CylinderGeometry(0.13, 0.13, 0.75, 24), std(0xd6dde6, 0.22, 0.95), 0, 0, 0, p);
    mesh(new THREE.SphereGeometry(0.13, 24, 12), std(0xd6dde6, 0.22, 0.95), 0, -0.375, 0, p);
    mesh(new THREE.CylinderGeometry(0.15, 0.15, 0.2, 24), std(0x20252e, 0.5, 0.4), 0, 0.4, 0, p);
    tag(p, 'sensor');
  }
  let probeValue = null;
  const probeTag = canvasTex(170, 52, (c) => {
    rr(c, 1, 1, 168, 50, 12); c.fillStyle = 'rgba(14,18,26,0.9)'; c.fill(); c.strokeStyle = 'rgba(255,181,71,0.4)'; c.stroke();
    c.fillStyle = '#ffce7a'; c.font = `700 19px ${MONO}`; c.fillText(probeValue == null ? '-- °C' : `${probeValue.toFixed(1)} °C`, 13, 23);
    c.fillStyle = '#8a93a2'; c.font = `500 11px ${SANS}`; c.fillText('最近发出的读数（模拟探头）', 13, 41);
  });
  const probeSprite = sprite(probeTag.tex, 1.65, 0.5); probeSprite.position.set(probeTip.x - 0.55, 0.95, probeTip.z + 0.25); scene.add(probeSprite);

  // the switch
  const sw = new THREE.Group(); sw.position.set(0, 0, BACK); scene.add(sw);
  mesh(new RoundedBoxGeometry(2.9, 0.62, 1.5, 4, 0.14), std(0x46536b, 0.42, 0.55, { emissive: 0x111a2a }), 0, 0.24, 0, sw);
  for (let i = 0; i < 7; i++) mesh(new THREE.BoxGeometry(0.09, 0.012, 1.0), std(0x1a2130, 0.8, 0.3), -0.9 + i * 0.3, 0.553, 0, sw);
  mesh(new THREE.BoxGeometry(2.72, 0.02, 0.03), new THREE.MeshStandardMaterial({ color: 0x0a0d12, emissive: 0x8fd8ff, emissiveIntensity: 0.7 }), 0, 0.5, 0.74, sw);
  const swTop = canvasTex(250, 62, (c) => { rr(c, 1, 1, 248, 60, 15); c.fillStyle = 'rgba(14,18,26,0.92)'; c.fill(); c.strokeStyle = 'rgba(125,220,255,0.38)'; c.stroke(); c.textAlign = 'center'; c.fillStyle = '#eef2f7'; c.font = `600 20px ${SANS}`; c.fillText('虚拟交换机', 125, 27); c.fillStyle = '#9fc4dc'; c.font = `500 12px ${MONO}`; c.fillText('网页里的 JavaScript', 125, 48); });
  { const s = sprite(swTop.tex, 2.5 * PLATE, 0.62 * PLATE); s.position.set(0, 1.55 + (PLATE - 1), 0); sw.add(s); }
  const strip = mesh(new THREE.BoxGeometry(2.5, 0.035, 0.03), new THREE.MeshStandardMaterial({ color: 0x0a0d12, emissive: C.cyan, emissiveIntensity: 1.4 }), 0, 0.2, 0.76, sw);
  const swLed = {};
  for (const [id, dir] of [['gateway', -1], ['sensor', 1]]) {
    mesh(new THREE.BoxGeometry(0.06, 0.28, 0.44), std(0x05070a, 0.9, 0.1), 1.46 * dir, 0.24, 0, sw);
    swLed[id] = mesh(new THREE.SphereGeometry(0.055, 12, 10), new THREE.MeshStandardMaterial({ color: 0x20262e, emissive: C.green, emissiveIntensity: 0 }), 1.38 * dir, 0.5, 0.52, sw);
  }
  for (let i = 0; i < 4; i++) mesh(new THREE.BoxGeometry(0.34, 0.2, 0.04), std(0x05070a, 0.9, 0.1), -0.66 + i * 0.44, 0.26, -0.75, sw);
  tag(sw, 'switch');
  const swPort = { gateway: new THREE.Vector3(-1.5, 0.25, BACK), sensor: new THREE.Vector3(1.5, 0.25, BACK) };

  // cables: from the switch port to the board jack; unplugging lifts the board end away
  const cableColor = { gateway: 0x2f6f9f, sensor: 0x2f6f9f };
  const cables = {};
  for (const id of ['gateway', 'sensor']) {
    const dir = id === 'gateway' ? -1 : 1;
    const plug = new THREE.Group(); scene.add(plug);
    mesh(new RoundedBoxGeometry(0.4, 0.2, 0.26, 2, 0.03), std(0xdfe8f2, 0.18, 0.1, { transparent: true, opacity: 0.85 }), 0, 0, 0, plug);
    mesh(new THREE.BoxGeometry(0.16, 0.05, 0.2), std(0xe3bf63, 0.3, 0.95), 0.16, 0.08, 0, plug);
    const mat = std(cableColor[id], 0.5, 0.25, { emissive: cableColor[id], emissiveIntensity: 0.22 });
    const m = new THREE.Mesh(new THREE.BufferGeometry(), mat); m.castShadow = true; scene.add(m);
    tag(m, 'cable:' + id); tag(plug, 'cable:' + id);
    cables[id] = { dir, mesh: m, plug, mat, t: 0, goal: 0, built: -1, curve: null };
  }
  function buildCable(id) {
    const c = cables[id], a = swPort[id], jack = nodes[id].jack, k = ease(c.t);
    const end = jack.clone().add(new THREE.Vector3(-c.dir * 0.95 * k, 0.75 * k, 1.35 * k));
    const lead = a.clone().add(new THREE.Vector3(c.dir * (0.65 - 0.2 * k), -0.05, 0));
    // plugged in, the cable arrives along x; pulled out, it hangs in from the switch side, with no fold
    const pre = end.clone().add(new THREE.Vector3(-c.dir * 0.65, -0.06, 0).lerp(new THREE.Vector3(-c.dir * 0.08, -0.22, -0.7), k));
    const mid = new THREE.Vector3((a.x + jack.x) / 2, -0.04, (a.z + jack.z) / 2 + 0.55).lerp(new THREE.Vector3((lead.x + pre.x) / 2 + c.dir * 0.18, -0.04, (lead.z + pre.z) / 2), k);
    c.curve = new THREE.CatmullRomCurve3([a.clone(), lead, mid, pre, end], false, 'centripetal');
    c.mesh.geometry.dispose(); c.mesh.geometry = new THREE.TubeGeometry(c.curve, 72, 0.065, 10);
    const tan = c.curve.getTangent(1);
    c.plug.position.copy(end).addScaledVector(tan, -0.04);
    c.plug.quaternion.setFromUnitVectors(new THREE.Vector3(1, 0, 0), tan);
    c.built = c.t;
  }

  // planned devices: off by default, always labelled as not built yet
  const planned = new THREE.Group(); planned.visible = false; scene.add(planned);
  {
    const ghost = new THREE.MeshBasicMaterial({ color: 0x8aa0c0, wireframe: true, transparent: true, opacity: 0.28 });
    const put = (x, z, text, w, d) => {
      const b = new THREE.Mesh(new THREE.BoxGeometry(w, 0.3, d, 6, 1, 4), ghost); b.position.set(x, 0.12, z); planned.add(b);
      const t = canvasTex(220, 40, (c) => { rr(c, 1, 1, 218, 38, 19); c.fillStyle = 'rgba(14,18,26,0.92)'; c.fill(); c.setLineDash([5, 4]); c.strokeStyle = 'rgba(160,176,200,0.6)'; c.stroke(); c.fillStyle = '#c3cede'; c.textAlign = 'center'; c.font = `600 14px ${SANS}`; c.fillText(text, 110, 25); });
      const s = sprite(t.tex, 2.2, 0.4); s.position.set(x, 0.85, z); planned.add(s);
    };
    put(0, 3.7, '单片机节点 · 规划中', 2.2, 1.3);
    put(-6.4, 3.9, '虚拟 GPIO 灯和按钮 · 规划中', 2.0, 0.9);
  }

  // packets
  const packets = [];
  const dot = new THREE.SphereGeometry(0.11, 16, 12);
  function labelSprite(text, color) {
    const hex = '#' + color.toString(16).padStart(6, '0');
    const t = canvasTex(180, 34, (c) => { rr(c, 1, 1, 178, 32, 16); c.fillStyle = 'rgba(10,13,19,0.92)'; c.fill(); c.strokeStyle = hex + 'aa'; c.stroke(); c.fillStyle = hex; c.textAlign = 'center'; c.font = `600 14px ${MONO}`; c.fillText(text, 90, 22); });
    return sprite(t.tex, 1.7, 0.32);
  }
  function pathPoint(p, t) {
    const split = 0.47, u = Math.min(1, Math.max(0, t));
    const at = (curve, k) => curve.getPointAt(Math.min(1, Math.max(0, k)));
    if (u < split) return at(cables[p.from].curve, 1 - u / split);
    if (u < 1 - split) return swPort[p.from].clone().lerp(swPort[p.to], (u - split) / (1 - 2 * split)).setY(0.78);
    return at(cables[p.to].curve, (u - (1 - split)) / split);
  }
  function packet({ from, to, kind = 'tcp', label, duration = 1.5 }) {
    const color = KIND[kind] ?? KIND.tcp;
    const group = new THREE.Group(); scene.add(group);
    const parts = [];
    for (let i = 0; i < 9; i++) {
      const s = sprite(glow, 0.62 - i * 0.052, 0.62 - i * 0.052, { color, blending: THREE.AdditiveBlending, opacity: 0.95 - i * 0.1, depthTest: false });
      group.add(s); parts.push(s);
    }
    const core = new THREE.Mesh(dot, new THREE.MeshBasicMaterial({ color: 0xffffff })); group.add(core);
    const tagSprite = label ? labelSprite(label, color) : null; if (tagSprite) group.add(tagSprite);
    return new Promise((done) => packets.push({ from, to, group, parts, core, tagSprite, color, start: performance.now(), duration: duration * 1000, done, started: false }));
  }
  function burst(at) {
    const s = sprite(glow, 0.4, 0.4, { color: C.red, blending: THREE.AdditiveBlending }); s.position.copy(at); scene.add(s);
    const t = labelSprite('丢包', C.red); t.position.copy(at).add(new THREE.Vector3(0, 0.55, 0)); scene.add(t);
    packets.push({ burst: true, s, t, start: performance.now() });
  }

  // camera: presets that glide; any drag hands control to the viewer
  const controls = new OrbitControls(camera, canvas);
  Object.assign(controls, { enableDamping: true, dampingFactor: 0.08, enablePan: false, minDistance: 7, maxDistance: 40, minPolarAngle: 0.3, maxPolarAngle: 1.32 });
  const VIEWS = {
    overview: { target: [0, 0.2, 0.95], pos: [0, 10.4, 15.0], fit: 1.0 },
    gateway: { target: [-4.2, 0.45, 1.3], pos: [-6.4, 6.0, 9.2], fit: 0.8 },
    sensor: { target: [4.5, 0.45, 1.4], pos: [7.6, 6.0, 9.2], fit: 0.8 },
    switch: { target: [0, 0.3, -1.3], pos: [0, 5.6, 6.4], fit: 0.8 },
    link: { target: [3.5, 0.35, 0.85], pos: [4.4, 8.0, 11.6], fit: 0.95 },
  };
  let view = 'overview', gliding = true, size = { w: 1, h: 1 };
  const goal = () => {
    const v = VIEWS[view] ?? VIEWS.overview, target = new THREE.Vector3(...v.target);
    const shift = new THREE.Vector3(view === 'gateway' ? -DX : view === 'switch' ? 0 : DX, 0, view === 'switch' ? DZ : 0);
    if (view === 'overview') shift.set(0, 0, DZ / 2);
    // 1.62 is the width-to-height ratio at which the whole bench just fits
    const free = insetBottom && size.h > insetBottom + 120 ? size.h - insetBottom : size.h;
    const aspect = size.w / free, pull = Math.max(compact ? 0.95 : 0.84, 1.5 * v.fit / aspect) * (size.h / free);
    const pos = new THREE.Vector3(...v.pos).sub(target).multiplyScalar(pull * (compact && view === 'overview' ? 0.8 : 1)).add(target).add(shift);
    return { target: target.add(shift), pos };
  };
  controls.addEventListener('start', () => { gliding = false; });
  { const g = goal(); camera.position.copy(g.pos); controls.target.copy(g.target); }

  function resize() {
    const w = canvas.clientWidth || canvas.parentElement.clientWidth, h = canvas.clientHeight || canvas.parentElement.clientHeight;
    if (!w || !h) return;
    size = { w, h }; renderer.setSize(w, h, false); camera.aspect = w / h;
    // frame the bench in the part above the panels, while the floor still fills the whole canvas
    if (insetBottom && h > insetBottom + 120) camera.setViewOffset(w, h, 0, insetBottom / 2, w, h); else camera.clearViewOffset();
    camera.updateProjectionMatrix(); gliding = true;
  }
  const ro = new ResizeObserver(resize); ro.observe(canvas); resize();

  const ray = new THREE.Raycaster(), mouse = new THREE.Vector2(); let down = null;
  const hit = (e) => {
    const r = canvas.getBoundingClientRect();
    mouse.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    ray.setFromCamera(mouse, camera);
    return ray.intersectObjects(pickables, true)[0]?.object.userData.pick ?? null;
  };
  const onDown = (e) => { down = [e.clientX, e.clientY]; };
  const onUp = (e) => { if (down && Math.hypot(e.clientX - down[0], e.clientY - down[1]) < 6) { const id = hit(e); if (id) opts.onPick?.(id); } down = null; };
  const onMove = (e) => { canvas.style.cursor = down ? 'grabbing' : hit(e) ? 'pointer' : 'grab'; };
  canvas.addEventListener('pointerdown', onDown); canvas.addEventListener('pointerup', onUp); canvas.addEventListener('pointermove', onMove);

  let state = { nodes: { gateway: { power: 'off', progress: 0 }, sensor: { power: 'off', progress: 0 } }, cable: { gateway: true, sensor: true }, readings: [], probe: null, selected: null };
  const META = { gateway: { ip: '10.9.0.1', role: '网关' }, sensor: { ip: '10.9.0.2', role: '传感器' } };
  function set(next) {
    if (next.view && next.view !== view) { view = next.view; gliding = true; }
    state = { ...state, ...next };
    for (const id of ['gateway', 'sensor']) {
      const n = state.nodes[id], b = nodes[id];
      const chip = n.power === 'ready' ? ['已就绪', '#6ee7a8'] : n.power === 'boot' ? [`开机 ${Math.round(n.progress * 100)}%`, '#ffb547'] : ['未上电', '#8b95a4'];
      const cut = state.cable[id] === false;
      b.plate.userData.update({ title: `${id}  ${META[id].role}`, sub: n.power === 'ready' ? `${META[id].ip} · 240 MB` : n.phase || '树莓派系统软件', chip: cut ? '网线已拔' : chip[0], color: cut ? '#ff6b6b' : chip[1] });
      const arc = n.power === 'off' ? 0 : n.power === 'ready' ? 1 : n.progress;
      if (Math.abs(arc - b.ringArc) > 0.004) {
        b.ringArc = arc; b.ring.geometry.dispose(); b.ring.geometry = new THREE.RingGeometry(2.34, 2.41, 96, 1, Math.PI / 2, Math.max(0.0001, arc * Math.PI * 2));
      }
      b.ring.visible = arc > 0.001; b.ring.material.color.set(cut ? C.red : n.power === 'ready' ? C.green : C.amber);
      b.pad.material.color.set(state.selected === id ? 0x9fd8ff : 0x2b3a52);
      cables[id].goal = state.cable[id] === false ? 1 : 0;
      const col = state.cable[id] === false ? 0x8d3b3b : cableColor[id];
      cables[id].mat.color.set(col); cables[id].mat.emissive.set(col);
    }
    if (JSON.stringify(screenRows) !== JSON.stringify(state.readings)) { screenRows = [...state.readings]; screen.redraw(); }
    if (probeValue !== state.probe) { probeValue = state.probe; probeTag.redraw(); }
    planned.visible = !!state.planned;
  }
  set({});
  buildCable('gateway'); buildCable('sensor');
  document.fonts?.ready.then(() => { screen.redraw(); probeTag.redraw(); swTop.redraw(); for (const id in nodes) { const p = nodes[id].plate; p.userData.update({ title: '', sub: '', chip: '', color: '#000000' }); } set({}); });

  let raf = 0, last = performance.now();
  const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  function frame(now) {
    raf = requestAnimationFrame(frame);
    const dt = Math.min(0.05, (now - last) / 1000); last = now;
    for (const id of ['gateway', 'sensor']) {
      const c = cables[id];
      if (c.t !== c.goal) c.t = c.goal > c.t ? Math.min(c.goal, c.t + dt * 1.6) : Math.max(c.goal, c.t - dt * 1.6);
      if (c.built !== c.t) buildCable(id);
      const n = state.nodes[id], b = nodes[id], on = n.power !== 'off';
      b.power(on ? (n.power === 'boot' ? 0.55 + 0.45 * Math.sin(now / 130) : 1) : 0);
      b.act(now < b.actUntil ? 1 : n.power === 'boot' && Math.sin(now / 47) + Math.sin(now / 113) > 0.9 ? 0.8 : 0);
      swLed[id].material.emissiveIntensity = on && c.t < 0.05 ? 2.6 + (now < b.actUntil ? Math.sin(now / 28) * 2 : 0) : 0;
    }
    strip.material.emissiveIntensity = 1.1 + (packets.length ? 1.3 : 0.25 * Math.sin(now / 900));
    for (let i = packets.length - 1; i >= 0; i--) {
      const p = packets[i];
      if (p.burst) {
        const k = (now - p.start) / 1100; p.s.scale.setScalar(0.5 + k * 2.4); p.s.material.opacity = 1 - k; p.t.material.opacity = Math.min(1, 2 - 2 * k);
        if (k >= 1) { scene.remove(p.s, p.t); packets.splice(i, 1); }
        continue;
      }
      // a frame's timestamp can be earlier than the moment the packet was created
      const u = Math.min(1, Math.max(0, (now - p.start) / p.duration));
      if (!p.started) { p.started = true; nodes[p.from].actUntil = now + 260; }
      const broken = cables[p.from].t > 0.4 ? 0.03 : cables[p.to].t > 0.4 ? 0.55 : null;
      if (broken != null && u >= broken) { burst(broken < 0.5 ? nodes[p.from].jack.clone() : swPort[p.to].clone().setY(0.8)); scene.remove(p.group); packets.splice(i, 1); p.done(false); continue; }
      const head = pathPoint(p, u); p.core.position.copy(head).y += 0.06;
      p.parts.forEach((s, k) => { s.position.copy(pathPoint(p, Math.max(0, u - k * 0.016))).y += 0.06; });
      if (p.tagSprite) p.tagSprite.position.copy(head).add(new THREE.Vector3(0, 0.62, 0));
      if (u >= 1) { nodes[p.to].actUntil = now + 420; scene.remove(p.group); packets.splice(i, 1); p.done(true); }
    }
    if (gliding) {
      const g = goal(), k = reduce ? 1 : 1 - Math.pow(0.0016, dt);
      camera.position.lerp(g.pos, k); controls.target.lerp(g.target, k);
      if (camera.position.distanceTo(g.pos) < 0.02) gliding = false;
    }
    controls.update();
    renderer.render(scene, camera);
  }
  raf = requestAnimationFrame(frame);

  return {
    set, packet, resize,
    dispose() { cancelAnimationFrame(raf); ro.disconnect(); canvas.removeEventListener('pointerdown', onDown); canvas.removeEventListener('pointerup', onUp); canvas.removeEventListener('pointermove', onMove); controls.dispose(); renderer.dispose(); },
  };
}
