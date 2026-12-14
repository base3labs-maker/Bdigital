"""
Цветокоррекция слоёв сцены из Cycles и сборка того, что нужно браузеру.

Вход: сырые 16-битные RGB-пиксели слоёв (их готовит export.mjs из PNG рендера).
Считаем в 16 битах и только в конце сводим к 8: иначе тёмные плавные переходы неба
рвутся на ступени.

    python3 art/hero/grade.py <папка с *.raw> <ширина> <высота> <папка вывода> <ширина без запаса> <scene.json>

Слои на входе: beauty (обычный кадр), dim (свет продуктов приглушён), racks и chan
(dim, но стойки или каналы на пике), nostudio и nosky (dim без студийного света башен
и без света неба), depth (обратная глубина, один канал), normal (нормали).

На выходе:
  still.png   кадр покоя: dim плюс доли разниц, подобранные так, чтобы совпасть с beauty.
              Его видит посетитель до запуска анимации и без неё;
  racks.png   разница (racks - dim) в линейном свете, записана с гаммой 2.2;
  chan.png    разница (chan - dim), так же;
  studio.png  сколько света дают софтбоксы (dim - nostudio): вычитается, когда башня гаснет;
  sky.png     сколько света даёт небо (dim - nosky): само небо, его отражение в полу и отсвет
              на башнях, в половину размера. Браузер меняет ему яркость и оттенок;
  depth.png   обратная глубина в половину размера, 16 бит в двух каналах: R старший байт, G младший.
              На полу записана глубина не самого пола, а того, что в нём отражается, и B = 255:
              при сдвиге камеры отражение едет вместе с башней, как в зеркале, а не с плиткой;
  normal.png  нормали в осях камеры (x вправо, y вверх, z вглубь), из -1..1 в 0..1, половина размера;
  rest.json   доли разниц в кадре покоя: от них шейдер отсчитывает мигание и пакеты.

Коррекция одна на все слои: виньетка. Ореолов вокруг ярких огней нет намеренно: ореол
лежит поверх того, что за огнём, и при движении камеры и при мигании слоёв выдаёт себя.
Зерно кладётся только в кадр покоя, оно же прячет ступени в тёмных градиентах после сжатия.
"""

import json
import os
import sys

import numpy as np
from PIL import Image
from scipy.ndimage import gaussian_filter, maximum_filter

src, w, h, out = sys.argv[1], int(sys.argv[2]), int(sys.argv[3]), sys.argv[4]
cw = int(sys.argv[5]) if len(sys.argv) > 5 else w  # ширина задуманного кадра, без запаса по бокам
with open(sys.argv[6]) as f:
    CAM = json.load(f)
GAMMA = 2.2


def smooth(e0, e1, x):
    t = np.clip((x - e0) / (e1 - e0), 0.0, 1.0)
    return t * t * (3.0 - 2.0 * t)


yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
r = np.hypot((xx - w * 0.5) / (cw * 0.5), (yy - h * 0.56) / (cw * 0.5))
VIGNETTE = (1.0 - 0.34 * smooth(0.45, 1.2, r))[..., None]


def graded(name):
    """Слой -> линейный свет экрана после виньетки"""
    a = np.fromfile(os.path.join(src, name + ".raw"), dtype=np.uint16).reshape(h, w, 3).astype(np.float32) / 65535.0
    return np.clip(a**GAMMA * VIGNETTE, 0.0, 1.0)


def save8(arr, path):
    Image.fromarray(np.clip(np.round(arr * 255.0), 0, 255).astype(np.uint8)).save(path)


dim = graded("dim")
beauty = graded("beauty")
# всё, что ниже порога, это остаток шумоподавления, а не свет
FLOOR = 0.0005
light = {g: np.maximum(graded(g) - dim - FLOOR, 0.0) for g in ("racks", "chan")}

# доли разниц, с которыми dim точнее всего повторяет обычный кадр
A = np.stack([light["racks"].ravel(), light["chan"].ravel()], axis=1).astype(np.float64)
b = (beauty - dim).ravel().astype(np.float64)
rest, *_ = np.linalg.lstsq(A.T @ A, A.T @ b, rcond=None)
rest = {"racks": float(rest[0]), "chan": float(rest[1])}
still = dim + rest["racks"] * light["racks"] + rest["chan"] * light["chan"]
err = float(np.abs(still - beauty).mean())
print(f"GRADE rest racks={rest['racks']:.3f} chan={rest['chan']:.3f}, mean |still - beauty| = {err:.5f}")

v = np.clip(still, 0.0, 1.0) ** (1.0 / GAMMA)
# зерно: одно на все каналы, чуть размытое, чтобы пережило сжатие
rng = np.random.default_rng(7)
g = gaussian_filter(rng.standard_normal((h, w)).astype(np.float32), 0.55)
g /= g.std()
v = v + (g * 0.0075 * (1.0 - 0.5 * v.max(axis=-1)))[..., None]
# сведение к 8 битам с подмешанным шумом в пределах одного шага
v = v + (rng.random((h, w, 1), dtype=np.float32) - 0.5) / 255.0
save8(v, os.path.join(out, "still.png"))

