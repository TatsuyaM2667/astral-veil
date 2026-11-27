import { Suspense } from 'react'
import { Canvas } from '@react-three/fiber'
import { Physics } from '@react-three/rapier'
import {
  Bloom,
  DepthOfField,
  EffectComposer,
  Noise,
  SMAA,
  Vignette,
} from '@react-three/postprocessing'
import { SMAAPreset } from 'postprocessing'
import * as THREE from 'three'
import { CameraRig } from './game/CameraRig'
import { Enemies } from './game/Enemies'
import { FxLayer } from './game/Effects'
import { Player } from './game/Player'
import { HUD } from './game/HUD'
import { useGameStore } from './game/store'
import { World } from './game/World'

function PostFX() {
  const compact = typeof window !== 'undefined' && window.innerWidth < 820

  return (
    <EffectComposer multisampling={0}>
      <Bloom intensity={1.05} luminanceThreshold={0.58} luminanceSmoothing={0.32} mipmapBlur />
      {!compact && <DepthOfField worldFocusDistance={9} worldFocusRange={16} bokehScale={1.15} height={480} />}
      <Vignette offset={0.26} darkness={0.68} />
      <Noise opacity={0.018} />
      <SMAA preset={SMAAPreset.MEDIUM} />
    </EffectComposer>
  )
}

function Scene() {
  const runId = useGameStore((state) => state.runId)

  return (
    <Canvas
      shadows
      dpr={[1, 1.75]}
      camera={{ position: [0, 7, 24], fov: 58, near: 0.1, far: 700 }}
      gl={{ antialias: false, alpha: false, powerPreference: 'high-performance' }}
      onCreated={({ gl }) => {
        gl.toneMapping = THREE.ACESFilmicToneMapping
        gl.toneMappingExposure = 1.16
        gl.shadowMap.type = THREE.PCFShadowMap
      }}
    >
      <color attach="background" args={['#050b18']} />
      <fog attach="fog" args={['#0a1830', 52, 210]} />
      <Suspense fallback={null}>
        <Physics gravity={[0, -24, 0]} colliders={false} timeStep={1 / 60}>
          <group key={runId}>
            <World />
            <Player />
            <Enemies />
          </group>
        </Physics>
      </Suspense>
      <CameraRig />
      <FxLayer />
      <PostFX />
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
