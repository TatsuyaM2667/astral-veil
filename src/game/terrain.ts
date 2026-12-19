import * as THREE from "three";
import { mulberry32, smoothstep } from "./noise";

// World: a 2 km island generated at startup by the Zig/Wasm kernel (wasm/terrain.zig).
export const WORLD_SIZE = 2048;
export const HALF_WORLD = WORLD_SIZE / 2;
export const WATER_LEVEL = 0;
export const SEED = 20261207;

let N = 1024;
let CELL = WORLD_SIZE / N;
let heights = new Float32Array(0);
let flows = new Float32Array(0);
export let heightTexture: THREE.DataTexture;

export async function initTerrain(onProgress?: (label: string) => void) {
  onProgress?.("地形カーネルを読み込み中 (Zig → Wasm)");
  const bytes = await fetch(`${import.meta.env.BASE_URL}terrain.wasm`).then(
    (r) => {
      if (!r.ok) throw new Error(`terrain.wasm: HTTP ${r.status}`);
      return r.arrayBuffer();
    },
  );
  const { instance } = await WebAssembly.instantiate(bytes);
  const e = instance.exports as {
    memory: WebAssembly.Memory;
    size: () => number;
    heightPtr: () => number;
    flowPtr: () => number;
    generate: (seed: number, droplets: number) => void;
  };
  onProgress?.("水滴浸食シミュレーション中");
  await new Promise((r) => setTimeout(r, 30)); // let the loading label paint
  e.generate(SEED, 260_000);
  N = e.size();
  CELL = WORLD_SIZE / N;
  heights = new Float32Array(e.memory.buffer, e.heightPtr(), N * N).slice();
  flows = new Float32Array(e.memory.buffer, e.flowPtr(), N * N).slice();
  heightTexture = new THREE.DataTexture(
    heights,
    N,
    N,
    THREE.RedFormat,
    THREE.FloatType,
  );
  heightTexture.needsUpdate = true;
  onProgress?.("植生と遺跡を配置中");
  buildScatter();
}

export function heightGrid() {
  return { N, CELL, heights, flows };
}

const toGrid = (w: number) => (w + HALF_WORLD) / CELL - 0.5;

export function terrainHeight(x: number, z: number) {
  const gx = Math.min(N - 1.001, Math.max(0, toGrid(x)));
  const gz = Math.min(N - 1.001, Math.max(0, toGrid(z)));
  const ix = Math.floor(gx);
  const iz = Math.floor(gz);
  const u = gx - ix;
  const v = gz - iz;
  const i = iz * N + ix;
  return (
    heights[i] * (1 - u) * (1 - v) +
    heights[i + 1] * u * (1 - v) +
    heights[i + N] * (1 - u) * v +
    heights[i + N + 1] * u * v
  );
}

export function terrainFlow(x: number, z: number) {
  const ix = Math.min(N - 1, Math.max(0, Math.round(toGrid(x))));
  const iz = Math.min(N - 1, Math.max(0, Math.round(toGrid(z))));
  return flows[iz * N + ix];
}

const _n = new THREE.Vector3();
export function terrainNormal(x: number, z: number, out = _n) {
  const e = CELL;
  return out
    .set(
      terrainHeight(x - e, z) - terrainHeight(x + e, z),
      2 * e,
      terrainHeight(x, z - e) - terrainHeight(x, z + e),
    )
    .normalize();
}

// ---------------------------------------------------------------- placement
export type Placement = {
  x: number;
  y: number;
  z: number;
  rot: number;
  scale: number;
  kind: number;
};
export type Site = {
  id: string;
  name: string;
  x: number;
  y: number;
  z: number;
};

export const scatter = {
  trees: [] as Placement[], // kind: 0-2 broadleaf, 3-4 pine
  rocks: [] as Placement[], // kind: 0-2 boulder, 3 cliff
};
export const sites: Site[] = [];
export const CENTER: Site = {
  id: "center",
  name: "星紗の祭壇",
  x: 0,
  y: 0,
  z: 0,
};

const SITE_NAMES = [
  "風鳴りの環",
  "沈黙の門",
  "灰燼の柱廊",
  "潮騒の碑",
  "紫苑の庭",
  "暁の見張り台",
];

function forestDensity(x: number, z: number) {
  const n =
    Math.sin(x * 0.011 + Math.sin(z * 0.007) * 2) *
    Math.cos(z * 0.013 - Math.sin(x * 0.005) * 1.6);
  return smoothstep(-0.1, 0.55, n);
}

function buildScatter() {
  scatter.trees.length = 0;
  scatter.rocks.length = 0;
  sites.length = 0;
  const random = mulberry32(SEED);
  const nrm = new THREE.Vector3();
  CENTER.y = terrainHeight(0, 0);

  // sites: ring of flat-ish spots around the centre
  for (let k = 0; k < SITE_NAMES.length; k += 1) {
    let best: Site | null = null;
    let bestScore = -Infinity;
    for (let t = 0; t < 60; t += 1) {
      const a = (k / SITE_NAMES.length) * Math.PI * 2 + (random() - 0.5) * 0.7;
      const r = 260 + random() * 420;
      const x = Math.cos(a) * r;
      const z = Math.sin(a) * r;
      const y = terrainHeight(x, z);
      const flat = terrainNormal(x, z, nrm).y;
      const score = flat * 3 - Math.abs(y - 30) * 0.01 - (y < 4 ? 10 : 0);
      if (score > bestScore) {
        bestScore = score;
        best = { id: `site-${k}`, name: SITE_NAMES[k], x, y, z };
      }
    }
    if (best) sites.push(best);
  }
  const nearSite = (x: number, z: number, r: number) =>
    Math.hypot(x, z) < 34 + r ||
    sites.some((s) => Math.hypot(x - s.x, z - s.z) < 18 + r);

  const step = 7;
  for (let gz = -HALF_WORLD; gz < HALF_WORLD; gz += step) {
    for (let gx = -HALF_WORLD; gx < HALF_WORLD; gx += step) {
      const x = gx + random() * step;
      const z = gz + random() * step;
      const y = terrainHeight(x, z);
      if (y < 2.5) continue;
      const up = terrainNormal(x, z, nrm).y;
      const roll = random();
      if (up > 0.86 && y < 110 && !nearSite(x, z, 4)) {
        const density = forestDensity(x, z) * (y > 60 ? 0.6 : 1) * 0.55;
        if (roll < density) {
          const pine = y > 45 || random() < 0.2;
          scatter.trees.push({
            x,
            y: y - 0.2,
            z,
            rot: random() * 6.28,
            scale: 0.8 + random() * 0.6,
            kind: pine
              ? 3 + Math.floor(random() * 2)
              : Math.floor(random() * 3),
          });
          continue;
        }
      }
      if (up < 0.72 && roll < 0.09 && !nearSite(x, z, 0)) {
        scatter.rocks.push({
          x,
          y,
          z,
          rot: random() * 6.28,
          scale: 1.6 + random() * 2.6,
          kind: 3,
        });
      } else if (roll > 0.985 && !nearSite(x, z, 0)) {
        scatter.rocks.push({
          x,
          y,
          z,
          rot: random() * 6.28,
          scale: 0.5 + random() * 1.6,
          kind: Math.floor(random() * 3),
        });
      }
    }
  }
}

export function spawnPoint() {
  const x = -511;
  const z = 461;
  return [x, terrainHeight(x, z) + 15, z] as [number, number, number];
}
