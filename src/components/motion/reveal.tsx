"use client"

import { useGSAP } from "@gsap/react"
import gsap from "gsap"
import { ScrollTrigger } from "gsap/ScrollTrigger"
import { type CSSProperties, type ElementType, type ReactNode, useRef } from "react"

gsap.registerPlugin(ScrollTrigger)

const MOTION_OK = "(prefers-reduced-motion: no-preference)"

/**
 * Плавное появление дочерних элементов с атрибутом data-reveal при входе в экран.
 * Контент всегда присутствует в HTML — анимация только визуальная.
 */
export function Reveal({
  children,
  className,
  style,
  as: Tag = "div",
  stagger = 0.07,
  y = 28,
  start = "top 82%",
}: {
  children: ReactNode
  className?: string
  style?: CSSProperties
  as?: ElementType
  stagger?: number
  y?: number
  start?: string
}) {
  const ref = useRef<HTMLElement>(null)
  useGSAP(
    () => {
      const el = ref.current
      if (!el) return
      const mm = gsap.matchMedia()
      mm.add(MOTION_OK, () => {
        const items = el.querySelectorAll("[data-reveal]")
        gsap.from(items.length ? items : el, {
          y,
          autoAlpha: 0,
          duration: 1,
          ease: "power3.out",
          stagger,
          scrollTrigger: { trigger: el, start, once: true },
        })
      })
      return () => mm.revert()
    },
    { scope: ref },
  )
  return (
    <Tag ref={ref} className={className} style={style}>
      {children}
    </Tag>
  )
}

/** Вертикальный параллакс: элемент движется медленнее/быстрее скролла */
export function Parallax({
  children,
  speed = 0.25,
  className,
}: {
  children: ReactNode
  speed?: number
  className?: string
}) {
  const ref = useRef<HTMLDivElement>(null)
  useGSAP(
    () => {
      const el = ref.current
      if (!el) return
      const mm = gsap.matchMedia()
      mm.add(MOTION_OK, () => {
        gsap.fromTo(
          el,
          { yPercent: speed * 100 },
          {
            yPercent: -speed * 100,
            ease: "none",
            scrollTrigger: { trigger: el, start: "top bottom", end: "bottom top", scrub: true },
          },
        )
      })
      return () => mm.revert()
    },
    { scope: ref },
  )
  return (
    <div ref={ref} className={className} aria-hidden="true">
      {children}
    </div>
  )
}
