import { useEffect, useMemo, useRef, useState } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";
import { palette } from "./palette";
import { audio } from "./audio";
import { hitEnemies, runtime } from "./runtime";
import { useGameStore } from "./store";

export type FxKind =
  | "slash"
  | "impact"
  | "burst"
  | "pickup"
  | "telegraph"
  | "projectile"
  | "arcane"
  | "magicCircle"
  | "needle"
  | "ring";

export type FxEvent = {
  id: number;
  kind: FxKind;
  position: THREE.Vector3;
  direction: THREE.Vector3;
  color: string;
  scale: number;
  damage: number;
  life: number;
  delay: number;
  targetId?: string;
};

type FxOptions = {
  kind: FxKind;
  position: THREE.Vector3 | [number, number, number];
  direction?: THREE.Vector3 | [number, number, number];
  color?: string;
  scale?: number;
  damage?: number;
  life?: number;
  delay?: number;
  targetId?: string;
};

let nextId = 1;
const listeners = new Set<(event: FxEvent) => void>();
const PROJECTILE_FORWARD = new THREE.Vector3(0, 0, 1);

function toVector(
  value: THREE.Vector3 | [number, number, number] | undefined,
  fallback: THREE.Vector3,
) {
  if (!value) return fallback.clone();
  return value instanceof THREE.Vector3
    ? value.clone()
    : new THREE.Vector3(...value);
}

export function spawnFx(options: FxOptions) {
  const event: FxEvent = {
    id: nextId++,
    kind: options.kind,
    position: toVector(options.position, new THREE.Vector3()),
    direction: toVector(
      options.direction,
      new THREE.Vector3(0, 0, 1),
    ).normalize(),
    color: options.color ?? palette.cyan,
    scale: options.scale ?? 1,
    damage: options.damage ?? 0,
    life: options.life ?? 0.6,
    delay: options.delay ?? 0,
    targetId: options.targetId,
  };
  listeners.forEach((listener) => listener(event));
  return event;
}

