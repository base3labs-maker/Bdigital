"use client"

import Link from "next/link"
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type MouseEvent,
} from "react"
import { Logo } from "@/components/brand/logo"
import { ProductName } from "@/components/brand/product-name"
import { webglBlocker } from "@/components/experience/webgl-support"
import { PRODUCTS } from "@/lib/products"
import { cn } from "@/lib/utils"
import {
  CAMERA,
  coverRect,
  createHeroGL,
  hexToLinear,
  IMAGE_ASPECT,
  LINKS,
  PIVOT,
  TIERS,
  TOWERS,
  type HeroFrame,
  type HeroGL,
} from "./hero-gl"
import { NO_CUE, ProductPanel, type StageCue } from "./hero-panel"
import { closeProduct, selectProduct, useSelectedProduct } from "./selection"

/*
 * Живой слой хиро: холст поверх готового кадра, логотип со слоганом, четыре ссылки-башни и
 * панели продуктов.
 *
 * Что происходит на холсте:
 *   запуск     башни включаются по очереди: вспыхивает свет, стойки загораются снизу вверх;
 *   камера     плавает сама и смещается за курсором;
 *   свет       у курсора в сцене висит источник света: он освещает башни и пол рядом с собой;
 *   наведение  башня под курсором разгорается, остальные уходят в тень;
 *   выбор      по клику кадр съезжает так, что башня встаёт у края экрана, остальные башни
 *              выключаются, а на свободной половине открывается всё о продукте;
 *   панель     башня отвечает на то, что читают в панели: выбранная возможность зажигает
 *              свои модули, выбранный этап работы включает башню до своей высоты, а на плашку
 *              под курсором башня откликается короткой вспышкой;
 *   фон        зарево у горизонта стоит позади башни, на которую смотрят, и берёт её оттенок;
 *   звёзды     изредка по небу падает звезда и уходит за башни;
 *   обмен      лента башни-отправителя вспыхивает, огонь бежит по трассе на полу, у получателя
 *              вспыхивают лента и стойки.
 *
 * Холст запускается после того, как кадр загружен и показан, поэтому на скорость первого
 * экрана не влияет. До запуска кадр притушен: сцена «включается», а не мигает. Без
 * видеокарты холста нет вовсе: остаётся кадр, его сдвигает и увеличивает CSS. При
 * «уменьшить движение» в системе время стоит: нет запуска, дрейфа камеры и обмена, кадр
 * при выборе башни переставляется сразу.
 */

const PLATES = {
  racks: "/hero/scene-racks.webp",
  chan: "/hero/scene-chan.webp",
  studio: "/hero/scene-studio.webp",
  sky: "/hero/scene-sky.webp",
  normal: "/hero/scene-normal.webp",
  depth: "/hero/scene-depth.png",
}

const ROUTES = LINKS.map((l, index) => ({ ...l, index, length: Math.hypot(l.b[0] - l.a[0], l.b[1] - l.a[1]) }))
/** Связи между башнями */
const EXCHANGE = ROUTES.filter((l) => l.to >= 0)
/** Магистрали, уходящие из кадра: по ним идёт фоновое движение «во внешний мир» */
const TRUNKS = ROUTES.filter((l) => l.to < 0)
const EDGE = 7.2 // от оси башни до края цоколя, м
const SPEED = 46 // скорость пакета по трассе, м/с
const DROP = 0.5 // сколько горит вспышка ленты перед отправкой, с
const RISE = 0.7 // и после приёма

const BOOT_DELAY = 0.45 // пауза в темноте после появления холста, с
const BOOT_GAP = 0.42 // башни включаются по очереди с таким шагом
const BOOT_FILL = 1.15 // сколько башня загорается снизу вверх
const BOOT_END = BOOT_DELAY + BOOT_GAP * (TOWERS.length - 1) + 0.15 + BOOT_FILL
/** Если слои не успели загрузиться за это время, кадр показывается как есть, а запуск пропускается */
const VEIL_TIMEOUT = 4500

// ---- выбранная башня: где она встаёт на экране ----
type Rect = { x: number; y: number; w: number; h: number }
/** С какой стороны экрана встаёт башня: левые налево, правые направо. Панель продукта на другой */
const SIDES = TOWERS.map((t) => ((t.rect[0] + t.rect[2]) / 2 < 0.5 ? -1 : 1))
const FOCUS_X = 0.26 // середина башни по ширине экрана (для правых 1 - FOCUS_X)
const FOCUS_HEIGHT = 0.78 // какую долю высоты экрана занимает башня
const FOCUS_BASE = 0.885 // на какой высоте экрана стоит её цоколь
const ZOOM_MAX = 1.45 // дальние башни крупнее не делаем: кадр начинает мылить
const FRAME_EDGE = 0.03 // сколько кадра остаётся за краем экрана под движение камеры
const VIEW_TIME = 0.42 // время сглаживания переезда кадра, с
/** Куда уходит камера при выборе, м: башня сдвигается к своему краю ещё и по-настоящему, с глубиной */
const DOLLY = TOWERS.map((t, i) => SIDES[i] * (t.pos[1] > PIVOT ? 1 : -1) * 1.3)
const PUSH = 2.5 // и на сколько подъезжает к башне

/** Часть кадра, которую видно, когда выбрана башня index */
function focusRect(index: number, base: Rect): Rect {
  const [x0, y0, x1, y1] = TOWERS[index].rect
  const zoom = Math.min(ZOOM_MAX, Math.max(1, (FOCUS_HEIGHT * base.h) / (y1 - y0)))
  const w = base.w / zoom
  const h = base.h / zoom
  const at = SIDES[index] < 0 ? FOCUS_X : 1 - FOCUS_X
  return {
    x: Math.min(1 - w - FRAME_EDGE, Math.max(FRAME_EDGE, (x0 + x1) / 2 - at * w)),
    y: Math.min(1 - h, Math.max(0, y1 - FOCUS_BASE * h)),
    w,
    h,
  }
}

/** Тот же переезд для слоёв страницы: ссылки-башни и кадр без холста едут вместе с картинкой */
const viewTransform = (view: Rect, base: Rect, width: number, height: number) =>
  `translate(${((base.x - view.x) / view.w) * width}px, ${((base.y - view.y) / view.h) * height}px) scale(${base.w / view.w})`

