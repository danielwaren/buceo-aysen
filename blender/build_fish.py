"""Peces y mamíferos marinos de Aysén.
Convención (en Blender): cabeza hacia +X, largo del cuerpo 1 (x de -0.5 a 0.5), arriba +Z, costado Y.
Color por vértice 'Col': R = aleta, G = detalle oscuro (opérculo), B = ojo.
Uso: blender -b --factory-startup --python blender/build_fish.py
"""
import bpy, math, sys, os
from mathutils import Vector
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from lib import reset, mat, obj_from_bmesh, add_mod, apply_mods, shade_smooth, set_point_colors, join, export_glb, preview, OUT, PREVIEW, select_only

TAU = math.pi * 2


def smooth_interp(pts, t):
    """Interpolación suave (Catmull-Rom) de una tabla [(t, v)]."""
    if t <= pts[0][0]: return pts[0][1]
    if t >= pts[-1][0]: return pts[-1][1]
    for i in range(len(pts) - 1):
        t0, v0 = pts[i]; t1, v1 = pts[i + 1]
        if t0 <= t <= t1:
            u = (t - t0) / (t1 - t0)
            vm = pts[i - 1][1] if i > 0 else v0
            vp = pts[i + 2][1] if i + 2 < len(pts) else v1
            m0 = (v1 - vm) * 0.5; m1 = (vp - v0) * 0.5
            u2, u3 = u * u, u * u * u
            return (2 * u3 - 3 * u2 + 1) * v0 + (u3 - 2 * u2 + u) * m0 + (-2 * u3 + 3 * u2) * v1 + (u3 - u2) * m1
    return pts[-1][1]


SPECIES = {
    'jurel': dict(H=0.24, W=0.1, keel=0.3, belly=0.95,
        prof=[(0, .06), (.07, .1), (.25, .55), (.5, .95), (.62, 1), (.78, .88), (.9, .62), (.97, .3), (1, .02)],
        fins=[('dorsal', .03, .2, .095, .22), ('dorsal', -.38, -.01, .045, .08), ('anal', -.36, -.07, .042, .1),
              ('caudal_fork', .25, .18), ('pect', .27, .15, 'falcate'), ('pelvic', .16, .05)],
        eye=(.385, .025, .027), op=.27),
    'trucha': dict(H=0.23, W=0.11, keel=0.2, belly=0.95,
        prof=[(0, .09), (.08, .16), (.3, .7), (.55, 1), (.75, .9), (.88, .68), (.96, .38), (1, .05)],
        fins=[('dorsal', -.02, .16, .085, .3), ('adipose', -.34, -.28, .03), ('anal', -.32, -.19, .058, .3),
              ('caudal_trunc', .2, .145), ('pect', .27, .085, 'round'), ('pelvic', -.04, .06)],
        eye=(.4, .03, .022), op=.3),
    'robalo': dict(H=0.25, W=0.12, keel=0.15, belly=0.92,
        prof=[(0, .09), (.08, .15), (.3, .72), (.55, 1), (.72, .95), (.86, .76), (.95, .46), (1, .08)],
        fins=[('dorsal', .05, .2, .055, .3), ('dorsal', -.32, .03, .066, .45), ('anal', -.33, -.04, .05, .3),
              ('caudal_trunc', .18, .13), ('pect', .25, .095, 'round'), ('pelvic', .14, .06)],
        eye=(.39, .04, .022), op=.28),
    'pejerrey': dict(H=0.16, W=0.08, keel=0.15, belly=0.95,
        prof=[(0, .08), (.1, .15), (.35, .75), (.6, 1), (.8, .86), (.93, .5), (1, .05)],
        fins=[('dorsal', .0, .09, .045, .3), ('dorsal', -.29, -.15, .052, .3), ('anal', -.33, -.09, .042, .2),
              ('caudal_fork', .2, .13), ('pect', .27, .065, 'falcate'), ('pelvic', .08, .04)],
        eye=(.41, .02, .028), op=.3),
    'delfin': dict(H=0.22, W=0.2, keel=0.0, belly=1.0,
        prof=[(0, .05), (.1, .12), (.3, .6), (.5, .95), (.6, 1), (.78, .88), (.9, .62), (.97, .32), (1, .05)],
        fins=[('dorsal_round', -.08, .12, .1), ('fluke', .16, .19), ('flipper', .22, .14)],
        eye=(.42, -.005, .012), op=None),
    'lobo': dict(H=0.24, W=0.23, keel=0.0, belly=1.0,
        prof=[(0, .07), (.06, .18), (.25, .72), (.5, 1), (.68, .88), (.8, .56), (.86, .5), (.92, .56), (.97, .38), (1, .06)],
        zoff=[(0, 0), (.8, 0), (.9, .025), (1, .04)],
        fins=[('hind', .2, .1), ('flipper', .3, .3)],
        eye=(.43, .05, .012), op=None),
}


