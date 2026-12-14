import type { Metadata } from "next"
import type {
  BreadcrumbList,
  FAQPage,
  Graph,
  ItemList,
  Organization,
  Service,
  WebPage,
  WebSite,
} from "schema-dts"
import { PRODUCTS, type Product } from "./products"
import { absoluteUrl, SITE } from "./site"

const ORG_ID = absoluteUrl("/#organization")
const WEBSITE_ID = absoluteUrl("/#website")

export function organizationNode(): Organization {
  return {
    "@type": "Organization",
    "@id": ORG_ID,
    name: SITE.name,
    legalName: SITE.legalName,
    alternateName: ["Бидиджитал", "Bdigital.KG"],
    url: SITE.url,
    logo: { "@type": "ImageObject", url: absoluteUrl("/logo.png"), width: "512", height: "512" },
    description: SITE.description,
    slogan: SITE.tagline,
    email: SITE.email,
    telephone: SITE.phoneE164,
    foundingDate: String(SITE.foundingYear),
    address: {
      "@type": "PostalAddress",
      streetAddress: SITE.address.street,
      addressLocality: SITE.address.city,
      addressCountry: SITE.address.countryCode,
    },
    areaServed: { "@type": "Country", name: "Кыргызстан" },
    contactPoint: {
      "@type": "ContactPoint",
      contactType: "sales",
      telephone: SITE.phoneE164,
      email: SITE.email,
      availableLanguage: ["ru", "ky", "en"],
      areaServed: "KG",
    },
    sameAs: [SITE.links.telegram, SITE.links.facebook, SITE.links.linkedin],
    knowsAbout: [
      "Искусственный интеллект",
      "Обработка кыргызского языка",
      "Роботизация бизнес-процессов (RPA)",
      "Цифровые двойники",
      "Финтех",
      "Автоматизированные банковские системы",
      "Разработка программного обеспечения",
    ],
    brand: PRODUCTS.map((p) => ({ "@type": "Brand", name: p.name })),
  }
}

export function websiteNode(): WebSite {
  return {
    "@type": "WebSite",
    "@id": WEBSITE_ID,
    url: SITE.url,
    name: SITE.name,
    description: SITE.description,
    inLanguage: "ru-RU",
    publisher: { "@id": ORG_ID },
  }
}

export function siteGraph(): Graph {
  return { "@context": "https://schema.org", "@graph": [organizationNode(), websiteNode()] }
}

function productNode(p: Product): Service {
  return {
    "@type": "Service",
    "@id": absoluteUrl(`/products/${p.slug}#service`),
    name: p.name,
    alternateName: p.name.charAt(0) + p.name.slice(1).toLowerCase(),
    serviceType: p.category,
    description: p.description.join(" "),
    url: absoluteUrl(`/products/${p.slug}`),
    provider: { "@id": ORG_ID },
    brand: { "@type": "Brand", name: p.name },
    areaServed: { "@type": "Country", name: "Кыргызстан" },
    ...(p.external ? { sameAs: p.external.href } : {}),
  }
}

export function homeGraph(): Graph {
  const list: ItemList = {
    "@type": "ItemList",
    name: "Продукты BDigital",
    itemListElement: PRODUCTS.map((p, i) => ({
      "@type": "ListItem",
      position: i + 1,
      item: productNode(p),
    })),
  }
  const page: WebPage = {
    "@type": "WebPage",
    "@id": absoluteUrl("/#webpage"),
    url: SITE.url,
    name: SITE.title,
    description: SITE.description,
    inLanguage: "ru-RU",
    isPartOf: { "@id": WEBSITE_ID },
    about: { "@id": ORG_ID },
  }
  return { "@context": "https://schema.org", "@graph": [page, list] }
}

export function productGraph(p: Product): Graph {
  const url = absoluteUrl(`/products/${p.slug}`)
  const breadcrumbs: BreadcrumbList = {
    "@type": "BreadcrumbList",
    itemListElement: [
      { "@type": "ListItem", position: 1, name: "Главная", item: SITE.url },
      { "@type": "ListItem", position: 2, name: p.name, item: url },
    ],
  }
  const faq: FAQPage = {
    "@type": "FAQPage",
    "@id": `${url}#faq`,
    mainEntity: p.faq.map((f) => ({
      "@type": "Question",
      name: f.q,
      acceptedAnswer: { "@type": "Answer", text: f.a },
    })),
  }
  const page: WebPage = {
    "@type": "WebPage",
    "@id": `${url}#webpage`,
    url,
    name: p.seo.title,
    description: p.seo.description,
    inLanguage: "ru-RU",
    isPartOf: { "@id": WEBSITE_ID },
    mainEntity: { "@id": `${url}#service` },
    breadcrumb: breadcrumbs,
  }
  return { "@context": "https://schema.org", "@graph": [page, productNode(p), faq] }
}

/** Полный набор метаданных для страницы продукта. */
export function productMetadata(p: Product): Metadata {
  const url = `/products/${p.slug}`
  return {
    title: p.seo.title,
    description: p.seo.description,
    keywords: [...p.seo.keywords, "BDigital"],
    alternates: { canonical: url },
    openGraph: {
      type: "website",
      locale: SITE.locale,
      siteName: SITE.name,
      url,
      title: p.seo.title,
      description: p.seo.description,
    },
    twitter: { card: "summary_large_image", title: p.seo.title, description: p.seo.description },
  }
}
