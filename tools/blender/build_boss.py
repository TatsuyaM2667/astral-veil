"""Boss "Astrolabe Engine" (星律機関アストロラーベ) and its rune sentinels, built procedurally.

Run headless:
  blender -b --factory-startup --python-exit-code 1 -P tools/blender/build_boss.py
Writes public/models/astrolabe.glb with separately animated nodes:
  core, ring0, ring1, ring2 (spun in code), shell (static fins/frame), sentinel (cloned per turret).
Units are metres; the engine is ~14 m across. Blender: -Y front, +Z up.
"""
import math
import os
import sys

import bpy
from mathutils import Vector

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from build_character import apply_all, mat, prim, select_only, smooth, sweep  # noqa: E402

OUT = "public/models/astrolabe.glb"


def join(objs, name):
    for o in objs:
        apply_all(o)
    select_only(objs)
    bpy.ops.object.join()
    o = bpy.context.view_layer.objects.active
    o.name = o.data.name = name
    return o


def tick_ring(name, radius, width, material, ticks, tick_mat, tilt=(0, 0, 0)):
    """Flat graduated band (like an astrolabe limb) with raised tick marks every 360/ticks degrees."""
    band = prim("cylinder", f"{name}_band", material, vertices=96, radius=radius, depth=width, end_fill_type="NOTHING")
    sol = band.modifiers.new("solid", "SOLIDIFY")
    sol.thickness = width * 0.35
    smooth(band)
    parts = [band]
    for k in range(ticks):
        a = k / ticks * math.tau
        big = k % 4 == 0
        t = prim("cube", f"{name}_tick{k}", tick_mat, size=1, location=((radius + 0.06) * math.cos(a), (radius + 0.06) * math.sin(a), 0))
        t.scale = (0.18 if big else 0.1, 0.05, width * (1.1 if big else 0.7))
        t.rotation_euler = (0, 0, a)
        parts.append(t)
    o = join(parts, name)
    o.rotation_euler = tilt
    apply_all(o)
    return o


def build():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    brass = mat("boss_brass", "#c99a4e", rough=0.28)
    iron = mat("boss_iron", "#2a2438", rough=0.55)
    ivory = mat("boss_ivory", "#efe4cf", rough=0.5)
    core_glow = mat("boss_core_glow", "#ffd28a", emission="#ffb050", strength=6.0)
    rune_glow = mat("boss_rune_glow", "#7ff1e4", emission="#5ff0e0", strength=4.0)

    # core: faceted glowing heart inside an iron cage
    heart = prim("ico_sphere", "heart", core_glow, subdivisions=2, radius=1.6)
    cage = []
    for k in range(6):
        a = k / 6 * math.pi
        pts = [Vector((2.2 * math.cos(t) * math.cos(a), 2.2 * math.cos(t) * math.sin(a), 2.2 * math.sin(t))) for t in [i / 16 * math.tau for i in range(16)]]
        cage.append(sweep(f"cage{k}", pts, [(0.09, 0.09)] * 16, iron, n=6, loop=True))
    core = join([heart] + cage, "core")

    rings = [
        tick_ring("ring0", 4.0, 0.45, brass, 48, ivory, tilt=(math.radians(90), 0, 0)),
        tick_ring("ring1", 5.4, 0.5, brass, 60, ivory, tilt=(math.radians(62), math.radians(20), 0)),
        tick_ring("ring2", 6.9, 0.55, ivory, 72, brass, tilt=(math.radians(-25), 0, 0)),
    ]
    # glowing rune beads riding the outer rings
    for r_obj, radius, count in ((rings[1], 5.4, 6), (rings[2], 6.9, 8)):
        beads = [prim("ico_sphere", f"bead{k}", rune_glow, subdivisions=1, radius=0.28, location=(radius * math.cos(k / count * math.tau), radius * math.sin(k / count * math.tau), 0)) for k in range(count)]
        for b in beads:
            b.rotation_euler = r_obj.rotation_euler
        merged = join([r_obj] + beads, r_obj.name)
        rings[rings.index(r_obj)] = merged

    # shell: a frame of six ivory fins (meridian blades) and an iron gnomon spike below
    fins = []
    for k in range(6):
        a = k / 6 * math.tau
        fin = prim("cone", f"fin{k}", ivory, vertices=4, radius1=0.9, radius2=0.0, depth=4.5, location=(8.4 * math.cos(a), 8.4 * math.sin(a), 0))
        fin.scale = (0.35, 1.0, 1.0)
        fin.rotation_euler = (0, math.radians(90), a)
        fins.append(fin)
        trim = prim("torus", f"fin_trim{k}", brass, major_radius=0.5, minor_radius=0.08, location=(6.4 * math.cos(a), 6.4 * math.sin(a), 0), rotation=(0, math.radians(90), a))
        fins.append(trim)
    gnomon = prim("cone", "gnomon", iron, vertices=8, radius1=0.9, radius2=0.0, depth=6.0, location=(0, 0, -5.0), rotation=(math.radians(180), 0, 0))
    crown = prim("cone", "crown", brass, vertices=8, radius1=0.7, radius2=0.0, depth=3.0, location=(0, 0, 3.6))
    shell = join(fins + [gnomon, crown], "shell")

    # sentinel turret: small ivory ring around a teal eye, with three brass prongs
    s_ring = prim("torus", "s_ring", ivory, major_radius=0.9, minor_radius=0.14, major_segments=32, minor_segments=8, rotation=(math.radians(90), 0, 0))
    s_eye = prim("ico_sphere", "s_eye", rune_glow, subdivisions=2, radius=0.45)
    prongs = [prim("cone", f"s_prong{k}", brass, vertices=4, radius1=0.15, radius2=0.0, depth=0.8, location=(1.25 * math.cos(k / 3 * math.tau + 0.5), 0, 1.25 * math.sin(k / 3 * math.tau + 0.5)), rotation=(0, -(k / 3 * math.tau + 0.5) + math.pi / 2, 0)) for k in range(3)]
    sentinel = join([s_ring, s_eye] + prongs, "sentinel")
    sentinel.location = (0, 0, -12)  # parked away from the engine; the game clones it

    return [core, shell, sentinel] + rings


def main():
    objs = build()
    select_only(objs)
    bpy.ops.export_scene.gltf(filepath=OUT, export_format="GLB", use_selection=True, export_apply=True, export_yup=True, export_normals=True, export_animations=False)
    print("wrote", OUT, os.path.getsize(OUT))


if __name__ == "__main__":
    main()
