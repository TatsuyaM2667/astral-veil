import { useCallback, useEffect, useMemo, useRef } from 'react'
import { useFrame } from '@react-three/fiber'
import { Billboard } from '@react-three/drei'
import * as THREE from 'three'
import { audio } from './audio'
import { spawnFx } from './Effects'
import { palette } from './palette'
import { registerDamageTarget, runtime, unregisterDamageTarget } from './runtime'
import { terrainHeight } from './terrain'
import { useGameStore } from './store'
import { ToonMesh, toonGradient } from './Toon'

type EnemyKind = 'sentinel' | 'moth'

type EnemyState = {
  hp: number
  maxHp: number
  cooldown: number
  telegraph: number
  stagger: number
  dying: number
  alive: boolean
  orbit: number
  targetTick: number
}

const enemyInfo: Record<EnemyKind, { name: string; hp: number; radius: number }> = {
  sentinel: { name: '残響歩兵', hp: 72, radius: 1.25 },
  moth: { name: '星蛾', hp: 46, radius: 1.05 },
}

function SentinelVisual({ state }: { state: React.RefObject<EnemyState> }) {
  const leftArm = useRef<THREE.Group>(null)
  const rightArm = useRef<THREE.Group>(null)
  const core = useRef<THREE.Mesh>(null)

  const geometries = useMemo(
    () => ({
      torso: new THREE.DodecahedronGeometry(0.72, 0),
      head: new THREE.IcosahedronGeometry(0.42, 0),
      limb: new THREE.CylinderGeometry(0.14, 0.2, 1.15, 5),
      spike: new THREE.ConeGeometry(0.22, 0.85, 5),
      core: new THREE.OctahedronGeometry(0.24, 0),
    }),
    [],
  )

  useFrame((frameState) => {
    const moving = runtime.playerSpeed > 0.5 && state.current.alive
    const swing = Math.sin(frameState.clock.elapsedTime * 6 + 1.3) * (moving ? 0.42 : 0.08)
    if (leftArm.current) leftArm.current.rotation.x = swing
    if (rightArm.current) rightArm.current.rotation.x = -swing
    if (core.current) core.current.scale.setScalar(1 + Math.sin(frameState.clock.elapsedTime * 3.4) * 0.12)
  })

  return (
    <group>
      <ToonMesh geometry={geometries.torso} color="#5b6674" scale={[1, 1.2, 0.82]} position={[0, 1.4, 0]} />
      <mesh ref={core} geometry={geometries.core} position={[0, 1.45, 0.62]}>
        <meshBasicMaterial color={palette.amber} toneMapped={false} />
      </mesh>
      <ToonMesh geometry={geometries.head} color="#778391" position={[0, 2.28, 0]} />
      <mesh position={[0, 2.32, 0.36]}>
        <boxGeometry args={[0.46, 0.08, 0.08]} />
        <meshBasicMaterial color={palette.rose} toneMapped={false} />
      </mesh>
      <ToonMesh geometry={geometries.spike} color="#3d4856" position={[-0.28, 2.72, -0.05]} rotation={[0, 0, 0.35]} />
      <ToonMesh geometry={geometries.spike} color="#3d4856" position={[0.28, 2.72, -0.05]} rotation={[0, 0, -0.35]} />
      <group ref={leftArm} position={[-0.82, 1.9, 0]}>
        <ToonMesh geometry={geometries.limb} color="#65717f" position={[0, -0.48, 0]} />
        <mesh position={[0, -1.05, 0]} castShadow>
          <boxGeometry args={[0.44, 0.42, 0.44]} />
          <meshToonMaterial color="#45505d" gradientMap={toonGradient} />
        </mesh>
      </group>
      <group ref={rightArm} position={[0.82, 1.9, 0]}>
        <ToonMesh geometry={geometries.limb} color="#65717f" position={[0, -0.48, 0]} />
        <mesh position={[0, -1.05, 0]} castShadow>
          <boxGeometry args={[0.44, 0.42, 0.44]} />
          <meshToonMaterial color="#45505d" gradientMap={toonGradient} />
        </mesh>
      </group>
      <ToonMesh geometry={geometries.limb} color="#4a5563" position={[-0.32, 0.56, 0]} scale={[1, 0.9, 1]} />
      <ToonMesh geometry={geometries.limb} color="#4a5563" position={[0.32, 0.56, 0]} scale={[1, 0.9, 1]} />
    </group>
  )
}

