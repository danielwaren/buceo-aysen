"""Invertebrados de Aysén.
- inverts.glb: erizo (Loxechinus albus), estrella (Cosmasterias lurida), chorito (Mytilus chilensis, colonia),
  coral (Desmophyllum dianthus, grupo de copas). Color por vértice = multiplicador de brillo/tono.
- centolla.glb: Lithodes santolla con esqueleto y acciones 'idle', 'walk', 'threat'.
Ejes en Blender: arriba +Z; la centolla mira hacia +X. Origen = punto de apoyo en el fondo.
Uso: blender -b --factory-startup --python blender/build_inverts.py
"""
import bpy, math, sys, os, random
from mathutils import Vector, Quaternion
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from lib import reset, mat, srgb, MeshBuilder, export_glb, preview, OUT, PREVIEW, select_only, shade_smooth

TAU = math.pi * 2
reset()
sc = bpy.context.scene
sc.render.fps = 30


def fib_dirs(n, zmin=-1.0):
    out = []
    for i in range(n):
        z = 1 - (i + 0.5) / n * 2
        if z < zmin: continue
        r = math.sqrt(max(0, 1 - z * z)); th = i * 2.39996
        out.append(Vector((math.cos(th) * r, math.sin(th) * r, z)))
    return out


# ------------------------------------------------------------------ erizo rojo
def erizo():
    rnd = random.Random(3)
    mb = MeshBuilder()
    R, Hs = 0.055, 0.62          # testa achatada
    NR, NA = 10, 18
    rows = []
    for i in range(NR + 1):
        phi = i / NR * math.pi
        row = []
        for j in range(NA):
            th = j / NA * TAU
            # 5 bandas ambulacrales (simetría pentarradial)
            amb = 0.5 + 0.5 * math.cos(5 * th)
            p = Vector((math.sin(phi) * math.cos(th) * R, math.sin(phi) * math.sin(th) * R, math.cos(phi) * R * Hs))
            if p.z < -R * Hs * 0.6: p.z = -R * Hs * 0.6     # base plana
            row.append(mb.vert(p, (0.55 + 0.15 * amb,) * 3))
        rows.append(row)
    for i in range(NR):
        for j in range(NA):
            mb.f.append((rows[i][j], rows[i][(j + 1) % NA], rows[i + 1][(j + 1) % NA], rows[i + 1][j]))
    for d in fib_dirs(170, zmin=-0.35):
        base = Vector((d.x * R, d.y * R, d.z * R * Hs)) * 0.97
        ln = 0.03 + rnd.random() * 0.022
        out = (d + Vector((0, 0, 0.25))).normalized()
        mb.cone(base, base + out * ln, 0.0032, sides=3, col_base=(0.75, 0.75, 0.75), col_tip=(1.0, 0.92, 1.0))
    ob = mb.build('erizo')
    ob.data.materials.append(mat('erizo', (0.5, 0.5, 0.5), 0.6))
    return ob


# ------------------------------------------------------------------ estrella de mar
def estrella():
    rnd = random.Random(5)
    mb = MeshBuilder()
    NA, NRAD = 60, 7
    Rarm, Rdisc = 0.17, 0.035
    def radius(th):
        k = abs(math.cos(5 * th / 2))
        return Rdisc + (Rarm - Rdisc) * k ** 9 + 0.012 * k ** 2
    top, bot = [], []
    for i in range(NRAD + 1):
        u = i / NRAD
        rt, rb = [], []
        for j in range(NA):
            th = j / NA * TAU
            r = radius(th) * u
            arm = abs(math.cos(5 * th / 2)) ** 6
            hgt = 0.028 * (1 - u ** 1.4) * (0.55 + 0.45 * (1 - arm * u)) + 0.004
            curl = 0.02 * u ** 3 * arm                      # puntas levemente levantadas
            x, y = math.cos(th) * r, math.sin(th) * r
            # filas de espinas blancas a lo largo de los brazos
            spine = 1.0 if (arm > 0.6 and (i + j) % 2 == 0 and 0.2 < u < 0.95) else 0.0
            rt.append(mb.vert((x, y, hgt + curl + spine * 0.004), (0.75 + 0.25 * spine, 0.72 + 0.28 * spine, 0.7 + 0.3 * spine)))
            rb.append(mb.vert((x, y, curl * 0.8), (0.85, 0.78, 0.65)))
        top.append(rt); bot.append(rb)
    for i in range(NRAD):
        for j in range(NA):
            j2 = (j + 1) % NA
            mb.f.append((top[i][j], top[i + 1][j], top[i + 1][j2], top[i][j2]))
            mb.f.append((bot[i][j], bot[i][j2], bot[i + 1][j2], bot[i + 1][j]))
    for j in range(NA):
        j2 = (j + 1) % NA
        mb.f.append((top[NRAD][j], bot[NRAD][j], bot[NRAD][j2], top[NRAD][j2]))
    ob = mb.build('estrella')
    ob.data.materials.append(mat('estrella', (0.8, 0.8, 0.8), 0.75))
    return ob


