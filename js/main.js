import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { LightPass, createMirror } from './post.js';
import { loadTextures } from './textures.js';
import { U, terrainHeight, clamp, smoothstep, setCoast, DIVE_ZONE } from './shared.js';
import { createWorld } from './world.js';
import { createCreatures } from './creatures.js';
import { createDiver, createDiverFromGLTF } from './diver.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { DiveAudio } from './audio.js';
import { SPECIES, SPECIES_ORDER } from './species.js';
import { createSpecimenViewer } from './specimen.js';
import { createNav } from './nav.js';
import { entryPresets, planEntry, createEntryScene, diveFlag } from './entry.js';
import { TOUCH, stick, camStick, initTouch, goLandscape } from './touch.js';
// texto de ayuda según el dispositivo: tecla en computador, botón en el teléfono
const kb = (key, touch) => (TOUCH ? touch : key);

const $ = (id) => document.getElementById(id);

// ---------------- Render ----------------
const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
renderer.setSize(innerWidth, innerHeight);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.1;
$('app').appendChild(renderer.domElement);

const scene = new THREE.Scene();
const FOG_SHALLOW = new THREE.Color(0x2e6c66), FOG_DEEP = new THREE.Color(0x061f23), FOG_HALO = new THREE.Color(0x4f7b5f);
scene.fog = new THREE.FogExp2(FOG_SHALLOW.clone(), 0.042);
scene.background = scene.fog.color;
const camera = new THREE.PerspectiveCamera(72, innerWidth / innerHeight, 0.04, 400);
camera.rotation.order = 'YXZ';

// Mapa de entorno submarino (degradado) para reflejos del equipo metálico
const pmrem = new THREE.PMREMGenerator(renderer);
let envBelow = null, envAbove = null;
{
  const envScene = new THREE.Scene();
  const sky = new THREE.Mesh(new THREE.SphereGeometry(10, 32, 16), new THREE.ShaderMaterial({
    side: THREE.BackSide,
    vertexShader: 'varying vec3 vP; void main(){ vP = position; gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.0); }',
    fragmentShader: 'varying vec3 vP; void main(){ float h = normalize(vP).y; vec3 c = mix(vec3(0.02,0.08,0.09), vec3(0.25,0.55,0.55), smoothstep(-0.4,0.6,h)); c += vec3(1.0,1.0,0.9)*pow(max(h,0.0),24.0)*2.5; gl_FragColor = vec4(c,1.0); }',
  }));
  envScene.add(sky);
  envBelow = scene.environment = pmrem.fromScene(envScene, 0.02).texture;
  scene.environmentIntensity = 0.5;
}
const hemi = new THREE.HemisphereLight(0x8fd0c8, 0x0a1a1c, 1.1); scene.add(hemi);
const sun = new THREE.DirectionalLight(0xd6f0e8, 1.8); sun.position.copy(U.uSunDir.value).multiplyScalar(50); scene.add(sun);
const torchLight = new THREE.SpotLight(0xfff1dc, 0, 30, 0.36, 0.5, 1.3); scene.add(torchLight, torchLight.target);

// Postproceso: deformación de lente, aberración cromática en los bordes y viñeta
const composer = new EffectComposer(renderer);
// el búfer de profundidad de la escena queda disponible para la oclusión y los rayos de sol
for (const rt of [composer.renderTarget1, composer.renderTarget2]) rt.depthTexture = new THREE.DepthTexture(rt.width, rt.height, THREE.UnsignedIntType);
composer.addPass(new RenderPass(scene, camera));
const lightPass = new LightPass(camera);
composer.addPass(lightPass);
const bloom = new UnrealBloomPass(new THREE.Vector2(innerWidth, innerHeight), 0.32, 0.55, 1.6);
composer.addPass(bloom);
composer.addPass(new OutputPass());
const fx = new ShaderPass({
  uniforms: { tDiffuse: { value: null }, uTime: { value: 0 }, uFP: { value: 1 }, uRes: { value: new THREE.Vector2(innerWidth, innerHeight) }, uFog: { value: 0 }, uFlood: { value: 0 } },
  vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.0); }',
  fragmentShader: /* glsl */`
    uniform sampler2D tDiffuse; uniform float uTime; uniform float uFP; uniform vec2 uRes; uniform float uFog; uniform float uFlood; varying vec2 vUv;
    float h(vec2 p){ return fract(sin(dot(p, vec2(12.9898,78.233))) * 43758.5453); }
    float vn(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f);
      return mix(mix(h(i), h(i+vec2(1,0)), f.x), mix(h(i+vec2(0,1)), h(i+vec2(1,1)), f.x), f.y); }
    void main(){
      vec2 uv = vUv;
      uv += vec2(sin(uv.y*16.0 + uTime*1.2), cos(uv.x*13.0 + uTime*1.0)) * 0.0009;
      vec2 c = uv - 0.5; float r2 = dot(c, c);
      uv = 0.5 + c * (1.0 - uFP * 0.07 * r2);
      float ca = (0.0012 + uFP * 0.0045) * r2 * 4.0;
      vec3 col = vec3(texture2D(tDiffuse, uv + c*ca).r, texture2D(tDiffuse, uv).g, texture2D(tDiffuse, uv - c*ca).b);
      // condensación en el visor: crece desde los bordes, con manchas irregulares
      vec2 ca2 = c * vec2(uRes.x / uRes.y, 1.0);
      float edgeR = length(ca2) + (vn(vUv * vec2(7.0, 5.0)) - 0.5) * 0.28 + (vn(vUv * 23.0) - 0.5) * 0.08 + smoothstep(0.0, -0.5, c.y) * 0.18;
      float fogK = uFP * clamp(uFog * smoothstep(0.62 - uFog * 0.3, 0.98 - uFog * 0.25, edgeR) * 1.3, 0.0, 0.92);
      // agua dentro de la máscara al vaciarla: sube un nivel y se va
      float wl = uFlood * 0.9 - vUv.y - sin(vUv.x * 18.0 + uTime * 6.0) * 0.012;
      float flood = uFP * step(0.001, uFlood) * smoothstep(-0.01, 0.02, wl);
      float meniscus = uFP * step(0.001, uFlood) * (1.0 - smoothstep(0.0, 0.012, abs(wl)));
      if (max(fogK, flood) > 0.002) {
        vec2 o1 = vec2(0.012, 0.0), o2 = vec2(0.0, 0.015);
        if (flood > 0.0) uv += vec2(sin(vUv.y * 40.0 + uTime * 5.0), cos(vUv.x * 30.0 + uTime * 4.0)) * 0.012 * flood;
        vec3 bl = (texture2D(tDiffuse, uv + o1).rgb + texture2D(tDiffuse, uv - o1).rgb + texture2D(tDiffuse, uv + o2).rgb + texture2D(tDiffuse, uv - o2).rgb
                 + texture2D(tDiffuse, uv + o1 * 2.3 + o2).rgb + texture2D(tDiffuse, uv - o1 * 2.3 - o2).rgb) / 6.0;
        col = mix(col, bl * 0.85 + vec3(0.2, 0.25, 0.25) * fogK, fogK);
        col = mix(col, texture2D(tDiffuse, uv).rgb * vec3(0.75, 0.95, 1.0) + 0.05, flood * 0.9);
      }
      col += meniscus * 0.35;
      col *= mix(1.0, smoothstep(0.95, 0.3, length(c) * 1.15), 0.5 + uFP * 0.2);
      col += (h(vUv * uRes + fract(uTime) * 100.0) - 0.5) * 0.03;
      // marco de la máscara: se dibuja aquí (no con SVG) para que sea opaco en todos los navegadores
      // y se adapte a la forma de la pantalla, con los cuatro bordes y la nariz siempre a la vista
      if (uFP > 0.001) {
        float asp = uRes.x / uRes.y;
        vec2 p = (vUv - 0.5) * vec2(asp, 1.0);              // en altos de pantalla, y hacia arriba
        float mx = min(0.15, asp * 0.075), mt = 0.075, mb = 0.115;
        float hw = asp * 0.5 - mx, hh = 0.5 - (mt + mb) * 0.5;
        vec2 q = p - vec2(0.0, (mb - mt) * 0.5);
        q.x *= 1.0 + q.y * 0.06;                             // el cristal se ensancha un poco hacia abajo
        float rad = min(0.24, min(hw, hh) * 0.8);
        vec2 b = abs(q) - vec2(hw, hh) + rad;
        float dWin = length(max(b, 0.0)) + min(max(b.x, b.y), 0.0) - rad;
        float nw = min(0.25, asp * 0.27), nh = 0.15;         // bolsillo de la nariz
        float dNose = (length((p - vec2(0.0, -0.5 + mb - 0.01)) / vec2(nw, nh)) - 1.0) * min(nw, nh);
        float kk = 0.05, hk = clamp(0.5 + 0.5 * (dWin + dNose) / kk, 0.0, 1.0);
        float d = mix(-dNose, dWin, hk) + kk * hk * (1.0 - hk); // > 0 fuera del cristal
        // sombra interior del faldón y reflejo fino en el canto del cristal
        col *= 1.0 - uFP * 0.5 * smoothstep(-0.13, 0.0, d);
        float rim = exp(-pow((d + 0.009) / 0.004, 2.0)) * (0.05 + 0.09 * vUv.y);
        float frame = smoothstep(-0.006, 0.02, d);
        vec3 rubber = vec3(0.012, 0.016, 0.018) + vec3(0.02, 0.03, 0.032) * smoothstep(0.0, 0.08, d) * smoothstep(0.2, -0.5, p.y) * 0.6;
        col = mix(col + rim * uFP, rubber, frame * uFP);
      }
      gl_FragColor = vec4(col, 1.0);
    }`,
});
composer.addPass(fx);

