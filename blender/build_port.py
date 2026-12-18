"""Naves del puerto de Puerto Cisnes (genéricas, sin marcas):
- barcaza: transbordador tipo barcaza de desembarco (~55 m), proa con rampa bajada, dos hélices con tobera, puente a popa.
- nave: nave mayor de servicio (~40 m), proa lanzada, puente a proa y grúa.
- lancha_0, lancha_1: lanchas de pesca de madera (~13 m) con caseta.
- bote: bote de 6 m.
- boya y muerto: boya de amarre y bloque de concreto del fondeo.
Ejes en Blender: proa +X, arriba +Z, línea de flotación en z = 0, origen en el centro del casco.
Uso: blender -b --factory-startup --python blender/build_port.py
"""
import bpy, bmesh, math, sys, os, random
from mathutils import Vector, noise
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from lib import reset, mat, srgb, MeshBuilder, export_glb, preview, OUT, PREVIEW

TAU = math.pi * 2
reset()

def mix(a, b, k):
    k = max(0.0, min(1.0, k))
    return tuple(a[i] + (b[i] - a[i]) * k for i in range(3))

ANTIF = srgb('#8a2a22'); BOOT = srgb('#151515'); FOUL = srgb('#4a5a2a'); ZINC = srgb('#9aa0a0')


def box(mb, c, s, col, rot=0.0):
    """Caja centrada en c, tamaño s, girada en Z."""
    cx, cy, cz = c; sx, sy, sz = s[0] / 2, s[1] / 2, s[2] / 2
    cr, sr = math.cos(rot), math.sin(rot)
    def P(x, y, z): return (cx + x * cr - y * sr, cy + x * sr + y * cr, cz + z)
    v = [mb.vert(P(x, y, z), col) for z in (-sz, sz) for y in (-sy, sy) for x in (-sx, sx)]
    for f in ((0, 2, 3, 1), (4, 5, 7, 6), (0, 1, 5, 4), (2, 6, 7, 3), (0, 4, 6, 2), (1, 3, 7, 5)):
        mb.f.append(tuple(v[i] for i in f))


def hull(mb, L, B, T, D, n, plan, keel, colors, seed=0, stripe=None):
    """Casco por secciones superelípticas. plan(u) -> fracción de manga; keel(u) -> fracción de calado; u = 0 popa, 1 proa."""
    NX, NK = 34, 18
    rings = []
    for i in range(NX + 1):
        u = i / NX
        x = -L / 2 + u * L
        hb = max(0.02, B / 2 * plan(u)); t = T * keel(u)
        row = []
        # costado babor (de cubierta a flotación), fondo superelíptico, costado estribor
        pts = [(hb * 1.0, D), (hb, D * 0.5), (hb, 0.0)]
        for k in range(1, NK):
            th = k / NK * math.pi
            c, s = math.cos(th), math.sin(th)
            y = hb * math.copysign(abs(c) ** (2 / n), c); z = -t * abs(s) ** (2 / n)
            pts.append((y, z))
        pts += [(-hb, 0.0), (-hb, D * 0.5), (-hb, D)]
        for y, z in pts:
            # ensanche de la borda hacia proa (abanico)
            yy = y * (1 + 0.08 * max(0, u - 0.6) * max(0, z) / max(D, 0.1))
            if z < -0.25: col = mix(ANTIF, FOUL, 0.25 + 0.5 * max(0, noise.noise(Vector((x * 0.4, yy * 0.4, z * 0.4 + seed)))))
            elif z < 0.35: col = mix(BOOT, FOUL, 0.3 if z < 0.05 else 0)
            else: col = colors['top']
            if stripe and stripe[0] < z < stripe[1]: col = colors['stripe']
            row.append(mb.vert((x, yy, z), col))
        rings.append(row)
    m = len(rings[0])
    for i in range(NX):
        for k in range(m - 1):
            mb.f.append((rings[i][k], rings[i][k + 1], rings[i + 1][k + 1], rings[i + 1][k]))
    # cubierta
    for i in range(NX):
        mb.f.append((rings[i][0], rings[i + 1][0], rings[i + 1][m - 1], rings[i][m - 1]))
    # espejo de popa y cierre de proa
    c0 = mb.vert((-L / 2, 0, (D - T * keel(0)) / 2), colors['top'])
    for k in range(m - 1): mb.f.append((rings[0][k + 1], rings[0][k], c0))
    c1 = mb.vert((L / 2, 0, D * 0.6), colors['top'])
    for k in range(m - 1): mb.f.append((rings[NX][k], rings[NX][k + 1], c1))


