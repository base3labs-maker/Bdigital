import { ProductPage, productPageMetadata } from "@/components/product-page"

export const metadata = productPageMetadata("jarat")

export default function Page() {
  return <ProductPage slug="jarat" />
}
