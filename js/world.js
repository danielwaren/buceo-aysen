// Entorno: fondo, superficie, rayos de luz, nieve marina, rocas, algas e invertebrados.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { U, GLSL_COMMON, FRAG_TAIL, waterMaterial, terrainHeight, terrainNormal, mulberry32, noise2, fbm, smoothstep, clamp } from './shared.js';
import { GLSL_TRIPLANAR, NEUTRAL, addDetail, analyzeSky } from './textures.js';
import { MIRROR } from './post.js';

const rand = mulberry32(2026);
const rr = (a, b) => a + (b - a) * rand();

// Geometría de alga desde Blender: aH = altura relativa, aBlade = canal R del color
function algaFromModel(models, name, hScale = 1) {
  const m = models?.algae?.scene.getObjectByName(name);
  if (!m?.isMesh) return null;
  const g = m.geometry.clone();
  g.computeBoundingBox();
  const H = g.boundingBox.max.y, pos = g.attributes.position, col = g.attributes.color;
  const aH = new Float32Array(pos.count), aB = new Float32Array(pos.count);
  for (let i = 0; i < pos.count; i++) { aH[i] = Math.max(0, pos.getY(i)) / H * hScale; aB[i] = col ? col.getX(i) : 0; }
  g.setAttribute('aH', new THREE.BufferAttribute(aH, 1));
  g.setAttribute('aBlade', new THREE.BufferAttribute(aB, 1));
  g.deleteAttribute('color');
  return g;
}

// Invertebrados de Blender (models/inverts.glb): el color por vértice da el detalle, la instancia el tono
function invertFromModel(models, name) {
  const m = models?.inverts?.scene.getObjectByName(name);
  return m?.isMesh ? m.geometry.clone() : null;
}

// pilotes con franjas de vida: choritos en la zona intermareal, algas y luego coralinas y anémonas
function pileColor(y, base = 0x2c2a26) {
  const c = new THREE.Color(base);
  if (y > -0.6 && y < 1.4) c.set(0x111318);
  else if (y <= -0.6 && y > -4) c.lerp(new THREE.Color(0x3d4a24), 0.7);
  else if (y <= -4) c.lerp(new THREE.Color(0xa06070), 0.45 + 0.2 * Math.sin(y * 3));
  return c;
}
function pileGeometry(x, z, yb, top, r, base) {
  const h = top - yb + 0.3, g = new THREE.CylinderGeometry(r * 0.88, r, h, 10, Math.max(2, Math.round(h)));
  g.translate(x, yb + h / 2 - 0.3, z);
  const pos = g.attributes.position, col = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) { const c = pileColor(pos.getY(i), base); col.set([c.r, c.g, c.b], i * 3); }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return g.toNonIndexed();
}
// cielo HDRI en dirección d (girado y escalado); lo usan el domo del cielo y el reflejo del agua
const GLSL_SKY = /* glsl */`
  uniform sampler2D tSky; uniform float uSkyRot; uniform float uSkyK; uniform float uHasSky;
  vec3 skyColor(vec3 d){
    float c = cos(uSkyRot), s = sin(uSkyRot);
    d = vec3(c * d.x - s * d.z, max(d.y, 0.0), s * d.x + c * d.z);
    vec2 uv = vec2(atan(d.z, d.x) * 0.15915494 + 0.5, asin(clamp(normalize(d).y, -1.0, 1.0)) * 0.31830989 + 0.5);
    return texture2D(tSky, uv).rgb * uSkyK;
  }`;
function insidePoly(x, z, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, zi] = poly[i], [xj, zj] = poly[j];
    if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}

