// Texturas de material (Poly Haven, CC0) y cielo HDRI.
// Los modelos no tienen UV útiles, así que las texturas se proyectan en tres planos (triplanar) desde la
// posición: en el mundo para lo que está quieto, en el objeto para lo que se mueve (cascos).
import * as THREE from 'three';
import { RGBELoader } from 'three/addons/loaders/RGBELoader.js';

const SETS = {
  sand: 'gravelly_sand',            // fondo de arena y grava
  rock: 'rock_face_03',             // rocas y veril
  concrete: 'concrete_floor_worn_001', // losas de muelles y rampa
  metal: 'rusty_metal_02',          // cascos y pilotes de acero
  land: 'aerial_grass_rock',        // tierra y cerros vistos desde arriba
};
export const SKY_HDR = 'textures/overcast_soil_puresky_2k.hdr';

// texturas neutras: con ellas el material queda igual que sin texturas
function solid(r, g, b) {
  const t = new THREE.DataTexture(new Uint8Array([r, g, b, 255]), 1, 1);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.needsUpdate = true;
  return t;
}
export const NEUTRAL = { diff: solid(255, 255, 255), nor: solid(128, 128, 255), rough: solid(255, 255, 255) };

export async function loadTextures(renderer) {
  const loader = new THREE.TextureLoader();
  const aniso = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  const get = (url, srgb) => loader.loadAsync(url).then((t) => {
    t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = aniso;
    if (srgb) t.colorSpace = THREE.SRGBColorSpace;
    return t;
  }).catch((e) => { console.warn('Sin textura', url, e); return null; });
  const out = {};
  await Promise.all(Object.entries(SETS).map(async ([key, id]) => {
    const [diff, nor, rough] = await Promise.all([
      get(`textures/${id}_diff_1k.jpg`, true), get(`textures/${id}_nor_gl_1k.jpg`, false), get(`textures/${id}_rough_1k.jpg`, false)]);
    out[key] = { diff: diff ?? NEUTRAL.diff, nor: nor ?? NEUTRAL.nor, rough: rough ?? NEUTRAL.rough, ok: !!diff };
  }));
  out.sky = await new RGBELoader().loadAsync(SKY_HDR).then((t) => { t.mapping = THREE.EquirectangularReflectionMapping; return t; })
    .catch((e) => { console.warn('Sin cielo HDRI', e); return null; });
  return out;
}

// Funciones GLSL de muestreo triplanar. "detail" devuelve el color dividido por su promedio
// (el último nivel de mipmap): así la textura aporta el grano y el relieve sin cambiar la paleta.
export const GLSL_TRIPLANAR = /* glsl */`
  vec3 triW(vec3 n){ vec3 w = pow(abs(n), vec3(4.0)); return w / (w.x + w.y + w.z); }
  vec3 triTex(sampler2D t, vec3 p, vec3 w){
    return texture2D(t, p.zy).rgb * w.x + texture2D(t, p.xz).rgb * w.y + texture2D(t, p.xy).rgb * w.z;
  }
  vec3 texAvg(sampler2D t){ return max(textureLod(t, vec2(0.5), 12.0).rgb, vec3(0.02)); }
  // relieve: mezcla "whiteout" de los tres mapas de normales en el espacio del mundo
  vec3 triNormal(sampler2D t, vec3 p, vec3 n, vec3 w, float k){
    vec3 tx = texture2D(t, p.zy).xyz * 2.0 - 1.0, ty = texture2D(t, p.xz).xyz * 2.0 - 1.0, tz = texture2D(t, p.xy).xyz * 2.0 - 1.0;
    tx.xy *= k; ty.xy *= k; tz.xy *= k;
    tx = vec3(tx.xy + n.zy, abs(tx.z) * n.x);
    ty = vec3(ty.xy + n.xz, abs(ty.z) * n.y);
    tz = vec3(tz.xy + n.xy, abs(tz.z) * n.z);
    return normalize(tx.zyx * w.x + ty.xzy * w.y + tz.xyz * w.z);
  }
`;

