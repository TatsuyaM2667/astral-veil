import { useEffect, useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import { useGLTF } from "@react-three/drei";
import { useRapier } from "@react-three/rapier";
import * as THREE from "three";
import { audio } from "./audio";
import { spawnFx } from "./Effects";
import { Grass } from "./Grass";
import { input } from "./input";
import { toonify } from "./materials";
import { palette } from "./palette";
import { runtime } from "./runtime";
import { SkyAndSun } from "./Sky";
import {
  CENTER,
  HALF_WORLD,
  heightGrid,
  scatter,
  sites,
  terrainHeight,
  WORLD_SIZE,
  type Placement,
} from "./terrain";
import { Terrain } from "./Terrain";
import { useGameStore } from "./store";
import { Water } from "./Water";

export const PROPS_URL = `${import.meta.env.BASE_URL}models/props.glb`;
const TREE_KEYS = [
  "tree_broad_0",
  "tree_broad_1",
  "tree_broad_2",
  "tree_pine_0",
  "tree_pine_1",
];
const ROCK_KEYS = ["rock_0", "rock_1", "rock_2", "rock_cliff"];
const PROP_CHUNK = 128;
const PROP_CHUNKS = WORLD_SIZE / PROP_CHUNK;
const NEAR = { low: 280, medium: 400, high: 520, ultra: 700 } as const;
const FAR = 1700;

type Part = { geometry: THREE.BufferGeometry; material: THREE.Material };

/** Mesh parts of a named glTF node (multi-material meshes come in as a Group of Meshes). */
export function useParts(name: string, opts: { wind?: boolean } = {}) {
  const { scene } = useGLTF(PROPS_URL);
  return useMemo(() => {
    const node = scene.getObjectByName(name);
    if (!node) throw new Error(`props.glb is missing ${name}`);
    const parts: Part[] = [];
    node.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) return;
      const src = mesh.material as THREE.Material;
      const leafy = /leaf|pine/.test(src.name);
      parts.push({
        geometry: mesh.geometry,
        material: toonify(src, {
          vertexColors: !!mesh.geometry.attributes.color,
          wind: opts.wind && leafy,
        }),
      });
    });
    return parts;
  }, [scene, name, opts.wind]);
}

const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _s = new THREE.Vector3();
const _p = new THREE.Vector3();
const UP = new THREE.Vector3(0, 1, 0);

function fill(
  mesh: THREE.InstancedMesh,
  items: Placement[],
  yOffset = 0,
  scaleMul = 1,
) {
  items.forEach((it, i) => {
    _q.setFromAxisAngle(UP, it.rot);
    _s.setScalar(it.scale * scaleMul);
    _p.set(it.x, it.y + yOffset * it.scale, it.z);
    mesh.setMatrixAt(i, _m.compose(_p, _q, _s));
  });
  mesh.instanceMatrix.needsUpdate = true;
  mesh.computeBoundingSphere();
}

type Bucket = {
  cx: number;
  cz: number;
  near: THREE.Object3D[];
  far: THREE.Object3D[];
};

function proxyGeometries() {
  const broad = new THREE.IcosahedronGeometry(2.6, 0);
  broad.translate(0, 5.2, 0);
  const pine = new THREE.ConeGeometry(2.2, 7, 6);
  pine.translate(0, 4.6, 0);
  return { broad, pine };
}

