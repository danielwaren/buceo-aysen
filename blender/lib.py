"""Utilidades comunes para los scripts de modelado (Blender 5.x, modo -b)."""
import bpy, bmesh, math, os, sys
from mathutils import Vector, Matrix

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, 'models')
PREVIEW = os.path.join(ROOT, 'blender', 'previews')
os.makedirs(OUT, exist_ok=True)
os.makedirs(PREVIEW, exist_ok=True)


def reset():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.context.scene.unit_settings.system = 'METRIC'


def mat(name, color, rough=0.6, metal=0.0, emission=None, emit_strength=0.0, alpha=1.0):
    m = bpy.data.materials.get(name) or bpy.data.materials.new(name)
    m.use_nodes = True
    m.diffuse_color = (*color, 1)
    m.roughness = rough
    m.metallic = metal
    b = m.node_tree.nodes.get('Principled BSDF')
    b.inputs['Base Color'].default_value = (*color, 1)
    b.inputs['Roughness'].default_value = rough
    b.inputs['Metallic'].default_value = metal
    if emission:
        b.inputs['Emission Color'].default_value = (*emission, 1)
        b.inputs['Emission Strength'].default_value = emit_strength
    if alpha < 1:
        b.inputs['Alpha'].default_value = alpha
    return m


def srgb(h):
    """'#rrggbb' -> color lineal."""
    h = h.lstrip('#')
    c = [int(h[i:i + 2], 16) / 255 for i in (0, 2, 4)]
    return tuple(x / 12.92 if x <= 0.04045 else ((x + 0.055) / 1.055) ** 2.4 for x in c)


def obj_from_bmesh(bm, name, material=None):
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    ob = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(ob)
    if material:
        me.materials.append(material)
    return ob


def select_only(*obs):
    bpy.ops.object.select_all(action='DESELECT')
    for o in obs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = obs[0]


def apply_mods(ob):
    select_only(ob)
    for m in list(ob.modifiers):
        bpy.ops.object.modifier_apply(modifier=m.name)


def add_mod(ob, kind, **kw):
    m = ob.modifiers.new(kind.lower(), kind)
    for k, v in kw.items():
        setattr(m, k, v)
    return m


def shade_smooth(ob, angle=None):
    for p in ob.data.polygons:
        p.use_smooth = True
    if angle is not None:
        select_only(ob)
        try:
            bpy.ops.object.shade_auto_smooth(angle=angle)
        except Exception:
            pass


def set_point_colors(ob, fn, name='Col'):
    """fn(co: Vector, index) -> (r, g, b). Escribe un atributo de color por vértice."""
    me = ob.data
    attr = me.color_attributes.get(name) or me.color_attributes.new(name, 'FLOAT_COLOR', 'POINT')
    for i, v in enumerate(me.vertices):
        r, g, b = fn(v.co, i)
        attr.data[i].color = (r, g, b, 1.0)
    me.color_attributes.active_color = attr
    me.color_attributes.render_color_index = me.color_attributes.find(name)


def join(obs, name):
    select_only(*obs)
    bpy.ops.object.join()
    ob = bpy.context.view_layer.objects.active
    ob.name = name
    ob.data.name = name
    return ob


def export_glb(path, objects=None, animations=False):
    if objects is not None:
        select_only(*objects)
    bpy.ops.export_scene.gltf(
        filepath=path, export_format='GLB', use_selection=objects is not None,
        export_apply=True, export_yup=True, export_animations=animations,
        export_animation_mode='ACTIONS', export_skins=True, export_morph=False,
        export_vertex_color='NAME', export_vertex_color_name='Col',
        export_active_vertex_color_when_no_material=True,
        export_image_format='NONE', export_extra_animations=False,
    )
    print('EXPORTED', path, os.path.getsize(path))


def preview(path, target=(0, 0, 0), dist=3.0, elev=20, azim=-60, res=(900, 600), lens=50, color_type='MATERIAL'):
    """Render rápido con Workbench para revisar la forma."""
    sc = bpy.context.scene
    cam_data = bpy.data.cameras.new('PreviewCam')
    cam_data.lens = lens
    cam = bpy.data.objects.new('PreviewCam', cam_data)
    sc.collection.objects.link(cam)
    t = Vector(target)
    e, a = math.radians(elev), math.radians(azim)
    cam.location = t + Vector((math.cos(e) * math.cos(a), math.cos(e) * math.sin(a), math.sin(e))) * dist
    d = t - cam.location
    cam.rotation_euler = d.to_track_quat('-Z', 'Y').to_euler()
    sc.camera = cam
    sc.render.engine = 'BLENDER_WORKBENCH'
    sc.display.shading.light = 'STUDIO'
    sc.display.shading.color_type = color_type
    sc.display.shading.show_cavity = True
    sc.render.resolution_x, sc.render.resolution_y = res
    sc.render.film_transparent = False
    sc.render.filepath = path
    bpy.ops.render.render(write_still=True)
    bpy.data.objects.remove(cam)
    print('PREVIEW', path)


class MeshBuilder:
    """Acumula vértices, caras y color por vértice; crea el objeto al final."""
    def __init__(self):
        self.v, self.f, self.c = [], [], []

    def vert(self, p, col=(1, 1, 1)):
        self.v.append(tuple(p)); self.c.append(tuple(col)); return len(self.v) - 1

    def build(self, name, smooth=True):
        me = bpy.data.meshes.new(name)
        me.from_pydata(self.v, [], self.f)
        attr = me.color_attributes.new('Col', 'FLOAT_COLOR', 'POINT')
        for i, c in enumerate(self.c): attr.data[i].color = (*c, 1.0)
        me.color_attributes.active_color = attr
        ob = bpy.data.objects.new(name, me)
        bpy.context.scene.collection.objects.link(ob)
        if smooth: shade_smooth(ob)
        return ob

    def cone(self, base, tip, r, sides=3, col_base=(1, 1, 1), col_tip=(1, 1, 1)):
        d = (tip - base).normalized()
        a = d.orthogonal().normalized(); b = d.cross(a).normalized()
        ring = [self.vert(base + (a * math.cos(k / sides * 6.283) + b * math.sin(k / sides * 6.283)) * r, col_base) for k in range(sides)]
        t = self.vert(tip, col_tip)
        for k in range(sides): self.f.append((ring[k], ring[(k + 1) % sides], t))

    def tube(self, pts, radius, sides=6, col=lambda t: (1, 1, 1), cap=True):
        rings = []
        n = len(pts)
        for i, p in enumerate(pts):
            d = (pts[min(i + 1, n - 1)] - pts[max(i - 1, 0)]).normalized()
            a = d.cross(Vector((0, 0, 1)))
            if a.length < 0.1: a = d.cross(Vector((1, 0, 0)))
            a.normalize(); b = d.cross(a).normalized()
            t = i / (n - 1)
            r = radius(t) if callable(radius) else radius
            rings.append([self.vert(p + (a * math.cos(k / sides * 6.283) + b * math.sin(k / sides * 6.283)) * r, col(t)) for k in range(sides)])
        for i in range(n - 1):
            for k in range(sides):
                self.f.append((rings[i][k], rings[i][(k + 1) % sides], rings[i + 1][(k + 1) % sides], rings[i + 1][k]))
        if cap:
            e = self.vert(pts[-1] + (pts[-1] - pts[-2]).normalized() * (radius(1) if callable(radius) else radius) * 0.6, col(1))
            for k in range(sides): self.f.append((rings[-1][k], rings[-1][(k + 1) % sides], e))
        return rings
