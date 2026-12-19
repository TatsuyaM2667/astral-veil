"""PMX -> optimized GLB + portrait converter for ASTRAL VEIL.

Run headless via Blender:
  blender -b --factory-startup --python-exit-code 1 -P tools/blender/convert_pmx.py -- --test
  blender -b --factory-startup --python-exit-code 1 -P tools/blender/convert_pmx.py -- --all
"""
import argparse
import math
import os
import struct
import sys

import bmesh
import bpy
from mathutils import Euler, Matrix, Quaternion, Vector

# ---------------------------------------------------------------- manifest
# Source folders inside /tmp/pmx_all
SRC_ROOT = "/tmp/pmx_all"
OUT_ROOT = "public"

PLAYABLE_DEFS = [
    {
        "id": "changli",
        "name": "長離",
        "title": "離火の謀士",
        "element": "焦熱",
        "color": "#ff7048",
        "glyph": "離",
        "pmx": "playable/11_长离 (修模绑骨后)_by_鸣潮_e349c154f0461623f174fcc484aab5de/长离/长离.pmx",
        "scale": 0.082,
    },
    {
        "id": "jinhsi",
        "name": "今汐",
        "title": "今州の令尹",
        "element": "回折",
        "color": "#ffe28a",
        "glyph": "汐",
        "pmx": "playable/01_今汐1.04_by_鸣潮_fde1189fab0bc6c2fdff468721871df0/鸣潮_今汐1.023请标明辫子软化版本.pmx",
        "scale": 0.084,
    },
    {
        "id": "shorekeeper",
        "name": "ショアキーパー",
        "title": "黒海岸の守岸人",
        "element": "星紗",
        "color": "#7ce7ff",
        "glyph": "岸",
        "pmx": "playable/03_守岸人（修模绑骨后）_by_鸣潮_6b7fd5a44401f85739961a3818fc1b9b/鸣潮_守岸人1.09(双层裙子).pmx",
        "scale": 0.082,
    },
    {
        "id": "cartethyia",
        "name": "カルテジア",
        "title": "風蝕の聖女",
        "element": "気動",
        "color": "#7ef2b8",
        "glyph": "風",
        "pmx": "playable/02_卡提希娅（全形态）_by_鸣潮_6c1d5ffb4b305ef0b1ab2621c6fb8fe9/卡提希娅（修模绑骨后）/卡提希娅/卡提希娅.pmx",
        "scale": 0.082,
    },
    {
        "id": "fleurdelys",
        "name": "フルールドリス",
        "title": "蒼嵐の覚醒者",
        "element": "気動",
        "color": "#5ad4ff",
        "glyph": "嵐",
        "pmx": "playable/02_卡提希娅（全形态）_by_鸣潮_6c1d5ffb4b305ef0b1ab2621c6fb8fe9/芙露德莉斯（修模绑骨后）/芙露德利斯/芙露德利斯.pmx",
        "scale": 0.062,
        "y_base": 0.0,
    },
    {
        "id": "phoebe",
        "name": "フィービー",
        "title": "音律の詠唱者",
        "element": "回折",
        "color": "#ffd266",
        "glyph": "光",
        "pmx": "playable/08_菲比（修模绑骨后_by_鸣潮_cdcb05581a2a593b12444303dd20e722/鸣潮_菲比1.085(头发丝滑版).pmx",
        "scale": 0.084,
    },
    {
        "id": "zani",
        "name": "ザンニ",
        "title": "金庫の守護者",
        "element": "回折",
        "color": "#ffb057",
        "glyph": "盾",
        "pmx": "playable/10_赞妮（修模绑骨后）_by_鸣潮_6ae46871441078980953d7a1737650c8/赞妮/赞妮.pmx",
        "scale": 0.082,
    },
    {
        "id": "iuno",
        "name": "ユーノ",
        "title": "月環の観測者",
        "element": "凝縮",
        "color": "#7b9dff",
        "glyph": "月",
        "pmx": "playable/04_尤诺（修模绑骨后）_by_鸣潮_6c6abe2c6832259bf9e3676d46f49651/尤诺/尤诺.pmx",
        "scale": 0.082,
    },
    {
        "id": "chisa",
        "name": "千咲",
        "title": "黒紅の剪定者",
        "element": "消滅",
        "color": "#e05a7a",
        "glyph": "咲",
        "pmx": "playable/12_鸣潮_千咲1.03(最新)_by_鸣潮_8e04384c8f45c09d08356782bd78a1ad/鸣潮_千咲1.03(裙子超硬版本).pmx",
        "scale": 0.084,
    },
    {
        "id": "lynae",
        "name": "リンネ",
        "title": "彩光の旅人",
        "element": "回折",
        "color": "#ff9ed2",
        "glyph": "彩",
        "pmx": "playable/13_鸣潮_琳奈_by_鸣潮_239bf6cb1bff7063dbb976f69487ba3d/鸣潮_琳奈/鸣潮_琳奈1.1.pmx",
        "scale": 0.084,
    },
    {
        "id": "yangyang",
        "name": "秧秧・玄翎",
        "title": "夜風の斥候",
        "element": "気動",
        "color": "#64e6c8",
        "glyph": "翎",
        "pmx": "playable/14_鸣潮_秧秧玄翎1.04（衣服更新2026.7.13）_by_鸣潮_ea5ca4c15bc1cc38dae2c77d9fdca637/鸣潮_秧秧玄翎1.04.pmx",
        "scale": 0.084,
    },
    {
        "id": "suisui",
        "name": "穂穂",
        "title": "陽炎の案内人",
        "element": "焦熱",
        "color": "#ff946b",
        "glyph": "穂",
        "pmx": "playable/15_鸣潮_穗穗（袖子修正版2.0）2026.6.26_by_鸣潮_0ec8dab2f702c9f8288345afc44c0419/鸣潮_穗穗1.031.pmx",
        "scale": 0.084,
    },
    {
        "id": "feixue",
        "name": "緋雪",
        "title": "凍華の剣舞",
        "element": "凝縮",
        "color": "#a8e6ff",
        "glyph": "雪",
        "pmx": "playable/06_绯雪一二形态（修模绑骨后_by_鸣潮_3e1c7234c3dec6a87bf8e96dda4ced8d/绯雪/绯雪_edit.pmx",
        "scale": 0.084,
    },
    {
        "id": "qingxiao",
        "name": "清宵",
        "title": "宵闇の静謐",
        "element": "消滅",
        "color": "#b48aff",
        "glyph": "宵",
        "pmx": "playable/05_清宵（修模绑骨后）_by_鸣潮_99c669b27d83f9d84d8155d473c075c3/清宵.pmx",
        "scale": 0.082,
    },
    {
        "id": "mornye",
        "name": "モニー",
        "title": "星輝の学者",
        "element": "凝縮",
        "color": "#94d4ff",
        "glyph": "星",
        "pmx": "playable/07_莫宁（修模绑骨后）_by_鸣潮_a0064ed8ad42cf364bd31fd6eb867290/莫宁/莫宁.pmx",
        "scale": 0.082,
    },
    {
        "id": "sigrika",
        "name": "シグリカ",
        "title": "蒼穹の翼",
        "element": "気動",
        "color": "#8ee8d8",
        "glyph": "穹",
        "pmx": "playable/09_西格莉卡(修模绑骨后）_by_鸣潮_3b3222273eaec662720232ed7f710840/西格莉卡/西格莉卡.pmx",
        "scale": 0.084,
    },
]

