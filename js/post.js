// Luz en pantalla: oclusión ambiental (sombras de contacto) y rayos de sol bajo el agua,
// calculados desde el búfer de profundidad, y el reflejo plano de la superficie vista desde arriba.
import * as THREE from 'three';
import { Pass, FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import { U } from './shared.js';

// ruido de valor precalculado (256×256, se repite sin costuras): una lectura de textura en vez de cuatro hashes
function noiseTexture() {
  const N = 256, data = new Uint8Array(N * N);
  let a = 1234567;
  for (let i = 0; i < data.length; i++) { a = (a * 1664525 + 1013904223) >>> 0; data[i] = a >>> 24; }
  const t = new THREE.DataTexture(data, N, N, THREE.RedFormat);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.magFilter = t.minFilter = THREE.LinearFilter; t.generateMipmaps = false; t.needsUpdate = true;
  return t;
}
const GLSL_VIEW = /* glsl */`
  uniform sampler2D tDepth; uniform mat4 uProj; uniform mat4 uProjInv; uniform mat4 uCamWorld; uniform vec2 uRes;
  vec3 viewPos(vec2 uv, float d){ vec4 p = uProjInv * vec4(vec3(uv, d) * 2.0 - 1.0, 1.0); return p.xyz / p.w; }
  float depthAt(vec2 uv){ return texture2D(tDepth, uv).x; }
  float ign(vec2 p){ return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }
`;
const VERT = 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }';

