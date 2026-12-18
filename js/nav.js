// Navegación estilo GTA: carta náutica generada del fondo real, radar que gira con el rumbo,
// marcadores (fauna, objetivos, punto de entrada, destino), profundímetro y mapa completo.
import { terrainHeight, clamp, DIVE_ZONE as ZONE } from './shared.js';
import { SPECIES, SPECIES_ORDER } from './species.js';

// carta detallada: costanera, roquerío, muelle de la Armada y puerto (coincide con la zona de buceo)
const CH = { x0: -360, z0: -520, x1: 80, z1: 180 }, MPP = 0.85;
const NX = Math.round((CH.x1 - CH.x0) / MPP), NZ = Math.round((CH.z1 - CH.z0) / MPP);
const chartXY = (x, z) => [(x - CH.x0) / MPP, (z - CH.z0) / MPP];
let ORIGIN = { lat: -(44 + 44.1 / 60), lon: -(72 + 41.9 / 60) }; // se reemplaza por el origen real de data/cisnes.json
const SIGHT_KEY = 'buceo-aysen-sightings';

const WATER = [[0, [126, 208, 198]], [3, [82, 176, 176]], [8, [46, 132, 150]], [16, [28, 92, 124]], [28, [18, 58, 94]], [45, [10, 32, 62]], [60, [6, 20, 42]]];
const LAND = [[0, [150, 136, 98]], [1.2, [88, 98, 64]], [8, [58, 74, 48]], [20, [74, 80, 62]], [30, [112, 112, 100]]];
function ramp(stops, v) {
  if (v <= stops[0][0]) return stops[0][1];
  for (let i = 1; i < stops.length; i++) if (v <= stops[i][0]) {
    const [a, ca] = stops[i - 1], [b, cb] = stops[i], k = (v - a) / (b - a);
    return [ca[0] + (cb[0] - ca[0]) * k, ca[1] + (cb[1] - ca[1]) * k, ca[2] + (cb[2] - ca[2]) * k];
  }
  return stops[stops.length - 1][1];
}

// Capas vectoriales de OpenStreetMap: un solo trazo por tipo para que dibujar sea barato
function drawVectors(ctx, coast, T, k, opts = {}) {
  if (!coast) return;
  const path = (pts, close) => { pts.forEach(([x, z], i) => { const [X, Y] = T(x, z); i ? ctx.lineTo(X, Y) : ctx.moveTo(X, Y); }); if (close) ctx.closePath(); };
  // lagunas
  ctx.fillStyle = 'rgba(70,140,170,0.9)'; ctx.beginPath(); coast.water.forEach((p) => path(p, true)); ctx.fill();
  // río Cisnes y esteros
  ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  for (const [w, col, wd] of [['river', '#5fa8c8', 7], ['stream', '#5fa8c8', 2.2]]) {
    ctx.strokeStyle = col; ctx.lineWidth = Math.max(1, wd * k); ctx.beginPath();
    coast.rivers.filter((r) => r.w === w || (w === 'stream' && r.w !== 'river')).forEach((r) => path(r.p)); ctx.stroke();
  }
  // calles (estilo GTA: casco claro sobre borde oscuro)
  const roads = (c) => { ctx.beginPath(); coast.roads.filter((r) => r.c === c).forEach((r) => path(r.p)); };
  ctx.strokeStyle = 'rgba(20,22,20,0.8)'; ctx.lineWidth = Math.max(2, 9 * k); roads('major'); ctx.stroke();
  ctx.lineWidth = Math.max(1.6, 7 * k); roads('minor'); ctx.stroke();
  ctx.strokeStyle = '#d9cf9e'; ctx.lineWidth = Math.max(1.2, 6.5 * k); roads('major'); ctx.stroke();
  ctx.strokeStyle = '#b9b4a2'; ctx.lineWidth = Math.max(0.8, 4.5 * k); roads('minor'); ctx.stroke();
  ctx.strokeStyle = 'rgba(200,190,160,0.6)'; ctx.lineWidth = Math.max(0.6, 1.6 * k); ctx.setLineDash([4, 3]); roads('path'); ctx.stroke(); ctx.setLineDash([]);
  // construcciones
  ctx.fillStyle = opts.buildings ?? 'rgba(196,170,140,0.95)'; ctx.strokeStyle = 'rgba(40,32,26,0.8)'; ctx.lineWidth = 0.6;
  ctx.beginPath(); coast.buildings.forEach((b) => path(b, true)); ctx.fill(); if (k > 0.5) ctx.stroke();
  // rutas de transbordadores (barcazas)
  ctx.strokeStyle = 'rgba(255,214,150,0.75)'; ctx.lineWidth = Math.max(1, 2 * Math.min(k, 1)); ctx.setLineDash([10, 6]);
  ctx.beginPath(); (coast.ferries ?? []).forEach((f) => path(f.p)); ctx.stroke(); ctx.setLineDash([]);
  // muelles y rompeolas
  ctx.strokeStyle = '#e6e1d4'; ctx.fillStyle = '#e6e1d4';
  for (const p of coast.piers) { ctx.lineWidth = Math.max(2, 4.2 * k); ctx.beginPath(); path(p.p, p.area); p.area ? ctx.fill() : ctx.stroke(); }
  // línea de costa nítida
  ctx.strokeStyle = 'rgba(240,242,228,0.95)'; ctx.lineWidth = Math.max(1, 1.6 * Math.min(k, 1.5)); ctx.beginPath(); coast.coast.forEach((l) => path(l)); ctx.stroke();
}

