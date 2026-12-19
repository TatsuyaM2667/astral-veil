import * as THREE from 'three'

/**
 * Verlet spring bones for any rig bone named `sway_*` (hair, coat tails), built by tools/blender/build_character.py.
 * Each joint's tail is simulated in world space, so body motion, flips and turns all feed into the swing.
 * Run after the AnimationMixer so the animated pose is the spring's rest target.
 */
type Joint = {
  bone: THREE.Bone
  axis: THREE.Vector3
  len: number
  cur: THREE.Vector3
  prev: THREE.Vector3
  stiffness: number
  drag: number
  gravity: number
  ready: boolean
}

type Collider = { a: THREE.Object3D; b: THREE.Object3D; t: number; r: number; center: THREE.Vector3 }

// Body volumes as spheres placed at fraction t along a bone (glTF strips the dots: thigh.L -> thighL).
// Thighs get two spheres so a raised knee lifts the skirt instead of passing through it.
const COLLIDERS: [string, number, number][] = [
  ['head', 0.5, 0.1],
  ['chest', 0.5, 0.11],
  ['spine', 0.5, 0.1],
  ['hips', 0.5, 0.12],
  ['thighL', 0.2, 0.085],
  ['thighL', 0.65, 0.07],
  ['thighR', 0.2, 0.085],
  ['thighR', 0.65, 0.07],
  ['shinL', 0.5, 0.065],
  ['shinR', 0.5, 0.065],
]

// Per-part feel: skirt snaps back fast, coat tails and cape are heavier, hair floats.
const PARAMS: [prefix: string, stiffness: number, drag: number, gravity: number][] = [
  ['sway_hair', 9, 0.12, 0.35],
  ['sway_skirt', 14, 0.15, 0.3],
  ['sway_cape', 7, 0.1, 0.7],
  ['sway_', 5, 0.08, 0.9],
]

const _head = new THREE.Vector3()
const _target = new THREE.Vector3()
const _next = new THREE.Vector3()
const _from = new THREE.Vector3()
const _to = new THREE.Vector3()
const _wq = new THREE.Quaternion()
const _pq = new THREE.Quaternion()
const _dq = new THREE.Quaternion()
const _d = new THREE.Vector3()

export function createSprings(root: THREE.Object3D) {
  const bones = new Map<string, THREE.Bone>()
  root.traverse((o) => void ((o as THREE.Bone).isBone && bones.set(o.name, o as THREE.Bone)))

  const joints: Joint[] = []
  // Map keeps traverse order (parents first), which the chain solve depends on.
  for (const bone of bones.values()) {
    if (!bone.name.startsWith('sway_') || bone.name.endsWith('_end')) continue
    const child = bone.children.find((c) => (c as THREE.Bone).isBone)
    if (!child) continue
    const [, stiffness, drag, gravity] = PARAMS.find(([prefix]) => bone.name.startsWith(prefix))!
    joints.push({
      bone,
      axis: child.position.clone().normalize(),
      len: child.position.length(),
      cur: new THREE.Vector3(),
      prev: new THREE.Vector3(),
      stiffness,
      drag,
      gravity,
      ready: false,
    })
  }

  const colliders: Collider[] = []
  for (const [name, t, r] of COLLIDERS) {
    const a = bones.get(name)
    const b = a?.children.find((c) => (c as THREE.Bone).isBone && !c.name.startsWith('sway_'))
    if (a && b) colliders.push({ a, b, t, r, center: new THREE.Vector3() })
  }

  return {
    count: joints.length,
    update(dt: number) {
      if (joints.length === 0 || dt <= 0) return
      root.updateMatrixWorld(true)
      for (const c of colliders) {
        c.a.getWorldPosition(c.center)
        c.b.getWorldPosition(_d)
        c.center.lerp(_d, c.t)
      }
      // shortcut: per-frame drag/stiffness are not framerate-independent; fine at 30-144fps, use a fixed substep if it ever matters.
      for (const j of joints) {
        _head.setFromMatrixPosition(j.bone.matrixWorld)
        j.bone.getWorldQuaternion(_wq)
        _target.copy(j.axis).applyQuaternion(_wq).multiplyScalar(j.len).add(_head)
        // First frame, or teleport/respawn: snap instead of whipping across the map.
        if (!j.ready || j.cur.distanceToSquared(_target) > 1) {
          j.cur.copy(_target)
          j.prev.copy(_target)
          j.ready = true
        }
        const stiff = Math.min(1, j.stiffness * dt)
        _next
          .copy(j.cur)
          .addScaledVector(_d.subVectors(j.cur, j.prev), 1 - j.drag)
          .addScaledVector(_d.subVectors(_target, j.cur), stiff)
        _next.y -= j.gravity * dt
        for (const c of colliders) {
          _d.subVectors(_next, c.center)
          const dist = _d.length()
          if (dist < c.r + 0.012 && dist > 1e-5) _next.copy(c.center).addScaledVector(_d, (c.r + 0.012) / dist)
        }
        _next.sub(_head).setLength(j.len).add(_head)
        j.prev.copy(j.cur)
        j.cur.copy(_next)

        _from.subVectors(_target, _head).normalize()
        _to.subVectors(_next, _head).normalize()
        _dq.setFromUnitVectors(_from, _to)
        _wq.premultiply(_dq)
        j.bone.parent!.getWorldQuaternion(_pq)
        j.bone.quaternion.copy(_pq.invert().multiply(_wq))
        j.bone.updateMatrixWorld(true)
      }
    },
  }
}
