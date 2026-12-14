/*
 * Живой слой хиро на WebGL2. Геометрия в реальном времени не считается: кадр отрендерен
 * в Blender (art/hero/scene.py), а здесь один полноэкранный шейдер заново собирает его
 * из слоёв и двигает в нём камеру.
 *
 *   uBase    кадр покоя (тот же, что в <img>);
 *   uRacks   свет индикаторов в стойках, от приглушённого до пика;
 *   uChan    свет каналов данных и подсветки цоколей;
 *   uStudio  свет софтбоксов на башнях: вычитается, когда башня гаснет;
 *   uSky     свет неба (само небо, его отражение в полу, отсвет на башнях): меняет яркость и оттенок;
 *   uDepth   обратная глубина каждой точки кадра (на полу глубина отражения) и метка пола;
 *   uNormal  нормали поверхностей.
 *
 * Камера. По глубине для каждого пикселя экрана ищется точка кадра, которую увидела бы
 * камера, сдвинутая на несколько метров: ближнее едет сильнее дальнего, башни перекрывают
 * фон. Это тот же приём, что рельеф по карте высот, только «высота» здесь глубина сцены.
 *
 * Свет. Положение точки и её нормаль известны, поэтому свет у курсора и огни пакетов на
 * трассах освещают башни и пол как настоящие источники: с бликом и спадом по расстоянию.
 *
 * Кадрирование. Какая часть кадра на экране, задаёт прямоугольник view: когда башня выбрана,
 * он сужается и съезжает так, что башня встаёт у края экрана, а на второй половине сцену
 * сменяет пустая площадка: под текстом о продукте остаётся мягкий фон без единой резкой линии.
 *
 * Фон. Воздуха в сцене нет намеренно: ни тумана, ни ореолов вокруг огней. Фон даёт небо из
 * рендера: шейдер меняет ему яркость и оттенок и усиливает его у горизонта позади нужной башни
 * (зарево). Это та же одна выборка из текстуры, поэтому зарево само отражается в полу. Над
 * заревом редкие звёзды: по одной точке на клетку, без выборок из текстур. Изредка по небу
 * падает звезда: короткий отрезок со светлой головой и тающим следом, тоже без выборок. Башни
 * её закрывают, как и звёзды.
 *
 * Ярусы. Высота каждой точки башни известна из глубины, поэтому шейдер может зажечь башню до
 * нужной высоты (запуск, этапы работы) или выделить несколько модулей (возможности продукта).
 */
import scene from "./scene.json"

export const TOWERS = scene.towers
export const LINKS = scene.links
export const IMAGE_ASPECT = scene.size[0] / scene.size[1]
/** К какой высоте кадр прижат при обрезке (object-position) */
export const FOCUS_Y = 0.58
/** Сколько кадра по бокам всегда остаётся за краем экрана: запас под движение камеры */
const MARGIN = 0.03

/** Камера рендера: фокус в долях ширины и высоты кадра, горизонт, высота глаз */
export const CAMERA = {
  fu: scene.focal,
  fv: scene.focal * IMAGE_ASPECT,
  u0: 0.5,
  v0: 1 - scene.horizon,
  eye: scene.eye,
  near: scene.depthNear,
}
/** Глубина точки, вокруг которой камера качается: она остаётся на месте, м */
export const PIVOT = 76

/**
 * Башня по высоте, м (как в art/hero/scene.py): лента идёт от верха цоколя до base + span,
 * вычислительные модули стоят стопкой от first с шагом pitch, каждый высотой module.
 */
export const TIERS = { base: 1.1, span: scene.towerTop - 1.2 - 1.1, first: 4.6, pitch: 3.5, module: 3.3, count: 9 }

const N_TOWERS = TOWERS.length
const N_LINKS = LINKS.length

const VERT = `#version 300 es
in vec2 aPos;
out vec2 vUv;
void main() {
  vUv = vec2(aPos.x * 0.5 + 0.5, 0.5 - aPos.y * 0.5);
  gl_Position = vec4(aPos, 0.0, 1.0);
}`

