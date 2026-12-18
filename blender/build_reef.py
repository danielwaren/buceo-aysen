"""Roquerío de Aysén: bloques de roca y moluscos de consumo tradicional del sur.
- roca_0..3: bloques con algas costrosas coralinas, tapiz de algas en la cara superior y grietas oscuras.
- loco (Concholepas concholepas), lapa (Fissurella picta), cholga (Aulacomya atra, racimo)
  y choro (Choromytilus chorus, choro zapato, grupo semienterrado).
Ejes en Blender: +Z = normal de la superficie donde se apoya; origen = punto de apoyo. Medidas en metros.
Uso: blender -b --factory-startup --python blender/build_reef.py
"""
import bpy, math, sys, os, random
from mathutils import Vector, Quaternion, noise
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from lib import reset, mat, srgb, MeshBuilder, export_glb, preview, OUT, PREVIEW, set_point_colors, shade_smooth

TAU = math.pi * 2
reset()


def mix(a, b, k):
    k = max(0.0, min(1.0, k))
    return tuple(a[i] + (b[i] - a[i]) * k for i in range(3))


# ------------------------------------------------------------------ bloques de roca
ROCK = srgb('#5d5a52'); ROCK_D = srgb('#2e2c28'); TURF = srgb('#4a4a22'); CORAL = srgb('#b8707e'); LICHEN = srgb('#8c8a78')

def boulder(name, seed):
    bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=5, radius=1.0)
    ob = bpy.context.active_object; ob.name = name; ob.data.name = name
    off = Vector((seed * 7.3, seed * 3.1, seed * 5.7))
    disp = {}
    for v in ob.data.vertices:
        p = v.co.copy()
        n1 = noise.fractal(p * 0.9 + off, 0.6, 2.1, 4)                 # forma general
        n2 = noise.ridged_multi_fractal(p * 2.6 + off, 0.8, 2.0, 3, 0.4, 2.0) * 0.06   # fracturas
        step = math.floor((p.z + noise.noise(p * 1.7 + off) * 0.25) * 5) / 5 * 0.06     # estratos
        r = 1 + n1 * 0.32 - n2 + step
        q = p * r
        q.x *= 1.15; q.z *= 0.68
        if q.z < -0.28: q.z = -0.28 + (q.z + 0.28) * 0.15                # base aplanada contra el fondo
        disp[v.index] = r
        v.co = q
    zmin = min(v.co.z for v in ob.data.vertices)
    for v in ob.data.vertices: v.co.z -= zmin + 0.06                     # algo enterrado
    ob.data.update()
    shade_smooth(ob)
    avg = sum(disp.values()) / len(disp)
    nrm = {v.index: v.normal.copy() for v in ob.data.vertices}
    def col(p, i):
        n = nrm[i]
        c = mix(ROCK, LICHEN, 0.5 + noise.noise(p * 3.1 + off) * 0.8)
        c = mix(c, ROCK_D, (avg - disp[i]) * 4.5 + 0.1)            # grietas y huecos
        c = mix(c, TURF, (n.z - 0.45) * 2.2)                             # tapiz de algas arriba
        if noise.noise(p * 2.2 + off * 1.3) > 0.32: c = mix(c, CORAL, 0.6)   # coralinas costrosas
        if p.z < 0.15: c = mix(c, ROCK_D, 0.35)                          # sombra contra el fondo
        return c
    set_point_colors(ob, col)
    ob.data.materials.append(mat('roca', (1, 1, 1), 0.95))
    return ob


# ------------------------------------------------------------------ loco
def loco():
    mb = MeshBuilder()
    shell = srgb('#6b5a48'); rib = srgb('#8a7a62'); alga = srgb('#5d6a3a'); lip = srgb('#d9cbb0'); foot = srgb('#d9a85a'); mantle = srgb('#3a2c22')
    A, B, H = 0.062, 0.05, 0.05
    apex = Vector((-0.045, 0.012, H))                  # espira baja, hacia atrás y a un lado
    NU, NT = 16, 48
    rings = []
    for i in range(NU + 1):
        u = i / NU
        row = []
        for j in range(NT):
            th = j / NT * TAU
            rim = Vector((math.cos(th) * A * (1 + 0.12 * math.cos(th)), math.sin(th) * B, 0.004))
            p = apex.lerp(rim, u)
            p.z = H * (1 - u ** 1.7) + 0.004 + 0.012 * math.sin(u * math.pi) * (0.6 + 0.4 * math.cos(th))
            rib_k = max(0.0, math.cos(th * 13 + u * 2.4)) ** 3                  # costillas espirales
            lam = max(0.0, math.sin(u * 34)) ** 6 * u                            # laminillas de crecimiento
            out = Vector((p.x - apex.x, p.y - apex.y, 0)).normalized() if u > 0 else Vector((0, 0, 0))
            p += out * (rib_k * 0.0035 * u + lam * 0.0022) + Vector((0, 0, rib_k * 0.002 * u))
            c = mix(shell, rib, rib_k * 0.8 + lam)
            if noise.noise(p * 70) > 0.25: c = mix(c, alga, 0.7)              # epibiontes
            if i == NU: c = lip
            row.append(mb.vert(p, c))
        rings.append(row)
    for i in range(NU):
        for j in range(NT):
            mb.f.append((rings[i][j], rings[i + 1][j], rings[i + 1][(j + 1) % NT], rings[i][(j + 1) % NT]))
    # labio de la abertura (vuelto hacia adentro) y pie amarillento
    inner = [mb.vert((math.cos(j / NT * TAU) * A * 0.86 * (1 + 0.12 * math.cos(j / NT * TAU)), math.sin(j / NT * TAU) * B * 0.86, 0.006), mantle) for j in range(NT)]
    for j in range(NT): mb.f.append((rings[NU][j], rings[NU][(j + 1) % NT], inner[(j + 1) % NT], inner[j]))
    fc = mb.vert((0.004, 0, 0.0), foot)
    for j in range(NT): mb.f.append((inner[j], inner[(j + 1) % NT], fc))
    ob = mb.build('loco')
    ob.data.materials.append(mat('loco', (1, 1, 1), 0.8))
    return ob


