"""Procedural asset factory for ASTRAL VEIL.

Run headless:  blender -b --factory-startup --python-exit-code 1 -P tools/blender/build_assets.py -- public/models
Outputs hero.glb (rigged + animated) and props.glb (trees, rocks, ruins, crystals, enemy shells).
Blender convention here: character faces -Y, +Z up, +X is the character's left (exporter converts to glTF Y-up / +Z forward).
"""
import math
import os
import random
import sys

import bmesh
import bpy
from mathutils import Matrix, Quaternion, Vector
from mathutils.geometry import intersect_point_line

OUT = sys.argv[sys.argv.index("--") + 1] if "--" in sys.argv else "public/models"
os.makedirs(OUT, exist_ok=True)
FPS = 30


# ---------------------------------------------------------------- helpers
def reset():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.context.scene.render.fps = FPS


_mats = {}


def mat(name, color, emission=None, strength=1.0, rough=0.7):
    if name in _mats:
        return _mats[name]
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    bsdf = m.node_tree.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = (*color, 1)
    bsdf.inputs["Roughness"].default_value = rough
    if emission:
        bsdf.inputs["Emission Color"].default_value = (*emission, 1)
        bsdf.inputs["Emission Strength"].default_value = strength
    _mats[name] = m
    return m


def hexc(h):
    h = h.lstrip("#")
    srgb = [int(h[i : i + 2], 16) / 255 for i in (0, 2, 4)]
    return tuple(c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4 for c in srgb)


def link(obj):
    bpy.context.scene.collection.objects.link(obj)
    return obj


def mesh_obj(name, bm, material=None):
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    if material:
        me.materials.append(material)
    return link(bpy.data.objects.new(name, me))


def select_only(objs):
    bpy.ops.object.select_all(action="DESELECT")
    for o in objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]


def apply_mods(obj):
    select_only([obj])
    for m in list(obj.modifiers):
        bpy.ops.object.modifier_apply(modifier=m.name)


def join(objs, name):
    select_only(objs)
    bpy.ops.object.join()
    o = bpy.context.view_layer.objects.active
    o.name = name
    o.data.name = name
    return o


def smooth(obj, on=True):
    for p in obj.data.polygons:
        p.use_smooth = on


def prim(kind, name, material=None, **kw):
    getattr(bpy.ops.mesh, f"primitive_{kind}_add")(**kw)
    o = bpy.context.view_layer.objects.active
    o.name = name
    if material:
        o.data.materials.append(material)
    return o


def apply_tf(obj):
    select_only([obj])
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)


def vcolor(obj, fn):
    """Per-corner colour from fn(world_co, normal) -> (r,g,b)."""
    me = obj.data
    attr = me.color_attributes.new(name="Col", type="BYTE_COLOR", domain="CORNER")
    for poly in me.polygons:
        for li in poly.loop_indices:
            v = me.vertices[me.loops[li].vertex_index]
            attr.data[li].color = (*fn(v.co, v.normal), 1)
    me.color_attributes.active_color = attr


def export(objs, path, animations=False):
    select_only(objs)
    bpy.ops.export_scene.gltf(
        filepath=path,
        export_format="GLB",
        use_selection=True,
        export_apply=True,
        export_yup=True,
        export_normals=True,
        export_vertex_color="ACTIVE",
        export_animations=animations,
        export_animation_mode="ACTIONS",
        export_force_sampling=True,
        export_skins=animations,
        export_morph=False,
    )
    print("wrote", path, os.path.getsize(path), "bytes")


# ---------------------------------------------------------------- hero
SKEL = {
    # name: (head, tail, parent)
    "hips": ((0, 0, 0.95), (0, 0, 1.1), None),
    "spine": ((0, 0, 1.1), (0, 0, 1.3), "hips"),
    "chest": ((0, 0, 1.3), (0, 0, 1.48), "spine"),
    "neck": ((0, 0, 1.48), (0, 0, 1.58), "chest"),
    "head": ((0, 0, 1.58), (0, 0, 1.86), "neck"),
}
for side, s in (("L", 1), ("R", -1)):
    SKEL[f"upperarm.{side}"] = ((0.17 * s, 0, 1.43), (0.25 * s, 0.02, 1.17), "chest")
    SKEL[f"forearm.{side}"] = ((0.25 * s, 0.02, 1.17), (0.3 * s, 0, 0.94), f"upperarm.{side}")
    SKEL[f"hand.{side}"] = ((0.3 * s, 0, 0.94), (0.32 * s, -0.01, 0.84), f"forearm.{side}")
    SKEL[f"thigh.{side}"] = ((0.095 * s, 0, 0.95), (0.1 * s, -0.015, 0.52), "hips")
    SKEL[f"shin.{side}"] = ((0.1 * s, -0.015, 0.52), (0.1 * s, 0.015, 0.1), f"thigh.{side}")
    SKEL[f"foot.{side}"] = ((0.1 * s, 0.015, 0.1), (0.1 * s, -0.13, 0.03), f"shin.{side}")


