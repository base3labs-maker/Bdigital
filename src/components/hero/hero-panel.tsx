import { Accordion } from "@animate-ui/react/primitives/base-ui/accordion"
import { Tabs } from "@animate-ui/react/primitives/base-ui/tabs"
import {
  ArrowLeft,
  ArrowUpRight,
  Globe,
  Mail,
  MessageCircle,
  MessageCircleQuestion,
  Phone,
  Route,
  Send,
  Server,
  Zap,
} from "lucide-react"
import { useEffect, useState, type CSSProperties, type MouseEvent } from "react"
import { ProductName, withNames } from "@/components/brand/product-name"
import { FEATURE_ICONS } from "@/components/icons"
import { PRODUCTS } from "@/lib/products"
import { SITE } from "@/lib/site"
import { typo } from "@/lib/typo"
import { cn } from "@/lib/utils"
import { TIERS } from "./hero-gl"
import { closeProduct, selectProduct } from "./selection"

/*
 * Карточка продукта: стеклянная стела, которая стоит на полу сцены рядом с башней.
 * Карточки всех четырёх продуктов лежат в разметке сразу (текст есть в HTML страницы),
 * видна одна. Невидимые выключены через inert: в них не попадает ни фокус, ни экранный диктор.
 *
 * Идея. Раньше текст о продукте просто лежал поверх неба. Теперь это предмет из того же мира,
 * что и башня: плита тёмного стекла той же высоты, с тем же светом.
 *   - Нижний край стелы стоит на линии пола, там же, где цоколь башни, и отражается в полу.
 *   - Край, обращённый к башне, горит цветом продукта: это световой канал, как на башне.
 *     От него свет расходится по стеклу. Других источников цвета у стекла нет.
 *   - В верхнем углу за стеклом видны огни стойки, как за дверцами башни.
 *   - По верхней кромке четыре отрезка в цветах продуктов, как в линии под логотипом:
 *     горит отрезок открытого продукта, по остальным переходят к соседним башням.
 *
 * Внутри нет россыпи рамок: разделы и строки разделяют тонкие линии, а выбранное «включается»
 * светом. Вкладки это четыре отрезка одной световой линии: горит отрезок открытого раздела,
 * свет переезжает к выбранному на пружине. Башня отвечает на то, что читают:
 *   «О продукте»    на цифру или плашку под курсором башня откликается короткой вспышкой;
 *   «Возможности»   у каждой возможности свои модули башни: навели на ячейку, они загорелись;
 *   «Как работаем»  башня включена до высоты выбранного этапа, на последнем горит целиком.
 *
 * Вкладки и список вопросов собраны на Base UI с анимацией Animate UI: содержимое вкладок
 * сменяется через короткое размытие, ответ на вопрос раскрывается по высоте. Всё это умеет
 * и клавиатура.
 *
 * Название продукта везде набрано шрифтом надписи на башне (ProductName, withNames).
 * Тексты проходят через типографику (lib/typo.ts): предлоги не висят в конце строк,
 * слова с дефисом не рвутся.
 *
 * Файл без "use client": карточку подключает только hero-stage.tsx, он уже клиентский.
 *
 * Стекло не размывает сцену за собой средствами CSS: размытие под холстом, который
 * перерисовывается каждый кадр, обходится видеокарте дороже самой сцены. Стекло просто
 * полупрозрачное и тёмное, а башни на этой половине убирает сам шейдер (hero-gl.ts).
 */

/** Что читают в карточке: по этому башня решает, что зажечь */
export type StageCue = {
  /** модули башни, которые нужно выделить: от и до включительно, 0 внизу */
  modules: [number, number] | null
  /** сколько модулей снизу включено (этапы работы); null: башня горит целиком */
  lit: number | null
}
export const NO_CUE: StageCue = { modules: null, lit: null }

/** Модули башни для пункта i из n: первый пункт наверху, как в списке */
function modulesFor(i: number, n: number): [number, number] {
  const top = TIERS.count - Math.round((TIERS.count * i) / n) - 1
  const bottom = TIERS.count - Math.round((TIERS.count * (i + 1)) / n)
  return [bottom, top]
}
/** Сколько модулей башни включено на этапе i из n */
const litFor = (i: number, n: number) => Math.round((TIERS.count * (i + 1)) / n)