ENEMY_DEFS = [
    # Normal enemies
    {
        "id": "exile_m",
        "name": "追放者・男",
        "tier": "normal",
        "pmx": "enemies/通常敵/27_男流放者（修模绑骨后）_by_鸣潮_adbd7a1ecb304fb5325d512b6d7f6e63/流放者男1.01.pmx",
        "scale": 0.095,
    },
    {
        "id": "exile_f",
        "name": "追放者・女",
        "tier": "normal",
        "pmx": "enemies/通常敵/26_女流放者（修模绑骨后）_by_鸣潮_30448b393e4a119d50fd2f87292a8b4a/流放者女.pmx",
        "scale": 0.095,
    },
    {
        "id": "turtle",
        "name": "寒霜陸亀",
        "tier": "normal",
        "pmx": "enemies/20_寒霜陆龟（修模绑骨后）_by_鸣潮_5a20ace0787b4da79427b823a05c35e5/鸣潮_寒霜陆龟.pmx",
        "scale": 0.16,
    },
    {
        "id": "lantern",
        "name": "通行灯偶",
        "tier": "normal",
        "pmx": "enemies/23_通行灯偶_by_鸣潮_b9be3f6326487274c0675e0fbf8ab9ae/通行灯偶/通行灯偶.pmx",
        "scale": 0.12,
    },
    # Mid-bosses
    {
        "id": "christophor",
        "name": "クリストフォロ",
        "tier": "elite",
        "pmx": "enemies/17_克里斯托弗（修模绑骨后）_by_鸣潮_e1095d3d2f6600bbe5d8151899b6eec0/鸣潮_克里斯托弗1.01.pmx",
        "scale": 0.115,
    },
    {
        "id": "cadiant",
        "name": "カディアンテ",
        "tier": "elite",
        "pmx": "enemies/18_卡迪安特（修模绑骨后）_by_鸣潮_51e685bd375221d3ac97906dc5e134b9/鸣潮_卡迪安特1.01.pmx",
        "scale": 0.11,
    },
    {
        "id": "aix",
        "name": "哀生鷙",
        "tier": "elite",
        "pmx": "enemies/19_哀生鸷（修模绑骨后_by_鸣潮_948e30696042c5c1f90f100c5c48bf06/鸣潮_哀生鸷(180cm).pmx",
        "scale": 0.16,
        "y_base": 0.0,
    },
    {
        "id": "tempest",
        "name": "朔雷の鱗",
        "tier": "elite",
        "pmx": "enemies/21_朔雷之鳞（修模绑骨后）_by_鸣潮_0dad53a52ae6b9cf59378431c0a072f7/鸣潮_朔雷之鳞(180cm).pmx",
        "scale": 0.17,
    },
    {
        "id": "lion",
        "name": "栄光獅像",
        "tier": "elite",
        "pmx": "enemies/22_荣耀狮像（修模绑骨后）_by_鸣潮_86d5f65e6b7f12d2c64fcdb2266e9fb0/荣耀狮像_IK改.pmx",
        "scale": 0.18,
    },
    {
        "id": "gorilla",
        "name": "飛廉の猩",
        "tier": "elite",
        "pmx": "enemies/中ボス/29_飞廉之猩（修模绑骨后）_by_鸣潮_b1727d4f241a6d0e4b0cd312293410ed/飞廉之猩2.10.pmx",
        "scale": 0.21,
    },
    {
        "id": "dragon",
        "name": "嘆息古龍",
        "tier": "elite",
        "pmx": "enemies/中ボス/28_叹息古龙（修模绑骨后）_by_鸣潮_603ae949cc0704c8e64b05ca67ffaf8c/鸣潮_叹息古龙(0.25x).pmx",
        "scale": 0.135,
        "y_base": 0.0,
    },
    # Final bosses
    {
        "id": "thundering",
        "name": "雲閃の鱗",
        "tier": "boss",
        "pmx": "enemies/ラスボス/24_云闪之鳞_by_鸣潮_df204487a3c718297441d77f8c9e14ac/云闪之鳞/云闪之鳞_01.pmx",
        "scale": 0.18,
    },
    {
        "id": "dreamless",
        "name": "無妄者",
        "tier": "boss",
        "pmx": "enemies/ラスボス/25_无妄者（修模绑骨后_by_鸣潮_6aeeb3d748b30d7db717dae1751af4b7/鸣潮_无妄者.pmx",
        "scale": 0.16,
        "y_base": -1.0,
    },
]

