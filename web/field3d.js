// The frost-guard site in 3D, built to look like the real thing: a polytunnel at night, a black HDPE irrigation
// pipe with self-regulating heat-trace cable taped along it, a field probe (Pico + SSD1306 in a clear-lid IP65
// box on a stake, thermocouple clamped to the pipe) and an outdoor control cabinet with a Raspberry Pi touch
// screen in the door. Everything is procedural (no downloaded models). Data comes in through set().
//
//   const f = createField(canvas, { oled, gwScreen, onPick });   oled / gwScreen: canvases the caller draws
//   f.set({ air, pipe, heat, alive, probeOk, selected });  f.pulse('up' | 'down' | 'bad');  f.screensChanged()
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { HDRLoader } from 'three/examples/jsm/loaders/HDRLoader.js';
import { GroundedSkybox } from 'three/examples/jsm/objects/GroundedSkybox.js';

// ── procedural textures ──────────────────────────────
function tex(w, h, draw, { repeat = [1, 1], srgb = true } = {}) {
  const c = document.createElement('canvas'); c.width = w; c.height = h; draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(...repeat);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; return t;
}
const rnd = (() => { let s = 7; return () => ((s = (s * 16807) % 2147483647) / 2147483647); })();
function speckle(g, w, h, n, colors, rmin, rmax) { for (let i = 0; i < n; i++) { g.fillStyle = colors[(rnd() * colors.length) | 0]; g.globalAlpha = 0.25 + rnd() * 0.6; g.beginPath(); g.arc(rnd() * w, rnd() * h, rmin + rnd() * (rmax - rmin), 0, 7); g.fill(); } g.globalAlpha = 1; }
const soilMap = () => tex(512, 512, (g, w, h) => {
  g.fillStyle = '#3a2a1c'; g.fillRect(0, 0, w, h);
  speckle(g, w, h, 9000, ['#2a1d12', '#4a3624', '#56412c', '#1f160e', '#6b5640'], 0.6, 2.6);
  for (let y = 0; y < h; y += 64) { const grd = g.createLinearGradient(0, y, 0, y + 64); grd.addColorStop(0, 'rgba(0,0,0,.18)'); grd.addColorStop(0.5, 'rgba(255,255,255,.03)'); grd.addColorStop(1, 'rgba(0,0,0,.18)'); g.fillStyle = grd; g.fillRect(0, y, w, 64); }
}, { repeat: [7, 7] });
const soilBump = () => tex(512, 512, (g, w, h) => { g.fillStyle = '#808080'; g.fillRect(0, 0, w, h); speckle(g, w, h, 12000, ['#000', '#fff', '#555', '#aaa'], 0.5, 2.2); }, { repeat: [7, 7], srgb: false });
const frostMap = () => tex(1024, 1024, (g, w, h) => { g.clearRect(0, 0, w, h); speckle(g, w, h, 60000, ['#ffffff', '#e6f2ff', '#cfe3ff'], 0.25, 0.8); }, { repeat: [12, 12] });
const woodMap = () => tex(256, 64, (g, w, h) => {
  g.fillStyle = '#6b5236'; g.fillRect(0, 0, w, h);
  for (let i = 0; i < 40; i++) { g.strokeStyle = `rgba(${40 + rnd() * 30},${28 + rnd() * 20},${16 + rnd() * 10},${0.25 + rnd() * 0.35})`; g.lineWidth = 0.6 + rnd() * 1.6; g.beginPath(); const y = rnd() * h; g.moveTo(0, y); g.bezierCurveTo(w * 0.3, y + rnd() * 6 - 3, w * 0.6, y + rnd() * 6 - 3, w, y + rnd() * 4 - 2); g.stroke(); }
}, { repeat: [4, 1] });
const leafTex = () => tex(128, 128, (g) => {
  g.clearRect(0, 0, 128, 128);
  const grd = g.createLinearGradient(64, 120, 64, 8); grd.addColorStop(0, '#2f5a22'); grd.addColorStop(1, '#79a94a'); g.fillStyle = grd;
  g.beginPath(); g.moveTo(64, 124); g.bezierCurveTo(4, 96, 8, 24, 64, 6); g.bezierCurveTo(120, 24, 124, 96, 64, 124); g.fill();
  g.strokeStyle = 'rgba(210,240,170,.55)'; g.lineWidth = 2; g.beginPath(); g.moveTo(64, 122); g.lineTo(64, 14); g.stroke();
  g.lineWidth = 1; for (let i = 0; i < 6; i++) { const y = 100 - i * 14; g.beginPath(); g.moveTo(64, y); g.lineTo(30 + i * 3, y - 14); g.moveTo(64, y); g.lineTo(98 - i * 3, y - 14); g.stroke(); }
});
const pcbTex = () => tex(256, 128, (g, w, h) => {
  g.fillStyle = '#0f5a34'; g.fillRect(0, 0, w, h);
  g.strokeStyle = 'rgba(160,230,170,.35)'; g.lineWidth = 1.2;
  for (let i = 0; i < 40; i++) { g.beginPath(); let x = rnd() * w, y = rnd() * h; g.moveTo(x, y); for (let k = 0; k < 3; k++) { if (rnd() > 0.5) x += (rnd() - 0.5) * 80; else y += (rnd() - 0.5) * 50; g.lineTo(x, y); } g.stroke(); }
  g.fillStyle = '#d8b25a'; for (let i = 0; i < 20; i++) { g.beginPath(); g.arc(8 + i * 12.6, 6, 3.2, 0, 7); g.fill(); g.beginPath(); g.arc(8 + i * 12.6, h - 6, 3.2, 0, 7); g.fill(); }
  g.fillStyle = '#e8eef0'; g.font = 'bold 13px sans-serif'; g.fillText('Raspberry Pi Pico', 80, 108);
});
const labelTex = (lines, w = 512, h = 128) => tex(w, h, (g) => {
  g.fillStyle = '#f3f4f2'; g.fillRect(0, 0, w, h); g.fillStyle = '#1b1f24';
  g.font = `700 ${Math.round(h * 0.3)}px system-ui, sans-serif`; g.fillText(lines[0], 16, h * 0.42);
  g.font = `${Math.round(h * 0.2)}px system-ui, sans-serif`; g.fillStyle = '#4a525c'; g.fillText(lines[1] ?? '', 16, h * 0.78);
  g.fillStyle = '#f2b705'; g.beginPath(); g.moveTo(w - 70, h * 0.8); g.lineTo(w - 40, h * 0.2); g.lineTo(w - 10, h * 0.8); g.closePath(); g.fill();
  g.fillStyle = '#111'; g.font = `900 ${Math.round(h * 0.34)}px sans-serif`; g.fillText('!', w - 46, h * 0.72);
});
const skyTex = () => tex(1024, 512, (g, w, h) => {
  const grd = g.createLinearGradient(0, 0, 0, h); grd.addColorStop(0, '#02040a'); grd.addColorStop(0.55, '#0a1426'); grd.addColorStop(0.78, '#1b2a44'); grd.addColorStop(1, '#2a3550');
  g.fillStyle = grd; g.fillRect(0, 0, w, h);
  for (let i = 0; i < 900; i++) { const y = rnd() * h * 0.62; g.fillStyle = `rgba(255,255,255,${0.15 + rnd() * 0.75 * (1 - y / (h * 0.62))})`; const r = rnd() < 0.04 ? 1.4 : 0.6; g.fillRect(rnd() * w, y, r, r); }
  const m = g.createRadialGradient(w * 0.72, h * 0.22, 0, w * 0.72, h * 0.22, 60); m.addColorStop(0, 'rgba(255,250,235,1)'); m.addColorStop(0.18, 'rgba(255,248,230,.95)'); m.addColorStop(0.22, 'rgba(200,215,255,.25)'); m.addColorStop(1, 'rgba(120,150,220,0)');
  g.fillStyle = m; g.fillRect(w * 0.72 - 60, h * 0.22 - 60, 120, 120);
});
const dotSprite = () => tex(64, 64, (g) => { const r = g.createRadialGradient(32, 32, 0, 32, 32, 32); r.addColorStop(0, 'rgba(255,255,255,1)'); r.addColorStop(0.4, 'rgba(255,255,255,.6)'); r.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = r; g.fillRect(0, 0, 64, 64); });

