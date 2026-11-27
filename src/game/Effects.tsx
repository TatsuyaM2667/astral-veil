import { useEffect, useRef, useState } from 'react'
import { useFrame } from '@react-three/fiber'
import * as THREE from 'three'
import { palette } from './palette'
import { audio } from './audio'
import { runtime } from './runtime'
import { useGameStore } from './store'

export type FxKind = 'slash' | 'impact' | 'burst' | 'pickup' | 'telegraph' | 'projectile' | 'ring'

export type FxEvent = {
  id: number
  kind: FxKind
  position: THREE.Vector3
  direction: THREE.Vector3
  color: string
  scale: number
  damage: number
  life: number
}

type FxOptions = {
  kind: FxKind
  position: THREE.Vector3 | [number, number, number]
  direction?: THREE.Vector3 | [number, number, number]
  color?: string
  scale?: number
  damage?: number
  life?: number
}

let nextId = 1
const listeners = new Set<(event: FxEvent) => void>()

function toVector(value: THREE.Vector3 | [number, number, number] | undefined, fallback: THREE.Vector3) {
  if (!value) return fallback.clone()
  return value instanceof THREE.Vector3 ? value.clone() : new THREE.Vector3(...value)
}

export function spawnFx(options: FxOptions) {
  const event: FxEvent = {
    id: nextId++,
    kind: options.kind,
    position: toVector(options.position, new THREE.Vector3()),
    direction: toVector(options.direction, new THREE.Vector3(0, 0, 1)).normalize(),
    color: options.color ?? palette.cyan,
    scale: options.scale ?? 1,
    damage: options.damage ?? 0,
    life: options.life ?? 0.6,
  }
  listeners.forEach((listener) => listener(event))
  return event
}