const TABS = [
  { key: "about", label: "О продукте", icon: Server },
  { key: "features", label: "Возможности", icon: Zap },
  { key: "process", label: "Как работаем", icon: Route },
  { key: "faq", label: "Вопросы", icon: MessageCircleQuestion },
] as const
type TabKey = (typeof TABS)[number]["key"]

const CONTACTS = [
  { label: "WhatsApp", href: SITE.links.whatsapp, external: true, icon: MessageCircle },
  { label: SITE.phone, href: `tel:${SITE.phoneE164}`, external: false, icon: Phone },
  { label: SITE.email, href: `mailto:${SITE.email}`, external: false, icon: Mail },
]

const step = (i: number) => ({ "--i": i }) as CSSProperties
const ring = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--pc-ring)"

/*
 * Огни стойки за стеклом. Рисунок как за дверцами башни: ряды коротких штрихов, между
 * модулями зазоры. У каждого продукта рисунок свой, но постоянный: он считается из номера
 * продукта, поэтому на сервере и в браузере получается одинаковым.
 */
const LED = { cols: 36, rows: 17, dx: 12, dy: 8, bay: 9, tier: 6 }
type Led = { x: number; y: number; w: number; o: number; hot: boolean; blink: number }
function ledsFor(seed: number): Led[] {
  let state = Math.imul(seed, 0x9e3779b1) >>> 0
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = state
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  const leds: Led[] = []
  for (let row = 0; row < LED.rows; row++) {
    for (let col = 0; col < LED.cols; col++) {
      const [on, size, level, kind] = [next(), next(), next(), next()]
      if (col % LED.bay === LED.bay - 1 || row % LED.tier === LED.tier - 1 || on < 0.36) continue
      leds.push({
        x: col * LED.dx,
        y: row * LED.dy,
        w: 3 + Math.floor(size * 3) * 3,
        o: [0.22, 0.34, 0.55, 0.9][Math.floor(level * 4)],
        hot: kind > 0.93,
        blink: kind < 0.1 ? 1 + Math.floor(kind * 50) : 0,
      })
    }
  }
  return leds
}
const LEDS = PRODUCTS.map((_, i) => ledsFor(i + 1))

function Leds({ index }: { index: number }) {
  return (
    <svg
      aria-hidden="true"
      className="hp-leds"
      viewBox={`0 0 ${LED.cols * LED.dx} ${LED.rows * LED.dy}`}
      preserveAspectRatio="xMaxYMin meet"
    >
      {LEDS[index].map((led) => (
        <rect
          key={`${led.x}-${led.y}`}
          x={led.x}
          y={led.y}
          width={led.w}
          height={2}
          rx={0.5}
          data-hot={led.hot || undefined}
          data-blink={led.blink || undefined}
          style={{ "--o": led.o, "--b": led.blink } as CSSProperties}
        />
      ))}
    </svg>
  )
}