def build_body(m_skin, m_shirt, m_coat, m_pants, m_boot):
    pts = {
        "hips": ((0, 0, 0.97), (0.15, 0.11)),
        "spine": ((0, 0, 1.15), (0.125, 0.095)),
        "chest": ((0, 0, 1.33), (0.16, 0.11)),
        "neck": ((0, 0, 1.52), (0.05, 0.05)),
    }
    order = ["hips", "spine", "chest", "neck"]
    verts, radii, edges = [], [], []
    for k in order:
        verts.append(pts[k][0])
        radii.append(pts[k][1])
    edges += [(0, 1), (1, 2), (2, 3)]
    for s in (1, -1):
        b = len(verts)
        verts += [(0.17 * s, 0, 1.43), (0.25 * s, 0.02, 1.17), (0.3 * s, 0, 0.94), (0.32 * s, -0.01, 0.86)]
        radii += [(0.058, 0.058), (0.043, 0.043), (0.034, 0.03), (0.04, 0.022)]
        edges += [(2, b), (b, b + 1), (b + 1, b + 2), (b + 2, b + 3)]
        b = len(verts)
        verts += [(0.09 * s, 0, 0.93), (0.1 * s, -0.015, 0.52), (0.1 * s, 0.015, 0.11), (0.1 * s, -0.13, 0.04)]
        radii += [(0.082, 0.082), (0.058, 0.058), (0.046, 0.046), (0.045, 0.03)]
        edges += [(0, b), (b, b + 1), (b + 1, b + 2), (b + 2, b + 3)]
    me = bpy.data.meshes.new("body")
    me.from_pydata(verts, edges, [])
    o = link(bpy.data.objects.new("body", me))
    o.modifiers.new("skin", "SKIN")
    for i, r in enumerate(radii):
        me.skin_vertices[0].data[i].radius = r
    me.skin_vertices[0].data[0].use_root = True
    sub = o.modifiers.new("sub", "SUBSURF")
    sub.levels = 2
    apply_mods(o)
    for mm in (m_skin, m_shirt, m_coat, m_pants, m_boot):
        o.data.materials.append(mm)
    slot = {"hand": 0, "neck": 0, "chest": 1, "spine": 1, "hips": 2, "upperarm": 2, "forearm": 2, "thigh": 3, "shin": 3, "foot": 4}
    for p in o.data.polygons:
        bone = nearest_bones(p.center, 1)[0][0]
        if bone.startswith("shin") and p.center.z < 0.34:
            p.material_index = 4
        else:
            p.material_index = slot.get(bone.split(".")[0], 1)
    smooth(o)
    return o


def nearest_bones(co, k=2):
    ds = []
    for name, (h, t, _) in SKEL.items():
        h, t = Vector(h), Vector(t)
        p, f = intersect_point_line(co, h, t)
        f = max(0.0, min(1.0, f))
        ds.append((name, (co - (h + (t - h) * f)).length))
    ds.sort(key=lambda x: x[1])
    return ds[:k]


