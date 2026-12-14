import type Lenis from "lenis"
import { create } from "zustand"

type ExperienceStore = {
  /** Столп под курсором в hero (индекс продукта) */
  hovered: number | null
  setHovered: (index: number | null) => void
  /** Продукт, на котором сейчас «стоит» камера при скролле */
  active: number | null
  setActive: (index: number | null) => void
  lenis: Lenis | null
  setLenis: (lenis: Lenis | null) => void
  /**
   * Облегчённый режим: вместо WebGL сцену рисует Canvas 2D. Включается, если
   * WebGL недоступен или программный, если контекст потерян или 3D упало с ошибкой.
   * Обратно в рамках визита не выключается — не дёргаем проблемный GPU повторно.
   */
  lite: boolean
  enableLite: (reason: string) => void
}

export const useExperience = create<ExperienceStore>((set, get) => ({
  hovered: null,
  setHovered: (hovered) => set({ hovered }),
  active: null,
  setActive: (active) => set({ active }),
  lenis: null,
  setLenis: (lenis) => set({ lenis }),
  lite: false,
  enableLite: (reason) => {
    if (get().lite) return
    console.info(`[BDigital] Облегчённая версия сцены (Canvas 2D): ${reason}`)
    // CSS облегчённого режима: без размытия фона и подсветок за курсором (globals.css)
    document.documentElement.dataset.perf = "lite"
    set({ lite: true })
  },
}))

/**
 * Мутируемое состояние для покадровой логики (без ре-рендеров React).
 * anchors — позиции скролла: [hero, airun, arpa, koloko, jarat, outro].
 */
export const frame = {
  anchors: [] as number[],
  vh: 1,
  pointerX: 0,
  pointerY: 0,
  /** Курсор в пикселях окна — для наведения на башни */
  pointerPx: -1,
  pointerPy: -1,
  /** Курсор — мышь и он внутри окна */
  pointerFine: false,
  /** Курсор над сценой hero, а не над текстом, кнопками или подписями */
  pickScene: false,
  /** DOM-элемент панели продукта — позиционируется из 3D-сцены */
  panelEl: null as HTMLElement | null,
  /** Подписи над башнями (по индексу продукта) — позиционируются из сцены */
  labelEls: [null, null, null, null] as (HTMLElement | null)[],
  /** Габариты башен на экране из последнего кадра сцены (см. dom-sync.ts) */
  pillarBoxes: new Float32Array(20),
  /** Обёртка canvas — плавно гасится у секции «О компании» */
  canvasEl: null as HTMLElement | null,
  /** Рендерить ли сцену (выключаем, когда она полностью перекрыта) */
  renderOn: true,
  /**
   * Свободная область hero под сцену: [верх, низ, лево, право] — доли окна.
   * По ней камера hero вписывает башни (config.ts). Новый массив — только
   * когда что-то изменилось.
   */
  heroBand: null as readonly [top: number, bottom: number, left: number, right: number] | null,
}

/**
 * Сцена hero собрана (или сборку пропустили): показываем подписи над башнями
 * и подсказку. Атрибут на <html> читает CSS, событие — анимации подписей
 */
export const SCENE_READY = "bdigital:scene-ready"
export function markSceneReady() {
  const root = document.documentElement
  if (root.dataset.sceneReady !== undefined) return
  root.dataset.sceneReady = ""
  window.dispatchEvent(new Event(SCENE_READY))
}

export function scrollToProduct(index: number) {
  const { lenis } = useExperience.getState()
  const anchor = frame.anchors[index + 1]
  const ids = ["airun", "arpa", "koloko", "jarat"]
  const target = typeof anchor === "number" ? anchor : document.getElementById(ids[index] ?? "")
  if (target == null) return
  if (lenis) {
    lenis.scrollTo(target, { duration: 1.8 })
  } else if (typeof target === "number") {
    window.scrollTo({ top: target, behavior: "smooth" })
  } else {
    target.scrollIntoView({ behavior: "smooth" })
  }
}

export function scrollToId(id: string) {
  const el = document.getElementById(id)
  if (!el) return false
  const { lenis } = useExperience.getState()
  if (lenis) lenis.scrollTo(el, { duration: 1.6 })
  else el.scrollIntoView({ behavior: "smooth" })
  return true
}