// Puerto: rutas de transbordadores, rampas, naves y boyas
function drawPort(ctx, port, T, k, live = false) {
  if (!port) return;
  const poly = (pts) => { ctx.beginPath(); pts.forEach((p, i) => { const [x, y] = T(p[0], p[1]); i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); }); ctx.closePath(); };
  if (port.ramp) { ctx.fillStyle = '#cfc7b4'; poly(port.ramp.poly); ctx.fill(); }
  for (const v of port.vessels) {
    if (!live && v === port.moving) continue;
    drawVessel(ctx, v, T, k);
  }
}
export function drawVessel(ctx, v, T, k) {
  const c = Math.cos(v.a), s = Math.sin(v.a), hl = v.L / 2, hb = v.B / 2;
  // casco con proa en punta (vista cenital)
  const pts = v.kind === 'barcaza' ? [[-hl, -hb], [hl, -hb], [hl, hb], [-hl, hb]] : [[-hl, -hb], [hl * 0.45, -hb], [hl, 0], [hl * 0.45, hb], [-hl, hb]];
  ctx.beginPath();
  pts.forEach(([u, w], i) => { const [x, y] = T(v.x + u * c - w * s, v.z + u * s + w * c); i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); });
  ctx.closePath();
  ctx.fillStyle = { barcaza: '#3a5a7c', nave: '#4a7a5a', bote: '#e6e2d6' }[v.kind] ?? '#d8d0c0';
  ctx.strokeStyle = 'rgba(10,14,18,0.9)'; ctx.lineWidth = Math.max(1, 0.4 * k);
  ctx.fill(); ctx.stroke();
}

// Carta regional (≈5 km) a partir del campo de distancia grueso: tierra y profundidad estimada
function buildRegional(coast) {
  const g = coast.sdfCoarse, n = g.nx, half = -g.x0, res = g.res;
  const cv = document.createElement('canvas'); cv.width = cv.height = n;
  const ctx = cv.getContext('2d'), img = ctx.createImageData(n, n), px = img.data;
  const H = new Float32Array(n * n);
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) H[j * n + i] = terrainHeight(-half + i * res, -half + j * res);
  const at = (i, j) => H[clamp(j, 0, n - 1) * n + clamp(i, 0, n - 1)];
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const h = at(i, j), land = h > 0;
    let c = land ? ramp(LAND, 1.5 + Math.min(h, 30) * 0.6) : ramp(WATER, -h);
    if (land && h > 30) { const k = clamp((h - 30) / 900, 0, 1); c = [c[0] * (1 - k * 0.35), c[1] * (1 - k * 0.25), c[2] * (1 - k * 0.35)]; } // cerros más oscuros (bosque)
    const shade = clamp(1 - (at(i + 1, j) - at(i - 1, j) + at(i, j + 1) - at(i, j - 1)) * (land ? 0.0025 : 0.05), 0.7, 1.3);
    const o = (j * n + i) * 4;
    px[o] = c[0] * shade; px[o + 1] = c[1] * shade; px[o + 2] = c[2] * shade; px[o + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  return { canvas: cv, half };
}

function buildChart(world, coast) {
  const H = new Float32Array(NX * NZ);
  for (let j = 0; j < NZ; j++) for (let i = 0; i < NX; i++) H[j * NX + i] = terrainHeight(CH.x0 + (i + 0.5) * MPP, CH.z0 + (j + 0.5) * MPP);
  const cv = document.createElement('canvas'); cv.width = NX; cv.height = NZ;
  const ctx = cv.getContext('2d'), img = ctx.createImageData(NX, NZ), px = img.data;
  // copia solo-mar para el mapa grande: en tierra se ve la carta regional y las calles vectoriales
  const sea = document.createElement('canvas'); sea.width = NX; sea.height = NZ;
  const sctx = sea.getContext('2d'), simg = sctx.createImageData(NX, NZ), spx = simg.data;
  const at = (i, j) => H[clamp(j, 0, NZ - 1) * NX + clamp(i, 0, NX - 1)];
  for (let j = 0; j < NZ; j++) for (let i = 0; i < NX; i++) {
    const h = at(i, j), land = h > 0;
    let c = land ? ramp(LAND, h) : ramp(WATER, -h);
    // relieve sombreado (luz del noroeste)
    const gx = at(i + 1, j) - at(i - 1, j), gz = at(i, j + 1) - at(i, j - 1);
    const shade = clamp(1 - (gx + gz) * (land ? 0.12 : 0.18), 0.6, 1.35);
    c = [c[0] * shade, c[1] * shade, c[2] * shade];
    if (!land) {
      // isóbatas cada 5 m (más marcadas cada 10 m)
      const b = Math.floor(-h / 5), br = Math.floor(-at(i + 1, j) / 5), bd = Math.floor(-at(i, j + 1) / 5);
      if ((b !== br || b !== bd) && at(i + 1, j) < 0 && at(i, j + 1) < 0) {
        const k = Math.max(b, br, bd) % 2 === 0 ? 0.55 : 0.28;
        c = [c[0] + (205 - c[0]) * k, c[1] + (240 - c[1]) * k, c[2] + (238 - c[2]) * k];
      }
    }
    // línea de costa
    if ((h > 0) !== (at(i + 1, j) > 0) || (h > 0) !== (at(i, j + 1) > 0)) c = [236, 238, 222];
    const o = (j * NX + i) * 4;
    px[o] = c[0]; px[o + 1] = c[1]; px[o + 2] = c[2]; px[o + 3] = 255;
    spx[o] = c[0]; spx[o + 1] = c[1]; spx[o + 2] = c[2]; spx[o + 3] = land ? 0 : 255;
  }
  ctx.putImageData(img, 0, 0);
  sctx.putImageData(simg, 0, 0);
  // hábitats: bosque de huiro, praderas de luga y corales
  const hab = { huiro: ['rgba(98,150,52,0.42)', 1.8], luga: ['rgba(170,52,78,0.35)', 1.3], coral: ['rgba(255,190,180,0.6)', 1.1] };
  for (const c of [ctx, sctx]) for (const s of world.statics) {
    const st = hab[s.species]; if (!st) continue;
    const [x, y] = chartXY(s.pos.x, s.pos.z);
    c.fillStyle = st[0]; c.beginPath(); c.arc(x, y, st[1], 0, 6.283); c.fill();
  }
  // pueblo, calles y muelle en la carta del radar
  drawVectors(ctx, coast, (x, z) => chartXY(x, z), 1 / MPP);
  // bloques del roquerío
  for (const c of [ctx, sctx]) for (const b of world.reef?.boulders ?? []) {
    const [x, y] = chartXY(b.x, b.z), r = b.r / MPP;
    c.fillStyle = 'rgba(122,112,96,0.95)'; c.strokeStyle = 'rgba(30,26,20,0.9)'; c.lineWidth = 1;
    c.beginPath(); c.ellipse(x, y, r, r * 0.85, b.x * 0.3, 0, 6.283); c.fill(); c.stroke();
  }
  drawPort(ctx, world.port, (x, z) => chartXY(x, z), 1 / MPP);
  return { canvas: cv, sea, H };
}

