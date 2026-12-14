import { AdditiveBlending, BackSide, Color, DoubleSide, ShaderMaterial, Vector2, Vector3 } from "three"
import { BG, BRAND, HAZE, LIGHT_DIR, TOWER_TOP } from "./config"
import { sceneState } from "./scene-state"

/*
 * Тёмная сцена: металл, стекло и неон. Цвета в шейдерах линейные, в конце —
 * #include <colorspace_fragment>: при рендере в буфер постобработки он ничего
 * не делает, при рендере прямо на экран переводит в sRGB.
 *
 * Свечение (bloom) собирает всё, что ярче единицы, поэтому неон пишется
 * с запасом яркости, а металл и пол остаются тёмными.
 *
 * В буфере с плавающей точкой NaN не гаснет, а bloom размазывает его на весь
 * кадр (чёрный экран на NVIDIA). Поэтому здесь нет pow() с возможным
 * отрицательным основанием, нет normalize() нулевого вектора и делений на ноль.
 */

type U<T> = { value: T }

/** Общая часть шейдеров: хэши, рёбра блока, туман */
const common = /* glsl */ `
  uniform vec3 uFogColor;
  uniform float uFogNear;
  uniform float uFogFar;

  float hash(float n) { return fract(sin(n) * 43758.5453123); }
  float hash2(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123); }

  // линия: d — расстояние до её оси (>= 0), w — полуширина; сглажена до ~1 пикселя
  float lineAA(float d, float w) {
    float aa = fwidth(d);
    return 1.0 - smoothstep(w - aa, w + aa, d);
  }

  // расстояние до ближайшего ребра блока в единицах сцены, сглаженное до ~1 пикселя
  float edgeMask(vec3 local, vec3 scale, float width) {
    vec3 d = (0.5 - abs(local)) * scale;
    float m1 = min(d.x, min(d.y, d.z));
    float m3 = max(d.x, max(d.y, d.z));
    float m2 = d.x + d.y + d.z - m1 - m3;
    float aa = fwidth(m2);
    float w = max(width, aa * 0.8);
    return 1.0 - smoothstep(w - aa * 0.75, w + aa * 0.75, m2);
  }

  vec3 applyFog(vec3 c, vec3 viewPos) {
    return mix(c, uFogColor, smoothstep(uFogNear, uFogFar, length(viewPos)));
  }
`

const fogUniforms = () => ({
  // один объект цвета на все материалы: сцена меняет его целиком (см. scene-state)
  uFogColor: { value: sceneState.fogColor },
  uFogNear: { value: 40 },
  uFogFar: { value: 200 },
})

/* ------------------------------------------------------------------ */
/* Блок башни: броня, стеклянная панель с LED-матрицей, ядро, неон.     */
/* Тот же материал рисует отражение башни в полу (side = -1)            */
/* ------------------------------------------------------------------ */

const blockVertex = /* glsl */ `
  attribute vec2 aFx;     // x — свечение блока, y — доля перехода в формацию продукта
  attribute float aSeed;
  attribute float aTone;
  varying vec3 vLocal;
  varying vec3 vScale;
  varying vec3 vNormalW;
  varying vec3 vNormalL;
  varying vec3 vViewPos;
  varying vec3 vWorld;
  varying vec3 vTint;
  varying vec2 vFx;
  varying float vSeed;
  varying float vTone;

  void main() {
    vLocal = position;
    vNormalL = normal;
    mat4 im = instanceMatrix;
    vec3 sc = vec3(length(im[0].xyz), length(im[1].xyz), length(im[2].xyz));
    vScale = sc;
    vec4 world = modelMatrix * im * vec4(position, 1.0);
    vWorld = world.xyz;
    vec4 mv = viewMatrix * world;
    vViewPos = mv.xyz;
    // корректная нормаль при неравномерном масштабе: R * S^-1 * n
    vec3 n = mat3(modelMatrix) * (mat3(im) * (normal / max(sc * sc, vec3(1e-6))));
    vNormalW = n / max(length(n), 1e-6);
    #ifdef USE_INSTANCING_COLOR
      vTint = instanceColor;
    #else
      vTint = vec3(1.0);
    #endif
    vFx = aFx;
    vSeed = aSeed;
    vTone = aTone;
    gl_Position = projectionMatrix * mv;
  }
`