// ---------------- Modelos de Blender ----------------
async function loadModels() {
  const loader = new GLTFLoader();
  const get = (url) => loader.loadAsync(url).catch((e) => { console.warn('No se pudo cargar', url, e); return null; });
  const [fish, algae, diver, inverts, centolla, reef, port] = await Promise.all(['fish', 'algae', 'diver', 'inverts', 'centolla', 'reef', 'port'].map((n) => get(`models/${n}.glb`)));
  return { fish, algae, diver, inverts, centolla, reef, port };
}
const [models, tex] = await Promise.all([loadModels(), loadTextures(renderer)]);
models.tex = tex;
// costa real de Puerto Cisnes (OpenStreetMap): moldea el fondo y el mapa
models.coast = await fetch('data/cisnes.json').then((r) => r.json()).catch((e) => { console.warn('Sin datos de costa', e); return null; });
setCoast(models.coast);

// ---------------- Mundo ----------------
const world = createWorld(scene, models);
// sobre el agua, la luz ambiente y los reflejos salen del mismo cielo HDRI del domo
{
  const envScene = new THREE.Scene();
  envScene.add(new THREE.Mesh(new THREE.SphereGeometry(10, 48, 24), world.above.skyMat));
  envAbove = pmrem.fromScene(envScene, 0.01, 0.1, 100).texture;
}
// calidad gráfica (G): oclusión, rayos volumétricos, resplandor y reflejo real; en baja, lo de antes
const mirror = createMirror(renderer, scene, camera);
mirror.hide(world.surface);
mirror.setSize(innerWidth, innerHeight, renderer.getPixelRatio());
// en teléfonos parte en calidad baja (más fluido); se puede subir con el botón de gráficos
const savedQ = localStorage.getItem('buceo-calidad');
let hiQ = savedQ ? savedQ !== 'baja' : !TOUCH;
function setQuality(v) {
  hiQ = v; localStorage.setItem('buceo-calidad', v ? 'alta' : 'baja');
  lightPass.enabled = v; bloom.enabled = v; world.setLowRays(!v);
}
setQuality(hiQ);
const creatures = createCreatures(scene, models);
const diver = models.diver ? createDiverFromGLTF(models.diver) : createDiver();
scene.add(diver.root);
const audio = new DiveAudio();
const nav = createNav({ world, creatures, coast: models.coast, start: { x: 12, y: -6.5, z: 3 }, isLogged: (k) => logged.has(k) });
const specimen = createSpecimenViewer($('specimen'), (sp) => {
  const w = world.specimens[sp];
  return w ? { ...w, kind: 'sessile' } : creatures.specimen(sp);
});

// ---------------- Burbujas del regulador ----------------
const MAXB = 320;
const bubbleMat = new THREE.ShaderMaterial({
  transparent: true, depthWrite: false,
  uniforms: { uCamPos: U.uCamPos },
  vertexShader: `varying vec3 vN; varying vec3 vW;
    void main(){ vec4 wp = modelMatrix*instanceMatrix*vec4(position,1.0); vW = wp.xyz; vN = normalize(mat3(modelMatrix)*mat3(instanceMatrix)*normal); gl_Position = projectionMatrix*viewMatrix*wp; }`,
  fragmentShader: `uniform vec3 uCamPos; varying vec3 vN; varying vec3 vW;
    void main(){ vec3 V = normalize(uCamPos - vW); float f = pow(1.0 - abs(dot(normalize(vN), V)), 2.2);
      float hl = pow(max(dot(normalize(vN), normalize(vec3(0.3,0.9,0.2))), 0.0), 30.0);
      float near = smoothstep(0.12, 0.45, length(uCamPos - vW));
      gl_FragColor = vec4(vec3(0.82,1.0,0.97)*(0.25+f*1.3) + hl, (0.08 + f*0.7 + hl) * near); }`,
});
const bubbles = new THREE.InstancedMesh(new THREE.SphereGeometry(1, 12, 8), bubbleMat, MAXB);
bubbles.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
bubbles.frustumCulled = false;
scene.add(bubbles);
const B = Array.from({ length: MAXB }, () => ({ alive: false, p: new THREE.Vector3(), v: new THREE.Vector3(), r: 0, ph: 0 }));
let bIdx = 0;
function spawnBubble(origin, side, scale = 1) {
  const b = B[bIdx]; bIdx = (bIdx + 1) % MAXB;
  b.alive = true; b.p.copy(origin).add(new THREE.Vector3((Math.random() - 0.5) * 0.04, 0, (Math.random() - 0.5) * 0.04));
  b.v.copy(side).multiplyScalar((Math.random() < 0.5 ? -1 : 1) * (0.45 + Math.random() * 0.45));
  b.v.y = 0.3 + Math.random() * 0.4;
  b.r = (0.003 + Math.pow(Math.random(), 3) * (mode === 'fp' ? 0.018 : 0.03)) * scale; b.ph = Math.random() * 6.28;
}
const _bm = new THREE.Matrix4(), _bq = new THREE.Quaternion(), _bs = new THREE.Vector3();
function updateBubbles(dt, t) {
  let n = 0;
  for (const b of B) {
    if (!b.alive) continue;
    b.v.y = Math.min(b.v.y + dt * 1.2, 0.9 + b.r * 12);
    b.v.x *= 1 - dt * 1.8; b.v.z *= 1 - dt * 1.8;
    b.p.addScaledVector(b.v, dt);
    b.p.x += Math.sin(t * 9 + b.ph) * dt * 0.08; b.p.z += Math.cos(t * 8 + b.ph) * dt * 0.08;
    b.r *= 1 + dt * 0.03; // se expanden al bajar la presión
    if (b.p.y > -0.05) { b.alive = false; continue; }
    const wob = 1 + Math.sin(t * 20 + b.ph) * 0.12;
    _bs.set(b.r * wob, b.r * (b.r > 0.02 ? 0.65 : 1) / wob, b.r * wob);
    _bm.compose(b.p, _bq, _bs);
    bubbles.setMatrixAt(n++, _bm);
  }
  bubbles.count = n;
  bubbles.instanceMatrix.needsUpdate = true;
}

