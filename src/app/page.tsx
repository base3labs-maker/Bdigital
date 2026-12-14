import { Hero } from "@/components/hero/hero"
import { JsonLd } from "@/components/json-ld"
import { homeGraph } from "@/lib/seo"

/** Главная целиком состоит из хиро: продукты открываются в нём же, по клику на башню */
export default function HomePage() {
  return (
    <>
      <JsonLd data={homeGraph()} />
      <main id="main">
        <Hero />
      </main>
    </>
  )
}
