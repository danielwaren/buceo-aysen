// Entrada al agua: puntos sugeridos, cómo se entra en cada lugar (volteo de espalda desde la lancha
// o paso de gigante desde un muelle) y la escena en tercera persona desde la superficie hasta el fondo.
import * as THREE from 'three';
import { terrainHeight, coastDistance, DIVE_ZONE as Z } from './shared.js';

const ease = (u) => { u = Math.min(1, Math.max(0, u)); return u * u * (3 - 2 * u); };
const LANCHA = { L: 13, B: 4.2 };

// punto más cercano de un segmento
function closest(px, pz, a, b) {
  const dx = b[0] - a[0], dz = b[1] - a[1], L2 = dx * dx + dz * dz || 1;
  const t = Math.max(0, Math.min(1, ((px - a[0]) * dx + (pz - a[1]) * dz) / L2));
  const x = a[0] + dx * t, z = a[1] + dz * t;
  return { x, z, d: Math.hypot(px - x, pz - z), ux: dx / Math.sqrt(L2), uz: dz / Math.sqrt(L2) };
}

function nearVessel(world, x, z, pad) {
  return world.port.vessels.find((v) => {
    const dx = x - v.x, dz = z - v.z, u = dx * Math.cos(v.a) + dz * Math.sin(v.a), w = -dx * Math.sin(v.a) + dz * Math.cos(v.a);
    return Math.abs(u) < v.L / 2 + pad && Math.abs(w) < v.B / 2 + pad;
  });
}

export function entryPresets(world) {
  const out = [
    { id: 'huiro', name: 'Bosque de huiro', x: 12, z: 3 },
    { id: 'roca', name: 'Roquerío de locos', x: world.reef.x - 17, z: world.reef.z - 2 },
  ];
  const pier = world.reef.pier;
  if (pier) {
    const [a, b] = [pier[0], pier[pier.length - 1]], L = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const ux = (b[0] - a[0]) / L, uz = (b[1] - a[1]) / L;
    out.push({ id: 'armada', name: 'Muelle de la Armada', x: b[0] - ux * 10 - uz * 5, z: b[1] - uz * 10 + ux * 5 });
  }
  const f = world.port.otherFace ?? world.port.head;
  if (f) out.push({ id: 'puerto', name: 'Muelle Principal del puerto', x: f.mx - f.ux * 12 + f.nx * 3, z: f.mz - f.uz * 12 + f.nz * 3 });
  // veril: hacia el canal desde el bosque de huiro, donde el fondo pasa los 22 m
  for (let x = 0; x > Z.x0 + 20; x -= 2) if (terrainHeight(x, 10) < -22) { out.push({ id: 'veril', name: 'Veril del canal', x, z: 10 }); break; }
  return out.map((p) => ({ ...p, plan: planEntry(world, p.x, p.z, p.name) }));
}

