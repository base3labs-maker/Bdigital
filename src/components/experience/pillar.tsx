"use client"

import { useFrame } from "@react-three/fiber"
import { useEffect, useMemo, useRef } from "react"
import {
  AdditiveBlending,
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  Color,
  DynamicDrawUsage,
  Group,
  InstancedBufferAttribute,
  InstancedMesh,
  LineBasicMaterial,
  type LineSegments,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  PlaneGeometry,
  Quaternion,
  ShaderMaterial,
  Vector3,
} from "three"
import { useExperience } from "@/lib/experience-store"
import type { ProductSlug } from "@/lib/products"
import {
  clamp01,
  easeInOutCubic,
  introBoot,
  introSink,
  PILLAR_HEIGHT,
  PILLAR_POSITIONS,
  SINK_DEPTH,
  smoothstep,
  STAGE,
  TOWER,
  TOWER_BASE,
  TOWER_BODY_TOP,
} from "./config"
import {
  ARPA_SPAN,
  ARPA_TILT,
  createFormation,
  createPillarLayout,
  type Formation,
  K_CELL,
  K_LIFT,
  K_RING,
  K_UPLINK,
  KOLOKO_CELL,
  kolokoScanY,
  kolokoSpin,
  MAX_DELAY,
  UPLINK_H,
} from "./formations"
import { createBlockMaterial, createScanMaterial } from "./materials"
import { dampScalar, sceneState } from "./scene-state"

type PillarProps = {
  index: number
  slug: ProductSlug
  /** Неоновый цвет башни: LED-матрицы, ядро, пакеты данных */
  neon: string
}

type Anim = {
  hover: number
  focus: number
  dim: number
  /** Свои часы башни: при наведении пакеты ускоряются без скачков */
  clock: number
}

const UP = new Vector3(0, 1, 0)

