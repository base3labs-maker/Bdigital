"use client"

import { useFrame, useThree } from "@react-three/fiber"
import { easing } from "maath"
import { useLayoutEffect, useRef } from "react"
import { PerspectiveCamera, Vector3 } from "three"
import { frame, markSceneReady, useExperience } from "@/lib/experience-store"
import {
  applyLensShift,
  buildKeyframes,
  type CamKey,
  cameraPath,
  computeFocus,
  computeLens,
  computeProductMode,
  fogRange,
  INTRO,
  introCamera,
  isHeroActive,
} from "./config"
import { dampScalar, sceneState } from "./scene-state"

/**
 * Режиссёр сцены: по позиции скролла вычисляет фокус продуктов
 * и ведёт камеру по ключевым кадрам (hero → 4 продукта → общий план).
 */
export function Director() {
  const camera = useThree((s) => s.camera) as PerspectiveCamera
  const width = useThree((s) => s.size.width)
  const height = useThree((s) => s.size.height)
  const keys = useRef<CamKey[]>([])
  /** Полоса hero, по которой построены ключевые кадры */
  const band = useRef(frame.heroBand)
  const look = useRef(new Vector3(0, 6.55, 0))
  const desiredPos = useRef(new Vector3())
  const desiredTarget = useRef(new Vector3())
  const fog = useRef({ near: 40, far: 200 }).current
  /** Сглаженный сдвиг объектива: в hero кадр поднят к башням, у продуктов по центру */
  const shift = useRef(0)
  const initialized = useRef(false)
  // при «уменьшить движение» — без покачивания камеры и параллакса от курсора
  const motion = useRef(1)
  /** Время сцены, когда началась загрузочная сцена (null — ещё не начиналась) */
  const introStart = useRef<number | null>(null)

  useLayoutEffect(() => {
    const aspect = width / Math.max(1, height)
    const lens = computeLens(aspect)
    band.current = frame.heroBand
    keys.current = buildKeyframes(width, height, band.current)
    camera.fov = lens.vfov
    camera.far = 400
    camera.updateProjectionMatrix()
    motion.current = window.matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 1
  }, [camera, width, height])

  useFrame((state, dt) => {
    const y = window.scrollY
    const A = frame.anchors
    // разметка hero перемерена (шрифты, поворот экрана) — перестраиваем кадры
    if (frame.heroBand !== band.current) {
      band.current = frame.heroBand
      const { width: w, height: h } = state.size
      keys.current = buildKeyframes(w, h, band.current)
    }
    const K = keys.current
    if (!K.length) return

    for (let j = 0; j < 4; j++) sceneState.focus[j] = computeFocus(j, y, A)
    sceneState.productMode = computeProductMode(y, A)
    const heroActive = isHeroActive(y, A)
    sceneState.heroActive = heroActive
    if (!heroActive && useExperience.getState().hovered !== null)
      useExperience.getState().setHovered(null)

    // камера по ключевым кадрам
    const P = desiredPos.current
    const T = desiredTarget.current
    const lensShift = cameraPath(K, A, y, P, T)

    const time = state.clock.elapsedTime
    const m = motion.current

    // подъём башен из пола — один раз за визит, только если страницу открыли на hero
    if (!sceneState.introPlayed) {
      if (introStart.current === null) {
        introStart.current = time
        if (!m || y > frame.vh * 0.5) sceneState.introPlayed = true
      }
      const it = time - introStart.current
      if (it > INTRO.total) sceneState.introPlayed = true
      sceneState.introT = sceneState.introPlayed ? Infinity : it
    } else sceneState.introT = Infinity
    // подписи появляются, когда башни встали и включились
    if (sceneState.introT > INTRO.total - 0.9) markSceneReady()
    // загрузка: камера подъезжает издалека и опускается к уровню глаз
    if (sceneState.introT < INTRO.total) introCamera(P, T, sceneState.introT)
    // лёгкий параллакс от курсора и дыхание камеры; ниже уровня глаз не опускаемся,
    // чтобы пол не превращался в линию
    P.x += (frame.pointerX * 1.5 + Math.sin(time * 0.21) * 0.35) * m
    P.y += (Math.max(-0.4, frame.pointerY) * 0.6 + Math.sin(time * 0.17) * 0.12) * m

    if (!initialized.current) {
      camera.position.copy(P)
      look.current.copy(T)
      shift.current = lensShift
      initialized.current = true
    } else {
      easing.damp3(camera.position, P, 0.32, dt)
      easing.damp3(look.current, T, 0.32, dt)
      shift.current = dampScalar(shift.current, lensShift, 4.2, dt)
    }
    camera.lookAt(look.current)
    // каждый кадр: R3F пересчитывает проекцию при смене размера холста
    applyLensShift(camera, shift.current)

    // туман — по дальности взгляда: у цели всё чётко, пол растворяется в дымке горизонта
    fogRange(camera.position.distanceTo(look.current), fog)
    sceneState.fogNear = fog.near
    sceneState.fogFar = fog.far
  }, -1)

  return null
}