# Canonical bones mapped from MMD names (checked in priority order)
CANON_ORDER = [
    ("hips", ["腰", "下半身", "センター", "グルーブ"], None),
    ("spine", ["上半身"], "hips"),
    ("chest", ["上半身2", "上半身1", "胸"], "spine"),
    ("neck", ["首"], "chest"),
    ("head", ["頭"], "neck"),
    ("shoulder.L", ["左肩", "左肩C"], "chest"),
    ("upperarm.L", ["左腕"], "shoulder.L"),
    ("forearm.L", ["左ひじ"], "upperarm.L"),
    ("hand.L", ["左手首"], "forearm.L"),
    ("shoulder.R", ["右肩", "右肩C"], "chest"),
    ("upperarm.R", ["右腕"], "shoulder.R"),
    ("forearm.R", ["右ひじ"], "upperarm.R"),
    ("hand.R", ["右手首"], "forearm.R"),
    ("thigh.L", ["左足"], "hips"),
    ("shin.L", ["左ひざ"], "thigh.L"),
    ("foot.L", ["左足首"], "shin.L"),
    ("thigh.R", ["右足"], "hips"),
    ("shin.R", ["右ひざ"], "thigh.R"),
    ("foot.R", ["右足首"], "shin.R"),
]

SKIP_MAT_KEYWORDS = ("附加表情", "bqb", "emo", "cheek_00", "5xing", "6xing", "xing 5", "starby", "heartby")


