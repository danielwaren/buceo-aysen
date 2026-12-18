// Fauna móvil: peces (instanciados con shader de nado), delfines, lobo marino y centollas.
import * as THREE from 'three';
import { clone as cloneSkinned } from 'three/addons/utils/SkeletonUtils.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { GLSL_COMMON, FRAG_TAIL, waterMaterial, terrainHeight, mulberry32, clamp } from './shared.js';

const rand = mulberry32(909);
const rr = (a, b) => a + (b - a) * rand();

// ---------- Geometría paramétrica de pez (cabeza hacia +x, largo 1) ----------
function fishGeometry(o) {
  const NL = 30, NR = 16;
  const H = o.H, W = o.W, peak = o.peak ?? 1.35, blunt = o.blunt ?? 0.65, ped = o.ped ?? 0.08;
  const prof = (t) => {
    const s = Math.max(0, Math.sin(Math.PI * Math.pow(t, peak)));
    const v = Math.pow(s, blunt);
    return t < 0.5 ? Math.max(ped, v) : Math.max(0.015, v);
  };
  const P = [], I = [];
  for (let i = 0; i <= NL; i++) {
    const t = i / NL, x = t - 0.5, f = prof(t);
    for (let j = 0; j < NR; j++) {
      const a = j / NR * Math.PI * 2;
      let y = Math.sin(a) * H * 0.5 * f, z = Math.cos(a) * W * 0.5 * f;
      if (y < 0) y *= o.bellyFlat ?? 0.95;
      P.push(x, y, z);
    }
  }
  for (let i = 0; i < NL; i++) for (let j = 0; j < NR; j++) {
    const a = i * NR + j, b = i * NR + (j + 1) % NR, c = a + NR, d = b + NR;
    I.push(a, b, c, b, d, c);
  }
  const tc = P.length / 3; P.push(-0.5, 0, 0);
  for (let j = 0; j < NR; j++) I.push(tc, (j + 1) % NR, j);
  const nc = P.length / 3; P.push(0.5, 0, 0);
  const lr = NL * NR;
  for (let j = 0; j < NR; j++) I.push(nc, lr + j, lr + (j + 1) % NR);
  let body = new THREE.BufferGeometry();
  body.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
  body.setIndex(I);
  body.computeVertexNormals();
  body = body.toNonIndexed();
  body.setAttribute('aFin', new THREE.Float32BufferAttribute(new Float32Array(body.attributes.position.count), 1));

  // Aletas
  const T = [];
  const tri = (a, b, c) => T.push(...a, ...b, ...c);
  const topY = (x) => H * 0.5 * prof(x + 0.5);
  const ts = o.tail ?? 1;
  if (o.tailType === 'fork') {
    const rt = [-0.48, 0.03 * ts, 0], rb = [-0.48, -0.03 * ts, 0], ut = [-0.72, 0.17 * ts, 0], lt = [-0.72, -0.17 * ts, 0], nt = [-0.6, 0, 0];
    tri(rt, ut, nt); tri(rt, nt, rb); tri(rb, nt, lt);
  } else if (o.tailType === 'trunc') {
    const rt = [-0.48, 0.035 * ts, 0], rb = [-0.48, -0.035 * ts, 0], ut = [-0.68, 0.14 * ts, 0], lt = [-0.68, -0.14 * ts, 0], nt = [-0.665, 0, 0];
    tri(rt, ut, nt); tri(rt, nt, rb); tri(rb, nt, lt);
  } else if (o.tailType === 'fluke' || o.tailType === 'flipper') {
    const s = o.tailType === 'flipper' ? 0.8 : 1;
    const rt = [-0.48, 0, 0.03], rb = [-0.48, 0, -0.03], ut = [-0.62 * s - 0.1, 0, 0.17 * ts], lt = [-0.62 * s - 0.1, 0, -0.17 * ts], nt = [-0.56, 0, 0];
    tri(rt, ut, nt); tri(rt, nt, rb); tri(rb, nt, lt);
  }
  for (const d of o.dorsal ?? []) {
    const by0 = topY(d.x0) * 0.92, by1 = topY(d.x1) * 0.92;
    if (d.round) {
      const segs = 7, cx = (d.x0 + d.x1) / 2, rx = (d.x1 - d.x0) / 2;
      for (let i = 0; i < segs; i++) {
        const a0 = Math.PI - i / segs * Math.PI, a1 = Math.PI - (i + 1) / segs * Math.PI;
        tri([cx, Math.max(by0, by1), 0], [cx + Math.cos(a0) * rx, by0 + Math.sin(a0) * d.h, 0], [cx + Math.cos(a1) * rx, by0 + Math.sin(a1) * d.h, 0]);
      }
      tri([d.x0, by0, 0], [d.x1, by1, 0], [cx, Math.max(by0, by1), 0]);
    } else {
      const px = d.x0 + (d.x1 - d.x0) * (d.peakAt ?? 0.3);
      tri([d.x0, by0, 0], [d.x1, by1, 0], [px - 0.03, Math.max(by0, by1) + d.h, 0]);
    }
  }
  if (o.anal) {
    const a = o.anal, y0 = -topY(a.x0) * 0.9, y1 = -topY(a.x1) * 0.9;
    tri([a.x0, y0, 0], [a.x1 - 0.04, Math.min(y0, y1) - a.h, 0], [a.x1, y1, 0]);
  }
  if (o.pect) {
    const s = o.pect, x = o.pectX ?? 0.25, zw = W * 0.5 * prof(x + 0.5) * 0.9;
    for (const sg of [1, -1]) tri([x, -0.02, sg * zw], [x - 0.05, -0.03, sg * zw], [x - s * 0.9, -0.05 - s * 0.35, sg * (zw + s * 0.8)]);
  }
  let fins = new THREE.BufferGeometry();
  fins.setAttribute('position', new THREE.Float32BufferAttribute(T, 3));
  fins.computeVertexNormals();
  fins.setAttribute('aFin', new THREE.Float32BufferAttribute(new Float32Array(T.length / 3).fill(1), 1));
  return mergeGeometries([body, fins]);
}

