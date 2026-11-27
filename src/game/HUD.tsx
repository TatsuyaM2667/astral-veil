import { useEffect, useRef, useState } from 'react'
import gsap from 'gsap'
import Lenis from 'lenis'
import { audio } from './audio'
import { input } from './input'
import { runtime } from './runtime'
import { useGameStore } from './store'

function InputController() {
  useEffect(() => {
    input.init()

    const unlockAudio = () => {
      audio.unlock()
      window.removeEventListener('pointerdown', unlockAudio)
    }
    window.addEventListener('pointerdown', unlockAudio)

    const onClick = (event: MouseEvent) => {
      const state = useGameStore.getState()
      if (state.phase === 'playing' && !state.codexOpen && event.target instanceof HTMLCanvasElement) {
        input.requestPointerLock()
      }
    }
    window.addEventListener('click', onClick)

    const unsubscribe = useGameStore.subscribe((state) => {
      audio.setAmbientLevel(state.phase === 'complete' ? 0.02 : state.phase === 'playing' ? 0.035 : 0.055)
    })

    let frame = 0
    const poll = () => {
      const state = useGameStore.getState()
      if (input.consume('pause')) {
        if (state.codexOpen) {
          state.setCodexOpen(false)
          if (state.phase === 'paused') state.resume()
        } else if (state.phase === 'playing') {
          state.pause()
          input.releasePointerLock()
        } else if (state.phase === 'paused') {
          state.resume()
          input.requestPointerLock()
        }
      }
      if (input.consume('codex')) {
        if (state.codexOpen) {
          state.setCodexOpen(false)
          if (state.phase === 'paused') state.resume()
        } else {
          state.setCodexOpen(true)
          if (state.phase === 'playing') state.pause()
          input.releasePointerLock()
        }
      }
      frame = requestAnimationFrame(poll)
    }
    frame = requestAnimationFrame(poll)

    return () => {
      cancelAnimationFrame(frame)
      window.removeEventListener('pointerdown', unlockAudio)
      window.removeEventListener('click', onClick)
      unsubscribe()
    }
  }, [])

  return null
}

function Bar({ label, value, max, tone }: { label: string; value: number; max: number; tone: string }) {
  const ratio = Math.max(0, Math.min(1, value / max))
  return (
    <div className="bar">
      <div className="bar-label">{label}</div>
      <div className="bar-track">
        <div className="bar-fill" style={{ width: `${ratio * 100}%`, background: `var(${tone})` }} />
        <div className="bar-shine" style={{ width: `${ratio * 100}%` }} />
      </div>
      <div className="bar-value">{Math.round(value)}</div>
    </div>
  )
}

function Minimap() {
  const canvas = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    let frame = 0
    const draw = () => {
      const element = canvas.current
      const context = element?.getContext('2d')
      if (element && context) {
        const width = element.width
        const height = element.height
        const scale = 42 / 86
        const project = (x: number, z: number) => [width / 2 + x * scale, height / 2 + z * scale] as const
        context.clearRect(0, 0, width, height)
        context.strokeStyle = 'rgba(124, 231, 255, 0.32)'
        context.lineWidth = 1
        context.beginPath()
        context.arc(width / 2, height / 2, 42, 0, Math.PI * 2)
        context.stroke()
        context.beginPath()
        context.arc(width / 2, height / 2, 21, 0, Math.PI * 2)
        context.stroke()

        for (const [id, position] of runtime.enemyPositions) {
          const [x, y] = project(position.x, position.z)
          context.fillStyle = id.startsWith('moth') ? '#a98cff' : '#ff9f5a'
          context.beginPath()
          context.arc(x, y, 3.2, 0, Math.PI * 2)
          context.fill()
        }

        const [px, py] = project(runtime.playerPos.x, runtime.playerPos.z)
        context.save()
        context.translate(px, py)
        context.rotate(-runtime.playerFacing)
        context.fillStyle = '#eafcff'
        context.beginPath()
        context.moveTo(0, -7)
        context.lineTo(5, 5)
        context.lineTo(0, 2)
        context.lineTo(-5, 5)
        context.closePath()
        context.fill()
        context.restore()
      }
      frame = requestAnimationFrame(draw)
    }
    draw()
    return () => cancelAnimationFrame(frame)
  }, [])

  return <canvas ref={canvas} className="minimap" width={100} height={100} aria-label="ミニマップ" />
}

function Notice() {
  const notice = useGameStore((state) => state.notice)
  const noticeId = useGameStore((state) => state.noticeId)
  const [visible, setVisible] = useState(true)

  useEffect(() => {
    setVisible(true)
    const timeout = window.setTimeout(() => setVisible(false), 3200)
    return () => window.clearTimeout(timeout)
  }, [noticeId, setVisible])

  return <div className={`notice ${visible && notice ? 'notice-visible' : ''}`}>{notice}</div>
}

