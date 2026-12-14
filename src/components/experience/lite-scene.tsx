"use client"

import { useEffect, useLayoutEffect, useRef } from "react"
import { frame, markSceneReady, useExperience } from "@/lib/experience-store"
import { PRODUCTS } from "@/lib/products"
import { createHeroSync } from "./dom-sync"
import { INTRO } from "./config"
import { sceneState } from "./scene-state"
import type { FromWorker, LiteInput, LiteOptions, LiteSize, ToWorker } from "./lite/protocol"

/*
 * Облегчённая сцена для браузеров без аппаратного WebGL (Canvas 2D).
 * Рисует её Web Worker через OffscreenCanvas — основной поток занят только
 * вводом и DOM, поэтому скролл и интерфейс не подвисают, даже когда браузер
 * растеризует холст процессором. Без поддержки воркеров — тот же код
 * в основном потоке.
 */

type Props = ({ variant: "landing" } | { variant: "product"; index: number }) & {
  /** Первые кадры отрисованы — можно убрать CSS-заглушку */
  onReady: () => void
}

/** Выше этого разрешения 2D-сцена без видеокарты не выигрывает в чёткости, а теряет в скорости */
const MAX_RATIO = 1.25

export default function LiteScene(props: Props) {
  const host = useRef<HTMLDivElement>(null)
  const onReady = useRef(props.onReady)
  useLayoutEffect(() => {
    onReady.current = props.onReady
  })
  const index = props.variant === "product" ? props.index : -1

  useEffect(() => {
    const el = host.current
    if (!el) return
    return mountLiteScene(el, index, () => onReady.current())
  }, [index])

  return <div ref={host} className="absolute inset-0" />
}

type Backend = { send(message: ToWorker): void; stop(): void }

const workerSupported = () =>
  typeof Worker !== "undefined" &&
  typeof OffscreenCanvas !== "undefined" &&
  "transferControlToOffscreen" in HTMLCanvasElement.prototype