// ---- небо: при выборе продукта берёт его оттенок ----
const LUMA = [0.2126, 0.7152, 0.0722]
const SKY_BASE = [0.2, 0.3, 0.56] // цвет неба у горизонта, как в scene.py
const SKY_SHIFT = 0.6 // на какую долю небо перекрашивается
/**
 * Небо AIRUN берёт синий из логотипа как есть (PRODUCTS.color), без примеси сумерек, и
 * перекрашивается в него сильнее остальных: фирменный синий насыщеннее неба сцены, и
 * разбавленным он выглядел сиреневым, а не как логотип.
 */
const BRAND_SKY: Record<string, { color: string; shift: number }> = {
  airun: { color: PRODUCTS[0].color, shift: 0.92 },
}
const unitLuma = (c: number[]) => {
  const luma = c[0] * LUMA[0] + c[1] * LUMA[1] + c[2] * LUMA[2]
  return c.map((v) => v / luma)
}
/** Оттенки с яркостью 1: шейдер умножает их на яркость неба в точке */
const TINTS = TOWERS.map((t) =>
  BRAND_SKY[t.id]
    ? unitLuma(hexToLinear(BRAND_SKY[t.id].color))
    : unitLuma(hexToLinear(t.color).map((v, i) => v * 0.75 + SKY_BASE[i] * 0.25)),
)
const SHIFTS = TOWERS.map((t) => BRAND_SKY[t.id]?.shift ?? SKY_SHIFT)

// ---- зарево у горизонта: стоит позади башни, на которую смотрят ----
/** Без башни зарево светлее и бледнее самого неба, как полоса у горизонта в сумерках */
const GLOW_COOL = unitLuma(SKY_BASE.map((v) => v * 0.6 + 0.16))
/** Оттенок зарева позади башни: её цвет, слегка разбавленный цветом сумерек */
const GLOW_TINTS = TINTS.map((t, n) => (BRAND_SKY[TOWERS[n].id] ? t : t.map((v, i) => v * 0.88 + GLOW_COOL[i] * 0.12)))
const GLOW_WIDTH = 0.26 // полуширина зарева в долях ширины кадра
const GLOW_HEIGHT = 0.42 // на какой высоте над горизонтом оно слабеет в e раз, доли высоты кадра
const MIDS = TOWERS.map((t) => (t.rect[0] + t.rect[2]) / 2)

// ---- падающие звёзды: только в общем виде, по одной ----
const METEOR_FIRST = [1.2, 2.8] // через сколько после запуска падает первая, с
const METEOR_PAUSE = [4, 13] // пауза до следующей, с
const METEOR_PAIR = 0.18 // как часто вторая падает сразу вслед за первой
const METEOR_LEFT = 0.72 // доля звёзд, летящих справа налево: у потока одно направление, редкие идут навстречу
const between = ([lo, hi]: number[]) => lo + Math.random() * (hi - lo)

// ---- башня отвечает панели продукта ----
const FULL = 1.2 // уровень, при котором башня горит целиком
/** До какого уровня ленты горит башня, когда включено lit модулей */
const levelOf = (lit: number) =>
  lit >= TIERS.count ? FULL : (TIERS.first + TIERS.pitch * lit - 0.1 - TIERS.base) / TIERS.span + 0.025
/** Середина башни по высоте, м: от неё считается подъём камеры к нужному ярусу */
const TOWER_MID = TIERS.first + (TIERS.pitch * TIERS.count) / 2
const LABEL_GAP = 20 // от цоколя самой низкой на экране башни до ряда подписей, px
/** Слоган по строкам: цифра перед ними считает башни */
const SLOGAN = ["столпа", "инноваций", "и технологий"]
/** Когда выходят строки слогана: сразу после того, как цифра досчитала до последней башни, с */
const LINES_AT = BOOT_DELAY + BOOT_GAP * (TOWERS.length - 1) + 0.3

type Transfer = { link: number; from: number; to: number; sign: 1 | -1; length: number; start: number }
type Stray = { link: number; owner: number; sign: 1 | -1; length: number; start: number }
type Spring = { v: number; d: number }

const clamp01 = (t: number) => Math.min(1, Math.max(0, t))
const smooth = (t: number) => {
  const k = clamp01(t)
  return k * k * (3 - 2 * k)
}
const damp = (value: number, target: number, rate: number, dt: number) =>
  value + (target - value) * (1 - Math.exp(-rate * dt))
/** Плавное движение к цели без рывка в начале и в конце; цель можно менять на ходу */
function follow(s: Spring, target: number, time: number, dt: number) {
  const omega = 2 / time
  const x = omega * dt
  const decay = 1 / (1 + x + 0.48 * x * x + 0.235 * x * x * x)
  const change = s.v - target
  const temp = (s.d + omega * change) * dt
  s.d = (s.d - omega * temp) * decay
  s.v = target + (change + temp) * decay
}
/** Как включается свет над башней: две короткие вспышки, потом ровный набор */
const flicker = (t: number) =>
  t <= 0 ? 0 : t < 0.05 ? 0.85 : t < 0.11 ? 0.08 : t < 0.16 ? 0.7 : t < 0.2 ? 0.2 : 0.7 + 0.3 * smooth((t - 0.2) / 0.5)

async function loadBitmap(url: string, signal: AbortSignal) {
  const response = await fetch(url, { signal, priority: "low" })
  if (!response.ok) throw new Error(`${url}: ${response.status}`)
  return createImageBitmap(await response.blob(), { colorSpaceConversion: "none", premultiplyAlpha: "none" })
}

const never = () => () => {}

