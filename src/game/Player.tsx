import { useMemo, useRef } from 'react'
import { useFrame } from '@react-three/fiber'
import { CapsuleCollider, RigidBody, useRapier, type RapierRigidBody } from '@react-three/rapier'
import * as THREE from 'three'
import { audio } from './audio'
import { spawnFx } from './Effects'
import { input } from './input'
import { palette } from './palette'
import { runtime, hitEnemies, nearestEnemy } from './runtime'
import { spawnPoint } from './terrain'
import { useGameStore } from './store'

type ActionType = 'idle' | 'attack' | 'skill' | 'dash'

type ActionState = {
  type: ActionType
  t: number
  stage: number
  hitDone: boolean
  cooldown: number
  comboWindow: number
}

function lerpAngle(current: number, target: number, factor: number) {
  let difference = target - current
  while (difference > Math.PI) difference -= Math.PI * 2
  while (difference < -Math.PI) difference += Math.PI * 2
  return current + difference * factor
}

function FlowingCape({ flare, speed }: { flare: React.RefObject<number>; speed: React.RefObject<number> }) {
  const geometry = useMemo(() => {
    const result = new THREE.PlaneGeometry(1.35, 1.8, 8, 10)
    result.translate(0, -0.9, 0)
    return result
  }, [])
  const base = useMemo(() => Float32Array.from(geometry.attributes.position.array), [geometry])

  useFrame((state) => {
    if (runtime.reducedMotion) return
    const position = geometry.attributes.position as THREE.BufferAttribute
    const time = state.clock.elapsedTime
    const motion = 1 + (speed.current ?? 0) * 0.045
    for (let i = 0; i < position.count; i += 1) {
      const x = base[i * 3]
      const y = base[i * 3 + 1]
      const influence = Math.min(1, Math.abs(y) / 1.8)
      const wave = Math.sin(time * 4.2 + y * 3.4 + x * 2.6) * 0.13 * influence * motion
      position.setZ(i, base[i * 3 + 2] - wave - (flare.current ?? 0) * 0.7 * influence)
      position.setX(i, x + Math.sin(time * 2.1 + y * 2) * 0.035 * influence)
    }
    position.needsUpdate = true
    geometry.computeVertexNormals()
  })

  return (
    <mesh geometry={geometry} position={[0, 1.72, -0.34]} rotation={[0.16, 0, 0]} castShadow>
      <meshToonMaterial color="#2a6d92" emissive="#123b5c" emissiveIntensity={0.35} side={THREE.DoubleSide} />
    </mesh>
  )
}

