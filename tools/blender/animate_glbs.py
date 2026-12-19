"""Upgrades existing character & enemy GLBs in public/models with rich, acrobatic Blender animations.

Run headless:
  blender -b --factory-startup --python-exit-code 1 -P tools/blender/animate_glbs.py -- --test
  blender -b --factory-startup --python-exit-code 1 -P tools/blender/animate_glbs.py -- --all
  blender -b --factory-startup --python-exit-code 1 -P tools/blender/animate_glbs.py -- --hero
"""
import argparse
import glob
import math
import os
import sys

import bpy
from mathutils import Matrix, Quaternion, Vector


def clear_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.context.scene.render.fps = 30


def measure_arm_drop(arm):
    """Compute world rotation needed to bring upperarm.L/R from rest pose down to relaxed sides."""
    bones = arm.data.bones
    drops = {}
    for side, s in (("L", 1.0), ("R", -1.0)):
        u = bones.get(f"upperarm.{side}")
        if not u:
            drops[side] = Quaternion()
            continue
        rest_dir = (u.tail_local - u.head_local).normalized()
        # Desired natural hanging arm direction: slightly outward (~11 deg) and down
        hang_dir = Vector((0.18 * s, 0.0, -0.98)).normalized()
        drops[side] = rest_dir.rotation_difference(hang_dir)
    return drops