# ------------------------------------------------------------------ choritos (colonia)
def chorito():
    rnd = random.Random(11)
    mb = MeshBuilder()
    def valve(origin, fwd, side, up, L, W, sgn, gape):
        NU, NV = 7, 5
        grid = []
        for i in range(NU + 1):
            u = i / NU
            w = W * math.sin(math.pi * min(1, u ** 0.75 * 0.97 + 0.03)) * (0.55 + 0.45 * u)
            row = []
            for j in range(NV + 1):
                v = j / NV * 2 - 1
                bulge = 0.42 * W * (1 - v * v) * math.sin(math.pi * min(1, u ** 0.8 * 0.95 + 0.05))
                growth = 0.8 + 0.2 * (0.5 + 0.5 * math.sin(u * 38))            # líneas de crecimiento
                edge = 1.0 if (abs(v) > 0.85 or u > 0.93) else 0.0             # borde nacarado
                p = origin + fwd * (u * L) + side * (v * w) + up * (sgn * (bulge + gape * u))
                row.append(mb.vert(p, (0.55 * growth + 0.35 * edge, 0.55 * growth + 0.3 * edge, 0.6 * growth + 0.25 * edge)))
            grid.append(row)
        for i in range(NU):
            for j in range(NV):
                q = (grid[i][j], grid[i + 1][j], grid[i + 1][j + 1], grid[i][j + 1])
                mb.f.append(q if sgn > 0 else q[::-1])
    for k in range(24):
        a = rnd.random() * TAU; d = math.sqrt(rnd.random()) * 0.085
        origin = Vector((math.cos(a) * d, math.sin(a) * d, 0.005))
        fwd = Vector((math.cos(a) * d * 5 + rnd.uniform(-0.3, 0.3), math.sin(a) * d * 5 + rnd.uniform(-0.3, 0.3), 1.0 + rnd.random() * 0.5)).normalized()
        side = fwd.cross(Vector((0, 0, 1))).normalized()
        side = (Quaternion(fwd, rnd.uniform(0, TAU)) @ side).normalized()
        up = fwd.cross(side).normalized()
        L = 0.05 + rnd.random() * 0.03; W = L * 0.24
        gape = 0.004 if rnd.random() < 0.4 else 0.0015
        valve(origin, fwd, side, up, L, W, 1, gape)
        valve(origin, fwd, side, up, L, W, -1, gape)
    # mat de biso y conchilla en la base
    NB = 14
    c0 = mb.vert((0, 0, 0.012), (0.35, 0.3, 0.25))
    ring = [mb.vert((math.cos(j / NB * TAU) * 0.12, math.sin(j / NB * TAU) * 0.12, -0.004), (0.3, 0.27, 0.22)) for j in range(NB)]
    for j in range(NB): mb.f.append((c0, ring[j], ring[(j + 1) % NB]))
    ob = mb.build('chorito')
    ob.data.materials.append(mat('chorito', (0.3, 0.3, 0.35), 0.35, 0.25))
    return ob


