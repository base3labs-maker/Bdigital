import { Euler, Quaternion, Vector3 } from "three"
import type { ProductSlug } from "@/lib/products"
import {
  BLOCKS_PER_PILLAR,
  clamp01,
  mulberry32,
  PILLAR_HEIGHT,
  smoothstep,
  TOWER,
  TOWER_BASE,
  TOWER_BODY_TOP,
  TOWER_TOP,
  UNIT_Y,
} from "./config"

/**
 * Формация — во что превращается столп продукта, когда до него доходит скролл.
 * get() возвращает локальный (относительно STAGE) трансформ блока и его «свечение».
 */
export type Formation = {
  update(t: number): void
  get(i: number, t: number, pos: Vector3, quat: Quaternion, scale: Vector3): number
  tint?: (i: number) => readonly [number, number, number]
  /** Тонкие линии формации (связи нейросети): концы отрезка j и его яркость 0..1 */
  links?: { count: number; get(j: number, a: Vector3, b: Vector3): number }
}

const UP = new Vector3(0, 1, 0)
const Z = new Vector3(0, 0, 1)
const WHITE = [1, 1, 1] as const

/* ------------------------------------------------------------------ */
/* Раскладка башни-суперкомпьютера                                      */
/* ------------------------------------------------------------------ */

/** Неподвижная часть башни: цоколь, вычислительные блоки, ядро, стойки, передатчик */
export const K_BODY = 0
/** Пакет данных, уходящий вверх с мачты */
export const K_UPLINK = 2
/** Пакет данных, бегущий вверх по угловой стойке */
export const K_LIFT = 4
/** Сторона парящей рамки над передатчиком */
export const K_RING = 5
/** Резерв внутри ядра: в башне не виден, вылетает только в формации продукта */
export const K_CELL = 6

/**
 * Материал блока (атрибут aTone): вычислительный блок со стеклянной панелью
 * и LED-матрицей, тёмный металл, светящееся ядро, сплошной неон, стойка с жилой
 */
export const T_UNIT = 0
export const T_FRAME = 1
export const T_CORE = 2
export const T_ACCENT = 3
export const T_PYLON = 4

export type PillarLayout = {
  count: number
  /** xyz относительно основания башни */
  home: Float32Array
  /** размер по x, y, z */
  scale: Float32Array
  kind: Uint8Array
  tone: Float32Array
  seed: Float32Array
  /** задержка старта морфинга 0..MAX_DELAY */
  delay: Float32Array
  /**
   * Движение на месте: пакеты над мачтой — [радиус, угол, скорость, фаза];
   * пакеты на стойках — [x, z, скорость, фаза]; рамка — [номер стороны, 0, 0, 0]
   */
  motion: Float32Array
  /** ось кувырка в полёте */
  axis: Float32Array
  /** Неподвижные блоки башни (K_BODY) в порядке снизу вверх — для 2D-версии */
  body: number[]
}

export const MAX_DELAY = 0.42
/** Высота, на которую поднимаются пакеты над мачтой */
export const UPLINK_H = 2.6