const centroid = (list) => list.length ? list.reduce((a, s) => [a[0] + s.pos.x / list.length, a[1] + s.pos.z / list.length], [0, 0]) : null;

export function createNav({ world, creatures, coast, start, isLogged }) {
  if (coast?.origin) ORIGIN = coast.origin;
  const chart = buildChart(world, coast);
  const regional = coast ? buildRegional(coast) : null;
  const radar = document.getElementById('radar-c'), rctx = radar.getContext('2d');
  const big = document.getElementById('bigmap-c'), bctx = big.getContext('2d');
  const bigWrap = document.getElementById('bigmap');
  const sightings = JSON.parse(localStorage.getItem(SIGHT_KEY) || '{}');
  const track = [[start.x, start.z]];
  let pick = null; // modo elección del punto de inmersión: { presets, sel, plan, onConfirm }
  let waypoint = null, open = false, objectives = [], objTimer = 0;
  let last = { x: start.x, z: start.z, y: start.y, bearing: 0, depth: 0 };
  const town = coast?.places.find((p) => p.name === 'Puerto Cisnes') ?? { x: 160, z: -30 };
  const labels = [
    { text: 'PUERTO CISNES', x: town.x, z: town.z, size: 18, color: '#fff6dc', weight: 800, spacing: 3, min: 0 },
    { text: 'CANAL PUYUHUAPI', x: -420, z: 60, size: 20, color: 'rgba(200,235,240,0.7)', weight: 700, rot: -Math.PI / 2.3, spacing: 8, max: 2.5 },
    { text: 'Zona de buceo', x: ZONE.x0 + 50, z: ZONE.z1 - 8, size: 11, color: 'rgba(255,255,255,0.75)', weight: 700, max: 1.4 },
  ];
  // cada río o estero con nombre se rotula en su tramo más cercano a la zona de buceo
  for (const r of coast?.rivers ?? []) {
    if (!r.name) continue;
    const inside = r.p.filter(([x, z]) => Math.abs(x) < 2300 && Math.abs(z) < 2300);
    if (!inside.length) continue;
    const m = inside.reduce((best, p) => (Math.hypot(...p) < Math.hypot(...best) ? p : best));
    labels.push({ text: r.name, x: m[0] + 60, z: m[1] + 30, size: 13, color: '#bfe6ff', weight: 700, italic: true, min: 0.2 });
  }
  const pier = coast?.piers.find((p) => p.k === 'pier' && !p.area && Math.abs(p.p[0][1]) < 200);
  if (pier) { const e = pier.p[pier.p.length - 1]; labels.push({ text: 'Muelle de la Armada', x: e[0] - 10, z: e[1] - 10, size: 12, color: '#fff', weight: 700, min: 0.8 }); }
  const P = world.port;
  if (P?.head) labels.push({ text: 'Muelle Principal', x: P.head.mx + P.head.nx * 26, z: P.head.mz + P.head.nz * 26, size: 12, color: '#fff', weight: 700, min: 0.7 });
  if (P?.ramp) labels.push({ text: 'Rampa de barcazas', x: P.ramp.x + P.ramp.uz * 30, z: P.ramp.z - P.ramp.ux * 30, size: 12, color: '#fff', weight: 700, min: 0.7 });
  if (P?.jetty) labels.push({ text: 'PUERTO', x: -150, z: -330, size: 14, color: '#ffe9b0', weight: 800, spacing: 3, min: 0.3, max: 1.6 });
  const ferry = coast?.ferries.find((f) => /melinka/i.test(f.name)) ?? coast?.ferries[0];
  if (ferry?.p.length > 4) { const m = ferry.p[Math.floor(ferry.p.length * 0.75)]; labels.push({ text: 'Ruta de barcazas a Melinka y Quellón', x: m[0], z: m[1] - 60, size: 12, color: 'rgba(255,214,150,0.9)', weight: 700, italic: true, max: 0.6 }); }
  const kelpC = centroid(world.statics.filter((s) => s.species === 'huiro'));
  const coralC = centroid(world.statics.filter((s) => s.species === 'coral'));
  if (kelpC) labels.push({ text: 'Bosque de huiro', x: kelpC[0], z: kelpC[1] - 18, size: 13, color: '#c9f0a0', weight: 700, italic: true, min: 0.9 });
  if (world.reef) labels.push({ text: 'Roquerío · locos y cholgas', x: world.reef.x, z: world.reef.z - world.reef.r - 6, size: 13, color: '#f0dcc0', weight: 700, italic: true, min: 0.9 });
  if (coralC) labels.push({ text: 'Veril · corales de agua fría', x: coralC[0], z: coralC[1] + 22, size: 12, color: '#ffd2c8', weight: 700, italic: true, min: 0.9 });

  // ---------- utilidades de dibujo ----------
  function roundRect(ctx, x, y, w, h, r) {
    ctx.beginPath(); ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
  }
  function blip(ctx, x, y, r, fill, dy = 0) {
    ctx.fillStyle = fill; ctx.strokeStyle = 'rgba(0,0,0,0.75)'; ctx.lineWidth = 1.2;
    ctx.beginPath();
    if (dy > 2.5) { ctx.moveTo(x, y - r * 1.3); ctx.lineTo(x + r * 1.2, y + r); ctx.lineTo(x - r * 1.2, y + r); ctx.closePath(); }      // arriba de ti
    else if (dy < -2.5) { ctx.moveTo(x, y + r * 1.3); ctx.lineTo(x + r * 1.2, y - r); ctx.lineTo(x - r * 1.2, y - r); ctx.closePath(); } // debajo
    else ctx.arc(x, y, r, 0, 6.283);
    ctx.fill(); if (r > 1.6) ctx.stroke();
  }
  function flag(ctx, x, y, s = 1) { // bandera de buceo (roja con diagonal blanca)
    ctx.save(); ctx.translate(x, y); ctx.scale(s, s);
    ctx.fillStyle = '#e8322c'; ctx.strokeStyle = '#000'; ctx.lineWidth = 1;
    ctx.fillRect(-6, -5, 12, 10); ctx.strokeRect(-6, -5, 12, 10);
    ctx.strokeStyle = '#fff'; ctx.lineWidth = 2.2; ctx.beginPath(); ctx.moveTo(-5, -4); ctx.lineTo(5, 4); ctx.stroke();
    ctx.restore();
  }
  function diamond(ctx, x, y, r, col) {
    ctx.fillStyle = col; ctx.strokeStyle = '#000'; ctx.lineWidth = 1.2;
    ctx.beginPath(); ctx.moveTo(x, y - r); ctx.lineTo(x + r, y); ctx.lineTo(x, y + r); ctx.lineTo(x - r, y); ctx.closePath(); ctx.fill(); ctx.stroke();
  }
  function arrow(ctx, x, y, rot, s) {
    ctx.save(); ctx.translate(x, y); ctx.rotate(rot);
    ctx.fillStyle = '#ffffff'; ctx.strokeStyle = 'rgba(0,0,0,0.85)'; ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.moveTo(0, -8 * s); ctx.lineTo(6 * s, 7 * s); ctx.lineTo(0, 3.5 * s); ctx.lineTo(-6 * s, 7 * s); ctx.closePath();
    ctx.fill(); ctx.stroke(); ctx.restore();
  }

  // ---------- objetivos: especies sin registrar más cercanas ----------
  function findObjectives(p) {
    const best = {};
    const take = (sp, pos) => {
      if (isLogged(sp)) return;
      const d = Math.hypot(pos.x - p.x, pos.z - p.z);
      if (d < 60 && (!best[sp] || d < best[sp].d)) best[sp] = { d, pos };
    };
    for (const a of creatures.agents) take(a.species, a.pos);
    for (const c of creatures.crabs) take('centolla', c.pos);
    for (const s of world.statics) take(s.species, s.pos);
    return Object.entries(best).sort((a, b) => a[1].d - b[1].d).slice(0, 3).map(([sp, v]) => ({ sp, pos: v.pos }));
  }

  // ---------- radar ----------
  const RW = 270, RH = 176, GAUGE = 30, MW = RW - GAUGE - 6, CX = MW / 2, CY = RH * 0.6;
  let dpr = 0;
  function sizeRadar() {
    const d = Math.min(devicePixelRatio || 1, 2);
    if (d === dpr) return; dpr = d;
    radar.width = RW * d; radar.height = RH * d;
  }
  function drawRadar(s, t) {
    sizeRadar();
    const ctx = rctx, th = (s.bearing * Math.PI) / 180, cos = Math.cos(th), sin = Math.sin(th);
    const ppm = 2.4 - Math.min(s.speed / 2.5, 1) * 0.8; // se aleja al nadar rápido, como en GTA
    const toR = (x, z) => { const dx = (x - s.x) * ppm, dz = (z - s.z) * ppm; return [dx * cos + dz * sin, -dx * sin + dz * cos]; };
    const edge = (v, pad = 9) => { // fija al borde los marcadores importantes fuera de rango
      const [x, y] = v, bx = x > 0 ? MW - CX - pad : -CX + pad, by = y > 0 ? RH - CY - pad : -CY + pad;
      const k = Math.min(1, Math.abs(bx / (x || 1e-6)), Math.abs(by / (y || 1e-6)));
      return [x * k, y * k, k < 1];
    };
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, RW, RH);
    ctx.save();
    roundRect(ctx, 0, 0, MW, RH, 10); ctx.clip();
    ctx.fillStyle = '#06182a'; ctx.fillRect(0, 0, MW, RH);
    // carta girada
    ctx.save();
    ctx.translate(CX, CY); ctx.rotate(-th);
    const k = ppm * MPP, [cx, cy] = chartXY(s.x, s.z);
    ctx.imageSmoothingEnabled = true;
    ctx.globalAlpha = 0.92;
    ctx.drawImage(chart.canvas, -cx * k, -cy * k, NX * k, NZ * k);
    ctx.globalAlpha = 1;
    // recorrido
    ctx.strokeStyle = 'rgba(255,255,255,0.55)'; ctx.lineWidth = 1.4; ctx.setLineDash([3, 3]);
    ctx.beginPath();
    for (let i = Math.max(0, track.length - 400); i < track.length; i++) {
      const [x, z] = track[i], X = (x - s.x) * ppm, Y = (z - s.z) * ppm;
      i === Math.max(0, track.length - 400) ? ctx.moveTo(X, Y) : ctx.lineTo(X, Y);
    }
    ctx.lineTo(0, 0); ctx.stroke(); ctx.setLineDash([]);
    if (world.port?.moving) drawVessel(ctx, world.port.moving, (x, z) => [(x - s.x) * ppm, (z - s.z) * ppm], ppm);
    ctx.restore();
    // ruta al destino (GPS)
    if (waypoint) {
      const [wx, wy] = toR(waypoint.x, waypoint.z);
      ctx.strokeStyle = 'rgba(214,92,255,0.9)'; ctx.lineWidth = 3.5; ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(CX, CY); ctx.lineTo(CX + wx, CY + wy); ctx.stroke();
    }
    // cono de visión
    const g = ctx.createRadialGradient(CX, CY, 0, CX, CY, 70);
    g.addColorStop(0, 'rgba(220,255,250,0.22)'); g.addColorStop(1, 'rgba(220,255,250,0)');
    ctx.fillStyle = g; ctx.beginPath(); ctx.moveTo(CX, CY); ctx.arc(CX, CY, 70, -Math.PI / 2 - 0.6, -Math.PI / 2 + 0.6); ctx.closePath(); ctx.fill();
    // anillo de alcance (10 m)
    ctx.strokeStyle = 'rgba(255,255,255,0.12)'; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.arc(CX, CY, 10 * ppm, 0, 6.283); ctx.stroke();
    // fauna
    for (const a of creatures.agents) {
      const [x, y] = toR(a.pos.x, a.pos.z);
      if (x < -CX || x > MW - CX || y < -CY || y > RH - CY) continue;
      const sp = a.species, mammal = sp === 'delfin' || sp === 'lobo', school = sp === 'jurel' || sp === 'pejerrey';
      blip(ctx, CX + x, CY + y, mammal ? 4 : school ? 1.3 : 2.8, mammal ? '#c3a6ff' : school ? 'rgba(170,236,255,0.85)' : '#8fe8b0', school ? 0 : a.pos.y - s.y);
    }
    for (const c of creatures.crabs) {
      const [x, y] = toR(c.pos.x, c.pos.z);
      if (Math.abs(x) < MW && Math.abs(y) < RH) blip(ctx, CX + x, CY + y, 3.2, '#ff8a4a', c.pos.y - s.y);
    }
    // objetivos (especies por registrar): amarillo, con pulso
    const pulse = 0.5 + 0.5 * Math.sin(t * 4);
    for (const o of objectives) {
      const [x, y, clamped] = edge(toR(o.pos.x, o.pos.z));
      const X = CX + x, Y = CY + y;
      ctx.strokeStyle = `rgba(255,216,74,${0.35 + pulse * 0.4})`; ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.arc(X, Y, 6 + pulse * 3, 0, 6.283); ctx.stroke();
      blip(ctx, X, Y, clamped ? 3.4 : 4.2, '#ffd84a', o.pos.y - s.y);
      if (!clamped) { ctx.fillStyle = '#1a1400'; ctx.font = '800 7px sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText('?', X, Y + 0.5); }
    }
    // punto de entrada (lancha) y destino
    { const [x, y] = edge(toR(start.x, start.z), 10); flag(ctx, CX + x, CY + y, 0.85); }
    if (waypoint) { const [x, y] = edge(toR(waypoint.x, waypoint.z), 9); diamond(ctx, CX + x, CY + y, 6, '#d65cff'); }
    // norte
    {
      const [x, y] = edge([-sin * 999, -cos * 999], 11);
      ctx.fillStyle = 'rgba(0,0,0,0.6)'; ctx.beginPath(); ctx.arc(CX + x, CY + y, 7.5, 0, 6.283); ctx.fill();
      ctx.fillStyle = '#fff'; ctx.font = '800 10px sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText('N', CX + x, CY + y + 0.5);
    }
    arrow(ctx, CX, CY, 0, 1);
    ctx.restore();
    // marco
    ctx.strokeStyle = 'rgba(0,0,0,0.85)'; ctx.lineWidth = 3; roundRect(ctx, 1.5, 1.5, MW - 3, RH - 3, 9); ctx.stroke();
    ctx.strokeStyle = 'rgba(255,255,255,0.14)'; ctx.lineWidth = 1; roundRect(ctx, 3.5, 3.5, MW - 7, RH - 7, 7); ctx.stroke();
    drawGauge(ctx, s);
  }

  // profundímetro vertical: superficie, haloclina, fondo bajo el buzo, máxima, límite MOD
  function drawGauge(ctx, s) {
    const x0 = MW + 6, w = GAUGE - 4, top = 4, h = RH - 8, MAXD = 45;
    const y = (d) => top + (clamp(d, 0, MAXD) / MAXD) * h;
    ctx.save();
    roundRect(ctx, x0, top, w, h, 6); ctx.clip();
    const g = ctx.createLinearGradient(0, top, 0, top + h);
    g.addColorStop(0, '#5fb8b0'); g.addColorStop(0.3, '#1d5d78'); g.addColorStop(1, '#061830');
    ctx.fillStyle = g; ctx.fillRect(x0, top, w, h);
    ctx.fillStyle = 'rgba(230,210,120,0.28)'; ctx.fillRect(x0, top, w, y(3.2) - top);              // haloclina
    ctx.fillStyle = 'rgba(255,60,50,0.35)'; ctx.fillRect(x0, y(33), w, top + h - y(33));            // bajo el MOD
    ctx.fillStyle = 'rgba(120,96,60,0.85)'; ctx.fillRect(x0, y(s.floor), w, top + h - y(s.floor)); // fondo
    ctx.strokeStyle = 'rgba(255,255,255,0.35)'; ctx.fillStyle = 'rgba(255,255,255,0.6)'; ctx.font = '600 7px monospace'; ctx.textAlign = 'right';
    for (let d = 5; d < MAXD; d += 5) {
      ctx.beginPath(); ctx.moveTo(x0, y(d)); ctx.lineTo(x0 + (d % 10 ? 4 : 7), y(d)); ctx.stroke();
      if (d % 10 === 0) ctx.fillText(d, x0 + w - 2, y(d) + 2.5);
    }
    ctx.strokeStyle = '#ffb02e'; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.moveTo(x0, y(s.max)); ctx.lineTo(x0 + w, y(s.max)); ctx.stroke();
    ctx.restore();
    ctx.fillStyle = '#fff'; ctx.strokeStyle = '#000'; ctx.lineWidth = 1.2;
    const yy = y(s.depth);
    ctx.beginPath(); ctx.moveTo(x0 - 3, yy - 5); ctx.lineTo(x0 + 7, yy); ctx.lineTo(x0 - 3, yy + 5); ctx.closePath(); ctx.fill(); ctx.stroke();
    ctx.strokeStyle = 'rgba(0,0,0,0.85)'; ctx.lineWidth = 2.5; roundRect(ctx, x0, top, w, h, 6); ctx.stroke();
  }

  // ---------- mapa completo ----------
  const view = { x: 0, z: 0, ppm: 3 };
  let drag = null, hover = null;
  function sizeBig() {
    const d = Math.min(devicePixelRatio || 1, 2), w = big.clientWidth, h = big.clientHeight;
    if (big.width !== Math.round(w * d) || big.height !== Math.round(h * d)) { big.width = Math.round(w * d); big.height = Math.round(h * d); }
    return [w, h, d];
  }
  const toScreen = (x, z, w, h) => [w / 2 + (x - view.x) * view.ppm, h / 2 + (z - view.z) * view.ppm];
  const toWorld = (sx, sy, w, h) => [view.x + (sx - w / 2) / view.ppm, view.z + (sy - h / 2) / view.ppm];
  function latlon(x, z) {
    const lat = ORIGIN.lat - z / 1852 / 60, lon = ORIGIN.lon + x / (1852 * Math.cos((ORIGIN.lat * Math.PI) / 180)) / 60;
    const f = (v, pos, neg) => { const a = Math.abs(v), d = Math.floor(a); return `${d}°${((a - d) * 60).toFixed(3)}′${v < 0 ? neg : pos}`; };
    return `${f(lat, 'N', 'S')}  ${f(lon, 'E', 'O')}`;
  }
  function drawBig(t) {
    const [w, h, d] = sizeBig(), ctx = bctx;
    ctx.setTransform(d, 0, 0, d, 0, 0);
    ctx.fillStyle = '#04121c'; ctx.fillRect(0, 0, w, h);
    ctx.imageSmoothingEnabled = true;
    if (regional) { const [rx, ry] = toScreen(-regional.half, -regional.half, w, h); ctx.drawImage(regional.canvas, rx, ry, regional.half * 2 * view.ppm, regional.half * 2 * view.ppm); }
    const [ox, oy] = toScreen(CH.x0, CH.z0, w, h);
    ctx.drawImage(regional ? chart.sea : chart.canvas, ox, oy, (CH.x1 - CH.x0) * view.ppm, (CH.z1 - CH.z0) * view.ppm);
    drawVectors(ctx, coast, (x, z) => toScreen(x, z, w, h), view.ppm);
    drawPort(ctx, world.port, (x, z) => toScreen(x, z, w, h), view.ppm, true);
    // contorno de la zona de buceo
    ctx.strokeStyle = 'rgba(255,255,255,0.45)'; ctx.lineWidth = 1.5; ctx.setLineDash([8, 6]);
    { const [a, b] = toScreen(ZONE.x0, ZONE.z0, w, h); ctx.strokeRect(a, b, (ZONE.x1 - ZONE.x0) * view.ppm, (ZONE.z1 - ZONE.z0) * view.ppm); }
    ctx.setLineDash([]);
    // cuadrícula cada 50 m
    ctx.strokeStyle = 'rgba(255,255,255,0.07)'; ctx.lineWidth = 1;
    const step = view.ppm > 1.5 ? 50 : view.ppm > 0.5 ? 250 : 500, lim = regional ? 2400 : 150;
    for (let v = -lim; v <= lim; v += step) {
      const [a] = toScreen(v, 0, w, h), [, b] = toScreen(0, v, w, h);
      ctx.beginPath(); ctx.moveTo(a, 0); ctx.lineTo(a, h); ctx.moveTo(0, b); ctx.lineTo(w, b); ctx.stroke();
    }
    // rótulos
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    for (const L of labels) {
      if ((L.min !== undefined && view.ppm < L.min) || (L.max !== undefined && view.ppm > L.max)) continue;
      const [x, y] = toScreen(L.x, L.z, w, h);
      ctx.save(); ctx.translate(x, y); if (L.rot) ctx.rotate(L.rot);
      ctx.font = `${L.italic ? 'italic ' : ''}${L.weight} ${L.size}px Inter, system-ui, sans-serif`;
      if (L.spacing) ctx.letterSpacing = `${L.spacing}px`;
      ctx.lineWidth = 3; ctx.strokeStyle = 'rgba(0,0,0,0.55)'; ctx.strokeText(L.text, 0, 0);
      ctx.fillStyle = L.color; ctx.fillText(L.text, 0, 0);
      ctx.restore();
    }
    ctx.letterSpacing = '0px';
    if (pick) { drawPick(ctx, w, h, t); drawScale(ctx, w, h); return; }
    // recorrido
    ctx.strokeStyle = 'rgba(255,255,255,0.8)'; ctx.lineWidth = 2; ctx.setLineDash([5, 4]);
    ctx.beginPath();
    track.forEach(([x, z], i) => { const [X, Y] = toScreen(x, z, w, h); i ? ctx.lineTo(X, Y) : ctx.moveTo(X, Y); });
    { const [X, Y] = toScreen(last.x, last.z, w, h); ctx.lineTo(X, Y); }
    ctx.stroke(); ctx.setLineDash([]);
    // avistamientos registrados
    ctx.font = '18px system-ui, sans-serif';
    for (const [sp, p] of Object.entries(sightings)) {
      const [x, y] = toScreen(p[0], p[2], w, h);
      ctx.fillStyle = 'rgba(5,20,26,0.8)'; ctx.beginPath(); ctx.arc(x, y, 14, 0, 6.283); ctx.fill();
      ctx.strokeStyle = '#8ff0a4'; ctx.lineWidth = 2; ctx.stroke();
      ctx.fillStyle = '#fff'; ctx.fillText(SPECIES[sp].emoji, x, y + 1);
      if (view.ppm > 2.4) {
        ctx.font = '600 11px Inter, system-ui, sans-serif'; ctx.lineWidth = 3; ctx.strokeStyle = 'rgba(0,0,0,0.6)';
        ctx.strokeText(SPECIES[sp].name, x, y + 24); ctx.fillStyle = '#e8fff0'; ctx.fillText(SPECIES[sp].name, x, y + 24);
        ctx.font = '18px system-ui, sans-serif';
      }
    }
    // entrada, destino y posición
    { const [x, y] = toScreen(start.x, start.z, w, h); flag(ctx, x, y, 1.5); ctx.font = '700 11px Inter, system-ui, sans-serif'; ctx.fillStyle = '#fff'; ctx.lineWidth = 3; ctx.strokeStyle = 'rgba(0,0,0,0.6)'; const lb = start.label ?? 'Lancha · entrada'; if (view.ppm > 0.9) { ctx.strokeText(lb, x, y + 18); ctx.fillText(lb, x, y + 18); } }
    if (waypoint) {
      const [x, y] = toScreen(waypoint.x, waypoint.z, w, h), [px, py] = toScreen(last.x, last.z, w, h);
      ctx.strokeStyle = 'rgba(214,92,255,0.85)'; ctx.lineWidth = 4; ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(px, py); ctx.lineTo(x, y); ctx.stroke();
      diamond(ctx, x, y, 9, '#d65cff');
    }
    { const [x, y] = toScreen(last.x, last.z, w, h); arrow(ctx, x, y, (last.bearing * Math.PI) / 180, 1.5 + Math.sin(t * 5) * 0.12); }
    drawScale(ctx, w, h);
    // coordenadas bajo el cursor
    const [hx, hz] = hover ?? [last.x, last.z];
    const hd = -terrainHeight(hx, hz);
    document.getElementById('bigmap-coords').textContent = `${latlon(hx, hz)}   ·   ${hd > 0 ? `fondo ${hd.toFixed(1)} m` : 'tierra'}`;
  }
  function drawScale(ctx, w, h) {
    const m = view.ppm > 4 ? 10 : view.ppm > 1.6 ? 25 : view.ppm > 0.6 ? 100 : view.ppm > 0.25 ? 250 : 500;
    ctx.fillStyle = '#fff'; ctx.fillRect(28, h - 40, m * view.ppm, 3);
    ctx.fillRect(28, h - 45, 2, 10); ctx.fillRect(28 + m * view.ppm - 2, h - 45, 2, 10);
    ctx.font = '600 11px monospace'; ctx.textAlign = 'left'; ctx.fillText(`${m} m`, 28, h - 54);
  }
  function drawPick(ctx, w, h, t) {
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    pick.presets.forEach((p, i) => {
      const [x, y] = toScreen(p.x, p.z, w, h);
      ctx.fillStyle = p.plan.ok ? '#e2601f' : '#6a6a6a'; ctx.strokeStyle = '#fff'; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(x, y, 11, 0, 6.283); ctx.fill(); ctx.stroke();
      ctx.fillStyle = '#fff'; ctx.font = '800 12px Inter, system-ui, sans-serif'; ctx.fillText(String(i + 1), x, y + 0.5);
    });
    const s = pick.sel; if (!s) return;
    const [x, y] = toScreen(s.x, s.z, w, h);
    if (!s.ok) {
      ctx.strokeStyle = '#ff6a5a'; ctx.lineWidth = 3;
      ctx.beginPath(); ctx.moveTo(x - 8, y - 8); ctx.lineTo(x + 8, y + 8); ctx.moveTo(x + 8, y - 8); ctx.lineTo(x - 8, y + 8); ctx.stroke();
      return;
    }
    if (s.boat) drawVessel(ctx, { kind: 'lancha', x: s.boat.x, z: s.boat.z, a: s.boat.a, L: 13, B: 4.2 }, (a, b) => toScreen(a, b, w, h), view.ppm);
    else {
      const [sx, sy] = toScreen(s.stand.x, s.stand.z, w, h);
      ctx.strokeStyle = '#ffd84a'; ctx.lineWidth = 3; ctx.beginPath(); ctx.moveTo(sx, sy); ctx.lineTo(x, y); ctx.stroke();
    }
    const r = 14 + Math.sin(t * 4) * 3;
    ctx.strokeStyle = 'rgba(255,216,74,0.9)'; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(x, y, r, 0, 6.283); ctx.stroke();
    flag(ctx, x, y, 1.5);
  }
  function renderPick() {
    document.getElementById('pick-list').innerHTML = pick.presets.map((p, i) =>
      `<button data-i="${i}" class="${pick.sel?.src === i ? 'on' : ''}"><b>${i + 1}</b><span>${p.name}<em>${p.plan.ok ? `${p.plan.method} · fondo ${p.plan.depth.toFixed(0)} m` : p.plan.why}</em></span></button>`).join('');
    const s = pick.sel, info = document.getElementById('pick-info');
    if (!s) info.innerHTML = '<p>Aún no eliges un punto.</p>';
    else if (!s.ok) info.innerHTML = `<p class="pk-bad">${s.why}</p>`;
    else info.innerHTML = `<div class="pk-method">${s.method}</div><div class="pk-place">${s.kind === 'pier' ? s.place : s.src != null ? pick.presets[s.src].name : 'Punto libre en el canal'}</div>
      <div class="pk-data">${latlon(s.x, s.z)}<br>fondo ${s.depth.toFixed(1)} m</div>
      <p>${s.kind === 'pier' ? 'Desde la cubierta del muelle: un paso largo hacia el agua, con una mano en la máscara y el regulador.' : 'Sentado en la borda de la lancha, de espaldas al agua, te dejas caer hacia atrás sujetando máscara y regulador.'}</p>`;
    document.getElementById('pick-go').disabled = !s?.ok;
  }
  document.getElementById('pick-list').addEventListener('click', (e) => {
    const i = +e.target.closest('button')?.dataset.i; if (!pick || Number.isNaN(i)) return;
    const p = pick.presets[i]; pick.sel = { ...p.plan, src: i };
    view.x = p.x; view.z = p.z; view.ppm = Math.max(view.ppm, 2.2); renderPick();
  });
  document.getElementById('pick-go').addEventListener('click', () => {
    if (!pick?.sel?.ok) return;
    const s = pick.sel, cb = pick.onConfirm;
    s.label = s.kind === 'pier' ? `${s.place} · salto` : 'Lancha · entrada';
    pick = null; bigWrap.classList.remove('pick'); open = false; bigWrap.classList.add('hidden');
    cb(s);
  });

  // ratón y dedo con los mismos eventos: tocar/clic marca, arrastrar mueve, rueda o pellizco hace zoom
  big.style.touchAction = 'none';
  const pts = new Map();
  let pinch = null;
  const zoomAt = (sx, sy, ppm) => {
    const r = big.getBoundingClientRect(), [wx, wz] = toWorld(sx, sy, r.width, r.height);
    view.ppm = clamp(ppm, regional ? 0.16 : 1.2, 12);
    view.x = wx - (sx - r.width / 2) / view.ppm; view.z = wz - (sy - r.height / 2) / view.ppm;
  };
  const twoPts = () => { const [a, b] = [...pts.values()]; return { d: Math.hypot(a.x - b.x, a.y - b.y), x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }; };
  big.addEventListener('pointerdown', (e) => {
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    try { big.setPointerCapture(e.pointerId); } catch { /* */ }
    if (pts.size === 1) drag = { x: e.clientX, y: e.clientY, vx: view.x, vz: view.z, moved: false, button: e.button };
    else if (pts.size === 2) { if (drag) drag.moved = true; pinch = { ...twoPts(), ppm: view.ppm }; }
  });
  addEventListener('pointermove', (e) => {
    if (!open) return;
    const r = big.getBoundingClientRect();
    if (e.pointerType === 'mouse') hover = toWorld(e.clientX - r.left, e.clientY - r.top, r.width, r.height);
    if (!pts.has(e.pointerId)) return;
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pinch && pts.size >= 2) { const p = twoPts(); zoomAt(pinch.x - r.left, pinch.y - r.top, pinch.ppm * p.d / pinch.d); return; }
    if (!drag) return;
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
    if (Math.abs(dx) + Math.abs(dy) > (e.pointerType === 'mouse' ? 4 : 10)) drag.moved = true;
    if (!drag.moved) return;
    const lim = regional ? 2300 : 400;
    view.x = clamp(drag.vx - dx / view.ppm, -lim, lim); view.z = clamp(drag.vz - dy / view.ppm, -lim, lim);
  });
  const release = (e) => {
    if (!pts.has(e.pointerId)) return;
    pts.delete(e.pointerId);
    if (pinch) { if (pts.size === 0) { pinch = null; drag = null; } return; }
    if (open && drag && !drag.moved && drag.button === 0 && e.type === 'pointerup') {
      const r = big.getBoundingClientRect(), [x, z] = toWorld(e.clientX - r.left, e.clientY - r.top, r.width, r.height);
      if (e.pointerType !== 'mouse') hover = [x, z];
      if (pick) { pick.sel = { ...pick.plan(x, z), src: null }; renderPick(); }
      else if (terrainHeight(x, z) < -0.5) waypoint = { x, z }; // solo en el agua
    }
    drag = null;
  };
  big.addEventListener('pointerup', release);
  big.addEventListener('pointercancel', release);
  big.addEventListener('contextmenu', (e) => { e.preventDefault(); if (!pick) waypoint = null; });
  big.addEventListener('wheel', (e) => {
    e.preventDefault();
    const r = big.getBoundingClientRect();
    zoomAt(e.clientX - r.left, e.clientY - r.top, view.ppm * (e.deltaY > 0 ? 0.85 : 1.18));
  }, { passive: false });

  function renderLegend() {
    const found = SPECIES_ORDER.filter((k) => sightings[k]);
    document.getElementById('bigmap-found').innerHTML = SPECIES_ORDER.map((k) => {
      const ok = isLogged(k), s = SPECIES[k];
      return `<li class="${ok ? 'ok' : ''}" data-k="${k}"><span>${ok ? s.emoji : '?'}</span>${ok ? s.name : 'Sin registrar'}${sightings[k] ? '<em>◎</em>' : ''}</li>`;
    }).join('');
    document.getElementById('bigmap-count').textContent = `${found.length} ubicadas en la carta`;
  }
  document.getElementById('bigmap-found').addEventListener('click', (e) => {
    const k = e.target.closest('li')?.dataset.k;
    if (k && sightings[k]) { view.x = sightings[k][0]; view.z = sightings[k][2]; view.ppm = Math.max(view.ppm, 5); }
  });

  return {
    isOpen: () => open,
    waypoint: () => waypoint,
    setOpen(v) {
      open = v; bigWrap.classList.toggle('hidden', !v);
      if (v) { view.x = last.x + 40; view.z = last.z; view.ppm = 1.6; hover = null; renderLegend(); }
    },
    // abre la carta para elegir dónde entrar al agua
    pickEntry({ presets, plan, onConfirm }) {
      pick = { presets, plan, onConfirm, sel: null };
      open = true; bigWrap.classList.remove('hidden'); bigWrap.classList.add('pick');
      const [w, h] = sizeBig();
      view.ppm = clamp(Math.min((w - 380) / (ZONE.x1 - ZONE.x0 + 60), (h - 80) / (ZONE.z1 - ZONE.z0 + 60)), 0.5, 3);
      view.x = (ZONE.x0 + ZONE.x1) / 2 + 165 / view.ppm; view.z = (ZONE.z0 + ZONE.z1) / 2; // el panel tapa la derecha
      hover = null; renderPick();
      document.querySelector('#bigmap .bm-kicker').textContent = 'Elige tu punto de inmersión';
    },
    setEntry(x, z, label) {
      start.x = x; start.z = z; start.label = label;
      track.length = 0; track.push([x, z]);
      document.querySelector('#bigmap .bm-kicker').textContent = 'Carta de inmersión';
    },
    recordSighting(sp, pos) {
      sightings[sp] = [+pos.x.toFixed(1), +pos.y.toFixed(1), +pos.z.toFixed(1)];
      localStorage.setItem(SIGHT_KEY, JSON.stringify(sightings));
    },
    // s: { x, y, z, bearing, depth, floor, max, speed }
    update(dt, t, s) {
      last = s;
      const [lx, lz] = track[track.length - 1];
      if (Math.hypot(s.x - lx, s.z - lz) > 2) { track.push([s.x, s.z]); if (track.length > 5000) track.shift(); }
      objTimer -= dt;
      if (objTimer < 0) { objTimer = 0.5; objectives = findObjectives(s); }
      if (waypoint && Math.hypot(s.x - waypoint.x, s.z - waypoint.z) < 3) waypoint = null;
      if (open) drawBig(t); else drawRadar(s, t);
    },
  };
}