// Añade textura triplanar a un MeshStandardMaterial o MeshLambertMaterial ya existente.
// opts: scale (repeticiones por metro), strength (0..1 del grano de color), normal (fuerza del relieve),
// rough (cuánto manda el mapa de rugosidad), space 'world' | 'object'
export function addDetail(mat, set, { scale = 0.5, strength = 0.85, normal = 1, rough = 0.6, space = 'world' } = {}) {
  if (!set?.ok) return mat;
  const uni = {
    tDetD: { value: set.diff }, tDetN: { value: set.nor }, tDetR: { value: set.rough },
    uDetScale: { value: scale }, uDetK: { value: strength }, uDetNK: { value: normal }, uDetRK: { value: rough },
  };
  const hasRough = 'roughness' in mat;
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, uni);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vDetP; varying vec3 vDetN;')
      .replace('#include <project_vertex>', `#include <project_vertex>
        vec4 dP = vec4(transformed, 1.0); vec3 dN = objectNormal;
        ${space === 'world' ? `
        #ifdef USE_INSTANCING
          dP = instanceMatrix * dP; dN = mat3(instanceMatrix) * dN;
        #endif
        dP = modelMatrix * dP; dN = mat3(modelMatrix) * dN;` : ''}
        vDetP = dP.xyz; vDetN = normalize(dN);`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
        varying vec3 vDetP; varying vec3 vDetN;
        uniform sampler2D tDetD; uniform sampler2D tDetN; uniform sampler2D tDetR;
        uniform float uDetScale; uniform float uDetK; uniform float uDetNK; uniform float uDetRK;
        ${space === 'world' ? '' : 'uniform mat4 modelMatrix;'}
        ${GLSL_TRIPLANAR}`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        vec3 dW = triW(vDetN), dPs = vDetP * uDetScale;
        // dos escalas para que no se note la repetición
        vec3 dTex = mix(triTex(tDetD, dPs, dW), triTex(tDetD, dPs * 0.27 + 0.31, dW), 0.35);
        diffuseColor.rgb *= mix(vec3(1.0), dTex / texAvg(tDetD), uDetK);`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        {
          vec3 gW = normalize((vec4(normal, 0.0) * viewMatrix).xyz);
          ${space === 'world'
            ? 'vec3 pW = triNormal(tDetN, dPs, gW, dW, uDetNK);'
            : `vec3 gO = normalize(gW * mat3(modelMatrix)); // al marco del objeto (rotación: transpuesta)
               vec3 pW = normalize(mat3(modelMatrix) * triNormal(tDetN, dPs, gO, dW, uDetNK));`}
          normal = normalize((viewMatrix * vec4(pW, 0.0)).xyz);
        }`);
    if (hasRough) sh.fragmentShader = sh.fragmentShader.replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
        roughnessFactor = clamp(mix(roughnessFactor, roughnessFactor * triTex(tDetR, dPs, dW).g / texAvg(tDetR).g, uDetRK), 0.04, 1.0);`);
  };
  mat.customProgramCacheKey = () => `detail-${space}-${hasRough}`;
  mat.needsUpdate = true;
  return mat;
}

// Lee el HDRI: dónde está la zona más brillante (el sol tras las nubes) y el color del horizonte,
// para girar el cielo hacia el sol de la escena y teñir la neblina con el mismo color.
export function analyzeSky(tex, sunDir) {
  const { width: W, height: H, data } = tex.image;
  const half = data instanceof Uint16Array, ch = data.length / (W * H);
  const px = (i, j) => {
    const o = (j * W + i) * ch, f = half ? THREE.DataUtils.fromHalfFloat : (v) => v;
    return [f(data[o]), f(data[o + 1]), f(data[o + 2])];
  };
  // fila j (0 = arriba) ↔ elevación; columna i ↔ azimut atan2(z, x)
  const elev = (j) => (0.5 - (j + 0.5) / H) * Math.PI, azim = (i) => ((i + 0.5) / W - 0.5) * 2 * Math.PI;
  const cw = 32, chh = 16, cells = new Float32Array(cw * chh), cnt = new Float32Array(cw * chh);
  const hor = [0, 0, 0], zen = [0, 0, 0]; let nh = 0, nz = 0;
  for (let j = 0; j < H; j += 4) for (let i = 0; i < W; i += 4) {
    const [r, g, b] = px(i, j), L = 0.2126 * r + 0.7152 * g + 0.0722 * b, e = elev(j);
    const k = Math.floor((j / H) * chh) * cw + Math.floor((i / W) * cw);
    cells[k] += L; cnt[k]++;
    if (e > 0.01 && e < 0.07) { hor[0] += r; hor[1] += g; hor[2] += b; nh++; }
    if (e > 1.2) { zen[0] += r; zen[1] += g; zen[2] += b; nz++; }
  }
  let best = -1, bk = 0;
  for (let k = 0; k < cells.length; k++) { const v = cells[k] / Math.max(cnt[k], 1); if (Math.floor(k / cw) < chh / 2 && v > best) { best = v; bk = k; } }
  const hdrAz = azim(((bk % cw) + 0.5) * (W / cw)), sunAz = Math.atan2(sunDir.z, sunDir.x);
  const horizon = new THREE.Color(hor[0] / nh, hor[1] / nh, hor[2] / nh), zenith = new THREE.Color(zen[0] / nz, zen[1] / nz, zen[2] / nz);
  return { rot: hdrAz - sunAz, horizon, zenith, sunElev: elev(((Math.floor(bk / cw)) + 0.5) * (H / chh)) };
}