const FRAG = `#version 300 es
precision highp float;
precision highp sampler2D;
#define NT ${N_TOWERS}
#define NL ${N_LINKS}

in vec2 vUv;
out vec4 outColor;

uniform sampler2D uBase, uRacks, uChan, uStudio, uSky, uNormal, uDepth;
uniform vec4 uCover;        // кадр = vUv * xy + zw
uniform vec2 uImage;        // размер кадра в пикселях
uniform float uTime;
uniform vec2 uRest;         // доли света стоек и каналов в кадре покоя
uniform vec2 uOff;          // доли, при которых стойки и каналы гаснут совсем
uniform vec2 uF;            // фокус в долях ширины и высоты кадра
uniform vec2 uPP;           // главная точка: середина по ширине, горизонт по высоте
uniform vec4 uEye;          // высота глаз, высота нити трассы, обратная глубина точки качания и самой близкой точки кадра
uniform float uDepthNear;
uniform vec3 uCam;          // смещение камеры, м: вправо, вверх, вперёд
uniform vec4 uLight;        // свет у курсора: вправо, вверх от глаз, вглубь (м) и сила
uniform float uGain;        // общая яркость
uniform vec4 uSkyTint;      // оттенок неба (яркость 1) и доля, на которую небо в него перекрашено
uniform float uSkyGain;     // яркость неба, 1 как в кадре покоя
uniform vec4 uGlow;         // зарево у горизонта: где по ширине кадра, обратная ширина, обратная высота, сила
uniform vec3 uGlowTint;     // его оттенок (яркость 1)
uniform float uStars;       // яркость звёзд
uniform vec4 uMeteor;       // падающая звезда: голова и конец следа, доли кадра
uniform float uMeteorGain;  // её яркость; 0, пока звезды нет
uniform vec4 uSpot;         // тень на половине экрана: где по ширине стоит башня, в какую сторону тень, сила, ширина перехода
uniform float uSteps;       // сколько шагов поиска по глубине можно потратить на пиксель
uniform float uGap;         // где по ширине кадра просвет между башнями: оттуда берётся чистое небо
uniform vec2 uRise;         // высота низа ленты над полом и обратная длина ленты, м
uniform vec4 uTier;         // выделенные модули: низ и верх над полом (м), сила, номер башни
uniform float uBound[NT - 1];
uniform vec3 uColor[NT];
uniform float uDim[NT];     // башня выключена: гаснет до силуэта
uniform float uStudioW[NT]; // студийный свет башни, 1 как в кадре покоя
uniform float uRackW[NT];   // прибавка к свету стоек
uniform float uChanW[NT];   // прибавка к свету канала
uniform float uFill[NT];    // запуск: до какой доли высоты башня уже горит
uniform float uFlash[NT];   // вспышка ленты целиком: башня отправляет или принимает данные
uniform vec4 uLink[NL];     // a.xy, b.xy в метрах
uniform vec4 uPacket[NL];   // голова в метрах от a, сила, направление, чей цвет

float hash(vec2 p) {
  vec3 q = fract(vec3(p.xyx) * 0.1031);
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}

// плавный шум по этажам: какой этаж башни сейчас нагружен
float levelLoad(float level, float tower) {
  float ph = hash(vec2(level, tower * 31.7));
  float t = uTime * (0.3 + ph * 0.45) + ph * 20.0;
  float a = hash(vec2(level + floor(t) * 13.1, tower + 3.3));
  float b = hash(vec2(level + (floor(t) + 1.0) * 13.1, tower + 3.3));
  return mix(a, b, smoothstep(0.3, 0.7, fract(t)));
}

// точечный источник: x рассеянный свет, y блик; спад по расстоянию, tight делает его круче
vec2 lightAt(vec3 P, vec3 N, vec3 V, vec3 Lp, float range, float shin, float tight) {
  vec3 L = Lp - P;
  float d2 = dot(L, L) + 1e-3;
  L *= inversesqrt(d2);
  float ndl = max(dot(N, L), 0.0);
  vec3 H = normalize(L + V);
  float spec = pow(max(dot(N, H), 0.0), shin);
  float att = 1.0 / (1.0 + d2 / (range * range));
  return vec2(ndl, spec * ndl) * mix(att, att * att, tight);
}

void main() {
  vec2 p = vUv * uCover.xy + uCover.zw;

  // ---- камера: ищем точку кадра, которую видит сдвинутая камера ----
  // поворот вслед за сдвигом: точка на глубине качания остаётся на месте
  vec2 pan = uEye.z * vec2(uF.x * uCam.x, -uF.y * uCam.y) / uDepthNear;
  vec2 pt = p - pan;
  vec2 pc = pt - uPP;
  // на сколько съезжает точка кадра на единицу обратной глубины
  vec2 E = vec2(uF.x * uCam.x - pc.x * uCam.z, -(uF.y * uCam.y + pc.y * uCam.z)) / uDepthNear;
  // Идём по лучу от самого близкого, что есть в кадре, вдаль, пока луч не уйдёт за поверхность.
  // Шаг в один пиксель кадра: на шаге крупнее луч проскакивает края башен и они идут зубцами.
  float reach = length(E * uImage);
  float wHi = uEye.w;
  int steps = int(clamp(ceil(reach * wHi), 2.0, uSteps));
  float dw = wHi / float(steps);
  float wa = wHi;
  float wb = 0.0;
  for (int i = 1; i <= steps; i++) {
    float wi = wHi - dw * float(i);
    if (textureLod(uDepth, pt + wi * E, 0.0).r >= wi) {
      wb = max(wi, 0.0);
      break;
    }
    wa = wi;
  }
  for (int i = 0; i < 4; i++) {
    float wi = 0.5 * (wa + wb);
    if (textureLod(uDepth, pt + wi * E, 0.0).r >= wi) wb = wi;
    else wa = wi;
  }
  float w = wb;
  vec2 uv = pt + w * E;
  if (reach > 0.5) {
    // Луч прошёл за краем ближнего предмета: того, что за ним, в кадре нет. Берём фон по
    // другую сторону края, зеркально: дымка продолжается, кромка башни не тянется полосой.
    float back = 6.0 / reach;
    float sf = textureLod(uDepth, pt + (wb - back) * E, 0.0).r;
    if (sf - wb > 0.22 * sf + 0.004) {
      float sbg = min(textureLod(uDepth, pt + (wb + back) * E, 0.0).r, wb);
      uv = pt + (2.0 * wb - sbg) * E;
      w = sbg;
    }
  }

  // где половина экрана с текстом о продукте: 0 у выбранной башни, 1 под текстом
  float side = smoothstep(uSpot.w * 0.36, uSpot.w, (vUv.x - uSpot.x) * uSpot.y);
  // сцена уходит из-под текста быстрее, чем гаснет свет: соседняя башня не висит полупрозрачной
  float calm = smoothstep(0.0, 0.42, side) * uSpot.z;
  vec2 px = dFdx(p);
  vec2 gx = px;
  vec2 gy = dFdy(p);
  vec3 base = pow(textureGrad(uBase, uv, gx, gy).rgb, vec3(2.2));
  vec3 racks = pow(textureGrad(uRacks, uv, gx, gy).rgb, vec3(2.2));
  vec3 chan = pow(textureGrad(uChan, uv, gx, gy).rgb, vec3(2.2));
  vec3 studio = pow(textureGrad(uStudio, uv, gx, gy).rgb, vec3(2.2));
  vec3 sky = pow(textureGrad(uSky, uv, gx, gy).rgb, vec3(2.2));

  // ---- где эта точка в сцене ----
  // на полу в глубине записано отражение (оно и едет при сдвиге камеры), сам пол считаем из камеры
  float below = uv.y - uPP.y;
  float isFloor = step(0.5, textureLod(uDepth, uv, 0.0).g) * step(1e-4, below);
  float ws_ = mix(w, uDepthNear * below / (uEye.x * uF.y), isFloor);
  float Z = uDepthNear / max(ws_, 1e-3);
  vec3 P = vec3((uv.x - uPP.x) * Z / uF.x, -(uv.y - uPP.y) * Z / uF.y, Z);
  float hgt = P.y + uEye.x;
  // высота точки башни над полом; для отражения в полу высота того, что в нём отражается
  float rise = mix(hgt, below * uDepthNear / (max(w, 1e-3) * uF.y) - uEye.x, isFloor);
  vec3 nrm = texture(uNormal, uv).rgb * 2.0 - 1.0;
  float nl = length(nrm);
  vec3 N = nrm / max(nl, 1e-3);
  float surf = smoothstep(0.3, 0.6, nl) * step(0.004, ws_);
  vec3 V = normalize(uCam - P);

  // чья это часть кадра: мягкие границы посередине между башнями
  float m[NT];
  float prev = 1.0;
  for (int i = 0; i < NT - 1; i++) {
    float s = smoothstep(uBound[i] - 0.02, uBound[i] + 0.02, uv.x);
    m[i] = prev - s;
    prev = s;
  }
  m[NT - 1] = prev;

  // индикаторы: большинство горит ровно, часть мигает, каждый в своём ритме
  vec2 cell = floor(uv * uImage / 3.0);
  float id = hash(cell);
  float tick = floor(uTime * (1.2 + id * 3.5) + id * 37.0);
  float blink = step(id, 0.42) * step(hash(cell + tick * 0.618), 0.38);
  float level = floor(hgt / 1.05);

  // 0 у низа ленты, 1 у её верха: башня одна и та же, меняется только место в кадре
  float a = (rise - uRise.x) * uRise.y;
  // выделенные модули: полоса по высоте с краями в зазорах между модулями
  float band = smoothstep(uTier.x - 0.16, uTier.x, rise) * (1.0 - smoothstep(uTier.y, uTier.y + 0.16, rise));

  float wr = 0.0;
  float wc = 0.0;
  float ws = 0.0;
  for (int i = 0; i < NT; i++) {
    // запуск и этапы: башня горит снизу до уровня uFill, перед фронтом идёт яркая кромка
    float lit = smoothstep(0.0, 0.05, uFill[i] - a);
    float edge = exp(-pow((a - uFill[i]) / 0.035, 2.0)) * step(uFill[i], 1.08) * step(0.001, uFill[i]);

    // стойки: этажи нагружены по-разному, раз в несколько секунд снизу вверх идёт волна
    float load = levelLoad(level, float(i));
    float wave = exp(-pow((a - fract(uTime * 0.085 + float(i) * 0.29) * 1.5 + 0.2) / 0.07, 2.0));
    float r = uRest.x + (load - 0.42) * 0.5 + wave * 0.32 + uRackW[i];
    r = mix(r, 0.04, blink);

    // лента горит ровно и меняет яркость только целиком: едва заметно дышит и вспыхивает при
    // обмене. Бегущего по ней света нет намеренно: движущееся пятно на ленте давало артефакты.
    float c = uRest.y + 0.045 * sin(uTime * 0.7 + float(i) * 1.9) + uChanW[i] + uFlash[i] * 0.55;

    // выделенные модули горят ярче, остальная башня приглушена
    float pick = uTier.z * step(abs(float(i) - uTier.w), 0.5);
    r = mix(r, mix(0.07, r + 0.36, band), pick);
    c = mix(c, mix(0.16, c + 0.3, band), pick);

    r = mix(uOff.x, r, lit) + edge * 0.9;
    c = mix(uOff.y, c, lit) + edge * 0.8;

    wr += m[i] * r;
    wc += m[i] * c;
    ws += m[i] * uStudioW[i];
  }

  // небо: та же яркость, другой оттенок; отражение в полу и отсвет на башнях меняются вместе с ним
  float skyLuma = dot(sky, vec3(0.2126, 0.7152, 0.0722));
  vec3 skyTinted = skyLuma * uSkyTint.rgb;
  // зарево: небо у горизонта ярче позади нужной башни. Усиливается сам слой неба, поэтому
  // зарево ложится и на пол (его отражение), и не просвечивает сквозь башни.
  float elev = uPP.y - uv.y;
  float glow = uGlow.w * exp(-pow((uv.x - uGlow.x) * uGlow.y, 2.0) - abs(elev) * uGlow.z);
  vec3 skyLit = mix(sky, skyTinted, uSkyTint.a) * uSkyGain + skyLuma * uGlowTint * glow;
  vec3 lin = max(base + (wr - uRest.x) * racks + (wc - uRest.y) * chan - (1.0 - ws) * studio + skyLit - sky, 0.0);

  // ---- свет у курсора ----
  // Насколько поверхность светлая, берём из студийного слоя: плиты откликаются сильно,
  // стёкла и тёмный пол слабо. Так свет проявляет швы, решётки и надписи, а не кладёт пятно.
  float shin = mix(42.0, 260.0, isFloor);
  float ks = mix(0.35, 0.9, isFloor);
  vec3 alb = min(studio * 5.0 + base * 1.2 + 0.015, vec3(1.2));
  vec3 add = vec3(0.0);
  if (uLight.w > 0.001) {
    vec2 lc = lightAt(P, N, V, uLight.xyz, 12.0, shin, 0.35);
    add += vec3(0.78, 0.87, 1.0) * uLight.w * surf * (alb * lc.x + ks * lc.y);
  }

  // ---- пакеты на трассах: огни над полом, которые освещают пол и цоколи ----
  for (int i = 0; i < NL; i++) {
    vec4 pk = uPacket[i];
    if (pk.y <= 0.0) continue;
    vec2 A = uLink[i].xy;
    vec2 dir = normalize(uLink[i].zw - A);
    vec2 Hm = A + dir * pk.x;                 // голова, метры: вправо и вглубь
    vec2 Tm = Hm - dir * pk.z * 9.0;          // хвост в 9 м позади
    vec3 col = uColor[int(pk.w)] * 0.75 + 0.25;
    float y = uEye.y - uEye.x;
    vec2 lp = lightAt(P, N, V, vec3(Hm.x, y + 0.4, Hm.y), 5.0, shin, 1.0);
    add += col * pk.y * surf * (alb * lp.x * 2.0 + ks * lp.y) * 2.2;

    vec3 hs = vec3(Hm.x, y, Hm.y) - uCam;
    vec3 ts = vec3(Tm.x, y, Tm.y) - uCam;
    if (hs.z < 2.0 || ts.z < 2.0) continue;
    vec2 h = uPP + vec2(uF.x * hs.x, -uF.y * hs.y) / hs.z + pan;
    vec2 t = uPP + vec2(uF.x * ts.x, -uF.y * ts.y) / ts.z + pan;
    vec2 pa = (p - h) * uImage;
    vec2 ba = (t - h) * uImage;
    float k = clamp(dot(pa, ba) / max(dot(ba, ba), 1e-4), 0.0, 1.0);
    vec2 d = pa - ba * k;
    float inv = mix(1.0 / Hm.y, 1.0 / Tm.y, k);
    float rad = 300.0 * inv + 1.3;
    // не светит сквозь то, что стоит ближе
    float seen = 1.0 - smoothstep(0.004, 0.012, ws_ - uDepthNear * inv);
    float tail = 1.0 - k;
    add += col * pk.y * seen * tail * sqrt(tail) * exp(-dot(d, d) / (2.0 * rad * rad)) * 1.5;
  }
  lin += add;

  // выбрана башня. Выключенные башни гаснут до силуэтов, где бы ни стояли: соседняя стоит
  // вплотную к выбранной, и её огни иначе попадают под текст. Пол у выключенной башни гаснет
  // вместе с ней. Башня под курсором (ей добавлен свет) проступает: по ней можно нажать.
  float solid = smoothstep(0.002, 0.006, ws_);
  float off = 0.0;
  for (int i = 0; i < NT; i++) off += m[i] * uDim[i] * (1.0 - clamp(uStudioW[i] * 3.0, 0.0, 1.0));
  lin *= 1.0 - uSpot.z * 0.95 * off * solid * mix(1.0, 0.88, isFloor);

  // Под текстом о продукте сцены нет: остаётся пустая площадка, небо и пол без башен, поэтому
  // за буквами нет ни одной резкой линии. Небо берём из того же слоя неба, из столбца в
  // просвете между башнями посередине кадра: там небо той же яркости, что и за башнями, и
  // сцена переходит в площадку без перепада. Пол считаем как зеркало этого неба: у горизонта
  // он отражает почти всё, ближе к зрителю меньше. Так на нём нет ни швов, ни трасс. Зарево
  // позади выбранной башни продолжается и сюда, плавно слабея.
  // Выключенная башня на стороне текста уходит целиком: площадка набирает силу плавно, и в
  // полосе, где она ещё не полная, тёмный край соседней башни проступал вертикальной ступенью.
  calm = max(calm, uSpot.z * off * solid * smoothstep(0.0, 0.12, side));
  if (calm > 0.0) {
    float drop = pt.y - uPP.y;
    vec3 stage = pow(textureLod(uSky, vec2(uGap, uPP.y - abs(drop)), 2.0).rgb, vec3(2.2));
    stage *= mix(1.0, mix(0.9, 0.24, smoothstep(0.0, 0.18, drop)), step(0.0, drop));
    float stageLuma = dot(stage, vec3(0.2126, 0.7152, 0.0722));
    float stageGlow = uGlow.w * exp(-pow((pt.x - uGlow.x) * uGlow.y, 2.0) - abs(uPP.y - pt.y) * uGlow.z);
    vec3 stageLit = mix(stage, stageLuma * uSkyTint.rgb, uSkyTint.a) * uSkyGain + stageLuma * uGlowTint * stageGlow;
    lin = mix(lin, stageLit, calm);
  }
  lin *= 1.0 - uSpot.z * side * 0.5;

  // Открытое небо: над горизонтом, не закрыто башнями, не под текстом о продукте.
  float open = (1.0 - solid) * smoothstep(0.03, 0.3, elev) * (1.0 - calm);
  if (open > 0.0) {
    // звёзды: в каждой клетке неба не больше одной, размер около пикселя экрана, каждая мерцает
    // в своём ритме. У горизонта их гасит зарево.
    float sr = max(1.0, 0.95 * length(px * uImage));
    if (uStars > 0.0) {
      vec2 sg = uv * uImage / 30.0;
      vec2 sid = floor(sg);
      float sh = hash(sid + 0.5);
      if (sh < 0.06) {
        vec2 sc = sid + 0.22 + 0.56 * vec2(hash(sid + 7.1), hash(sid + 13.7));
        vec2 sd = (sg - sc) * 30.0;
        float mag = hash(sid + 3.3);
        float twinkle = 0.78 + 0.22 * sin(uTime * (0.5 + 1.8 * hash(sid + 5.5)) + sh * 600.0);
        lin += vec3(0.74, 0.84, 1.0) * uStars * (0.07 + 0.93 * mag * mag * mag * mag) * twinkle
          * exp(-dot(sd, sd) / (sr * sr)) * open;
      }
    }
    // падающая звезда: расстояние до отрезка «голова, конец следа». След к концу тоньше и
    // слабее, у головы короткая яркая точка. Толщина около пикселя экрана, ореола нет.
    if (uMeteorGain > 0.0) {
      vec2 ma = (uv - uMeteor.xy) * uImage;
      vec2 mb = (uMeteor.zw - uMeteor.xy) * uImage;
      float mk = clamp(dot(ma, mb) / max(dot(mb, mb), 1e-4), 0.0, 1.0);
      vec2 md = ma - mb * mk;
      float left = 1.0 - mk;
      float trail = left * left * exp(-dot(md, md) / (sr * sr * (0.45 + left)));
      float head = exp(-dot(ma, ma) / (sr * sr * 2.4));
      lin += vec3(0.8, 0.88, 1.0) * uMeteorGain * (trail + 0.7 * head) * open;
    }
  }

  lin *= uGain;
  vec3 c8 = pow(clamp(lin, 0.0, 1.0), vec3(1.0 / 2.2));
  // живое зерно в пределах одного шага яркости: тёмные переходы не идут ступенями
  c8 += (hash(gl_FragCoord.xy + fract(uTime) * 61.0) - 0.5) * (1.4 / 255.0);
  outColor = vec4(c8, 1.0);
}`

