import { ImageResponse } from "next/og"
import { bdigitalIconSvg, svgDataUri } from "@/lib/bdigital-logo"

/**
 * Иконка приложения 512×512 для manifest. Фон на весь квадрат, «B» внутри
 * безопасной зоны maskable-иконок (круг 80%), поэтому годится и для Android-масок.
 */
export async function GET() {
  return new ImageResponse(
    // eslint-disable-next-line @next/next/no-img-element -- Satori рисует SVG только через <img>
    <img src={svgDataUri(bdigitalIconSvg(512))} width={512} height={512} alt="" />,
    { width: 512, height: 512 },
  )
}
