import { ImageResponse } from "next/og"
import { HomeOgImage, OG_SIZE, ogFonts } from "@/lib/og"

export const alt = "BDigital: передовые IT и финтех-решения AIRUN, ARPA, Koloko и Jarat"
export const size = OG_SIZE
export const contentType = "image/png"

export default async function Image() {
  return new ImageResponse(<HomeOgImage />, { ...OG_SIZE, fonts: ogFonts })
}
