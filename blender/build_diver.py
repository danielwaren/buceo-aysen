"""Buzo científico con esqueleto, equipo completo y animaciones 'swim' (patada de rana) e 'idle'.
Ejes en Blender: adelante (cabeza) +Y, espalda +Z, derecha +X. Origen en el centro del torso.
(Exportado a glTF: adelante -Z, espalda +Y, derecha +X, igual que el modelo de Three.js.)
Uso: blender -b --factory-startup --python blender/build_diver.py
"""
import bpy, bmesh, math, sys, os
from mathutils import Vector, Matrix, Quaternion
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from lib import reset, mat, srgb, add_mod, apply_mods, shade_smooth, join, export_glb, preview, OUT, PREVIEW, select_only

reset()
sc = bpy.context.scene
sc.render.fps = 30

M = {
    'suit': mat('suit', srgb('#15171b'), 0.65),
    'panel': mat('panel', srgb('#1f2d45'), 0.55),
    'accent': mat('accent', srgb('#e2601f'), 0.5),
    'rubber': mat('rubber', srgb('#0b0c0d'), 0.8),
    'glove': mat('glove', srgb('#1a2740'), 0.55),
    'wing': mat('wing', srgb('#1c1d1f'), 0.82),
    'plate': mat('plate', srgb('#c8ccd0'), 0.3, 0.95),
    'tank': mat('tank', srgb('#8d969c'), 0.35, 0.75),
    'yellow': mat('nitrox_yellow', srgb('#e6cf2a'), 0.45),
    'green': mat('nitrox_green', srgb('#23843a'), 0.5),
    'hose': mat('hose', srgb('#0d0d0e'), 0.5),
    'octo': mat('octo', srgb('#e9bf12'), 0.45),
    'chrome': mat('chrome', srgb('#d5d9dd'), 0.18, 1.0),
    'glass': mat('glass', srgb('#0b2328'), 0.04, 0.9),
    'screen': mat('screen', srgb('#05121a'), 0.3, 0.0, emission=srgb('#2bb8ff'), emit_strength=1.0),
    'slate': mat('slate', srgb('#eceeed'), 0.7),
    'lens': mat('torch_lens', srgb('#fff3d6'), 0.2),
    'fin': mat('fin', srgb('#0e0f10'), 0.55),
    'rail': mat('fin_rail', srgb('#2b2f33'), 0.5),
    'web': mat('webbing', srgb('#101010'), 0.9),
}

# ------------------------------------------------------------------ esqueleto del traje (Skin)
HEAD_DIR = Vector((0, 0.75, 0.66)).normalized()   # cabeza levantada para mirar al frente
NECK = Vector((0, 0.36, 0.035))
HEAD_C = NECK + HEAD_DIR * 0.15
J = {
    'pelvis': Vector((0, -0.32, 0)), 'belly': Vector((0, -0.12, 0.0)), 'chest': Vector((0, 0.08, 0.0)),
    'upchest': Vector((0, 0.25, 0.0)), 'neck': NECK, 'headbase': NECK + HEAD_DIR * 0.07,
}
for s, side in ((1, 'R'), (-1, 'L')):
    J[f'clav.{side}'] = Vector((s * 0.09, 0.27, 0.025))
    J[f'shoulder.{side}'] = Vector((s * 0.2, 0.27, 0.02))
    J[f'elbow.{side}'] = Vector((s * 0.47, 0.27, 0.02))
    J[f'wrist.{side}'] = Vector((s * 0.72, 0.27, 0.02))
    J[f'handtip.{side}'] = Vector((s * 0.84, 0.27, 0.02))
    J[f'hip.{side}'] = Vector((s * 0.1, -0.37, -0.01))
    J[f'knee.{side}'] = Vector((s * 0.11, -0.79, -0.01))
    J[f'ankle.{side}'] = Vector((s * 0.11, -1.17, -0.01))
    J[f'toe.{side}'] = Vector((s * 0.11, -1.32, -0.035))
R = {'pelvis': (.15, .115), 'belly': (.15, .115), 'chest': (.18, .13), 'upchest': (.165, .12), 'neck': (.06, .06), 'headbase': (.07, .07)}
for side in 'RL':
    R.update({f'clav.{side}': (.075, .075), f'shoulder.{side}': (.075, .075), f'elbow.{side}': (.055, .055),
              f'wrist.{side}': (.04, .036), f'handtip.{side}': (.046, .022), f'hip.{side}': (.095, .095),
              f'knee.{side}': (.066, .066), f'ankle.{side}': (.044, .044), f'toe.{side}': (.048, .03)})