# ---------------------------------------------------------------- PMX reader
def parse_pmx(path):
    with open(path, "rb") as f:
        data = f.read()
    pos = 0
    if data[0:4] != b"PMX ":
        raise ValueError(f"Not PMX: {path}")
    pos = 8
    gc = data[pos]
    pos += 1
    g = list(data[pos : pos + gc])
    pos += gc
    enc = "utf-16-le" if g[0] == 0 else "utf-8"
    add_uv = g[1]
    v_sz, t_sz, m_sz, b_sz, mo_sz, rb_sz = g[2:8]
    u_fmt = {1: "<B", 2: "<H", 4: "<i"}
    s_fmt = {1: "<b", 2: "<h", 4: "<i"}

    def txt():
        nonlocal pos
        n = struct.unpack_from("<i", data, pos)[0]
        pos += 4
        s = data[pos : pos + n].decode(enc, errors="replace")
        pos += n
        return s

    name_jp = txt()
    name_en = txt()
    txt()
    txt()

    vc = struct.unpack_from("<i", data, pos)[0]
    pos += 4
    verts = []
    b_unpack = struct.Struct(s_fmt[b_sz]).unpack_from
    for _ in range(vc):
        x, y, z, nx, ny, nz, u, v = struct.unpack_from("<8f", data, pos)
        pos += 32 + 16 * add_uv
        wt = data[pos]
        pos += 1
        if wt == 0:
            b0 = b_unpack(data, pos)[0]
            pos += b_sz
            weights = [(b0, 1.0)]
        elif wt == 1:
            b0 = b_unpack(data, pos)[0]
            b1 = b_unpack(data, pos + b_sz)[0]
            pos += b_sz * 2
            w0 = struct.unpack_from("<f", data, pos)[0]
            pos += 4
            weights = [(b0, w0), (b1, 1.0 - w0)]
        elif wt in (2, 4):
            bs = [b_unpack(data, pos + k * b_sz)[0] for k in range(4)]
            pos += b_sz * 4
            ws = struct.unpack_from("<4f", data, pos)
            pos += 16
            weights = list(zip(bs, ws))
        elif wt == 3:
            b0 = b_unpack(data, pos)[0]
            b1 = b_unpack(data, pos + b_sz)[0]
            pos += b_sz * 2
            w0 = struct.unpack_from("<f", data, pos)[0]
            pos += 40
            weights = [(b0, w0), (b1, 1.0 - w0)]
        else:
            raise ValueError(f"Unknown weight type {wt}")
        pos += 4  # edge
        verts.append(((x, y, z), (nx, ny, nz), (u, 1.0 - v), weights))

    ic = struct.unpack_from("<i", data, pos)[0]
    pos += 4
    idxs = struct.unpack_from("<" + str(ic) + u_fmt[v_sz][1], data, pos)
    pos += ic * v_sz

    tc = struct.unpack_from("<i", data, pos)[0]
    pos += 4
    texs = [txt() for _ in range(tc)]

    mc = struct.unpack_from("<i", data, pos)[0]
    pos += 4
    t_unpack = struct.Struct(s_fmt[t_sz]).unpack_from
    mats = []
    for _ in range(mc):
        mn = txt()
        mne = txt()
        diff = struct.unpack_from("<4f", data, pos)
        pos += 16
        pos += 12 + 4 + 12  # spec + specp + amb
        flag = data[pos]
        pos += 1
        pos += 16 + 4  # edge
        ti = t_unpack(data, pos)[0]
        pos += t_sz
        pos += t_sz + 1  # sphere
        tf = data[pos]
        pos += 1
        pos += 1 if tf == 1 else t_sz
        txt()
        fc = struct.unpack_from("<i", data, pos)[0]
        pos += 4
        mats.append(
            {
                "name": mn,
                "diffuse": diff,
                "flag": flag,
                "tex": texs[ti] if 0 <= ti < len(texs) else None,
                "face_vert_count": fc,
            }
        )

    bc = struct.unpack_from("<i", data, pos)[0]
    pos += 4
    bones = []
    for _ in range(bc):
        bn = txt()
        bne = txt()
        bx, by, bz = struct.unpack_from("<3f", data, pos)
        pos += 12
        parent = b_unpack(data, pos)[0]
        pos += b_sz + 4
        flag = struct.unpack_from("<H", data, pos)[0]
        pos += 2
        pos += b_sz if (flag & 0x0001) else 12
        if flag & (0x0100 | 0x0200):
            pos += b_sz + 4
        if flag & 0x0400:
            pos += 12
        if flag & 0x0800:
            pos += 24
        if flag & 0x2000:
            pos += 4
        if flag & 0x0020:
            pos += b_sz + 8
            links = struct.unpack_from("<i", data, pos)[0]
            pos += 4
            for _ in range(links):
                pos += b_sz
                lim = data[pos]
                pos += 1
                if lim:
                    pos += 24
        bones.append({"name": bn, "name_en": bne, "pos": (bx, by, bz), "parent": parent})

    return {"name": name_jp or name_en, "verts": verts, "idxs": idxs, "mats": mats, "bones": bones}


# ---------------------------------------------------------------- texture lookup
def build_tex_index(base_dir):
    by_rel = {}
    by_name = {}
    for root, _, files in os.walk(base_dir):
        for f in files:
            full = os.path.join(root, f)
            rel = os.path.relpath(full, base_dir).replace("\\", "/").lower()
            by_rel[rel] = full
            by_name.setdefault(f.lower(), full)
    return by_rel, by_name


def find_tex(by_rel, by_name, tex_rel):
    if not tex_rel:
        return None
    norm = tex_rel.replace("\\", "/").lstrip("./").lower()
    if norm in by_rel:
        return by_rel[norm]
    base = os.path.basename(norm)
    return by_name.get(base)


def load_resized_image(path, max_dim, img_cache):
    if path in img_cache:
        return img_cache[path]
    img = bpy.data.images.load(path, check_existing=True)
    w, h = img.size[0], img.size[1]
    if max(w, h) > max_dim and w > 0 and h > 0:
        if w >= h:
            nw, nh = max_dim, max(1, round(h * max_dim / w))
        else:
            nh, nw = max_dim, max(1, round(w * max_dim / h))
        img.scale(nw, nh)
    # Check if image actually uses alpha (< 0.98)
    has_alpha = False
    if img.channels == 4:
        # sample pixels via slice step for speed
        px = img.pixels[:]
        for a in px[3::16]:
            if a < 0.97:
                has_alpha = True
                break
    try:
        img.pack()
    except Exception:
        pass
    img_cache[path] = (img, has_alpha)
    return img, has_alpha


# ---------------------------------------------------------------- mesh + armature
def reset_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.context.scene.render.fps = 30