# ------------------------------------------------------------------ coral de copa de agua fría
def coral():
    rnd = random.Random(17)
    mb = MeshBuilder()
    for c in range(6):
        a = rnd.random() * TAU; tilt = 0.15 + rnd.random() * 0.55
        axis = Vector((math.cos(a) * tilt, math.sin(a) * tilt, 1)).normalized()
        base = Vector((math.cos(a) * rnd.random() * 0.08, math.sin(a) * rnd.random() * 0.08, 0))
        L = 0.06 + rnd.random() * 0.05
        ax1 = axis.orthogonal().normalized(); ax2 = axis.cross(ax1).normalized()
        NS, NL = 16, 5
        rings = []
        for i in range(NL + 1):
            u = i / NL
            r = 0.008 + 0.024 * u ** 1.6                       # copa en forma de trompeta
            ring = []
            for j in range(NS):
                th = j / NS * TAU
                sept = 1 + (0.18 * u ** 3 if j % 2 == 0 else 0)  # septos en el borde
                p = base + axis * (u * L) + (ax1 * math.cos(th) + ax2 * math.sin(th)) * r * sept
                ring.append(mb.vert(p, (0.85 + 0.15 * u,) * 3))
            rings.append(ring)
        for i in range(NL):
            for j in range(NS):
                mb.f.append((rings[i][j], rings[i][(j + 1) % NS], rings[i + 1][(j + 1) % NS], rings[i + 1][j]))
        top = base + axis * L
        disc = mb.vert(top - axis * 0.004, (0.9, 0.75, 0.7))
        for j in range(NS): mb.f.append((rings[NL][j], rings[NL][(j + 1) % NS], disc))
        # pólipo extendido: tentáculos translúcidos con punta engrosada
        for t in range(16):
            th = t / 16 * TAU + (0.15 if t % 2 else 0)
            ring_r = 0.02 if t % 2 else 0.026
            root = top + (ax1 * math.cos(th) + ax2 * math.sin(th)) * ring_r
            out = (axis * 0.9 + (ax1 * math.cos(th) + ax2 * math.sin(th)) * 0.75).normalized()
            ln = 0.03 + rnd.random() * 0.015
            pts = [root, root + out * ln * 0.5 + axis * 0.004, root + out * ln]
            mb.tube(pts, lambda q: 0.0028 * (1 - q * 0.5), sides=3, col=lambda q: (1.0, 0.95 - 0.1 * q, 0.92 - 0.15 * q))
    ob = mb.build('coral')
    ob.data.materials.append(mat('coral', (0.95, 0.85, 0.8), 0.5))
    return ob


statics = [erizo(), estrella(), chorito(), coral()]
for o in statics: print(o.name, 'tris', sum(len(p.vertices) - 2 for p in o.data.polygons))
export_glb(os.path.join(OUT, 'inverts.glb'), statics)

# vista previa de los cuatro
for i, o in enumerate(statics):
    o.location = (i * 0.42 - 0.63, 0, 0)
    o.scale = (1.6, 1.6, 1.6) if o.name in ('erizo', 'coral') else (1.2, 1.2, 1.2)
    o.data.materials[0].diffuse_color = [(0.35, 0.3, 0.45, 1), (0.85, 0.35, 0.12, 1), (0.12, 0.13, 0.18, 1), (0.95, 0.85, 0.8, 1)][i]
preview(os.path.join(PREVIEW, 'inverts.png'), target=(0, 0, 0.04), dist=1.6, elev=35, azim=-90, res=(1200, 600), lens=50)
for o in statics: o.hide_render = True

# ================================================================== CENTOLLA
red = srgb('#8a1f2e'); cream = srgb('#d9b99a'); dark = srgb('#3a0d14')
crab_mat = mat('centolla', (1, 1, 1), 0.55)
BODY_Z = 0.25
mb = MeshBuilder()
rnd = random.Random(23)
# caparazón en forma de pera/corazón, cubierto de espinas
NR, NA = 12, 26
rows = []
for i in range(NR + 1):
    phi = i / NR * math.pi
    row = []
    for j in range(NA):
        th = j / NA * TAU
        x = math.sin(phi) * math.cos(th) * 0.11
        y = math.sin(phi) * math.sin(th) * 0.12
        z = math.cos(phi) * 0.06
        y *= 1 - 0.38 * max(0, x / 0.11)                   # más angosto adelante
        z += 0.008 * math.sin(th * 3) * math.sin(phi) ** 2   # regiones gástrica/branquiales
        dorsal = max(0, z / 0.06)
        col = tuple(red[k] * (0.7 + 0.3 * dorsal) + cream[k] * (1 - min(1, dorsal * 3)) * 0.8 for k in range(3))
        row.append(mb.vert((x, y, z + BODY_Z), col))
    rows.append(row)
