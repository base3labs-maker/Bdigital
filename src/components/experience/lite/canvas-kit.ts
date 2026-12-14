/*
 * Инструменты облегчённой сцены (Canvas 2D): цвета и списки фигур.
 * Всё рассчитано на то, чтобы в кадре не было аллокаций и лишних вызовов
 * холста: фигуры копятся в плоские буферы и рисуются одним путём на цвет.
 */

export type Ctx2D = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D
export type Surface = HTMLCanvasElement | OffscreenCanvas
export type RGB = readonly [number, number, number]

/** Грани куба: индексы углов (бит 0 — x, 1 — y, 2 — z); бит маски = 1 << индекс грани */
export const FACES = [
  [1, 3, 7, 5], // +X
  [0, 4, 6, 2], // −X
  [2, 6, 7, 3], // +Y
  [0, 1, 5, 4], // −Y
  [4, 5, 7, 6], // +Z
  [0, 2, 3, 1], // −Z
] as const
export type Face = (typeof FACES)[number]
/** Углы боковой грани в порядке: низ-лево, низ-право, верх-право, верх-лево */
export const FACE_UV: Record<number, readonly [number, number, number, number]> = {
  0: [5, 1, 3, 7],
  1: [0, 4, 6, 2],
  4: [4, 5, 7, 6],
  5: [1, 0, 2, 3],
}
export const SIDE_FACES = [0, 1, 4, 5] as const
/** Нормали граней по индексу FACES */
export const NORMALS = [
  [1, 0, 0],
  [-1, 0, 0],
  [0, 1, 0],
  [0, -1, 0],
  [0, 0, 1],
  [0, 0, -1],
] as const

export const hexToRgb = (hex: string): RGB => {
  const n = parseInt(hex.slice(1), 16)
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255]
}
export const hash = (n: number) => {
  const h = Math.sin(n) * 43758.5453123
  return h - Math.floor(h)
}

/* --- линейное пространство ↔ sRGB: смешиваем как шейдеры 3D-версии --- */
export const toLinear = (c: number) =>
  c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4)
const SRGB = Float32Array.from({ length: 2048 }, (_, i) => {
  const v = i / 2047
  return v <= 0.0031308 ? v * 12.92 : 1.055 * Math.pow(v, 1 / 2.4) - 0.055
})
export const toSrgb = (v: number) => SRGB[v <= 0 ? 0 : v >= 1 ? 2047 : (v * 2047 + 0.5) | 0]
export const linOf = (hex: string): RGB => {
  const c = hexToRgb(hex)
  return [toLinear(c[0]), toLinear(c[1]), toLinear(c[2])]
}
/** CSS-цвет из sRGB 0..1 с прозрачностью */
export const rgba = (c: readonly number[], a: number) =>
  `rgba(${(c[0] * 255) | 0},${(c[1] * 255) | 0},${(c[2] * 255) | 0},${Math.max(0, Math.min(1, a)).toFixed(3)})`
/** CSS-цвет из линейного rgb */
export const cssLin = (r: number, g: number, b: number) =>
  `rgb(${Math.round(toSrgb(r) * 255)},${Math.round(toSrgb(g) * 255)},${Math.round(toSrgb(b) * 255)})`

/* --- цвета: 7 бит на канал + кэш CSS-строк, без новых строк в каждом кадре --- */
const q7 = (v: number) => (v <= 0 ? 0 : v >= 1 ? 127 : (v * 127 + 0.5) | 0)
/** Ключ цвета из sRGB 0..1 */
export const colorKey = (r: number, g: number, b: number) => (q7(r) << 14) | (q7(g) << 7) | q7(b)
const cssCache = new Map<number, string>()
export function cssOf(key: number) {
  let s = cssCache.get(key)
  if (s === undefined) {
    const k = 255 / 127
    s = `rgb(${Math.round(((key >> 14) & 127) * k)},${Math.round(((key >> 7) & 127) * k)},${Math.round((key & 127) * k)})`
    cssCache.set(key, s)
  }
  return s
}

