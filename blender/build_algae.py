"""Huiro (Macrocystis pyrifera) en varias alturas y luga roja (Gigartina skottsbergii).
Convención: base en el origen, crece hacia +Z (en Three: +Y).
Color 'Col': R = posición a lo largo de la lámina (0 en el estipe), B = neumatocisto.
Uso: blender -b --factory-startup --python blender/build_algae.py
"""
import bpy, math, sys, os, random
from mathutils import Vector, Matrix
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from lib import reset, mat, shade_smooth, join, export_glb, preview, OUT, PREVIEW, select_only


class MeshBuilder:
    def __init__(self):
        self.v, self.f, self.c = [], [], []

    def vert(self, p, col):
        self.v.append(tuple(p)); self.c.append(col); return len(self.v) - 1

    def build(self, name):
        me = bpy.data.meshes.new(name)
        me.from_pydata(self.v, [], self.f)
        attr = me.color_attributes.new('Col', 'FLOAT_COLOR', 'POINT')
        for i, c in enumerate(self.c): attr.data[i].color = (*c, 1.0)
        me.color_attributes.active_color = attr
        ob = bpy.data.objects.new(name, me)
        bpy.context.scene.collection.objects.link(ob)
        shade_smooth(ob)
        return ob


def tube(mb, pts, radius, sides=4, col=(0, 0, 0)):
    rings = []
    for i, p in enumerate(pts):
        d = (pts[min(i + 1, len(pts) - 1)] - pts[max(i - 1, 0)]).normalized()
        a = d.orthogonal().normalized(); b = d.cross(a).normalized()
        r = radius(i / (len(pts) - 1)) if callable(radius) else radius
        rings.append([mb.vert(p + (a * math.cos(k / sides * 6.283) + b * math.sin(k / sides * 6.283)) * r, col) for k in range(sides)])
    for i in range(len(rings) - 1):
        for k in range(sides):
            mb.f.append((rings[i][k], rings[i][(k + 1) % sides], rings[i + 1][(k + 1) % sides], rings[i + 1][k]))


def pneumatocyst(mb, c, d, r):
    """Flotador alargado (rombo de 8 caras orientado a lo largo de d)."""
    a = d.orthogonal().normalized(); b = d.cross(a).normalized()
    top = mb.vert(c + d * r * 1.6, (0.05, 0, 1)); bot = mb.vert(c - d * r * 1.2, (0.05, 0, 1))
    ring = [mb.vert(c + (a * math.cos(k * 1.5708) + b * math.sin(k * 1.5708)) * r, (0.05, 0, 1)) for k in range(4)]
    for k in range(4):
        mb.f.append((top, ring[k], ring[(k + 1) % 4])); mb.f.append((bot, ring[(k + 1) % 4], ring[k]))


def blade(mb, start, d, side, L, W, rnd, rows=6, apical=False):
    """Lámina lanceolada, rugosa y con borde aserrado."""
    nrm = side.cross(d).normalized()
    prev = None
    for j in range(rows + 1):
        u = j / rows
        w = W * math.sin(math.pi * min(1, u * 0.92 + 0.08)) ** 0.55
        if apical: w = W * (0.3 + 0.7 * math.sin(math.pi * u)) * (1 - u * 0.3)
        tooth = 1 + (0.12 if j % 2 else -0.04)
        ruffle = math.sin(u * 13 + rnd * 6) * 0.025 * (0.4 + u)
        curl = math.sin(u * 2.2) * 0.06
        c = start + d * (u * L) + nrm * curl
        l = mb.vert(c + side * w * tooth + nrm * ruffle, (u, 0, 0))
        m = mb.vert(c + nrm * (ruffle * -0.4), (u, 0, 0))
        r = mb.vert(c - side * w * tooth - nrm * ruffle, (u, 0, 0))
        if prev:
            pl, pm, pr = prev
            mb.f.append((pl, l, m, pm)); mb.f.append((pm, m, r, pr))
        prev = (l, m, r)