export function createWorld(scene, models) {
  const statics = []; // {species, pos}
  const specimens = {}; // geometría + material para la vista en primer plano
  const updaters = [];
  const underwaterOnly = []; // se ocultan cuando la cámara está sobre el agua
  const TEX = models?.tex ?? {}, tx = (k) => TEX[k] ?? { ...NEUTRAL, ok: false };
  let surfaceMesh = null; const lowRays = [];
  // cielo HDRI (Poly Haven): girado para que su zona brillante quede hacia el sol de la escena y
  // escalado para que el horizonte tenga el brillo de la neblina de Aysén
  const SKY = { tSky: { value: TEX.sky ?? NEUTRAL.diff }, uSkyRot: { value: 0 }, uSkyK: { value: 1 }, uHasSky: { value: TEX.sky ? 1 : 0 } };
  const skyInfo = TEX.sky ? analyzeSky(TEX.sky, U.uSunDir.value) : null;
  const haze = new THREE.Color(0.68, 0.73, 0.76);
  if (skyInfo) {
    const lum = (c) => 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
    SKY.uSkyRot.value = skyInfo.rot; SKY.uSkyK.value = 0.78 / Math.max(lum(skyInfo.horizon), 1e-3);
    haze.copy(skyInfo.horizon).multiplyScalar(SKY.uSkyK.value).lerp(new THREE.Color(0.66, 0.72, 0.77), 0.6); // neblina fría del fiordo
  }

  // ---------------- Fondo marino ----------------
  {
    // cubre la costanera, el roquerío, el muelle de la Capitanía y el puerto (≈500 × 720 m)
    const geo = new THREE.PlaneGeometry(500, 720, 250, 360);
    geo.rotateX(-Math.PI / 2);
    geo.translate(-120, 0, -170);
    const p = geo.attributes.position;
    for (let i = 0; i < p.count; i++) p.setY(i, terrainHeight(p.getX(i), p.getZ(i)));
    geo.computeVertexNormals();
    const mat = waterMaterial({
      uniforms: {
        tSandD: { value: tx('sand').diff }, tSandN: { value: tx('sand').nor },
        tRockD: { value: tx('rock').diff }, tRockN: { value: tx('rock').nor },
        tLandD: { value: tx('land').diff }, tLandN: { value: tx('land').nor },
      },
      vertexShader: /* glsl */`
        varying vec3 vW; varying vec3 vN;
        #include <fog_pars_vertex>
        void main(){
          vec4 wp = modelMatrix * vec4(position,1.0); vW = wp.xyz; vN = normal;
          vec4 mvPosition = viewMatrix * wp; gl_Position = projectionMatrix * mvPosition;
          #include <fog_vertex>
        }`,
      fragmentShader: /* glsl */`
        ${GLSL_COMMON}
        ${GLSL_TRIPLANAR}
        uniform sampler2D tSandD; uniform sampler2D tSandN; uniform sampler2D tRockD; uniform sampler2D tRockN;
        uniform sampler2D tLandD; uniform sampler2D tLandN;
        varying vec3 vW; varying vec3 vN;
        #include <fog_pars_fragment>
        vec2 h22(vec2 p){ p = vec2(dot(p, vec2(127.1,311.7)), dot(p, vec2(269.5,183.3))); return fract(sin(p)*43758.5453); }
        // Cáusticas propias: diferencia F2-F1 de un voronoi animado
        float vor(vec2 x, float t){
          vec2 n = floor(x), f = fract(x); float f1 = 8.0, f2 = 8.0;
          for(int j=-1;j<=1;j++) for(int i=-1;i<=1;i++){
            vec2 g = vec2(float(i),float(j)); vec2 o = h22(n+g);
            o = 0.5 + 0.45*sin(t + 6.2831*o);
            float d = length(g + o - f);
            if(d < f1){ f2 = f1; f1 = d; } else if(d < f2){ f2 = d; }
          }
          return f2 - f1;
        }
        float caustics(vec2 p){
          float a = vor(p*1.3 + vec2(uTime*0.05, 0.0), uTime*0.9);
          float b = vor(p*1.7 + vec2(0.0, uTime*0.04) + 3.1, uTime*1.1 + 2.0);
          float c = 1.0 - smoothstep(0.0, 0.2, min(a, b));
          return c*c*c;
        }
        float vn(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.0-2.0*f);
          return mix(mix(hash12(i),hash12(i+vec2(1,0)),f.x), mix(hash12(i+vec2(0,1)),hash12(i+vec2(1,1)),f.x), f.y); }
        void main(){
          vec3 n = normalize(vN);
          float slope = 1.0 - n.y;
          float nz = vn(vW.xz*0.35)*0.6 + vn(vW.xz*1.7)*0.4;
          vec3 sand = mix(vec3(0.16,0.15,0.11), vec3(0.27,0.25,0.19), nz);
          sand *= 0.75 + 0.35*vn(vW.xz*0.08 + 20.0);
          vec3 shell = vec3(0.4,0.38,0.34);
          sand = mix(sand, shell, smoothstep(0.72,0.8, vn(vW.xz*3.1)) * 0.6);
          vec3 rock = mix(vec3(0.17,0.19,0.17), vec3(0.3,0.31,0.27), nz);
          vec3 moss = vec3(0.2,0.27,0.14);
          vec3 coral = vec3(0.62,0.33,0.38); // algas coralinas incrustantes
          float r = smoothstep(0.12, 0.3, slope + (nz-0.5)*0.15);
          vec3 alb = mix(sand, rock, r);
          alb = mix(alb, moss, r * smoothstep(0.5,0.8,vn(vW.xz*0.9+5.0)) * smoothstep(-14.0,-4.0,vW.y) * 0.7);
          alb = mix(alb, coral, r * smoothstep(0.62,0.75,vn(vW.xz*1.3+9.0)) * 0.8);
          // limo oscuro en lo profundo
          alb = mix(alb, vec3(0.22,0.23,0.2), smoothstep(-22.0,-38.0,vW.y)*0.6);
          // sobre el agua: piedra mojada en la orilla y luego pasto y matorral
          vec3 landC = mix(vec3(0.2,0.25,0.12), vec3(0.1,0.16,0.08), smoothstep(0.35,0.7,vn(vW.xz*0.05)));
          landC = mix(vec3(0.09,0.085,0.075), landC, smoothstep(0.6, 2.2, vW.y));
          float landK = smoothstep(0.05, 0.6, vW.y);
          alb = mix(alb, landC, landK);
          // texturas fotográficas: grano y relieve de arena, roca y tierra (la paleta la siguen dando los colores de arriba).
          // Bajo el agua la niebla tapa todo más allá de ~50 m: ahí no se gasta en texturas ni cáusticas.
          float camD = length(vW - uCamPos);
          float nearK = max(1.0 - smoothstep(38.0, 52.0, camD), landK);
          vec3 nT = n;
          if (nearK > 0.0) {
            vec3 lp = vW * 0.11;
            vec2 suv = vW.xz * 0.34, suv2 = vec2(suv.y, -suv.x) * 0.71 + 0.43;   // segunda lectura girada: rompe la repetición
            float sm = smoothstep(0.3, 0.7, vn(vW.xz * 0.045));
            vec3 det = mix(texture2D(tSandD, suv).rgb, texture2D(tSandD, suv2).rgb, sm) / texAvg(tSandD);
            vec3 tnS = texture2D(tSandN, suv).xyz * 2.0 - 1.0;
            vec3 nS = normalize(vec3(tnS.x * 0.9 + n.x, abs(tnS.z) * n.y, tnS.y * 0.9 + n.z));
            if (r > 0.01) {                                              // roca solo en pendientes
              vec3 tw = triW(n), rp = vW * 0.21;
              det = mix(det, triTex(tRockD, rp, tw) / texAvg(tRockD), r);
              nS = normalize(mix(nS, triNormal(tRockN, rp, n, tw, 1.3), r));
            }
            if (landK > 0.0) {
              det = mix(det, texture2D(tLandD, lp.xz).rgb / texAvg(tLandD), landK);
              vec3 nL = texture2D(tLandN, lp.xz).xyz * 2.0 - 1.0; nL = normalize(vec3(nL.x * 0.7 + n.x, abs(nL.z) * n.y, nL.y * 0.7 + n.z));
              nS = normalize(mix(nS, nL, landK));
            }
            alb *= mix(vec3(1.0), det, 0.85 * nearK);
            nT = normalize(mix(n, nS, nearK));
          }
          vec3 col = waterLight(vW, nT, alb, 0.2);
          if (vW.y < 0.0 && camD < 45.0 && n.y > 0.3) {
            float cz = caustics(vW.xz) * smoothstep(0.3, 0.9, n.y) * exp(vW.y * 0.13) * (0.4 + 0.6*vn(vW.xz*0.15 + uTime*0.02)) * (1.0 - smoothstep(32.0, 45.0, camD));
            col += alb * cz * vec3(0.9,1.0,0.95) * 0.55;
          }
          gl_FragColor = vec4(col, 1.0);
          ${FRAG_TAIL}
        }`,
    });
    const mesh = new THREE.Mesh(geo, mat);
    scene.add(mesh);
  }

  // ---------------- Superficie vista desde abajo ----------------
  {
    const geo = new THREE.PlaneGeometry(9000, 9000, 1, 1);
    geo.rotateX(Math.PI / 2); // normal hacia abajo
    const mat = waterMaterial({
      side: THREE.DoubleSide,
      uniforms: { uSplash: U.uSplash, ...SKY, ...MIRROR },
      vertexShader: /* glsl */`
        varying vec3 vW;
        #include <fog_pars_vertex>
        void main(){ vec4 wp = modelMatrix*vec4(position,1.0); vW = wp.xyz;
          vec4 mvPosition = viewMatrix*wp; gl_Position = projectionMatrix*mvPosition;
          #include <fog_vertex>
        }`,
      fragmentShader: /* glsl */`
        ${GLSL_COMMON}
        ${GLSL_SKY}
        uniform vec4 uSplash;
        uniform sampler2D tMirror; uniform mat4 uMirrorVP; uniform float uMirrorOn;
        varying vec3 vW;
        #include <fog_pars_fragment>
        void main(){
          vec2 p = vW.xz;
          vec2 w = vec2(
            sin(p.x*0.9 + uTime*1.2) * 0.5 + sin(p.x*0.31 - p.y*0.42 + uTime*0.8) + sin(p.y*1.7 + p.x*0.5 + uTime*1.9)*0.35,
            cos(p.y*0.8 - uTime*1.1) * 0.5 + cos(p.y*0.27 + p.x*0.37 + uTime*0.7) + cos(p.x*1.5 - p.y*0.6 + uTime*1.7)*0.35);
          vec3 V = normalize(vW - uCamPos);
          // espuma del chapuzón: anillo que se abre y se disuelve
          float st = uTime - uSplash.z, sd = length(p - uSplash.xy);
          float foam = uSplash.w * exp(-st * 0.9) * step(0.0, st) * (smoothstep(st * 1.6 + 1.2, st * 1.6 * 0.6, sd) * (0.55 + 0.45 * sin(sd * 9.0 - st * 4.0 + w.x * 3.0)));
          if (uCamPos.y > 0.0) {
            // vista desde arriba: agua oscura del fiordo, reflejo del cielo nublado (Fresnel) y destellos
            // oleaje fino además del largo: rompe el reflejo como en el agua real
            vec2 w2 = vec2(sin(p.x * 3.1 + p.y * 1.3 + uTime * 2.6) + sin(p.x * 5.7 - p.y * 4.1 - uTime * 3.3) * 0.5,
                           cos(p.y * 2.9 - p.x * 1.7 + uTime * 2.3) + cos(p.y * 6.3 + p.x * 3.7 + uTime * 3.1) * 0.5);
            float farK = smoothstep(30.0, 400.0, length(vW - uCamPos));
            vec3 N = normalize(vec3(-(w.x * 0.05 + w2.x * 0.025) * (1.0 - farK * 0.8), 1.0, -(w.y * 0.05 + w2.y * 0.025) * (1.0 - farK * 0.8)));
            float fr = 0.02 + 0.98 * pow(1.0 - max(dot(-V, N), 0.0), 5.0);
            vec3 R = reflect(V, N);
            vec3 skyR = uHasSky > 0.5 ? skyColor(R) : mix(vec3(0.62,0.68,0.7), vec3(0.42,0.52,0.6), clamp(R.y * 1.6, 0.0, 1.0));
            if (uMirrorOn > 0.5) {
              // reflejo real (lanchas, muelle, cerros): proyección del espejo, desplazada por las olas
              vec4 mc = uMirrorVP * vec4(vW, 1.0);
              vec2 muv = clamp(mc.xy / mc.w + N.xz * 0.35 / (1.0 + length(vW - uCamPos) * 0.02), 0.001, 0.999);
              skyR = texture2D(tMirror, muv).rgb;
            }
            vec3 body = vec3(0.03,0.085,0.085) * (0.85 + 0.3 * (0.5 + 0.5 * sin(w.x * 2.0 - w.y)));
            vec3 colA = mix(body, skyR, fr) + vec3(1.0,0.96,0.88) * pow(max(dot(R, normalize(uSunDir)), 0.0), 160.0) * 1.4;
            colA = mix(colA, vec3(0.9,0.94,0.94), clamp(foam, 0.0, 1.0));
            gl_FragColor = vec4(colA, 1.0);
            ${FRAG_TAIL}
            return;
          }
          vec3 Vp = normalize(V + vec3(w.x, 0.0, w.y) * 0.06);
          float win = smoothstep(0.6, 0.7, Vp.y);            // ventana de Snell (~48.6°)
          float ring = smoothstep(0.58,0.66,Vp.y) * (1.0 - smoothstep(0.66,0.74,Vp.y));
          vec3 sky = mix(vec3(0.55,0.78,0.8), vec3(0.9,0.97,0.95), smoothstep(0.7,1.0,Vp.y)) * 1.6;
          float sun = pow(max(dot(Vp, normalize(uSunDir)), 0.0), 90.0) * 5.0;
          if (uHasSky > 0.5) {
            // dentro de la ventana se ve el cielo real, comprimido por la refracción (Snell: sen a = 1.33 sen w)
            float sw = sqrt(max(1.0 - Vp.y * Vp.y, 0.0)), sa = min(sw * 1.333, 1.0);
            vec3 airD = vec3(Vp.x / max(sw, 1e-4) * sa, sqrt(max(1.0 - sa * sa, 0.0)), Vp.z / max(sw, 1e-4) * sa);
            float tr = 1.0 - pow(sa, 8.0) * 0.85;                // Fresnel: el borde de la ventana transmite menos
            sky = skyColor(airD) * vec3(0.72, 0.93, 0.92) * 1.15 * tr;
            sun = pow(max(dot(airD, normalize(uSunDir)), 0.0), 60.0) * 3.0;
          }
          sky += vec3(1.0,0.97,0.85) * sun;
          float rip = 0.5 + 0.5*sin(w.x*2.0+w.y*2.0);
          vec3 tir = vec3(0.05,0.2,0.21) * (0.7 + 0.5*rip);   // reflexión total interna
          vec3 col = mix(tir, sky, win) + ring*vec3(0.3,0.45,0.45);
          col = mix(col, vec3(0.75,0.88,0.86), clamp(foam * 0.8, 0.0, 1.0));
          gl_FragColor = vec4(col, 1.0);
          ${FRAG_TAIL}
        }`,
    });
    const surf = new THREE.Mesh(geo, mat); surfaceMesh = surf;
    surf.position.y = 0;
    surf.renderOrder = -1;
    scene.add(surf);
    updaters.push((dt, cam) => { surf.position.x = cam.position.x; surf.position.z = cam.position.z; });
  }

  // ---------------- Haloclina: capa de agua dulce de los fiordos ----------------
  {
    const geo = new THREE.PlaneGeometry(260, 260, 1, 1); geo.rotateX(-Math.PI / 2);
    const mat = waterMaterial({
      transparent: true, depthWrite: false, side: THREE.DoubleSide,
      vertexShader: `varying vec3 vW;
        #include <fog_pars_vertex>
        void main(){ vec4 wp = modelMatrix*vec4(position,1.0); vW = wp.xyz; vec4 mvPosition = viewMatrix*wp; gl_Position = projectionMatrix*mvPosition;
        #include <fog_vertex>
        }`,
      fragmentShader: `${GLSL_COMMON}
        varying vec3 vW;
        #include <fog_pars_fragment>
        void main(){
          vec2 p = vW.xz*0.35;
          float s = sin(p.x*3.0 + sin(p.y*2.0 + uTime*0.4)*2.0 + uTime*0.3) * sin(p.y*2.6 + sin(p.x*1.7 - uTime*0.3)*2.0);
          float d = length(vW - uCamPos);
          float a = (0.05 + 0.07*smoothstep(0.3,1.0,s)) * smoothstep(1.0, 6.0, d);
          gl_FragColor = vec4(vec3(0.45,0.62,0.48), a);
          ${FRAG_TAIL}
        }`,
    });
    const halo = new THREE.Mesh(geo, mat);
    halo.position.y = -3.2;
    scene.add(halo); underwaterOnly.push(halo);
    updaters.push((dt, cam) => { halo.position.x = cam.position.x; halo.position.z = cam.position.z; });
  }

  // ---------------- Rayos de luz ----------------
  {
    const geo = new THREE.PlaneGeometry(1, 1, 1, 1); geo.translate(0, -0.5, 0);
    const rays = [];
    for (let i = 0; i < 22; i++) {
      const mat = waterMaterial({
        transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, fog: false,
        uniforms: { uSeed: { value: rand() * 100 } },
        vertexShader: `varying vec2 vUv; varying vec3 vW;
          void main(){ vUv = uv; vec4 wp = modelMatrix*vec4(position,1.0); vW = wp.xyz; gl_Position = projectionMatrix*viewMatrix*wp; }`,
        fragmentShader: `${GLSL_COMMON}
          uniform float uSeed; varying vec2 vUv; varying vec3 vW;
          void main(){
            float x = vUv.x;
            float edge = pow(sin(3.14159*x), 2.0);
            float flick = 0.55 + 0.45*sin(uTime*0.6 + uSeed + x*4.0) * sin(uTime*0.37 + uSeed*1.7);
            float top = pow(vUv.y, 1.6);
            float d = length(vW - uCamPos);
            float a = edge * top * flick * exp(vW.y*0.06) * smoothstep(0.0, -2.5, vW.y) * smoothstep(1.5, 6.0, d) * (1.0 - smoothstep(25.0, 45.0, d));
            gl_FragColor = vec4(vec3(0.55,0.85,0.78) * a * 0.16, 1.0);
          }`,
      });
      const m = new THREE.Mesh(geo, mat);
      m.rotation.order = 'YXZ';
      m.userData.w = rr(1.2, 5); m.userData.h = rr(14, 32);
      m.scale.set(m.userData.w, m.userData.h, 1);
      m.position.set(rr(-30, 30), 0, rr(-30, 30));
      m.frustumCulled = false;
      m.visible = false; // en calidad alta los reemplazan los rayos volumétricos del postproceso
      scene.add(m); rays.push(m); lowRays.push(m);
    }
    updaters.push((dt, cam) => {
      for (const r of rays) {
        const dx = r.position.x - cam.position.x, dz = r.position.z - cam.position.z;
        if (dx * dx + dz * dz > 38 * 38) {
          const a = rand() * Math.PI * 2, d = rr(6, 30);
          r.position.x = cam.position.x + Math.cos(a) * d; r.position.z = cam.position.z + Math.sin(a) * d;
        }
        r.rotation.y = Math.atan2(cam.position.x - r.position.x, cam.position.z - r.position.z);
        r.rotation.z = 0.18; // inclinación del sol
      }
    });
  }

  // ---------------- Nieve marina ----------------
  {
    const N = 3200, box = 26;
    const pos = new Float32Array(N * 3), size = new Float32Array(N);
    for (let i = 0; i < N; i++) { pos[i * 3] = rr(0, box); pos[i * 3 + 1] = rr(0, box); pos[i * 3 + 2] = rr(0, box); size[i] = rr(0.6, 2.2); }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('aSize', new THREE.BufferAttribute(size, 1));
    const mat = waterMaterial({
      transparent: true, depthWrite: false, fog: false,
      uniforms: { uBox: { value: box }, uPR: { value: 1 } },
      vertexShader: `${GLSL_COMMON}
        uniform float uBox; uniform float uPR; attribute float aSize; varying float vA; varying float vY;
        void main(){
          vec3 p = position + vec3(sin(uTime*0.13+position.y)*0.35, -uTime*0.04, cos(uTime*0.1+position.x)*0.35);
          p = mod(p - uCamPos + uBox*0.5, uBox) - uBox*0.5 + uCamPos;
          vec4 mv = viewMatrix * vec4(p,1.0);
          gl_Position = projectionMatrix * mv;
          gl_PointSize = aSize * uPR * 22.0 / max(-mv.z, 0.1);
          float d = length(p - uCamPos);
          vA = (1.0 - smoothstep(uBox*0.2, uBox*0.48, d)) * smoothstep(0.15, 0.8, -mv.z) * step(p.y, -0.1);
          vY = p.y;
        }`,
      fragmentShader: `${GLSL_COMMON}
        varying float vA; varying float vY;
        void main(){ vec2 c = gl_PointCoord-0.5; float a = smoothstep(0.5,0.1,length(c)) * vA * 0.55;
          gl_FragColor = vec4(vec3(0.8,0.88,0.82)*(0.35+0.65*absorb(vY*0.5)), a); }`,
    });
    const pts = new THREE.Points(geo, mat);
    pts.frustumCulled = false;
    scene.add(pts); underwaterOnly.push(pts);
    updaters.push(() => { mat.uniforms.uPR.value = Math.min(window.devicePixelRatio, 1.5); });
  }

  // ---------------- Rocas (con color por vértice: coralinas, musgo) ----------------
  {
    const base = new THREE.IcosahedronGeometry(1, 3);
    const p = base.attributes.position;
    const v = new THREE.Vector3();
    for (let i = 0; i < p.count; i++) {
      v.fromBufferAttribute(p, i);
      const d = 1 + noise2(v.x * 1.6 + 3, v.y * 1.6 + v.z) * 0.35 + noise2(v.z * 4, v.x * 4) * 0.08;
      v.multiplyScalar(d); v.y *= 0.7; p.setXYZ(i, v.x, v.y, v.z);
    }
    base.computeVertexNormals();
    const nrm = base.attributes.normal;
    const col = new Float32Array(p.count * 3);
    for (let i = 0; i < p.count; i++) {
      const ny = nrm.getY(i), x = p.getX(i), z = p.getZ(i), y = p.getY(i);
      let c = new THREE.Color(0x3e423c).lerp(new THREE.Color(0x5b5d55), (noise2(x * 3, z * 3 + y) + 1) / 2);
      if (ny > 0.55) c.lerp(new THREE.Color(0x3d4a24), 0.6);
      if (noise2(x * 2.2 + 9, y * 2.2 + z) > 0.25) c.lerp(new THREE.Color(0xb0687a), 0.65); // coralina
      col.set([c.r, c.g, c.b], i * 3);
    }
    base.setAttribute('color', new THREE.BufferAttribute(col, 3));
    const mat = addDetail(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95 }), tx('rock'), { scale: 0.5, strength: 0.85, normal: 1.5, rough: 0.4 });
    const N = 150;
    const rocks = new THREE.InstancedMesh(base, mat, N);
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), pp = new THREE.Vector3();
    let k = 0;
    while (k < N) {
      const x = rr(-120, 60), z = rr(-140, 140);
      const y = terrainHeight(x, z);
      if (y > 1) continue;
      const nrm2 = terrainNormal(x, z);
      const steep = 1 - nrm2.y;
      if (rand() > 0.25 + steep * 2.5) continue;
      const sc = rr(0.5, 2.6) * (steep > 0.3 ? 1.5 : 1);
      s.set(sc * rr(0.8, 1.4), sc * rr(0.6, 1.1), sc * rr(0.8, 1.4));
      q.setFromEuler(new THREE.Euler(rr(-0.3, 0.3), rr(0, 6.28), rr(-0.3, 0.3)));
      pp.set(x, y - sc * 0.25, z);
      m.compose(pp, q, s); rocks.setMatrixAt(k, m);
      k++;
    }
    scene.add(rocks);
  }

  // ---------------- Algas: huiro (Macrocystis) y luga roja ----------------
  const algaMat = (base, tip, sway, glow) => waterMaterial({
    side: THREE.DoubleSide,
    uniforms: { uBase: { value: new THREE.Color(base) }, uTip: { value: new THREE.Color(tip) }, uSway: { value: sway }, uGlow: { value: glow } },
    vertexShader: /* glsl */`
      ${GLSL_COMMON}
      uniform float uSway;
      attribute float aH; attribute float aBlade;
      varying vec3 vW; varying vec3 vN; varying float vH; varying float vB;
      #include <fog_pars_vertex>
      void main(){
        vec4 wp = modelMatrix * instanceMatrix * vec4(position, 1.0);
        vec3 ip = (instanceMatrix * vec4(0.0,0.0,0.0,1.0)).xyz;
        float ph = ip.x*0.21 + ip.z*0.13;
        float sw = pow(aH, 1.35) * uSway;
        wp.x += (sin(uTime*0.5 + ph + aH*2.2)*0.55 + 0.45) * sw;
        wp.z += cos(uTime*0.41 + ph*1.3 + aH*1.7) * 0.5 * sw;
        vec3 n = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * normal);
        wp.xyz += n * sin(uTime*2.1 + ph*3.0 + aH*18.0 + aBlade*3.0) * 0.06 * aBlade;
        vW = wp.xyz; vN = n; vH = aH; vB = aBlade;
        vec4 mvPosition = viewMatrix * wp; gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }`,
    fragmentShader: /* glsl */`
      ${GLSL_COMMON}
      uniform vec3 uBase; uniform vec3 uTip; uniform float uGlow;
      varying vec3 vW; varying vec3 vN; varying float vH; varying float vB;
      #include <fog_pars_fragment>
      void main(){
        vec3 n = normalize(vN) * (gl_FrontFacing ? 1.0 : -1.0);
        vec3 alb = mix(uBase, uTip, clamp(vH*0.6 + vB*0.5, 0.0, 1.0));
        alb *= 0.85 + 0.3*hash12(floor(vW.xz*7.0)+floor(vW.y*3.0));
        vec3 col = waterLight(vW, n, alb, 0.6);
        vec3 V = normalize(uCamPos - vW);
        float trans = pow(max(dot(-V, uSunDir), 0.0), 3.0) * uGlow;  // contraluz: transmisión
        col += alb * vec3(1.0,0.9,0.5) * trans * absorb(vW.y) * 1.4;
        gl_FragColor = vec4(col, 1.0);
        ${FRAG_TAIL}
      }`,
  });

  function kelpGeometry(H, seed) {
    const r = mulberry32(seed);
    const P = [], N = [], AH = [], AB = [], I = [];
    const push = (v, n, h, b) => { P.push(v.x, v.y, v.z); N.push(n.x, n.y, n.z); AH.push(h); AB.push(b); return P.length / 3 - 1; };
    const ph1 = r() * 6, ph2 = r() * 6;
    const stipe = (t) => new THREE.Vector3(Math.sin(t * 3 + ph1) * 0.3 * t, t * H, Math.cos(t * 2.3 + ph2) * 0.3 * t);
    // estipe: tubo de 4 lados
    const SEG = Math.ceil(H * 3), SIDES = 4, rad = 0.018;
    for (let i = 0; i <= SEG; i++) {
      const t = i / SEG, c = stipe(t);
      for (let j = 0; j < SIDES; j++) {
        const a = j / SIDES * Math.PI * 2;
        const n = new THREE.Vector3(Math.cos(a), 0, Math.sin(a));
        push(c.clone().addScaledVector(n, rad), n, t, 0);
      }
    }
    for (let i = 0; i < SEG; i++) for (let j = 0; j < SIDES; j++) {
      const a = i * SIDES + j, b = i * SIDES + (j + 1) % SIDES, c2 = a + SIDES, d = b + SIDES;
      I.push(a, c2, b, b, c2, d);
    }
    // rizoide (grampón)
    for (let k = 0; k < 7; k++) {
      const a = k / 7 * Math.PI * 2 + r();
      const root = new THREE.Vector3(Math.cos(a) * 0.25, -0.05, Math.sin(a) * 0.25);
      const top = new THREE.Vector3(0, 0.25, 0);
      const side = new THREE.Vector3(-Math.sin(a), 0, Math.cos(a)).multiplyScalar(0.04);
      const n = new THREE.Vector3(Math.cos(a), 0.6, Math.sin(a)).normalize();
      const i0 = push(root.clone().add(side), n, 0, 0), i1 = push(root.clone().sub(side), n, 0, 0);
      const i2 = push(top.clone().add(side), n, 0.02, 0), i3 = push(top.clone().sub(side), n, 0.02, 0);
      I.push(i0, i2, i1, i1, i2, i3);
    }
    // láminas con neumatocistos
    let k = 0;
    for (let s = 0.6; s < H - 0.1; s += 0.2 + r() * 0.1, k++) {
      const t = s / H, b = stipe(t);
      const a = k * 2.399 + r() * 0.4;
      const dir = new THREE.Vector3(Math.cos(a), 1.6 + r() * 0.8, Math.sin(a)).normalize();
      const side = new THREE.Vector3().crossVectors(dir, new THREE.Vector3(0, 1, 0)).normalize();
      if (side.lengthSq() < 0.1) side.set(1, 0, 0);
      const nrm = new THREE.Vector3().crossVectors(side, dir).normalize();
      // neumatocisto (rombo)
      const c = b.clone().addScaledVector(dir, 0.05), rp = 0.028;
      const ax = [new THREE.Vector3(rp, 0, 0), new THREE.Vector3(-rp, 0, 0), new THREE.Vector3(0, 0, rp), new THREE.Vector3(0, 0, -rp)];
      const top = push(c.clone().add(new THREE.Vector3(0, rp * 1.3, 0)), new THREE.Vector3(0, 1, 0), t, 0.1);
      const bot = push(c.clone().add(new THREE.Vector3(0, -rp * 1.3, 0)), new THREE.Vector3(0, -1, 0), t, 0.1);
      const ring = ax.map((o) => push(c.clone().add(o), o.clone().normalize(), t, 0.1));
      const order = [0, 2, 1, 3];
      for (let q = 0; q < 4; q++) { const a1 = ring[order[q]], a2 = ring[order[(q + 1) % 4]]; I.push(top, a1, a2, bot, a2, a1); }
      // lámina
      const L = 0.7 + r() * 0.45, W = 0.04 + r() * 0.025, ROWS = 8;
      const start = c.clone().addScaledVector(dir, 0.03);
      let prevL = -1, prevR = -1;
      for (let j = 0; j <= ROWS; j++) {
        const u = j / ROWS;
        const w = W * Math.pow(Math.sin(Math.PI * Math.min(1, u * 0.95 + 0.05)), 0.6) * (1 + 0.15 * Math.sin(u * 20));
        const cc = start.clone().addScaledVector(dir, u * L).addScaledVector(nrm, Math.sin(u * 5 + k) * 0.05).addScaledVector(side, Math.sin(u * 7 + k * 1.3) * 0.02);
        const l = push(cc.clone().addScaledVector(side, w), nrm, t, u);
        const rI = push(cc.clone().addScaledVector(side, -w), nrm, t, u);
        if (prevL >= 0) I.push(prevL, l, prevR, prevR, l, rI);
        prevL = l; prevR = rI;
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3));
    g.setAttribute('aH', new THREE.Float32BufferAttribute(AH, 1));
    g.setAttribute('aBlade', new THREE.Float32BufferAttribute(AB, 1));
    g.setIndex(I);
    return g;
  }

  {
    const kelpMat = algaMat(0x3d2c0e, 0x8c6e22, 1.0, 1.1);
    const kname = (H) => 'kelp_' + String(H).replace('.', '_');
    const variants = [5, 7.5, 10, 13].map((H, i) => ({ H, geo: algaFromModel(models, kname(H)) ?? kelpGeometry(H, 100 + i), list: [] }));
    specimens.huiro = { geo: algaFromModel(models, 'kelp_2_6') ?? kelpGeometry(2.6, 300), mat: kelpMat, sway: 0.12 };
    // bosques de huiro en parches sobre la plataforma (4–14 m)
    const centers = [];
    for (let i = 0; i < 9; i++) centers.push([rr(-12, 36), rr(-70, 70)]);
    centers.push([22, 2], [14, -8]); // cerca del inicio
    for (const [cx, cz] of centers) {
      const n = 12 + Math.floor(rand() * 14);
      for (let i = 0; i < n; i++) {
        const x = cx + rr(-7, 7), z = cz + rr(-7, 7);
        const y = terrainHeight(x, z);
        if (y > -3.5 || y < -15) continue;
        const want = -y - 0.6 - rr(0, 1.5);
        let best = variants[0];
        for (const v of variants) if (v.H <= want) best = v;
        const sc = clamp(want / best.H, 0.8, 1.25);
        best.list.push({ x, y, z, sc, top: y + best.H * sc });
      }
    }
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), pp = new THREE.Vector3();
    for (const v of variants) {
      if (!v.list.length) continue;
      const im = new THREE.InstancedMesh(v.geo, kelpMat, v.list.length);
      v.list.forEach((k, i) => {
        q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), rand() * 6.28);
        s.set(k.sc, k.sc, k.sc); pp.set(k.x, k.y - 0.05, k.z);
        m.compose(pp, q, s); im.setMatrixAt(i, m);
        statics.push({ species: 'huiro', pos: new THREE.Vector3(k.x, k.y, k.z), top: k.top, kind: 'stalk' });
      });
      im.frustumCulled = false;
      scene.add(im);
    }
  }

  {
    // Luga roja (Gigartina skottsbergii): láminas anchas, cortas
    const r = mulberry32(7);
    const P = [], N = [], AH = [], AB = [], I = [];
    for (let k = 0; k < 7; k++) {
      const a = k / 7 * Math.PI * 2 + r() * 0.5;
      const dir = new THREE.Vector3(Math.cos(a) * 0.7, 1, Math.sin(a) * 0.7).normalize();
      const side = new THREE.Vector3(-Math.sin(a), 0, Math.cos(a));
      const nrm = new THREE.Vector3().crossVectors(side, dir).normalize();
      const L = 0.28 + r() * 0.18, W = 0.09 + r() * 0.05;
      let pl = -1, pr = -1;
      for (let j = 0; j <= 5; j++) {
        const u = j / 5;
        const w = W * Math.sin(Math.PI * Math.min(1, u * 0.85 + 0.12));
        const c = dir.clone().multiplyScalar(u * L).addScaledVector(nrm, Math.sin(u * 4 + k) * 0.03);
        const push = (v) => { P.push(v.x, v.y, v.z); N.push(nrm.x, nrm.y, nrm.z); AH.push(u * 0.4); AB.push(u); return P.length / 3 - 1; };
        const l = push(c.clone().addScaledVector(side, w)), rI = push(c.clone().addScaledVector(side, -w));
        if (pl >= 0) I.push(pl, l, pr, pr, l, rI);
        pl = l; pr = rI;
      }
    }
    let g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3));
    g.setAttribute('aH', new THREE.Float32BufferAttribute(AH, 1));
    g.setAttribute('aBlade', new THREE.Float32BufferAttribute(AB, 1));
    g.setIndex(I);
    const blenderLuga = algaFromModel(models, 'luga_0', 0.4);
    if (blenderLuga) g = blenderLuga;
    const mat = algaMat(0x3a0f1a, 0x8a2a3a, 0.25, 0.5);
    specimens.luga = { geo: g, mat, sway: 0.05 };
    const N2 = 160, im = new THREE.InstancedMesh(g, mat, N2);
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), pp = new THREE.Vector3();
    let k = 0;
    while (k < N2) {
      const x = rr(-30, 40), z = rr(-80, 80), y = terrainHeight(x, z);
      if (y > -2.5 || y < -20) continue;
      const sc = rr(0.7, 1.6);
      q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), rand() * 6.28); s.set(sc, sc, sc); pp.set(x, y - 0.03, z);
      m.compose(pp, q, s); im.setMatrixAt(k, m);
      if (k % 3 === 0) statics.push({ species: 'luga', pos: pp.clone() });
      k++;
    }
    im.frustumCulled = false;
    scene.add(im);
  }

  // ---------------- Invertebrados sésiles ----------------
  const placeOnBottom = (count, filter, fn) => {
    let k = 0, guard = 0;
    while (k < count && guard++ < count * 200) {
      const x = rr(-110, 45), z = rr(-120, 120), y = terrainHeight(x, z);
      if (!filter(x, y, z)) continue;
      fn(x, y, z, k); k++;
    }
    return k;
  };

  // Erizo rojo (Loxechinus albus)
  {
    const parts = [new THREE.SphereGeometry(0.055, 12, 8)];
    parts[0].scale(1, 0.65, 1);
    const cone = new THREE.ConeGeometry(0.005, 0.07, 4); cone.translate(0, 0.035, 0);
    for (let i = 0; i < 70; i++) {
      const yv = 1 - (i / 69) * 1.3; if (yv < -0.2) continue;
      const rad = Math.sqrt(Math.max(0, 1 - yv * yv)), th = i * 2.39996;
      const d = new THREE.Vector3(Math.cos(th) * rad, yv, Math.sin(th) * rad).normalize();
      const c = cone.clone();
      c.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d));
      c.translate(d.x * 0.05, d.y * 0.034, d.z * 0.05);
      parts.push(c);
    }
    const bg = invertFromModel(models, 'erizo');
    const geo = bg ?? mergeGeometries(parts.map((g) => g.toNonIndexed()));
    const mat = new THREE.MeshStandardMaterial({ color: 0x4a3f55, roughness: 0.7, emissive: 0x0a0806, vertexColors: !!bg });
    const im = new THREE.InstancedMesh(geo, mat, 90);
    specimens.erizo = { geo, mat };
    const m = new THREE.Matrix4();
    const n = placeOnBottom(90, (x, y) => y < -3 && y > -18, (x, y, z, k) => {
      m.makeRotationY(rand() * 6.28).setPosition(x, y + 0.02, z);
      const c = new THREE.Color().setHSL(rr(0.2, 0.85), 0.28, 0.22);
      im.setMatrixAt(k, m); im.setColorAt(k, c);
      if (k % 2 === 0) statics.push({ species: 'erizo', pos: new THREE.Vector3(x, y + 0.05, z) });
    });
    im.count = n; scene.add(im);
  }

  // Estrella de mar (Cosmasterias lurida)
  {
    const sh = new THREE.Shape();
    for (let i = 0; i <= 10; i++) {
      const a = i / 10 * Math.PI * 2 + Math.PI / 2, rad = i % 2 === 0 ? 0.16 : 0.045;
      const x = Math.cos(a) * rad, y = Math.sin(a) * rad;
      if (i === 0) sh.moveTo(x, y); else sh.lineTo(x, y);
    }
    let geo = invertFromModel(models, 'estrella');
    const fromBlender = !!geo;
    if (!geo) { geo = new THREE.ExtrudeGeometry(sh, { depth: 0.012, bevelEnabled: true, bevelThickness: 0.015, bevelSize: 0.018, bevelSegments: 2, curveSegments: 4 }); geo.rotateX(-Math.PI / 2); }
    const mat = new THREE.MeshStandardMaterial({ color: 0xd8602a, roughness: 0.8, vertexColors: fromBlender });
    const im = new THREE.InstancedMesh(geo, mat, 50);
    specimens.estrella = { geo, mat };
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0);
    const n = placeOnBottom(50, (x, y) => y < -3 && y > -26, (x, y, z, k) => {
      const nn = terrainNormal(x, z);
      q.setFromUnitVectors(up, nn).multiply(new THREE.Quaternion().setFromAxisAngle(up, rand() * 6.28));
      const sc = rr(0.8, 1.4);
      m.compose(new THREE.Vector3(x, y + 0.01, z), q, new THREE.Vector3(sc, sc, sc));
      im.setMatrixAt(k, m);
      im.setColorAt(k, new THREE.Color().setHSL(rand() < 0.7 ? rr(0.02, 0.07) : rr(0.8, 0.9), 0.65, rr(0.35, 0.5)));
      statics.push({ species: 'estrella', pos: new THREE.Vector3(x, y + 0.05, z) });
    });
    im.count = n; scene.add(im);
  }

  // Chorito (Mytilus chilensis): colonias sobre rocas someras
  {
    const shells = [];
    const r = mulberry32(31);
    for (let i = 0; i < 26; i++) {
      const g = new THREE.SphereGeometry(1, 8, 6);
      g.scale(0.035, 0.012, 0.016);
      g.rotateX(r() * 1.2 - 0.6); g.rotateZ(0.6 + r() * 0.8); g.rotateY(r() * 6.28);
      const a = r() * 6.28, d = Math.sqrt(r()) * 0.28;
      g.translate(Math.cos(a) * d, 0.015 + r() * 0.03, Math.sin(a) * d);
      shells.push(g.toNonIndexed());
    }
    const bg = invertFromModel(models, 'chorito');
    const geo = bg ?? mergeGeometries(shells);
    const mat = new THREE.MeshStandardMaterial({ color: bg ? 0x2a3042 : 0x1b1f2c, roughness: 0.35, metalness: 0.3, vertexColors: !!bg });
    const im = new THREE.InstancedMesh(geo, mat, 60);
    specimens.chorito = { geo, mat };
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0);
    const n = placeOnBottom(60, (x, y) => y < -2.5 && y > -10, (x, y, z, k) => {
      q.setFromUnitVectors(up, terrainNormal(x, z));
      const sc = rr(0.9, 1.8);
      m.compose(new THREE.Vector3(x, y, z), q, new THREE.Vector3(sc, sc, sc));
      im.setMatrixAt(k, m);
      statics.push({ species: 'chorito', pos: new THREE.Vector3(x, y + 0.05, z) });
    });
    im.count = n; scene.add(im);
  }

  // Coral de agua fría (Desmophyllum dianthus) en el veril profundo
  {
    const parts = [];
    const r = mulberry32(77);
    for (let c = 0; c < 9; c++) {
      const cup = new THREE.CylinderGeometry(0.03, 0.012, 0.1, 10, 1, true);
      cup.translate(0, 0.05, 0);
      const cupParts = [cup.toNonIndexed()];
      for (let t = 0; t < 18; t++) {
        const a = t / 18 * Math.PI * 2;
        const ten = new THREE.CylinderGeometry(0.002, 0.004, 0.06, 3);
        ten.translate(0, 0.03, 0);
        ten.rotateZ(0.7); ten.rotateY(a);
        ten.translate(Math.cos(a) * 0.022, 0.1, -Math.sin(a) * 0.022);
        cupParts.push(ten.toNonIndexed());
      }
      const g = mergeGeometries(cupParts);
      g.rotateX(r() * 0.8 - 0.4); g.rotateZ(r() * 0.8 - 0.4);
      g.translate(r() * 0.3 - 0.15, r() * 0.06, r() * 0.3 - 0.15);
      parts.push(g);
    }
    const bg = invertFromModel(models, 'coral');
    const geo = bg ?? mergeGeometries(parts);
    const mat = new THREE.MeshStandardMaterial({ color: 0xf2d2c4, roughness: 0.5, emissive: 0x2a1410, transparent: true, opacity: 0.92, vertexColors: !!bg });
    const im = new THREE.InstancedMesh(geo, mat, 70);
    specimens.coral = { geo, mat };
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0);
    const n = placeOnBottom(70, (x, y, z) => y < -16 && y > -40 && terrainNormal(x, z).y < 0.8, (x, y, z, k) => {
      // cuelgan hacia afuera y abajo, como bajo las cornisas del fiordo
      const nn = terrainNormal(x, z); nn.y = -0.4; nn.normalize();
      q.setFromUnitVectors(up, nn);
      const sc = rr(1, 1.8);
      m.compose(new THREE.Vector3(x, y + 0.15, z), q, new THREE.Vector3(sc, sc, sc));
      im.setMatrixAt(k, m);
      statics.push({ species: 'coral', pos: new THREE.Vector3(x, y + 0.15, z) });
    });
    im.count = n; scene.add(im);
  }

  // ---------------- Roquerío: bloques con locos, lapas, cholgas y choros zapato ----------------
  const reef = { x: 4, z: -28, r: 13, boulders: [] };
  const colliders = [];
  {
    const R = models?.reef?.scene;
    const geoOf = (name, fallback) => { const m = R?.getObjectByName(name); return m?.isMesh ? m.geometry.clone() : fallback(); };
    const rockGeos = [0, 1, 2, 3].map((i) => geoOf(`roca_${i}`, () => { const g = new THREE.IcosahedronGeometry(1, 2); g.scale(1.15, 0.68, 1); return g; }));
    const vc = !!R;
    const rockMat = addDetail(new THREE.MeshStandardMaterial({ color: vc ? 0xffffff : 0x5d5a52, roughness: 0.95, vertexColors: vc }), tx('rock'), { scale: 0.55, strength: 0.85, normal: 1.5, rough: 0.4 });
    const r = mulberry32(909);
    const rp = (a, b) => a + (b - a) * r();
    // bloques grandes sin encimarse, y bolones pequeños entre ellos
    const rocks = [];
    for (let tries = 0; rocks.length < 17 && tries < 400; tries++) {
      const a = r() * 6.283, d = Math.sqrt(r()) * reef.r;
      const x = reef.x + Math.cos(a) * d, z = reef.z + Math.sin(a) * d;
      const sc = rp(1.1, 2.6) * (1 - d / reef.r * 0.35);
      if (rocks.some((b) => Math.hypot(b.x - x, b.z - z) < (b.sc + sc) * 0.95)) continue;
      rocks.push({ x, z, sc, hy: rp(0.75, 1.25), rot: r() * 6.283, v: Math.floor(r() * 4) });
    }
    for (let i = 0; i < 40; i++) {
      const a = r() * 6.283, d = Math.sqrt(r()) * (reef.r + 3);
      rocks.push({ x: reef.x + Math.cos(a) * d, z: reef.z + Math.sin(a) * d, sc: rp(0.18, 0.5), hy: rp(0.7, 1.1), rot: r() * 6.283, v: Math.floor(r() * 4), small: true });
    }
    const byV = [[], [], [], []];
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), sv = new THREE.Vector3(), pv = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0);
    for (const b of rocks) {
      b.y = terrainHeight(b.x, b.z) - 0.05 * b.sc;
      q.setFromAxisAngle(up, b.rot); sv.set(b.sc, b.sc * b.hy, b.sc); pv.set(b.x, b.y, b.z);
      b.m = new THREE.Matrix4().compose(pv, q, sv);
      byV[b.v].push(b);
      if (!b.small) {
        reef.boulders.push({ x: b.x, z: b.z, r: b.sc * 1.15 });
        // colisión elipsoidal: el bloque es más ancho que alto
        colliders.push({ c: new THREE.Vector3(b.x, b.y + 0.25 * b.sc * b.hy, b.z), r: b.sc * 1.12, ry: b.sc * b.hy * 0.62 });
      }
    }
    byV.forEach((list, v) => {
      if (!list.length) return;
      const im = new THREE.InstancedMesh(rockGeos[v], rockMat, list.length);
      list.forEach((b, i) => im.setMatrixAt(i, b.m));
      scene.add(im);
    });

    // moluscos: se ubican sobre triángulos reales de la superficie de cada bloque
    const molMat = (name, rough, metal = 0) => new THREE.MeshStandardMaterial({ roughness: rough, metalness: metal, vertexColors: vc, color: vc ? 0xffffff : 0x3a3036 });
    const MOL = {
      loco: { geo: geoOf('loco', () => { const g = new THREE.SphereGeometry(0.06, 12, 8, 0, 6.283, 0, 1.4); g.scale(1, 0.8, 0.85); return g; }), mat: molMat('loco', 0.8), list: [] },
      lapa: { geo: geoOf('lapa', () => { const g = new THREE.ConeGeometry(0.04, 0.022, 16); g.translate(0, 0.011, 0); return g; }), mat: molMat('lapa', 0.7), list: [] },
      cholga: { geo: geoOf('cholga', () => { const g = new THREE.SphereGeometry(0.08, 8, 6); g.scale(0.6, 1, 0.4); return g; }), mat: molMat('cholga', 0.45), list: [] },
      choro: { geo: geoOf('choro', () => { const g = new THREE.SphereGeometry(0.1, 8, 6); g.scale(0.6, 1, 0.45); return g; }), mat: molMat('choro', 0.3, 0.1), list: [] },
    };
    // los modelos de Blender tienen +Z como normal de apoyo; en three.js eso quedó en +Y
    const pa = new THREE.Vector3(), pb = new THREE.Vector3(), pc = new THREE.Vector3(), nrm = new THREE.Vector3(), nm = new THREE.Matrix3();
    function surfacePoint(b, filter) {
      const g = rockGeos[b.v], pos = g.attributes.position, idx = g.index;
      const triCount = idx ? idx.count / 3 : pos.count / 3;
      nm.getNormalMatrix(b.m);
      for (let t = 0; t < 40; t++) {
        const tri = Math.floor(r() * triCount) * 3;
        const ia = idx ? idx.getX(tri) : tri, ib = idx ? idx.getX(tri + 1) : tri + 1, ic = idx ? idx.getX(tri + 2) : tri + 2;
        pa.fromBufferAttribute(pos, ia).applyMatrix4(b.m); pb.fromBufferAttribute(pos, ib).applyMatrix4(b.m); pc.fromBufferAttribute(pos, ic).applyMatrix4(b.m);
        nrm.subVectors(pc, pb).cross(pa.clone().sub(pb)).normalize();
        if (!filter(nrm, pa, b)) continue;
        let u = r(), v = r(); if (u + v > 1) { u = 1 - u; v = 1 - v; }
        const p = pa.clone().addScaledVector(pb.clone().sub(pa), u).addScaledVector(pc.clone().sub(pa), v);
        return { p: p.addScaledVector(nrm, 0.004), n: nrm.clone() };
      }
      return null;
    }
    const place = (sp, p, n, scale) => {
      q.setFromUnitVectors(up, n).multiply(new THREE.Quaternion().setFromAxisAngle(up, r() * 6.283));
      MOL[sp].list.push(new THREE.Matrix4().compose(p, q.clone(), new THREE.Vector3(scale, scale, scale)));
      statics.push({ species: sp, pos: p.clone().addScaledVector(n, 0.05) });
    };
    for (const b of rocks) {
      if (b.small) continue;
      const nLapa = 2 + Math.floor(r() * 4), nLoco = 1 + Math.floor(r() * 3), nCholga = 1 + Math.floor(r() * 2);
      for (let i = 0; i < nLapa; i++) { const s = surfacePoint(b, (n) => n.y > 0.35); if (s) place('lapa', s.p, s.n, rp(0.8, 1.3)); }
      for (let i = 0; i < nLoco; i++) { const s = surfacePoint(b, (n) => n.y > -0.15 && n.y < 0.8); if (s) place('loco', s.p, s.n, rp(0.85, 1.35)); }
      for (let i = 0; i < nCholga; i++) { const s = surfacePoint(b, (n, p) => n.y > -0.3 && n.y < 0.55 && p.y < b.y + b.sc * b.hy * 0.45); if (s) place('cholga', s.p, s.n, rp(0.9, 1.4)); }
    }
    // locos que salen a cazar sobre el fondo y choros zapato semienterrados entre las piedras
    for (let i = 0; i < 14; i++) {
      const a = r() * 6.283, d = Math.sqrt(r()) * (reef.r + 2);
      const x = reef.x + Math.cos(a) * d, z = reef.z + Math.sin(a) * d;
      if (colliders.some((c) => Math.hypot(c.c.x - x, c.c.z - z) < c.r * 0.9)) continue;
      const y = terrainHeight(x, z), n = terrainNormal(x, z);
      if (i < 5) place('loco', new THREE.Vector3(x, y + 0.004, z), n, rp(0.9, 1.3));
      else place('choro', new THREE.Vector3(x, y - 0.01, z), n, rp(0.85, 1.2));
    }
    for (const [sp, o] of Object.entries(MOL)) {
      specimens[sp] = { geo: o.geo, mat: o.mat };
      if (!o.list.length) continue;
      const im = new THREE.InstancedMesh(o.geo, o.mat, o.list.length);
      o.list.forEach((mm, i) => im.setMatrixAt(i, mm));
      scene.add(im);
    }
  }

  // ---------------- Muelle de Puerto Cisnes (trazado real de OpenStreetMap) ----------------
  for (const pier of models?.coast?.piers ?? []) {
    if (pier.k !== 'pier' || pier.area) continue;
    const pts = pier.p.map(([x, z]) => new THREE.Vector2(x, z));
    if (!pts.some((p) => Math.abs(p.x) < 170 && Math.abs(p.y) < 170)) continue;
    const DECK_Y = 2.2, W = 4.2, SPAN = 5;
    const piles = [], deck = [];
    for (let s = 0; s < pts.length - 1; s++) {
      const a = pts[s], b = pts[s + 1], L = a.distanceTo(b), dir = b.clone().sub(a).normalize(), side = new THREE.Vector2(-dir.y, dir.x);
      const g = new THREE.BoxGeometry(L, 0.45, W);
      g.rotateY(-Math.atan2(dir.y, dir.x)); g.translate((a.x + b.x) / 2, DECK_Y, (a.y + b.y) / 2);
      deck.push(g);
      for (let t = 0; t <= L; t += SPAN) {
        for (const off of [-W / 2 + 0.3, W / 2 - 0.3]) {
          const x = a.x + dir.x * t + side.x * off, z = a.y + dir.y * t + side.y * off, yb = terrainHeight(x, z);
          if (yb > DECK_Y - 0.5) continue;
          piles.push(pileGeometry(x, z, yb, DECK_Y, 0.26));
          colliders.push({ cyl: true, x, z, r: 0.26, top: DECK_Y });
          if (yb < -1.5 && rand() < 0.7) statics.push({ species: 'chorito', pos: new THREE.Vector3(x, Math.min(-0.8, yb + 2), z) });
        }
      }
    }
    if (piles.length) scene.add(new THREE.Mesh(mergeGeometries(piles), addDetail(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9 }), tx('concrete'), { scale: 0.7, strength: 0.75, normal: 1.0 })));
    if (deck.length) scene.add(new THREE.Mesh(mergeGeometries(deck.map((g) => g.toNonIndexed())), addDetail(new THREE.MeshStandardMaterial({ color: 0x5a554c, roughness: 0.95 }), tx('concrete'), { scale: 0.35, strength: 0.9, normal: 1.2, rough: 0.5 })));
    reef.pier = pts.map((p) => [p.x, p.y]); reef.pierDeck = DECK_Y + 0.225; reef.pierW = W;
  }

  // ---------------- Puerto de Puerto Cisnes: muelle principal, rampa de barcazas y naves ----------------
  const port = buildPort(scene, models, colliders, statics, updaters, tx);

  // ---------------- Sobre la superficie: cielo, cerros y casas (para la entrada al agua) ----------------
  const above = buildAbove(scene, models, updaters, SKY, haze, tx);

  return {
    statics, specimens, reef, colliders, port, above, surface: surfaceMesh, haze,
    setLowRays(v) { for (const m of lowRays) m.visible = v; },
    splash: above.splash,
    setAbove(v) { above.set(v); for (const o of underwaterOnly) o.visible = !v; },
    update(dt, cam) { for (const u of updaters) u(dt, cam); },
  };
}