export function Player() {
  const body = useRef<RapierRigidBody>(null)
  const visual = useRef<THREE.Group>(null)
  const torso = useRef<THREE.Group>(null)
  const armLeft = useRef<THREE.Group>(null)
  const armRight = useRef<THREE.Group>(null)
  const legLeft = useRef<THREE.Group>(null)
  const legRight = useRef<THREE.Group>(null)
  const sword = useRef<THREE.Group>(null)
  const flare = useRef(0)
  const speedRef = useRef(0)
  const { world, rapier } = useRapier()

  const action = useRef<ActionState>({ type: 'idle', t: 0, stage: 0, hitDone: false, cooldown: 0, comboWindow: 0 })
  const timers = useRef({ coyote: 0, jumpBuffer: 0, dash: 0, regen: 0 })
  const spawn = useMemo(spawnPoint, [])

  const geometries = useMemo(
    () => ({
      torso: new THREE.CylinderGeometry(0.38, 0.62, 1.12, 7),
      head: new THREE.SphereGeometry(0.42, 18, 14),
      hair: new THREE.ConeGeometry(0.44, 0.72, 6),
      hairLock: new THREE.ConeGeometry(0.11, 0.62, 4),
      limb: new THREE.CylinderGeometry(0.12, 0.16, 0.9, 6),
      shoulder: new THREE.SphereGeometry(0.22, 12, 8),
      blade: new THREE.BoxGeometry(0.1, 1.55, 0.2),
      guard: new THREE.BoxGeometry(0.55, 0.1, 0.18),
      core: new THREE.OctahedronGeometry(0.17, 0),
    }),
    [],
  )

  useFrame((_, delta) => {
    const dt = Math.min(delta, 0.05)
    runtime.time += dt

    if (runtime.hitStop > 0) {
      runtime.hitStop = Math.max(0, runtime.hitStop - dt)
      return
    }

    const rig = body.current
    if (!rig) return

    const translation = rig.translation()
    runtime.playerPos.set(translation.x, translation.y, translation.z)
    runtime.invulnerable = Math.max(0, runtime.invulnerable - dt)
    flare.current = Math.max(0, flare.current - dt * 2.5)

    const state = useGameStore.getState()
    const canControl = state.phase === 'playing'

    const ray = new rapier.Ray(
      { x: translation.x, y: translation.y - 0.6, z: translation.z },
      { x: 0, y: -1, z: 0 },
    )
    const hit = world.castRay(ray, 1.35, true)
    const toi = hit ? ((hit as { timeOfImpact?: number }).timeOfImpact ?? (hit as { toi?: number }).toi ?? 2) : 2
    const grounded = toi < 1.18
    timers.current.coyote = grounded ? 0.13 : Math.max(0, timers.current.coyote - dt)
    timers.current.jumpBuffer = Math.max(0, timers.current.jumpBuffer - dt)
    timers.current.dash = Math.max(0, timers.current.dash - dt)
    action.current.cooldown = Math.max(0, action.current.cooldown - dt)
    action.current.comboWindow = Math.max(0, action.current.comboWindow - dt)

    const forward = new THREE.Vector3(Math.sin(runtime.cameraYaw), 0, Math.cos(runtime.cameraYaw))
    const right = new THREE.Vector3(-Math.cos(runtime.cameraYaw), 0, Math.sin(runtime.cameraYaw))
    const move = new THREE.Vector3()
    if (canControl) {
      if (input.isDown('KeyW') || input.isDown('ArrowUp')) move.add(forward)
      if (input.isDown('KeyS') || input.isDown('ArrowDown')) move.sub(forward)
      if (input.isDown('KeyD') || input.isDown('ArrowRight')) move.add(right)
      if (input.isDown('KeyA') || input.isDown('ArrowLeft')) move.sub(right)
      if (move.lengthSq() > 0) move.normalize()
    }

    if (canControl && input.consume('jump')) timers.current.jumpBuffer = 0.16

    if (canControl && input.consume('lock')) {
      if (runtime.lockedEnemyId) {
        runtime.lockedEnemyId = null
        state.setTarget(null, null, null)
      } else {
        const id = nearestEnemy(runtime.playerPos)
        runtime.lockedEnemyId = id
        state.setNotice(id ? 'ターゲットをロック。' : '近くにターゲットがない。')
      }
    }

    const lockedTarget = runtime.lockedEnemyId ? runtime.enemyPositions.get(runtime.lockedEnemyId) : undefined
    if (lockedTarget && action.current.type !== 'attack' && action.current.type !== 'skill') {
      runtime.playerFacing = Math.atan2(lockedTarget.x - translation.x, lockedTarget.z - translation.z)
    }

    if (canControl && input.consume('dash') && state.stamina >= 18 && timers.current.dash <= 0) {
      const dashDirection = move.lengthSq() > 0 ? move.clone() : new THREE.Vector3(Math.sin(runtime.playerFacing), 0, Math.cos(runtime.playerFacing))
      timers.current.dash = 0.3
      runtime.invulnerable = Math.max(runtime.invulnerable, 0.22)
      action.current = { type: 'dash', t: 0, stage: 0, hitDone: true, cooldown: 0.25, comboWindow: action.current.comboWindow }
      runtime.playerFacing = Math.atan2(dashDirection.x, dashDirection.z)
      flare.current = 1
      state.setStamina(state.stamina - 18)
      spawnFx({ kind: 'ring', position: [translation.x, translation.y - 0.85, translation.z], color: palette.cyan, scale: 2.4, life: 0.32 })
      audio.play('dash')
    }

    if (canControl && input.consume('attack') && action.current.cooldown <= 0 && state.stamina >= 8) {
      const stage = action.current.comboWindow > 0 ? (action.current.stage + 1) % 3 : 0
      action.current = { type: 'attack', t: 0, stage, hitDone: false, cooldown: 0.38, comboWindow: 1.05 }
      state.setCombo(stage + 1)
      state.setStamina(state.stamina - 8)
    }

    if (canControl && input.consume('skill') && state.skill >= 100 && action.current.cooldown <= 0) {
      action.current = { type: 'skill', t: 0, stage: 0, hitDone: false, cooldown: 0.9, comboWindow: 0 }
      state.setSkill(0)
      state.triggerFx()
      flare.current = 1.4
      runtime.cameraShake = runtime.reducedMotion ? 0 : 0.8
      const origin = runtime.playerPos.clone().setY(runtime.playerPos.y - 0.6)
      spawnFx({ kind: 'burst', position: origin, color: palette.cyan, scale: 10, life: 1.2 })
      const hits = hitEnemies(origin, new THREE.Vector3(Math.sin(runtime.playerFacing), 0, Math.cos(runtime.playerFacing)), 10, Math.PI, 62, 'skill')
      runtime.hitStop = hits > 0 ? 0.13 : 0.05
      state.setNotice(hits > 0 ? `星紗解放 — ${hits}体に命中` : '星紗解放')
      audio.play('skill')
    }

    const sprinting = canControl && input.isDown('ShiftLeft') && move.lengthSq() > 0 && timers.current.dash <= 0 && state.stamina > 2
    let speed = sprinting ? 10.6 : 7.3
    if (action.current.type === 'attack') speed *= 0.42
    if (action.current.type === 'skill') speed *= 0.12
    if (action.current.type === 'dash') speed = 23

    if (timers.current.dash > 0) {
      const dashDirection = new THREE.Vector3(Math.sin(runtime.playerFacing), 0, Math.cos(runtime.playerFacing))
      move.copy(dashDirection)
    }

    if (timers.current.jumpBuffer > 0 && timers.current.coyote > 0 && action.current.type !== 'skill') {
      timers.current.jumpBuffer = 0
      timers.current.coyote = 0
      rig.setLinvel({ x: rig.linvel().x, y: 10.8, z: rig.linvel().z }, true)
      spawnFx({ kind: 'ring', position: [translation.x, translation.y - 0.95, translation.z], color: palette.moon, scale: 1.8, life: 0.3 })
      audio.play('jump')
    }

    const verticalVelocity = rig.linvel().y
    rig.setLinvel({ x: move.x * speed, y: verticalVelocity, z: move.z * speed }, true)
    speedRef.current = move.length() * speed
    runtime.playerSpeed = speedRef.current
    runtime.playerVelocity.set(move.x * speed, verticalVelocity, move.z * speed)

    if (move.lengthSq() > 0 && action.current.type !== 'attack' && action.current.type !== 'skill') {
      runtime.playerFacing = lerpAngle(runtime.playerFacing, Math.atan2(move.x, move.z), 1 - Math.exp(-dt * 14))
    }

    if (action.current.type === 'attack' || action.current.type === 'skill') {
      action.current.t += dt
      const isAttack = action.current.type === 'attack'
      const threshold = isAttack ? 0.13 : 0.12
      if (!action.current.hitDone && action.current.t >= threshold) {
        action.current.hitDone = true
        const direction = new THREE.Vector3(Math.sin(runtime.playerFacing), 0, Math.cos(runtime.playerFacing))
        const slashOrigin = runtime.playerPos.clone().setY(runtime.playerPos.y - 0.4)
        if (isAttack) {
          const damage = 19 + action.current.stage * 7
          const hits = hitEnemies(slashOrigin, direction, 3.5, 1.4, damage, 'melee')
          spawnFx({
            kind: 'slash',
            position: slashOrigin.clone().addScaledVector(direction, 1.1).setY(slashOrigin.y + 0.8),
            direction,
            color: action.current.stage === 2 ? palette.violet : palette.cyan,
            scale: 1 + action.current.stage * 0.2,
            life: 0.32,
          })
          audio.play('slash')
          if (hits > 0) {
            runtime.hitStop = 0.07
            runtime.cameraShake = runtime.reducedMotion ? 0 : 0.22
            state.setSkill(Math.min(100, state.skill + hits * 8))
            hits > 0 && audio.play('hit')
          }
        } else {
          const hits = hitEnemies(slashOrigin, direction, 10, Math.PI, 62, 'skill')
          runtime.hitStop = hits > 0 ? 0.13 : 0.05
          state.setSkill(Math.min(100, state.skill + hits * 6))
        }
      }
      const duration = isAttack ? 0.44 : 0.85
      if (action.current.t >= duration) action.current = { type: 'idle', t: 0, stage: action.current.stage, hitDone: false, cooldown: action.current.cooldown, comboWindow: action.current.comboWindow }
    }

    timers.current.regen += dt
    if (timers.current.regen > 0.08) {
      const current = useGameStore.getState()
      const staminaDrain = sprinting ? 13 * timers.current.regen : 0
      current.setStamina(current.stamina + (16 - staminaDrain) * timers.current.regen)
      current.setSkill(current.skill + 4.5 * timers.current.regen)
      timers.current.regen = 0
    }

    if (visual.current) visual.current.rotation.y = lerpAngle(visual.current.rotation.y, runtime.playerFacing, 1 - Math.exp(-dt * 16))

    const cycle = runtime.time * (8 + Math.min(speedRef.current, 12) * 0.35)
    const swing = Math.sin(cycle) * Math.min(1, speedRef.current / 7)
    const breath = Math.sin(runtime.time * 2.2) * 0.025
    if (torso.current) {
      torso.current.rotation.x = breath + (action.current.type === 'dash' ? 0.32 : 0) + (action.current.type === 'skill' ? -0.22 : 0)
      torso.current.rotation.y = action.current.type === 'attack' ? Math.sin((action.current.t / 0.44) * Math.PI) * 0.55 : 0
    }
    if (legLeft.current) legLeft.current.rotation.x = grounded ? swing * 0.72 : 0.42
    if (legRight.current) legRight.current.rotation.x = grounded ? -swing * 0.72 : -0.24
    if (armLeft.current) armLeft.current.rotation.x = grounded ? -swing * 0.55 : -0.5
    if (armRight.current) {
      if (action.current.type === 'attack') {
        const progress = Math.min(1, action.current.t / 0.44)
        armRight.current.rotation.x = -2.2 + Math.sin(progress * Math.PI) * 2.5
        armRight.current.rotation.z = -0.3 - Math.sin(progress * Math.PI) * 0.6
      } else if (action.current.type === 'skill') {
        armRight.current.rotation.x = -1.4
        armRight.current.rotation.z = -0.8
      } else {
        armRight.current.rotation.x = grounded ? swing * 0.55 : -0.5
        armRight.current.rotation.z = -0.12
      }
    }
    if (sword.current) sword.current.rotation.z = action.current.type === 'skill' ? -0.6 : 0
  })

  return (
    <RigidBody
      ref={body}
      position={spawn}
      colliders={false}
      lockRotations
      enabledRotations={[false, false, false]}
      linearDamping={0.4}
      ccd
      canSleep={false}
    >
      <CapsuleCollider args={[0.55, 0.42]} />
      <group ref={visual} position={[0, -0.92, 0]}>
        <group ref={torso}>
          <mesh geometry={geometries.torso} position={[0, 1.35, 0]} castShadow>
            <meshToonMaterial color="#dcecff" />
          </mesh>
          <mesh geometry={geometries.torso} position={[0, 1.35, 0]} scale={1.045}>
            <meshBasicMaterial color={palette.ink} side={THREE.BackSide} transparent opacity={0.8} depthWrite={false} />
          </mesh>
          <mesh geometry={geometries.core} position={[0, 1.35, 0.45]}>
            <meshBasicMaterial color={palette.cyan} toneMapped={false} />
          </mesh>
          <FlowingCape flare={flare} speed={speedRef} />
        </group>

        <group position={[0, 2.05, 0]}>
          <mesh geometry={geometries.head} castShadow>
            <meshToonMaterial color="#f2e3d0" />
          </mesh>
          <mesh geometry={geometries.head} scale={1.04}>
            <meshBasicMaterial color={palette.ink} side={THREE.BackSide} transparent opacity={0.78} depthWrite={false} />
          </mesh>
          <mesh geometry={geometries.hair} position={[0, 0.28, -0.05]} rotation={[0.2, 0, 0]} castShadow>
            <meshToonMaterial color="#1d3f6b" />
          </mesh>
          {[-0.28, -0.1, 0.1, 0.28].map((x) => (
            <mesh key={x} geometry={geometries.hairLock} position={[x, -0.12, -0.3 + Math.abs(x) * 0.4]} rotation={[0.35, 0, x * 0.8]} castShadow>
              <meshToonMaterial color="#255787" />
            </mesh>
          ))}
          <mesh position={[-0.15, 0.02, 0.38]}>
            <sphereGeometry args={[0.045, 8, 8]} />
            <meshBasicMaterial color={palette.ink} />
          </mesh>
          <mesh position={[0.15, 0.02, 0.38]}>
            <sphereGeometry args={[0.045, 8, 8]} />
            <meshBasicMaterial color={palette.ink} />
          </mesh>
        </group>

        <group ref={armLeft} position={[-0.58, 1.78, 0]}>
          <mesh geometry={geometries.shoulder} castShadow>
            <meshToonMaterial color="#b7c9e2" />
          </mesh>
          <mesh geometry={geometries.limb} position={[0, -0.44, 0]} castShadow>
            <meshToonMaterial color="#dcecff" />
          </mesh>
        </group>

        <group ref={armRight} position={[0.58, 1.78, 0]}>
          <mesh geometry={geometries.shoulder} castShadow>
            <meshToonMaterial color="#b7c9e2" />
          </mesh>
          <mesh geometry={geometries.limb} position={[0, -0.44, 0]} castShadow>
            <meshToonMaterial color="#dcecff" />
          </mesh>
          <group ref={sword} position={[0, -0.88, 0.05]} rotation={[0.25, 0, -0.12]}>
            <mesh geometry={geometries.guard} castShadow>
              <meshToonMaterial color={palette.gold} emissive={palette.amber} emissiveIntensity={0.3} />
            </mesh>
            <mesh geometry={geometries.blade} position={[0, -0.85, 0]} castShadow>
              <meshToonMaterial color="#d9f6ff" emissive={palette.cyan} emissiveIntensity={1.4} />
            </mesh>
            <mesh geometry={geometries.blade} position={[0, -0.85, 0]} scale={1.04}>
              <meshBasicMaterial color={palette.cyan} transparent opacity={0.22} blending={THREE.AdditiveBlending} depthWrite={false} toneMapped={false} />
            </mesh>
          </group>
        </group>

        <group ref={legLeft} position={[-0.25, 0.95, 0]}>
          <mesh geometry={geometries.limb} position={[0, -0.45, 0]} castShadow>
            <meshToonMaterial color="#294a76" />
          </mesh>
          <mesh position={[0, -0.9, 0.12]} castShadow>
            <boxGeometry args={[0.28, 0.16, 0.48]} />
            <meshToonMaterial color="#1c3457" />
          </mesh>
        </group>
        <group ref={legRight} position={[0.25, 0.95, 0]}>
          <mesh geometry={geometries.limb} position={[0, -0.45, 0]} castShadow>
            <meshToonMaterial color="#294a76" />
          </mesh>
          <mesh position={[0, -0.9, 0.12]} castShadow>
            <boxGeometry args={[0.28, 0.16, 0.48]} />
            <meshToonMaterial color="#1c3457" />
          </mesh>
        </group>
      </group>
    </RigidBody>
  )
}
