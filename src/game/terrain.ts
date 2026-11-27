import * as THREE from 'three'
import { fbm, mulberry32, smoothstep } from './noise'

export const WORLD_SIZE = 170
export const HALF_WORLD = WORLD_SIZE / 2
export const WATER_LEVEL = -1.35

export function terrainHeight(x: number, z: number) {
  const radius = Math.hypot(x, z)
  const flatten = smoothstep(5, 24, radius)
  const base = (fbm(x * 0.021, z * 0.021, 5) * 7.4 - 3.1) * flatten
  const detail = fbm(x * 0.085 + 19, z * 0.085 - 7, 3) * 1.35
  const rim = smoothstep(36, HALF_WORLD, radius) * 13.5
  const ridge = Math.pow(Math.abs(fbm(x * 0.013 - 11, z * 0.013 + 6, 3) * 2 - 1), 1.7) * 7.5 * flatten
  const basin = Math.exp(-((x + 3) ** 2 + (z - 4) ** 2) / 620) * 2.4
  return base + detail + rim + ridge - basin - 0.6
}

export function createTerrainGeometry() {
  const geometry = new THREE.PlaneGeometry(WORLD_SIZE, WORLD_SIZE, 150, 150)
  geometry.rotateX(-Math.PI / 2)
  const positions = geometry.attributes.position as THREE.BufferAttribute
  const colors = new Float32Array(positions.count * 3)
  const shallow = new THREE.Color('#294f52')
  const moss = new THREE.Color('#2f6b58')
  const grass = new THREE.Color('#4d8660')
  const stone = new THREE.Color('#66717d')
  const high = new THREE.Color('#b9c8d4')
  const color = new THREE.Color()

  for (let i = 0; i < positions.count; i += 1) {
    const x = positions.getX(i)
    const z = positions.getZ(i)
    const y = terrainHeight(x, z)
    positions.setY(i, y)

    const variation = fbm(x * 0.14 + 40, z * 0.14 + 12, 2)
    if (y < WATER_LEVEL + 0.4) {
      color.copy(shallow).lerp(moss, smoothstep(WATER_LEVEL - 1.5, WATER_LEVEL + 0.4, y))
    } else if (y < 2.2) {
      color.copy(moss).lerp(grass, smoothstep(WATER_LEVEL, 2.2, y))
    } else if (y < 7.5) {
      color.copy(grass).lerp(stone, smoothstep(2.2, 7.5, y))
    } else {
      color.copy(stone).lerp(high, smoothstep(7.5, 15, y))
    }
    color.multiplyScalar(0.88 + variation * 0.24)
    colors[i * 3] = color.r
    colors[i * 3 + 1] = color.g
    colors[i * 3 + 2] = color.b
  }

  positions.needsUpdate = true
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3))
  geometry.computeVertexNormals()
  return geometry
}

type ScatterItem = {
  position: [number, number, number]
  rotation: number
  scale: number
  tint: number
}

function createScatter() {
  const random = mulberry32(20261128)
  const trees: ScatterItem[] = []
  const rocks: ScatterItem[] = []
  const grass: ScatterItem[] = []
  const crystals: ScatterItem[] = []

  const placeable = (x: number, z: number, minRadius: number) => {
    const radius = Math.hypot(x, z)
    return radius > minRadius && radius < HALF_WORLD - 8 && terrainHeight(x, z) > WATER_LEVEL + 0.7
  }

  for (let i = 0; i < 520 && trees.length < 130; i += 1) {
    const x = (random() * 2 - 1) * (HALF_WORLD - 10)
    const z = (random() * 2 - 1) * (HALF_WORLD - 10)
    if (!placeable(x, z, 15) || terrainHeight(x, z) > 11) continue
    trees.push({
      position: [x, terrainHeight(x, z), z],
      rotation: random() * Math.PI * 2,
      scale: 0.75 + random() * 0.8,
      tint: random(),
    })
  }

  for (let i = 0; i < 420 && rocks.length < 95; i += 1) {
    const x = (random() * 2 - 1) * (HALF_WORLD - 6)
    const z = (random() * 2 - 1) * (HALF_WORLD - 6)
    if (!placeable(x, z, 9)) continue
    rocks.push({
      position: [x, terrainHeight(x, z), z],
      rotation: random() * Math.PI * 2,
      scale: 0.45 + random() * 1.5,
      tint: random(),
    })
  }

  for (let i = 0; i < 900 && grass.length < 320; i += 1) {
    const x = (random() * 2 - 1) * 62
    const z = (random() * 2 - 1) * 62
    if (!placeable(x, z, 6) || terrainHeight(x, z) > 8) continue
    grass.push({
      position: [x, terrainHeight(x, z), z],
      rotation: random() * Math.PI * 2,
      scale: 0.5 + random() * 0.9,
      tint: random(),
    })
  }

  for (let i = 0; i < 260 && crystals.length < 26; i += 1) {
    const angle = random() * Math.PI * 2
    const distance = 17 + random() * 48
    const x = Math.cos(angle) * distance
    const z = Math.sin(angle) * distance
    if (!placeable(x, z, 16)) continue
    crystals.push({
      position: [x, terrainHeight(x, z) + 0.9, z],
      rotation: random() * Math.PI * 2,
      scale: 0.7 + random() * 1.1,
      tint: random(),
    })
  }

  return { trees, rocks, grass, crystals }
}

export const scatter = createScatter()

export function spawnPoint() {
  return [0, terrainHeight(0, 14) + 2.2, 14] as [number, number, number]
}

export function enemyPoint(index: number) {
  const locations: [number, number][] = [
    [-13, -6],
    [16, -9],
    [-24, 18],
    [26, 22],
  ]
  const [x, z] = locations[index % locations.length]
  return [x, terrainHeight(x, z) + 2.4, z] as [number, number, number]
}
