import * as THREE from 'three'
import { palette } from './palette'

const data = new Uint8Array([
  70, 70, 70, 255,
  140, 140, 140, 255,
  210, 210, 210, 255,
  255, 255, 255, 255,
])

export const toonGradient = new THREE.DataTexture(data, 4, 1, THREE.RGBAFormat)
toonGradient.minFilter = THREE.NearestFilter
toonGradient.magFilter = THREE.NearestFilter
toonGradient.generateMipmaps = false
toonGradient.needsUpdate = true

type ToonMeshProps = {
  geometry: THREE.BufferGeometry
  color: string
  position?: [number, number, number]
  rotation?: [number, number, number]
  scale?: number | [number, number, number]
  emissive?: string
  emissiveIntensity?: number
  outline?: boolean
  outlineScale?: number
  transparent?: boolean
  opacity?: number
  side?: THREE.Side
  castShadow?: boolean
}

export function ToonMesh({
  geometry,
  color,
  position = [0, 0, 0],
  rotation = [0, 0, 0],
  scale = 1,
  emissive = '#000000',
  emissiveIntensity = 0,
  outline = true,
  outlineScale = 1.045,
  transparent = false,
  opacity = 1,
  side = THREE.FrontSide,
  castShadow = true,
}: ToonMeshProps) {
  return (
    <group position={position} rotation={rotation} scale={scale}>
      <mesh geometry={geometry} castShadow={castShadow} receiveShadow>
        <meshToonMaterial
          color={color}
          gradientMap={toonGradient}
          emissive={emissive}
          emissiveIntensity={emissiveIntensity}
          transparent={transparent}
          opacity={opacity}
          side={side}
        />
      </mesh>
      {outline && (
        <mesh geometry={geometry} scale={outlineScale}>
          <meshBasicMaterial color={palette.ink} side={THREE.BackSide} transparent opacity={0.82} depthWrite={false} />
        </mesh>
      )}
    </group>
  )
}