function subscribeFx(listener: (event: FxEvent) => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function Fx({ event, onDone }: { event: FxEvent; onDone: () => void }) {
  const group = useRef<THREE.Group>(null);
  const mesh = useRef<THREE.Mesh>(null);
  const material = useRef<THREE.MeshBasicMaterial>(null);
  const elapsed = useRef(0);
  const done = useRef(false);
  const damageApplied = useRef(false);
  const circleQuaternion = useMemo(
    () =>
      new THREE.Quaternion().setFromUnitVectors(
        new THREE.Vector3(0, 0, 1),
        event.direction,
      ),
    [event],
  );
  const life = runtime.reducedMotion ? Math.min(event.life, 0.28) : event.life;

  useFrame((_, delta) => {
    const dt = Math.min(delta, 0.05);
    elapsed.current += dt;
    const progress = Math.min(1, elapsed.current / life);
    const mat = material.current;
    const object = group.current ?? mesh.current;

    if (event.kind === "projectile" && group.current) {
      group.current.position.addScaledVector(event.direction, dt * 15);
      group.current.quaternion.setFromUnitVectors(
        PROJECTILE_FORWARD,
        event.direction,
      );
      const distance = group.current.position.distanceTo(runtime.playerPos);
      if (!damageApplied.current && distance < 1.35) {
        damageApplied.current = true;
        const store = useGameStore.getState();
        const incoming = event.direction.clone().negate().setY(0).normalize();
        const facing = new THREE.Vector3(
          Math.sin(runtime.playerFacing),
          0,
          Math.cos(runtime.playerFacing),
        );
        const canBlock =
          runtime.playerGuarding &&
          facing.dot(incoming) > 0.15 &&
          store.stamina >= 8;
        if (canBlock) {
          store.setStamina(store.stamina - 8);
          const perfect = runtime.time - runtime.playerGuardStarted < 0.28;
          runtime.hitStop = perfect ? 0.1 : 0.055;
          store.setNotice(
            perfect
              ? "ジャストガード — 飛び道具を弾いた！"
              : "飛び道具を防いだ",
          );
          spawnFx({
            kind: "impact",
            position: group.current.position,
            color: palette.cyan,
            scale: perfect ? 3 : 2,
          });
          audio.play("hit");
        } else {
          store.damagePlayer(event.damage);
          spawnFx({
            kind: "impact",
            position: group.current.position,
            color: palette.rose,
            scale: 1.6,
          });
          audio.play("hurt");
        }
      }
    }

    if (
      event.kind === "arcane" &&
      group.current &&
      elapsed.current >= event.delay
    ) {
      const target = event.targetId
        ? runtime.enemyPositions.get(event.targetId)
        : undefined;
      if (target && !damageApplied.current) {
        const toTarget = target.clone().sub(group.current.position);
        if (toTarget.length() < 1.65) {
          damageApplied.current = true;
          const direction = toTarget.normalize();
          const hits = hitEnemies(
            group.current.position,
            direction,
            2.6,
            Math.PI,
            event.damage,
            "skill",
          );
          if (hits > 0) {
            spawnFx({
              kind: "impact",
              position: group.current.position,
              color: event.color,
              scale: 1.7,
            });
            runtime.hitStop = Math.max(runtime.hitStop, 0.035);
            useGameStore
              .getState()
              .setSkill(useGameStore.getState().skill + hits * 3);
            audio.play("hit");
          }
        } else {
          event.direction.copy(toTarget.normalize());
        }
      }
      if (!damageApplied.current) {
        group.current.position.addScaledVector(event.direction, dt * 26);
        group.current.quaternion.setFromUnitVectors(
          PROJECTILE_FORWARD,
          event.direction,
        );
      }
    }

    if (event.kind === "magicCircle" && group.current) {
      group.current.rotation.z += dt * 1.4;
    }

    if (event.kind === "pickup" && group.current) {
      group.current.position.y += dt * 2.4;
      group.current.rotation.y += dt * 5;
    }

    if (event.kind === "slash" && group.current) {
      group.current.rotation.z += dt * 2.2;
      const s = 0.65 + progress * 0.75;
      group.current.scale.setScalar(s);
    }

    if (event.kind === "impact" && mesh.current) {
      mesh.current.scale.setScalar(0.3 + progress * event.scale * 1.8);
    }

    if (event.kind === "burst" && mesh.current) {
      mesh.current.scale.setScalar(1 + progress * event.scale);
      mesh.current.rotation.z = -elapsed.current * 0.7;
    }

    if (event.kind === "ring" && mesh.current) {
      mesh.current.scale.setScalar(0.6 + progress * event.scale);
    }

    if (event.kind === "telegraph" && mesh.current) {
      mesh.current.scale.setScalar(1 + Math.sin(elapsed.current * 18) * 0.05);
    }

    if (mat) {
      const envelope =
        event.kind === "telegraph"
          ? 0.35 + Math.sin(elapsed.current * 18) * 0.22
          : Math.sin(progress * Math.PI);
      mat.opacity = Math.max(
        0,
        envelope *
          (event.kind === "projectile" || event.kind === "arcane" ? 1 : 0.92),
      );
    }

    if (
      object &&
      event.kind !== "impact" &&
      event.kind !== "burst" &&
      event.kind !== "ring"
    ) {
      object.visible = progress < 0.98;
      if (
        event.kind === "arcane" &&
        (elapsed.current < event.delay || damageApplied.current)
      ) {
        object.visible = false;
      }
    }

    if (progress >= 1 && !done.current) {
      done.current = true;
      onDone();
    }
  });

  const commonMaterial = (
    <meshBasicMaterial
      ref={material}
      color={event.color}
      transparent
      opacity={0.9}
      blending={THREE.AdditiveBlending}
      depthWrite={false}
      toneMapped={false}
      side={THREE.DoubleSide}
    />
  );

  if (event.kind === "slash") {
    return (
      <group
        ref={group}
        position={event.position}
        rotation={[0, Math.atan2(event.direction.x, event.direction.z), 0]}
      >
        <mesh rotation={[-0.25, 0, -0.8]}>
          <ringGeometry args={[1.15, 2.85, 32, 1, 0, 1.9]} />
          {commonMaterial}
        </mesh>
        <mesh rotation={[-0.25, 0, 0.25]} scale={0.76}>
          <ringGeometry args={[1.35, 2.25, 32, 1, 0, 1.5]} />
          <meshBasicMaterial
            color={palette.moon}
            transparent
            opacity={0.55}
            blending={THREE.AdditiveBlending}
            depthWrite={false}
            toneMapped={false}
            side={THREE.DoubleSide}
          />
        </mesh>
      </group>
    );
  }

  if (event.kind === "burst") {
    return (
      <group ref={group} position={event.position}>
        <mesh ref={mesh} rotation={[-Math.PI / 2, 0, 0]}>
          <ringGeometry args={[0.42, 1, 96]} />
          {commonMaterial}
        </mesh>
        <mesh scale={0.7}>
          <sphereGeometry args={[1, 24, 16]} />
          <meshBasicMaterial
            color={palette.moon}
            transparent
            opacity={0.38}
            blending={THREE.AdditiveBlending}
            depthWrite={false}
            toneMapped={false}
          />
        </mesh>
      </group>
    );
  }

  if (event.kind === "ring" || event.kind === "telegraph") {
    return (
      <mesh
        ref={mesh}
        position={event.position}
        rotation={[-Math.PI / 2, 0, 0]}
      >
        <ringGeometry
          args={[
            event.kind === "telegraph" ? 0.8 : 0.5,
            event.kind === "telegraph" ? 1.05 : 0.72,
            48,
          ]}
        />
        {commonMaterial}
      </mesh>
    );
  }

  if (event.kind === "needle") {
    // Hitscan bolt trail: scale = length in metres along direction.
    return (
      <group ref={group} position={event.position} quaternion={circleQuaternion}>
        <mesh position={[0, 0, event.scale / 2]} rotation={[Math.PI / 2, 0, 0]}>
          <cylinderGeometry args={[0.05, 0.11, event.scale, 6, 1, true]} />
          {commonMaterial}
        </mesh>
        <mesh position={[0, 0, event.scale / 2]} rotation={[Math.PI / 2, 0, 0]}>
          <cylinderGeometry args={[0.18, 0.3, event.scale, 8, 1, true]} />
          <meshBasicMaterial
            color={palette.moon}
            transparent
            opacity={0.16}
            blending={THREE.AdditiveBlending}
            depthWrite={false}
            toneMapped={false}
          />
        </mesh>
      </group>
    );
  }

  if (event.kind === "pickup") {
    return (
      <group ref={group} position={event.position}>
        <mesh>
          <octahedronGeometry args={[0.45, 0]} />
          {commonMaterial}
        </mesh>
      </group>
    );
  }

  if (event.kind === "magicCircle") {
    return (
      <group
        ref={group}
        position={event.position}
        quaternion={circleQuaternion}
        scale={event.scale}
      >
        <mesh>
          <torusGeometry args={[0.92, 0.035, 8, 64]} />
          {commonMaterial}
        </mesh>
        <mesh rotation={[0, 0, Math.PI / 3]}>
          <ringGeometry args={[0.69, 0.73, 6]} />
          <meshBasicMaterial
            color={event.color}
            transparent
            opacity={0.65}
            blending={THREE.AdditiveBlending}
            depthWrite={false}
            toneMapped={false}
            side={THREE.DoubleSide}
          />
        </mesh>
        <mesh rotation={[0, 0, -Math.PI / 3]}>
          <torusGeometry args={[0.48, 0.018, 6, 48]} />
          <meshBasicMaterial
            color={palette.moon}
            transparent
            opacity={0.72}
            blending={THREE.AdditiveBlending}
            depthWrite={false}
            toneMapped={false}
          />
        </mesh>
        <mesh>
          <circleGeometry args={[0.1, 6]} />
          <meshBasicMaterial
            color={palette.moon}
            transparent
            opacity={0.9}
            blending={THREE.AdditiveBlending}
            depthWrite={false}
            toneMapped={false}
          />
        </mesh>
      </group>
    );
  }

  if (event.kind === "projectile" || event.kind === "arcane") {
    return (
      <group ref={group} position={event.position}>
        <mesh ref={mesh}>
          <sphereGeometry
            args={[event.kind === "arcane" ? 0.25 : 0.34, 12, 10]}
          />
          {commonMaterial}
        </mesh>
        <mesh scale={[0.32, 0.32, event.kind === "arcane" ? 2.8 : 2.2]}>
          <sphereGeometry args={[1, 10, 8]} />
          <meshBasicMaterial
            color={event.kind === "arcane" ? palette.moon : event.color}
            transparent
            opacity={0.28}
            blending={THREE.AdditiveBlending}
            depthWrite={false}
            toneMapped={false}
          />
        </mesh>
      </group>
    );
  }

  return (
    <mesh ref={mesh} position={event.position}>
      <sphereGeometry args={[1, 16, 12]} />
      {commonMaterial}
    </mesh>
  );
}

export function FxLayer() {
  const [effects, setEffects] = useState<FxEvent[]>([]);

  useEffect(
    () =>
      subscribeFx((event) => {
        setEffects((current) => [...current, event]);
      }),
    [],
  );

  return (
    <>
      {effects.map((event) => (
        <Fx
          key={event.id}
          event={event}
          onDone={() =>
            setEffects((current) =>
              current.filter((item) => item.id !== event.id),
            )
          }
        />
      ))}
    </>
  );
}