function MothVisual() {
  const wingLeft = useRef<THREE.Group>(null)
  const wingRight = useRef<THREE.Group>(null)
  const glow = useRef<THREE.Mesh>(null)

  const geometries = useMemo(
    () => ({
      body: new THREE.IcosahedronGeometry(0.45, 1),
      head: new THREE.SphereGeometry(0.28, 12, 10),
      wing: new THREE.ConeGeometry(0.92, 1.6, 3, 1),
      antenna: new THREE.CylinderGeometry(0.025, 0.025, 0.72, 4),
      glow: new THREE.SphereGeometry(0.17, 10, 8),
    }),
    [],
  )

  useFrame((frameState) => {
    const flap = Math.sin(frameState.clock.elapsedTime * 11) * 0.6
    if (wingLeft.current) wingLeft.current.rotation.z = 0.35 + flap
    if (wingRight.current) wingRight.current.rotation.z = -0.35 - flap
    if (glow.current) glow.current.scale.setScalar(1 + Math.sin(frameState.clock.elapsedTime * 5) * 0.18)
  })

  return (
    <group>
      <mesh geometry={geometries.body} castShadow>
        <meshToonMaterial color="#4b3f78" emissive="#6d4fc0" emissiveIntensity={0.4} gradientMap={toonGradient} />
      </mesh>
      <mesh geometry={geometries.body} scale={1.05}>
        <meshBasicMaterial color={palette.ink} side={THREE.BackSide} transparent opacity={0.7} depthWrite={false} />
      </mesh>
      <mesh geometry={geometries.head} position={[0, 0.28, 0.32]} castShadow>
        <meshToonMaterial color="#2e315e" gradientMap={toonGradient} />
      </mesh>
      <mesh ref={glow} geometry={geometries.glow} position={[0, 0.02, 0.55]}>
        <meshBasicMaterial color={palette.violet} toneMapped={false} />
      </mesh>
      <group ref={wingLeft} position={[-0.4, 0.25, -0.1]}>
        <mesh geometry={geometries.wing} rotation={[0.1, 0, Math.PI / 2]} position={[-0.72, 0, 0]} scale={[1, 1, 0.12]} castShadow>
          <meshToonMaterial color="#9d8ce0" emissive="#4a3f8a" emissiveIntensity={0.35} transparent opacity={0.86} side={THREE.DoubleSide} gradientMap={toonGradient} />
        </mesh>
      </group>
      <group ref={wingRight} position={[0.4, 0.25, -0.1]}>
        <mesh geometry={geometries.wing} rotation={[0.1, 0, -Math.PI / 2]} position={[0.72, 0, 0]} scale={[1, 1, 0.12]} castShadow>
          <meshToonMaterial color="#9d8ce0" emissive="#4a3f8a" emissiveIntensity={0.35} transparent opacity={0.86} side={THREE.DoubleSide} gradientMap={toonGradient} />
        </mesh>
      </group>
      <ToonMesh geometry={geometries.antenna} color="#d7c8ff" position={[-0.16, 0.62, 0.35]} rotation={[0.4, 0, 0.4]} outline={false} />
      <ToonMesh geometry={geometries.antenna} color="#d7c8ff" position={[0.16, 0.62, 0.35]} rotation={[0.4, 0, -0.4]} outline={false} />
    </group>
  )
}