export class LightPass extends Pass {
  constructor(camera) {
    super();
    this.camera = camera;
    const view = () => ({ tDepth: { value: null }, uProj: { value: new THREE.Matrix4() }, uProjInv: { value: new THREE.Matrix4() }, uCamWorld: { value: new THREE.Matrix4() }, uRes: { value: new THREE.Vector2(1, 1) } });
    // rayos de sol bajo el agua, a media resolución: son luz difusa, no necesitan más detalle
    this.raysRT = new THREE.WebGLRenderTarget(2, 2, { type: THREE.HalfFloatType, depthBuffer: false });
    this.raysMat = new THREE.ShaderMaterial({
      depthTest: false, depthWrite: false,
      uniforms: { ...view(), tNoise: { value: noiseTexture() }, uTime: U.uTime, uSunDir: U.uSunDir, uRayCol: { value: new THREE.Color(0.42, 0.78, 0.7) } },
      vertexShader: VERT,
      fragmentShader: /* glsl */`
        ${GLSL_VIEW}
        uniform sampler2D tNoise; uniform float uTime; uniform vec3 uSunDir; uniform vec3 uRayCol;
        varying vec2 vUv;
        float vn(vec2 p){ p += 0.5; vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return textureLod(tNoise, (i + f - 0.5) / 256.0, 0.0).r; }
        // crestas de ruido: la red de líneas brillantes que el oleaje enfoca (como las cáusticas del fondo),
        // proyectada a lo largo del rayo de sol
        float shaft(vec2 s){
          float r1 = 1.0 - abs(vn(s * 0.12 + vec2(uTime * 0.025, uTime * 0.012)) * 2.0 - 1.0);
          float r2 = 1.0 - abs(vn(s * 0.41 - vec2(uTime * 0.045, -uTime * 0.04) + 7.3) * 2.0 - 1.0);
          return pow(r1, 4.0) * (0.3 + 0.7 * pow(r2, 3.0));
        }
        void main(){
          float d = depthAt(vUv);
          vec3 P = viewPos(vUv, d);
          vec3 ro = uCamWorld[3].xyz;
          vec3 rd = normalize(mat3(uCamWorld) * (d < 1.0 ? P : viewPos(vUv, 0.999)));
          float L = d < 1.0 ? min(length(P), 32.0) : 32.0;
          if (rd.y > 0.0) L = min(L, -ro.y / rd.y);
          vec2 hz = uSunDir.xz / 1.33;                          // sol refractado (Snell)
          vec3 sr = vec3(hz.x, sqrt(max(1.0 - dot(hz, hz), 0.0)), hz.y);
          float mu = dot(rd, sr), g = 0.35;
          float phase = (1.0 - g * g) / pow(1.0 + g * g - 2.0 * g * mu, 1.5) * 0.3;
          float acc = 0.0, stepL = L / 16.0, nz = ign(gl_FragCoord.xy);
          for (int i = 0; i < 16; i++) {
            float t = (float(i) + nz) * stepL;
            vec3 p = ro + rd * t;
            acc += shaft(p.xz + sr.xz * (-p.y / sr.y)) * exp(p.y * 0.07) * exp(-t * 0.13);
          }
          gl_FragColor = vec4(uRayCol * min(acc * stepL * phase, 0.45), 1.0);
        }`,
    });
    this.raysQuad = new FullScreenQuad(this.raysMat);
    // composición: oclusión ambiental desde la profundidad + rayos
    this.material = new THREE.ShaderMaterial({
      depthTest: false, depthWrite: false,
      uniforms: { ...view(), tDiffuse: { value: null }, tRays: { value: this.raysRT.texture },
        uAO: { value: 1 }, uAOK: { value: 4.5 }, uRays: { value: 1 }, uAbove: { value: 0 }, uDebug: { value: 0 } },
      vertexShader: VERT,
      fragmentShader: /* glsl */`
        ${GLSL_VIEW}
        uniform sampler2D tDiffuse; uniform sampler2D tRays;
        uniform float uAO; uniform float uAOK; uniform float uRays; uniform float uAbove; uniform float uDebug;
        varying vec2 vUv;
        void main(){
          vec3 col = texture2D(tDiffuse, vUv).rgb;
          float d = depthAt(vUv);
          vec3 P = viewPos(vUv, d);
          float dist = length(P);
          // --- oclusión ambiental (normales reconstruidas con el vecino más parecido)
          if (uAO > 0.0 && d < 1.0 && dist < 48.0) {
            vec2 px = 1.0 / uRes;
            vec3 Pl = viewPos(vUv - vec2(px.x, 0.0), depthAt(vUv - vec2(px.x, 0.0)));
            vec3 Pr = viewPos(vUv + vec2(px.x, 0.0), depthAt(vUv + vec2(px.x, 0.0)));
            vec3 Pb = viewPos(vUv - vec2(0.0, px.y), depthAt(vUv - vec2(0.0, px.y)));
            vec3 Pt = viewPos(vUv + vec2(0.0, px.y), depthAt(vUv + vec2(0.0, px.y)));
            vec3 dx = abs(Pl.z - P.z) < abs(Pr.z - P.z) ? P - Pl : Pr - P;
            vec3 dy = abs(Pb.z - P.z) < abs(Pt.z - P.z) ? P - Pb : Pt - P;
            vec3 N = normalize(cross(dx, dy));
            float R = 0.9 + dist * 0.03;
            float rPx = min(R * uProj[1][1] * 0.5 * uRes.y / max(-P.z, 0.05), 140.0);
            float occ = 0.0, ang = ign(gl_FragCoord.xy) * 6.2831;
            for (int i = 0; i < 10; i++) {
              float fi = (float(i) + 0.5) / 10.0;
              float a = ang + float(i) * 2.39996;
              vec2 suv = vUv + vec2(cos(a), sin(a)) * mix(0.08, 1.0, fi) * rPx * px;
              vec3 v = viewPos(suv, depthAt(suv)) - P;
              float vv = dot(v, v);
              occ += max(dot(v, N) * inversesqrt(vv + 1e-4) - 0.2, 0.0) * smoothstep(R * R * 1.8, R * R * 0.2, vv);
            }
            float ao = pow(clamp(1.0 - occ / 10.0 * uAOK, 0.0, 1.0), 1.8);
            ao = mix(1.0, ao, uAO * (1.0 - smoothstep(28.0, 48.0, dist)));
            if (uDebug > 0.5 && uDebug < 1.5) { gl_FragColor = vec4(vec3(ao), 1.0); return; }
            col *= ao;
          }
          if (uRays > 0.0 && uAbove < 0.5) {
            vec3 rays = texture2D(tRays, vUv).rgb * uRays;
            if (uDebug > 1.5) { gl_FragColor = vec4(rays * 3.0, 1.0); return; }
            col += rays;
          }
          gl_FragColor = vec4(col, 1.0);
        }`,
    });
    this.fsQuad = new FullScreenQuad(this.material);
  }
  setSize(w, h) {
    this.material.uniforms.uRes.value.set(w, h);
    const hw = Math.max(2, Math.round(w / 2)), hh = Math.max(2, Math.round(h / 2));
    this.raysRT.setSize(hw, hh); this.raysMat.uniforms.uRes.value.set(hw, hh);
  }
  render(renderer, writeBuffer, readBuffer) {
    const cam = this.camera, u = this.material.uniforms;
    for (const m of [this.material, this.raysMat]) {
      const v = m.uniforms;
      v.tDepth.value = readBuffer.depthTexture;
      v.uProj.value.copy(cam.projectionMatrix); v.uProjInv.value.copy(cam.projectionMatrixInverse); v.uCamWorld.value.copy(cam.matrixWorld);
    }
    if (u.uRays.value > 0 && u.uAbove.value < 0.5) { renderer.setRenderTarget(this.raysRT); this.raysQuad.render(renderer); }
    u.tDiffuse.value = readBuffer.texture;
    renderer.setRenderTarget(this.renderToScreen ? null : writeBuffer);
    this.fsQuad.render(renderer);
  }
  dispose() { this.material.dispose(); this.raysMat.dispose(); this.raysRT.dispose(); this.fsQuad.dispose(); this.raysQuad.dispose(); }
}