// ---------------- Estado del buzo ----------------
const START = new THREE.Vector3(12, -6.5, 3);
const BOUNDS = DIVE_ZONE;
const player = {
  pos: START.clone(), vel: new THREE.Vector3(),
  yaw: Math.PI / 2 + 0.25, pitch: -0.05, bodyYaw: Math.PI / 2, bodyPitch: 0, roll: 0,
  forward: new THREE.Vector3(), effort: 0,
};
const keys = new Set();
let mode = 'fp', tpDist = 4.2, fpBlend = 1;
let started = false, paused = false, lockedOnce = false, dragging = false;
let phase = 'brief'; // brief → pick (elegir punto) → entry (entrada al agua) → dive
let torchOn = false, muted = false, maskFog = 0, flood = 0;

const dive = { time: 0, max: 0, gas: 200, load: 0, prevDepth: 6.5, asc: 0, stop: 0, stopDone: false, hints: {} };
const breath = { phase: 'rest', timer: 0.6, buoy: 0 };

// ---------------- Entrada ----------------
addEventListener('keydown', (e) => {
  if (phase === 'entry' && ['Space', 'Enter', 'Escape'].includes(e.code)) { e.preventDefault(); entry.skip(); return; }
  if (!started) return;
  if (['Space', 'Tab'].includes(e.code)) e.preventDefault();
  if (nav.isOpen()) { if ((e.code === 'KeyM' || e.code === 'Escape') && !e.repeat) toggleMap(); return; }
  keys.add(e.code);
  if (e.repeat) return;
  action(e.code);
});
// acciones compartidas por el teclado y los botones táctiles
function action(code) {
  if (!started) return;
  if (nav.isOpen()) { if (code === 'KeyM') toggleMap(); return; }
  if (code === 'KeyR') clearMask();
  if (code === 'KeyC') setMode(mode === 'fp' ? 'tp' : 'fp');
  if (code === 'KeyE') interact();
  if (code === 'KeyL') setTorch(!torchOn);
  if (code === 'KeyB' || code === 'Tab') toggleLog();
  if (code === 'KeyM') toggleMap();
  if (code === 'KeyG') { setQuality(!hiQ); toast(hiQ ? 'Gráficos en calidad alta: sombras de contacto, rayos de sol, resplandor y reflejos' : 'Gráficos en calidad baja (más fluido en equipos modestos)'); $('t-gfx')?.classList.toggle('off', !hiQ); }
  if (code === 'KeyN') { muted = !muted; audio.master && audio.master.gain.setTargetAtTime(muted ? 0 : 0.9, audio.ctx.currentTime, 0.1); toast(muted ? 'Sonido desactivado' : 'Sonido activado'); $('t-snd')?.classList.toggle('off', muted); }
  if (code === 'KeyH') $('keys').classList.toggle('fade');
}
addEventListener('keyup', (e) => keys.delete(e.code));
addEventListener('blur', () => keys.clear());
const look = (dx, dy) => {
  player.yaw -= dx * 0.0022;
  player.pitch = clamp(player.pitch - dy * 0.0022, -1.35, 1.35);
};
addEventListener('mousemove', (e) => {
  if (!started || paused) return;
  if (document.pointerLockElement === renderer.domElement || dragging) look(e.movementX, e.movementY);
});
renderer.domElement.addEventListener('mousedown', () => {
  if (!started) return;
  dragging = true;
  if (document.pointerLockElement !== renderer.domElement) requestLock();
});
addEventListener('mouseup', () => (dragging = false));
addEventListener('wheel', (e) => { if (mode === 'tp' && !nav.isOpen()) tpDist = clamp(tpDist + Math.sign(e.deltaY) * 0.5, 2.2, 10); }, { passive: true });
function requestLock() { if (TOUCH) return; try { const p = renderer.domElement.requestPointerLock(); p?.catch?.(() => {}); } catch { /* sin pointer lock: se usa arrastre */ } }
document.addEventListener('pointerlockchange', () => {
  const locked = document.pointerLockElement === renderer.domElement;
  if (locked) { lockedOnce = true; setPaused(false); }
  else if (started && lockedOnce && !nav.isOpen()) setPaused(true);
});
$('pause').addEventListener('click', () => { setPaused(false); requestLock(); });
function setPaused(p) {
  paused = p; $('pause').classList.toggle('hidden', !p);
  if (p) audio.suspend(); else audio.resume();
}

$('go').addEventListener('click', () => {
  if (TOUCH) { goLandscape(); document.body.classList.add('playing'); }
  audio.init();
  $('start').classList.add('hidden');
  $('hud').classList.remove('hidden'); $('hud').classList.add('picking');
  phase = 'pick';
  nav.pickEntry({ presets: entryPresets(world), plan: (x, z) => planEntry(world, x, z), onConfirm: beginEntry });
});

// ---------------- Entrada al agua (tercera persona, desde la superficie) ----------------
const entry = createEntryScene({
  diver, camera,
  onSplash(x, z, k) {
    world.splash(x, z, k); audio.splash(k);
    for (let i = 0; i < 150; i++) spawnBubble(_o.set(x + (Math.random() - 0.5) * 1.6, -0.2 - Math.random() * 1.8, z + (Math.random() - 0.5) * 1.6), _v.set(Math.random() - 0.5, 0, Math.random() - 0.5).normalize(), 3 + Math.random() * 4);
  },
});
let entryPlan = null;
function beginEntry(plan) {
  requestLock();
  entryPlan = plan;
  if (plan.kind === 'boat') {
    world.port.addVessel('lancha_0', plan.boat.x, plan.boat.z, plan.boat.a, { name: 'Lancha de buceo' });
    diveFlag(scene, plan.boat.x, plan.boat.z, plan.boat.a);
  }
  START.set(plan.x, -3, plan.z);
  nav.setEntry(plan.x, plan.z, plan.label);
  $('hud').classList.remove('picking'); $('hud').classList.add('hidden');
  $('mask').classList.add('off'); diver.root.visible = true;
  mode = 'tp'; fpBlend = 0; fx.uniforms.uFP.value = 0;
  phase = 'entry';
  entry.start(plan);
  $('entry-cap').querySelector('b').textContent = plan.method;
  $('entry-cap').querySelector('span').textContent = plan.kind === 'pier' ? `${plan.place} · fondo ${plan.depth.toFixed(0)} m` : `Lancha de buceo · Canal Puyuhuapi · fondo ${plan.depth.toFixed(0)} m`;
  $('entry-cap').classList.remove('hidden');
}
function entryStep(dt, t) {
  const r = entry.update(dt);
  diver.animate(dt, t, 0, false);
  diver.root.updateMatrixWorld(true);
  camera.updateMatrixWorld();
  U.uCamPos.value.copy(camera.position);
  // ya bajo el agua: exhala por el regulador
  if (r && diver.root.position.y < -0.6 && Math.random() < dt * 40) { diver.exhaust.getWorldPosition(exhaustWorld); spawnBubble(exhaustWorld, _v.set(1, 0, 0)); }
  updateBubbles(dt, t);
  updateWater();
  world.update(dt, camera);
  creatures.update(dt, t, { pos: diver.root.position, forward: _v.set(0, 0, -1) });
  audio.update(Math.max(0, -camera.position.y));
  if (r?.done) finishEntry(r);
}
function finishEntry(r) {
  $('fade').classList.add('on');
  setTimeout(() => {
    player.pos.copy(r.pos); player.vel.set(0, 0, 0);
    player.yaw = player.bodyYaw = r.yaw; player.pitch = -0.08; player.bodyPitch = 0; player.roll = 0;
    dive.prevDepth = -r.pos.y;
    mode = 'fp'; fpBlend = 1; $('mask').classList.remove('off'); $('crosshair').classList.remove('hidden'); $('c-mode').textContent = 'FP';
    audio.setBreathLevel(1);
    $('hud').classList.remove('hidden'); $('entry-cap').classList.add('hidden');
    phase = 'dive'; started = true; document.body.classList.add('diving');
    $('fade').classList.remove('on');
    toast(`Inmersión iniciada · ${entryPlan.kind === 'pier' ? entryPlan.place : 'Canal Puyuhuapi'}`);
    setTimeout(() => toast(kb('Busca organismos y presiona E para observarlos', 'Joystick izquierdo para nadar, joystick derecho para mirar y toca 👁 para observar')), 2500);
    setTimeout(() => $('keys').classList.add('fade'), 16000);
  }, 450);
  phase = 'fading';
}

