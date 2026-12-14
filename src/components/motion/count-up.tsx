"use client"

import { useGSAP } from "@gsap/react"
import gsap from "gsap"
import { ScrollTrigger } from "gsap/ScrollTrigger"
import { useRef } from "react"

gsap.registerPlugin(ScrollTrigger)

type Parsed = { prefix: string; num: number; decimals: number; comma: boolean; suffix: string }

/**
 * Разбирает «3,2×», «50+», «360°»: анимируем только то, что выглядит как счётчик.
 * Годы, «24/7», маленькие целые («от 3 нед.») остаются как есть — их отсчёт с нуля бессмыслен.
 */
function parse(value: string): Parsed | null {
  if (value.includes("/")) return null
  const m = value.match(/^(\D*?)(\d+(?:[.,]\d+)?)([\s\S]*)$/)
  if (!m) return null
  const raw = m[2]
  const comma = raw.includes(",")
  const num = Number(raw.replace(",", "."))
  const decimals = raw.split(/[.,]/)[1]?.length ?? 0
  if (!Number.isFinite(num) || (num >= 1900 && num <= 2100)) return null
  if (decimals === 0 && num < 10) return null
  return { prefix: m[1], num, decimals, comma, suffix: m[3] }
}

function format(p: Parsed, v: number) {
  let s = v.toFixed(p.decimals)
  if (p.comma) s = s.replace(".", ",")
  return `${p.prefix}${s}${p.suffix}`
}

/**
 * Число «набегает» от нуля, когда попадает в кадр. В HTML — финальное значение
 * (для поисковиков и без JS); меняется только содержимое текстового узла React.
 */
export function CountUp({ value, className }: { value: string; className?: string }) {
  const ref = useRef<HTMLSpanElement>(null)

  useGSAP(
    () => {
      const el = ref.current
      const node = el?.firstChild
      const p = parse(value)
      if (!el || !p || !node || node.nodeType !== Node.TEXT_NODE) return
      const mm = gsap.matchMedia()
      mm.add("(prefers-reduced-motion: no-preference)", () => {
        const state = { v: 0 }
        node.nodeValue = format(p, 0)
        gsap.to(state, {
          v: p.num,
          duration: 1.8,
          ease: "power3.out",
          scrollTrigger: { trigger: el, start: "top 92%", once: true },
          onUpdate: () => {
            node.nodeValue = format(p, state.v)
          },
        })
        return () => {
          node.nodeValue = value
        }
      })
      return () => mm.revert()
    },
    { scope: ref, dependencies: [value] },
  )

  return (
    <span ref={ref} className={className}>
      {value}
    </span>
  )
}
