import { ProductPage, productPageMetadata } from "@/components/product-page"

export const metadata = productPageMetadata("koloko")

export default function Page() {
  return <ProductPage slug="koloko" />
}