def build_model(entry, is_playable):
    reset_scene()
    pmx_path = os.path.join(SRC_ROOT, entry["pmx"])
    pmx = parse_pmx(pmx_path)
    base_dir = os.path.dirname(pmx_path)
    by_rel, by_name = build_tex_index(base_dir)

    s = entry["scale"]
    y_base = entry.get("y_base", None)
    if y_base is None:
        # Ground model gently using foot ankle height or min vertex y near 0
        min_y = min(v[0][1] for v in pmx["verts"])
        y_base = min_y if abs(min_y) < 1.0 else 0.0

    # Map PMX bone index -> canonical bone name
    pmx_bones = pmx["bones"]
    name_to_idx = {}
    for idx, b in enumerate(pmx_bones):
        name_to_idx.setdefault(b["name"], idx)

    canon_pmx_idx = {}
    canon_parent = {}
    for cname, cands, cparent in CANON_ORDER:
        canon_parent[cname] = cparent
        for cand in cands:
            if cand in name_to_idx:
                canon_pmx_idx[cname] = name_to_idx[cand]
                break

    idx_to_canon = {idx: cname for cname, idx in canon_pmx_idx.items()}
    bone_remap = {}
    for i in range(len(pmx_bones)):
        cur = i
        seen = set()
        mapped = "hips"
        while cur >= 0 and cur < len(pmx_bones) and cur not in seen:
            seen.add(cur)
            if cur in idx_to_canon:
                mapped = idx_to_canon[cur]
                break
            cur = pmx_bones[cur]["parent"]
        bone_remap[i] = mapped

    # Build mesh skipping hidden expression/emoji materials
    verts = pmx["verts"]
    idxs = pmx["idxs"]
    mats = pmx["mats"]

    used_mats = []
    face_mat_idx = []
    faces = []
    offset = 0
    for m in mats:
        fc = m["face_vert_count"]
        mname_l = m["name"].lower()
        tex_l = (m["tex"] or "").lower()
        skip = m["diffuse"][3] <= 0.01 or fc == 0 or any(k in mname_l or k in tex_l for k in SKIP_MAT_KEYWORDS)
        if not skip:
            mi = len(used_mats)
            used_mats.append(m)
            for t in range(offset, offset + fc, 3):
                i0, i1, i2 = idxs[t], idxs[t + 1], idxs[t + 2]
                if i0 != i1 and i1 != i2 and i2 != i0:
                    # Reverse winding for RH Blender coords (x, z, y)
                    faces.append((i0, i2, i1))
                    face_mat_idx.append(mi)
        offset += fc

    # Compact only referenced vertices
    ref_map = {}
    compact_verts = []
    compact_faces = []
    for f0, f1, f2 in faces:
        nf = []
        for vi in (f0, f1, f2):
            if vi not in ref_map:
                ref_map[vi] = len(compact_verts)
                compact_verts.append(vi)
            nf.append(ref_map[vi])
        compact_faces.append(tuple(nf))

    co_list = [((verts[vi][0][0]) * s, (verts[vi][0][2]) * s, (verts[vi][0][1] - y_base) * s) for vi in compact_verts]

    me = bpy.data.meshes.new(entry["id"])
    me.from_pydata(co_list, [], compact_faces)
    obj = bpy.data.objects.new(entry["id"], me)
    bpy.context.scene.collection.objects.link(obj)

    # Assign materials + UVs
    max_tex = 768 if is_playable else 512
    img_cache = {}
    for m in used_mats:
        bm = bpy.data.materials.new(m["name"])
        bm.use_nodes = True
        bm.use_backface_culling = not bool(m["flag"] & 0x01)
        nt = bm.node_tree
        bsdf = nt.nodes.get("Principled BSDF")
        bsdf.inputs["Roughness"].default_value = 0.78
        if "Specular IOR Level" in bsdf.inputs:
            bsdf.inputs["Specular IOR Level"].default_value = 0.08
        diff = m["diffuse"]
        bsdf.inputs["Base Color"].default_value = (diff[0], diff[1], diff[2], 1.0)
        tex_path = find_tex(by_rel, by_name, m["tex"])
        if tex_path:
            img, has_alpha = load_resized_image(tex_path, max_tex, img_cache)
            tex_node = nt.nodes.new("ShaderNodeTexImage")
            tex_node.image = img
            nt.links.new(tex_node.outputs["Color"], bsdf.inputs["Base Color"])
            if has_alpha or diff[3] < 0.99 or "+" in m["name"]:
                nt.links.new(tex_node.outputs["Alpha"], bsdf.inputs["Alpha"])
                bm.blend_method = "BLEND" if (diff[3] < 0.99 or "+" in m["name"] or "hair" in m["name"].lower()) else "CLIP"
        elif diff[3] < 0.99:
            bsdf.inputs["Alpha"].default_value = diff[3]
            bm.blend_method = "BLEND"
        me.materials.append(bm)

    for poly, mi in zip(me.polygons, face_mat_idx):
        poly.material_index = mi
        poly.use_smooth = True

    uv_layer = me.uv_layers.new(name="UVMap")
    for poly in me.polygons:
        for li in poly.loop_indices:
            vi = compact_verts[me.loops[li].vertex_index]
            uv_layer.data[li].uv = verts[vi][2]

    # Canonical vertex groups
    present_canons = [c for c, _, _ in CANON_ORDER if c in canon_pmx_idx]
    if "hips" not in present_canons:
        present_canons.insert(0, "hips")
    vgroups = {c: obj.vertex_groups.new(name=c) for c in present_canons}
    for new_vi, old_vi in enumerate(compact_verts):
        acc = {}
        for bi, w in verts[old_vi][3]:
            if w <= 0.001 or bi < 0:
                continue
            cname = bone_remap.get(bi, "hips")
            if cname not in vgroups:
                cname = "hips"
            acc[cname] = acc.get(cname, 0.0) + w
        tot = sum(acc.values())
        if tot <= 0.0001:
            vgroups["hips"].add([new_vi], 1.0, "REPLACE")
        else:
            for cname, w in acc.items():
                vgroups[cname].add([new_vi], w / tot, "REPLACE")

    # Optional decimate for smooth 60fps WebGL
    target_tris = 32000 if is_playable else (18000 if entry.get("tier") != "normal" else 10000)
    tri_count = len(me.polygons)
    if tri_count > target_tris:
        dec = obj.modifiers.new("dec", "DECIMATE")
        dec.ratio = max(0.25, target_tris / tri_count)
        bpy.context.view_layer.objects.active = obj
        obj.select_set(True)
        bpy.ops.object.modifier_apply(modifier=dec.name)

    # Build canonical Armature
    def pmx_to_bl(p):
        return Vector((p[0] * s, p[2] * s, (p[1] - y_base) * s))

    canon_pos = {}
    for c in present_canons:
        if c in canon_pmx_idx:
            canon_pos[c] = pmx_to_bl(pmx_bones[canon_pmx_idx[c]]["pos"])
        else:
            canon_pos[c] = Vector((0, 0, 0.9))

    # Reasonable tail targets
    tail_targets = {
        "hips": "spine",
        "spine": "chest",
        "chest": "neck",
        "neck": "head",
        "shoulder.L": "upperarm.L",
        "upperarm.L": "forearm.L",
        "forearm.L": "hand.L",
        "shoulder.R": "upperarm.R",
        "upperarm.R": "forearm.R",
        "forearm.R": "hand.R",
        "thigh.L": "shin.L",
        "shin.L": "foot.L",
        "thigh.R": "shin.R",
        "shin.R": "foot.R",
    }

    bpy.ops.object.armature_add(enter_editmode=True, location=(0, 0, 0))
    arm = bpy.context.view_layer.objects.active
    arm.name = f"{entry['id']}_rig"
    eb = arm.data.edit_bones
    eb.remove(eb[0])
    for c in present_canons:
        h = canon_pos[c]
        tc = tail_targets.get(c)
        if tc and tc in canon_pos and (canon_pos[tc] - h).length > 0.01:
            t = canon_pos[tc]
        elif c == "head":
            t = h + Vector((0, 0, 0.25))
        elif c.startswith("foot"):
            t = h + Vector((0, -0.14, -0.05))
        elif c.startswith("hand"):
            sign = 1 if c.endswith(".L") else -1
            t = h + Vector((sign * 0.1, 0, -0.08))
        else:
            t = h + Vector((0, 0, 0.18))
        b = eb.new(c)
        b.head = h
        b.tail = t
        b.roll = 0

    for c, _, cparent in CANON_ORDER:
        if c in eb and cparent and cparent in eb:
            eb[c].parent = eb[cparent]
        elif c in eb and c != "hips" and "hips" in eb:
            # Walk up to nearest existing parent
            p = cparent
            while p and p not in eb:
                p = canon_parent.get(p)
            if p and p in eb:
                eb[c].parent = eb[p]
            else:
                eb[c].parent = eb["hips"]
    bpy.ops.object.mode_set(mode="OBJECT")

    obj.parent = arm
    mod = obj.modifiers.new("rig", "ARMATURE")
    mod.object = arm

    # Measure A-pose angle on upperarm.L so idle/run/attacks align nicely
    arm_drop_deg = 0.0
    if "upperarm.L" in canon_pos and "forearm.L" in canon_pos:
        dv = canon_pos["forearm.L"] - canon_pos["upperarm.L"]
        # angle below horizontal in XZ plane (positive = pointing down)
        a_deg = math.degrees(math.atan2(-dv.z, max(0.01, abs(dv.x))))
        # hero.glb rest arm was ~73 deg down; PMX is typically ~33-45 deg down
        arm_drop_deg = max(0.0, 68.0 - a_deg)

    build_animations(arm, is_playable, arm_drop_deg)
    return obj, arm