def body_mesh(name, sp, NL=20, NR=12):
    H, W, keel, belly = sp['H'], sp['W'], sp['keel'], sp['belly']
    verts, faces = [], []
    for i in range(NL + 1):
        t = i / NL
        x = t - 0.5
        f = max(0.012, smooth_interp(sp['prof'], t))
        zc = smooth_interp(sp['zoff'], t) if 'zoff' in sp else 0
        for j in range(NR):
            a = j / NR * TAU
            s, c = math.sin(a), math.cos(a)
            z = s * H * 0.5 * f * (belly if s < 0 else 1)
            y = c * W * 0.5 * f * (1 - keel * max(0, s) ** 2) * (1 - 0.12 * max(0, -s) ** 2)
            verts.append((x, y, z + zc))
    for i in range(NL):
        for j in range(NR):
            a = i * NR + j; b = i * NR + (j + 1) % NR
            faces.append((a, b, b + NR, a + NR))
    tail = len(verts); verts.append((-0.5, 0, smooth_interp(sp['zoff'], 0) if 'zoff' in sp else 0))
    for j in range(NR): faces.append((tail, (j + 1) % NR, j))
    nose = len(verts); verts.append((0.5 + 0.004, 0, smooth_interp(sp['zoff'], 1) if 'zoff' in sp else 0))
    last = NL * NR
    for j in range(NR): faces.append((nose, last + j, last + (j + 1) % NR))
    me = bpy.data.meshes.new(name)
    me.from_pydata(verts, [], faces)
    ob = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(ob)
    add_mod(ob, 'SUBSURF', levels=1, render_levels=1)
    apply_mods(ob)
    shade_smooth(ob)
    return ob


def surface_half(sp, x):
    """Media altura y media anchura del cuerpo en x."""
    f = max(0.012, smooth_interp(sp['prof'], x + 0.5))
    return sp['H'] * 0.5 * f, sp['W'] * 0.5 * f


def fin_mesh(name, bases, tips, normal, rays=None, rows=3, pleat=0.003, scallop=0.92):
    """Membrana de aleta entre una línea base y un contorno de puntas.
    bases/tips: listas de Vector con el mismo largo (una columna por radio).
    Columnas impares (membrana) se acortan para dar el borde festoneado."""
    K = len(bases)
    verts, faces = [], []
    n = Vector(normal).normalized()
    for k in range(K):
        b, tp = Vector(bases[k]), Vector(tips[k])
        membrane = (k % 2 == 1) and 0 < k < K - 1
        if membrane: tp = b.lerp(tp, scallop)
        for j in range(rows + 1):
            u = j / rows
            p = b.lerp(tp, u) + n * (pleat * u * (1 if k % 2 == 0 else -1))
            verts.append(tuple(p))
    for k in range(K - 1):
        for j in range(rows):
            a = k * (rows + 1) + j
            faces.append((a, a + 1, a + rows + 2, a + rows + 1))
    me = bpy.data.meshes.new(name)
    me.from_pydata(verts, [], faces)
    ob = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(ob)
    shade_smooth(ob)
    return ob


def lerp(a, b, t): return a + (b - a) * t