export function HeroStage() {
  const rootRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const hitsRef = useRef<HTMLElement>(null)
  const hoverRef = useRef(-1)
  const selected = useSelectedProduct()
  const selectedRef = useRef(-1)
  const lastRef = useRef(-1)
  /** что читают в панели продукта: башня отвечает на это светом */
  const cueRef = useRef<StageCue>(NO_CUE)
  const setCue = useCallback((cue: StageCue) => {
    cueRef.current = cue
  }, [])
  /** в панели навели курсор на плашку: башня отвечает вспышкой */
  const pulseRef = useRef(false)
  const pulse = useCallback(() => {
    pulseRef.current = true
  }, [])
  /** по странице ходят клавишей Tab, а не мышью: только тогда фокус после закрытия возвращается на башню */
  const tabbingRef = useRef(false)
  /** запуск сцены отыгран: дальше подписи башен появляются без задержки */
  const [booted, setBooted] = useState(false)
  const [live, setLive] = useState(false)
  /** кадр показан как есть: слои не загрузились вовремя или не запустились вовсе */
  const [plain, setPlain] = useState(false)
  const [box, setBox] = useState({ width: 0, height: 0 })
  // на сервере и при первой отрисовке ответа ещё нет: считаем, что видеокарта есть
  const blocked = useSyncExternalStore(
    never,
    () => webglBlocker() !== null,
    () => false,
  )
  const open = selected >= 0
  /** на какой половине экрана лежит панель открытого продукта */
  const panelSide = open ? (SIDES[selected] < 0 ? "right" : "left") : null

  // ссылки лежат точно поверх башен, как бы ни обрезался кадр
  useEffect(() => {
    const root = rootRef.current
    if (!root) return
    const layout = () => {
      const { width, height } = root.getBoundingClientRect()
      setBox({ width, height })
    }
    layout()
    const observer = new ResizeObserver(layout)
    observer.observe(root)
    return () => observer.disconnect()
  }, [])

  // выбор: фокус уходит в панель продукта, после закрытия возвращается на башню
  useEffect(() => {
    const before = lastRef.current
    lastRef.current = selected
    selectedRef.current = selected
    const root = rootRef.current
    if (!root || before === selected) return
    if (selected < 0) cueRef.current = NO_CUE
    if (selected >= 0) {
      const id = `product-${PRODUCTS[selected].slug}`
      root.querySelector<HTMLElement>(`#${id}-title`)?.focus({ preventScroll: true })
    } else if (before >= 0) {
      // С клавиатуры фокус возвращается на башню, с которой ушли. Если панель открыли мышью,
      // фокус просто снимается: иначе после Esc браузер рисует на башне рамку фокуса, и она
      // остаётся подсвеченной, будто всё ещё выбрана.
      if (tabbingRef.current) root.querySelector<HTMLElement>(`[data-tower="${before}"]`)?.focus({ preventScroll: true })
      else if (document.activeElement instanceof HTMLElement && root.contains(document.activeElement))
        document.activeElement.blur()
    }
  }, [selected])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Tab") tabbingRef.current = true
    }
    const onPointer = () => {
      tabbingRef.current = false
    }
    document.addEventListener("keydown", onKey, true)
    document.addEventListener("pointerdown", onPointer, true)
    return () => {
      document.removeEventListener("keydown", onKey, true)
      document.removeEventListener("pointerdown", onPointer, true)
    }
  }, [])

  // подписи башен появляются по очереди только при запуске сцены
  useEffect(() => {
    if (!live) return
    const timer = window.setTimeout(() => setBooted(true), (BOOT_END + 0.6) * 1000)
    return () => window.clearTimeout(timer)
  }, [live])

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") closeProduct()
    }
    document.addEventListener("keydown", onKey)
    return () => document.removeEventListener("keydown", onKey)
  }, [open])

  // без холста кадр переставляет CSS: тот же сдвиг и то же увеличение, только без света и глубины
  useEffect(() => {
    const root = rootRef.current
    const hits = hitsRef.current
    const still = root?.parentElement?.querySelector<HTMLElement>("[data-hero-still]")
    if (!root || !hits || !still || !box.width) return
    if (live) {
      still.style.transform = ""
      still.style.transition = ""
      hits.style.transition = ""
      return
    }
    const base = coverRect(box.width, box.height)
    const transform = selected >= 0 ? viewTransform(focusRect(selected, base), base, box.width, box.height) : ""
    for (const el of [still, hits]) {
      el.style.transformOrigin = "0 0"
      el.style.transition = "transform 1.1s cubic-bezier(0.65, 0, 0.35, 1)"
      el.style.transform = transform
    }
  }, [selected, live, box])

  useEffect(() => {
    const root = rootRef.current
    const canvas = canvasRef.current
    const hits = hitsRef.current
    const still = root?.parentElement?.querySelector<HTMLImageElement>("[data-hero-still]")
    if (!root || !canvas || !hits || !still || webglBlocker()) return

    const abort = new AbortController()
    const calm = window.matchMedia("(prefers-reduced-motion: reduce)")
    let glx: HeroGL | null = null
    let raf = 0
    let visible = true
    let last = 0
    let clock = 0
    let late = false
    let dpr = Math.min(window.devicePixelRatio || 1, 1.5)
    let slow = 0
    let nextAt = BOOT_END + 0.3
    let meteorAt = BOOT_END + between(METEOR_FIRST)
    /** падающая звезда: откуда (доли кадра), куда (на ширину кадра), путь, след, время, яркость */
    const meteor = { start: -1, x: 0, y: 0, dx: 0, dy: 0, run: 0, tail: 0, life: 1, power: 0 }
    let strayAt = BOOT_END
    let size = { width: 1, height: 1 }
    let cover = coverRect(1, 1)
    /** кадр встаёт на место сразу, без переезда: первый кадр и смена размера окна */
    let snap = true
    let placed = ""
    const pointer = { u: 0.5, v: 0.5, inside: false }
    const mouse = { x: 0, y: 0 }
    const lamp = { x: 0, y: 6, z: 50, power: 0 }
    const view = { x: { v: 0, d: 0 }, y: { v: 0, d: 0 }, w: { v: 1, d: 0 }, h: { v: 1, d: 0 } }
    const dolly: Spring = { v: 0, d: 0 }
    const push: Spring = { v: 0, d: 0 }
    const spotAt: Spring = { v: 0.5, d: 0 }
    const spot = { dir: 0, power: 0 }
    const sky = { color: [...TINTS[0]], shift: 0 }
    const glow = { x: 0.5, power: 0, tint: [...GLOW_COOL] }
    /** выделенные модули выбранной башни: границы в метрах и сила */
    const tier = { lo: 0, hi: 0, power: 0 }
    /** до какого уровня включена выбранная башня (этапы работы) */
    let raise = FULL
    let raised = -1
    let focused = 0
    let lift = 0
    /** когда башня последний раз ответила на плашку, по часам сцены */
    let pulsedAt = -10
    const hover = TOWERS.map(() => 0)
    const focus = TOWERS.map(() => 0)
    /** питание башни: 1 работает, 0 выключена (когда выбрана другая) */
    const power = TOWERS.map(() => 1)
    const act = TOWERS.map(() => 0)
    const transfers: Transfer[] = []
    const strays: Stray[] = []
    const frame: HeroFrame = {
      time: 0,
      cam: [0, 0, 0],
      light: [0, 0, 50, 0],
      gain: 1,
      view: [0, 0, 1, 1],
      skyTint: [1, 1, 1, 0],
      skyGain: 1,
      glow: [0.5, 1 / GLOW_WIDTH, 1 / GLOW_HEIGHT, 0],
      glowTint: [1, 1, 1],
      stars: 0,
      meteor: [0, 0, 0, 0],
      meteorGain: 0,
      spot: [0.5, 0, 0, 0.4],
      steps: 80,
      studio: TOWERS.map(() => 0),
      rack: TOWERS.map(() => 0),
      chan: TOWERS.map(() => 0),
      fill: TOWERS.map(() => 0),
      flash: TOWERS.map(() => 0),
      dim: TOWERS.map(() => 0),
      tier: [0, 0, 0, 0],
      packet: LINKS.map(() => [0, 0, 1, 0]),
    }

    const resize = () => {
      const rect = root.getBoundingClientRect()
      size = { width: rect.width, height: rect.height }
      cover = coverRect(rect.width, rect.height)
      snap = true
      // больше исходного кадра рисовать незачем
      const scale = Math.min(dpr, 2560 / Math.max(1, rect.width))
      glx?.resize(rect.width, rect.height, scale)
    }

    /** Обмен: вспышка ленты отправителя, пакет по трассе, вспышка ленты получателя */
    const send = (from: number, to: number) => {
      const link = EXCHANGE.find((l) => (l.from === from && l.to === to) || (l.from === to && l.to === from))
      if (!link || transfers.some((t) => t.link === link.index)) return
      transfers.push({ link: link.index, from, to, sign: link.from === from ? 1 : -1, length: link.length, start: clock })
    }

    const direct = (dt: number, chosen: number) => {
      const hovered = hoverRef.current
      // выбрана башня: остальные выключены, обмениваться не с кем
      if (chosen < 0 && clock >= nextAt) {
        const from = hovered >= 0 && Math.random() < 0.7 ? hovered : Math.floor(Math.random() * TOWERS.length)
        const others = TOWERS.map((_, i) => i).filter((i) => i !== from)
        const to = others[Math.floor(Math.random() * others.length)]
        if (hovered >= 0 && Math.random() < 0.35) send(to, from)
        else send(from, to)
        nextAt = clock + (hovered >= 0 ? 0.5 + Math.random() * 0.45 : 1.1 + Math.random() * 1.4)
      }

      if (clock >= strayAt) {
        // у выбранной башни работает только её магистраль наружу
        const trunks = chosen < 0 ? TRUNKS : TRUNKS.filter((l) => l.from === chosen)
        const trunk = trunks[Math.floor(Math.random() * trunks.length)]
        if (trunk && !strays.some((s) => s.link === trunk.index))
          strays.push({
            link: trunk.index,
            owner: trunk.from,
            sign: Math.random() < 0.5 ? 1 : -1,
            length: trunk.length,
            start: clock,
          })
        strayAt = clock + 0.8 + Math.random() * 1.4
      }

      for (let i = strays.length - 1; i >= 0; i--) {
        const s = strays[i]
        const age = clock - s.start
        const run = (s.length - EDGE) / SPEED
        if (age >= run) {
          strays.splice(i, 1)
          continue
        }
        const along = EDGE + age * SPEED
        const fade = Math.min(1, age / 0.15, (run - age) / 0.15)
        frame.packet[s.link] = [s.sign > 0 ? along : s.length + EDGE - along, fade * 0.8 * power[s.owner], s.sign, s.owner]
      }
      for (let i = transfers.length - 1; i >= 0; i--) {
        const t = transfers[i]
        const age = clock - t.start
        const run = (t.length - EDGE * 2) / SPEED
        // обмен, начатый до выбора башни, гаснет вместе с выключенной стороной
        const alive = Math.min(power[t.from], power[t.to])
        if (age < DROP) {
          const k = age / DROP
          frame.flash[t.from] = Math.max(frame.flash[t.from], Math.sin(Math.PI * k) * alive)
        } else if (age < DROP + run) {
          const along = EDGE + (age - DROP) * SPEED
          const head = t.sign > 0 ? along : t.length - along
          // пакет появляется и гаснет у цоколей плавно
          const fade = Math.min(1, (age - DROP) / 0.12, (DROP + run - age) / 0.12)
          frame.packet[t.link] = [head, fade * alive, t.sign, t.from]
        } else if (age < DROP + run + RISE) {
          const k = (age - DROP - run) / RISE
          frame.flash[t.to] = Math.max(frame.flash[t.to], Math.min(1, k / 0.12) * (1 - k) * alive)
          act[t.to] = Math.max(act[t.to], (1 - k) * alive)
        } else {
          transfers.splice(i, 1)
        }
      }
      for (let i = 0; i < act.length; i++) act[i] = damp(act[i], 0, 1.6, dt)
    }

    const tick = (now: number) => {
      raf = requestAnimationFrame(tick)
      if (!glx) return
      const dt = Math.min(0.05, last ? (now - last) / 1000 : 0.016)
      // если кадры идут дольше 26 мс подряд, снижаем разрешение холста: картинка чуть мягче, зато плавно.
      // Когда снижать уже некуда, вдвое сокращаем поиск по глубине, а с ним и ход камеры при выборе
      // башни: на коротком поиске дальний ход камеры дал бы зубцы на краях.
      if (last && now - last > 26) slow++
      else slow = Math.max(0, slow - 1)
      if (slow > 40) {
        slow = 0
        if (dpr > 0.75) {
          dpr = Math.max(0.75, dpr * 0.8)
          resize()
        } else {
          frame.steps = 40
        }
      }
      last = now

      const frozen = calm.matches
      if (!frozen) clock += dt
      // без движения и при позднем старте сцена сразу в рабочем состоянии
      const boot = frozen || late ? Infinity : clock
      const chosen = selectedRef.current
      const jump = snap || frozen
      snap = false

      frame.flash.fill(0)
      for (const p of frame.packet) p[1] = 0
      if (!frozen && boot >= BOOT_END) direct(dt, chosen)
      // плашка под курсором: лента и стойки выбранной башни коротко разгораются
      if (pulseRef.current) {
        pulseRef.current = false
        if (clock - pulsedAt > 0.12) pulsedAt = clock
      }
      if (chosen >= 0 && !frozen) {
        const age = clock - pulsedAt
        const k = Math.min(1, age / 0.09) * Math.exp(-age * 3.4)
        frame.flash[chosen] = Math.max(frame.flash[chosen], 0.8 * k)
        act[chosen] = Math.max(act[chosen], 0.7 * k)
      }

      // ---- какая часть кадра на экране ----
      const goal = chosen >= 0 ? focusRect(chosen, cover) : cover
      for (const key of ["x", "y", "w", "h"] as const) {
        if (jump) view[key] = { v: goal[key], d: 0 }
        else follow(view[key], goal[key], VIEW_TIME, dt)
      }
      const seen = { x: view.x.v, y: view.y.v, w: view.w.v, h: view.h.v }
      frame.view = [seen.x, seen.y, seen.w, seen.h]
      const placing = viewTransform(seen, cover, size.width, size.height)
      if (placing !== placed) {
        placed = placing
        hits.style.transformOrigin = "0 0"
        hits.style.transform = placing
      }

      // ---- свет башен ----
      focused = jump ? (chosen >= 0 ? 1 : 0) : damp(focused, chosen >= 0 ? 1 : 0, 4, dt)
      let any = 0
      for (let i = 0; i < hover.length; i++) {
        hover[i] = damp(hover[i], hoverRef.current === i ? 1 : 0, 5, dt)
        any = Math.max(any, hover[i])
        focus[i] = jump ? (chosen === i ? 1 : 0) : damp(focus[i], chosen === i ? 1 : 0, 4, dt)
        // выключается башня быстрее, чем включается обратно
        const on = chosen < 0 || chosen === i ? 1 : 0
        power[i] = jump ? on : Math.min(1, Math.max(0, power[i] + (on ? dt / 1.1 : -dt / 0.75)))
      }
      // ---- что читают в панели: модули возможности или этап работы ----
      const cue = chosen >= 0 ? cueRef.current : NO_CUE
      if (raised !== chosen) {
        raised = chosen
        raise = FULL
      }
      const level = cue.lit === null ? FULL : levelOf(cue.lit)
      // вверх башня включается не спеша, как при запуске; вниз гаснет быстрее
      raise = jump ? level : level > raise ? Math.min(level, raise + dt * 0.55) : damp(raise, level, 6, dt)
      if (cue.modules) {
        const lo = TIERS.first + TIERS.pitch * cue.modules[0] - 0.02
        const hi = TIERS.first + TIERS.pitch * cue.modules[1] + TIERS.module + 0.02
        // от одной группы модулей к другой свет не едет по башне, а гаснет и загорается заново
        if (jump || tier.power < 0.03 || (tier.lo === lo && tier.hi === hi)) {
          tier.lo = lo
          tier.hi = hi
          tier.power = jump ? 1 : damp(tier.power, 1, 9, dt)
        } else {
          tier.power = damp(tier.power, 0, 22, dt)
        }
      } else {
        tier.power = jump ? 0 : damp(tier.power, 0, 9, dt)
      }
      frame.tier = [tier.lo, tier.hi, tier.power, Math.max(chosen, 0)]

      for (let i = 0; i < TOWERS.length; i++) {
        const t = boot - BOOT_DELAY - i * BOOT_GAP
        const rise = clamp01((t - 0.15) / BOOT_FILL)
        const h = hover[i]
        const lit = smooth(power[i])
        // остальные башни уходят в тень, когда одна под курсором
        const shade = any * (1 - h) * (1 - focused)
        // выключенная башня под курсором слегка проступает: по ней тоже можно нажать
        frame.studio[i] =
          flicker(t) * Math.max(lit * (1 - 0.62 * shade) * (1 + 0.18 * h) * (1 + 0.08 * focus[i]), 0.32 * h * focused)
        frame.rack[i] = (0.34 * h + 0.42 * act[i]) * lit - 0.3 * shade + 0.1 * focus[i]
        frame.chan[i] = 0.36 * h * lit - 0.2 * shade + 0.1 * focus[i]
        const powered = (1 - (1 - power[i]) ** 3) * FULL
        frame.fill[i] = Math.min((1 - (1 - rise) ** 3) * FULL, powered, chosen === i ? raise : FULL)
        frame.dim[i] = 1 - clamp01(powered)
      }

      // ---- небо: светлеет при запуске, едва заметно дышит, при выборе берёт оттенок продукта ----
      if (chosen >= 0) for (let c = 0; c < 3; c++) sky.color[c] = jump ? TINTS[chosen][c] : damp(sky.color[c], TINTS[chosen][c], 3, dt)
      const shift = chosen >= 0 ? SHIFTS[chosen] : 0
      sky.shift = jump ? shift : damp(sky.shift, shift, 2.4, dt)
      frame.skyTint = [sky.color[0], sky.color[1], sky.color[2], sky.shift]
      const breath = frozen ? 0 : 0.06 * Math.sin(clock * 0.31) + 0.03 * Math.sin(clock * 0.13 + 1.7)
      const dawn = smooth(boot / 2.6)
      frame.skyGain = (0.3 + 0.7 * dawn) * (1 + breath)
      frame.stars = 0.5 * dawn

      // ---- падающая звезда: появляется в верхней трети неба, летит наискось вниз и гаснет ----
      frame.meteorGain = 0
      if (!frozen && boot >= BOOT_END) {
        if (meteor.start < 0 && chosen < 0 && clock >= meteorAt) {
          const left = Math.random() < METEOR_LEFT
          const angle = ((18 + Math.random() * 22) * Math.PI) / 180
          meteor.start = clock
          meteor.run = 0.13 + Math.random() * 0.13
          meteor.tail = 0.045 + Math.random() * 0.05
          meteor.life = meteor.run / (0.24 + Math.random() * 0.1)
          // слабых больше, яркие редки
          meteor.power = 0.5 + 0.9 * Math.random() ** 2
          meteor.dx = (left ? -1 : 1) * Math.cos(angle)
          meteor.dy = Math.sin(angle) * IMAGE_ASPECT
          // Старт сдвинут навстречу полёту: весь путь остаётся в кадре. Начало и середина пути
          // должны прийтись на открытое небо: звезда может уйти за башню, но не родиться за ней.
          for (let attempt = 0; attempt < 8; attempt++) {
            meteor.x = seen.x + seen.w * ((left ? 0.3 : 0.04) + Math.random() * 0.66)
            meteor.y = seen.y + seen.h * (0.03 + Math.random() * 0.3)
            const mx = meteor.x + meteor.dx * meteor.run * 0.5
            const my = meteor.y + meteor.dy * meteor.run * 0.5
            if (glx.depthAt(meteor.x, meteor.y) < 0.002 && glx.depthAt(mx, my) < 0.002) break
          }
        }
        if (meteor.start >= 0) {
          const k = (clock - meteor.start) / meteor.life
          if (k >= 1) {
            meteor.start = -1
            meteorAt = clock + (Math.random() < METEOR_PAIR ? 0.25 + Math.random() * 0.5 : between(METEOR_PAUSE))
          } else {
            const along = meteor.run * k
            const tail = Math.min(along, meteor.tail)
            const hx = meteor.x + meteor.dx * along
            const hy = meteor.y + meteor.dy * along
            frame.meteor = [hx, hy, hx - meteor.dx * tail, hy - meteor.dy * tail]
            // вспыхивает быстро, гаснет на второй половине пути
            frame.meteorGain = meteor.power * Math.min(1, k / 0.1) * (1 - smooth((k - 0.5) / 0.5)) * dawn
          }
        }
      }

      // ---- зарево: позади выбранной башни или той, что под курсором; иначе плывёт за курсором ----
      const lookAt = chosen >= 0 ? chosen : hoverRef.current
      const wander = frozen ? 0 : 0.07 * Math.sin(clock * 0.09) + 0.03 * Math.sin(clock * 0.23 + 0.8)
      const glowX =
        lookAt >= 0
          ? MIDS[lookAt]
          : 0.5 + wander + (pointer.inside && !frozen ? (view.x.v + pointer.u * view.w.v - 0.5) * 0.45 : 0)
      const glowPower = (chosen >= 0 ? 2.4 : lookAt >= 0 ? 2.1 : 1.5) * dawn
      const glowTint = lookAt >= 0 ? GLOW_TINTS[lookAt] : GLOW_COOL
      if (jump) {
        glow.x = glowX
        glow.power = glowPower
        glow.tint = [...glowTint]
      } else {
        glow.x = damp(glow.x, glowX, 2.2, dt)
        glow.power = damp(glow.power, glowPower, 2.6, dt)
        for (let c = 0; c < 3; c++) glow.tint[c] = damp(glow.tint[c], glowTint[c], 2.6, dt)
      }
      frame.glow[0] = glow.x
      frame.glow[3] = glow.power * (1 + breath * 2)
      frame.glowTint = [glow.tint[0], glow.tint[1], glow.tint[2]]

      // ---- тень на половине с текстом ----
      if (chosen >= 0) {
        const at = SIDES[chosen] < 0 ? FOCUS_X : 1 - FOCUS_X
        if (jump || spot.power < 0.02) {
          spotAt.v = at
          spotAt.d = 0
        } else {
          follow(spotAt, at, VIEW_TIME, dt)
        }
        spot.dir = jump ? -SIDES[chosen] : damp(spot.dir, -SIDES[chosen], 5, dt)
      }
      spot.power = jump ? (chosen >= 0 ? 1 : 0) : damp(spot.power, chosen >= 0 ? 1 : 0, 3.2, dt)
      frame.spot = [spotAt.v, spot.dir, spot.power, 0.24]

      // ---- камера: при запуске отъезжает от башен и опускается к уровню глаз, дальше дрейф и курсор ----
      const intro = boot === Infinity ? 1 : 1 - (1 - clamp01(clock / 3.6)) ** 3
      const tx = frozen || !pointer.inside ? 0 : pointer.u * 2 - 1
      const ty = frozen || !pointer.inside ? 0 : pointer.v * 2 - 1
      mouse.x = damp(mouse.x, tx, 2.6, dt)
      mouse.y = damp(mouse.y, ty, 2.6, dt)
      const reach = frame.steps / 80
      if (jump) {
        dolly.v = chosen >= 0 ? DOLLY[chosen] * reach : 0
        push.v = chosen >= 0 ? PUSH * reach : 0
        dolly.d = push.d = 0
      } else {
        follow(dolly, chosen >= 0 ? DOLLY[chosen] * reach : 0, VIEW_TIME * 1.25, dt)
        follow(push, chosen >= 0 ? PUSH * reach : 0, VIEW_TIME * 1.25, dt)
      }
      // камера чуть поднимается или опускается к ярусу, о котором читают
      const aim = cue.modules
        ? (tier.lo + tier.hi) / 2
        : cue.lit !== null
          ? TIERS.first + TIERS.pitch * Math.min(cue.lit, TIERS.count - 1)
          : TOWER_MID
      lift = damp(lift, (aim - TOWER_MID) / (TIERS.pitch * TIERS.count), 2.4, dt)
      const drift = frozen ? 0 : 1
      // рядом с текстом камера спокойнее
      const sway = 1 - 0.55 * focused
      frame.cam[0] =
        (mouse.x * 2 + drift * (0.4 * Math.sin(clock * 0.21) + 0.12 * Math.sin(clock * 0.53 + 1.3))) * sway + dolly.v
      frame.cam[1] = (-mouse.y * 0.4 + drift * 0.1 * Math.sin(clock * 0.17 + 2)) * sway + (1 - intro) * 1.4 + lift * 2.2
      frame.cam[2] = (1 - intro) * 7 + drift * 0.8 * Math.sin(clock * 0.11) * sway + push.v

      // свет у курсора висит в девяти метрах перед тем, на что курсор показывает
      if (pointer.inside) {
        const u = seen.x + pointer.u * seen.w
        const v = seen.y + pointer.v * seen.h
        const surface = Math.min(CAMERA.near / Math.max(glx.depthAt(u, v), 1e-4), 86)
        const z = Math.max(surface - 9, 26)
        const k = 1 - Math.exp(-7 * dt)
        lamp.x += (((u - CAMERA.u0) * z) / CAMERA.fu - lamp.x) * k
        lamp.y += (Math.max((-(v - CAMERA.v0) * z) / CAMERA.fv, 0.9 - CAMERA.eye) - lamp.y) * k
        lamp.z += (z - lamp.z) * k
      }
      lamp.power = damp(lamp.power, pointer.inside ? smooth((boot - BOOT_END + 0.6) / 0.8) : 0, 4, dt)
      frame.light = [lamp.x, lamp.y, lamp.z, lamp.power]

      frame.time = clock
      glx.render(frame)
    }

    const play = () => {
      if (!raf && glx && visible && !document.hidden) {
        last = 0
        raf = requestAnimationFrame(tick)
      }
    }
    const pause = () => {
      cancelAnimationFrame(raf)
      raf = 0
    }

    const onPointer = (e: PointerEvent) => {
      if (e.pointerType === "touch") return
      const b = root.getBoundingClientRect()
      pointer.u = (e.clientX - b.left) / b.width
      pointer.v = (e.clientY - b.top) / b.height
      // над текстом продукта курсор сцену не трогает
      pointer.inside = !(e.target instanceof Element && e.target.closest("[data-hero-panel]"))
    }
    const onLeave = () => {
      pointer.inside = false
    }
    const onVisibility = () => (document.hidden ? pause() : play())
    const onLost = (e: Event) => {
      e.preventDefault()
      pause()
      setLive(false)
      setPlain(true)
    }
    // вне экрана холст не рисуется
    const watcher = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting
      if (visible) play()
      else pause()
    })
    const sized = new ResizeObserver(resize)
    const veil = window.setTimeout(() => {
      late = true
      setPlain(true)
    }, VEIL_TIMEOUT)

    const start = async () => {
      try {
        if (!still.complete) await new Promise((done) => still.addEventListener("load", done, { once: true }))
        await still.decode().catch(() => {})
        const [base, racks, chan, studio, skyPlate, normal, depth] = await Promise.all([
          createImageBitmap(still, { colorSpaceConversion: "none", premultiplyAlpha: "none" }),
          loadBitmap(PLATES.racks, abort.signal),
          loadBitmap(PLATES.chan, abort.signal),
          loadBitmap(PLATES.studio, abort.signal),
          loadBitmap(PLATES.sky, abort.signal),
          loadBitmap(PLATES.normal, abort.signal),
          loadBitmap(PLATES.depth, abort.signal),
        ])
        if (abort.signal.aborted) return
        const sources = { base, racks, chan, studio, sky: skyPlate, normal, depth }
        glx = createHeroGL(canvas, sources)
        for (const bitmap of Object.values(sources)) bitmap.close()
        if (!glx) throw new Error("WebGL2 недоступен")
        window.clearTimeout(veil)
        resize()
        watcher.observe(root)
        sized.observe(root)
        root.addEventListener("pointermove", onPointer, { passive: true })
        root.addEventListener("pointerleave", onLeave)
        document.addEventListener("visibilitychange", onVisibility)
        canvas.addEventListener("webglcontextlost", onLost)
        tick(performance.now())
        cancelAnimationFrame(raf)
        raf = 0
        setLive(true)
        play()
      } catch (error) {
        if (abort.signal.aborted) return
        window.clearTimeout(veil)
        setPlain(true)
        console.info("[BDigital] Хиро без анимации:", error)
      }
    }
    // сначала страница, потом украшения
    const idle = window.requestIdleCallback
      ? window.requestIdleCallback(() => void start(), { timeout: 1500 })
      : window.setTimeout(() => void start(), 200)

    return () => {
      abort.abort()
      window.clearTimeout(veil)
      if (window.cancelIdleCallback) window.cancelIdleCallback(idle)
      else window.clearTimeout(idle)
      pause()
      watcher.disconnect()
      sized.disconnect()
      root.removeEventListener("pointermove", onPointer)
      root.removeEventListener("pointerleave", onLeave)
      document.removeEventListener("visibilitychange", onVisibility)
      canvas.removeEventListener("webglcontextlost", onLost)
      glx?.dispose()
      glx = null
    }
  }, [])

  const dimmed = !live && !plain && !blocked
  const base = box.width ? coverRect(box.width, box.height) : null
  /** ряд подписей: под цоколем той башни, что стоит на экране ниже всех */
  const labelRow = base
    ? Math.max(...TOWERS.map((t) => ((t.rect[3] - base.y) / base.h) * box.height)) + LABEL_GAP
    : 0
  /** подписи видны, как только видна сцена; пока идёт запуск, каждая ждёт свою башню */
  const shown = live || plain || blocked
  const named = !open && shown
  const staged = live && !plain && !booted
  const pick = (index: number) => (e: MouseEvent) => {
    e.preventDefault()
    selectProduct(index)
  }
  const home = (e: MouseEvent) => {
    e.preventDefault()
    closeProduct()
  }

  return (
    <div ref={rootRef} className="absolute inset-0 [--hero-pad:clamp(1.5rem,4.4vw,5.5rem)]">
      {/* до запуска сцены кадр притушен; если сцены не будет, свет плавно набирается */}
      <div
        aria-hidden
        data-hero-veil
        className={`pointer-events-none absolute inset-0 bg-background transition-opacity duration-[1400ms] ease-out ${dimmed ? "opacity-70" : "opacity-0"}`}
      />
      <canvas
        ref={canvasRef}
        aria-hidden
        className={`absolute inset-0 h-full w-full transition-opacity duration-300 ${live ? "opacity-100" : "opacity-0"}`}
      />
      {/* подложка под текст продукта: сцену там уже затенил шейдер, без холста тень целиком на ней */}
      {(["left", "right"] as const).map((side) => (
        <div
          key={side}
          aria-hidden
          className={cn(
            "pointer-events-none absolute inset-y-0 w-[72%] to-transparent transition-opacity duration-700 max-lg:w-full",
            side === "left" ? "left-0 bg-gradient-to-r" : "right-0 bg-gradient-to-l",
            // без холста сцену под текстом не убрать: подложка плотная до самого края текста
            live ? "from-background/55 via-background/30" : "from-background/96 via-background/94 via-[80%]",
            panelSide === side ? "opacity-100" : "opacity-0",
          )}
        />
      ))}
      {/* клик мимо башен и текста возвращает к общему виду */}
      {open && (
        <button
          type="button"
          tabIndex={-1}
          aria-hidden
          onClick={closeProduct}
          className="absolute inset-0 cursor-default"
        />
      )}
      <nav
        ref={hitsRef}
        aria-label="Продукты BDigital"
        data-named={named || undefined}
        className="hero-towers pointer-events-none absolute inset-0"
      >
        {base &&
          PRODUCTS.map((product, index) => {
            const [x0, y0, x1, y1] = TOWERS[index].rect
            const chosen = selected === index
            const top = ((y0 - base.y) / base.h) * box.height
            return (
              <a
                key={product.slug}
                href={`#${product.slug}`}
                data-tower={index}
                aria-current={chosen ? "true" : undefined}
                onClick={pick(index)}
                className={cn(
                  "pointer-events-auto absolute block rounded-sm focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-brand",
                  chosen && "cursor-default",
                )}
                style={{
                  left: ((x0 - base.x) / base.w) * box.width,
                  top,
                  width: ((x1 - x0) / base.w) * box.width,
                  height: ((y1 - y0) / base.h) * box.height,
                }}
                onPointerEnter={() => (hoverRef.current = index)}
                onPointerLeave={() => hoverRef.current === index && (hoverRef.current = -1)}
                // башня загорается от фокуса только при ходе с клавиатуры: фокус от щелчка мышью не в счёт
                onFocus={(e) => e.currentTarget.matches(":focus-visible") && (hoverRef.current = index)}
                onBlur={() => hoverRef.current === index && (hoverRef.current = -1)}
              >
                {/* подписи всех башен стоят в один ряд, на какой бы высоте ни кончался цоколь */}
                <span
                  className="hero-tower-label pointer-events-none absolute left-1/2 flex flex-col items-center gap-1.5 whitespace-nowrap"
                  style={
                    {
                      top: labelRow - top,
                      "--boot-delay": staged ? `${BOOT_DELAY + index * BOOT_GAP + 0.55}s` : undefined,
                    } as CSSProperties
                  }
                >
                  <span className="flex items-center gap-2.5 text-[13px] text-ink">
                    <span
                      aria-hidden
                      className="hero-tower-dot size-1.5 rounded-full"
                      style={{ background: product.led }}
                    />
                    <ProductName>{product.name}</ProductName>
                  </span>
                  <span className="hero-tower-sub text-xs text-body">{product.category}</span>
                </span>
              </a>
            )
          })}
      </nav>

      {/* логотип в углу появляется, когда открыт продукт: по нему возвращаются к общему виду */}
      <Link
        href="/"
        aria-label="BDigital, к общему виду"
        onClick={home}
        inert={!open}
        className={cn(
          "absolute top-8 left-(--hero-pad) z-20 rounded-lg transition-opacity duration-500 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-brand",
          open ? "opacity-100 delay-300" : "pointer-events-none opacity-0",
        )}
      >
        <Logo />
      </Link>

      {/*
        Слоган: сверху линия из четырёх отрезков в цветах продуктов (слева направо, как стоят
        башни), ниже цифра высотой ровно в три строки слогана. Слоган набран тем же шрифтом, что
        подписи башен. Логотипа в блоке нет: его убрали по просьбе владельца 14.12.2026.
        Блок включается вместе со сценой: башни загораются по очереди, с каждой проводится её
        отрезок и цифра прибавляет единицу, на четвёртой выходят строки. Без сцены блок просто
        проявляется.
        Блок стоит в свободной части неба, справа над низкими башнями.
      */}
      <h1
        id="hero-title"
        aria-label="BDigital. 4 столпа инноваций и технологий"
        data-shown={shown || undefined}
        data-staged={staged || undefined}
        className={cn(
          "hero-lockup pointer-events-none absolute top-[10%] right-(--hero-pad) text-ink transition-[opacity,translate] duration-700 ease-out",
          open && "-translate-y-3 opacity-0",
        )}
      >
        <span aria-hidden className="hero-lockup-body">
          <span className="hero-pillars">
            {PRODUCTS.map((product, index) => (
              <span
                key={product.slug}
                style={{ "--c": product.led, "--d": `${BOOT_DELAY + index * BOOT_GAP}s` } as CSSProperties}
              />
            ))}
          </span>
          <span className="hero-slogan">
            <span className="hero-count">
              {PRODUCTS.map((product, index) => (
                <i
                  key={product.slug}
                  style={
                    {
                      "--in": `${BOOT_DELAY + index * BOOT_GAP}s`,
                      "--out": `${BOOT_DELAY + (index + 1) * BOOT_GAP}s`,
                    } as CSSProperties
                  }
                >
                  {index + 1}
                </i>
              ))}
            </span>
            <span className="hero-lines">
              {SLOGAN.map((line, index) => (
                <span key={line} style={{ "--d": `${LINES_AT + index * 0.1}s` } as CSSProperties}>
                  <span>{line}</span>
                </span>
              ))}
            </span>
          </span>
        </span>
      </h1>

      {PRODUCTS.map((product, index) => (
        <ProductPanel
          key={product.slug}
          index={index}
          active={selected === index}
          side={SIDES[index] < 0 ? "right" : "left"}
          onCue={setCue}
          onPulse={pulse}
        />
      ))}

      {blocked && process.env.NODE_ENV === "development" && (
        <p className="absolute right-5 bottom-5 max-w-sm rounded-md border border-line-strong bg-panel px-3.5 py-2.5 text-xs leading-relaxed text-body">
          Видна только в режиме разработки. В этом браузере отключена видеокарта, поэтому вместо живой сцены показан
          статичный кадр. Перезапустите браузер: в Chrome откройте chrome://restart.
        </p>
      )}
    </div>
  )
}