def build_hero():
    reset()
    _mats.clear()
    m_skin = mat("skin", hexc("#f6dccb"), rough=0.6)
    m_shirt = mat("shirt", hexc("#e8ecf2"))
    m_coat = mat("coat", hexc("#1c2b4c"))
    m_pants = mat("pants", hexc("#20232e"))
    m_boot = mat("boot", hexc("#14161d"))
    m_hair = mat("hair", hexc("#e9eef6"), rough=0.4)
    m_hair2 = mat("hair_tip", hexc("#5fd9e8"), emission=hexc("#3fd6ff"), strength=0.6)
    m_gold = mat("gold", hexc("#d9b45f"), rough=0.3)
    m_eye = mat("eye", hexc("#58e6ff"), emission=hexc("#58e6ff"), strength=2.0)
    m_core = mat("core", hexc("#7ff3ff"), emission=hexc("#5ff0ff"), strength=5.0)
    m_blade = mat("blade", hexc("#eaf7ff"), emission=hexc("#5ff0ff"), strength=3.0, rough=0.2)

    parts = [build_body(m_skin, m_shirt, m_coat, m_pants, m_boot)]

    head = prim("uv_sphere", "head", m_skin, segments=24, ring_count=16, radius=1, location=(0, -0.01, 1.68))
    head.scale = (0.105, 0.112, 0.125)
    apply_tf(head)
    smooth(head)
    parts.append(head)

    # hair cap: a slightly larger sphere with the face cut away
    cap = prim("uv_sphere", "hair", m_hair, segments=24, ring_count=16, radius=1, location=(0, 0.0, 1.70))
    cap.scale = (0.118, 0.125, 0.135)
    apply_tf(cap)
    bm = bmesh.new()
    bm.from_mesh(cap.data)
    kill = [v for v in bm.verts if v.co.z < 1.6 or (v.co.y < -0.03 and v.co.z < 1.73)]
    bmesh.ops.delete(bm, geom=kill, context="VERTS")
    bm.to_mesh(cap.data)
    bm.free()
    smooth(cap)
    parts.append(cap)

    # spiky anime locks around the head + longer back locks
    rnd = random.Random(7)
    locks = []
    for i in range(26):
        a = i / 26 * math.tau
        front = math.sin(a) < -0.3  # -Y is front
        length = rnd.uniform(0.12, 0.17) if front else rnd.uniform(0.16, 0.3)
        o = prim("cone", f"lock{i}", m_hair if i % 5 else m_hair2, vertices=5, radius1=0.045, radius2=0.0, depth=length)
        base = Vector((math.cos(a) * 0.1, math.sin(a) * 0.105, 1.74 + rnd.uniform(-0.02, 0.03)))
        down = Vector((math.cos(a) * 0.35, math.sin(a) * (0.15 if front else 0.55), -1)).normalized()
        o.rotation_mode = "QUATERNION"
        o.rotation_quaternion = Vector((0, 0, -1)).rotation_difference(down)
        o.location = base + down * (length * 0.5)
        apply_tf(o)
        locks.append(o)
    for i in range(7):  # crown spikes
        a = i / 7 * math.tau + 0.3
        o = prim("cone", f"crown{i}", m_hair, vertices=5, radius1=0.05, depth=0.16)
        d = Vector((math.cos(a) * 0.8, math.sin(a) * 0.8 + 0.4, 0.5)).normalized()
        o.rotation_mode = "QUATERNION"
        o.rotation_quaternion = Vector((0, 0, 1)).rotation_difference(d)
        o.location = Vector((0, 0.01, 1.73)) + d * 0.12
        apply_tf(o)
        locks.append(o)
    parts += locks

    for s in (1, -1):
        eye = prim("uv_sphere", "eye", m_eye, segments=10, ring_count=6, radius=1, location=(0.04 * s, -0.098, 1.685))
        eye.scale = (0.018, 0.008, 0.026)
        apply_tf(eye)
        parts.append(eye)
        pad = prim("uv_sphere", "pauldron", m_gold if s > 0 else m_coat, segments=12, ring_count=8, radius=1, location=(0.19 * s, 0, 1.44))
        pad.scale = (0.085, 0.09, 0.055)
        apply_tf(pad)
        parts.append(pad)
        cuff = prim("cylinder", "cuff", m_gold, vertices=10, radius=0.045, depth=0.05, location=(0.295 * s, 0.0, 0.97))
        parts.append(cuff)
        boot = prim("cylinder", "boot", m_boot, vertices=12, radius=0.058, depth=0.32, location=(0.1 * s, 0.01, 0.24))
        parts.append(boot)
        trim = prim("torus", "boottrim", m_gold, major_radius=0.06, minor_radius=0.008, location=(0.1 * s, 0.01, 0.4))
        parts.append(trim)

    # long open coat tail
    coat = prim("cone", "coat", m_coat, vertices=20, radius1=0.33, radius2=0.165, depth=0.62, end_fill_type="NOTHING", location=(0, 0.02, 0.78))
    bm = bmesh.new()
    bm.from_mesh(coat.data)
    bmesh.ops.delete(bm, geom=[f for f in bm.faces if f.calc_center_median().y < -0.1 and abs(f.calc_center_median().x) < 0.12], context="FACES")
    bmesh.ops.subdivide_edges(bm, edges=[e for e in bm.edges if abs(e.verts[0].co.z - e.verts[1].co.z) > 0.1], cuts=3)
    bm.to_mesh(coat.data)
    bm.free()
    sol = coat.modifiers.new("thick", "SOLIDIFY")
    sol.thickness = 0.012
    apply_mods(coat)
    smooth(coat)
    parts.append(coat)
    belt = prim("torus", "belt", m_gold, major_radius=0.155, minor_radius=0.014, location=(0, 0.0, 1.04))
    belt.scale = (1, 0.78, 1)
    apply_tf(belt)
    parts.append(belt)
    core = prim("ico_sphere", "core", m_core, subdivisions=1, radius=0.035, location=(0, -0.115, 1.34))
    parts.append(core)
    collar = prim("cone", "collar", m_coat, vertices=16, radius1=0.1, radius2=0.075, depth=0.09, end_fill_type="NOTHING", location=(0, 0.01, 1.52))
    parts.append(collar)

    body = join(parts, "hero_body")

    # armature
    bpy.ops.object.armature_add(enter_editmode=True, location=(0, 0, 0))
    arm = bpy.context.view_layer.objects.active
    arm.name = "hero_rig"
    eb = arm.data.edit_bones
    eb.remove(eb[0])
    for name, (h, t, parent) in SKEL.items():
        b = eb.new(name)
        b.head, b.tail = h, t
        b.roll = 0
        if parent:
            b.parent = eb[parent]
            b.use_connect = Vector(eb[parent].tail) == Vector(h)
    bpy.ops.object.mode_set(mode="OBJECT")

    # distance-based skin weights (robust where bone-heat fails on overlapping parts)
    groups = {n: body.vertex_groups.new(name=n) for n in SKEL}
    head_mats = {m.name for m in (m_hair, m_hair2, m_eye)}
    head_verts = set()
    for p in body.data.polygons:
        if body.data.materials[p.material_index].name in head_mats:
            head_verts.update(p.vertices)
    for v in body.data.vertices:
        if v.index in head_verts or v.co.z > 1.6:
            groups["head"].add([v.index], 1.0, "REPLACE")
            continue
        near = nearest_bones(v.co, 2)
        w = [1 / max(d, 0.004) ** 4 for _, d in near]
        tot = sum(w)
        for (n, _), wi in zip(near, w):
            groups[n].add([v.index], wi / tot, "REPLACE")
    body.parent = arm
    mod = body.modifiers.new("rig", "ARMATURE")
    mod.object = arm

    # sword: parented to the right hand bone
    blade = prim("cube", "blade", m_blade, size=1)
    blade.scale = (0.012, 0.95, 0.045)
    blade.location = (0, -0.55, 0)
    apply_tf(blade)
    bm = bmesh.new()
    bm.from_mesh(blade.data)
    for v in bm.verts:  # taper to a point
        if v.co.y < -0.9:
            v.co.z *= 0.1
    bm.to_mesh(blade.data)
    bm.free()
    guard = prim("cube", "guard", m_gold, size=1)
    guard.scale = (0.03, 0.04, 0.2)
    grip = prim("cylinder", "grip", m_boot, vertices=8, radius=0.018, depth=0.18, rotation=(math.pi / 2, 0, 0), location=(0, 0.08, 0))
    gem = prim("ico_sphere", "gem", m_core, subdivisions=1, radius=0.03, location=(0, 0, 0))
    for o in (guard, grip, gem):
        apply_tf(o)
    sword = join([blade, guard, grip, gem], "sword")
    hand = SKEL["hand.R"]
    sword.parent = arm
    sword.parent_type = "BONE"
    sword.parent_bone = "hand.R"
    # place in armature space at the hand tail, then express relative to bone tail
    bone = arm.data.bones["hand.R"]
    world = Matrix.Translation(Vector(hand[1])) @ Matrix.Rotation(math.radians(-25), 4, "X")
    sword.matrix_world = world
    bpy.context.view_layer.update()

    build_actions(arm)
    export([body, arm, sword], os.path.join(OUT, "hero.glb"), animations=True)