// Puerto (trazados reales de OpenStreetMap): el muelle principal sobre pilotes, la rampa donde las
// barcazas bajan su portalón, una nave mayor atracada, lanchas fondeadas en boyas y una lancha en tránsito.
function buildPort(scene, models, colliders, statics, updaters, tx) {
  const C = models?.coast, P = models?.port?.scene;
  const port = { vessels: [], moving: null, head: null, ramp: null };
  if (!C) return port;
  const rand = mulberry32(4242), rp = (a, b) => a + rand() * (b - a);
  const isSea = (x, z, d = 0) => terrainHeight(x, z) < -d;
  // casco de acero pintado: el óxido aporta grano y rugosidad (en el marco del casco, porque las naves se mueven)
  const hullMat = addDetail(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.7, metalness: 0.15, side: THREE.DoubleSide }),
    tx('metal'), { scale: 0.35, strength: 0.3, normal: 0.7, rough: 0.7, space: 'object' });
  const concrete = (color, o = {}) => addDetail(new THREE.MeshStandardMaterial({ color, roughness: 0.95, ...o }), tx('concrete'), { scale: 0.32, strength: 0.9, normal: 1.2, rough: 0.5 });
  const meshOf = (name, fallback) => {
    const m = P?.getObjectByName(name);
    return m?.isMesh ? new THREE.Mesh(m.geometry, hullMat) : fallback();
  };
  const dims = { barcaza: [55, 13, 2.6], nave: [40, 10, 3.4], lancha_0: [13, 4.2, 1.4], lancha_1: [13, 4.2, 1.4], bote: [6, 2.1, 0.55] };
  const boxBoat = (kind) => () => { const [L, B, T] = dims[kind]; const g = new THREE.BoxGeometry(L, T + 2, B); g.translate(0, 1 - T / 2, 0); return new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color: 0x2a3440 })); };
  // a = rumbo de la proa en el plano (x, z); el modelo mira a +X
  function addVessel(kind, x, z, a, opts = {}) {
    const [L, B, T] = dims[kind];
    const root = new THREE.Group(); root.add(meshOf(kind, boxBoat(kind)));
    root.position.set(x, 0, z); root.rotation.y = -a;
    scene.add(root);
    const v = { kind, x, z, a, L, B, T, root, name: opts.name ?? '', phase: rand() * 6.283 };
    port.vessels.push(v);
    if (!opts.moving) colliders.push({ box: true, x, z, ux: Math.cos(a), uz: Math.sin(a), hl: L / 2, hb: B / 2 * (kind === 'barcaza' ? 1 : 0.85), y0: -T - 0.1, y1: 6 }); // sin salida por arriba: sobre el casco solo hay aire
    return v;
  }
  // vaivén suave en el agua
  updaters.push(() => {
    const t = U.uTime.value;
    for (const v of port.vessels) {
      const k = v.kind === 'barcaza' ? 0.25 : v.kind === 'nave' ? 0.4 : 1;
      v.root.position.y = Math.sin(t * 0.9 + v.phase) * 0.06 * k;
      v.root.rotation.x = Math.sin(t * 0.7 + v.phase) * 0.02 * k;
      v.root.rotation.z = Math.sin(t * 0.55 + v.phase * 1.3) * 0.012 * k;
    }
  });

  // --- muelle principal: losa de hormigón sobre pilotes de acero
  const jetty = C.piers.filter((p) => p.area).sort((a, b) => b.p.length - a.p.length)[0];
  if (jetty) {
    const poly = jetty.p, DECK = 3.2;
    const shape = new THREE.Shape(poly.map(([x, z]) => new THREE.Vector2(x, -z)));
    const deck = new THREE.ExtrudeGeometry(shape, { depth: 1.1, bevelEnabled: false });
    deck.rotateX(-Math.PI / 2); deck.translate(0, DECK - 1.1, 0);
    scene.add(new THREE.Mesh(deck, concrete(0x8c877c)));
    // pilotes: grilla de 5 m dentro del trazado más una fila en cada borde
    const spots = [];
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (const [x, z] of poly) { minX = Math.min(minX, x); maxX = Math.max(maxX, x); minZ = Math.min(minZ, z); maxZ = Math.max(maxZ, z); }
    for (let x = minX; x <= maxX; x += 5) for (let z = minZ; z <= maxZ; z += 5) if (insidePoly(x, z, poly)) spots.push([x, z]);
    for (let i = 0; i < poly.length - 1; i++) {
      const [ax, az] = poly[i], [bx, bz] = poly[i + 1], L = Math.hypot(bx - ax, bz - az);
      const ux = (bx - ax) / L, uz = (bz - az) / L;
      for (let t = 1; t < L - 0.5; t += 4.5) {
        const px = ax + ux * t, pz = az + uz * t;
        // 0.8 m hacia adentro del borde
        for (const sgn of [1, -1]) { const qx = px - uz * 0.8 * sgn, qz = pz + ux * 0.8 * sgn; if (insidePoly(qx, qz, poly)) { spots.push([qx, qz]); break; } }
      }
    }
    const piles = [];
    for (const [x, z] of spots) {
      const yb = terrainHeight(x, z);
      if (yb > -0.4) continue;
      piles.push(pileGeometry(x, z, yb, DECK - 1, 0.34, 0x3a2e26));
      colliders.push({ cyl: true, x, z, r: 0.34, top: DECK });
      if (yb < -2 && rand() < 0.45) statics.push({ species: 'chorito', pos: new THREE.Vector3(x + 0.4, Math.min(-0.8, yb + 2.5), z) });
    }
    if (piles.length) scene.add(new THREE.Mesh(mergeGeometries(piles), addDetail(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, metalness: 0.2 }), tx('metal'), { scale: 0.6, strength: 0.7, normal: 1.0 })));
    port.jetty = poly; port.jettyDeck = DECK;
    // cara de atraque: el borde largo que da al agua más profunda
    let best = null;
    for (let i = 0; i < poly.length - 1; i++) {
      const [ax, az] = poly[i], [bx, bz] = poly[i + 1], L = Math.hypot(bx - ax, bz - az);
      if (L < 35 || !isSea(ax, az, 1) || !isSea(bx, bz, 1)) continue;
      const mx = (ax + bx) / 2, mz = (az + bz) / 2, ux = (bx - ax) / L, uz = (bz - az) / L;
      let nx = -uz, nz = ux; if (insidePoly(mx + nx * 2, mz + nz * 2, poly)) { nx = -nx; nz = -nz; }
      const depth = -terrainHeight(mx + nx * 15, mz + nz * 15);
      const face = { mx, mz, ux, uz, nx, nz, L, depth };
      if (!best || depth > best.depth) { if (best) port.otherFace = best; best = face; } else if (!port.otherFace) port.otherFace = face;
    }
    if (best) {
      port.head = best;
      // defensas verticales de goma en la cara de atraque
      const fend = [];
      for (let t = -best.L / 2 + 3; t < best.L / 2 - 2; t += 6) {
        const g = new THREE.CylinderGeometry(0.35, 0.35, 4.2, 10); g.translate(best.mx + best.ux * t + best.nx * 0.3, 0.9, best.mz + best.uz * t + best.nz * 0.3); fend.push(g);
      }
      scene.add(new THREE.Mesh(mergeGeometries(fend), new THREE.MeshStandardMaterial({ color: 0x101010, roughness: 0.8 })));
      const off = dims.nave[1] / 2 + 0.9;
      addVessel('nave', best.mx + best.nx * off - best.ux * 2, best.mz + best.nz * off - best.uz * 2, Math.atan2(best.uz, best.ux), { name: 'Nave mayor atracada' });
    }
    const of = port.otherFace;
    if (of) addVessel('lancha_0', of.mx + of.nx * 3.2 + of.ux * 8, of.mz + of.nz * 3.2 + of.uz * 8, Math.atan2(-of.uz, -of.ux), { name: 'Lancha atracada' });
  }

  // --- rampa de conectividad (Muelle Local): losa inclinada donde varan las barcazas
  const rampArea = C.piers.filter((p) => p.area).sort((a, b) => a.p.length - b.p.length)[0];
  const term = C.terminals.find((t) => /local/i.test(t.name)) ?? C.terminals[0];
  if (rampArea && rampArea !== jetty && term) {
    const pts = rampArea.p.slice(0, -1);
    const cx = pts.reduce((s, p) => s + p[0], 0) / pts.length, cz = pts.reduce((s, p) => s + p[1], 0) / pts.length;
    let ux = term.x - cx, uz = term.z - cz; const len0 = Math.hypot(ux, uz); ux /= len0; uz /= len0; // hacia el mar
    // la losa cruza la línea de agua en el extremo que marca OpenStreetMap y sigue bajando ~13 %
    const W = 9, sx = -uz, sz = ux, t0 = -len0 - 6, t1 = len0 + 40;
    const yAt = (t) => Math.min(2.4, -0.13 * (t - len0));
    const pos = [], col = [], idx = [];
    const v = (x, y, z) => { pos.push(x, y, z); const c = pileColor(y, 0x8a857a); if (y > -0.6 && y < 1.4) c.set(0x5a5a50); col.push(c.r, c.g, c.b); return pos.length / 3 - 1; };
    const NS = 28, rows = [];
    for (let i = 0; i <= NS; i++) {
      const t = t0 + (t1 - t0) * i / NS, x = cx + ux * t, z = cz + uz * t, y = yAt(t);
      const lx = x - sx * W / 2, lz = z - sz * W / 2, rx = x + sx * W / 2, rz = z + sz * W / 2;
      const lb = Math.min(terrainHeight(lx, lz), y) - 0.6, rb = Math.min(terrainHeight(rx, rz), y) - 0.6;
      rows.push([v(lx, y, lz), v(rx, y, rz), v(lx, lb, lz), v(rx, rb, rz)]);
    }
    for (let i = 0; i < NS; i++) {
      const [a0, b0, c0, d0] = rows[i], [a1, b1, c1, d1] = rows[i + 1];
      idx.push(a0, a1, b1, a0, b1, b0);            // superficie
      idx.push(c0, c1, a1, c0, a1, a0);            // muro izquierdo
      idx.push(b0, b1, d1, b0, d1, d0);            // muro derecho
    }
    { const [a, b, c, d] = rows[NS]; idx.push(a, d, c, a, b, d); }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3)); g.setIndex(idx);
    g.computeVertexNormals();
    scene.add(new THREE.Mesh(g, concrete(0xffffff, { vertexColors: true, side: THREE.DoubleSide })));
    // colisión de la rampa: cajas escalonadas bajo la losa
    for (let i = 0; i < NS; i += 2) {
      const t = t0 + (t1 - t0) * (i + 1) / NS;
      colliders.push({ box: true, x: cx + ux * t, z: cz + uz * t, ux, uz, hl: (t1 - t0) / NS, hb: W / 2, y0: -40, y1: yAt(t) });
    }
    port.ramp = { x: cx + ux * len0, z: cz + uz * len0, ux, uz, poly: [
      [cx + ux * t0 - sx * W / 2, cz + uz * t0 - sz * W / 2], [cx + ux * t1 - sx * W / 2, cz + uz * t1 - sz * W / 2],
      [cx + ux * t1 + sx * W / 2, cz + uz * t1 + sz * W / 2], [cx + ux * t0 + sx * W / 2, cz + uz * t0 + sz * W / 2]] };
    // la barcaza vara la proa donde la losa cruza la línea de agua y baja su portalón
    const tw = len0 - 2, L = dims.barcaza[0];
    const bx = cx + ux * (tw + L / 2), bz = cz + uz * (tw + L / 2);
    addVessel('barcaza', bx, bz, Math.atan2(-uz, -ux), { name: 'Barcaza en la rampa' });
  }

  // --- fondeadero: lanchas y un bote en boyas, con su cabo al muerto de concreto
  const boyaGeo = P?.getObjectByName('boya')?.geometry, muertoGeo = P?.getObjectByName('muerto')?.geometry;
  const boyaMat = new THREE.MeshStandardMaterial({ vertexColors: !!boyaGeo, color: boyaGeo ? 0xffffff : 0xe8602a, roughness: 0.5 });
  const lineMat = new THREE.MeshStandardMaterial({ color: 0x3a3428, roughness: 1 });
  const free = (x, z, r) => port.vessels.every((v) => Math.hypot(v.x - x, v.z - z) > r + v.L / 2) &&
    !(port.jetty && (insidePoly(x, z, port.jetty) || port.jetty.some(([px, pz]) => Math.hypot(px - x, pz - z) < 14)));
  const moor = (x, z, boat, a) => {
    const yb = terrainHeight(x, z);
    const buoy = new THREE.Mesh(boyaGeo ?? new THREE.SphereGeometry(0.55, 12, 8), boyaMat);
    buoy.position.set(x, -0.15, z); scene.add(buoy);
    const block = new THREE.Mesh(muertoGeo ?? new THREE.BoxGeometry(1.4, 0.8, 1.4), boyaGeo ? hullMat : concrete(0x6a6a62));
    const mx = x + rp(-3, 3), mz = z + rp(-3, 3), myb = terrainHeight(mx, mz);
    block.position.set(mx, myb - 0.15, mz); block.rotation.y = rand() * 6; scene.add(block);
    // cabo con algo de catenaria: dos tramos
    const mid = new THREE.Vector3((x + mx) / 2 + rp(-1, 1), (myb + 0.8) * 0.55, (z + mz) / 2 + rp(-1, 1));
    for (const [p0, p1] of [[new THREE.Vector3(mx, myb + 0.7, mz), mid], [mid, new THREE.Vector3(x, -0.5, z)]]) {
      const d = p1.clone().sub(p0), cg = new THREE.CylinderGeometry(0.035, 0.035, d.length(), 5);
      const m = new THREE.Mesh(cg, lineMat); m.position.copy(p0).addScaledVector(d, 0.5);
      m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize()); scene.add(m);
    }
    colliders.push({ c: new THREE.Vector3(mx, myb + 0.2, mz), r: 0.9, ry: 0.5 });
    if (yb < -4 && rand() < 0.8) statics.push({ species: 'chorito', pos: new THREE.Vector3(mx, myb + 0.9, mz) });
    if (boat) addVessel(boat, x - Math.cos(a) * (dims[boat][0] / 2 + 1.5), z - Math.sin(a) * (dims[boat][0] / 2 + 1.5), a, { name: 'Lancha fondeada' });
  };
  const fleet = ['lancha_1', 'bote', 'lancha_0', null, 'bote', null, null];
  let placed = 0;
  for (let tries = 0; tries < 400 && placed < fleet.length; tries++) {
    const x = rp(-235, -30), z = rp(-450, -170);
    if (!isSea(x, z, 5) || !free(x, z, 12)) continue;
    moor(x, z, fleet[placed], 1.2 + rp(-0.4, 0.4)); // todas borneadas con la corriente del canal
    placed++;
  }

  // --- lancha en tránsito: recorre el frente costero y entra al puerto
  const route = [[-110, -360], [-70, -250], [-75, -120], [-60, 30], [-110, 120], [-190, 60], [-215, -120], [-190, -250], [-150, -330]];
  if (route.every(([x, z]) => isSea(x, z, 3))) {
    const v = addVessel('lancha_1', route[0][0], route[0][1], 0, { moving: true, name: 'Lancha en tránsito' });
    const segs = route.map((p, i) => { const q = route[(i + 1) % route.length]; return { p, q, L: Math.hypot(q[0] - p[0], q[1] - p[1]) }; });
    const total = segs.reduce((s, g) => s + g.L, 0), SPEED = 4.5;
    port.moving = v;
    updaters.push((dt) => {
      let d = (U.uTime.value * SPEED) % total, i = 0;
      while (d > segs[i].L) { d -= segs[i].L; i++; }
      const { p, q, L } = segs[i], k = d / L;
      // curva suave: mezcla el rumbo con el del tramo siguiente al acercarse al vértice
      const a0 = Math.atan2(q[1] - p[1], q[0] - p[0]), n = segs[(i + 1) % segs.length], a1 = Math.atan2(n.q[1] - n.p[1], n.q[0] - n.p[0]);
      let da = a1 - a0; da = Math.atan2(Math.sin(da), Math.cos(da));
      const a = a0 + da * smoothstep(0.85, 1, k);
      v.x = p[0] + (q[0] - p[0]) * k; v.z = p[1] + (q[1] - p[1]) * k; v.a = a;
      v.root.position.x = v.x; v.root.position.z = v.z; v.root.rotation.y = -a;
      v.root.rotation.z = 0.03 + Math.sin(U.uTime.value * 2.2) * 0.01; // asienta la popa al andar
    });
  }
  port.addVessel = addVessel;
  port.insidePoly = insidePoly;
  return port;
}