function Title() {
  const root = useRef<HTMLDivElement>(null)
  const phase = useGameStore((state) => state.phase)
  const start = useGameStore((state) => state.start)
  const setCodexOpen = useGameStore((state) => state.setCodexOpen)

  useEffect(() => {
    const context = gsap.context(() => {
      gsap.from('.title-kicker', { y: 24, opacity: 0, duration: 0.9, ease: 'power3.out' })
      gsap.from('.title-main', { y: 42, opacity: 0, duration: 1.1, delay: 0.12, ease: 'power4.out' })
      gsap.from('.title-sub', { y: 18, opacity: 0, duration: 0.9, delay: 0.36, ease: 'power3.out' })
      gsap.from('.title-actions', { y: 20, opacity: 0, duration: 0.9, delay: 0.5, ease: 'power3.out' })
    }, root)
    return () => context.revert()
  }, [])

  if (phase !== 'title') return null

  return (
    <div className="title-overlay" ref={root}>
      <div className="title-content">
        <div className="title-kicker">A PROCEDURAL ACTION FIELD</div>
        <h1 className="title-main">
          ASTRAL <span>VEIL</span>
        </h1>
        <p className="title-sub">星紗の大地 — 失われた共鳴を、光の刃で取り戻す。</p>
        <div className="title-actions">
          <button
            className="button button-primary"
            onClick={() => {
              audio.unlock()
              input.requestPointerLock()
              start()
            }}
          >
            谷へ降りる
          </button>
          <button className="button button-ghost" onClick={() => setCodexOpen(true)}>
            世界を読む
          </button>
        </div>
        <div className="title-meta">WASD 移動 / マウス 視点 / 左クリック 斬撃 / Shift ダッシュ / Space 跳躍 / Q ロック / 右クリック 星紗解放</div>
      </div>
    </div>
  )
}

function Codex() {
  const open = useGameStore((state) => state.codexOpen)
  const setOpen = useGameStore((state) => state.setCodexOpen)
  const wrapper = useRef<HTMLDivElement>(null)
  const content = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open || !wrapper.current || !content.current) return
    const lenis = new Lenis({
      wrapper: wrapper.current,
      content: content.current,
      autoRaf: true,
      lerp: 0.09,
      smoothWheel: true,
    })
    return () => lenis.destroy()
  }, [open])

  if (!open) return null

  return (
    <div className="codex-backdrop" onClick={() => setOpen(false)}>
      <section className="codex-panel" onClick={(event) => event.stopPropagation()}>
        <header className="codex-header">
          <div>
            <div className="panel-kicker">FIELD NOTES / 01</div>
            <h2>星紗の大地</h2>
          </div>
          <button className="button button-close" onClick={() => setOpen(false)}>
            閉じる
          </button>
        </header>
        <div className="codex-scroll" ref={wrapper}>
          <div className="codex-content" ref={content}>
            <p className="codex-lead">空に浮かぶ大陸の裂け目に、かつて世界を照らす灯があった。</p>
            <h3>三つの柱</h3>
            <p>流れるように動く。見通しと発見。光で応答する世界。この三つが、谷のあらゆる仕組みの基準になっている。</p>
            <h3>戦いの呼吸</h3>
            <p>走る、跳ぶ、避ける、斬る。その一続きの中で敵の予兆を読み、星紗が満ちた瞬間に解放する。命中は世界の光となって返ってくる。</p>
            <h3>探索の約束</h3>
            <p>遠くのシルエットが目的地になる。近づくと草の揺れ、結晶の反射、水の波が詳細を足していく。見えた場所には、必ず行ける。</p>
            <h3>この縦切りについて</h3>
            <p>地形もキャラクターも敵も、コードから生成されている。外部のモデルやテクスチャは使わず、物理には WebAssembly 化された Rapier を使用。描画は React Three Fiber、演出は postprocessing と GSAP、阅读時の慣性は Lenis が担う。</p>
            <div className="codex-spacer" />
          </div>
        </div>
      </section>
    </div>
  )
}

function Pause() {
  const phase = useGameStore((state) => state.phase)
  const resume = useGameStore((state) => state.resume)
  const restart = useGameStore((state) => state.restart)
  const reducedMotion = useGameStore((state) => state.reducedMotion)
  const setReducedMotion = useGameStore((state) => state.setReducedMotion)

  if (phase !== 'paused') return null

  return (
    <div className="modal-backdrop">
      <div className="modal-card">
        <div className="panel-kicker">PAUSED</div>
        <h2>息を整える</h2>
        <button className="button button-primary" onClick={() => { input.requestPointerLock(); resume() }}>
          続ける
        </button>
        <button className="button button-ghost" onClick={restart}>
          最初から
        </button>
        <label className="toggle-row">
          <input type="checkbox" checked={reducedMotion} onChange={(event) => setReducedMotion(event.target.checked)} />
          動きを減らす
        </label>
        <p className="modal-hint">C 文献 / Esc 一時停止 / Q ロック解除</p>
      </div>
    </div>
  )
}

