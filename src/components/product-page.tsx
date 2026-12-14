import { ArrowRight, ArrowUpRight, Plus } from "lucide-react"
import type { Metadata } from "next"
import Link from "next/link"
import { notFound } from "next/navigation"
import type { CSSProperties } from "react"
import { AirunLogo, ProductMark } from "@/components/brand/product-mark"
import { ProductName } from "@/components/brand/product-name"
import { ProductExperience } from "@/components/experience/experience-shell"
import { FEATURE_ICONS } from "@/components/icons"
import { JsonLd } from "@/components/json-ld"
import { CountUp } from "@/components/motion/count-up"
import { Reveal } from "@/components/motion/reveal"
import { SplitReveal } from "@/components/motion/split-reveal"
import { getProduct, PRODUCTS, type ProductSlug } from "@/lib/products"
import { productGraph, productMetadata } from "@/lib/seo"
import { SITE } from "@/lib/site"
import { cn } from "@/lib/utils"

/** Метаданные страницы продукта (title, description, canonical, OG) */
export function productPageMetadata(slug: ProductSlug): Metadata {
  const p = getProduct(slug)
  return p ? productMetadata(p) : {}
}

/**
 * Страница продукта. У каждого продукта свой статический маршрут (/products/airun …):
 * без params страница целиком пререндерится в HTML и целиком входит в App Shell —
 * прямой заход и клиентский переход мгновенны, неизвестный slug отдаёт честный 404.
 */
