"use client"

import { advance, Canvas, type RootState, useFrame, useThree } from "@react-three/fiber"
import {
  Component,
  type ReactNode,
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react"
import { frame, useExperience } from "@/lib/experience-store"
import { detectTier, qualityFor } from "./config"
import { LandingScene, ProductScene } from "./scene"
import { webglForced } from "./webgl-support"

type Props = ({ variant: "landing" } | { variant: "product"; index: number }) & {
  /** Первый кадр отрисован — можно убрать CSS-заглушку */
  onReady: () => void
}

/**
 * Не чаще ~110 кадров/с: на экранах 120–240 Гц сцена рисуется через кадр,
 * а не вдвое-втрое чаще, чем нужно глазу (60 Гц и 100 Гц — каждый кадр)
 */
const MIN_FRAME_MS = 9

/** Любая ошибка 3D-сцены → облегчённая 2D-версия вместо сломанного блока */
class SceneBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError() {
    return { failed: true }
  }
  componentDidCatch(error: unknown) {
    useExperience.getState().enableLite(`ошибка 3D-сцены: ${String(error)}`)
  }
  render() {
    return this.state.failed ? null : this.props.children
  }
}

// advance() без метки времени берёт шаг из часов сцены (секунды) — как обычный цикл R3F.
// Но в режиме "never" R3F останавливает эти часы (stop() снимает и autoStart) —
// FrameDriver запускает их сам, иначе шаг всегда 0 и все анимации стоят
const renderFrame = advance as (
  timestamp?: number,
  runGlobalEffects?: boolean,
  state?: RootState,
) => void

/**
 * Сам ведёт кадры сцены (frameloop="never"): ограничивает частоту и не рисует,
 * когда сцену не видно — холст за пределами экрана, сцену накрыла секция
 * «О компании» или вкладка в фоне.
 */
function FrameDriver({ landing }: { landing: boolean }) {
  const get = useThree((s) => s.get)
  const el = useThree((s) => s.gl.domElement)
  useEffect(() => {
    let visible = true
    const io = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting
    })
    io.observe(el)
    let raf = 0
    let last = -Infinity
    let paused = true
    const tick = (now: number) => {
      raf = requestAnimationFrame(tick)
      if (!visible || (landing && !frame.renderOn)) {
        paused = true
        return
      }
      if (now - last < MIN_FRAME_MS) return
      last = now
      const state = get()
      const { clock } = state
      if (!clock.running) clock.start()
      // паузу «проглатываем»: после неё анимации продолжаются, а не прыгают вперёд
      else if (paused) clock.getDelta()
      paused = false
      renderFrame(undefined, true, state)
    }
    raf = requestAnimationFrame(tick)
    return () => {
      cancelAnimationFrame(raf)
      io.disconnect()
    }
  }, [get, el, landing])
  return null
}

/**
 * Следит за частотой кадров. Если сцена стабильно не успевает (< 40 к/с),
 * снижает качество: сначала сглаживание и плотность пикселей,
 * затем — облегчённая 2D-версия.
 */
function PerfWatch({ onSlow }: { onSlow: (fps: number) => void }) {
  const s = useRef({ warm: 0, frames: 0, time: 0, strikes: 0 })
  useFrame((_, dt) => {
    const st = s.current
    // паузы FrameDriver вычитает сам; секундный кадр — сбой (вкладка уснула и т.п.),
    // окно замера начинаем заново. Кадры 0,25–1 с — просто очень медленная сцена
    if (dt > 1) {
      st.frames = 0
      st.time = 0
      return
    }
    // первые секунды — компиляция шейдеров и загрузка, их не считаем
    st.warm += dt
    if (st.warm < 3) return
    st.frames++
    st.time += dt
    if (st.time < 2) return
    const fps = st.frames / st.time
    st.frames = 0
    st.time = 0
    if (fps >= 40) {
      st.strikes = 0
      return
    }
    if (++st.strikes < 2) return
    st.strikes = 0
    st.warm = 0
    onSlow(fps)
  })
  return null
}

/**
 * WebGL-сцена. Загружается только в браузере (next/dynamic, ssr: false),
 * поэтому весь текст страницы остаётся в серверном HTML для поисковиков.
 * Поддержку WebGL заранее проверяет оболочка (webgl-support.ts).
 */
export default function Experience(props: Props) {
  const [tier] = useState(detectTier)
  const [level, setLevel] = useState(0)
  const levelRef = useRef(0)
  const quality = useMemo(() => qualityFor(tier, level), [tier, level])
  // при размонтировании R3F сам «теряет» контекст (forceContextLoss) — это не сбой.
  // Флаг сбрасывается при каждом монтировании: StrictMode и <Activity> вызывают
  // очистку эффектов без настоящего удаления компонента
  const unmounting = useRef(false)
  useLayoutEffect(() => {
    unmounting.current = false
    return () => {
      unmounting.current = true
    }
  }, [])

  const onSlow = useCallback((fps: number) => {
    if (levelRef.current >= 1) {
      if (webglForced()) console.info(`[BDigital] 3D: ${fps.toFixed(0)} кадров/с (?webgl=force)`)
      else useExperience.getState().enableLite(`3D не успевает: ${fps.toFixed(0)} кадров/с`)
      return
    }
    levelRef.current = 1
    console.info(`[BDigital] 3D: ${fps.toFixed(0)} кадров/с, снижаем плотность пикселей`)
    setLevel(1)
  }, [])

  return (
    <SceneBoundary>
      <Canvas
        frameloop="never"
        dpr={quality.dpr}
        // flat — без тонмаппинга: фон сцены точно совпадает с фоном страницы.
        // Картинку собирает постобработка (свечение неона) — сглаживание делает
        // её буфер (quality.msaa), а не сам холст
        flat
        gl={{ antialias: false, alpha: false, powerPreference: "high-performance", stencil: false }}
        camera={{ fov: 35, near: 0.5, far: 400, position: [0, 30, 40] }}
        onCreated={({ gl }) => {
          // Потеря контекста = проблемы с GPU (сбой драйвера, нехватка памяти).
          // Не пересоздаём 3D: повторные попытки могут снова уронить графический
          // процесс браузера, а после нескольких падений он отключает видеокарту целиком
          gl.domElement.addEventListener("webglcontextlost", () => {
            if (!unmounting.current) useExperience.getState().enableLite("потерян WebGL-контекст")
          })
        }}
      >
        <FrameDriver landing={props.variant === "landing"} />
        <PerfWatch onSlow={onSlow} />
        <Suspense fallback={null}>
          {props.variant === "landing" ? (
            <LandingScene quality={quality} onReady={props.onReady} />
          ) : (
            <ProductScene index={props.index} quality={quality} onReady={props.onReady} />
          )}
        </Suspense>
      </Canvas>
    </SceneBoundary>
  )
}
