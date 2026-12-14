import { readFile } from "node:fs/promises"
import { join } from "node:path"
import { ImageResponse } from "next/og"
import { AIRUN_LOGO_BOX, AIRUN_LOGO_PATHS } from "./airun-logo"
import { BDIGITAL_LOGO_BOX, bdigitalLogoSvg, svgDataUri } from "./bdigital-logo"
import { getProduct, PRODUCTS, type Product, type ProductSlug } from "./products"

const dir = join(process.cwd(), "src/assets/og")
const load = (file: string) => readFile(join(dir, file))

// Шрифты не зависят от запроса — читаем один раз на уровне модуля
const [boldLatin, boldCyr, mediumLatin, mediumCyr] = await Promise.all([
  load("inter-latin-700-normal.woff"),
  load("inter-cyrillic-700-normal.woff"),
  load("inter-latin-500-normal.woff"),
  load("inter-cyrillic-500-normal.woff"),
])

export const OG_SIZE = { width: 1200, height: 630 }

// Satori берёт из каждого семейства только один файл, а недостающие глифы ищет
// по остальным шрифтам без учёта веса. Поэтому у каждого подмножества (латиница,
// кириллица) и начертания — своё имя, а в fontFamily перечисляются оба подмножества
export const ogFonts = [
  { name: "InterBold", data: boldLatin, weight: 700 as const, style: "normal" as const },
  { name: "InterBoldCyr", data: boldCyr, weight: 700 as const, style: "normal" as const },
  { name: "Inter", data: mediumLatin, weight: 500 as const, style: "normal" as const },
  { name: "InterCyr", data: mediumCyr, weight: 500 as const, style: "normal" as const },
]

const BOLD = { fontFamily: "InterBold, InterBoldCyr", fontWeight: 700 } as const

/** Знак AIRUN как data-URI для <img> в Satori */
function airunLogoSrc(color: string) {
  const b = AIRUN_LOGO_BOX
  const paths = AIRUN_LOGO_PATHS.map((d) => `<path d="${d}"/>`).join("")
  return svgDataUri(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${b.x} ${b.y} ${b.width} ${b.height}"><g transform="translate(0 1024) scale(0.1 -0.1)" fill="${color}">${paths}</g></svg>`,
  )
}

// OG-картинки тёмные, как сайт: буквы логотипа белые, «it» и рамка красные
const brandLogoSrc = svgDataUri(bdigitalLogoSvg("#ffffff"))

function BrandLogo({ height }: { height: number }) {
  const width = Math.round((height * BDIGITAL_LOGO_BOX.width) / BDIGITAL_LOGO_BOX.height)
  // eslint-disable-next-line @next/next/no-img-element -- Satori рисует SVG только через <img>
  return <img src={brandLogoSrc} width={width} height={height} alt="" />
}

/** Столп из блоков данных для OG-картинки: тонкие рамки и плоские заливки, без свечения */
function Pillar({
  color,
  blocks,
  size,
  dim = false,
}: {
  color: string
  blocks: number
  size: number
  dim?: boolean
}) {
  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column-reverse",
        gap: size * 0.18,
        opacity: dim ? 0.35 : 1,
      }}
    >
      {Array.from({ length: blocks }, (_, i) => (
        <div key={i} style={{ display: "flex", gap: size * 0.18 }}>
          {[0, 1].map((c) => (
            <div
              key={c}
              style={{
                width: size,
                height: size,
                border: `1.5px solid ${color}`,
                background: i % 5 === (c ? 2 : 4) ? color : `${color}33`,
                borderRadius: 3,
              }}
            />
          ))}
        </div>
      ))}
    </div>
  )
}

const frame = {
  width: "100%",
  height: "100%",
  display: "flex",
  background: "#05070d",
  color: "#eef2fa",
  fontFamily: "Inter, InterCyr",
  fontWeight: 500,
  position: "relative" as const,
  overflow: "hidden",
}

const MUTED = "#8792ab"

/** Тонкая полоса сверху: цвета четырёх продуктов или одного */
function TopBar({ colors }: { colors: string[] }) {
  return (
    <div style={{ position: "absolute", top: 0, left: 0, right: 0, height: 6, display: "flex" }}>
      {colors.map((c) => (
        <div key={c} style={{ flex: 1, background: c }} />
      ))}
    </div>
  )
}

