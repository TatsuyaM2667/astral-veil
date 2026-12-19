import { create } from "zustand";
import { CHARACTER_BY_ID, PLAYABLE_CHARACTERS } from "./characters";
import { runtime } from "./runtime";

export type Phase = "title" | "playing" | "paused" | "complete";
export type Quality = "low" | "medium" | "high" | "ultra";

export type Settings = {
  quality: Quality;
  renderScale: number; // multiplies devicePixelRatio: 2.0 at a 4K panel = 8K-equivalent supersampling
  showFps: boolean;
};

const SETTINGS_KEY = "astral-veil.settings";
const PARTY_KEY = "astral-veil.party";

function loadSettings(): Settings {
  const touchDevice =
    typeof window !== "undefined" &&
    window.matchMedia("(pointer: coarse)").matches;
  const fallback: Settings = {
    quality: touchDevice ? "medium" : "high",
    renderScale: touchDevice ? 0.75 : 1,
    showFps: true,
  };
  try {
    return {
      ...fallback,
      ...JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? "{}"),
    };
  } catch {
    return fallback;
  }
}

function loadParty(): string[] {
  const fallback = ["hizuki", "changli", "shorekeeper"];
  try {
    const parsed = JSON.parse(localStorage.getItem(PARTY_KEY) ?? "null");
    if (Array.isArray(parsed)) {
      const valid = parsed
        .filter(
          (id): id is string => typeof id === "string" && id in CHARACTER_BY_ID,
        )
        .slice(0, 3);
      if (valid.length > 0) return valid;
    }
  } catch {
    // ignore storage errors
  }
  return fallback;
}

function partyHpList(ids: string[]) {
  return ids.map(
    (id) => CHARACTER_BY_ID[id]?.maxHp ?? PLAYABLE_CHARACTERS[0].maxHp,
  );
}

type GameStore = {
  phase: Phase;
  runId: number;
  partyIds: string[];
  activeSlot: number;
  partyHealth: number[];
  health: number;
  maxHealth: number;
  stamina: number;
  skill: number;
  combo: number;
  crystals: number;
  requiredCrystals: number;
  enemiesDefeated: number;
  notice: string;
  noticeId: number;
  fxTick: number;
  targetName: string | null;
  targetHealth: number | null;
  targetMaxHealth: number | null;
  codexOpen: boolean;
  reducedMotion: boolean;
  collected: string[];
  settings: Settings;
  setSettings: (patch: Partial<Settings>) => void;
  togglePartyMember: (id: string) => void;
  selectSingleChar: (id: string) => void;
  switchSlot: (slot: number) => boolean;
  collectSite: (id: string, name: string) => void;
  start: () => void;
  pause: () => void;
  resume: () => void;
  restart: () => void;
  returnToTitle: () => void;
  complete: () => void;
  setHealth: (value: number) => void;
  setStamina: (value: number) => void;
  setSkill: (value: number) => void;
  setCombo: (value: number) => void;
  setNotice: (value: string) => void;
  damagePlayer: (value: number) => void;
  healPlayer: (value: number) => void;
  collectCrystal: () => void;
  registerKill: () => void;
  setTarget: (
    name: string | null,
    health: number | null,
    maxHealth: number | null,
  ) => void;
  setCodexOpen: (value: boolean) => void;
  setReducedMotion: (value: boolean) => void;
  triggerFx: () => void;
};

const initialParty = loadParty();
const initialHps = partyHpList(initialParty);

const initial = {
  stamina: 100,
  skill: 100,
  combo: 0,
  crystals: 0,
  requiredCrystals: 6,
  collected: [] as string[],
  enemiesDefeated: 0,
  notice: "",
  noticeId: 0,
  fxTick: 0,
  targetName: null,
  targetHealth: null,
  targetMaxHealth: null,
  codexOpen: false,
  reducedMotion: false,
};

