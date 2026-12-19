import * as THREE from 'three'

// Soft 3-band ramp: linear filtering between texels gives the anime "soft terminator" instead of hard steps.
const ramp = new Uint8Array([105, 105, 105, 255, 150, 150, 150, 255, 235, 235, 235, 255, 255, 255, 255, 255])
export const softRamp = new THREE.DataTexture(ramp, 4, 1, THREE.RGBAFormat)
softRamp.minFilter = THREE.LinearFilter
softRamp.magFilter = THREE.LinearFilter
softRamp.generateMipmaps = false
softRamp.needsUpdate = true

export const sharedUniforms = {
  uTime: { value: 0 },
}

const cache = new Map<string, THREE.MeshToonMaterial>()

/** Convert a glTF PBR material into the shared anime toon look (cached per source material). */
export function toonify(source: THREE.Material, opts: { vertexColors?: boolean; wind?: boolean; skinned?: boolean } = {}) {
  const key = `${source.uuid}:${opts.vertexColors ? 1 : 0}${opts.wind ? 1 : 0}`
  const hit = cache.get(key)
  if (hit) return hit
  const src = source as THREE.MeshStandardMaterial
  const hasMap = !!src.map
  const m = new THREE.MeshToonMaterial({
    color: hasMap ? new THREE.Color('#ffffff') : (src.color?.clone() ?? new THREE.Color('#ffffff')),
    map: src.map ?? null,
    emissive: src.emissive?.clone() ?? new THREE.Color('#000000'),
    emissiveMap: src.emissiveMap ?? null,
    emissiveIntensity: src.emissiveIntensity ?? 1,
    gradientMap: softRamp,
    vertexColors: !!opts.vertexColors,
    side: src.side,
    transparent: !!src.transparent,
    opacity: src.opacity ?? 1,
    alphaTest: src.alphaTest ?? 0,
    depthWrite: src.transparent && (src.alphaTest ?? 0) <= 0 ? false : true,
  })
  m.name = src.name
  if (opts.wind) addWind(m)
  cache.set(key, m)
  return m
}

/** Sway instanced foliage: displacement grows with height so trunks stay planted. */
function addWind(m: THREE.Material) {
  m.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = sharedUniforms.uTime
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float uTime;')
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        #ifdef USE_INSTANCING
          vec2 wp = instanceMatrix[3].xz;
        #else
          vec2 wp = vec2(0.0);
        #endif
        float sway = max(0.0, position.y - 2.0);
        transformed.x += sin(uTime * 1.3 + wp.x * 0.05 + position.y * 0.4) * 0.06 * sway;
        transformed.z += cos(uTime * 1.1 + wp.y * 0.05 + position.x * 0.5) * 0.045 * sway;`,
      )
  }
  m.customProgramCacheKey = () => 'wind'
}

/** Inverted-hull outline that also works on skinned meshes. */
export function outlineMaterial(width = 0.012, color = '#151a2a') {
  const m = new THREE.MeshBasicMaterial({ color, side: THREE.BackSide })
  m.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader.replace(
      '#include <skinning_vertex>',
      `#include <skinning_vertex>
      #ifdef USE_SKINNING
        transformed += normalize(objectNormal) * ${width.toFixed(4)};
      #else
        transformed += normalize(normal) * ${width.toFixed(4)};
      #endif`,
    )
  }
  m.customProgramCacheKey = () => `outline${width}`
  return m
}
