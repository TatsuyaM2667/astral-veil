import { useLayoutEffect, useMemo, useRef } from 'react'
import { useFrame } from '@react-three/fiber'
import { RigidBody } from '@react-three/rapier'
import * as THREE from 'three'
import { audio } from './audio'
import { input } from './input'
import { palette } from './palette'
import { runtime } from './runtime'
import { ToonMesh, toonGradient } from './Toon'
import { createTerrainGeometry, scatter, terrainHeight, WATER_LEVEL, WORLD_SIZE } from './terrain'
import { useGameStore } from './store'
import { spawnFx } from './Effects'

type ScatterItem = (typeof scatter.trees)[number]

function Sky() {
  const material = useRef<THREE.ShaderMaterial>(null)

  useFrame((state) => {
    if (material.current) material.current.uniforms.uTime.value = state.clock.elapsedTime
  })

  return (
    <mesh scale={320} renderOrder={-10}>
      <sphereGeometry args={[1, 48, 32]} />
      <shaderMaterial
        ref={material}
        side={THREE.BackSide}
        depthWrite={false}
        uniforms={{ uTime: { value: 0 } }}
        vertexShader={`
          varying vec3 vDir;
          void main() {
            vDir = normalize(position);
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          }
        `}
        fragmentShader={`
          uniform float uTime;
          varying vec3 vDir;
          float hash(vec2 p) {
            return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
          }
          void main() {
            float h = clamp(vDir.y * 0.5 + 0.5, 0.0, 1.0);
            vec3 horizon = vec3(0.065, 0.16, 0.28);
            vec3 zenith = vec3(0.012, 0.028, 0.085);
            vec3 color = mix(horizon, zenith, pow(h, 0.72));
            vec3 sunDir = normalize(vec3(-0.42, 0.38, 0.82));
            float sun = pow(max(dot(vDir, sunDir), 0.0), 64.0);
            color += vec3(1.0, 0.72, 0.44) * sun * 1.9;
            float glow = pow(max(dot(vDir, sunDir), 0.0), 6.0);
            color += vec3(0.42, 0.28, 0.19) * glow * 0.4;
            float band = sin(vDir.x * 11.0 + uTime * 0.11 + sin(vDir.z * 8.0) * 1.4) * 0.5 + 0.5;
            band *= smoothstep(0.02, 0.42, vDir.y) * (1.0 - smoothstep(0.55, 0.96, vDir.y));
            color += vec3(0.10, 0.34, 0.39) * band * 0.32;
            float stars = step(0.9986, hash(floor(vDir.xz * 240.0 + vDir.y * 70.0)));
            color += vec3(stars) * smoothstep(0.06, 0.55, vDir.y) * (0.5 + 0.5 * sin(uTime * 2.0 + vDir.x * 40.0));
            gl_FragColor = vec4(color, 1.0);
          }
        `}
      />
    </mesh>
  )
}

