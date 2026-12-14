import { Vector3 } from "three"
import { mulberry32, PILLAR_POSITIONS, PORT_Y, TOWER } from "./config"

/*
 * Потоки данных между башнями — общие для WebGL-сцены и 2D-версии.
 * Каждый поток — плавная дуга от порта одной башни (светящаяся прорезь
 * между блоками) к порту другой; пакеты летят от источника к приёмнику.
 */

export type Lane = {
  /** Башня-источник и башня-приёмник */
  a: number
  b: number
  from: Vector3
  ctrl: Vector3
  to: Vector3
  /** Длина дуги в единицах сцены */
  length: number
  /** Скорость пакетов, ед./с */
  speed: number
  seed: number
}

/** Точка дуги (кривая Безье второго порядка), t = 0..1 */
export function lanePoint(l: Lane, t: number, out: Vector3) {
  const u = 1 - t
  return out
    .copy(l.from)
    .multiplyScalar(u * u)
    .addScaledVector(l.ctrl, 2 * u * t)
    .addScaledVector(l.to, t * t)
}

/** Касательная к дуге (не нормирована) */
export function laneTangent(l: Lane, t: number, out: Vector3) {
  const u = 1 - t
  return out
    .set(0, 0, 0)
    .addScaledVector(l.from, -2 * u)
    .addScaledVector(l.ctrl, 2 * u - 2 * t)
    .addScaledVector(l.to, 2 * t)
}

/**
 * Все потоки: между соседними на экране башнями по два в каждую сторону,
 * между дальними по одному. Дальние провисают, как кабели, и проходят
 * перед средними башнями; ближние слегка выгнуты вверх или вниз
 */
export function buildLanes(): Lane[] {
  const rand = mulberry32(4242)
  const lanes: Lane[] = []
  const P = PILLAR_POSITIONS
  const levels = PORT_Y.length - 1
  const tmp = new Vector3()
  const prev = new Vector3()
  let m = 0
  for (let a = 0; a < P.length; a++) {
    for (let b = a + 1; b < P.length; b++) {
      const adjacent = b - a === 1
      const count = adjacent ? 2 : 1
      for (let dir = 0; dir < 2; dir++) {
        for (let k = 0; k < count; k++, m++) {
          const src = dir ? b : a
          const dst = dir ? a : b
          const A = P[src]
          const B = P[dst]
          const dx = B.x - A.x
          const dz = B.z - A.z
          const len = Math.hypot(dx, dz)
          const ux = dx / len
          const uz = dz / len
          // порт на поверхности ядра: квадратное сечение
          const r = (TOWER.neckHalf + 0.02) / Math.max(Math.abs(ux), Math.abs(uz))
          // встречные потоки разведены в стороны, чтобы не сливались в одну нить
          const off = (dir ? 1 : -1) * (0.35 + k * 0.45)
          const px = -uz * off
          const pz = ux * off
          // порты выше уровня глаз: нижняя прорезь занята трассами пола
          const la = 1 + ((m * 3 + src) % levels)
          const lb = 1 + ((m * 5 + dst + 2) % levels)
          const from = new Vector3(A.x + ux * r + px, PORT_Y[la], A.z + uz * r + pz)
          const to = new Vector3(B.x - ux * r + px, PORT_Y[lb], B.z - uz * r + pz)
          const lift = adjacent ? (rand() - 0.5) * 2.2 : -(1.3 + rand() * 1.9)
          const bow = (rand() - 0.5) * (adjacent ? 1 : 2.4)
          const ctrl = new Vector3(
            (from.x + to.x) / 2 - uz * bow,
            (from.y + to.y) / 2 + lift,
            (from.z + to.z) / 2 + ux * bow,
          )
          const lane: Lane = {
            a: src,
            b: dst,
            from,
            ctrl,
            to,
            length: 0,
            speed: 4.2 + rand() * 3.4,
            seed: rand(),
          }
          prev.copy(from)
          for (let s = 1; s <= 24; s++) {
            lanePoint(lane, s / 24, tmp)
            lane.length += tmp.distanceTo(prev)
            prev.copy(tmp)
          }
          lanes.push(lane)
        }
      }
    }
  }
  return lanes
}
