"use client"

import gsap from "gsap"
import { useEffect } from "react"

/**
 * Эффекты курсора одним делегированным обработчиком на весь сайт:
 * - [data-magnetic] — кнопка слегка тянется к курсору;
 * - [data-tilt]     — карточка наклоняется в 3D вслед за курсором.
 * Только для мыши/тачпада и без «уменьшить движение».
 */
export function PointerFx() {
  useEffect(() => {
    if (!window.matchMedia("(hover: hover) and (pointer: fine)").matches) return
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return
    let raf = 0
    let last: PointerEvent | null = null
    let magnet: HTMLElement | null = null
    let tilt: HTMLElement | null = null

    const releaseMagnet = (el: HTMLElement | null) => {
      if (el) gsap.to(el, { x: 0, y: 0, duration: 0.7, ease: "elastic.out(1, 0.45)" })
    }
    const releaseTilt = (el: HTMLElement | null) => {
      if (el) gsap.to(el, { rotateX: 0, rotateY: 0, duration: 0.6, ease: "power3.out" })
    }

    const apply = () => {
      raf = 0
      const e = last
      if (!e) return
      const target = e.target instanceof Element ? e.target : null

      const m = target?.closest<HTMLElement>("[data-magnetic]") ?? null
      if (m !== magnet) {
        releaseMagnet(magnet)
        magnet = m
      }
      if (m) {
        const r = m.getBoundingClientRect()
        gsap.to(m, {
          x: (e.clientX - (r.left + r.width / 2)) * 0.25,
          y: (e.clientY - (r.top + r.height / 2)) * 0.35,
          duration: 0.45,
          ease: "power3.out",
          overwrite: "auto",
        })
      }

      const t = target?.closest<HTMLElement>("[data-tilt]") ?? null
      if (t !== tilt) {
        releaseTilt(tilt)
        tilt = t
      }
      if (t) {
        const r = t.getBoundingClientRect()
        const px = (e.clientX - r.left) / r.width - 0.5
        const py = (e.clientY - r.top) / r.height - 0.5
        gsap.to(t, {
          rotateY: px * 7,
          rotateX: -py * 7,
          transformPerspective: 1000,
          duration: 0.5,
          ease: "power3.out",
          overwrite: "auto",
        })
      }
    }

    const onMove = (e: PointerEvent) => {
      last = e
      if (!raf) raf = requestAnimationFrame(apply)
    }
    const onLeave = () => {
      releaseMagnet(magnet)
      releaseTilt(tilt)
      magnet = null
      tilt = null
    }

    document.addEventListener("pointermove", onMove, { passive: true })
    document.documentElement.addEventListener("pointerleave", onLeave)
    return () => {
      cancelAnimationFrame(raf)
      document.removeEventListener("pointermove", onMove)
      document.documentElement.removeEventListener("pointerleave", onLeave)
    }
  }, [])

  return null
}