def propeller(mb, c, r, blades=4, col=srgb('#b08a3a'), axis_rot=0.0):
    hub = [mb.vert((c[0] + 0.15 * r * math.cos(a), c[1] + 0.25 * r * math.cos(a + 1.5), c[2] + 0.25 * r * math.sin(a + 1.5)), col) for a in (0, 1, 2)]
    for b in range(blades):
        a0 = b / blades * TAU + axis_rot
        pts = []
        for k, rr in enumerate((0.2, 0.55, 0.9, 1.0)):
            for side in (-1, 1):
                a = a0 + side * 0.28 * (1 - rr * 0.4)
                pitch = side * 0.12 * r
                pts.append(mb.vert((c[0] + pitch, c[1] + math.cos(a) * rr * r, c[2] + math.sin(a) * rr * r), col))
        for k in range(3):
            q = (pts[k * 2], pts[k * 2 + 1], pts[k * 2 + 3], pts[k * 2 + 2])
            mb.f.append(q); mb.f.append(q[::-1])


def nozzle(mb, c, r, length, col):
    N = 20
    for k in range(N):
        a0, a1 = k / N * TAU, (k + 1) / N * TAU
        ring = []
        for x, rr in ((-length / 2, r * 1.08), (length / 2, r * 1.0), (length / 2, r * 1.12), (-length / 2, r * 1.18)):
            ring.append((mb.vert((c[0] + x, c[1] + math.cos(a0) * rr, c[2] + math.sin(a0) * rr), col), mb.vert((c[0] + x, c[1] + math.cos(a1) * rr, c[2] + math.sin(a1) * rr), col)))
        for j in range(4):
            a, b = ring[j], ring[(j + 1) % 4]
            mb.f.append((a[0], b[0], b[1], a[1]))


def build(name, fn, rough=0.6):
    mb = MeshBuilder(); fn(mb)
    ob = mb.build(name, smooth=False)
    # normales hacia afuera en cada pieza cerrada (casco, casetas, toberas): three.js descarta las caras traseras
    bm = bmesh.new(); bm.from_mesh(ob.data)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(ob.data); bm.free()
    ob.data.materials.append(mat(name, (1, 1, 1), rough))
    print(name, 'tris', sum(len(p.vertices) - 2 for p in ob.data.polygons))
    return ob


# ------------------------------------------------------------------ barcaza
def barcaza(mb):
    L, B, T, D = 55.0, 13.0, 2.6, 2.4
    blue = srgb('#1d3550'); white = srgb('#e8e8e2'); deck = srgb('#4d5a52'); dark = srgb('#1a2228'); yel = srgb('#d8b02a')
    plan = lambda u: 0.92 + 0.08 * min(1, u * 8) if u < 0.92 else 1.0 - (u - 0.92) * 1.2
    keel = lambda u: 0.85 + 0.15 * min(1, u * 6) if u < 0.8 else max(0.0, 1 - ((u - 0.8) / 0.2) ** 1.2 * 1.1)
    hull(mb, L, B, T, D, 8, plan, keel, {'top': blue, 'stripe': white}, seed=1, stripe=(1.9, 2.4))
    # cubierta de vehículos con bordas
    box(mb, (0, 0, D + 0.05), (L - 4, B - 0.6, 0.1), deck)
    for s in (-1, 1): box(mb, (-1, s * (B / 2 - 0.15), D + 0.7), (L - 6, 0.3, 1.4), blue)
    # rampa de proa bajada sobre la rampa del muelle
    rl, rw = 7.0, B * 0.72
    box(mb, (L / 2 + rl * 0.45, 0, D - 0.9), (rl, rw, 0.35), yel, 0)
    # puente a popa
    box(mb, (-L / 2 + 6, 0, D + 3.2), (8, B - 2, 5.0), white)
    box(mb, (-L / 2 + 6.2, 0, D + 5.2), (8.1, B - 1.9, 1.0), dark)          # ventanales
    box(mb, (-L / 2 + 5, 0, D + 7.2), (4, 6, 2.8), white)
    box(mb, (-L / 2 + 5.2, 0, D + 7.8), (4.1, 6.1, 0.9), dark)
    box(mb, (-L / 2 + 4, 0, D + 11), (0.4, 0.4, 5), white)                 # mástil
    box(mb, (-L / 2 + 3, 0, D + 9.5), (1.5, 1.2, 2.2), srgb('#202020'))    # chimenea
    # dos hélices con tobera y timones
    for s in (-1, 1):
        c = (-L / 2 + 2.2, s * 3.2, -1.6)
        nozzle(mb, c, 1.0, 1.0, srgb('#6a2a22'))
        propeller(mb, (c[0] + 0.1, c[1], c[2]), 0.95, 4, axis_rot=s * 0.4)
        box(mb, (-L / 2 + 0.8, s * 3.2, -1.3), (1.6, 0.18, 2.6), ANTIF)
        box(mb, (-L / 2 + 5.5, s * 3.2, -1.2), (6, 0.35, 0.5), ANTIF)       # arbotante
    for k in range(6):                                                    # ánodos de zinc
        box(mb, (-L / 2 + 6 + k * 8, (k % 2 * 2 - 1) * (B / 2 - 0.6), -T + 0.35), (1.2, 0.3, 0.25), ZINC)


