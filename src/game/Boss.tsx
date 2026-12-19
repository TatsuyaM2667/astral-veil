import { useEffect, useMemo, useRef } from 'react'
import { useFrame } from '@react-three/fiber'
import { useGLTF } from '@react-three/drei'
import * as THREE from 'three'
import { audio } from './audio'
import { spawnFx } from './Effects'
import { toonify } from './materials'
import { palette } from './palette'
import { registerDamageTarget, runtime, unregisterDamageTarget } from './runtime'
import { spawnPoint, terrainHeight, WATER_LEVEL } from './terrain'
import { useGameStore } from './store'

/**
 * 星律機関アストロラーベ: the sky-duel boss. Hovers ~90 m off the spawn, spins its rings,
 * and cycles volley / sentinel lasers / pulse ring, adding a sweeping beam below half HP.
 * Model: public/models/astrolabe.glb from tools/blender/build_boss.py.
 */
export const ASTRO_URL = `${import.meta.env.BASE_URL}models/astrolabe.glb`
export const BOSS_NAME = '星律機関アストロラーベ'
const MAX_HP = 2400
const SENTINEL_HP = 45
const AWAKE_RANGE = 170

type Pattern = 'volley' | 'sentinels' | 'pulse' | 'sweep'
type Sentinel = { id: string; alive: boolean; hp: number; pos: THREE.Vector3; t: number; aim: THREE.Vector3; fired: boolean; life: number }

const UP = new THREE.Vector3(0, 1, 0)
const _a = new THREE.Vector3()
const _b = new THREE.Vector3()

/** Distance from point p to segment a-b. */
export function segmentDistance(p: THREE.Vector3, a: THREE.Vector3, b: THREE.Vector3) {
  _a.subVectors(b, a)
  const t = THREE.MathUtils.clamp(_b.subVectors(p, a).dot(_a) / Math.max(_a.lengthSq(), 1e-6), 0, 1)
  return _b.copy(a).addScaledVector(_a, t).distanceTo(p)
}

/** Damage unless the barrier is up; the barrier eats stamina instead. */
function hurtPlayer(damage: number, label: string) {
  const store = useGameStore.getState()
  if (runtime.invulnerable > 0) return
  if (runtime.playerGuarding && store.stamina >= 6) {
    store.setStamina(store.stamina - 6)
    runtime.invulnerable = 0.25
    spawnFx({ kind: 'impact', position: runtime.playerPos, color: palette.cyan, scale: 2.2, life: 0.3 })
    audio.play('hit')
    return
  }
  store.damagePlayer(damage)
  store.setNotice(label)
  spawnFx({ kind: 'impact', position: runtime.playerPos, color: palette.rose, scale: 1.8 })
  audio.play('hurt')
}

function Beam({ beam }: { beam: React.RefObject<THREE.Mesh | null> }) {
  return (
    <mesh ref={beam} visible={false} frustumCulled={false}>
      <cylinderGeometry args={[1, 1, 1, 10, 1, true]} />
      <meshBasicMaterial transparent blending={THREE.AdditiveBlending} depthWrite={false} toneMapped={false} side={THREE.DoubleSide} />
    </mesh>
  )
}

function placeBeam(mesh: THREE.Mesh | null, from: THREE.Vector3, to: THREE.Vector3, width: number, color: string, opacity: number) {
  if (!mesh) return
  mesh.visible = opacity > 0.01
  _a.subVectors(to, from)
  mesh.position.copy(from).addScaledVector(_a, 0.5)
  mesh.quaternion.setFromUnitVectors(UP, _a.clone().normalize())
  mesh.scale.set(width, _a.length(), width)
  const mat = mesh.material as THREE.MeshBasicMaterial
  mat.color.set(color)
  mat.opacity = opacity
}

