import { useEffect, useMemo } from 'react'
import { useFrame } from '@react-three/fiber'
import * as THREE from 'three'
import { smoothstep } from './noise'
import { HALF_WORLD, terrainFlow, terrainHeight, terrainNormal, WORLD_SIZE } from './terrain'

export const CHUNK = 128
const CHUNKS = WORLD_SIZE / CHUNK
const LODS = [64, 32, 16, 8] // segments per chunk side
const LOD_DIST = [220, 480, 900]

const C = (h: string) => new THREE.Color(h)
const SAND = C('#e6d6a4')
const MEADOW = C('#8fc45a')
const LUSH = C('#5aa548')
const FOREST = C('#3f7d3e')
const DRY = C('#b9c260')
const ROCK = C('#8f877a')
const CLIFF = C('#6d6a66')
const SNOW = C('#f2f6fb')
const WET = C('#4f7f6a')

const _c = new THREE.Color()
const _n = new THREE.Vector3()
function groundColor(x: number, y: number, z: number, n: THREE.Vector3) {
  const slope = 1 - n.y
  const patch = Math.sin(x * 0.021 + Math.sin(z * 0.017) * 2.2) * 0.5 + 0.5
  const patch2 = Math.sin(z * 0.043 - Math.cos(x * 0.031) * 1.7) * 0.5 + 0.5
  _c.copy(LUSH).lerp(MEADOW, patch).lerp(DRY, smoothstep(0.65, 1, patch2) * 0.6)
  _c.lerp(FOREST, smoothstep(0.55, 0.9, 1 - patch) * 0.7)
  const flow = Math.min(1, Math.log1p(terrainFlow(x, z)) / 7)
  _c.lerp(WET, smoothstep(0.45, 0.9, flow) * 0.6)
  _c.lerp(SAND, smoothstep(3.2, 1.2, y))
  _c.lerp(ROCK, smoothstep(0.22, 0.42, slope))
  _c.lerp(CLIFF, smoothstep(0.45, 0.7, slope))
  _c.lerp(SNOW, smoothstep(118, 140, y + n.y * 12) * smoothstep(0.6, 0.3, slope))
  return _c
}

function buildChunk(cx: number, cz: number, seg: number) {
  // (seg+3)^2 grid: the outer ring is clamped to the edge and dropped as a skirt to hide LOD cracks
  const step = CHUNK / seg
  const x0 = -HALF_WORLD + cx * CHUNK
  const z0 = -HALF_WORLD + cz * CHUNK
  const side = seg + 3
  const pos = new Float32Array(side * side * 3)
  const nor = new Float32Array(side * side * 3)
  const col = new Float32Array(side * side * 3)
  let p = 0
  for (let j = -1; j <= seg + 1; j += 1) {
    for (let i = -1; i <= seg + 1; i += 1) {
      const skirt = i < 0 || j < 0 || i > seg || j > seg
      const x = x0 + Math.min(seg, Math.max(0, i)) * step
      const z = z0 + Math.min(seg, Math.max(0, j)) * step
      const y = terrainHeight(x, z)
      terrainNormal(x, z, _n)
      const c = groundColor(x, y, z, _n)
      pos[p] = x
      pos[p + 1] = skirt ? y - step * 1.5 - 2 : y
      pos[p + 2] = z
      nor[p] = _n.x
      nor[p + 1] = _n.y
      nor[p + 2] = _n.z
      col[p] = c.r
      col[p + 1] = c.g
      col[p + 2] = c.b
      p += 3
    }
  }
  const idx = new Uint32Array((side - 1) * (side - 1) * 6)
  let k = 0
  for (let j = 0; j < side - 1; j += 1) {
    for (let i = 0; i < side - 1; i += 1) {
      const a = j * side + i
      const b = a + 1
      const c = a + side
      const d = c + 1
      idx.set([a, c, b, b, c, d], k)
      k += 6
    }
  }
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3))
  g.setAttribute('normal', new THREE.BufferAttribute(nor, 3))
  g.setAttribute('color', new THREE.BufferAttribute(col, 3))
  g.setIndex(new THREE.BufferAttribute(idx, 1))
  g.computeBoundingSphere()
  return g
}

function terrainMaterial() {
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, metalness: 0 })
  m.onBeforeCompile = (shader) => {
    // world-space detail breakup so close-up ground isn't a flat vertex gradient
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWorldP;')
      .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\nvWorldP = (modelMatrix * vec4(transformed, 1.0)).xyz;')
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vWorldP;
        float th(vec2 p){ return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
        float tn(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.-2.*f);
          return mix(mix(th(i),th(i+vec2(1,0)),f.x),mix(th(i+vec2(0,1)),th(i+vec2(1,1)),f.x),f.y); }`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        float dn = tn(vWorldP.xz * 0.9) * 0.5 + tn(vWorldP.xz * 3.7) * 0.3 + tn(vWorldP.xz * 0.13) * 0.2;
        diffuseColor.rgb *= 0.86 + dn * 0.28;`,
      )
  }
  return m
}

type Chunk = { mesh: THREE.Mesh; lod: number; cx: number; cz: number; geos: (THREE.BufferGeometry | null)[] }

export function Terrain() {
  const material = useMemo(terrainMaterial, [])
  const { group, chunks } = useMemo(() => {
    const group = new THREE.Group()
    const chunks: Chunk[] = []
    for (let cz = 0; cz < CHUNKS; cz += 1) {
      for (let cx = 0; cx < CHUNKS; cx += 1) {
        const geos: (THREE.BufferGeometry | null)[] = LODS.map(() => null)
        geos[3] = buildChunk(cx, cz, LODS[3])
        const mesh = new THREE.Mesh(geos[3], material)
        mesh.receiveShadow = true
        mesh.matrixAutoUpdate = false
        group.add(mesh)
        chunks.push({ mesh, lod: 3, cx, cz, geos })
      }
    }
    return { group, chunks }
  }, [material])

  useEffect(
    () => () => {
      for (const c of chunks) c.geos.forEach((g) => g?.dispose())
      material.dispose()
    },
    [chunks, material],
  )

  useFrame(({ camera }) => {
    let builds = 0
    for (const c of chunks) {
      const mx = -HALF_WORLD + (c.cx + 0.5) * CHUNK
      const mz = -HALF_WORLD + (c.cz + 0.5) * CHUNK
      const d = Math.max(0, Math.hypot(camera.position.x - mx, camera.position.z - mz) - CHUNK * 0.5)
      const want = d < LOD_DIST[0] ? 0 : d < LOD_DIST[1] ? 1 : d < LOD_DIST[2] ? 2 : 3
      if (want === c.lod) continue
      if (!c.geos[want]) {
        if (builds >= 2) continue // spread rebuilds across frames to avoid hitches
        c.geos[want] = buildChunk(c.cx, c.cz, LODS[want])
        builds += 1
      }
      c.mesh.geometry = c.geos[want]!
      c.mesh.castShadow = want === 0
      c.lod = want
    }
  })

  return <primitive object={group} />
}
