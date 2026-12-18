// Buzo científico procedural: traje seco, capucha, máscara, ala/BCD con placa,
// botella de acero con banda Nitrox, regulador, octopus, manómetro, computador,
// linterna, pizarra y aletas tipo jet. Mira hacia -z, espalda hacia +y.
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';

export function createDiver() {
  const root = new THREE.Group();
  const body = new THREE.Group(); root.add(body);

  const std = (color, roughness = 0.6, metalness = 0, extra = {}) => new THREE.MeshStandardMaterial({ color, roughness, metalness, ...extra });
  const M = {
    suit: std(0x15171b, 0.62), panel: std(0x1f2d45, 0.55), accent: std(0xe2601f, 0.5),
    rubber: std(0x0a0b0c, 0.85), web: std(0x101010, 0.9), wing: std(0x1c1d1f, 0.7),
    metal: std(0xd5d9dd, 0.22, 1.0), tank: std(0x8d969c, 0.35, 0.8), yellow: std(0xe6cf2a, 0.45), green: std(0x23843a, 0.5),
    hose: std(0x0d0d0e, 0.55), hoseY: std(0xe9bf12, 0.5),
    glass: std(0x0b2328, 0.05, 0.9, { emissive: 0x03100f }),
    screen: std(0x05121a, 0.3, 0, { emissive: 0x2bb8ff, emissiveIntensity: 0.9 }),
    slate: std(0xeceeed, 0.7), lens: std(0xfff3d6, 0.2, 0, { emissive: 0xfff0cc, emissiveIntensity: 0.0 }),
    fin: std(0x0e0f10, 0.6), finRail: std(0x2b2f33, 0.5),
  };
  const add = (geo, mat, parent = body, pos, rot, scale) => {
    const m = new THREE.Mesh(geo, mat);
    if (pos) m.position.set(...pos);
    if (rot) m.rotation.set(...rot);
    if (scale) m.scale.set(...scale);
    parent.add(m); return m;
  };
  const capsuleZ = (r, len, segs = 14) => { const g = new THREE.CapsuleGeometry(r, len, 6, segs); g.rotateX(Math.PI / 2); return g; };
  const tube = (pts, r, mat, parent = body) => add(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts.map((p) => new THREE.Vector3(...p))), 40, r, 7), mat, parent);

  // ---- Torso (traje seco) ----
  add(capsuleZ(0.19, 0.52, 18), M.suit, body, [0, 0, 0], null, [1.18, 0.86, 1]);
  add(capsuleZ(0.192, 0.3, 18), M.panel, body, [0, -0.012, -0.12], null, [1.17, 0.84, 1]);       // panel de pecho
  add(new THREE.BoxGeometry(0.012, 0.01, 0.42), M.metal, body, [0.04, -0.168, -0.06], [0, 0.5, 0]); // cierre estanco diagonal
  add(new THREE.CylinderGeometry(0.03, 0.03, 0.02, 12), M.metal, body, [-0.16, -0.08, -0.25], [0, 0, 1.2]); // válvula de purga
  add(new THREE.CylinderGeometry(0.032, 0.032, 0.02, 12), M.rubber, body, [0.0, -0.15, -0.26]);        // válvula de inflado del traje
  // ---- Cabeza: capucha, máscara, regulador ----
  const head = new THREE.Group(); head.position.set(0, 0.07, -0.56); body.add(head);
  add(capsuleZ(0.1, 0.08), M.suit, body, [0, 0.04, -0.47]); // cuello
  add(new THREE.SphereGeometry(0.115, 20, 16), M.rubber, head, [0, 0.02, -0.03], null, [1, 1.02, 1.12]);
  add(new RoundedBoxGeometry(0.19, 0.08, 0.06, 3, 0.02), M.rubber, head, [0, 0.03, -0.14]);       // faldón de silicona
  add(new RoundedBoxGeometry(0.17, 0.06, 0.02, 2, 0.008), M.glass, head, [0, 0.035, -0.172]);       // lente
  add(new THREE.TorusGeometry(0.122, 0.009, 6, 30), M.rubber, head, [0, 0.04, -0.02], [Math.PI / 2, 0, 0], [1, 1.12, 1]); // correa
  add(new THREE.SphereGeometry(0.03, 10, 8), M.metal, head, [0.12, 0.04, -0.05], null, [0.5, 1, 1]);   // hebilla
  add(new THREE.SphereGeometry(0.03, 10, 8), M.metal, head, [-0.12, 0.04, -0.05], null, [0.5, 1, 1]);
  const reg = new THREE.Group(); reg.position.set(0, -0.045, -0.15); head.add(reg);
  add(new THREE.CylinderGeometry(0.043, 0.043, 0.05, 18), M.hose, reg, [0, 0, 0], [Math.PI / 2, 0, 0]);
  add(new THREE.CylinderGeometry(0.03, 0.03, 0.012, 16), M.finRail, reg, [0, 0, -0.028], [Math.PI / 2, 0, 0]); // purga
  add(new RoundedBoxGeometry(0.11, 0.022, 0.03, 2, 0.008), M.hose, reg, [0, -0.04, 0.0]);                     // escape en T
  const exhaust = new THREE.Object3D(); exhaust.position.set(0, -0.05, -0.0); reg.add(exhaust);

  // ---- Placa, ala (BCD) y arnés ----
  add(new RoundedBoxGeometry(0.28, 0.02, 0.48, 2, 0.008), M.metal, body, [0, 0.175, 0.0]);            // placa de acero
  add(new RoundedBoxGeometry(0.5, 0.07, 0.6, 3, 0.03), M.wing, body, [0, 0.2, 0.03]);                 // ala
  add(new THREE.BoxGeometry(0.5, 0.072, 0.02), M.accent, body, [0, 0.2, -0.26]);                     // ribete
  for (const s of [-1, 1]) {
    tube([[s * 0.12, 0.19, -0.26], [s * 0.21, 0.08, -0.35], [s * 0.19, -0.1, -0.33], [s * 0.12, -0.17, -0.12], [s * 0.1, -0.17, 0.2]], 0.014, M.web);
    add(new THREE.TorusGeometry(0.025, 0.005, 6, 14), M.metal, body, [s * 0.17, -0.14, -0.3], [0.3, 0, 0]); // anillas D
    add(new RoundedBoxGeometry(0.09, 0.07, 0.15, 2, 0.02), M.web, body, [s * 0.215, -0.04, 0.26]);       // bolsillos de lastre
  }
  add(new THREE.TorusGeometry(0.2, 0.012, 6, 30), M.web, body, [0, 0, 0.24], [0, 0, 0], [1.2, 0.86, 1]); // cincha
  add(new RoundedBoxGeometry(0.07, 0.03, 0.05, 2, 0.01), M.metal, body, [0, -0.17, 0.24]);              // hebilla

  // ---- Botella 12 L de acero con banda Nitrox ----
  const tank = new THREE.Group(); tank.position.set(0, 0.32, 0.06); body.add(tank);
  add(new THREE.CylinderGeometry(0.092, 0.092, 0.56, 26), M.tank, tank, [0, 0, 0], [Math.PI / 2, 0, 0]);
  add(new THREE.SphereGeometry(0.092, 26, 12, 0, Math.PI * 2, 0, Math.PI / 2), M.tank, tank, [0, 0, -0.28], [-Math.PI / 2, 0, 0]);
  add(new THREE.SphereGeometry(0.092, 26, 12, 0, Math.PI * 2, 0, Math.PI / 2), M.tank, tank, [0, 0, 0.28], [Math.PI / 2, 0, 0]);
  add(new THREE.CylinderGeometry(0.0935, 0.0935, 0.1, 26, 1, true), M.yellow, tank, [0, 0, -0.2], [Math.PI / 2, 0, 0]);
  add(new THREE.CylinderGeometry(0.094, 0.094, 0.025, 26, 1, true), M.green, tank, [0, 0, -0.2], [Math.PI / 2, 0, 0]);
  for (const z of [-0.06, 0.16]) add(new THREE.TorusGeometry(0.094, 0.012, 6, 26), M.web, tank, [0, 0, z]); // cinchas de botella
  // grifería DIN y primera etapa
  add(new THREE.CylinderGeometry(0.025, 0.03, 0.07, 12), M.metal, tank, [0, 0, -0.39], [Math.PI / 2, 0, 0]);
  add(new RoundedBoxGeometry(0.07, 0.05, 0.05, 2, 0.01), M.metal, tank, [0, 0, -0.43]);
  add(new THREE.TorusGeometry(0.03, 0.009, 6, 16), M.rubber, tank, [0, 0.06, -0.43], [Math.PI / 2, 0, 0]); // volante
  add(new THREE.CylinderGeometry(0.035, 0.035, 0.06, 14), M.metal, tank, [0.055, 0, -0.43], [0, 0, Math.PI / 2]); // primera etapa
  // mangueras (en coordenadas del cuerpo)
  tube([[0.07, 0.32, -0.37], [0.2, 0.25, -0.42], [0.18, 0.08, -0.55], [0.08, -0.0, -0.7], [0.03, 0.025, -0.71]], 0.011, M.hose);     // regulador primario
  tube([[0.06, 0.33, -0.36], [0.22, 0.16, -0.3], [0.2, -0.08, -0.28], [0.08, -0.19, -0.3]], 0.01, M.hoseY);                            // octopus
  add(new THREE.CylinderGeometry(0.036, 0.036, 0.045, 14), M.hoseY, body, [0.07, -0.21, -0.31], [0, 0, Math.PI / 2]);
  tube([[-0.04, 0.33, -0.36], [-0.21, 0.24, -0.36], [-0.25, 0.05, -0.38], [-0.2, -0.1, -0.33]], 0.011, M.hose);                       // corrugado de inflado
  add(new RoundedBoxGeometry(0.05, 0.04, 0.09, 2, 0.01), M.finRail, body, [-0.19, -0.13, -0.32]);
  tube([[-0.06, 0.32, -0.34], [-0.25, 0.15, -0.12], [-0.25, 0.0, 0.15], [-0.2, -0.12, 0.27]], 0.01, M.hose);                            // manómetro
  const spg = add(new THREE.CylinderGeometry(0.035, 0.035, 0.03, 18), M.hose, body, [-0.19, -0.15, 0.3], [0.4, 0, 0]);
  add(new THREE.CircleGeometry(0.03, 18), M.slate, spg, [0, -0.016, 0], [Math.PI / 2, 0, 0]);

  // ---- Brazos ----
  const arms = {};
  for (const s of [-1, 1]) {
    const shoulder = new THREE.Group(); shoulder.position.set(s * 0.25, 0.0, -0.3); body.add(shoulder);
    add(new THREE.SphereGeometry(0.075, 12, 10), M.suit, shoulder);
    const upper = new THREE.Group(); shoulder.add(upper);
    add(capsuleZ(0.06, 0.2), M.suit, upper, [0, 0, -0.14]);
    add(capsuleZ(0.0615, 0.03), M.accent, upper, [0, 0, -0.08]);
    const elbow = new THREE.Group(); elbow.position.z = -0.29; upper.add(elbow);
    add(capsuleZ(0.052, 0.2), M.suit, elbow, [0, 0, -0.13]);
    const hand = new THREE.Group(); hand.position.z = -0.28; elbow.add(hand);
    add(new THREE.SphereGeometry(0.05, 12, 10), M.rubber, hand, [0, 0, -0.04], null, [1.1, 0.7, 1.5]); // guante seco
    add(capsuleZ(0.017, 0.05), M.rubber, hand, [-s * 0.04, 0.0, -0.04], [0, -s * 0.6, 0]);
    arms[s] = { shoulder, upper, elbow, hand };
  }
  // computador de buceo en muñeca izquierda
  const comp = new THREE.Group(); comp.position.set(0, 0.05, -0.2); arms[-1].elbow.add(comp);
  add(new RoundedBoxGeometry(0.075, 0.025, 0.065, 2, 0.01), M.hose, comp);
  add(new THREE.PlaneGeometry(0.058, 0.048), M.screen, comp, [0, 0.0135, 0], [-Math.PI / 2, 0, 0]);
  // linterna en mano derecha
  const torch = new THREE.Group(); torch.position.set(0, 0.03, -0.06); arms[1].hand.add(torch);
  add(new THREE.CylinderGeometry(0.028, 0.024, 0.16, 16), M.finRail, torch, [0, 0, -0.04], [Math.PI / 2, 0, 0]);
  add(new THREE.CylinderGeometry(0.034, 0.03, 0.035, 16), M.metal, torch, [0, 0, -0.13], [Math.PI / 2, 0, 0]);
  const lens = add(new THREE.CircleGeometry(0.03, 16), M.lens, torch, [0, 0, -0.149], [Math.PI, 0, 0]);
  const torchTip = new THREE.Object3D(); torchTip.position.z = -0.16; torch.add(torchTip);
  tube([[0, 0, 0.05], [0.03, -0.05, 0.15], [0.05, -0.04, 0.3]], 0.008, M.hose, torch); // cable al canister
  // pizarra científica en mano izquierda
  const slate = add(new RoundedBoxGeometry(0.18, 0.008, 0.13, 2, 0.004), M.slate, arms[-1].hand, [0.05, -0.02, -0.08], [0, 0.4, 0]);
  for (let i = 0; i < 5; i++) add(new THREE.BoxGeometry(0.15, 0.002, 0.002), M.hose, slate, [0, 0.005, -0.045 + i * 0.022]);

  // ---- Piernas y aletas ----
  const finShape = new THREE.Shape();
  finShape.moveTo(-0.06, 0); finShape.lineTo(0.06, 0); finShape.lineTo(0.13, 0.42); finShape.quadraticCurveTo(0.14, 0.6, 0.05, 0.62);
  finShape.lineTo(0, 0.58); finShape.lineTo(-0.05, 0.62); finShape.quadraticCurveTo(-0.14, 0.6, -0.13, 0.42); finShape.closePath();
  for (const x of [-0.06, 0.06]) { const h = new THREE.Path(); h.moveTo(x - 0.025, 0.12); h.lineTo(x + 0.025, 0.12); h.lineTo(x + 0.02, 0.22); h.lineTo(x - 0.02, 0.22); h.closePath(); finShape.holes.push(h); }
  const finGeo = new THREE.ExtrudeGeometry(finShape, { depth: 0.012, bevelEnabled: false });
  finGeo.rotateX(Math.PI / 2); // largo hacia +z
  const legs = {};
  for (const s of [-1, 1]) {
    const hip = new THREE.Group(); hip.position.set(s * 0.11, -0.02, 0.36); body.add(hip);
    add(capsuleZ(0.088, 0.26), M.suit, hip, [0, 0, 0.18]);
    const knee = new THREE.Group(); knee.position.z = 0.4; hip.add(knee);
    add(new THREE.SphereGeometry(0.07, 10, 8), M.panel, knee); // rodillera
    add(capsuleZ(0.07, 0.26), M.suit, knee, [0, 0, 0.17]);
    const ankle = new THREE.Group(); ankle.position.z = 0.36; knee.add(ankle);
    add(new RoundedBoxGeometry(0.1, 0.085, 0.2, 2, 0.03), M.rubber, ankle, [0, -0.01, 0.06]);           // bota
    const fin = new THREE.Group(); fin.position.set(0, -0.03, 0.02); ankle.add(fin);
    add(new RoundedBoxGeometry(0.13, 0.09, 0.2, 2, 0.03), M.fin, fin, [0, 0.01, 0.06]);               // calzante
    add(finGeo, M.fin, fin, [0, -0.02, 0.12]);
    for (const x of [-0.12, 0.12]) add(new THREE.BoxGeometry(0.014, 0.025, 0.45), M.finRail, fin, [x * 0.9, -0.02, 0.38], [0, -x * 0.15, 0]);
    add(new THREE.TorusGeometry(0.06, 0.008, 6, 16, Math.PI), M.metal, fin, [0, 0.01, 0.0], [Math.PI / 2, 0, 0]); // talonera de resorte
    legs[s] = { hip, knee, ankle, fin };
  }

  // Pose base (recorte horizontal, piernas en posición de patada de rana)
  for (const s of [-1, 1]) {
    const A = arms[s];
    A.upper.rotation.set(-0.85, s * 0.35, 0);
    A.elbow.rotation.set(0.35, s * 1.0, 0);
    A.hand.rotation.set(0.2, 0, 0);
  }

  root.traverse((o) => { if (o.isMesh) { o.castShadow = false; o.receiveShadow = false; } });

  let kick = 0;
  function animate(dt, t, speed, sprint) {
    const sp = Math.min(1, speed / 1.4);
    kick += dt * (1.2 + sp * (sprint ? 6 : 4.2));
    const k = Math.sin(kick);
    for (const s of [-1, 1]) {
      const L = legs[s];
      // patada de rana: recogida (rodillas flexionadas, aletas juntas) → barrido hacia afuera y atrás
      const ext = 0.5 + 0.5 * k;              // 1 = extendida
      const amp = 0.25 + sp * 0.75;
      L.hip.rotation.set(-0.12 - 0.15 * amp * (1 - ext), s * (0.12 + 0.2 * amp * Math.max(0, Math.cos(kick))), 0);
      L.knee.rotation.x = -1.35 + amp * 0.9 * ext;
      L.ankle.rotation.x = 1.15 - amp * 0.55 * ext;
      L.ankle.rotation.z = s * (0.25 - 0.35 * amp * ext);
      L.fin.rotation.x = Math.sin(kick - 0.9) * 0.18 * amp;
    }
    body.rotation.x = Math.sin(t * 0.6) * 0.02;
    body.position.y = Math.sin(kick) * 0.012 * sp;
    for (const s of [-1, 1]) arms[s].upper.rotation.x = -0.85 + Math.sin(t * 0.7 + s) * 0.04;
  }

  function setTorch(on) { M.lens.emissiveIntensity = on ? 4 : 0; }

  return { root, body, head, exhaust, torchTip, animate, setTorch, setPose: () => {} };
}