def build_actions(arm):
    pb = arm.pose.bones
    rest = {b.name: b.matrix_local.to_3x3() for b in arm.data.bones}
    for p in pb:
        p.rotation_mode = "QUATERNION"

    def q_world(name, spec):
        q = Quaternion()
        for axis, deg in spec:
            q = Quaternion(Vector({"x": (1, 0, 0), "y": (0, 1, 0), "z": (0, 0, 1)}[axis]), math.radians(deg)) @ q
        B = rest[name]
        return (B.inverted() @ q.to_matrix() @ B).to_quaternion()

    def mirror(spec):
        # mirror across X: rotations about y,z flip sign
        return [(a, d if a == "x" else -d) for a, d in spec]

    def key(frame, pose, hips_off=(0, 0, 0)):
        for p in pb:
            p.rotation_quaternion = Quaternion()
            p.location = (0, 0, 0)
        for name, spec in pose.items():
            if name.endswith(".*"):
                base = name[:-2]
                pb[f"{base}.L"].rotation_quaternion = q_world(f"{base}.L", spec)
                pb[f"{base}.R"].rotation_quaternion = q_world(f"{base}.R", mirror(spec))
            else:
                pb[name].rotation_quaternion = q_world(name, spec)
        pb["hips"].location = rest["hips"].inverted() @ Vector(hips_off)
        for p in pb:
            p.keyframe_insert("rotation_quaternion", frame=frame)
            p.keyframe_insert("location", frame=frame)

    A_ARMS = {"upperarm.*": [("y", -8)], "forearm.*": [("x", -12)]}  # relaxed arms

    def action(name, frames):
        act = bpy.data.actions.new(name)
        act.use_fake_user = True
        arm.animation_data_create()
        arm.animation_data.action = act
        for f, pose, off in frames:
            key(f, pose, off)
        track = arm.animation_data.nla_tracks.new()
        track.name = name
        track.strips.new(name, 1, act)
        arm.animation_data.action = None

    def merge(*ds):
        out = {}
        for d in ds:
            for k, v in d.items():
                out[k] = out.get(k, []) + v
        return out

    # idle: slow breathing, weight shift
    idle = []
    for i, t in enumerate((0, 0.5, 1)):
        b = math.sin(t * math.pi) * 1.0
        idle.append((1 + i * 30, merge(A_ARMS, {"chest": [("x", -2 + b * 2)], "head": [("x", -b * 1.5), ("z", b * 3)], "upperarm.*": [("x", b * 3)]}), (0, 0, -b * 0.01)))
    action("idle", idle)

    # run cycle: 20 frames
    run = []
    for i in range(5):
        ph = i / 4 * math.tau
        s = math.sin(ph)
        c = math.cos(ph)
        pose = {
            "spine": [("x", 10), ("z", s * 6)],
            "chest": [("x", 4), ("z", -s * 10)],
            "head": [("x", -10)],
            "thigh.L": [("x", -s * 42 - 8)],
            "thigh.R": [("x", s * 42 - 8)],
            "shin.L": [("x", 25 + max(0, c) * 55)],
            "shin.R": [("x", 25 + max(0, -c) * 55)],
            "upperarm.L": [("x", s * 38), ("y", -10)],
            "upperarm.R": [("x", -s * 38), ("y", 10)],
            "forearm.*": [("x", -65)],
        }
        run.append((1 + i * 5, pose, (0, 0, -0.03 + abs(c) * 0.05)))
    action("run", run)

    tuck = {"thigh.*": [("x", -55)], "shin.*": [("x", 85)], "upperarm.*": [("y", -40), ("x", -20)], "forearm.*": [("x", -40)], "spine": [("x", 8)]}
    action("jump", [(1, tuck, (0, 0, 0)), (10, tuck, (0, 0, 0))])

    dash = {"spine": [("x", 28)], "chest": [("x", 10)], "head": [("x", -25)], "thigh.L": [("x", -30)], "thigh.R": [("x", 35)], "shin.*": [("x", 40)], "upperarm.*": [("x", 55), ("y", -20)], "forearm.*": [("x", -20)]}
    action("dash", [(1, dash, (0, 0, -0.08)), (10, dash, (0, 0, -0.08))])

    stance = {"thigh.L": [("x", -22)], "thigh.R": [("x", 18)], "shin.*": [("x", 28)], "spine": [("x", 10)]}
    # attack 1: horizontal slash right -> left
    action("attack1", [
        (1, merge(stance, {"chest": [("z", -35)], "upperarm.R": [("y", 75), ("z", -40)], "forearm.R": [("x", -30)], "upperarm.L": [("y", -30)]}), (0, 0, -0.05)),
        (5, merge(stance, {"chest": [("z", 35)], "upperarm.R": [("y", 80), ("z", 70)], "forearm.R": [("x", -5)], "upperarm.L": [("y", -40)]}), (0, 0, -0.07)),
        (14, merge(stance, {"chest": [("z", 20)], "upperarm.R": [("y", 50), ("z", 40)], "forearm.R": [("x", -20)], "upperarm.L": [("y", -25)]}), (0, 0, -0.05)),
    ])
    # attack 2: backhand left -> right, rising
    action("attack2", [
        (1, merge(stance, {"chest": [("z", 40)], "upperarm.R": [("y", 30), ("z", 80)], "forearm.R": [("x", -70)]}), (0, 0, -0.06)),
        (5, merge(stance, {"chest": [("z", -40)], "upperarm.R": [("y", 100), ("z", -50)], "forearm.R": [("x", -10)]}), (0, 0, -0.03)),
        (14, merge(stance, {"chest": [("z", -20)], "upperarm.R": [("y", 70), ("z", -30)], "forearm.R": [("x", -20)]}), (0, 0, -0.04)),
    ])
    # attack 3: overhead finisher
    action("attack3", [
        (1, merge(stance, {"spine": [("x", -12)], "upperarm.*": [("x", -165)], "forearm.*": [("x", -20)]}), (0, 0, 0.04)),
        (6, merge(stance, {"spine": [("x", 32)], "chest": [("x", 10)], "upperarm.*": [("x", -40)], "forearm.*": [("x", -5)]}), (0, 0, -0.18)),
        (18, merge(stance, {"spine": [("x", 25)], "upperarm.*": [("x", -30)], "forearm.*": [("x", -15)]}), (0, 0, -0.14)),
    ])
    # skill: wide spin
    spin = []
    for i in range(5):
        spin.append((1 + i * 5, {"hips": [("z", -i * 90)], "upperarm.*": [("y", -85)], "forearm.*": [("x", -5)], "thigh.*": [("x", -15)], "shin.*": [("x", 25)]}, (0, 0, -0.08)))
    action("skill", spin)
    action("hit", [
        (1, merge(A_ARMS, {"spine": [("x", -18)], "head": [("x", 15)], "upperarm.*": [("x", 25)]}), (0, 0.05, -0.03)),
        (10, A_ARMS, (0, 0, 0)),
    ])


