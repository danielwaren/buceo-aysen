// Uniformes, ruido y utilidades compartidas por todos los módulos.
import * as THREE from 'three';

// Uniformes compartidos (mismas referencias en todos los materiales)
export const U = {
  uTime: { value: 0 },
  uSunDir: { value: new THREE.Vector3(0.28, 1, 0.18).normalize() },
  uCamPos: { value: new THREE.Vector3() },
  uTorchPos: { value: new THREE.Vector3() },
  uTorchDir: { value: new THREE.Vector3(0, 0, -1) },
  uTorchOn: { value: 0 },
  uSplash: { value: new THREE.Vector4(0, 0, -100, 0) }, // x, z, instante, fuerza del chapuzón
};

// ---------- RNG y ruido deterministas ----------
export function mulberry32(seed) {
  return function () {
    seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rngPerm = mulberry32(44);
const perm = new Uint8Array(512);
{
  const p = Array.from({ length: 256 }, (_, i) => i);
  for (let i = 255; i > 0; i--) { const j = Math.floor(rngPerm() * (i + 1)); [p[i], p[j]] = [p[j], p[i]]; }
  for (let i = 0; i < 512; i++) perm[i] = p[i & 255];
}
const fade = (t) => t * t * t * (t * (t * 6 - 15) + 10);
function grad(h, x, y) {
  switch (h & 7) {
    case 0: return x + y; case 1: return -x + y; case 2: return x - y; case 3: return -x - y;
    case 4: return x; case 5: return -x; case 6: return y; default: return -y;
  }
}
export function noise2(x, y) {
  const X = Math.floor(x) & 255, Y = Math.floor(y) & 255;
  x -= Math.floor(x); y -= Math.floor(y);
  const u = fade(x), v = fade(y);
  const a = perm[X] + Y, b = perm[X + 1] + Y;
  const n = lerp(
    lerp(grad(perm[a], x, y), grad(perm[b], x - 1, y), u),
    lerp(grad(perm[a + 1], x, y - 1), grad(perm[b + 1], x - 1, y - 1), u), v);
  return n * 0.7;
}
export function fbm(x, y, oct = 4) {
  let s = 0, a = 1, f = 1, n = 0;
  for (let i = 0; i < oct; i++) { s += noise2(x * f, y * f) * a; n += a; a *= 0.5; f *= 2.03; }
  return s / n;
}
export const lerp = (a, b, t) => a + (b - a) * t;
// zona de buceo: la costanera desde el roquerío hasta el puerto (metros, x = este, z = sur)
export const DIVE_ZONE = { x0: -345, x1: 62, z0: -500, z1: 160 };
export const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
export function smoothstep(e0, e1, x) { const t = clamp((x - e0) / (e1 - e0), 0, 1); return t * t * (3 - 2 * t); }

// ---------- Batimetría (fuente de verdad para colisiones y malla) ----------
// Costa (Puerto Cisnes) hacia +x (este); Canal Puyuhuapi profundo hacia -x (oeste).
// ---------- Costa real (OpenStreetMap, data/cisnes.json): distancia con signo a la orilla, + = mar ----------
let COAST = null;
function decodeGrid(g) {
  const bin = atob(g.data), u8 = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
  return { ...g, arr: g.type === 'i16' ? new Int16Array(u8.buffer) : new Int8Array(u8.buffer) };
}
export function setCoast(data) { COAST = data ? { fine: decodeGrid(data.sdfFine), coarse: inlandDistance(decodeGrid(data.sdfCoarse)), town: data.places?.find((p) => p.name === 'Puerto Cisnes') } : null; }
// La grilla gruesa guarda la distancia sólo hasta 500 m. Tierra adentro se completa con una
// transformada de distancia (chamfer en dos pasadas) para saber dónde termina el llano del pueblo.
function inlandDistance(g) {
  const { nx, nz, res, scale } = g, src = g.arr, N = nx * nz, D = new Float32Array(N);
  let mx = 0; for (let k = 0; k < N; k++) mx = Math.max(mx, -src[k]);
  const sat = mx / scale - 8; // celdas saturadas (más lejos que el tope guardado)
  for (let k = 0; k < N; k++) { const m = src[k] / scale; D[k] = m >= 0 ? -1 : -m < sat ? -m : Infinity; }
  const d1 = res, d2 = res * Math.SQRT2;
  const relax = (k, kk, w) => { if (D[kk] >= 0 && D[kk] + w < D[k]) D[k] = D[kk] + w; };
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
    const k = j * nx + i; if (D[k] < 0) continue;
    if (i > 0) relax(k, k - 1, d1);
    if (j > 0) { relax(k, k - nx, d1); if (i > 0) relax(k, k - nx - 1, d2); if (i < nx - 1) relax(k, k - nx + 1, d2); }
  }
  for (let j = nz - 1; j >= 0; j--) for (let i = nx - 1; i >= 0; i--) {
    const k = j * nx + i; if (D[k] < 0) continue;
    if (i < nx - 1) relax(k, k + 1, d1);
    if (j < nz - 1) { relax(k, k + nx, d1); if (i < nx - 1) relax(k, k + nx + 1, d2); if (i > 0) relax(k, k + nx - 1, d2); }
  }
  const arr = new Float32Array(N);
  for (let k = 0; k < N; k++) arr[k] = D[k] < 0 ? src[k] : -Math.min(D[k], 6000) * scale;
  return { ...g, arr };
}
function sampleGrid(g, x, z) {
  const fx = (x - g.x0) / g.res, fz = (z - g.z0) / g.res;
  if (fx < 0 || fz < 0 || fx >= g.nx - 1 || fz >= g.nz - 1) return null;
  const i = Math.floor(fx), j = Math.floor(fz), u = fx - i, v = fz - j, a = g.arr, n = g.nx;
  const k = j * n + i;
  return ((a[k] * (1 - u) + a[k + 1] * u) * (1 - v) + (a[k + n] * (1 - u) + a[k + n + 1] * u) * v) / g.scale;
}
export function coastDistance(x, z) {
  if (!COAST) return null;
  return sampleGrid(COAST.fine, x, z) ?? sampleGrid(COAST.coarse, x, z);
}

export function terrainHeight(x, z) {
  const cd = coastDistance(x, z);
  // xs = coordenada "a lo ancho de la costa": la orilla queda en ~44.7 y el canal hacia valores negativos
  const xs = cd === null ? x + Math.sin(z * 0.018) * 14 + Math.sin(z * 0.047 + 1.3) * 5 : 44.7 - cd + Math.sin(z * 0.047 + 1.3) * 1.5;
  // en tierra (costa real conocida): playa, el llano del pueblo y luego los cerros
  if (cd !== null && cd < 0) {
    const n = (fbm(x * 0.025, z * 0.025, 4) * 3.2 + fbm(x * 0.12 + 7, z * 0.12 - 3, 3) * 0.7) * (1 - smoothstep(0, 14, -cd));
    return landHeight(-cd, x, z) + n;
  }
  let h = xs > 42 ? -3 + Math.pow(xs - 42, 1.22) * 0.9 : -3 - (42 - xs) * 0.14;
  h -= smoothstep(-16, -50, xs) * 20; // veril hacia el canal
  h += fbm(x * 0.025, z * 0.025, 4) * 3.2;
  h += fbm(x * 0.12 + 7, z * 0.12 - 3, 3) * 0.7;
  const r = 1 - Math.abs(noise2(x * 0.06 + 11, z * 0.06 + 4));
  h += r * r * r * 1.8 * (0.5 + smoothstep(-10, -40, xs) + smoothstep(30, 45, xs));
  return Math.min(h, 28);
}
// perfil de tierra según la distancia a la orilla (m): playa, el llano del delta donde está el pueblo
// (las casas de OSM llegan a ~750 m de la costa) y luego los cerros boscosos del fiordo, que lejos
// del pueblo nacen casi desde la orilla.
export function landHeight(inland, x, z) {
  const t = COAST?.town, tw = t ? smoothstep(2600, 1300, Math.hypot(x - t.x, z - t.z)) : 0;
  const start = 140 + 660 * tw, ridge = 1 - Math.abs(noise2(x * 0.0016 + 3.1, z * 0.0016 - 1.7));
  const hills = Math.pow(smoothstep(start, start + 1150, inland), 0.8);
  return 0.03 + 2.6 * smoothstep(0, 10, inland) + Math.min(inland, start) * 0.012
    + hills * (650 + ridge * ridge * 650 + fbm(x * 0.004, z * 0.004, 4) * 260)
    + smoothstep(150, 400, inland) * fbm(x * 0.02 + 5, z * 0.02, 3) * 6;
}
export function terrainNormal(x, z, out = new THREE.Vector3()) {
  const e = 0.4;
  const hx = terrainHeight(x + e, z) - terrainHeight(x - e, z);
  const hz = terrainHeight(x, z + e) - terrainHeight(x, z - e);
  return out.set(-hx, 2 * e, -hz).normalize();
}

// ---------- GLSL compartido ----------
export const GLSL_COMMON = /* glsl */`
uniform float uTime;
uniform vec3 uSunDir;
uniform vec3 uCamPos;
uniform vec3 uTorchPos;
uniform vec3 uTorchDir;
uniform float uTorchOn;
// Absorción espectral del agua: el rojo se pierde primero
vec3 absorb(float y){ float d = max(0.0, -y); return exp(-d * vec3(0.16, 0.045, 0.06)); }
float hash12(vec2 p){ vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
vec3 waterLight(vec3 wp, vec3 n, vec3 albedo, float wrap){
  vec3 sunCol = vec3(0.95, 1.0, 0.95) * absorb(wp.y) * 0.9;
  float ndl = max(0.0, (dot(n, uSunDir) + wrap) / (1.0 + wrap));
  vec3 amb = mix(vec3(0.02, 0.07, 0.08), vec3(0.16, 0.36, 0.37), n.y * 0.5 + 0.5) * absorb(wp.y * 0.55);
  vec3 col = albedo * (amb + sunCol * ndl * 0.85);
  vec3 L = uTorchPos - wp; float dist = length(L); L /= max(dist, 0.001);
  float cone = smoothstep(0.84, 0.96, dot(-L, uTorchDir)) * (0.75 + 0.25 * smoothstep(0.96, 0.99, dot(-L, uTorchDir)));
  float att = uTorchOn * cone * 1.5 / (1.0 + dist * dist * 0.12) * exp(-dist * 0.05);
  col += albedo * vec3(1.0, 0.95, 0.88) * att * (max(0.0, dot(n, L)) * 0.8 + 0.2);
  return col;
}
`;

// Crea ShaderMaterial con niebla + uniformes compartidos
export function waterMaterial({ vertexShader, fragmentShader, uniforms = {}, ...rest }) {
  return new THREE.ShaderMaterial({
    uniforms: { ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog), ...U, ...uniforms },
    vertexShader, fragmentShader, fog: true, ...rest,
  });
}

export const FRAG_TAIL = /* glsl */`
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  #include <fog_fragment>
`;
