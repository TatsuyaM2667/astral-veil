"""Original playable character "Hizuki" (灯月) — a star-chart navigator — built fully procedurally.

Run headless:
  blender -b --factory-startup --python-exit-code 1 -P tools/blender/build_character.py
Writes public/models/characters/hizuki.glb (rig + all clips from animate_glbs.py) and public/portraits/hizuki.png.
Blender convention: character faces -Y, +Z up, +X is the character's left.
"""
import math
import os
import random
import sys

import bmesh
import bpy
import numpy as np
from mathutils import Matrix, Vector
from mathutils.geometry import intersect_point_line

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import animate_glbs  # noqa: E402

OUT_GLB = "public/models/characters/hizuki.glb"
OUT_PORTRAIT = "public/portraits/hizuki.png"

# ---------------------------------------------------------------- proportions
HZ = 1.555  # head centre
HC = Vector((0, -0.004, HZ))
A, B, C = 0.088, 0.098, 0.108  # head ellipsoid radii (x, y, z)

SKEL = {
    "hips": ((0, 0, 0.90), (0, 0, 1.02), None),
    "spine": ((0, 0, 1.02), (0, 0, 1.16), "hips"),
    "chest": ((0, 0, 1.16), (0, 0, 1.33), "spine"),
    "neck": ((0, 0, 1.33), (0, 0, 1.43), "chest"),
    "head": ((0, 0, 1.43), (0, 0, 1.70), "neck"),
}
for _side, _s in (("L", 1), ("R", -1)):
    SKEL[f"upperarm.{_side}"] = ((0.135 * _s, 0.005, 1.31), (0.20 * _s, 0.02, 1.07), "chest")
    SKEL[f"forearm.{_side}"] = ((0.20 * _s, 0.02, 1.07), (0.235 * _s, 0.0, 0.86), f"upperarm.{_side}")
    SKEL[f"hand.{_side}"] = ((0.235 * _s, 0.0, 0.86), (0.245 * _s, -0.01, 0.76), f"forearm.{_side}")
    SKEL[f"thigh.{_side}"] = ((0.08 * _s, 0, 0.88), (0.09 * _s, -0.01, 0.48), "hips")
    SKEL[f"shin.{_side}"] = ((0.09 * _s, -0.01, 0.48), (0.09 * _s, 0.01, 0.09), f"thigh.{_side}")
    SKEL[f"foot.{_side}"] = ((0.09 * _s, 0.01, 0.09), (0.09 * _s, -0.12, 0.025), f"shin.{_side}")


# ---------------------------------------------------------------- helpers
def srgb(h):
    h = h.lstrip("#")
    return np.array([int(h[i : i + 2], 16) / 255 for i in (0, 2, 4)])


def lin(h):
    return tuple(c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4 for c in srgb(h))


def link(o):
    bpy.context.scene.collection.objects.link(o)
    return o


def select_only(objs):
    bpy.ops.object.select_all(action="DESELECT")
    for o in objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]


def apply_all(o):
    select_only([o])
    for m in list(o.modifiers):
        bpy.ops.object.modifier_apply(modifier=m.name)
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)


def smooth(o):
    for p in o.data.polygons:
        p.use_smooth = True


def make_image(name, rgba):
    h, w = rgba.shape[:2]
    img = bpy.data.images.new(name, w, h, alpha=True)
    img.pixels.foreach_set(np.ascontiguousarray(rgba, dtype=np.float32).ravel())
    img.pack()
    return img


_mats = {}


def mat(name, color="#ffffff", rough=0.6, emission=None, strength=1.0, image=None, emit_image=None):
    if name in _mats:
        return _mats[name]
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    m.use_backface_culling = False
    nt = m.node_tree
    bsdf = nt.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = (*lin(color), 1)
    bsdf.inputs["Roughness"].default_value = rough
    if image:
        t = nt.nodes.new("ShaderNodeTexImage")
        t.image = image
        nt.links.new(t.outputs["Color"], bsdf.inputs["Base Color"])
    if emission or emit_image:
        bsdf.inputs["Emission Color"].default_value = (*lin(emission or "#ffffff"), 1)
        bsdf.inputs["Emission Strength"].default_value = strength
        if emit_image:
            t = nt.nodes.new("ShaderNodeTexImage")
            t.image = emit_image
            nt.links.new(t.outputs["Color"], bsdf.inputs["Emission Color"])
    _mats[name] = m
    return m


def new_mesh(name, verts, faces, material, uvs=None, rule="auto"):
    me = bpy.data.meshes.new(name)
    me.from_pydata([tuple(v) for v in verts], [], faces)
    me.materials.append(material)
    if uvs is not None:
        layer = me.uv_layers.new(name="UVMap")
        for poly in me.polygons:
            for li in poly.loop_indices:
                layer.data[li].uv = uvs[me.loops[li].vertex_index]
    o = link(bpy.data.objects.new(name, me))
    o["rule"] = rule
    smooth(o)
    return o


def prim(kind, name, material, rule="auto", **kw):
    getattr(bpy.ops.mesh, f"primitive_{kind}_add")(**kw)
    o = bpy.context.view_layer.objects.active
    o.name = name
    o.data.materials.append(material)
    o["rule"] = rule
    return o


def loft(name, secs, material, n=48, arc=None, pleat=0.0, pleats=10, rule="auto", solid=0.0):
    """Stack of elliptical rings. secs: (z, rx, ry[, cx, cy]); θ=0 is the front (-Y), growing toward +X.
    Returns (object, rings) so trims can follow the edges."""
    closed = arc is None
    t0, t1 = arc if arc else (0.0, math.tau)
    cols = n if closed else n + 1
    verts, rings, uvs = [], [], []
    for si, sec in enumerate(secs):
        z, rx, ry = sec[:3]
        cx, cy = (sec[3], sec[4]) if len(sec) > 3 else (0.0, 0.0)
        ring = []
        for j in range(cols):
            th = t0 + (t1 - t0) * j / n
            k = 1 + pleat * abs(math.sin(th * pleats)) * (si / max(1, len(secs) - 1))
            v = Vector((cx + rx * k * math.sin(th), cy - ry * k * math.cos(th), z))
            ring.append(v)
            verts.append(v)
            uvs.append((j / n, si / max(1, len(secs) - 1)))
        rings.append(ring)
    faces = []
    for si in range(len(secs) - 1):
        for j in range(n):
            a = si * cols + j
            b = si * cols + (j + 1) % cols
            faces.append((a, b, b + cols, a + cols))
    o = new_mesh(name, verts, faces, material, uvs, rule)
    if solid:
        m = o.modifiers.new("solid", "SOLIDIFY")
        m.thickness = solid
        m.offset = 1
        apply_all(o)
    return o, rings


