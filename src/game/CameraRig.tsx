import { useEffect, useRef } from 'react'
import { useFrame, useThree } from '@react-three/fiber'
import gsap from 'gsap'
import * as THREE from 'three'
import { input } from './input'
import { runtime } from './runtime'
import { terrainHeight } from './terrain'
import { useGameStore } from './store'

export function CameraRig() {
  const camera = useThree((state) => state.camera) as THREE.PerspectiveCamera
  const yaw = useRef(Math.PI)
  const pitch = useRef(0.24)
  const fov = useRef({ value: 58 })
  const lastFx = useRef(0)
  const desired = useRef(new THREE.Vector3())
  const look = useRef(new THREE.Vector3())
  const shoulder = useRef(0)

  useEffect(() => {
    const unsubscribe = useGameStore.subscribe((state) => {
      if (state.fxTick === lastFx.current) return
      lastFx.current = state.fxTick
      gsap.killTweensOf(fov.current)
      fov.current.value = 72
      gsap.to(fov.current, {
        value: 58,
        duration: 0.75,
        ease: 'power3.out',
      })
    })
    return unsubscribe
  }, [])

  useFrame((_, delta) => {
    const dt = Math.min(delta, 0.05)
    const state = useGameStore.getState()

    if (state.phase === 'playing') {
      const mouse = input.consumeMouse()
      const lockedId = runtime.lockedEnemyId
      const lockedPosition = lockedId ? runtime.enemyPositions.get(lockedId) : undefined

      if (lockedPosition) {
        const targetYaw = Math.atan2(lockedPosition.x - runtime.playerPos.x, lockedPosition.z - runtime.playerPos.z)
        let difference = targetYaw - yaw.current
        while (difference > Math.PI) difference -= Math.PI * 2
        while (difference < -Math.PI) difference += Math.PI * 2
        yaw.current += difference * (1 - Math.exp(-dt * 5))
        pitch.current = THREE.MathUtils.lerp(pitch.current, 0.18, 1 - Math.exp(-dt * 3))
      } else {
        yaw.current += mouse.dx * 0.0027
        // Flight lets the camera drop below the player so the reticle can aim up at airborne targets.
        pitch.current = THREE.MathUtils.clamp(pitch.current - mouse.dy * 0.0022, runtime.playerFlying ? -0.95 : -0.12, runtime.playerFlying ? 0.95 : 0.72)
      }
    } else {
      input.consumeMouse()
    }

    runtime.cameraYaw = yaw.current
    const speedFactor = Math.min(runtime.playerSpeed, 14)
    const distance = 8.6 - speedFactor * 0.08
    const horizontal = distance * Math.cos(pitch.current)
    const height = 2.4 + Math.sin(pitch.current) * distance

    desired.current.set(
      runtime.playerPos.x - Math.sin(yaw.current) * horizontal,
      runtime.playerPos.y + height,
      runtime.playerPos.z - Math.cos(yaw.current) * horizontal,
    )
    // Over-the-shoulder offset in flight keeps the player off the centre reticle.
    shoulder.current = THREE.MathUtils.damp(shoulder.current, runtime.playerFlying ? 1.25 : 0, 4, dt)
    const sideX = -Math.cos(yaw.current) * shoulder.current
    const sideZ = Math.sin(yaw.current) * shoulder.current
    desired.current.x += sideX
    desired.current.z += sideZ
    desired.current.y = Math.max(desired.current.y, terrainHeight(desired.current.x, desired.current.z) + 1.7)

    const smoothing = 1 - Math.exp(-dt * 7.5)
    camera.position.lerp(desired.current, smoothing)

    look.current.set(runtime.playerPos.x + sideX, runtime.playerPos.y + 1.35, runtime.playerPos.z + sideZ)
    const lockedPosition = runtime.lockedEnemyId ? runtime.enemyPositions.get(runtime.lockedEnemyId) : undefined
    if (lockedPosition) {
      look.current.lerp(new THREE.Vector3(lockedPosition.x, lockedPosition.y + 1.1, lockedPosition.z), 0.58)
    }
    camera.lookAt(look.current)

    if (runtime.cameraShake > 0) {
      if (!runtime.reducedMotion) {
        const amount = runtime.cameraShake * 0.36
        camera.position.x += (Math.random() - 0.5) * amount
        camera.position.y += (Math.random() - 0.5) * amount
        camera.position.z += (Math.random() - 0.5) * amount
      }
      runtime.cameraShake = Math.max(0, runtime.cameraShake - dt * 2.3)
    }

    const targetFov = fov.current.value + speedFactor * 0.3
    if (Math.abs(camera.fov - targetFov) > 0.02) {
      camera.fov = THREE.MathUtils.lerp(camera.fov, targetFov, 1 - Math.exp(-dt * 5))
      camera.updateProjectionMatrix()
    }
  })

  return null
}