def kelp(name, H, seed):
    rnd = random.Random(seed)
    mb = MeshBuilder()
    ph1, ph2 = rnd.random() * 6, rnd.random() * 6
    def stipe(t):
        return Vector((math.sin(t * 3 + ph1) * 0.3 * t, math.cos(t * 2.3 + ph2) * 0.3 * t, t * H))
    seg = max(8, int(H * 2.5))
    tube(mb, [stipe(i / seg) for i in range(seg + 1)], lambda t: 0.016 - 0.006 * t, sides=4)
    # grampón: hapterios ramificados
    for k in range(9):
        a = k / 9 * 6.283 + rnd.random() * 0.4
        r = 0.22 + rnd.random() * 0.12
        pts = [Vector((math.cos(a) * r * s, math.sin(a) * r * s, 0.22 * (1 - s) ** 1.6 - 0.03 * s)) for s in (0, .3, .6, 1)]
        tube(mb, pts, lambda t: 0.022 - 0.012 * t, sides=4)
    # láminas
    s, k = 0.55, 0
    while s < H - 0.25:
        t = s / H
        b = stipe(t)
        a = k * 2.399 + rnd.random() * 0.4
        d = Vector((math.cos(a), math.sin(a), 1.7 + rnd.random() * 0.7)).normalized()
        side = d.cross(Vector((0, 0, 1))).normalized()
        if side.length < 0.1: side = Vector((1, 0, 0))
        stalk_end = b + d * 0.05
        pneumatocyst(mb, stalk_end + d * 0.03, d, 0.022)
        blade(mb, stalk_end + d * 0.07, d, side, 0.7 + rnd.random() * 0.45, 0.042 + rnd.random() * 0.02, rnd.random())
        s += 0.2 + rnd.random() * 0.1; k += 1
    # lámina apical (falciforme) en la punta
    top = stipe(1.0)
    blade(mb, top, Vector((0.35, 0.1, 1)).normalized(), Vector((0, 1, 0)), 0.55, 0.07, rnd.random(), rows=7, apical=True)
    return mb.build(name)


def luga(name, seed):
    rnd = random.Random(seed)
    mb = MeshBuilder()
    n = 6
    for i in range(n):
        a = i / n * 6.283 + rnd.random() * 0.5
        lean = 0.45 + rnd.random() * 0.4
        d = Vector((math.cos(a) * lean, math.sin(a) * lean, 1)).normalized()
        side = Vector((-math.sin(a), math.cos(a), 0))
        nrm = side.cross(d).normalized()
        L, W = 0.26 + rnd.random() * 0.16, 0.1 + rnd.random() * 0.05
        rows, cols = 6, 4
        grid = []
        for j in range(rows + 1):
            u = j / rows
            row = []
            lobes = 1 + 0.18 * math.sin(u * 9 + i)  # contorno lobulado e irregular
            w = W * math.sin(math.pi * min(1, u * 0.85 + 0.1)) ** 0.7 * lobes
            for q in range(cols + 1):
                v = q / cols * 2 - 1
                cup = (v * v) * 0.04 * u        # lámina acopada
                p = d * (u * L) + side * (v * w) + nrm * (cup + math.sin(u * 7 + v * 3) * 0.006)
                row.append(mb.vert(p, (u, 0, 0)))
            grid.append(row)
        for j in range(rows):
            for q in range(cols):
                mb.f.append((grid[j][q], grid[j][q + 1], grid[j + 1][q + 1], grid[j + 1][q]))
    return mb.build(name)


reset()
alga = mat('alga', (0.25, 0.18, 0.05), 0.6)
objs = []
for H, seed in [(5, 100), (7.5, 101), (10, 102), (13, 103), (2.6, 300)]:
    nm = 'kelp_' + str(H).replace('.', '_')
    ob = kelp(nm, H, seed)
    ob.data.materials.append(alga)
    objs.append(ob)
    print(nm, 'tris', sum(len(p.vertices) - 2 for p in ob.data.polygons))
for i in range(2):
    ob = luga(f'luga_{i}', 7 + i)
    ob.data.materials.append(mat('luga', (0.35, 0.05, 0.08), 0.5))
    objs.append(ob)
    print(ob.name, 'tris', sum(len(p.vertices) - 2 for p in ob.data.polygons))
export_glb(os.path.join(OUT, 'algae.glb'), objs)

for ob in objs: ob.hide_render = True
spec = next(o for o in objs if o.name == 'kelp_2_6'); spec.hide_render = False
l0 = next(o for o in objs if o.name == 'luga_0'); l0.hide_render = False; l0.location = (0.9, 0, 0); l0.scale = (2, 2, 2)
preview(os.path.join(PREVIEW, 'algae.png'), target=(0.4, 0, 1.2), dist=4.2, elev=10, azim=-80, res=(900, 1000), lens=45)
