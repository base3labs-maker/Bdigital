import { PerspectiveCamera, Vector3 } from "three"

/** Фон страницы и «зенит» сцены */
export const BG = "#05070d"
/** Дымка у горизонта: в неё уходят пол и дальние объекты */
export const HAZE = "#0d1830"
/** Фирменный синий (как кнопки сайта): сетка пола, служебные огни */
export const BRAND = "#2563ff"

/* ------------------------------------------------------------------ */
/* Мир hero: четыре суперкомпьютера-монолита стоят в бесконечном        */
/* тёмном пространстве и обмениваются потоками данных. Камера на уровне */
/* глаз: башни уходят вверх, пол с сеткой тянется до горизонта          */
/* ------------------------------------------------------------------ */

/**
 * Башня столпа — монолит из тяжёлых вычислительных блоков. Между блоками
 * светящиеся прорези ядра, по углам стойки с неоновой жилой, наверху
 * передатчик с парящей рамкой и мачтой
 */
export const TOWER = {
  /** Половина ширины вычислительного блока */
  half: 2.2,
  /** Ступени цоколя: [полуширина, высота] */
  plinth: [
    [3.05, 0.34],
    [2.62, 0.3],
  ] as readonly (readonly [number, number])[],
  /** Высоты вычислительных блоков снизу вверх */
  units: [2.5, 2.05, 2.05, 2.05, 1.65] as readonly number[],
  /** Светящаяся прорезь под каждым блоком: высота и полуширина ядра */
  neck: 0.17,
  neckHalf: 1.86,
  /** Угловые стойки: полуширина и вынос от оси башни */
  pylon: 0.2,
  pylonR: 2.26,
  /** Крышка, передатчик и мачта */
  capH: 0.24,
  capHalf: 2.36,
  crownH: 0.56,
  crownHalf: 1.42,
  mastH: 1.5,
  /** Парящая рамка над передатчиком: радиус и высота над крышей */
  ringR: 1.95,
  ringLift: 0.5,
} as const

/** Верх цоколя */
export const TOWER_BASE = TOWER.plinth.reduce((y, [, h]) => y + h, 0)
/** Нижние отметки вычислительных блоков */
export const UNIT_Y: number[] = (() => {
  const out: number[] = []
  let y = TOWER_BASE
  for (const h of TOWER.units) {
    y += TOWER.neck
    out.push(y)
    y += h
  }
  return out
})()
/** Середины прорезей: порты, из которых выходят потоки данных */
export const PORT_Y = UNIT_Y.map((y) => y - TOWER.neck / 2)
/** Верх тела башни (под крышкой) */
export const TOWER_BODY_TOP = UNIT_Y[UNIT_Y.length - 1] + TOWER.units[TOWER.units.length - 1]
/** Крыша передатчика — «высота столпа» для подписей, погружения и габаритов */
export const PILLAR_HEIGHT = TOWER_BODY_TOP + TOWER.capH + TOWER.crownH
/** Верх мачты */
export const TOWER_TOP = PILLAR_HEIGHT + TOWER.mastH
/** Половина ширины башни со стойками — для габаритов на экране */
export const TOWER_HALF = TOWER.pylonR + TOWER.pylon
/** Насколько башня уходит под пол, чтобы скрыться целиком */
export const SINK_DEPTH = TOWER_TOP + 1.2
export const BLOCKS_PER_PILLAR = 320

/** Экранные точки башни для DOM: основание x, y; середина x, y; верх мачты x, y */
export const POINT_STRIDE = 6
/** Габарит башни на экране для наведения: x0, y0, x1, y1 и дальность от камеры */
export const BOX_STRIDE = 5

/**
 * Башни стоят клином, раскрытым к зрителю: крайние ближе, средние дальше.
 * Порядок слева направо на экране: AIRUN, ARPA, KOLOKO, JARAT
 */
export const PILLAR_POSITIONS = [
  new Vector3(-12.6, 0, 3.6),
  new Vector3(-4.7, 0, -5.4),
  new Vector3(4.7, 0, -5.4),
  new Vector3(12.6, 0, 3.6),
]
/** Центр расстановки: вокруг него строится кадр hero */
const LAYOUT_CENTER = new Vector3(0, 0, -0.9)