// ---------------- Mapa (como el de GTA: pausa la inmersión) ----------------
function toggleMap() {
  const open = !nav.isOpen();
  nav.setOpen(open); keys.clear();
  if (open) { audio.suspend(); if (document.pointerLockElement) document.exitPointerLock(); }
  else { audio.resume(); requestLock(); }
}
// Vaciar la máscara: exhalar por la nariz empujando el agua y la condensación
function clearMask() {
  if (mode !== 'fp' || flood > 0) return;
  flood = 0.001; audio.exhale(1.3, 0.9);
  for (let i = 0; i < 40; i++) spawnBubble(_o.copy(camera.position).addScaledVector(player.forward, 0.15).add(_v.set(0, -0.12, 0)), right);
}

// ---------------- Cámara y modos ----------------
function setMode(m) {
  mode = m;
  $('mask').classList.toggle('off', m !== 'fp');
  $('crosshair').classList.toggle('hidden', m !== 'fp');
  $('c-mode').textContent = m === 'fp' ? 'FP' : '3P';
  audio.setBreathLevel(m === 'fp' ? 1 : 0.45);
  toast(m === 'fp' ? 'Vista: gafas de buceo' : kb('Vista: buzo completo (rueda = zoom)', 'Vista: buzo completo'));
}
function setTorch(on) {
  torchOn = on; diver.setTorch(on); U.uTorchOn.value = on ? 1 : 0; torchLight.intensity = on ? 9 : 0;
  toast(on ? 'Linterna encendida: los rojos vuelven a aparecer' : 'Linterna apagada');
}

// ---------------- UI: avisos, bitácora, ficha, globo de diálogo ----------------
function toast(msg, ms = 3200) {
  const d = document.createElement('div'); d.className = 'toast'; d.textContent = msg;
  $('toasts').appendChild(d);
  setTimeout(() => { d.style.opacity = '0'; setTimeout(() => d.remove(), 700); }, ms);
}
const logged = new Map(JSON.parse(localStorage.getItem('buceo-aysen-log') || '[]'));
function renderLog() {
  $('log-progress').textContent = `${logged.size} de ${SPECIES_ORDER.length} especies registradas`;
  $('log-list').innerHTML = SPECIES_ORDER.map((k) => {
    const s = SPECIES[k], ok = logged.has(k);
    return `<li class="${ok ? 'ok' : ''}">${ok ? '✓' : '○'} ${ok ? s.name : '???'} ${ok ? `<i>${s.sci}</i>` : ''}</li>`;
  }).join('');
}
function toggleLog() { renderLog(); $('log').classList.toggle('hidden'); }

let card = null; // {key, chars, text}
function openCard(key) {
  const s = SPECIES[key];
  $('card-group').textContent = s.group; $('card-name').textContent = s.name; $('card-sci').textContent = s.sci;
  $('card-emoji').textContent = s.emoji; $('card-speech').textContent = '';
  $('card-facts').innerHTML = s.facts.map((f) => `<li>${f}</li>`).join('');
  $('card-depth').textContent = `Profundidad: ${s.depth}`; $('card-status').textContent = s.status;
  const first = !logged.has(key);
  logged.set(key, (logged.get(key) || 0) + 1);
  localStorage.setItem('buceo-aysen-log', JSON.stringify([...logged]));
  $('card-log').textContent = first ? '✓ Nuevo registro en bitácora' : `Avistamiento n.º ${logged.get(key)}`;
  $('card').classList.remove('hidden'); $('hud').classList.add('card-open'); document.body.classList.add('card-open');
  card = { key, chars: 0, text: s.speech, opened: performance.now() };
  if (first) {
    audio.chime();
    toast(`Registrado: ${s.name} (${logged.size}/${SPECIES_ORDER.length})`);
    if (logged.size === SPECIES_ORDER.length) setTimeout(() => toast('¡Censo completo! Inicia un ascenso lento con parada de seguridad a 5 m.', 6000), 1500);
  }
  specimen.show(key);
}
function closeCard() { card = null; $('card').classList.add('hidden'); $('hud').classList.remove('card-open'); document.body.classList.remove('card-open'); specimen.hide(); }


let bubbleTarget = null, bubbleUntil = 0;
const greeted = new Set();
function showBubble(target, text) {
  bubbleTarget = target; bubbleUntil = clock.elapsedTime + 4.5;
  $('bubble').textContent = text; $('bubble').classList.remove('hidden');
}

// ---------------- Interacción ----------------
const RANGE = { loco: 2.5, lapa: 2.2, cholga: 2.5, choro: 2.5, delfin: 13, lobo: 13, jurel: 7, pejerrey: 6, trucha: 6, robalo: 6, centolla: 4, huiro: 4.5, coral: 3.5 };
let focus = null;
const _v = new THREE.Vector3(), _o = new THREE.Vector3(), _f = new THREE.Vector3();
function findFocus() {
  camera.getWorldDirection(_f);
  const origin = mode === 'fp' ? camera.position : player.pos;
  const minDot = mode === 'fp' ? 0.9 : 0.84;
  let best = null, bestScore = Infinity;
  const consider = (species, pos, ref) => {
    const range = RANGE[species] ?? 3;
    _v.subVectors(pos, origin);
    const d = _v.length();
    if (d > range || d < 0.05) return;
    const dot = _v.divideScalar(d).dot(_f);
    if (dot < minDot) return;
    const score = d * (1.6 - dot);
    if (score < bestScore) { bestScore = score; best = { species, pos, dist: d, ...ref }; }
  };
  for (const a of creatures.agents) consider(a.species, a.pos, { agent: a });
  for (const c of creatures.crabs) consider('centolla', _o.copy(c.pos).setY(c.pos.y + 0.15).clone(), { crab: c });
  for (const s of world.statics) {
    if (s.kind === 'stalk') {
      const y = clamp(origin.y, s.pos.y + 0.5, s.top - 0.3);
      consider(s.species, new THREE.Vector3(s.pos.x, y, s.pos.z), {});
    } else consider(s.species, s.pos, {});
  }
  return best;
}
function interact() {
  if (card) { closeCard(); return; }
  if (!focus) { toast('Acércate y mira a un organismo para observarlo'); return; }
  creatures.trigger({ ...focus, diverPos: player.pos }, clock.elapsedTime);
  if (focus.species === 'delfin') audio.dolphin();
  if (focus.species === 'lobo') audio.sealion();
  openCard(focus.species);
  nav.recordSighting(focus.species, focus.agent ? focus.agent.pos : focus.crab ? focus.crab.pos : focus.pos);
}