function Water() {
  const material = useRef<THREE.ShaderMaterial>(null)

  useFrame((state) => {
    if (material.current) material.current.uniforms.uTime.value = state.clock.elapsedTime
  })

  return (
    <mesh position={[0, WATER_LEVEL, 0]} rotation={[-Math.PI / 2, 0, 0]} renderOrder={2}>
      <planeGeometry args={[WORLD_SIZE, WORLD_SIZE, 128, 128]} />
      <shaderMaterial
        ref={material}
        transparent
        depthWrite={false}
        uniforms={{
          uTime: { value: 0 },
          uDeep: { value: new THREE.Color('#0c3040') },
          uShallow: { value: new THREE.Color('#2c8490') },
        }}
        vertexShader={`
          uniform float uTime;
          varying vec3 vWorld;
          varying float vWave;
          void main() {
            vec3 p = position;
            float wave = sin(p.x * 0.16 + uTime * 0.9) * 0.16
              + cos(p.y * 0.22 - uTime * 0.7) * 0.12
              + sin((p.x + p.y) * 0.07 + uTime * 0.42) * 0.1;
            p.z += wave;
            vWave = wave;
            vec4 world = modelMatrix * vec4(p, 1.0);
            vWorld = world.xyz;
            gl_Position = projectionMatrix * viewMatrix * world;
          }
        `}
        fragmentShader={`
          uniform float uTime;
          uniform vec3 uDeep;
          uniform vec3 uShallow;
          varying vec3 vWorld;
          varying float vWave;
          void main() {
            vec3 viewDir = normalize(cameraPosition - vWorld);
            float fresnel = pow(1.0 - clamp(viewDir.y, 0.0, 1.0), 2.6);
            float ripple = sin(vWorld.x * 1.7 + uTime * 2.1) * sin(vWorld.z * 1.4 - uTime * 1.5);
            vec3 color = mix(uDeep, uShallow, clamp(vWave * 1.7 + 0.52, 0.0, 1.0));
            color += vec3(0.58, 0.92, 1.0) * pow(max(ripple, 0.0), 14.0) * 0.65;
            color += vec3(0.22, 0.52, 0.68) * fresnel * 0.75;
            gl_FragColor = vec4(color, 0.78 + fresnel * 0.16);
          }
        `}
      />
    </mesh>
  )
}

function Fireflies() {
  const material = useRef<THREE.ShaderMaterial>(null)
  const geometry = useMemo(() => {
    const count = 420
    const positions = new Float32Array(count * 3)
    const phases = new Float32Array(count)
    for (let i = 0; i < count; i += 1) {
      const angle = Math.random() * Math.PI * 2
      const radius = Math.sqrt(Math.random()) * 68
      positions[i * 3] = Math.cos(angle) * radius
      positions[i * 3 + 1] = terrainHeight(positions[i * 3], positions[i * 3 + 2]) + 0.8 + Math.random() * 5
      positions[i * 3 + 2] = Math.sin(angle) * radius
      phases[i] = Math.random() * Math.PI * 2
    }
    const result = new THREE.BufferGeometry()
    result.setAttribute('position', new THREE.BufferAttribute(positions, 3))
    result.setAttribute('aPhase', new THREE.BufferAttribute(phases, 1))
    return result
  }, [])

  useFrame((state) => {
    if (material.current) material.current.uniforms.uTime.value = state.clock.elapsedTime
  })

  return (
    <points geometry={geometry} frustumCulled={false}>
      <shaderMaterial
        ref={material}
        transparent
        depthWrite={false}
        blending={THREE.AdditiveBlending}
        uniforms={{ uTime: { value: 0 }, uColor: { value: new THREE.Color(palette.gold) } }}
        vertexShader={`
          attribute float aPhase;
          uniform float uTime;
          varying float vGlow;
          void main() {
            vec3 p = position;
            p.y += sin(uTime * 0.8 + aPhase) * 0.9;
            p.x += cos(uTime * 0.43 + aPhase * 1.7) * 0.6;
            p.z += sin(uTime * 0.37 + aPhase * 2.3) * 0.5;
            vec4 mv = modelViewMatrix * vec4(p, 1.0);
            gl_PointSize = clamp((2.4 + 1.6 * sin(uTime * 1.7 + aPhase)) * (150.0 / -mv.z), 1.0, 11.0);
            gl_Position = projectionMatrix * mv;
            vGlow = 0.45 + 0.55 * (sin(uTime * 2.2 + aPhase) * 0.5 + 0.5);
          }
        `}
        fragmentShader={`
          uniform vec3 uColor;
          varying float vGlow;
          void main() {
            vec2 uv = gl_PointCoord - 0.5;
            float d = length(uv);
            if (d > 0.5) discard;
            float alpha = smoothstep(0.5, 0.05, d) * vGlow;
            gl_FragColor = vec4(uColor * (1.0 + vGlow * 0.8), alpha);
          }
        `}
      />
    </points>
  )
}