export type HeroFrame = {
  time: number
  /** смещение камеры, м: вправо, вверх, вперёд */
  cam: [number, number, number]
  /** свет у курсора: вправо, вверх от глаз, вглубь (м) и сила */
  light: [number, number, number, number]
  gain: number
  /** какая часть кадра на экране: x, y, ширина, высота в долях кадра */
  view: [number, number, number, number]
  /** оттенок неба (яркость 1) и доля, на которую небо в него перекрашено */
  skyTint: [number, number, number, number]
  /** яркость неба, 1 как в кадре покоя */
  skyGain: number
  /** зарево у горизонта: где по ширине кадра, обратная ширина, обратная высота, сила */
  glow: [number, number, number, number]
  /** оттенок зарева (яркость 1) */
  glowTint: [number, number, number]
  /** яркость звёзд */
  stars: number
  /** падающая звезда: голова и конец следа в долях кадра */
  meteor: [number, number, number, number]
  /** её яркость; 0, пока звезды нет */
  meteorGain: number
  /** тень на половине экрана: где по ширине экрана стоит башня, в какую сторону тень (-1..1), сила, ширина перехода */
  spot: [number, number, number, number]
  /** предел шагов поиска по глубине на пиксель: меньше шагов, грубее края при сдвиге камеры */
  steps: number
  studio: number[]
  rack: number[]
  chan: number[]
  fill: number[]
  /** вспышка ленты башни целиком, 0..1 */
  flash: number[]
  /** башня выключена: 1 гаснет до силуэта */
  dim: number[]
  /** выделенные модули: низ и верх над полом (м), сила, номер башни */
  tier: [number, number, number, number]
  /** [голова в метрах, сила, направление, отправитель] на трассу */
  packet: [number, number, number, number][]
}