function mountLiteScene(host: HTMLElement, productIndex: number, onReady: () => void) {
  const landing = productIndex < 0
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches
  const options: LiteOptions = {
    products: PRODUCTS.map((p) => ({ slug: p.slug, neon: p.neon })),
    productIndex,
    reduced,
    // подъём столпов — один раз за визит и только если страницу открыли на hero
    intro:
      landing && !reduced && !sceneState.introPlayed && window.scrollY < window.innerHeight * 0.5,
  }
  // «показан» — когда подъём доиграл: сцену, размонтированную раньше
  // (StrictMode, уход со страницы), при следующем монтировании собираем снова
  let introTimer = 0
  let readyTimer = 0
  if (options.intro) {
    introTimer = window.setTimeout(() => (sceneState.introPlayed = true), INTRO.total * 1000)
    readyTimer = window.setTimeout(markSceneReady, (INTRO.total - 0.9) * 1000)
  } else if (landing) {
    sceneState.introPlayed = true
    markSceneReady()
  }
  const sync = landing ? createHeroSync() : null

  let disposed = false
  let ready = false
  let visible = true
  let points: ArrayLike<number> | null = null
  let boxes: ArrayLike<number> | null = null
  let canvas: HTMLCanvasElement | null = null
  let backend: Backend | null = null

  const input: LiteInput = {
    scrollY: window.scrollY,
    anchors: frame.anchors,
    pointerX: frame.pointerX,
    pointerY: frame.pointerY,
    hovered: landing ? useExperience.getState().hovered : null,
    heroBand: frame.heroBand,
  }
  const isActive = () => visible && !document.hidden && (!landing || frame.renderOn)
  let active = isActive()

  const size = (): LiteSize => ({
    width: Math.max(1, host.clientWidth),
    height: Math.max(1, host.clientHeight),
    ratio: Math.min(window.devicePixelRatio || 1, MAX_RATIO),
  })

  const makeCanvas = () => {
    canvas?.remove()
    const c = document.createElement("canvas")
    c.className = "absolute inset-0 block size-full"
    host.appendChild(c)
    canvas = c
    return c
  }

  const receive = (msg: FromWorker) => {
    if (msg.t === "frame") {
      points = msg.points
      boxes = msg.boxes
    } else if (msg.t === "ready" && !ready) {
      ready = true
      onReady()
    }
  }

  /** Запасной путь: тот же рендерер в основном потоке */
  const startMainThread = () => {
    const c = makeCanvas()
    let stop = () => {}
    let pending: ToWorker[] = []
    backend = { send: (m) => pending.push(m), stop: () => stop() }
    import("./lite/renderer").then(({ createLiteRenderer, runLiteLoop }) => {
      if (disposed) return
      const r = createLiteRenderer(c, options)
      if (!r) return
      Object.assign(r.input, input)
      const s = size()
      r.resize(s.width, s.height, s.ratio)
      let frames = 0
      const loop = runLiteLoop(
        r,
        { request: (cb) => requestAnimationFrame(cb), cancel: (id) => cancelAnimationFrame(id) },
        () => active,
        () => {
          receive({ t: "frame", boxes: r.boxes, points: r.points })
          if (++frames === 2) receive({ t: "ready" })
        },
      )
      stop = () => loop.stop()
      const apply = (m: ToWorker) => {
        if (m.t === "size") r.resize(m.width, m.height, m.ratio)
        else if (m.t === "input") Object.assign(r.input, m.input)
      }
      pending.forEach(apply)
      pending = []
      if (backend) backend.send = apply
    })
  }

  const startWorker = () => {
    const c = makeCanvas()
    const offscreen = c.transferControlToOffscreen()
    let worker: Worker
    try {
      worker = new Worker(new URL("./lite/lite.worker.ts", import.meta.url), {
        type: "module",
        name: "bdigital-scene",
      })
    } catch {
      startMainThread()
      return
    }
    const fallback = (reason: string) => {
      if (disposed) return
      console.info(`[BDigital] 2D-сцена переходит в основной поток: ${reason}`)
      worker.terminate()
      startMainThread()
    }
    worker.onmessage = (event: MessageEvent<FromWorker>) => {
      if (event.data.t === "error") fallback(event.data.message)
      else receive(event.data)
    }
    worker.onerror = (event) => {
      event.preventDefault()
      fallback(event.message || "ошибка воркера")
    }
    const init: ToWorker = { t: "init", canvas: offscreen, options, input, active, ...size() }
    worker.postMessage(init, [offscreen])
    backend = { send: (m) => worker.postMessage(m), stop: () => worker.terminate() }
  }

  if (workerSupported()) startWorker()
  else startMainThread()

  /* --- ввод для сцены и связь с DOM: каждый кадр, но отправляем только изменения --- */
  let raf = 0
  const pump = () => {
    raf = requestAnimationFrame(pump)
    const patch: Partial<LiteInput> = {}
    let dirty = false
    const y = window.scrollY
    if (y !== input.scrollY) {
      patch.scrollY = input.scrollY = y
      dirty = true
    }
    if (frame.anchors !== input.anchors) {
      patch.anchors = input.anchors = frame.anchors
      dirty = true
    }
    if (frame.heroBand !== input.heroBand) {
      patch.heroBand = input.heroBand = frame.heroBand
      dirty = true
    }
    if (frame.pointerX !== input.pointerX || frame.pointerY !== input.pointerY) {
      patch.pointerX = input.pointerX = frame.pointerX
      patch.pointerY = input.pointerY = frame.pointerY
      dirty = true
    }
    const hovered = landing ? useExperience.getState().hovered : null
    if (hovered !== input.hovered) {
      patch.hovered = input.hovered = hovered
      dirty = true
    }
    const nextActive = isActive()
    if (dirty || nextActive !== active) {
      active = nextActive
      backend?.send({ t: "input", input: patch, active })
    }

    if (landing && points && boxes) {
      frame.pillarBoxes.set(boxes)
      sync?.(points, frame.pillarBoxes)
    }
  }
  raf = requestAnimationFrame(pump)

  /* --- размер и видимость --- */
  const io = new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting
  })
  io.observe(host)
  const ro = new ResizeObserver(() => {
    backend?.send({ t: "size", ...size() })
  })
  ro.observe(host)

  return () => {
    disposed = true
    clearTimeout(introTimer)
    clearTimeout(readyTimer)
    cancelAnimationFrame(raf)
    io.disconnect()
    ro.disconnect()
    backend?.stop()
    canvas?.remove()
  }
}