/** Trees and rocks: one InstancedMesh per (chunk, kind, part) so the frustum culls whole chunks; far chunks swap to cheap proxies. */
function Vegetation() {
  const quality = useGameStore((s) => s.settings.quality);
  const treeParts = TREE_KEYS.map((k) => useParts(k, { wind: true })); // fixed-length list: hook order is stable
  const rockParts = ROCK_KEYS.map((k) => useParts(k));
  const proxies = useMemo(proxyGeometries, []);
  const proxyMat = useMemo(
    () => ({
      broad: toonify(new THREE.MeshStandardMaterial({ color: "#4f9a5c" })),
      pine: toonify(new THREE.MeshStandardMaterial({ color: "#2f6b52" })),
    }),
    [],
  );

  const { group, buckets } = useMemo(() => {
    const group = new THREE.Group();
    const buckets: Bucket[] = [];
    const byChunk = new Map<
      number,
      { trees: Placement[][]; rocks: Placement[][] }
    >();
    const key = (x: number, z: number) =>
      Math.min(PROP_CHUNKS - 1, Math.floor((z + HALF_WORLD) / PROP_CHUNK)) *
        PROP_CHUNKS +
      Math.min(PROP_CHUNKS - 1, Math.floor((x + HALF_WORLD) / PROP_CHUNK));
    const slot = (k: number) => {
      let b = byChunk.get(k);
      if (!b)
        byChunk.set(
          k,
          (b = {
            trees: TREE_KEYS.map(() => []),
            rocks: ROCK_KEYS.map(() => []),
          }),
        );
      return b;
    };
    for (const t of scatter.trees) slot(key(t.x, t.z)).trees[t.kind].push(t);
    for (const r of scatter.rocks) slot(key(r.x, r.z)).rocks[r.kind].push(r);

    for (const [k, b] of byChunk) {
      const bucket: Bucket = {
        cx: k % PROP_CHUNKS,
        cz: Math.floor(k / PROP_CHUNKS),
        near: [],
        far: [],
      };
      const add = (parts: Part[], items: Placement[], shadow: boolean) => {
        if (!items.length) return;
        for (const part of parts) {
          const im = new THREE.InstancedMesh(
            part.geometry,
            part.material,
            items.length,
          );
          fill(im, items);
          im.castShadow = shadow;
          im.receiveShadow = true;
          im.visible = false;
          group.add(im);
          bucket.near.push(im);
        }
      };
      b.trees.forEach((items, i) => add(treeParts[i], items, true));
      b.rocks.forEach((items, i) => add(rockParts[i], items, true));
      const broad = b.trees.slice(0, 3).flat();
      const pine = b.trees.slice(3).flat();
      for (const [items, geo, mat] of [
        [broad, proxies.broad, proxyMat.broad],
        [pine, proxies.pine, proxyMat.pine],
      ] as const) {
        if (!items.length) continue;
        const im = new THREE.InstancedMesh(geo, mat, items.length);
        fill(im, items);
        im.visible = false;
        group.add(im);
        bucket.far.push(im);
      }
      buckets.push(bucket);
    }
    return { group, buckets };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- spread: each useParts result is memoised, the arrays are not
  }, [...treeParts, ...rockParts, proxies, proxyMat]);

  useEffect(
    () => () =>
      group.children.forEach((c) => (c as THREE.InstancedMesh).dispose()),
    [group],
  );

  useFrame(({ camera }) => {
    const near = NEAR[quality];
    for (const b of buckets) {
      const mx = -HALF_WORLD + (b.cx + 0.5) * PROP_CHUNK;
      const mz = -HALF_WORLD + (b.cz + 0.5) * PROP_CHUNK;
      const d = Math.max(
        0,
        Math.hypot(camera.position.x - mx, camera.position.z - mz) -
          PROP_CHUNK * 0.7,
      );
      const showNear = d < near;
      const showFar = !showNear && d < FAR;
      for (const o of b.near) o.visible = showNear;
      for (const o of b.far) o.visible = showFar;
    }
  });

  return <primitive object={group} />;
}

const SNOW_COUNT = 180;
const snowDummy = new THREE.Object3D();

type SnowOffset = {
  x: number;
  y: number;
  z: number;
  size: number;
  phase: number;
};

