import { ArrowUpRight } from "lucide-react"
import Link from "next/link"
import { Logo } from "@/components/brand/logo"
import { ProductName } from "@/components/brand/product-name"
import { PRODUCTS } from "@/lib/products"
import { SITE } from "@/lib/site"

async function CopyrightYear() {
  "use cache"
  return <>{new Date().getFullYear()}</>
}

export function Footer() {
  const socials = [
    { label: "Telegram", href: SITE.links.telegram },
    { label: "Facebook", href: SITE.links.facebook },
    { label: "LinkedIn", href: SITE.links.linkedin },
  ]
  return (
    <footer className="relative z-10 border-t border-line bg-surface">
      <div className="container-x grid gap-12 py-16 md:grid-cols-[1.4fr_1fr_1fr_1.2fr]">
        <div className="flex flex-col gap-5">
          <Link href="/" aria-label="BDigital, на главную" className="w-fit">
            <Logo className="h-10" />
          </Link>
          <p className="max-w-xs text-sm leading-relaxed text-body">{SITE.tagline}</p>
          <div className="flex flex-wrap gap-2">
            {socials.map((s) => (
              <a
                key={s.label}
                href={s.href}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 rounded-full border border-line bg-panel px-3 py-1.5 text-xs text-body shadow-card transition hover:border-line-strong hover:text-ink"
              >
                {s.label}
                <ArrowUpRight className="size-3" />
              </a>
            ))}
          </div>
        </div>

        <nav aria-label="Продукты">
          <p className="mb-4 eyebrow">Продукты</p>
          <ul className="flex flex-col gap-2.5 text-sm">
            {PRODUCTS.map((p) => (
              <li key={p.slug}>
                <Link
                  href={`/products/${p.slug}`}
                  prefetch
                  className="group inline-flex items-center gap-2 text-body transition hover:text-ink"
                >
                  <span className="size-1.5 rounded-full" style={{ background: p.color }} />
                  <ProductName className="text-[0.86em] text-ink [--pn-track:0.14em]">{p.name}</ProductName>
                  <span className="text-muted-foreground">{p.short}</span>
                </Link>
              </li>
            ))}
          </ul>
        </nav>

        <nav aria-label="Компания">
          <p className="mb-4 eyebrow">Компания</p>
          <ul className="flex flex-col gap-2.5 text-sm text-body">
            <li>
              <Link href="/" className="transition hover:text-ink">
                Продукты
              </Link>
            </li>
            <li>
              <a href={SITE.links.telegramChat} target="_blank" rel="noopener" className="transition hover:text-ink">
                Написать в Telegram
              </a>
            </li>
          </ul>
        </nav>

        <address id="contact" className="flex scroll-mt-28 flex-col gap-2.5 text-sm text-body not-italic">
          <p className="mb-2 eyebrow">Контакты</p>
          <a
            href={`tel:${SITE.phoneE164}`}
            className="font-accent text-base font-semibold text-ink tabular transition hover:text-body"
          >
            {SITE.phone}
          </a>
          <a href={`mailto:${SITE.email}`} className="transition hover:text-ink">
            {SITE.email}
          </a>
          <span>
            {SITE.address.street}, {SITE.address.city}, {SITE.address.country}
          </span>
        </address>
      </div>
      <div className="border-t border-line">
        <div className="container-x flex flex-col gap-2 py-6 text-xs text-muted-foreground sm:flex-row sm:items-center sm:justify-between">
          <p>
            © <CopyrightYear /> {SITE.legalName} (BDigital). Все права защищены.
          </p>
          <p className="font-accent font-semibold tracking-[0.1em] uppercase">
            IT · Fintech · Bishkek
          </p>
        </div>
      </div>
    </footer>
  )
}
