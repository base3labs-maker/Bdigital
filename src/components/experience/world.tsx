"use client"

import { useFrame } from "@react-three/fiber"
import { useEffect, useMemo, useRef } from "react"
import {
  BufferAttribute,
  BufferGeometry,
  type Mesh,
  PlaneGeometry,
  type ShaderMaterial,
  SphereGeometry,
  Vector3,
} from "three"
import { useExperience } from "@/lib/experience-store"
import { PRODUCTS } from "@/lib/products"
import { introLinks, mulberry32, PILLAR_POSITIONS, smoothstep, STAGE, TOWER } from "./config"
import { buildLanes, lanePoint, laneTangent } from "./links"
import {
  createDustMaterial,
  createFloorMaterial,
  createLinkMaterial,
  createSkyMaterial,
  towerPairs,
} from "./materials"
import { dampScalar, sceneState } from "./scene-state"

const NEONS = PRODUCTS.map((p) => p.neon)

/* ------------------------------------------------------------------ */
/* Небо: зенит цвета страницы и дымка у горизонта                       */
/* ------------------------------------------------------------------ */

function Sky() {
  const { geometry, material } = useMemo(
    () => ({ geometry: new SphereGeometry(1, 24, 12), material: createSkyMaterial() }),
    [],
  )
  useEffect(
    () => () => {
      geometry.dispose()
      material.dispose()
    },
    [geometry, material],
  )
  useFrame(() => {
    // у продуктов камера смотрит сверху, горизонт оказывается за карточкой: зарево гаснет
    material.uniforms.uGlowOn.value = 1 - sceneState.productMode * 0.85
  })
  return <mesh geometry={geometry} material={material} frustumCulled={false} renderOrder={-100} />
}

/* ------------------------------------------------------------------ */
/* Пол: тёмное зеркало с сеткой до горизонта                            */
/* ------------------------------------------------------------------ */

/**
 * Пол сцены. На главной под башнями лежат пятна света и контуры, между
 * башнями — трассы; на странице продукта остаётся только свет под формацией.
 * Плоскость полупрозрачная: под ней нарисованы зеркальные копии башен
 */
export function Ground({ towers = true }: { towers?: boolean }) {
  const { geometry, material, pairs } = useMemo(() => {
    const geometry = new PlaneGeometry(900, 900)
    const material = createFloorMaterial(
      towers ? PILLAR_POSITIONS : [],
      NEONS,
      TOWER.plinth[0][0] + 0.5,
    )
    material.uniforms.uPoolPos.value[4].set(STAGE.x, STAGE.z)
    return { geometry, material, pairs: towers ? towerPairs() : [] }
  }, [towers])

  useEffect(
    () => () => {
      geometry.dispose()
      material.dispose()
    },
    [geometry, material],
  )

  const hoverAny = useRef(0)

  useFrame((state, dt) => {
    const u = material.uniforms
    const T = sceneState.towers
    u.uTime.value = state.clock.elapsedTime
    u.uFogNear.value = sceneState.fogNear
    u.uFogFar.value = sceneState.fogFar
    const { hovered } = useExperience.getState()
    hoverAny.current = dampScalar(hoverAny.current, hovered === null ? 0 : 1, 5, dt)
    const on = u.uPoolOn.value as number[]
    const hov = u.uHover.value as number[]
    let stage = 0
    let lead = 0
    for (let i = 0; i < 4; i++) {
      const dimmed = towers ? hoverAny.current * (1 - T[i].hover) : 0
      on[i] = towers ? T[i].power * (1 - dimmed * 0.7) : 0
      hov[i] = T[i].hover
      if (T[i].focus > stage) {
        stage = T[i].focus
        lead = i
      }
    }
    // свет под собранной формацией — цвета её продукта
    on[4] = smoothstep(0.5, 1, stage) * 1.6
    ;(u.uPoolCol.value as { set(c: string): void }[])[4].set(NEONS[lead])
    const edges = u.uEdgeOn.value as number[]
    const live = introLinks(sceneState.introT)
    pairs.forEach(([a, b], k) => {
      const hv = Math.max(T[a].hover, T[b].hover)
      edges[k] = T[a].power * T[b].power * live * (1 - hoverAny.current * (1 - hv) * 0.75)
    })
  })

  return (
    <mesh
      geometry={geometry}
      material={material}
      rotation-x={-Math.PI / 2}
      renderOrder={-2}
      frustumCulled={false}
    />
  )
}

/* ------------------------------------------------------------------ */
/* Потоки данных между башнями                                          */
/* ------------------------------------------------------------------ */

const LANE_STEPS = 44

