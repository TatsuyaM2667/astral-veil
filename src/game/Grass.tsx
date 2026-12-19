import { useMemo } from 'react'
import { useFrame } from '@react-three/fiber'
import * as THREE from 'three'
import { sharedUniforms } from './materials'
import { runtime } from './runtime'
import { heightGLSL, heightUniforms } from './shaderLib'
import { skyState } from './Sky'
import { CENTER, sites } from './terrain'
import { useGameStore } from './store'

const COUNT = { low: 50_000, medium: 120_000, high: 220_000, ultra: 360_000 } as const
const PATCH = 120

function bladeGeometry(count: number) {
  // 3-segment tapered blade, pre-bent; y in [0,1]
  const base = new THREE.BufferGeometry()
  const w = 0.055
  const pts = [
    [-w, 0], [w, 0],
    [-w * 0.8, 0.33], [w * 0.8, 0.33],
    [-w * 0.5, 0.66], [w * 0.5, 0.66],
    [0, 1],
  ]
  base.setAttribute('position', new THREE.Float32BufferAttribute(pts.flatMap(([x, y]) => [x, y, 0]), 3))
  base.setIndex([0, 1, 2, 2, 1, 3, 2, 3, 4, 4, 3, 5, 4, 5, 6])
  const g = new THREE.InstancedBufferGeometry()
  g.index = base.index
  g.attributes.position = base.attributes.position
  const side = Math.ceil(Math.sqrt(count))
  const spacing = PATCH / side
  const off = new Float32Array(count * 4)
  let s = 1234567
  const rnd = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296)
  for (let i = 0; i < count; i += 1) {
    off[i * 4] = ((i % side) + rnd()) * spacing
    off[i * 4 + 1] = (Math.floor(i / side) + rnd()) * spacing
    off[i * 4 + 2] = rnd()
    off[i * 4 + 3] = rnd()
  }
  g.setAttribute('aOffset', new THREE.InstancedBufferAttribute(off, 4))
  g.instanceCount = count
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e6)
  return g
}

export function Grass() {
  const quality = useGameStore((s) => s.settings.quality)
  const geometry = useMemo(() => bladeGeometry(COUNT[quality]), [quality])
  const material = useMemo(() => {
    const clear = [CENTER, ...sites].map((s) => new THREE.Vector3(s.x, s.z, s.id === 'center' ? 26 : 13))
    return new THREE.ShaderMaterial({
      uniforms: THREE.UniformsUtils.merge([
        THREE.UniformsLib.fog,
        {
          uCam: { value: new THREE.Vector3() },
          uPlayer: { value: new THREE.Vector3() },
          uSun: { value: new THREE.Vector3() },
          uSunColor: { value: new THREE.Color() },
          uAmbient: { value: new THREE.Color() },
          uDay: { value: 1 },
          uClear: { value: clear },
        },
      ]),
      vertexShader: GRASS_VERT,
      fragmentShader: GRASS_FRAG,
      side: THREE.DoubleSide,
      fog: true,
    })
  }, [])
  // uniforms that must stay shared by reference (merge() clones values)
  Object.assign(material.uniforms, heightUniforms(), { uTime: sharedUniforms.uTime })

  useFrame(({ camera }) => {
    const u = material.uniforms
    u.uCam.value.copy(camera.position)
    u.uPlayer.value.copy(runtime.playerPos)
    u.uSun.value.copy(runtime.sunDir)
    u.uSunColor.value.copy(skyState.sunColor).multiplyScalar(skyState.day)
    u.uAmbient.value.copy(skyState.zenith).lerp(skyState.horizon, 0.5).multiplyScalar(0.55).addScalar(0.12 * skyState.day + 0.03)
    u.uDay.value = skyState.day
  })

  return <mesh geometry={geometry} material={material} frustumCulled={false} />
}