# ------------------------------------------------------------------ lapa (Fissurella)
def lapa():
    mb = MeshBuilder()
    cream = srgb('#cbbfa8'); ray = srgb('#4b3a52'); hole = srgb('#120c0c'); black = srgb('#151515')
    A, B, H = 0.042, 0.029, 0.021
    top = Vector((0.006, 0, H))
    NU, NT = 9, 64
    rings = []
    for i in range(NU + 1):
        u = 0.1 + 0.9 * i / NU                         # empieza en el agujero del ápice
        row = []
        for j in range(NT):
            th = j / NT * TAU
            rim = Vector((math.cos(th) * A, math.sin(th) * B, 0.002))
            p = top.lerp(rim, u)
            p.z = H * (1 - u ** 1.25) + 0.002
            ribk = max(0.0, math.cos(th * 34)) ** 2
            p += Vector((math.cos(th), math.sin(th), 0)) * ribk * 0.0007 * u + Vector((0, 0, ribk * 0.0006 * u))
            r = 1.0 if math.cos(th * 8 + 0.4) > 0.35 else 0.0                   # rayos violáceos
            c = mix(cream, ray, r * 0.85 + (1 - u) * 0.2)
            row.append(mb.vert(p, c))
        rings.append(row)
    for i in range(NU):
        for j in range(NT):
            mb.f.append((rings[i][j], rings[i + 1][j], rings[i + 1][(j + 1) % NT], rings[i][(j + 1) % NT]))
    # agujero (paredes hacia adentro) y manto negro asomando en el borde
    hc = mb.vert(top - Vector((0, 0, 0.004)), hole)
    for j in range(NT): mb.f.append((rings[0][(j + 1) % NT], rings[0][j], hc))
    skirt = [mb.vert((math.cos(j / NT * TAU) * A * 1.04, math.sin(j / NT * TAU) * B * 1.05, 0.0), black) for j in range(NT)]
    for j in range(NT): mb.f.append((rings[NU][j], skirt[j], skirt[(j + 1) % NT], rings[NU][(j + 1) % NT]))
    ob = mb.build('lapa')
    ob.data.materials.append(mat('lapa', (1, 1, 1), 0.7))
    return ob


# ------------------------------------------------------------------ valvas de mitílidos
def valve(mb, origin, fwd, side, up, L, W, sgn, gape, ribs, color, hook=0.0, inflate=0.42):
    NU, NV = 10, 9
    grid = []
    for i in range(NU + 1):
        u = i / NU
        # perfil: umbo agudo, se ensancha hacia atrás (más en el choro zapato)
        w = W * math.sin(math.pi * min(1, u ** 0.7 * 0.97 + 0.03)) * (0.45 + 0.55 * u)
        row = []
        for j in range(NV + 1):
            v = j / NV * 2 - 1
            bulge = inflate * W * (1 - v * v) * math.sin(math.pi * min(1, u ** 0.8 * 0.95 + 0.05))
            rib = (max(0.0, math.cos(v * math.pi * ribs)) ** 2) * 0.05 * W * u if ribs else 0.0
            growth = 0.85 + 0.15 * (0.5 + 0.5 * math.sin(u * 42))
            curl = hook * (1 - u) ** 3                                             # punta curva tipo zapato
            p = origin + fwd * (u * L) + side * (v * w + curl * L * 0.25) + up * (sgn * (bulge + rib + gape * u))
            edge = 1.0 if (abs(v) > 0.88 or u > 0.95) else 0.0
            row.append(mb.vert(p, color(u, v, growth, edge, rib > 0.02 * W * u)))
        grid.append(row)
    for i in range(NU):
        for j in range(NV):
            q = (grid[i][j], grid[i + 1][j], grid[i + 1][j + 1], grid[i][j + 1])
            mb.f.append(q if sgn > 0 else q[::-1])