export function Pillar({ index, slug, neon }: PillarProps) {
  const meshRef = useRef<InstancedMesh>(null)
  const mirrorRef = useRef<InstancedMesh>(null)
  const anim = useRef<Anim>({ hover: 0, focus: 0, dim: 0, clock: 0 })

  const data = useMemo(() => {
    const layout = createPillarLayout(101 + index * 977)
    const geometry = new BoxGeometry(1, 1, 1)
    const fx = new InstancedBufferAttribute(new Float32Array(layout.count * 2), 2)
    fx.setUsage(DynamicDrawUsage)
    geometry.setAttribute("aFx", fx)
    geometry.setAttribute("aSeed", new InstancedBufferAttribute(layout.seed, 1))
    geometry.setAttribute("aTone", new InstancedBufferAttribute(layout.tone, 1))
    const seed = 0.17 + index * 0.31
    const material = createBlockMaterial(neon, seed, 1)
    // отражение в полу: те же блоки, зеркально по высоте
    const mirror = createBlockMaterial(neon, seed, -1)
    const formation = createFormation(slug, layout.count)
    return { layout, geometry, fx, material, mirror, formation }
  }, [index, slug, neon])

  // временные объекты — без аллокаций в кадре
  const tmp = useMemo(
    () => ({
      m: new Matrix4(),
      hp: new Vector3(),
      hq: new Quaternion(),
      hs: new Vector3(),
      fp: new Vector3(),
      fq: new Quaternion(),
      fs: new Vector3(),
      pos: new Vector3(),
      quat: new Quaternion(),
      scl: new Vector3(),
      tq: new Quaternion(),
      axis: new Vector3(),
      color: new Color(),
    }),
    [],
  )

  useEffect(() => {
    const mesh = meshRef.current
    const mirror = mirrorRef.current
    if (!mesh) return
    mesh.instanceMatrix.setUsage(DynamicDrawUsage)
    if (data.formation.tint) {
      for (let i = 0; i < data.layout.count; i++) mesh.setColorAt(i, tmp.color.setRGB(1, 1, 1))
      mesh.instanceColor?.setUsage(DynamicDrawUsage)
    }
    if (mirror) {
      // отражение рисует те же экземпляры: общие буферы матриц и цвета
      mirror.instanceMatrix = mesh.instanceMatrix
      mirror.instanceColor = mesh.instanceColor
    }
    return () => {
      data.geometry.dispose()
      data.material.dispose()
      data.mirror.dispose()
    }
  }, [data, tmp])

  useFrame((state, dt) => {
    const mesh = meshRef.current
    if (!mesh) return
    const t = state.clock.elapsedTime
    const a = anim.current
    const { hovered } = useExperience.getState()
    const forced = sceneState.forcedFocus
    const targetFocus = forced === null ? sceneState.focus[index] : forced === index ? 1 : 0
    const maxFocus = Math.max(...sceneState.focus)

    a.hover = dampScalar(a.hover, hovered === index ? 1 : 0, 6, dt)
    a.focus = dampScalar(a.focus, targetFocus, forced === null ? 7 : 1.4, dt)
    // соседние башни гаснут: при наведении — заметно, при фокусе продукта — почти полностью
    const dimTarget = Math.min(
      0.93,
      (hovered !== null && hovered !== index ? 0.5 : 0) + Math.max(0, maxFocus - targetFocus) * 0.95,
    )
    a.dim = dampScalar(a.dim, dimTarget, 5, dt)
    a.clock += dt * (1 + a.hover * 1.6)

    const introT = sceneState.introT
    const boot = introBoot(index, introT)
    for (const material of [data.material, data.mirror]) {
      const u = material.uniforms
      u.uTime.value = t
      u.uHover.value = a.hover
      u.uDim.value = a.dim
      u.uBoot.value = boot
      u.uFogNear.value = sceneState.fogNear
      u.uFogFar.value = sceneState.fogFar
    }

    const L = data.layout
    const F = data.formation
    const base = PILLAR_POSITIONS[index]
    // в режиме продуктов и до загрузочного подъёма башня целиком под полом
    const sink = sceneState.productMode * SINK_DEPTH + introSink(index, introT)
    const f = a.focus
    const hv = a.hover
    const morphing = f > 0.0005
    const shared = sceneState.towers[index]
    shared.hover = hv
    shared.focus = f
    shared.power = (1 - clamp01(sink / 3)) * (1 - smoothstep(0, 0.5, f)) * boot

    const sunk = !morphing && sink > SINK_DEPTH - 0.2
    mesh.visible = !sunk
    if (mirrorRef.current) mirrorRef.current.visible = !sunk
    if (sunk) return
    if (morphing) F.update(t)
    const fxArr = data.fx.array as Float32Array
    const { m, hp, hq, hs, fp, fq, fs, pos, quat, scl, tq, axis, color } = tmp
    const tinted = !!F.tint && !!mesh.instanceColor
    const clock = a.clock
    const railSpan = TOWER_BODY_TOP - TOWER_BASE - 0.7
    const ringSpin = clock * 0.32

    for (let i = 0; i < L.count; i++) {
      const k = L.kind[i]
      const sd = L.seed[i]
      const o3 = i * 3
      const o4 = i * 4
      hp.set(L.home[o3], L.home[o3 + 1], L.home[o3 + 2])
      hs.set(L.scale[o3], L.scale[o3 + 1], L.scale[o3 + 2])
      hq.identity()
      let glow = 0

      // --- движение на месте ---
      if (k === K_CELL) {
        // резерв виден только в формации
        if (!morphing) {
          m.makeScale(0, 0, 0)
          mesh.setMatrixAt(i, m)
          continue
        }
      } else if (k === K_LIFT) {
        // пакет бежит вверх по стойке и растворяется у крышки
        const q = (clock * L.motion[o4 + 2] + L.motion[o4 + 3]) % 1
        hp.y = TOWER_BASE + 0.35 + q * railSpan
        hs.multiplyScalar(smoothstep(0, 0.07, q) * (1 - smoothstep(0.9, 1, q)))
        glow = 0.7
      } else if (k === K_UPLINK) {
        const q = (clock * L.motion[o4 + 2] + L.motion[o4 + 3]) % 1
        const ang = L.motion[o4 + 1] + t * 0.3
        const r = L.motion[o4] * (1 - q * 0.7)
        hp.set(Math.cos(ang) * r, PILLAR_HEIGHT + 0.2 + q * UPLINK_H, Math.sin(ang) * r)
        hs.multiplyScalar((1 - q) * (1 - q) * (1 + hv * 0.5) * smoothstep(0, 0.08, q))
        glow = 0.5
      } else if (k === K_RING) {
        // сторона парящей рамки: рамка медленно вращается и покачивается
        const ang = ringSpin + L.motion[o4] * (Math.PI / 2)
        hp.set(
          Math.cos(ang) * TOWER.ringR,
          PILLAR_HEIGHT + TOWER.ringLift + Math.sin(t * 0.9 + index) * 0.07,
          Math.sin(ang) * TOWER.ringR,
        )
        hq.setFromAxisAngle(UP, -(ang + Math.PI / 2))
        glow = 0.25 + hv * 0.6
      }
      hp.add(base)
      hp.y -= sink

      // --- морфинг в формацию продукта ---
      const p = morphing ? clamp01((f - L.delay[i]) / (1 - MAX_DELAY)) : 0
      let mix = 0
      if (p <= 0) {
        pos.copy(hp)
        quat.copy(hq)
        scl.copy(hs)
      } else {
        const g = F.get(i, t, fp, fq, fs)
        fp.add(STAGE)
        const e = easeInOutCubic(p)
        mix = e
        pos.lerpVectors(hp, fp, e)
        const arc = Math.sin(Math.PI * e)
        pos.y += arc * (1.1 + sd * 1.8)
        quat.slerpQuaternions(hq, fq, e)
        if (e < 1) {
          axis.set(L.axis[o3], L.axis[o3 + 1], L.axis[o3 + 2])
          tq.setFromAxisAngle(axis, arc * Math.PI * (0.5 + sd))
          quat.multiply(tq)
        }
        // тяжёлые блоки башни сжимаются в начале полёта, а не тянутся через всю сцену
        scl.lerpVectors(hs, fs, smoothstep(0, 0.45, e))
        glow = glow * (1 - e) + g * e + arc * 0.55
      }
      if (scl.x < 1e-4 || scl.y < 1e-4 || scl.z < 1e-4) scl.setScalar(0)
      m.compose(pos, quat, scl)
      mesh.setMatrixAt(i, m)
      fxArr[i * 2] = glow
      fxArr[i * 2 + 1] = mix

      if (tinted) {
        if (mix > 0) {
          const tint = F.tint!(i)
          color.setRGB(1 + (tint[0] - 1) * mix, 1 + (tint[1] - 1) * mix, 1 + (tint[2] - 1) * mix)
        } else color.setRGB(1, 1, 1)
        mesh.setColorAt(i, color)
      }
    }
    mesh.instanceMatrix.needsUpdate = true
    data.fx.needsUpdate = true
    if (tinted && mesh.instanceColor) mesh.instanceColor.needsUpdate = true
  })

  return (
    <group>
      <instancedMesh
        ref={mirrorRef}
        args={[data.geometry, data.mirror, data.layout.count]}
        scale-y={-1}
        frustumCulled={false}
      />
      <instancedMesh
        ref={meshRef}
        args={[data.geometry, data.material, data.layout.count]}
        frustumCulled={false}
      />
      <FormationExtras slug={slug} neon={neon} anim={anim} formation={data.formation} />
    </group>
  )
}