EDGES = [('pelvis', 'belly'), ('belly', 'chest'), ('chest', 'upchest'), ('upchest', 'neck'), ('neck', 'headbase')]
for side in 'RL':
    EDGES += [('upchest', f'clav.{side}'), (f'clav.{side}', f'shoulder.{side}'), (f'shoulder.{side}', f'elbow.{side}'),
              (f'elbow.{side}', f'wrist.{side}'), (f'wrist.{side}', f'handtip.{side}'), ('pelvis', f'hip.{side}'),
              (f'hip.{side}', f'knee.{side}'), (f'knee.{side}', f'ankle.{side}'), (f'ankle.{side}', f'toe.{side}')]
names = list(J.keys())
me = bpy.data.meshes.new('drysuit')
me.from_pydata([tuple(J[n]) for n in names], [(names.index(a), names.index(b)) for a, b in EDGES], [])
suit = bpy.data.objects.new('drysuit', me)
sc.collection.objects.link(suit)
add_mod(suit, 'SKIN', branch_smoothing=0.6, use_smooth_shade=True)
for i, n in enumerate(names):
    me.skin_vertices[0].data[i].radius = R[n]
me.skin_vertices[0].data[names.index('chest')].use_root = True
add_mod(suit, 'SUBSURF', levels=2, render_levels=2)
apply_mods(suit)
shade_smooth(suit)

# materiales por zona del traje
for m in ('suit', 'panel', 'accent', 'rubber', 'glove'): suit.data.materials.append(M[m])
def seg_dist(p, a, b):
    ab = b - a; t = max(0, min(1, (p - a).dot(ab) / ab.length_squared)); return (a + ab * t - p).length, t
for poly in suit.data.polygons:
    c = poly.center
    idx = 0
    for side in 'RL':
        if (c - J[f'knee.{side}']).length < 0.1: idx = 1                      # rodilleras
        d, t = seg_dist(c, J[f'shoulder.{side}'], J[f'elbow.{side}'])
        if d < 0.09 and 0.25 < t < 0.42: idx = 2                               # banda naranja en el brazo
        d, t = seg_dist(c, J[f'ankle.{side}'], J[f'toe.{side}'])
        if d < 0.09 or (c - J[f'ankle.{side}']).length < 0.07: idx = 3        # botas
        d, t = seg_dist(c, J[f'wrist.{side}'], J[f'handtip.{side}'])
        if (d < 0.08 and t > 0.0) or (c - J[f'wrist.{side}']).length < 0.035: idx = 4  # guantes secos
    if c.z < -0.02 and -0.05 < c.y < 0.22 and abs(c.x) < 0.17: idx = max(idx, 1)  # panel de pecho
    poly.material_index = idx

# ------------------------------------------------------------------ armadura
arm_data = bpy.data.armatures.new('rig')
rig = bpy.data.objects.new('diver', arm_data)
sc.collection.objects.link(rig)
select_only(rig)
bpy.ops.object.mode_set(mode='EDIT')
eb = arm_data.edit_bones
BONES = [  # nombre, cabeza, cola, padre, conectado
    ('pelvis', J['pelvis'], J['belly'], None, False),
    ('spine', J['belly'], J['chest'], 'pelvis', True),
    ('chest', J['chest'], J['upchest'] + Vector((0, 0.06, 0)), 'spine', True),
    ('neck', NECK, NECK + HEAD_DIR * 0.08, 'chest', False),
    ('head', NECK + HEAD_DIR * 0.08, NECK + HEAD_DIR * 0.3, 'neck', True),
]
for s, side in ((1, 'R'), (-1, 'L')):
    BONES += [
        (f'shoulder.{side}', J[f'clav.{side}'] - Vector((s * 0.04, 0, 0)), J[f'shoulder.{side}'], 'chest', False),
        (f'upperarm.{side}', J[f'shoulder.{side}'], J[f'elbow.{side}'], f'shoulder.{side}', True),
        (f'forearm.{side}', J[f'elbow.{side}'], J[f'wrist.{side}'], f'upperarm.{side}', True),
        (f'hand.{side}', J[f'wrist.{side}'], J[f'handtip.{side}'], f'forearm.{side}', True),
        (f'thigh.{side}', J[f'hip.{side}'], J[f'knee.{side}'], 'pelvis', False),
        (f'shin.{side}', J[f'knee.{side}'], J[f'ankle.{side}'], f'thigh.{side}', True),
        (f'foot.{side}', J[f'ankle.{side}'], J[f'toe.{side}'] + Vector((0, -0.05, 0)), f'shin.{side}', True),
    ]