const blockFragment = /* glsl */ `
  uniform float uTime;
  uniform vec3 uNeon;
  uniform vec3 uLight;
  uniform float uHover;
  uniform float uDim;
  uniform float uBoot;
  uniform float uSide;
  uniform float uSeed;
  varying vec3 vLocal;
  varying vec3 vScale;
  varying vec3 vNormalW;
  varying vec3 vNormalL;
  varying vec3 vViewPos;
  varying vec3 vWorld;
  varying vec3 vTint;
  varying vec2 vFx;
  varying float vSeed;
  varying float vTone;
  ${common}

  const vec3 STEEL = vec3(0.0105, 0.0135, 0.0205);
  const vec3 STEEL_HI = vec3(0.05, 0.066, 0.1);
  const vec3 GLASS = vec3(0.0016, 0.0022, 0.0042);
  const vec3 FORM = vec3(0.018, 0.023, 0.036);
  const float TOWER_H = ${TOWER_TOP.toFixed(3)};
  /** Ширина отсека панели и число столбцов LED в нём */
  const float BAY = 0.97;
  const float BAY_COLS = 6.0;

  // Яркость LED-ячейки. g — координаты в ячейках, w — размер пикселя в ячейках.
  // По половине столбцов вверх бегут потоки данных: яркая голова и гаснущий хвост,
  // остальные ячейки тихо горят и изредка вспыхивают
  float ledCell(vec2 g, vec2 w, float sd, float act, float wave) {
    vec2 id = floor(g);
    vec2 f = fract(g);
    float colRnd = hash(id.x * 12.9898 + sd);
    float cell = hash2(id + sd);
    float exists = step(0.3, cell);
    float stream = step(0.42, hash(id.x * 7.31 + sd * 1.7));
    float len = 8.0 + colRnd * 16.0;
    float speed = (0.09 + colRnd * 0.22) * (1.0 + act * 1.6);
    float ph = fract(uTime * speed + colRnd * 7.0 - id.y / len);
    float tail = 1.0 - ph;
    tail = tail * tail * tail * tail;
    float head = step(ph * len, 1.0);
    float idle = 0.07 + 0.3 * step(0.88, cell);
    float blink = step(0.982, hash2(vec2(id.x * 3.1 + floor(uTime * 5.0), id.y + sd)));
    float b = exists * (idle + stream * tail * (0.75 + 0.9 * wave + 0.7 * act)) + stream * head * 0.9 + blink * 0.7;
    vec2 m = smoothstep(vec2(0.13), vec2(0.13) + w, f) * (1.0 - smoothstep(vec2(0.8) - w, vec2(0.8), f));
    return b * m.x * m.y;
  }

  void main() {
    // всё, что ниже пола, не рисуется: башни уходят в пол и вырастают из него
    float hy = vWorld.y * uSide;
    if (hy < -0.004) discard;

    int tone = int(vTone + 0.5);
    vec3 n = vNormalW / max(length(vNormalW), 1e-5);
    vec3 toCam = cameraPosition - vWorld;
    float ndv = abs(dot(n, toCam / max(length(toCam), 1e-4)));
    float fres = 1.0 - ndv;
    fres = fres * fres * fres;
    bool side = abs(vNormalL.y) < 0.5;
    bool xFace = abs(vNormalL.x) > 0.5;
    float form = clamp(vFx.y, 0.0, 1.0);
    float glow = max(vFx.x, 0.0);
    vec3 neon = uNeon * vTint;
    float act = uHover;
    float edge = edgeMask(vLocal, vScale, 0.012);

    // координаты боковой грани в единицах сцены: fu вдоль грани, fv по высоте
    float fu = xFace ? vLocal.z * vScale.z : vLocal.x * vScale.x;
    float fv = vLocal.y * vScale.y;
    float hu = 0.5 * (xFace ? vScale.z : vScale.x);
    float hv = 0.5 * vScale.y;
    float faceId = (xFace ? 1.0 : 0.0) + (vNormalL.x + vNormalL.z > 0.0 ? 2.0 : 0.0);
    // производные считаются до ветвлений
    float aa = max(fwidth(fu), fwidth(fv)) * 1.2 + 1e-5;
    vec2 g = vec2(fu / (BAY / BAY_COLS) + 64.0, (fv + hv) / 0.078 + 16.0);
    vec2 gw = fwidth(g);

    // включение башни: волна света от цоколя к мачте
    float boot = smoothstep(0.0, 0.14, uBoot * 1.14 - hy / TOWER_H);

    // ключевой свет: грани к свету светлее; в скользящих углах отражается дымка горизонта
    float key = clamp(dot(n, uLight) * 0.5 + 0.5, 0.0, 1.0);
    vec3 steel = STEEL * (0.3 + 1.25 * key * key) + uFogColor * fres * 0.8;

    vec3 c = steel;
    vec3 em = vec3(0.0);
    float rimK = 1.0;

    if (tone == 0) {
      // вычислительный блок: тёмная броня и стеклянная панель с LED-матрицей
      if (side) {
        // свет из прорезей ядра ложится на кромки блока
        float spill = exp(-(hv - fv) * 4.5) + exp(-(hv + fv) * 4.5);
        c += neon * spill * 0.09 * boot;
        float du = hu - 0.26 - abs(fu);
        float dv = hv - 0.15 - abs(fv);
        float inner = min(du, dv);
        float panel = smoothstep(0.0, aa, inner);
        // фаска вокруг стекла ловит свет, под ней тонкая неоновая нить
        float bezel = 1.0 - smoothstep(0.0, 0.022 + aa, abs(inner + 0.02));
        float rim = 1.0 - smoothstep(0.006, 0.006 + aa, abs(inner - 0.035));

        // отсеки: стойки с платами, между ними тёмные перегородки
        float bayF = fract(fu / BAY);
        float bayEdge = min(bayF, 1.0 - bayF) * BAY;
        float inBay = smoothstep(0.055, 0.055 + aa, bayEdge);

        // LED-матрица. Чем дальше башня, тем крупнее ячейки: они не мельче ~2,5 пикселя
        // и не превращаются в рябь; между размерами плавный переход
        float sd = uSeed * 37.0 + faceId * 11.0 + floor(vSeed * 64.0);
        float wave = smoothstep(0.5, 1.0, sin(hy * 0.8 - uTime * 1.7 + uSeed * 6.0));
        float lv = max(0.0, log2(max(gw.y, 1e-4) * 2.5));
        float l0 = floor(lv);
        float k0 = exp2(-l0);
        float ledA = ledCell(g * k0, gw * k0, sd, act, wave);
        float ledB = ledCell(g * k0 * 0.5, gw * k0 * 0.5, sd + 3.0, act, wave);
        float led = mix(ledA, ledB, smoothstep(0.3, 0.7, lv - l0));

        // строка состояния внизу панели и бегущий по ней огонь
        float sb = fv + hv - 0.15;
        float strip = 1.0 - smoothstep(0.014, 0.014 + aa, abs(sb - 0.085));
        float run = smoothstep(0.9, 1.0, sin(fu * 2.2 - uTime * 2.4 + uSeed * 3.0 + faceId));
        float ledArea = smoothstep(0.17, 0.17 + aa, sb) * smoothstep(0.0, aa, dv - 0.07);

        vec3 ledCol = mix(neon, vec3(1.0), clamp(led - 0.9, 0.0, 0.45));
        vec3 pe = ledCol * led * (1.25 + 1.2 * wave + 1.2 * act) * ledArea * inBay;
        pe += neon * strip * (0.3 + 2.0 * run);
        // стекло: едва заметный цвет башни внутри и отражение дымки сверху
        vec3 glass = GLASS + neon * 0.006 + uFogColor * (fres * 1.5 + 0.035 * smoothstep(-hv, hv, fv));
        c = mix(c, glass, panel);
        c += STEEL_HI * bezel * (0.35 + 0.65 * key) * (1.0 - panel);
        em += pe * panel * boot;
        em += neon * rim * panel * 0.3 * boot * (0.5 + 0.8 * act);
      }
    } else if (tone == 1) {
      // тёмный металл: цоколь, крышка, передатчик, мачта
      c = steel * 0.85;
      if (side && hu > 1.2) {
        // неоновая кромка на широких плитах
        float line = 1.0 - smoothstep(0.018, 0.018 + aa, abs(fv - hv * 0.3));
        em += neon * line * 0.8 * boot;
      }
    } else if (tone == 2) {
      // ядро: свет в прорезях между блоками
      float pulse = 0.5 + 0.5 * sin(fu * 2.6 - uTime * 2.2 + hy * 1.7 + uSeed * 5.0);
      float flick = 0.92 + 0.08 * sin(uTime * 9.0 + hy * 3.0);
      c = neon * 0.05;
      em = mix(neon, vec3(1.0), 0.13) * (1.25 + 1.25 * pulse * pulse + 1.6 * act) * flick * boot;
      rimK = 0.0;
    } else if (tone == 3) {
      // сплошной неон: пакеты данных, рамка, огонь на мачте
      c = neon * 0.08;
      em = mix(neon, vec3(1.0), 0.18) * (1.1 + glow * 1.4 + act * 0.8) * boot;
      rimK = 0.0;
    } else {
      // угловая стойка: металл и неоновая жила, по которой бегут импульсы
      c = steel * 0.9;
      if (side) {
        float strip = 1.0 - smoothstep(0.024, 0.024 + aa, abs(fu));
        float p = smoothstep(0.86, 1.0, sin(hy * 1.15 - uTime * 3.4 + faceId * 1.7 + uSeed * 9.0));
        em += neon * strip * (0.4 + 2.8 * p + 0.9 * act) * boot;
      }
    }

    // рёбра ловят свет: металл с фаской
    c += STEEL_HI * edge * (0.25 + 0.75 * key) * rimK;
    c += em;

    // блок формации продукта: тёмное стекло, заливка цветом по «свечению», светлые рёбра
    if (form > 0.0) {
      float fill = clamp(glow, 0.0, 1.6);
      vec3 fc = FORM * (0.35 + 1.1 * key) + neon * (0.1 + 1.3 * fill) + uFogColor * fres;
      fc += mix(neon, vec3(1.0), 0.25) * edge * (0.3 + 0.9 * fill);
      c = mix(c, fc, form);
    }

    // соседние башни при наведении уходят в тень
    c *= 1.0 - uDim * 0.8;
    // отражение в полу: темнее и гаснет с высотой
    if (uSide < 0.0) {
      // блоки, улетевшие в формацию продукта, в полу не отражаются: формация парит высоко
      if (form > 0.3) discard;
      c *= 0.72 * exp(-hy * 0.1);
    }
    c = applyFog(c, vViewPos);
    gl_FragColor = vec4(c, 1.0);
    #include <colorspace_fragment>
  }
`

