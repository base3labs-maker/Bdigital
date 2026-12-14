import { ProductPage, productPageMetadata } from "@/components/product-page"

export const metadata = productPageMetadata("arpa")

export default function Page() {
  return <ProductPage slug="arpa" />
}