// Buzo modelado y animado en Blender (models/diver.glb): esqueleto + acciones 'swim' e 'idle'.
export function createDiverFromGLTF(gltf) {
  const root = new THREE.Group();
  const model = gltf.scene;
  root.add(model);
  model.traverse((o) => { if (o.isMesh) { o.frustumCulled = false; } });
  const mixer = new THREE.AnimationMixer(model);
  const clip = (n) => gltf.animations.find((a) => a.name === n);
  const swim = mixer.clipAction(clip('swim')), idle = mixer.clipAction(clip('idle'));
  swim.play(); idle.play();
  swim.setEffectiveWeight(0); idle.setEffectiveWeight(1);
  // poses de entrada al agua (sentado en la borda, paso de gigante): se mezclan sobre el nado
  const poses = {};
  for (const n of ['sit', 'stride']) { const c = clip(n); if (c) { poses[n] = mixer.clipAction(c); poses[n].play(); poses[n].setEffectiveWeight(0); } }
  let poseName = null, pw = 0;
  const exhaust = model.getObjectByName('exhaust') ?? model;
  const torchTip = model.getObjectByName('torch_tip') ?? model;
  let lens = null;
  model.traverse((o) => { if (o.isMesh && o.material?.name === 'torch_lens') lens = o.material; });
  let w = 0;
  function animate(dt, t, speed, sprint) {
    const target = THREE.MathUtils.smoothstep(speed, 0.15, 0.9);
    w += (target - w) * Math.min(1, dt * 3);
    pw += ((poseName ? 1 : 0) - pw) * Math.min(1, dt * 2.2);
    for (const [n, a] of Object.entries(poses)) a.setEffectiveWeight(n === poseName || (!poseName && a.getEffectiveWeight() > 0) ? pw : 0);
    swim.setEffectiveWeight(w * (1 - pw)); idle.setEffectiveWeight((1 - w) * (1 - pw));
    swim.setEffectiveTimeScale(0.55 + Math.min(speed, 2.5) * 0.35 + (sprint ? 0.25 : 0));
    mixer.update(dt);
  }
  function setTorch(on) {
    if (!lens) return;
    lens.emissive.set(0xfff0cc); lens.emissiveIntensity = on ? 4 : 0;
  }
  return { root, body: model, head: model.getObjectByName('hood') ?? model, exhaust, torchTip, animate, setTorch, setPose: (n) => { if (!n || poses[n]) poseName = n; }, fromBlender: true };
}
