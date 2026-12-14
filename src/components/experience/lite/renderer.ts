import { Matrix4, PerspectiveCamera, Quaternion, Vector3 } from "three"
import {
  applyLensShift,
  BG,
  BLOCKS_PER_PILLAR,
  BOX_STRIDE,
  BRAND,
  buildKeyframes,
  type CamKey,
  cameraPath,
  clamp01,
  computeFocus,
  computeLens,
  computeProductMode,
  easeInOutCubic,
  fogRange,
  HAZE,
  INTRO,
  introBoot,
  introCamera,
  introLinks,
  introSink,
  LIGHT_DIR,
  PILLAR_HEIGHT,
  PILLAR_POSITIONS,
  POINT_STRIDE,
  PRODUCT_PAGE_DIST,
  SINK_DEPTH,
  smoothstep,
  STAGE,
  TOWER,
  TOWER_BASE,
  TOWER_BODY_TOP,
  TOWER_HALF,
  TOWER_TOP,
} from "../config"
import {
  ARPA_SPAN,
  ARPA_TILT,
  createFormation,
  createPillarLayout,
  type Formation,
  K_BODY,
  K_CELL,
  K_LIFT,
  K_RING,
  K_UPLINK,
  KOLOKO_CELL,
  kolokoScanY,
  kolokoSpin,
  MAX_DELAY,
  type PillarLayout,
  T_ACCENT,
  T_CORE,
  T_PYLON,
  T_UNIT,
  UPLINK_H,
} from "../formations"
import { buildLanes, type Lane, lanePoint } from "../links"
import { dampScalar } from "../scene-state"
import {
  colorKey,
  cssLin,
  cssOf,
  type Ctx2D,
  FACE_UV,
  FACES,
  hash,
  hexToRgb,
  linOf,
  makeSurface,
  NORMALS,
  QuadList,
  radialSprite,
  type RGB,
  rgba,
  RunBatch,
  SegList,
  SIDE_FACES,
  type Sprite,
  type Surface,
  toLinear,
  toSrgb,
} from "./canvas-kit"
import type { LiteInput, LiteOptions, LiteProduct } from "./protocol"

/*
 * Облегчённая сцена (Canvas 2D) для браузеров без аппаратного WebGL.
 * Не зависит от DOM: работает в Web Worker (OffscreenCanvas), а где воркеры
 * недоступны, в основном потоке. Математика та же, что у 3D-версии:
 * раскладки башен, формации продуктов, потоки данных, ключевые кадры камеры.
 *
 * Без видеокарты браузер растеризует холст процессором, поэтому главное:
 * как можно меньше операций рисования.
 * - Стоящая башня рисуется двумя десятками коробок снизу вверх, без сортировки;
 *   LED-матрица на панелях крупнее, чем в 3D, и собирается в три пути на башню
 *   (по уровням яркости).
 * - Блоки, улетающие в формации продуктов, идут алгоритмом художника;
 *   соседние по глубине и не перекрывающиеся на экране рисуются сериями.
 * - Свечения (bloom) нет: вместо него пятна света на полу (готовый спрайт)
 *   и широкие полупрозрачные полосы у ядра башен.
 *
 * Цвета смешиваются в линейном пространстве и переводятся в sRGB, как в шейдерах
 * 3D-версии: тёмный металл, стекло, неон цвета продукта.
 */

const FLOOR_BANDS = 5
/** Связи нейросети AIRUN: уровни яркости по 0.1 — одна обводка на уровень */
const LINK_BANDS = 8
/** Уровни яркости LED-ячеек: один путь на уровень */
const LED_LEVELS = 3
/** Отрезков на поток данных */
const LANE_STEPS = 18
/** Длина «слота» пакета вдоль потока, как в шейдере потоков */
const SLOT = 5.4

/** Пятно света на полу: яркое ядро под башней и широкий слабый ореол */
const POOL_STOPS = [
  [0, 0.5],
  [0.12, 0.34],
  [0.28, 0.17],
  [0.5, 0.07],
  [0.75, 0.02],
  [1, 0],
] as const

/* --- цвета материалов (линейные) — как в шейдерах блока, пола и неба --- */
const BG_LIN = linOf(BG)
const BG_RGB = hexToRgb(BG)
const HAZE_LIN = linOf(HAZE)
const BRAND_LIN = linOf(BRAND)
const STEEL: RGB = [0.0105, 0.0135, 0.0205]
const STEEL_HI: RGB = [0.05, 0.066, 0.1]
const GLASS: RGB = [0.0016, 0.0022, 0.0042]
const FORM: RGB = [0.018, 0.023, 0.036]
const FLOOR: RGB = [0.0018, 0.0026, 0.005]
/** Зарево горизонта и сетка пола: доли фирменного синего, как в 3D */
const GLOW: RGB = [BRAND_LIN[0] * 0.26, BRAND_LIN[1] * 0.26, BRAND_LIN[2] * 0.26]
const GRID: RGB = [BRAND_LIN[0] * 0.2, BRAND_LIN[1] * 0.2, BRAND_LIN[2] * 0.2]
const LIGHT = LIGHT_DIR
/** Освещённость грани по нормали — формула ключевого света из шейдера блока */
const lightOf = (nx: number, ny: number, nz: number) => {
  const key = clamp01((nx * LIGHT.x + ny * LIGHT.y + nz * LIGHT.z) * 0.5 + 0.5)
  return 0.3 + 1.25 * key * key
}
const FACE_LIGHT = NORMALS.map((n) => lightOf(n[0], n[1], n[2]))
/** Отсеков на панели, столбцов LED в отсеке и высота ячейки (в 3D ячейки мельче) */
const BAYS = 4
const BAY_COLS = 4
const LED_H = 0.13
/** Небо: синусы угла над горизонтом, по которым строится градиент зарева */
const SKY_STOPS = [0, 0.006, 0.014, 0.03, 0.055, 0.09, 0.14, 0.22, 0.3, 0.4] as const
const SKY_TOP = 0.4

type LitePillar = {
  index: number
  slug: LiteProduct["slug"]
  /** Неон башни в sRGB — для линий и спрайтов */
  rgb: RGB
  /** Тот же цвет в линейном пространстве — для смешивания */
  lin: RGB
  layout: PillarLayout
  formation: Formation
  /** Тело башни без стоек, снизу вверх */
  stack: number[]
  pylons: number[]
  hover: number
  focus: number
  dim: number
  clock: number
  /** Башня стоит и включена 0..1 — яркость её потоков данных и света на полу */
  power: number
  seed: number
  pool: Sprite | null
}

type Marker = { depth: number; draw: () => void }

export type LiteRenderer = {
  input: LiteInput
  /** Габариты башен на экране (BOX_STRIDE на башню), см. dom-sync.ts */
  boxes: Float32Array
  /** Экранные точки башен (POINT_STRIDE на башню), см. dom-sync.ts */
  points: Float32Array
  resize(width: number, height: number, ratio: number): void
  /** Доля разрешения холста (1 — полное) — для слабых процессоров */
  setScale(scale: number): void
  /** Один кадр; dt в секундах. true — сцена в движении (камера, переходы) */
  frame(dt: number): boolean
}