function Snowfall() {
  const flakes = useRef<THREE.InstancedMesh>(null);
  const geometry = useMemo(() => new THREE.IcosahedronGeometry(0.07, 0), []);
  const material = useMemo(
    () =>
      new THREE.MeshBasicMaterial({
        color: "#e8f5ff",
        transparent: true,
        opacity: 0.72,
        depthWrite: false,
      }),
    [],
  );
  const offsets = useMemo<SnowOffset[]>(
    () =>
      Array.from({ length: SNOW_COUNT }, (_, i) => {
        const a = i * 2.399963;
        return {
          x: Math.cos(a) * (8 + (i % 17) * 1.6),
          y: (i * 7.31) % 28,
          z: Math.sin(a) * (8 + (i % 19) * 1.45),
          size: 0.55 + (i % 5) * 0.18,
          phase: i * 0.73,
        };
      }),
    [],
  );

  useEffect(
    () => () => {
      geometry.dispose();
      material.dispose();
    },
    [geometry, material],
  );

  useFrame(({ camera, clock }) => {
    const mesh = flakes.current;
    if (!mesh) return;
    const active =
      runtime.playerPos.y > 78 && useGameStore.getState().phase === "playing";
    mesh.visible = active;
    if (!active) return;

    const t = clock.elapsedTime;
    for (let i = 0; i < offsets.length; i += 1) {
      const flake = offsets[i];
      snowDummy.position.set(
        camera.position.x + flake.x + Math.sin(t * 0.32 + flake.phase) * 1.4,
        camera.position.y + ((((flake.y - t * 4.2) % 28) + 28) % 28) - 4,
        camera.position.z + flake.z + Math.cos(t * 0.24 + flake.phase) * 1.2,
      );
      snowDummy.rotation.set(flake.phase + t * 0.35, flake.phase, t * 0.18);
      snowDummy.scale.setScalar(flake.size);
      snowDummy.updateMatrix();
      mesh.setMatrixAt(i, snowDummy.matrix);
    }
    mesh.instanceMatrix.needsUpdate = true;
  });

  return (
    <instancedMesh
      ref={flakes}
      args={[geometry, material, SNOW_COUNT]}
      frustumCulled={false}
    />
  );
}

// ---------------------------------------------------------------- ruins & sites
function Piece({
  name,
  position,
  rotation = 0,
  scale = 1,
}: {
  name: string;
  position: [number, number, number];
  rotation?: number;
  scale?: number;
}) {
  const parts = useParts(name);
  return (
    <group position={position} rotation={[0, rotation, 0]} scale={scale}>
      {parts.map((p, i) => (
        <mesh
          key={i}
          geometry={p.geometry}
          material={p.material}
          castShadow
          receiveShadow
        />
      ))}
    </group>
  );
}

function siteLayout(seed: number) {
  const pieces: { name: string; dx: number; dz: number; rot: number }[] = [];
  for (let i = 0; i < 6; i += 1) {
    const a = (i / 6) * Math.PI * 2 + seed;
    pieces.push({
      name: (i + seed * 10) % 3 < 1 ? "ruin_broken" : "ruin_pillar",
      dx: Math.cos(a) * 9,
      dz: Math.sin(a) * 9,
      rot: a,
    });
  }
  pieces.push({
    name: "ruin_arch",
    dx: Math.cos(seed + 0.5) * 12,
    dz: Math.sin(seed + 0.5) * 12,
    rot: -(seed + 0.5) + Math.PI / 2,
  });
  return pieces;
}