/** Направление на ключевой свет: спереди слева и сверху */
export const LIGHT_DIR = new Vector3(-0.42, 0.62, 0.66).normalize()

/**
 * Свободная область hero под сцену — доли окна: [верх, низ, лево, право].
 * Меряет ScrollDirector по [data-hero-stage]; пока замера нет — типичная вёрстка
 */
export type HeroBand = readonly [top: number, bottom: number, left: number, right: number]
function defaultBand(width: number, height: number): HeroBand {
  return width / Math.max(1, height) < 0.95 ? [0.5, 0.95, 0.04, 0.96] : [0.45, 0.95, 0.1, 0.9]
}

/** Высота глаз камеры hero над полом */
export const EYE = 2.1
const fitCam = new PerspectiveCamera()
const fitPts = (() => {
  const pts: Vector3[] = []
  const base = TOWER.plinth[0][0]
  for (const p of PILLAR_POSITIONS)
    for (const [y, half] of [
      [0, base],
      [PILLAR_HEIGHT + 0.3, TOWER_HALF],
    ])
      for (const [dx, dz] of [
        [-1, -1],
        [1, -1],
        [-1, 1],
        [1, 1],
      ])
        pts.push(new Vector3(p.x + dx * half, y, p.z + dz * half))
  return pts
})()

/**
 * Камера на уровне глаз: стоит на высоте eye и смотрит строго горизонтально под
 * углом yaw, поэтому вертикали башен остаются вертикальными (как в архитектурной
 * съёмке). Башни выше глаз, так что кадр сдвигается вверх сдвигом объектива (shift),
 * а не наклоном камеры. Дальность, сдвиг объектива и боковой сдвиг подбираются так,
 * чтобы четыре башни целиком и как можно крупнее встали в свободную область под
 * текстом (band). Масштаб ~ 1/дальность, сдвиги считаются в пикселях.
 */
function eyeCamera(
  width: number,
  height: number,
  band: HeroBand,
  yaw: number,
  eye: number,
): CamKey {
  const aspect = width / Math.max(1, height)
  const cam = fitCam
  cam.fov = computeLens(aspect).vfov
  cam.aspect = aspect
  cam.near = 0.5
  cam.far = 500
  cam.updateProjectionMatrix()
  const tanV = Math.tan((cam.fov * Math.PI) / 360)
  const [b0, b1, bl, br] = band
  const top = Math.min(0.8, Math.max(0.05, b0)) * height
  const bottom = Math.max(top + 0.15 * height, Math.min(1, b1) * height)
  const left = Math.max(0, bl) * width
  const right = Math.max(left + 0.2 * width, Math.min(1, br) * width)
  // горизонтальное направление взгляда и «право» камеры
  const fwd = new Vector3(-Math.sin(yaw), 0, -Math.cos(yaw))
  const rightV = new Vector3(Math.cos(yaw), 0, -Math.sin(yaw))
  const pos = new Vector3()
  const target = new Vector3()
  const v = new Vector3()
  let D = 52
  let sx = 0
  let shift = 0.5
  for (let it = 0; it < 18; it++) {
    pos.copy(LAYOUT_CENTER).addScaledVector(fwd, -D).addScaledVector(rightV, sx)
    pos.y = eye
    target.copy(LAYOUT_CENTER).addScaledVector(rightV, sx)
    target.y = eye
    cam.position.copy(pos)
    cam.lookAt(target)
    cam.updateMatrixWorld()
    applyLensShift(cam, shift)
    let minX = Infinity
    let maxX = -Infinity
    let minY = Infinity
    let maxY = -Infinity
    for (const p of fitPts) {
      v.copy(p).project(cam)
      const x = ((v.x + 1) / 2) * width
      const y = ((1 - v.y) / 2) * height
      minX = Math.min(minX, x)
      maxX = Math.max(maxX, x)
      minY = Math.min(minY, y)
      maxY = Math.max(maxY, y)
    }
    const k = Math.min((right - left) / (maxX - minX), (bottom - top) / (maxY - minY))
    const ppu = height / (2 * D * tanV)
    sx -= ((left + right) / 2 - (minX + maxX) / 2) / ppu
    // башни выше центра полосы — сдвигаем кадр вниз
    shift += ((top + bottom) - (minY + maxY)) / height
    D = Math.min(220, Math.max(16, D / Math.pow(k, 0.9)))
  }
  return { pos: pos.clone(), target: target.clone(), shift }
}