export function createPillarLayout(seedNum: number): PillarLayout {
  const rand = mulberry32(seedNum)
  const T = TOWER
  const n = BLOCKS_PER_PILLAR
  const home = new Float32Array(n * 3)
  const scale = new Float32Array(n * 3)
  const kind = new Uint8Array(n)
  const tone = new Float32Array(n)
  const seed = new Float32Array(n)
  const delay = new Float32Array(n)
  const motion = new Float32Array(n * 4)
  const axis = new Float32Array(n * 3)
  const body: number[] = []

  let i = 0
  const put = (
    x: number,
    y: number,
    z: number,
    sx: number,
    sy: number,
    sz: number,
    k: number,
    tn: number,
  ) => {
    home.set([x, y, z], i * 3)
    scale.set([sx, sy, sz], i * 3)
    kind[i] = k
    tone[i] = tn
    seed[i] = rand()
    const rise = Math.min(1, Math.max(0, y / TOWER_TOP))
    delay[i] = 0.04 + (1 - rise) * 0.22 + rand() * (MAX_DELAY - 0.26)
    if (k === K_BODY) body.push(i)
    return i++
  }

  // цоколь: две ступени
  let y = 0
  for (const [half, h] of T.plinth) {
    put(0, y + h / 2, 0, half * 2, h, half * 2, K_BODY, T_FRAME)
    y += h
  }
  // тело: под каждым вычислительным блоком светящаяся прорезь ядра
  T.units.forEach((h, k) => {
    put(0, UNIT_Y[k] - T.neck / 2, 0, T.neckHalf * 2, T.neck, T.neckHalf * 2, K_BODY, T_CORE)
    put(0, UNIT_Y[k] + h / 2, 0, T.half * 2, h, T.half * 2, K_BODY, T_UNIT)
  })
  // крышка, передатчик с излучателем, мачта и огонь на ней
  put(0, TOWER_BODY_TOP + T.capH / 2, 0, T.capHalf * 2, T.capH, T.capHalf * 2, K_BODY, T_FRAME)
  const crown0 = TOWER_BODY_TOP + T.capH
  put(0, crown0 + T.crownH / 2, 0, T.crownHalf * 2, T.crownH, T.crownHalf * 2, K_BODY, T_FRAME)
  put(0, PILLAR_HEIGHT + 0.05, 0, T.crownHalf * 1.3, 0.1, T.crownHalf * 1.3, K_BODY, T_CORE)
  put(0, PILLAR_HEIGHT + T.mastH / 2, 0, 0.1, T.mastH, 0.1, K_BODY, T_FRAME)
  put(0, TOWER_TOP + 0.1, 0, 0.26, 0.26, 0.26, K_BODY, T_ACCENT)
  // угловые стойки от цоколя до крышки
  const railH = TOWER_BODY_TOP - TOWER_BASE
  const corners = [
    [-1, -1],
    [1, -1],
    [-1, 1],
    [1, 1],
  ] as const
  for (const [dx, dz] of corners)
    put(
      dx * T.pylonR,
      TOWER_BASE + railH / 2,
      dz * T.pylonR,
      T.pylon * 2,
      railH,
      T.pylon * 2,
      K_BODY,
      T_PYLON,
    )
  // снизу вверх: так 2D-версия рисует башню без сортировки
  body.sort((a, b) => home[a * 3 + 1] - home[b * 3 + 1])

  // парящая рамка над передатчиком: четыре стороны квадрата
  for (let k = 0; k < 4; k++) {
    const j = put(0, PILLAR_HEIGHT + T.ringLift, 0, T.ringR * 2 + 0.07, 0.07, 0.07, K_RING, T_ACCENT)
    motion.set([k, 0, 0, 0], j * 4)
  }
  // пакеты данных на стойках: бегут вверх по внешнему ребру
  for (const [dx, dz] of corners) {
    for (let q = 0; q < 3; q++) {
      const r = T.pylonR + T.pylon * 0.55
      const j = put(dx * r, TOWER_BASE + 1, dz * r, 0.16, 0.42, 0.16, K_LIFT, T_ACCENT)
      motion.set([dx * r, dz * r, 0.07 + rand() * 0.06, (q + rand() * 0.6) / 3], j * 4)
    }
  }
  // пакеты, уходящие вверх с мачты
  for (let q = 0; q < 28; q++) {
    const radius = 0.1 + rand() * 0.7
    const ang = rand() * Math.PI * 2
    const sz = 0.07 + rand() * 0.09
    const j = put(
      Math.cos(ang) * radius,
      PILLAR_HEIGHT + rand() * UPLINK_H,
      Math.sin(ang) * radius,
      sz,
      sz * 0.5,
      sz,
      K_UPLINK,
      T_ACCENT,
    )
    motion.set([radius, ang, 0.12 + rand() * 0.16, rand()], j * 4)
  }
  // резерв: блоки спрятаны в ядре и вылетают оттуда, когда башня превращается в формацию
  for (; i < n; ) {
    put(
      (rand() * 2 - 1) * T.neckHalf * 0.8,
      TOWER_BASE + rand() * railH,
      (rand() * 2 - 1) * T.neckHalf * 0.8,
      0,
      0,
      0,
      K_CELL,
      T_ACCENT,
    )
  }

  const v = new Vector3()
  for (let j = 0; j < n; j++) {
    v.set(rand() * 2 - 1, rand() * 2 - 1, rand() * 2 - 1).normalize()
    axis.set([v.x, v.y, v.z], j * 3)
  }

  return { count: n, home, scale, kind, tone, seed, delay, motion, axis, body }
}