def build_playable_animations(arm):
    pb = arm.pose.bones
    rest = {b.name: b.matrix_local.to_3x3() for b in arm.data.bones}
    drops = measure_arm_drop(arm)
    for p in pb:
        p.rotation_mode = "QUATERNION"

    def world_q(spec):
        q = Quaternion()
        for axis, deg in spec:
            v = {"x": (1, 0, 0), "y": (0, 1, 0), "z": (0, 0, 1)}[axis]
            q = Quaternion(Vector(v), math.radians(deg)) @ q
        return q

    def to_local(name, q_world):
        B = rest[name]
        return (B.inverted() @ q_world.to_matrix() @ B).to_quaternion()

    def mirror_spec(spec):
        return [(a, d if a == "x" else -d) for a, d in spec]

    def apply_arm(side, spec):
        name = f"upperarm.{side}"
        if name not in pb:
            return
        s = spec if side == "L" else mirror_spec(spec)
        # First drop arm from PMX A/T-pose down to natural hanging pose, then apply desired world motion
        q_w = world_q(s) @ drops[side]
        pb[name].rotation_quaternion = to_local(name, q_w)

    def key(frame, pose, hips_off=(0.0, 0.0, 0.0)):
        for p in pb:
            p.rotation_quaternion = Quaternion()
            p.location = (0.0, 0.0, 0.0)

        # Default relaxed arms unless overridden
        apply_arm("L", [])
        apply_arm("R", [])

        for name, spec in pose.items():
            if name == "upperarm.*":
                apply_arm("L", spec)
                apply_arm("R", spec)
            elif name == "upperarm.L":
                apply_arm("L", spec)
            elif name == "upperarm.R":
                apply_arm("R", spec)
            elif name.endswith(".*"):
                base = name[:-2]
                if f"{base}.L" in pb:
                    pb[f"{base}.L"].rotation_quaternion = to_local(f"{base}.L", world_q(spec))
                if f"{base}.R" in pb:
                    pb[f"{base}.R"].rotation_quaternion = to_local(f"{base}.R", world_q(mirror_spec(spec)))
            elif name in pb:
                pb[name].rotation_quaternion = to_local(name, world_q(spec))

        if "hips" in pb:
            pb["hips"].location = rest["hips"].inverted() @ Vector(hips_off)

        for p in pb:
            p.keyframe_insert("rotation_quaternion", frame=frame)
            p.keyframe_insert("location", frame=frame)

    def make_action(name, frames):
        act = bpy.data.actions.new(name)
        act.use_fake_user = True
        arm.animation_data_create()
        arm.animation_data.action = act
        for f, pose, off in frames:
            key(f, pose, off)
        if hasattr(act, "fcurves"):
            for fc in act.fcurves:
                for kp in fc.keyframe_points:
                    kp.interpolation = "BEZIER"
                    kp.handle_left_type = "AUTO_CLAMPED"
                    kp.handle_right_type = "AUTO_CLAMPED"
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

    # 1. IDLE (2.4s calm breathing + poised combat stance)
    idle = []
    for i in range(5):
        t = i / 4.0
        b = math.sin(t * math.tau)
        pose = {
            "hips": [("z", 5 + b * 1.5)],
            "spine": [("x", 3 + b * 1.2)],
            "chest": [("x", -2 + b * 2.0), ("z", -4)],
            "head": [("x", -b * 1.5), ("z", 2 + b * 2.0)],
            "upperarm.L": [("y", -5), ("x", -4 + b * 2.5)],
            "upperarm.R": [("y", 6), ("x", 4 - b * 2.5)],
            "forearm.*": [("x", -18 - b * 3)],
            "thigh.L": [("x", -5), ("y", 3)],
            "thigh.R": [("x", 6), ("y", -3)],
            "shin.L": [("x", 8)],
            "shin.R": [("x", 6)],
        }
        idle.append((1 + i * 18, pose, (0.0, 0.0, -0.015 - b * 0.01)))
    make_action("idle", idle)

    # 2. WALK (1.0s graceful stride with hip sway & foot articulation)
    walk = []
    for i in range(9):
        ph = i / 8.0 * math.tau
        s = math.sin(ph)
        c = math.cos(ph)
        pose = {
            "hips": [("z", -s * 4.5), ("y", c * 2.5)],
            "spine": [("x", 5), ("z", s * 3.5)],
            "chest": [("x", 2), ("z", s * 5.0)],
            "head": [("x", -5)],
            "thigh.L": [("x", -s * 24 - 2)],
            "thigh.R": [("x", s * 24 - 2)],
            "shin.L": [("x", 10 + max(0.0, c) * 32)],
            "shin.R": [("x", 10 + max(0.0, -c) * 32)],
            "foot.L": [("x", -c * 14)],
            "foot.R": [("x", c * 14)],
            "upperarm.L": [("y", -3), ("x", s * 20)],
            "upperarm.R": [("y", 3), ("x", -s * 20)],
            "forearm.L": [("x", -18 - max(0.0, -s) * 14)],
            "forearm.R": [("x", -18 - max(0.0, s) * 14)],
        }
        walk.append((1 + i * 4, pose, (0.0, 0.0, -0.018 + abs(c) * 0.025)))
    make_action("walk", walk)

    # 3. RUN (0.64s athletic anime run)
    run = []
    for i in range(9):
        ph = i / 8.0 * math.tau
        s = math.sin(ph)
        c = math.cos(ph)
        pose = {
            "hips": [("z", -s * 7), ("y", c * 3.5)],
            "spine": [("x", 15), ("z", s * 6)],
            "chest": [("x", 6), ("z", s * 9)],
            "head": [("x", -16)],
            "thigh.L": [("x", -s * 46 - 8)],
            "thigh.R": [("x", s * 46 - 8)],
            "shin.L": [("x", 22 + max(0.0, c) * 68)],
            "shin.R": [("x", 22 + max(0.0, -c) * 68)],
            "foot.L": [("x", -c * 20 + 6)],
            "foot.R": [("x", c * 20 + 6)],
            "upperarm.L": [("y", -5), ("x", s * 46)],
            "upperarm.R": [("y", 5), ("x", -s * 46)],
            "forearm.*": [("x", -72)],
        }
        run.append((1 + i * 2.5 if False else 1 + i * 3, pose, (0.0, 0.0, -0.035 + abs(c) * 0.06)))
    # ensure integer frames for clean export
    run_int = [(1 + i * 3, p, o) for i, (_, p, o) in enumerate(run)]
    make_action("run", run_int)

    # 4. SPRINT (0.50s high-speed aerodynamic dash-run)
    sprint = []
    for i in range(9):
        ph = i / 8.0 * math.tau
        s = math.sin(ph)
        c = math.cos(ph)
        pose = {
            "hips": [("z", -s * 8), ("x", 8)],
            "spine": [("x", 24), ("z", s * 6)],
            "chest": [("x", 10), ("z", s * 8)],
            "head": [("x", -28)],
            "thigh.L": [("x", -s * 54 - 10)],
            "thigh.R": [("x", s * 54 - 10)],
            "shin.L": [("x", 26 + max(0.0, c) * 78)],
            "shin.R": [("x", 26 + max(0.0, -c) * 78)],
            "foot.L": [("x", -c * 22 + 8)],
            "foot.R": [("x", c * 22 + 8)],
            "upperarm.L": [("y", -12), ("x", 38 + s * 22)],
            "upperarm.R": [("y", 12), ("x", 38 - s * 22)],
            "forearm.*": [("x", -34)],
        }
        sprint.append((1 + i * 2, pose, (0.0, 0.0, -0.055 + abs(c) * 0.065)))
    make_action("sprint", sprint)

    # 5. JUMP (0.45s springy knee-drive leap)
    jump_pose = {
        "spine": [("x", 10)],
        "chest": [("x", -6)],
        "head": [("x", -10)],
        "thigh.L": [("x", -62)],
        "shin.L": [("x", 96)],
        "thigh.R": [("x", 20)],
        "shin.R": [("x", 32)],
        "upperarm.L": [("y", -36), ("x", -32)],
        "upperarm.R": [("y", 36), ("x", 26)],
        "forearm.*": [("x", -45)],
    }
    make_action("jump", [(1, jump_pose, (0.0, 0.0, 0.0)), (12, jump_pose, (0.0, 0.0, 0.0))])

    # 6. DOUBLE JUMP (0.52s acrobatic 360-deg front somersault!)
    tuck = {
        "spine": [("x", 32)],
        "chest": [("x", 24)],
        "head": [("x", 18)],
        "thigh.*": [("x", -82)],
        "shin.*": [("x", 118)],
        "upperarm.*": [("y", -14), ("x", -55)],
        "forearm.*": [("x", -75)],
    }
    make_action(
        "double_jump",
        [
            (1, merge(jump_pose, {"hips": [("x", 0)]}), (0.0, 0.0, 0.0)),
            (5, merge(tuck, {"hips": [("x", -90)]}), (0.0, 0.0, 0.14)),
            (9, merge(tuck, {"hips": [("x", -180)]}), (0.0, 0.0, 0.22)),
            (13, merge(tuck, {"hips": [("x", -270)]}), (0.0, 0.0, 0.14)),
            (17, merge(jump_pose, {"hips": [("x", -360)]}), (0.0, 0.0, 0.0)),
        ],
    )

    # 7. DASH (0.36s acrobatic low evade slide/vault)
    dash_pose = {
        "hips": [("z", -22)],
        "spine": [("x", 34)],
        "chest": [("x", 12), ("z", 16)],
        "head": [("x", -34)],
        "thigh.L": [("x", -54)],
        "shin.L": [("x", 72)],
        "thigh.R": [("x", 48)],
        "shin.R": [("x", 42)],
        "upperarm.L": [("y", -28), ("x", 54)],
        "upperarm.R": [("y", 32), ("x", -42)],
        "forearm.L": [("x", -22)],
        "forearm.R": [("x", -38)],
    }
    make_action(
        "dash",
        [
            (1, dash_pose, (0.0, 0.0, -0.18)),
            (10, dash_pose, (0.0, -0.08, -0.20)),
        ],
    )

    stance = {"thigh.L": [("x", -34)], "shin.L": [("x", 46)], "thigh.R": [("x", 28)], "shin.R": [("x", 32)], "spine": [("x", 14)]}

    # 8. ATTACK 1 (0.46s swift coiled step-in diagonal slash)
    make_action(
        "attack1",
        [
            # Windup coil right
            (1, merge(stance, {"hips": [("z", -28)], "chest": [("z", -24)], "upperarm.R": [("y", 62), ("x", 30)], "forearm.R": [("x", -55)], "upperarm.L": [("y", -26), ("x", -35)]}), (0.0, 0.06, -0.06)),
            # Snap diagonal slash across to left
            (6, merge(stance, {"hips": [("z", 38)], "chest": [("x", 12), ("z", 32)], "upperarm.R": [("y", 48), ("x", -72), ("z", 54)], "forearm.R": [("x", -10)], "upperarm.L": [("y", -40), ("x", 42)]}), (0.0, -0.22, -0.10)),
            # Follow-through hold
            (13, merge(stance, {"hips": [("z", 26)], "chest": [("z", 20)], "upperarm.R": [("y", 34), ("x", -52), ("z", 40)], "forearm.R": [("x", -20)], "upperarm.L": [("y", -30), ("x", 28)]}), (0.0, -0.16, -0.08)),
        ],
    )

    # 9. ATTACK 2 (0.54s acrobatic leaping 360° whirlwind crescent slash!)
    air_spin = {
        "spine": [("x", 12)],
        "chest": [("z", 20)],
        "thigh.L": [("x", -74)],
        "shin.L": [("x", 14)],
        "thigh.R": [("x", 18)],
        "shin.R": [("x", 65)],
        "upperarm.L": [("y", -78), ("x", -15)],
        "upperarm.R": [("y", 78), ("x", -15)],
        "forearm.*": [("x", -12)],
    }
    make_action(
        "attack2",
        [
            (1, merge(stance, {"hips": [("z", 35)]}), (0.0, 0.0, -0.12)),
            (5, merge(air_spin, {"hips": [("z", 130), ("y", 10)]}), (0.0, -0.10, 0.34)),
            (9, merge(air_spin, {"hips": [("z", 240), ("y", -8)]}), (0.0, -0.20, 0.42)),
            (13, merge(air_spin, {"hips": [("z", 350)]}), (0.0, -0.16, 0.22)),
            (17, merge(stance, {"hips": [("z", 360)], "chest": [("z", -18)], "upperarm.R": [("y", 52), ("x", -45)]}), (0.0, -0.10, -0.08)),
        ],
    )

    # 10. ATTACK 3 (0.68s acrobatic aerial front-somersault into superhero slam!)
    flip_body = {
        "spine": [("x", 26)],
        "chest": [("x", 18)],
        "thigh.*": [("x", -66)],
        "shin.*": [("x", 98)],
        "upperarm.*": [("y", -18), ("x", -135)],
        "forearm.*": [("x", -25)],
    }
    slam_pose = {
        "hips": [("x", -360), ("z", 14)],
        "spine": [("x", 36)],
        "chest": [("x", 14), ("z", 18)],
        "head": [("x", -28)],
        "thigh.L": [("x", -78)],
        "shin.L": [("x", 96)],
        "thigh.R": [("x", 44)],
        "shin.R": [("x", 96)],
        "upperarm.R": [("y", 24), ("x", -65)],
        "forearm.R": [("x", -16)],
        "upperarm.L": [("y", -52), ("x", 48)],
        "forearm.L": [("x", -24)],
    }
    make_action(
        "attack3",
        [
            (1, merge(stance, {"spine": [("x", 22)], "upperarm.*": [("x", 35)]}), (0.0, 0.0, -0.16)),
            (5, merge(flip_body, {"hips": [("x", -90)]}), (0.0, -0.08, 0.56)),
            (9, merge(flip_body, {"hips": [("x", -200)]}), (0.0, -0.18, 0.76)),
            (13, merge(flip_body, {"hips": [("x", -310)]}), (0.0, -0.24, 0.44)),
            (16, slam_pose, (0.0, -0.26, -0.28)),
            (21, slam_pose, (0.0, -0.22, -0.22)),
        ],
    )

    # 11. SKILL (0.88s rising 720° Resonance Liberation tornado + starfall impact!)
    coil_skill = {
        "spine": [("x", 18)],
        "chest": [("x", 10)],
        "head": [("x", 12)],
        "thigh.L": [("x", -44)],
        "shin.L": [("x", 64)],
        "thigh.R": [("x", -28)],
        "shin.R": [("x", 52)],
        "upperarm.*": [("y", 10), ("x", -48)],
        "forearm.*": [("x", -88)],
    }
    soar_spin = {
        "spine": [("x", -12)],
        "chest": [("x", -8)],
        "head": [("x", -10)],
        "thigh.L": [("x", -34)],
        "shin.L": [("x", 68)],
        "thigh.R": [("x", -12)],
        "shin.R": [("x", 38)],
        "upperarm.L": [("y", -84), ("x", -15)],
        "upperarm.R": [("y", 84), ("x", -15)],
        "forearm.*": [("x", -14)],
    }
    finish_skill = {
        "hips": [("z", 720)],
        "spine": [("x", 24)],
        "chest": [("x", -10)],
        "head": [("x", -20)],
        "thigh.L": [("x", -42), ("y", 16)],
        "shin.L": [("x", 52)],
        "thigh.R": [("x", -42), ("y", -16)],
        "shin.R": [("x", 52)],
        "upperarm.L": [("y", -74), ("x", 22)],
        "upperarm.R": [("y", 74), ("x", 22)],
        "forearm.*": [("x", -16)],
    }
    make_action(
        "skill",
        [
            (1, merge(coil_skill, {"hips": [("z", 0)]}), (0.0, 0.0, -0.16)),
            (5, merge(soar_spin, {"hips": [("z", 140)]}), (0.0, 0.0, 0.52)),
            (10, merge(soar_spin, {"hips": [("z", 360), ("x", 12)]}), (0.0, 0.0, 0.92)),
            (15, merge(soar_spin, {"hips": [("z", 580), ("x", -10)]}), (0.0, 0.0, 0.80)),
            (20, merge(soar_spin, {"hips": [("z", 710)]}), (0.0, 0.0, 0.30)),
            (23, finish_skill, (0.0, 0.0, -0.22)),
            (27, finish_skill, (0.0, 0.0, -0.16)),
        ],
    )

    # 12. HIT (0.34s crisp knockback stagger)
    make_action(
        "hit",
        [
            (1, {"spine": [("x", -22)], "chest": [("z", 14)], "head": [("x", 18)], "upperarm.*": [("y", -28), ("x", 28)], "forearm.*": [("x", -45)]}, (0.0, 0.10, -0.04)),
            (10, {"spine": [("x", 4)], "upperarm.*": [("x", -4)], "forearm.*": [("x", -15)]}, (0.0, 0.0, 0.0)),
        ],
    )

    # --- Acrobatic pose clips. Rotation (flips/rolls) is driven procedurally in Player.tsx,
    # so these only shape the body and must NOT rotate the hips a full turn. ---

    # 13. TUCK (held tight ball for front/back flips)
    make_action("tuck", [(1, tuck, (0.0, 0.0, 0.10)), (8, merge(tuck, {"head": [("x", 8)]}), (0.0, 0.0, 0.12))])

    # 14. FALL (arms out for balance, legs cycling slowly)
    fall = []
    for i in range(5):
        b = math.sin(i / 4.0 * math.tau)
        fall.append((1 + i * 6, {
            "spine": [("x", -6)],
            "chest": [("x", -8), ("z", b * 4)],
            "head": [("x", 6)],
            "thigh.L": [("x", -30 - b * 14)],
            "shin.L": [("x", 40 + b * 10)],
            "thigh.R": [("x", -12 + b * 14)],
            "shin.R": [("x", 30 - b * 10)],
            "upperarm.L": [("y", -64 + b * 6), ("x", -10)],
            "upperarm.R": [("y", 64 + b * 6), ("x", -10)],
            "forearm.*": [("x", -20)],
        }, (0.0, 0.0, 0.0)))
    make_action("fall", fall)

    # 15. WALL (cling: one foot planted on the wall, reaching arm)
    wall = {
        "spine": [("x", -10)],
        "chest": [("x", -6), ("z", 10)],
        "head": [("x", 12)],
        "thigh.L": [("x", -70)],
        "shin.L": [("x", 80)],
        "foot.L": [("x", -20)],
        "thigh.R": [("x", -20)],
        "shin.R": [("x", 60)],
        "upperarm.L": [("y", -20), ("x", -110)],
        "upperarm.R": [("y", 50), ("x", 20)],
        "forearm.*": [("x", -30)],
    }
    make_action("wall", [(1, wall, (0.0, 0.0, 0.0)), (12, merge(wall, {"head": [("x", 4)]}), (0.0, 0.0, -0.02))])

    # 16. VAULT (speed vault: legs swing to one side, hand plant)
    make_action("vault", [
        (1, merge(stance, {"upperarm.*": [("x", -60)]}), (0.0, 0.0, -0.10)),
        (5, {"spine": [("x", 30), ("z", -14)], "chest": [("z", -10)], "thigh.*": [("x", -84), ("y", 24)], "shin.*": [("x", 30)],
             "upperarm.L": [("y", -10), ("x", 70)], "upperarm.R": [("y", 30), ("x", -40)], "forearm.*": [("x", -10)]}, (0.0, 0.0, 0.18)),
        (10, merge(stance, {"upperarm.L": [("y", -40), ("x", 20)], "upperarm.R": [("y", 40), ("x", 20)]}), (0.0, 0.0, -0.08)),
    ])

    # 17. ROLL (tight ball, arms wrapping shins)
    roll_pose = merge(tuck, {"spine": [("x", 40)], "head": [("x", 30)], "upperarm.*": [("y", -6), ("x", -40)]})
    make_action("roll", [(1, roll_pose, (0.0, 0.0, -0.25)), (12, roll_pose, (0.0, 0.0, -0.25)), (15, stance, (0.0, 0.0, -0.10))])

    # 18. LAND (deep absorb then recover)
    land = {"spine": [("x", 34)], "chest": [("x", 10)], "head": [("x", -24)], "thigh.*": [("x", -88), ("y", 10)], "shin.*": [("x", 120)], "foot.*": [("x", -26)],
            "upperarm.L": [("y", -40), ("x", 30)], "upperarm.R": [("y", 40), ("x", 30)], "forearm.*": [("x", -20)]}
    make_action("land", [(1, land, (0.0, 0.0, -0.42)), (5, land, (0.0, 0.0, -0.40)), (11, stance, (0.0, 0.0, -0.08))])


