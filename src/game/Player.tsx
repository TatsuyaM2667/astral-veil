import { Suspense, useEffect, useMemo, useRef } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import { useGLTF } from "@react-three/drei";
import { clone as cloneSkinned } from "three/examples/jsm/utils/SkeletonUtils.js";
import {
  CapsuleCollider,
  RigidBody,
  useRapier,
  type RapierRigidBody,
} from "@react-three/rapier";
import * as THREE from "three";
import { audio } from "./audio";
import { CHARACTER_BY_ID, PLAYABLE_CHARACTERS } from "./characters";
import { spawnFx } from "./Effects";
import { input } from "./input";
import { palette } from "./palette";
import { runtime, hitEnemies, nearestEnemy, rayHitTargets } from "./runtime";
import { spawnPoint } from "./terrain";
import { useGameStore } from "./store";
import { outlineMaterial, toonify } from "./materials";
import { createSprings } from "./springBones";

type ActionType = "idle" | "attack" | "skill" | "dash";

type ActionState = {
  type: ActionType;
  t: number;
  stage: number;
  hitDone: boolean;
  cooldown: number;
  comboWindow: number;
};

function lerpAngle(current: number, target: number, factor: number) {
  let difference = target - current;
  while (difference > Math.PI) difference -= Math.PI * 2;
  while (difference < -Math.PI) difference += Math.PI * 2;
  return current + difference * factor;
}

type AnimState = {
  clip: string;
  speed: number;
  nonce: number;
  guarding: boolean;
  airborne: boolean;
};

// Acrobatic clips come from tools/blender/animate_glbs.py; older GLBs fall back to the closest base clip.
const CLIP_FALLBACK: Record<string, string> = {
  walk: "run",
  sprint: "run",
  tuck: "jump",
  fall: "jump",
  glide: "idle",
  wall: "jump",
  vault: "dash",
  roll: "dash",
  land: "idle",
};

type Flip = { axis: "x" | "y" | "z"; total: number; dur: number; t: number };

const charOutline = outlineMaterial(0.0035);

