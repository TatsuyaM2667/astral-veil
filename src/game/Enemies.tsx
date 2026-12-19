import { Suspense, useCallback, useEffect, useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import { Billboard, useGLTF } from "@react-three/drei";
import { clone as cloneSkinned } from "three/examples/jsm/utils/SkeletonUtils.js";
import * as THREE from "three";
import { audio } from "./audio";
import { ENEMY_DEFS, type EnemyKind } from "./characters";
import { spawnFx } from "./Effects";
import { outlineMaterial, toonify } from "./materials";
import { palette } from "./palette";
import {
  registerDamageTarget,
  runtime,
  unregisterDamageTarget,
} from "./runtime";
import { sites, terrainHeight } from "./terrain";
import { useGameStore } from "./store";

type EnemyState = {
  hp: number;
  maxHp: number;
  cooldown: number;
  telegraph: number;
  stagger: number;
  dying: number;
  alive: boolean;
  aggro: boolean;
  orbit: number;
  targetTick: number;
  spellOrigins: THREE.Vector3[];
};

type AnimState = { clip: "idle" | "run" | "attack" | "hit"; nonce: number };

const enemyOutline = outlineMaterial(0.004);

function EnemyModel({
  url,
  anim,
  active,
}: {
  url: string;
  anim: React.RefObject<AnimState>;
  active: boolean;
}) {
  const { scene, animations } = useGLTF(url);
  const model = useMemo(() => {
    const root = cloneSkinned(scene);
    const meshes: THREE.Mesh[] = [];
    root.traverse(
      (o) => void ((o as THREE.Mesh).isMesh && meshes.push(o as THREE.Mesh)),
    );
    for (const mesh of meshes) {
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.frustumCulled = false;
      const mat = toonify(mesh.material as THREE.Material);
      mesh.material = mat;
      if (mat.transparent || mat.alphaTest > 0) continue;
      const skinned = mesh as THREE.SkinnedMesh;
      let line: THREE.Mesh;
      if (skinned.isSkinnedMesh) {
        const s = new THREE.SkinnedMesh(mesh.geometry, enemyOutline);
        s.bind(skinned.skeleton, skinned.bindMatrix);
        line = s;
      } else {
        line = new THREE.Mesh(mesh.geometry, enemyOutline);
      }
      line.frustumCulled = false;
      mesh.parent?.add(line);
      line.position.copy(mesh.position);
      line.quaternion.copy(mesh.quaternion);
    }
    return root;
  }, [scene]);

  const mixer = useMemo(() => new THREE.AnimationMixer(model), [model]);
  const actions = useMemo(
    () =>
      Object.fromEntries(animations.map((c) => [c.name, mixer.clipAction(c)])),
    [animations, mixer],
  );
  const current = useRef({ clip: "", nonce: -1 });

  useEffect(() => {
    for (const name of ["attack", "hit"]) {
      const a = actions[name];
      if (!a) continue;
      a.setLoop(THREE.LoopOnce, 1);
      a.clampWhenFinished = true;
    }
    return () => void mixer.stopAllAction();
  }, [actions, mixer]);

  useFrame((_, delta) => {
    if (!active) return;
    const want = anim.current;
    if (!want) return;
    if (
      want.clip !== current.current.clip ||
      want.nonce !== current.current.nonce
    ) {
      const next = actions[want.clip] ?? actions.idle;
      const prev = actions[current.current.clip];
      if (next) {
        next.reset().play();
        if (prev && prev !== next) next.crossFadeFrom(prev, 0.14, false);
      }
      current.current = { clip: want.clip, nonce: want.nonce };
    }
    mixer.update(runtime.hitStop > 0 ? 0 : Math.min(delta, 0.05));
  });

  return <primitive object={model} />;
}

export function Enemy({
  id,
  kind,
  position,
}: {
  id: string;
  kind: EnemyKind;
  position: [number, number, number];
}) {
  const group = useRef<THREE.Group>(null);
  const bar = useRef<THREE.Mesh>(null);
  const info = ENEMY_DEFS[kind];
  const currentPosition = useRef(new THREE.Vector3(...position));
  const anim = useRef<AnimState>({ clip: "idle", nonce: 0 });
  const activeAnim = useRef(false);
  const enemyState = useRef<EnemyState>({
    hp: info.hp,
    maxHp: info.hp,
    cooldown: 1.0 + Math.random() * 0.8,
    telegraph: 0,
    stagger: 0,
    dying: 0,
    alive: true,
    aggro: false,
    orbit: Math.random() * Math.PI * 2,
    targetTick: 0,
    spellOrigins: [],
  });

  const takeDamage = useCallback(
    (damage: number, from: THREE.Vector3, attackKind: "melee" | "skill") => {
      const state = enemyState.current;
      if (!state.alive) return false;
      state.aggro = true;
      state.hp = Math.max(0, state.hp - damage);
      state.stagger =
        info.tier === "boss" ? 0.14 : attackKind === "skill" ? 0.42 : 0.22;
      anim.current = { clip: "hit", nonce: (anim.current.nonce + 1) % 1e6 };

      const knockScale =
        info.tier === "boss"
          ? 0.25
          : info.tier === "elite"
            ? 0.55
            : attackKind === "skill"
              ? 1.5
              : 0.65;
      const knock = currentPosition.current
        .clone()
        .sub(from)
        .setY(0)
        .normalize()
        .multiplyScalar(knockScale);
      currentPosition.current.add(knock);

      spawnFx({
        kind: "impact",
        position: currentPosition.current
          .clone()
          .setY(currentPosition.current.y + info.barHeight * 0.55),
        color: attackKind === "skill" ? palette.moon : palette.gold,
        scale: attackKind === "skill" ? 2.4 : 1.25,
        life: 0.3,
      });

      if (runtime.lockedEnemyId === id || info.tier !== "normal") {
        runtime.lockedEnemyId = runtime.lockedEnemyId ?? id;
        if (runtime.lockedEnemyId === id) {
          useGameStore.getState().setTarget(info.name, state.hp, state.maxHp);
        }
      }

      if (state.hp <= 0) {
        state.alive = false;
        state.dying = 0.75;
        unregisterDamageTarget(id);
        const store = useGameStore.getState();
        store.registerKill();
        if (info.tier === "boss" || info.tier === "elite") {
          store.setSkill(store.skill + (info.tier === "boss" ? 40 : 20));
          store.healPlayer(info.tier === "boss" ? 30 : 15);
          store.setNotice(
            `${info.tier === "boss" ? "強敵撃破" : "討伐"} — ${info.name}`,
          );
        }
        if (runtime.lockedEnemyId === id) {
          runtime.lockedEnemyId = null;
          store.setTarget(null, null, null);
        }
        spawnFx({
          kind: "burst",
          position: currentPosition.current
            .clone()
            .setY(currentPosition.current.y + info.barHeight * 0.45),
          color: info.color,
          scale: info.tier === "boss" ? 9 : 5,
          life: 0.75,
        });
        audio.play("pickup");
      }
      return true;
    },
    [id, info.barHeight, info.color, info.name, info.tier],
  );

  useEffect(() => {
    registerDamageTarget(id, {
      position: currentPosition.current,
      radius: info.radius,
      hit: takeDamage,
    });
    runtime.enemyPositions.set(id, currentPosition.current);
    return () => unregisterDamageTarget(id);
  }, [id, info.radius, takeDamage]);

  useFrame((frameState, delta) => {
    const dt = Math.min(delta, 0.05);
    const state = enemyState.current;

    if (!state.alive) {
      if (state.dying > 0 && group.current) {
        state.dying -= dt;
        const progress = 1 - Math.max(0, state.dying) / 0.75;
        group.current.scale.setScalar(Math.max(0.001, 1 - progress));
        group.current.rotation.y += dt * 8;
        if (state.dying <= 0) group.current.visible = false;
      }
      return;
    }

    const player = runtime.playerPos;
    const toPlayer = player.clone().sub(currentPosition.current);
    const flatDist = Math.hypot(toPlayer.x, toPlayer.z);
    if (group.current) group.current.visible = flatDist < 260;
    activeAnim.current =
      flatDist < 120 && useGameStore.getState().phase === "playing";

    if (runtime.hitStop > 0 || useGameStore.getState().phase !== "playing")
      return;
    if (flatDist > 120) return;

    if (flatDist <= info.aggroRange) state.aggro = true;
    if (flatDist > info.aggroRange * 2.2) state.aggro = false;

    state.cooldown = Math.max(0, state.cooldown - dt);
    state.stagger = Math.max(0, state.stagger - dt);
    state.targetTick = Math.max(0, state.targetTick - dt);

    let moving = false;

    if (state.aggro && state.stagger <= 0) {
      const dirFlat = new THREE.Vector3(toPlayer.x, 0, toPlayer.z);
      if (dirFlat.lengthSq() > 0.0001) dirFlat.normalize();

      if (state.telegraph > 0) {
        state.telegraph -= dt;
        if (state.telegraph <= 0) {
          anim.current = {
            clip: "attack",
            nonce: (anim.current.nonce + 1) % 1e6,
          };
          if (info.ranged && flatDist > 5.2) {
            const origins = state.spellOrigins.length
              ? state.spellOrigins
              : [
                  currentPosition.current
                    .clone()
                    .add(new THREE.Vector3(0, info.barHeight * 0.6, 0)),
                ];
            for (const origin of origins) {
              const aim = player.clone().sub(origin).normalize();
              spawnFx({
                kind: "projectile",
                position: origin,
                direction: aim,
                color: info.color,
                damage: Math.max(7, Math.round(info.damage * 0.62)),
                life: 2.5,
              });
            }
            state.spellOrigins = [];
            audio.play("slash");
          } else {
            currentPosition.current.addScaledVector(
              dirFlat,
              info.tier === "boss" ? 2.1 : 1.4,
            );
            if (flatDist < info.attackRange + 1.1) {
              const store = useGameStore.getState();
              const towardEnemy = currentPosition.current
                .clone()
                .sub(runtime.playerPos)
                .setY(0)
                .normalize();
              const facing = new THREE.Vector3(
                Math.sin(runtime.playerFacing),
                0,
                Math.cos(runtime.playerFacing),
              );
              const canBlock =
                runtime.playerGuarding &&
                facing.dot(towardEnemy) > 0.15 &&
                store.stamina >= 8;
              if (canBlock) {
                store.setStamina(store.stamina - 8);
                const perfect =
                  runtime.time - runtime.playerGuardStarted < 0.28;
                state.stagger = perfect ? 1.15 : 0.62;
                state.cooldown = Math.max(state.cooldown, 0.75);
                runtime.hitStop = perfect ? 0.1 : 0.055;
                store.setNotice(
                  perfect ? "ジャストガード — 反撃の好機！" : "攻撃を防いだ",
                );
                spawnFx({
                  kind: "impact",
                  position: runtime.playerPos
                    .clone()
                    .add(new THREE.Vector3(0, 0.2, 0)),
                  color: palette.cyan,
                  scale: perfect ? 3.5 : 2.5,
                  life: 0.38,
                });
                audio.play("hit");
              } else {
                store.damagePlayer(info.damage);
                audio.play("hurt");
              }
            }
            spawnFx({
              kind: "slash",
              position: currentPosition.current
                .clone()
                .setY(currentPosition.current.y + info.barHeight * 0.45),
              direction: dirFlat,
              color: palette.rose,
              scale: info.tier === "boss" ? 2.0 : 1.3,
              life: 0.34,
            });
          }
        }
      } else if (state.cooldown <= 0 && flatDist < info.attackRange) {
        state.telegraph = info.tier === "boss" ? 0.82 : 0.68;
        state.cooldown = info.tier === "boss" ? 2.0 : 2.35;
        anim.current = {
          clip: "attack",
          nonce: (anim.current.nonce + 1) % 1e6,
        };
        if (info.ranged) {
          const count = info.tier === "boss" ? 6 : 4;
          const center = currentPosition.current
            .clone()
            .add(new THREE.Vector3(0, info.barHeight * 0.62, 0));
          state.spellOrigins = [];
          for (let i = 0; i < count; i += 1) {
            const angle = (i / count) * Math.PI * 2;
            const origin = center
              .clone()
              .add(
                new THREE.Vector3(
                  Math.cos(angle) * 2.2,
                  Math.sin(angle * 2) * 1.35,
                  Math.sin(angle) * 2.2,
                ),
              );
            state.spellOrigins.push(origin);
            spawnFx({
              kind: "magicCircle",
              position: origin,
              direction: player.clone().sub(origin).normalize(),
              color: info.color,
              scale: info.tier === "boss" ? 1.18 : 0.92,
              life: state.telegraph + 0.14,
            });
          }
        }
        spawnFx({
          kind: "telegraph",
          position: [
            currentPosition.current.x,
            terrainHeight(
              currentPosition.current.x,
              currentPosition.current.z,
            ) + 0.08,
            currentPosition.current.z,
          ],
          color: palette.rose,
          scale: info.tier === "boss" ? 2.6 : 1.6,
          life: state.telegraph,
        });
      } else if (
        flatDist >
        (info.ranged
          ? Math.max(3.5, info.attackRange * 0.72)
          : Math.max(2.4, info.radius + 1.1))
      ) {
        currentPosition.current.addScaledVector(dirFlat, dt * info.speed);
        moving = true;
      } else if (info.ranged) {
        state.orbit += dt * 0.65;
        const tangent = new THREE.Vector3(-dirFlat.z, 0, dirFlat.x);
        currentPosition.current.addScaledVector(
          tangent,
          Math.sin(state.orbit) * dt * info.speed * 0.6,
        );
        moving = true;
      }
    }

    if (state.stagger <= 0 && state.telegraph <= 0) {
      const wantClip = moving ? "run" : "idle";
      if (anim.current.clip !== wantClip)
        anim.current = { clip: wantClip, nonce: anim.current.nonce };
    }

    const ground = terrainHeight(
      currentPosition.current.x,
      currentPosition.current.z,
    );
    const aerial =
      kind === "aix" ||
      kind === "dragon" ||
      kind === "dreamless" ||
      kind === "thundering";
    if (aerial) {
      const targetY = state.aggro
        ? Math.max(ground + 7, runtime.playerPos.y + 2.5)
        : ground + 7;
      currentPosition.current.y = THREE.MathUtils.damp(
        currentPosition.current.y,
        targetY + Math.sin(frameState.clock.elapsedTime * 2.2) * 0.45,
        2.4,
        dt,
      );
    } else {
      currentPosition.current.y = ground;
    }

    if (group.current) {
      group.current.position.copy(currentPosition.current);
      group.current.rotation.y = Math.atan2(toPlayer.x, toPlayer.z);
      group.current.rotation.x = aerial
        ? Math.sin(frameState.clock.elapsedTime * 1.7) * 0.035
        : 0;
      group.current.rotation.z =
        state.stagger > 0
          ? Math.sin(frameState.clock.elapsedTime * 40) * 0.06
          : aerial && moving
            ? -Math.sin(state.orbit) * 0.12
            : 0;
    }

    if (bar.current) {
      const ratio = Math.max(0, state.hp / state.maxHp);
      bar.current.scale.x = ratio;
      bar.current.position.x = -(1 - ratio) * 0.62;
    }

    if (runtime.lockedEnemyId === id && state.targetTick <= 0) {
      state.targetTick = 0.15;
      useGameStore.getState().setTarget(info.name, state.hp, state.maxHp);
    }
  });

  return (
    <group ref={group} position={position}>
      <Suspense fallback={null}>
        <EnemyModel
          url={info.modelUrl}
          anim={anim}
          active={activeAnim.current}
        />
      </Suspense>
      <Billboard position={[0, info.barHeight, 0]}>
        <mesh position={[0, 0, -0.01]}>
          <planeGeometry args={[1.4, 0.16]} />
          <meshBasicMaterial
            color={palette.ink}
            transparent
            opacity={0.75}
            depthWrite={false}
            toneMapped={false}
          />
        </mesh>
        <mesh ref={bar} position={[0, 0, 0]}>
          <planeGeometry args={[1.24, 0.09]} />
          <meshBasicMaterial
            color={info.color}
            toneMapped={false}
            depthWrite={false}
          />
        </mesh>
      </Billboard>
    </group>
  );
}

const NORMAL_POOL: EnemyKind[] = ["exile_m", "exile_f", "turtle", "lantern"];
const SITE_ELITES: EnemyKind[] = [
  "christophor",
  "cadiant",
  "aix",
  "tempest",
  "lion",
  "gorilla",
];

export function Enemies() {
  const spawns = useMemo(() => {
    const at = (x: number, z: number): [number, number, number] => [
      x,
      terrainHeight(x, z),
      z,
    ];
    const list: {
      id: string;
      kind: EnemyKind;
      position: [number, number, number];
    }[] = [];

    sites.forEach((site, k) => {
      const n1 = NORMAL_POOL[k % NORMAL_POOL.length];
      const n2 = NORMAL_POOL[(k + 1) % NORMAL_POOL.length];
      const n3 = NORMAL_POOL[(k + 2) % NORMAL_POOL.length];
      const elite = SITE_ELITES[k % SITE_ELITES.length];

      list.push(
        { id: `${site.id}-n1`, kind: n1, position: at(site.x + 8, site.z - 6) },
        { id: `${site.id}-n2`, kind: n2, position: at(site.x - 8, site.z + 6) },
        { id: `${site.id}-n3`, kind: n3, position: at(site.x + 5, site.z + 9) },
        {
          id: `${site.id}-elite`,
          kind: elite,
          position: at(site.x - 3, site.z - 8),
        },
      );
    });

    // Nearby aerial opponent makes the flight / guard / counter loop available from the start.
    list.push({
      id: "flight-trial",
      kind: "dreamless",
      position: at(-492, 461),
    });

    // World Mid-boss & Grand Bosses (positioned clear of initial spawn at (0, 26))
    list.push(
      { id: "boss-dragon", kind: "dragon", position: at(-95, -95) },
      { id: "boss-thundering", kind: "thundering", position: at(110, -45) },
      { id: "boss-dreamless", kind: "dreamless", position: at(0, -110) },
    );

    return list;
  }, []);

  return (
    <group>
      {spawns.map((s) => (
        <Enemy key={s.id} id={s.id} kind={s.kind} position={s.position} />
      ))}
    </group>
  );
}