/**
 * Сдвиг объектива по вертикали: картинка смещается вниз на shift (в единицах
 * экрана: 1 — половина высоты), направление взгляда камеры при этом не меняется.
 * Вызывать после camera.updateProjectionMatrix()
 */
export function applyLensShift(camera: PerspectiveCamera, shift: number) {
  camera.projectionMatrix.elements[9] = shift
  camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert()
}

/** Точка, где блоки столпа собираются в символ продукта */
export const STAGE = new Vector3(0, 3.9, 0)

export type Quality = {
  tier: "high" | "low"
  dpr: [number, number]
  /** Сглаживание буфера постобработки (MSAA): 0 — выключено */
  msaa: number
  /**
   * Буфер с запасом яркости (HDR): ореолы неона мягче и насыщеннее,
   * но кадр вдвое тяжелее для видеокарты. Без него буфер обычный, 8 бит
   */
  hdr: boolean
}

/** Класс устройства: телефоны, узкие экраны и мало памяти — «low» */
export function detectTier(): Quality["tier"] {
  const coarse = window.matchMedia("(pointer: coarse)").matches
  const small = window.innerWidth < 900
  const lowMemory = ((navigator as Navigator & { deviceMemory?: number }).deviceMemory ?? 8) <= 4
  return coarse || small || lowMemory ? "low" : "high"
}

/**
 * Настройки 3D. level растёт, когда кадры не успевают (PerfWatch в experience.tsx):
 * 0 — полное качество; 1 — плотность пикселей 1, обычный буфер и без MSAA.
 * Плотность пикселей не выше 1,5: кадр проходит через постобработку целиком,
 * а на экранах 4K это уже 8 млн пикселей на каждый проход.
 */
export function qualityFor(tier: Quality["tier"], level: number): Quality {
  const full = level === 0 && tier === "high"
  // на плотных экранах края и так мельче: хватает двух выборок
  const dense = typeof window !== "undefined" && window.devicePixelRatio > 1.25
  return {
    tier,
    dpr: level > 0 ? [1, 1] : [1, 1.5],
    msaa: full ? (dense ? 2 : 4) : 0,
    hdr: full,
  }
}

/* ------------------------------------------------------------------ */
/* Ключевые кадры камеры                                               */
/* ------------------------------------------------------------------ */

/** Положение камеры, точка взгляда и сдвиг объектива (см. applyLensShift) */
export type CamKey = { pos: Vector3; target: Vector3; shift: number }

const BASE_VFOV = 35
const BASE_ASPECT = 1.6
/** tan(hfov/2), который должен сохраняться на любом экране */
const H_COVER = Math.tan((BASE_VFOV * Math.PI) / 360) * BASE_ASPECT

export function computeLens(aspect: number) {
  const vfov = Math.min(64, Math.max(BASE_VFOV, (2 * Math.atan(H_COVER / aspect) * 180) / Math.PI))
  const achieved = Math.tan((vfov * Math.PI) / 360) * aspect
  const distanceScale = Math.max(1, H_COVER / achieved)
  return { vfov, distanceScale, portrait: aspect < 0.95 }
}

/** Ракурс на формацию каждого продукта (рысканье камеры, рад) */
const PRODUCT_YAW = [0.3, -0.28, 0.26, -0.32]
/**
 * Портрет: какая полуширина формации помещается в кадр. Нейросеть AIRUN видна
 * целиком, от входа до ответа; остальные чуть шире кадра — поток уходит за края
 */
const PORTRAIT_HALF = [3.35, 2.95, 2.95, 2.95]
/** Дистанция до формации: подобрана под её габариты (ARPA — самая широкая) */
export const PRODUCT_DIST = [18, 19.5, 16, 13.6]
/**
 * Камера страницы продукта: сцена в своей колонке, рейки продуктов нет —
 * формация крупнее, чем на главной
 */