# ---------------------------------------------------------------- props
def skin_tree(name, rnd, m_bark):
    verts = [(0, 0, 0)]
    radii = [(0.32, 0.32)]
    edges = []
    tips = []
    lean = Vector((rnd.uniform(-0.3, 0.3), rnd.uniform(-0.3, 0.3), 0))
    prev = 0
    h = rnd.uniform(4.2, 5.4)
    for i in range(1, 6):
        t = i / 5
        verts.append(tuple(Vector((0, 0, t * h)) + lean * t * t))
        radii.append((0.3 * (1 - t * 0.6),) * 2)
        edges.append((prev, len(verts) - 1))
        prev = len(verts) - 1
    tips.append(Vector(verts[-1]))
    for b in range(rnd.randint(3, 5)):
        a = rnd.uniform(0, math.tau)
        base_i = rnd.randint(2, 4)
        base = Vector(verts[base_i])
        L = rnd.uniform(1.6, 2.6)
        mid = base + Vector((math.cos(a) * L * 0.5, math.sin(a) * L * 0.5, L * 0.45))
        tip = base + Vector((math.cos(a) * L, math.sin(a) * L, L * 0.75))
        i0 = len(verts)
        verts += [tuple(mid), tuple(tip)]
        radii += [(0.12, 0.12), (0.06, 0.06)]
        edges += [(base_i, i0), (i0, i0 + 1)]
        tips.append(tip)
    me = bpy.data.meshes.new(name)
    me.from_pydata(verts, edges, [])
    o = link(bpy.data.objects.new(name, me))
    o.modifiers.new("skin", "SKIN")
    for i, r in enumerate(radii):
        me.skin_vertices[0].data[i].radius = r
    me.skin_vertices[0].data[0].use_root = True
    o.modifiers.new("sub", "SUBSURF").levels = 1
    apply_mods(o)
    o.data.materials.append(m_bark)
    smooth(o)
    return o, tips