for n, h, t, par, con in BONES:
    b = eb.new(n); b.head, b.tail = h, t
    b.align_roll(Vector((0, 0, 1)) if abs((t - h).normalized().z) < 0.9 else Vector((0, 1, 0)))
    if par: b.parent = eb[par]; b.use_connect = con
bpy.ops.object.mode_set(mode='OBJECT')

# pesos por distancia a los segmentos de hueso (robusto para un traje holgado)
DEFORM = [b[0] for b in BONES]
segs = {n: (arm_data.bones[n].head_local.copy(), arm_data.bones[n].tail_local.copy()) for n in DEFORM}
groups = {n: suit.vertex_groups.new(name=n) for n in DEFORM}
for v in suit.data.vertices:
    ds = sorted(((seg_dist(v.co, *segs[n])[0], n) for n in DEFORM))
    near = [(d, n) for d, n in ds[:3] if d < ds[0][0] * 1.5 + 0.015]
    ws = [(1 / (d + 0.01) ** 4, n) for d, n in near]
    tot = sum(w for w, _ in ws)
    for w, n in ws: groups[n].add([v.index], w / tot, 'REPLACE')
suit.parent = rig
add_mod(suit, 'ARMATURE', object=rig)

# ------------------------------------------------------------------ utilidades de equipo
def attach(ob, bone):
    bpy.context.view_layer.update()
    mw = ob.matrix_world.copy()
    ob.parent = rig; ob.parent_type = 'BONE'; ob.parent_bone = bone
    ob.matrix_world = mw
    return ob

def finish(ob, material, bevel=None, subsurf=0, smooth=True):
    if bevel: add_mod(ob, 'BEVEL', width=bevel[0], segments=bevel[1], limit_method='ANGLE')
    if subsurf: add_mod(ob, 'SUBSURF', levels=subsurf, render_levels=subsurf)
    if ob.modifiers: apply_mods(ob)
    if smooth: shade_smooth(ob)
    ob.data.materials.clear(); ob.data.materials.append(material)
    return ob

def box(name, size, loc, material, rot=(0, 0, 0), bevel=(0.01, 2), subsurf=0):
    bpy.ops.mesh.primitive_cube_add(size=1, location=loc, rotation=rot)
    ob = bpy.context.active_object; ob.name = name; ob.scale = size
    select_only(ob); bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    return finish(ob, material, bevel, subsurf)

def cyl(name, r, depth, loc, material, axis='Y', verts=24, rot=None, bevel=None, r2=None):
    rr = {'X': (0, math.pi / 2, 0), 'Y': (math.pi / 2, 0, 0), 'Z': (0, 0, 0)}[axis] if rot is None else rot
    if r2 is None:
        bpy.ops.mesh.primitive_cylinder_add(vertices=verts, radius=r, depth=depth, location=loc, rotation=rr)
    else:
        bpy.ops.mesh.primitive_cone_add(vertices=verts, radius1=r, radius2=r2, depth=depth, location=loc, rotation=rr)
    ob = bpy.context.active_object; ob.name = name
    return finish(ob, material, bevel)

def torus(name, R_, r, loc, material, rot=(0, 0, 0), scale=(1, 1, 1)):
    bpy.ops.mesh.primitive_torus_add(major_radius=R_, minor_radius=r, major_segments=28, minor_segments=8, location=loc, rotation=rot)
    ob = bpy.context.active_object; ob.name = name; ob.scale = scale
    select_only(ob); bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    return finish(ob, material)