function SiteCrystal({
  id,
  name,
  x,
  y,
  z,
}: {
  id: string;
  name: string;
  x: number;
  y: number;
  z: number;
}) {
  const parts = useParts("crystal");
  const group = useRef<THREE.Group>(null);
  const taken = useGameStore((s) => s.collected.includes(id));
  useFrame(({ clock }) => {
    const g = group.current;
    if (!g || taken) return;
    g.rotation.y = clock.elapsedTime * 0.6;
    g.position.y = y + 1.2 + Math.sin(clock.elapsedTime * 1.8) * 0.25;
    const d = Math.hypot(runtime.playerPos.x - x, runtime.playerPos.z - z);
    if (
      d < 3.2 &&
      Math.abs(runtime.playerPos.y - y) < 4 &&
      useGameStore.getState().phase === "playing"
    ) {
      useGameStore.getState().collectSite(id, name);
      spawnFx({
        kind: "burst",
        position: [x, y + 2, z],
        color: palette.cyan,
        scale: 7,
        life: 1.2,
      });
      audio.play("pickup");
    }
  });
  if (taken) return null;
  return (
    <group ref={group} position={[x, y + 1.2, z]} scale={0.8}>
      {parts.map((p, i) => (
        <mesh key={i} geometry={p.geometry} material={p.material} />
      ))}
      <pointLight
        color={palette.cyan}
        intensity={18}
        distance={14}
        decay={2}
        position={[0, 2, 0]}
      />
    </group>
  );
}

function Sites() {
  return (
    <>
      {sites.map((s, k) => (
        <group key={s.id}>
          {siteLayout(k * 1.7).map((p, i) => {
            const x = s.x + p.dx;
            const z = s.z + p.dz;
            return (
              <Piece
                key={i}
                name={p.name}
                position={[x, terrainHeight(x, z) - 0.3, z]}
                rotation={p.rot}
              />
            );
          })}
          <SiteCrystal id={s.id} name={s.name} x={s.x} y={s.y} z={s.z} />
        </group>
      ))}
    </>
  );
}

function CentralShrine() {
  const y = CENTER.y;
  const crystals = useGameStore((s) => s.crystals);
  const required = useGameStore((s) => s.requiredCrystals);
  const ready = crystals >= required;
  const beam = useRef<THREE.Mesh>(null);
  const announced = useRef(false);

  useFrame(({ clock }) => {
    if (beam.current) {
      const m = beam.current.material as THREE.MeshBasicMaterial;
      m.opacity =
        (ready ? 0.55 : 0.12) + Math.sin(clock.elapsedTime * 2) * 0.05;
      beam.current.scale.x = beam.current.scale.z = ready ? 1.6 : 0.6;
    }
    if (ready && !announced.current) {
      announced.current = true;
      spawnFx({
        kind: "burst",
        position: [0, y + 10, 0],
        color: palette.gold,
        scale: 14,
        life: 1.6,
      });
    }
    if (
      ready &&
      useGameStore.getState().phase === "playing" &&
      input.consume("interact") &&
      Math.hypot(runtime.playerPos.x, runtime.playerPos.z) < 12
    ) {
      useGameStore.getState().complete();
      spawnFx({
        kind: "burst",
        position: [0, y + 9, 0],
        color: palette.moon,
        scale: 28,
        life: 2.4,
      });
      audio.play("skill");
    }
  });

  return (
    <group>
      <Piece name="ruin_shrine" position={[0, y - 0.1, 0]} />
      <Piece name="ruin_obelisk" position={[0, y + 0.6, 0]} scale={1.3} />
      {Array.from({ length: 8 }, (_, i) => {
        const a = (i / 8) * Math.PI * 2;
        const x = Math.cos(a) * 16;
        const z = Math.sin(a) * 16;
        return (
          <Piece
            key={i}
            name={i % 3 === 2 ? "ruin_broken" : "ruin_pillar"}
            position={[x, terrainHeight(x, z) - 0.3, z]}
            rotation={a}
          />
        );
      })}
      {Array.from({ length: 4 }, (_, i) => {
        const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
        const x = Math.cos(a) * 23;
        const z = Math.sin(a) * 23;
        return (
          <Piece
            key={i}
            name="ruin_arch"
            position={[x, terrainHeight(x, z) - 0.3, z]}
            rotation={-a + Math.PI / 2}
          />
        );
      })}
      <mesh ref={beam} position={[0, y + 160, 0]}>
        <cylinderGeometry args={[1, 1, 300, 16, 1, true]} />
        <meshBasicMaterial
          color={palette.cyan}
          transparent
          opacity={0.2}
          blending={THREE.AdditiveBlending}
          depthWrite={false}
          toneMapped={false}
        />
      </mesh>
      <pointLight
        color={ready ? palette.gold : palette.cyan}
        intensity={60}
        distance={40}
        decay={2}
        position={[0, y + 12, 0]}
      />
    </group>
  );
}