export const PRODUCT_PAGE_DIST = [9.6, 12.5, 8.7, 8.7]

/**
 * Ключевые кадры [hero, 4 продукта, общий план]. Вызывать при каждом
 * ресайзе и замере свободной области hero.
 */
export function buildKeyframes(width: number, height: number, band?: HeroBand | null): CamKey[] {
  const aspect = width / Math.max(1, height)
  const { portrait, vfov } = computeLens(aspect)
  const tanV = Math.tan((vfov * Math.PI) / 360)
  const tanH = tanV * aspect

  const hero = eyeCamera(width, height, band ?? defaultBand(width, height), 0, EYE)

  const products: CamKey[] = PRODUCT_YAW.map((yaw, i) => {
    const sinY = Math.sin(yaw)
    const cosY = Math.cos(yaw)
    const right = new Vector3(cosY, 0, -sinY)
    if (portrait) {
      // Формация занимает ~90% ширины в верхней части экрана, контент наезжает снизу
      const d = PORTRAIT_HALF[i] / tanH
      const lift = 0.34 * d * tanV
      const pos = new Vector3(STAGE.x + sinY * d * 0.5, STAGE.y + 0.8 - lift, STAGE.z + cosY * d)
      const target = new Vector3(STAGE.x, STAGE.y - lift, STAGE.z)
      return { pos, target, shift: 0 }
    }
    // Формация — в центре свободной половины экрана, вторая половина занята
    // карточкой продукта. Справа у края ещё рейка продуктов (xl), поэтому правые
    // формации стоят чуть ближе к центру: между карточкой и рейкой
    const d = PRODUCT_DIST[i]
    const side = i % 2 === 0 ? -1 : 1
    const shift = right.clone().multiplyScalar(side * (side < 0 ? 0.47 : 0.5) * d * tanH)
    const pos = new Vector3(STAGE.x + sinY * d, STAGE.y + 0.16 * d, STAGE.z + cosY * d).add(shift)
    const target = STAGE.clone()
      .add(shift)
      .add(new Vector3(0, 0.1, 0))
    return { pos, target, shift: 0 }
  })

  // общий план: те же башни в три четверти, чуть выше уровня глаз
  const outro = eyeCamera(
    width,
    height,
    portrait ? [0.16, 0.6, 0.04, 0.96] : [0.2, 0.86, 0.1, 0.9],
    -0.62,
    EYE + 1.4,
  )

  return [hero, ...products, outro]
}

/**
 * Туман по дальности взгляда (камера → цель): у цели всё чётко, пол и дальние
 * объекты постепенно растворяются в дымке горизонта
 */
export function fogRange(dist: number, out: { near: number; far: number }) {
  out.near = dist * 0.82 + 6
  out.far = dist * 3.4 + 40
  return out
}

/* ------------------------------------------------------------------ */
/* Загрузка: камера подъезжает и опускается к уровню глаз, башни        */
/* поднимаются из пола, включаются снизу вверх, затем оживают потоки    */
/* ------------------------------------------------------------------ */

export const INTRO = {
  /** Пауза перед стартом: холст успевает проявиться */
  delay: 0.2,
  /** Сдвиг старта соседних башен */
  stagger: 0.16,
  /** Подъём одной башни из пола */
  rise: 1.5,
  /** Включение башни: волна света от цоколя до мачты */
  boot: 1,
  /** Когда между башнями зажигаются потоки данных и за сколько */
  links: 2.5,
  linksFade: 1.1,
  /** Подъезд камеры */
  camera: 3.3,
  /** Вся загрузочная сцена */
  total: 3.8,
} as const

/** Время от старта подъёма башни i */
const introLocal = (i: number, t: number) => t - INTRO.delay - 0.2 - i * INTRO.stagger

/** Насколько башня i ещё под полом (в единицах сцены) в момент t загрузки */
export function introSink(i: number, t: number) {
  if (t === Infinity) return 0
  const r = 1 - clamp01(introLocal(i, t) / INTRO.rise)
  return r * r * r * SINK_DEPTH
}

/** Включение башни i: 0 — тёмная, 1 — работает */
export function introBoot(i: number, t: number) {
  if (t === Infinity) return 1
  return clamp01((introLocal(i, t) - INTRO.rise * 0.55) / INTRO.boot)
}

