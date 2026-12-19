import { useMemo } from 'react'
import { useFrame } from '@react-three/fiber'
import * as THREE from 'three'
import { sharedUniforms } from './materials'
import { runtime } from './runtime'
import { heightGLSL, heightUniforms } from './shaderLib'
import { skyState } from './Sky'
import { WATER_LEVEL } from './terrain'

export function Water() {
  const material = useMemo(() => {
    return new THREE.ShaderMaterial({
      uniforms: {
        ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog),
        ...heightUniforms(),
        uTime: sharedUniforms.uTime,
        uSun: { value: new THREE.Vector3() },
        uSunColor: { value: new THREE.Color() },
        uSky: { value: new THREE.Color() },
        uHorizon: { value: new THREE.Color() },
        uDay: { value: 1 },
        uLevel: { value: WATER_LEVEL },
      },
      vertexShader: WATER_VERT,
      fragmentShader: WATER_FRAG,
      transparent: true,
      depthWrite: false,
      fog: true,
    })
  }, [])

  const mesh = useMemo(() => {
    const g = new THREE.PlaneGeometry(9000, 9000, 1, 1)
    g.rotateX(-Math.PI / 2)
    const m = new THREE.Mesh(g, material)
    m.renderOrder = 2
    m.frustumCulled = false
    return m
  }, [material])

  useFrame(({ camera }) => {
    const u = material.uniforms
    u.uSun.value.copy(runtime.sunDir)
    u.uSunColor.value.copy(skyState.sunColor)
    u.uSky.value.copy(skyState.zenith)
    u.uHorizon.value.copy(skyState.horizon)
    u.uDay.value = skyState.day
    mesh.position.set(Math.round(camera.position.x / 64) * 64, WATER_LEVEL, Math.round(camera.position.z / 64) * 64)
  })

  return <primitive object={mesh} />
}

const WATER_VERT = /* glsl */ `
#include <common>
#include <fog_pars_vertex>
varying vec3 vWorld;
void main() {
  vec4 w = modelMatrix * vec4(position, 1.0);
  vWorld = w.xyz;
  vec4 mvPosition = viewMatrix * w;
  gl_Position = projectionMatrix * mvPosition;
  #include <fog_vertex>
}
`

const WATER_FRAG = /* glsl */ `
${heightGLSL}
#include <common>
#include <fog_pars_fragment>
uniform float uTime, uDay, uLevel;
uniform vec3 uSun, uSunColor, uSky, uHorizon;
varying vec3 vWorld;
void main() {
  vec2 p = vWorld.xz;
  float depth = uLevel - terrainH(p);
  if (depth < -0.3) discard;
  // two scrolling noise layers -> normal
  float e = 0.4;
  float n0 = vnoise(p * 0.12 + uTime * vec2(0.05, 0.03)) + vnoise(p * 0.37 - uTime * vec2(0.04, 0.07)) * 0.5;
  float nx = vnoise((p + vec2(e, 0.0)) * 0.12 + uTime * vec2(0.05, 0.03)) + vnoise((p + vec2(e, 0.0)) * 0.37 - uTime * vec2(0.04, 0.07)) * 0.5;
  float nz = vnoise((p + vec2(0.0, e)) * 0.12 + uTime * vec2(0.05, 0.03)) + vnoise((p + vec2(0.0, e)) * 0.37 - uTime * vec2(0.04, 0.07)) * 0.5;
  vec3 N = normalize(vec3((n0 - nx) * 2.2, 1.0, (n0 - nz) * 2.2));
  vec3 V = normalize(cameraPosition - vWorld);
  float fres = pow(1.0 - max(dot(N, V), 0.0), 4.0);

  vec3 shallow = vec3(0.18, 0.78, 0.74);
  vec3 mid = vec3(0.05, 0.42, 0.62);
  vec3 deep = vec3(0.01, 0.12, 0.30);
  vec3 col = mix(shallow, mid, smoothstep(0.0, 4.0, depth));
  col = mix(col, deep, smoothstep(4.0, 30.0, depth));
  col *= 0.25 + 0.75 * uDay;
  vec3 refl = mix(uHorizon, uSky, 0.35);
  col = mix(col, refl, clamp(fres * 0.9 + 0.08, 0.0, 1.0));
  vec3 R = reflect(-V, N);
  float spec = pow(max(dot(R, uSun), 0.0), 220.0) * step(0.0, uSun.y);
  col += uSunColor * spec * 6.0;
  // animated shoreline foam bands
  float band = sin(depth * 6.0 - uTime * 1.6 + vnoise(p * 0.5) * 4.0) * 0.5 + 0.5;
  float foam = smoothstep(0.9, 0.0, depth) * 0.9 + smoothstep(0.75, 0.95, band) * smoothstep(2.2, 0.3, depth) * 0.7;
  foam *= smoothstep(0.35, 0.6, vnoise(p * 1.7 + uTime * 0.3) + 0.25);
  col = mix(col, vec3(0.95, 0.98, 1.0) * (0.3 + 0.7 * uDay), clamp(foam, 0.0, 1.0));
  float alpha = mix(0.45, 0.94, smoothstep(0.0, 3.5, depth));
  alpha = max(alpha, foam);
  alpha *= smoothstep(-0.3, 0.05, depth);
  gl_FragColor = vec4(col, alpha);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  #include <fog_fragment>
}
`