/* ------------------------------------------------------------------ */
/* 01 AIRUN — как работает ИИ: запрос проходит через нейросеть          */
/* ------------------------------------------------------------------ */

/** Слои сети слева направо: вход, три скрытых слоя, ответ */
const NET_LAYERS = [6, 9, 11, 9, 4] as const
const NET_GAP = 1.35
const NET_PITCH = 0.42
const NET_NODE = 0.3
/** Один «проход» сети, секунды */
const NET_PERIOD = 5.6
/** Доля цикла, когда волна активации доходит до слоя l */
const arrive = (l: number) => 0.12 + l * 0.14
const NET_IN_X = -3.85
const NET_OUT_X = 3.85
const TOKENS_PER_INPUT = 3
/** Ответ — короткая «фраза» из блоков разной длины, как токены текста */
const ANSWER_WORDS = [0.16, 0.09, 0.2, 0.12, 0.17, 0.1, 0.14, 0.08] as const
const ANSWER_BLOCKS = ANSWER_WORDS.length

/**
 * Каждый цикл: данные (мелкие блоки) втекают слева во входной слой, волна
 * активации идёт по слоям — сигналы бегут по связям, узлы вспыхивают цветом, —
 * на выходе загорается один узел-ответ, и из него вправо уходит поток результата.
 * Какие узлы и связи активны, решается заново в каждом цикле.
 */