function subscribeFx(listener: (event: FxEvent) => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

function Fx({ event, onDone }: { event: FxEvent; onDone: () => void }) {
  const group = useRef<THREE.Group>(null)
  const mesh = useRef<THREE.Mesh>(null)
  const material = useRef<THREE.MeshBasicMaterial>(null)
  const elapsed = useRef(0)
  const done = useRef(false)
  const damageApplied = useRef(false)
  const life = runtime.reducedMotion ? Math.min(event.life, 0.28) : event.life

  useFrame((_, delta) => {
    const dt = Math.min(delta, 0.05)
    elapsed.current += dt
    const progress = Math.min(1, elapsed.current / life)
    const mat = material.current
    const object = group.current ?? mesh.current

    if (event.kind === 'projectile' && group.current) {
      group.current.position.addScaledVector(event.direction, dt * 15)
      const distance = group.current.position.distanceTo(runtime.playerPos)
      if (!damageApplied.current && distance < 1.35) {
        damageApplied.current = true
        useGameStore.getState().damagePlayer(event.damage)
        spawnFx({ kind: 'impact', position: group.current.position, color: palette.rose, scale: 1.6 })
        audio.play('hurt')
      }
    }

    if (event.kind === 'pickup' && group.current) {
      group.current.position.y += dt * 2.4
      group.current.rotation.y += dt * 5
    }

    if (event.kind === 'slash' && group.current) {
      group.current.rotation.z += dt * 2.2
      const s = 0.65 + progress * 0.75
      group.current.scale.setScalar(s)
    }

    if (event.kind === 'impact' && mesh.current) {
      mesh.current.scale.setScalar(0.3 + progress * event.scale * 1.8)
    }

    if (event.kind === 'burst' && mesh.current) {
      mesh.current.scale.setScalar(1 + progress * event.scale)
      mesh.current.rotation.z = -elapsed.current * 0.7
    }

    if (event.kind === 'ring' && mesh.current) {
      mesh.current.scale.setScalar(0.6 + progress * event.scale)
    }

    if (event.kind === 'telegraph' && mesh.current) {
      mesh.current.scale.setScalar(1 + Math.sin(elapsed.current * 18) * 0.05)
    }

    if (mat) {
      const envelope = event.kind === 'telegraph' ? 0.35 + Math.sin(elapsed.current * 18) * 0.22 : Math.sin(progress * Math.PI)
      mat.opacity = Math.max(0, envelope * (event.kind === 'projectile' ? 1 : 0.92))
    }

    if (object && event.kind !== 'impact' && event.kind !== 'burst' && event.kind !== 'ring') {
      object.visible = progress < 0.98
    }

    if (progress >= 1 && !done.current) {
      done.current = true
      onDone()
    }
  })

  const commonMaterial = (
    <meshBasicMaterial
      ref={material}
      color={event.color}
      transparent
      opacity={0.9}
      blending={THREE.AdditiveBlending}
      depthWrite={false}
      toneMapped={false}
      side={THREE.DoubleSide}
    />
  )

  if (event.kind === 'slash') {
    return (
      <group ref={group} position={event.position} rotation={[0, Math.atan2(event.direction.x, event.direction.z), 0]}>
        <mesh rotation={[-0.25, 0, -0.8]}>
          <ringGeometry args={[1.15, 2.85, 32, 1, 0, 1.9]} />
          {commonMaterial}
        </mesh>
        <mesh rotation={[-0.25, 0, 0.25]} scale={0.76}>
          <ringGeometry args={[1.35, 2.25, 32, 1, 0, 1.5]} />
          <meshBasicMaterial color={palette.moon} transparent opacity={0.55} blending={THREE.AdditiveBlending} depthWrite={false} toneMapped={false} side={THREE.DoubleSide} />
        </mesh>
      </group>
    )
  }

  if (event.kind === 'burst') {
    return (
      <group ref={group} position={event.position}>
        <mesh ref={mesh} rotation={[-Math.PI / 2, 0, 0]}>
          <ringGeometry args={[0.42, 1, 96]} />
          {commonMaterial}
        </mesh>
        <mesh scale={0.7}>
          <sphereGeometry args={[1, 24, 16]} />
          <meshBasicMaterial color={palette.moon} transparent opacity={0.38} blending={THREE.AdditiveBlending} depthWrite={false} toneMapped={false} />
        </mesh>
      </group>
    )
  }

  if (event.kind === 'ring' || event.kind === 'telegraph') {
    return (
      <mesh ref={mesh} position={event.position} rotation={[-Math.PI / 2, 0, 0]}>
        <ringGeometry args={[event.kind === 'telegraph' ? 0.8 : 0.5, event.kind === 'telegraph' ? 1.05 : 0.72, 48]} />
        {commonMaterial}
      </mesh>
    )
  }

  if (event.kind === 'pickup') {
    return (
      <group ref={group} position={event.position}>
        <mesh>
          <octahedronGeometry args={[0.45, 0]} />
          {commonMaterial}
        </mesh>
      </group>
    )
  }

  if (event.kind === 'projectile') {
    return (
      <group ref={group} position={event.position}>
        <mesh ref={mesh}>
          <sphereGeometry args={[0.34, 12, 10]} />
          {commonMaterial}
        </mesh>
        <mesh scale={[0.32, 0.32, 2.2]}>
          <sphereGeometry args={[1, 10, 8]} />
          <meshBasicMaterial color={event.color} transparent opacity={0.22} blending={THREE.AdditiveBlending} depthWrite={false} toneMapped={false} />
        </mesh>
      </group>
    )
  }

  return (
    <mesh ref={mesh} position={event.position}>
      <sphereGeometry args={[1, 16, 12]} />
      {commonMaterial}
    </mesh>
  )
}

export function FxLayer() {
  const [effects, setEffects] = useState<FxEvent[]>([])

  useEffect(
    () =>
      subscribeFx((event) => {
        setEffects((current) => [...current, event])
      }),
    [],
  )

  return (
    <>
      {effects.map((event) => (
        <Fx
          key={event.id}
          event={event}
          onDone={() => setEffects((current) => current.filter((item) => item.id !== event.id))}
        />
      ))}
    </>
  )
}