def build_fins(name, sp):
    obs = []
    for fin in sp['fins']:
        kind = fin[0]
        if kind in ('dorsal', 'anal'):
            _, x0, x1, h, peak = fin
            sgn = 1 if kind == 'dorsal' else -1
            K = 13 if (x1 - x0) > .2 else 9
            bases, tips = [], []
            for k in range(K):
                u = k / (K - 1)
                x = lerp(x0, x1, u)
                hz, _ = surface_half(sp, x)
                base = Vector((x, 0, sgn * hz * 0.93))
                sh = (u / peak) ** 0.7 if u < peak else (1 - (u - peak) / (1 - peak)) ** 0.9
                sh = 0.12 + 0.88 * max(0, sh)
                if u > 0.97: sh = 0.06
                tips.append(base + Vector((-h * 0.55 * sh - 0.01, 0, sgn * h * sh)))
                bases.append(base)
            obs.append(fin_mesh(f'{name}_{kind}{len(obs)}', bases, tips, (0, 1, 0)))
        elif kind == 'dorsal_round':
            _, x0, x1, h = fin
            K = 11; bases, tips = [], []
            for k in range(K):
                u = k / (K - 1); x = lerp(x0, x1, u)
                hz, _ = surface_half(sp, x)
                base = Vector((x, 0, hz * 0.95))
                sh = math.sin(math.pi * u ** 0.8) ** 0.7
                tips.append(base + Vector((-h * 0.35 * sh, 0, h * sh + 0.004)))
                bases.append(base)
            obs.append(fin_mesh(f'{name}_dorsal', bases, tips, (0, 1, 0), pleat=0.0, scallop=1.0))
        elif kind == 'adipose':
            _, x0, x1, h = fin
            K = 7; bases, tips = [], []
            for k in range(K):
                u = k / (K - 1); x = lerp(x0, x1, u)
                hz, _ = surface_half(sp, x)
                base = Vector((x, 0, hz * 0.92))
                tips.append(base + Vector((-0.012, 0, h * math.sin(math.pi * u) ** 0.6 + 0.002)))
                bases.append(base)
            obs.append(fin_mesh(f'{name}_adipose', bases, tips, (0, 1, 0), pleat=0.0, scallop=1.0))
        elif kind in ('caudal_fork', 'caudal_trunc'):
            _, L, spread = fin
            K = 15; bases, tips = [], []
            hz, _ = surface_half(sp, -0.47)
            for k in range(K):
                v = k / (K - 1) * 2 - 1
                base = Vector((-0.475, 0, v * hz * 0.9))
                if kind == 'caudal_fork':
                    reach = 0.42 + 0.58 * abs(v) ** 1.25
                else:
                    reach = 0.9 + 0.1 * abs(v) ** 2
                tips.append(Vector((-0.475 - L * reach, 0, v * spread)))
                bases.append(base)
            obs.append(fin_mesh(f'{name}_caudal', bases, tips, (0, 1, 0), rows=4, scallop=0.95))
        elif kind == 'fluke':
            _, L, span = fin
            K = 13; bases, tips = [], []
            _, wz = surface_half(sp, -0.47)
            for k in range(K):
                v = k / (K - 1) * 2 - 1
                base = Vector((-0.47, v * max(wz, 0.02) * 0.9, 0))
                reach = 0.35 + 0.65 * abs(v) ** 0.7 - 0.25 * (1 - abs(v)) ** 6
                tips.append(Vector((-0.47 - L * reach - 0.05 * abs(v) ** 3, v * span, 0)))
                bases.append(base)
            obs.append(fin_mesh(f'{name}_fluke', bases, tips, (0, 0, 1), rows=3, pleat=0.0, scallop=1.0))
        elif kind == 'hind':
            _, L, span = fin
            for side in (1, -1):
                K = 7; bases, tips = [], []
                for k in range(K):
                    v = k / (K - 1)
                    base = Vector((-0.46, side * (0.005 + v * 0.03), -0.005))
                    tips.append(Vector((-0.46 - L * (0.75 + 0.25 * math.sin(math.pi * v)), side * (0.02 + v * span), -0.02)))
                    bases.append(base)
                obs.append(fin_mesh(f'{name}_hind{side}', bases, tips, (0, 0, 1), pleat=0.002, scallop=0.95))
        elif kind in ('pect', 'flipper'):
            x, size = fin[1], fin[2]
            style = fin[3] if len(fin) > 3 else 'paddle'
            hz, wz = surface_half(sp, x)
            for side in (1, -1):
                K = 9 if kind == 'pect' else 7; bases, tips = [], []
                for k in range(K):
                    u = k / (K - 1)
                    base = Vector((x - u * size * 0.18, side * wz * 0.92, -hz * (0.25 + u * 0.12)))
                    if kind == 'flipper':
                        reach = size * (0.55 + 0.45 * math.sin(math.pi * (0.25 + u * 0.6)))
                        d = Vector((-0.55, side * 0.55, -0.62)).normalized()
                    elif style == 'falcate':
                        reach = size * (1.0 - 0.75 * u ** 0.9)
                        d = Vector((-0.8, side * 0.5, -0.3)).normalized()
                    else:
                        reach = size * (0.75 + 0.25 * math.sin(math.pi * u)) * (1 - 0.3 * u)
                        d = Vector((-0.8, side * 0.45, -0.4)).normalized()
                    tips.append(base + d * reach)
                    bases.append(base)
                obs.append(fin_mesh(f'{name}_pect{side}', bases, tips, (0, side, 0.3), pleat=0.002 if kind == 'pect' else 0.0, scallop=0.93 if kind == 'pect' else 1.0))
        elif kind == 'pelvic':
            x, size = fin[1], fin[2]
            hz, wz = surface_half(sp, x)
            for side in (1, -1):
                K = 5; bases, tips = [], []
                for k in range(K):
                    u = k / (K - 1)
                    base = Vector((x - u * size * 0.3, side * wz * 0.35, -hz * 0.92))
                    tips.append(base + Vector((-size * (1 - 0.6 * u), side * size * 0.25, -size * 0.45)))
                    bases.append(base)
                obs.append(fin_mesh(f'{name}_pelvic{side}', bases, tips, (0, side, -0.4)))
    return obs