export function Enemy({ id, kind, position }: { id: string; kind: EnemyKind; position: [number, number, number] }) {
  const group = useRef<THREE.Group>(null)
  const bar = useRef<THREE.Mesh>(null)
  const info = enemyInfo[kind]
  const currentPosition = useRef(new THREE.Vector3(...position))
  const enemyState = useRef<EnemyState>({
    hp: info.hp,
    maxHp: info.hp,
    cooldown: 1.2 + Math.random(),
    telegraph: 0,
    stagger: 0,
    dying: 0,
    alive: true,
    orbit: Math.random() * Math.PI * 2,
    targetTick: 0,
  })

  const takeDamage = useCallback(
    (damage: number, from: THREE.Vector3, attackKind: 'melee' | 'skill') => {
      const state = enemyState.current
      if (!state.alive) return false
      state.hp = Math.max(0, state.hp - damage)
      state.stagger = attackKind === 'skill' ? 0.45 : 0.22
      const knock = currentPosition.current.clone().sub(from).setY(0).normalize().multiplyScalar(attackKind === 'skill' ? 1.6 : 0.55)
      currentPosition.current.add(knock)
      spawnFx({
        kind: 'impact',
        position: currentPosition.current.clone().setY(currentPosition.current.y + 1.2),
        color: attackKind === 'skill' ? palette.moon : palette.gold,
        scale: attackKind === 'skill' ? 2.4 : 1.25,
        life: 0.3,
      })
      if (runtime.lockedEnemyId === id) {
        useGameStore.getState().setTarget(info.name, state.hp, state.maxHp)
      }
      if (state.hp <= 0) {
        state.alive = false
        state.dying = 0.7
        unregisterDamageTarget(id)
        useGameStore.getState().registerKill()
        useGameStore.getState().collectCrystal()
        if (runtime.lockedEnemyId === id) {
          runtime.lockedEnemyId = null
          useGameStore.getState().setTarget(null, null, null)
        }
        spawnFx({
          kind: 'burst',
          position: currentPosition.current.clone().setY(currentPosition.current.y + 1),
          color: palette.cyan,
          scale: 5,
          life: 0.75,
        })
        audio.play('pickup')
      }
      return true
    },
    [id, info.hp, info.name],
  )

  useEffect(() => {
    registerDamageTarget(id, { position: currentPosition.current, radius: info.radius, hit: takeDamage })
    runtime.enemyPositions.set(id, currentPosition.current)
    return () => unregisterDamageTarget(id)
  }, [id, info.radius, takeDamage])

  useFrame((frameState, delta) => {
    const dt = Math.min(delta, 0.05)
    const state = enemyState.current

    if (!state.alive) {
      if (state.dying > 0 && group.current) {
        state.dying -= dt
        const progress = 1 - Math.max(0, state.dying) / 0.7
        group.current.scale.setScalar(Math.max(0.001, 1 - progress))
        group.current.rotation.y += dt * 8
        if (state.dying <= 0) group.current.visible = false
      }
      return
    }

    if (runtime.hitStop > 0 || useGameStore.getState().phase !== 'playing') return

    const player = runtime.playerPos
    const toPlayer = player.clone().sub(currentPosition.current)
    const distance = toPlayer.length()

    state.cooldown = Math.max(0, state.cooldown - dt)
    state.stagger = Math.max(0, state.stagger - dt)
    state.targetTick = Math.max(0, state.targetTick - dt)

    if (state.stagger <= 0) {
      if (kind === 'sentinel') {
        if (state.telegraph > 0) {
          state.telegraph -= dt
          if (state.telegraph <= 0) {
            const strikeDirection = toPlayer.clone().setY(0).normalize()
            currentPosition.current.addScaledVector(strikeDirection, 1.5)
            if (distance < 4.4) {
              useGameStore.getState().damagePlayer(15)
              audio.play('hurt')
            }
            spawnFx({
              kind: 'slash',
              position: currentPosition.current.clone().setY(currentPosition.current.y + 1),
              direction: strikeDirection,
              color: palette.rose,
              scale: 1.3,
              life: 0.3,
            })
          }
        } else if (state.cooldown <= 0 && distance < 5) {
          state.telegraph = 0.62
          state.cooldown = 2.3
          spawnFx({
            kind: 'telegraph',
            position: [currentPosition.current.x, terrainHeight(currentPosition.current.x, currentPosition.current.z) + 0.08, currentPosition.current.z],
            color: palette.rose,
            scale: 1.6,
            life: 0.64,
          })
        } else if (distance > 2.8) {
          const direction = toPlayer.clone().setY(0).normalize()
          currentPosition.current.addScaledVector(direction, dt * 3.4)
        }
      } else {
        state.orbit += dt * 0.5
        const target = player
          .clone()
          .add(new THREE.Vector3(Math.cos(state.orbit) * 9.5, 4.3 + Math.sin(frameState.clock.elapsedTime * 1.4) * 0.7, Math.sin(state.orbit) * 9.5))
        currentPosition.current.lerp(target, 1 - Math.exp(-dt * 1.6))
        if (state.cooldown <= 0 && distance < 23) {
          state.cooldown = 2.6
          const direction = toPlayer.clone().normalize()
          spawnFx({
            kind: 'projectile',
            position: currentPosition.current.clone().setY(currentPosition.current.y + 0.8),
            direction,
            color: palette.violet,
            damage: 11,
            life: 1.7,
          })
          audio.play('slash')
        }
      }
    }

    const ground = terrainHeight(currentPosition.current.x, currentPosition.current.z)
    currentPosition.current.y = kind === 'sentinel' ? ground + 1.35 : Math.max(ground + 2.4, currentPosition.current.y)

    if (group.current) {
      group.current.position.copy(currentPosition.current)
      group.current.rotation.y = Math.atan2(toPlayer.x, toPlayer.z)
      if (state.stagger > 0) group.current.rotation.z = Math.sin(frameState.clock.elapsedTime * 40) * 0.06
      else group.current.rotation.z = 0
    }

    if (bar.current) {
      const ratio = Math.max(0, state.hp / state.maxHp)
      bar.current.scale.x = ratio
      bar.current.position.x = -(1 - ratio) * 0.62
    }

    if (runtime.lockedEnemyId === id && state.targetTick <= 0) {
      state.targetTick = 0.15
      useGameStore.getState().setTarget(info.name, state.hp, state.maxHp)
    }
  })

  return (
    <group ref={group} position={position}>
      {kind === 'sentinel' ? <SentinelVisual state={enemyState} /> : <MothVisual />}
      <Billboard position={[0, kind === 'sentinel' ? 3.25 : 1.9, 0]}>
        <mesh position={[0, 0, -0.01]}>
          <planeGeometry args={[1.4, 0.16]} />
          <meshBasicMaterial color={palette.ink} transparent opacity={0.75} depthWrite={false} toneMapped={false} />
        </mesh>
        <mesh ref={bar} position={[0, 0, 0]}>
          <planeGeometry args={[1.24, 0.09]} />
          <meshBasicMaterial color={kind === 'sentinel' ? palette.amber : palette.violet} toneMapped={false} depthWrite={false} />
        </mesh>
      </Billboard>
    </group>
  )
}

export function Enemies() {
  return (
    <group>
      <Enemy id="sentinel-a" kind="sentinel" position={[-13, 2, -6]} />
      <Enemy id="moth-a" kind="moth" position={[16, 5, -9]} />
      <Enemy id="sentinel-b" kind="sentinel" position={[-24, 3, 18]} />
      <Enemy id="moth-b" kind="moth" position={[26, 6, 22]} />
    </group>
  )
}