export function createLiteRenderer(canvas: Surface, opts: LiteOptions): LiteRenderer | null {
  const ctx = (canvas as HTMLCanvasElement).getContext("2d", { alpha: false }) as Ctx2D | null
  if (!ctx) return null
  const landing = opts.productIndex < 0
  const motion = opts.reduced ? 0 : 1
  /** Цвет тумана: на главной дымка горизонта, на странице продукта фон страницы */
  const FOG = landing ? HAZE_LIN : BG_LIN

  const camera = new PerspectiveCamera(35, 1, 0.5, 400)
  const vp = new Matrix4()
  const look = new Vector3()
  const P = new Vector3()
  const T = new Vector3()
  const prev = new Vector3()
  const productCam = { pos: new Vector3(), target: new Vector3() }
  const productBase = new Vector3(STAGE.x, 0, STAGE.z)
  let keys: CamKey[] = []
  let W = 1
  let H = 1
  let ratio = 1
  let scale = 1
  /** Толщина в 1 физический пиксель: такие линии Skia рисует быстрым путём */
  let hair = 1
  /** Растворение краёв сцены продукта; зависит от размера холста */
  let edgeFade: CanvasGradient | null = null
  const fog = { near: 40, far: 200 }
  let initialized = false
  let productMode = 0
  /** Сдвиг объектива камеры hero, см. applyLensShift */
  let shift = 0
  let t = 0
  /** Загрузочная сцена: камера подъезжает, башни поднимаются из пола и включаются */
  let intro = landing && opts.intro
  const introT = () => (intro ? t : Infinity)
  const focusTarget = [0, 0, 0, 0]
  const input: LiteInput = {
    scrollY: 0,
    anchors: [],
    pointerX: 0,
    pointerY: 0,
    hovered: null,
    heroBand: null,
  }
  /** Полоса hero, по которой построены ключевые кадры */
  let keysBand: LiteInput["heroBand"] = null
  let hoverAny = 0

  const pillars: LitePillar[] = (landing ? [0, 1, 2, 3] : [opts.productIndex]).map((i) => {
    const product = opts.products[i]
    const layout = createPillarLayout(101 + i * 977)
    const stack: number[] = []
    const pylons: number[] = []
    for (const j of layout.body) (layout.tone[j] === T_PYLON ? pylons : stack).push(j)
    const rgb = hexToRgb(product.neon)
    return {
      index: i,
      slug: product.slug,
      rgb,
      lin: [toLinear(rgb[0]), toLinear(rgb[1]), toLinear(rgb[2])] as const,
      layout,
      formation: createFormation(product.slug, layout.count),
      stack,
      pylons,
      hover: 0,
      focus: 0,
      dim: 0,
      clock: 0,
      power: 0,
      seed: 0.17 + i * 0.31,
      pool: radialSprite(rgb, POOL_STOPS),
    }
  })
  const baseOf = (pl: LitePillar) => (landing ? PILLAR_POSITIONS[pl.index] : productBase)
  /** Насколько башня под полом: режим продуктов и загрузочный подъём */
  const sinkOf = (pl: LitePillar) =>
    landing ? productMode * SINK_DEPTH + introSink(pl.index, introT()) : 0

  /* --- буферы кадра (без аллокаций в цикле) --- */
  const N = pillars.length * BLOCKS_PER_PILLAR
  const lanes: Lane[] = landing ? buildLanes() : []
  const MARKERS = pillars.length + lanes.length * 2
  const scr = new Float32Array(N * 16)
  const depth = new Float32Array(N + MARKERS)
  const faceMask = new Uint8Array(N)
  const edgeK = new Int32Array(N)
  const bbox = new Float32Array(N * 4)
  const order = new Uint16Array(N + MARKERS)
  const markers: Marker[] = []
  /** Цвета видимых граней блока по осям X, Y, Z (видна максимум одна грань из пары) */
  const faceK = new Int32Array(N * 3)
  const runBatch = new RunBatch()
  const floor = Array.from({ length: FLOOR_BANDS }, () => new SegList())
  const linkBands = Array.from({ length: LINK_BANDS }, () => new SegList())
  const leds = Array.from({ length: LED_LEVELS }, () => new QuadList())
  const lines = new SegList()
  const la = new Vector3()
  const lb = new Vector3()
  const boxes = new Float32Array(4 * BOX_STRIDE)
  const points = new Float32Array(4 * POINT_STRIDE)
  const pt = new Float32Array(2)
  const corners = new Float32Array(16)
  const quad = new Float32Array(8)

  /* --- проекция мира на экран через матрицу камеры --- */
  let e = vp.elements
  const project = (x: number, y: number, z: number, out: Float32Array, o: number) => {
    const w = e[3] * x + e[7] * y + e[11] * z + e[15]
    if (w < 0.1) return false
    out[o] = ((e[0] * x + e[4] * y + e[8] * z + e[12]) / w) * 0.5 * W + 0.5 * W
    out[o + 1] = 0.5 * H - ((e[1] * x + e[5] * y + e[9] * z + e[13]) / w) * 0.5 * H
    return true
  }
  /** Отрезок с отсечением по ближней плоскости (линии пола уходят за камеру) */
  const segment = (
    x0: number,
    y0: number,
    z0: number,
    x1: number,
    y1: number,
    z1: number,
    out: SegList,
  ) => {
    const w0 = e[3] * x0 + e[7] * y0 + e[11] * z0 + e[15]
    const w1 = e[3] * x1 + e[7] * y1 + e[11] * z1 + e[15]
    const near = 0.2
    if (w0 < near && w1 < near) return
    if (w0 < near || w1 < near) {
      const k = (near - w0) / (w1 - w0)
      const xm = x0 + (x1 - x0) * k
      const ym = y0 + (y1 - y0) * k
      const zm = z0 + (z1 - z0) * k
      if (w0 < near) {
        x0 = xm
        y0 = ym
        z0 = zm
      } else {
        x1 = xm
        y1 = ym
        z1 = zm
      }
    }
    if (!project(x0, y0, z0, pt, 0)) return
    const ax = pt[0]
    const ay = pt[1]
    if (!project(x1, y1, z1, pt, 0)) return
    out.add(ax, ay, pt[0], pt[1])
  }

  const applySize = () => {
    canvas.width = Math.max(1, Math.round(W * ratio * scale))
    canvas.height = Math.max(1, Math.round(H * ratio * scale))
  }

  const resize = (width: number, height: number, r: number) => {
    W = Math.max(1, width)
    H = Math.max(1, height)
    ratio = r
    edgeFade = null
    applySize()
    const aspect = W / H
    const lens = computeLens(aspect)
    camera.fov = lens.vfov
    camera.aspect = aspect
    camera.updateProjectionMatrix()
    if (landing) {
      keysBand = input.heroBand
      keys = buildKeyframes(W, H, keysBand)
    } else {
      const d = PRODUCT_PAGE_DIST[opts.productIndex] * lens.distanceScale
      productCam.pos.set(STAGE.x + 1.6, STAGE.y + 1.4, STAGE.z + d)
      productCam.target.set(STAGE.x, STAGE.y + 0.1, STAGE.z)
    }
  }

  /* --- логика кадра: режиссёр + анимация башен --- */
  const update = (dt: number) => {
    let lensShift = 0
    if (landing) {
      // разметка hero перемерена — перестраиваем ключевые кадры
      if (input.heroBand !== keysBand) {
        keysBand = input.heroBand
        keys = buildKeyframes(W, H, keysBand)
      }
      const y = input.scrollY
      const A = input.anchors
      for (let j = 0; j < 4; j++) focusTarget[j] = computeFocus(j, y, A)
      productMode = computeProductMode(y, A)
      if (keys.length) lensShift = cameraPath(keys, A, y, P, T)
      if (intro) introCamera(P, T, t)
      // лёгкий параллакс от курсора; без покачивания: в покое камера стоит
      P.x += input.pointerX * 1.5 * motion
      P.y += Math.max(-0.4, input.pointerY) * 0.6 * motion
    } else {
      P.copy(productCam.pos)
      P.x += (input.pointerX * 0.9 + Math.sin(t * 0.25) * 0.4) * motion
      P.y += input.pointerY * 0.45 * motion
      T.copy(productCam.target)
    }
    prev.copy(camera.position)
    let moved = 1
    if (!initialized) {
      camera.position.copy(P)
      look.copy(T)
      shift = lensShift
      initialized = true
    } else {
      const k = 1 - Math.exp(-(landing ? 4.5 : 3) * dt)
      camera.position.lerp(P, k)
      look.lerp(T, k)
      shift = dampScalar(shift, lensShift, 4.2, dt)
      moved = camera.position.distanceTo(prev)
    }
    camera.lookAt(look)
    camera.updateMatrixWorld()
    applyLensShift(camera, shift)
    vp.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)
    e = vp.elements
    if (landing) fogRange(camera.position.distanceTo(look), fog)
    else {
      fog.near = 24 * computeLens(W / H).distanceScale
      fog.far = 60 * computeLens(W / H).distanceScale
    }

    const hovered = landing ? input.hovered : null
    const maxFocus = landing ? Math.max(...focusTarget) : 0
    hoverAny = dampScalar(hoverAny, hovered === null ? 0 : 1, 5, dt)
    let change = 0
    for (const pl of pillars) {
      const target = landing ? focusTarget[pl.index] : 1
      const hover = dampScalar(pl.hover, hovered === pl.index ? 1 : 0, 6, dt)
      const focus = dampScalar(pl.focus, target, landing ? 7 : 1.4, dt)
      const dimTarget = Math.min(
        0.93,
        (hovered !== null && hovered !== pl.index ? 0.5 : 0) +
          Math.max(0, maxFocus - target) * 0.95,
      )
      const dim = dampScalar(pl.dim, dimTarget, 5, dt)
      change += Math.abs(hover - pl.hover) + Math.abs(focus - pl.focus) + Math.abs(dim - pl.dim)
      pl.hover = hover
      pl.focus = focus
      pl.dim = dim
      pl.clock += dt * (1 + hover * 1.6)
      pl.power =
        (1 - clamp01(sinkOf(pl) / 3)) *
        (1 - smoothstep(0, 0.5, focus)) *
        introBoot(pl.index, introT())
    }
    // «в движении»: камера едет, идут переходы или загрузка
    const inv = 1 / Math.max(dt, 1e-3)
    return intro || moved * inv > 0.05 || change * inv > 0.02
  }

  /* --- цвета --- */
  /** Цвет: линейный rgb → туман (fogK — доля тумана) → ключ sRGB */
  const keyOf = (r: number, g: number, b: number, fogK: number) =>
    colorKey(
      toSrgb(r + (FOG[0] - r) * fogK),
      toSrgb(g + (FOG[1] - g) * fogK),
      toSrgb(b + (FOG[2] - b) * fogK),
    )
  const fogOf = (dist: number) => smoothstep(fog.near, fog.far, dist)

  /* --- коробка, выровненная по осям: видимые грани заливками, рёбра одной обводкой --- */
  /**
   * lit — грани затенены ключевым светом (металл); иначе цвет плоский (неон).
   * edge — ключ цвета рёбер или -1 (без рёбер). Возвращает маску видимых граней;
   * экранные углы остаются в corners
   */
  const box = (
    cx: number,
    cy: number,
    cz: number,
    sx: number,
    sy: number,
    sz: number,
    r: number,
    g: number,
    b: number,
    lit: boolean,
    fogK: number,
    edge: number,
  ) => {
    const hx = sx / 2
    const hy = sy / 2
    const hz = sz / 2
    for (let c = 0; c < 8; c++) {
      if (
        !project(
          cx + (c & 1 ? hx : -hx),
          cy + (c & 2 ? hy : -hy),
          cz + (c & 4 ? hz : -hz),
          corners,
          c * 2,
        )
      )
        return 0
    }
    const cam = camera.position
    let mask = 0
    if (cam.x > cx + hx) mask |= 1
    else if (cam.x < cx - hx) mask |= 2
    // нижние грани не рисуем: башня собрана из коробок снизу вверх, и низ каждой
    // закрыт коробкой под ней (с уровня глаз он виден лишь тонкой щелью)
    if (cam.y > cy + hy) mask |= 4
    if (cam.z > cz + hz) mask |= 16
    else if (cam.z < cz - hz) mask |= 32
    if (!mask) return 0
    for (let fi = 0; fi < 6; fi++) {
      if (!(mask & (1 << fi))) continue
      const l = lit ? FACE_LIGHT[fi] : 1
      const f = FACES[fi]
      ctx.beginPath()
      ctx.moveTo(corners[f[0] * 2], corners[f[0] * 2 + 1])
      ctx.lineTo(corners[f[1] * 2], corners[f[1] * 2 + 1])
      ctx.lineTo(corners[f[2] * 2], corners[f[2] * 2 + 1])
      ctx.lineTo(corners[f[3] * 2], corners[f[3] * 2 + 1])
      ctx.closePath()
      ctx.fillStyle = cssOf(keyOf(r * l, g * l, b * l, fogK))
      ctx.fill()
    }
    if (edge >= 0) {
      ctx.beginPath()
      for (let fi = 0; fi < 6; fi++) {
        if (!(mask & (1 << fi))) continue
        const f = FACES[fi]
        ctx.moveTo(corners[f[0] * 2], corners[f[0] * 2 + 1])
        ctx.lineTo(corners[f[1] * 2], corners[f[1] * 2 + 1])
        ctx.lineTo(corners[f[2] * 2], corners[f[2] * 2 + 1])
        ctx.lineTo(corners[f[3] * 2], corners[f[3] * 2 + 1])
        ctx.closePath()
      }
      ctx.strokeStyle = cssOf(edge)
      ctx.stroke()
    }
    return mask
  }

  /** Точка боковой грани последней коробки: u вдоль грани 0..1, v по высоте 0..1 */
  const facePoint = (fi: number, u: number, v: number, out: Float32Array, o: number) => {
    const q = FACE_UV[fi]
    const bx = corners[q[0] * 2] + (corners[q[1] * 2] - corners[q[0] * 2]) * u
    const by = corners[q[0] * 2 + 1] + (corners[q[1] * 2 + 1] - corners[q[0] * 2 + 1]) * u
    const tx = corners[q[3] * 2] + (corners[q[2] * 2] - corners[q[3] * 2]) * u
    const ty = corners[q[3] * 2 + 1] + (corners[q[2] * 2 + 1] - corners[q[3] * 2 + 1]) * u
    out[o] = bx + (tx - bx) * v
    out[o + 1] = by + (ty - by) * v
  }
  const faceQuad = (fi: number, u0: number, u1: number, v0: number, v1: number) => {
    facePoint(fi, u0, v0, quad, 0)
    facePoint(fi, u1, v0, quad, 2)
    facePoint(fi, u1, v1, quad, 4)
    facePoint(fi, u0, v1, quad, 6)
  }
  const traceQuad = () => {
    ctx.moveTo(quad[0], quad[1])
    ctx.lineTo(quad[2], quad[3])
    ctx.lineTo(quad[4], quad[5])
    ctx.lineTo(quad[6], quad[7])
    ctx.closePath()
  }
  /** Линия поперёк видимых боковых граней последней коробки на высоте v — в текущий путь */
  const faceBand = (mask: number, v: number) => {
    for (const fi of SIDE_FACES) {
      if (!(mask & (1 << fi))) continue
      facePoint(fi, 0, v, quad, 0)
      facePoint(fi, 1, v, quad, 2)
      ctx.moveTo(quad[0], quad[1])
      ctx.lineTo(quad[2], quad[3])
    }
  }

  /* --- башня целиком (стоит на месте) --- */

  /**
   * Вычислительный блок: тёмная броня, стеклянная панель, LED-матрица с потоками
   * вверх по столбцам (порт ledCell из шейдера), строка состояния.
   * y0, y1 — видимая часть блока; yFull — его настоящий низ (до отсечения полом)
   */
  const drawUnit = (
    pl: LitePillar,
    bx: number,
    bz: number,
    y0: number,
    y1: number,
    yFull: number,
    size: number,
    seedU: number,
    fogK: number,
    dimK: number,
    boot: number,
  ) => {
    const mask = box(
      bx,
      (y0 + y1) / 2,
      bz,
      size,
      y1 - y0,
      size,
      STEEL[0] * dimK,
      STEEL[1] * dimK,
      STEEL[2] * dimK,
      true,
      fogK,
      keyOf(STEEL_HI[0] * dimK * 0.8, STEEL_HI[1] * dimK * 0.8, STEEL_HI[2] * dimK * 0.8, fogK),
    )
    if (!mask) return
    const hgt = y1 - y0
    const [nr, ng, nb] = pl.lin
    const act = pl.hover
    const e0 = boot * dimK
    // панель в координатах грани: поля 0,26 по бокам и 0,15 сверху и снизу
    const u0 = 0.26 / size
    const u1 = 1 - u0
    const pv0 = Math.max(yFull + 0.15, y0 + 0.02)
    const pv1 = y1 - 0.15
    if (pv1 - pv0 < 0.2) return
    const v0 = (pv0 - y0) / hgt
    const v1 = (pv1 - y0) / hgt
    const wave = smoothstep(0.5, 1, Math.sin(((y0 + y1) / 2) * 0.8 - t * 1.7 + pl.seed * 6))
    const ledY0 = yFull + 0.32
    for (const fi of SIDE_FACES) {
      if (!(mask & (1 << fi))) continue
      faceQuad(fi, u0, u1, v0, v1)
      const wpx = Math.hypot(quad[2] - quad[0], quad[3] - quad[1])
      const hpx = Math.hypot(quad[6] - quad[0], quad[7] - quad[1])
      // стекло: едва заметный цвет башни внутри
      ctx.beginPath()
      traceQuad()
      ctx.fillStyle = cssOf(
        keyOf(
          (GLASS[0] + nr * 0.008) * dimK,
          (GLASS[1] + ng * 0.008) * dimK,
          (GLASS[2] + nb * 0.008) * dimK,
          fogK,
        ),
      )
      ctx.fill()
      if (e0 < 0.02) continue
      // строка состояния внизу панели
      if (pv0 - yFull < 0.2) {
        const sv = (yFull + 0.235 - y0) / hgt
        facePoint(fi, u0, sv, quad, 0)
        facePoint(fi, u1, sv, quad, 2)
        ctx.beginPath()
        ctx.moveTo(quad[0], quad[1])
        ctx.lineTo(quad[2], quad[3])
        ctx.strokeStyle = cssOf(keyOf(nr * 0.5 * e0, ng * 0.5 * e0, nb * 0.5 * e0, fogK))
        ctx.stroke()
      }
      // узкая грань в ракурсе или мелкая башня: ячейки не различить
      if (wpx < 22 || hpx < 12 || pv1 - ledY0 < LED_H) continue
      // ячейки не мельче ~2,4 × 3 пикселей: на мелких башнях матрица крупнее
      let rows = Math.max(1, Math.round((y1 - ledY0 - 0.15) / LED_H))
      let perBay = BAY_COLS
      const pxRow = (hpx * (pv1 - ledY0)) / (pv1 - pv0)
      while (pxRow / rows < 2.4 && rows > 2) rows = Math.ceil(rows / 2)
      while (wpx / (BAYS * perBay) < 3 && perBay > 1) perBay >>= 1
      const cols = BAYS * perBay
      const sd = pl.seed * 37 + fi * 11 + Math.floor(seedU * 64)
      const cellW = (u1 - u0) / cols
      const vBase = (ledY0 - y0) / hgt
      const cellV = (pv1 - ledY0) / hgt / rows
      for (let cx = 0; cx < cols; cx++) {
        const colRnd = hash(cx * 12.9898 + sd)
        const stream = hash(cx * 7.31 + sd * 1.7) > 0.42
        const len = rows * (0.5 + colRnd)
        const speed = (0.09 + colRnd * 0.22) * (1 + act * 1.6)
        const phase = t * speed + colRnd * 7
        // между отсеками тёмная перегородка: крайние столбцы отсека чуть уже
        const bayPos = cx % perBay
        const ua = u0 + (cx + (bayPos === 0 ? 0.3 : 0.16)) * cellW
        const ub = u0 + (cx + (bayPos === perBay - 1 ? 0.7 : 0.84)) * cellW
        for (let cy = 0; cy < rows; cy++) {
          const cell = hash(cx * 127.1 + cy * 311.7 + sd)
          if (cell < 0.3) continue
          let bright = 0.07 + (cell > 0.88 ? 0.3 : 0)
          if (stream) {
            let ph = phase - cy / len
            ph -= Math.floor(ph)
            const tail = (1 - ph) * (1 - ph)
            bright += tail * tail * (0.75 + 0.9 * wave + 0.7 * act)
            if (ph * len < 1) bright += 0.9
          }
          bright *= (1.25 + 1.2 * act) * boot
          if (bright < 0.24) continue
          const va = vBase + (cy + 0.16) * cellV
          if (va < 0) continue
          faceQuad(fi, ua, ub, va, vBase + (cy + 0.8) * cellV)
          leds[bright > 1 ? 2 : bright > 0.55 ? 1 : 0].push(quad)
        }
      }
    }
  }

  /** LED-ячейки башни, собранные в drawUnit: по пути на уровень яркости */
  const flushLeds = (pl: LitePillar, fogK: number, k: number) => {
    const [nr, ng, nb] = pl.lin
    for (let lv = 0; lv < LED_LEVELS; lv++) {
      const list = leds[lv]
      if (!list.n) continue
      const b = (lv === 0 ? 0.3 : lv === 1 ? 0.62 : 1) * k
      const w = lv === 2 ? 0.25 * k : 0
      ctx.beginPath()
      list.trace(ctx)
      ctx.fillStyle = cssOf(keyOf(nr * b + w, ng * b + w, nb * b + w, fogK))
      ctx.fill()
      list.n = 0
    }
  }

  /** Угловая стойка: тёмный металл, неоновая жила и бегущие по ней импульсы */
  const drawPylon = (
    pl: LitePillar,
    b: Vector3,
    j: number,
    sink: number,
    fogK: number,
    dimK: number,
    boot: number,
  ) => {
    const L = pl.layout
    const o = j * 3
    const sy = L.scale[o + 1]
    const y0 = Math.max(0, L.home[o + 1] - sy / 2 - sink)
    const y1 = L.home[o + 1] + sy / 2 - sink
    if (y1 - y0 < 0.05) return
    const s = L.scale[o]
    const mask = box(
      b.x + L.home[o],
      (y0 + y1) / 2,
      b.z + L.home[o + 2],
      s,
      y1 - y0,
      s,
      STEEL[0] * 0.9 * dimK,
      STEEL[1] * 0.9 * dimK,
      STEEL[2] * 0.9 * dimK,
      true,
      fogK,
      -1,
    )
    const e0 = boot * dimK
    if (!mask || e0 < 0.02) return
    const [nr, ng, nb] = pl.lin
    const base = (0.4 + 0.9 * pl.hover) * e0
    // импульсы: штрих длиной ~0,9 каждые ~5,5 единиц высоты, вверх ~3 ед./с
    const wl = (Math.PI * 2) / 1.15
    for (const fi of SIDE_FACES) {
      if (!(mask & (1 << fi))) continue
      facePoint(fi, 0.5, 0, quad, 0)
      facePoint(fi, 0.5, 1, quad, 2)
      ctx.beginPath()
      ctx.moveTo(quad[0], quad[1])
      ctx.lineTo(quad[2], quad[3])
      ctx.strokeStyle = cssOf(keyOf(nr * base, ng * base, nb * base, fogK))
      ctx.stroke()
      const off = (((t * 3.4 - fi * 1.7 - pl.seed * 9) / 1.15) % wl) - sink
      ctx.beginPath()
      let any = false
      for (let py = off - wl * Math.ceil(off / wl); py < y1; py += wl) {
        const a = Math.max(y0, py)
        const c = Math.min(y1, py + 0.9)
        if (c - a < 0.08) continue
        facePoint(fi, 0.5, (a - y0) / (y1 - y0), quad, 0)
        facePoint(fi, 0.5, (c - y0) / (y1 - y0), quad, 2)
        ctx.moveTo(quad[0], quad[1])
        ctx.lineTo(quad[2], quad[3])
        any = true
      }
      if (any) {
        ctx.lineWidth = 1.6
        ctx.strokeStyle = cssOf(
          keyOf((nr * 1.5 + 0.2) * e0, (ng * 1.5 + 0.2) * e0, (nb * 1.5 + 0.2) * e0, fogK),
        )
        ctx.stroke()
        ctx.lineWidth = hair
      }
    }
  }

  /** Отражение башни в полу: тающая вниз полоса цвета башни и блики её ядра */
  const drawReflection = (pl: LitePillar, b: Vector3, k: number) => {
    if (k < 0.02) return
    const half = TOWER.half
    // ближняя к камере грань башни: от неё отражение уходит «вглубь» пола
    const zf = b.z + (camera.position.z > b.z ? half : -half)
    if (
      !project(b.x - half, 0, zf, quad, 0) ||
      !project(b.x + half, 0, zf, quad, 2) ||
      !project(b.x + half, -TOWER_BODY_TOP, zf, quad, 4) ||
      !project(b.x - half, -TOWER_BODY_TOP, zf, quad, 6)
    )
      return
    const yTop = (quad[1] + quad[3]) / 2
    const yBot = Math.min((quad[5] + quad[7]) / 2, yTop + H * 0.5)
    if (yBot - yTop < 2) return
    const g = ctx.createLinearGradient(0, yTop, 0, yBot)
    g.addColorStop(0, rgba(pl.rgb, 0.11 * k))
    g.addColorStop(0.35, rgba(pl.rgb, 0.04 * k))
    g.addColorStop(1, rgba(pl.rgb, 0))
    ctx.beginPath()
    traceQuad()
    ctx.fillStyle = g
    ctx.fill()
    // блики прорезей ядра
    const L = pl.layout
    ctx.lineWidth = 1.5
    for (const j of pl.stack) {
      if (L.tone[j] !== T_CORE || L.scale[j * 3] < 3) continue
      const y = -L.home[j * 3 + 1]
      if (!project(b.x - TOWER.neckHalf, y, zf, quad, 0)) continue
      if (!project(b.x + TOWER.neckHalf, y, zf, quad, 2)) continue
      ctx.beginPath()
      ctx.moveTo(quad[0], quad[1])
      ctx.lineTo(quad[2], quad[3])
      ctx.strokeStyle = rgba(pl.rgb, 0.4 * k * Math.exp(y * 0.16))
      ctx.stroke()
    }
    ctx.lineWidth = hair
  }

  /**
   * Башня целиком. f — фокус продукта: блоки, у которых морфинг уже начался
   * (delay < f), пропускаются, их рисует общий проход по блокам
   */
  const drawTower = (pl: LitePillar, sink: number, axisD: number, f: number) => {
    const L = pl.layout
    const b = baseOf(pl)
    const cam = camera.position
    const fogK = fogOf(axisD)
    const dimK = 1 - pl.dim * 0.8
    const bootT = introBoot(pl.index, introT())
    const hv = pl.hover
    const [nr, ng, nb] = pl.lin
    /** Включение: волна света от цоколя к мачте */
    const bootAt = (y: number) => smoothstep(0, 0.14, bootT * 1.14 - (y + sink) / TOWER_TOP)
    ctx.lineWidth = hair
    const edgeSteel = keyOf(
      STEEL_HI[0] * dimK * 0.7,
      STEEL_HI[1] * dimK * 0.7,
      STEEL_HI[2] * dimK * 0.7,
      fogK,
    )

    if (landing)
      drawReflection(pl, b, (1 - clamp01(sink / 2)) * (1 - smoothstep(0, 0.2, f)) * dimK * bootT)

    // стойки дальше оси башни — до тела, ближние — после
    const dAxis = Math.hypot(b.x - cam.x, b.z - cam.z)
    const pylonPass = (front: boolean) => {
      for (const j of pl.pylons) {
        if (L.delay[j] < f) continue
        const o = j * 3
        const d = Math.hypot(b.x + L.home[o] - cam.x, b.z + L.home[o + 2] - cam.z)
        if (d < dAxis !== front) continue
        drawPylon(pl, b, j, sink, fogK, dimK, bootAt(L.home[o + 1] - sink))
      }
    }
    pylonPass(false)

    for (const j of pl.stack) {
      if (L.delay[j] < f) continue
      const o = j * 3
      const sy = L.scale[o + 1]
      const yFull = L.home[o + 1] - sy / 2 - sink
      const y1 = yFull + sy
      if (y1 < 0.02) continue
      const y0 = Math.max(0, yFull)
      const x = b.x + L.home[o]
      const z = b.z + L.home[o + 2]
      const sx = L.scale[o]
      const sz = L.scale[o + 2]
      const tone = L.tone[j]
      const boot = bootAt((y0 + y1) / 2)
      if (tone === T_UNIT) {
        drawUnit(pl, x, z, y0, y1, yFull, sx, L.seed[j], fogK, dimK, boot)
      } else if (tone === T_CORE || tone === T_ACCENT) {
        // ядро в прорезях и огонь на мачте: сплошной неон
        const pulse = 0.5 + 0.5 * Math.sin(-t * 2.2 + (y0 + sink) * 1.7 + pl.seed * 5)
        const on = boot * dimK
        const k = (1.1 + 0.9 * pulse * pulse + 1.2 * hv) * on
        const m = box(
          x,
          (y0 + y1) / 2,
          z,
          sx,
          y1 - y0,
          sz,
          nr * k + 0.13 * on,
          ng * k + 0.13 * on,
          nb * k + 0.13 * on,
          false,
          fogK,
          -1,
        )
        // ореол вокруг прорези: широкая полупрозрачная полоса вместо свечения 3D
        if (m && tone === T_CORE && sx > 3 && on > 0.05) {
          ctx.beginPath()
          faceBand(m, 0.5)
          ctx.lineWidth = Math.max(4, Math.abs(corners[5] - corners[1]) * 5)
          ctx.strokeStyle = rgba(pl.rgb, (0.1 + 0.08 * pulse + 0.1 * hv) * on * (1 - fogK))
          ctx.stroke()
          ctx.lineWidth = hair
        }
      } else {
        // тёмный металл: цоколь, крышка, передатчик, мачта
        const m = box(
          x,
          (y0 + y1) / 2,
          z,
          sx,
          y1 - y0,
          sz,
          STEEL[0] * 0.85 * dimK,
          STEEL[1] * 0.85 * dimK,
          STEEL[2] * 0.85 * dimK,
          true,
          fogK,
          edgeSteel,
        )
        // неоновая кромка на широких плитах
        if (m && sx > 2.4 && boot * dimK > 0.02 && y0 === yFull) {
          ctx.beginPath()
          faceBand(m, 0.65)
          const k = 0.8 * boot * dimK
          ctx.strokeStyle = cssOf(keyOf(nr * k, ng * k, nb * k, fogK))
          ctx.stroke()
        }
      }
    }
    flushLeds(pl, fogK, dimK)
    pylonPass(true)

    // рамку и пакеты разлетающейся башни рисует общий проход: они тоже блоки
    if (sink > 0.5 || f > 0.0005) return
    const eTop = bootAt(PILLAR_HEIGHT) * dimK
    if (eTop < 0.03) return
    // парящая рамка над передатчиком: квадрат медленно вращается и покачивается
    const ry = PILLAR_HEIGHT + TOWER.ringLift + Math.sin(t * 0.9 + pl.index) * 0.07 - sink
    const R = TOWER.ringR * Math.SQRT2
    const spin = pl.clock * 0.32 + Math.PI / 4
    ctx.beginPath()
    let ok = true
    for (let c = 0; c < 4 && ok; c++) {
      const a = spin + (c * Math.PI) / 2
      ok = project(b.x + Math.cos(a) * R, ry, b.z + Math.sin(a) * R, pt, 0)
      if (c === 0) ctx.moveTo(pt[0], pt[1])
      else ctx.lineTo(pt[0], pt[1])
    }
    if (ok) {
      ctx.closePath()
      const k = (0.95 + 0.5 * hv) * eTop
      const w = 0.14 * eTop
      ctx.lineWidth = 1.6
      ctx.strokeStyle = cssOf(keyOf(nr * k + w, ng * k + w, nb * k + w, fogK))
      ctx.stroke()
      ctx.lineWidth = hair
    }
    // пакеты: вверх с мачты и вверх по стойкам
    ctx.beginPath()
    let any = false
    for (let j = 0; j < L.count; j++) {
      const kind = L.kind[j]
      if (kind !== K_UPLINK && kind !== K_LIFT) continue
      const o4 = j * 4
      const q = (pl.clock * L.motion[o4 + 2] + L.motion[o4 + 3]) % 1
      if (kind === K_UPLINK) {
        const ang = L.motion[o4 + 1] + t * 0.3
        const r = L.motion[o4] * (1 - q * 0.7)
        if (
          !project(
            b.x + Math.cos(ang) * r,
            PILLAR_HEIGHT + 0.2 + q * UPLINK_H - sink,
            b.z + Math.sin(ang) * r,
            pt,
            0,
          )
        )
          continue
        const s = (1 - q) * (1 - q) * (2.4 + hv * 1.2) * smoothstep(0, 0.08, q)
        if (s < 0.4) continue
        ctx.rect(pt[0] - s / 2, pt[1] - s / 2, s, s)
      } else {
        const y = TOWER_BASE + 0.35 + q * (TOWER_BODY_TOP - TOWER_BASE - 0.7) - sink
        const s = smoothstep(0, 0.07, q) * (1 - smoothstep(0.9, 1, q))
        if (s < 0.2 || !project(b.x + L.motion[o4], y - 0.21, b.z + L.motion[o4 + 1], pt, 0))
          continue
        const ay = pt[1]
        if (!project(b.x + L.motion[o4], y + 0.21, b.z + L.motion[o4 + 1], pt, 0)) continue
        const w = Math.max(1.4, Math.abs(ay - pt[1]) * 0.4)
        ctx.rect(pt[0] - w / 2, pt[1], w, ay - pt[1])
      }
      any = true
    }
    if (any) {
      ctx.fillStyle = cssOf(
        keyOf((nr * 1.3 + 0.15) * eTop, (ng * 1.3 + 0.15) * eTop, (nb * 1.3 + 0.15) * eTop, fogK),
      )
      ctx.fill()
    }
  }

  /* --- потоки данных между башнями --- */
  const lanePts = new Float32Array(lanes.length * (LANE_STEPS + 1) * 2)
  const laneOk = new Uint8Array(lanes.length)
  const laneGain = new Float32Array(lanes.length)
  const laneRgb = lanes.map((l) => pillars[l.a]?.rgb ?? BG_RGB)
  const laneHead = laneRgb.map((c) =>
    rgba([c[0] * 0.55 + 0.45, c[1] * 0.55 + 0.45, c[2] * 0.55 + 0.45], 1),
  )
  const lp = new Vector3()
  /** Точка потока на экране по доле пути u (0..1): линейно между отсчётами */
  const lanePos = (li: number, u: number, out: Float32Array) => {
    const f = clamp01(u) * LANE_STEPS
    const i0 = Math.min(LANE_STEPS - 1, Math.floor(f))
    const k = f - i0
    const o = (li * (LANE_STEPS + 1) + i0) * 2
    out[0] = lanePts[o] + (lanePts[o + 2] - lanePts[o]) * k
    out[1] = lanePts[o + 1] + (lanePts[o + 3] - lanePts[o + 1]) * k
  }
  /** Ломаная потока от u0 до u1 в текущий путь холста */
  const laneTrace = (li: number, u0: number, u1: number) => {
    lanePos(li, u0, pt)
    ctx.moveTo(pt[0], pt[1])
    const base = li * (LANE_STEPS + 1)
    for (let i = Math.floor(u0 * LANE_STEPS) + 1; i < u1 * LANE_STEPS; i++)
      ctx.lineTo(lanePts[(base + i) * 2], lanePts[(base + i) * 2 + 1])
    lanePos(li, u1, pt)
    ctx.lineTo(pt[0], pt[1])
  }
  /**
   * Половина потока (half 0 — у источника, 1 — у приёмника): нить и пакеты на ней.
   * Половины сортируются по глубине вместе с башнями: поток может уходить за башню
   */
  const drawLaneHalf = (li: number, half: number) => {
    const gain = laneGain[li]
    const l = lanes[li]
    const c = laneRgb[li]
    const u0 = half * 0.5
    const u1 = u0 + 0.5
    ctx.lineWidth = 1
    ctx.beginPath()
    laneTrace(li, u0, u1)
    ctx.strokeStyle = rgba(c, 0.3 * gain)
    ctx.stroke()
    // пакеты: в каждом «слоте» потока серия битов и яркая голова, как в шейдере
    const off = (t * l.speed) / SLOT - l.seed * 23
    const first = Math.floor((u0 * l.length) / SLOT - off) - 1
    const last = Math.floor((u1 * l.length) / SLOT - off) + 1
    for (let pass = 0; pass < 2; pass++) {
      const a = pass === 0 ? 0.32 : 0.82
      const z = pass === 0 ? 0.82 : 0.95
      let any = false
      ctx.beginPath()
      for (let bi = first; bi <= last; bi++) {
        if (hash(bi * 7.13 + l.seed * 31) < 0.34) continue
        // у портов пакеты гаснут
        const ua = Math.max(u0, 0.03, ((bi + a + off) * SLOT) / l.length)
        const ub = Math.min(u1, 0.97, ((bi + z + off) * SLOT) / l.length)
        if (ub - ua < 0.004) continue
        laneTrace(li, ua, ub)
        any = true
      }
      if (!any) continue
      if (pass === 0) {
        ctx.lineWidth = 1.6
        ctx.strokeStyle = rgba(c, 0.85 * gain)
        ctx.stroke()
      } else {
        ctx.lineWidth = 2.4
        ctx.globalAlpha = Math.min(1, gain)
        ctx.strokeStyle = laneHead[li]
        ctx.stroke()
        ctx.globalAlpha = 1
      }
    }
    ctx.lineWidth = hair
  }
  const laneMarkers: Marker[] = lanes.flatMap((_, li) => [
    { depth: 0, draw: () => drawLaneHalf(li, 0) },
    { depth: 0, draw: () => drawLaneHalf(li, 1) },
  ])
  /** Проекция потоков и их яркость; видимые половины — в общую сортировку */
  const collectLanes = () => {
    const live = introLinks(introT())
    if (live < 0.01) return
    const cam = camera.position
    for (let li = 0; li < lanes.length; li++) {
      const l = lanes[li]
      const A = pillars[l.a]
      const B = pillars[l.b]
      const hv = Math.max(A.hover, B.hover)
      // у наведённой башни потоки ярче, остальные уходят в тень
      const gain = A.power * B.power * live * (1 + (1.7 * hv - 0.78) * hoverAny)
      laneGain[li] = gain
      if (gain < 0.02) continue
      let ok = 1
      for (let k = 0; k <= LANE_STEPS && ok; k++) {
        lanePoint(l, k / LANE_STEPS, lp)
        if (!project(lp.x, lp.y, lp.z, lanePts, (li * (LANE_STEPS + 1) + k) * 2)) ok = 0
      }
      laneOk[li] = ok
      if (!ok) continue
      for (let half = 0; half < 2; half++) {
        lanePoint(l, 0.25 + half * 0.5, lp)
        const m = laneMarkers[li * 2 + half]
        m.depth = Math.hypot(lp.x - cam.x, lp.y - cam.y, lp.z - cam.z)
        markers.push(m)
      }
    }
  }

  /* --- блоки формаций: поза → проекция → цвет (порт Pillar.useFrame и шейдера) --- */
  const hp = new Vector3()
  const hq = new Quaternion()
  const hs = new Vector3()
  const fp = new Vector3()
  const fq = new Quaternion()
  const fs = new Vector3()
  const pos = new Vector3()
  const quat = new Quaternion()
  const scl = new Vector3()
  const tq = new Quaternion()
  const axis = new Vector3()
  const pq = new Vector3()
  const UP = new Vector3(0, 1, 0)
  const towerMarkers: Marker[] = pillars.map(() => ({ depth: 0, draw: () => {} }))

  /** Экранные точки и габариты башен — для подписей, панели и наведения */
  const writeDom = (pl: LitePillar, sink: number, axisD: number) => {
    const i = pl.index
    const b = baseOf(pl)
    const o = i * POINT_STRIDE
    if (project(b.x, 0, b.z, pt, 0)) {
      points[o] = pt[0]
      points[o + 1] = pt[1]
    }
    if (project(b.x, PILLAR_HEIGHT * 0.55 - sink, b.z, pt, 0)) {
      points[o + 2] = pt[0]
      points[o + 3] = pt[1]
    }
    if (project(b.x, TOWER_TOP + 0.2 - sink, b.z, pt, 0)) {
      points[o + 4] = pt[0]
      points[o + 5] = pt[1]
    }
    const bo = i * BOX_STRIDE
    let minX = Infinity
    let maxX = -Infinity
    let minY = Infinity
    let maxY = -Infinity
    let ok = sink < 1
    for (let c = 0; c < 8 && ok; c++) {
      ok = project(
        b.x + (c & 1 ? TOWER_HALF : -TOWER_HALF),
        c & 2 ? PILLAR_HEIGHT : 0,
        b.z + (c & 4 ? TOWER_HALF : -TOWER_HALF),
        pt,
        0,
      )
      minX = Math.min(minX, pt[0])
      maxX = Math.max(maxX, pt[0])
      minY = Math.min(minY, pt[1])
      maxY = Math.max(maxY, pt[1])
    }
    if (ok) {
      boxes[bo] = minX
      boxes[bo + 1] = minY
      boxes[bo + 2] = maxX
      boxes[bo + 3] = maxY
      boxes[bo + 4] = axisD
    } else {
      boxes.fill(0, bo, bo + 4)
      boxes[bo + 2] = -1
    }
  }

  const collect = () => {
    let n = 0
    markers.length = 0
    const cam = camera.position
    for (let pi = 0; pi < pillars.length; pi++) {
      const pl = pillars[pi]
      const sink = sinkOf(pl)
      const L = pl.layout
      const F = pl.formation
      const b = baseOf(pl)
      const f = pl.focus
      const hv = pl.hover
      const morphing = f > 0.0005
      const axisD = Math.hypot(b.x - cam.x, PILLAR_HEIGHT * 0.5 - sink - cam.y, b.z - cam.z)
      // подписи и наведение не зависят от загрузочного подъёма: как в 3D
      if (landing) writeDom(pl, productMode * SINK_DEPTH, axisD)
      // башня (или то, что от неё осталось на месте) рисуется целиком, с панелями,
      // в общей сортировке — по оси; улетающие блоки идут ниже поштучно
      if (sink < SINK_DEPTH - 0.2 && f < MAX_DELAY) {
        const m = towerMarkers[pi]
        m.depth = axisD
        m.draw = () => drawTower(pl, sink, axisD, f)
        markers.push(m)
      }
      if (!morphing) continue
      F.update(t)
      const dimK = 1 - pl.dim * 0.8
      const boot = introBoot(pl.index, introT())
      const [nr0, ng0, nb0] = pl.lin
      const clock = pl.clock
      const railSpan = TOWER_BODY_TOP - TOWER_BASE - 0.7
      const ringSpin = clock * 0.32

      for (let i = 0; i < L.count; i++) {
        const k = L.kind[i]
        const sd = L.seed[i]
        const o3 = i * 3
        const o4 = i * 4
        const p = clamp01((f - L.delay[i]) / (1 - MAX_DELAY))
        // резерв виден только в полёте, а блоки тела до вылета рисует drawTower
        if (p <= 0 && (k === K_CELL || k === K_BODY)) continue
        hp.set(L.home[o3], L.home[o3 + 1], L.home[o3 + 2])
        hs.set(L.scale[o3], L.scale[o3 + 1], L.scale[o3 + 2])
        hq.identity()
        let glow = 0
        if (k === K_LIFT) {
          const q = (clock * L.motion[o4 + 2] + L.motion[o4 + 3]) % 1
          hp.y = TOWER_BASE + 0.35 + q * railSpan
          hs.multiplyScalar(smoothstep(0, 0.07, q) * (1 - smoothstep(0.9, 1, q)))
          glow = 0.7
        } else if (k === K_UPLINK) {
          const q = (clock * L.motion[o4 + 2] + L.motion[o4 + 3]) % 1
          const ang = L.motion[o4 + 1] + t * 0.3
          const r = L.motion[o4] * (1 - q * 0.7)
          hp.set(Math.cos(ang) * r, PILLAR_HEIGHT + 0.2 + q * UPLINK_H, Math.sin(ang) * r)
          hs.multiplyScalar((1 - q) * (1 - q) * (1 + hv * 0.5) * smoothstep(0, 0.08, q))
          glow = 0.5
        } else if (k === K_RING) {
          const ang = ringSpin + L.motion[o4] * (Math.PI / 2)
          hp.set(
            Math.cos(ang) * TOWER.ringR,
            PILLAR_HEIGHT + TOWER.ringLift + Math.sin(t * 0.9 + pl.index) * 0.07,
            Math.sin(ang) * TOWER.ringR,
          )
          hq.setFromAxisAngle(UP, -(ang + Math.PI / 2))
          glow = 0.25 + hv * 0.6
        }
        hp.add(b)
        hp.y -= sink

        let mix = 0
        if (p <= 0) {
          const top = hp.y + hs.y / 2
          if (top < 0.02) continue
          // блок наполовину под полом: показываем только то, что над ним
          if (hp.y - hs.y / 2 < 0) {
            hs.y = top
            hp.y = top / 2
          }
          pos.copy(hp)
          quat.copy(hq)
          scl.copy(hs)
        } else {
          const g = F.get(i, t, fp, fq, fs)
          fp.add(STAGE)
          const ee = easeInOutCubic(p)
          mix = ee
          pos.lerpVectors(hp, fp, ee)
          const arc = Math.sin(Math.PI * ee)
          pos.y += arc * (1.1 + sd * 1.8)
          quat.slerpQuaternions(hq, fq, ee)
          if (ee < 1) {
            axis.set(L.axis[o3], L.axis[o3 + 1], L.axis[o3 + 2])
            tq.setFromAxisAngle(axis, arc * Math.PI * (0.5 + sd))
            quat.multiply(tq)
          }
          // тяжёлые блоки башни сжимаются в начале полёта, а не тянутся через всю сцену
          scl.lerpVectors(hs, fs, smoothstep(0, 0.45, ee))
          glow = glow * (1 - ee) + g * ee + arc * 0.55
          if (pos.y < -0.25) continue
        }

        // скрытые блоки (масштаб 0) не проецируем
        if (scl.x < 0.004 || scl.y < 0.004 || scl.z < 0.004) continue

        // оси блока × половина размера
        const { x: qx, y: qy, z: qz, w: qw } = quat
        const hx = scl.x * 0.5
        const hy = scl.y * 0.5
        const hz = scl.z * 0.5
        const a0 = (1 - 2 * (qy * qy + qz * qz)) * hx
        const a1 = 2 * (qx * qy + qz * qw) * hx
        const a2 = 2 * (qx * qz - qy * qw) * hx
        const b0 = 2 * (qx * qy - qz * qw) * hy
        const b1 = (1 - 2 * (qx * qx + qz * qz)) * hy
        const b2 = 2 * (qy * qz + qx * qw) * hy
        const c0 = 2 * (qx * qz + qy * qw) * hz
        const c1 = 2 * (qy * qz - qx * qw) * hz
        const c2 = (1 - 2 * (qx * qx + qy * qy)) * hz

        const o16 = n * 16
        let minX = Infinity
        let maxX = -Infinity
        let minY = Infinity
        let maxY = -Infinity
        let behind = false
        for (let c = 0; c < 8; c++) {
          const sx = c & 1 ? 1 : -1
          const sy = c & 2 ? 1 : -1
          const sz = c & 4 ? 1 : -1
          const ok = project(
            pos.x + sx * a0 + sy * b0 + sz * c0,
            pos.y + sx * a1 + sy * b1 + sz * c1,
            pos.z + sx * a2 + sy * b2 + sz * c2,
            scr,
            o16 + c * 2,
          )
          if (!ok) {
            behind = true
            break
          }
          const X = scr[o16 + c * 2]
          const Y = scr[o16 + c * 2 + 1]
          if (X < minX) minX = X
          if (X > maxX) maxX = X
          if (Y < minY) minY = Y
          if (Y > maxY) maxY = Y
        }
        if (behind || maxX < 0 || minX > W || maxY < 0 || minY > H) continue

        // видимые грани: нормаль смотрит на камеру
        const vx = cam.x - pos.x
        const vy = cam.y - pos.y
        const vz = cam.z - pos.z
        const dA = a0 * vx + a1 * vy + a2 * vz
        const dB = b0 * vx + b1 * vy + b2 * vz
        const dC = c0 * vx + c1 * vy + c2 * vz
        const aa = a0 * a0 + a1 * a1 + a2 * a2
        const bb = b0 * b0 + b1 * b1 + b2 * b2
        const cc = c0 * c0 + c1 * c1 + c2 * c2
        let mask = 0
        if (dA > aa) mask |= 1
        else if (-dA > aa) mask |= 2
        if (dB > bb) mask |= 4
        else if (-dB > bb) mask |= 8
        if (dC > cc) mask |= 16
        else if (-dC > cc) mask |= 32
        if (!mask) continue

        // цвет — как в шейдере блока: в башне металл или неон, в формации тёмное
        // стекло, залитое цветом продукта по «свечению», и светлые рёбра
        let nr = nr0
        let ng = ng0
        let nb = nb0
        if (mix > 0 && F.tint) {
          const tt = F.tint(i)
          nr *= 1 + (tt[0] - 1) * mix
          ng *= 1 + (tt[1] - 1) * mix
          nb *= 1 + (tt[2] - 1) * mix
        }
        const tone = L.tone[i]
        const neonTone = tone === T_CORE || tone === T_ACCENT
        const dist = Math.sqrt(vx * vx + vy * vy + vz * vz)
        const fogK = fogOf(dist)
        // шаг свечения 0,125: соседние блоки чаще попадают в одну серию отрисовки
        const fill = Math.round(Math.min(1.6, glow) * 8) / 8
        const home = 1 - mix
        const em = ((neonTone ? (1.1 + glow * 1.2) * boot * home : 0) + (0.1 + 1.3 * fill) * mix) * dimK
        // затеняемая часть (металл башни → стекло формации) и плоская (неон)
        const kd = (neonTone ? mix : 1) * dimK
        const dr = (STEEL[0] * home + FORM[0] * mix) * kd
        const dg = (STEEL[1] * home + FORM[1] * mix) * kd
        const db = (STEEL[2] * home + FORM[2] * mix) * kd
        const er = nr * em
        const eg = ng * em
        const eb = nb * em
        if (mask & 3) {
          const s = (mask & 1 ? 1 : -1) / Math.sqrt(aa)
          const l = lightOf(a0 * s, a1 * s, a2 * s)
          faceK[n * 3] = keyOf(dr * l + er, dg * l + eg, db * l + eb, fogK)
        }
        if (mask & 12) {
          const s = (mask & 4 ? 1 : -1) / Math.sqrt(bb)
          const l = lightOf(b0 * s, b1 * s, b2 * s)
          faceK[n * 3 + 1] = keyOf(dr * l + er, dg * l + eg, db * l + eb, fogK)
        }
        if (mask & 48) {
          const s = (mask & 16 ? 1 : -1) / Math.sqrt(cc)
          const l = lightOf(c0 * s, c1 * s, c2 * s)
          faceK[n * 3 + 2] = keyOf(dr * l + er, dg * l + eg, db * l + eb, fogK)
        }
        // рёбра: у металла фаска ловит свет, у формации светятся цветом продукта
        const ek = (0.3 + 0.9 * fill) * mix * dimK
        const eh = neonTone ? 0 : home * dimK * 0.8
        edgeK[n] = keyOf(
          er + (nr * 0.75 + 0.25) * ek + STEEL_HI[0] * eh,
          eg + (ng * 0.75 + 0.25) * ek + STEEL_HI[1] * eh,
          eb + (nb * 0.75 + 0.25) * ek + STEEL_HI[2] * eh,
          Math.round(fogK * 8) / 8,
        )

        faceMask[n] = mask
        depth[n] = dist
        bbox[n * 4] = minX
        bbox[n * 4 + 1] = minY
        bbox[n * 4 + 2] = maxX
        bbox[n * 4 + 3] = maxY
        n++
      }
    }
    return n
  }

  /* --- отрисовка --- */

  /** Небо на высоте h (синус угла над горизонтом): зенит, дымка и зарево, как в 3D */
  const skyCss = (h: number, glowOn: number) => {
    const k = smoothstep(0, 0.22, h)
    const g = (Math.exp(-h * 16) * 0.5 + Math.exp(-h * 90) * 0.9) * 0.8 * glowOn
    return cssLin(
      HAZE_LIN[0] + (BG_LIN[0] - HAZE_LIN[0]) * k + GLOW[0] * g,
      HAZE_LIN[1] + (BG_LIN[1] - HAZE_LIN[1]) * k + GLOW[1] * g,
      HAZE_LIN[2] + (BG_LIN[2] - HAZE_LIN[2]) * k + GLOW[2] * g,
    )
  }
  const tanOf = (h: number) => h / Math.sqrt(1 - h * h)
  const fwd = new Vector3()

  /**
   * Небо и пол полосой высоты HH вокруг горизонта yh: тёмное небо, зарево над
   * горизонтом и пол, уходящий в дымку. Всё зависит только от расстояния до горизонта
   */
  const paintBackdrop = (c: Ctx2D, yh: number, HH: number, glowOn: number, eye: number) => {
    c.fillStyle = BG
    c.fillRect(0, 0, W, HH)
    // пикселей на единицу тангенса угла — перевод высоты над горизонтом в пиксели
    const fpx = H / (2 * Math.tan((camera.fov * Math.PI) / 360))
    const span = tanOf(SKY_TOP) * fpx
    if (yh > 0) {
      const g = c.createLinearGradient(0, yh - span, 0, yh)
      for (const h of SKY_STOPS) g.addColorStop(clamp01(1 - (tanOf(h) * fpx) / span), skyCss(h, glowOn))
      c.fillStyle = g
      const y0 = Math.max(0, yh - span)
      c.fillRect(0, y0, W, Math.min(HH, yh) - y0)
    }
    if (yh < HH) {
      // пол: у горизонта дымка (туман), ближе к камере тёмное зеркало
      const dyFar = (eye * fpx) / fog.far
      const dyNear = Math.max(dyFar + 8, (eye * fpx) / fog.near)
      const fr = FLOOR[0] * 0.6 + HAZE_LIN[0] * 0.14
      const fg = FLOOR[1] * 0.6 + HAZE_LIN[1] * 0.14
      const fb = FLOOR[2] * 0.6 + HAZE_LIN[2] * 0.14
      const end = dyNear * 1.6
      const g = c.createLinearGradient(0, yh, 0, yh + end)
      g.addColorStop(0, skyCss(0, glowOn * 0.25))
      g.addColorStop(clamp01(dyFar / end), cssLin(HAZE_LIN[0], HAZE_LIN[1], HAZE_LIN[2]))
      for (const q of [0.25, 0.5, 0.75]) {
        const k = (1 - q) * (1 - q)
        g.addColorStop(
          clamp01((dyFar + (dyNear - dyFar) * q) / end),
          cssLin(
            fr + (HAZE_LIN[0] - fr) * k,
            fg + (HAZE_LIN[1] - fg) * k,
            fb + (HAZE_LIN[2] - fb) * k,
          ),
        )
      }
      g.addColorStop(clamp01(dyNear / end), cssLin(fr, fg, fb))
      g.addColorStop(1, cssLin(fr, fg, fb))
      c.fillStyle = g
      const y0 = Math.max(0, yh)
      c.fillRect(0, y0, W, HH - y0)
    }
  }

  /**
   * Снимок фона. Градиент на весь экран — самая дорогая заливка кадра без
   * видеокарты, а меняется фон редко: пока камера стоит (или лишь покачивается
   * за курсором), снимок копируется со сдвигом по горизонту. Снят с запасом по
   * высоте; пока фон меняется каждый кадр (прокрутка), рисуется напрямую.
   */
  const BACKDROP_MARGIN = 96
  const BACKDROP_SETTLE = 4
  let backdrop: Sprite | null = null
  let backdropKey = ""
  let backdropAt = 0
  let seenKey = ""
  let settled = 0
  const bakeBackdrop = (yh: number, glowOn: number, eye: number, k: number) => {
    const surface = makeSurface(canvas.width, Math.round((H + BACKDROP_MARGIN * 2) * k))
    const c = surface?.getContext("2d", { alpha: false }) as Ctx2D | null
    if (!surface || !c) return null
    c.setTransform(k, 0, 0, k, 0, 0)
    paintBackdrop(c, yh + BACKDROP_MARGIN, H + BACKDROP_MARGIN * 2, glowOn, eye)
    // ImageBitmap копируется без снимка исходного холста на каждом кадре
    return "transferToImageBitmap" in surface ? surface.transferToImageBitmap() : surface
  }

  const drawBackground = () => {
    const cam = camera.position
    fwd.subVectors(look, cam)
    fwd.y = 0
    const flat =
      !landing ||
      fwd.lengthSq() < 1e-6 ||
      !project(cam.x + fwd.normalize().x * 4000, cam.y, cam.z + fwd.z * 4000, pt, 0) ||
      pt[1] < -H ||
      pt[1] > H * 2
    if (flat) {
      ctx.fillStyle = BG
      ctx.fillRect(0, 0, W, H)
      return
    }
    const yh = pt[1]
    const glowOn = 1 - productMode * 0.85
    const eye = Math.max(0.5, cam.y)
    const k = ratio * scale
    const key = `${Math.round(glowOn * 32)}|${Math.round(eye * 8)}|${Math.round(fog.near * 2)}|${Math.round(fog.far / 2)}|${canvas.width}|${canvas.height}`
    settled = key === seenKey ? settled + 1 : 0
    seenKey = key
    const fits = backdrop !== null && key === backdropKey && Math.abs(yh - backdropAt) <= BACKDROP_MARGIN
    if (!fits && settled >= BACKDROP_SETTLE) {
      if (backdrop && "close" in backdrop) backdrop.close()
      backdrop = bakeBackdrop(yh, glowOn, eye, k)
      backdropKey = key
      backdropAt = yh
    }
    if (backdrop && key === backdropKey && Math.abs(yh - backdropAt) <= BACKDROP_MARGIN) {
      ctx.setTransform(1, 0, 0, 1, 0, 0)
      ctx.drawImage(backdrop, 0, Math.round((yh - backdropAt - BACKDROP_MARGIN) * k))
      ctx.setTransform(k, 0, 0, k, 0, 0)
      return
    }
    paintBackdrop(ctx, yh, H, glowOn, eye)
  }

  /** Сетка пола: мелкий шаг 2 рядом со сценой, крупный 10 до горизонта */
  /**
   * Линии светятся поверх пола. Сложение («lighter») без видеокарты идёт по
   * медленному пути, а тонких линий здесь сотни, поэтому тот же вклад даёт
   * обычное наложение: яркий цвет с прозрачностью, равной вкладу линии
   */
  const FLOOR_STYLES = Array.from({ length: FLOOR_BANDS }, (_, b) => {
    const k = ((b + 1) / FLOOR_BANDS) * 0.5
    const v = [toSrgb(GRID[0] * k), toSrgb(GRID[1] * k), toSrgb(GRID[2] * k)]
    const a = Math.max(v[0], v[1], v[2], 1e-3)
    return rgba([v[0] / a, v[1] / a, v[2] / a], a)
  })
  const drawGround = () => {
    for (const s of floor) s.n = 0
    const cam = camera.position
    const cx = landing ? look.x : STAGE.x
    const cz = landing ? look.z : STAGE.z
    /** skip — шаг более крупной сетки: её линии здесь не повторяем */
    const grid = (step: number, R: number, seg: number, gain: number, skip = 0) => {
      const x0 = Math.floor((cx - R) / step) * step
      const z0 = Math.floor((cz - R) / step) * step
      const dup = (v: number) => skip > 0 && Math.abs(v / skip - Math.round(v / skip)) < 0.01
      const add = (xa: number, za: number, xb: number, zb: number) => {
        const mx = (xa + xb) / 2
        const mz = (za + zb) / 2
        const d = Math.hypot(mx - cam.x, cam.y, mz - cam.z)
        let a = (1 - smoothstep(fog.near * 0.7, fog.far * 0.8, d)) * gain
        if (!landing) a *= 1 - smoothstep(5, 13, Math.hypot(mx - STAGE.x, mz - STAGE.z))
        if (a < 0.08) return
        segment(xa, 0, za, xb, 0, zb, floor[Math.min(FLOOR_BANDS - 1, (a * FLOOR_BANDS) | 0)])
      }
      for (let x = x0; x <= cx + R; x += step)
        if (!dup(x)) for (let z = z0; z < cz + R; z += seg) add(x, z, x, z + seg)
      for (let z = z0; z <= cz + R; z += step)
        if (!dup(z)) for (let x = x0; x < cx + R; x += seg) add(x, z, x + seg, z)
    }
    if (landing) {
      grid(10, 110, 10, 1)
      grid(2, 26, 4, 0.4, 10)
    } else grid(2, 16, 2, 1)
    ctx.lineWidth = hair
    for (let bi = 0; bi < FLOOR_BANDS; bi++) {
      if (!floor[bi].n) continue
      ctx.beginPath()
      floor[bi].trace(ctx)
      ctx.strokeStyle = FLOOR_STYLES[bi]
      ctx.stroke()
    }
  }

  /** Спрайт на полу: проекция круга радиуса R вокруг (x, z) — сплюснутый эллипс */
  const floorSprite = (img: Sprite | null, x: number, z: number, R: number, a: number) => {
    if (!img || a < 0.004 || !project(x, 0, z, pt, 0)) return
    const cx = pt[0]
    const cy = pt[1]
    if (!project(x + R, 0, z, pt, 0)) return
    const rx = Math.max(4, Math.abs(pt[0] - cx))
    if (!project(x, 0, z + R, pt, 0)) return
    const ry = Math.max(rx * 0.06, Math.abs(pt[1] - cy))
    ctx.globalAlpha = Math.min(1, a)
    ctx.drawImage(img, cx - rx, cy - ry, rx * 2, ry * 2)
  }

  /** Квадратный контур на полу вокруг (x, z) в текущий путь */
  const floorSquare = (x: number, z: number, r: number) => {
    lines.n = 0
    segment(x - r, 0, z - r, x + r, 0, z - r, lines)
    segment(x + r, 0, z - r, x + r, 0, z + r, lines)
    segment(x + r, 0, z + r, x - r, 0, z + r, lines)
    segment(x - r, 0, z + r, x - r, 0, z - r, lines)
    lines.trace(ctx)
  }

  /** Трассы на полу между башнями: [x0, z0, x1, z1, башня a, башня b] */
  const traces: [number, number, number, number, number, number][] = []
  if (landing) {
    const inset = TOWER.plinth[0][0] + 0.5
    for (let a = 0; a < 4; a++)
      for (let b = a + 1; b < 4; b++) {
        const A = PILLAR_POSITIONS[a]
        const B = PILLAR_POSITIONS[b]
        const len = Math.hypot(B.x - A.x, B.z - A.z)
        const dx = (B.x - A.x) / len
        const dz = (B.z - A.z) / len
        const r = inset / Math.max(Math.abs(dx), Math.abs(dz))
        for (const o of [-0.25, 0.25])
          traces.push([
            A.x + dx * r - dz * o,
            A.z + dz * r + dx * o,
            B.x - dx * r - dz * o,
            B.z - dz * r + dx * o,
            a,
            b,
          ])
      }
  }

  /**
   * Свет на полу: пятна под башнями и под формацией, контуры вокруг цоколей
   * с расходящимся «пингом» при наведении, трассы между башнями с импульсами
   */
  const drawFloorLight = () => {
    let stage = 0
    let lead = pillars[0]
    for (const pl of pillars) {
      if (pl.focus > stage) {
        stage = pl.focus
        lead = pl
      }
      if (!landing) continue
      const on = pl.power * (1 - hoverAny * (1 - pl.hover) * 0.7)
      const b = baseOf(pl)
      floorSprite(pl.pool, b.x, b.z, 13, on * 0.55)
    }
    // свет под собранной формацией — цвета её продукта
    floorSprite(lead.pool, STAGE.x, STAGE.z, 15, smoothstep(0.5, 1, stage) * 0.6)
    ctx.globalAlpha = 1
    if (landing) {
      for (const pl of pillars) {
        const on = pl.power * (1 - hoverAny * (1 - pl.hover) * 0.7)
        if (on < 0.03) continue
        const b = baseOf(pl)
        const hv = pl.hover
        ctx.lineWidth = 1
        ctx.beginPath()
        floorSquare(b.x, b.z, 3.75)
        ctx.strokeStyle = rgba(pl.rgb, on * (0.5 + 0.5 * hv))
        ctx.stroke()
        ctx.beginPath()
        floorSquare(b.x, b.z, 4.55)
        ctx.strokeStyle = rgba(pl.rgb, on * (0.2 + 0.3 * hv))
        ctx.stroke()
        if (hv > 0.02) {
          const ping = (t * 0.45) % 1
          ctx.beginPath()
          floorSquare(b.x, b.z, 3.75 + ping * 3.4)
          ctx.strokeStyle = rgba(pl.rgb, on * (1 - ping) * hv)
          ctx.stroke()
        }
      }
      const live = introLinks(introT())
      if (live > 0.02) {
        traces.forEach(([x0, z0, x1, z1, a, b], k) => {
          const A = pillars[a]
          const B = pillars[b]
          const hv = Math.max(A.hover, B.hover)
          const on = A.power * B.power * live * (1 - hoverAny * (1 - hv) * 0.75)
          if (on < 0.03) return
          const c = k % 2 ? B.rgb : A.rgb
          lines.n = 0
          segment(x0, 0, z0, x1, 0, z1, lines)
          ctx.lineWidth = 1
          ctx.beginPath()
          lines.trace(ctx)
          ctx.strokeStyle = rgba(c, 0.22 * on)
          ctx.stroke()
          // импульс: штрих бежит от башни к башне, по двум жилам навстречу
          const len = Math.hypot(x1 - x0, z1 - z0)
          const dir = k % 2 ? -1 : 1
          const off = (((t * 3 * dir + k * 2.1) % 5.5) + 5.5) % 5.5
          lines.n = 0
          for (let s = off - 5.5; s < len; s += 5.5) {
            const sa = Math.max(0, s)
            const sb = Math.min(len, s + 1.2)
            if (sb - sa < 0.1) continue
            segment(
              x0 + ((x1 - x0) * sa) / len,
              0,
              z0 + ((z1 - z0) * sa) / len,
              x0 + ((x1 - x0) * sb) / len,
              0,
              z0 + ((z1 - z0) * sb) / len,
              lines,
            )
          }
          ctx.lineWidth = 1.8
          ctx.beginPath()
          lines.trace(ctx)
          ctx.strokeStyle = rgba(c, 0.8 * on)
          ctx.stroke()
        })
      }
    }
    ctx.lineWidth = hair
  }

  const addItem = (id: number) => {
    const m = faceMask[id]
    const o = id * 16
    for (let fi = 0; fi < 6; fi++) {
      if (!(m & (1 << fi))) continue
      runBatch.fill(faceK[id * 3 + (fi >> 1)]).add(scr, o, FACES[fi])
      runBatch.edges.add(scr, o, FACES[fi])
    }
  }

  const drawBlocks = (n: number) => {
    for (let j = 0; j < n; j++) order[j] = j
    for (let j = 0; j < markers.length; j++) {
      order[n + j] = N + j
      depth[N + j] = markers[j].depth
    }
    const sorted = order.subarray(0, n + markers.length).sort((a, b) => depth[b] - depth[a])
    ctx.lineWidth = hair
    // серия: блоки с рёбрами одного цвета подряд по глубине, не перекрывающиеся на экране
    let run = false
    let re = 0
    let rx0 = 0
    let ry0 = 0
    let rx1 = 0
    let ry1 = 0
    const flush = () => {
      if (!run) return
      runBatch.draw(ctx, re)
      run = false
    }
    for (let j = 0; j < sorted.length; j++) {
      const id = sorted[j]
      if (id >= N) {
        flush()
        ctx.lineWidth = hair
        markers[id - N].draw()
        ctx.lineWidth = hair
        continue
      }
      const o4 = id * 4
      const x0 = bbox[o4]
      const y0 = bbox[o4 + 1]
      const x1 = bbox[o4 + 2]
      const y1 = bbox[o4 + 3]
      if (run && edgeK[id] === re && (x0 > rx1 || x1 < rx0 || y0 > ry1 || y1 < ry0)) {
        rx0 = Math.min(rx0, x0)
        ry0 = Math.min(ry0, y0)
        rx1 = Math.max(rx1, x1)
        ry1 = Math.max(ry1, y1)
      } else {
        flush()
        run = true
        re = edgeK[id]
        rx0 = x0
        ry0 = y0
        rx1 = x1
        ry1 = y1
      }
      addItem(id)
    }
    flush()
  }

  /** Связи нейросети AIRUN — тонкие светящиеся линии под узлами; яркость по уровням */
  const drawLinks = () => {
    for (const pl of pillars) {
      const Lk = pl.formation.links
      if (!Lk) continue
      const vis = smoothstep(0.55, 1, pl.focus)
      if (vis < 0.01) continue
      for (const band of linkBands) band.n = 0
      for (let j = 0; j < Lk.count; j++) {
        const k = Lk.get(j, la, lb) * vis
        if (k < 0.03) continue
        segment(
          la.x + STAGE.x,
          la.y + STAGE.y,
          la.z + STAGE.z,
          lb.x + STAGE.x,
          lb.y + STAGE.y,
          lb.z + STAGE.z,
          linkBands[Math.min(LINK_BANDS - 1, (k * 10) | 0)],
        )
      }
      ctx.lineWidth = hair
      for (let bi = 0; bi < LINK_BANDS; bi++) {
        if (!linkBands[bi].n) continue
        ctx.beginPath()
        linkBands[bi].trace(ctx)
        ctx.strokeStyle = rgba(pl.rgb, Math.min(1, (bi + 0.5) * 0.14))
        ctx.stroke()
      }
    }
  }

  /** Рамка «робота» ARPA и плоскость сканера KOLOKO — как в 3D */
  const drawExtras = () => {
    for (const pl of pillars) {
      const vis = smoothstep(0.55, 1, pl.focus)
      if (vis < 0.01) continue
      if (pl.slug === "arpa") {
        const s = 2.05
        ctx.beginPath()
        let ok = true
        const cs: [number, number][] = [
          [s, s],
          [s, -s],
          [-s, -s],
          [-s, s],
        ]
        cs.forEach(([y, z], i) => {
          pq.set(0, y, z).applyQuaternion(ARPA_TILT).add(STAGE)
          ok = project(pq.x, pq.y, pq.z, pt, 0) && ok
          if (i === 0) ctx.moveTo(pt[0], pt[1])
          else ctx.lineTo(pt[0], pt[1])
        })
        ctx.closePath()
        pq.set(-ARPA_SPAN, -s, 0).applyQuaternion(ARPA_TILT).add(STAGE)
        if (project(pq.x, pq.y, pq.z, pt, 0)) ctx.moveTo(pt[0], pt[1])
        pq.set(ARPA_SPAN, -s, 0).applyQuaternion(ARPA_TILT).add(STAGE)
        if (project(pq.x, pq.y, pq.z, pt, 0)) ctx.lineTo(pt[0], pt[1])
        if (ok) {
          ctx.strokeStyle = rgba(pl.rgb, vis)
          ctx.lineWidth = 2
          ctx.stroke()
        }
      } else if (pl.slug === "koloko") {
        const half = (KOLOKO_CELL * 10 + 0.5) / 2
        const ang = kolokoSpin(t)
        const y = STAGE.y + kolokoScanY(t)
        ctx.beginPath()
        let ok = true
        for (let c = 0; c < 4; c++) {
          const lx = c === 0 || c === 3 ? -half : half
          const lz = c < 2 ? -half : half
          pq.set(lx, 0, lz).applyAxisAngle(UP, ang)
          ok = project(STAGE.x + pq.x, y, STAGE.z + pq.z, pt, 0) && ok
          if (c === 0) ctx.moveTo(pt[0], pt[1])
          else ctx.lineTo(pt[0], pt[1])
        }
        ctx.closePath()
        if (ok) {
          ctx.fillStyle = rgba(pl.rgb, 0.1 * vis)
          ctx.fill()
          ctx.strokeStyle = rgba(pl.rgb, 0.85 * vis)
          ctx.lineWidth = 1.2
          ctx.stroke()
        }
      }
    }
    ctx.lineWidth = hair
  }

  /**
   * Края сцены продукта растворяются в фоне страницы — как CSS-маска 3D-версии
   * (эллипс: до 62% радиуса сцена видна целиком). Маска на анимированном холсте
   * без видеокарты пересчитывалась бы на каждом кадре, градиент здесь дешевле.
   */
  const drawEdgeFade = () => {
    if (landing) return
    if (!edgeFade) {
      edgeFade = ctx.createRadialGradient(0, 0, 0, 0, 0, W / 2)
      edgeFade.addColorStop(0.62, rgba(BG_RGB, 0))
      edgeFade.addColorStop(1, rgba(BG_RGB, 1))
    }
    ctx.save()
    ctx.translate(W / 2, H / 2)
    ctx.scale(1, H / W)
    ctx.fillStyle = edgeFade
    ctx.fillRect(-W / 2, -W / 2, W, W)
    ctx.restore()
  }

  return {
    input,
    boxes,
    points,
    resize,
    setScale(next) {
      scale = next
      applySize()
    },
    frame(dt) {
      t += dt
      if (intro && t > INTRO.total) intro = false
      const busy = update(dt)
      const k = ratio * scale
      hair = 1 / k
      ctx.setTransform(k, 0, 0, k, 0, 0)
      ctx.globalCompositeOperation = "source-over"
      ctx.globalAlpha = 1
      drawBackground()
      drawGround()
      drawFloorLight()
      // сначала позы блоков (и состояние формаций этого кадра), потом связи под узлами
      const n = collect()
      collectLanes()
      drawLinks()
      drawBlocks(n)
      drawExtras()
      drawEdgeFade()
      return busy
    },
  }
}