function createNetworkFormation(): Formation {
  const rand = mulberry32(31337)
  const layers = NET_LAYERS.length
  const nodeX: number[] = []
  const nodeY: number[] = []
  const nodeZ: number[] = []
  const nodeLayer: number[] = []
  const layerStart: number[] = []
  for (let l = 0; l < layers; l++) {
    layerStart.push(nodeX.length)
    const count = NET_LAYERS[l]
    for (let j = 0; j < count; j++) {
      nodeX.push((l - (layers - 1) / 2) * NET_GAP)
      nodeY.push((j - (count - 1) / 2) * NET_PITCH)
      // небольшой разброс в глубину: при повороте сети видно, что она объёмная
      nodeZ.push((rand() * 2 - 1) * 0.3)
      nodeLayer.push(l)
    }
  }
  const nodes = nodeX.length

  // связи: каждый узел — к трём ближним по высоте узлам следующего слоя;
  // у каждого узла есть хотя бы одна входящая связь. Порядок — по слоям истока
  const linkA: number[] = []
  const linkB: number[] = []
  const layerLinks: number[] = []
  for (let l = 0; l < layers - 1; l++) {
    layerLinks.push(linkA.length)
    const na = NET_LAYERS[l]
    const nb = NET_LAYERS[l + 1]
    const hasIn = new Uint8Array(nb)
    for (let j = 0; j < na; j++) {
      const c = Math.round(((j + 0.5) / na) * nb - 0.5)
      const cand: number[] = []
      for (let k = c - 2; k <= c + 2; k++) if (k >= 0 && k < nb) cand.push(k)
      for (let q = cand.length - 1; q > 0; q--) {
        const r = Math.floor(rand() * (q + 1))
        ;[cand[q], cand[r]] = [cand[r], cand[q]]
      }
      for (const k of cand.slice(0, 3)) {
        linkA.push(layerStart[l] + j)
        linkB.push(layerStart[l + 1] + k)
        hasIn[k] = 1
      }
    }
    for (let k = 0; k < nb; k++) {
      if (hasIn[k]) continue
      linkA.push(layerStart[l] + Math.min(na - 1, Math.round(((k + 0.5) / nb) * na - 0.5)))
      linkB.push(layerStart[l + 1] + k)
    }
  }
  layerLinks.push(linkA.length)
  const links = linkA.length

  // блоки: узлы → входные данные → поток ответа → сигналы по связям
  const inputs = NET_LAYERS[0]
  const outputs = NET_LAYERS[layers - 1]
  const firstOutput = layerStart[layers - 1]
  const tokens = inputs * TOKENS_PER_INPUT
  const firstToken = nodes
  const firstAnswer = firstToken + tokens
  const firstSignal = firstAnswer + ANSWER_BLOCKS
  const tokenY = Float32Array.from({ length: tokens }, () => (rand() * 2 - 1) * 1.7)
  const tokenZ = Float32Array.from({ length: tokens }, () => (rand() * 2 - 1) * 0.6)

  // состояние текущего цикла
  let cycle = -1
  let u = 0
  let winner = firstOutput
  const nodeOn = new Uint8Array(nodes)
  const linkOn = new Uint8Array(links)
  const act = new Float32Array(nodes)

  /** Новый «запрос»: какие входы активны и куда пойдёт сигнал */
  const roll = (c: number) => {
    const r = mulberry32(9001 + c * 7919)
    nodeOn.fill(0)
    linkOn.fill(0)
    for (let j = 0; j < inputs; j++) if (r() < 0.7) nodeOn[j] = 1
    nodeOn[Math.floor(r() * inputs)] = 1
    for (let l = 0; l < layers - 1; l++) {
      let reached = false
      for (let s = layerLinks[l]; s < layerLinks[l + 1]; s++) {
        if (!nodeOn[linkA[s]] || r() > 0.58) continue
        linkOn[s] = 1
        nodeOn[linkB[s]] = 1
        reached = true
      }
      if (reached) continue
      // волна не должна обрываться: хотя бы одна связь от активного узла
      for (let s = layerLinks[l]; s < layerLinks[l + 1]; s++) {
        if (!nodeOn[linkA[s]]) continue
        linkOn[s] = 1
        nodeOn[linkB[s]] = 1
        break
      }
    }
    // ответ — выход, к которому пришло больше всего сигналов
    let best = -1
    for (let k = 0; k < outputs; k++) {
      let score = r() * 0.5
      for (let s = layerLinks[layers - 2]; s < links; s++)
        if (linkOn[s] && linkB[s] === firstOutput + k) score += 1
      if (score > best) {
        best = score
        winner = firstOutput + k
      }
    }
    nodeOn[winner] = 1
  }

  const qYaw = new Quaternion()
  const qLocal = new Quaternion()
  const dir = new Vector3()

  return {
    update(t) {
      const c = Math.floor(t / NET_PERIOD)
      u = t / NET_PERIOD - c
      if (c !== cycle) {
        cycle = c
        roll(c)
      }
      for (let i = 0; i < nodes; i++) {
        const a = arrive(nodeLayer[i])
        const rise = smoothstep(a - 0.01, a + 0.035, u)
        // узел-ответ держится до конца цикла, остальные гаснут после волны
        const fall = i === winner ? smoothstep(0.94, 1, u) : smoothstep(a + 0.12, a + 0.32, u)
        act[i] = nodeOn[i] * rise * (1 - fall)
      }
      // сеть развёрнута к камере и мягко покачивается — видно глубину
      qYaw.setFromAxisAngle(UP, 0.25 + Math.sin(t * 0.33) * 0.25)
    },
    get(i, _t, pos, quat, scale) {
      quat.copy(qYaw)
      if (i < nodes) {
        pos.set(nodeX[i], nodeY[i], nodeZ[i]).applyQuaternion(qYaw)
        const a = act[i]
        scale.setScalar(NET_NODE * (1 + (i === winner ? 0.45 : 0.22) * a))
        return 0.1 + a * 1.4
      }
      if (i < firstAnswer) {
        // входные данные: мелкие блоки втекают во входной слой
        const k = i - firstToken
        const node = Math.floor(k / TOKENS_PER_INPUT)
        const p = clamp01((u - (k % TOKENS_PER_INPUT) * 0.028) / 0.11)
        const e = p * p * (3 - 2 * p)
        pos
          .set(
            NET_IN_X + (nodeX[node] - NET_IN_X) * e,
            tokenY[k] + (nodeY[node] - tokenY[k]) * e,
            tokenZ[k] + (nodeZ[node] - tokenZ[k]) * e,
          )
          .applyQuaternion(qYaw)
        scale.setScalar(0.15 * nodeOn[node] * Math.sin(Math.PI * p))
        return 0.9
      }
      if (i < firstSignal) {
        // ответ: «слова» одно за другим уходят из узла-ответа вправо;
        // последнее успевает исчезнуть до начала следующего цикла
        const k = i - firstAnswer
        const p = clamp01((u - arrive(layers - 1) - 0.03 - k * 0.022) / 0.12)
        const v = Math.sin(Math.PI * p)
        pos
          .set(nodeX[winner] + (NET_OUT_X - nodeX[winner]) * p, nodeY[winner], nodeZ[winner])
          .applyQuaternion(qYaw)
        scale.set(ANSWER_WORDS[k] * v, 0.09 * v, 0.09 * v)
        return 1.2
      }
      // сигналы бегут по активным связям, пока волна переходит между слоями
      const s = i - firstSignal
      const link = s % links
      const a = linkA[link]
      const b = linkB[link]
      const p = clamp01((u - arrive(nodeLayer[a]) - 0.012 - Math.floor(s / links) * 0.026) / 0.105)
      const v = linkOn[link] * Math.sin(Math.PI * p)
      dir.set(nodeX[b] - nodeX[a], nodeY[b] - nodeY[a], nodeZ[b] - nodeZ[a])
      pos
        .set(nodeX[a] + dir.x * p, nodeY[a] + dir.y * p, nodeZ[a] + dir.z * p)
        .applyQuaternion(qYaw)
      qLocal.setFromUnitVectors(Z, dir.normalize())
      quat.multiply(qLocal)
      scale.set(0.06 * v, 0.06 * v, 0.2 * v)
      return 1.3
    },
    links: {
      count: links,
      get(j, a, b) {
        const A = linkA[j]
        const B = linkB[j]
        a.set(nodeX[A], nodeY[A], nodeZ[A]).applyQuaternion(qYaw)
        b.set(nodeX[B], nodeY[B], nodeZ[B]).applyQuaternion(qYaw)
        const w = arrive(nodeLayer[A])
        const env = smoothstep(w - 0.01, w + 0.03, u) * (1 - smoothstep(w + 0.14, w + 0.3, u))
        return 0.16 + 0.64 * env * linkOn[j]
      },
    },
  }
}

