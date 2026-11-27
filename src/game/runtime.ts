import * as THREE from 'three'

export type Facing = number

export const runtime = {
  playerPos: new THREE.Vector3(0, 4, 12),
  playerVelocity: new THREE.Vector3(),
  playerFacing: Math.PI,
  playerSpeed: 0,
  cameraYaw: Math.PI,
  cameraShake: 0,
  hitStop: 0,
  invulnerable: 0,
  lockedEnemyId: null as string | null,
  enemyPositions: new Map<string, THREE.Vector3>(),
  time: 0,
  reducedMotion: false,
  fovPunch: 0,
}

export type DamageTarget = {
  position: THREE.Vector3
  radius: number
  hit: (damage: number, from: THREE.Vector3, kind: 'melee' | 'skill') => boolean
}

const damageTargets = new Map<string, DamageTarget>()

export function registerDamageTarget(id: string, target: DamageTarget) {
  damageTargets.set(id, target)
}

export function unregisterDamageTarget(id: string) {
  damageTargets.delete(id)
  runtime.enemyPositions.delete(id)
}

export function hitEnemies(
  origin: THREE.Vector3,
  direction: THREE.Vector3,
  radius: number,
  arc: number,
  damage: number,
  kind: 'melee' | 'skill',
) {
  let hits = 0
  const dir = direction.clone().setY(0).normalize()
  for (const [id, target] of damageTargets) {
    const offset = target.position.clone().sub(origin).setY(0)
    const distance = offset.length()
    if (distance > radius + target.radius) continue
    const angle = distance < 0.001 ? 0 : Math.acos(THREE.MathUtils.clamp(offset.normalize().dot(dir), -1, 1))
    if (angle > arc) continue
    if (target.hit(damage, origin, kind)) {
      hits += 1
      if (runtime.lockedEnemyId === id && distance > radius) runtime.lockedEnemyId = null
    }
  }
  return hits
}

export function nearestEnemy(origin: THREE.Vector3, maxDistance = 24) {
  let bestId: string | null = null
  let bestDistance = maxDistance
  for (const [id, position] of runtime.enemyPositions) {
    const distance = position.distanceTo(origin)
    if (distance < bestDistance) {
      bestDistance = distance
      bestId = id
    }
  }
  return bestId
}
