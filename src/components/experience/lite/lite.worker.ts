/*
 * Воркер облегчённой сцены: рисует в OffscreenCanvas вне основного потока.
 * Страница остаётся отзывчивой (скролл, наведение, анимации интерфейса),
 * даже когда браузер растеризует холст процессором.
 */
import type { FromWorker, ToWorker } from "./protocol"
import { createLiteRenderer, type LiteRenderer, runLiteLoop, type Scheduler } from "./renderer"

type WorkerScope = {
  postMessage(message: FromWorker): void
  onmessage: ((event: MessageEvent<ToWorker>) => void) | null
  requestAnimationFrame?: (cb: (now: number) => void) => number
  cancelAnimationFrame?: (id: number) => void
}
const scope = self as unknown as WorkerScope

// requestAnimationFrame в воркере есть не во всех браузерах
const sched: Scheduler =
  typeof scope.requestAnimationFrame === "function" &&
  typeof scope.cancelAnimationFrame === "function"
    ? {
        request: (cb) => scope.requestAnimationFrame!(cb),
        cancel: (id) => scope.cancelAnimationFrame!(id),
      }
    : {
        request: (cb) => setTimeout(() => cb(performance.now()), 16) as unknown as number,
        cancel: (id) => clearTimeout(id),
      }

let renderer: LiteRenderer | null = null
let active = true
let frames = 0
let failed = false

const fail = (error: unknown) => {
  if (failed) return
  failed = true
  scope.postMessage({ t: "error", message: String(error) })
}

scope.onmessage = (event) => {
  const msg = event.data
  if (msg.t === "init") {
    try {
      renderer = createLiteRenderer(msg.canvas, msg.options)
    } catch (error) {
      fail(error)
      return
    }
    if (!renderer) return fail("Canvas 2D недоступен")
    const r = renderer
    Object.assign(r.input, msg.input)
    active = msg.active
    r.resize(msg.width, msg.height, msg.ratio)
    const loop = runLiteLoop(
      {
        ...r,
        frame(dt) {
          try {
            return r.frame(dt)
          } catch (error) {
            loop.stop()
            fail(error)
            return false
          }
        },
      },
      sched,
      () => active && !failed,
      () => {
        scope.postMessage({ t: "frame", boxes: r.boxes, points: r.points })
        if (++frames === 2) scope.postMessage({ t: "ready" })
      },
    )
  } else if (msg.t === "size") {
    renderer?.resize(msg.width, msg.height, msg.ratio)
  } else if (msg.t === "input") {
    if (renderer) Object.assign(renderer.input, msg.input)
    if (msg.active !== undefined) active = msg.active
  }
}