export function Boss() {
  const { nodes } = useGLTF(ASTRO_URL)
  const parts = useMemo(() => {
    const prep = (name: string) => {
      const o = nodes[name].clone(true)
      o.position.set(0, 0, 0)
      o.traverse((m) => {
        const mesh = m as THREE.Mesh
        if (!mesh.isMesh) return
        mesh.material = toonify(mesh.material as THREE.Material)
        mesh.castShadow = true
      })
      return o
    }
    return {
      core: prep('core'),
      shell: prep('shell'),
      rings: ['ring0', 'ring1', 'ring2'].map(prep),
      sentinels: Array.from({ length: 3 }, () => prep('sentinel')),
    }
  }, [nodes])

  const root = useRef<THREE.Group>(null)
  const pulseMesh = useRef<THREE.Mesh>(null)
  const beams = [useRef<THREE.Mesh>(null), useRef<THREE.Mesh>(null), useRef<THREE.Mesh>(null), useRef<THREE.Mesh>(null)]
  // Arena sits ~90 m off the spawn, 40 m above whatever is below (ground or sea).
  const home = useMemo(() => {
    const [sx, , sz] = spawnPoint()
    const x = sx + 65
    const z = sz - 65
    return new THREE.Vector3(x, Math.max(terrainHeight(x, z), WATER_LEVEL) + 40, z)
  }, [])
  const s = useRef({
    hp: MAX_HP,
    awake: false,
    phase2: false,
    dead: 0,
    flash: 0,
    pos: home.clone(),
    t: 0,
    pattern: 'volley' as Pattern,
    patternT: 0,
    cooldown: 3,
    order: 0,
    volleyShots: 0,
    pulseR: -1,
    pulseHit: false,
    sweepAngle: 0,
    sweepPitch: 0,
    contactT: 0,
    sentinels: Array.from({ length: 3 }, (_, k): Sentinel => ({
      id: `sentinel-${k}`, alive: false, hp: SENTINEL_HP, pos: new THREE.Vector3(), t: 0, aim: new THREE.Vector3(), fired: false, life: 0,
    })),
  })

  useEffect(() => {
    const st = s.current
    registerDamageTarget('boss', {
      position: st.pos,
      radius: 5.2,
      hit: (damage) => {
        if (!st.awake || st.dead > 0) return false
        st.hp = Math.max(0, st.hp - damage)
        st.flash = 1
        const store = useGameStore.getState()
        store.setTarget(BOSS_NAME, st.hp, MAX_HP)
        if (!st.phase2 && st.hp <= MAX_HP / 2) {
          st.phase2 = true
          st.cooldown = 1.2
          store.setNotice('星律機関が第二律動へ移行した — 環軌掃射に注意')
          store.triggerFx()
          runtime.cameraShake = runtime.reducedMotion ? 0 : 0.9
          spawnFx({ kind: 'burst', position: st.pos, color: palette.gold, scale: 16, life: 1.1 })
        }
        if (st.hp <= 0) {
          st.dead = 0.001
          store.setNotice(`${BOSS_NAME}を撃墜した！`)
          audio.play('skill')
        }
        return true
      },
    })
    for (const sen of st.sentinels) {
      registerDamageTarget(sen.id, {
        position: sen.pos,
        radius: 1.3,
        hit: (damage) => {
          if (!sen.alive) return false
          sen.hp -= damage
          if (sen.hp <= 0) {
            sen.alive = false
            runtime.enemyPositions.delete(sen.id)
            spawnFx({ kind: 'burst', position: sen.pos, color: palette.aqua, scale: 4, life: 0.5 })
            audio.play('hit')
          }
          return true
        },
      })
    }
    return () => {
      unregisterDamageTarget('boss')
      for (const sen of st.sentinels) unregisterDamageTarget(sen.id)
      useGameStore.getState().setTarget(null, null, null)
    }
  }, [])

  useFrame((_, delta) => {
    const st = s.current
    const store = useGameStore.getState()
    const dt = runtime.hitStop > 0 || store.phase !== 'playing' ? 0 : Math.min(delta, 0.05)
    st.t += dt
    const player = runtime.playerPos

    // drift on a slow figure-eight above the lake
    st.pos.set(home.x + Math.sin(st.t * 0.13) * 22, home.y + Math.sin(st.t * 0.5) * 2.5, home.z + Math.sin(st.t * 0.26) * 14)
    runtime.enemyPositions.set('boss', st.pos)
    if (root.current) root.current.position.copy(st.pos)

    const spin = st.phase2 ? 2.2 : 1
    parts.rings[0].rotation.y += dt * 0.6 * spin
    parts.rings[1].rotation.x += dt * 0.45 * spin
    parts.rings[2].rotation.z -= dt * 0.3 * spin
    parts.core.rotation.y += dt * 0.8
    st.flash = Math.max(0, st.flash - dt * 6)
    parts.core.scale.setScalar(1 + st.flash * 0.12 + Math.sin(st.t * 3) * 0.03)

    if (st.dead > 0) {
      st.dead += dt
      if (Math.floor(st.dead * 6) !== Math.floor((st.dead - dt) * 6) && st.dead < 2.4) {
        const p = st.pos.clone().add(new THREE.Vector3((Math.random() - 0.5) * 10, (Math.random() - 0.5) * 8, (Math.random() - 0.5) * 10))
        spawnFx({ kind: 'burst', position: p, color: Math.random() < 0.5 ? palette.gold : palette.amber, scale: 7, life: 0.7 })
        runtime.cameraShake = runtime.reducedMotion ? 0 : 0.5
      }
      if (root.current) root.current.scale.setScalar(Math.max(0.001, 1 - st.dead / 2.6))
      if (st.dead > 2.6 && store.phase === 'playing') {
        unregisterDamageTarget('boss')
        store.setTarget(null, null, null)
        store.complete()
      }
      for (const b of beams) if (b.current) b.current.visible = false
      return
    }

    if (!st.awake) {
      if (player.distanceTo(st.pos) < AWAKE_RANGE) {
        st.awake = true
        store.setTarget(BOSS_NAME, st.hp, MAX_HP)
        store.setNotice(`${BOSS_NAME}が起動した — Space×2で飛翔、左長押しで星針`)
        spawnFx({ kind: 'burst', position: st.pos, color: palette.gold, scale: 12, life: 1 })
      }
      return
    }

    // contact hurts: do not just park inside the rings
    st.contactT = Math.max(0, st.contactT - dt)
    if (player.distanceTo(st.pos) < 7.5 && st.contactT <= 0) {
      st.contactT = 0.8
      hurtPlayer(12, '機関の外環に接触した')
    }

    // pattern scheduler
    if (st.cooldown > 0) {
      st.cooldown -= dt
      if (st.cooldown <= 0) {
        const cycle: Pattern[] = st.phase2 ? ['sweep', 'volley', 'sentinels', 'pulse'] : ['volley', 'sentinels', 'volley', 'pulse']
        st.pattern = cycle[st.order++ % cycle.length]
        st.patternT = 0
        st.volleyShots = 0
        if (st.pattern === 'pulse') {
          st.pulseR = 0
          st.pulseHit = false
          spawnFx({ kind: 'burst', position: st.pos, color: palette.violet, scale: 6, life: 0.5 })
        }
        if (st.pattern === 'sweep') {
          st.sweepAngle = Math.atan2(player.x - st.pos.x, player.z - st.pos.z) + Math.PI * 0.6
          st.sweepPitch = THREE.MathUtils.clamp((player.y - st.pos.y) / 60, -0.5, 0.5)
          store.setNotice('環軌掃射 — 障壁か高度で躱せ')
        }
        if (st.pattern === 'sentinels') {
          st.sentinels.forEach((sen, k) => {
            const a = (k / 3) * Math.PI * 2 + Math.random()
            sen.alive = true
            sen.hp = SENTINEL_HP
            sen.t = -k * 0.5
            sen.fired = false
            sen.life = 14
            sen.pos.set(player.x + Math.cos(a) * 24, player.y + (k - 1) * 6, player.z + Math.sin(a) * 24)
            runtime.enemyPositions.set(sen.id, sen.pos)
            spawnFx({ kind: 'magicCircle', position: sen.pos, direction: player.clone().sub(sen.pos), color: palette.aqua, scale: 2, life: 0.8 })
          })
          store.setNotice('測角子が展開 — 光線の照準線から外れろ')
        }
      }
    } else {
      st.patternT += dt
      if (st.pattern === 'volley') {
        const waves = st.phase2 ? 4 : 3
        while (st.volleyShots < waves && st.patternT > st.volleyShots * 0.45) {
          const lead = player.clone().addScaledVector(runtime.playerVelocity, 0.6)
          for (let i = 0; i < 7; i++) {
            const dir = lead.clone().sub(st.pos).normalize()
            dir.applyAxisAngle(UP, (i - 3) * 0.07).add(new THREE.Vector3(0, (Math.random() - 0.5) * 0.06, 0)).normalize()
            spawnFx({ kind: 'projectile', position: st.pos.clone().addScaledVector(dir, 6), direction: dir, color: palette.amber, scale: 1, damage: 10, life: 7 })
          }
          st.volleyShots += 1
          audio.play('skill')
        }
        if (st.patternT > waves * 0.45 + 0.6) st.cooldown = st.phase2 ? 1.6 : 2.4
      }
      if (st.pattern === 'pulse') {
        if (st.pulseR >= 0) {
          st.pulseR += dt * 32
          const flat = Math.hypot(player.x - st.pos.x, player.z - st.pos.z)
          if (!st.pulseHit && Math.abs(flat - st.pulseR) < 2.2 && Math.abs(player.y - st.pos.y) < 2.6) {
            st.pulseHit = true
            hurtPlayer(14, '律動波に呑まれた — 上下に抜けろ')
          }
          if (st.pulseR > 110) {
            st.pulseR = -1
            st.cooldown = st.phase2 ? 1.4 : 2.2
          }
        }
      }
      if (st.pattern === 'sweep') {
        st.sweepAngle += dt * 0.95
        const dir = new THREE.Vector3(Math.sin(st.sweepAngle), st.sweepPitch, Math.cos(st.sweepAngle)).normalize()
        const end = st.pos.clone().addScaledVector(dir, 120)
        const charging = st.patternT < 1.1
        placeBeam(beams[3].current, st.pos, end, charging ? 0.15 : 1.6, charging ? palette.rose : palette.gold, charging ? 0.6 : 0.85)
        if (!charging && segmentDistance(player, st.pos, end) < 2.4) hurtPlayer(18, '環軌掃射を受けた')
        if (st.patternT > 6) {
          if (beams[3].current) beams[3].current.visible = false
          st.cooldown = 1.8
        }
      }
      if (st.pattern === 'sentinels' && st.patternT > 1.5) st.cooldown = 4 // sentinels keep working on their own
    }

    if (pulseMesh.current) {
      pulseMesh.current.visible = st.pulseR >= 0
      pulseMesh.current.position.copy(st.pos)
      pulseMesh.current.scale.setScalar(Math.max(0.01, st.pulseR))
    }

    // sentinels: track, lock 0.35 s before firing, fire, recharge
    st.sentinels.forEach((sen, k) => {
      const view = parts.sentinels[k]
      const beam = beams[k].current
      view.visible = sen.alive
      if (!sen.alive) {
        if (beam) beam.visible = false
        return
      }
      sen.life -= dt
      if (sen.life <= 0) {
        sen.alive = false
        runtime.enemyPositions.delete(sen.id)
      }
      view.position.copy(sen.pos)
      view.lookAt(player)
      sen.t += dt
      const charge = 1.4
      if (sen.t < 0) return
      if (sen.t < charge - 0.35) sen.aim.copy(player)
      const end = sen.aim.clone().sub(sen.pos).setLength(140).add(sen.pos)
      if (sen.t < charge) {
        placeBeam(beam, sen.pos, end, 0.06, palette.rose, 0.35 + 0.5 * (sen.t / charge))
      } else if (sen.t < charge + 0.45) {
        placeBeam(beam, sen.pos, end, 0.7, palette.aqua, 0.9)
        if (!sen.fired && segmentDistance(player, sen.pos, end) < 1.5) {
          sen.fired = true
          hurtPlayer(16, '測角子の光線に撃たれた')
        }
      } else {
        if (beam) beam.visible = false
        sen.t = -1.8
        sen.fired = false
      }
    })
  })

  return (
    <>
      <group ref={root}>
        <primitive object={parts.core} />
        <primitive object={parts.shell} />
        {parts.rings.map((r, i) => (
          <primitive key={i} object={r} />
        ))}
      </group>
      {parts.sentinels.map((o, i) => (
        <primitive key={i} object={o} visible={false} />
      ))}
      <mesh ref={pulseMesh} visible={false} rotation={[-Math.PI / 2, 0, 0]} frustumCulled={false}>
        <torusGeometry args={[1, 0.02, 8, 96]} />
        <meshBasicMaterial color={palette.violet} transparent opacity={0.75} blending={THREE.AdditiveBlending} depthWrite={false} toneMapped={false} />
      </mesh>
      {beams.map((b, i) => (
        <Beam key={i} beam={b} />
      ))}
    </>
  )
}

useGLTF.preload(ASTRO_URL)
