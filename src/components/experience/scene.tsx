"use client"

import { useFrame, useThree } from "@react-three/fiber"
import { Bloom, EffectComposer } from "@react-three/postprocessing"
import { easing } from "maath"
import { useEffect, useLayoutEffect, useMemo, useRef } from "react"
import { HalfFloatType, PerspectiveCamera, UnsignedByteType, Vector3 } from "three"
import { frame } from "@/lib/experience-store"
import { PRODUCTS } from "@/lib/products"
import {
  BG,
  computeLens,
  HAZE,
  PILLAR_POSITIONS,
  PRODUCT_PAGE_DIST,
  type Quality,
  SINK_DEPTH,
  STAGE,
} from "./config"
import { Director } from "./director"
import { createHeroSync, POINT_STRIDE, projectPillars } from "./dom-sync"
import { Pillar } from "./pillar"
import { sceneState } from "./scene-state"
import { Ground, World } from "./world"

/** Подписи, панель и наведение: экранные точки и габариты башен из камеры → DOM */
function DomSync() {
  const sync = useMemo(() => createHeroSync(), [])
  const points = useMemo(() => new Float32Array(4 * POINT_STRIDE), [])
  useFrame(({ camera, size }) => {
    const sink = sceneState.productMode * SINK_DEPTH
    projectPillars(camera, size.width, size.height, points, frame.pillarBoxes, sink)
    sync(points, frame.pillarBoxes)
  })
  return null
}

/** Сообщает DOM-у, что первые кадры отрисованы — можно убрать CSS-заглушку */
function ReadySignal({ onReady }: { onReady: () => void }) {
  const frames = useRef(0)
  useFrame(() => {
    frames.current++
    if (frames.current === 3) onReady()
  })
  return null
}

/** Фон сцены — цвет страницы: холст не выделяется прямоугольником */
function Atmosphere() {
  return <color attach="background" args={[BG]} />
}

/**
 * Свечение неона. Сцена рисуется в буфер с запасом яркости (HDR): всё, что ярче
 * порога (LED-матрицы, ядра, пакеты данных), получает мягкий ореол, а корпуса
 * башен и пол остаются чёткими
 */
function Glow({ quality }: { quality: Quality }) {
  const hdr = quality.hdr
  return (
    <EffectComposer
      multisampling={quality.msaa}
      enableNormalPass={false}
      stencilBuffer={false}
      frameBufferType={hdr ? HalfFloatType : UnsignedByteType}
    >
      {/* в обычном буфере яркость обрезана единицей: ореолы слабее, порог выше */}
      <Bloom
        mipmapBlur
        intensity={hdr ? 0.85 : 1.25}
        radius={0.72}
        levels={quality.tier === "high" ? 7 : 6}
        luminanceThreshold={hdr ? 0.62 : 0.7}
        luminanceSmoothing={0.3}
      />
    </EffectComposer>
  )
}

export function LandingScene({ quality, onReady }: { quality: Quality; onReady: () => void }) {
  return (
    <>
      <Atmosphere />
      <Director />
      <World tier={quality.tier} />
      {PRODUCTS.map((p, i) => (
        <Pillar key={p.slug} index={i} slug={p.slug} neon={p.neon} />
      ))}
      <DomSync />
      <Glow quality={quality} />
      <ReadySignal onReady={onReady} />
    </>
  )
}

/** Камера страницы продукта: смотрит на собранную формацию, лёгкий параллакс от курсора */
function ProductDirector({ index }: { index: number }) {
  const camera = useThree((s) => s.camera) as PerspectiveCamera
  const width = useThree((s) => s.size.width)
  const height = useThree((s) => s.size.height)
  const base = useRef({ pos: new Vector3(), target: new Vector3() })
  const desired = useMemo(() => new Vector3(), [])

  useLayoutEffect(() => {
    const lens = computeLens(width / Math.max(1, height))
    camera.fov = lens.vfov
    camera.updateProjectionMatrix()
    const d = PRODUCT_PAGE_DIST[index] * lens.distanceScale
    base.current.pos.set(STAGE.x + 1.6, STAGE.y + 1.4, STAGE.z + d)
    base.current.target.copy(STAGE).add(new Vector3(0, 0.1, 0))
    camera.position.copy(base.current.pos)
    sceneState.fogNear = 24 * lens.distanceScale
    sceneState.fogFar = 60 * lens.distanceScale
  }, [camera, width, height, index])

  useFrame((state, dt) => {
    const t = state.clock.elapsedTime
    desired.copy(base.current.pos)
    desired.x += frame.pointerX * 0.9 + Math.sin(t * 0.25) * 0.4
    desired.y += frame.pointerY * 0.45
    easing.damp3(camera.position, desired, 0.45, dt)
    camera.lookAt(base.current.target)
  }, -1)

  return null
}

export function ProductScene({
  index,
  quality,
  onReady,
}: {
  index: number
  quality: Quality
  onReady: () => void
}) {
  const p = PRODUCTS[index]

  useEffect(() => {
    sceneState.forcedFocus = index
    sceneState.heroActive = false
    sceneState.productMode = 0
    sceneState.introT = Infinity
    // сцена растворяется по краям в фон страницы, а не в дымку горизонта
    sceneState.fogColor.set(BG)
    // столп стоит прямо под сценой и превращается в символ продукта на месте
    const home = PILLAR_POSITIONS[index]
    const saved = home.clone()
    home.set(STAGE.x, 0, STAGE.z)
    return () => {
      sceneState.forcedFocus = null
      sceneState.heroActive = true
      sceneState.fogColor.set(HAZE)
      home.copy(saved)
    }
  }, [index])

  return (
    <>
      <Atmosphere />
      <ProductDirector index={index} />
      <Pillar index={index} slug={p.slug} neon={p.neon} />
      <Ground towers={false} />
      <Glow quality={quality} />
      <ReadySignal onReady={onReady} />
    </>
  )
}
