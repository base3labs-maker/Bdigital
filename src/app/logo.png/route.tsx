import { ImageResponse } from "next/og"
import { BDIGITAL_LOGO_BOX, bdigitalLogoSvg, svgDataUri } from "@/lib/bdigital-logo"

/**
 * Квадратный PNG-логотип 512×512 для schema.org Organization.logo.
 * Google показывает его на белом фоне — поэтому оригинальные цвета на белом.
 */
export async function GET() {
  const width = 432
  const height = Math.round((width * BDIGITAL_LOGO_BOX.height) / BDIGITAL_LOGO_BOX.width)
  return new ImageResponse(
    <div
      style={{
        width: "100%",
        height: "100%",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        background: "#ffffff",
      }}
    >
      {/* eslint-disable-next-line @next/next/no-img-element -- Satori рисует SVG только через <img> */}
      <img src={svgDataUri(bdigitalLogoSvg())} width={width} height={height} alt="" />
    </div>,
    { width: 512, height: 512 },
  )
}