/** Линия «пола» под столпами */
const floor = {
  display: "flex",
  alignItems: "flex-end",
  paddingBottom: 6,
  borderBottom: "1.5px solid rgba(148,170,220,0.24)",
} as const

export function HomeOgImage() {
  return (
    <div style={frame}>
      <TopBar colors={PRODUCTS.map((p) => p.color)} />
      <div
        style={{
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          padding: 64,
          width: 700,
        }}
      >
        <div style={{ display: "flex" }}>
          <BrandLogo height={58} />
        </div>
        <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
          <div style={{ ...BOLD, fontSize: 66, lineHeight: 1.02, letterSpacing: -2.6 }}>
            Передовые решения в IT и финтехе
          </div>
          <div style={{ fontSize: 26, color: MUTED }}>
            ИИ · роботизация · цифровые двойники · финтех
          </div>
        </div>
        <div style={{ display: "flex", gap: 12 }}>
          {PRODUCTS.map((p) => (
            <div
              key={p.slug}
              style={{
                display: "flex",
                alignItems: "center",
                gap: 10,
                padding: "10px 18px",
                borderRadius: 999,
                border: `1.5px solid ${p.color}`,
                ...BOLD,
                fontSize: 19,
                color: p.ink,
              }}
            >
              {p.name}
            </div>
          ))}
        </div>
      </div>
      <div style={{ display: "flex", alignItems: "flex-end", paddingBottom: 64, paddingLeft: 10 }}>
        <div style={{ ...floor, gap: 34, paddingLeft: 18, paddingRight: 18 }}>
          <Pillar color={PRODUCTS[0].color} blocks={11} size={20} />
          <Pillar color={PRODUCTS[1].color} blocks={14} size={20} />
          <Pillar color={PRODUCTS[2].color} blocks={16} size={20} />
          <Pillar color={PRODUCTS[3].color} blocks={13} size={20} />
        </div>
      </div>
    </div>
  )
}

export function ProductOgImage({ product: p }: { product: Product }) {
  return (
    <div style={frame}>
      <TopBar colors={[p.color]} />
      <div
        style={{
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          padding: 64,
          width: 780,
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 28 }}>
          <BrandLogo height={48} />
          <div style={{ fontSize: 22, color: MUTED }}>{`${p.index} / 04 · ${p.category}`}</div>
        </div>
        <div style={{ display: "flex", flexDirection: "column", gap: 18 }}>
          <div
            style={{
              ...BOLD,
              fontSize: 112,
              color: p.ink,
              letterSpacing: -5,
              lineHeight: 1,
            }}
          >
            {p.name}
          </div>
          <div style={{ ...BOLD, fontSize: 42, lineHeight: 1.12, letterSpacing: -1.4 }}>
            {p.headline}
          </div>
        </div>
        <div style={{ fontSize: 26, color: MUTED }}>{p.tagline}</div>
      </div>
      {p.slug === "airun" ? (
        <div style={{ display: "flex", alignItems: "center", paddingLeft: 10 }}>
          {/* eslint-disable-next-line @next/next/no-img-element -- Satori рисует только <img> */}
          <img src={airunLogoSrc(p.ink)} width={330} height={348} alt="" />
        </div>
      ) : (
        <div style={{ display: "flex", alignItems: "flex-end", paddingBottom: 64 }}>
          <div style={{ ...floor, gap: 30, paddingLeft: 18, paddingRight: 18 }}>
            <Pillar color={p.color} blocks={17} size={24} />
            <Pillar color={p.color} blocks={10} size={14} dim />
          </div>
        </div>
      )}
    </div>
  )
}

/** OG-картинка страницы продукта (1200×630) */
export function productOgImage(slug: ProductSlug) {
  const product = getProduct(slug)!
  return new ImageResponse(<ProductOgImage product={product} />, { ...OG_SIZE, fonts: ogFonts })
}

export function productOgAlt(slug: ProductSlug) {
  const p = getProduct(slug)!
  return `${p.name}: ${p.headline}`
}