type AnimRef = React.RefObject<Anim>

/**
 * Дополнительные элементы формаций: связи нейросети AIRUN, «робот-шлюз» ARPA,
 * сканер KOLOKO. Всё светится поверх тёмной сцены (аддитивное смешивание)
 */
function FormationExtras({
  slug,
  neon,
  anim,
  formation,
}: {
  slug: ProductSlug
  neon: string
  anim: AnimRef
  formation: Formation
}) {
  const group = useRef<Group>(null)
  const meshRef = useRef<Mesh>(null)
  const linesRef = useRef<LineSegments>(null)
  const gateRef = useRef<Group>(null)

  const parts = useMemo(() => {
    if (slug === "koloko") {
      const size = KOLOKO_CELL * 10 + 0.5
      return {
        kind: "scan" as const,
        geometry: new PlaneGeometry(size, size),
        material: createScanMaterial(neon),
      }
    }
    if (slug === "arpa") {
      const material = new MeshBasicMaterial({
        color: neon,
        transparent: true,
        opacity: 0,
        blending: AdditiveBlending,
        depthWrite: false,
      })
      return { kind: "gate" as const, geometry: new BoxGeometry(1, 1, 1), material }
    }
    return null
  }, [slug, neon])

  // связи нейросети: отрезки с цветом в вершинах; яркость связи — сила сигнала
  const lines = useMemo(() => {
    const L = formation.links
    if (!L) return null
    const geometry = new BufferGeometry()
    const position = new BufferAttribute(new Float32Array(L.count * 6), 3)
    const colors = new BufferAttribute(new Float32Array(L.count * 6), 3)
    position.setUsage(DynamicDrawUsage)
    colors.setUsage(DynamicDrawUsage)
    geometry.setAttribute("position", position)
    geometry.setAttribute("color", colors)
    const material = new LineBasicMaterial({
      vertexColors: true,
      transparent: true,
      blending: AdditiveBlending,
      depthWrite: false,
    })
    return { geometry, material, position, colors, rgb: new Color(neon) }
  }, [formation, neon])

  useEffect(
    () => () => {
      parts?.geometry.dispose()
      parts?.material.dispose()
      lines?.geometry.dispose()
      lines?.material.dispose()
    },
    [parts, lines],
  )

  const tmp = useMemo(() => ({ a: new Vector3(), b: new Vector3() }), [])

  useFrame((state) => {
    if (!group.current) return
    const t = state.clock.elapsedTime
    const vis = smoothstep(0.55, 1, anim.current.focus)
    group.current.visible = vis > 0.002
    if (!group.current.visible) return
    if (lines && formation.links && linesRef.current) {
      // повтор update в том же кадре безопасен, а связи не отстают от узлов на кадр
      formation.update(t)
      const L = formation.links
      const pos = lines.position.array as Float32Array
      const col = lines.colors.array as Float32Array
      const { r, g, b } = lines.rgb
      for (let j = 0; j < L.count; j++) {
        const k = L.get(j, tmp.a, tmp.b) * vis * 1.5
        const o = j * 6
        pos[o] = tmp.a.x
        pos[o + 1] = tmp.a.y
        pos[o + 2] = tmp.a.z
        pos[o + 3] = tmp.b.x
        pos[o + 4] = tmp.b.y
        pos[o + 5] = tmp.b.z
        col[o] = col[o + 3] = r * k
        col[o + 1] = col[o + 4] = g * k
        col[o + 2] = col[o + 5] = b * k
      }
      lines.position.needsUpdate = true
      lines.colors.needsUpdate = true
    }
    if (!parts) return
    if (parts.kind === "scan") {
      const mat = parts.material as ShaderMaterial
      mat.uniforms.uIntensity.value = vis
      mat.uniforms.uTime.value = t
      if (meshRef.current) {
        meshRef.current.position.y = kolokoScanY(t)
        meshRef.current.rotation.set(-Math.PI / 2, 0, kolokoSpin(t))
      }
    } else if (parts.kind === "gate") {
      ;(parts.material as MeshBasicMaterial).opacity = vis
      gateRef.current?.scale.setScalar(0.85 + vis * 0.15)
    }
  })

  return (
    <group ref={group} position={STAGE} visible={false}>
      {lines && (
        <lineSegments
          ref={linesRef}
          geometry={lines.geometry}
          material={lines.material}
          frustumCulled={false}
        />
      )}
      {parts?.kind === "scan" && (
        <mesh ref={meshRef} geometry={parts.geometry} material={parts.material} />
      )}
      {parts?.kind === "gate" && (
        <group ref={gateRef}>
          <Gate geometry={parts.geometry} material={parts.material as MeshBasicMaterial} />
        </group>
      )}
    </group>
  )
}

/** Квадратная рамка «робота», через которую хаос превращается в порядок */
function Gate({ geometry, material }: { geometry: BoxGeometry; material: MeshBasicMaterial }) {
  const s = 2.05
  const w = 0.045
  const bars: [number, number, number, number, number, number][] = [
    [0, s, 0, w, w, s * 2 + w],
    [0, -s, 0, w, w, s * 2 + w],
    [0, 0, s, w, s * 2 + w, w],
    [0, 0, -s, w, s * 2 + w, w],
  ]
  return (
    <group quaternion={ARPA_TILT}>
      {bars.map(([x, y, z, sx, sy, sz], i) => (
        <mesh
          key={i}
          geometry={geometry}
          material={material}
          position={[x, y, z]}
          scale={[sx, sy, sz]}
        />
      ))}
      {/* направляющие конвейера */}
      <mesh
        geometry={geometry}
        material={material}
        position={[0, -s, 0]}
        scale={[ARPA_SPAN * 2, w * 0.5, w * 0.5]}
      />
    </group>
  )
}