for i in range(NR):
    for j in range(NA):
        mb.f.append((rows[i][j], rows[i][(j + 1) % NA], rows[i + 1][(j + 1) % NA], rows[i + 1][j]))
# espinas dorsales
for d in fib_dirs(140, zmin=0.05):
    if rnd.random() < 0.35: continue
    p = Vector((d.x * 0.11, d.y * 0.12, d.z * 0.06))
    p.y *= 1 - 0.38 * max(0, p.x / 0.11)
    base = p + Vector((0, 0, BODY_Z))
    out = Vector((d.x / 0.11, d.y / 0.12, d.z / 0.06)).normalized()
    mb.cone(base, base + out * (0.012 + rnd.random() * 0.016), 0.0045, sides=4, col_base=red, col_tip=dark)
# rostro con espinas
rb = Vector((0.105, 0, BODY_Z + 0.014))
mb.cone(rb, rb + Vector((0.05, 0, 0.012)), 0.008, sides=5, col_base=red, col_tip=dark)
for s in (1, -1):
    mb.cone(rb + Vector((0.01, s * 0.006, 0.004)), rb + Vector((0.035, s * 0.02, 0.025)), 0.004, sides=4, col_base=red, col_tip=dark)
    # pedúnculos oculares
    e0 = Vector((0.1, s * 0.02, BODY_Z + 0.01))
    mb.tube([e0, e0 + Vector((0.018, s * 0.008, 0.006))], 0.005, sides=5, col=lambda t: cream)
    mb.cone(e0 + Vector((0.017, s * 0.008, 0.006)), e0 + Vector((0.026, s * 0.011, 0.008)), 0.006, sides=6, col_base=(0.03, 0.03, 0.03), col_tip=(0.02, 0.02, 0.02))
# abdomen plegado bajo el cuerpo
for k in range(5):
    c = Vector((-0.02 - k * 0.012, 0, BODY_Z - 0.04))
    mb.tube([c + Vector((0, -0.045 + k * 0.006, 0)), c + Vector((0, 0.045 - k * 0.006, 0))], 0.008, sides=4, col=lambda t: cream)
body = mb.build('centolla_body')
body.data.materials.append(crab_mat)

# --- esqueleto
arm_data = bpy.data.armatures.new('crab_rig')
rig = bpy.data.objects.new('centolla', arm_data)
sc.collection.objects.link(rig)
select_only(rig)
bpy.ops.object.mode_set(mode='EDIT')
eb = arm_data.edit_bones
root = eb.new('root'); root.head = (0, 0, BODY_Z); root.tail = (0.06, 0, BODY_Z)
SEGS = {}
def chain(prefix, start, dirn, lengths, names):
    prev = root; p = Vector(start)
    for ln, n in zip(lengths, names):
        b = eb.new(f'{prefix}_{n}')
        b.head = p; b.tail = p + dirn * ln
        b.align_roll(Vector((0, 0, 1)))
        b.parent = prev; b.use_connect = prev is not root
        SEGS[b.name] = (b.head.copy(), b.tail.copy())
        prev = b; p = b.tail.copy()
for s, side in ((1, 'L'), (-1, 'R')):
    for l in range(3):
        chain(f'leg{l}.{side}', (0.04 - l * 0.06, s * 0.095, BODY_Z - 0.02), Vector((0, s, 0)), (0.24, 0.26, 0.1), ('merus', 'propodus', 'dactyl'))
    k = 1.3 if side == 'R' else 1.0          # quela derecha más grande
    chain(f'claw.{side}', (0.09, s * 0.05, BODY_Z - 0.02), Vector((0, s, 0)), (0.12 * k, 0.07 * k, 0.1 * k), ('merus', 'carpus', 'chela'))
    ch = eb[f'claw.{side}_chela']
    dac = eb.new(f'claw.{side}_dactyl')
    dac.head = ch.head + (ch.tail - ch.head) * 0.45 + Vector((0, 0, 0.012 * k))
    dac.tail = ch.tail + Vector((0, 0, 0.012 * k))
    dac.align_roll(Vector((0, 0, 1))); dac.parent = ch
    SEGS[dac.name] = (dac.head.copy(), dac.tail.copy())
