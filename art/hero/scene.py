"""
Сцена hero: четыре башни-суперкомпьютера в одном пространстве. Модель, материалы,
свет, камера, рендер и слои для интерактива одним скриптом.

Запуск (без окна):
  blender -b --factory-startup -P art/hero/scene.py -- --out /abs/dir \
      --res 2560x1440 --samples 256 [--device GPU|CPU] [--border x0,y0,x1,y1] [--blend /abs/scene.blend]

В папку --out ложатся:
  beauty.png  кадр как есть, для сверки (AgX, 16 бит);
  dim.png     тот же кадр с приглушённым светом продукта: стойки на LEVELS["racks"][0],
              каналы данных и подсветка на LEVELS["chan"][0] от обычной яркости;
  racks.png   dim, но стойки на пике LEVELS["racks"][1];
  chan.png    dim, но каналы и подсветка на пике LEVELS["chan"][1];
  depth.png   обратная глубина DEPTH_NEAR / z, без цветокоррекции;
  nostudio.png, nosky.png    dim без студийного света башен и без света неба;
  normal.png  нормали поверхностей, из -1..1 в 0..1;
  scene.json  камера, прямоугольники башен на кадре, трассы в полу.
Браузер смешивает dim с разницами (racks - dim) и (chan - dim): индикаторы мигают, по
каналам идут пакеты, башня под курсором разгорается. Всё это без 3D в реальном времени.

Единицы — метры. Камера в начале координат на высоте глаз, смотрит вдоль +Y; вертикали
прямые за счёт сдвига объектива.
"""

import argparse
import glob
import json
import math
import os
import sys
import tempfile
import time

import bmesh
import bpy
import numpy as np
from mathutils import Matrix, Vector

# --------------------------------------------------------------------------- #
# Параметры запуска                                                            #
# --------------------------------------------------------------------------- #

argv = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []
ap = argparse.ArgumentParser()
ap.add_argument("--out", default=os.path.abspath("hero-out"), help="папка для слоёв")
ap.add_argument("--res", default="2560x1440")
ap.add_argument("--samples", type=int, default=256)
ap.add_argument("--device", default="CPU")
ap.add_argument("--exposure", type=float, default=0.0)
ap.add_argument("--blend", default="")
ap.add_argument("--seed", type=int, default=11)
ap.add_argument("--haze", type=float, default=0.0,
                help="плотность дымки; 0 = воздух чистый (так и задумано: в дымке вокруг огней стоят ореолы)")
ap.add_argument("--sky", type=float, default=1.0, help="яркость неба")
ap.add_argument("--foot", type=float, default=1.0, help="яркость низкого софтбокса у основания башен")
ap.add_argument("--overscan", type=float, default=0.0625,
                help="запас по бокам под движение камеры, доля ширины кадра на сторону")
ap.add_argument("--no-render", action="store_true")
ap.add_argument("--border", default="", help="фрагмент кадра для быстрой пробы: x0,y0,x1,y1 в долях, от левого нижнего угла")
args = ap.parse_args(argv)

HERE = os.path.dirname(os.path.abspath(__file__))
TMP = tempfile.mkdtemp(prefix="bd-hero-")
OUT = os.path.abspath(args.out)
os.makedirs(OUT, exist_ok=True)
rng = np.random.default_rng(args.seed)


def hex_lin(h):
    """#RRGGBB (sRGB) -> линейный RGB"""
    h = h.lstrip("#")
    c = [int(h[i : i + 2], 16) / 255 for i in (0, 2, 4)]
    return tuple(((x + 0.055) / 1.055) ** 2.4 if x > 0.04045 else x / 12.92 for x in c)


EYE = 1.7  # высота глаз
LENS = 22.0
SENSOR = 36.0
HORIZON = 0.15  # где на кадре горизонт, доля высоты снизу
DEPTH_NEAR = 10.0  # depth.png хранит DEPTH_NEAR / z
# небо: (синус высоты над горизонтом, цвет). Широкий плавный спад, без резкой полосы у горизонта
SKY_STOPS = [
    (0.0, (0.2, 0.3, 0.56)),
    (0.045, (0.125, 0.195, 0.39)),
    (0.13, (0.056, 0.09, 0.195)),
    (0.27, (0.021, 0.035, 0.084)),
    (0.48, (0.0075, 0.0125, 0.033)),
    (1.0, (0.003, 0.005, 0.014)),
]
SKY_FOCUS = 3.0  # насколько небо темнеет в стороны от направления взгляда
# яркость световой группы в слоях: (приглушённо, пик), 1.0 = как в обычном кадре
LEVELS = {"racks": (0.25, 1.6), "chan": (0.5, 2.0)}
# низкий софтбокс у основания башни: стоит под боковым (тот начинается с 10 м), середина и высота, м
FOOT_MID, FOOT_H = 4.0, 12.0
# группы, которыми браузер управляет целиком: студийный свет башен (гаснет и зажигается)
# и небо (меняет оттенок и яркость)
SWITCH = ("studio", "sky")

# Слева направо в порядке меню. s — где центр башни на кадре (-1..1), d — глубина от камеры,
# rho — под каким углом башню видит камера (30° = утверждённый ракурс одной башни).
# Ближняя, дальняя, ближняя, дальняя: зигзаг в глубину даёт масштаб и ровный ритм по кадру.
# Цвет AIRUN взят из логотипа (#2650D8): тот же тон и та же насыщенность на полной яркости,
# иначе башня светила бы слабее соседних. white < 1 убавляет разбеливание её огней: синий
# логотипа насыщеннее цветов остальных продуктов, и разбелённым он уходил в сиреневый.
PRODUCTS = [
    {"id": "airun", "name": "AIRUN", "neon": "#2F60FF", "white": 0.4, "s": -0.52, "d": 58.0, "rho": 32.0, "figure": True},
    {"id": "arpa", "name": "ARPA", "neon": "#FFA51F", "s": -0.14, "d": 94.0, "rho": 27.0, "figure": False},
    {"id": "koloko", "name": "KOLOKO", "neon": "#12CFF0", "s": 0.2, "d": 68.0, "rho": 34.0, "figure": True},
    {"id": "jarat", "name": "JARAT", "neon": "#14E39A", "s": 0.56, "d": 98.0, "rho": 29.0, "figure": False},
]
FX = LENS / SENSOR  # фокус в долях ширины кадра
W_PX, H_PX = (int(v) for v in args.res.lower().split("x"))
W_R = int(round(W_PX * (1 + 2 * args.overscan) / 2)) * 2  # ширина рендера с запасом по бокам
FXR = FX * W_PX / W_R  # фокус в долях ширины рендера
BLUE_LUM = 0.187
for P in PRODUCTS:
    P["x"] = P["s"] * P["d"] * 0.5 / FX
    P["y"] = P["d"]
    P["yaw"] = math.radians(P["rho"]) - math.atan2(P["x"], P["y"])
    acc = np.array(hex_lin(P["neon"]), np.float32)
    P["accent"] = acc
    # для светящихся поверхностей цвет чуть разбелён: чистый неон в рендере «рвётся» в один канал
    wh = 0.14 * P.get("white", 1.0)
    P["soft"] = tuple(float(v) for v in acc * (1 - wh) + wh)
    # синий на глаз темнее янтарного и зелёного при той же энергии: подравниваем, но не до конца
    lum = float(acc @ np.array((0.2126, 0.7152, 0.0722), np.float32))
    P["gain"] = (BLUE_LUM / lum) ** 0.5

# --------------------------------------------------------------------------- #
# Сцена                                                                        #
# --------------------------------------------------------------------------- #

bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
col_env = bpy.data.collections.new("env")
scene.collection.children.link(col_env)
view_layer = scene.view_layers[0]
for g in (*LEVELS, *SWITCH):
    view_layer.lightgroups.add(name=g)

# --------------------------------------------------------------------------- #
# Сборка геометрии                                                             #
# --------------------------------------------------------------------------- #

# грани башни: (нормаль, касательная «вправо, если смотреть снаружи»)
FRONT, RIGHT, BACK, LEFT = 0, 1, 2, 3
FACES = [((0, -1), (1, 0)), ((1, 0), (0, 1)), ((0, 1), (-1, 0)), ((-1, 0), (0, -1))]


def fpos(face, u, d, z):
    """Точка на грани: u — вдоль грани, d — от оси башни наружу, z — высота"""
    n, t = FACES[face]
    return (t[0] * u + n[0] * d, t[1] * u + n[1] * d, z)