// ---------------- Respiración (marca el ritmo del audio, burbujas y flotabilidad) ----------------
function updateBreath(dt) {
  breath.timer -= dt;
  if (breath.timer > 0) return;
  const e = player.effort;
  if (breath.phase === 'rest') {
    breath.phase = 'inhale'; breath.timer = 1.8 - e * 0.7;
    audio.inhale(breath.timer, e); breath.buoy = 0.07;
  } else if (breath.phase === 'inhale') {
    breath.phase = 'hold'; breath.timer = 0.25; breath.buoy = 0.02;
  } else if (breath.phase === 'hold') {
    breath.phase = 'exhale'; breath.timer = 2.4 - e * 0.9;
    audio.exhale(breath.timer, e); breath.buoy = -0.07;
    breath.exhaleLen = breath.timer;
    const ata = 1 + Math.max(0, -player.pos.y) / 10;
    dive.gas = Math.max(0, dive.gas - (1.5 + e * 1.4) * ata * 0.12); // ~18 L/min SAC en botella de 12 L
  } else {
    breath.phase = 'rest'; breath.timer = 1.1 - e * 0.85; breath.buoy = 0;
  }
}

// ---------------- Computador de buceo ----------------
const NDL_T = [[10, 219], [12, 200], [15, 120], [18, 95], [21, 60], [24, 50], [27, 35], [30, 29], [33, 21], [40, 9]];
function ndlAt(d) {
  if (d <= NDL_T[0][0]) return 999;
  for (let i = 1; i < NDL_T.length; i++) if (d <= NDL_T[i][0]) {
    const [d0, n0] = NDL_T[i - 1], [d1, n1] = NDL_T[i];
    return n0 + (n1 - n0) * (d - d0) / (d1 - d0);
  }
  return 5;
}
const CARD16 = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSO', 'SO', 'OSO', 'O', 'ONO', 'NO', 'NNO'];
const strip = $('compass-strip');
{
  const lbl = { 0: 'N', 45: 'NE', 90: 'E', 135: 'SE', 180: 'S', 225: 'SO', 270: 'O', 315: 'NO' };
  let html = '';
  for (let a = -360; a <= 720; a += 5) {
    const n = ((a % 360) + 360) % 360, x = (a + 360) * 2;
    html += `<span class="tick${n % 15 === 0 ? ' big' : ''}" style="left:${x}px"></span>`;
    if (lbl[n]) html += `<span class="card" style="left:${x}px">${lbl[n]}</span>`;
    else if (n % 30 === 0) html += `<span class="num" style="left:${x}px">${n}</span>`;
  }
  strip.innerHTML = html;
}
let hudTimer = 0;
function updateHUD(dt) {
  const depth = Math.max(0, -player.pos.y);
  dive.time += dt; dive.max = Math.max(dive.max, depth);
  const n = ndlAt(depth);
  if (depth > 9) dive.load += dt / (n * 60); else dive.load = Math.max(0, dive.load - dt / 3600);
  const vy = (dive.prevDepth - depth) / Math.max(dt, 1e-4); dive.prevDepth = depth;
  dive.asc += (vy * 60 - dive.asc) * Math.min(1, dt * 2);
  if (dive.time < 3) dive.asc = 0;
  if (dive.max > 10 && depth > 3 && depth < 6.5 && !dive.stopDone) { dive.stop += dt; if (dive.stop > 180) { dive.stopDone = true; toast('Parada de seguridad completada'); } }

  hudTimer -= dt; if (hudTimer > 0) return; hudTimer = 0.1;
  $('c-depth').textContent = depth.toFixed(1);
  const mm = Math.floor(dive.time / 60), ss = Math.floor(dive.time % 60);
  $('c-time').textContent = `${mm}:${String(ss).padStart(2, '0')}`;
  $('c-max').textContent = `${dive.max.toFixed(1)} m`;
  const ndl = Math.max(0, Math.round(n * (1 - dive.load)));
  $('c-ndl').textContent = depth < 9 ? '--' : ndl > 99 ? '>99' : `${ndl}'`;
  const temp = depth < 3.2 ? 12.4 - depth * 0.45 : 10.9 - Math.min(depth, 40) * 0.035;
  $('c-temp').textContent = `${temp.toFixed(1)}°C`;
  $('c-gas').textContent = `${Math.round(dive.gas)} bar`;
  $('c-asc').textContent = `${dive.asc > 0 ? '↑' : '↓'}${Math.abs(dive.asc).toFixed(0)}`;
  camera.getWorldDirection(_f);
  const bearing = ((Math.atan2(_f.x, -_f.z) * 180) / Math.PI + 360) % 360;
  $('c-head').textContent = `${Math.round(bearing)}°`;
  strip.style.transform = `translateX(${210 - (bearing + 360) * 2}px)`;
  $('cr-deg').textContent = `${String(Math.round(bearing) % 360).padStart(3, '0')}°`;
  $('cr-card').textContent = CARD16[Math.round(bearing / 22.5) % 16];
  const mark = (el, x, z) => {
    const b = ((Math.atan2(x - player.pos.x, -(z - player.pos.z)) * 180) / Math.PI + 360) % 360;
    const rel = ((b - bearing + 540) % 360) - 180;
    el.classList.toggle('hidden', Math.abs(rel) > 95);
    el.style.left = `${210 + rel * 2}px`;
    return Math.hypot(x - player.pos.x, z - player.pos.z);
  };
  const wp = nav.waypoint();
  $('cm-wp').classList.toggle('hidden', !wp);
  $('cr-wp').textContent = wp ? `◆ ${Math.round(mark($('cm-wp'), wp.x, wp.z))} m` : '';
  mark($('cm-boat'), START.x, START.z);
  // datos extra del computador
  const now = new Date();
  $('c-clock').textContent = `${now.getHours()}:${String(now.getMinutes()).padStart(2, '0')}`;
  const segs = clamp(Math.ceil(Math.max(0, dive.asc) / 2), 0, 5);
  $('c-ascbar').querySelectorAll('i').forEach((el, i) => el.classList.toggle('on', i < segs));
  $('c-ascbar').classList.toggle('warn', segs === 4); $('c-ascbar').classList.toggle('bad', segs >= 5);
  $('c-tissue').style.width = `${clamp(dive.load, 0, 1) * 100}%`;
  $('c-ppo2').textContent = (0.32 * (1 + depth / 10)).toFixed(2);
  $('bar-gas').style.width = `${clamp(dive.gas / 200, 0, 1) * 100}%`; $('bar-gas').classList.toggle('low', dive.gas < 70);
  $('bar-ndl').style.width = `${clamp(1 - dive.load, 0, 1) * 100}%`; $('bar-ndl').classList.toggle('low', dive.load > 0.8);
  // alertas por prioridad
  let alert = '', red = false;
  const ppo2 = 0.32 * (1 + depth / 10);
  if (ppo2 > 1.4) { alert = `PPO2 ${ppo2.toFixed(2)} · SOBRE MOD 33 m`; red = true; }
  else if (dive.asc > 10) { alert = 'ASCENSO RÁPIDO · MÁX 9 m/min'; red = true; }
  else if (dive.gas < 50) { alert = 'GAS BAJO · INICIA ASCENSO'; red = true; }
  else if (dive.load >= 1) { alert = 'SIN NDL · DESCOMPRESIÓN'; red = true; }
  else if (dive.gas < 70) alert = 'RESERVA DE GAS';
  else if (dive.max > 10 && depth > 3 && depth < 6.5 && !dive.stopDone) { const r = Math.max(0, 180 - dive.stop); alert = `PARADA 5 m · ${Math.floor(r / 60)}:${String(Math.floor(r % 60)).padStart(2, '0')}`; }
  else if (depth < 3.2) alert = 'HALOCLINA · agua dulce superficial';
  $('c-alert').textContent = alert; $('c-alert').classList.toggle('red', red);
  if (depth > 15 && !torchOn && !dive.hints.torch) { dive.hints.torch = true; toast(kb('Está oscureciendo: enciende la linterna con L', 'Está oscureciendo: enciende la linterna 🔦')); }
  if (depth > 16 && !dive.hints.coral) { dive.hints.coral = true; toast('Veril del fiordo: busca corales de agua fría bajo las cornisas'); }
}