for name, L in light.items():
    save8(np.clip(L, 0.0, 1.0) ** (1.0 / GAMMA), os.path.join(out, name + ".png"))

# свет, которым браузер управляет целиком: студийный гаснет и зажигается, небо меняет оттенок
studio = np.maximum(dim - graded("nostudio") - FLOOR, 0.0)
save8(np.clip(studio, 0.0, 1.0) ** (1.0 / GAMMA), os.path.join(out, "studio.png"))
sky = np.maximum(dim - graded("nosky"), 0.0)
sky = sky[: h // 2 * 2, : w // 2 * 2].reshape(h // 2, 2, w // 2, 2, 3).mean(axis=(1, 3))
sky8 = np.clip(sky, 0.0, 1.0) ** (1.0 / GAMMA)
# шум в пределах одного шага: плавный градиент неба не идёт ступенями
sky8 = sky8 + (rng.random((h // 2, w // 2, 1), dtype=np.float32) - 0.5) / 255.0
save8(sky8, os.path.join(out, "sky.png"))

hh, hw = h // 2, w // 2
d = np.fromfile(os.path.join(src, "depth.raw"), dtype=np.uint16).reshape(h, w)
d = d[: hh * 2, : hw * 2].reshape(hh, 2, hw, 2).max(axis=(1, 3))  # ближнее из четырёх: края башен не худеют
pooled = d.astype(np.float32) / 65535.0
# и ещё на два пикселя наружу: при сдвиге камеры за край башни тянется небо, а не её кромка,
# и луч поиска не проскакивает сам край
d = maximum_filter(d, size=5)

n = np.fromfile(os.path.join(src, "normal.raw"), dtype=np.uint16).reshape(h, w, 3).astype(np.float32) / 65535.0
n = np.where(n <= 0.04045, n / 12.92, ((n + 0.055) / 1.055) ** 2.4) * 2.0 - 1.0  # снимаем кривую sRGB
n = n[: hh * 2, : hw * 2].reshape(hh, 2, hw, 2, 3).mean(axis=(1, 3))
n = np.stack([n[..., 0], n[..., 2], n[..., 1]], axis=-1)  # мир (x, y вглубь, z вверх) -> камера (x, y вверх, z вглубь)
save8(n * 0.5 + 0.5, os.path.join(out, "normal.png"))

# Пол. Его глубина известна из камеры, пиксель пола узнаём по совпадению с ней.
near, eye = CAM["depthNear"], CAM["eye"]
v0 = 1.0 - CAM["horizon"]
fv = CAM["focal"] * w / h  # фокус в долях высоты кадра
wd = d.astype(np.float32) / 65535.0
rows = (np.arange(hh, dtype=np.float32) + 0.5) / hh
tf = np.maximum(rows - v0, 0.0) / (eye * fv)  # 1 / глубина пола в этой строке
wf = (near * tf)[:, None]
# Полом считаем всё, что ниже 30 см: туда попадают и нити трасс (они в 15 см над полом
# и тоньше шага поиска: как отдельный предмет они при сдвиге камеры рвутся на штрихи).
floor = (wf > 0) & (pooled >= 0.88 * wf - 0.008) & (pooled <= wf * eye / (eye - 0.3) + 0.006)

# Что отражается в каждой точке пола: идём по отражённому лучу от пола вдаль и ищем, где он
# упирается в предмет. Луч остаётся в том же столбце кадра, а строка меняется линейно по 1/z.
objects = np.where(floor, 0.0, wd)
jj, ii = np.nonzero(floor)
t0 = tf[jj]
virtual = np.zeros(len(jj), np.float32)
found = np.zeros(len(jj), bool)
STEPS = 320
for k_ in range(1, STEPS + 1):
    t = t0 * (1.0 - k_ / STEPS)
    v = v0 - fv * eye * (t0 - 2.0 * t)
    row = np.clip((v * hh).astype(np.int32), 0, hh - 1)
    hit = ~found & (v >= 0.0) & (objects[row, ii] >= near * t) & (objects[row, ii] > 0)
    virtual[hit] = near * t[hit]
    found |= hit
# Дальний пол (за ближними башнями) оставляем со своей глубиной: она там почти та же, что у
# башен, а нити трасс между башнями не рвутся. Отражение берём только на ближнем полу.
mirror = np.zeros_like(wd)
mirror[jj, ii] = virtual
own = np.broadcast_to(wf, wd.shape)
blend = smooth(0.15, 0.2, own)
wd = np.where(floor, own * (1.0 - blend) + mirror * blend, wd)
rest["depthMax"] = float(wd.max())
print(f"GRADE floor: {floor.mean() * 100:.1f}% of frame, {found.mean() * 100:.0f}% of it reflects something")

d16 = np.clip(np.round(wd * 65535.0), 0, 65535).astype(np.uint16)
packed = np.zeros((hh, hw, 3), np.uint8)
packed[..., 0] = d16 >> 8
packed[..., 1] = d16 & 255
packed[..., 2] = floor * 255
Image.fromarray(packed).save(os.path.join(out, "depth.png"))

with open(os.path.join(out, "rest.json"), "w") as f:
    json.dump(rest, f)
print(f"GRADE {w}x{h} -> {out}")