def sweep(name, pts, radii, material, n=8, normal_fn=None, loop=False, rule="auto", uv=True):
    """Tube along pts; radii[i] = (side, normal) half-widths. normal_fn(p) orients flat cross-sections."""
    m = len(pts)
    verts, uvs = [], []
    prev_n = None
    for i, p in enumerate(pts):
        if loop:
            t = (pts[(i + 1) % m] - pts[i - 1]).normalized()
        else:
            t = (pts[min(i + 1, m - 1)] - pts[max(i - 1, 0)]).normalized()
        if normal_fn:
            nrm = normal_fn(p)
        else:
            nrm = prev_n if prev_n is not None else (Vector((0, 0, 1)) if abs(t.z) < 0.9 else Vector((1, 0, 0)))
        side = t.cross(nrm)
        if side.length < 1e-6:
            side = t.orthogonal()
        side.normalize()
        nrm = side.cross(t).normalized()
        prev_n = nrm
        rs, rn = radii[i]
        for j in range(n):
            ph = j / n * math.tau
            verts.append(p + side * (rs * math.cos(ph)) + nrm * (rn * math.sin(ph)))
            uvs.append((j / n, i / max(1, m - 1)))
    faces = []
    segs = m if loop else m - 1
    for i in range(segs):
        for j in range(n):
            a = i * n + j
            b = i * n + (j + 1) % n
            c = ((i + 1) % m) * n + (j + 1) % n
            d = ((i + 1) % m) * n + j
            faces.append((a, b, c, d))
    return new_mesh(name, verts, faces, material, uvs if uv else None, rule)


def nearest_bones(co, k=2, allowed=None, table=None):
    ds = []
    for name, (h, t, _) in (table or SKEL).items():
        if allowed and name not in allowed:
            continue
        h, t = Vector(h), Vector(t)
        _, f = intersect_point_line(co, h, t)
        f = max(0.0, min(1.0, f))
        ds.append((name, (co - (h + (t - h) * f)).length))
    ds.sort(key=lambda x: x[1])
    return ds[:k]