function Complete() {
  const phase = useGameStore((state) => state.phase)
  const health = useGameStore((state) => state.health)
  const restart = useGameStore((state) => state.restart)
  const enemies = useGameStore((state) => state.enemiesDefeated)
  const crystals = useGameStore((state) => state.crystals)

  if (phase !== 'complete') return null
  const victory = health > 0

  return (
    <div className="modal-backdrop modal-complete">
      <div className="modal-card">
        <div className="panel-kicker">{victory ? 'RESONANCE RESTORED' : 'VEIL FADED'}</div>
        <h2>{victory ? '灯が、また灯った。' : '紗は途切れた。'}</h2>
        <p>{victory ? '谷に光が戻り、星の粒が空へ昇っていった。' : 'それでも、共鳴はもう一度取り戻せる。'}</p>
        <div className="result-row">
          <span>払った残留体</span>
          <strong>{enemies}</strong>
        </div>
        <div className="result-row">
          <span>集めた結晶</span>
          <strong>{crystals}</strong>
        </div>
        <button className="button button-primary" onClick={restart}>
          もう一度降りる
        </button>
      </div>
    </div>
  )
}

function Hud() {
  const phase = useGameStore((state) => state.phase)
  const health = useGameStore((state) => state.health)
  const maxHealth = useGameStore((state) => state.maxHealth)
  const stamina = useGameStore((state) => state.stamina)
  const skill = useGameStore((state) => state.skill)
  const combo = useGameStore((state) => state.combo)
  const crystals = useGameStore((state) => state.crystals)
  const required = useGameStore((state) => state.requiredCrystals)
  const targetName = useGameStore((state) => state.targetName)
  const targetHealth = useGameStore((state) => state.targetHealth)
  const targetMax = useGameStore((state) => state.targetMaxHealth)

  if (phase !== 'playing' && phase !== 'paused') return null

  return (
    <div className="hud">
      <div className="hud-top-left">
        <div className="hud-brand">ASTRAL VEIL <span>/ 星紗の大地</span></div>
        <div className="hud-objective">
          共鳴結晶 <strong>{crystals}/{required}</strong>
          <span>{crystals >= required ? '中央の灯へ — Eで起動' : '残留体を払い結晶を集める'}</span>
        </div>
      </div>
      <div className="hud-top-right">
        <Minimap />
        <div className="hud-keys">WASD 移動 · Shift 疾走/回避 · Q ロック · C 文献</div>
      </div>
      <div className="hud-bottom-left">
        <Bar label="紗" value={health} max={maxHealth} tone="--color-health" />
        <Bar label="息" value={stamina} max={100} tone="--color-stamina" />
        <div className="skill-gauge">
          <div className="skill-label">星紗 <span>{skill >= 100 ? 'READY / 右クリック' : `${Math.round(skill)}%`}</span></div>
          <div className="skill-track">
            <div className="skill-fill" style={{ height: `${skill}%` }} />
          </div>
        </div>
      </div>
      <div className="hud-bottom-right">
        {targetName && targetHealth !== null && targetMax !== null && (
          <div className="target-card">
            <div className="panel-kicker">LOCKED</div>
            <strong>{targetName}</strong>
            <div className="target-track">
              <div className="target-fill" style={{ width: `${(targetHealth / targetMax) * 100}%` }} />
            </div>
          </div>
        )}
        {combo > 0 && <div className="combo">×{combo}<span>COMBO</span></div>}
      </div>
      <div className="crosshair" aria-hidden="true" />
      <div className={`damage-edge ${health < 30 ? 'damage-edge-low' : ''}`} />
    </div>
  )
}

export function HUD() {
  const phase = useGameStore((state) => state.phase)
  const setReducedMotion = useGameStore((state) => state.setReducedMotion)

  useEffect(() => {
    const media = window.matchMedia('(prefers-reduced-motion: reduce)')
    const apply = () => setReducedMotion(media.matches)
    apply()
    media.addEventListener('change', apply)
    return () => media.removeEventListener('change', apply)
  }, [setReducedMotion])

  return (
    <div className={`overlay ${phase === 'playing' ? 'overlay-playing' : ''}`}>
      <InputController />
      <Title />
      <Hud />
      <Notice />
      <Codex />
      <Pause />
      <Complete />
    </div>
  )
}
