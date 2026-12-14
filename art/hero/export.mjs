/*
 * Слои сцены из Cycles → файлы для хиро.
 *
 *   node art/hero/export.mjs <папка рендера>
 *
 * На входе то, что пишет scene.py: beauty, dim, racks, chan, nostudio, nosky, depth, normal (.png) и scene.json.
 * На выходе:
 *   public/hero/scene.avif, scene.webp   кадр покоя (его видно сразу и без анимации);
 *   public/hero/scene-racks.webp         свет стоек;
 *   public/hero/scene-chan.webp          свет каналов данных и подсветки;
 *   public/hero/scene-studio.webp        студийный свет башен (гаснет и зажигается);
 *   public/hero/scene-sky.webp           свет неба: меняет яркость и оттенок;
 *   public/hero/scene-depth.png          обратная глубина, 16 бит в двух каналах, и метка пола;
 *   public/hero/scene-normal.webp        нормали поверхностей;
 *   src/components/hero/scene.json       камера, башни, трассы, уровни покоя.
 *
 * Рендер 16-битный, а Pillow читает такой PNG уже в 8 битах, поэтому пиксели достаём
 * через sharp, коррекцию считает grade.py, сжимает снова sharp. Качество высокое
 * намеренно: кадр тёмный, на низком небо идёт ступенями.
 */
import { execFileSync } from "node:child_process"
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import sharp from "sharp"

const input = process.argv[2]
if (!input) {
  console.error("usage: node art/hero/export.mjs <render dir>")
  process.exit(1)
}

const here = dirname(fileURLToPath(import.meta.url))
const outDir = resolve(here, "../../public/hero")
const manifestPath = resolve(here, "../../src/components/hero/scene.json")
mkdirSync(outDir, { recursive: true })
const tmp = mkdtempSync(join(tmpdir(), "hero-grade-"))

try {
  let size
  for (const name of ["beauty", "dim", "racks", "chan", "nostudio", "nosky", "normal"]) {
    const { data, info } = await sharp(join(input, `${name}.png`))
      .removeAlpha()
      .toColourspace("rgb16")
      .raw({ depth: "ushort" })
      .toBuffer({ resolveWithObject: true })
    size = [info.width, info.height]
    writeFileSync(join(tmp, `${name}.raw`), data)
  }
  const depth = await sharp(join(input, "depth.png")).toColourspace("grey16").raw({ depth: "ushort" }).toBuffer()
  writeFileSync(join(tmp, "depth.raw"), depth)

  const scene = JSON.parse(readFileSync(join(input, "scene.json"), "utf8"))
  const composed = Math.round(size[0] * (scene.crop[1] - scene.crop[0]))
  execFileSync(
    process.env.PYTHON ?? "python3",
    ["-I", join(here, "grade.py"), tmp, String(size[0]), String(size[1]), tmp, String(composed), join(input, "scene.json")],
    { stdio: "inherit" },
  )

  const files = {
    "scene.avif": () => sharp(join(tmp, "still.png")).avif({ quality: 78, effort: 7, chromaSubsampling: "4:4:4" }),
    "scene.webp": () => sharp(join(tmp, "still.png")).webp({ quality: 90, effort: 6, smartSubsample: true }),
    "scene-racks.webp": () => sharp(join(tmp, "racks.png")).webp({ quality: 88, effort: 6, smartSubsample: true }),
    "scene-chan.webp": () => sharp(join(tmp, "chan.png")).webp({ quality: 88, effort: 6, smartSubsample: true }),
    "scene-studio.webp": () => sharp(join(tmp, "studio.png")).webp({ quality: 84, effort: 6, smartSubsample: true }),
    "scene-sky.webp": () => sharp(join(tmp, "sky.png")).webp({ quality: 90, effort: 6, smartSubsample: true }),
    // Без effort и quality: в sharp они включают палитру, и 16 бит глубины сжимаются до 256 уровней
    // (при заметном сдвиге камеры грани башен идут ступенями).
    "scene-depth.png": () => sharp(join(tmp, "depth.png")).png({ compressionLevel: 9, palette: false }),
    "scene-normal.webp": () => sharp(join(tmp, "normal.png")).webp({ quality: 90, effort: 6, smartSubsample: true }),
  }
  for (const [file, make] of Object.entries(files)) {
    const target = join(outDir, file)
    await make().toFile(target)
    console.log(`${file}  ${(statSync(target).size / 1024).toFixed(0)} KB`)
  }

  scene.rest = JSON.parse(readFileSync(join(tmp, "rest.json"), "utf8"))
  writeFileSync(manifestPath, JSON.stringify(scene, null, 2) + "\n")
  console.log(`scene.json  ${scene.towers.length} towers, ${scene.links.length} links`)
  if (process.env.KEEP_DIR) {
    mkdirSync(process.env.KEEP_DIR, { recursive: true })
    for (const name of ["still", "racks", "chan", "studio", "sky", "depth", "normal"])
      await sharp(join(tmp, `${name}.png`)).toFile(join(process.env.KEEP_DIR, `${name}.png`))
  }
} finally {
  rmSync(tmp, { recursive: true, force: true })
}
