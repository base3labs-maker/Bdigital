import type { MetadataRoute } from "next"
import { SITE } from "@/lib/site"

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: SITE.title,
    short_name: SITE.name,
    description: SITE.description,
    lang: "ru",
    start_url: "/",
    display: "standalone",
    background_color: "#05070d",
    theme_color: "#05070d",
    icons: [
      { src: "/icon.svg", type: "image/svg+xml", sizes: "any" },
      { src: "/app-icon.png", type: "image/png", sizes: "512x512", purpose: "any" },
      { src: "/app-icon.png", type: "image/png", sizes: "512x512", purpose: "maskable" },
    ],
  }
}
