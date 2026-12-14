import Link from "next/link"
import { ProductName } from "@/components/brand/product-name"
import { PRODUCTS } from "@/lib/products"

export default function NotFound() {
  return (
    <main
      id="main"
      className="container-x flex min-h-[80svh] flex-col items-center justify-center pt-(--header-h) text-center"
    >
      <p className="eyebrow">Ошибка 404</p>
      <h1 className="mt-5 text-[clamp(2.2rem,5vw,4rem)] font-semibold tracking-[-0.04em]">
        Страница не найдена
      </h1>
      <p className="mt-4 max-w-md text-body">
        Возможно, она переехала. Начните с главной или выберите продукт.
      </p>
      <div className="mt-8 flex flex-wrap justify-center gap-2">
        <Link href="/" className="btn btn-primary btn-sm">
          На главную
        </Link>
        {PRODUCTS.map((p) => (
          <Link
            key={p.slug}
            href={`/products/${p.slug}`}
            prefetch
            className="rounded-full border border-line bg-panel px-5 py-2.5 text-sm font-medium shadow-card transition hover:border-line-strong hover:shadow-card-hover"
            style={{ color: p.ink }}
          >
            <ProductName className="text-[0.9em] [--pn-track:0.14em]">{p.name}</ProductName>
          </Link>
        ))}
      </div>
    </main>
  )
}