def catmull(pts, n=10):
    pts = [Vector(p) for p in pts]
    out = []
    for i in range(len(pts) - 1):
        p0 = pts[max(i - 1, 0)]; p1 = pts[i]; p2 = pts[i + 1]; p3 = pts[min(i + 2, len(pts) - 1)]
        for k in range(n):
            t = k / n; t2, t3 = t * t, t * t * t
            out.append(0.5 * ((2 * p1) + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 + (-p0 + 3 * p1 - 3 * p2 + p3) * t3))
    out.append(pts[-1])
    return out

def hose(name, pts, r, material, sides=8, flat=1.0):
    path = catmull(pts)
    bm = bmesh.new()
    rings = []
    for i, p in enumerate(path):
        d = (path[min(i + 1, len(path) - 1)] - path[max(i - 1, 0)]).normalized()
        a = d.cross(Vector((0, 0, 1)))
        if a.length < 0.1: a = d.cross(Vector((1, 0, 0)))
        a.normalize(); b = d.cross(a).normalized()
        rings.append([bm.verts.new(p + (a * math.cos(k / sides * 6.283) * flat + b * math.sin(k / sides * 6.283)) * r) for k in range(sides)])
    for i in range(len(rings) - 1):
        for k in range(sides):
            bm.faces.new((rings[i][k], rings[i][(k + 1) % sides], rings[i + 1][(k + 1) % sides], rings[i + 1][k]))
    me = bpy.data.meshes.new(name); bm.to_mesh(me); bm.free()
    ob = bpy.data.objects.new(name, me); sc.collection.objects.link(ob)
    return finish(ob, material)

def empty(name, loc, bone):
    e = bpy.data.objects.new(name, None); e.location = loc; sc.collection.objects.link(e)
    return attach(e, bone)

gear = []
def G(ob, bone): gear.append(attach(ob, bone)); return ob

# ------------------------------------------------------------------ cabeza: capucha, máscara, regulador
FACE = Vector((0, 0.66, -0.75)).normalized()        # hacia dónde mira la cara (adelante-abajo)
UPH = HEAD_DIR
bpy.ops.mesh.primitive_uv_sphere_add(segments=24, ring_count=16, radius=0.115, location=HEAD_C)
hood = bpy.context.active_object; hood.name = 'hood'
hood.scale = (1.0, 1.08, 1.0)
hood.rotation_euler = UPH.to_track_quat('Y', 'Z').to_euler()
select_only(hood); bpy.ops.object.transform_apply(location=False, rotation=True, scale=True)
G(finish(hood, M['rubber']), 'head')
q_face = FACE.to_track_quat('-Z', 'Y')   # objeto cuya -Z local mira como la cara
def face_obj(ob, offset_face, offset_up):
    ob.rotation_euler = q_face.to_euler()
    ob.location = HEAD_C + FACE * offset_face + UPH * offset_up
mask_skirt = box('mask_skirt', (0.19, 0.085, 0.06), (0, 0, 0), M['rubber'], bevel=(0.02, 3)); face_obj(mask_skirt, 0.095, 0.025); G(mask_skirt, 'head')
mask_frame = box('mask_frame', (0.18, 0.07, 0.02), (0, 0, 0), M['hose'], bevel=(0.008, 2)); face_obj(mask_frame, 0.125, 0.027); G(mask_frame, 'head')
lens = box('mask_lens', (0.165, 0.056, 0.006), (0, 0, 0), M['glass'], bevel=(0.004, 2)); face_obj(lens, 0.133, 0.027); G(lens, 'head')
strap = torus('mask_strap', 0.118, 0.009, HEAD_C + UPH * 0.02, M['rubber'], scale=(1, 1, 1.0))
strap.rotation_euler = FACE.to_track_quat('Z', 'Y').to_euler(); G(strap, 'head')
reg = cyl('reg_second_stage', 0.043, 0.05, (0, 0, 0), M['hose'], rot=(0, 0, 0), bevel=(0.008, 2))
reg.rotation_euler = FACE.to_track_quat('Z', 'Y').to_euler(); reg.location = HEAD_C + FACE * 0.13 - UPH * 0.06; G(reg, 'head')
purge = cyl('reg_purge', 0.031, 0.012, (0, 0, 0), M['rail'], bevel=(0.004, 2))
purge.rotation_euler = reg.rotation_euler; purge.location = HEAD_C + FACE * 0.158 - UPH * 0.06; G(purge, 'head')
tee = box('reg_exhaust', (0.11, 0.022, 0.03), (0, 0, 0), M['hose'], bevel=(0.008, 2)); face_obj(tee, 0.13, -0.105); G(tee, 'head')
empty('exhaust', HEAD_C + FACE * 0.13 - UPH * 0.12, 'head')