export type HeroGL = {
  resize: (width: number, height: number, dpr: number) => void
  render: (frame: HeroFrame) => void
  /** обратная глубина (near / z) в точке кадра: 0 там, где только небо; на полу глубина того, что в нём отражается */
  depthAt: (u: number, v: number) => number
  dispose: () => void
}

type Source = ImageBitmap | HTMLImageElement
export type HeroSources = {
  base: Source
  racks: Source
  chan: Source
  studio: Source
  sky: Source
  normal: Source
  /** 16 бит глубины в двух каналах: R старший байт, G младший */
  depth: ImageBitmap
}

export const hexToLinear = (hex: string) =>
  [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255
    return c > 0.04045 ? ((c + 0.055) / 1.055) ** 2.4 : c / 12.92
  })

/** Какая часть кадра видна в области width × height (как object-fit: cover с object-position 50% FOCUS_Y) */
export function coverRect(width: number, height: number) {
  const ratio = width / height / IMAGE_ASPECT
  const w = Math.min(1 - 2 * MARGIN, ratio)
  const h = w / ratio
  return { x: 0.5 * (1 - w), y: FOCUS_Y * (1 - h), w, h }
}

export function createHeroGL(canvas: HTMLCanvasElement, sources: HeroSources): HeroGL | null {
  const gl = canvas.getContext("webgl2", {
    alpha: false,
    antialias: false,
    depth: false,
    stencil: false,
    powerPreference: "high-performance",
  })
  if (!gl) return null

  const compile = (type: number, source: string) => {
    const shader = gl.createShader(type)!
    gl.shaderSource(shader, source)
    gl.compileShader(shader)
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS))
      throw new Error(gl.getShaderInfoLog(shader) ?? "shader")
    return shader
  }
  const program = gl.createProgram()!
  gl.attachShader(program, compile(gl.VERTEX_SHADER, VERT))
  gl.attachShader(program, compile(gl.FRAGMENT_SHADER, FRAG))
  gl.linkProgram(program)
  if (!gl.getProgramParameter(program, gl.LINK_STATUS))
    throw new Error(gl.getProgramInfoLog(program) ?? "program")
  gl.useProgram(program)

  // один треугольник на весь экран
  const buffer = gl.createBuffer()
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer)
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW)
  const aPos = gl.getAttribLocation(program, "aPos")
  gl.enableVertexAttribArray(aPos)
  gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0)

  // пиксели берём как есть: цвет в шейдере считаем сами
  gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE)
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false)

  const textures: WebGLTexture[] = []
  const bind = (unit: number, uniform: string) => {
    const texture = gl.createTexture()
    textures.push(texture)
    gl.activeTexture(gl.TEXTURE0 + unit)
    gl.bindTexture(gl.TEXTURE_2D, texture)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
    gl.uniform1i(gl.getUniformLocation(program, uniform), unit)
  }
  const image = (unit: number, uniform: string, source: Source, mips: boolean) => {
    bind(unit, uniform)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source)
    if (mips) gl.generateMipmap(gl.TEXTURE_2D)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, mips ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR)
  }
  image(0, "uBase", sources.base, true)
  image(1, "uRacks", sources.racks, true)
  image(2, "uChan", sources.chan, true)
  image(3, "uStudio", sources.studio, true)
  image(4, "uSky", sources.sky, true)
  image(5, "uNormal", sources.normal, false)

  // Глубина: два байта картинки собираем в одно число. Читаем пиксели обратно через
  // буфер кадра, а не через 2D-холст: тот может пересчитать цвет и испортить младший байт.
  const dw = sources.depth.width
  const dh = sources.depth.height
  // на точку два числа: обратная глубина и метка пола
  const depth = new Float32Array(dw * dh * 2)
  {
    const temp = gl.createTexture()
    gl.activeTexture(gl.TEXTURE0 + 6)
    gl.bindTexture(gl.TEXTURE_2D, temp)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, sources.depth)
    const fb = gl.createFramebuffer()
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb)
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, temp, 0)
    const bytes = new Uint8Array(dw * dh * 4)
    gl.readPixels(0, 0, dw, dh, gl.RGBA, gl.UNSIGNED_BYTE, bytes)
    gl.bindFramebuffer(gl.FRAMEBUFFER, null)
    gl.deleteFramebuffer(fb)
    gl.deleteTexture(temp)
    for (let i = 0; i < dw * dh; i++) {
      depth[i * 2] = (bytes[i * 4] * 256 + bytes[i * 4 + 1]) / 65535
      depth[i * 2 + 1] = bytes[i * 4 + 2] / 255
    }
  }
  bind(6, "uDepth")
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RG16F, dw, dh, 0, gl.RG, gl.FLOAT, depth)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)

  const loc = (name: string) => gl.getUniformLocation(program, name)
  const u = {
    cover: loc("uCover"),
    time: loc("uTime"),
    cam: loc("uCam"),
    light: loc("uLight"),
    gain: loc("uGain"),
    skyTint: loc("uSkyTint"),
    skyGain: loc("uSkyGain"),
    glow: loc("uGlow"),
    glowTint: loc("uGlowTint"),
    stars: loc("uStars"),
    meteor: loc("uMeteor"),
    meteorGain: loc("uMeteorGain"),
    spot: loc("uSpot"),
    dim: loc("uDim"),
    tier: loc("uTier"),
    steps: loc("uSteps"),
    studio: loc("uStudioW"),
    rack: loc("uRackW"),
    chan: loc("uChanW"),
    fill: loc("uFill"),
    flash: loc("uFlash"),
    packet: loc("uPacket"),
  }

  // постоянные сцены
  const { racks, chan } = scene.levels
  gl.uniform2f(loc("uImage"), scene.size[0], scene.size[1])
  gl.uniform2f(loc("uRest"), scene.rest.racks, scene.rest.chan)
  gl.uniform2f(loc("uOff"), -racks[0] / (racks[1] - racks[0]), -chan[0] / (chan[1] - chan[0]))
  gl.uniform2f(loc("uF"), CAMERA.fu, CAMERA.fv)
  gl.uniform2f(loc("uPP"), CAMERA.u0, CAMERA.v0)
  gl.uniform4f(loc("uEye"), scene.eye, scene.lineZ, scene.depthNear / PIVOT, scene.rest.depthMax + 0.02)
  gl.uniform1f(loc("uDepthNear"), scene.depthNear)
  gl.uniform1fv(
    loc("uBound"),
    TOWERS.slice(1).map((t, i) => (TOWERS[i].rect[2] + t.rect[0]) / 2),
  )
  gl.uniform2f(loc("uRise"), TIERS.base, 1 / TIERS.span)
  // просвет между двумя средними башнями
  const mid = Math.floor(N_TOWERS / 2)
  gl.uniform1f(loc("uGap"), (TOWERS[mid - 1].rect[2] + TOWERS[mid].rect[0]) / 2)
  gl.uniform3fv(loc("uColor"), TOWERS.flatMap((t) => hexToLinear(t.color)))
  gl.uniform4fv(loc("uLink"), LINKS.flatMap((l) => [...l.a, ...l.b]))

  return {
    resize(width, height, dpr) {
      const w = Math.max(1, Math.round(width * dpr))
      const h = Math.max(1, Math.round(height * dpr))
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w
        canvas.height = h
        gl.viewport(0, 0, w, h)
      }
    },
    render(frame) {
      gl.uniform1f(u.time, frame.time)
      gl.uniform3fv(u.cam, frame.cam)
      gl.uniform4fv(u.light, frame.light)
      gl.uniform1f(u.gain, frame.gain)
      gl.uniform4f(u.cover, frame.view[2], frame.view[3], frame.view[0], frame.view[1])
      gl.uniform4fv(u.skyTint, frame.skyTint)
      gl.uniform1f(u.skyGain, frame.skyGain)
      gl.uniform4fv(u.glow, frame.glow)
      gl.uniform3fv(u.glowTint, frame.glowTint)
      gl.uniform1f(u.stars, frame.stars)
      gl.uniform4fv(u.meteor, frame.meteor)
      gl.uniform1f(u.meteorGain, frame.meteorGain)
      gl.uniform4fv(u.spot, frame.spot)
      gl.uniform1fv(u.dim, frame.dim)
      gl.uniform4fv(u.tier, frame.tier)
      gl.uniform1f(u.steps, frame.steps)
      gl.uniform1fv(u.studio, frame.studio)
      gl.uniform1fv(u.rack, frame.rack)
      gl.uniform1fv(u.chan, frame.chan)
      gl.uniform1fv(u.fill, frame.fill)
      gl.uniform1fv(u.flash, frame.flash)
      gl.uniform4fv(u.packet, frame.packet.flat())
      gl.drawArrays(gl.TRIANGLES, 0, 3)
    },
    depthAt(x, y) {
      const i = Math.min(dw - 1, Math.max(0, Math.round(x * dw - 0.5)))
      const j = Math.min(dh - 1, Math.max(0, Math.round(y * dh - 0.5)))
      return depth[(j * dw + i) * 2]
    },
    dispose() {
      textures.forEach((t) => gl.deleteTexture(t))
      gl.deleteBuffer(buffer)
      gl.deleteProgram(program)
      gl.getExtension("WEBGL_lose_context")?.loseContext()
    },
  }
}