/* ------------------------------------------------------------------ */
/* 02 ARPA — «Хаос на входе. Порядок на выходе.»: конвейер через робота */
/* ------------------------------------------------------------------ */

export const ARPA_TILT = new Quaternion().setFromEuler(new Euler(0, -0.3, 0))
export const ARPA_SPAN = 3.7

function createFlowFormation(n: number): Formation {
  const rand = mulberry32(2025)
  const chaosY = new Float32Array(n)
  const chaosZ = new Float32Array(n)
  const spin = new Float32Array(n)
  const chaosScale = new Float32Array(n)
  const axes = Array.from({ length: n }, () => new Vector3())
  for (let i = 0; i < n; i++) {
    chaosY[i] = (rand() * 2 - 1) * 1.75
    chaosZ[i] = (rand() * 2 - 1) * 1.6
    spin[i] = 0.6 + rand() * 1.8
    chaosScale[i] = 0.14 + rand() * 0.22
    axes[i].set(rand() * 2 - 1, rand() * 2 - 1, rand() * 2 - 1).normalize()
  }
  const LANES_Y = 3
  const LANES_Z = 4
  const qChaos = new Quaternion()
  const qId = new Quaternion()

  return {
    update() {},
    get(i, t, pos, quat, scale) {
      const phi = (i / n + t * 0.04) % 1
      const x = -ARPA_SPAN + phi * ARPA_SPAN * 2
      const g = smoothstep(0.4, 0.6, phi)
      const lane = i % (LANES_Y * LANES_Z)
      const ly = (Math.floor(lane / LANES_Z) - (LANES_Y - 1) / 2) * 0.44
      const lz = ((lane % LANES_Z) - (LANES_Z - 1) / 2) * 0.44
      const cy = chaosY[i] + Math.sin(t * 1.2 + i * 1.7) * 0.18
      const cz = chaosZ[i] + Math.cos(t * 1.05 + i * 2.3) * 0.18
      pos.set(x, cy + (ly - cy) * g, cz + (lz - cz) * g).applyQuaternion(ARPA_TILT)
      qChaos.setFromAxisAngle(axes[i], t * spin[i] + i)
      quat.copy(qChaos).slerp(qId, g).premultiply(ARPA_TILT)
      const edge = smoothstep(0, 0.07, phi) * (1 - smoothstep(0.93, 1, phi))
      scale.setScalar((chaosScale[i] + (0.22 - chaosScale[i]) * g) * edge)
      const gate = Math.exp(-Math.pow((phi - 0.5) / 0.04, 2))
      return 0.06 + g * 0.32 + gate * 1.5
    },
  }
}