# ------------------------------------------------------------------ nave mayor
def nave(mb):
    L, B, T, D = 40.0, 10.0, 3.4, 3.0
    hullc = srgb('#2c4a3a'); white = srgb('#ecebe4'); dark = srgb('#18222a'); orange = srgb('#d8642a')
    plan = lambda u: (0.78 + 0.22 * min(1, u * 5)) if u < 0.6 else math.sqrt(max(0.0, 1 - ((u - 0.6) / 0.4) ** 2.2))
    keel = lambda u: (0.75 + 0.25 * min(1, u * 4)) if u < 0.9 else 1 - (u - 0.9) * 3
    hull(mb, L, B, T, D, 2.6, plan, keel, {'top': hullc, 'stripe': white}, seed=2, stripe=(2.6, 3.0))
    box(mb, (8, 0, D + 3), (9, B - 2.4, 6), white)                        # puente a proa
    box(mb, (8.3, 0, D + 5.2), (9.1, B - 2.3, 1.1), dark)
    box(mb, (-6, 0, D + 1.2), (18, B - 1.6, 0.5), srgb('#56605a'))        # cubierta de trabajo
    box(mb, (-2, 2.5, D + 4.5), (0.8, 0.8, 9), orange)                    # grúa
    box(mb, (-7, 2.5, D + 8.6), (11, 0.6, 0.6), orange, 0.0)
    box(mb, (11, 0, D + 9), (0.35, 0.35, 6), white)
    nozzle(mb, (-L / 2 + 2.5, 0, -1.9), 1.15, 1.1, srgb('#6a2a22'))
    propeller(mb, (-L / 2 + 2.6, 0, -1.9), 1.1, 4)
    box(mb, (-L / 2 + 1.0, 0, -1.6), (1.8, 0.2, 2.8), ANTIF)
    for k in range(4): box(mb, (-L / 2 + 8 + k * 7, (k % 2 * 2 - 1) * 3.6, -T + 0.6), (1.0, 0.25, 0.22), ZINC)