// Decide cómo se entra al agua cerca de (x, z)
export function planEntry(world, x, z, name) {
  if (x < Z.x0 + 6 || x > Z.x1 - 6 || z < Z.z0 + 6 || z > Z.z1 - 6) return { ok: false, x, z, why: 'Fuera de la zona de buceo de la carta' };
  // ¿junto a un muelle? → paso de gigante desde la cubierta
  let best = null;
  const R = world.reef, P = world.port;
  if (R.pier) for (let i = 0; i < R.pier.length - 1; i++) {
    const c = closest(x, z, R.pier[i], R.pier[i + 1]);
    const d = c.d - R.pierW / 2;
    if (!best || d < best.d) best = { ...c, d, edge: R.pierW / 2, deck: R.pierDeck, place: 'Muelle de la Armada', line: true };
  }
  if (P.jetty) {
    const inside = P.insidePoly(x, z, P.jetty);
    for (let i = 0; i < P.jetty.length - 1; i++) {
      const c = closest(x, z, P.jetty[i], P.jetty[i + 1]);
      const d = inside ? 0 : c.d;
      if (!best || d < best.d || (inside && c.d < best.cd)) best = { ...c, cd: c.d, d, edge: 0, deck: P.jettyDeck, place: 'Muelle Principal del puerto', poly: P.jetty };
    }
  }
  if (best && best.d < 10) {
    let nx = -best.uz, nz = best.ux;
    if (best.line) { if ((x - best.x) * nx + (z - best.z) * nz < 0) { nx = -nx; nz = -nz; } }
    else if (P.insidePoly(best.x + nx * 1.5, best.z + nz * 1.5, best.poly)) { nx = -nx; nz = -nz; }
    const wx = best.x + nx * (best.edge + 1.4), wz = best.z + nz * (best.edge + 1.4), h = terrainHeight(wx, wz);
    if (h > -2.5) return { ok: false, x, z, why: 'Junto al muelle hay muy poca agua para saltar' };
    if (nearVessel(world, wx, wz, 2)) return { ok: false, x, z, why: 'Hay una nave atracada justo ahí' };
    return {
      ok: true, kind: 'pier', method: 'Paso de gigante', place: best.place, x: wx, z: wz, depth: -h, out: [nx, nz],
      stand: { x: best.x + nx * (best.edge - 0.45), y: best.deck + 1.22, z: best.z + nz * (best.edge - 0.45) },
    };
  }
  const h = terrainHeight(x, z);
  if (h > 0) return { ok: false, x, z, why: 'Eso es tierra firme' };
  if (h > -3) return { ok: false, x, z, why: `Muy poco profundo para la lancha (${(-h).toFixed(1)} m)` };
  // la lancha queda paralela a la costa y el buzo se sienta en la banda que da al canal
  const g = (dx, dz) => coastDistance(x + dx, z + dz) ?? 0;
  let ox = g(3, 0) - g(-3, 0), oz = g(0, 3) - g(0, -3), ol = Math.hypot(ox, oz);
  if (ol < 1e-3) { ox = -1; oz = 0; ol = 1; }
  ox /= ol; oz /= ol;
  const off = LANCHA.B / 2 + 1.3, bx = x - ox * off, bz = z - oz * off;
  if (terrainHeight(bx, bz) > -2) return { ok: false, x, z, why: 'La lancha no tiene agua suficiente ahí' };
  if (nearVessel(world, bx, bz, 6) || nearVessel(world, x, z, 3)) return { ok: false, x, z, why: 'Demasiado cerca de otra nave' };
  return {
    ok: true, kind: 'boat', method: 'Volteo de espalda', place: name ?? 'Canal Puyuhuapi', x, z, depth: -h, out: [ox, oz],
    boat: { x: bx, z: bz, a: Math.atan2(oz, ox) + Math.PI / 2 },
    // sentado sobre la borda (0.45 m sobre la cubierta, que está a 1.2 m del agua)
    stand: { x: bx + ox * (LANCHA.B / 2 - 0.05), y: 1.97, z: bz + oz * (LANCHA.B / 2 - 0.05) },
  };
}