/* ------------------------------------------------------------------ */
/* 03 KOLOKO — цифровой двойник города + лазерное сканирование          */
/* ------------------------------------------------------------------ */

export const KOLOKO_CELL = 0.36
export const kolokoScanY = (t: number) => -1.45 + (Math.sin(t * 0.85) * 0.5 + 0.5) * 3.6
export const kolokoSpin = (t: number) => 0.65 + t * 0.14

function createTwinFormation(n: number): Formation {
  const rand = mulberry32(77)
  const P = KOLOKO_CELL
  const G = 10
  const BASE = -1.55
  type Cell = {
    x: number
    y: number
    z: number
    sx: number
    sy: number
    sz: number
    kind: 0 | 1 | 2 | 3
    lit: number
  }
  const cells: Cell[] = []
  const street = (gx: number, gz: number) => gz === 4 || gx === 6
  const occupied = new Set<string>()
  const cx = (g: number) => (g - (G - 1) / 2) * P

  // «голубые линии» — улицы, где снята панорама
  for (let gx = 0; gx < G; gx++)
    for (let gz = 0; gz < G; gz++)
      if (street(gx, gz)) {
        cells.push({
          x: cx(gx),
          y: BASE + 0.03,
          z: cx(gz),
          sx: P * 0.96,
          sy: 0.05,
          sz: P * 0.96,
          kind: 1,
          lit: 0,
        })
        occupied.add(`${gx}:${gz}`)
      }

  // здания [x, z, w, d, этажей]
  const buildings = [
    [0, 0, 2, 2, 8],
    [3, 0, 2, 3, 5],
    [7, 0, 3, 2, 6],
    [7, 2, 2, 2, 4],
    [0, 5, 3, 2, 4],
    [0, 8, 2, 2, 7],
    [3, 6, 2, 2, 9],
    [7, 5, 2, 2, 7],
    [7, 8, 3, 2, 3],
    [3, 8, 2, 2, 4],
    [2, 2, 1, 1, 3],
  ]
  for (const [bx, bz, w, d, h] of buildings) {
    for (let gx = bx; gx < bx + w; gx++)
      for (let gz = bz; gz < bz + d; gz++) {
        occupied.add(`${gx}:${gz}`)
        for (let l = 0; l < h; l++) {
          cells.push({
            x: cx(gx),
            y: BASE + l * P + P / 2,
            z: cx(gz),
            sx: P * 0.86,
            sy: P * 0.86,
            sz: P * 0.86,
            kind: 0,
            lit: rand() < 0.22 ? 1 : 0,
          })
        }
      }
  }
  // площадь — тёмные плиты
  for (let gx = 0; gx < G; gx++)
    for (let gz = 0; gz < G; gz++)
      if (!occupied.has(`${gx}:${gz}`))
        cells.push({
          x: cx(gx),
          y: BASE + 0.02,
          z: cx(gz),
          sx: P * 0.9,
          sy: 0.03,
          sz: P * 0.9,
          kind: 2,
          lit: 0,
        })
  // лишние блоки (если город меньше столпа) скрыты: одиночные кубики над
  // городом читаются как мусор, а не как «облако точек»
  while (cells.length < n) {
    cells.push({ x: 0, y: BASE, z: 0, sx: 0, sy: 0, sz: 0, kind: 3, lit: 0 })
  }
  cells.length = n

  const STREET_TINT = [1.25, 0.42, 1.08] as const
  const PLAZA_TINT = [0.35, 0.4, 0.45] as const

  return {
    update() {},
    get(i, t, pos, quat, scale) {
      const c = cells[i]
      const ang = kolokoSpin(t)
      pos.set(c.x, c.y, c.z).applyAxisAngle(UP, ang)
      quat.setFromAxisAngle(UP, ang)
      scale.set(c.sx, c.sy, c.sz)
      const scanY = kolokoScanY(t)
      const dy = c.y - scanY
      const beam = Math.exp((-dy * dy) / 0.018)
      if (c.kind === 1) return 0.55 + 0.35 * Math.sin(t * 2.4 - (c.x + c.z) * 2.2)
      if (c.kind === 2) return 0.02 + beam * 0.5
      if (c.kind === 3) return 0
      return beam * 1.6 + (c.y < scanY ? 0.16 : 0) + c.lit * 0.38
    },
    tint(i) {
      const k = cells[i].kind
      return k === 1 ? STREET_TINT : k === 2 ? PLAZA_TINT : WHITE
    },
  }
}