function InstancedField({
  items,
  geometry,
  colors,
  offsetY = 0,
  flatScale = 1,
}: {
  items: ScatterItem[]
  geometry: THREE.BufferGeometry
  colors: [string, string]
  offsetY?: number
  flatScale?: number
}) {
  const mesh = useRef<THREE.InstancedMesh>(null)

  useLayoutEffect(() => {
    if (!mesh.current) return
    const dummy = new THREE.Object3D()
    const a = new THREE.Color(colors[0])
    const b = new THREE.Color(colors[1])
    const color = new THREE.Color()
    items.forEach((item, index) => {
      dummy.position.set(item.position[0], item.position[1] + offsetY * item.scale, item.position[2])
      dummy.rotation.set(0, item.rotation, 0)
      dummy.scale.set(item.scale, item.scale * flatScale, item.scale)
      dummy.updateMatrix()
      mesh.current!.setMatrixAt(index, dummy.matrix)
      color.copy(a).lerp(b, item.tint)
      mesh.current!.setColorAt(index, color)
    })
    mesh.current.instanceMatrix.needsUpdate = true
    if (mesh.current.instanceColor) mesh.current.instanceColor.needsUpdate = true
  }, [items, geometry, colors, offsetY, flatScale])

  return (
    <instancedMesh ref={mesh} args={[geometry, undefined, items.length]} castShadow receiveShadow>
      <meshToonMaterial gradientMap={toonGradient} vertexColors side={THREE.DoubleSide} />
    </instancedMesh>
  )
}

function Vegetation() {
  const trunk = useMemo(() => new THREE.CylinderGeometry(0.18, 0.34, 2.2, 5), [])
  const canopy = useMemo(() => new THREE.ConeGeometry(1.45, 3.4, 6, 2), [])
  const rock = useMemo(() => new THREE.IcosahedronGeometry(1, 0), [])
  const blade = useMemo(() => new THREE.ConeGeometry(0.16, 1.2, 3, 1), [])
  const crystal = useMemo(() => new THREE.OctahedronGeometry(1, 0), [])

  return (
    <group>
      <InstancedField items={scatter.trees} geometry={trunk} colors={['#4b3a35', '#6b5140']} offsetY={1.1} />
      <InstancedField items={scatter.trees} geometry={canopy} colors={['#255b4d', '#4d9a6b']} offsetY={3.3} />
      <InstancedField items={scatter.rocks} geometry={rock} colors={['#4d5866', '#828d96']} offsetY={0.3} flatScale={0.72} />
      <InstancedField items={scatter.grass} geometry={blade} colors={['#356b53', '#7fbf73']} offsetY={0.55} />
      <InstancedField items={scatter.crystals} geometry={crystal} colors={['#39c8d8', '#a98cff']} flatScale={1.5} />
    </group>
  )
}

function Ruins({ activated }: { activated: boolean }) {
  const ring = useMemo(() => new THREE.TorusGeometry(1, 0.055, 8, 64), [])
  const pillar = useMemo(() => new THREE.CylinderGeometry(0.42, 0.56, 4.4, 7), [])
  const capital = useMemo(() => new THREE.BoxGeometry(1.2, 0.32, 1.2), [])
  const platform = useMemo(() => new THREE.CylinderGeometry(6.2, 6.6, 0.5, 32), [])
  const innerPlatform = useMemo(() => new THREE.CylinderGeometry(4.5, 5, 0.45, 32), [])
  const altar = useMemo(() => new THREE.CylinderGeometry(2.7, 3.1, 0.4, 24), [])
  const baseY = terrainHeight(0, 0)

  return (
    <group position={[0, baseY, 0]}>
      <ToonMesh geometry={platform} color="#6a7480" position={[0, 0.1, 0]} outline={false} />
      <ToonMesh geometry={innerPlatform} color="#87919b" position={[0, 0.52, 0]} outline={false} />
      <ToonMesh geometry={altar} color="#6a7480" position={[0, 0.94, 0]} outline={false} />
      {Array.from({ length: 6 }, (_, index) => {
        const angle = (index / 6) * Math.PI * 2
        return (
          <group key={index} position={[Math.cos(angle) * 5.2, 2.65, Math.sin(angle) * 5.2]} rotation={[0, -angle, 0]}>
            <ToonMesh geometry={pillar} color="#7c8791" />
            <ToonMesh geometry={capital} color="#9aa5ae" position={[0, 2.35, 0]} outline={false} />
          </group>
        )
      })}
      {[1.8, 3.1, 4.4].map((radius, index) => (
        <mesh key={radius} geometry={ring} position={[0, 1.25 + index * 0.02, 0]} rotation={[-Math.PI / 2, 0, 0]} scale={radius}>
          <meshBasicMaterial
            color={activated ? palette.gold : palette.aqua}
            transparent
            opacity={activated ? 0.85 : 0.38}
            blending={THREE.AdditiveBlending}
            depthWrite={false}
            toneMapped={false}
          />
        </mesh>
      ))}
      <pointLight position={[0, 3.2, 0]} color={activated ? palette.gold : palette.cyan} intensity={activated ? 28 : 9} distance={26} decay={2} />
    </group>
  )
}

