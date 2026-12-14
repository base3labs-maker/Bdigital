import type { CSSProperties, ReactNode } from "react"
import { PRODUCTS } from "@/lib/products"
import { typo } from "@/lib/typo"
import { cn } from "@/lib/utils"

/*
 * Название продукта всегда набрано одним шрифтом: тем же, каким оно выбито на плите башни
 * (класс .product-name в globals.css).
 */
export function ProductName({
  children,
  className,
  style,
}: {
  children: string
  className?: string
  style?: CSSProperties
}) {
  return (
    <span className={cn("product-name", className)} style={style}>
      {children}
    </span>
  )
}

/** В текстах название встречается и прописными (AIRUN), и с прописной буквы (Koloko); адреса вроде dev.airun.kg не трогаем */
const NAMES = new RegExp(
  `\\b(${PRODUCTS.flatMap((p) => [p.name, p.name[0] + p.name.slice(1).toLowerCase()]).join("|")})\\b`,
  "g",
)

/** Текст с типографикой (см. lib/typo.ts), в котором названия продуктов набраны их шрифтом */
export function withNames(source: string): ReactNode {
  const text = typo(source)
  const parts = text.split(NAMES)
  if (parts.length === 1) return text
  return parts.map((part, i) =>
    i % 2 ? (
      <span key={i} className="product-name product-name-inline">
        {part}
      </span>
    ) : (
      part
    ),
  )
}
