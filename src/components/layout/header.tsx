"use client"

import { ArrowUpRight, Menu } from "lucide-react"
import Link from "next/link"
import { useEffect, useState } from "react"
import { Logo } from "@/components/brand/logo"
import { ProductName } from "@/components/brand/product-name"
import { Sheet, SheetClose, SheetContent, SheetTitle, SheetTrigger } from "@/components/ui/sheet"
import { useExperience } from "@/lib/experience-store"
import { PRODUCTS } from "@/lib/products"
import { NAV, SITE } from "@/lib/site"
import { cn } from "@/lib/utils"

export function Header() {
  const [scrolled, setScrolled] = useState(false)
  // продукт, на котором сейчас камера, — подсвечен в навигации
  const active = useExperience((s) => s.active)

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 24)
    onScroll()
    window.addEventListener("scroll", onScroll, { passive: true })
    return () => window.removeEventListener("scroll", onScroll)
  }, [])

  return (
    <header
      className={cn(
        "fixed inset-x-0 top-0 z-50 h-(--header-h) transition-[background-color,border-color,backdrop-filter] duration-500",
        scrolled
          ? "border-b border-line bg-background/70 backdrop-blur-xl backdrop-saturate-150 lite:bg-background/95"
          : "border-b border-transparent",
      )}
    >
      <span
        aria-hidden="true"
        className={cn(
          "scroll-progress pointer-events-none absolute inset-x-0 -bottom-px h-px bg-brand/50 transition-opacity duration-500",
          scrolled ? "opacity-100" : "opacity-0",
        )}
      />
      <div className="container-x flex h-full items-center justify-between gap-6">
        <Link href="/" aria-label="BDigital, на главную" className="shrink-0 rounded-lg">
          <Logo />
        </Link>

        <nav aria-label="Основная навигация" className="hidden items-center gap-1 lg:flex">
          {PRODUCTS.map((p, i) => {
            const on = active === i
            return (
              <Link
                key={p.slug}
                href={`/#${p.slug}`}
                aria-current={on ? "true" : undefined}
                className={cn(
                  "group flex items-center gap-2 rounded-full px-3 py-2 text-[0.84rem] font-medium transition-colors hover:bg-brand-soft hover:text-ink",
                  on ? "bg-brand-soft text-ink" : "text-body",
                )}
              >
                <span
                  className="size-1.5 rounded-full transition-transform duration-300 group-hover:scale-150"
                  style={{
                    background: p.color,
                    transform: on ? "scale(1.4)" : undefined,
                  }}
                />
                <ProductName className="text-[0.86em] [--pn-track:0.14em]">{p.name}</ProductName>
              </Link>
            )
          })}
          <span className="mx-2 h-4 w-px bg-line" />
          {NAV.slice(1).map((item) => (
            <Link
              key={item.href}
              href={item.href}
              className="rounded-full px-3 py-2 text-[0.84rem] font-medium text-body transition-colors hover:bg-brand-soft hover:text-ink"
            >
              {item.label}
            </Link>
          ))}
        </nav>

        <div className="flex items-center gap-2">
          <a
            href={SITE.links.telegramChat}
            target="_blank"
            rel="noopener"
            data-magnetic
            className="group btn btn-primary btn-sm max-sm:hidden"
          >
            Обсудить проект
            <span className="sr-only"> в Telegram</span>
            <ArrowUpRight className="size-4 transition-transform duration-300 group-hover:translate-x-0.5 group-hover:-translate-y-0.5" />
          </a>
          <MobileMenu />
        </div>
      </div>
    </header>
  )
}

function MobileMenu() {
  return (
    <Sheet>
      <SheetTrigger
        render={
          <button
            type="button"
            aria-label="Открыть меню"
            className="inline-flex size-10 items-center justify-center rounded-full border border-line-strong bg-panel text-ink shadow-card lg:hidden"
          />
        }
      >
        <Menu className="size-5" />
      </SheetTrigger>
      <SheetContent side="right" className="w-[88vw] max-w-sm border-line bg-panel p-0">
        <div className="flex h-full flex-col gap-8 overflow-y-auto px-6 pt-6 pb-8">
          <SheetTitle className="sr-only">Меню</SheetTitle>
          <SheetClose
            nativeButton={false}
            render={
              <Link href="/" aria-label="BDigital, на главную" className="w-fit rounded-lg" />
            }
          >
            <Logo />
          </SheetClose>
          <nav aria-label="Мобильная навигация" className="flex flex-col gap-1">
            <p className="mb-2 eyebrow">Продукты</p>
            {PRODUCTS.map((p) => (
              <SheetClose
                nativeButton={false}
                key={p.slug}
                render={
                  <Link
                    href={`/#${p.slug}`}
                    className="flex items-center justify-between gap-4 rounded-xl px-3 py-3 transition-colors hover:bg-surface"
                  />
                }
              >
                <span className="flex shrink-0 items-center gap-3">
                  <span className="size-2 rounded-full" style={{ background: p.color }} />
                  <ProductName className="text-base text-ink [--pn-track:0.16em]">{p.name}</ProductName>
                </span>
                <span className="text-right text-sm leading-snug text-balance text-muted-foreground">
                  {p.short}
                </span>
              </SheetClose>
            ))}
            <p className="mt-6 mb-2 eyebrow">Компания</p>
            {NAV.slice(1).map((item) => (
              <SheetClose
                nativeButton={false}
                key={item.href}
                render={
                  <Link
                    href={item.href}
                    className="rounded-xl px-3 py-3 text-lg text-ink transition-colors hover:bg-surface"
                  />
                }
              >
                {item.label}
              </SheetClose>
            ))}
          </nav>
          <div className="mt-auto flex flex-col gap-2 text-sm text-body">
            <a
              href={`tel:${SITE.phoneE164}`}
              className="font-accent text-lg font-semibold text-ink tabular"
            >
              {SITE.phone}
            </a>
            <a href={`mailto:${SITE.email}`}>{SITE.email}</a>
            <SheetClose
              nativeButton={false}
              render={<a href={SITE.links.telegramChat} target="_blank" rel="noopener" className="btn btn-primary mt-4" />}
            >
              Обсудить проект
              <span className="sr-only"> в Telegram</span>
            </SheetClose>
          </div>
        </div>
      </SheetContent>
    </Sheet>
  )
}