function Beacon() {
  const group = useRef<THREE.Group>(null)
  const core = useRef<THREE.Mesh>(null)
  const light = useRef<THREE.PointLight>(null)
  const activatedOnce = useRef(false)
  const crystals = useGameStore((state) => state.crystals)
  const required = useGameStore((state) => state.requiredCrystals)
  const ready = crystals >= required

  useFrame((state, delta) => {
    const elapsed = state.clock.elapsedTime
    if (group.current) group.current.rotation.y += delta * (ready ? 0.9 : 0.25)
    if (core.current) {
      const scale = 0.9 + Math.sin(elapsed * (ready ? 4 : 1.6)) * (ready ? 0.16 : 0.07)
      core.current.scale.setScalar(scale)
    }
    if (light.current) light.current.intensity = ready ? 26 + Math.sin(elapsed * 5) * 8 : 7

    if (ready && !activatedOnce.current) {
      activatedOnce.current = true
      const y = terrainHeight(0, 0) + 3.4
      spawnFx({ kind: 'burst', position: [0, y, 0], color: palette.gold, scale: 9, life: 1.4 })
      audio.play('beacon')
      useGameStore.getState().setNotice('中央の灯が共鳴した。Eで起動する。')
    }

    if (ready && input.consume('interact') && runtime.playerPos.length() < 8) {
      useGameStore.getState().complete()
      spawnFx({ kind: 'burst', position: [0, terrainHeight(0, 0) + 3, 0], color: palette.moon, scale: 18, life: 2.2 })
    }
  })

  return (
    <group ref={group} position={[0, terrainHeight(0, 0) + 3.4, 0]}>
      <mesh ref={core}>
        <icosahedronGeometry args={[0.72, 1]} />
        <meshStandardMaterial
          color={ready ? palette.gold : palette.aqua}
          emissive={ready ? palette.gold : palette.cyan}
          emissiveIntensity={ready ? 5 : 2}
          toneMapped={false}
        />
      </mesh>
      <mesh rotation={[-Math.PI / 2, 0, 0]} scale={2.3}>
        <torusGeometry args={[1, 0.035, 8, 64]} />
        <meshBasicMaterial color={ready ? palette.gold : palette.cyan} transparent opacity={0.7} blending={THREE.AdditiveBlending} depthWrite={false} toneMapped={false} />
      </mesh>
      <mesh rotation={[Math.PI / 2.8, 0, 0]} scale={1.7}>
        <torusGeometry args={[1, 0.03, 8, 64]} />
        <meshBasicMaterial color={palette.violet} transparent opacity={0.55} blending={THREE.AdditiveBlending} depthWrite={false} toneMapped={false} />
      </mesh>
      <pointLight ref={light} color={ready ? palette.gold : palette.cyan} intensity={8} distance={24} decay={2} />
    </group>
  )
}