def build_animations(arm, is_playable, arm_drop_deg):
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
        return [(a, d if a == "x" else -d) for a, d in spec]

    def key(frame, pose, hips_off=(0, 0, 0)):
        for p in pb:
            p.rotation_quaternion = Quaternion()
            p.location = (0, 0, 0)
        for name, spec in pose.items():
            if name.endswith(".*"):
                base = name[:-2]
                if f"{base}.L" in pb:
                    pb[f"{base}.L"].rotation_quaternion = q_world(f"{base}.L", spec)
                if f"{base}.R" in pb:
                    pb[f"{base}.R"].rotation_quaternion = q_world(f"{base}.R", mirror(spec))
            elif name in pb:
                pb[name].rotation_quaternion = q_world(name, spec)
        if "hips" in pb:
            pb["hips"].location = rest["hips"].inverted() @ Vector(hips_off)
        for p in pb:
            p.keyframe_insert("rotation_quaternion", frame=frame)
            p.keyframe_insert("location", frame=frame)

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

    drop = arm_drop_deg
    # Positive Y rotates +X (left arm) downward toward -Z; mirror() negates Y for right arm.
    A_ARMS = {"upperarm.*": [("y", drop - 6)], "forearm.*": [("x", -10)]}

    # idle
    idle = []
    for i, t in enumerate((0, 0.5, 1)):
        b = math.sin(t * math.pi)
        idle.append((1 + i * 30, merge(A_ARMS, {"chest": [("x", -2 + b * 2)], "head": [("x", -b * 1.5), ("z", b * 2.5)], "upperarm.*": [("x", b * 2.5)]}), (0, 0, -b * 0.012)))
    action("idle", idle)

    # run
    run = []
    for i in range(5):
        ph = i / 4 * math.tau
        s = math.sin(ph)
        c = math.cos(ph)
        pose = {
            "spine": [("x", 10), ("z", s * 5)],
            "chest": [("x", 4), ("z", -s * 8)],
            "head": [("x", -10)],
            "thigh.L": [("x", -s * 38 - 6)],
            "thigh.R": [("x", s * 38 - 6)],
            "shin.L": [("x", 22 + max(0, c) * 52)],
            "shin.R": [("x", 22 + max(0, -c) * 52)],
            "upperarm.L": [("y", drop - 8), ("x", s * 34)],
            "upperarm.R": [("y", -drop + 8), ("x", -s * 34)],
            "forearm.*": [("x", -55)],
        }
        run.append((1 + i * 5, pose, (0, 0, -0.025 + abs(c) * 0.045)))
    action("run", run)

    if is_playable:
        tuck = {"thigh.*": [("x", -48)], "shin.*": [("x", 80)], "upperarm.*": [("y", drop - 25), ("x", -15)], "forearm.*": [("x", -35)], "spine": [("x", 8)]}
        action("jump", [(1, tuck, (0, 0, 0)), (10, tuck, (0, 0, 0))])

        dash = {"spine": [("x", 26)], "chest": [("x", 8)], "head": [("x", -22)], "thigh.L": [("x", -26)], "thigh.R": [("x", 32)], "shin.*": [("x", 35)], "upperarm.*": [("y", drop - 12), ("x", 48)], "forearm.*": [("x", -18)]}
        action("dash", [(1, dash, (0, 0, -0.06)), (10, dash, (0, 0, -0.06))])

        stance = {"thigh.L": [("x", -20)], "thigh.R": [("x", 16)], "shin.*": [("x", 24)], "spine": [("x", 8)]}
        action("attack1", [
            (1, merge(stance, {"chest": [("z", -32)], "upperarm.R": [("y", -drop + 55), ("z", -38)], "forearm.R": [("x", -28)], "upperarm.L": [("y", drop - 20)]}), (0, 0, -0.04)),
            (5, merge(stance, {"chest": [("z", 34)], "upperarm.R": [("y", -drop + 65), ("z", 68)], "forearm.R": [("x", -5)], "upperarm.L": [("y", drop - 30)]}), (0, 0, -0.06)),
            (14, merge(stance, {"chest": [("z", 18)], "upperarm.R": [("y", -drop + 40), ("z", 35)], "forearm.R": [("x", -18)], "upperarm.L": [("y", drop - 18)]}), (0, 0, -0.04)),
        ])
        action("attack2", [
            (1, merge(stance, {"chest": [("z", 36)], "upperarm.R": [("y", -drop + 25), ("z", 74)], "forearm.R": [("x", -64)], "upperarm.L": [("y", drop - 18)]}), (0, 0, -0.05)),
            (5, merge(stance, {"chest": [("z", -36)], "upperarm.R": [("y", -drop + 80), ("z", -46)], "forearm.R": [("x", -10)], "upperarm.L": [("y", drop - 25)]}), (0, 0, -0.02)),
            (14, merge(stance, {"chest": [("z", -18)], "upperarm.R": [("y", -drop + 55), ("z", -26)], "forearm.R": [("x", -18)], "upperarm.L": [("y", drop - 15)]}), (0, 0, -0.03)),
        ])
        action("attack3", [
            (1, merge(stance, {"spine": [("x", -10)], "upperarm.*": [("x", -145), ("y", drop * 0.4)], "forearm.*": [("x", -20)]}), (0, 0, 0.03)),
            (6, merge(stance, {"spine": [("x", 28)], "chest": [("x", 8)], "upperarm.*": [("x", -35), ("y", drop * 0.4)], "forearm.*": [("x", -5)]}), (0, 0, -0.14)),
            (18, merge(stance, {"spine": [("x", 20)], "upperarm.*": [("x", -25), ("y", drop * 0.4)], "forearm.*": [("x", -15)]}), (0, 0, -0.10)),
        ])
        spin = []
        for i in range(5):
            spin.append((1 + i * 5, {"hips": [("z", -i * 90)], "upperarm.*": [("y", drop - 65)], "forearm.*": [("x", -5)], "thigh.*": [("x", -12)], "shin.*": [("x", 22)]}, (0, 0, -0.06)))
        action("skill", spin)
        action("hit", [
            (1, merge(A_ARMS, {"spine": [("x", -16)], "head": [("x", 12)], "upperarm.*": [("x", 20)]}), (0, 0.04, -0.02)),
            (10, A_ARMS, (0, 0, 0)),
        ])
    else:
        # Enemy attack + hit
        action("attack", [
            (1, merge(A_ARMS, {"spine": [("x", -14)], "chest": [("z", -20)], "upperarm.*": [("x", -85), ("y", -drop * 0.3)]}), (0, 0.06, 0)),
            (7, merge(A_ARMS, {"spine": [("x", 28)], "chest": [("z", 22)], "upperarm.*": [("x", -15), ("y", -drop * 0.3)]}), (0, -0.12, -0.04)),
            (16, A_ARMS, (0, 0, 0)),
        ])
        action("hit", [
            (1, merge(A_ARMS, {"spine": [("x", -18)], "head": [("x", 15)]}), (0, 0.05, -0.02)),
            (10, A_ARMS, (0, 0, 0)),
        ])