/** Плоский список четырёхугольников (4 × x, y); растёт без аллокаций в кадре */
export class QuadList {
  buf = new Float32Array(256)
  n = 0
  private grow() {
    const next = new Float32Array(this.buf.length * 2)
    next.set(this.buf)
    this.buf = next
  }
  /** Грань f блока: экранные углы блока лежат в src начиная с o */
  add(src: Float32Array, o: number, f: Face) {
    if (this.n + 8 > this.buf.length) this.grow()
    const b = this.buf
    let n = this.n
    for (let c = 0; c < 4; c++) {
      b[n++] = src[o + f[c] * 2]
      b[n++] = src[o + f[c] * 2 + 1]
    }
    this.n = n
  }
  /** Готовый четырёхугольник: восемь чисел подряд в src */
  push(src: Float32Array) {
    if (this.n + 8 > this.buf.length) this.grow()
    this.buf.set(src.subarray(0, 8), this.n)
    this.n += 8
  }
  trace(ctx: Ctx2D) {
    const b = this.buf
    for (let k = 0; k < this.n; k += 8) {
      ctx.moveTo(b[k], b[k + 1])
      ctx.lineTo(b[k + 2], b[k + 3])
      ctx.lineTo(b[k + 4], b[k + 5])
      ctx.lineTo(b[k + 6], b[k + 7])
      ctx.closePath()
    }
  }
}

/** Отрезки (x0, y0, x1, y1) */
export class SegList {
  buf = new Float32Array(1024)
  n = 0
  add(x0: number, y0: number, x1: number, y1: number) {
    if (this.n + 4 > this.buf.length) {
      const next = new Float32Array(this.buf.length * 2)
      next.set(this.buf)
      this.buf = next
    }
    const b = this.buf
    b[this.n++] = x0
    b[this.n++] = y0
    b[this.n++] = x1
    b[this.n++] = y1
  }
  trace(ctx: Ctx2D) {
    const b = this.buf
    for (let k = 0; k < this.n; k += 4) {
      ctx.moveTo(b[k], b[k + 1])
      ctx.lineTo(b[k + 2], b[k + 3])
    }
  }
}

/** Заливки одного слоя серии, сгруппированные по цвету */
class FillLayer {
  readonly keys: number[] = []
  readonly lists: QuadList[] = []
  used = 0
  get(key: number) {
    for (let i = 0; i < this.used; i++) if (this.keys[i] === key) return this.lists[i]
    if (this.used === this.lists.length) this.lists.push(new QuadList())
    const l = this.lists[this.used]
    l.n = 0
    this.keys[this.used++] = key
    return l
  }
  draw(ctx: Ctx2D) {
    for (let i = 0; i < this.used; i++) {
      ctx.beginPath()
      this.lists[i].trace(ctx)
      ctx.fillStyle = cssOf(this.keys[i])
      ctx.fill()
    }
    this.used = 0
  }
}

/**
 * Серия блоков без взаимных перекрытий на экране: грани копятся по цвету
 * (освещение даёт каждой грани свой оттенок), рёбра серии одного цвета одним путём
 */
export class RunBatch {
  readonly faces = new FillLayer()
  readonly edges = new QuadList()
  fill(key: number) {
    return this.faces.get(key)
  }
  draw(ctx: Ctx2D, edgeKey: number) {
    this.faces.draw(ctx)
    ctx.beginPath()
    this.edges.trace(ctx)
    ctx.strokeStyle = cssOf(edgeKey)
    ctx.stroke()
    this.edges.n = 0
  }
}

export function makeSurface(width: number, height = width): Surface | null {
  if (typeof OffscreenCanvas !== "undefined") return new OffscreenCanvas(width, height)
  if (typeof document !== "undefined") {
    const c = document.createElement("canvas")
    c.width = width
    c.height = height
    return c
  }
  return null
}

export type Sprite = Surface | ImageBitmap

/** Радиальный спрайт рисуется один раз в маленький холст — дальше только масштаб */
export function radialSprite(
  rgb: RGB,
  stops: readonly (readonly [number, number])[],
): Sprite | null {
  const S = 128
  const surface = makeSurface(S)
  const g = surface ? ((surface as HTMLCanvasElement).getContext("2d") as Ctx2D | null) : null
  if (!surface || !g) return null
  const grd = g.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S / 2)
  for (const [offset, a] of stops) grd.addColorStop(offset, rgba(rgb, a))
  g.fillStyle = grd
  g.fillRect(0, 0, S, S)
  // ImageBitmap рисуется без снимка исходного холста на каждом кадре
  return "transferToImageBitmap" in surface ? surface.transferToImageBitmap() : surface
}