# ---------------------------------------------------------------- textures
def face_texture():
    W = 2048
    ex_x = A * 1.08
    xs = np.linspace(-ex_x, ex_x, W)
    zs = np.linspace(HZ - C * 1.08, HZ + C * 1.08, W)
    X, Z = np.meshgrid(xs, zs)  # row 0 = bottom, matching Blender pixel order
    px = 2 * ex_x / W
    img = np.ones((W, W, 4))
    img[..., :3] = srgb("#fde9de")

    def aa(d, soft=1.2):
        return np.clip(0.5 - d / (px * soft), 0, 1)

    def paint(mask, color, alpha=1.0):
        a = (np.clip(mask, 0, 1) * alpha)[..., None]
        img[..., :3] = img[..., :3] * (1 - a) + srgb(color) * a

    def ell(cx, cz, rx, rz, x=None, z=None):
        x = X if x is None else x
        z = Z if z is None else z
        return (np.sqrt(((x - cx) / rx) ** 2 + ((z - cz) / rz) ** 2) - 1) * min(rx, rz)

    def blob(cx, cz, rx, rz, power=1.5):
        return np.clip(1 - np.sqrt(((X - cx) / rx) ** 2 + ((Z - cz) / rz) ** 2), 0, 1) ** power

    # soft skin modelling: warm shadow under the fringe and along the jaw, cool-free highlights on cheeks
    paint(np.clip((Z - (HZ + 0.018)) / 0.05, 0, 1), "#efcfc6", 0.55)
    paint(np.clip((np.abs(X) - 0.05) / 0.035, 0, 1) * np.clip((HZ - 0.03 - Z) / 0.04, 0, 1), "#f2d2c8", 0.6)
    for s in (1, -1):
        paint(blob(0.046 * s, HZ - 0.036, 0.019, 0.010), "#ff9aa2", 0.42)
        for k in range(3):  # blush hatching
            hx = 0.040 * s + (k - 1) * 0.0045 * s
            d = np.maximum(np.abs((X - hx) * 0.9 + (Z - (HZ - 0.036)) * 0.45 * s) - 0.00035, np.abs(Z - (HZ - 0.036)) - 0.0035)
            paint(aa(d), "#f07f8f", 0.5)

    ez, ew, eh = HZ - 0.013, 0.0205, 0.025
    for s in (1, -1):
        ex = 0.0345 * s
        u = (X - ex) / ew * s  # +u = outer corner
        w = (Z - ez) / eh
        # gentle, slightly downturned outer corner for a calm look
        top = 0.80 - 0.62 * u**2 + 0.06 * u
        bot = -0.80 + 0.42 * u**2 - 0.06 * u
        d_eye = np.maximum.reduce([(w - top) * eh, (bot - w) * eh, (np.abs(u) - 1.0) * ew])
        eye = aa(d_eye)
        paint(eye, "#fffaf6")
        paint(eye * np.clip((w - (top - 0.55)) / 0.55, 0, 1) ** 1.3, "#c9b6dc", 0.8)

        icx, icz = ex + 0.04 * ew * s, ez - 0.05 * eh
        ix, iz = (X - icx) / ew, (Z - icz) / eh
        r_iris = np.sqrt((ix / 0.64) ** 2 + (iz / 0.92) ** 2)
        iris = aa((r_iris - 1) * 0.64 * ew) * eye
        t = np.clip((iz + 0.92) / 1.84, 0, 1)
        base = srgb("#ffbf6e")[None, None] * (1 - t[..., None]) ** 1.2 + srgb("#3a1648")[None, None] * (1 - (1 - t[..., None]) ** 1.2)
        ang = np.arctan2(iz, ix)
        streak = 0.5 + 0.5 * np.sin(ang * 23) * np.sin(ang * 7 + 1.3)  # radial iris fibres
        col = base * (0.86 + 0.14 * streak[..., None] * np.clip(r_iris, 0, 1)[..., None])
        a = iris[..., None]
        img[..., :3] = img[..., :3] * (1 - a) + col * a
        paint(iris * np.clip((r_iris - 0.72) / 0.28, 0, 1), "#2a0d33", 0.75)  # dark limbal rim
        paint(iris * np.clip(1 - np.abs(r_iris - 0.55) / 0.12, 0, 1) * np.clip(-iz / 0.6, 0, 1), "#ffe3a6", 0.55)  # inner ring
        paint(aa(ell(icx, icz + 0.02 * eh, 0.2 * ew, 0.34 * eh)) * eye, "#22091f", 0.95)  # pupil
        paint(iris * np.clip((iz - 0.15) / 0.7, 0, 1), "#1d0a26", 0.45)  # lid shadow on iris
        # highlights: big soft window, small round catchlight, crescent rim light, tiny star sparkle
        paint(aa(ell(icx - 0.22 * ew * s, icz + 0.33 * eh, 0.2 * ew, 0.22 * eh), 2.5) * eye, "#ffffff")
        paint(aa(ell(icx + 0.24 * ew * s, icz - 0.42 * eh, 0.075 * ew, 0.065 * eh)) * eye, "#ffffff")
        cres = aa(np.abs(r_iris - 0.78) * 0.64 * ew - 0.0004) * np.clip(-iz - 0.35, 0, 1) * eye
        paint(cres, "#fff1c8", 0.8)
        sx, sz = (X - (icx + 0.08 * ew * s)) / ew, (Z - (icz - 0.18 * eh)) / eh
        star = np.clip(1 - (np.abs(sx) * 14 + np.abs(sz) * 4.5), 0, 1) + np.clip(1 - (np.abs(sx) * 4.5 + np.abs(sz) * 14), 0, 1)
        paint(np.clip(star * 2.5, 0, 1) * eye, "#fff6dc", 0.9)

        # upper lash line: thin at the inner corner, full at the outer, with three soft lash points
        th = 0.07 + 0.16 * np.clip((u + 1) / 2, 0, 1) ** 1.4
        d_lash = np.maximum.reduce([(top - 0.05 - w) * eh, (w - (top + th)) * eh, (-1.02 - u) * ew, (u - 1.08) * ew])
        paint(aa(d_lash), "#2a1230")
        for k, (lu, ln) in enumerate(((0.82, 0.32), (0.98, 0.42), (1.1, 0.30))):
            tip_u, tip_w = lu + 0.22, (0.80 - 0.62 * lu**2 + 0.06 * lu) + ln
            base_w = 0.80 - 0.62 * lu**2 + 0.06 * lu + 0.1
            tt = np.clip((u - lu) / max(tip_u - lu, 1e-3), 0, 1)
            cw = base_w + (tip_w - base_w) * tt
            d = np.maximum.reduce([np.abs(w - cw) * eh - 0.0011 * (1 - tt), (lu - u) * ew, (u - tip_u) * ew])
            paint(aa(d), "#2a1230")
        crease = 0.80 - 0.62 * u**2 + 0.06 * u + 0.42
        paint(aa(np.maximum(np.abs(w - crease) * eh - 0.00035, (np.abs(u - 0.15) - 0.8) * ew)), "#c58f95", 0.7)
        d_low = np.maximum.reduce([np.abs(w - bot) * eh - 0.0005, (-0.1 - u) * ew, (u - 0.98) * ew])
        paint(aa(d_low), "#8a4a68", 0.75)
        paint(aa(np.maximum(np.abs(w - bot - 0.0) * eh - 0.0009, np.abs(u - 0.9) * ew - 0.0016)), "#5a2a48", 0.6)
        # brows: thin, high, gentle
        zb = ez + 0.033 + 0.005 * (1 - (u - 0.1) ** 2) - 0.001 * u
        d_brow = np.maximum.reduce([np.abs(Z - zb) - 0.00085 * (1.2 - 0.7 * np.clip((u + 0.8) / 1.9, 0, 1)), (-0.85 - u) * ew, (u - 1.05) * ew])
        paint(aa(d_brow), "#6a3a72", 0.95)

    # nose: a tiny side shadow and tip highlight
    paint(aa(np.maximum(np.abs(X + 0.0025) - 0.0005, np.abs(Z - (HZ - 0.043)) - 0.0022)), "#e2aea6", 0.75)
    paint(blob(0.0005, HZ - 0.040, 0.0018, 0.0015), "#ffffff", 0.35)
    # mouth: small soft line with a hint of lower lip
    mz = HZ - 0.065 + 0.0028 * (X / 0.008) ** 2
    paint(aa(np.maximum(np.abs(Z - mz) - 0.00045, np.abs(X) - 0.0075)), "#8f4553")
    paint(blob(0.0, HZ - 0.0685, 0.0045, 0.0016), "#f0a6a6", 0.55)
    return make_image("hizuki_face", img)


def gradient(name, stops, w=4, h=256):
    v = np.linspace(0, 1, h)
    img = np.ones((h, w, 4))
    keys = [s[0] for s in stops]
    for ch in range(3):
        img[..., ch] = np.interp(v, keys, [srgb(s[1])[ch] for s in stops])[:, None]
    # Blender rows run bottom-up; strands map v=0 at the root, so flip to keep the root at the bottom row.
    return make_image(name, img)


