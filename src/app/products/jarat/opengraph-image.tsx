import { OG_SIZE, productOgAlt, productOgImage } from "@/lib/og"

export const alt = productOgAlt("jarat")
export const size = OG_SIZE
export const contentType = "image/png"

export default function Image() {
  return productOgImage("jarat")
}
