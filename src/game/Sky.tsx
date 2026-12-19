import { useEffect, useMemo, useRef } from 'react'
import { useFrame, useThree } from '@react-three/fiber'
import * as THREE from 'three'
import { sharedUniforms } from './materials'
import { runtime } from './runtime'
import { useGameStore } from './store'

const DAY_SECONDS = 720

const C = (h: string) => new THREE.Color(h)
const NIGHT = { zenith: C('#030817'), horizon: C('#0f1d3d') }
const DUSK = { zenith: C('#2b3d7c'), horizon: C('#ff9b6b') }
const DAY = { zenith: C('#2c6fd0'), horizon: C('#b6def5') }
const smooth = THREE.MathUtils.smoothstep

export const skyState = {
  zenith: new THREE.Color(),
  horizon: new THREE.Color(),
  sunColor: new THREE.Color(),
  day: 1,
}

function updatePalette(e: number) {
  const t1 = smooth(e, -0.22, 0.04)
  const t2 = smooth(e, 0.0, 0.42)
  skyState.zenith.copy(NIGHT.zenith).lerp(DUSK.zenith, t1).lerp(DAY.zenith, t2)
  skyState.horizon.copy(NIGHT.horizon).lerp(DUSK.horizon, t1).lerp(DAY.horizon, t2)
  skyState.sunColor.set('#ffac6b').lerp(C('#fff3df'), smooth(e, 0.02, 0.4))
  skyState.day = smooth(e, -0.12, 0.12)
}

const SHADOW_SIZE = { low: 1024, medium: 2048, high: 4096, ultra: 4096 } as const

export function SkyAndSun() {
  const quality = useGameStore((s) => s.settings.quality)
  const material = useRef<THREE.ShaderMaterial>(null)
  const sun = useRef<THREE.DirectionalLight>(null)
  const hemi = useRef<THREE.HemisphereLight>(null)
  const scene = useThree((s) => s.scene)
  const target = useMemo(() => new THREE.Object3D(), [])

  useEffect(() => {
    scene.add(target)
    return () => void scene.remove(target)
  }, [scene, target])

  const uniforms = useMemo(
    () => ({
      uSun: { value: new THREE.Vector3() },
      uZenith: { value: skyState.zenith },
      uHorizon: { value: skyState.horizon },
      uSunColor: { value: skyState.sunColor },
      uDay: { value: 1 },
      uTime: sharedUniforms.uTime,
    }),
    [],
  )

  useFrame((state, delta) => {
    const dt = Math.min(delta, 0.1)
    sharedUniforms.uTime.value = state.clock.elapsedTime
    if (useGameStore.getState().phase === 'playing') runtime.dayTime = (runtime.dayTime + dt / DAY_SECONDS) % 1
    const a = (runtime.dayTime - 0.25) * Math.PI * 2
    runtime.sunDir.set(Math.cos(a) * 0.82, Math.sin(a), 0.42).normalize()
    updatePalette(runtime.sunDir.y)
    uniforms.uSun.value.copy(runtime.sunDir)
    uniforms.uDay.value = skyState.day

    const fog = state.scene.fog as THREE.Fog | null
    if (fog) fog.color.copy(skyState.horizon).lerp(skyState.zenith, 0.15)
    state.scene.background = fog?.color ?? null

    const light = sun.current
    if (light) {
      const isDay = runtime.sunDir.y > -0.06
      const dir = isDay ? runtime.sunDir : _moon.copy(runtime.sunDir).negate()
      light.color.copy(isDay ? skyState.sunColor : _moonColor)
      light.intensity = isDay ? 3.0 * smooth(runtime.sunDir.y, -0.06, 0.16) : 0.55 * smooth(dir.y, 0, 0.2)
      // snap the shadow camera to texel-sized steps to stop shimmering while moving
      const step = 140 / SHADOW_SIZE[quality]
      target.position.set(Math.round(runtime.playerPos.x / step) * step, runtime.playerPos.y, Math.round(runtime.playerPos.z / step) * step)
      light.position.copy(target.position).addScaledVector(dir, 200)
      light.target = target
    }
    if (hemi.current) {
      hemi.current.color.copy(skyState.zenith).lerp(_white, 0.35)
      hemi.current.groundColor.set('#40533a').multiplyScalar(0.35 + skyState.day * 0.65)
      hemi.current.intensity = 0.55 + skyState.day * 0.9
    }
  })

  const size = SHADOW_SIZE[quality]
  return (
    <>
      <hemisphereLight ref={hemi} args={['#bfdfff', '#40533a', 1.2]} />
      <directionalLight
        ref={sun}
        castShadow={quality !== 'low'}
        shadow-mapSize={[size, size]}
        shadow-bias={-0.0004}
        shadow-normalBias={0.04}
        shadow-camera-left={-70}
        shadow-camera-right={70}
        shadow-camera-top={70}
        shadow-camera-bottom={-70}
        shadow-camera-near={1}
        shadow-camera-far={420}
        key={size}
      />
      <mesh scale={3400} renderOrder={-10} frustumCulled={false}>
        <sphereGeometry args={[1, 48, 24]} />
        <shaderMaterial
          ref={material}
          side={THREE.BackSide}
          depthWrite={false}
          fog={false}
          uniforms={uniforms}
          vertexShader={SKY_VERT}
          fragmentShader={SKY_FRAG}
        />
      </mesh>
    </>
  )
}

