import { BDIGITAL_BLUE, BDIGITAL_LOGO_PATHS as P, BDIGITAL_RED } from "@/lib/bdigital-logo"
import { cn } from "@/lib/utils"

/**
 * Логотип BDigital.
 * tone="inverse" (по умолчанию) — для тёмного фона сайта: синие буквы берут
 * цвет текста (белый), потому что фирменный синий #0046AB на почти чёрном фоне
 * не читается (контраст 2,4:1); красные «it» и рамка остаются фирменными.
 * tone="color" — оригинальные цвета, для светлого фона.
 * При наведении на ссылку «плей»-рамка вокруг «it» раскрывается (.bd-logo-frame в globals.css).
 */
export function Logo({
  className,
  tone = "inverse",
}: {
  className?: string
  tone?: "inverse" | "color"
}) {
  return (
    <svg
      viewBox="0 0 107 38"
      preserveAspectRatio="xMinYMid meet"
      aria-hidden="true"
      focusable="false"
      className={cn(
        "block h-9 w-auto shrink-0 overflow-visible",
        tone === "inverse" && "text-white",
        className,
      )}
    >
      <g fill={tone === "color" ? BDIGITAL_BLUE : "currentColor"}>
        {P.word.map((d) => (
          <path key={d} d={d} />
        ))}
      </g>
      <g fill={BDIGITAL_RED}>
        {P.it.map((d) => (
          <path key={d} d={d} />
        ))}
        <g className="bd-logo-frame">
          {P.frame.map((d) => (
            <path key={d} d={d} />
          ))}
        </g>
      </g>
    </svg>
  )
}