function fishMaterial(sp) {
  const c = (h) => new THREE.Color(h);
  return waterMaterial({
    side: THREE.DoubleSide,
    uniforms: {
      uBack: { value: c(sp.back) }, uBelly: { value: c(sp.belly) }, uFinCol: { value: c(sp.fin) },
      uBand: { value: c(sp.band ?? '#000') }, uBandAmt: { value: sp.bandAmt ?? 0 },
      uSpotCol: { value: c(sp.spotCol ?? '#000') }, uSpots: { value: sp.spots ?? 0 },
      uSilver: { value: sp.silver ?? 0.5 }, uH: { value: sp.H }, uLine: { value: sp.line ?? 0 },
      uEye: { value: new THREE.Vector3(sp.eyeX ?? 0.38, sp.eyeY ?? 0.02, sp.eyeR ?? 0.025) },
      uAxis: { value: sp.axis ?? 0 }, uAmp: { value: sp.amp ?? 0.08 }, uK: { value: sp.k ?? 7 },
      uPatch: { value: sp.patch ?? 0 }, uEyeGeom: { value: sp.eyeGeom ? 1 : 0 },
    },
    vertexShader: /* glsl */`
      uniform float uAxis; uniform float uAmp; uniform float uK;
      attribute float aFin; attribute float aDetail; attribute float aEye; attribute vec2 aSwim;
      varying vec3 vL; varying vec3 vW; varying vec3 vN; varying float vFin; varying float vDetail; varying float vEye;
      #include <fog_pars_vertex>
      void main(){
        vec3 p = position;
        float w = clamp(0.5 - p.x, 0.0, 1.3);
        float off = sin(aSwim.x - p.x * uK) * uAmp * aSwim.y * (w * w + 0.04);
        if (uAxis < 0.5) p.z += off; else p.y += off;
        vL = position; vFin = aFin; vDetail = aDetail; vEye = aEye;
        vec4 wp = modelMatrix * instanceMatrix * vec4(p, 1.0);
        vW = wp.xyz;
        vN = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * normal);
        vec4 mvPosition = viewMatrix * wp; gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }`,
    fragmentShader: /* glsl */`
      ${GLSL_COMMON}
      uniform vec3 uBack, uBelly, uFinCol, uBand, uSpotCol, uEye;
      uniform float uBandAmt, uSpots, uSilver, uH, uLine, uPatch;
      uniform float uEyeGeom;
      varying vec3 vL; varying vec3 vW; varying vec3 vN; varying float vFin; varying float vDetail; varying float vEye;
      #include <fog_pars_fragment>
      void main(){
        float yN = vL.y / (uH * 0.5);
        float s = smoothstep(-0.35, 0.45, yN);
        vec3 alb = mix(uBelly, uBack, s);
        // parche claro lateral (delfín chileno)
        alb = mix(alb, uBelly, uPatch * smoothstep(0.25, 0.0, abs(vL.x + 0.05)) * smoothstep(0.2, -0.3, yN));
        // banda lateral (trucha: rosada; pejerrey: plateada)
        alb = mix(alb, uBand, uBandAmt * exp(-pow((yN + 0.05) / 0.22, 2.0)) * smoothstep(0.5, 0.3, vL.x) * smoothstep(-0.55, -0.4, vL.x));
        // manchas
        vec2 g = vL.xy * 42.0; vec2 cell = floor(g); vec2 f = fract(g) - 0.5;
        vec2 o = vec2(hash12(cell + 3.1), hash12(cell + 7.7)) - 0.5;
        float spot = step(1.0 - uSpots, hash12(cell)) * (1.0 - smoothstep(0.12, 0.22, length(f - o * 0.5)));
        spot *= smoothstep(-0.5, 0.1, yN) * step(vL.x, 0.42);
        alb = mix(alb, uSpotCol, spot);
        // línea lateral con escudetes (jurel)
        float ly = 0.12 - 0.28 * smoothstep(0.15, -0.35, vL.x);
        float line = uLine * (1.0 - smoothstep(0.0, 0.09, abs(yN - ly))) * step(vL.x, 0.33) * step(-0.48, vL.x);
        line *= 0.6 + 0.4 * step(0.5, fract(vL.x * 60.0));
        alb = mix(alb, alb * 0.4, line);
        alb = mix(alb, uFinCol, vFin * 0.85);
        // ojo
        float ed = length(vec2(vL.x - uEye.x, vL.y - uEye.y));
        alb *= 1.0 - vDetail * 0.5; // borde del opérculo
        if (uEyeGeom > 0.5) {
          vec3 eyeCol = mix(vec3(0.72, 0.6, 0.28), vec3(0.008), 1.0 - smoothstep(uEye.z * 0.42, uEye.z * 0.58, ed));
          alb = mix(alb, eyeCol, step(0.5, vEye));
        } else {
          float side = step(0.002, abs(vL.z)) * (1.0 - vFin);
          alb = mix(alb, vec3(0.75, 0.7, 0.45), (1.0 - smoothstep(uEye.z * 0.8, uEye.z, ed)) * side);
          alb = mix(alb, vec3(0.01), (1.0 - smoothstep(uEye.z * 0.4, uEye.z * 0.55, ed)) * side);
        }
        vec3 n = normalize(vN) * (gl_FrontFacing ? 1.0 : -1.0);
        vec3 V = normalize(uCamPos - vW);
        vec3 col = waterLight(vW, n, alb, 0.4);
        vec3 R = reflect(-V, n);
        float spec = pow(max(dot(R, uSunDir), 0.0), 20.0) * 1.2 + pow(1.0 - max(dot(n, V), 0.0), 3.0) * 0.3;
        col += uSilver * spec * (absorb(vW.y) + uTorchOn * 0.4) * mix(1.0, 0.35, s) * vec3(0.8, 0.95, 1.0) * (1.0 - vFin * 0.7);
        gl_FragColor = vec4(col, 1.0);
        ${FRAG_TAIL}
      }`,
  });
}