bpy.ops.object.mode_set(mode='OBJECT')

# --- mallas de cada segmento (rígidas, ancladas a su hueso)
parts = []
def segment(bone, r0, r1, spines=8, flat=0.75, scale=1.0):
    a, b = SEGS[bone]
    m = MeshBuilder()
    d = (b - a)
    pts = [a + d * (i / 6) for i in range(7)]
    def col(t): return tuple(red[k] * (0.85 + 0.15 * t) for k in range(3))
    m.tube(pts, lambda t: (r0 + (r1 - r0) * t) * scale * (1 + 0.15 * math.sin(t * math.pi)), sides=7, col=col)
    # aplanar en Z (los segmentos de los litódidos son algo comprimidos)
    for i, v in enumerate(m.v):
        c = a + (b - a) * max(0, min(1, (Vector(v) - a).dot(b - a) / (b - a).length_squared))
        off = Vector(v) - c
        m.v[i] = tuple(c + Vector((off.x, off.y, off.z * flat)))
    rr = random.Random(hash(bone) & 0xffff)
    up = Vector((0, 0, 1))
    for k in range(spines):
        t = (k + 0.5) / spines
        c = a + d * t
        ang = rr.uniform(-1.2, 1.2)
        side_dir = d.normalized().cross(up).normalized()
        out = (up * math.cos(ang) + side_dir * math.sin(ang)).normalized()
        rad = (r0 + (r1 - r0) * t) * scale
        m.cone(c + out * rad * 0.8, c + out * (rad + 0.012 + rr.random() * 0.01), 0.003, sides=3, col_base=red, col_tip=dark)
    ob = m.build(bone + '_mesh')
    ob.data.materials.append(crab_mat)
    ob['bone'] = bone
    parts.append(ob)
    return ob

def attach_rest(ob, bone):
    bpy.context.view_layer.update()
    mw = ob.matrix_world.copy()
    ob.parent = rig; ob.parent_type = 'BONE'; ob.parent_bone = bone
    ob.matrix_world = mw

for side in 'LR':
    for l in range(3):
        segment(f'leg{l}.{side}_merus', 0.019, 0.016, 9)
        segment(f'leg{l}.{side}_propodus', 0.015, 0.01, 8)
        segment(f'leg{l}.{side}_dactyl', 0.007, 0.002, 2)
    k = 1.3 if side == 'R' else 1.0
    segment(f'claw.{side}_merus', 0.014, 0.014, 6, scale=k)
    segment(f'claw.{side}_carpus', 0.016, 0.018, 5, scale=k)
    segment(f'claw.{side}_chela', 0.024, 0.012, 6, flat=0.6, scale=k)
    segment(f'claw.{side}_dactyl', 0.009, 0.003, 2, scale=k)
# las mallas se crearon en coordenadas de reposo: re-anclarlas conservando la posición mundial
for ob in parts:
    attach_rest(ob, ob['bone'])
attach_rest(body, 'root')

# --- poses
select_only(rig)
bpy.ops.object.mode_set(mode='POSE')
pb = rig.pose.bones
for b in pb: b.rotation_mode = 'QUATERNION'

def aim(name, d):
    p = pb[name]; bone = p.bone
    if p.parent:
        base = p.parent.matrix @ (p.parent.bone.matrix_local.inverted() @ bone.matrix_local)
    else:
        base = bone.matrix_local.copy()
    rot3 = base.to_3x3().normalized()
    cur = rot3 @ Vector((0, 1, 0))
    q = cur.rotation_difference(Vector(d).normalized())
    p.rotation_quaternion = (rot3.inverted() @ q.to_matrix() @ rot3).to_quaternion()
    bpy.context.view_layer.update()

