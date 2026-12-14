import type { NextConfig } from "next"

const securityHeaders = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "X-Frame-Options", value: "SAMEORIGIN" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
]

const nextConfig: NextConfig = {
  cacheComponents: true,
  partialPrefetching: true,
  poweredByHeader: false,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
  images: {
    formats: ["image/avif", "image/webp"],
  },
  async headers() {
    return [{ source: "/:path*", headers: securityHeaders }]
  },
  // Старые адреса bdigital.kg → новые, чтобы не потерять позиции в поиске.
  // Продуктовые URL (/products/airun и т.д.) сохранены один в один.
  async redirects() {
    return [
      { source: "/about", destination: "/#about", permanent: true },
      { source: "/contacts", destination: "/#contact", permanent: true },
      { source: "/products", destination: "/#products", permanent: true },
      { source: "/fintech-solutions", destination: "/products/jarat", permanent: true },
      { source: "/cases", destination: "/#products", permanent: false },
      { source: "/cases/:path*", destination: "/#products", permanent: false },
      { source: "/en", destination: "/", permanent: false },
      { source: "/en/:path*", destination: "/", permanent: false },
    ]
  },
}

export default nextConfig