const GRASS_VERT = /* glsl */ `
${heightGLSL}
#include <common>
#include <fog_pars_vertex>
uniform vec3 uCam, uPlayer;
uniform float uTime;
uniform vec3 uClear[7];
attribute vec4 aOffset;
varying float vH;
varying vec3 vTint;
varying float vFlower;
void main() {
  float P = ${PATCH.toFixed(1)};
  vec2 wp = uCam.xz + mod(aOffset.xy - uCam.xz + P * 0.5, P) - P * 0.5;
  float h = terrainH(wp);
  // slope from the heightfield: no grass on cliffs, beaches, peaks or plazas
  float hx = terrainH(wp + vec2(2.0, 0.0)) - h;
  float hz = terrainH(wp + vec2(0.0, 2.0)) - h;
  float slope = length(vec2(hx, hz)) / 2.0;
  float dens = smoothstep(0.75, 0.45, slope) * smoothstep(2.2, 3.6, h) * smoothstep(105.0, 80.0, h);
  for (int i = 0; i < 7; i++) dens *= smoothstep(uClear[i].z * 0.8, uClear[i].z, distance(wp, uClear[i].xy));
  float patchN = vnoise(wp * 0.035);
  dens *= smoothstep(0.15, 0.4, patchN + 0.2);
  float dist = distance(wp, uCam.xz);
  float fade = smoothstep(P * 0.5, P * 0.32, dist);
  float scale = (0.45 + aOffset.w * 0.6) * (0.6 + patchN * 0.8) * fade * step(aOffset.z, dens);
  if (scale < 0.02) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }

  vFlower = step(0.965, aOffset.w) * step(0.4, patchN);
  float ang = aOffset.z * 6.2831 * 7.0;
  vec3 p = position;
  p.y *= scale * 0.62 * (1.0 + vFlower * 0.3);
  p.x *= 0.7 + scale * 0.4;
  p.x *= 1.0 + vFlower * 1.5;
  // wind gusts travel across the field; tips move most
  float gust = vnoise(wp * 0.06 + uTime * vec2(0.35, 0.18));
  float bend = (0.25 + gust * 0.9) * position.y * position.y;
  vec2 wind = vec2(0.8, 0.45) * bend + vec2(sin(uTime * 2.3 + wp.x * 0.7), cos(uTime * 2.0 + wp.y * 0.6)) * 0.07 * position.y;
  // push away from the player
  vec2 away = wp - uPlayer.xz;
  float push = smoothstep(1.6, 0.0, length(away)) * step(abs(uPlayer.y - h), 2.5);
  wind += normalize(away + 1e-4) * push * 0.9 * position.y;
  vec3 local = vec3(cos(ang) * p.x, p.y, sin(ang) * p.x);
  vec3 world = vec3(wp.x, h - 0.05, wp.y) + local + vec3(wind.x, -length(wind) * 0.35 * scale, wind.y) * scale;
  vH = position.y;
  vTint = vec3(patchN, gust, aOffset.w);
  vec4 mvPosition = viewMatrix * vec4(world, 1.0);
  gl_Position = projectionMatrix * mvPosition;
  #include <fog_vertex>
}
`

const GRASS_FRAG = /* glsl */ `
#include <common>
#include <fog_pars_fragment>
uniform vec3 uSun, uSunColor, uAmbient;
uniform float uDay;
varying float vH;
varying vec3 vTint;
varying float vFlower;
void main() {
  vec3 root = mix(vec3(0.10, 0.26, 0.12), vec3(0.16, 0.30, 0.10), vTint.x);
  vec3 tip = mix(vec3(0.45, 0.78, 0.28), vec3(0.72, 0.82, 0.32), smoothstep(0.55, 0.9, vTint.x));
  vec3 col = mix(root, tip, smoothstep(0.0, 1.0, vH));
  vec3 flower = mix(vec3(1.0, 0.95, 0.7), vec3(0.75, 0.82, 1.0), step(0.5, fract(vTint.z * 31.0)));
  col = mix(col, flower, vFlower * smoothstep(0.75, 0.9, vH));
  float lambert = clamp(uSun.y * 0.8 + 0.35, 0.0, 1.0);
  vec3 light = uAmbient + uSunColor * lambert * 0.75;
  col *= light;
  col += uSunColor * pow(vH, 3.0) * vTint.y * 0.12; // sun-lit gust sheen
  gl_FragColor = vec4(col, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  #include <fog_fragment>
}
`