def foliage(name, centers, m_leaf, rnd, tex_offset):
    blobs = []
    for i, c in enumerate(centers):
        r = rnd.uniform(1.3, 1.9)
        o = prim("ico_sphere", f"{name}_b{i}", m_leaf, subdivisions=3, radius=r, location=c + Vector((0, 0, 0.4)))
        o.scale = (1, 1, rnd.uniform(0.7, 0.85))
        apply_tf(o)
        blobs.append(o)
    o = join(blobs, name + "_leaf")
    tex = bpy.data.textures.new(name + "_n", "CLOUDS")
    tex.noise_scale = 0.55
    d = o.modifiers.new("disp", "DISPLACE")
    d.texture = tex
    d.strength = 0.55
    d.texture_coords = "GLOBAL"
    o.location += tex_offset
    apply_mods(o)
    o.location -= tex_offset
    apply_tf(o)
    # spherical normals around the canopy centroid give the soft one-mass anime foliage look
    cen = sum((v.co for v in o.data.vertices), Vector()) / len(o.data.vertices)
    cen.z -= 0.6
    normals = []
    for loop in o.data.loops:
        v = o.data.vertices[loop.vertex_index].co
        normals.append(((v - cen).normalized() * 0.8 + loop.normal * 0.2).normalized())
    o.data.normals_split_custom_set(normals)
    smooth(o)
    zs = [v.co.z for v in o.data.vertices]
    lo, hi = min(zs), max(zs)
    vcolor(o, lambda co, n: [0.45 + 0.55 * ((co.z - lo) / (hi - lo + 1e-6)) ** 0.8] * 3)
    return o


def pine(name, rnd, m_bark, m_leaf):
    trunk = prim("cone", name + "_trunk", m_bark, vertices=8, radius1=0.3, radius2=0.08, depth=6.5, location=(0, 0, 3.25))
    tiers = []
    h = 1.6
    for i in range(4):
        r = 2.3 - i * 0.5
        o = prim("cone", f"{name}_t{i}", m_leaf, vertices=9, radius1=r, radius2=0, depth=2.6 - i * 0.3, location=(0, 0, h + 1.2))
        bm = bmesh.new()
        bm.from_mesh(o.data)
        for v in bm.verts:  # jagged hem
            if v.co.z < -0.5:
                v.co.z -= rnd.uniform(0, 0.45)
        bm.to_mesh(o.data)
        bm.free()
        tiers.append(o)
        h += 1.25
    leaf = join(tiers, name + "_leaf")
    apply_tf(leaf)
    vcolor(leaf, lambda co, n: [0.5 + 0.5 * min(1, co.z / 7)] * 3)
    vcolor(trunk, lambda co, n: [1, 1, 1])
    o = join([trunk, leaf], name)
    return o


def rock(name, rnd, m_rock, stretch=(1, 1, 0.75)):
    o = prim("ico_sphere", name, m_rock, subdivisions=4, radius=1)
    o.scale = stretch
    apply_tf(o)
    tex = bpy.data.textures.new(name + "_n", "VORONOI")
    tex.noise_scale = 0.7
    d = o.modifiers.new("disp", "DISPLACE")
    d.texture = tex
    d.strength = 0.45
    d.texture_coords = "GLOBAL"
    dec = o.modifiers.new("dec", "DECIMATE")
    dec.ratio = 0.06
    o.location = (rnd.uniform(-50, 50), rnd.uniform(-50, 50), 0)
    apply_mods(o)
    o.location = (0, 0, 0)
    bm = bmesh.new()
    bm.from_mesh(o.data)
    zmin = min(v.co.z for v in bm.verts)
    for v in bm.verts:
        v.co.z -= zmin + 0.25 * stretch[2]  # sink slightly into the ground
    bm.to_mesh(o.data)
    bm.free()
    smooth(o, False)
    vcolor(o, lambda co, n: [1, 1, 1])
    return o


def crystal_cluster(name, rnd, m):
    shards = []
    for i in range(7):
        h = rnd.uniform(0.8, 2.2) if i else 2.8
        r = rnd.uniform(0.12, 0.22) if i else 0.3
        col = prim("cylinder", f"{name}_s{i}", m, vertices=6, radius=r, depth=h, location=(0, 0, h / 2))
        tip = prim("cone", f"{name}_p{i}", m, vertices=6, radius1=r, depth=r * 2.2, location=(0, 0, h + r * 1.1))
        s = join([col, tip], f"{name}_shard{i}")
        if i:
            a = rnd.uniform(0, math.tau)
            s.rotation_euler = (math.cos(a) * rnd.uniform(0.3, 0.7), math.sin(a) * rnd.uniform(0.3, 0.7), rnd.uniform(0, 3))
        apply_tf(s)
        shards.append(s)
    o = join(shards, name)
    smooth(o, False)
    vcolor(o, lambda co, n: [0.5 + 0.5 * min(1, co.z / 3)] * 3)
    return o