export function ProductPage({ slug }: { slug: ProductSlug }) {
  const p = getProduct(slug)
  if (!p) notFound()
  const index = PRODUCTS.indexOf(p)
  const others = PRODUCTS.filter((o) => o.slug !== p.slug)
  const style = { "--accent-color": p.color } as CSSProperties

  return (
    <main id="main" className="relative" style={style}>
      <JsonLd data={productGraph(p)} />

      <section aria-labelledby="product-title" className="relative overflow-hidden pt-(--header-h)">
        <div className="relative container-x grid min-h-[calc(100svh-var(--header-h))] items-center gap-6 py-10 lg:grid-cols-[1fr_1.05fr]">
          <div className="relative z-10 max-w-2xl">
            <nav aria-label="Хлебные крошки">
              <ol className="flex flex-wrap items-center gap-2 eyebrow">
                <li>
                  <Link href="/" className="transition hover:text-ink">
                    Главная
                  </Link>
                </li>
                <li aria-hidden="true">/</li>
                <li aria-current="page" style={{ color: p.ink }}>
                  <ProductName>{p.name}</ProductName>
                </li>
              </ol>
            </nav>
            <div className="mt-10 flex animate-rise items-center gap-3.5">
              <ProductMark product={p} size="lg" />
              <p className="text-[0.9rem] leading-snug text-muted-foreground">
                <span className="block font-semibold text-ink">{p.category}</span>
                Продукт {p.index} из 04 · BDigital
              </p>
            </div>
            <h1 id="product-title" className="mt-7 animate-rise [animation-delay:80ms]">
              <span
                className="flex items-center gap-[0.42em] text-[clamp(2.7rem,5.8vw,5rem)] leading-[1.02]"
                style={{ color: p.ink }}
              >
                <ProductName className="[--pn-track:0.13em]">{p.name}</ProductName>
                {p.slug === "airun" && (
                  <AirunLogo className="h-[0.62em] w-auto shrink-0" />
                )}
              </span>
              <span className="sr-only">: </span>
              <span className="mt-5 block text-[clamp(1.6rem,3vw,2.5rem)] leading-[1.1] font-semibold tracking-[-0.03em] text-ink">
                {p.headline}
              </span>
            </h1>
            <p className="mt-5 animate-rise text-[1.05rem] font-medium text-muted-foreground [animation-delay:160ms]">
              {p.tagline}
            </p>
            <p className="mt-6 max-w-xl animate-rise text-lg leading-relaxed text-body [animation-delay:220ms]">
              {p.description.join(" ")}
            </p>
            <div className="mt-9 flex animate-rise flex-wrap gap-3 [animation-delay:300ms]">
              <a
                href={SITE.links.telegramChat}
                target="_blank"
                rel="noopener"
                data-magnetic
                className="group inline-flex h-12 items-center gap-2 rounded-full px-6 text-[0.95rem] font-semibold shadow-card transition-[filter,box-shadow] hover:shadow-card-hover hover:brightness-110"
                style={{ background: p.solid, color: p.onSolid }}
              >
                {p.cta}
                <span className="sr-only"> в Telegram</span>
                <ArrowRight className="size-4 transition-transform duration-300 group-hover:translate-x-0.5" />
              </a>
              {p.external && (
                <a
                  href={p.external.href}
                  target="_blank"
                  rel="noopener"
                  className="group inline-flex h-12 items-center gap-2 rounded-full border border-line bg-panel px-6 text-[0.95rem] font-medium text-ink shadow-card transition hover:border-line-strong hover:shadow-card-hover"
                >
                  {p.external.label}
                  <ArrowUpRight className="size-4 transition-transform duration-300 group-hover:translate-x-0.5 group-hover:-translate-y-0.5" />
                </a>
              )}
            </div>
          </div>
          <div className="relative -mx-6 h-[48svh] min-h-[340px] sm:mx-0 lg:h-[78svh]">
            <ProductExperience index={index} />
          </div>
        </div>
      </section>

      <section aria-label="Ключевые цифры" className="border-y border-line bg-surface">
        <Reveal as="dl" className="container-x grid gap-8 py-14 sm:grid-cols-3">
          {p.stats.map((s) => (
            <div key={s.label} data-reveal className="flex flex-col-reverse justify-end gap-3">
              <dt className="max-w-[30ch] text-[0.95rem] leading-snug text-muted-foreground">
                {s.label}
              </dt>
              <dd
                className="font-accent text-[clamp(2.2rem,4.2vw,3.3rem)] leading-none font-semibold tracking-[-0.03em] tabular"
                style={{ color: p.ink }}
              >
                <CountUp value={s.value} />
              </dd>
            </div>
          ))}
        </Reveal>
      </section>

      <section aria-labelledby="features-title" className="container-x py-24 sm:py-32">
        <p className="eyebrow">Возможности</p>
        <SplitReveal
          id="features-title"
          className="mt-4 max-w-3xl text-[clamp(2rem,4vw,3.2rem)] leading-[1.05] font-semibold tracking-[-0.04em]"
        >
          Что умеет <ProductName className="product-name-inline">{p.name}</ProductName>
        </SplitReveal>
        <Reveal
          as="ul"
          className={cn(
            "mt-12 grid gap-4 sm:grid-cols-2",
            p.features.length % 3 === 0 ? "lg:grid-cols-3" : "lg:grid-cols-4",
          )}
        >
          {p.features.map((f) => {
            const Icon = FEATURE_ICONS[f.icon]
            return (
              <li
                key={f.title}
                data-reveal
                className="group rounded-3xl border border-line bg-panel p-6 shadow-card transition-[border-color,box-shadow] duration-300 hover:border-line-strong hover:shadow-card-hover"
              >
                <span
                  className="inline-flex size-12 items-center justify-center rounded-2xl transition-transform duration-500 group-hover:scale-110 group-hover:-rotate-6"
                  style={{ background: `${p.color}2e`, color: p.ink }}
                >
                  <Icon className="size-5" aria-hidden="true" />
                </span>
                <h3 className="mt-6 text-[1.15rem] font-semibold tracking-[-0.01em] text-ink">
                  {f.title}
                </h3>
                <p className="mt-2 leading-relaxed text-body">{f.text}</p>
              </li>
            )
          })}
        </Reveal>
      </section>

      <section aria-labelledby="process-title" className="border-t border-line">
        <div className="container-x py-24 sm:py-32">
          <p className="eyebrow">Процесс</p>
          <SplitReveal
            id="process-title"
            className="mt-4 text-[clamp(2rem,4vw,3.2rem)] leading-[1.05] font-semibold tracking-[-0.04em]"
          >
            Как мы работаем
          </SplitReveal>
          <Reveal
            as="ol"
            className="mt-12 grid gap-6 md:grid-cols-2 lg:grid-flow-col lg:grid-cols-none"
          >
            {p.process.map((step, i) => (
              <li key={step.title} data-reveal className="group relative pt-7">
                <span aria-hidden="true" className="absolute inset-x-0 top-0 h-px bg-line" />
                <span
                  aria-hidden="true"
                  className="absolute inset-x-0 top-0 h-px origin-left scale-x-0 transition-transform duration-700 group-hover:scale-x-100"
                  style={{ background: p.color }}
                />
                <span
                  className="inline-flex size-8 items-center justify-center rounded-full font-accent text-[0.8rem] font-semibold tabular"
                  style={{ background: `${p.color}2e`, color: p.ink }}
                >
                  {i + 1}
                </span>
                <h3 className="mt-4 text-[1.15rem] font-semibold tracking-[-0.01em] text-ink">
                  {step.title}
                </h3>
                <p className="mt-2 text-[0.95rem] leading-relaxed text-body">{step.text}</p>
              </li>
            ))}
          </Reveal>
        </div>
      </section>

      <section aria-labelledby="tags-title" className="border-t border-line">
        <div className="container-x grid gap-10 py-20 lg:grid-cols-[1fr_2fr]">
          <h2
            id="tags-title"
            className="text-[clamp(1.7rem,2.8vw,2.4rem)] font-semibold tracking-[-0.03em]"
          >
            {p.tagsTitle}
          </h2>
          <Reveal as="ul" className="flex flex-wrap gap-2" stagger={0.03} y={12}>
            {p.tags.map((tag) => (
              <li
                key={tag}
                data-reveal
                className="rounded-full border border-line bg-panel px-4 py-2 text-[0.95rem] text-body transition-colors duration-300 hover:border-[color:var(--accent-color)] hover:text-ink"
              >
                {tag}
              </li>
            ))}
          </Reveal>
        </div>
      </section>

      <section aria-labelledby="faq-title" className="border-t border-line">
        <div className="container-x grid gap-10 py-24 sm:py-32 lg:grid-cols-[1fr_2fr]">
          <div>
            <p className="eyebrow">FAQ</p>
            <h2
              id="faq-title"
              className="mt-4 text-[clamp(2rem,4vw,3.2rem)] leading-[1.05] font-semibold tracking-[-0.04em]"
            >
              Частые вопросы
            </h2>
          </div>
          <div className="divide-y divide-line border-y border-line">
            {p.faq.map((item) => (
              <details key={item.q} className="group py-2">
                <summary className="flex items-center justify-between gap-6 py-4 text-left text-[1.1rem] font-medium tracking-[-0.01em] text-ink transition-colors hover:text-body">
                  {item.q}
                  <span className="inline-flex size-8 shrink-0 items-center justify-center rounded-full border border-line bg-panel text-ink transition-colors duration-300 group-open:border-transparent group-open:bg-brand group-open:text-white">
                    <Plus className="size-4 transition-transform duration-300 group-open:rotate-45" />
                  </span>
                </summary>
                <p className="max-w-2xl pb-5 leading-relaxed text-body">{item.a}</p>
              </details>
            ))}
          </div>
        </div>
      </section>

      <section aria-labelledby="cta-title" className="container-x pb-24">
        <div className="relative overflow-hidden rounded-[32px] border border-line bg-surface p-8 sm:p-14">
          {/* тонкая полоса цвета продукта вместо цветного свечения */}
          <span
            aria-hidden="true"
            className="absolute inset-x-0 top-0 h-0.5"
            style={{ background: p.color }}
          />
          <h2
            id="cta-title"
            className="relative max-w-2xl text-[clamp(2rem,4vw,3.2rem)] leading-[1.05] font-semibold tracking-[-0.04em]"
          >
            Обсудим <ProductName className="product-name-inline">{p.name}</ProductName> для вашей компании
          </h2>
          <p className="relative mt-4 max-w-xl text-lg text-body">
            Покажем демо, оценим сроки и стоимость. Ответим в течение рабочего дня.
          </p>
          <div className="relative mt-8 flex flex-wrap gap-3">
            <a
              href={SITE.links.telegramChat}
              target="_blank"
              rel="noopener"
              data-magnetic
              className="group btn btn-primary"
            >
              Написать в Telegram
              <ArrowRight className="size-4 transition-transform duration-300 group-hover:translate-x-0.5" />
            </a>
            <a
              href={`tel:${SITE.phoneE164}`}
              className="btn btn-secondary font-accent font-semibold tabular"
            >
              {SITE.phone}
            </a>
          </div>
        </div>
      </section>

      <section aria-labelledby="others-title" className="border-t border-line">
        <div className="container-x py-24">
          <h2
            id="others-title"
            className="text-[clamp(1.7rem,2.8vw,2.4rem)] font-semibold tracking-[-0.03em]"
          >
            Другие продукты BDigital
          </h2>
          <ul className="mt-10 grid gap-4 md:grid-cols-3">
            {others.map((o) => (
              <li key={o.slug}>
                <Link
                  href={`/products/${o.slug}`}
                  prefetch
                  data-tilt
                  className="group flex h-full flex-col rounded-3xl border border-line bg-panel p-6 shadow-card transition-[border-color,box-shadow] duration-300 hover:border-line-strong hover:shadow-card-hover"
                >
                  <span className="flex items-center gap-3">
                    <ProductMark product={o} size="sm" />
                    <span className="text-[0.85rem] text-muted-foreground">{o.category}</span>
                  </span>
                  <ProductName className="mt-6 text-[1.4rem] [--pn-track:0.15em]" style={{ color: o.ink }}>
                    {o.name}
                  </ProductName>
                  <span className="mt-2 text-body">{o.headline}</span>
                  <span className="mt-6 inline-flex items-center gap-1.5 text-sm font-medium text-body transition group-hover:text-ink">
                    Подробнее{" "}
                    <ArrowRight className="size-4 transition-transform group-hover:translate-x-1" />
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </div>
      </section>
    </main>
  )
}