// ---------------------------------------------------------------- physics
function StaticColliders() {
  const { world, rapier } = useRapier();
  useEffect(() => {
    const { N, CELL, heights } = heightGrid();
    // Rapier wants a column-major (z fastest) matrix; our grid is row-major (x fastest)
    const cm = new Float32Array(N * N);
    for (let z = 0; z < N; z += 1)
      for (let x = 0; x < N; x += 1) cm[x * N + z] = heights[z * N + x];
    const span = (N - 1) * CELL;
    const body = world.createRigidBody(rapier.RigidBodyDesc.fixed());
    const colliders = [
      world.createCollider(
        rapier.ColliderDesc.heightfield(N - 1, N - 1, cm, {
          x: span,
          y: 1,
          z: span,
        }),
        body,
      ),
    ];
    const solid = (
      desc: InstanceType<typeof rapier.ColliderDesc>,
      x: number,
      y: number,
      z: number,
    ) =>
      colliders.push(world.createCollider(desc.setTranslation(x, y, z), body));
    for (const t of scatter.trees)
      solid(rapier.ColliderDesc.cylinder(3, 0.35 * t.scale), t.x, t.y + 3, t.z);
    for (const r of scatter.rocks)
      if (r.kind < 3 && r.scale > 1)
        solid(rapier.ColliderDesc.ball(0.8 * r.scale), r.x, r.y, r.z);
    const pillarsAt = (cx: number, cz: number, seed: number) =>
      siteLayout(seed).forEach((p) => {
        const x = cx + p.dx;
        const z = cz + p.dz;
        if (p.name !== "ruin_arch")
          solid(
            rapier.ColliderDesc.cylinder(3.5, 0.75),
            x,
            terrainHeight(x, z) + 3,
            z,
          );
      });
    sites.forEach((s, k) => pillarsAt(s.x, s.z, k * 1.7));
    for (let i = 0; i < 8; i += 1) {
      const a = (i / 8) * Math.PI * 2;
      solid(
        rapier.ColliderDesc.cylinder(3.5, 0.75),
        Math.cos(a) * 16,
        terrainHeight(Math.cos(a) * 16, Math.sin(a) * 16) + 3,
        Math.sin(a) * 16,
      );
    }
    solid(rapier.ColliderDesc.cylinder(0.4, 9), 0, CENTER.y - 0.1, 0);
    solid(rapier.ColliderDesc.cuboid(1.1, 6, 1.1), 0, CENTER.y + 6, 0);
    // runtime sanity check: physics ground must match the render heightfield
    const probe = world.castRay(
      new rapier.Ray({ x: 37.3, y: 400, z: -81.9 }, { x: 0, y: -1, z: 0 }),
      1000,
      true,
    );
    if (probe) {
      const hy = 400 - probe.timeOfImpact;
      const ty = terrainHeight(37.3, -81.9);
      if (Math.abs(hy - ty) > 0.5)
        console.warn(
          `heightfield mismatch: physics ${hy.toFixed(2)} vs render ${ty.toFixed(2)}`,
        );
    }
    return () => {
      for (const c of colliders) world.removeCollider(c, false);
      world.removeRigidBody(body);
    };
  }, [world, rapier]);
  return null;
}

export function World() {
  return (
    <>
      <SkyAndSun />
      <Snowfall />
      <Terrain />
      <Water />
      <Grass />
      <Vegetation />
      <Sites />
      <CentralShrine />
      <StaticColliders />
    </>
  );
}

useGLTF.preload(PROPS_URL);