def ruins(m_stone, m_gold, m_glow):
    out = []
    # pillar
    shaft = prim("cylinder", "p_shaft", m_stone, vertices=16, radius=0.55, depth=6, location=(0, 0, 3.4))
    base = prim("cube", "p_base", m_stone, size=1, location=(0, 0, 0.2))
    base.scale = (1.5, 1.5, 0.5)
    cap = prim("cube", "p_cap", m_stone, size=1, location=(0, 0, 6.55))
    cap.scale = (1.45, 1.45, 0.4)
    ring = prim("torus", "p_ring", m_gold, major_radius=0.58, minor_radius=0.06, location=(0, 0, 5.6))
    glyph = prim("cylinder", "p_glyph", m_glow, vertices=16, radius=0.565, depth=0.12, location=(0, 0, 2.4))
    for o in (base, cap):
        apply_tf(o)
        bv = o.modifiers.new("bev", "BEVEL")
        bv.width = 0.06
        bv.segments = 2
        apply_mods(o)
    pillar = join([shaft, base, cap, ring, glyph], "ruin_pillar")
    vcolor(pillar, lambda co, n: [0.6 + 0.4 * min(1, co.z / 6)] * 3)
    out.append(pillar)

    # broken pillar: bisect at an angle
    shaft = prim("cylinder", "b_shaft", m_stone, vertices=16, radius=0.55, depth=6, location=(0, 0, 3.4))
    base = prim("cube", "b_base", m_stone, size=1, location=(0, 0, 0.2))
    base.scale = (1.5, 1.5, 0.5)
    apply_tf(base)
    broken = join([shaft, base], "ruin_broken")
    bm = bmesh.new()
    bm.from_mesh(broken.data)
    res = bmesh.ops.bisect_plane(bm, geom=bm.verts[:] + bm.edges[:] + bm.faces[:], plane_co=(0, 0, 3.2), plane_no=Vector((0.35, 0.2, 1)).normalized(), clear_outer=True)
    edges = [e for e in res["geom_cut"] if isinstance(e, bmesh.types.BMEdge)]
    bmesh.ops.holes_fill(bm, edges=edges)
    for v in bm.verts:
        if v.co.z > 2.4:
            v.co.x += math.sin(v.co.y * 13) * 0.05
    bm.to_mesh(broken.data)
    bm.free()
    vcolor(broken, lambda co, n: [0.6 + 0.4 * min(1, co.z / 6)] * 3)
    out.append(broken)

    # arch: two posts + square-section half torus
    posts = []
    for s in (1, -1):
        p = prim("cube", "a_post", m_stone, size=1, location=(2.6 * s, 0, 2.5))
        p.scale = (0.7, 0.9, 5)
        apply_tf(p)
        posts.append(p)
    top = prim("torus", "a_top", m_stone, major_radius=2.6, minor_radius=0.45, major_segments=24, minor_segments=4, location=(0, 0, 5), rotation=(math.pi / 2, 0, 0))
    apply_tf(top)
    bm = bmesh.new()
    bm.from_mesh(top.data)
    bmesh.ops.delete(bm, geom=[v for v in bm.verts if v.co.z < 4.95], context="VERTS")
    bm.to_mesh(top.data)
    bm.free()
    key = prim("cube", "a_key", m_glow, size=1, location=(0, -0.3, 7.6))
    key.scale = (0.35, 0.3, 0.5)
    trim = prim("torus", "a_trim", m_gold, major_radius=2.6, minor_radius=0.05, major_segments=32, location=(0, -0.47, 5), rotation=(math.pi / 2, 0, 0))
    apply_tf(trim)
    bm = bmesh.new()
    bm.from_mesh(trim.data)
    bmesh.ops.delete(bm, geom=[v for v in bm.verts if v.co.z < 4.95], context="VERTS")
    bm.to_mesh(trim.data)
    bm.free()
    arch = join(posts + [top, key, trim], "ruin_arch")
    vcolor(arch, lambda co, n: [0.6 + 0.4 * min(1, co.z / 7)] * 3)
    out.append(arch)

    # shrine platform with concentric gold inlays and a glowing glyph ring
    plat = prim("cylinder", "s_plat", m_stone, vertices=48, radius=9, depth=0.8, location=(0, 0, 0.0))
    bv = plat.modifiers.new("bev", "BEVEL")
    bv.width = 0.15
    bv.segments = 2
    apply_mods(plat)
    step = prim("cylinder", "s_step", m_stone, vertices=48, radius=6.2, depth=0.4, location=(0, 0, 0.55))
    inlay = prim("torus", "s_inlay", m_gold, major_radius=7.6, minor_radius=0.07, major_segments=64, location=(0, 0, 0.41))
    inlay.scale = (1, 1, 0.3)
    glow = prim("torus", "s_glow", m_glow, major_radius=5.2, minor_radius=0.09, major_segments=64, location=(0, 0, 0.76))
    glow.scale = (1, 1, 0.3)
    for o in (inlay, glow):
        apply_tf(o)
    shrine = join([plat, step, inlay, glow], "ruin_shrine")
    vcolor(shrine, lambda co, n: [0.85] * 3)
    out.append(shrine)

    # obelisk beacon (the resonance spire)
    ob = prim("cone", "o_body", m_stone, vertices=4, radius1=0.9, radius2=0.45, depth=9, location=(0, 0, 4.5))
    tipc = prim("cone", "o_tip", m_glow, vertices=4, radius1=0.47, depth=1.3, location=(0, 0, 9.65))
    bands = [prim("cylinder", f"o_band{i}", m_gold, vertices=4, radius=0.86 - i * 0.12, depth=0.14, location=(0, 0, 1.5 + i * 2.2)) for i in range(4)]
    obelisk = join([ob, tipc] + bands, "ruin_obelisk")
    smooth(obelisk, False)
    vcolor(obelisk, lambda co, n: [0.6 + 0.4 * min(1, co.z / 9)] * 3)
    out.append(obelisk)
    return out