// agua según profundidad, o aire de Aysén si la cámara está sobre la superficie
let wasAbove = false;
function updateWater() {
  const above = camera.position.y > 0.02;
  if (above !== wasAbove) {
    wasAbove = above; world.setAbove(above); scene.background = above ? null : scene.fog.color; audio.setAbove(above);
    scene.environment = above ? envAbove : envBelow; lightPass.material.uniforms.uAbove.value = above ? 1 : 0;
    bloom.threshold = above ? 1.1 : 1.6; // bajo el agua solo brillan el sol, la linterna y lo bioluminiscente
    // sobre el agua se ven los cerros a kilómetros; bajo el agua la niebla corta a pocas decenas de metros
    camera.near = above ? 0.2 : 0.04; camera.far = above ? 9000 : 400; camera.updateProjectionMatrix();
  }
  if (above) {
    scene.fog.color.copy(world.haze); scene.fog.density = 0.00045;
    hemi.intensity = 0.35; sun.intensity = 0.95; hemi.color.setRGB(0.78, 0.84, 0.9); scene.environmentIntensity = 0.8; // nublado: manda la luz del cielo
    return 0;
  }
  const d = Math.max(0, -camera.position.y);
  scene.fog.color.copy(FOG_SHALLOW).lerp(FOG_DEEP, smoothstep(2, 40, d));
  if (d < 3.4) scene.fog.color.lerp(FOG_HALO, (1 - d / 3.4) * 0.55);
  scene.fog.density = 0.04 + (d < 3.4 ? 0.01 : 0) + smoothstep(25, 45, d) * 0.008;
  hemi.intensity = 1.2 * Math.exp(-d * 0.055); sun.intensity = 1.8 * Math.exp(-d * 0.065);
  hemi.color.setRGB(0.55 * Math.exp(-d * 0.12), 0.85 * Math.exp(-d * 0.03), 0.8 * Math.exp(-d * 0.04));
  scene.environmentIntensity = 0.08 + 0.5 * Math.exp(-d * 0.05);
  return d;
}

// ---------------- Bucle principal ----------------
const clock = new THREE.Clock();
const tmpV = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0), right = new THREE.Vector3(), headOff = new THREE.Vector3();
const exhaustWorld = new THREE.Vector3(), camTarget = new THREE.Vector3(), camWant = new THREE.Vector3();
let bubbleAcc = 0;