export function ProductPanel({
  index,
  active,
  side,
  onCue,
  onPulse,
}: {
  index: number
  active: boolean
  /** на какой половине экрана стоит карточка: башня стоит на другой */
  side: "left" | "right"
  /** сообщает сцене, что сейчас читают */
  onCue: (cue: StageCue) => void
  /** курсор на цифре или плашке: башня отвечает вспышкой */
  onPulse: () => void
}) {
  const p = PRODUCTS[index]
  const [tab, setTab] = useState<TabKey>("about")
  const [feature, setFeature] = useState(0)
  const [stage, setStage] = useState(0)
  const [answer, setAnswer] = useState<number[]>([0])

  // карточку открывают заново: начинаем с первой вкладки. Состояние меняется в момент открытия,
  // пока карточка ещё прозрачна, а не при закрытии: иначе текст дёрнулся бы на глазах.
  const [wasActive, setWasActive] = useState(active)
  if (wasActive !== active) {
    setWasActive(active)
    if (active) {
      setTab("about")
      setFeature(0)
      setStage(0)
      setAnswer([0])
    }
  }

  // сцена: какие модули зажечь и до какой высоты включить башню
  useEffect(() => {
    if (!active) return
    if (tab === "features") onCue({ modules: modulesFor(feature, p.features.length), lit: null })
    else if (tab === "process") onCue({ modules: null, lit: litFor(stage, p.process.length) })
    else onCue(NO_CUE)
  }, [active, tab, feature, stage, p, onCue])

  const go = (target: number) => (e: MouseEvent) => {
    e.preventDefault()
    selectProduct(target)
  }
  const pulse = (e: { pointerType: string }) => e.pointerType === "mouse" && onPulse()
  const [lead, ...rest] = p.description

  return (
    <article
      id={`product-${p.slug}`}
      aria-labelledby={`product-${p.slug}-title`}
      inert={!active}
      data-hero-panel
      data-active={active || undefined}
      data-side={side}
      className={cn(
        "hero-panel absolute inset-y-0 max-lg:inset-x-0",
        side === "right" ? "right-0 left-[43%]" : "right-[43%] left-0",
      )}
      style={
        {
          "--pc": p.solid,
          "--pc-on": p.onSolid,
          "--pc-led": p.led,
          "--pc-neon": p.neon,
        } as CSSProperties
      }
    >
      <div className="hp-card">
        {/* стекло: фон, рамка со светом от башни, огни стойки в углу */}
        <div aria-hidden="true" className="hp-glass">
          <Leds index={index} />
        </div>
        {/* световой канал на краю, обращённом к башне */}
        <span aria-hidden="true" className="hp-edge" />

        {/* верхняя кромка: назад и четыре продукта, как отрезки линии под логотипом */}
        <div className="hp-bar">
          <button type="button" onClick={closeProduct} className={cn("hp-back", ring)}>
            <span className="hp-back-tile">
              <ArrowLeft aria-hidden="true" />
            </span>
            Все продукты
          </button>
          <nav aria-label="Продукты" className="hp-switches">
            {PRODUCTS.map((other, i) => (
              <a
                key={other.slug}
                href={`#${other.slug}`}
                onClick={go(i)}
                aria-current={i === index ? "true" : undefined}
                className={cn("hp-switch", ring)}
                style={{ "--c": other.led } as CSSProperties}
              >
                <ProductName>{other.name}</ProductName>
              </a>
            ))}
          </nav>
        </div>

        <header className="hp-head">
          <p data-rise style={step(0)} className="hp-kind">
            <span aria-hidden="true" className="hp-kind-led" />
            {typo(p.category)}
          </p>
          <h2
            id={`product-${p.slug}-title`}
            tabIndex={-1}
            data-rise
            style={step(1)}
            className="product-name hp-name"
          >
            {p.name}
          </h2>
          <p data-rise style={step(2)} className="hp-headline">
            {typo(p.headline)}
          </p>
        </header>

        <Tabs.Root value={tab} onValueChange={(value) => setTab(value as TabKey)} className="hp-body">
          <div data-rise style={step(3)} className="shrink-0">
            <Tabs.List activateOnFocus aria-label={`Разделы о ${p.name}`} className="hp-tabs">
              {TABS.map((t) => (
                <Tabs.Tab key={t.key} value={t.key} className={cn("hp-tab", ring)}>
                  <t.icon aria-hidden="true" />
                  {t.label}
                </Tabs.Tab>
              ))}
            </Tabs.List>
          </div>

          <div data-rise style={step(4)} className="hp-panes">
            {/* ---- О продукте ---- */}
            <Tabs.Panel value="about" keepMounted className="hp-pane hp-about">
              <div>
                <p className="hp-lead">{withNames(lead)}</p>
                {rest.map((text) => (
                  <p key={text} className="hp-text">
                    {withNames(text)}
                  </p>
                ))}
              </div>
              <dl className="hp-stats">
                {p.stats.map((s) => (
                  <div key={s.label} className="hp-stat" onPointerEnter={pulse}>
                    <dt>{withNames(s.label)}</dt>
                    <dd className="font-accent tabular">{typo(s.value)}</dd>
                  </div>
                ))}
              </dl>
              <section aria-labelledby={`product-${p.slug}-tags`} className="hp-tags">
                <h3 id={`product-${p.slug}-tags`}>{p.tagsTitle}</h3>
                {/* плашки стоят в два ряда; та, что не поместилась и ушла бы в третий, не показывается */}
                <ul className="hp-chips">
                  {p.tags.map((tag) => (
                    <li key={tag} className="hp-chip" onPointerEnter={pulse}>
                      {typo(tag)}
                    </li>
                  ))}
                </ul>
              </section>
            </Tabs.Panel>

            {/* ---- Возможности: стёкла одной дверцы; у каждого свои модули на башне ---- */}
            <Tabs.Panel value="features" keepMounted className="hp-pane">
              <ul className="hp-grid" data-count={p.features.length}>
                {p.features.map((f, i) => {
                  const Icon = FEATURE_ICONS[f.icon]
                  return (
                    <li key={f.title}>
                      <button
                        type="button"
                        aria-pressed={feature === i}
                        onClick={() => setFeature(i)}
                        onPointerEnter={(e) => e.pointerType === "mouse" && setFeature(i)}
                        onFocus={() => setFeature(i)}
                        className={cn("hp-cell", ring)}
                      >
                        <span className="hp-tile" aria-hidden="true">
                          <Icon />
                        </span>
                        <span className="hp-cell-title">{typo(f.title)}</span>
                        <span className="hp-cell-text">{withNames(f.text)}</span>
                        <Icon className="hp-cell-mark" aria-hidden="true" strokeWidth={1} />
                      </button>
                    </li>
                  )
                })}
              </ul>
            </Tabs.Panel>

            {/* ---- Как работаем: этапы по порядку, башня включается вместе с ними ---- */}
            <Tabs.Panel value="process" keepMounted className="hp-pane">
              <ol className="hp-steps">
                {p.process.map((item, i) => (
                  <li key={item.title} data-done={i < stage || undefined}>
                    <button
                      type="button"
                      aria-current={stage === i ? "step" : undefined}
                      data-done={i < stage || undefined}
                      onClick={() => setStage(i)}
                      onPointerEnter={(e) => e.pointerType === "mouse" && setStage(i)}
                      onFocus={() => setStage(i)}
                      className={cn("hp-step", ring)}
                    >
                      <span className="hp-step-no font-accent tabular" aria-hidden="true">
                        {i + 1}
                      </span>
                      <span className="hp-step-title">{typo(item.title)}</span>
                      <span className="hp-step-text">{withNames(item.text)}</span>
                    </button>
                  </li>
                ))}
              </ol>
            </Tabs.Panel>

            {/* ---- Вопросы ---- */}
            <Tabs.Panel value="faq" keepMounted className="hp-pane">
              <Accordion.Root
                value={answer}
                onValueChange={(value) => setAnswer(value as number[])}
                keepMounted
                className="hp-faq"
              >
                {p.faq.map((item, i) => (
                  <Accordion.Item key={item.q} value={i} className="hp-faq-item">
                    <Accordion.Header className="flex">
                      <Accordion.Trigger className={cn("hp-faq-q", ring)}>
                        <span>{withNames(item.q)}</span>
                        <span className="hp-faq-mark" aria-hidden="true" />
                      </Accordion.Trigger>
                    </Accordion.Header>
                    <Accordion.Panel className="hp-faq-panel">
                      <p className="hp-faq-a">{withNames(item.a)}</p>
                    </Accordion.Panel>
                  </Accordion.Item>
                ))}
              </Accordion.Root>
            </Tabs.Panel>
          </div>
        </Tabs.Root>

        {/* связь закреплена в основании стелы: она нужна на любой вкладке */}
        <footer data-rise style={step(5)} className="hp-dock">
          <a href={SITE.links.telegramChat} target="_blank" rel="noopener" className={cn("hp-cta", ring)}>
            <span className="hp-cta-tile" aria-hidden="true">
              <Send />
            </span>
            {typo(p.cta)}
            <span className="sr-only"> в Telegram</span>
          </a>
          {p.external && (
            <a href={p.external.href} target="_blank" rel="noopener" className={cn("hp-site", ring)}>
              <Globe className="hp-site-globe" aria-hidden="true" />
              {p.external.label}
              <ArrowUpRight className="hp-site-arrow" aria-hidden="true" />
            </a>
          )}
          <ul aria-label="Другие способы связи" className="hp-contacts">
            {CONTACTS.map((c) => (
              <li key={c.label}>
                <a
                  href={c.href}
                  {...(c.external ? { target: "_blank", rel: "noopener" } : {})}
                  className={cn("hp-contact", ring)}
                >
                  <c.icon aria-hidden="true" />
                  <span className="hp-contact-label">{typo(c.label)}</span>
                </a>
              </li>
            ))}
          </ul>
        </footer>
      </div>
    </article>
  )
}
