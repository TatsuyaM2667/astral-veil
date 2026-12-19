import { Suspense, useRef, useState } from 'react'
import { Canvas, useFrame } from '@react-three/fiber'
import { PerformanceMonitor } from '@react-three/drei'
import { Physics } from '@react-three/rapier'
import { Bloom, EffectComposer, SMAA, ToneMapping, Vignette } from '@react-three/postprocessing'
import { SMAAPreset, ToneMappingMode } from 'postprocessing'
import * as THREE from 'three'
import { CameraRig } from './game/CameraRig'
import { Boss } from './game/Boss'
import { FxLayer } from './game/Effects'
import { Player } from './game/Player'
import { HUD } from './game/HUD'
import { runtime } from './game/runtime'
import { useGameStore } from './game/store'
import { World } from './game/World'

function PostFX() {
  return (
    <EffectComposer multisampling={0} frameBufferType={THREE.HalfFloatType}>
      <Bloom intensity={0.9} luminanceThreshold={0.85} luminanceSmoothing={0.2} mipmapBlur />
      <ToneMapping mode={ToneMappingMode.NEUTRAL} />
      <Vignette offset={0.3} darkness={0.5} />
      <SMAA preset={SMAAPreset.HIGH} />
    </EffectComposer>
  )
}

/** Smoothed frame rate for the HUD. */
function FrameStats() {
  const acc = useRef({ t: 0, n: 0 })
  useFrame((_, delta) => {
    acc.current.t += delta
    acc.current.n += 1
    if (acc.current.t > 0.5) {
      runtime.fps = Math.round(acc.current.n / acc.current.t)
      acc.current = { t: 0, n: 0 }
    }
  })
  return null
}

function Scene() {
  const runId = useGameStore((s) => s.runId)
  const settings = useGameStore((s) => s.settings)
  const [perf, setPerf] = useState(1)
  // shortcut: devicePixelRatio is read once per render, so dragging the window to another monitor needs a settings change to pick up the new DPR
  const base = window.devicePixelRatio * settings.renderScale
  const dpr = Math.max(0.5, base * (0.5 + 0.5 * perf))
  const fogFar = settings.quality === 'ultra' ? 2600 : 1900

  return (
    <Canvas
      shadows="soft"
      dpr={dpr}
      camera={{ position: [0, 40, 60], fov: 58, near: 0.3, far: 6000 }}
      gl={{ antialias: false, alpha: false, powerPreference: 'high-performance', stencil: false }}
    >
      <PerformanceMonitor bounds={(hz) => [Math.min(55, hz * 0.85), Math.min(hz, 120)]} onChange={({ factor }) => setPerf(factor)} flipflops={6}>
        <fog attach="fog" args={['#b6def5', 260, fogFar]} />
        <Suspense fallback={null}>
          <Physics gravity={[0, -24, 0]} colliders={false} timeStep={1 / 60}>
            <World />
            <group key={runId}>
              <Player />
              <Boss />
            </group>
          </Physics>
        </Suspense>
        <CameraRig />
        <FxLayer />
        <FrameStats />
        <PostFX />
      </PerformanceMonitor>
    </Canvas>
  )
}

export default function App() {
  return (
    <div className="app">
      <Scene />
      <HUD />
    </div>
  )
}
