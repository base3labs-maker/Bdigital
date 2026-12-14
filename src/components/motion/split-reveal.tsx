"use client"

import { useGSAP } from "@gsap/react"
import gsap from "gsap"
import { ScrollTrigger } from "gsap/ScrollTrigger"
import { SplitText } from "gsap/SplitText"
import { type ElementType, type ReactNode, useRef } from "react"

gsap.registerPlugin(ScrollTrigger, SplitText)

/**
 * Заголовок, строки которого «выезжают» из-под маски при появлении на экране.
 * Текст целиком остаётся в серверном HTML; SplitText сохраняет доступное имя
 * (aria-label) и пересобирает строки при ресайзе и загрузке шрифтов.
 */
export function SplitReveal({
  as: Tag = "h2",
  children,
  className,
  id,
  start = "top 86%",
  delay = 0,
}: {
  as?: ElementType
  children: ReactNode
  className?: string
  id?: string
  start?: string
  delay?: number
}) {
  const ref = useRef<HTMLElement>(null)

  useGSAP(
    () => {
      const el = ref.current
      if (!el) return
      const mm = gsap.matchMedia()
      mm.add("(prefers-reduced-motion: no-preference)", () => {
        const split = SplitText.create(el, {
          type: "lines",
          mask: "lines",
          linesClass: "split-line",
          autoSplit: true,
          onSplit: (self) =>
            gsap.from(self.lines, {
              yPercent: 110,
              duration: 1.15,
              ease: "expo.out",
              stagger: 0.08,
              delay,
              scrollTrigger: { trigger: el, start, once: true },
            }),
        })
        return () => split.revert()
      })
      return () => mm.revert()
    },
    { scope: ref },
  )

  return (
    <Tag ref={ref} id={id} className={className}>
      {children}
    </Tag>
  )
}