def byssus_mat(mb, R, col):
    NB = 16
    c0 = mb.vert((0, 0, 0.01), col)
    ring = [mb.vert((math.cos(j / NB * TAU) * R * (0.85 + 0.15 * math.sin(j * 2.3)), math.sin(j / NB * TAU) * R, -0.004), col) for j in range(NB)]
    for j in range(NB): mb.f.append((c0, ring[j], ring[(j + 1) % NB]))


def cholga():
    rnd = random.Random(41)
    mb = MeshBuilder()
    black = srgb('#1c1622'); violet = srgb('#3e2a48'); brown = srgb('#4a3a2a'); nacre = srgb('#8a6c9a')
    def col(u, v, g, edge, ribtop):
        c = mix(brown, black, u * 1.4)
        if ribtop: c = mix(c, violet, 0.6)
        if edge: c = mix(c, nacre, 0.7)
        return tuple(x * g for x in c)
    byssus_mat(mb, 0.13, srgb('#3a3226'))
    for k in range(8):
        a = rnd.random() * TAU; d = math.sqrt(rnd.random()) * 0.07
        origin = Vector((math.cos(a) * d, math.sin(a) * d, 0.006))
        fwd = Vector((math.cos(a) * d * 6 + rnd.uniform(-0.35, 0.35), math.sin(a) * d * 6 + rnd.uniform(-0.35, 0.35), 0.9 + rnd.random() * 0.5)).normalized()
        side = fwd.cross(Vector((0, 0, 1))).normalized()
        side = (Quaternion(fwd, rnd.uniform(0, TAU)) @ side).normalized()
        up = fwd.cross(side).normalized()
        L = 0.09 + rnd.random() * 0.05; W = L * 0.27
        gape = 0.005 if rnd.random() < 0.4 else 0.0015
        for sgn in (1, -1): valve(mb, origin, fwd, side, up, L, W, sgn, gape, ribs=11, color=col)
    ob = mb.build('cholga')
    ob.data.materials.append(mat('cholga', (1, 1, 1), 0.45))
    return ob


def choro():
    rnd = random.Random(43)
    mb = MeshBuilder()
    black = srgb('#0e0e12'); umbo = srgb('#5a4630'); edgec = srgb('#5a3e6a')
    def col(u, v, g, edge, ribtop):
        c = mix(umbo, black, u * 3.0)
        if edge: c = mix(c, edgec, 0.6)
        return tuple(x * (0.9 + 0.1 * g) for x in c)
    for k in range(3):
        a = k / 3 * TAU + rnd.uniform(-0.4, 0.4); d = 0.05 + rnd.random() * 0.04
        origin = Vector((math.cos(a) * d, math.sin(a) * d, -0.02))     # semienterrado
        fwd = Vector((math.cos(a) * 0.5, math.sin(a) * 0.5, 0.85 + rnd.random() * 0.3)).normalized()
        side = fwd.cross(Vector((0, 0, 1))).normalized()
        side = (Quaternion(fwd, rnd.uniform(-0.5, 0.5) + math.pi / 2) @ side).normalized()
        up = fwd.cross(side).normalized()
        L = 0.16 + rnd.random() * 0.05; W = L * 0.36
        for sgn in (1, -1): valve(mb, origin, fwd, side, up, L, W, sgn, 0.003, ribs=0, color=col, hook=0.5, inflate=0.5)
    ob = mb.build('choro')
    ob.data.materials.append(mat('choro', (1, 1, 1), 0.3, 0.1))
    return ob


rocks = [boulder(f'roca_{i}', i + 1) for i in range(4)]
molluscs = [loco(), lapa(), cholga(), choro()]
for o in rocks + molluscs:
    print(o.name, 'tris', sum(len(p.vertices) - 2 for p in o.data.polygons))
export_glb(os.path.join(OUT, 'reef.glb'), rocks + molluscs)

# vistas previas
for i, o in enumerate(rocks): o.location = (i * 2.6 - 3.9, 0, 0)
preview(os.path.join(PREVIEW, 'reef_rocks.png'), target=(0, 0, 0.4), dist=9, elev=25, azim=-90, res=(1400, 500), lens=50, color_type='VERTEX')
for o in rocks: o.hide_render = True
for i, o in enumerate(molluscs):
    o.location = (i * 0.32 - 0.48, 0, 0)
preview(os.path.join(PREVIEW, 'reef_molluscs.png'), target=(0, 0, 0.04), dist=1.25, elev=32, azim=-80, res=(1400, 600), lens=50, color_type='VERTEX')
