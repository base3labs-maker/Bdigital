import { HeroStage } from "./hero-stage"

/*
 * Hero и есть вся главная страница. Четыре башни-суперкомпьютера, по одной на продукт.
 * Сам кадр отрендерен в Blender (исходник art/hero/scene.py, экспорт art/hero/export.mjs)
 * и показывается обычной картинкой: она и есть первый экран. Поверх неё HeroStage включает
 * живой слой (запуск башен, движение камеры, свет у курсора, обмен данными) и держит слоган,
 * ссылки-башни и панели продуктов: по клику башня встаёт у края экрана, на другой половине
 * открывается всё о продукте.
 *
 * Картинки лежат готовыми в public/hero и отдаются как есть, мимо оптимизатора Next:
 * кадр тёмный, повторное сжатие с качеством по умолчанию рвёт небо на ступени.
 * Кадр шире задуманного (2880 вместо 2560): по бокам запас под движение камеры. На
 * экране 16:9 object-fit: cover как раз срезает этот запас, так же считает coverRect в hero-gl.ts.
 */
export function Hero() {
  return (
    <section id="hero" aria-labelledby="hero-title" className="relative h-[100svh] min-h-[620px] overflow-clip">
      <div data-hero-stage className="absolute inset-0">
        <picture>
          <source srcSet="/hero/scene.avif" type="image/avif" />
          <img
            data-hero-still
            src="/hero/scene.webp"
            alt=""
            width={2880}
            height={1440}
            fetchPriority="high"
            loading="eager"
            decoding="async"
            className="absolute inset-0 h-full w-full object-cover object-[50%_58%]"
          />
        </picture>
        {/* без скриптов сцена не запустится: кадр не должен остаться притушенным */}
        <noscript>
          <style>{"[data-hero-veil]{display:none}"}</style>
        </noscript>
        <HeroStage />
      </div>
    </section>
  )
}