def render_portrait(arm, obj, out_png):
    scene = bpy.context.scene
    # Evaluate frame 1 of idle so arms hang naturally in portrait
    idle_act = bpy.data.actions.get("idle")
    if idle_act:
        arm.animation_data.action = idle_act
        scene.frame_set(1)
        bpy.context.view_layer.update()

    head_bone = arm.data.bones.get("head")
    target_z = (head_bone.head_local.z + 0.02) if head_bone else 1.50

    cam_data = bpy.data.cameras.new("portrait_cam")
    cam_data.lens = 68
    cam = bpy.data.objects.new("portrait_cam", cam_data)
    scene.collection.objects.link(cam)
    cam.location = Vector((0.14, -0.78, target_z + 0.02))
    direction = Vector((0.0, 0.0, target_z - 0.02)) - cam.location
    cam.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()
    scene.camera = cam

    scene.render.engine = "BLENDER_WORKBENCH"
    scene.display.shading.light = "STUDIO"
    scene.display.shading.color_type = "TEXTURE"
    scene.display.shading.show_specular_highlight = False
    scene.render.film_transparent = True
    scene.render.resolution_x = 256
    scene.render.resolution_y = 256
    scene.render.image_settings.file_format = "PNG"
    scene.render.image_settings.color_mode = "RGBA"
    scene.render.filepath = out_png
    bpy.ops.render.render(write_still=True)

    arm.animation_data.action = None
    bpy.data.objects.remove(cam, do_unlink=True)
    bpy.data.cameras.remove(cam_data)