# ------------------------------------------------------------------ lanchas y bote
def lancha(top, stripe, house):
    def f(mb):
        L, B, T, D = 13.0, 4.2, 1.4, 1.2
        plan = lambda u: (0.7 + 0.3 * math.sin(min(1, u * 3) * math.pi / 2)) if u < 0.55 else math.sqrt(max(0.0, 1 - ((u - 0.55) / 0.45) ** 2))
        keel = lambda u: (0.8 + 0.2 * min(1, u * 4)) if u < 0.88 else 1 - (u - 0.88) * 4
        hull(mb, L, B, T, D, 2.0, plan, keel, {'top': top, 'stripe': stripe}, seed=3, stripe=(0.8, 1.05))
        box(mb, (-2.0, 0, D + 1.1), (3.2, 2.6, 2.2), house)                 # caseta
        box(mb, (-2.0, 0, D + 1.7), (3.25, 2.65, 0.6), srgb('#1a2026'))
        box(mb, (-2.0, 0, D + 2.3), (3.6, 3.0, 0.15), srgb('#6a3a2a'))
        box(mb, (1.5, 0, D + 3.5), (0.18, 0.18, 4.5), srgb('#6a5a40'))      # palo
        box(mb, (-L / 2 + 0.4, 0, -0.9), (0.8, 0.12, 1.2), ANTIF)
        propeller(mb, (-L / 2 + 1.1, 0, -0.9), 0.5, 3)
        box(mb, (-L / 2 + 3, 0, -1.25), (6, 0.25, 0.3), ANTIF)              # quilla
    return f


def bote(mb):
    L, B, T, D = 6.0, 2.1, 0.55, 0.55
    plan = lambda u: (0.75 + 0.25 * min(1, u * 3)) if u < 0.6 else math.sqrt(max(0.0, 1 - ((u - 0.6) / 0.4) ** 2))
    keel = lambda u: 1.0 if u < 0.85 else 1 - (u - 0.85) * 4
    hull(mb, L, B, T, D, 2.0, plan, keel, {'top': srgb('#e6e2d6'), 'stripe': srgb('#2a6ab0')}, seed=4, stripe=(0.3, 0.45))
    box(mb, (-L / 2 - 0.3, 0, -0.2), (0.4, 0.3, 1.3), srgb('#202020'))      # fuera de borda
    propeller(mb, (-L / 2 - 0.3, 0, -0.75), 0.18, 3, col=srgb('#606060'))


def boya(mb):
    orange = srgb('#e8602a'); white = srgb('#eeeeee')
    N, M, R = 16, 10, 0.55
    rings = []
    for j in range(M + 1):
        ph = j / M * math.pi
        rings.append([mb.vert((R * math.sin(ph) * math.cos(k / N * TAU), R * math.sin(ph) * math.sin(k / N * TAU), R * 0.8 * math.cos(ph) + 0.15), white if abs(math.cos(ph)) < 0.15 else orange) for k in range(N)])
    for j in range(M):
        for k in range(N): mb.f.append((rings[j][k], rings[j][(k + 1) % N], rings[j + 1][(k + 1) % N], rings[j + 1][k]))
    box(mb, (0, 0, 0.85), (0.08, 0.5, 0.35), srgb('#808080'))                # argolla


def muerto(mb):
    conc = srgb('#7a7a72')
    box(mb, (0, 0, 0.35), (1.4, 1.4, 0.8), mix(conc, FOUL, 0.4))
    box(mb, (0, 0, 0.85), (0.15, 0.5, 0.3), srgb('#5a4a3a'))


obs = [build('barcaza', barcaza), build('nave', nave),
       build('lancha_0', lancha(srgb('#e8e4da'), srgb('#2a5aa0'), srgb('#e8e4da'))),
       build('lancha_1', lancha(srgb('#c83a2a'), srgb('#e8c02a'), srgb('#e6e2d6'))),
       build('bote', bote), build('boya', boya, 0.5), build('muerto', muerto, 0.95)]
export_glb(os.path.join(OUT, 'port.glb'), obs)

# vistas previas: de costado y desde abajo (como las verá el buzo)
xs = {'barcaza': 0, 'nave': 0, 'lancha_0': -14, 'lancha_1': 4, 'bote': 18, 'boya': 24, 'muerto': 27}
ys = {'barcaza': 0, 'nave': 22, 'lancha_0': 40, 'lancha_1': 40, 'bote': 40, 'boya': 40, 'muerto': 40}
for o in obs: o.location = (xs[o.name], ys[o.name], 0)
preview(os.path.join(PREVIEW, 'port_side.png'), target=(0, 20, 0), dist=95, elev=12, azim=-62, res=(1400, 700), lens=50, color_type='VERTEX')
preview(os.path.join(PREVIEW, 'port_below.png'), target=(0, 0, -1), dist=40, elev=-28, azim=-130, res=(1200, 700), lens=40, color_type='VERTEX')