# ------------------------------------------------------------------ placa, ala, arnés, lastre
G(box('backplate', (0.27, 0.46, 0.014), (0, 0.04, 0.145), M['plate'], bevel=(0.006, 2)), 'chest')
G(box('wing', (0.5, 0.6, 0.08), (0, 0.03, 0.19), M['wing'], bevel=(0.035, 3), subsurf=1), 'chest')
G(box('wing_trim', (0.505, 0.03, 0.084), (0, 0.33, 0.19), M['accent'], bevel=(0.01, 2)), 'chest')
for s in (1, -1):
    G(hose(f'strap_{s}', [(s * 0.1, 0.18, 0.16), (s * 0.15, 0.31, 0.11), (s * 0.17, 0.32, -0.04), (s * 0.12, 0.22, -0.135), (s * 0.1, 0.0, -0.14), (s * 0.1, -0.2, -0.125)], 0.016, M['web'], sides=6, flat=1.8), 'chest')
    G(torus(f'dring_{s}', 0.024, 0.005, (s * 0.135, 0.17, -0.145), M['chrome'], rot=(0.3, 0, 0)), 'chest')
    G(box(f'weight_pocket_{s}', (0.09, 0.16, 0.08), (s * 0.165, -0.25, -0.05), M['web'], bevel=(0.025, 3)), 'pelvis')
belt = [(math.cos(a) * 0.165, -0.22, math.sin(a) * 0.125) for a in [i / 24 * 6.283 for i in range(25)]]
G(hose('waist_strap', belt, 0.012, M['web'], sides=6, flat=2.2), 'pelvis')
G(box('buckle', (0.075, 0.05, 0.02), (0, -0.22, -0.13), M['chrome'], bevel=(0.006, 2)), 'pelvis')

# ------------------------------------------------------------------ botella 12 L acero, banda nitrox, grifería
TY0, TY1, TZ = -0.27, 0.32, 0.325
tank = cyl('tank', 0.092, TY1 - TY0, (0, (TY0 + TY1) / 2, TZ), M['tank'], verts=32, bevel=(0.055, 6)); G(tank, 'chest')
G(cyl('nitrox_band', 0.0935, 0.1, (0, 0.21, TZ), M['yellow'], verts=32), 'chest')
G(cyl('nitrox_stripe', 0.094, 0.025, (0, 0.21, TZ), M['green'], verts=32), 'chest')
for y in (-0.12, 0.08):
    G(torus(f'cam_band_{y}', 0.095, 0.012, (0, y, TZ), M['web'], rot=(math.pi / 2, 0, 0)), 'chest')