function step(dt, t) {
  // joystick derecho: gira la mirada a una velocidad proporcional a cuánto se empuja
  if (camStick.active && camStick.mag > 0.1) {
    const m = Math.pow((camStick.mag - 0.1) / 0.9, 1.6) / camStick.mag;
    look(camStick.x * m * 2.6 * dt / 0.0022, camStick.y * m * 1.7 * dt / 0.0022);
  }
  // movimiento
  const f = player.forward.set(-Math.sin(player.yaw) * Math.cos(player.pitch), Math.sin(player.pitch), -Math.cos(player.yaw) * Math.cos(player.pitch));
  right.set(Math.cos(player.yaw), 0, -Math.sin(player.yaw));
  const dir = tmpV.set(0, 0, 0);
  if (keys.has('KeyW') || keys.has('ArrowUp')) dir.add(f);
  if (keys.has('KeyS') || keys.has('ArrowDown')) dir.sub(f);
  if (keys.has('KeyD') || keys.has('ArrowRight')) dir.add(right);
  if (keys.has('KeyA') || keys.has('ArrowLeft')) dir.sub(right);
  if (keys.has('Space')) dir.y += 1;
  if (keys.has('KeyQ')) dir.y -= 1;
  // joystick táctil: analógico, y al fondo del recorrido es patada fuerte
  let analog = 1;
  if (stick.active && stick.mag > 0.12) {
    dir.addScaledVector(f, -stick.y).addScaledVector(right, stick.x);
    analog = Math.min(1, stick.mag * 1.15);
  }
  const sprint = keys.has('ShiftLeft') || keys.has('ShiftRight') || stick.mag > 0.92;
  const maxSpd = sprint ? 2.5 : 1.3;
  if (dir.lengthSq() > 1e-4) {
    dir.normalize().multiplyScalar(maxSpd * analog);
    player.vel.lerp(dir, 1 - Math.exp(-dt * 1.5));
  } else player.vel.multiplyScalar(Math.exp(-dt * 0.9));
  player.vel.y += breath.buoy * dt;
  player.pos.addScaledVector(player.vel, dt);
  const floor = terrainHeight(player.pos.x, player.pos.z) + 0.6;
  if (player.pos.y < floor) { player.pos.y = floor; player.vel.y = Math.max(0, player.vel.y); }
  if (player.pos.y > -0.4) { player.pos.y = -0.4; player.vel.y = Math.min(0, player.vel.y); if (!dive.hints.surf) { dive.hints.surf = true; toast('Superficie: vuelve a bajar para seguir el censo'); } }
  // las rocas del roquerío no se atraviesan (colisión elipsoidal suave)
  for (const c of world.colliders) {
    if (c.box) {
      // casco de una nave o losa de la rampa: caja orientada, se sale por la cara más cercana
      const dx = player.pos.x - c.x, dz = player.pos.z - c.z;
      if (Math.abs(dx) > c.hl + c.hb + 1 || Math.abs(dz) > c.hl + c.hb + 1) continue;
      const u = dx * c.ux + dz * c.uz, w = -dx * c.uz + dz * c.ux, pad = 0.45;
      const eu = c.hl + pad - Math.abs(u), ew = c.hb + pad - Math.abs(w), eb = player.pos.y - (c.y0 - pad), et = c.y1 + pad - player.pos.y;
      if (eu > 0 && ew > 0 && eb > 0 && et > 0) {
        const m = Math.min(eu, ew, eb, et);
        if (m === eb) { player.pos.y = c.y0 - pad; player.vel.y = Math.min(0, player.vel.y); }
        else if (m === et) { player.pos.y = c.y1 + pad; player.vel.y = Math.max(0, player.vel.y); }
        else {
          const sx = m === ew ? -c.uz * Math.sign(w || 1) : c.ux * Math.sign(u || 1), sz = m === ew ? c.ux * Math.sign(w || 1) : c.uz * Math.sign(u || 1);
          player.pos.x += sx * m; player.pos.z += sz * m;
          _v.set(sx, 0, sz); const vn = player.vel.dot(_v); if (vn < 0) player.vel.addScaledVector(_v, -vn);
        }
      }
      continue;
    }
    if (c.cyl) {
      if (Math.abs(player.pos.x - c.x) > 2 || Math.abs(player.pos.z - c.z) > 2) continue;
      const dx = player.pos.x - c.x, dz = player.pos.z - c.z, d = Math.hypot(dx, dz), R = c.r + 0.4;
      if (d < R && d > 1e-4 && player.pos.y < c.top) {
        player.pos.x = c.x + (dx / d) * R; player.pos.z = c.z + (dz / d) * R;
        _v.set(dx / d, 0, dz / d); const vn = player.vel.dot(_v); if (vn < 0) player.vel.addScaledVector(_v, -vn);
      }
      continue;
    }
    const dx = player.pos.x - c.c.x, dz = player.pos.z - c.c.z;
    if (Math.abs(dx) > c.r + 1 || Math.abs(dz) > c.r + 1) continue;
    const pad = 0.45, ky = (c.r + pad) / (c.ry + pad), dy = (player.pos.y - c.c.y) * ky;
    const d = Math.hypot(dx, dy, dz), R = c.r + pad;
    if (d < R && d > 1e-4) {
      const k = R / d;
      player.pos.set(c.c.x + dx * k, c.c.y + (dy * k) / ky, c.c.z + dz * k);
      _v.set(dx, dy / ky, dz).normalize();
      const vn = player.vel.dot(_v); if (vn < 0) player.vel.addScaledVector(_v, -vn);
    }
  }
  player.pos.x = clamp(player.pos.x, BOUNDS.x0, BOUNDS.x1); player.pos.z = clamp(player.pos.z, BOUNDS.z0, BOUNDS.z1);
  const speed = player.vel.length();
  player.effort += ((speed / 2.5) * (sprint ? 1.2 : 1) - player.effort) * Math.min(1, dt * 0.8);

  // cuerpo del buzo
  const dyaw = Math.atan2(Math.sin(player.yaw - player.bodyYaw), Math.cos(player.yaw - player.bodyYaw));
  player.bodyYaw += dyaw * Math.min(1, dt * (mode === 'fp' ? 20 : 4));
  const wantPitch = clamp(player.pitch * 0.6 + player.vel.y * 0.15, -0.7, 0.6);
  player.bodyPitch += (wantPitch - player.bodyPitch) * Math.min(1, dt * 3);
  player.roll += (clamp(-dyaw * 0.8, -0.35, 0.35) - player.roll) * Math.min(1, dt * 3);
  diver.root.position.copy(player.pos);
  diver.root.rotation.set(player.bodyPitch, player.bodyYaw, player.roll, 'YXZ');
  diver.animate(dt, t, speed, sprint);
  diver.root.updateMatrixWorld(true);

  // cámara
  fpBlend += ((mode === 'fp' ? 1 : 0) - fpBlend) * Math.min(1, dt * 4);
  if (mode === 'fp') {
    headOff.set(0, diver.fromBlender ? 0.07 : 0.1, diver.fromBlender ? -0.6 : -0.68).applyEuler(diver.root.rotation).add(player.pos);
    headOff.y += Math.sin(t * 1.7) * 0.01;
    camera.position.copy(headOff);
    camera.rotation.set(player.pitch + Math.sin(t * 0.9) * 0.004, player.yaw, player.roll * 0.3);
    diver.root.visible = false;
  } else {
    diver.root.visible = true;
    camWant.copy(player.pos).addScaledVector(f, -tpDist).addScaledVector(up, 0.7 + tpDist * 0.08);
    const cf = terrainHeight(camWant.x, camWant.z) + 0.5;
    camWant.y = clamp(camWant.y, cf, -0.35);
    camera.position.lerp(camWant, 1 - Math.exp(-dt * 6));
    camTarget.copy(player.pos).addScaledVector(f, 1.2).addScaledVector(up, 0.25);
    camera.lookAt(camTarget);
  }
  camera.updateMatrixWorld();
  U.uCamPos.value.copy(camera.position);

  // linterna
  if (mode === 'fp') {
    U.uTorchPos.value.copy(camera.position).addScaledVector(right, 0.25).addScaledVector(up, -0.2);
    camera.getWorldDirection(U.uTorchDir.value);
  } else {
    diver.torchTip.getWorldPosition(U.uTorchPos.value);
    U.uTorchDir.value.copy(f).lerp(tmpV.set(0, -0.25, 0).add(f), 0.2).normalize();
  }
  torchLight.position.copy(U.uTorchPos.value);
  torchLight.target.position.copy(U.uTorchPos.value).add(U.uTorchDir.value);
  torchLight.target.updateMatrixWorld();

  // respiración y burbujas
  updateBreath(dt);
  if (breath.phase === 'exhale') {
    bubbleAcc += dt * (55 + player.effort * 40);
    if (mode === 'fp') exhaustWorld.copy(camera.position).addScaledVector(up, -0.3).addScaledVector(f, 0.12);
    else diver.exhaust.getWorldPosition(exhaustWorld);
    while (bubbleAcc > 1) { bubbleAcc--; spawnBubble(exhaustWorld, right); }
  }
  updateBubbles(dt, t);

  const d = updateWater();

  world.update(dt, camera);
  creatures.update(dt, t, { pos: player.pos, forward: f });
  {
    // la lancha en tránsito se oye cuando pasa cerca (el sonido viaja muy bien bajo el agua)
    const mv = world.port.moving, bd = mv ? Math.hypot(mv.x - player.pos.x, mv.z - player.pos.z) : Infinity;
    audio.update(d, bd);
    const near = world.port.vessels.some((v) => v.name !== 'Lancha de buceo' && Math.hypot(v.x - player.pos.x, v.z - player.pos.z) < v.L / 2 + 25);
    if (near && !dive.hints.port) { dive.hints.port = true; toast('Puerto de Puerto Cisnes: atento a las hélices y al tráfico de barcazas'); }
  }

  // foco de interacción
  focus = findFocus();
  if (focus && !card) {
    $('prompt').innerHTML = `${TOUCH ? '👁 ' : '<kbd>E</kbd>'}Observar · ${SPECIES[focus.species].name}`;
    $('prompt').classList.remove('hidden');
    if (!greeted.has(focus.species) && focus.dist < (RANGE[focus.species] ?? 3) * 0.75) {
      greeted.add(focus.species);
      showBubble(focus.agent ? focus.agent.pos : focus.crab ? focus.crab.pos : focus.pos.clone(), SPECIES[focus.species].hello);
    }
  } else $('prompt').classList.add('hidden');
  $('crosshair').classList.toggle('on', !!focus);
  if (TOUCH) $('t-obs').classList.toggle('ready', !!focus && !card);

  // globo de diálogo proyectado sobre el organismo
  if (bubbleTarget) {
    tmpV.copy(bubbleTarget).add(_o.set(0, 0.35, 0)).project(camera);
    const vis = tmpV.z < 1 && Math.abs(tmpV.x) < 1.1 && Math.abs(tmpV.y) < 1.1;
    if (!vis || t > bubbleUntil) { $('bubble').classList.add('hidden'); if (t > bubbleUntil) bubbleTarget = null; }
    else {
      $('bubble').classList.remove('hidden');
      $('bubble').style.left = `${clamp((tmpV.x * 0.5 + 0.5) * innerWidth, 150, innerWidth - 150)}px`;
      $('bubble').style.top = `${clamp((-tmpV.y * 0.5 + 0.5) * innerHeight, 90, innerHeight - 40)}px`;
    }
  }
  // ficha: texto con efecto máquina de escribir; se cierra si te alejas
  if (card) {
    card.chars = Math.min(card.text.length, card.chars + dt * 32);
    $('card-speech').textContent = card.text.slice(0, Math.floor(card.chars));
    specimen.render(dt);
  }

  updateHUD(dt);
  // el visor se empaña con el tiempo y el esfuerzo (agua a 10 °C, cara tibia)
  if (mode === 'fp') maskFog = Math.min(0.85, maskFog + dt * (0.0032 + player.effort * 0.005));
  if (maskFog > 0.45 && !dive.hints.fog) { dive.hints.fog = true; toast(kb('Visor empañado: presiona R para vaciar la máscara', 'Visor empañado: toca 💨 para vaciar la máscara')); }
  if (flood > 0) {
    flood += dt * 1.1;
    maskFog = Math.max(0, maskFog - dt * 1.2);
    if (flood > 1.6) { flood = 0; dive.hints.fog = false; }
  }
  fx.uniforms.uFog.value = maskFog;
  fx.uniforms.uFlood.value = flood > 0 ? Math.sin(Math.min(flood / 1.6, 1) * Math.PI) * 0.55 : 0;
  camera.getWorldDirection(_f);
  const bearing = ((Math.atan2(_f.x, -_f.z) * 180) / Math.PI + 360) % 360;
  nav.update(dt, t, { x: player.pos.x, y: player.pos.y, z: player.pos.z, bearing, depth: Math.max(0, -player.pos.y), floor: -terrainHeight(player.pos.x, player.pos.z), max: dive.max, speed });
  // el computador va en la muñeca: se mece con la patada y la respiración
  const sw = Math.sin(t * 2.2 * (0.6 + speed * 0.5)) * (1 + speed * 2.5);
  $('computer').style.transform = card ? '' : `perspective(800px) rotateX(${10 + sw * 0.6}deg) rotateY(${-10 + sw * 0.4}deg) rotate(${-3 + sw * 0.35}deg) translateY(${breath.buoy * 30}px)`;
  fx.uniforms.uTime.value = t; fx.uniforms.uFP.value = fpBlend;
}