export function createField(canvas, { oled, gwScreen, onPick, assets = './assets/' } = {}) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(2, devicePixelRatio));
  renderer.outputColorSpace = THREE.SRGBColorSpace; renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.05;
  renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  const scene = new THREE.Scene();
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture; scene.environmentIntensity = 0.22;
  scene.fog = new THREE.FogExp2(0x0b1424, 0.035);
  const sky = new THREE.Mesh(new THREE.SphereGeometry(60, 32, 16), new THREE.MeshBasicMaterial({ map: skyTex(), side: THREE.BackSide, fog: false }));
  scene.add(sky);
  new HDRLoader().load(assets + 'rogland_clear_night_2k.hdr', (hdr) => {
    hdr.mapping = THREE.EquirectangularReflectionMapping;
    scene.environment = hdr; scene.environmentIntensity = 0.75;
    const dome = new GroundedSkybox(hdr, 4, 70); dome.position.y = 4 - 0.02;
    dome.material.fog = false; dome.material.color.setScalar(0.85);
    scene.remove(sky); scene.add(dome);
    scene.fog.density = 0.012;
  });
  const camera = new THREE.PerspectiveCamera(36, 1, 0.05, 200);
  const controls = new OrbitControls(camera, canvas);
  Object.assign(controls, { enableDamping: true, dampingFactor: 0.07, minDistance: 2.2, maxDistance: 18, maxPolarAngle: 1.42, enablePan: false });

  // light: cold moonlight, a faint sky fill, the warm yard lamp by the cabinet
  scene.add(new THREE.HemisphereLight(0x7f9cd8, 0x2a1d12, 0.35));
  const moon = new THREE.DirectionalLight(0xb9ccff, 1.15); moon.position.set(-7, 11, 5); moon.castShadow = true;
  moon.shadow.mapSize.set(2048, 2048); Object.assign(moon.shadow.camera, { left: -9, right: 9, top: 9, bottom: -9, near: 1, far: 40 }); moon.shadow.bias = -0.0004; moon.shadow.normalBias = 0.02; scene.add(moon);
  const lamp = new THREE.SpotLight(0xffc98a, 38, 14, 0.85, 0.55, 1.6); lamp.position.set(3.9, 3.35, -0.95); lamp.target.position.set(2.6, 0, 0.9); lamp.castShadow = true; lamp.shadow.mapSize.set(1024, 1024); lamp.shadow.bias = -0.0006; scene.add(lamp, lamp.target);

  const M = {
    steel: new THREE.MeshStandardMaterial({ color: 0xa9b1b9, metalness: 0.92, roughness: 0.38 }),
    zinc: new THREE.MeshStandardMaterial({ color: 0x8e979f, metalness: 0.85, roughness: 0.5 }),
    hdpe: new THREE.MeshPhysicalMaterial({ color: 0x15171a, roughness: 0.42, metalness: 0, clearcoat: 0.45, clearcoatRoughness: 0.5 }),
    trace: new THREE.MeshStandardMaterial({ color: 0x2b2b2b, roughness: 0.6, emissive: 0xff5a14, emissiveIntensity: 0 }),
    tape: new THREE.MeshStandardMaterial({ color: 0xc9ced3, metalness: 0.9, roughness: 0.28 }),
    abs: new THREE.MeshStandardMaterial({ color: 0xd9dcd7, roughness: 0.55 }),
    lid: new THREE.MeshPhysicalMaterial({ color: 0xffffff, roughness: 0.06, transmission: 0.92, thickness: 0.02, ior: 1.5, transparent: true, opacity: 0.35 }),
    cabinet: new THREE.MeshStandardMaterial({ color: 0xc8ccc6, roughness: 0.5, metalness: 0.35 }),
    rubber: new THREE.MeshStandardMaterial({ color: 0x1a1c1f, roughness: 0.85 }),
    cable: new THREE.MeshStandardMaterial({ color: 0x3c4148, roughness: 0.7 }),
    tc: new THREE.MeshStandardMaterial({ color: 0xb8892e, roughness: 0.55, metalness: 0.2 }),
    wood: new THREE.MeshStandardMaterial({ map: woodMap(), roughness: 0.85 }),
    film: new THREE.MeshPhysicalMaterial({ color: 0xdfe9f3, roughness: 0.25, metalness: 0, transparent: true, opacity: 0.09, side: THREE.DoubleSide, depthWrite: false, sheen: 1, sheenColor: new THREE.Color(0x9ab8d8) }),
  };
  const add = (geo, mat, x = 0, y = 0, z = 0, parent = scene, shadow = true) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.castShadow = shadow; m.receiveShadow = true; parent.add(m); return m; };

  // ground: tilled soil, a frost layer that fades in below freezing
  const fade = tex(256, 256, (g, w) => { const r = g.createRadialGradient(w / 2, w / 2, w * 0.3, w / 2, w / 2, w / 2); r.addColorStop(0, '#fff'); r.addColorStop(1, '#000'); g.fillStyle = r; g.fillRect(0, 0, w, w); }, { srgb: false });
  fade.wrapS = fade.wrapT = THREE.ClampToEdgeWrapping; fade.repeat.set(1, 1);
  const soilMat = new THREE.MeshStandardMaterial({ map: soilMap(), bumpMap: soilBump(), bumpScale: 2.2, roughness: 0.96, alphaMap: fade, transparent: true });
  const soil = add(new THREE.PlaneGeometry(40, 40, 1, 1), soilMat, 0, 0, 0, scene, false); soil.rotation.x = -Math.PI / 2;
  // alphaMap uses the uv transform of map; give the soil its own uv for the fade by drawing it on a second channel
  soil.geometry.setAttribute('uv1', soil.geometry.attributes.uv.clone()); soilMat.alphaMap.channel = 1;
  const loadTex = (name, repeat, srgb) => new Promise((ok) => new THREE.TextureLoader().load(assets + name, (t) => { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(repeat, repeat); t.anisotropy = 8; if (srgb) t.colorSpace = THREE.SRGBColorSpace; ok(t); }, undefined, () => ok(null)));
  Promise.all([loadTex('brown_mud_leaves_01_diff_2k.jpg', 14, true), loadTex('brown_mud_leaves_01_nor_gl_2k.jpg', 14), loadTex('brown_mud_leaves_01_rough_2k.jpg', 14)]).then(([d, n, r]) => {
    if (!d) return;                                   // no assets: keep the drawn soil
    Object.assign(soilMat, { map: d, normalMap: n, roughnessMap: r, bumpMap: null, roughness: 1 }); soilMat.normalScale.set(1.4, 1.4); soilMat.color.setScalar(0.8); soilMat.needsUpdate = true;
  });
  const frost = add(new THREE.PlaneGeometry(40, 40), new THREE.MeshStandardMaterial({ map: frostMap(), transparent: true, opacity: 0, roughness: 0.6, depthWrite: false }), 0, 0.004, 0, scene, false); frost.rotation.x = -Math.PI / 2;

  // raised beds with young lettuce, rows of leaves (double-sided alpha cards)
  const leafMat = new THREE.MeshStandardMaterial({ map: leafTex(), alphaTest: 0.4, side: THREE.DoubleSide, roughness: 0.7 });
  const leafGeo = new THREE.PlaneGeometry(0.22, 0.26); leafGeo.translate(0, 0.13, 0);
  for (const [bz, len] of [[-2.2, 11], [-0.6, 11]]) {
    for (const s of [-1, 1]) { const b = add(new THREE.BoxGeometry(len, 0.18, 0.05), M.wood, 0.2, 0.09, bz + s * 0.55); b.castShadow = true; }
    const bedMat = new THREE.MeshStandardMaterial({ map: soilMap(), roughness: 1, color: 0x8a7a68 });
    add(new THREE.BoxGeometry(len, 0.16, 1.05), bedMat, 0.2, 0.08, bz, scene, false);
    Promise.all([loadTex('dirt_diff_2k.jpg', 1, true), loadTex('dirt_nor_gl_2k.jpg', 1), loadTex('dirt_rough_2k.jpg', 1)]).then(([d, n, r]) => {
      if (!d) return;
      for (const t of [d, n, r]) t.repeat.set(len / 1.6, 0.6);
      Object.assign(bedMat, { map: d, normalMap: n, roughnessMap: r }); bedMat.color.setScalar(0.75); bedMat.needsUpdate = true;
    });
    for (let i = 0; i < 26; i++) for (const r of [-0.25, 0.25]) {
      const plant = new THREE.Group(); plant.position.set(-5 + i * 0.41 + rnd() * 0.06, 0.16, bz + r + rnd() * 0.06); scene.add(plant);
      const n = 6 + ((rnd() * 4) | 0);
      for (let k = 0; k < n; k++) { const l = new THREE.Mesh(leafGeo, leafMat); l.rotation.set(-0.5 - rnd() * 0.6, (k / n) * Math.PI * 2 + rnd() * 0.4, 0, 'YXZ'); l.scale.setScalar(0.8 + rnd() * 0.5); l.castShadow = true; plant.add(l); }
    }
  }

  // polytunnel: galvanized hoops, purlin, ground anchors, the film
  const hoopR = 3.6, tunnelZ = -1.1;
  for (let i = 0; i < 7; i++) {
    const x = -6 + i * 2;
    const pts = []; for (let a = 0; a <= 40; a++) { const t = (a / 40) * Math.PI; pts.push(new THREE.Vector3(x, Math.sin(t) * 3.1, tunnelZ + Math.cos(t) * hoopR)); }
    add(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 80, 0.03, 8), M.zinc);
    for (const s of [-1, 1]) add(new THREE.CylinderGeometry(0.045, 0.045, 0.3, 10), M.zinc, x, 0.12, tunnelZ + s * hoopR);
  }
  add(new THREE.CylinderGeometry(0.025, 0.025, 12, 8), M.zinc, 0, 3.1, tunnelZ).rotation.z = Math.PI / 2;
  // the film: the upper half of a cylinder lying along x (after rotateZ, y = sin θ, so θ in [0, π] is the top)
  const fg = new THREE.CylinderGeometry(1, 1, 12.4, 48, 1, true, 0, Math.PI); fg.rotateZ(Math.PI / 2);
  const film = new THREE.Mesh(fg, M.film); film.scale.set(1, 3.1, hoopR); film.position.set(0, 0, tunnelZ); scene.add(film);

  // the irrigation pipe on posts, heat-trace cable along its top, aluminium tape every half metre, insulation end
  const pipeY = 0.42, pipeZ = 1.55, pipeR = 0.075;
  const pipe = add(new THREE.CylinderGeometry(pipeR, pipeR, 12, 32), M.hdpe, 0, pipeY, pipeZ); pipe.rotation.z = Math.PI / 2;
  const trace = add(new THREE.BoxGeometry(12, 0.012, 0.03), M.trace, 0, pipeY + pipeR + 0.006, pipeZ);
  for (let i = 0; i < 24; i++) { const t = add(new THREE.CylinderGeometry(pipeR + 0.004, pipeR + 0.004, 0.05, 32, 1, true), M.tape, -5.8 + i * 0.5, pipeY, pipeZ); t.rotation.z = Math.PI / 2; }
  for (let i = 0; i < 6; i++) {
    const x = -5.5 + i * 2.2;
    add(new THREE.CylinderGeometry(0.028, 0.028, pipeY, 10), M.zinc, x, pipeY / 2, pipeZ + 0.12);
    const clip = add(new THREE.TorusGeometry(pipeR + 0.012, 0.012, 8, 24, Math.PI * 1.3), M.zinc, x, pipeY, pipeZ); clip.rotation.y = Math.PI / 2;
  }
  const frostPipe = add(new THREE.CylinderGeometry(pipeR + 0.006, pipeR + 0.006, 12, 32), new THREE.MeshStandardMaterial({ map: frostMap(), transparent: true, opacity: 0, roughness: 0.5, depthWrite: false }), 0, pipeY, pipeZ, scene, false);
  frostPipe.rotation.z = Math.PI / 2;
  // a tap riser at the end
  add(new THREE.CylinderGeometry(pipeR, pipeR, 0.6, 24), M.hdpe, 5.9, pipeY + 0.3, pipeZ);
  add(new THREE.CylinderGeometry(0.05, 0.05, 0.12, 6), new THREE.MeshStandardMaterial({ color: 0x2a62c9, roughness: 0.4 }), 5.9, pipeY + 0.66, pipeZ);
  const glow = new THREE.PointLight(0xff6a20, 0, 3.2, 1.8); glow.position.set(-1.6, pipeY + 0.25, pipeZ + 0.1); scene.add(glow);
  const glow2 = glow.clone(); glow2.position.x = 2; scene.add(glow2);

  // the field probe: stake, clear-lid IP65 box, Pico + SSD1306 inside, cable glands, thermocouple to a pipe clamp
  const probe = new THREE.Group(); probe.position.set(-3.0, 0, 2.35); probe.rotation.y = 0.18; scene.add(probe);
  add(new THREE.BoxGeometry(0.035, 1.1, 0.035), M.zinc, 0, 0.55, -0.07, probe);
  add(new THREE.BoxGeometry(0.2, 0.02, 0.06), M.zinc, 0, 0.98, -0.05, probe);
  const box = new THREE.Group(); box.position.set(0, 1.08, 0); probe.add(box);
  // an open tray (back and four walls) so the board shows through the clear lid
  add(new RoundedBoxGeometry(0.34, 0.26, 0.012, 3, 0.005), M.abs, 0, 0, -0.054, box);
  for (const [w, h, x, y] of [[0.34, 0.014, 0, 0.123], [0.34, 0.014, 0, -0.123], [0.014, 0.26, 0.163, 0], [0.014, 0.26, -0.163, 0]]) add(new THREE.BoxGeometry(w, h, 0.11), M.abs, x, y, 0, box);
  add(new RoundedBoxGeometry(0.30, 0.22, 0.004, 2, 0.002), new THREE.MeshStandardMaterial({ map: pcbTex(), roughness: 0.6 }), 0, 0, 0.022, box);
  add(new THREE.BoxGeometry(0.045, 0.045, 0.01), new THREE.MeshStandardMaterial({ color: 0x111316, roughness: 0.4 }), -0.09, -0.03, 0.028, box); // RP2040
  add(new THREE.BoxGeometry(0.03, 0.02, 0.012), M.steel, -0.135, 0.02, 0.03, box);                                                         // micro-USB
  add(new THREE.BoxGeometry(0.13, 0.09, 0.006), new THREE.MeshStandardMaterial({ color: 0x1a3d8f, roughness: 0.5 }), 0.06, 0.03, 0.033, box); // OLED module PCB
  const oledTex = new THREE.CanvasTexture(oled ?? document.createElement('canvas')); oledTex.magFilter = THREE.NearestFilter; oledTex.colorSpace = THREE.SRGBColorSpace;
  const oledGlass = add(new THREE.PlaneGeometry(0.11, 0.055), new THREE.MeshBasicMaterial({ map: oledTex, toneMapped: false }), 0.06, 0.032, 0.0365, box, false);
  const probeLed = add(new THREE.SphereGeometry(0.005, 10, 8), new THREE.MeshStandardMaterial({ color: 0x0b2010, emissive: 0x4dff90, emissiveIntensity: 3 }), -0.04, -0.08, 0.03, box, false);
  const lidMesh = add(new RoundedBoxGeometry(0.345, 0.265, 0.012, 4, 0.005), M.lid, 0, 0, 0.061, box, false);
  for (const gx of [-0.08, 0, 0.08]) add(new THREE.CylinderGeometry(0.014, 0.017, 0.04, 12), M.rubber, gx, -0.145, 0, box);
  add(new THREE.PlaneGeometry(0.12, 0.03), new THREE.MeshStandardMaterial({ map: labelTex(['PROBE-01', 'pipe frost guard'], 256, 64), roughness: 0.6 }), -0.07, 0.085, 0.026, box, false);
  probe.updateMatrixWorld();
  const tcStart = probe.localToWorld(new THREE.Vector3(-0.08, 1.08 - 0.16, 0));
  const clampX = -3.1;
  add(new THREE.CylinderGeometry(pipeR + 0.008, pipeR + 0.008, 0.035, 32), M.steel, clampX, pipeY, pipeZ).rotation.z = Math.PI / 2;
  const tcCurve = new THREE.CatmullRomCurve3([tcStart, tcStart.clone().add(new THREE.Vector3(0, -0.35, 0.05)), new THREE.Vector3(clampX + 0.05, pipeY + 0.35, pipeZ + 0.25), new THREE.Vector3(clampX, pipeY + pipeR + 0.01, pipeZ + 0.03)]);
  const tcWire = add(new THREE.TubeGeometry(tcCurve, 40, 0.0045, 6), M.tc);

  // the gateway: outdoor steel cabinet on a post, Pi touch screen in the door window, antenna, glands, yard lamp
  const cab = new THREE.Group(); cab.position.set(3.75, 0, 0.35); cab.rotation.y = -0.42; scene.add(cab);
  add(new THREE.BoxGeometry(0.09, 1.95, 0.09), M.zinc, 0, 0.975, -0.2, cab);
  add(new RoundedBoxGeometry(0.7, 0.85, 0.28, 3, 0.025), M.cabinet, 0, 1.45, 0, cab);
  add(new RoundedBoxGeometry(0.66, 0.81, 0.02, 2, 0.008), M.cabinet, 0, 1.45, 0.145, cab);
  const gwTex = new THREE.CanvasTexture(gwScreen ?? document.createElement('canvas')); gwTex.colorSpace = THREE.SRGBColorSpace; gwTex.anisotropy = 8;
  add(new THREE.BoxGeometry(0.5, 0.33, 0.012), new THREE.MeshStandardMaterial({ color: 0x0b0c0e, roughness: 0.3 }), 0, 1.56, 0.158, cab);
  const gwGlass = add(new THREE.PlaneGeometry(0.46, 0.276), new THREE.MeshBasicMaterial({ map: gwTex, toneMapped: false }), 0, 1.56, 0.1645, cab, false);
  add(new THREE.PlaneGeometry(0.5, 0.33), new THREE.MeshPhysicalMaterial({ color: 0xffffff, roughness: 0.04, transparent: true, opacity: 0.12, metalness: 0 }), 0, 1.56, 0.167, cab, false);
  add(new THREE.BoxGeometry(0.04, 0.12, 0.03), M.rubber, 0.29, 1.4, 0.17, cab);  // handle
  add(new THREE.PlaneGeometry(0.3, 0.075), new THREE.MeshStandardMaterial({ map: labelTex(['GATEWAY · 网关', 'Raspberry Pi · 24 V DC'], 512, 128), roughness: 0.6 }), -0.12, 1.21, 0.157, cab, false);
  const gwLed = add(new THREE.SphereGeometry(0.009, 10, 8), new THREE.MeshStandardMaterial({ color: 0x0b2010, emissive: 0x4dff90, emissiveIntensity: 3 }), 0.24, 1.21, 0.158, cab, false);
  add(new THREE.CylinderGeometry(0.008, 0.012, 0.42, 8), M.rubber, 0.26, 2.08, 0, cab);
  for (const gx of [-0.18, -0.06, 0.06]) add(new THREE.CylinderGeometry(0.02, 0.024, 0.05, 12), M.rubber, gx, 1.0, 0.02, cab);
  // yard lamp
  add(new THREE.CylinderGeometry(0.035, 0.045, 3.4, 10), M.zinc, 4.25, 1.7, -1.2);
  add(new THREE.BoxGeometry(0.05, 0.05, 0.5), M.zinc, 4.1, 3.38, -1.0);
  const lampHead = add(new RoundedBoxGeometry(0.3, 0.07, 0.2, 2, 0.02), M.rubber, 3.95, 3.36, -0.85);
  add(new THREE.PlaneGeometry(0.26, 0.16), new THREE.MeshBasicMaterial({ color: 0xffe2b0, toneMapped: false }), 3.95, 3.322, -0.85, scene, false).rotation.x = Math.PI / 2;
  cab.updateMatrixWorld();

  // the serial cable from the probe's gland down the stake, along the ground, up into the cabinet
  const a = probe.localToWorld(new THREE.Vector3(0.08, 1.08 - 0.165, 0)), b = cab.localToWorld(new THREE.Vector3(0.06, 0.975, 0.02));
  const cablePath = new THREE.CatmullRomCurve3([a, probe.localToWorld(new THREE.Vector3(0.05, 0.6, -0.04)), probe.localToWorld(new THREE.Vector3(0.05, 0.03, 0.05)),
    new THREE.Vector3(-0.6, 0.02, 2.1), new THREE.Vector3(1.6, 0.02, 1.25), cab.localToWorld(new THREE.Vector3(0.05, 0.03, -0.12)), cab.localToWorld(new THREE.Vector3(0.06, 0.6, -0.16)), b], false, 'catmullrom', 0.3);
  add(new THREE.TubeGeometry(cablePath, 240, 0.009, 8), M.cable);

  // snow, soft round flakes that fall and drift
  const flakes = 1400, fpos = new Float32Array(flakes * 3);
  for (let i = 0; i < flakes; i++) { fpos[i * 3] = (rnd() - 0.5) * 22; fpos[i * 3 + 1] = rnd() * 7; fpos[i * 3 + 2] = (rnd() - 0.5) * 16 + 1; }
  const snowGeo = new THREE.BufferGeometry(); snowGeo.setAttribute('position', new THREE.BufferAttribute(fpos, 3));
  const snow = new THREE.Points(snowGeo, new THREE.PointsMaterial({ map: dotSprite(), size: 0.045, transparent: true, opacity: 0, depthWrite: false, color: 0xeaf3ff }));
  scene.add(snow);

  // data on the cable: readings up to the gateway, commands back
  const pulses = [], pulseGeo = new THREE.SphereGeometry(0.022, 12, 10);
  const PULSE = { up: 0x6fd8ff, down: 0xffb547, bad: 0xff4d64 };
  function pulse(kind = 'up') { const m = new THREE.Mesh(pulseGeo, new THREE.MeshBasicMaterial({ color: PULSE[kind], toneMapped: false })); scene.add(m); pulses.push({ m, back: kind === 'down', t0: performance.now() }); }

  // selection highlight and camera framing per device
  const ring = new THREE.Mesh(new THREE.RingGeometry(0.42, 0.45, 64), new THREE.MeshBasicMaterial({ color: 0x6fd8ff, transparent: true, opacity: 0.0, toneMapped: false, depthWrite: false })); ring.rotation.x = -Math.PI / 2; ring.position.y = 0.01; scene.add(ring);
  const VIEWS = {
    site: { pos: new THREE.Vector3(-4.6, 3.9, 8.4), target: new THREE.Vector3(0.5, 0.75, 0.9) },
    probe: { pos: probe.localToWorld(new THREE.Vector3(0.25, 1.25, 0.95)), target: probe.localToWorld(new THREE.Vector3(0, 1.05, 0)) },
    gw: { pos: cab.localToWorld(new THREE.Vector3(0.15, 1.65, 1.35)), target: cab.localToWorld(new THREE.Vector3(0, 1.5, 0)) },
    pipe: { pos: new THREE.Vector3(-3.4, 1.0, 3.2), target: new THREE.Vector3(-3.0, pipeY, pipeZ) },
  };
  let view = 'site', glide = 1;
  camera.position.copy(VIEWS.site.pos); controls.target.copy(VIEWS.site.target);
  controls.addEventListener('start', () => { glide = 0; });
  function focus(v) { if (!VIEWS[v]) return; view = v; glide = 1; }
  // for frame-by-frame capture: put the camera k of the way from one view to another, no inertia
  function pose(from, to, k = 1) {
    const a = VIEWS[from] ?? VIEWS.site, b = VIEWS[to] ?? a, e = k * k * (3 - 2 * k);
    glide = 0; view = to;
    camera.position.copy(a.pos).lerp(b.pos, e); controls.target.copy(a.target).lerp(b.target, e);
    camera.lookAt(controls.target); controls.update();
  }

  const ray = new THREE.Raycaster(), ndc = new THREE.Vector2();
  const pickables = [[probe, 'probe'], [cab, 'gw'], [pipe, 'pipe'], [trace, 'pipe']];
  canvas.addEventListener('click', (e) => {
    const r = canvas.getBoundingClientRect(); ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1); ray.setFromCamera(ndc, camera);
    for (const hit of ray.intersectObjects(pickables.map((p) => p[0]), true)) { const found = pickables.find(([o]) => o === hit.object || o.getObjectById(hit.object.id)); if (found) { onPick?.(found[1]); return; } }
  });

  // post-processing: bloom for screens, LEDs and the heat-trace glow
  const composer = new EffectComposer(renderer);
  composer.addPass(new RenderPass(scene, camera));
  const bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.55, 0.5, 0.82); composer.addPass(bloom);
  composer.addPass(new OutputPass());

  function resize() {
    const w = canvas.clientWidth, h = canvas.clientHeight; if (!w || !h) return;
    renderer.setSize(w, h, false); composer.setSize(w, h); camera.aspect = w / h; camera.fov = w / h < 1.1 ? 52 : 36; camera.updateProjectionMatrix();
  }
  new ResizeObserver(resize).observe(canvas); resize();

  let state = { air: 5, pipe: 6, heat: false, alive: true, probeOk: true, selected: null };
  function set(next) {
    state = { ...state, ...next };
    const freeze = Math.max(0, Math.min(1, (1 - state.air) / 5));
    frost.material.opacity = freeze * 0.42;
    frostPipe.material.opacity = Math.max(0, Math.min(0.85, (0.8 - state.pipe) / 3));
    snow.material.opacity = state.air < 1.5 ? Math.min(0.85, (1.5 - state.air) / 3) : 0;
    M.trace.emissiveIntensity = state.heat ? 1.6 : 0; glow.intensity = glow2.intensity = state.heat ? 1.6 : 0;
    gwLed.material.emissive.set(state.alive ? 0x4dff90 : 0xff3b4f);
    tcWire.visible = state.probeOk !== false;
    const sel = { probe: probe.position, gw: cab.position, pipe: new THREE.Vector3(clampX, 0, pipeZ) }[state.selected];
    if (sel) { ring.position.set(sel.x, 0.012, sel.z); ring.material.opacity = 0.75; } else ring.material.opacity = 0;
  }
  function screensChanged() { oledTex.needsUpdate = true; gwTex.needsUpdate = true; }

  let last = performance.now();
  function frame(now) {
    requestAnimationFrame(frame);
    const dt = Math.min(0.05, (now - last) / 1000); last = now;
    if (glide > 0) { const v = VIEWS[view], k = 1 - Math.pow(0.0015, dt); camera.position.lerp(v.pos, k); controls.target.lerp(v.target, k); if (camera.position.distanceTo(v.pos) < 0.01) glide = 0; }
    controls.update();
    if (snow.material.opacity > 0) { const p = snowGeo.attributes.position.array; for (let i = 0; i < flakes; i++) { p[i * 3 + 1] -= dt * (0.35 + (i % 7) * 0.05); p[i * 3] += Math.sin(now / 900 + i) * dt * 0.05; if (p[i * 3 + 1] < 0) p[i * 3 + 1] = 7; } snowGeo.attributes.position.needsUpdate = true; }
    for (let i = pulses.length - 1; i >= 0; i--) { const q = pulses[i], t = Math.max(0, (now - q.t0) / 900); if (t >= 1) { scene.remove(q.m); pulses.splice(i, 1); continue; } q.m.position.copy(cablePath.getPointAt(q.back ? 1 - t : t)); }
    probeLed.material.emissiveIntensity = now % 1500 < 110 ? 6 : 0.4;
    if (state.heat) M.trace.emissiveIntensity = 1.4 + Math.sin(now / 700) * 0.25;
    ring.rotation.z += dt * 0.4;
    composer.render();
  }
  requestAnimationFrame(frame);
  set({});
  function renderNow() { controls.update(); composer.render(); }   // capture renders the frame it is about to shoot
  return { set, pulse, focus, pose, renderNow, screensChanged, get view() { return view; } };
}
