import { Bot, Layers, type LucideIcon, Rotate3d } from "lucide-react"
import { AIRUN_LOGO_BOX, AIRUN_LOGO_PATHS } from "@/lib/airun-logo"
import type { Product, ProductSlug } from "@/lib/products"
import { cn } from "@/lib/utils"

/** Фирменный знак AIRUN. Цвет — currentColor */
export function AirunLogo({ className, title }: { className?: string; title?: string }) {
  const b = AIRUN_LOGO_BOX
  return (
    <svg
      viewBox={`${b.x} ${b.y} ${b.width} ${b.height}`}
      fill="currentColor"
      className={className}
      role={title ? "img" : undefined}
      aria-hidden={title ? undefined : true}
    >
      {title && <title>{title}</title>}
      <g transform="translate(0 1024) scale(0.1 -0.1)">
        {AIRUN_LOGO_PATHS.map((d, i) => (
          <path key={i} d={d} />
        ))}
      </g>
    </svg>
  )
}

/** У остальных продуктов пока нет логотипов — смысловые пиктограммы */
const GLYPHS: Record<Exclude<ProductSlug, "airun">, LucideIcon> = {
  arpa: Bot,
  koloko: Rotate3d,
  jarat: Layers,
}

const SIZES = {
  xs: "size-6 rounded-[7px]",
  sm: "size-8 rounded-[10px]",
  md: "size-11 rounded-[13px]",
  lg: "size-14 rounded-2xl",
} as const

/** «Иконка приложения» продукта: плоская фирменная заливка + знак, без свечения */
export function ProductMark({
  product: p,
  size = "md",
  className,
}: {
  product: Product
  size?: keyof typeof SIZES
  className?: string
}) {
  const Glyph = p.slug === "airun" ? null : GLYPHS[p.slug]
  return (
    <span
      aria-hidden="true"
      className={cn(
        "relative inline-flex shrink-0 items-center justify-center overflow-hidden",
        SIZES[size],
        className,
      )}
      style={{
        background: p.solid,
        color: p.onSolid,
        boxShadow: "inset 0 0 0 1px rgb(255 255 255 / 0.14), 0 1px 2px rgb(0 0 0 / 0.4)",
      }}
    >
      {Glyph ? (
        <Glyph className="size-[52%]" strokeWidth={2} />
      ) : (
        <AirunLogo className="size-[60%]" />
      )}
    </span>
  )
}
