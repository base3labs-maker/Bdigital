import { OG_SIZE, productOgAlt, productOgImage } from "@/lib/og"

export const alt = productOgAlt("airun")
export const size = OG_SIZE
export const contentType = "image/png"

export default function Image() {
  return productOgImage("airun")
}
