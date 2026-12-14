import { ImageResponse } from "next/og"
import { bdigitalIconSvg, svgDataUri } from "@/lib/bdigital-logo"

export const size = { width: 180, height: 180 }
export const contentType = "image/png"

/** Иконка для iOS: квадрат без скругления — маску накладывает сама система */
export default function AppleIcon() {
  return new ImageResponse(
    <img src={svgDataUri(bdigitalIconSvg(180))} width={180} height={180} alt="" />,
    size,
  )
}