/* ------------------------------------------------------------------ */
/* 04 JARAT — слои технологического стека (exploded view)              */
/* ------------------------------------------------------------------ */

export const JARAT_LAYERS = 5

function createStackFormation(n: number): Formation {
  const rand = mulberry32(404)
  const per = Math.ceil(n / JARAT_LAYERS)
  const side = Math.ceil(Math.sqrt(per))
  const heights = new Float32Array(n)
  const lit = new Float32Array(n)
  for (let i = 0; i < n; i++) {
    heights[i] = 0.09 + Math.pow(rand(), 7) * 0.55
    lit[i] = rand() < 0.12 ? 1 : 0
  }
  const tints = Array.from({ length: JARAT_LAYERS }, (_, l) => {
    const f = 0.55 + l * 0.13
    return [f, f, f] as const
  })

  return {
    update() {},
    get(i, t, pos, quat, scale) {
      const L = Math.floor(i / per)
      const k = i % per
      const gx = k % side
      const gz = Math.floor(k / side)
      const spread = 0.82 + 0.18 * Math.sin(t * 0.7)
      const y = (L - (JARAT_LAYERS - 1) / 2) * 0.92 * spread
      const ang = t * 0.12 + (L - 2) * 0.1 * Math.sin(t * 0.45)
      const h = heights[i]
      pos
        .set((gx - (side - 1) / 2) * 0.4, y + h / 2, (gz - (side - 1) / 2) * 0.4)
        .applyAxisAngle(UP, ang)
      quat.setFromAxisAngle(UP, ang)
      scale.set(0.35, h, 0.35)
      const packet = ((t * 0.45) % 1) * (JARAT_LAYERS + 1) - 0.5
      const pulse = Math.exp(-Math.pow(L - packet, 2) * 2.2)
      return 0.07 + pulse * 0.9 + lit[i] * (0.5 + 0.5 * Math.sin(t * 3 + i))
    },
    tint(i) {
      return tints[Math.min(JARAT_LAYERS - 1, Math.floor(i / per))]
    },
  }
}

export function createFormation(slug: ProductSlug, n: number): Formation {
  switch (slug) {
    case "airun":
      return createNetworkFormation()
    case "arpa":
      return createFlowFormation(n)
    case "koloko":
      return createTwinFormation(n)
    case "jarat":
      return createStackFormation(n)
  }
}