def export_glb(objs, out_path):
    bpy.ops.object.select_all(action="DESELECT")
    for o in objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    os.makedirs(os.path.dirname(out_path), exist_ok=True)
    bpy.ops.export_scene.gltf(
        filepath=out_path,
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
    print(f"WROTE {out_path} ({os.path.getsize(out_path) / 1024:.1f} KB)")


def process_one(entry, is_playable):
    obj, arm = build_model(entry, is_playable)
    if is_playable:
        portrait_path = os.path.join(OUT_ROOT, "portraits", f"{entry['id']}.png")
        os.makedirs(os.path.dirname(portrait_path), exist_ok=True)
        render_portrait(arm, obj, portrait_path)
        out_glb = os.path.join(OUT_ROOT, "models/characters", f"{entry['id']}.glb")
    else:
        out_glb = os.path.join(OUT_ROOT, "models/enemies", f"{entry['id']}.glb")
    export_glb([obj, arm], out_glb)


def main():
    argv = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []
    parser = argparse.ArgumentParser()
    parser.add_argument("--test", action="store_true")
    parser.add_argument("--all", action="store_true")
    parser.add_argument("--only", type=str, default="")
    args = parser.parse_args(argv)

    if args.test:
        process_one(PLAYABLE_DEFS[0], True)
        process_one(ENEMY_DEFS[0], False)
        return

    if args.only:
        targets = set(args.only.split(","))
        for e in PLAYABLE_DEFS:
            if e["id"] in targets:
                process_one(e, True)
        for e in ENEMY_DEFS:
            if e["id"] in targets:
                process_one(e, False)
        return

    if args.all:
        for e in PLAYABLE_DEFS:
            process_one(e, True)
        for e in ENEMY_DEFS:
            process_one(e, False)


if __name__ == "__main__":
    main()