G(cyl('valve_neck', 0.026, 0.06, (0, TY1 + 0.02, TZ), M['chrome']), 'chest')
G(box('valve_body', (0.07, 0.05, 0.05), (0, TY1 + 0.06, TZ), M['chrome'], bevel=(0.01, 2)), 'chest')
G(torus('valve_knob', 0.028, 0.009, (0, TY1 + 0.06, TZ + 0.05), M['rubber']), 'chest')
G(cyl('first_stage', 0.034, 0.075, (0.06, TY1 + 0.06, TZ), M['chrome'], axis='X', bevel=(0.008, 2)), 'chest')
FS = Vector((0.1, TY1 + 0.06, TZ))
REG = reg.location
G(hose('hose_primary', [FS, (0.17, TY1 + 0.08, 0.26), (0.2, 0.4, 0.12), (0.12, REG.y - 0.02, REG.z - 0.02), REG + Vector((0.04, 0, 0))], 0.011, M['hose']), 'chest')
G(hose('hose_octopus', [FS + Vector((0, -0.01, 0.01)), (0.2, 0.3, 0.2), (0.22, 0.2, 0.0), (0.15, 0.12, -0.13), (0.09, 0.08, -0.16)], 0.0105, M['octo']), 'chest')
G(cyl('octopus', 0.037, 0.045, (0.06, 0.07, -0.165), M['octo'], axis='X', bevel=(0.008, 2)), 'chest')
G(hose('hose_inflator', [(-0.03, TY1 + 0.06, TZ), (-0.16, TY1 + 0.04, 0.25), (-0.2, 0.32, 0.08), (-0.2, 0.26, -0.06), (-0.16, 0.18, -0.13)], 0.012, M['hose']), 'chest')
G(box('inflator', (0.05, 0.09, 0.04), (-0.155, 0.14, -0.14), M['rail'], bevel=(0.01, 2)), 'chest')
G(hose('hose_spg', [(-0.03, TY1 + 0.07, TZ - 0.02), (-0.18, 0.2, 0.22), (-0.22, -0.05, 0.1), (-0.2, -0.24, -0.04), (-0.16, -0.3, -0.1)], 0.01, M['hose']), 'chest')
spg = cyl('spg', 0.036, 0.03, (-0.15, -0.32, -0.12), M['hose'], axis='Z', bevel=(0.006, 2)); G(spg, 'pelvis')
G(cyl('spg_face', 0.03, 0.004, (-0.15, -0.32, -0.137), M['slate'], axis='Z'), 'pelvis')
G(cyl('suit_inflate', 0.032, 0.02, (0, 0.2, -0.14), M['rubber'], axis='Z', bevel=(0.005, 2)), 'chest')
G(cyl('suit_dump', 0.03, 0.02, (-0.3, 0.27, 0.07), M['rail'], axis='Z', bevel=(0.005, 2)), 'upperarm.L')

# ------------------------------------------------------------------ manos: computador, linterna, pizarra
W_L, W_R = J['wrist.L'], J['wrist.R']
G(box('computer', (0.075, 0.065, 0.026), W_L + Vector((0.06, 0, 0.05)), M['hose'], bevel=(0.01, 2)), 'forearm.L')
G(box('computer_screen', (0.058, 0.048, 0.003), W_L + Vector((0.06, 0, 0.064)), M['screen'], bevel=None), 'forearm.L')
G(cyl('torch_body', 0.026, 0.17, W_R + Vector((0.12, 0, -0.05)), M['rail'], axis='X', bevel=(0.006, 2)), 'hand.R')
G(cyl('torch_head', 0.035, 0.04, W_R + Vector((0.22, 0, -0.05)), M['chrome'], axis='X', bevel=(0.006, 2)), 'hand.R')
G(cyl('torch_lens', 0.029, 0.004, W_R + Vector((0.242, 0, -0.05)), M['lens'], axis='X'), 'hand.R')
empty('torch_tip', W_R + Vector((0.25, 0, -0.05)), 'hand.R')
G(box('slate', (0.13, 0.18, 0.008), W_L + Vector((-0.1, 0, -0.045)), M['slate'], bevel=(0.004, 2)), 'hand.L')

# ------------------------------------------------------------------ aletas tipo jet con ventanas
def fin_mesh(side):
    cu = bpy.data.curves.new(f'fin_{side}', 'CURVE'); cu.dimensions = '2D'; cu.fill_mode = 'BOTH'
    cu.extrude = 0.004; cu.bevel_depth = 0.0
    def poly(pts):
        sp = cu.splines.new('POLY'); sp.points.add(len(pts) - 1)
        for i, (x, y) in enumerate(pts): sp.points[i].co = (x, y, 0, 1)
        sp.use_cyclic_u = True
    outline = [(-0.065, 0), (0.065, 0), (0.1, 0.2), (0.135, 0.42), (0.13, 0.56), (0.08, 0.6), (0.03, 0.585), (0, 0.57),
               (-0.03, 0.585), (-0.08, 0.6), (-0.13, 0.56), (-0.135, 0.42), (-0.1, 0.2)]
    poly(outline)
    for x in (-0.055, 0.055):
        poly([(x - 0.022, 0.13), (x + 0.022, 0.13), (x + 0.018, 0.24), (x - 0.018, 0.24)])
    ob = bpy.data.objects.new(f'fin_blade.{side}', cu); sc.collection.objects.link(ob)
    select_only(ob); bpy.ops.object.convert(target='MESH')
    ob = bpy.context.active_object
    return ob
