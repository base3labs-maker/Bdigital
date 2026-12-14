import type { ProductSlug } from "@/lib/products"

/** Сообщения между страницей и воркером облегчённой сцены */

export type LiteProduct = { slug: ProductSlug; neon: string }

export type LiteOptions = {
  /** Все продукты по порядку: слаг (формация) и неоновый цвет башни */
  products: LiteProduct[]
  /** -1 — главная (четыре столпа), иначе страница продукта */
  productIndex: number
  reduced: boolean
  /** Показать подъём столпов при загрузке (один раз за визит, только на hero) */
  intro: boolean
}

/** То, что сцена читает со страницы каждый кадр */
export type LiteInput = {
  scrollY: number
  /** Якоря скролла: [hero, airun, arpa, koloko, jarat, outro] */
  anchors: number[]
  pointerX: number
  pointerY: number
  hovered: number | null
  /** Свободная область hero под сцену, см. frame.heroBand */
  heroBand: readonly [top: number, bottom: number, left: number, right: number] | null
}

export type LiteSize = { width: number; height: number; ratio: number }

export type ToWorker =
  | ({
      t: "init"
      canvas: OffscreenCanvas
      options: LiteOptions
      input: LiteInput
      active: boolean
    } & LiteSize)
  | ({ t: "size" } & LiteSize)
  | { t: "input"; input: Partial<LiteInput>; active?: boolean }

export type FromWorker =
  /** boxes и points — габариты и экранные точки башен, форматы — в dom-sync.ts */
  | { t: "frame"; boxes: Float32Array; points: Float32Array }
  | { t: "ready" }
  | { t: "error"; message: string }
