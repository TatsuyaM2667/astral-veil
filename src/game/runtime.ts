import * as THREE from "three";

export type Facing = number;

export const runtime = {
  playerPos: new THREE.Vector3(0, 4, 12),
  playerVelocity: new THREE.Vector3(),
  playerFacing: Math.PI,
  playerSpeed: 0,
  playerGuarding: false,
  playerFlying: false,
  playerGuardStarted: 0,
  cameraYaw: Math.PI,
  cameraShake: 0,
  hitStop: 0,
  invulnerable: 0,
  lockedEnemyId: null as string | null,
  enemyPositions: new Map<string, THREE.Vector3>(),
  time: 0,
  reducedMotion: false,
  fovPunch: 0,
  dayTime: 0.32, // 0..1, 0.25 = sunrise, 0.5 = noon, 0.75 = sunset
  sunDir: new THREE.Vector3(0.4, 0.6, 0.3),
  fps: 0,
};

export type DamageTarget = {
  position: THREE.Vector3;
  radius: number;
  hit: (
    damage: number,
    from: THREE.Vector3,
    kind: "melee" | "skill",
  ) => boolean;
};

const damageTargets = new Map<string, DamageTarget>();

export function registerDamageTarget(id: string, target: DamageTarget) {
  damageTargets.set(id, target);
}

export function unregisterDamageTarget(id: string) {
  damageTargets.delete(id);
  runtime.enemyPositions.delete(id);
}

export function hitEnemies(
  origin: THREE.Vector3,
  direction: THREE.Vector3,
  radius: number,
  arc: number,
  damage: number,
  kind: "melee" | "skill",
) {
  let hits = 0;
  const dir = direction.clone().setY(0).normalize();
  for (const [id, target] of damageTargets) {
    const offset = target.position.clone().sub(origin).setY(0);
    const distance = offset.length();
    if (distance > radius + target.radius) continue;
    const angle =
      distance < 0.001
        ? 0
        : Math.acos(THREE.MathUtils.clamp(offset.normalize().dot(dir), -1, 1));
    if (angle > arc) continue;
    if (target.hit(damage, origin, kind)) {
      hits += 1;
      if (runtime.lockedEnemyId === id && distance > radius)
        runtime.lockedEnemyId = null;
    }
  }
  return hits;
}

/** 3D ray vs every damage target's sphere (flight combat aims up/down, unlike hitEnemies' ground arc).
 * Pierces: every target the ray passes within (radius + slack) of is hit. Returns hits and the far end point. */
export function rayHitTargets(
  origin: THREE.Vector3,
  direction: THREE.Vector3,
  maxDistance: number,
  damage: number,
  slack = 0.6,
) {
  let hits = 0;
  let end = maxDistance;
  const offset = new THREE.Vector3();
  for (const target of damageTargets.values()) {
    offset.subVectors(target.position, origin);
    const along = offset.dot(direction);
    if (along < 0 || along > maxDistance) continue;
    const miss = offset.addScaledVector(direction, -along).length();
    if (miss > target.radius + slack) continue;
    if (target.hit(damage, origin, "skill")) {
      hits += 1;
      end = Math.min(end, along);
    }
  }
  return { hits, end };
}

export function nearestEnemy(origin: THREE.Vector3, maxDistance = 24) {
  let bestId: string | null = null;
  let bestDistance = maxDistance;
  for (const [id, position] of runtime.enemyPositions) {
    const distance = position.distanceTo(origin);
    if (distance < bestDistance) {
      bestDistance = distance;
      bestId = id;
    }
  }
  return bestId;
}
