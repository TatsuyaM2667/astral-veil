import { create } from 'zustand'
import { runtime } from './runtime'

export type Phase = 'title' | 'playing' | 'paused' | 'complete'

type GameStore = {
  phase: Phase
  runId: number
  health: number
  maxHealth: number
  stamina: number
  skill: number
  combo: number
  crystals: number
  requiredCrystals: number
  enemiesDefeated: number
  notice: string
  noticeId: number
  fxTick: number
  targetName: string | null
  targetHealth: number | null
  targetMaxHealth: number | null
  codexOpen: boolean
  reducedMotion: boolean
  start: () => void
  pause: () => void
  resume: () => void
  restart: () => void
  complete: () => void
  setHealth: (value: number) => void
  setStamina: (value: number) => void
  setSkill: (value: number) => void
  setCombo: (value: number) => void
  setNotice: (value: string) => void
  damagePlayer: (value: number) => void
  healPlayer: (value: number) => void
  collectCrystal: () => void
  registerKill: () => void
  setTarget: (name: string | null, health: number | null, maxHealth: number | null) => void
  setCodexOpen: (value: boolean) => void
  setReducedMotion: (value: boolean) => void
  triggerFx: () => void
}

const initial = {
  health: 100,
  maxHealth: 100,
  stamina: 100,
  skill: 0,
  combo: 0,
  crystals: 0,
  requiredCrystals: 4,
  enemiesDefeated: 0,
  notice: '',
  noticeId: 0,
  fxTick: 0,
  targetName: null,
  targetHealth: null,
  targetMaxHealth: null,
  codexOpen: false,
  reducedMotion: false,
}

export const useGameStore = create<GameStore>((set, get) => ({
  phase: 'title',
  runId: 0,
  ...initial,
  start: () => set({ phase: 'playing', notice: '星紗の谷に降り立った。WASDで移動、左クリックで斬る。', noticeId: get().noticeId + 1 }),
  pause: () => set((state) => (state.phase === 'playing' ? { phase: 'paused' } : state)),
  resume: () => set((state) => (state.phase === 'paused' ? { phase: 'playing' } : state)),
  restart: () => {
    runtime.lockedEnemyId = null
    runtime.hitStop = 0
    runtime.invulnerable = 0
    runtime.cameraShake = 0
    set((state) => ({ ...initial, phase: 'playing', runId: state.runId + 1, notice: '共鳴を再び。', noticeId: state.noticeId + 1 }))
  },
  complete: () => set((state) => ({ phase: 'complete', notice: '灯が戻った。', noticeId: state.noticeId + 1, fxTick: state.fxTick + 1 })),
  setHealth: (value) => set({ health: Math.max(0, Math.min(get().maxHealth, value)) }),
  setStamina: (value) => set({ stamina: Math.max(0, Math.min(100, value)) }),
  setSkill: (value) => set({ skill: Math.max(0, Math.min(100, value)) }),
  setCombo: (value) => set({ combo: value }),
  setNotice: (value) => set((state) => ({ notice: value, noticeId: state.noticeId + 1 })),
  damagePlayer: (value) => {
    if (runtime.invulnerable > 0 || get().phase !== 'playing') return
    runtime.invulnerable = 0.65
    runtime.cameraShake = Math.max(runtime.cameraShake, 0.45)
    const health = Math.max(0, get().health - value)
    set({ health, notice: health < 30 ? '紗が劣化している。回避を忘れずに。' : get().notice, noticeId: get().noticeId + 1 })
    if (health <= 0) set((state) => ({ phase: 'complete', notice: '紗が途切れた。', noticeId: state.noticeId + 1, fxTick: state.fxTick + 1 }))
  },
  healPlayer: (value) => set((state) => ({ health: Math.min(state.maxHealth, state.health + value) })),
  collectCrystal: () => {
    const crystals = get().crystals + 1
    const ready = crystals >= get().requiredCrystals
    set({
      crystals,
      notice: ready ? '灯を起動できる。中央の遗迹へ。' : `共鳴結晶 ${crystals}/${get().requiredCrystals}`,
      noticeId: get().noticeId + 1,
      fxTick: get().fxTick + 1,
    })
  },
  registerKill: () => set((state) => ({ enemiesDefeated: state.enemiesDefeated + 1, notice: '残留体を払った。', noticeId: state.noticeId + 1 })),
  setTarget: (name, health, maxHealth) => set({ targetName: name, targetHealth: health, targetMaxHealth: maxHealth }),
  setCodexOpen: (value) => set({ codexOpen: value }),
  setReducedMotion: (value) => {
    runtime.reducedMotion = value
    set({ reducedMotion: value })
  },
  triggerFx: () => set((state) => ({ fxTick: state.fxTick + 1 })),
}))
