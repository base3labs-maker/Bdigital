"use client"

import dynamic from "next/dynamic"
import { useCallback, useLayoutEffect, useRef, useState } from "react"
import { cn } from "@/lib/utils"
import { frame, useExperience } from "@/lib/experience-store"
import { sceneState } from "./scene-state"
import { webglBlocker } from "./webgl-support"

const Experience = dynamic(() => import("./experience"), { ssr: false })
/** Canvas 2D-версия сцены — для браузеров без аппаратного WebGL */
const LiteScene = dynamic(() => import("./lite-scene"), { ssr: false })

/**
 * Жизненный цикл холста внутри страницы, которую Next.js (cacheComponents)
 * прячет через <Activity> вместо размонтирования. При скрытии эффекты сцены
 * останавливают рендер, а холст выгружается целиком (новый key) — не держит
 * память; при возвращении сцена создаётся заново и «зажигается» поверх заглушки.
 */
function useCanvasLifecycle(onHide?: () => void) {
  const [generation, setGeneration] = useState(0)
  const [ready, setReady] = useState(false)
  const hideRef = useRef(onHide)
  useLayoutEffect(() => {
    hideRef.current = onHide
  })
  useLayoutEffect(
    () => () => {
      hideRef.current?.()
      setReady(false)
      setGeneration((g) => g + 1)
    },
    [],
  )
  const onReady = useCallback(() => setReady(true), [])
  return { generation, ready, onReady }
}

/**
 * WebGL или облегчённая 2D-версия. Проверка — сразу после гидратации (до отрисовки):
 * без аппаратного WebGL тяжёлую 3D-сцену даже не начинаем.
 */
function useLiteMode() {
  const lite = useExperience((s) => s.lite)
  useLayoutEffect(() => {
    const blocker = webglBlocker()
    if (blocker) useExperience.getState().enableLite(blocker)
  }, [])
  return lite
}

/**
 * Фиксированный слой за контентом: сцена продуктов (WebGL или Canvas 2D).
 * В hero она скрыта и не рисуется, проявляется на подходе к первому продукту
 * (см. ScrollDirector). События не перехватывает.
 */
export function ExperienceShell() {
  const ref = useRef<HTMLDivElement>(null)
  const lite = useLiteMode()
  const { generation, ready, onReady } = useCanvasLifecycle(() => {
    frame.canvasEl = null
  })

  useLayoutEffect(() => {
    frame.canvasEl = ref.current
  }, [])

  return (
    <div ref={ref} aria-hidden="true" className="pointer-events-none fixed inset-0 z-0">
      <div
        className={cn(
          "absolute inset-0 transition-opacity duration-500 ease-out",
          ready ? "opacity-100" : "opacity-0",
        )}
      >
        {lite ? (
          <LiteScene key={generation} variant="landing" onReady={onReady} />
        ) : (
          <Experience key={generation} variant="landing" onReady={onReady} />
        )}
      </div>
    </div>
  )
}

/** Контейнерная версия сцены для страниц продуктов */
export function ProductExperience({ index }: { index: number }) {
  const lite = useLiteMode()
  const { generation, ready, onReady } = useCanvasLifecycle(() => {
    // общее состояние сцены не должно «протечь» на главную, пока холст выгружается
    sceneState.forcedFocus = null
    sceneState.heroActive = true
  })
  return (
    <div aria-hidden="true" className="pointer-events-none absolute inset-0">
      {/* края холста растворяются в странице — без видимого прямоугольника.
          2D-версия гасит края сама: маска поверх живого холста без видеокарты
          стоила бы лишнего полноэкранного прохода в каждом кадре */}
      <div
        className={cn(
          "absolute inset-0 transition-opacity duration-1000",
          !lite && "[mask-image:radial-gradient(ellipse_50%_50%_at_50%_50%,black_62%,transparent)]",
          ready ? "opacity-100" : "opacity-0",
        )}
      >
        {lite ? (
          <LiteScene key={generation} variant="product" index={index} onReady={onReady} />
        ) : (
          <Experience key={generation} variant="product" index={index} onReady={onReady} />
        )}
      </div>
    </div>
  )
}