export const useGameStore = create<GameStore>((set, get) => ({
  phase: "title",
  runId: 0,
  partyIds: initialParty,
  activeSlot: 0,
  partyHealth: initialHps,
  health: initialHps[0],
  maxHealth: initialHps[0],
  ...initial,
  settings: loadSettings(),
  setSettings: (patch) => {
    const settings = { ...get().settings, ...patch };
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
    set({ settings });
  },
  togglePartyMember: (id) => {
    if (!(id in CHARACTER_BY_ID)) return;
    const cur = get().partyIds;
    let next: string[];
    if (cur.includes(id)) {
      if (cur.length <= 1) return; // keep at least 1 selected
      next = cur.filter((x) => x !== id);
    } else if (cur.length < 3) {
      next = [...cur, id];
    } else {
      next = [...cur.slice(0, 2), id];
    }
    localStorage.setItem(PARTY_KEY, JSON.stringify(next));
    const hps = partyHpList(next);
    set({
      partyIds: next,
      activeSlot: 0,
      partyHealth: hps,
      health: hps[0],
      maxHealth: hps[0],
    });
  },
  selectSingleChar: (id) => {
    if (!(id in CHARACTER_BY_ID)) return;
    const next = [id];
    localStorage.setItem(PARTY_KEY, JSON.stringify(next));
    const hps = partyHpList(next);
    set({
      partyIds: next,
      activeSlot: 0,
      partyHealth: hps,
      health: hps[0],
      maxHealth: hps[0],
    });
  },
  switchSlot: (slot) => {
    const state = get();
    if (state.phase !== "playing") return false;
    if (slot < 0 || slot >= state.partyIds.length || slot === state.activeSlot)
      return false;
    if (state.partyHealth[slot] <= 0) {
      state.setNotice(
        `${CHARACTER_BY_ID[state.partyIds[slot]]?.name ?? ""}は戦闘不能だ。`,
      );
      return false;
    }
    const char = CHARACTER_BY_ID[state.partyIds[slot]];
    set({
      activeSlot: slot,
      health: state.partyHealth[slot],
      maxHealth: char?.maxHp ?? 100,
      notice: `${char?.name ?? ""} に交代`,
      noticeId: state.noticeId + 1,
    });
    return true;
  },
  collectSite: (id, name) => {
    if (get().collected.includes(id)) return;
    set({ collected: [...get().collected, id] });
    get().collectCrystal();
    get().setNotice(
      `${name}の共鳴結晶を回収 — ${get().crystals}/${get().requiredCrystals}`,
    );
  },
  start: () => {
    const hps = partyHpList(get().partyIds);
    const lead = CHARACTER_BY_ID[get().partyIds[0]];
    set({
      phase: "playing",
      activeSlot: 0,
      partyHealth: hps,
      health: hps[0],
      maxHealth: lead?.maxHp ?? 100,
      notice: `${lead?.name ?? ""}と共に空中戦を開始。敵は自動ロック中。Qで解除／再ロックし、魔法陣の予兆を回避かガード。Fで多重術式を放てる。`,
      noticeId: get().noticeId + 1,
    });
  },
  pause: () =>
    set((state) => (state.phase === "playing" ? { phase: "paused" } : state)),
  resume: () =>
    set((state) => (state.phase === "paused" ? { phase: "playing" } : state)),
  restart: () => {
    runtime.lockedEnemyId = null;
    runtime.hitStop = 0;
    runtime.invulnerable = 0;
    runtime.cameraShake = 0;
    const hps = partyHpList(get().partyIds);
    set((state) => ({
      ...initial,
      phase: "playing",
      activeSlot: 0,
      partyHealth: hps,
      health: hps[0],
      maxHealth: hps[0],
      runId: state.runId + 1,
      notice: "共鳴を再び。",
      noticeId: state.noticeId + 1,
    }));
  },
  returnToTitle: () => {
    runtime.lockedEnemyId = null;
    runtime.hitStop = 0;
    runtime.invulnerable = 0;
    runtime.cameraShake = 0;
    const hps = partyHpList(get().partyIds);
    set((state) => ({
      ...initial,
      phase: "title",
      activeSlot: 0,
      partyHealth: hps,
      health: hps[0],
      maxHealth: hps[0],
      runId: state.runId + 1,
    }));
  },
  complete: () =>
    set((state) => ({
      phase: "complete",
      notice: "灯が戻った。",
      noticeId: state.noticeId + 1,
      fxTick: state.fxTick + 1,
    })),
  setHealth: (value) => {
    const state = get();
    const clamped = Math.max(0, Math.min(state.maxHealth, value));
    const nextHps = [...state.partyHealth];
    nextHps[state.activeSlot] = clamped;
    set({ health: clamped, partyHealth: nextHps });
  },
  setStamina: (value) => set({ stamina: Math.max(0, Math.min(100, value)) }),
  setSkill: (value) => set({ skill: Math.max(0, Math.min(100, value)) }),
  setCombo: (value) => set({ combo: value }),
  setNotice: (value) =>
    set((state) => ({ notice: value, noticeId: state.noticeId + 1 })),
  damagePlayer: (value) => {
    const state = get();
    if (runtime.invulnerable > 0 || state.phase !== "playing") return;
    runtime.invulnerable = 0.65;
    runtime.cameraShake = Math.max(runtime.cameraShake, 0.45);
    const health = Math.max(0, state.health - value);
    const nextHps = [...state.partyHealth];
    nextHps[state.activeSlot] = health;
    if (health <= 0) {
      const nextAlive = nextHps.findIndex((hp) => hp > 0);
      if (nextAlive >= 0) {
        const nextChar = CHARACTER_BY_ID[state.partyIds[nextAlive]];
        set({
          activeSlot: nextAlive,
          partyHealth: nextHps,
          health: nextHps[nextAlive],
          maxHealth: nextChar?.maxHp ?? 100,
          notice: `戦闘不能 — ${nextChar?.name ?? ""} に交代！`,
          noticeId: state.noticeId + 1,
        });
        return;
      }
      set({
        partyHealth: nextHps,
        health: 0,
        phase: "complete",
        notice: "紗が途切れた。",
        noticeId: state.noticeId + 1,
        fxTick: state.fxTick + 1,
      });
      return;
    }
    set({
      partyHealth: nextHps,
      health,
      notice: health < 30 ? "紗が劣化している。Shiftで回避を。" : state.notice,
      noticeId: state.noticeId + 1,
    });
  },
  healPlayer: (value) =>
    set((state) => {
      const nextHps = state.partyHealth.map((hp, i) => {
        const cap = CHARACTER_BY_ID[state.partyIds[i]]?.maxHp ?? 100;
        return hp > 0 || i === state.activeSlot ? Math.min(cap, hp + value) : 0;
      });
      return { partyHealth: nextHps, health: nextHps[state.activeSlot] };
    }),
  collectCrystal: () => {
    const crystals = get().crystals + 1;
    const ready = crystals >= get().requiredCrystals;
    get().healPlayer(35);
    set({
      crystals,
      notice: ready
        ? "全ての結晶が揃った。中央の祭壇へ戻り、Eで灯を起動する。"
        : `共鳴結晶 ${crystals}/${get().requiredCrystals}`,
      noticeId: get().noticeId + 1,
      fxTick: get().fxTick + 1,
    });
  },
  registerKill: () =>
    set((state) => ({
      enemiesDefeated: state.enemiesDefeated + 1,
      notice: "残留体を払った。",
      noticeId: state.noticeId + 1,
    })),
  setTarget: (name, health, maxHealth) =>
    set({ targetName: name, targetHealth: health, targetMaxHealth: maxHealth }),
  setCodexOpen: (value) => set({ codexOpen: value }),
  setReducedMotion: (value) => {
    runtime.reducedMotion = value;
    set({ reducedMotion: value });
  },
  triggerFx: () => set((state) => ({ fxTick: state.fxTick + 1 })),
}));