def fsize(face, su, sd, sz):
    return (su, sd, sz) if face in (FRONT, BACK) else (sd, su, sz)


class Builder:
    """Копит примитивы в одну сетку: один объект и один материал на группу деталей"""

    def __init__(self, uv=False):
        self.bm = bmesh.new()
        self.uv = self.bm.loops.layers.uv.new("UVMap") if uv else None

    def box(self, c, s, rz=0.0):
        m = Matrix.Translation(c) @ Matrix.Rotation(rz, 4, "Z") @ Matrix.Diagonal((s[0], s[1], s[2], 1.0))
        bmesh.ops.create_cube(self.bm, size=1.0, matrix=m)

    def fbox(self, face, u, d, z, su, sd, sz):
        self.box(fpos(face, u, d, z), fsize(face, su, sd, sz))

    def cyl(self, p0, p1, r, seg=14):
        p0, p1 = Vector(p0), Vector(p1)
        d = p1 - p0
        rot = Vector((0, 0, 1)).rotation_difference(d.normalized()).to_matrix().to_4x4()
        m = Matrix.Translation((p0 + p1) / 2) @ rot
        bmesh.ops.create_cone(
            self.bm, cap_ends=True, cap_tris=False, segments=seg, radius1=r, radius2=r, depth=d.length, matrix=m
        )

    def prism_x(self, yz, x0, x1):
        """Профиль в плоскости YZ, вытянутый вдоль X: плиты со скошенным верхом"""
        bm = self.bm
        a = [bm.verts.new((x0, y, z)) for y, z in yz]
        b = [bm.verts.new((x1, y, z)) for y, z in yz]
        n = len(yz)
        faces = [bm.faces.new(a), bm.faces.new(b[::-1])]
        for i in range(n):
            j = (i + 1) % n
            faces.append(bm.faces.new((a[j], a[i], b[i], b[j])))
        bmesh.ops.recalc_face_normals(bm, faces=faces)

    def sphere(self, c, r, seg=14):
        bmesh.ops.create_uvsphere(self.bm, u_segments=seg, v_segments=seg // 2, radius=r, matrix=Matrix.Translation(c))

    def quad(self, pts, uvs=None):
        vs = [self.bm.verts.new(p) for p in pts]
        f = self.bm.faces.new(vs)
        if self.uv is not None and uvs is not None:
            for loop, uv in zip(f.loops, uvs):
                loop[self.uv].uv = uv
        return f

    def fquad(self, face, u0, u1, z0, z1, d, uvrect=None):
        """Прямоугольник на грани, нормаль наружу"""
        pts = [fpos(face, u0, d, z0), fpos(face, u1, d, z0), fpos(face, u1, d, z1), fpos(face, u0, d, z1)]
        uvs = None
        if uvrect is not None:
            a0, b0, a1, b1 = uvrect
            uvs = [(a0, b0), (a1, b0), (a1, b1), (a0, b1)]
        return self.quad(pts, uvs)

    def finish(self, name, mat, col, bevel=0.0, seg=2, smooth=True, parent=None, group=""):
        bm = self.bm
        bm.normal_update()
        if smooth:
            for f in bm.faces:
                f.smooth = True
            lim = math.radians(35)
            for e in bm.edges:
                if len(e.link_faces) == 2:
                    e.smooth = e.calc_face_angle(0.0) < lim
        me = bpy.data.meshes.new(name)
        bm.to_mesh(me)
        bm.free()
        ob = bpy.data.objects.new(name, me)
        col.objects.link(ob)
        me.materials.append(mat)
        if bevel > 0:
            mod = ob.modifiers.new("bevel", "BEVEL")
            mod.width = bevel
            mod.segments = seg
            mod.limit_method = "ANGLE"
            mod.angle_limit = math.radians(40)
            mod.harden_normals = True
            mod.use_clamp_overlap = True
        if parent is not None:
            ob.parent = parent
        if group:
            ob.lightgroup = group
        return ob


# --------------------------------------------------------------------------- #
# Текстуры: стойки с индикаторами и световой канал данных                       #
# --------------------------------------------------------------------------- #


def np_image(name, arr):
    """numpy (H, W, 3), линейный свет, строка 0 сверху -> изображение Blender"""
    h, w, _ = arr.shape
    img = bpy.data.images.new(name, w, h, alpha=False, float_buffer=True)
    rgba = np.ones((h, w, 4), np.float32)
    rgba[..., :3] = arr[::-1]
    img.pixels.foreach_set(rgba.ravel())
    path = os.path.join(TMP, name + ".exr")
    img.filepath_raw = path
    img.file_format = "OPEN_EXR"
    img.save()
    bpy.data.images.remove(img)
    return bpy.data.images.load(path)


ATLAS_N = 8  # ячеек по стороне: 64 разные стойки
ATLAS_CELL = 256


def make_rack_atlas(key, accent, whiten=1.0):
    """Вид стоек за стеклом: тёмные лезвия серверов и мелкие индикаторы"""
    n, cs = ATLAS_N, ATLAS_CELL
    size = n * cs
    emit = np.zeros((size, size, 3), np.float32)
    base = np.full((size, size, 3), 0.008, np.float32)
    white = np.array((1.0, 1.0, 1.0), np.float32)
    green = np.array((0.15, 1.0, 0.4), np.float32)
    amber = np.array((1.0, 0.5, 0.1), np.float32)
    soft = accent * (1 - 0.2 * whiten) + 0.2 * whiten
    palette = [soft] * 7 + [white] * 2 + [green, amber]
    for cy in range(n):
        for cx in range(n):
            x0, y0 = cx * cs, cy * cs
            ncab = 3
            cw = cs // ncab
            # тихое свечение интерьера: стекло читается как окно, а не как чёрная плита
            grad = np.linspace(0.6, 1.0, cs, dtype=np.float32)[:, None, None]
            emit[y0 : y0 + cs, x0 : x0 + cs] += accent * 0.0011 * grad * (0.5 + rng.random())
            for c in range(ncab):
                ax = x0 + c * cw + 3
                aw = cw - 6
                base[y0 + 4 : y0 + cs - 4, ax : ax + aw] = 0.016 + rng.random() * 0.012
                dark = rng.random() < 0.14
                rows = int(rng.choice([16, 20, 24, 32]))
                rh = (cs - 12) / rows
                if rng.random() < 0.3 and not dark:
                    emit[y0 + 6 : y0 + cs - 6, ax + aw - 3 : ax + aw - 1] = soft * 0.3
                for r in range(rows):
                    ry0 = int(y0 + 6 + r * rh)
                    ry1 = int(y0 + 6 + (r + 1) * rh) - 1
                    if ry1 <= ry0:
                        continue
                    base[ry0:ry1, ax + 2 : ax + aw - 4] = 0.012 + rng.random() * 0.05
                    if dark or rng.random() < 0.2:
                        continue
                    ym = (ry0 + ry1) // 2
                    for k in range(int(rng.integers(1, 4))):
                        lx = ax + 5 + k * 4
                        col = palette[int(rng.integers(len(palette)))]
                        emit[ym : ym + 2, lx : lx + 2] = col * (0.35 + rng.random() * 0.65)
                    if rng.random() < 0.3:
                        for k in range(int(rng.integers(4, 14))):
                            if rng.random() < 0.7:
                                x = ax + 22 + k * 3
                                emit[ym : ym + 1, x : x + 2] = soft * (0.25 + 0.75 * rng.random())
                    if rng.random() < 0.05:
                        emit[ry0 + 1 : ry1 - 1, ax + 20 : ax + aw - 8] += soft * 0.07
    return np_image(f"rack_emit_{key}", emit), np_image(f"rack_base_{key}", base)


def make_spine_texture(key, soft):
    """Световой канал: ровное свечение. Пакеты по нему пускает браузер"""
    w, h = 64, 64
    v = np.full(h, 0.4, np.float32)
    # мягкий спад к краям канала
    x = np.linspace(-1, 1, w, dtype=np.float32)
    prof = (1 - np.abs(x) ** 3) * 0.85 + 0.15
    img = v[:, None, None] * prof[None, :, None] * np.array(soft, np.float32)[None, None, :]
    return np_image(f"spine_{key}", img.astype(np.float32))


# --------------------------------------------------------------------------- #
# Материалы                                                                    #
# --------------------------------------------------------------------------- #


def new_node(nt, *ids):
    for i in ids:
        try:
            return nt.nodes.new(i)
        except RuntimeError:
            continue
    raise RuntimeError(f"нет узла: {ids}")


def new_mat(name):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    nt = m.node_tree
    return m, nt, nt.nodes.get("Principled BSDF"), nt.nodes.get("Material Output")


def setv(node, name, value):
    node.inputs[name].default_value = value


def rough_noise(nt, bsdf, lo, hi, scale=0.6, stretch=(1, 1, 1), detail=5.0, bump=0.0):
    """Неровная шероховатость: без неё металл выглядит пластиком"""
    tc = nt.nodes.new("ShaderNodeTexCoord")
    mp = nt.nodes.new("ShaderNodeMapping")
    mp.inputs["Scale"].default_value = stretch
    nz = nt.nodes.new("ShaderNodeTexNoise")
    setv(nz, "Scale", scale)
    setv(nz, "Detail", detail)
    setv(nz, "Roughness", 0.62)
    mr = nt.nodes.new("ShaderNodeMapRange")
    for i, v in zip((1, 2, 3, 4), (0.32, 0.68, lo, hi)):
        mr.inputs[i].default_value = v
    nt.links.new(tc.outputs["Object"], mp.inputs["Vector"])
    nt.links.new(mp.outputs["Vector"], nz.inputs["Vector"])
    nt.links.new(nz.outputs[0], mr.inputs[0])
    nt.links.new(mr.outputs[0], bsdf.inputs["Roughness"])
    if bump > 0:
        bp = nt.nodes.new("ShaderNodeBump")
        setv(bp, "Strength", bump)
        setv(bp, "Distance", 0.01)
        nt.links.new(nz.outputs[0], bp.inputs["Height"])
        nt.links.new(bp.outputs[0], bsdf.inputs["Normal"])


def metal(name, base, lo, hi, scale=0.5, stretch=(1, 1, 0.12), metallic=1.0, bump=0.0, coat=0.0):
    m, nt, b, _ = new_mat(name)
    setv(b, "Base Color", (*base, 1))
    setv(b, "Metallic", metallic)
    if coat:
        setv(b, "Coat Weight", coat)
        setv(b, "Coat Roughness", 0.12)
    rough_noise(nt, b, lo, hi, scale=scale, stretch=stretch, bump=bump)
    return m


def emissive(name, color, strength):
    m, nt, b, _ = new_mat(name)
    setv(b, "Base Color", (0, 0, 0, 1))
    setv(b, "Emission Color", (*color, 1))
    setv(b, "Emission Strength", strength)
    return m


def make_materials():
    """Общие для всех башен: металл, стекло, служебные огни"""
    M = {}
    # обшивка: тёмная сталь, шероховатость «течёт» по вертикали, как потёки на фасаде
    M["clad"] = metal("clad", (0.06, 0.066, 0.078), 0.3, 0.52, scale=0.35, stretch=(1, 1, 0.1), bump=0.04)
    # каркас: светлее и глаже — на фасках собирает блик
    M["frame"] = metal("frame", (0.18, 0.19, 0.215), 0.2, 0.38, scale=0.8, stretch=(1, 1, 0.2))
    M["fine"] = metal("fine", (0.1, 0.105, 0.12), 0.3, 0.45, scale=2.0)
    M["steel"] = metal("steel", (0.42, 0.44, 0.47), 0.16, 0.34, scale=1.2, stretch=(1, 1, 0.05))
    # ядро и всё, что в тени за деталями
    M["core"] = metal("core", (0.012, 0.013, 0.016), 0.5, 0.7, metallic=0.0)
    # чёрное глянцевое стекло верхнего блока
    M["gloss"] = metal("gloss", (0.006, 0.007, 0.01), 0.04, 0.1, scale=0.2, metallic=0.0, coat=1.0)
    M["black"] = metal("black", (0.006, 0.006, 0.007), 0.6, 0.8, metallic=0.0)
    M["suit"] = metal("suit", (0.3, 0.31, 0.33), 0.7, 0.9, metallic=0.0)
    # боковые плиты: анодированный графит, чуть глаже обшивки, крупные разводы
    M["slab"] = metal("slab", (0.05, 0.055, 0.066), 0.24, 0.46, scale=0.22, stretch=(1, 1, 0.16), bump=0.03)
    # трафаретная краска надписи
    M["paint"] = metal("paint", (0.36, 0.38, 0.42), 0.5, 0.7, scale=3.0, metallic=0.0)

    # стекло дверец: прямое пропускание с тонировкой и френелевское отражение, без каустик
    m = bpy.data.materials.new("glass")
    m.use_nodes = True
    nt = m.node_tree
    out = nt.nodes.get("Material Output")
    nt.nodes.remove(nt.nodes.get("Principled BSDF"))
    tr = nt.nodes.new("ShaderNodeBsdfTransparent")
    setv(tr, "Color", (0.3, 0.34, 0.4, 1))
    gl = new_node(nt, "ShaderNodeBsdfGlossy", "ShaderNodeBsdfAnisotropic")
    setv(gl, "Color", (1, 1, 1, 1))
    setv(gl, "Roughness", 0.05)
    fr = nt.nodes.new("ShaderNodeFresnel")
    setv(fr, "IOR", 1.52)
    mix = nt.nodes.new("ShaderNodeMixShader")
    nt.links.new(fr.outputs[0], mix.inputs[0])
    nt.links.new(tr.outputs[0], mix.inputs[1])
    nt.links.new(gl.outputs[0], mix.inputs[2])
    nt.links.new(mix.outputs[0], out.inputs["Surface"])
    M["glass"] = m

    # нить в кабельных каналах пола: ровное тихое свечение, пакеты по ней пускает браузер
    M["thread"] = emissive("thread", (0.62, 0.74, 1.0), 1.5)
    M["warm"] = emissive("warm", (1.0, 0.66, 0.36), 9.0)
    M["white"] = emissive("white", (0.82, 0.9, 1.0), 26.0)
    M["red"] = emissive("red", (1.0, 0.04, 0.02), 90.0)
    return M



def product_materials(P):
    """Всё, что светится цветом продукта: стойки, канал данных, подсветка"""
    key, soft, g = P["id"], P["soft"], P["gain"]
    rack_emit, rack_base = make_rack_atlas(key, P["accent"], P.get("white", 1.0))
    spine_img = make_spine_texture(key, soft)
    M = {}
    # стойки за стеклом
    m, nt, b, _ = new_mat(f"rack_{key}")
    te = nt.nodes.new("ShaderNodeTexImage")
    te.image = rack_emit
    tb = nt.nodes.new("ShaderNodeTexImage")
    tb.image = rack_base
    nt.links.new(te.outputs["Color"], b.inputs["Emission Color"])
    setv(b, "Emission Strength", 42.0 * g)
    nt.links.new(tb.outputs["Color"], b.inputs["Base Color"])
    setv(b, "Metallic", 0.85)
    setv(b, "Roughness", 0.42)
    M["rack"] = m

    # канал данных
    m, nt, b, _ = new_mat(f"spine_{key}")
    ts = nt.nodes.new("ShaderNodeTexImage")
    ts.image = spine_img
    ts.extension = "EXTEND"
    setv(b, "Base Color", (0, 0, 0, 1))
    nt.links.new(ts.outputs["Color"], b.inputs["Emission Color"])
    setv(b, "Emission Strength", 10.0 * g)
    M["spine"] = m

    M["accent"] = emissive(f"accent_{key}", soft, 9.0 * g)
    M["glowin"] = emissive(f"glowin_{key}", soft, 0.5 * g)
    M["glowtop"] = emissive(f"glowtop_{key}", soft, 3.0 * g)
    return M


# --------------------------------------------------------------------------- #
# Башня                                                                        #
# --------------------------------------------------------------------------- #
# Монолит-машина: две массивные боковые плиты держат стопку вычислительных
# модулей; справа между модулями и плитой идёт световой канал данных.

HW, HD = 5.0, 4.0  # полуширина по фасаду и полуглубина корпуса
ZB = 1.1  # верх цоколя
ZS = 4.4  # верх сервисного яруса, отсюда идут модули
MH, MG = 3.3, 0.2  # высота модуля и зазор между модулями
NM = 9  # модулей
ZM = ZS + 0.2  # низ первого модуля
ZTOP = ZM + NM * (MH + MG) - MG  # верх последнего модуля, 35.9
ZSLAB = ZTOP + 1.3  # верх боковых плит
MX0, MX1 = -4.75, 3.15  # модули по фасаду
CX0, CX1 = 3.4, 4.3  # канал данных


PUSH = (0.0, 0.22, 0.0, 0.4, 0.1, 0.0, 1.15, 0.0, 0.24)  # на сколько модуль выдвинут из корпуса
LIVE = (1.0, 1.0, 0.55, 1.0, 0.8, 1.0, 1.0, 0.5, 1.0)  # доля работающих шкафов в модуле
PUSH_SHIFT = (0, 3, 5, 7)  # у каждой башни выдвинут свой модуль
FONT = None


def build_tower(idx, P, M):
    """Башня продукта P. Возвращает (коллекция, корень, объекты по именам)"""
    global FONT
    key = P["id"]
    col = bpy.data.collections.new(f"tower_{key}")
    scene.collection.children.link(col)
    root = bpy.data.objects.new(f"root_{key}", None)
    root.location = (P["x"], P["y"], 0.0)
    root.rotation_euler = (0, 0, P["yaw"])
    col.objects.link(root)
    M = {**M, **product_materials(P)}
    clad, frame, fine, steel = Builder(), Builder(), Builder(), Builder()
    core, slab, black, deck = Builder(), Builder(), Builder(), Builder()
    glass, rack, spine = Builder(), Builder(uv=True), Builder(uv=True)
    accent, glowin, white, red = Builder(), Builder(), Builder(), Builder()
    plate, glowtop, warm = Builder(), Builder(), Builder()

    # --- цоколь: плита, щель с подсветкой, вторая плита ----------------------
    clad.box((0, -0.2, 0.25), (14.6, 12.6, 0.5))
    accent.box((0, -0.2, 0.55), (12.34, 10.34, 0.1))
    core.box((0, -0.2, 0.55), (12.2, 10.2, 0.12))
    clad.box((0, -0.2, 0.85), (12.8, 10.8, 0.5))

    # --- боковые плиты со скошенным верхом -----------------------------------
    prof = [(-4.6, ZB), (4.25, ZB), (4.25, ZSLAB), (-2.7, ZSLAB), (-4.6, ZSLAB - 1.9)]
    slab.prism_x(prof, -5.95, -4.92)
    slab.prism_x(prof, 4.92, 5.95)
    # швы панелей на плитах и решётка охлаждения на левой (видимой) плите
    for i in range(NM + 1):
        z = ZM + i * (MH + MG) - MG / 2
        for x in (-5.955, 5.955):
            core.box((x, -0.175, z), (0.012, 8.84, 0.035))
    for z in np.arange(ZM + 0.2, ZTOP - 0.1, 0.22):
        fine.box((-5.99, 3.0, float(z)), (0.1, 1.5, 0.045))
    core.box((-5.94, 3.0, (ZM + ZTOP) / 2), (0.04, 1.62, ZTOP - ZM))

    # --- сервисный ярус: воздухозаборник за ламелями, слабый свет изнутри -----
    core.box((0, 0.1, (ZB + ZS) / 2), (9.84, 7.4, ZS - ZB))
    # светящаяся панель стоит перед корпусом с зазором: в одной плоскости с его стенкой рендер
    # показывает то панель, то стенку, и свет за ламелями пропадает целыми треугольниками
    glowin.box((-0.8, -3.66, (ZB + ZS) / 2), (7.6, 0.04, ZS - ZB - 0.5))
    for z in np.arange(ZB + 0.25, ZS - 0.15, 0.2):
        fine.box((-0.8, -3.92, float(z)), (7.95, 0.16, 0.04), )
    for x in (MX0 - 0.02, MX1 + 0.02, -0.8):
        frame.box((x, -3.95, (ZB + ZS) / 2), (0.2, 0.3, ZS - ZB))

    # --- модули: корпус, рамка, дверца, стойки за стеклом, поручень -----------
    cell = 1.0 / ATLAS_N
    mw = MX1 - MX0
    mc = (MX0 + MX1) / 2
    for i in range(NM):
        z0 = ZM + i * (MH + MG)
        z1 = z0 + MH
        zc = (z0 + z1) / 2
        push = PUSH[(i + PUSH_SHIFT[idx]) % 9]
        yf = -HD - push  # фасад модуля
        clad.box((mc, (yf + 0.4 + 3.8) / 2, zc), (mw, 3.8 - yf - 0.4, MH))
        bz = 0.24  # рамка
        frame.box((mc, yf + 0.2, z0 + bz / 2), (mw, 0.4, bz))
        frame.box((mc, yf + 0.2, z1 - bz / 2), (mw, 0.4, bz))
        for x in (MX0 + bz / 2, MX1 - bz / 2):
            frame.box((x, yf + 0.2, zc), (bz, 0.4, MH - 2 * bz))
        x0, x1 = MX0 + bz, MX1 - bz
        d0, d1 = z0 + bz, z1 - bz
        # три дверцы на модуль
        doors = 3
        dw = (x1 - x0) / doors
        cx, cy = int(rng.integers(ATLAS_N)), int(rng.integers(ATLAS_N))
        live = LIVE[(i + 2 * idx) % 9]
        for dn in range(doors):
            a0, a1 = x0 + dn * dw, x0 + (dn + 1) * dw
            if rng.random() < live:
                ucell = 1.35
                rack.quad(
                    [(a0, yf + 0.36, d0), (a1, yf + 0.36, d0), (a1, yf + 0.36, d1), (a0, yf + 0.36, d1)],
                    [
                        ((cx + dn * ucell) * cell, cy * cell),
                        ((cx + (dn + 1) * ucell) * cell, cy * cell),
                        ((cx + (dn + 1) * ucell) * cell, (cy + 1.5) * cell),
                        ((cx + dn * ucell) * cell, (cy + 1.5) * cell),
                    ],
                )
            else:
                core.box(((a0 + a1) / 2, yf + 0.33, zc), (dw, 0.05, d1 - d0))
            glass.quad([(a0, yf + 0.07, d0), (a1, yf + 0.07, d0), (a1, yf + 0.07, d1), (a0, yf + 0.07, d1)])
            # стойки шкафов между стеклом и серверами: при взгляде сбоку дают настоящую глубину
            for t in (1 / 3, 2 / 3):
                core.box((a0 + (a1 - a0) * t, yf + 0.22, zc), (0.07, 0.26, d1 - d0))
            if dn:
                frame.box((a0, yf + 0.1, zc), (0.09, 0.2, d1 - d0))
            # поручень-ручка: длинная стальная труба на кронштейнах
            hz = d0 + 0.55
            steel.cyl((a0 + 0.35, yf - 0.09, hz), (a1 - 0.35, yf - 0.09, hz), 0.035, seg=10)
            for hx in (a0 + 0.5, a1 - 0.5):
                fine.box((hx, yf - 0.04, hz), (0.05, 0.12, 0.05))
        if push > 0.8:
            # выдвинутый блок: из щели за ним идёт свет
            glowin.box((mc, -HD + 0.3, z1 + MG / 2), (mw - 0.4, 0.5, 0.05))
            glowin.box((mc, -HD + 0.3, z0 - MG / 2), (mw - 0.4, 0.5, 0.05))
        # шильдик модуля на нижней рамке
        plate.box((MX1 - 0.75, yf - 0.004, z0 + 0.12), (0.62, 0.012, 0.1))
        # торец левой плиты: сервисный лючок и огонёк на каждый модуль
        core.box((-5.44, -4.612, z0 + 1.1), (0.5, 0.02, 0.9))
        white.box((-5.44, -4.618, z0 + 1.72), (0.06, 0.02, 0.03))
        # индикатор состояния модуля на рамке
        white.box((MX0 + 0.12, yf - 0.005, z1 - 0.12), (0.1, 0.02, 0.035))
        accent.box((MX0 + 0.12, yf - 0.005, z1 - 0.55), (0.035, 0.02, 0.5))

    # --- канал данных: световая панель в нише между модулями и правой плитой --
    spine.quad(
        [(CX0, -3.62, ZB), (CX1, -3.62, ZB), (CX1, -3.62, ZSLAB - 0.9), (CX0, -3.62, ZSLAB - 0.9)],
        [(0, 0), (1, 0), (1, 1), (0, 1)],
    )
    clad.box(((MX1 + CX0) / 2, 0.0, (ZB + ZSLAB - 0.9) / 2), (CX0 - MX1, 7.9, ZSLAB - 0.9 - ZB))
    clad.box(((CX1 + 4.92) / 2, 0.0, (ZB + ZSLAB - 0.9) / 2), (4.92 - CX1, 7.9, ZSLAB - 0.9 - ZB))
    core.box(((CX0 + CX1) / 2, 0.3, (ZB + ZSLAB - 0.9) / 2), (CX1 - CX0, 7.6, ZSLAB - 0.9 - ZB))
    for i in range(NM + 1):
        z = ZM + i * (MH + MG) - MG / 2
        fine.box(((CX0 + CX1) / 2, -3.9, z), (CX1 - CX0 + 0.3, 0.12, 0.1))

    # --- верх: рёбра выхлопа между плитами, свет из глубины ------------------
    core.box((-0.9, 0.0, ZTOP + 0.25), (8.0, 7.9, 0.5))
    glowtop.box((-0.9, 0.0, ZTOP + 0.52), (7.6, 7.2, 0.04))
    for x in np.arange(MX0 + 0.1, MX1 + 0.05, 0.42):
        frame.box((float(x), 0.0, ZTOP + 0.85), (0.1, 7.9, 0.75))

    # --- сервисный мостик на уровне первого модуля и человек на нём ----------
    deck.box((-0.8, -5.0, ZS + 0.04), (8.6, 1.5, 0.1))
    for x in (-4.6, 3.0):
        frame.box((x, -4.7, ZS - 0.35), (0.14, 0.9, 0.5))
    for x in np.arange(-5.0, 3.41, 1.4):
        fine.box((float(x), -5.7, ZS + 0.62), (0.05, 0.05, 1.06))
    for z in (ZS + 1.14, ZS + 0.62):
        fine.box((-0.8, -5.7, z), (8.5, 0.045, 0.045))
    if P["figure"]:
        px, py, pz = -2.9, -5.05, ZS + 0.09
        for sgn in (-1, 1):
            black.box((px + sgn * 0.1, py, pz + 0.43), (0.15, 0.17, 0.86))
            black.box((px + sgn * 0.29, py, pz + 1.08), (0.1, 0.13, 0.62))
        black.box((px, py, pz + 1.16), (0.44, 0.24, 0.6))
        black.sphere((px, py, pz + 1.62), 0.115)
        # сервисная лампа над рабочим местом: единственный тёплый свет, по нему читается рост человека
        fine.box((px, -4.5, ZM + MH + MG / 2), (0.06, 1.0, 0.06))
        fine.box((px, -4.96, ZM + MH + MG / 2 - 0.02), (0.56, 0.2, 0.1))
        warm.box((px, -4.96, ZM + MH + MG / 2 - 0.075), (0.48, 0.12, 0.02))

    # заградительные огни на скосах плит: единственный красный в кадре
    red.sphere((-5.43, -2.7, ZSLAB + 0.12), 0.12)
    red.sphere((5.43, -2.7, ZSLAB + 0.12), 0.12)

    def fin(builder, name, mat, **kw):
        return builder.finish(f"{name}_{key}", M[mat], col, parent=root, **kw)

    obs = {
        "clad": fin(clad, "clad", "clad", bevel=0.035),
        "slab": fin(slab, "slab", "slab", bevel=0.06, seg=3),
        "frame": fin(frame, "frame", "frame", bevel=0.022),
        "fine": fin(fine, "fine", "fine", smooth=False),
        "steel": fin(steel, "steel", "steel"),
        "core": fin(core, "core", "core", smooth=False),
        "deck": fin(deck, "deck", "fine", bevel=0.01),
        "glass": fin(glass, "glass", "glass", smooth=False),
        "rack": fin(rack, "rack", "rack", smooth=False, group="racks"),
        "spine": fin(spine, "spine", "spine", smooth=False, group="chan"),
        "accent": fin(accent, "accent", "accent", smooth=False, group="chan"),
        "glowin": fin(glowin, "glowin", "glowin", smooth=False, group="chan"),
        "white": fin(white, "white", "white", smooth=False),
        "plate": fin(plate, "plate", "paint", smooth=False),
        "glowtop": fin(glowtop, "glowtop", "glowtop", smooth=False, group="chan"),
        "red": fin(red, "red", "red"),
    }
    if P["figure"]:
        obs["figure"] = fin(black, "figure", "suit", bevel=0.03)
        obs["warm"] = fin(warm, "warm", "warm", smooth=False)
        lamp_data = bpy.data.lights.new(f"service_lamp_{key}", "SPOT")
        lamp_data.energy = 320.0
        lamp_data.color = (1.0, 0.64, 0.34)
        lamp_data.spot_size = math.radians(105)
        lamp_data.spot_blend = 0.7
        lamp_data.shadow_soft_size = 0.12
        lamp = bpy.data.objects.new(f"service_lamp_{key}", lamp_data)
        col_env.objects.link(lamp)
        lamp.parent = root
        lamp.location = (-2.9, -4.96, ZM + MH + MG / 2 - 0.12)

    # --- имя продукта: крупная трафаретная надпись вдоль левой плиты ----------
    if FONT is None:
        FONT = bpy.data.fonts.load(os.path.join(HERE, "fonts", "Montserrat-SemiBold.ttf"))
    cu = bpy.data.curves.new(f"sign_{key}", type="FONT")
    cu.body = P["name"]
    cu.font = FONT
    cu.size = 2.9
    cu.extrude = 0.006
    cu.align_x = "CENTER"
    cu.align_y = "CENTER"
    cu.space_character = 1.18
    sign = bpy.data.objects.new(f"sign_{key}", cu)
    sign.location = (-5.962, -0.9, ZM + (ZTOP - ZM) * 0.42)
    # надпись читается снизу вверх, лицом наружу (-X)
    sign.rotation_euler = Matrix(((0, 0, -1), (0, 1, 0), (1, 0, 0))).to_euler()
    sign.parent = root
    col.objects.link(sign)
    cu.materials.append(M["paint"])
    obs["sign"] = sign
    return col, root, obs


# --------------------------------------------------------------------------- #
# Окружение: пол, дымка, небо, софтбоксы                                        #
# --------------------------------------------------------------------------- #


def build_floor():
    b = Builder()
    s = 3000.0
    b.quad([(-s, -s, 0), (s, -s, 0), (s, s, 0), (-s, s, 0)])
    m, nt, bsdf, _ = new_mat("floor")
    tc = nt.nodes.new("ShaderNodeTexCoord")
    # плиты 3×3 м: швы темнее и шероховатее, каждая плита чуть своя
    br = nt.nodes.new("ShaderNodeTexBrick")
    br.offset = 0.0
    br.squash = 1.0
    setv(br, "Color1", (0.0, 0.0, 0.0, 1))
    setv(br, "Color2", (1.0, 1.0, 1.0, 1))
    setv(br, "Mortar", (0.5, 0.5, 0.5, 1))
    setv(br, "Scale", 1.0)
    setv(br, "Mortar Size", 0.012)
    setv(br, "Mortar Smooth", 0.1)
    setv(br, "Bias", 0.0)
    setv(br, "Brick Width", 3.0)
    setv(br, "Row Height", 3.0)
    nt.links.new(tc.outputs["Object"], br.inputs["Vector"])
    # крупные «мокрые» пятна
    nz = nt.nodes.new("ShaderNodeTexNoise")
    setv(nz, "Scale", 0.045)
    setv(nz, "Detail", 6.0)
    setv(nz, "Roughness", 0.62)
    nt.links.new(tc.outputs["Object"], nz.inputs["Vector"])
    mr = nt.nodes.new("ShaderNodeMapRange")
    for i, v in zip((1, 2, 3, 4), (0.36, 0.7, 0.02, 0.17)):
        mr.inputs[i].default_value = v
    nt.links.new(nz.outputs[0], mr.inputs[0])
    # разброс по плитам
    sep = nt.nodes.new("ShaderNodeSeparateColor")
    nt.links.new(br.outputs["Color"], sep.inputs[0])
    tile = nt.nodes.new("ShaderNodeMath")
    tile.operation = "MULTIPLY_ADD"
    tile.inputs[1].default_value = 0.05
    nt.links.new(sep.outputs[0], tile.inputs[0])
    nt.links.new(mr.outputs[0], tile.inputs[2])
    # шов
    seam = nt.nodes.new("ShaderNodeMix")
    seam.data_type = "FLOAT"
    nt.links.new(br.outputs["Fac"], seam.inputs[0])
    nt.links.new(tile.outputs[0], seam.inputs[2])
    seam.inputs[3].default_value = 0.6
    nt.links.new(seam.outputs[0], bsdf.inputs["Roughness"])
    col = nt.nodes.new("ShaderNodeMix")
    col.data_type = "RGBA"
    nt.links.new(br.outputs["Fac"], col.inputs[0])
    col.inputs[6].default_value = (0.02, 0.022, 0.027, 1)
    col.inputs[7].default_value = (0.004, 0.004, 0.005, 1)
    nt.links.new(col.outputs[2], bsdf.inputs["Base Color"])
    bp = nt.nodes.new("ShaderNodeBump")
    setv(bp, "Strength", 0.25)
    setv(bp, "Distance", 0.004)
    inv = nt.nodes.new("ShaderNodeMath")
    inv.operation = "SUBTRACT"
    inv.inputs[0].default_value = 1.0
    nt.links.new(br.outputs["Fac"], inv.inputs[1])
    nt.links.new(inv.outputs[0], bp.inputs["Height"])
    nt.links.new(bp.outputs[0], bsdf.inputs["Normal"])
    setv(bsdf, "Metallic", 0.0)
    setv(bsdf, "IOR", 1.55)
    return b.finish("floor", m, col_env, smooth=False)


def build_haze(density):
    b = Builder()
    b.box((0, 130, 45), (640, 560, 90))
    m = bpy.data.materials.new("haze")
    m.use_nodes = True
    nt = m.node_tree
    out = nt.nodes.get("Material Output")
    nt.nodes.remove(nt.nodes.get("Principled BSDF"))
    vs = nt.nodes.new("ShaderNodeVolumeScatter")
    setv(vs, "Color", (0.9, 0.94, 1.0, 1))
    setv(vs, "Density", density)
    setv(vs, "Anisotropy", 0.45)
    nt.links.new(vs.outputs[0], out.inputs["Volume"])
    ob = b.finish("haze", m, col_env, smooth=False)
    ob.visible_shadow = False
    return ob


def build_world(k=1.0):
    """
    Фон сцены: мягкое зарево у горизонта, которое плавно уходит в глубокий синий к верху
    кадра. Это и есть «воздух» картинки: дымки нет, глубину даёт градиент и его отражение в полу.
    """
    w = bpy.data.worlds.new("world")
    w.use_nodes = True
    scene.world = w
    w.lightgroup = "sky"
    nt = w.node_tree
    bg = nt.nodes.get("Background")
    tc = nt.nodes.new("ShaderNodeTexCoord")
    sep = nt.nodes.new("ShaderNodeSeparateXYZ")
    nt.links.new(tc.outputs["Generated"], sep.inputs[0])
    ab = nt.nodes.new("ShaderNodeMath")
    ab.operation = "ABSOLUTE"
    nt.links.new(sep.outputs["Z"], ab.inputs[0])
    # высота над горизонтом (синус угла) -> цвет; верх кадра приходится на 0.62
    ramp = nt.nodes.new("ShaderNodeValToRGB")
    cr = ramp.color_ramp
    cr.interpolation = "B_SPLINE"
    stops = SKY_STOPS
    cr.elements[0].position, cr.elements[0].color = stops[0][0], (*stops[0][1], 1)
    cr.elements[1].position, cr.elements[1].color = stops[-1][0], (*stops[-1][1], 1)
    for p, c in stops[1:-1]:
        e = cr.elements.new(p)
        e.color = (*c, 1)
    nt.links.new(ab.outputs[0], ramp.inputs[0])
    nt.links.new(ramp.outputs["Color"], bg.inputs["Color"])
    # ярче позади башен (куда смотрит камера), по бокам и сзади камеры темнее
    az = nt.nodes.new("ShaderNodeMapRange")
    for i, v in zip((1, 2, 3, 4), (-1.0, 1.0, 0.1, 1.0)):
        az.inputs[i].default_value = v
    nt.links.new(sep.outputs["Y"], az.inputs[0])
    pw = nt.nodes.new("ShaderNodeMath")
    pw.operation = "POWER"
    pw.inputs[1].default_value = SKY_FOCUS
    nt.links.new(az.outputs[0], pw.inputs[0])
    mul = nt.nodes.new("ShaderNodeMath")
    mul.operation = "MULTIPLY"
    mul.inputs[1].default_value = k
    nt.links.new(pw.outputs[0], mul.inputs[0])
    nt.links.new(mul.outputs[0], bg.inputs["Strength"])
    try:
        w.cycles_visibility.scatter = False
    except AttributeError:
        print("TOWER world.cycles_visibility недоступно")


def softbox(name, pos, target, width, height, color, strength, lo=0.35, receivers=None, volume=False, glossy=True,
            oval=False, blockers=None, group=""):
    """
    Светящаяся плоскость студийного света. Сама прозрачна (ничего не заслоняет и не
    отражается чёрным прямоугольником), в кадре не видна. receivers — коллекция, на
    которую она светит; без неё светит на всё
    """
    P, T = Vector(pos), Vector(target)
    n = T - P
    n.z = 0
    n.normalize()
    right = Vector((0, 0, 1)).cross(n).normalized()
    up = Vector((0, 0, 1))
    hw, hh = width / 2, height / 2
    pts = [P - right * hw - up * hh, P + right * hw - up * hh, P + right * hw + up * hh, P - right * hw + up * hh]
    b = Builder()
    f = b.quad([tuple(p) for p in pts])
    b.bm.normal_update()
    if f.normal.dot(n) < 0:
        f.normal_flip()
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    nt = m.node_tree
    out = nt.nodes.get("Material Output")
    nt.nodes.remove(nt.nodes.get("Principled BSDF"))
    em = nt.nodes.new("ShaderNodeEmission")
    setv(em, "Color", (*color, 1))
    # ярче к середине высоты: по фасаду идёт градиент, а не ровная заливка
    tc = nt.nodes.new("ShaderNodeTexCoord")
    sep = nt.nodes.new("ShaderNodeSeparateXYZ")
    nt.links.new(tc.outputs["Generated"], sep.inputs[0])
    mr = nt.nodes.new("ShaderNodeMapRange")
    mr.interpolation_type = "SMOOTHSTEP"
    for i, v in zip((1, 2, 3, 4), (0.0, 0.75, lo * strength, strength)):
        mr.inputs[i].default_value = v
    nt.links.new(sep.outputs["Z"], mr.inputs[0])
    geo = nt.nodes.new("ShaderNodeNewGeometry")
    front = nt.nodes.new("ShaderNodeMath")
    front.operation = "SUBTRACT"
    front.inputs[0].default_value = 1.0
    nt.links.new(geo.outputs["Backfacing"], front.inputs[1])
    mul = nt.nodes.new("ShaderNodeMath")
    mul.operation = "MULTIPLY"
    nt.links.new(mr.outputs[0], mul.inputs[0])
    nt.links.new(front.outputs[0], mul.inputs[1])
    level = mul.outputs[0]
    if oval:
        # гаснет к краям по овалу: в дымке от такого источника остаётся мягкое пятно, а не прямоугольник
        def math_node(op, a, b=None):
            nd = nt.nodes.new("ShaderNodeMath")
            nd.operation = op
            for i, v in enumerate((a, b)):
                if v is None:
                    continue
                if isinstance(v, (int, float)):
                    nd.inputs[i].default_value = v
                else:
                    nt.links.new(v, nd.inputs[i])
            return nd.outputs[0]

        dx = math_node("MULTIPLY", math_node("SUBTRACT", sep.outputs["X"], 0.5), 2.0)
        dz = math_node("MULTIPLY", math_node("SUBTRACT", sep.outputs["Z"], 0.5), 2.0)
        dist = math_node("SQRT", math_node("ADD", math_node("MULTIPLY", dx, dx), math_node("MULTIPLY", dz, dz)))
        fall = nt.nodes.new("ShaderNodeMapRange")
        fall.interpolation_type = "SMOOTHERSTEP"
        for i, v in zip((1, 2, 3, 4), (0.05, 1.0, 1.0, 0.0)):
            fall.inputs[i].default_value = v
        nt.links.new(dist, fall.inputs[0])
        level = math_node("MULTIPLY", level, fall.outputs[0])
    nt.links.new(level, em.inputs["Strength"])
    tr = nt.nodes.new("ShaderNodeBsdfTransparent")
    add = nt.nodes.new("ShaderNodeAddShader")
    nt.links.new(em.outputs[0], add.inputs[0])
    nt.links.new(tr.outputs[0], add.inputs[1])
    nt.links.new(add.outputs[0], out.inputs["Surface"])
    ob = b.finish(name, m, col_env, smooth=False, group=group)
    ob.visible_camera = False
    ob.visible_volume_scatter = volume
    ob.visible_glossy = glossy
    ob.visible_shadow = False
    if receivers is not None:
        ob.light_linking.receiver_collection = receivers
    if blockers is not None:
        # тень от этого света дают только свои: соседние башни не перекрывают друг другу софтбоксы
        ob.light_linking.blocker_collection = blockers
    return ob


def conduit_segments():
    """
    Кабельные каналы в полу. Связи между башнями и магистрали, уходящие из кадра:
    по ним видно, что четыре машины — часть сети побольше. (a, b, от, к), -1 = наружу
    """
    c = [(P["x"], P["y"]) for P in PRODUCTS]
    segs = [(c[i], c[j], i, j) for i, j in ((0, 1), (1, 2), (2, 3), (0, 2), (1, 3))]
    half = 0.5 / FX  # полуширина кадра на единицу глубины
    segs.append((c[0], (-half * 22.0 - 6.0, 22.0), 0, -1))  # от AIRUN к зрителю, влево за кадр
    segs.append((c[2], (half * 24.0 + 6.0, 24.0), 2, -1))  # от KOLOKO к зрителю, вправо за кадр
    segs.append((c[3], (c[3][0] + 150.0, c[3][1] - 30.0), 3, -1))  # от JARAT вправо вдаль
    return segs


LINE_Z = 0.146


def build_conduits(M):
    body, line = Builder(), Builder()
    for a, b, _, _ in conduit_segments():
        dx, dy = b[0] - a[0], b[1] - a[1]
        length = math.hypot(dx, dy)
        ang = math.atan2(dy, dx)
        cx, cy = (a[0] + b[0]) / 2, (a[1] + b[1]) / 2
        body.box((cx, cy, 0.07), (length, 0.9, 0.14), rz=ang)
        line.box((cx, cy, LINE_Z), (length, 0.06, 0.012), rz=ang)
    body.finish("conduit", M["clad"], col_env, bevel=0.03)
    line.finish("conduit_line", M["thread"], col_env, smooth=False)


# --------------------------------------------------------------------------- #
# Камера и рендер                                                              #
# --------------------------------------------------------------------------- #


def build_camera(aspect):
    cam = bpy.data.cameras.new("cam")
    cam.lens = LENS
    # кадр шире задуманного на запас по бокам: фокус в пикселях тот же, матрица шире
    cam.sensor_width = LENS / FXR
    cam.clip_start = 0.5
    cam.clip_end = 6000
    # сдвиг объектива: камера смотрит горизонтально, кадр поднят к башне
    cam.shift_y = (0.5 - HORIZON) / aspect
    ob = bpy.data.objects.new("cam", cam)
    ob.location = (0, 0, EYE)
    ob.rotation_euler = (math.radians(90), 0, 0)
    col_env.objects.link(ob)
    scene.camera = ob
    return ob


def setup_render(w, h):
    r = scene.render
    r.engine = "CYCLES"
    r.resolution_x, r.resolution_y, r.resolution_percentage = w, h, 100
    r.image_settings.file_format = "PNG"
    r.image_settings.color_mode = "RGB"
    r.image_settings.color_depth = "16"
    r.filepath = os.path.join(OUT, "beauty.png")
    if args.border:
        bx0, by0, bx1, by1 = (float(v) for v in args.border.split(","))
        r.use_border, r.use_crop_to_border = True, True
        r.border_min_x, r.border_min_y, r.border_max_x, r.border_max_y = bx0, by0, bx1, by1
    c = scene.cycles
    c.device = "GPU" if args.device.upper() == "GPU" else "CPU"
    if c.device == "GPU":
        prefs = bpy.context.preferences.addons["cycles"].preferences
        prefs.compute_device_type = "OPTIX"
        prefs.get_devices()
        for d in prefs.devices:
            d.use = d.type == "OPTIX"
    c.samples = args.samples
    c.use_adaptive_sampling = True
    c.adaptive_threshold = 0.015
    c.use_denoising = True
    try:
        c.denoiser = "OPENIMAGEDENOISE"
    except TypeError:
        pass
    c.max_bounces = 6
    c.diffuse_bounces = 2
    c.glossy_bounces = 4
    c.transmission_bounces = 4
    c.volume_bounces = 0
    c.transparent_max_bounces = 10
    c.sample_clamp_indirect = 6.0
    c.caustics_reflective = False
    c.caustics_refractive = False
    vs = scene.view_settings
    for vt in ("AgX", "Filmic", "Standard"):
        try:
            vs.view_transform = vt
            break
        except TypeError:
            continue
    for look in ("AgX - Medium High Contrast", "Medium High Contrast", "AgX - High Contrast", "None"):
        try:
            vs.look = look
            break
        except TypeError:
            continue
    vs.exposure = args.exposure
    print(f"TOWER view={vs.view_transform} look={vs.look} device={c.device} samples={c.samples}")


# --------------------------------------------------------------------------- #
# Слои для браузера                                                            #
# --------------------------------------------------------------------------- #


def setup_passes():
    view_layer.use_pass_z = True
    view_layer.use_pass_normal = True
    view_layer.cycles.denoising_store_passes = True


def build_compositor():
    """
    Основной кадр идёт как есть. Рядом пишем его же с усиленными световыми группами
    (группа чистится от шума отдельно и прибавляется к кадру до тональной кривой) и глубину.
    """
    ng = bpy.data.node_groups.new("hero_comp", "CompositorNodeTree")
    scene.compositing_node_group = ng
    scene.render.use_compositing = True
    N, L = ng.nodes, ng.links
    rl = N.new("CompositorNodeRLayers")
    rl.scene = scene
    names = [o.name for o in rl.outputs if o.enabled]
    print("TOWER passes", names)
    ng.interface.new_socket(name="Image", in_out="OUTPUT", socket_type="NodeSocketColor")
    go = N.new("NodeGroupOutput")
    L.new(rl.outputs["Image"], go.inputs[0])

    fo = N.new("CompositorNodeOutputFile")
    fo.directory = OUT
    fo.file_name = "layer_"
    fo.format.media_type = "IMAGE"
    fo.format.file_format = "PNG"
    fo.format.color_mode = "RGB"
    fo.format.color_depth = "16"

    def vmath(op, x, y=None, scale=None):
        nd = N.new("ShaderNodeVectorMath")
        nd.operation = op
        L.new(x, nd.inputs[0])
        if y is not None:
            if isinstance(y, tuple):
                nd.inputs[1].default_value = y
            else:
                L.new(y, nd.inputs[1])
        if scale is not None:
            nd.inputs["Scale"].default_value = scale
        return nd.outputs[0]

    def clean(group):
        dn = N.new("CompositorNodeDenoise")
        L.new(rl.outputs[f"Combined_{group}"], dn.inputs["Image"])
        L.new(rl.outputs["Denoising Albedo"], dn.inputs["Albedo"])
        L.new(rl.outputs["Denoising Normal"], dn.inputs["Normal"])
        return dn.outputs[0]

    light = {g: clean(g) for g in LEVELS}
    dim = rl.outputs["Image"]
    for g, (lo, _) in LEVELS.items():
        dim = vmath("SUBTRACT", dim, vmath("SCALE", light[g], scale=1.0 - lo))
    dim = vmath("MAXIMUM", dim, (0.0, 0.0, 0.0))
    it = fo.file_output_items.new("RGBA", "dim")
    it.save_as_render = True
    L.new(dim, fo.inputs["dim"])
    for g, (lo, hi) in LEVELS.items():
        it = fo.file_output_items.new("RGBA", g)
        it.save_as_render = True
        L.new(vmath("ADD", dim, vmath("SCALE", light[g], scale=hi - lo)), fo.inputs[g])

    # студийным светом и небом браузер управляет целиком: пишем dim без каждой из этих групп
    for g in SWITCH:
        it = fo.file_output_items.new("RGBA", "no" + g)
        it.save_as_render = True
        L.new(vmath("MAXIMUM", vmath("SUBTRACT", dim, clean(g)), (0.0, 0.0, 0.0)), fo.inputs["no" + g])


def build_data_compositor():
    """
    Глубина и нормали для второго прохода, без дымки. В обычном рендере эти проходы
    берутся с одного луча, а половина лучей рассеивается в дымке раньше, чем дойдёт
    до поверхности: вместо глубины выходит соль с перцем.
    """
    ng = bpy.data.node_groups.new("hero_data", "CompositorNodeTree")
    N, L = ng.nodes, ng.links
    rl = N.new("CompositorNodeRLayers")
    rl.scene = scene
    ng.interface.new_socket(name="Image", in_out="OUTPUT", socket_type="NodeSocketColor")
    L.new(rl.outputs["Image"], N.new("NodeGroupOutput").inputs[0])
    fo = N.new("CompositorNodeOutputFile")
    fo.directory = OUT
    fo.file_name = "layer_"
    fo.format.media_type = "IMAGE"
    fo.format.file_format = "PNG"
    fo.format.color_mode = "RGB"
    fo.format.color_depth = "16"

    def raw_item(kind, name, mode):
        it = fo.file_output_items.new(kind, name)
        it.save_as_render = False
        it.override_node_format = True
        it.format.media_type = "IMAGE"
        it.format.file_format = "PNG"
        it.format.color_mode = mode
        it.format.color_depth = "16"

    # нормали в мировых осях (x вправо, y вглубь, z вверх), из -1..1 в 0..1.
    # PNG пишет их через кривую sRGB: её снимает grade.py
    half = N.new("ShaderNodeVectorMath")
    half.operation = "SCALE"
    half.inputs["Scale"].default_value = 0.5
    L.new(rl.outputs["Normal"], half.inputs[0])
    add = N.new("ShaderNodeVectorMath")
    add.operation = "ADD"
    add.inputs[1].default_value = (0.5, 0.5, 0.5)
    L.new(half.outputs[0], add.inputs[0])
    raw_item("VECTOR", "normal", "RGB")
    L.new(add.outputs[0], fo.inputs["normal"])

    inv = N.new("ShaderNodeMath")
    inv.operation = "DIVIDE"
    inv.use_clamp = True
    inv.inputs[0].default_value = DEPTH_NEAR
    L.new(rl.outputs["Depth"], inv.inputs[1])
    raw_item("FLOAT", "depth", "BW")
    L.new(inv.outputs[0], fo.inputs["depth"])
    return ng


def collect(names):
    """Узел вывода дописывает к имени номер кадра: приводим к <имя>.png"""
    for name in names:
        found = sorted(glob.glob(os.path.join(OUT, f"*{name}*.png")))
        found = [f for f in found if os.path.basename(f) != f"{name}.png"]
        if found:
            os.replace(found[-1], os.path.join(OUT, f"{name}.png"))
        else:
            print(f"TOWER нет слоя {name}: {os.listdir(OUT)}")


def project(p, aspect):
    """Мир -> кадр: (u, v), u слева направо, v сверху вниз, 0..1"""
    u = 0.5 + p[0] / p[1] * FXR
    v = 1.0 - (HORIZON + (p[2] - EYE) / p[1] * FXR * aspect)
    return u, v


def write_manifest(w, h):
    aspect = w / h
    towers = []
    for P in PRODUCTS:
        c, s_ = math.cos(P["yaw"]), math.sin(P["yaw"])

        def world(x, y, z):
            return (P["x"] + c * x - s_ * y, P["y"] + s_ * x + c * y, z)

        pts = [project(world(x, y, z), aspect) for x in (-5.95, 5.95) for y in (-4.7, 4.25) for z in (0.0, ZSLAB + 0.3)]
        us, vs = [p[0] for p in pts], [p[1] for p in pts]
        cu, cv_top = project(world((CX0 + CX1) / 2, -3.62, ZSLAB - 0.9), aspect)
        _, cv_base = project(world((CX0 + CX1) / 2, -3.62, ZB), aspect)
        towers.append({
            "id": P["id"],
            "color": P["neon"],
            "rect": [round(v, 5) for v in (min(us), min(vs), max(us), max(vs))],
            "chan": [round(v, 5) for v in (cu, cv_top, cv_base)],
            "pos": [round(P["x"], 3), round(P["y"], 3)],
        })
    links = [
        {"a": [round(a[0], 3), round(a[1], 3)], "b": [round(b[0], 3), round(b[1], 3)], "from": i, "to": j}
        for a, b, i, j in conduit_segments()
    ]
    data = {
        "size": [w, h],
        "focal": round(FXR, 6),
        "crop": [round((1 - W_PX / W_R) / 2, 6), round((1 + W_PX / W_R) / 2, 6)],
        "towerTop": round(ZSLAB + 0.3, 3),
        "horizon": HORIZON,
        "eye": EYE,
        "lineZ": LINE_Z,
        "depthNear": DEPTH_NEAR,
        "levels": {g: list(v) for g, v in LEVELS.items()},
        "towers": towers,
        "links": links,
    }
    with open(os.path.join(OUT, "scene.json"), "w") as f:
        json.dump(data, f, indent=2)


# --------------------------------------------------------------------------- #

t0 = time.time()
MATS = make_materials()
build_floor()
HAZE = build_haze(args.haze) if args.haze > 0 else None
build_world(2.0 * args.sky)
build_conduits(MATS)

# Свет у каждой башни свой и светит только на неё. Фасад и левая плита зеркалят взгляд
# камеры в две стороны: туда и ставим большие софтбоксы, считая от луча «камера — башня»
for idx, P in enumerate(PRODUCTS):
    col, root, objects = build_tower(idx, P, MATS)
    key = P["id"]
    pos = Vector((P["x"], P["y"], 0.0))
    view = Vector((P["x"], P["y"], 0.0)).normalized()
    side = Vector((view.y, -view.x, 0.0))  # вправо от луча зрения

    def mirror(normal_local):
        n = Matrix.Rotation(P["yaw"], 3, "Z") @ Vector(normal_local)
        return view - 2 * view.dot(n) * n

    mid = tuple(pos + Vector((0, 0, 19.0)))
    # ключевой не трогает стёкла дверец: иначе они белеют и перестают быть дымчатыми
    col_key = bpy.data.collections.new(f"key_receivers_{key}")
    for name, ob in objects.items():
        if name != "glass":
            col_key.objects.link(ob)
    k = tuple(pos + mirror((0, -1, 0)) * 70.0 + Vector((0, 0, 62)))
    r = tuple(pos + mirror((-1, 0, 0)) * 70.0 + Vector((0, 0, 50)))
    e = tuple(pos - view * 140.0 - side * 6.0 + Vector((0, 0, 46)))
    softbox(f"key_{key}", k, mid, 40, 56, (1.0, 0.97, 0.93), 4.6, lo=0.1, receivers=col_key, blockers=col, group="studio")
    softbox(f"rim_{key}", r, mid, 22, 80, (0.6, 0.76, 1.0), 4.2, lo=0.4, receivers=col, blockers=col, group="studio")
    softbox(f"edge_{key}", e, mid, 7, 96, (0.86, 0.92, 1.0), 9.0, lo=0.5, receivers=col_key, blockers=col, group="studio")
    # Нижний край бокового софтбокса отражается в плите на высоте сервисного яруса: ниже плита
    # чернела, и башня стояла без опоры, будто у основания погас свет. Низкий софтбокс
    # продолжает боковой до самого пола той же яркостью на стыке и слабеет к цоколю.
    f = tuple(pos + mirror((-1, 0, 0)) * 70.0 + Vector((0, 0, FOOT_MID)))
    softbox(f"foot_{key}", f, mid, 22, FOOT_H, (0.6, 0.76, 1.0), 0.4 * 4.2 * args.foot, lo=0.3, receivers=col,
            blockers=col, group="studio")

build_camera(W_R / H_PX)
setup_passes()
setup_render(W_R, H_PX)
build_compositor()
write_manifest(W_R, H_PX)
print(f"TOWER built in {time.time() - t0:.1f}s, objects {len(bpy.data.objects)}")

if args.blend:
    bpy.ops.wm.save_as_mainfile(filepath=args.blend)
if not args.no_render:
    t1 = time.time()
    bpy.ops.render.render(write_still=True)
    collect(("dim", "racks", "chan", *("no" + g for g in SWITCH)))
    # второй проход: только геометрия, без дымки и без шумоподавления
    if HAZE is not None:
        HAZE.hide_render = True
    scene.cycles.samples = 16
    scene.cycles.use_adaptive_sampling = False
    scene.cycles.use_denoising = False
    scene.compositing_node_group = build_data_compositor()
    scene.render.filepath = os.path.join(OUT, "_data.png")
    bpy.ops.render.render(write_still=True)
    collect(("depth", "normal"))
    os.remove(os.path.join(OUT, "_data.png"))
    print(f"TOWER rendered in {time.time() - t1:.1f}s -> {OUT}")
