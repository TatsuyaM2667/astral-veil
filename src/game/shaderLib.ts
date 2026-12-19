import * as THREE from 'three'
import { heightGrid, heightTexture, HALF_WORLD } from './terrain'

/** GLSL helpers shared by grass and water: bilinear height lookup on the R32F heightmap (float textures are not filterable everywhere). */
export const heightGLSL = /* glsl */ `
uniform sampler2D uHeight;
uniform float uGridN;
uniform float uCell;
uniform float uHalf;
float hFetch(ivec2 c) {
  c = clamp(c, ivec2(0), ivec2(int(uGridN) - 1));
  return texelFetch(uHeight, c, 0).r;
}
float terrainH(vec2 p) {
  vec2 g = (p + uHalf) / uCell - 0.5;
  vec2 i = floor(g);
  vec2 f = g - i;
  ivec2 c = ivec2(i);
  return mix(mix(hFetch(c), hFetch(c + ivec2(1, 0)), f.x), mix(hFetch(c + ivec2(0, 1)), hFetch(c + ivec2(1, 1)), f.x), f.y);
}
float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
float vnoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash12(i), hash12(i + vec2(1, 0)), f.x), mix(hash12(i + vec2(0, 1)), hash12(i + vec2(1, 1)), f.x), f.y);
}
`

export function heightUniforms() {
  const { N, CELL } = heightGrid()
  return {
    uHeight: { value: heightTexture as THREE.Texture },
    uGridN: { value: N },
    uCell: { value: CELL },
    uHalf: { value: HALF_WORLD },
  }
}