def eyes(name, sp):
    ex, ez, er = sp['eye']
    hz, wz = surface_half(sp, ex)
    obs = []
    for side in (1, -1):
        bpy.ops.mesh.primitive_uv_sphere_add(segments=10, ring_count=6, radius=er, location=(ex, side * wz * 0.82, ez))
        e = bpy.context.active_object
        e.scale = (1, 0.55, 1)
        e.name = f'{name}_eye{side}'
        apply_scale(e)
        shade_smooth(e)
        obs.append(e)
    return obs


def apply_scale(ob):
    select_only(ob)
    bpy.ops.object.transform_apply(location=False, rotation=True, scale=True)


def build(name, sp):
    body = body_mesh(name + '_body', sp)
    fins = build_fins(name, sp)
    ey = eyes(name, sp)
    # color por vértice antes de unir
    op = sp['op']
    def body_col(co, i):
        g = 0.0
        if op is not None:
            hz, wz = surface_half(sp, co.x)
            zn = co.z / max(hz, 1e-4)
            curve = op - 0.05 * zn * zn
            side = abs(co.y) / max(wz, 1e-4)
            g = max(0.0, 1 - abs(co.x - curve) / 0.014) * (1 if abs(zn) < 0.85 and side > 0.25 else 0)
        return (0.0, g, 0.0)
    set_point_colors(body, body_col)
    for f in fins: set_point_colors(f, lambda co, i: (1.0, 0.0, 0.0))
    for e in ey: set_point_colors(e, lambda co, i: (0.0, 0.0, 1.0))
    ob = join([body] + fins + ey, name)
    ob.data.materials.clear()
    ob.data.materials.append(mat('fish_' + name, (0.5, 0.5, 0.5), 0.4))
    return ob


reset()
objs = []
for i, (name, sp) in enumerate(SPECIES.items()):
    ob = build(name, sp)
    objs.append(ob)
    print(name, 'tris', sum(len(p.vertices) - 2 for p in ob.data.polygons))
export_glb(os.path.join(OUT, 'fish.glb'), objs)

# Vista previa: todos en fila
for i, ob in enumerate(objs):
    ob.location = (0, 0, -i * 0.45)
    ob.data.materials[0] = mat('prev_' + ob.name, [(0.25, 0.4, 0.5), (0.35, 0.4, 0.25), (0.4, 0.4, 0.38), (0.5, 0.6, 0.55), (0.3, 0.32, 0.35), (0.35, 0.25, 0.15)][i], 0.4)
preview(os.path.join(PREVIEW, 'fish.png'), target=(0, 0, -1.1), dist=4.2, elev=12, azim=-75, res=(1000, 1100), lens=55)