def sentinel(m_rock, m_glow, m_gold):
    parts = []
    torso = prim("ico_sphere", "torso", m_rock, subdivisions=1, radius=0.9, location=(0, 0, 1.6))
    torso.scale = (1.15, 0.9, 1.0)
    apply_tf(torso)
    parts.append(torso)
    head = prim("ico_sphere", "headrock", m_rock, subdivisions=1, radius=0.42, location=(0, -0.35, 2.55))
    parts.append(head)
    eye = prim("cube", "visor", m_glow, size=1, location=(0, -0.72, 2.58))
    eye.scale = (0.5, 0.08, 0.1)
    apply_tf(eye)
    parts.append(eye)
    core = prim("ico_sphere", "scoreg", m_glow, subdivisions=1, radius=0.25, location=(0, -0.82, 1.6))
    parts.append(core)
    for s in (1, -1):
        sh = prim("ico_sphere", "shoulder", m_rock, subdivisions=1, radius=0.5, location=(1.15 * s, 0, 2.05))
        fist = prim("ico_sphere", "fist", m_rock, subdivisions=1, radius=0.45, location=(1.35 * s, -0.2, 0.9))
        arm = prim("cylinder", "arm", m_rock, vertices=6, radius=0.22, depth=1.0, location=(1.28 * s, -0.1, 1.45))
        band = prim("torus", "band", m_gold, major_radius=0.3, minor_radius=0.05, location=(1.28 * s, -0.1, 1.55))
        leg = prim("cylinder", "leg", m_rock, vertices=6, radius=0.3, depth=0.9, location=(0.45 * s, 0, 0.45))
        parts += [sh, fist, arm, band, leg]
    o = join(parts, "enemy_sentinel")
    smooth(o, False)
    vcolor(o, lambda co, n: [0.7 + 0.3 * min(1, co.z / 2.5)] * 3)
    return o


def moth(m_wing, m_glow, m_dark):
    parts = []
    body = prim("uv_sphere", "mbody", m_dark, segments=12, ring_count=8, radius=0.32)
    body.scale = (0.7, 1.6, 0.7)
    apply_tf(body)
    parts.append(body)
    eye = prim("ico_sphere", "meye", m_glow, subdivisions=1, radius=0.12, location=(0, -0.48, 0.08))
    parts.append(eye)
    for s in (1, -1):
        w = prim("plane", "wing", m_wing, size=1)
        bm = bmesh.new()
        bm.from_mesh(w.data)
        for v in bm.verts:
            v.co.x = (v.co.x + 0.5) * 1.6 * s
            v.co.y *= 1.1 if v.co.x * s > 0.8 else 0.7
        bm.to_mesh(w.data)
        bm.free()
        w.location = (0.15 * s, 0, 0.05)
        apply_tf(w)
        parts.append(w)
    o = join(parts, "enemy_moth")
    vcolor(o, lambda co, n: [0.6 + 0.4 * min(1, abs(co.x) / 1.6)] * 3)
    return o


def build_props():
    reset()
    _mats.clear()
    m_bark = mat("bark", hexc("#6b4f3f"))
    m_leaf = mat("leaf", hexc("#4f9a5c"))
    m_leaf2 = mat("leaf_warm", hexc("#9fbf4a"))
    m_pine = mat("pine", hexc("#2f6b52"))
    m_rock = mat("rock", hexc("#8a8f98"))
    m_stone = mat("stone", hexc("#d9d2c2"))
    m_gold = mat("gold", hexc("#d9b45f"), rough=0.3)
    m_glow = mat("glow", hexc("#8ff6ff"), emission=hexc("#5ff0ff"), strength=4.0)
    m_crys = mat("crystal", hexc("#8fe8ff"), emission=hexc("#4fd8ff"), strength=1.2, rough=0.1)
    m_ember = mat("ember", hexc("#ffb35c"), emission=hexc("#ff8a3c"), strength=4.0)
    m_wing = mat("wing", hexc("#a48cff"), emission=hexc("#7b5cff"), strength=1.0)
    m_dark = mat("dark", hexc("#1c1a2e"))
    rnd = random.Random(20261207)
    objs = []
    for i, leaf in enumerate((m_leaf, m_leaf, m_leaf2)):
        trunk, tips = skin_tree(f"tree{i}", rnd, m_bark)
        vcolor(trunk, lambda co, n: [1, 1, 1])
        fol = foliage(f"tree{i}", tips, leaf, rnd, Vector((i * 37.0, i * 11.0, 0)))
        objs.append(join([trunk, fol], f"tree_broad_{i}"))
    for i in range(2):
        objs.append(pine(f"tree_pine_{i}", rnd, m_bark, m_pine))
    for i in range(3):
        objs.append(rock(f"rock_{i}", rnd, m_rock))
    objs.append(rock("rock_cliff", rnd, m_rock, stretch=(1.2, 0.9, 2.2)))
    objs.append(crystal_cluster("crystal", rnd, m_crys))
    objs += ruins(m_stone, m_gold, m_glow)
    objs.append(sentinel(m_rock, m_ember, m_gold))
    objs.append(moth(m_wing, m_glow, m_dark))
    x = 0
    for o in objs:  # spread out only so the .blend is readable; three.js resets positions
        o.location = (0, 0, 0)
    export(objs, os.path.join(OUT, "props.glb"))
    print("props:", [o.name for o in objs])


build_props()
build_hero()