# ---------------------------------------------------------------- body
def build_body(m_skin, m_suit, m_stock, m_boot):
    verts, radii, edges = [], [], []

    def add(p, r, parent=None):
        verts.append(p)
        radii.append(r)
        if parent is not None:
            edges.append((parent, len(verts) - 1))
        return len(verts) - 1

    hips = add((0, 0, 0.90), (0.125, 0.095))
    low = add((0, 0.005, 1.00), (0.102, 0.08), hips)
    waist = add((0, 0.005, 1.07), (0.086, 0.068), low)
    chest = add((0, 0, 1.20), (0.108, 0.082), waist)
    upper = add((0, 0.005, 1.30), (0.10, 0.072), chest)
    neck = add((0, 0.01, 1.40), (0.034, 0.034), upper)
    add((0, 0.01, 1.48), (0.03, 0.03), neck)
    for s in (1, -1):
        sh = add((0.13 * s, 0.005, 1.31), (0.04, 0.04), upper)
        el = add((0.20 * s, 0.02, 1.07), (0.029, 0.029), sh)
        wr = add((0.235 * s, 0.0, 0.86), (0.021, 0.019), el)
        add((0.245 * s, -0.012, 0.76), (0.028, 0.012), wr)
        hp = add((0.08 * s, 0, 0.87), (0.074, 0.074), hips)
        mt = add((0.086 * s, -0.005, 0.68), (0.058, 0.058), hp)
        kn = add((0.09 * s, -0.01, 0.48), (0.041, 0.041), mt)
        cf = add((0.09 * s, 0.006, 0.34), (0.045, 0.045), kn)
        an = add((0.09 * s, 0.01, 0.09), (0.026, 0.026), cf)
        add((0.09 * s, -0.12, 0.03), (0.032, 0.02), an)
    me = bpy.data.meshes.new("body")
    me.from_pydata(verts, edges, [])
    o = link(bpy.data.objects.new("body", me))
    o.modifiers.new("skin", "SKIN")
    for i, r in enumerate(radii):
        me.skin_vertices[0].data[i].radius = r
    me.skin_vertices[0].data[0].use_root = True
    o.modifiers.new("sub", "SUBSURF").levels = 2
    apply_all(o)
    for mm in (m_skin, m_suit, m_stock, m_boot):
        o.data.materials.append(mm)
    slot = {"hand": 0, "neck": 0, "head": 0, "chest": 1, "spine": 1, "hips": 1, "upperarm": 1, "forearm": 1, "thigh": 2, "shin": 2, "foot": 3}
    for p in o.data.polygons:
        p.material_index = slot[nearest_bones(p.center, 1)[0][0].split(".")[0]]
    smooth(o)
    o["rule"] = "auto"
    parts = [o]
    for s in (1, -1):  # bust under the suit
        b = prim("uv_sphere", "bust", m_suit, segments=16, ring_count=10, radius=1, location=(0.046 * s, -0.058, 1.215))
        b.scale = (0.048, 0.04, 0.042)
        apply_all(b)
        smooth(b)
        b["rule"] = "chest"
        parts.append(b)
    return parts


def build_head(m_head):
    o = prim("uv_sphere", "head", m_head, rule="head", segments=40, ring_count=28, radius=1, location=HC)
    o.scale = (A, B, C)
    apply_all(o)
    bm = bmesh.new()
    bm.from_mesh(o.data)
    jaw_top = HZ - 0.02
    for v in bm.verts:
        if v.co.z < jaw_top:
            t = min(1.0, (jaw_top - v.co.z) / (C - 0.02))
            v.co.x *= 1 - 0.5 * t**1.15
            if v.co.y < HC.y:
                v.co.y = HC.y + (v.co.y - HC.y) * (1 - 0.06 * t)
        if v.co.y < HC.y - 0.04 and abs(v.co.x) < 0.075:
            v.co.y = HC.y + (v.co.y - HC.y) * 0.95  # flatter face plane keeps the projected eyes undistorted
        if v.co.y > HC.y:
            v.co.y = HC.y + (v.co.y - HC.y) * 1.06
    bm.to_mesh(o.data)
    bm.free()
    # Front-projected face UVs; the back half samples a plain skin corner.
    layer = o.data.uv_layers.active
    ex_x = A * 1.08
    for poly in o.data.polygons:
        for li in poly.loop_indices:
            co = o.data.vertices[o.data.loops[li].vertex_index].co
            if co.y > HC.y - 0.01:
                layer.data[li].uv = (0.02, 0.02)
            else:
                layer.data[li].uv = (0.5 + co.x / (2 * ex_x), 0.5 + (co.z - HZ) / (2 * C * 1.08))
    smooth(o)
    return o


# ---------------------------------------------------------------- hair
def ell_r(p, m):
    q = p - HC
    return math.sqrt((q.x / (A + m)) ** 2 + (q.y / (B * 1.06 + m)) ** 2 + (q.z / (C + m)) ** 2)


def collide(p, m):
    q = p - HC
    r = ell_r(p, m)
    if r < 1 and p.z > HZ - C * 0.85:
        p = HC + q / r
    flat = Vector((p.x, p.y - 0.01, 0))
    rmin = 0.08 if p.z > 1.36 else (0.17 if p.z > 1.15 else 0.0)
    if 0 < flat.length < rmin:
        flat = flat.normalized() * rmin
        p = Vector((flat.x, flat.y + 0.01, p.z))
    return p


def drape(a, e, length, margin=0.012, gravity=0.35, n=14, flick=0.0, sway=0.0):
    """Lay a strand from the scalp at azimuth a (0 = front, +X = character's left), elevation e, letting it slide over the head."""
    def on_scalp(ee):
        return HC + Vector((math.sin(a) * math.cos(ee) * (A + margin), -math.cos(a) * math.cos(ee) * (B * 1.06 + margin), math.sin(ee) * (C + margin)))

    p0 = on_scalp(e)
    d = (on_scalp(e - 0.15) - p0).normalized()
    pts = [p0]
    step = length / n
    for i in range(n):
        t = (i + 1) / n
        if flick and t > 0.7:
            out = Vector((pts[-1].x, pts[-1].y, 0)).normalized()
            d = (d + out * flick).normalized()
        if sway:
            d = (d + Vector((sway, 0, 0)) * t).normalized()
        p = collide(pts[-1] + d * step, margin + 0.004 * t)
        nd = (p - pts[-1]).normalized()
        d = (nd + Vector((0, 0, -gravity))).normalized()
        pts.append(p)
    return pts


def strand(name, pts, w0, material, rng):
    n = len(pts)
    radii = []
    for i in range(n):
        t = i / (n - 1)
        w = w0 * (1 - t**2.2) ** 0.8 * (1 + 0.2 * math.sin(math.pi * t))
        radii.append((max(w, 0.0004), max(w * 0.42, 0.0004)))

    def outward(p):
        q = p - HC
        if p.z < HZ - C * 0.5:
            q = Vector((p.x, p.y, 0))
        return q.normalized() if q.length > 1e-6 else Vector((0, 0, 1))

    return sweep(name, pts, radii, material, n=6, normal_fn=outward, rule="hair")