function laneGeometry() {
  const lanes = buildLanes()
  const perLane = (LANE_STEPS + 1) * 2
  const position = new Float32Array(lanes.length * perLane * 3)
  const tangent = new Float32Array(lanes.length * perLane * 3)
  const lane = new Float32Array(lanes.length * perLane * 4)
  const ends = new Float32Array(lanes.length * perLane * 3)
  const index: number[] = []
  const p = new Vector3()
  const prev = new Vector3()
  const tg = new Vector3()
  lanes.forEach((l, li) => {
    let s = 0
    for (let k = 0; k <= LANE_STEPS; k++) {
      const t = k / LANE_STEPS
      lanePoint(l, t, p)
      laneTangent(l, t, tg).normalize()
      if (k > 0) s += p.distanceTo(prev)
      prev.copy(p)
      for (let side = 0; side < 2; side++) {
        const v = li * perLane + k * 2 + side
        position.set([p.x, p.y, p.z], v * 3)
        tangent.set([tg.x, tg.y, tg.z], v * 3)
        lane.set([s, side ? 1 : -1, l.length, l.speed], v * 4)
        ends.set([l.a, l.b, l.seed], v * 3)
      }
      if (k < LANE_STEPS) {
        const o = li * perLane + k * 2
        index.push(o, o + 1, o + 2, o + 1, o + 3, o + 2)
      }
    }
  })
  const geometry = new BufferGeometry()
  geometry.setAttribute("position", new BufferAttribute(position, 3))
  geometry.setAttribute("aTangent", new BufferAttribute(tangent, 3))
  geometry.setAttribute("aLane", new BufferAttribute(lane, 4))
  geometry.setAttribute("aEnds", new BufferAttribute(ends, 3))
  geometry.setIndex(index)
  return geometry
}

function DataLinks() {
  const { geometry, material, mirror } = useMemo(
    () => ({
      geometry: laneGeometry(),
      material: createLinkMaterial(NEONS, 1),
      mirror: createLinkMaterial(NEONS, -1),
    }),
    [],
  )
  const meshRef = useRef<Mesh>(null)
  const mirrorRef = useRef<Mesh>(null)

  useEffect(
    () => () => {
      geometry.dispose()
      material.dispose()
      mirror.dispose()
    },
    [geometry, material, mirror],
  )

  const hoverAny = useRef(0)

  useFrame((state, dt) => {
    const T = sceneState.towers
    const { hovered } = useExperience.getState()
    hoverAny.current = dampScalar(hoverAny.current, hovered === null ? 0 : 1, 5, dt)
    const live = introLinks(sceneState.introT)
    const cam = state.camera as { fov?: number }
    const px = (2 * Math.tan((((cam.fov ?? 35) * Math.PI) / 180) * 0.5)) / state.size.height
    let any = 0
    for (const m of [material, mirror] as ShaderMaterial[]) {
      const u = m.uniforms
      u.uTime.value = state.clock.elapsedTime
      u.uPx.value = px
      u.uAnyHover.value = hoverAny.current
      u.uFogNear.value = sceneState.fogNear
      u.uFogFar.value = sceneState.fogFar
      const hov = u.uHover.value as number[]
      const pow = u.uPower.value as number[]
      for (let i = 0; i < 4; i++) {
        hov[i] = T[i].hover
        // яркость потока — произведение двух башен, поэтому на каждую приходится корень
        pow[i] = T[i].power * Math.sqrt(live)
        any = Math.max(any, pow[i])
      }
    }
    // в режиме продуктов башни под полом: потоки не рисуем вовсе
    if (meshRef.current) meshRef.current.visible = any > 0.003
    if (mirrorRef.current) mirrorRef.current.visible = any > 0.003
  })

  return (
    <>
      <mesh
        ref={mirrorRef}
        geometry={geometry}
        material={mirror}
        scale-y={-1}
        renderOrder={-5}
        frustumCulled={false}
      />
      <mesh ref={meshRef} geometry={geometry} material={material} renderOrder={2} frustumCulled={false} />
    </>
  )
}

/* ------------------------------------------------------------------ */
/* Пылинки данных в воздухе: дают глубину пустому пространству          */
/* ------------------------------------------------------------------ */

function Dust({ count }: { count: number }) {
  const { geometry, material } = useMemo(() => {
    const rand = mulberry32(909)
    const position = new Float32Array(count * 3)
    const drift = new Float32Array(count * 4)
    for (let i = 0; i < count; i++) {
      const layer = 14 + rand() * 12
      position.set([(rand() * 2 - 1) * 46, rand() * layer, 26 - rand() * 78], i * 3)
      drift.set([0.12 + rand() * 0.3, rand(), 0.05 + rand() * 0.09, layer], i * 4)
    }
    const geometry = new BufferGeometry()
    geometry.setAttribute("position", new BufferAttribute(position, 3))
    geometry.setAttribute("aDrift", new BufferAttribute(drift, 4))
    return { geometry, material: createDustMaterial() }
  }, [count])

  useEffect(
    () => () => {
      geometry.dispose()
      material.dispose()
    },
    [geometry, material],
  )

  useFrame((state) => {
    const u = material.uniforms
    u.uTime.value = state.clock.elapsedTime
    u.uScale.value = state.size.height * state.viewport.dpr
    u.uOn.value = smoothstep(0.4, 2.2, sceneState.introT)
  })

  return <points geometry={geometry} material={material} frustumCulled={false} renderOrder={3} />
}

/** Мир hero: небо с дымкой горизонта, зеркальный пол, потоки данных и пылинки */
export function World({ tier }: { tier: "high" | "low" }) {
  return (
    <>
      <Sky />
      <Ground />
      <DataLinks />
      <Dust count={tier === "high" ? 320 : 160} />
    </>
  )
}