export type BlockMaterial = ShaderMaterial & {
  uniforms: {
    uTime: U<number>
    uNeon: U<Color>
    uLight: U<Vector3>
    uHover: U<number>
    uDim: U<number>
    uBoot: U<number>
    uSide: U<number>
    uSeed: U<number>
    uFogColor: U<Color>
    uFogNear: U<number>
    uFogFar: U<number>
  }
}

/** side: 1 — сама башня, -1 — её отражение в полу */
export function createBlockMaterial(neon: string, seed: number, side: 1 | -1 = 1): BlockMaterial {
  return new ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uNeon: { value: new Color(neon) },
      uLight: { value: LIGHT_DIR.clone() },
      uHover: { value: 0 },
      uDim: { value: 0 },
      uBoot: { value: 1 },
      uSide: { value: side },
      uSeed: { value: seed },
      ...fogUniforms(),
    },
    vertexShader: blockVertex,
    fragmentShader: blockFragment,
  }) as BlockMaterial
}

/* ------------------------------------------------------------------ */
/* Небо: тёмный зенит и дымка у горизонта. Сфера стоит вокруг камеры    */
/* ------------------------------------------------------------------ */

export function createSkyMaterial() {
  return new ShaderMaterial({
    uniforms: {
      uZenith: { value: new Color(BG) },
      uHaze: { value: new Color(HAZE) },
      uGlow: { value: new Color(BRAND).multiplyScalar(0.26) },
      uGlowOn: { value: 1 },
    },
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        vDir = position;
        vec4 p = projectionMatrix * viewMatrix * vec4(cameraPosition + position, 1.0);
        gl_Position = p.xyww;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uZenith;
      uniform vec3 uHaze;
      uniform vec3 uGlow;
      uniform float uGlowOn;
      varying vec3 vDir;
      void main() {
        // симметрично вниз: под зеркальным полом то же небо
        float len = max(length(vDir), 1e-4);
        float h = abs(vDir.y) / len;
        vec3 c = mix(uHaze, uZenith, smoothstep(0.0, 0.22, h));
        // зарево за башнями: ярче в глубине сцены, по сторонам сходит на нет
        float lenXZ = max(length(vDir.xz), 1e-4);
        float deep = smoothstep(-0.35, 1.0, -vDir.z / lenXZ);
        c += uGlow * uGlowOn * (exp(-h * 16.0) * 0.5 + exp(-h * 90.0) * 0.9) * (0.35 + 0.65 * deep);
        gl_FragColor = vec4(c, 1.0);
        #include <colorspace_fragment>
      }
    `,
    side: BackSide,
    depthTest: false,
    depthWrite: false,
  })
}

/* ------------------------------------------------------------------ */
/* Пол: тёмное зеркало с сеткой до горизонта. Под башнями пятна света,  */
/* вокруг цоколей контуры, между башнями трассы с бегущими импульсами   */
/* ------------------------------------------------------------------ */

const floorVertex = /* glsl */ `
  varying vec3 vWorld;
  varying vec3 vViewPos;
  void main() {
    vec4 world = modelMatrix * vec4(position, 1.0);
    vWorld = world.xyz;
    vec4 mv = viewMatrix * world;
    vViewPos = mv.xyz;
    gl_Position = projectionMatrix * mv;
  }
`

/** Сколько пятен света под объектами: четыре башни и формация продукта */
export const FLOOR_POOLS = 5
export const FLOOR_EDGES = 6

const floorFragment = /* glsl */ `
  uniform float uTime;
  uniform float uAlpha;
  uniform vec3 uGrid;
  uniform vec2 uPoolPos[${FLOOR_POOLS}];
  uniform vec3 uPoolCol[${FLOOR_POOLS}];
  uniform float uPoolOn[${FLOOR_POOLS}];
  uniform float uHover[4];
  uniform vec2 uEdgeA[${FLOOR_EDGES}];
  uniform vec2 uEdgeB[${FLOOR_EDGES}];
  uniform vec3 uEdgeCA[${FLOOR_EDGES}];
  uniform vec3 uEdgeCB[${FLOOR_EDGES}];
  uniform float uEdgeOn[${FLOOR_EDGES}];
  varying vec3 vWorld;
  varying vec3 vViewPos;
  ${common}

  const vec3 FLOOR = vec3(0.0018, 0.0026, 0.005);

  // отрезок a→b: расстояние до него и параметр вдоль 0..1
  vec2 seg(vec2 p, vec2 a, vec2 b) {
    vec2 ab = b - a;
    float t = clamp(dot(p - a, ab) / max(dot(ab, ab), 1e-4), 0.0, 1.0);
    return vec2(length(p - a - ab * t), t);
  }

  void main() {
    vec2 p = vWorld.xz;
    vec3 c = FLOOR;

    // сетка: мелкий шаг 2, крупный 10; вдали мелкая растворяется, чтобы не рябить
    vec2 fw = fwidth(p);
    float fwm = max(fw.x, fw.y);
    vec2 g1 = abs(fract(p / 2.0 - 0.5) - 0.5) * 2.0;
    vec2 g2 = abs(fract(p / 10.0 - 0.5) - 0.5) * 10.0;
    float minor = (1.0 - smoothstep(0.0, fwm * 1.2, min(g1.x, g1.y))) * clamp(1.0 - fwm * 1.6, 0.0, 1.0);
    float major = (1.0 - smoothstep(0.0, fwm * 1.4, min(g2.x, g2.y))) * clamp(1.0 - fwm * 0.32, 0.0, 1.0);
    c += uGrid * (minor * 0.32 + major * 0.8);

    // пятна света и контуры под башнями
    for (int i = 0; i < ${FLOOR_POOLS}; i++) {
      vec2 q = p - uPoolPos[i];
      float d2 = dot(q, q);
      float on = uPoolOn[i];
      c += uPoolCol[i] * on * (exp(-d2 / 26.0) * 0.1 + exp(-d2 / 170.0) * 0.03);
      if (i < 4) {
        float bd = max(abs(q.x), abs(q.y));
        float hv = uHover[i];
        float ring = lineAA(abs(bd - 3.75), 0.02) * 0.8 + lineAA(abs(bd - 4.55), 0.012) * 0.35;
        // при наведении от цоколя расходится «пинг»
        float ping = fract(uTime * 0.45);
        ring += lineAA(abs(bd - (3.75 + ping * 3.4)), 0.02) * (1.0 - ping) * 1.4 * hv;
        c += uPoolCol[i] * on * ring * (0.75 + 1.3 * hv);
      }
    }

    // трассы между башнями: две жилы и бегущие по ним импульсы
    for (int e = 0; e < ${FLOOR_EDGES}; e++) {
      vec2 a = uEdgeA[e];
      vec2 b = uEdgeB[e];
      vec2 ab = b - a;
      float L = max(length(ab), 1e-3);
      vec2 perp = vec2(-ab.y, ab.x) / L;
      float on = uEdgeOn[e];
      for (int k = 0; k < 2; k++) {
        float o = (float(k) - 0.5) * 0.5;
        vec2 s = seg(p, a + perp * o, b + perp * o);
        float line = lineAA(s.x, 0.018);
        vec3 tc = mix(uEdgeCA[e], uEdgeCB[e], s.y);
        float dir = k == 0 ? 1.0 : -1.0;
        float ph = fract(s.y * L / 5.5 * dir - uTime * 0.55 + float(e) * 0.37 + float(k) * 0.5);
        float pulse = smoothstep(0.0, 0.05, ph) * (1.0 - smoothstep(0.05, 0.3, ph));
        c += tc * on * (line * 0.22 + lineAA(s.x, 0.04) * pulse * 1.5);
      }
    }

    float fog = smoothstep(uFogNear, uFogFar, length(vViewPos));
    c = mix(c, uFogColor, fog);
    // пол полупрозрачный: сквозь него видно зеркальные копии башен и потоков
    gl_FragColor = vec4(c, mix(uAlpha, 1.0, fog));
    #include <colorspace_fragment>
  }
`

/** Пары башен: между каждой парой идут потоки данных и трасса на полу */
export function towerPairs() {
  const pairs: [number, number][] = []
  for (let a = 0; a < 4; a++) for (let b = a + 1; b < 4; b++) pairs.push([a, b])
  return pairs
}

/**
 * Пол. towers и neons — положения и цвета башен (на странице продукта их нет).
 * Последнее пятно света — под формацией продукта
 */
export function createFloorMaterial(towers: Vector3[], neons: string[], inset: number) {
  const cols = Array.from({ length: FLOOR_POOLS }, (_, i) => new Color(neons[i] ?? "#000000"))
  const pos = Array.from({ length: FLOOR_POOLS }, (_, i) =>
    towers[i] ? new Vector2(towers[i].x, towers[i].z) : new Vector2(0, 0),
  )
  const pairs = towers.length === 4 ? towerPairs() : []
  const edge = (k: number, end: 0 | 1) => {
    const pair = pairs[k]
    if (!pair) return new Vector2(0, 0)
    const A = towers[pair[0]]
    const B = towers[pair[1]]
    const d = new Vector2(B.x - A.x, B.z - A.z).normalize()
    // от кромки цоколя до кромки цоколя
    const r = inset / Math.max(Math.abs(d.x), Math.abs(d.y))
    return end === 0
      ? new Vector2(A.x + d.x * r, A.z + d.y * r)
      : new Vector2(B.x - d.x * r, B.z - d.y * r)
  }
  const range = Array.from({ length: FLOOR_EDGES }, (_, k) => k)
  return new ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uAlpha: { value: 0.6 },
      uGrid: { value: new Color(BRAND).multiplyScalar(0.2) },
      uPoolPos: { value: pos },
      uPoolCol: { value: cols },
      uPoolOn: { value: new Array<number>(FLOOR_POOLS).fill(0) },
      uHover: { value: [0, 0, 0, 0] },
      uEdgeA: { value: range.map((k) => edge(k, 0)) },
      uEdgeB: { value: range.map((k) => edge(k, 1)) },
      uEdgeCA: { value: range.map((k) => (pairs[k] ? cols[pairs[k][0]] : new Color(0))) },
      uEdgeCB: { value: range.map((k) => (pairs[k] ? cols[pairs[k][1]] : new Color(0))) },
      uEdgeOn: { value: new Array<number>(FLOOR_EDGES).fill(0) },
      ...fogUniforms(),
    },
    vertexShader: floorVertex,
    fragmentShader: floorFragment,
    transparent: true,
    depthWrite: false,
  })
}

/* ------------------------------------------------------------------ */
/* Потоки данных между башнями: светящиеся нити, по ним летят пакеты.   */
/* Лента всегда развёрнута к камере и не тоньше ~1,5 пикселя            */
/* ------------------------------------------------------------------ */

const linkVertex = /* glsl */ `
  attribute vec3 aTangent;
  attribute vec4 aLane;    // путь вдоль нити, сторона ленты (-1 / 1), длина нити, скорость
  attribute vec3 aEnds;    // башня-источник, башня-приёмник, случайное
  uniform float uPx;       // размер пикселя на единичной дальности
  uniform float uWidth;
  uniform float uHover[4];
  uniform float uPower[4];
  uniform float uAnyHover;
  uniform vec3 uNeons[4];
  varying vec3 vViewPos;
  varying vec3 vColor;
  varying vec4 vLane;
  varying float vSeed;
  varying float vGain;
  varying float vWorldY;

  void main() {
    vec4 world = modelMatrix * vec4(position, 1.0);
    vWorldY = world.y;
    vec4 mv = viewMatrix * world;
    vec3 tv = mat3(viewMatrix) * (mat3(modelMatrix) * aTangent);
    vec3 sd = cross(tv, mv.xyz);
    float l = length(sd);
    sd = l > 1e-5 ? sd / l : vec3(0.0, 1.0, 0.0);
    float w = max(uWidth, -mv.z * uPx * 0.95);
    mv.xyz += sd * aLane.y * w;
    vViewPos = mv.xyz;
    int a = int(aEnds.x + 0.5);
    int b = int(aEnds.y + 0.5);
    vColor = uNeons[a];
    vLane = aLane;
    vSeed = aEnds.z;
    // поток виден, когда обе башни стоят и включены; у наведённой башни потоки ярче,
    // остальные уходят в тень
    float hv = max(uHover[a], uHover[b]);
    vGain = uPower[a] * uPower[b] * mix(1.0, 0.22 + 1.7 * hv, uAnyHover);
    gl_Position = projectionMatrix * mv;
  }
`

const linkFragment = /* glsl */ `
  uniform float uTime;
  uniform float uSide;
  varying vec3 vViewPos;
  varying vec3 vColor;
  varying vec4 vLane;
  varying float vSeed;
  varying float vGain;
  varying float vWorldY;
  ${common}

  void main() {
    float hy = vWorldY * uSide;
    if (hy < 0.0) discard;
    float s = vLane.x;
    float L = vLane.z;
    float across = abs(vLane.y);
    float core = 1.0 - across * across;
    // у портов нить и пакеты плавно гаснут
    float ends = smoothstep(0.0, 0.9, s) * smoothstep(0.0, 0.9, L - s);

    // пакеты: серии «битов» летят от источника к приёмнику
    float x = s / 5.4 - uTime * vLane.w / 5.4 + vSeed * 23.0;
    float bi = floor(x);
    float bf = fract(x);
    float busy = step(0.34, hash(bi * 7.13 + vSeed * 31.0));
    float env = smoothstep(0.0, 0.75, bf) * (1.0 - smoothstep(0.93, 1.0, bf));
    float bits = step(0.38, hash(floor(bf * 12.0) + bi * 3.7 + vSeed * 5.0));
    float head = smoothstep(0.82, 0.93, bf) * (1.0 - smoothstep(0.93, 1.0, bf));
    float packet = busy * (env * mix(0.35, 1.0, bits) + head * 1.6);

    vec3 c = vColor * (0.13 + packet * 2.0) + vec3(1.0) * head * busy * 0.6;
    c *= core * ends * vGain;
    if (uSide < 0.0) c *= 0.5 * exp(-hy * 0.1);
    c *= 1.0 - smoothstep(uFogNear, uFogFar, length(vViewPos));
    gl_FragColor = vec4(c, 1.0);
    #include <colorspace_fragment>
  }
`

export function createLinkMaterial(neons: string[], side: 1 | -1 = 1) {
  return new ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uPx: { value: 0.001 },
      uWidth: { value: 0.042 },
      uSide: { value: side },
      uNeons: { value: neons.map((c) => new Color(c)) },
      uHover: { value: [0, 0, 0, 0] },
      uPower: { value: [0, 0, 0, 0] },
      uAnyHover: { value: 0 },
      ...fogUniforms(),
    },
    vertexShader: linkVertex,
    fragmentShader: linkFragment,
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
    side: DoubleSide,
  })
}

/* ------------------------------------------------------------------ */
/* Пылинки данных: редкие огоньки медленно всплывают в пространстве     */
/* ------------------------------------------------------------------ */

export function createDustMaterial() {
  return new ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uScale: { value: 600 },
      uColor: { value: new Color("#6f95ff") },
      uOn: { value: 1 },
      ...fogUniforms(),
    },
    vertexShader: /* glsl */ `
      attribute vec4 aDrift;   // скорость всплытия, фаза, размер, высота слоя
      uniform float uTime;
      uniform float uScale;
      varying float vAlpha;
      void main() {
        vec3 p = position;
        p.y = mod(position.y + uTime * aDrift.x, aDrift.w) + 0.3;
        p.x += sin(uTime * 0.21 + aDrift.y * 6.28) * 0.6;
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        float d = max(-mv.z, 0.5);
        gl_PointSize = clamp(aDrift.z * uScale / d, 1.0, 5.0);
        // у пола и под потолком слоя огоньки гаснут; мерцание у каждого своё
        float edge = smoothstep(0.3, 2.0, p.y) * (1.0 - smoothstep(aDrift.w - 3.0, aDrift.w, p.y));
        float tw = 0.55 + 0.45 * sin(uTime * (0.6 + aDrift.y * 1.7) + aDrift.y * 40.0);
        vAlpha = edge * tw * (1.0 - smoothstep(60.0, 150.0, d)) * smoothstep(2.0, 9.0, d);
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor;
      uniform float uOn;
      varying float vAlpha;
      void main() {
        vec2 q = gl_PointCoord * 2.0 - 1.0;
        float a = (1.0 - smoothstep(0.2, 1.0, dot(q, q))) * vAlpha * uOn;
        gl_FragColor = vec4(uColor * a * 0.6, 1.0);
        #include <colorspace_fragment>
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
  })
}

/* ------------------------------------------------------------------ */
/* Плоскость лазерного сканирования (KOLOKO): тонкая сетка и рамка      */
/* ------------------------------------------------------------------ */

export function createScanMaterial(color: string) {
  return new ShaderMaterial({
    uniforms: {
      uColor: { value: new Color(color) },
      uIntensity: { value: 0 },
      uTime: { value: 0 },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor;
      uniform float uIntensity;
      uniform float uTime;
      varying vec2 vUv;
      void main() {
        vec2 p = vUv * 2.0 - 1.0;
        vec2 g = abs(fract(vUv * 18.0) - 0.5);
        vec2 ga = fwidth(vUv * 18.0);
        float grid = 1.0 - smoothstep(0.0, max(ga.x, ga.y) * 1.2, min(g.x, g.y));
        float box = max(abs(p.x), abs(p.y));
        float ba = fwidth(box);
        float border = 1.0 - smoothstep(0.004, 0.004 + ba * 1.5, abs(box - 0.97));
        float fill = 0.07 * (1.0 - box);
        float a = (grid * 0.22 + border * 1.2 + fill) * uIntensity * (1.0 - smoothstep(0.985, 1.0, box));
        if (a < 0.003) discard;
        gl_FragColor = vec4(uColor * a, 1.0);
        #include <colorspace_fragment>
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
    side: DoubleSide,
  })
}