def build_hair(m_hair, m_inner, m_brass, m_glow):
    rng = random.Random(11)
    parts = []
    cap = prim("uv_sphere", "hair_cap", m_hair, rule="head", segments=32, ring_count=20, radius=1, location=HC)
    cap.scale = (A + 0.009, B * 1.06 + 0.009, C + 0.009)
    apply_all(cap)
    bm = bmesh.new()
    bm.from_mesh(cap.data)
    kill = [v for v in bm.verts if (v.co.y < HC.y - 0.03 and v.co.z < HZ + 0.045) or v.co.z < HZ - 0.045]
    bmesh.ops.delete(bm, geom=kill, context="VERTS")
    bm.to_mesh(cap.data)
    bm.free()
    for loop_uv in cap.data.uv_layers.active.data:
        loop_uv.uv = (0.5, 0.05)
    smooth(cap)
    parts.append(cap)

    # bangs: asymmetric sweep toward the character's right, one long lock between the eyes
    for i in range(11):
        a = -0.95 + i * 0.19 + rng.uniform(-0.03, 0.03)
        length = 0.085 + 0.025 * math.cos(a * 1.4) + rng.uniform(-0.006, 0.006) + (0.03 if i == 6 else 0)
        pts = drape(a, 1.08 + rng.uniform(-0.03, 0.03), length, margin=0.010, gravity=0.2, sway=-0.05)
        parts.append(strand(f"bang{i}", pts, 0.027 + rng.uniform(0, 0.004), m_hair, rng))
    # face-framing side locks; the left one runs long to the chest and gets a brass cuff
    for s, length in ((1, 0.40), (-1, 0.25)):
        for k in range(3):
            a = s * (1.18 + k * 0.17)
            pts = drape(a, 0.75 - k * 0.05, length - k * 0.05, margin=0.012, gravity=0.55)
            parts.append(strand(f"side{s}{k}", pts, 0.022 - k * 0.003, m_hair, rng))
        if s == 1:
            p = pts[int(len(pts) * 0.72)]
            ring = prim("torus", "lock_cuff", m_brass, rule="hair", major_radius=0.012, minor_radius=0.004, location=p)
            ring.rotation_euler = (0, 0, 0)
            apply_all(ring)
            parts.append(ring)
    # back bob: outer layer in the main colour, inner layer in the amber "inner colour"
    for i in range(18):
        a = 1.55 + (math.tau - 3.1) * i / 17
        asym = 0.04 * math.sin(a)  # left side longer
        pts = drape(a, 0.95 + rng.uniform(-0.06, 0.06), 0.24 + asym + rng.uniform(-0.015, 0.015), margin=0.014, gravity=0.45, flick=0.2)
        parts.append(strand(f"bob{i}", pts, 0.038 + rng.uniform(0, 0.006), m_hair, rng))
    for i in range(13):
        a = 1.7 + (math.tau - 3.4) * i / 12
        pts = drape(a, 0.35, 0.17 + rng.uniform(-0.01, 0.02), margin=0.008, gravity=0.5, flick=0.35)
        parts.append(strand(f"inner{i}", pts, 0.032, m_inner, rng))
    # crown volume
    for i in range(10):
        a = -1.2 + i * 0.27 + math.pi * (i % 2)
        pts = drape(a, 1.35, 0.14, margin=0.016, gravity=0.3)
        parts.append(strand(f"crown{i}", pts, 0.03, m_hair, rng))
    # ahoge
    top = HC + Vector((0.005, 0.01, C + 0.01))
    pts = [top + Vector((0.0, -0.01 * t, 0.06 * math.sin(t * 1.6))) + Vector((0, 0.05 * t * t, 0)) for t in np.linspace(0, 1, 9)]
    parts.append(strand("ahoge", pts, 0.009, m_hair, rng))

    # crescent hairpin on the character's right, with a glowing bead
    pin = prim("torus", "crescent", m_brass, rule="head", major_radius=0.024, minor_radius=0.0045, major_segments=24, minor_segments=8)
    bm = bmesh.new()
    bm.from_mesh(pin.data)
    bmesh.ops.delete(bm, geom=[v for v in bm.verts if v.co.x > 0.012 and abs(v.co.y) < 0.016], context="VERTS")
    bm.to_mesh(pin.data)
    bm.free()
    pin.location = HC + Vector((-0.083, -0.03, 0.05))
    pin.rotation_euler = (math.radians(90), math.radians(-20), math.radians(-70))
    apply_all(pin)
    bead = prim("ico_sphere", "pin_glow", m_glow, rule="head", subdivisions=2, radius=0.007, location=HC + Vector((-0.09, -0.035, 0.05)))
    parts += [pin, bead]
    return parts


