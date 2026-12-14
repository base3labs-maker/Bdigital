import "lenis/dist/lenis.css"
import { Footer } from "@/components/layout/footer"
import { Header } from "@/components/layout/header"
import { PointerFx } from "@/components/motion/pointer-fx"
import { SmoothScroll } from "@/components/providers/smooth-scroll"

/**
 * Страницы продуктов остались от прежней версии сайта: у них своя шапка, подвал и плавный
 * скролл. На главной ничего этого нет, она состоит из одного хиро.
 */
export default function ProductsLayout({ children }: LayoutProps<"/products">) {
  return (
    <SmoothScroll>
      <PointerFx />
      <Header />
      {children}
      <Footer />
    </SmoothScroll>
  )
}