function Clouds() {
  const group = useRef<THREE.Group>(null)
  const geometry = useMemo(() => new THREE.IcosahedronGeometry(1, 1), [])
  const clouds = useMemo(
    () =>
      Array.from({ length: 22 }, (_, index) => {
        const angle = (index / 22) * Math.PI * 2 + 0.6
        const radius = 55 + (index % 5) * 9
        return {
          position: [Math.cos(angle) * radius, 28 + (index % 4) * 4, Math.sin(angle) * radius] as [number, number, number],
          scale: [7 + (index % 3) * 2, 1.5 + (index % 2) * 0.5, 4 + (index % 4)] as [number, number, number],
        }
      }),
    [],
  )

  useFrame((_, delta) => {
    if (group.current) group.current.rotation.y += delta * 0.006
  })

  return (
    <group ref={group}>
      {clouds.map((cloud, index) => (
        <mesh key={index} geometry={geometry} position={cloud.position} scale={cloud.scale}>
          <meshBasicMaterial color="#9fc5dd" transparent opacity={0.1} depthWrite={false} />
        </mesh>
      ))}
    </group>
  )
}

function FloatingIslands() {
  const group = useRef<THREE.Group>(null)
  const islandGeometry = useMemo(() => new THREE.ConeGeometry(1, 2, 6, 2), [])
  const islands = useMemo(
    () =>
      Array.from({ length: 9 }, (_, index) => {
        const angle = (index / 9) * Math.PI * 2 + 0.3
        const radius = 78 + (index % 3) * 14
        return {
          position: [Math.cos(angle) * radius, 18 + (index % 4) * 7, Math.sin(angle) * radius] as [number, number, number],
          scale: 4 + (index % 4) * 2.5,
        }
      }),
    [],
  )

  useFrame((state, delta) => {
    if (group.current) group.current.rotation.y += delta * 0.004
    group.current?.children.forEach((child, index) => {
      child.position.y = islands[index].position[1] + Math.sin(state.clock.elapsedTime * 0.35 + index) * 0.8
    })
  })

  return (
    <group ref={group}>
      {islands.map((island, index) => (
        <group key={index} position={[island.position[0], island.position[1], island.position[2]]}>
          <ToonMesh geometry={islandGeometry} color="#5b6b76" scale={island.scale} rotation={[Math.PI, 0, 0]} outline={false} />
          <ToonMesh geometry={islandGeometry} color="#3e7a62" scale={island.scale * 0.85} position={[0, island.scale * 0.7, 0]} outline={false} />
        </group>
      ))}
    </group>
  )
}

function Terrain() {
  const geometry = useMemo(() => createTerrainGeometry(), [])

  return (
    <RigidBody type="fixed" colliders="trimesh">
      <mesh geometry={geometry} receiveShadow>
        <meshToonMaterial vertexColors gradientMap={toonGradient} />
      </mesh>
    </RigidBody>
  )
}

export function World() {
  const crystals = useGameStore((state) => state.crystals)
  const required = useGameStore((state) => state.requiredCrystals)
  const activated = crystals >= required

  return (
    <group>
      <Sky />
      <Clouds />
      <FloatingIslands />
      <ambientLight intensity={0.55} color="#9fc6ff" />
      <hemisphereLight args={['#cfe8ff', '#244032', 1.15]} />
      <directionalLight
        position={[-38, 58, 42]}
        intensity={2.5}
        color="#ffe0b6"
        castShadow
        shadow-mapSize={[2048, 2048]}
        shadow-camera-left={-55}
        shadow-camera-right={55}
        shadow-camera-top={55}
        shadow-camera-bottom={-55}
        shadow-camera-far={160}
        shadow-bias={-0.0004}
      />
      <pointLight position={[22, 14, -18]} color={palette.violet} intensity={16} distance={55} decay={2} />
      <Terrain />
      <Water />
      <Vegetation />
      <Ruins activated={activated} />
      <Beacon />
      <Fireflies />
    </group>
  )
}