ORDER = [f'leg{l}.{s}_{n}' for s in 'LR' for l in range(3) for n in ('merus', 'propodus', 'dactyl')] + \
        [f'claw.{s}_{n}' for s in 'LR' for n in ('merus', 'carpus', 'chela', 'dactyl')]
FWD = [0.55, 0.05, -0.5]

def leg_dirs(l, s, shift=0.0, lift=0.0):
    f = FWD[l] + shift
    return {f'merus': (f, s, 0.55 + lift), 'propodus': (f * 0.45, s * 0.42, -1 + lift * 0.8), 'dactyl': (f * 0.2, s * 0.12, -1)}

CLAW_REST = {'merus': (1, 0.55, -0.2), 'carpus': (0.5, -0.85, 0.05), 'chela': (1, -0.12, -0.15), 'dactyl': (1, -0.12, -0.1)}
CLAW_UP = {'merus': (0.55, 0.85, 0.9), 'carpus': (0.45, 0.15, 1), 'chela': (1, 0.1, 0.55), 'dactyl': (1, 0.1, 1.25)}

def pose(legs, claws):
    for b in pb: b.rotation_quaternion = Quaternion()
    bpy.context.view_layer.update()
    for s, side in ((1, 'L'), (-1, 'R')):
        for l in range(3):
            shift, lift = legs.get((l, side), (0, 0))
            for n, d in leg_dirs(l, s, shift, lift).items(): aim(f'leg{l}.{side}_{n}', d)
        for n, d in claws.items():
            aim(f'claw.{side}_{n}', (d[0], d[1] * s, d[2]))

def key_all(f):
    for n in ORDER: pb[n].keyframe_insert('rotation_quaternion', frame=f)

def new_action(name):
    rig.animation_data_create()
    a = bpy.data.actions.new(name); a.use_fake_user = True
    rig.animation_data.action = a

new_action('idle')
for f, k in [(0, 0), (30, 1), (60, 0)]:
    claws = {n: (d[0], d[1], d[2] + 0.08 * k) for n, d in CLAW_REST.items()}
    pose({}, claws); key_all(f)

new_action('walk')
A = [(0, 'L'), (1, 'R'), (2, 'L')]; B = [(0, 'R'), (1, 'L'), (2, 'R')]
for f, sa, la, sb, lb in [(0, -0.2, 0, 0.2, 0), (6, 0, 0.3, 0, 0), (12, 0.2, 0, -0.2, 0), (18, 0, 0, 0, 0.3), (24, -0.2, 0, 0.2, 0)]:
    legs = {k: (sa, la) for k in A}; legs.update({k: (sb, lb) for k in B})
    pose(legs, CLAW_REST); key_all(f)

new_action('threat')
for f, k in [(0, 0), (10, 1), (20, 0)]:
    claws = {n: (d[0], d[1], d[2] + (0.2 if n == 'dactyl' else 0.05) * k) for n, d in CLAW_UP.items()}
    pose({}, claws); key_all(f)

bpy.ops.object.mode_set(mode='OBJECT')
tris = sum(sum(len(p.vertices) - 2 for p in o.data.polygons) for o in parts + [body])
print('centolla tris', tris)
export_glb(os.path.join(OUT, 'centolla.glb'), [rig, body] + parts, animations=True)

# vistas previas
crab_mat.diffuse_color = (*red, 1)
rig.animation_data.action = bpy.data.actions['walk']; sc.frame_set(6)
bpy.context.view_layer.update()
zmin = min((o.matrix_world @ v.co).z for o in parts for v in o.data.vertices)
print('centolla zmin (debe ser ~0)', round(zmin, 3))
preview(os.path.join(PREVIEW, 'centolla_walk.png'), target=(0, 0, 0.15), dist=1.6, elev=28, azim=-60, res=(1000, 700), lens=50)
rig.animation_data.action = bpy.data.actions['threat']; sc.frame_set(10)
preview(os.path.join(PREVIEW, 'centolla_threat.png'), target=(0, 0, 0.2), dist=1.3, elev=10, azim=0, res=(1000, 700), lens=50)
