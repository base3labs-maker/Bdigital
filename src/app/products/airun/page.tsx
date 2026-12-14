import { ProductPage, productPageMetadata } from "@/components/product-page"

export const metadata = productPageMetadata("airun")

export default function Page() {
  return <ProductPage slug="airun" />
}