/** Яркость потоков данных между башнями во время загрузки */
export function introLinks(t: number) {
  if (t === Infinity) return 1
  return smoothstep(INTRO.links, INTRO.links + INTRO.linksFade, t)
}

/**
 * Подъезд камеры при загрузке: старт дальше, чуть сбоку и выше, к концу камера
 * плавно приходит к ракурсу hero. Общий для 3D-версии (director.tsx)
 * и облегчённой (lite/renderer.ts)
 */
export function introCamera(P: Vector3, T: Vector3, t: number) {
  const q = clamp01(t / INTRO.camera)
  const k = 1 - q * q * q * (q * (q * 6 - 15) + 10)
  if (k <= 0) return
  const dx = P.x - T.x
  const dz = P.z - T.z
  const a = k * 0.2
  const s = 1 + k * 0.42
  P.x = T.x + (dx * Math.cos(a) + dz * Math.sin(a)) * s
  P.z = T.z + (dz * Math.cos(a) - dx * Math.sin(a)) * s
  P.y += k * 2.4
}

/* ------------------------------------------------------------------ */
/* Утилиты                                                             */
/* ------------------------------------------------------------------ */

export const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v)
export const smoothstep = (a: number, b: number, v: number) => {
  const t = clamp01((v - a) / (b - a))
  return t * t * (3 - 2 * t)
}
export const easeInOutCubic = (t: number) =>
  t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2

/** Детерминированный ГПСЧ — сцена выглядит одинаково при каждой загрузке */
export function mulberry32(seed: number) {
  let a = seed >>> 0
  return () => {
    a |= 0
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/* ------------------------------------------------------------------ */
/* Сценарий скролла — общий для 3D-сцены и облегчённой 2D-версии       */
/* anchors: [hero, airun, arpa, koloko, jarat, outro]                  */
/* ------------------------------------------------------------------ */

/** Насколько продукт j «собран» в символ при позиции скролла y (0..1) */
export function computeFocus(j: number, y: number, A: number[]) {
  if (A.length < 6) return 0
  const prev = A[j]
  const a = A[j + 1]
  const next = A[j + 2]
  if (y <= a) return smoothstep(0.35, 0.92, (y - prev) / Math.max(1, a - prev))
  return 1 - smoothstep(0.12, 0.6, (y - a) / Math.max(1, next - a))
}

/** Режим продуктов: от hero к первому продукту включается, к общему плану — гаснет */
export function computeProductMode(y: number, A: number[]) {
  if (A.length < 6) return 0
  const enter = smoothstep(A[0] + (A[1] - A[0]) * 0.2, A[0] + (A[1] - A[0]) * 0.8, y)
  const exit = smoothstep(A[4] + (A[5] - A[4]) * 0.3, A[4] + (A[5] - A[4]) * 0.9, y)
  return enter * (1 - exit)
}

/** Наведение на столпы работает только в верхней части hero */
export const isHeroActive = (y: number, A: number[]) => A.length < 2 || y < (A[1] - A[0]) * 0.22

/**
 * Желаемая точка камеры и цель взгляда для позиции скролла y.
 * Возвращает сдвиг объектива для этой точки пути
 */
export function cameraPath(K: CamKey[], A: number[], y: number, P: Vector3, T: Vector3) {
  const n = Math.min(K.length, A.length)
  if (n < 2) {
    P.copy(K[0].pos)
    T.copy(K[0].target)
    return K[0].shift
  }
  let i = 0
  while (i < n - 2 && y >= A[i + 1]) i++
  const t = Math.min(1, Math.max(0, (y - A[i]) / Math.max(1, A[i + 1] - A[i])))
  // у каждого якоря камера ненадолго «зависает» — успеваешь прочитать карточку
  const e = smoothstep(0.15, 0.85, t)
  P.lerpVectors(K[i].pos, K[i + 1].pos, e)
  T.lerpVectors(K[i].target, K[i + 1].target, e)
  P.y += Math.sin(Math.PI * e) * 0.9
  return K[i].shift + (K[i + 1].shift - K[i].shift) * e
}
