import { type Camera, Vector3 } from "three"
import { frame, useExperience } from "@/lib/experience-store"
import {
  BOX_STRIDE,
  isHeroActive,
  PILLAR_HEIGHT,
  PILLAR_POSITIONS,
  POINT_STRIDE,
  TOWER_HALF,
  TOWER_TOP,
} from "./config"

/*
 * Связь 3D-проекции с DOM — общая для WebGL-сцены и облегчённой 2D-версии.
 * Обе отдают экранные точки башен и их габариты на экране (2D-версия считает
 * их в воркере). Отсюда позиционируются подписи над башнями и панель продукта,
 * здесь же — наведение мышью: какая башня под курсором. Стили пишутся, только
 * когда значение заметно изменилось — без лишних пересчётов в каждом кадре.
 */

export { BOX_STRIDE, POINT_STRIDE }

const v = new Vector3()

/**
 * Экранные точки и габариты башен для камеры 3D-сцены. sink — насколько башни
 * ушли под пол (режим продуктов): ушедшие не ловят наведение
 */
export function projectPillars(
  camera: Camera,
  width: number,
  height: number,
  points: Float32Array,
  boxes: Float32Array,
  sink: number,
) {
  const project = (x: number, y: number, z: number) => {
    v.set(x, y, z).project(camera)
    return [((v.x + 1) / 2) * width, ((1 - v.y) / 2) * height] as const
  }
  for (let i = 0; i < 4; i++) {
    const p = PILLAR_POSITIONS[i]
    const o = i * POINT_STRIDE
    ;[points[o], points[o + 1]] = project(p.x, 0, p.z)
    ;[points[o + 2], points[o + 3]] = project(p.x, PILLAR_HEIGHT * 0.55 - sink, p.z)
    ;[points[o + 4], points[o + 5]] = project(p.x, TOWER_TOP + 0.2 - sink, p.z)
    const b = i * BOX_STRIDE
    if (sink > 1) {
      boxes.fill(0, b, b + 4)
      boxes[b + 2] = -1
      continue
    }
    let x0 = Infinity
    let y0 = Infinity
    let x1 = -Infinity
    let y1 = -Infinity
    for (let c = 0; c < 8; c++) {
      const [x, y] = project(
        p.x + (c & 1 ? TOWER_HALF : -TOWER_HALF),
        c & 2 ? PILLAR_HEIGHT : 0,
        p.z + (c & 4 ? TOWER_HALF : -TOWER_HALF),
      )
      x0 = Math.min(x0, x)
      x1 = Math.max(x1, x)
      y0 = Math.min(y0, y)
      y1 = Math.max(y1, y)
    }
    boxes[b] = x0
    boxes[b + 1] = y0
    boxes[b + 2] = x1
    boxes[b + 3] = y1
    boxes[b + 4] = camera.position.distanceTo(v.set(p.x, PILLAR_HEIGHT * 0.5, p.z))
  }
}

/**
 * Башня под точкой экрана: габарит сужен к силуэту (у основания и вершины углы
 * габарита пустые), из нескольких — ближайшая к камере
 */
export function pickPillar(boxes: ArrayLike<number>, x: number, y: number) {
  let best: number | null = null
  let depth = Infinity
  for (let i = 0; i < 4; i++) {
    const b = i * BOX_STRIDE
    const x0 = boxes[b]
    const y0 = boxes[b + 1]
    const x1 = boxes[b + 2]
    const y1 = boxes[b + 3]
    if (x1 < x0) continue
    const inset = (x1 - x0) * 0.14
    if (x < x0 + inset || x > x1 - inset || y < y0 || y > y1) continue
    if (boxes[b + 4] < depth) {
      depth = boxes[b + 4]
      best = i
    }
  }
  return best
}

/**
 * Синхронизация с DOM на каждый кадр сцены: подписи над башнями, панель
 * продукта у наведённой башни, наведение мышью по габаритам башен
 */
export function createHeroSync() {
  let last: number | null = null
  let target: HTMLElement | null = null
  let px = NaN
  let py = NaN
  const label = new Float32Array(8).fill(NaN)
  /** Наведение выставлено пикером (а не подписью или клавиатурой) */
  let owned = false

  let shown: boolean | null = null

  return (points: ArrayLike<number>, boxes: ArrayLike<number>) => {
    // подписи: якорь — огонь на мачте; вне hero (башни под полом) скрыты
    const labels = frame.labelEls
    const active = isHeroActive(window.scrollY, frame.anchors)
    const layer = labels[0]?.parentElement
    if (layer && active !== shown) {
      shown = active
      layer.style.visibility = active ? "" : "hidden"
    }
    for (let i = 0; i < 4; i++) {
      const el = labels[i]
      if (!el) continue
      const x = points[i * POINT_STRIDE + 4]
      const y = points[i * POINT_STRIDE + 5]
      if (Math.abs(x - label[i * 2]) < 0.4 && Math.abs(y - label[i * 2 + 1]) < 0.4) continue
      label[i * 2] = x
      label[i * 2 + 1] = y
      el.style.transform = `translate3d(${x.toFixed(1)}px,${y.toFixed(1)}px,0)`
    }

    // наведение мышью: курсор над сценой hero, не над текстом и кнопками
    const store = useExperience.getState()
    if (frame.pointerFine && frame.pickScene) {
      const hit = pickPillar(boxes, frame.pointerPx, frame.pointerPy)
      if (hit !== store.hovered && (hit !== null || owned)) {
        store.setHovered(hit)
        owned = hit !== null
      }
    } else if (owned) {
      owned = false
      if (store.hovered !== null) store.setHovered(null)
    }

    // панель продукта у наведённой башни
    const el = frame.panelEl
    const h = useExperience.getState().hovered
    if (!el || h === null) return
    if (el !== target) {
      target = el
      px = NaN
      last = null
    }
    const x = points[h * POINT_STRIDE + 2]
    const y = points[h * POINT_STRIDE + 3]
    const b = h * BOX_STRIDE
    if (h !== last) {
      last = h
      const half = Math.max(40, (boxes[b + 2] - boxes[b]) * 0.5)
      const vw = window.innerWidth
      const leftHalf = x < vw * 0.5
      // крайняя башня: панель встаёт снаружи от группы, если там хватает места,
      // и не закрывает соседей. У средних башен панель смотрит в центр сцены
      let outer = true
      for (let i = 0; i < 4; i++) {
        const xi = points[i * POINT_STRIDE + 2]
        if (i !== h && (leftHalf ? xi < x : xi > x)) outer = false
      }
      const room = half + 20 + el.offsetWidth + 24
      const outward = outer && (leftHalf ? x - room >= 0 : x + room <= vw)
      el.dataset.side = leftHalf === outward ? "left" : "right"
      el.style.setProperty("--pw", `${half.toFixed(1)}px`)
    }
    if (Math.abs(x - px) < 0.5 && Math.abs(y - py) < 0.5) return
    px = x
    py = y
    el.style.setProperty("--px", `${x.toFixed(1)}px`)
    el.style.setProperty("--py", `${y.toFixed(1)}px`)
  }
}