// Reflejo plano en la superficie (y = 0): cámara espejada con plano de corte oblicuo, a media resolución.
export const MIRROR = { tMirror: { value: null }, uMirrorVP: { value: new THREE.Matrix4() }, uMirrorOn: { value: 0 } };
export function createMirror(renderer, scene, camera) {
  const rt = new THREE.WebGLRenderTarget(2, 2, { type: THREE.HalfFloatType });
  MIRROR.tMirror.value = rt.texture;
  const vcam = new THREE.PerspectiveCamera();
  const rot = new THREE.Matrix4(), n = new THREE.Vector3(0, 1, 0), cp = new THREE.Vector3(), rp = new THREE.Vector3();
  const look = new THREE.Vector3(), target = new THREE.Vector3(), view = new THREE.Vector3();
  const plane = new THREE.Plane(), clip = new THREE.Vector4(), q = new THREE.Vector4();
  const hidden = [];
  return {
    hide(...objs) { hidden.push(...objs); },
    setSize(w, h, pr) { rt.setSize(Math.max(2, Math.round(w * pr * 0.5)), Math.max(2, Math.round(h * pr * 0.5))); },
    render(on) {
      MIRROR.uMirrorOn.value = on ? 1 : 0;
      if (!on) return;
      cp.setFromMatrixPosition(camera.matrixWorld);
      rp.set(cp.x, 0, cp.z);
      rot.extractRotation(camera.matrixWorld);
      view.subVectors(rp, cp).reflect(n).negate().add(rp);
      look.set(0, 0, -1).applyMatrix4(rot).add(cp);
      target.subVectors(rp, look).reflect(n).negate().add(rp);
      vcam.position.copy(view);
      vcam.up.set(0, 1, 0).applyMatrix4(rot).reflect(n);
      vcam.lookAt(target);
      vcam.near = camera.near; vcam.far = camera.far;
      vcam.updateMatrixWorld();
      vcam.projectionMatrix.copy(camera.projectionMatrix);
      MIRROR.uMirrorVP.value.set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1)
        .multiply(vcam.projectionMatrix).multiply(vcam.matrixWorldInverse);
      // plano de corte oblicuo: nada bajo la superficie entra al reflejo
      plane.setFromNormalAndCoplanarPoint(n, rp).applyMatrix4(vcam.matrixWorldInverse);
      clip.set(plane.normal.x, plane.normal.y, plane.normal.z, plane.constant);
      const e = vcam.projectionMatrix.elements;
      q.set((Math.sign(clip.x) + e[8]) / e[0], (Math.sign(clip.y) + e[9]) / e[5], -1, (1 + e[10]) / e[14]);
      clip.multiplyScalar(2 / clip.dot(q));
      e[2] = clip.x; e[6] = clip.y; e[10] = clip.z + 1 - 0.003; e[14] = clip.w;
      const prev = renderer.getRenderTarget(), vis = hidden.map((o) => o.visible);
      hidden.forEach((o) => (o.visible = false));
      renderer.setRenderTarget(rt); renderer.clear(); renderer.render(scene, vcam);
      renderer.setRenderTarget(prev);
      hidden.forEach((o, i) => (o.visible = vis[i]));
    },
  };
}