/** Rigged character GLB model: picks clips from controller state and cross-fades between them. */
function CharacterModel({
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
      const skipOutline =
        mat.transparent ||
        mat.alphaTest > 0 ||
        /face|eye|brow|lash|mouth|hair.*\+|core|blade|glow/i.test(mat.name);
      if (skipOutline) continue;
      const skinned = mesh as THREE.SkinnedMesh;
      let line: THREE.Mesh;
      if (skinned.isSkinnedMesh) {
        const s = new THREE.SkinnedMesh(mesh.geometry, charOutline);
        s.bind(skinned.skeleton, skinned.bindMatrix);
        line = s;
      } else {
        line = new THREE.Mesh(mesh.geometry, charOutline);
      }
      line.frustumCulled = false;
      mesh.parent?.add(line);
      line.position.copy(mesh.position);
      line.quaternion.copy(mesh.quaternion);
    }
    return root;
  }, [scene]);

  const mixer = useMemo(() => new THREE.AnimationMixer(model), [model]);
  const springs = useMemo(() => createSprings(model), [model]);
  const actions = useMemo(
    () =>
      Object.fromEntries(animations.map((c) => [c.name, mixer.clipAction(c)])),
    [animations, mixer],
  );
  const current = useRef({ clip: "", nonce: -1 });
  const flightBlend = useRef(0);
  const glideArmBlend = useRef(0);
  const guardBlend = useRef(0);
  const poseBones = useMemo(
    () => ({
      upperarmL: model.getObjectByName("upperarm.L") as THREE.Bone | undefined,
      upperarmR: model.getObjectByName("upperarm.R") as THREE.Bone | undefined,
      forearmL: model.getObjectByName("forearm.L") as THREE.Bone | undefined,
      forearmR: model.getObjectByName("forearm.R") as THREE.Bone | undefined,
      thighL: model.getObjectByName("thigh.L") as THREE.Bone | undefined,
      thighR: model.getObjectByName("thigh.R") as THREE.Bone | undefined,
      shinL: model.getObjectByName("shin.L") as THREE.Bone | undefined,
      shinR: model.getObjectByName("shin.R") as THREE.Bone | undefined,
      spine: model.getObjectByName("spine") as THREE.Bone | undefined,
      chest: model.getObjectByName("chest") as THREE.Bone | undefined,
    }),
    [model],
  );
  const poseQuaternions = useMemo(() => {
    const pose = (x: number, y: number, z: number) =>
      new THREE.Quaternion().setFromEuler(new THREE.Euler(x, y, z));
    return {
      flightBody: [
        [poseBones.thighL, pose(-0.34, 0, 0.08)],
        [poseBones.thighR, pose(-0.34, 0, -0.08)],
        [poseBones.shinL, pose(0.52, 0, 0)],
        [poseBones.shinR, pose(0.52, 0, 0)],
        [poseBones.spine, pose(0.16, 0, 0)],
        [poseBones.chest, pose(0.1, 0, 0)],
      ] as const,
      glideArms: [
        [poseBones.upperarmL, pose(-0.12, 0, -0.72)],
        [poseBones.upperarmR, pose(-0.12, 0, 0.72)],
        [poseBones.forearmL, pose(-0.12, 0, -0.18)],
        [poseBones.forearmR, pose(-0.12, 0, 0.18)],
      ] as const,
      guard: [
        [poseBones.upperarmL, pose(0.08, 0, -0.38)],
        [poseBones.upperarmR, pose(0.08, 0, 0.38)],
        [poseBones.forearmL, pose(-0.92, 0, -0.08)],
        [poseBones.forearmR, pose(-0.92, 0, 0.08)],
      ] as const,
    };
  }, [poseBones]);
  const poseScratch = useMemo(() => new THREE.Quaternion(), []);

  useEffect(() => {
    for (const name of [
      "attack1",
      "attack2",
      "attack3",
      "skill",
      "hit",
      "land",
      "roll",
      "vault",
    ]) {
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
      const next =
        actions[want.clip] ?? actions[CLIP_FALLBACK[want.clip]] ?? actions.idle;
      const prev = actions[current.current.clip];
      if (next) {
        next.reset().play();
        if (prev && prev !== next)
          next.crossFadeFrom(
            prev,
            want.clip.startsWith("attack") ? 0.06 : 0.16,
            false,
          );
      }
      current.current = { clip: want.clip, nonce: want.nonce };
    }
    if (actions.walk)
      actions.walk.timeScale = THREE.MathUtils.clamp(
        want.speed / 3.2,
        0.7,
        1.35,
      );
    if (actions.run)
      actions.run.timeScale = THREE.MathUtils.clamp(want.speed / 7.3, 0.7, 1.6);
    if (actions.sprint)
      actions.sprint.timeScale = THREE.MathUtils.clamp(
        want.speed / 10.6,
        0.8,
        1.4,
      );
    const step = runtime.hitStop > 0 ? 0 : Math.min(delta, 0.05);
    mixer.update(step);
    flightBlend.current = THREE.MathUtils.damp(
      flightBlend.current,
      want.airborne ? 1 : 0,
      7,
      step,
    );
    glideArmBlend.current = THREE.MathUtils.damp(
      glideArmBlend.current,
      want.airborne && want.clip === "glide" ? 1 : 0,
      7,
      step,
    );
    guardBlend.current = THREE.MathUtils.damp(
      guardBlend.current,
      want.guarding ? 1 : 0,
      11,
      step,
    );
    for (const [bone, target] of poseQuaternions.flightBody) {
      if (!bone || flightBlend.current < 0.001) continue;
      poseScratch.identity().slerp(target, flightBlend.current);
      bone.quaternion.multiply(poseScratch);
    }
    for (const [bone, target] of poseQuaternions.glideArms) {
      if (!bone || glideArmBlend.current < 0.001) continue;
      poseScratch.identity().slerp(target, glideArmBlend.current);
      bone.quaternion.multiply(poseScratch);
    }
    for (const [bone, target] of poseQuaternions.guard) {
      if (!bone || guardBlend.current < 0.001) continue;
      poseScratch.identity().slerp(target, guardBlend.current);
      bone.quaternion.multiply(poseScratch);
    }
    springs.update(step);
  });

  return (
    <group visible={active}>
      <primitive object={model} />
    </group>
  );
}