// ---------- Especies móviles ----------
export const FISH_SPECIES = {
  jurel: {
    count: 130, len: [0.3, 0.42], H: 0.24, W: 0.1, tailType: 'fork', tail: 1.05, pect: 0.1,
    dorsal: [{ x0: 0.02, x1: 0.2, h: 0.09 }, { x0: -0.38, x1: -0.02, h: 0.045, peakAt: 0.2 }], anal: { x0: -0.36, x1: -0.08, h: 0.04 },
    back: '#24465a', belly: '#d2dade', fin: '#5f7480', silver: 1.2, line: 1, behavior: 'school', speed: [1.0, 2.2],
    anchor: [-6, -8.5, 8], radius: 16, spread: [3.2, 1.3, 3.2],
  },
  pejerrey: {
    count: 50, len: [0.2, 0.28], H: 0.16, W: 0.08, tailType: 'fork', tail: 0.9, pect: 0.06,
    dorsal: [{ x0: 0.0, x1: 0.1, h: 0.05 }, { x0: -0.3, x1: -0.15, h: 0.05 }], anal: { x0: -0.33, x1: -0.1, h: 0.04 },
    back: '#5d7f6c', belly: '#e3ece8', fin: '#9fb5ad', band: '#eef8fa', bandAmt: 0.85, silver: 1.3, behavior: 'school', speed: [0.8, 1.8],
    anchor: [26, -2.2, -4], radius: 11, spread: [2.5, 0.5, 2.5], minDepth: -1.2, maxDepth: -3.8,
  },
  trucha: {
    count: 3, len: [0.5, 0.62], H: 0.23, W: 0.11, tailType: 'trunc', tail: 1.1, pect: 0.08,
    dorsal: [{ x0: -0.02, x1: 0.16, h: 0.08 }, { x0: -0.34, x1: -0.29, h: 0.03 }], anal: { x0: -0.32, x1: -0.18, h: 0.05 },
    back: '#495636', belly: '#ece6d8', fin: '#6e6a4b', band: '#d65f78', bandAmt: 0.8, spots: 0.3, spotCol: '#15140e', silver: 0.55,
    behavior: 'wander', speed: [0.4, 1.0], zone: [[0, 38], [-30, 30], [-10, -2]],
  },
  robalo: {
    count: 5, len: [0.45, 0.62], H: 0.25, W: 0.12, tailType: 'trunc', tail: 1.0, pect: 0.08,
    dorsal: [{ x0: -0.3, x1: 0.2, h: 0.065, peakAt: 0.7 }], anal: { x0: -0.33, x1: -0.05, h: 0.05 },
    back: '#55594f', belly: '#dcdcd2', fin: '#55554a', silver: 0.6, behavior: 'wander', bottom: true,
    speed: [0.25, 0.7], zone: [[5, 40], [-40, 40], [-14, -2]],
  },
  delfin: {
    count: 2, len: [1.55, 1.7], H: 0.22, W: 0.2, tailType: 'fluke', tail: 1.0, pect: 0.13, pectX: 0.2, peak: 1.15, blunt: 0.55,
    dorsal: [{ x0: -0.08, x1: 0.12, h: 0.1, round: true }], back: '#3f444a', belly: '#eceeee', fin: '#26292d',
    patch: 1, axis: 1, amp: 0.05, k: 4, silver: 0.25, behavior: 'roam', speed: [2.2, 3.4], radius: 20, eyeX: 0.4, eyeY: -0.005, eyeR: 0.012,
  },
  lobo: {
    count: 1, len: [2.0, 2.2], H: 0.24, W: 0.23, tailType: 'flipper', tail: 0.8, pect: 0.24, pectX: 0.22, peak: 1.05, blunt: 0.6, bellyFlat: 1,
    dorsal: [], back: '#4b3a28', belly: '#6e5539', fin: '#2d2219', axis: 1, amp: 0.06, k: 3.5, silver: 0.2,
    behavior: 'roam', speed: [1.8, 3.0], radius: 26, eyeX: 0.42, eyeY: 0.02, eyeR: 0.012,
  },
};