export type Scheduler = {
  request(cb: (now: number) => void): number
  cancel(id: number): void
}

/**
 * Цикл отрисовки: не чаще 60 к/с, в покое — 30 к/с (фоновая анимация
 * так же плавная, а работы вдвое меньше). Если кадры не успевают — всегда
 * 30 к/с, а затем холст рисуется в пониженном разрешении.
 */
export function runLiteLoop(
  r: LiteRenderer,
  sched: Scheduler,
  isActive: () => boolean,
  onFrame: () => void,
) {
  let id = 0
  let stopped = false
  let lastRender = -1
  let interval = 1000 / 60
  let busy = true
  let slow = 0
  let lag = 1
  let samples = 0

  const tick = (now: number) => {
    if (stopped) return
    id = sched.request(tick)
    if (!isActive()) {
      lastRender = -1
      return
    }
    const gap = lastRender < 0 ? interval : now - lastRender
    if (gap < interval - 4) return
    lastRender = now
    // насколько интервал между кадрами длиннее запланированного
    if (gap < 250) {
      lag += (gap / interval - lag) * 0.06
      samples++
    }
    busy = r.frame(Math.min(0.1, gap / 1000))
    if (samples > 90 && lag > 1.45) {
      samples = 0
      lag = 1
      if (slow < 2) slow++
      if (slow === 2) r.setScale(0.72)
    }
    interval = busy && slow === 0 ? 1000 / 60 : 1000 / 30
    onFrame()
  }

  id = sched.request(tick)
  return {
    stop() {
      stopped = true
      sched.cancel(id)
    },
  }
}