for s, side in ((1, 'R'), (-1, 'L')):
    A, T = J[f'ankle.{side}'], J[f'toe.{side}']
    blade = fin_mesh(side)
    # la hoja nace bajo el pie y se extiende atrás (-Y), plana en XY
    blade.rotation_euler = (0, 0, math.pi)
    blade.location = (A.x, A.y - 0.08, A.z - 0.045)
    select_only(blade); bpy.ops.object.transform_apply(location=False, rotation=True, scale=False)
    G(finish(blade, M['fin'], smooth=False), f'foot.{side}')
    G(box(f'foot_pocket.{side}', (0.12, 0.24, 0.1), (A.x, A.y - 0.1, A.z - 0.01), M['fin'], bevel=(0.03, 3)), f'foot.{side}')
    for rx in (-0.125, 0.125):
        G(box(f'fin_rail.{side}{rx}', (0.012, 0.42, 0.024), (A.x + rx * 0.95, A.y - 0.42, A.z - 0.04), M['rail'], rot=(0, 0, -rx * 0.12)), f'foot.{side}')
    G(torus(f'spring_strap.{side}', 0.055, 0.007, (A.x, A.y + 0.02, A.z), M['chrome'], rot=(0, math.pi / 2, 0)), f'foot.{side}')

# ------------------------------------------------------------------ poses y animación
select_only(rig)
bpy.ops.object.mode_set(mode='POSE')
pb = rig.pose.bones
for b in pb: b.rotation_mode = 'QUATERNION'

def aim(name, d):
    """Rota el hueso para que apunte en la dirección d (espacio de la armadura)."""
    p = pb[name]
    bone = p.bone
    if p.parent:
        par = p.parent.matrix
        base = par @ (p.parent.bone.matrix_local.inverted() @ bone.matrix_local)
    else:
        base = bone.matrix_local.copy()
    rot3 = base.to_3x3().normalized()
    cur = rot3 @ Vector((0, 1, 0))
    q = cur.rotation_difference(Vector(d).normalized())
    local = (rot3.inverted() @ q.to_matrix() @ rot3).to_quaternion()
    p.rotation_quaternion = local
    bpy.context.view_layer.update()

ORDER = ['pelvis', 'spine', 'chest', 'neck', 'head'] + [f'{b}.{s}' for s in 'RL' for b in ('shoulder', 'upperarm', 'forearm', 'hand', 'thigh', 'shin', 'foot')]

def pose(dirs):
    for b in pb: b.rotation_quaternion = Quaternion()
    bpy.context.view_layer.update()
    for n in ORDER:
        if n in dirs: aim(n, dirs[n])

def mirror(d):
    """Define direcciones para el lado derecho (s=+1) y genera el izquierdo."""
    out = {}
    for k, v in d.items():
        if k.endswith('.X'):
            out[k[:-2] + '.R'] = Vector(v)
            out[k[:-2] + '.L'] = Vector((-v[0], v[1], v[2]))
        else:
            out[k] = Vector(v)
    return out

ARMS = {'upperarm.X': (0.35, 0.3, -1), 'forearm.X': (-1, 0.75, -0.15), 'hand.X': (-0.5, 1, 0.05)}
LEGS_TRIM = {'thigh.X': (0.2, -1, -0.22), 'shin.X': (0.12, -0.3, 1), 'foot.X': (0.1, -1, 0.22)}           # posición de recorte (rana)
LEGS_GLIDE = {'thigh.X': (0.1, -1, -0.06), 'shin.X': (0.05, -1, 0.06), 'foot.X': (0.02, -1, 0.02)}        # extendidas
LEGS_OPEN = {'thigh.X': (0.45, -1, -0.15), 'shin.X': (0.75, -0.35, 0.55), 'foot.X': (1, -0.55, 0.2)}      # aletas giradas hacia afuera

def key_all(frame):
    for n in ORDER:
        pb[n].keyframe_insert('rotation_quaternion', frame=frame)

def new_action(name):
    rig.animation_data_create()
    act = bpy.data.actions.new(name)
    act.use_fake_user = True
    rig.animation_data.action = act
    return act

# swim: patada de rana (1.4 s)
new_action('swim')
cycle = [(0, LEGS_GLIDE, 0), (10, LEGS_GLIDE, 0.02), (24, LEGS_TRIM, 0.0), (31, LEGS_OPEN, -0.02), (42, LEGS_GLIDE, 0)]
for f, legs, sway in cycle:
    d = mirror({**ARMS, **legs}); d['chest'] = (0, 1, sway); d['head'] = tuple(HEAD_DIR)
    pose(d); key_all(f)