const _moon = new THREE.Vector3()
const _moonColor = C('#93b4ff')
const _white = C('#ffffff')

const SKY_VERT = /* glsl */ `
varying vec3 vDir;
void main() {
  vDir = normalize(position);
  vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  gl_Position = p.xyww; // pin to the far plane
}
`

const SKY_FRAG = /* glsl */ `
uniform vec3 uSun, uZenith, uHorizon, uSunColor;
uniform float uDay, uTime;
varying vec3 vDir;
float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.-2.*f);
  return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+vec2(1,1)),f.x),f.y); }
float fbm(vec2 p){ float s=0., a=.5; for(int i=0;i<5;i++){ s+=noise(p)*a; p=p*2.03+17.1; a*=.5; } return s; }
void main() {
  vec3 d = normalize(vDir);
  float h = max(d.y, 0.0);
  vec3 col = mix(uHorizon, uZenith, pow(h, 0.55));
  // horizon glow toward the sun (sunset scattering)
  float toward = max(dot(normalize(vec3(d.x, 0.0, d.z)), normalize(vec3(uSun.x, 0.0, uSun.z))), 0.0);
  col += uSunColor * pow(toward, 6.0) * exp(-h * 6.0) * (1.0 - uDay * 0.6) * 0.55;
  float sd = max(dot(d, uSun), 0.0);
  col += uSunColor * (pow(sd, 900.0) * 30.0 + pow(sd, 12.0) * 0.25) * smoothstep(-0.05, 0.05, uSun.y);
  // moon opposite the sun
  float md = max(dot(d, -uSun), 0.0);
  col += vec3(0.75, 0.85, 1.0) * (smoothstep(0.9993, 0.9996, md) * 2.5 + pow(md, 40.0) * 0.08) * (1.0 - uDay);
  // stars
  vec2 sp = d.xz / (d.y + 0.35) * 220.0;
  float star = step(0.9975, hash(floor(sp))) * (0.6 + 0.4 * sin(uTime * 3.0 + hash(floor(sp)) * 40.0));
  col += vec3(star) * (1.0 - uDay) * smoothstep(0.05, 0.3, d.y);
  // stylised anime cumulus: thresholded fbm on a sky plane, lit from the sun side
  if (d.y > 0.0) {
    vec2 uv = d.xz / (d.y + 0.12) * 1.3 + vec2(uTime * 0.006, uTime * 0.002);
    float n = fbm(uv);
    float n2 = fbm(uv + uSun.xz * 0.06);
    float cover = smoothstep(0.5, 0.62, n);
    float lit = clamp((n - n2) * 6.0 + 0.6, 0.0, 1.0);
    vec3 shade = mix(uZenith * 0.8 + vec3(0.25, 0.27, 0.35) * uDay, uHorizon, 0.4);
    vec3 cloud = mix(shade, mix(uSunColor, vec3(1.0), 0.45 * uDay) * (0.35 + 0.95 * uDay), lit);
    cloud += uSunColor * pow(sd, 8.0) * 0.6 * (1.0 - cover * 0.5);
    col = mix(col, cloud, cover * smoothstep(0.0, 0.16, d.y) * 0.95);
  }
  gl_FragColor = vec4(col, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`