# ---------------------------------------------------------------- outfit
def build_outfit(m_jacket, m_brass, m_skirt, m_cape, m_boot, m_glow):
    parts = []

    def trim(name, pts, r=0.0045, loop=False, rule="auto"):
        parts.append(sweep(name, pts, [(r, r)] * len(pts), m_brass, n=6, loop=loop, rule=rule))

    collar, rings = loft("collar", [(1.355, 0.06, 0.055, 0, 0.012), (1.39, 0.052, 0.05, 0, 0.014), (1.425, 0.06, 0.058, 0, 0.018)], m_jacket, n=32, arc=(0.55, math.tau - 0.55), solid=0.004)
    parts.append(collar)
    trim("collar_trim", rings[-1])

    jacket, rings = loft(
        "jacket",
        [(1.37, 0.085, 0.07), (1.34, 0.14, 0.088), (1.29, 0.15, 0.1), (1.22, 0.135, 0.108), (1.15, 0.112, 0.094)],
        m_jacket, n=40, arc=(0.5, math.tau - 0.5), solid=0.006,
    )
    parts.append(jacket)
    trim("jacket_hem", rings[-1])
    trim("jacket_edgeL", [r[0] for r in rings])
    trim("jacket_edgeR", [r[-1] for r in rings])
    for k in range(3):  # brass frogs across the opening
        z = 1.30 - k * 0.055
        trim(f"frog{k}", [Vector((x, -0.105 + abs(x) * 0.3, z)) for x in np.linspace(-0.035, 0.035, 6)], r=0.003)

    cape, rings = loft(
        "capelet",
        [(1.375, 0.10, 0.08, 0, 0.01), (1.33, 0.17, 0.12, 0, 0.02), (1.25, 0.21, 0.16, 0, 0.03), (1.16, 0.22, 0.17, 0, 0.035)],
        m_cape, n=28, arc=(1.75, math.tau - 1.75), rule="cape", solid=0.005,
    )
    parts.append(cape)
    trim("cape_hem", rings[-1], rule="cape")

    for s in (1, -1):  # bell sleeves
        side = "L" if s > 0 else "R"
        sh, el = Vector(SKEL[f"upperarm.{side}"][0]), Vector(SKEL[f"upperarm.{side}"][1])
        wr = Vector(SKEL[f"forearm.{side}"][1])
        pts = [sh + (el - sh) * t for t in (0.0, 0.5)] + [el + (wr - el) * t for t in (0.0, 0.5, 0.85, 1.05, 1.2)]
        radii = [(0.048, 0.048), (0.042, 0.042), (0.038, 0.038), (0.042, 0.042), (0.06, 0.06), (0.08, 0.08), (0.088, 0.088)]
        sl = sweep(f"sleeve{side}", pts, radii, m_jacket, n=16, rule=f"arm{side}")
        sol = sl.modifiers.new("solid", "SOLIDIFY")
        sol.thickness = 0.005
        apply_all(sl)
        parts.append(sl)
        cuff_c, cuff_r = pts[-1], 0.088
        d = (pts[-1] - pts[-2]).normalized()
        u = d.orthogonal().normalized()
        v = d.cross(u)
        ring = [cuff_c + (u * math.cos(t) + v * math.sin(t)) * cuff_r for t in np.linspace(0, math.tau, 24, endpoint=False)]
        parts.append(sweep(f"cuff{side}", ring, [(0.005, 0.005)] * 24, m_brass, n=6, loop=True, rule=f"arm{side}"))

    skirt, rings = loft(
        "skirt",
        [(1.04, 0.098, 0.08, 0, 0.004), (0.96, 0.15, 0.125), (0.86, 0.2, 0.17), (0.76, 0.235, 0.205)],
        m_skirt, n=72, pleat=0.07, pleats=9, rule="skirt", solid=0.005,
    )
    parts.append(skirt)
    trim("skirt_hem", rings[-1], loop=True, rule="skirt")

    for name, arc in (("tailL", (1.85, math.pi - 0.06)), ("tailR", (math.pi + 0.06, math.tau - 1.85))):
        tail, rings = loft(
            name,
            [(1.075, 0.115, 0.095, 0, 0.005), (0.95, 0.17, 0.145, 0, 0.02), (0.75, 0.24, 0.215, 0, 0.04), (0.55, 0.27, 0.255, 0, 0.06)],
            m_jacket, n=18, arc=arc, rule="tail", solid=0.005,
        )
        parts.append(tail)
        trim(f"{name}_hem", rings[-1], rule="tail")
        trim(f"{name}_edge", [r[0] if name == "tailR" else r[-1] for r in rings], rule="tail")

    belt = [Vector((0.104 * math.sin(t), -0.085 * math.cos(t) + 0.004, 1.05 - 0.02 * math.sin(t))) for t in np.linspace(0, math.tau, 32, endpoint=False)]
    parts.append(sweep("belt", belt, [(0.012, 0.004)] * 32, m_brass, n=6, loop=True, normal_fn=lambda p: Vector((p.x, p.y, 0)).normalized()))
    # compass medallion on the left hip
    disc = prim("cylinder", "compass", m_brass, vertices=24, radius=0.03, depth=0.008, location=(0.075, -0.07, 1.0), rotation=(math.radians(80), 0, math.radians(30)))
    face = prim("cylinder", "compass_glow", m_glow, vertices=24, radius=0.021, depth=0.009, location=(0.075, -0.071, 1.0), rotation=(math.radians(80), 0, math.radians(30)))
    for o in (disc, face):
        apply_all(o)
    parts += [disc, face]

    for s in (1, -1):  # knee boots
        side = "L" if s > 0 else "R"
        kn, an = Vector(SKEL[f"shin.{side}"][0]), Vector(SKEL[f"shin.{side}"][1])
        pts = [kn + (an - kn) * t + Vector((0, -0.004, 0.04 * (1 - t))) for t in (0.0, 0.3, 0.6, 0.85, 1.0)]
        radii = [(0.062, 0.062), (0.06, 0.062), (0.054, 0.056), (0.04, 0.042), (0.035, 0.038)]
        parts.append(sweep(f"boot{side}", pts, radii, m_boot, n=14))
        top = [pts[0] + Vector((0.064 * math.sin(t), -0.064 * math.cos(t), 0)) for t in np.linspace(0, math.tau, 20, endpoint=False)]
        parts.append(sweep(f"boot_trim{side}", top, [(0.006, 0.006)] * 20, m_brass, n=6, loop=True))
        toe = prim("uv_sphere", f"boot_toe{side}", m_boot, segments=14, ring_count=8, radius=1, location=(0.09 * s, -0.055, 0.035))
        toe.scale = (0.037, 0.085, 0.034)
        apply_all(toe)
        smooth(toe)
        parts.append(toe)
        heel = prim("cylinder", f"heel{side}", m_brass, vertices=8, radius=0.014, depth=0.04, location=(0.09 * s, 0.03, 0.02))
        apply_all(heel)
        parts.append(heel)
    return parts