def build_enemy_animations(arm):
    pb = arm.pose.bones
    rest = {b.name: b.matrix_local.to_3x3() for b in arm.data.bones}
    drops = measure_arm_drop(arm)
    for p in pb:
        p.rotation_mode = "QUATERNION"

    def world_q(spec):
        q = Quaternion()
        for axis, deg in spec:
            v = {"x": (1, 0, 0), "y": (0, 1, 0), "z": (0, 0, 1)}[axis]
            q = Quaternion(Vector(v), math.radians(deg)) @ q
        return q

    def to_local(name, q_world):
        B = rest[name]
        return (B.inverted() @ q_world.to_matrix() @ B).to_quaternion()

    def mirror_spec(spec):
        return [(a, d if a == "x" else -d) for a, d in spec]

    def apply_arm(side, spec):
        name = f"upperarm.{side}"
        if name not in pb:
            return
        s = spec if side == "L" else mirror_spec(spec)
        pb[name].rotation_quaternion = to_local(name, world_q(s) @ drops[side])

    def key(frame, pose, hips_off=(0.0, 0.0, 0.0)):
        for p in pb:
            p.rotation_quaternion = Quaternion()
            p.location = (0.0, 0.0, 0.0)
        apply_arm("L", [])
        apply_arm("R", [])
        for name, spec in pose.items():
            if name == "upperarm.*":
                apply_arm("L", spec)
                apply_arm("R", spec)
            elif name in ("upperarm.L", "upperarm.R"):
                apply_arm(name.split(".")[1], spec)
            elif name.endswith(".*"):
                base = name[:-2]
                for side, sp in (("L", spec), ("R", mirror_spec(spec))):
                    if f"{base}.{side}" in pb:
                        pb[f"{base}.{side}"].rotation_quaternion = to_local(f"{base}.{side}", world_q(sp))
            elif name in pb:
                pb[name].rotation_quaternion = to_local(name, world_q(spec))
        if "hips" in pb:
            pb["hips"].location = rest["hips"].inverted() @ Vector(hips_off)
        for p in pb:
            p.keyframe_insert("rotation_quaternion", frame=frame)
            p.keyframe_insert("location", frame=frame)

    def make_action(name, frames):
        act = bpy.data.actions.new(name)
        act.use_fake_user = True
        arm.animation_data_create()
        arm.animation_data.action = act
        for f, pose, off in frames:
            key(f, pose, off)
        if hasattr(act, "fcurves"):
            for fc in act.fcurves:
                for kp in fc.keyframe_points:
                    kp.interpolation = "BEZIER"
                    kp.handle_left_type = "AUTO_CLAMPED"
                    kp.handle_right_type = "AUTO_CLAMPED"
        track = arm.animation_data.nla_tracks.new()
        track.name = name
        track.strips.new(name, 1, act)
        arm.animation_data.action = None

    # Enemy idle
    idle = []
    for i in range(5):
        b = math.sin(i / 4.0 * math.tau)
        idle.append((1 + i * 16, {"chest": [("x", b * 3)], "head": [("x", -b * 2)], "upperarm.*": [("y", -8), ("x", b * 5)], "forearm.*": [("x", -24)]}, (0.0, 0.0, -b * 0.02)))
    make_action("idle", idle)

    # Enemy run / prowl
    run = []
    for i in range(9):
        ph = i / 8.0 * math.tau
        s = math.sin(ph)
        c = math.cos(ph)
        pose = {
            "spine": [("x", 16), ("z", s * 6)],
            "chest": [("x", 6), ("z", s * 8)],
            "head": [("x", -14)],
            "thigh.L": [("x", -s * 42)],
            "thigh.R": [("x", s * 42)],
            "shin.L": [("x", 20 + max(0.0, c) * 58)],
            "shin.R": [("x", 20 + max(0.0, -c) * 58)],
            "upperarm.L": [("y", -10), ("x", s * 38)],
            "upperarm.R": [("y", 10), ("x", -s * 38)],
            "forearm.*": [("x", -55)],
        }
        run.append((1 + i * 3, pose, (0.0, 0.0, -0.03 + abs(c) * 0.05)))
    make_action("run", run)

    # Enemy ferocious leaping cleave attack
    make_action(
        "attack",
        [
            (1, {"spine": [("x", -20)], "chest": [("z", -24)], "upperarm.*": [("y", -28), ("x", -120)], "forearm.*": [("x", -35)]}, (0.0, 0.08, 0.0)),
            (7, {"spine": [("x", -12)], "upperarm.*": [("y", -20), ("x", -145)], "forearm.*": [("x", -20)]}, (0.0, 0.0, 0.22)),
            (12, {"spine": [("x", 36)], "chest": [("z", 28)], "upperarm.*": [("y", -18), ("x", -15)], "forearm.*": [("x", -10)], "thigh.L": [("x", -40)], "shin.L": [("x", 55)]}, (0.0, -0.25, -0.10)),
            (18, {"spine": [("x", 12)], "upperarm.*": [("y", -10), ("x", -10)]}, (0.0, 0.0, 0.0)),
        ],
    )

    make_action(
        "hit",
        [
            (1, {"spine": [("x", -20)], "head": [("x", 16)], "upperarm.*": [("y", -22), ("x", 24)]}, (0.0, 0.08, -0.03)),
            (10, {"upperarm.*": [("y", -8)]}, (0.0, 0.0, 0.0)),
        ],
    )


