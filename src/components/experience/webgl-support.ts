let cached: string | null | undefined

/** ?webgl=force — 3D при любой скорости: не переключаемся на 2D-версию сами */
export const webglForced = () =>
  new URLSearchParams(window.location.search).get("webgl") === "force"

/**
 * Можно ли запускать WebGL-сцену. Возвращает null, если можно, иначе — причину.
 *
 * Просим контекст «без существенной потери производительности»: программный
 * WebGL (SwiftShader, llvmpipe — нет драйвера, браузер отключил видеокарту)
 * тянул бы сцену рывками и тормозил всю страницу — там лучше 2D-версия.
 *
 * Для проверки вручную: ?webgl=off — всегда облегчённая версия,
 * ?webgl=force — 3D даже на программном WebGL.
 */
export function webglBlocker(): string | null {
  if (cached !== undefined) return cached
  const mode = new URLSearchParams(window.location.search).get("webgl")
  if (mode === "off") return (cached = "включена параметром ?webgl=off")
  try {
    const canvas = document.createElement("canvas")
    const opts: WebGLContextAttributes =
      mode === "force" ? {} : { failIfMajorPerformanceCaveat: true }
    const gl: WebGLRenderingContext | WebGL2RenderingContext | null =
      canvas.getContext("webgl2", opts) ?? canvas.getContext("webgl", opts)
    // пробный контекст сразу освобождаем — их число на страницу ограничено
    gl?.getExtension("WEBGL_lose_context")?.loseContext()
    cached = gl ? null : "WebGL недоступен или работает без видеокарты"
  } catch {
    cached = "WebGL недоступен"
  }
  return cached
}