def build_halo(m_brass, m_glow):
    """Floating armillary rings behind the shoulders: the silhouette hook."""
    parts = []
    centre = Vector((0, 0.21, 1.27))
    for i, (r, tilt, spin) in enumerate(((0.15, 90, 0), (0.115, 70, 35), (0.175, 100, -28))):
        ring = prim("torus", f"halo{i}", m_brass, rule="chest", major_radius=r, minor_radius=0.0045, major_segments=64, minor_segments=6, location=centre)
        ring.rotation_euler = (math.radians(tilt), 0, math.radians(spin))
        apply_all(ring)
        parts.append(ring)
    for k in range(8):
        t = k / 8 * math.tau
        p = centre + Vector((0.15 * math.cos(t), 0, 0.15 * math.sin(t)))
        parts.append(prim("ico_sphere", f"halo_bead{k}", m_glow, rule="chest", subdivisions=1, radius=0.009 if k % 2 else 0.013, location=p))
    star = prim("ico_sphere", "halo_core", m_glow, rule="chest", subdivisions=2, radius=0.02, location=centre)
    parts.append(star)
    for o in parts[-9:]:
        apply_all(o)
    return parts


def build_needle(m_blade, m_brass, m_glow, m_grip):
    blade = prim("cone", "needle_blade", m_blade, vertices=6, radius1=0.012, radius2=0.0, depth=0.82, location=(0, -0.48, 0), rotation=(math.radians(90), 0, 0))
    blade.scale = (1, 0.45, 1)
    guard = prim("torus", "needle_guard", m_brass, major_radius=0.045, minor_radius=0.005, rotation=(math.radians(90), 0, 0), location=(0, -0.06, 0))
    cross = prim("cube", "needle_cross", m_brass, size=1, location=(0, -0.06, 0))
    cross.scale = (0.11, 0.008, 0.008)
    gem = prim("ico_sphere", "needle_core", m_glow, subdivisions=2, radius=0.016, location=(0, -0.06, 0))
    grip = prim("cylinder", "needle_grip", m_grip, vertices=10, radius=0.014, depth=0.14, rotation=(math.radians(90), 0, 0), location=(0, 0.03, 0))
    pommel = prim("ico_sphere", "needle_pommel", m_brass, subdivisions=1, radius=0.016, location=(0, 0.105, 0))
    objs = [blade, guard, cross, gem, grip, pommel]
    for o in objs:
        apply_all(o)
    select_only(objs)
    bpy.ops.object.join()
    sword = bpy.context.view_layer.objects.active
    sword.name = "needle"
    return sword


# ---------------------------------------------------------------- rig
def build_sway():
    """Spring-bone chains (sway_*) for hair and coat tails; src/game/springBones.ts simulates them in-game.
    Chains follow the same drape() paths as the strands they drive. Each ends in an unweighted *_end bone
    that gives the last segment its length and direction."""
    chains = {}
    for base, a in (("hairC", math.pi), ("hairBL", math.pi - 0.9), ("hairBR", math.pi + 0.9)):
        pts = drape(a, 0.95, 0.24, margin=0.014, gravity=0.45)
        chains[base] = ("head", [pts[i] for i in (3, 8, 14)])
    for base, s, length in (("hairSL", 1, 0.40), ("hairSR", -1, 0.25)):
        pts = drape(s * 1.18, 0.75, length, margin=0.012, gravity=0.55)
        chains[base] = ("head", [pts[i] for i in (3, 7, 11, 14)])
    for base, th in (("tailL", 2.47), ("tailR", math.tau - 2.47)):
        secs = [(1.075, 0.115, 0.095, 0.005), (0.95, 0.17, 0.145, 0.02), (0.75, 0.24, 0.215, 0.04), (0.55, 0.27, 0.255, 0.06)]
        chains[base] = ("hips", [Vector((rx * math.sin(th), cy - ry * math.cos(th), z)) for z, rx, ry, cy in secs])
    def ring_pt(z, rx, ry, cy, th):
        return Vector((rx * math.sin(th), cy - ry * math.cos(th), z))

    for k in range(8):  # pleated skirt: 8 radial chains, so legs push it per-side
        th = k / 8 * math.tau
        chains[f"skirt{k}"] = ("hips", [ring_pt(1.04, 0.098, 0.08, 0.004, th), ring_pt(0.90, 0.175, 0.148, 0.0, th), ring_pt(0.76, 0.235, 0.205, 0.0, th)])
    for k, th in enumerate((math.pi - 0.65, math.pi, math.pi + 0.65)):  # back capelet
        chains[f"cape{k}"] = ("chest", [ring_pt(1.37, 0.10, 0.08, 0.01, th), ring_pt(1.27, 0.19, 0.14, 0.025, th), ring_pt(1.16, 0.22, 0.17, 0.035, th)])
    sway, groups = {}, {"hair": {}, "tail": {}, "skirt": {}, "cape": {}}
    for base, (parent, pts) in chains.items():
        kind = next(g for g in groups if base.startswith(g))
        for i in range(len(pts) - 1):
            name = f"sway_{base}_{i}"
            sway[name] = (tuple(pts[i]), tuple(pts[i + 1]), parent)
            groups[kind][name] = sway[name]
            parent = name
        d = (pts[-1] - pts[-2]).normalized() * 0.03
        sway[f"sway_{base}_end"] = (tuple(pts[-1]), tuple(pts[-1] + d), parent)
    return sway, groups


SWAY, SWAY_GROUPS = None, None


def assign_weights(o, groups):
    rule = o.get("rule", "auto")
    vg = {n: o.vertex_groups.new(name=n) for n in list(SKEL) + list(SWAY)}
    for v in o.data.vertices:
        co = v.co
        if rule in SWAY_GROUPS:
            table = SWAY_GROUPS[rule]
            near = nearest_bones(co, 2, table=table)
            root_z = max(table[n][0][2] for n, _ in near)
            w = min(1.0, max(0.0, (root_z + 0.01 - co.z) / 0.06))
            if rule == "hair":
                w *= min(1.0, max(0.0, (0.075 - near[0][1]) / 0.03))  # bangs and crown stay on the head
            anchor = {"hair": "head", "cape": "chest"}.get(rule, "hips")
            if w < 1:
                vg[anchor].add([v.index], 1 - w, "REPLACE")
            if w > 0:
                iw = [1 / max(d, 0.004) ** 4 for _, d in near]
                for (n, _), wi in zip(near, iw):
                    vg[n].add([v.index], w * wi / sum(iw), "REPLACE")
            continue
        if rule in ("head", "chest"):
            vg[rule].add([v.index], 1.0, "REPLACE")
            continue
        allowed = None
        if rule.startswith("arm"):
            side = rule[-1]
            allowed = {f"upperarm.{side}", f"forearm.{side}", f"hand.{side}", "chest"}
        near = nearest_bones(co, 2, allowed)
        w = [1 / max(d, 0.004) ** 4 for _, d in near]
        tot = sum(w)
        for (n, _), wi in zip(near, w):
            vg[n].add([v.index], wi / tot, "REPLACE")


