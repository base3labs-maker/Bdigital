export const SITE = {
  name: "BDigital",
  legalName: "ОсОО «Бидиджитал»",
  url: (process.env.NEXT_PUBLIC_SITE_URL ?? "https://bdigital.kg").replace(/\/$/, ""),
  locale: "ru_RU",
  title: "BDigital: передовые IT и финтех-решения в Кыргызстане",
  description:
    "BDigital строит передовые решения в IT и финтехе: ИИ-ядро AIRUN, программные роботы ARPA, цифровые двойники Koloko и стек разработки Jarat. Бишкек, Кыргызстан.",
  tagline: "Помогаем выйти на новый уровень развития с помощью инновационных решений",
  foundingYear: 2025,
  /** Дата последнего обновления контента — для sitemap. */
  updatedAt: "2026-12-07",
  phone: "+996 222 777 996",
  phoneE164: "+996222777996",
  email: "info@bdigital.kg",
  address: {
    street: "ул. Тыныстанова, 199",
    city: "Бишкек",
    country: "Кыргызстан",
    countryCode: "KG",
  },
  links: {
    telegramChat: "https://t.me/+996222777996",
    whatsapp: "https://wa.me/996222777996",
    telegram: "https://t.me/BDIGITALKG",
    facebook: "https://www.facebook.com/profile.php?id=61581082456734",
    linkedin: "https://www.linkedin.com/in/bdigitalkg/",
  },
  keywords: [
    "BDigital",
    "Бидиджитал",
    "IT-компания Бишкек",
    "финтех Кыргызстан",
    "искусственный интеллект",
    "ИИ на кыргызском языке",
    "RPA роботизация",
    "цифровые двойники",
    "3D-туры 360",
    "разработка ПО",
    "АБС",
    "антифрод",
    "скоринг",
    "AIRUN",
    "ARPA",
    "Koloko",
    "Jarat",
  ],
} as const

/** Навигация страниц продуктов. Контакты стоят в подвале той же страницы */
export const NAV = [
  { href: "/", label: "Продукты" },
  { href: "#contact", label: "Контакты" },
] as const

export const absoluteUrl = (path = "/") => `${SITE.url}${path.startsWith("/") ? path : `/${path}`}`