# idle: recorte en rana con leve aleteo de las aletas (3 s)
new_action('idle')
for f, k in [(0, 0), (22, 1), (45, 0), (67, -1), (90, 0)]:
    legs = {'thigh.X': (0.2, -1, -0.22 + 0.03 * k), 'shin.X': (0.12, -0.3, 1), 'foot.X': (0.1 + 0.12 * k, -1, 0.22 - 0.08 * k)}
    arms = {'upperarm.X': (0.35, 0.3 + 0.03 * k, -1), 'forearm.X': (-1, 0.75, -0.15), 'hand.X': (-0.5, 1, 0.05)}
    d = mirror({**arms, **legs}); d['head'] = tuple(HEAD_DIR)
    pose(d); key_all(f)

# poses de entrada (estáticas; el cuerpo se pone vertical desde three.js)
FACE_ARMS = {'upperarm.X': (0.25, -0.15, -1), 'forearm.X': (-0.55, 1, -0.45), 'hand.X': (-0.35, 1, -0.35)}  # una mano en máscara y regulador
# sit: sentado en la borda de espaldas al agua, listo para el volteo
new_action('sit')
for f in (0, 20):
    d = mirror({**FACE_ARMS, 'thigh.X': (0.13, -0.12, -1), 'shin.X': (0.05, -1, -0.12), 'foot.X': (0.05, -0.55, -1)})
    d['head'] = (0, 1, -0.08); d['chest'] = (0, 1, 0.04)
    pose(d); key_all(f)
# stride: paso de gigante desde el muelle (pierna derecha adelante, la izquierda atrás)
new_action('stride')
for f in (0, 20):
    d = mirror(FACE_ARMS)
    d.update({'upperarm.L': Vector((-0.3, -1, -0.2)), 'forearm.L': Vector((-0.1, -0.35, -1)), 'hand.L': Vector((0, -0.2, -1)),
              'thigh.R': Vector((0.1, -0.72, -0.68)), 'shin.R': Vector((0.05, -1, -0.3)), 'foot.R': Vector((0.05, -0.3, -1)),
              'thigh.L': Vector((-0.08, -1, 0.3)), 'shin.L': Vector((-0.05, -1, 0.35)), 'foot.L': Vector((0, -0.6, 1))})
    d['head'] = (0, 1, -0.1)
    pose(d); key_all(f)

bpy.ops.object.mode_set(mode='OBJECT')
sc.frame_start, sc.frame_end = 0, 90

tris = sum(sum(len(p.vertices) - 2 for p in o.data.polygons) for o in [suit] + gear if o.type == 'MESH')
print('diver tris', tris, 'gear objs', len(gear))

export_objs = [rig, suit] + gear + [o for o in sc.objects if o.type == 'EMPTY']
export_glb(os.path.join(OUT, 'diver.glb'), export_objs, animations=True)

# vistas previas en la pose de recorte
rig.animation_data.action = bpy.data.actions['idle']
sc.frame_set(0)
preview(os.path.join(PREVIEW, 'diver_side.png'), target=(0, -0.3, 0.05), dist=3.6, elev=8, azim=0, res=(1100, 700), lens=45)
preview(os.path.join(PREVIEW, 'diver_34.png'), target=(0, -0.2, 0.05), dist=3.2, elev=25, azim=-130, res=(1100, 700), lens=45)
preview(os.path.join(PREVIEW, 'diver_front.png'), target=(0, 0.2, 0.0), dist=2.2, elev=-10, azim=90, res=(1100, 700), lens=45)
rig.animation_data.action = bpy.data.actions['swim']
sc.frame_set(31)
preview(os.path.join(PREVIEW, 'diver_kick.png'), target=(0, -0.4, 0.05), dist=3.6, elev=55, azim=-90, res=(1100, 700), lens=45)
for act, name in (('sit', 'diver_sit.png'), ('stride', 'diver_stride.png')):
    rig.animation_data.action = bpy.data.actions[act]
    sc.frame_set(0)
    preview(os.path.join(PREVIEW, name), target=(0, -0.3, 0.0), dist=3.4, elev=5, azim=0, res=(900, 700), lens=45)