// bandera de buceo (roja con diagonal blanca) y bordas de la lancha de buceo
export function diveFlag(scene, x, z, a) {
  const rail = new THREE.MeshStandardMaterial({ color: 0xd9d4c6, roughness: 0.7 });
  for (const s of [-1, 1]) {
    const b = new THREE.Mesh(new THREE.BoxGeometry(7, 0.45, 0.2), rail);
    b.position.set(x - Math.sin(a) * s * (LANCHA.B / 2 - 0.1) + Math.cos(a) * 1.5, 1.42, z + Math.cos(a) * s * (LANCHA.B / 2 - 0.1) + Math.sin(a) * 1.5);
    b.rotation.y = -a; scene.add(b);
  }
  const cv = document.createElement('canvas'); cv.width = 128; cv.height = 96;
  const c = cv.getContext('2d'); c.fillStyle = '#d42a24'; c.fillRect(0, 0, 128, 96);
  c.strokeStyle = '#fff'; c.lineWidth = 20; c.beginPath(); c.moveTo(0, 0); c.lineTo(128, 96); c.stroke();
  const tex = new THREE.CanvasTexture(cv); tex.colorSpace = THREE.SRGBColorSpace;
  const g = new THREE.Group();
  const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, 2.4, 6), new THREE.MeshLambertMaterial({ color: 0xdddddd }));
  pole.position.y = 1.2; g.add(pole);
  const flag = new THREE.Mesh(new THREE.PlaneGeometry(0.8, 0.6), new THREE.MeshLambertMaterial({ map: tex, side: THREE.DoubleSide }));
  flag.position.set(0.4, 2.1, 0); g.add(flag);
  g.position.set(x - Math.cos(a) * 3.5, 1.3, z - Math.sin(a) * 3.5); g.rotation.y = -a;
  scene.add(g);
  return { group: g, flag };
}