function lastBearing() { camera.getWorldDirection(_f); return ((Math.atan2(_f.x, -_f.z) * 180) / Math.PI + 360) % 360; }
// Resolución dinámica: si el equipo no alcanza unos 38 cuadros por segundo se baja la resolución interna
// (la imagen se estira a la ventana) y se vuelve a subir cuando sobra margen.
const PR_MAX = Math.min(window.devicePixelRatio, 1.5);
const dyn = { scale: 1, ema: 1 / 60, hold: 3, min: 0.5 };
function setRenderScale(k) {
  dyn.scale = k;
  const pr = PR_MAX * k;
  renderer.setPixelRatio(pr); composer.setPixelRatio(pr);
  mirror.setSize(innerWidth, innerHeight, pr);
}
function adaptResolution(rawDt) {
  if (document.hidden || rawDt > 0.25) return; // pestaña oculta o pausa larga: no cuenta
  dyn.ema += (rawDt - dyn.ema) * 0.05;
  if ((dyn.hold -= rawDt) > 0) return;
  if (dyn.ema > 1 / 38 && dyn.scale > dyn.min) { setRenderScale(Math.max(dyn.min, +(dyn.scale - 0.1).toFixed(2))); dyn.hold = 1.5; }
  else if (dyn.ema < 1 / 56 && dyn.scale < 1) { setRenderScale(Math.min(1, +(dyn.scale + 0.1).toFixed(2))); dyn.hold = 4; }
}

function frame() {
  requestAnimationFrame(frame);
  const rawDt = clock.getDelta(), dt = Math.min(rawDt, 0.05);
  adaptResolution(rawDt);
  const t = clock.elapsedTime;
  U.uTime.value = t;
  if (started && nav.isOpen()) nav.update(dt, t, { x: player.pos.x, y: player.pos.y, z: player.pos.z, bearing: lastBearing(), depth: -player.pos.y, floor: 0, max: dive.max, speed: 0 });
  else if (started && !paused) step(dt, t);
  else if (phase === 'entry' || phase === 'fading') entryStep(dt, t);
  else if (!started) {
    if (phase === 'pick') nav.update(dt, t, { x: START.x, y: START.y, z: START.z, bearing: 0, depth: 0, floor: 0, max: 0, speed: 0 });
    // vista de fondo para el briefing: cámara flotando lento en el bosque de huiro
    camera.position.set(20 + Math.sin(t * 0.05) * 4, -5.5, 6 + Math.cos(t * 0.05) * 4);
    camera.rotation.set(0.12, Math.PI / 2 + Math.sin(t * 0.07) * 0.4, 0);
    camera.updateMatrixWorld();
    U.uCamPos.value.copy(camera.position);
    diver.root.visible = false;
    world.update(dt, camera);
    creatures.update(dt, t, { pos: new THREE.Vector3(0, -100, 0), forward: new THREE.Vector3(1, 0, 0) });
  }
  renderFrame();
}
function renderFrame() { mirror.render(hiQ && wasAbove); composer.render(); }

// gotitas de condensación en el borde de la máscara
{
  const g = $('drops'); let html = '';
  for (let i = 0; i < 26; i++) {
    const a = Math.random() * Math.PI * 2;
    const x = 800 + Math.cos(a) * (560 + Math.random() * 90), y = 430 + Math.sin(a) * (300 + Math.random() * 40);
    const r = 2 + Math.random() * 6;
    html += `<circle cx="${x.toFixed(0)}" cy="${y.toFixed(0)}" r="${r.toFixed(1)}" fill="url(#drop)" />`;
  }
  g.innerHTML = html;
}

// en vertical se abre el campo de visión para no ver el mundo por una rendija
function fitCamera() {
  camera.aspect = innerWidth / innerHeight;
  camera.fov = camera.aspect >= 1 ? 72 : Math.min(100, (2 * Math.atan(Math.tan((72 * Math.PI) / 360) / Math.max(camera.aspect, 0.4) ** 0.6) * 180) / Math.PI);
  camera.updateProjectionMatrix();
}
fitCamera();
addEventListener('resize', () => {
  fitCamera();
  renderer.setSize(innerWidth, innerHeight); composer.setSize(innerWidth, innerHeight);
  mirror.setSize(innerWidth, innerHeight, renderer.getPixelRatio());
  fx.uniforms.uRes.value.set(innerWidth, innerHeight);
});

renderLog();
$('n-species').textContent = `${SPECIES_ORDER.length} especies`;
frame();
$('go').disabled = false; $('go').textContent = 'Elegir punto de inmersión';

// ---------------- Teléfonos y tabletas ----------------
if (TOUCH) {
  initTouch({ keys, action, onTap: () => { if (phase === 'entry') { entry.skip(); return true; } return false; } });
  // la ficha, la bitácora y el aviso de observar se cierran o activan tocándolos
  $('card').addEventListener('click', () => card && closeCard());
  $('log').addEventListener('click', toggleLog);
  $('prompt').addEventListener('click', () => action('KeyE'));
  // si el teléfono no gira (bloqueo de rotación, navegador de WhatsApp/Instagram) se puede jugar en vertical
  if (sessionStorage.getItem('buceo-vertical')) document.body.classList.add('portrait-ok');
  $('rot-skip').addEventListener('click', () => { document.body.classList.add('portrait-ok'); sessionStorage.setItem('buceo-vertical', '1'); });
  $('t-snd').classList.toggle('off', muted);
  $('t-gfx').classList.toggle('off', !hiQ);
}
$('bm-close').addEventListener('click', () => { if (started && nav.isOpen()) toggleMap(); });
window.__dive = { player, setMode, creatures, world, camera, diver, setPaused, specimen, nav, toggleMap, fx, setFog: (v) => (maskFog = v), render: () => renderFrame(), setQuality, lightPass, bloom, mirror, dyn, setRenderScale, entry, beginEntry, phase: () => phase,
  tick: (dt = 1 / 30) => { const t = (U.uTime.value += dt); if (phase === 'entry' || phase === 'fading') entryStep(dt, t); else if (started) step(dt, t); renderFrame(); },
  step: (dt = 1 / 60) => { const t = (U.uTime.value += dt); step(dt, t); } };