export function Player() {
  const body = useRef<RapierRigidBody>(null);
  const visual = useRef<THREE.Group>(null);
  const pivot = useRef<THREE.Group>(null);
  const squashGroup = useRef<THREE.Group>(null);
  const guardVisual = useRef<THREE.Group>(null);
  const flightWake = useRef<THREE.Group>(null);
  const acro = useRef({
    vel: new THREE.Vector3(5.5, 0, 0),
    flight: true,
    airJumps: 1,
    airDash: true,
    wallRun: true,
    wallNormal: null as THREE.Vector3 | null,
    wallCooldown: 0,
    flip: null as Flip | null,
    vault: 0,
    roll: 0,
    land: 0,
    squash: 0,
    bank: 0,
    pitch: 0,
    lastFacing: Math.PI,
    lastVy: 0,
    airTime: 0,
    jumpCut: false,
  });
  const flare = useRef(0);
  const speedRef = useRef(0);
  const { world, rapier } = useRapier();

  const partyIds = useGameStore((s) => s.partyIds);
  const activeSlot = useGameStore((s) => s.activeSlot);
  const activeCharId = partyIds[activeSlot] ?? PLAYABLE_CHARACTERS[0].id;
  const activeChar = CHARACTER_BY_ID[activeCharId] ?? PLAYABLE_CHARACTERS[0];

  const action = useRef<ActionState>({
    type: "idle",
    t: 0,
    stage: 0,
    hitDone: false,
    cooldown: 0,
    comboWindow: 0,
  });
  const timers = useRef({ coyote: 0, jumpBuffer: 0, dash: 0, regen: 0, shot: 0 });
  const camera = useThree((s) => s.camera);
  const spawn = useMemo(spawnPoint, []);

  const anim = useRef<AnimState>({
    clip: "glide",
    speed: 5.5,
    nonce: 0,
    guarding: false,
    airborne: true,
  });
  const lastHealth = useRef(activeChar.maxHp);
  const lastSlot = useRef(activeSlot);
  const introTargetAcquired = useRef(false);

  useEffect(() => {
    for (const id of partyIds) {
      const def = CHARACTER_BY_ID[id];
      if (def) useGLTF.preload(def.modelUrl);
    }
  }, [partyIds]);

  useFrame((_, delta) => {
    const dt = Math.min(delta, 0.05);
    runtime.time += dt;

    if (runtime.hitStop > 0) {
      runtime.hitStop = Math.max(0, runtime.hitStop - dt);
      return;
    }

    const rig = body.current;
    if (!rig) return;

    const translation = rig.translation();
    runtime.playerPos.set(translation.x, translation.y, translation.z);
    runtime.invulnerable = Math.max(0, runtime.invulnerable - dt);
    flare.current = Math.max(0, flare.current - dt * 2.5);

    const state = useGameStore.getState();
    const canControl = state.phase === "playing";
    if (canControl && !introTargetAcquired.current) {
      const introTarget = nearestEnemy(runtime.playerPos, 32);
      if (introTarget) {
        runtime.lockedEnemyId = introTarget;
        introTargetAcquired.current = true;
      }
    }
    const guarding = canControl && input.isDown("MouseRight");
    if (flightWake.current) {
      flightWake.current.visible =
        canControl && acro.current.flight && speedRef.current > 3.2;
      flightWake.current.rotation.y = runtime.playerFacing;
      flightWake.current.scale.setScalar(
        THREE.MathUtils.clamp(speedRef.current / 8, 0.65, 1.5),
      );
    }
    if (guarding && !runtime.playerGuarding)
      runtime.playerGuardStarted = runtime.time;
    runtime.playerGuarding = guarding;
    runtime.playerFlying = acro.current.flight;
    if (guardVisual.current) {
      guardVisual.current.visible = runtime.playerGuarding;
      if (runtime.playerGuarding) {
        const pulse = 1 + Math.sin(runtime.time * 7) * 0.025;
        guardVisual.current.scale.setScalar(pulse);
        guardVisual.current.rotation.y += dt * 0.35;
      }
    }
    const charId =
      state.partyIds[state.activeSlot] ?? PLAYABLE_CHARACTERS[0].id;
    const charDef = CHARACTER_BY_ID[charId] ?? PLAYABLE_CHARACTERS[0];

    if (canControl) {
      const wantSlot = input.consume("slot1")
        ? 0
        : input.consume("slot2")
          ? 1
          : input.consume("slot3")
            ? 2
            : -1;
      if (wantSlot >= 0 && state.switchSlot(wantSlot)) {
        const nextChar =
          CHARACTER_BY_ID[useGameStore.getState().partyIds[wantSlot]] ??
          charDef;
        flare.current = 1.2;
        lastHealth.current = useGameStore.getState().health;
        spawnFx({
          kind: "ring",
          position: [translation.x, translation.y - 0.85, translation.z],
          color: nextChar.color,
          scale: 2.8,
          life: 0.42,
        });
        spawnFx({
          kind: "impact",
          position: [translation.x, translation.y + 0.1, translation.z],
          color: nextChar.color,
          scale: 1.5,
          life: 0.35,
        });
        audio.play("dash");
      }
    }

    if (lastSlot.current !== state.activeSlot) {
      lastSlot.current = state.activeSlot;
      lastHealth.current = state.health;
    }

    const ray = new rapier.Ray(
      { x: translation.x, y: translation.y - 0.6, z: translation.z },
      { x: 0, y: -1, z: 0 },
    );
    const hit = world.castRay(
      ray,
      1.35,
      true,
      undefined,
      undefined,
      undefined,
      rig,
    );
    const toi = hit
      ? ((hit as { timeOfImpact?: number }).timeOfImpact ??
        (hit as { toi?: number }).toi ??
        2)
      : 2;
    const grounded = toi < 1.18;
    rig.setGravityScale(acro.current.flight ? 0 : 1, true);
    timers.current.coyote = grounded
      ? 0.13
      : Math.max(0, timers.current.coyote - dt);
    timers.current.jumpBuffer = Math.max(0, timers.current.jumpBuffer - dt);
    timers.current.dash = Math.max(0, timers.current.dash - dt);
    action.current.cooldown = Math.max(0, action.current.cooldown - dt);
    action.current.comboWindow = Math.max(0, action.current.comboWindow - dt);

    const forward = new THREE.Vector3(
      Math.sin(runtime.cameraYaw),
      0,
      Math.cos(runtime.cameraYaw),
    );
    const right = new THREE.Vector3(
      -Math.cos(runtime.cameraYaw),
      0,
      Math.sin(runtime.cameraYaw),
    );
    const move = new THREE.Vector3();
    if (canControl) {
      const axis = input.movementAxis();
      move.addScaledVector(forward, axis.z).addScaledVector(right, axis.x);
      if (move.lengthSq() > 1) move.normalize();
    }

    if (canControl && input.consume("jump")) timers.current.jumpBuffer = 0.16;

    if (canControl && input.consume("lock")) {
      if (runtime.lockedEnemyId) {
        runtime.lockedEnemyId = null;
        state.setTarget(null, null, null);
      } else {
        const id = nearestEnemy(runtime.playerPos);
        runtime.lockedEnemyId = id;
        state.setNotice(
          id ? "ターゲットをロック。" : "近くにターゲットがない。",
        );
      }
    }

    const lockedTarget = runtime.lockedEnemyId
      ? runtime.enemyPositions.get(runtime.lockedEnemyId)
      : undefined;
    if (
      lockedTarget &&
      action.current.type !== "attack" &&
      action.current.type !== "skill"
    ) {
      runtime.playerFacing = Math.atan2(
        lockedTarget.x - translation.x,
        lockedTarget.z - translation.z,
      );
    }

    const ac = acro.current;
    if (
      canControl &&
      input.consume("dash") &&
      !runtime.playerGuarding &&
      state.stamina >= 18 &&
      timers.current.dash <= 0 &&
      (grounded || ac.airDash)
    ) {
      if (!grounded) {
        ac.airDash = false;
        ac.flip = { axis: "y", total: Math.PI * 2, dur: 0.32, t: 0 };
        rig.setLinvel(
          {
            x: rig.linvel().x,
            y: Math.max(rig.linvel().y, 2.5),
            z: rig.linvel().z,
          },
          true,
        );
      }
      const dashDirection =
        move.lengthSq() > 0
          ? move.clone()
          : new THREE.Vector3(
              Math.sin(runtime.playerFacing),
              0,
              Math.cos(runtime.playerFacing),
            );
      timers.current.dash = 0.3;
      runtime.invulnerable = Math.max(runtime.invulnerable, 0.22);
      action.current = {
        type: "dash",
        t: 0,
        stage: 0,
        hitDone: true,
        cooldown: 0.25,
        comboWindow: action.current.comboWindow,
      };
      runtime.playerFacing = Math.atan2(dashDirection.x, dashDirection.z);
      flare.current = 1;
      state.setStamina(state.stamina - 18);
      spawnFx({
        kind: "ring",
        position: [translation.x, translation.y - 0.85, translation.z],
        color: charDef.color,
        scale: 2.4,
        life: 0.32,
      });
      audio.play("dash");
    }

    // Flight: hold LMB to fire hitscan star-needles at the reticle (screen centre) instead of the melee combo.
    timers.current.shot = Math.max(0, timers.current.shot - dt);
    if (
      canControl &&
      ac.flight &&
      input.isDown("MouseLeft") &&
      !runtime.playerGuarding &&
      timers.current.shot <= 0 &&
      state.stamina >= 3
    ) {
      timers.current.shot = 0.14;
      const aimDir = camera.getWorldDirection(new THREE.Vector3());
      const damage = Math.round(14 * charDef.atkMul);
      const shot = rayHitTargets(camera.position, aimDir, 260, damage);
      const aimPoint = camera.position.clone().addScaledVector(aimDir, shot.end);
      const muzzle = runtime.playerPos.clone().add(new THREE.Vector3(0, 0.35, 0));
      const toAim = aimPoint.clone().sub(muzzle);
      spawnFx({ kind: "needle", position: muzzle, direction: toAim, color: charDef.color, scale: toAim.length(), life: 0.14 });
      runtime.playerFacing = Math.atan2(aimDir.x, aimDir.z);
      state.setStamina(state.stamina - 3);
      if (shot.hits > 0) {
        spawnFx({ kind: "impact", position: aimPoint, color: charDef.color, scale: 1.3, life: 0.25 });
        state.setSkill(Math.min(100, state.skill + shot.hits * 1.5));
        audio.play("hit");
      } else {
        audio.play("slash");
      }
    }
    if (ac.flight) input.consume("attack");

    if (
      canControl &&
      input.consume("attack") &&
      !runtime.playerGuarding &&
      action.current.cooldown <= 0 &&
      state.stamina >= 8
    ) {
      const stage =
        action.current.comboWindow > 0 ? (action.current.stage + 1) % 3 : 0;
      action.current = {
        type: "attack",
        t: 0,
        stage,
        hitDone: false,
        cooldown: 0.38,
        comboWindow: 1.05,
      };
      state.setCombo(stage + 1);
      state.setStamina(state.stamina - 8);
    }

    if (
      canControl &&
      input.consume("skill") &&
      !runtime.playerGuarding &&
      state.skill >= 100 &&
      action.current.cooldown <= 0
    ) {
      action.current = {
        type: "skill",
        t: 0,
        stage: 0,
        hitDone: false,
        cooldown: 0.9,
        comboWindow: 0,
      };
      state.setSkill(0);
      state.triggerFx();
      flare.current = 1.4;
      runtime.cameraShake = runtime.reducedMotion ? 0 : 0.42;
      const targetId =
        runtime.lockedEnemyId ?? nearestEnemy(runtime.playerPos, 90);
      if (targetId && !runtime.lockedEnemyId) runtime.lockedEnemyId = targetId;
      const targetPosition = targetId
        ? runtime.enemyPositions.get(targetId)
        : undefined;
      const facing = new THREE.Vector3(
        Math.sin(runtime.playerFacing),
        0,
        Math.cos(runtime.playerFacing),
      );
      const center = targetPosition
        ? targetPosition.clone().add(new THREE.Vector3(0, 2.4, 0))
        : runtime.playerPos.clone().addScaledVector(facing, 12);
      const count = 6;
      const damage = Math.round((62 * charDef.atkMul) / count);
      spawnFx({
        kind: "burst",
        position: runtime.playerPos.clone(),
        color: charDef.color,
        scale: 3.4,
        life: 0.55,
      });
      for (let i = 0; i < count; i += 1) {
        const angle = (i / count) * Math.PI * 2;
        const origin = center
          .clone()
          .add(
            new THREE.Vector3(
              Math.cos(angle) * 4.5,
              Math.sin(angle * 2) * 1.2,
              Math.sin(angle) * 4.5,
            ),
          );
        const direction = center.clone().sub(origin).normalize();
        spawnFx({
          kind: "magicCircle",
          position: origin,
          direction,
          color: charDef.color,
          scale: 1.18,
          life: 1.05,
        });
        spawnFx({
          kind: "arcane",
          position: origin,
          direction,
          targetId: targetId ?? undefined,
          damage,
          delay: 0.18 + (i % 3) * 0.045,
          life: 2.1,
          color: charDef.color,
          scale: 1.2,
        });
      }
      state.setNotice(
        targetId
          ? `${charDef.skillName} — 六重魔法陣展開`
          : `${charDef.skillName} — 目標なし`,
      );
      audio.play("skill");
    }

    const sprinting =
      canControl &&
      !ac.flight &&
      (input.isDown("ShiftLeft") || input.isDown("ShiftRight")) &&
      move.lengthSq() > 0 &&
      timers.current.dash <= 0 &&
      state.stamina > 2;
    let speed = (ac.flight ? 12.4 : sprinting ? 10.6 : 7.3) * charDef.speedMul;
    if (runtime.playerGuarding) speed *= 0.18;
    if (action.current.type === "attack") speed *= ac.flight ? 0.72 : 0.42;
    if (action.current.type === "skill") speed *= 0.48;
    if (ac.land > 0 && ac.roll <= 0) speed *= 0.25;
    if (action.current.type === "dash") speed = 23 * charDef.speedMul;

    if (timers.current.dash > 0) {
      const dashDirection = new THREE.Vector3(
        Math.sin(runtime.playerFacing),
        0,
        Math.cos(runtime.playerFacing),
      );
      move.copy(dashDirection);
    }

    const vy0 = rig.linvel().y;
    const facingDir = new THREE.Vector3(
      Math.sin(runtime.playerFacing),
      0,
      Math.cos(runtime.playerFacing),
    );
    const center = { x: translation.x, y: translation.y, z: translation.z };
    const castForward = (dy: number, len: number) =>
      world.castRayAndGetNormal(
        new rapier.Ray(
          { x: center.x, y: center.y + dy, z: center.z },
          facingDir,
        ),
        len,
        true,
        undefined,
        undefined,
        undefined,
        rig,
      );
    ac.wallCooldown = Math.max(0, ac.wallCooldown - dt);

    // Landing: hard falls become a momentum-keeping roll when moving, a crouch-absorb otherwise.
    if (grounded && ac.airTime > 0.15) {
      const impact = -ac.lastVy;
      if (impact > 13 && move.lengthSq() > 0) {
        ac.roll = 0.5;
        ac.flip = { axis: "x", total: Math.PI * 2, dur: 0.5, t: 0 };
        spawnFx({
          kind: "ring",
          position: [translation.x, translation.y - 0.95, translation.z],
          color: charDef.color,
          scale: 2.2,
          life: 0.35,
        });
        audio.play("dash");
      } else if (impact > 8) {
        ac.land = Math.min(0.35, impact * 0.02);
        ac.squash = Math.min(1, impact / 18);
        runtime.cameraShake = runtime.reducedMotion
          ? 0
          : Math.min(0.3, impact * 0.015);
        spawnFx({
          kind: "ring",
          position: [translation.x, translation.y - 0.95, translation.z],
          color: palette.moon,
          scale: 1.4 + impact * 0.08,
          life: 0.3,
        });
      } else if (impact > 3) {
        ac.squash = 0.35;
      }
    }
    if (grounded) {
      ac.flight = false;
      ac.airJumps = 1;
      ac.airDash = true;
      ac.wallRun = true;
      ac.wallNormal = null;
      ac.airTime = 0;
    } else {
      ac.airTime += dt;
    }
    ac.land = Math.max(0, ac.land - dt);
    ac.roll = Math.max(0, ac.roll - dt);
    ac.vault = Math.max(0, ac.vault - dt);

    // Speed vault: running into something knee-high but not head-high hops over it.
    if (
      grounded &&
      ac.vault <= 0 &&
      move.lengthSq() > 0 &&
      ac.vel.length() > 5 &&
      action.current.type !== "skill"
    ) {
      const low = castForward(-0.45, 1.25);
      if (low && !castForward(1.05, 1.6)) {
        ac.vault = 0.42;
        ac.flip = {
          axis: "z",
          total: Math.PI * 2 * (Math.random() < 0.5 ? 1 : -1),
          dur: 0.42,
          t: 0,
        };
        rig.setLinvel({ x: rig.linvel().x, y: 8.5, z: rig.linvel().z }, true);
        ac.jumpCut = false;
        ac.vel.addScaledVector(facingDir, 2.5);
        audio.play("jump");
      }
    }

    // Wall contact while airborne: one run-up per airtime, then a slow slide you can kick off.
    ac.wallNormal = null;
    if (!grounded && ac.wallCooldown <= 0 && move.lengthSq() > 0) {
      const wall = castForward(0.1, 0.75);
      if (wall && Math.abs(wall.normal.y) < 0.5) {
        ac.wallNormal = new THREE.Vector3(
          wall.normal.x,
          0,
          wall.normal.z,
        ).normalize();
        if (ac.wallRun && ac.vel.length() > 5.5) {
          ac.wallRun = false;
          rig.setLinvel({ x: 0, y: Math.max(vy0, 9.5), z: 0 }, true);
          ac.jumpCut = false;
          spawnFx({
            kind: "ring",
            position: [translation.x, translation.y, translation.z],
            color: charDef.color,
            scale: 1.2,
            life: 0.25,
          });
        } else if (vy0 < -2) {
          rig.setLinvel({ x: rig.linvel().x, y: -2, z: rig.linvel().z }, true);
        }
      }
    }

    if (timers.current.jumpBuffer > 0 && action.current.type !== "skill") {
      if (timers.current.coyote > 0) {
        timers.current.jumpBuffer = 0;
        timers.current.coyote = 0;
        if (ac.roll > 0 || sprinting) ac.vel.multiplyScalar(1.15);
        rig.setLinvel({ x: rig.linvel().x, y: 10.8, z: rig.linvel().z }, true);
        ac.jumpCut = true;
        spawnFx({
          kind: "ring",
          position: [translation.x, translation.y - 0.95, translation.z],
          color: palette.moon,
          scale: 1.8,
          life: 0.3,
        });
        audio.play("jump");
      } else if (ac.wallNormal) {
        timers.current.jumpBuffer = 0;
        const n = ac.wallNormal;
        ac.vel.copy(n).multiplyScalar(9.5).addScaledVector(move, 2.5);
        runtime.playerFacing = Math.atan2(ac.vel.x, ac.vel.z);
        rig.setLinvel({ x: ac.vel.x, y: 11.5, z: ac.vel.z }, true);
        ac.jumpCut = true;
        ac.flip = { axis: "x", total: -Math.PI * 2, dur: 0.55, t: 0 };
        ac.airJumps = 1;
        ac.wallCooldown = 0.25;
        ac.wallNormal = null;
        spawnFx({
          kind: "impact",
          position: [translation.x, translation.y, translation.z],
          color: charDef.color,
          scale: 1.2,
          life: 0.3,
        });
        audio.play("dash");
      } else if (!ac.flight && !grounded) {
        timers.current.jumpBuffer = 0;
        ac.flight = true;
        ac.airJumps = 0;
        ac.jumpCut = false;
        rig.setLinvel(
          {
            x: rig.linvel().x,
            y: Math.max(rig.linvel().y, 3.5),
            z: rig.linvel().z,
          },
          true,
        );
        spawnFx({
          kind: "ring",
          position: [translation.x, translation.y, translation.z],
          color: charDef.color,
          scale: 2.2,
          life: 0.38,
        });
        state.setNotice("飛行展開 — Spaceで上昇、Ctrlで降下");
        audio.play("jump");
      }
    }

    // Inertia: ground accelerates fast, air keeps momentum with light steering; dash/roll keep their burst.
    const target = move.clone().multiplyScalar(speed);
    if (action.current.type === "dash") ac.vel.copy(target);
    else if (ac.roll > 0)
      ac.vel.lerp(
        target.setLength(Math.max(ac.vel.length(), speed)),
        1 - Math.exp(-dt * 4),
      );
    else if (ac.flight) {
      if (move.lengthSq() > 0) ac.vel.lerp(target, 1 - Math.exp(-dt * 2.7));
      else ac.vel.multiplyScalar(Math.exp(-dt * 0.24));
    } else
      ac.vel.lerp(
        target,
        1 - Math.exp(-dt * (grounded ? (move.lengthSq() > 0 ? 11 : 14) : 2.6)),
      );

    // Variable jump height + snappier fall.
    let verticalVelocity = rig.linvel().y;
    if (ac.flight && !grounded) {
      const verticalInput =
        (input.isDown("Space") ? 1 : 0) -
        (input.isDown("ControlLeft") || input.isDown("ControlRight") ? 1 : 0);
      verticalVelocity = THREE.MathUtils.damp(
        verticalVelocity,
        verticalInput * 8.5,
        verticalInput === 0 ? 6 : 4.5,
        dt,
      );
    } else if (!grounded && !ac.wallNormal) {
      if (verticalVelocity > 0 && ac.jumpCut && !input.isDown("Space"))
        verticalVelocity -= 34 * dt;
      else if (verticalVelocity < 0) verticalVelocity -= 10 * dt;
    }
    ac.lastVy = verticalVelocity;
    rig.setLinvel({ x: ac.vel.x, y: verticalVelocity, z: ac.vel.z }, true);
    speedRef.current = ac.vel.length();
    runtime.playerSpeed = speedRef.current;
    runtime.playerVelocity.set(ac.vel.x, verticalVelocity, ac.vel.z);

    if (action.current.type !== "attack" && action.current.type !== "skill") {
      const heading =
        ac.flight && ac.vel.lengthSq() > 1
          ? Math.atan2(ac.vel.x, ac.vel.z)
          : move.lengthSq() > 0
            ? Math.atan2(move.x, move.z)
            : null;
      if (heading !== null) {
        runtime.playerFacing = lerpAngle(
          runtime.playerFacing,
          heading,
          1 - Math.exp(-dt * (ac.flight ? 4.8 : 14)),
        );
      }
    }

    if (action.current.type === "attack" || action.current.type === "skill") {
      action.current.t += dt;
      const isAttack = action.current.type === "attack";
      const threshold = isAttack ? 0.13 : 0.12;
      if (!action.current.hitDone && action.current.t >= threshold) {
        action.current.hitDone = true;
        const direction = new THREE.Vector3(
          Math.sin(runtime.playerFacing),
          0,
          Math.cos(runtime.playerFacing),
        );
        const slashOrigin = runtime.playerPos
          .clone()
          .setY(runtime.playerPos.y - 0.4);
        if (isAttack) {
          const damage = Math.round(
            (19 + action.current.stage * 7) * charDef.atkMul,
          );
          const hits = hitEnemies(
            slashOrigin,
            direction,
            3.6,
            1.45,
            damage,
            "melee",
          );
          spawnFx({
            kind: "slash",
            position: slashOrigin
              .clone()
              .addScaledVector(direction, 1.1)
              .setY(slashOrigin.y + 0.8),
            direction,
            color: action.current.stage === 2 ? palette.violet : charDef.color,
            scale: 1 + action.current.stage * 0.2,
            life: 0.32,
          });
          audio.play("slash");
          if (hits > 0) {
            runtime.hitStop = 0.07;
            runtime.cameraShake = runtime.reducedMotion ? 0 : 0.22;
            state.setSkill(Math.min(100, state.skill + hits * 8));
            audio.play("hit");
          }
        }
      }
      const duration = isAttack ? 0.44 : 0.85;
      if (action.current.t >= duration) {
        action.current = {
          type: "idle",
          t: 0,
          stage: action.current.stage,
          hitDone: false,
          cooldown: action.current.cooldown,
          comboWindow: action.current.comboWindow,
        };
      }
    }

    timers.current.regen += dt;
    if (timers.current.regen > 0.08) {
      const current = useGameStore.getState();
      const staminaDrain = sprinting ? 13 * timers.current.regen : 0;
      current.setStamina(
        current.stamina + (16 - staminaDrain) * timers.current.regen,
      );
      current.setSkill(current.skill + 4.5 * timers.current.regen);
      timers.current.regen = 0;
    }

    if (visual.current)
      visual.current.rotation.y = lerpAngle(
        visual.current.rotation.y,
        runtime.playerFacing,
        1 - Math.exp(-dt * 16),
      );

    // Procedural acrobatics: flips rotate a center-of-mass pivot, so they work on every GLB.
    let yawRate = runtime.playerFacing - ac.lastFacing;
    yawRate =
      Math.atan2(Math.sin(yawRate), Math.cos(yawRate)) / Math.max(dt, 1e-4);
    ac.lastFacing = runtime.playerFacing;
    const k = 1 - Math.exp(-dt * 10);
    const bankLimit = ac.flight ? 0.62 : 0.45;
    ac.bank = THREE.MathUtils.lerp(
      ac.bank,
      THREE.MathUtils.clamp(
        -yawRate *
          (ac.flight ? 0.07 : 0.045) *
          Math.min(1, speedRef.current / 8),
        -bankLimit,
        bankLimit,
      ),
      k,
    );
    const forwardSpeed = ac.vel.dot(
      new THREE.Vector3(
        Math.sin(runtime.playerFacing),
        0,
        Math.cos(runtime.playerFacing),
      ),
    );
    ac.pitch = THREE.MathUtils.lerp(
      ac.pitch,
      grounded
        ? THREE.MathUtils.clamp(
            (speed * move.length() - forwardSpeed) * 0.03 +
              forwardSpeed * 0.012,
            -0.2,
            0.3,
          )
        : ac.flight
          ? THREE.MathUtils.clamp(
              0.18 + forwardSpeed * 0.02 - verticalVelocity * 0.016,
              -0.08,
              0.5,
            )
          : 0,
      k,
    );
    const flipAngle = { x: 0, y: 0, z: 0 };
    if (ac.flip) {
      ac.flip.t += dt;
      const u = Math.min(1, ac.flip.t / ac.flip.dur);
      flipAngle[ac.flip.axis] =
        ac.flip.total * (u < 0.5 ? 2 * u * u : 1 - (-2 * u + 2) ** 2 / 2);
      if (u >= 1) ac.flip = null;
    }
    if (pivot.current)
      pivot.current.rotation.set(
        ac.pitch + flipAngle.x,
        flipAngle.y,
        ac.bank + flipAngle.z,
      );
    ac.squash = Math.max(0, ac.squash - dt * 4);
    const stretch = grounded
      ? 0
      : THREE.MathUtils.clamp(Math.abs(verticalVelocity) / 30, 0, 0.12);
    if (squashGroup.current)
      squashGroup.current.scale.set(
        1 + ac.squash * 0.12 - stretch * 0.4,
        1 - ac.squash * 0.2 + stretch,
        1 + ac.squash * 0.12 - stretch * 0.4,
      );

    const act = action.current;
    let clip = grounded
      ? speedRef.current > 9.5
        ? "sprint"
        : speedRef.current > 3.8
          ? "run"
          : speedRef.current > 0.6
            ? "walk"
            : "idle"
      : ac.flight
        ? "glide"
        : verticalVelocity > 0
          ? "jump"
          : "fall";
    if (ac.wallNormal) clip = "wall";
    if (ac.land > 0) clip = "land";
    if (ac.vault > 0) clip = "vault";
    if (ac.roll > 0) clip = "roll";
    else if (ac.flip && ac.flip.axis === "x") clip = "tuck";
    let nonce = anim.current.nonce;
    if (act.type === "dash") clip = "dash";
    if (act.type === "skill") clip = "skill";
    if (act.type === "attack") {
      clip = `attack${act.stage + 1}`;
      if (act.t === 0 || (anim.current.clip === clip && act.t < dt * 1.5))
        nonce = (nonce + 1) % 1e6;
    }
    const hp = useGameStore.getState().health;
    if (hp < lastHealth.current && act.type === "idle") {
      clip = "hit";
      nonce += 1;
    }
    lastHealth.current = hp;
    anim.current = {
      clip,
      speed: speedRef.current,
      nonce,
      guarding: runtime.playerGuarding,
      airborne: ac.flight && !grounded,
    };
  });

  return (
    <RigidBody
      ref={body}
      position={spawn}
      colliders={false}
      lockRotations
      enabledRotations={[false, false, false]}
      linearDamping={0.4}
      ccd
      canSleep={false}
    >
      <CapsuleCollider args={[0.55, 0.42]} />
      <group ref={flightWake} visible={false} position={[0, -0.05, 0]}>
        <mesh position={[0, 0, -3.1]} rotation={[Math.PI / 2, 0, 0]}>
          <cylinderGeometry args={[0.012, 0.14, 5.2, 8, 1, true]} />
          <meshBasicMaterial
            color={palette.cyan}
            transparent
            opacity={0.28}
            depthWrite={false}
            side={THREE.DoubleSide}
            toneMapped={false}
          />
        </mesh>
        {[-0.42, 0.42].map((x) => (
          <mesh
            key={x}
            position={[x, 0, -2.65]}
            rotation={[Math.PI / 2, 0, 0]}
            scale={[0.48, 0.78, 0.48]}
          >
            <cylinderGeometry args={[0.008, 0.09, 4.2, 7, 1, true]} />
            <meshBasicMaterial
              color={palette.moon}
              transparent
              opacity={0.2}
              depthWrite={false}
              side={THREE.DoubleSide}
              toneMapped={false}
            />
          </mesh>
        ))}
      </group>
      <group ref={guardVisual} visible={false} position={[0, 0.12, 0]}>
        <mesh>
          <icosahedronGeometry args={[1.25, 2]} />
          <meshBasicMaterial
            color={palette.cyan}
            transparent
            opacity={0.1}
            depthWrite={false}
            toneMapped={false}
          />
        </mesh>
        <mesh>
          <icosahedronGeometry args={[1.27, 1]} />
          <meshBasicMaterial
            color={palette.moon}
            wireframe
            transparent
            opacity={0.46}
            depthWrite={false}
            toneMapped={false}
          />
        </mesh>
      </group>
      <group ref={visual}>
        <group ref={pivot}>
          <group ref={squashGroup} position={[0, -0.97, 0]}>
            {partyIds.map((id, idx) => {
              const def = CHARACTER_BY_ID[id] ?? PLAYABLE_CHARACTERS[0];
              return (
                <Suspense key={def.id} fallback={null}>
                  <CharacterModel
                    url={def.modelUrl}
                    anim={anim}
                    active={idx === activeSlot}
                  />
                </Suspense>
              );
            })}
          </group>
        </group>
      </group>
    </RigidBody>
  );
}