def build():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.context.scene.render.fps = 30
    face_img = face_texture()
    hair_img = gradient("hizuki_hair_grad", [(0, "#5a3470"), (0.35, "#8a55a0"), (0.7, "#b874a8"), (1, "#ffc090")])
    inner_img = gradient("hizuki_inner_grad", [(0, "#5a2a50"), (0.5, "#d98a5a"), (1, "#ffd08a")])
    tip_img = gradient("hizuki_tip_glow", [(0, "#000000"), (0.82, "#000000"), (1, "#ff9a40")])

    m_skin = mat("hizuki_skin", "#fbe5d9", rough=0.55)
    m_head = mat("hizuki_head", image=face_img, rough=0.55)
    m_suit = mat("hizuki_suit", "#2b2140")
    m_stock = mat("hizuki_stocking", "#2a2238", rough=0.45)
    m_boot = mat("hizuki_boot", "#efe3cf", rough=0.45)
    m_hair = mat("hizuki_hair", image=hair_img, rough=0.35, emit_image=tip_img, strength=1.0)
    m_inner = mat("hizuki_hair_inner", image=inner_img, rough=0.35)
    m_jacket = mat("hizuki_jacket", "#f2eadc", rough=0.6)
    m_skirt = mat("hizuki_skirt", "#5a2f5c", rough=0.6)
    m_cape = mat("hizuki_cape", "#1f2a4a", rough=0.6)
    m_brass = mat("hizuki_brass", "#d8a95a", rough=0.3)
    m_glow = mat("hizuki_glow", "#7ff1e4", emission="#6ff2e6", strength=4.0)
    m_blade = mat("hizuki_blade", "#fff4dc", emission="#ffc070", strength=3.0, rough=0.2)
    m_grip = mat("hizuki_grip", "#2b1630")

    global SWAY, SWAY_GROUPS
    SWAY, SWAY_GROUPS = build_sway()
    parts = build_body(m_skin, m_suit, m_stock, m_boot)
    parts.append(build_head(m_head))
    parts += build_hair(m_hair, m_inner, m_brass, m_glow)
    parts += build_outfit(m_jacket, m_brass, m_skirt, m_cape, m_boot, m_glow)
    parts += build_halo(m_brass, m_glow)
    for o in parts:
        assign_weights(o, None)
    select_only(parts)
    bpy.ops.object.join()
    body = bpy.context.view_layer.objects.active
    body.name = body.data.name = "hizuki_body"

    bpy.ops.object.armature_add(enter_editmode=True, location=(0, 0, 0))
    arm = bpy.context.view_layer.objects.active
    arm.name = "hizuki_rig"
    eb = arm.data.edit_bones
    eb.remove(eb[0])
    for name, (h, t, parent) in list(SKEL.items()) + list(SWAY.items()):
        b = eb.new(name)
        b.head, b.tail, b.roll = h, t, 0
        if parent:
            b.parent = eb[parent]
            b.use_connect = Vector(eb[parent].tail) == Vector(h)
    bpy.ops.object.mode_set(mode="OBJECT")
    body.parent = arm
    body.modifiers.new("rig", "ARMATURE").object = arm

    sword = build_needle(m_blade, m_brass, m_glow, m_grip)
    sword.parent = arm
    sword.parent_type = "BONE"
    sword.parent_bone = "hand.R"
    sword.matrix_world = Matrix.Translation(Vector(SKEL["hand.R"][1])) @ Matrix.Rotation(math.radians(-25), 4, "X")
    bpy.context.view_layer.update()
    return body, arm, sword


def render_portrait(path):
    # Re-import the exported GLB so the portrait shows exactly what ships.
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=OUT_GLB)
    for o in bpy.data.objects:
        if o.type == "ARMATURE" and o.animation_data:
            for t in o.animation_data.nla_tracks:
                t.mute = True
            o.animation_data.action = None
    for m in bpy.data.materials:
        if not m.node_tree:
            continue
        # Workbench previews the active image node; make that the base colour, not the emission map.
        for lk in m.node_tree.links:
            if lk.to_socket.name == "Base Color" and lk.from_node.type == "TEX_IMAGE":
                m.node_tree.nodes.active = lk.from_node
    sc = bpy.context.scene
    sc.render.engine = "BLENDER_WORKBENCH"
    sc.display.shading.light = "STUDIO"
    sc.display.shading.color_type = "TEXTURE"
    sc.display.shading.show_object_outline = True
    sc.display.shading.object_outline_color = (0.12, 0.06, 0.14)
    sc.display.shading.show_cavity = True
    sc.render.film_transparent = True
    sc.render.resolution_x = sc.render.resolution_y = 256
    cam = link(bpy.data.objects.new("portrait_cam", bpy.data.cameras.new("portrait_cam")))
    cam.data.lens = 85
    cam.location = (0.32, -1.05, 1.56)
    target = link(bpy.data.objects.new("portrait_target", None))
    target.location = (0, 0, 1.52)
    c = cam.constraints.new("TRACK_TO")
    c.target = target
    sc.camera = cam
    sc.render.filepath = os.path.abspath(path)
    bpy.ops.render.render(write_still=True)
    bpy.data.objects.remove(cam)
    bpy.data.objects.remove(target)


def main():
    body, arm, sword = build()
    select_only([body, arm, sword])
    bpy.context.view_layer.objects.active = arm
    bpy.ops.export_scene.gltf(
        filepath=OUT_GLB, export_format="GLB", use_selection=True, export_apply=True, export_yup=True,
        export_normals=True, export_animations=False, export_skins=True, export_morph=False,
    )
    animate_glbs.reanimate_glb(OUT_GLB, True)
    os.makedirs(os.path.dirname(OUT_PORTRAIT), exist_ok=True)
    render_portrait(OUT_PORTRAIT)


if __name__ == "__main__":
    main()