const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _s = new THREE.Vector3();
const _x = new THREE.Vector3(), _y = new THREE.Vector3(), _z = new THREE.Vector3(), UP = new THREE.Vector3(0, 1, 0);
function basisMatrix(pos, fwd, scale, roll = 0) {
  _x.copy(fwd).normalize();
  _z.crossVectors(_x, UP).normalize();
  if (_z.lengthSq() < 0.01) _z.set(0, 0, 1);
  _y.crossVectors(_z, _x);
  if (roll) { _y.applyAxisAngle(_x, roll); _z.applyAxisAngle(_x, roll); }
  _m.makeBasis(_x, _y, _z);
  _m.scale(_s.set(scale, scale, scale));
  _m.setPosition(pos);
  return _m;
}

// Geometría modelada en Blender (models/fish.glb): R = aleta, G = opérculo, B = ojo
const BLENDER_EYES = { jurel: [.385, .025, .027], trucha: [.4, .03, .022], robalo: [.39, .04, .022], pejerrey: [.41, .02, .028], delfin: [.42, -.005, .012], lobo: [.43, .05, .012] };
function fishFromModel(models, key) {
  const m = models?.fish?.scene.getObjectByName(key);
  if (!m?.isMesh) return null;
  const g = m.geometry.clone();
  const c = g.attributes.color, n = g.attributes.position.count;
  const fin = new Float32Array(n), det = new Float32Array(n), eye = new Float32Array(n);
  for (let i = 0; i < n; i++) { fin[i] = c ? c.getX(i) : 0; det[i] = c ? c.getY(i) : 0; eye[i] = c ? c.getZ(i) : 0; }
  g.setAttribute('aFin', new THREE.BufferAttribute(fin, 1));
  g.setAttribute('aDetail', new THREE.BufferAttribute(det, 1));
  g.setAttribute('aEye', new THREE.BufferAttribute(eye, 1));
  g.deleteAttribute('color');
  return g;
}

