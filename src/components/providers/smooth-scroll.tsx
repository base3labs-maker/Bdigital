"use client"

import gsap from "gsap"
import { ScrollTrigger } from "gsap/ScrollTrigger"
import Lenis from "lenis"
import { useEffect } from "react"
import { scrollToId, scrollToProduct, useExperience } from "@/lib/experience-store"
import { PRODUCTS } from "@/lib/products"

gsap.registerPlugin(ScrollTrigger)

/**
 * Плавный скролл (Lenis) в связке с GSAP ScrollTrigger + перехват якорных ссылок:
 * клики по «/#airun» и т.п. на главной ведут камеру к нужному продукту.
 *
 * В облегчённом режиме (нет видеокарты) Lenis выключен: родной скролл браузера
 * идёт в потоке композитора и не ждёт JS — без GPU это заметно плавнее.
 */
export function SmoothScroll({ children }: { children: React.ReactNode }) {
  useEffect(() => {
    let lenis: Lenis | null = null
    let offScroll: (() => void) | null = null
    const tick = (time: number) => lenis?.raf(time * 1000)

    const start = () => {
      if (lenis || useExperience.getState().lite) return
      lenis = new Lenis({
        autoRaf: false,
        lerp: 0.085,
        wheelMultiplier: 0.9,
        stopInertiaOnNavigate: true,
      })
      useExperience.getState().setLenis(lenis)
      gsap.ticker.add(tick)
      offScroll = lenis.on("scroll", ScrollTrigger.update)
    }
    const stop = () => {
      if (!lenis) return
      offScroll?.()
      offScroll = null
      gsap.ticker.remove(tick)
      lenis.destroy()
      lenis = null
      useExperience.getState().setLenis(null)
    }

    gsap.ticker.lagSmoothing(0)
    start()
    // облегчённый режим может включиться и позже — если 3D не успевает
    const unsubscribe = useExperience.subscribe((s) => {
      if (s.lite) stop()
    })

    const onClick = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey)
        return
      const link = (e.target as Element | null)?.closest?.("a[href]") as HTMLAnchorElement | null
      if (!link || link.target === "_blank") return
      const url = new URL(link.href, window.location.href)
      if (
        url.origin !== window.location.origin ||
        url.pathname !== window.location.pathname ||
        !url.hash
      )
        return
      const id = decodeURIComponent(url.hash.slice(1))
      const productIndex = id === "products" ? 0 : PRODUCTS.findIndex((p) => p.slug === id)
      if (!document.getElementById(id) && productIndex < 0) return
      e.preventDefault()
      if (productIndex >= 0) scrollToProduct(productIndex)
      else scrollToId(id)
      history.replaceState(null, "", url.hash)
    }
    document.addEventListener("click", onClick, { capture: true })

    return () => {
      document.removeEventListener("click", onClick, { capture: true })
      unsubscribe()
      stop()
    }
  }, [])

  return <>{children}</>
}