// Lo que se ve desde la lancha o el muelle antes de entrar al agua: cielo nublado de Aysén,
// los cerros boscosos alrededor del canal (desde la costa real) y las casas de Puerto Cisnes (OSM).
function buildAbove(scene, models, updaters, SKY, haze, tx) {
  const group = new THREE.Group(); group.visible = false; scene.add(group);
  const rand = mulberry32(777);
  // cielo
  const skyMat = new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, fog: false,
    uniforms: { uSunDir: U.uSunDir, uTime: U.uTime, uHaze: { value: haze }, ...SKY },
    vertexShader: `varying vec3 vD; void main(){ vD = normalize(position); vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0); gl_Position = p.xyww; }`,
    fragmentShader: `varying vec3 vD; uniform vec3 uSunDir; uniform float uTime; uniform vec3 uHaze;
      ${GLSL_SKY}
      float h(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5); }
      float n(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f); return mix(mix(h(i), h(i+vec2(1,0)), f.x), mix(h(i+vec2(0,1)), h(i+vec2(1,1)), f.x), f.y); }
      void main(){
        vec3 d = normalize(vD);
        float y = max(d.y, 0.0);
        vec3 col;
        if (uHasSky > 0.5) col = skyColor(d);
        else {
          col = mix(vec3(0.74,0.78,0.8), vec3(0.47,0.57,0.66), pow(y, 0.6));
          vec2 q = d.xz / max(d.y + 0.15, 0.05) * 1.4 + vec2(uTime * 0.01, 0.0);
          float c = n(q) * 0.55 + n(q * 2.1) * 0.3 + n(q * 4.3) * 0.15;
          col = mix(col, vec3(0.86,0.88,0.89), smoothstep(0.45, 0.8, c) * smoothstep(0.0, 0.25, y) * 0.8);
          col += vec3(1.0, 0.95, 0.85) * pow(max(dot(d, normalize(uSunDir)), 0.0), 24.0) * 0.35;
        }
        // neblina del fiordo en el horizonte: el mismo color que la niebla de la escena
        col = mix(col, uHaze, (1.0 - smoothstep(-0.02, 0.16, d.y)) * 0.9);
        gl_FragColor = vec4(col, 1.0);
      }`,
  });
  const sky = new THREE.Mesh(new THREE.SphereGeometry(5000, 48, 24), skyMat);
  sky.frustumCulled = false; sky.renderOrder = -2;
  group.add(sky);
  updaters.push((dt, cam) => { if (group.visible) sky.position.copy(cam.position); });

  // cerros y orilla lejana: la misma función de relieve que el fondo, a 20 m por vértice
  {
    const S = 4800, SEG = 240, geo = new THREE.PlaneGeometry(S, S, SEG, SEG);
    geo.rotateX(-Math.PI / 2);
    const pos = geo.attributes.position, col = new Float32Array(pos.count * 3), c = new THREE.Color();
    const inLocal = (x, z) => x > -368 && x < 128 && z > -528 && z < 188; // ahí manda el fondo detallado
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i), z = pos.getZ(i);
      let y = terrainHeight(x, z);
      if (inLocal(x, z)) y -= 3;
      pos.setY(i, y);
      const k = noise2(x * 0.01, z * 0.01) * 0.5 + 0.5;
      if (y < 1.5) c.setRGB(0.1, 0.1, 0.09);                                        // roca mojada
      else if (y < 12) c.setRGB(0.2 + k * 0.05, 0.25 + k * 0.04, 0.12);              // pasto del llano
      else if (y < 620) c.setRGB(0.07 + k * 0.03, 0.13 + k * 0.04, 0.07);            // bosque siempreverde
      else if (y < 820) c.setRGB(0.24, 0.25, 0.22);                                 // roca de altura
      else c.setRGB(0.82, 0.85, 0.88);                                              // nieve
      col.set([c.r, c.g, c.b], i * 3);
    }
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    geo.computeVertexNormals();
    group.add(new THREE.Mesh(geo, addDetail(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95 }), tx('land'), { scale: 0.045, strength: 0.9, normal: 1.4, rough: 0.3 })));
  }

  // casas de Puerto Cisnes: planta real de OSM, alturas y colores de pueblo patagónico
  const B = models?.coast?.buildings ?? [];
  if (B.length) {
    const walls = [0xe9e2cf, 0xcfe0e6, 0xd9493a, 0xe8c547, 0x6f9a6a, 0xf2f0ea, 0x3d6f9a, 0xc98a4a, 0xa7c4a0];
    const roofs = [0x8a2f28, 0x4a4f55, 0x2f5f45, 0x2e4a6e, 0x6a6e72, 0x9a3b2a];
    const geos = [], cw = new THREE.Color(), cr = new THREE.Color();
    for (const poly of B) {
      if (poly.length < 4) continue;
      let cx = 0, cz = 0, area = 0;
      for (let i = 0; i < poly.length - 1; i++) { cx += poly[i][0]; cz += poly[i][1]; area += poly[i][0] * poly[i + 1][1] - poly[i + 1][0] * poly[i][1]; }
      cx /= poly.length - 1; cz /= poly.length - 1; area = Math.abs(area) / 2;
      if (area < 6) continue;
      const h = area > 400 ? 6 + rand() * 3 : 2.8 + rand() * (area > 120 ? 3.5 : 2.2);
      const base = terrainHeight(cx, cz) - 0.6;
      const shape = new THREE.Shape(poly.slice(0, -1).map(([x, z]) => new THREE.Vector2(x, -z)));
      const g = new THREE.ExtrudeGeometry(shape, { depth: h + 0.6, bevelEnabled: false });
      g.rotateX(-Math.PI / 2); g.translate(0, base, 0);
      const ng = g.index ? g.toNonIndexed() : g; ng.computeVertexNormals();
      cw.set(walls[Math.floor(rand() * walls.length)]); cr.set(roofs[Math.floor(rand() * roofs.length)]);
      const n = ng.attributes.normal, cc = new Float32Array(n.count * 3);
      for (let i = 0; i < n.count; i++) { const k = n.getY(i) > 0.5 ? cr : cw; cc.set([k.r, k.g, k.b], i * 3); }
      ng.setAttribute('color', new THREE.BufferAttribute(cc, 3));
      ng.deleteAttribute('uv');
      geos.push(ng);
    }
    if (geos.length) group.add(new THREE.Mesh(mergeGeometries(geos), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.82 })));
  }

  // gotas del chapuzón (sobre el agua)
  const ND = 260, dpos = new Float32Array(ND * 3), dvel = new Float32Array(ND * 3);
  const dgeo = new THREE.BufferGeometry(); dgeo.setAttribute('position', new THREE.BufferAttribute(dpos, 3));
  const drops = new THREE.Points(dgeo, new THREE.PointsMaterial({ color: 0xf2f6f6, size: 0.09, transparent: true, opacity: 0.9, depthWrite: false }));
  drops.frustumCulled = false; drops.visible = false; scene.add(drops);
  let dropT = 99;
  updaters.push((dt) => {
    if (!drops.visible) return;
    dropT += dt;
    for (let i = 0; i < ND; i++) {
      dvel[i * 3 + 1] -= 9.8 * dt;
      dpos[i * 3] += dvel[i * 3] * dt; dpos[i * 3 + 1] += dvel[i * 3 + 1] * dt; dpos[i * 3 + 2] += dvel[i * 3 + 2] * dt;
      if (dpos[i * 3 + 1] < 0) dpos[i * 3 + 1] = -50; // al volver al agua desaparece
    }
    dgeo.attributes.position.needsUpdate = true;
    if (dropT > 2.5) drops.visible = false;
  });

  return {
    group, skyMat,
    set(v) { group.visible = v; },
    splash(x, z, strength = 1) {
      U.uSplash.value.set(x, z, U.uTime.value, strength);
      for (let i = 0; i < ND; i++) {
        const a = rand() * 6.283, r = rand() * 0.9, up = 2.5 + rand() * 4.5 * strength;
        dpos.set([x + Math.cos(a) * r, 0.05, z + Math.sin(a) * r], i * 3);
        dvel.set([Math.cos(a) * (0.6 + rand() * 2.2), up, Math.sin(a) * (0.6 + rand() * 2.2)], i * 3);
      }
      dropT = 0; drops.visible = true;
    },
  };
}