// Escena de entrada: devuelve en cada cuadro la pose del buzo y de la cámara
export function createEntryScene({ diver, camera, onSplash }) {
  let plan = null, T = 0, splashed = false, poseOff = false, first = true, tEnter = 0;
  const camPos = new THREE.Vector3(), look = new THREE.Vector3(), want = new THREE.Vector3(), wantLook = new THREE.Vector3();
  const pos = new THREE.Vector3();
  let pitch = Math.PI / 2, yaw = 0, done = false;

  function boat() {
    const [ox, oz] = plan.out, S = plan.stand, px = -oz, pz = ox;
    const y0 = Math.atan2(ox, oz); // de espaldas al agua, mirando hacia la lancha
    const ROLL = 3.4, R1 = ROLL + 1.25, END = R1 + 3.6;
    if (T < ROLL) {
      pos.set(S.x, S.y + Math.sin(T * 1.6) * 0.03, S.z); pitch = Math.PI / 2 - 0.06; yaw = y0;
    } else if (T < R1) {
      const e = ((T - ROLL) / (R1 - ROLL)) ** 2;
      pos.set(S.x + ox * 1.4 * e, S.y - 2.9 * e, S.z + oz * 1.4 * e);
      pitch = Math.PI / 2 + e * 1.15 * Math.PI; yaw = y0;
      if (!splashed && pos.y < 0.35) { splashed = true; onSplash(pos.x, pos.z, 1); }
    } else {
      const v = ease((T - R1) / (END - R1 - 0.4));
      pos.set(S.x + ox * (1.4 + 1.3 * v), -1.28 - 1.9 * v, S.z + oz * (1.4 + 1.3 * v));
      pitch = Math.PI / 2 + 1.15 * Math.PI + (2 * Math.PI - (Math.PI / 2 + 1.15 * Math.PI)) * v;
      yaw = y0 + Math.PI * v;
      if (!poseOff) { poseOff = true; diver.setPose(null); }
      if (T > END) done = true;
    }
    // cámara: tres cuartos sobre el agua, luego se hunde con el buzo y termina detrás de él
    if (T < R1 + 0.3) {
      const k = Math.min(T / ROLL, 1);
      want.set(S.x + px * (6.5 - k * 1.2) + ox * (1.5 + k * 2.5), 2.0 + (1 - k) * 0.6, S.z + pz * (6.5 - k * 1.2) + oz * (1.5 + k * 2.5));
      wantLook.set(S.x + ox * 0.6, S.y - 0.4 - (T > ROLL ? 0.8 : 0), S.z + oz * 0.6);
    } else if (T < R1 + 2.2) {
      want.set(pos.x + px * 4.5 + ox * 1.5, -1.6, pos.z + pz * 4.5 + oz * 1.5);
      wantLook.copy(pos);
    } else {
      want.set(pos.x - ox * 4.2, pos.y + 0.9, pos.z - oz * 4.2);
      wantLook.set(pos.x + ox * 1.2, pos.y + 0.2, pos.z + oz * 1.2);
    }
  }

  function pier() {
    const [nx, nz] = plan.out, S = plan.stand, px = -nz, pz = nx;
    const y0 = Math.atan2(-nx, -nz); // mirando al agua
    const STEP = 3.2, FALL = STEP + 0.45;
    if (T < STEP) { pos.set(S.x, S.y, S.z); pitch = Math.PI / 2; yaw = y0; }
    else if (T < FALL) {
      const u = ease((T - STEP) / (FALL - STEP));
      pos.set(S.x + nx * 0.9 * u, S.y, S.z + nz * 0.9 * u); pitch = Math.PI / 2 - 0.12 * u; yaw = y0;
    } else if (!tEnter) {
      const tau = T - FALL;
      pos.set(S.x + nx * (0.9 + 0.5 * tau), S.y - 4.9 * tau * tau, S.z + nz * (0.9 + 0.5 * tau));
      pitch = Math.PI / 2 - 0.12;
      if (!splashed && pos.y < 1.1) { splashed = true; onSplash(pos.x, pos.z, 1.15); }
      if (pos.y < -1.0) tEnter = T;
    } else {
      const v = ease((T - tEnter) / 3.0);
      pos.y = -1.0 - 1.7 * v;
      pitch = (Math.PI / 2 - 0.12) * (1 - v); yaw = y0;
      if (!poseOff) { poseOff = true; diver.setPose(null); }
      if (T > tEnter + 3.3) done = true;
    }
    const top = S.y - 1.22;
    if (!tEnter || T < tEnter + 0.25) {
      want.set(S.x + nx * 7 + px * 4.5, top + 1.4, S.z + nz * 7 + pz * 4.5);
      wantLook.set(pos.x, Math.max(pos.y - 0.3, -0.5), pos.z);
      if (tEnter) want.y = 1.2;
    } else if (T < tEnter + 1.9) {
      want.set(pos.x + nx * 3 + px * 4, -1.6, pos.z + nz * 3 + pz * 4); wantLook.copy(pos);
    } else {
      want.set(pos.x - nx * 4.2, pos.y + 0.9, pos.z - nz * 4.2);
      wantLook.set(pos.x + nx * 1.2, pos.y + 0.2, pos.z + nz * 1.2);
    }
  }

  return {
    get active() { return !!plan && !done; },
    start(p) {
      plan = p; T = 0; splashed = false; poseOff = false; first = true; tEnter = 0; done = false;
      diver.setPose(p.kind === 'pier' ? 'stride' : 'sit');
    },
    skip() { T = 1e3; },
    // devuelve el estado final al terminar: posición y rumbo para empezar a nadar
    update(dt) {
      if (!plan || done) return null;
      T += dt;
      if (T > 900) { // saltar la escena: dejar al buzo ya bajo el agua
        diver.setPose(null);
        const [ox, oz] = plan.out;
        done = true;
        return { done: true, pos: new THREE.Vector3(plan.x + ox * 1.5, -2.8, plan.z + oz * 1.5), yaw: Math.atan2(-ox, -oz) };
      }
      plan.kind === 'pier' ? pier() : boat();
      diver.root.position.copy(pos);
      diver.root.rotation.set(pitch, yaw, 0, 'YXZ');
      if (first) { camPos.copy(want); look.copy(wantLook); first = false; }
      const k = 1 - Math.exp(-dt * 2.6);
      camPos.lerp(want, k); look.lerp(wantLook, 1 - Math.exp(-dt * 4));
      camera.position.copy(camPos); camera.lookAt(look);
      if (done) { const [ox, oz] = plan.out; return { done: true, pos: pos.clone(), yaw: plan.kind === 'pier' ? yaw : Math.atan2(-ox, -oz) }; }
      return { done: false, pos };
    },
  };
}
