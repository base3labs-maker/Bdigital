import type { MetadataRoute } from "next"
import { PRODUCTS } from "@/lib/products"
import { absoluteUrl, SITE } from "@/lib/site"

export default function sitemap(): MetadataRoute.Sitemap {
  const lastModified = SITE.updatedAt
  return [
    { url: SITE.url, lastModified, changeFrequency: "weekly", priority: 1 },
    ...PRODUCTS.map((p) => ({
      url: absoluteUrl(`/products/${p.slug}`),
      lastModified,
      changeFrequency: "monthly" as const,
      priority: 0.8,
    })),
  ]
}