export function createCreatures(scene, models) {
  const groups = [];
  const agents = [];

  for (const [key, sp] of Object.entries(FISH_SPECIES)) {
    let geo = fishFromModel(models, key);
    if (geo) { const e = BLENDER_EYES[key]; Object.assign(sp, { eyeGeom: true, eyeX: e[0], eyeY: e[1], eyeR: e[2] }); }
    else geo = fishGeometry(sp);
    const swim = new THREE.InstancedBufferAttribute(new Float32Array(sp.count * 2), 2);
    swim.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('aSwim', swim);
    const mesh = new THREE.InstancedMesh(geo, fishMaterial(sp), sp.count);
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.frustumCulled = false;
    scene.add(mesh);
    const list = [];
    for (let i = 0; i < sp.count; i++) {
      const a = {
        species: key, sp, i,
        len: rr(sp.len[0], sp.len[1]),
        pos: new THREE.Vector3(), vel: new THREE.Vector3(rr(-1, 1), 0, rr(-1, 1)).setLength(sp.speed[0]),
        face: new THREE.Vector3(1, 0, 0), phase: rand() * 6.28,
        off: new THREE.Vector3(rr(-1, 1) * sp.spread?.[0] || 0, rr(-1, 1) * (sp.spread?.[1] || 0), rr(-1, 1) * (sp.spread?.[2] || 0)),
        target: new THREE.Vector3(), timer: 0, ang: rand() * 6.28, dir: rand() < 0.5 ? 1 : -1,
        interactUntil: 0, center: new THREE.Vector3(), roll: 0,
      };
      if (sp.behavior === 'school') a.pos.set(...sp.anchor).add(a.off);
      else if (sp.behavior === 'wander') { pickWanderTarget(a); a.pos.copy(a.target); pickWanderTarget(a); }
      else { a.center.set(rr(-20, 10), -6, rr(-30, 30)); a.pos.copy(a.center).add(new THREE.Vector3(sp.radius, 0, 0)); }
      list.push(a); agents.push(a);
    }
    groups.push({ key, sp, mesh, swim, list, center: new THREE.Vector3(...(sp.anchor ?? [0, 0, 0])), cvel: new THREE.Vector3() });
  }

  function pickWanderTarget(a) {
    const z = a.sp.zone;
    const x = rr(z[0][0], z[0][1]), zz = rr(z[1][0], z[1][1]);
    const floor = terrainHeight(x, zz);
    let y = a.sp.bottom ? floor + rr(0.5, 1.6) : rr(Math.max(floor + 1, z[2][0]), z[2][1]);
    y = clamp(y, floor + 0.5, -0.8);
    a.target.set(x, y, zz);
    a.timer = rr(8, 20);
  }

  // ---------- Centolla (Lithodes santolla) ----------
  const crabs = [];
  {
    const shell = new THREE.MeshStandardMaterial({ color: 0x8a2328, roughness: 0.6 });
    const legM = new THREE.MeshStandardMaterial({ color: 0x9a3a2c, roughness: 0.6 });
    const pale = new THREE.MeshStandardMaterial({ color: 0xc9a58a, roughness: 0.6 });
    for (let c = 0; c < 4; c++) {
      const g = new THREE.Group();
      const body = new THREE.Mesh(new THREE.SphereGeometry(0.15, 16, 10), shell);
      body.scale.set(1, 0.5, 1.05); body.position.y = 0.16; g.add(body);
      const spikeG = new THREE.ConeGeometry(0.012, 0.045, 5);
      for (let s = 0; s < 26; s++) {
        const a = rand() * 6.28, r = Math.sqrt(rand()) * 0.13;
        const sp = new THREE.Mesh(spikeG, shell);
        sp.position.set(Math.cos(a) * r, 0.16 + Math.sqrt(Math.max(0, 1 - (r / 0.15) ** 2)) * 0.075, Math.sin(a) * r);
        g.add(sp);
      }
      for (const e of [-1, 1]) {
        const eye = new THREE.Mesh(new THREE.SphereGeometry(0.012, 8, 6), new THREE.MeshStandardMaterial({ color: 0x111111 }));
        eye.position.set(0.16, 0.19, e * 0.03); g.add(eye);
      }
      const legs = [];
      const seg = (len, r, m) => { const geo = new THREE.CylinderGeometry(r * 0.8, r, len, 6); geo.translate(0, -len / 2, 0); return new THREE.Mesh(geo, m); };
      for (const side of [-1, 1]) {
        for (let l = 0; l < 3; l++) {
          const hip = new THREE.Group();
          hip.position.set(0.05 - l * 0.08, 0.15, side * 0.11);
          hip.rotation.x = side * -1.25; hip.rotation.y = (l - 1) * 0.45 * side;
          const s1 = seg(0.3, 0.02, legM); hip.add(s1);
          const knee = new THREE.Group(); knee.position.y = -0.3; knee.rotation.x = side * 1.2; hip.add(knee);
          const s2 = seg(0.34, 0.016, legM); knee.add(s2);
          g.add(hip); legs.push({ hip, knee, side, l, base: hip.rotation.x });
        }
        // quelípodo
        const arm = new THREE.Group(); arm.name = 'arm'; arm.position.set(0.13, 0.15, side * 0.06);
        arm.rotation.set(side * -0.6, 0, -1.2);
        const a1 = seg(0.16, 0.024, legM); arm.add(a1);
        const fore = new THREE.Group(); fore.position.y = -0.16; fore.rotation.z = 1.4; arm.add(fore);
        const claw = new THREE.Mesh(new THREE.SphereGeometry(0.04, 10, 8), pale); claw.scale.set(0.6, 1.4, 0.6); claw.position.y = -0.06; fore.add(claw);
        g.add(arm); legs.push({ arm, fore, side });
      }
      const x = rr(-30, 25), z = rr(-40, 40);
      g.position.set(x, terrainHeight(x, z), z);
      scene.add(g);
      crabs.push({ species: 'centolla', g, legs, pos: g.position, target: new THREE.Vector3(x, 0, z), heading: rand() * 6.28, timer: 0, interactUntil: 0, walk: 0 });
    }
  }

  // Centolla de Blender: reemplaza el modelo procedural y anima con su esqueleto
  if (models?.centolla) {
    const gl = models.centolla;
    const clip = (n) => gl.animations.find((a) => a.name === n);
    for (const c of crabs) {
      c.g.clear();
      const m = cloneSkinned(gl.scene);
      m.traverse((o) => { if (o.isMesh) o.frustumCulled = false; });
      c.g.add(m);
      c.mixer = new THREE.AnimationMixer(m);
      c.acts = { idle: c.mixer.clipAction(clip('idle')), walk: c.mixer.clipAction(clip('walk')), threat: c.mixer.clipAction(clip('threat')) };
      for (const a of Object.values(c.acts)) { a.play(); a.setEffectiveWeight(0); }
      c.acts.idle.setEffectiveWeight(1);
      c.mixer.update(Math.random() * 2);
      c.w = { idle: 1, walk: 0, threat: 0 };
      c.legs = [];
    }
  }

  const tmp = new THREE.Vector3(), tmp2 = new THREE.Vector3(), steer = new THREE.Vector3();

  function update(dt, t, diver) {
    const dpos = diver.pos;
    for (const G of groups) {
      const { sp, list } = G;
      // centro del cardumen
      if (sp.behavior === 'school') {
        const prev = tmp2.copy(G.center);
        G.center.set(sp.anchor[0] + Math.sin(t * 0.045) * sp.radius, sp.anchor[1] + Math.sin(t * 0.07) * (sp.maxDepth ? 0.5 : 1.5), sp.anchor[2] + Math.cos(t * 0.036) * sp.radius);
        const floor = terrainHeight(G.center.x, G.center.z);
        G.center.y = Math.max(G.center.y, floor + 2.5);
        G.cvel.copy(G.center).sub(prev).divideScalar(Math.max(dt, 1e-4));
      }
      for (const a of list) {
        steer.set(0, 0, 0);
        const interacting = a.interactUntil > t;
        if (sp.behavior === 'school') {
          if (interacting) {
            a.ang += dt * 0.7 * a.dir;
            const R = 2.0 + (a.i % 6) * 0.28;
            tmp.set(dpos.x + Math.cos(a.ang) * R, dpos.y + ((a.i % 9) - 4) * 0.18, dpos.z + Math.sin(a.ang) * R);
            steer.add(tmp.sub(a.pos).multiplyScalar(2.2));
          } else {
            tmp.copy(G.center).add(a.off);
            steer.add(tmp.sub(a.pos).multiplyScalar(0.55));
            steer.addScaledVector(tmp.copy(G.cvel).sub(a.vel), 0.6);
            const dd = a.pos.distanceTo(dpos);
            if (dd < 2.6) steer.addScaledVector(tmp.copy(a.pos).sub(dpos).normalize(), (2.6 - dd) * 5);
          }
          // separación
          for (const b of list) {
            if (b === a) continue;
            const dx = a.pos.x - b.pos.x, dy = a.pos.y - b.pos.y, dz = a.pos.z - b.pos.z;
            const d2 = dx * dx + dy * dy + dz * dz;
            if (d2 < 0.3 && d2 > 1e-5) { const k = 0.9 / d2; steer.x += dx * k; steer.y += dy * k; steer.z += dz * k; }
          }
          steer.x += Math.sin(t * 1.3 + a.i) * 0.3; steer.z += Math.cos(t * 1.1 + a.i * 1.7) * 0.3;
        } else if (sp.behavior === 'wander') {
          a.timer -= dt;
          const dd = a.pos.distanceTo(dpos);
          if (interacting) {
            tmp.copy(diver.forward).multiplyScalar(1.5).add(dpos); tmp.y += 0.1;
            steer.add(tmp.sub(a.pos).multiplyScalar(1.4));
          } else {
            if (a.timer < 0 || a.pos.distanceTo(a.target) < 1) pickWanderTarget(a);
            steer.add(tmp.copy(a.target).sub(a.pos).setLength(0.8));
            if (dd < 1.5) steer.addScaledVector(tmp.copy(a.pos).sub(dpos).normalize(), 2);
          }
        } else if (sp.behavior === 'roam') {
          a.timer -= dt;
          if (interacting) {
            a.ang += dt * (sp.speed[0] / 4.5) * a.dir;
            tmp.set(dpos.x + Math.cos(a.ang) * 4.5, dpos.y + Math.sin(t * 0.8 + a.i) * 0.8, dpos.z + Math.sin(a.ang) * 4.5);
          } else {
            if (a.timer < 0) {
              // de vez en cuando pasan cerca del buzo
              if (rand() < 0.35) a.center.copy(dpos).add(new THREE.Vector3(rr(-6, 6), 0, rr(-6, 6)));
              else a.center.set(dpos.x + rr(-40, 40), -6, dpos.z + rr(-40, 40));
              a.timer = rr(25, 45);
            }
            a.ang += dt * (sp.speed[0] / sp.radius) * a.dir;
            const fl = terrainHeight(a.center.x, a.center.z);
            const cy = clamp(-6 + Math.sin(t * 0.2 + a.i * 2) * 3, fl + 2, -1.5);
            tmp.set(a.center.x + Math.cos(a.ang) * sp.radius, cy + Math.sin(t * 0.9 + a.i) * 0.8, a.center.z + Math.sin(a.ang) * sp.radius);
            if (a.i === 1 && list[0]) tmp.copy(list[0].pos).add(_y.set(0, 0.5, 1.2)); // pareja
          }
          steer.add(tmp.sub(a.pos).multiplyScalar(0.9));
        }
        a.vel.addScaledVector(steer, dt);
        // límites verticales
        const floor = terrainHeight(a.pos.x, a.pos.z);
        const minY = floor + (sp.bottom ? 0.35 : 0.7), maxY = sp.minDepth ?? -0.7;
        if (a.pos.y < minY + 0.5) a.vel.y += (minY + 0.5 - a.pos.y) * 3 * dt;
        if (a.pos.y > maxY) a.vel.y -= (a.pos.y - maxY) * 3 * dt;
        if (sp.maxDepth && a.pos.y < sp.maxDepth) a.vel.y += (sp.maxDepth - a.pos.y) * 2 * dt;
        a.vel.y *= 1 - dt * 1.5; // los peces nadan mayormente horizontales
        let spd = a.vel.length();
        const vmin = interacting && sp.behavior === 'wander' ? 0.0 : sp.speed[0], vmax = sp.speed[1];
        if (spd > vmax) a.vel.multiplyScalar(vmax / spd);
        if (spd < vmin && spd > 1e-4) a.vel.multiplyScalar(vmin / spd);
        if (interacting && sp.behavior === 'wander') a.vel.multiplyScalar(1 - dt * 1.5);
        a.pos.addScaledVector(a.vel, dt);
        a.pos.y = Math.max(a.pos.y, floor + 0.25);
        spd = a.vel.length();
        // orientación: hacia donde nada, o mirando al buzo si se detuvo a conversar
        if (interacting && sp.behavior === 'wander' && spd < 0.35) tmp.copy(dpos).sub(a.pos).normalize();
        else if (spd > 0.05) tmp.copy(a.vel).normalize();
        else tmp.copy(a.face);
        tmp.y = clamp(tmp.y, -0.5, 0.5);
        a.face.lerp(tmp, 1 - Math.exp(-dt * 4)).normalize();
        a.roll = sp.axis ? Math.sin(t * 0.5 + a.i) * 0.2 : 0;
        a.phase += dt * (3 + spd * (sp.axis ? 2.5 : 9)) * (sp.axis ? 0.7 : 1);
        G.mesh.setMatrixAt(a.i, basisMatrix(a.pos, a.face, a.len, a.roll));
        G.swim.setXY(a.i, a.phase, 0.5 + Math.min(1.2, spd / sp.speed[1]) * 0.8);
      }
      G.mesh.instanceMatrix.needsUpdate = true;
      G.swim.needsUpdate = true;
    }

    // centollas
    for (const c of crabs) {
      const inter = c.interactUntil > t;
      c.timer -= dt;
      if (c.timer < 0) { c.target.set(c.pos.x + rr(-6, 6), 0, c.pos.z + rr(-6, 6)); c.timer = rr(10, 25); }
      const dx = c.target.x - c.pos.x, dz = c.target.z - c.pos.z, d = Math.hypot(dx, dz);
      let speed = 0;
      if (inter) {
        const want = Math.atan2(-(dpos.z - c.pos.z), dpos.x - c.pos.x);
        c.heading += Math.atan2(Math.sin(want - c.heading), Math.cos(want - c.heading)) * Math.min(1, dt * 2);
      } else if (d > 0.3) {
        const want = Math.atan2(-dz, dx);
        c.heading += Math.atan2(Math.sin(want - c.heading), Math.cos(want - c.heading)) * Math.min(1, dt * 0.8);
        speed = 0.09;
      }
      c.pos.x += Math.cos(c.heading) * speed * dt; c.pos.z -= Math.sin(c.heading) * speed * dt;
      c.pos.y = terrainHeight(c.pos.x, c.pos.z) - 0.02;
      c.g.rotation.y = c.heading;
      c.walk += dt * speed * 40;
      if (c.mixer) {
        const want = { threat: inter ? 1 : 0, walk: !inter && speed > 0 ? 1 : 0 };
        want.idle = 1 - want.threat - want.walk;
        for (const k in c.w) { c.w[k] += (want[k] - c.w[k]) * Math.min(1, dt * 4); c.acts[k].setEffectiveWeight(c.w[k]); }
        c.acts.walk.setEffectiveTimeScale(0.55);
        c.mixer.update(dt);
      }
      for (const L of c.legs) {
        if (L.hip) {
          L.hip.rotation.z = Math.sin(c.walk + L.l * 2 + (L.side > 0 ? Math.PI : 0)) * 0.25;
          L.hip.rotation.x = L.base + Math.max(0, Math.cos(c.walk + L.l * 2 + (L.side > 0 ? Math.PI : 0))) * 0.15 * L.side * -1;
        } else {
          const up = inter ? 1 : 0;
          L.arm.rotation.z = THREE.MathUtils.lerp(L.arm.rotation.z, -1.2 + up * 1.6, dt * 3);
          L.fore.rotation.z = 1.4 - up * 0.6 + (inter ? Math.sin(t * 6) * 0.25 : 0);
        }
      }
    }
  }

  function trigger(target, t) {
    if (target.agent) {
      const sp = target.agent.sp;
      const dur = sp.behavior === 'school' ? 14 : sp.behavior === 'roam' ? 16 : 12;
      if (sp.behavior === 'school' || sp.behavior === 'roam') {
        for (const a of agents) if (a.species === target.agent.species) { a.interactUntil = t + dur; a.ang = Math.atan2(a.pos.z - target.diverPos.z, a.pos.x - target.diverPos.x); }
      } else target.agent.interactUntil = t + dur;
    } else if (target.crab) target.crab.interactUntil = t + 8;
  }

  // Modelo para la vista en primer plano
  function specimen(species) {
    const G = groups.find((g) => g.key === species);
    if (G) return { geo: G.mesh.geometry, mat: G.mesh.material, kind: 'fish' };
    if (species === 'centolla' && models?.centolla) {
      const g = cloneSkinned(models.centolla.scene);
      const mixer = new THREE.AnimationMixer(g);
      const a = mixer.clipAction(models.centolla.animations.find((x) => x.name === 'threat'));
      a.setEffectiveTimeScale(0.5).play();
      return { obj: g, tick: (dt) => mixer.update(dt) };
    }
    if (species === 'centolla') {
      const g = crabs[0].g.clone();
      g.position.set(0, 0, 0); g.rotation.set(0, 0, 0);
      g.traverse((o) => { if (o.name === 'arm') o.rotation.z = 0.4; });
      return { obj: g };
    }
    return null;
  }

  return { agents, crabs, update, trigger, specimen };
}