def reanimate_glb(path, is_playable):
    clear_scene()
    bpy.ops.import_scene.gltf(filepath=path)
    arm = next((o for o in bpy.data.objects if o.type == "ARMATURE"), None)
    if not arm:
        print(f"SKIP (no armature): {path}")
        return
    # Clear existing actions and NLA tracks
    if arm.animation_data:
        arm.animation_data.action = None
        for t in list(arm.animation_data.nla_tracks):
            arm.animation_data.nla_tracks.remove(t)
    for act in list(bpy.data.actions):
        bpy.data.actions.remove(act)

    if is_playable:
        build_playable_animations(arm)
    else:
        build_enemy_animations(arm)

    bpy.ops.object.select_all(action="DESELECT")
    for o in bpy.data.objects:
        if o.type in ("MESH", "ARMATURE"):
            o.select_set(True)
    bpy.context.view_layer.objects.active = arm

    bpy.ops.export_scene.gltf(
        filepath=path,
        export_format="GLB",
        use_selection=True,
        export_apply=True,
        export_yup=True,
        export_normals=True,
        export_animations=True,
        export_animation_mode="NLA_TRACKS",
        export_force_sampling=True,
        export_skins=True,
        export_morph=False,
        export_image_format="WEBP",
        export_image_quality=82,
    )
    print(f"REANIMATED {path} ({os.path.getsize(path) / 1024:.1f} KB)")


def main():
    argv = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []
    parser = argparse.ArgumentParser()
    parser.add_argument("--test", action="store_true")
    parser.add_argument("--all", action="store_true")
    parser.add_argument("--hero", action="store_true")
    args = parser.parse_args(argv)

    if args.test:
        reanimate_glb("public/models/characters/changli.glb", True)
        return

    if args.hero:
        reanimate_glb("public/models/hero.glb", True)
        return

    if args.all:
        for p in sorted(glob.glob("public/models/characters/*.glb")):
            reanimate_glb(p, True)
        for p in sorted(glob.glob("public/models/enemies/*.glb")):
            reanimate_glb(p, False)


if __name__ == "__main__":
    main()
