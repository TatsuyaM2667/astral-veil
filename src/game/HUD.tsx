import { useEffect, useMemo, useRef, useState } from "react";
import gsap from "gsap";
import Lenis from "lenis";
import { audio } from "./audio";
import { CHARACTER_BY_ID, PLAYABLE_CHARACTERS } from "./characters";
import { input } from "./input";
import { runtime } from "./runtime";
import { BOSS_NAME } from "./Boss";
import { useGameStore, type Quality } from "./store";
import { CENTER, heightGrid, HALF_WORLD, sites, WATER_LEVEL } from "./terrain";

function InputController() {
  useEffect(() => {
    input.init();

    const unlockAudio = () => {
      audio.unlock();
      window.removeEventListener("pointerdown", unlockAudio);
    };
    window.addEventListener("pointerdown", unlockAudio);

    const onClick = (event: MouseEvent) => {
      const state = useGameStore.getState();
      if (
        state.phase === "playing" &&
        !state.codexOpen &&
        event.target instanceof HTMLCanvasElement
      ) {
        input.requestPointerLock();
      }
    };
    window.addEventListener("click", onClick);

    const unsubscribe = useGameStore.subscribe((state) => {
      audio.setAmbientLevel(
        state.phase === "complete"
          ? 0.02
          : state.phase === "playing"
            ? 0.035
            : 0.055,
      );
    });

    let frame = 0;
    const poll = () => {
      const state = useGameStore.getState();
      if (input.consume("pause")) {
        if (state.codexOpen) {
          state.setCodexOpen(false);
          if (state.phase === "paused") state.resume();
        } else if (state.phase === "playing") {
          state.pause();
          input.releasePointerLock();
        } else if (state.phase === "paused") {
          state.resume();
          input.requestPointerLock();
        }
      }
      if (input.consume("codex")) {
        if (state.codexOpen) {
          state.setCodexOpen(false);
          if (state.phase === "paused") state.resume();
        } else {
          state.setCodexOpen(true);
          if (state.phase === "playing") state.pause();
          input.releasePointerLock();
        }
      }
      frame = requestAnimationFrame(poll);
    };
    frame = requestAnimationFrame(poll);

    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("pointerdown", unlockAudio);
      window.removeEventListener("click", onClick);
      unsubscribe();
    };
  }, []);

  return null;
}

// ---------------------------------------------------------------- minimap
function useIslandImage() {
  // one-off hill-shaded render of the whole island from the Wasm heightfield
  return useMemo(() => {
    const { N, heights } = heightGrid();
    const S = 512;
    const step = N / S;
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = S;
    const ctx = canvas.getContext("2d")!;
    const img = ctx.createImageData(S, S);
    for (let y = 0; y < S; y += 1) {
      for (let x = 0; x < S; x += 1) {
        const i = Math.floor(y * step) * N + Math.floor(x * step);
        const h = heights[i];
        const shade = Math.max(
          0.55,
          Math.min(
            1.25,
            1 + (heights[i] - heights[Math.min(N * N - 1, i + N + 1)]) * 0.08,
          ),
        );
        let r: number, g: number, b: number;
        if (h < WATER_LEVEL) {
          const d = Math.min(1, -h / 30);
          r = 40 - d * 25;
          g = 92 - d * 50;
          b = 120 - d * 40;
        } else if (h < 3) {
          r = 196;
          g = 186;
          b = 150;
        } else {
          const t = Math.min(1, h / 140);
          r = 88 + t * 120;
          g = 150 + t * 60;
          b = 78 + t * 140;
        }
        const o = (y * S + x) * 4;
        img.data[o] = r * shade;
        img.data[o + 1] = g * shade;
        img.data[o + 2] = b * shade;
        img.data[o + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
    return canvas;
  }, []);
}

function diamond(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  r: number,
  fill: string,
  stroke = "rgba(10,14,24,0.8)",
) {
  ctx.beginPath();
  ctx.moveTo(x, y - r);
  ctx.lineTo(x + r, y);
  ctx.lineTo(x, y + r);
  ctx.lineTo(x - r, y);
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = stroke;
  ctx.stroke();
}

function Minimap() {
  const canvas = useRef<HTMLCanvasElement>(null);
  const island = useIslandImage();

  useEffect(() => {
    let frame = 0;
    const draw = () => {
      frame = requestAnimationFrame(draw);
      const el = canvas.current;
      const ctx = el?.getContext("2d");
      if (!el || !ctx) return;
      const W = el.width;
      const R = W / 2;
      const metersPerPx = 260 / R; // ~260 m visible radius
      const mapPx = (HALF_WORLD * 2) / island.width;
      ctx.clearRect(0, 0, W, W);
      // world (dx,dz) -> screen: camera forward (sin yaw, cos yaw) maps to up, camera right (-cos yaw, sin yaw) to right
      const k = 1 / metersPerPx;
      const cy = Math.cos(runtime.cameraYaw);
      const sy = Math.sin(runtime.cameraYaw);
      const toScreen = (x: number, z: number) => {
        const dx = x - runtime.playerPos.x;
        const dz = z - runtime.playerPos.z;
        return [
          R + (-cy * dx + sy * dz) * k,
          R + (-sy * dx - cy * dz) * k,
        ] as const;
      };
      ctx.save();
      ctx.beginPath();
      ctx.arc(R, R, R - 3, 0, Math.PI * 2);
      ctx.clip();
      ctx.setTransform(-cy * k, -sy * k, sy * k, -cy * k, R, R);
      ctx.drawImage(
        island,
        -HALF_WORLD - runtime.playerPos.x,
        -HALF_WORLD - runtime.playerPos.z,
        island.width * mapPx,
        island.height * mapPx,
      );
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      const collected = useGameStore.getState().collected;
      const marker = (x: number, z: number, r: number, fill: string) => {
        const [sx, sy2] = toScreen(x, z);
        diamond(ctx, sx, sy2, r, fill);
      };
      for (const s of sites)
        marker(
          s.x,
          s.z,
          6,
          collected.includes(s.id) ? "rgba(160,170,190,0.7)" : "#7ce7ff",
        );
      marker(CENTER.x, CENTER.z, 8, "#e8c77f");
      for (const [, p] of runtime.enemyPositions) {
        if (
          Math.hypot(p.x - runtime.playerPos.x, p.z - runtime.playerPos.z) < 260
        )
          marker(p.x, p.z, 3.5, "#ff7a6e");
      }
      ctx.restore();
      // vignette ring + compass
      const grad = ctx.createRadialGradient(R, R, R * 0.7, R, R, R);
      grad.addColorStop(0, "rgba(6,10,20,0)");
      grad.addColorStop(1, "rgba(6,10,20,0.55)");
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(R, R, R - 3, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = "rgba(240,244,250,0.75)";
      ctx.lineWidth = 1.5;
      ctx.stroke();
      const northAngle = Math.atan2(cy, -sy); // world -z on screen
      ctx.fillStyle = "#f2f4f7";
      ctx.font = '600 12px "Inter", system-ui, sans-serif';
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(
        "N",
        R + Math.cos(northAngle) * (R - 12),
        R + Math.sin(northAngle) * (R - 12),
      );
      // player arrow: map is camera-aligned, so the arrow shows facing relative to the camera
      ctx.save();
      ctx.translate(R, R);
      ctx.rotate(runtime.cameraYaw - runtime.playerFacing);
      ctx.fillStyle = "#ffffff";
      ctx.beginPath();
      ctx.moveTo(0, -9);
      ctx.lineTo(6, 6);
      ctx.lineTo(0, 3);
      ctx.lineTo(-6, 6);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    };
    draw();
    return () => cancelAnimationFrame(frame);
  }, [island]);

  return (
    <canvas
      ref={canvas}
      className="minimap"
      width={176}
      height={176}
      aria-label="ミニマップ"
    />
  );
}

function useTicker(ms: number) {
  const [, setTick] = useState(0);
  useEffect(() => {
    const id = window.setInterval(() => setTick((t) => t + 1), ms);
    return () => window.clearInterval(id);
  }, [ms]);
}

function Clock() {
  useTicker(500);
  const minutes = Math.floor(runtime.dayTime * 24 * 60);
  const hh = String(Math.floor(minutes / 60)).padStart(2, "0");
  const mm = String(minutes % 60).padStart(2, "0");
  const px = runtime.playerPos;
  return (
    <div className="map-meta">
      <span>
        {hh}:{mm}
      </span>
      <span className="map-coord">
        {Math.round(px.x)}, {Math.round(px.z)} · 標高 {Math.round(px.y)}m
      </span>
    </div>
  );
}

function Fps() {
  const show = useGameStore((s) => s.settings.showFps);
  useTicker(400);
  if (!show) return null;
  return <div className="fps">{runtime.fps} FPS</div>;
}

function Objective() {
  useTicker(250);
  const boss = runtime.enemyPositions.get("boss");
  const distance = boss ? Math.round(boss.distanceTo(runtime.playerPos)) : null;
  return (
    <div className="quest">
      <div className="quest-kind">
        <i /> 空域戦
      </div>
      <div className="quest-title">星律の空</div>
      <div className="quest-step">{BOSS_NAME}を撃墜する</div>
      <div className="quest-target">
        <span>Space×2 飛翔 / 左長押し 星針 / 右 障壁 / F 六重魔法陣</span>
        {distance !== null && <b>{distance}m</b>}
      </div>
    </div>
  );
}

/** Centre reticle while flying: shots go exactly where it points (camera ray). */
function Reticle() {
  useTicker(120);
  const phase = useGameStore((s) => s.phase);
  if (phase !== "playing" || !runtime.playerFlying) return null;
  return <div className="reticle" aria-hidden="true"><i /></div>;
}

function SkillSlot({
  keyLabel,
  name,
  fill,
  ready,
  big,
}: {
  keyLabel: string;
  name: string;
  fill: number;
  ready: boolean;
  big?: boolean;
}) {
  return (
    <div
      className={`skill ${big ? "skill-big" : ""} ${ready ? "skill-ready" : ""}`}
    >
      <div
        className="skill-ring"
        style={
          { "--fill": `${Math.round(fill * 100)}%` } as React.CSSProperties
        }
      >
        <div className="skill-core">
          <span className="skill-glyph">{name}</span>
        </div>
      </div>
      <kbd>{keyLabel}</kbd>
    </div>
  );
}

function Hud() {
  const phase = useGameStore((s) => s.phase);
  const partyIds = useGameStore((s) => s.partyIds);
  const activeSlot = useGameStore((s) => s.activeSlot);
  const partyHealth = useGameStore((s) => s.partyHealth);
  const health = useGameStore((s) => s.health);
  const maxHealth = useGameStore((s) => s.maxHealth);
  const stamina = useGameStore((s) => s.stamina);
  const skill = useGameStore((s) => s.skill);
  const combo = useGameStore((s) => s.combo);
  const targetName = useGameStore((s) => s.targetName);
  const targetHealth = useGameStore((s) => s.targetHealth);
  const targetMax = useGameStore((s) => s.targetMaxHealth);

  if (phase !== "playing" && phase !== "paused") return null;
  const hp = Math.max(0, health / maxHealth);
  const activeChar =
    CHARACTER_BY_ID[partyIds[activeSlot]] ?? PLAYABLE_CHARACTERS[0];

  return (
    <div className="hud">
      <div className="hud-tl">
        <Minimap />
        <Clock />
        <Objective />
      </div>
      <div className="hud-tr">
        <Fps />
        <div className="hud-menu">
          <span>
            <kbd>C</kbd>文献
          </span>
          <span>
            <kbd>Esc</kbd>設定
          </span>
        </div>
      </div>
      <div className="hud-party">
        {partyIds.map((id, idx) => {
          const c = CHARACTER_BY_ID[id] ?? PLAYABLE_CHARACTERS[0];
          const cHp = partyHealth[idx] ?? c.maxHp;
          const ratio = Math.max(0, cHp / c.maxHp);
          const isActive = idx === activeSlot;
          return (
            <div
              key={`${id}-${idx}`}
              className={`party-slot ${isActive ? "party-active" : ""} ${cHp <= 0 ? "party-ko" : ""}`}
              style={{ "--char-color": c.color } as React.CSSProperties}
            >
              <div className="party-portrait">
                <img src={c.portraitUrl} alt={c.name} />
              </div>
              <div>
                <div className="party-name">{c.name}</div>
                <div className="party-hp">
                  <i
                    style={{ width: `${ratio * 100}%`, background: c.color }}
                  />
                </div>
              </div>
              <kbd>{idx + 1}</kbd>
            </div>
          );
        })}
      </div>
      {targetName && targetHealth !== null && targetMax !== null && (
        <div className="boss" role="status" aria-live="polite">
          <div className="boss-kicker">
            <span />
            共鳴体 — 強敵
          </div>
          <div className="boss-heading">
            <div className="boss-name">
              <i />
              {targetName}
              <i />
            </div>
            <span className="boss-value">
              {Math.ceil(targetHealth)} <em>/ {targetMax}</em>
            </span>
          </div>
          <div
            className="boss-track"
            role="progressbar"
            aria-label={`${targetName}の体力`}
            aria-valuemin={0}
            aria-valuemax={targetMax}
            aria-valuenow={Math.ceil(targetHealth)}
          >
            <i
              style={{
                width: `${Math.max(0, Math.min(100, (targetHealth / targetMax) * 100))}%`,
              }}
            />
            <span />
            <span />
            <span />
          </div>
        </div>
      )}
      <div className="hud-bottom">
        <div className="stamina" style={{ opacity: stamina < 99 ? 1 : 0 }}>
          <i style={{ width: `${stamina}%` }} />
        </div>
        <div className="vitals">
          <span className="lv">
            {activeChar.element} <b>{activeChar.name}</b>
          </span>
          <div className="hp-track">
            <i className="hp-lag" style={{ width: `${hp * 100}%` }} />
            <i className="hp-fill" style={{ width: `${hp * 100}%` }} />
          </div>
          <span className="hp-num">
            {Math.ceil(health)}
            <em>/{maxHealth}</em>
          </span>
        </div>
        <div className="energy">
          {Array.from({ length: 5 }, (_, i) => (
            <i key={i} className={skill >= (i + 1) * 20 ? "on" : ""} />
          ))}
        </div>
      </div>
      <div className="hud-skills">
        <SkillSlot
          keyLabel="Shift"
          name="閃"
          fill={stamina / 100}
          ready={stamina >= 18}
        />
        <SkillSlot
          keyLabel="F"
          name={activeChar.glyph}
          fill={skill / 100}
          ready={skill >= 100}
          big
        />
        <SkillSlot keyLabel="Q" name="捕捉" fill={1} ready />
      </div>
      {combo > 0 && (
        <div className="combo" key={combo}>
          <b>{combo}</b>
          <span>HITS</span>
        </div>
      )}
      <div className={`damage-edge ${health < 30 ? "damage-edge-low" : ""}`} />
    </div>
  );
}

function Title() {
  const root = useRef<HTMLDivElement>(null);
  const phase = useGameStore((s) => s.phase);
  const partyIds = useGameStore((s) => s.partyIds);
  const togglePartyMember = useGameStore((s) => s.togglePartyMember);
  const selectSingleChar = useGameStore((s) => s.selectSingleChar);
  const start = useGameStore((s) => s.start);
  const setCodexOpen = useGameStore((s) => s.setCodexOpen);
  const [pickMode, setPickMode] = useState<"party" | "single">(
    partyIds.length === 1 ? "single" : "party",
  );

  useEffect(() => {
    if (phase !== "title") return;
    const context = gsap.context(() => {
      gsap.from(".title-line", {
        scaleX: 0,
        duration: 1.2,
        ease: "power4.out",
      });
      gsap.from(
        ".title-kicker, .title-main, .title-sub, .title-actions, .title-meta",
        {
          y: 24,
          opacity: 0,
          duration: 0.85,
          stagger: 0.08,
          ease: "power3.out",
        },
      );
    }, root);
    return () => context.revert();
  }, [phase]);

  if (phase !== "title") return null;

  return (
    <div className="title-overlay" ref={root}>
      <div className="title-content">
        <div className="title-kicker">
          PROCEDURAL OPEN WORLD · ZIG / WASM · BLENDER · TAURI
        </div>
        <h1 className="title-main">
          ASTRAL
          <br />
          VEIL
        </h1>
        <div className="title-line" />
        <p className="title-sub">
          星紗の大地 —
          空中を舞い、魔法陣から放たれる弾幕を見切って強敵に反撃する。
        </p>

        <div className="party-strip">
          <div className="party-strip-head">
            <span>出撃編成 ({partyIds.length}/3)</span>
            <div className="mode-toggle">
              <button
                type="button"
                className={pickMode === "party" ? "on" : ""}
                onClick={() => setPickMode("party")}
              >
                3体切替
              </button>
              <button
                type="button"
                className={pickMode === "single" ? "on" : ""}
                onClick={() => {
                  setPickMode("single");
                  if (partyIds.length > 1) selectSingleChar(partyIds[0]);
                }}
              >
                1体単独
              </button>
            </div>
          </div>
          <div className="party-slots-preview">
            {Array.from({ length: pickMode === "single" ? 1 : 3 }, (_, idx) => {
              const id = partyIds[idx];
              const c = id ? CHARACTER_BY_ID[id] : null;
              return (
                <div
                  key={idx}
                  className={`preview-slot ${c ? "filled" : "empty"}`}
                  style={
                    c
                      ? ({ "--char-color": c.color } as React.CSSProperties)
                      : undefined
                  }
                >
                  <kbd>{idx + 1}</kbd>
                  {c ? (
                    <>
                      <img src={c.portraitUrl} alt={c.name} />
                      <div className="preview-info">
                        <b>{c.name}</b>
                        <small>
                          {c.element} · {c.skillName}
                        </small>
                      </div>
                      {partyIds.length > 1 && (
                        <button
                          type="button"
                          className="preview-remove"
                          title="編成から外す"
                          onClick={() => togglePartyMember(c.id)}
                        >
                          ×
                        </button>
                      )}
                    </>
                  ) : (
                    <span className="preview-empty-label">右から選択</span>
                  )}
                </div>
              );
            })}
          </div>
        </div>

        <div className="title-actions">
          <button
            className="button button-primary"
            onClick={() => {
              audio.unlock();
              input.requestPointerLock();
              start();
            }}
          >
            <span>島へ降り立つ</span>
          </button>
          <button
            className="button button-ghost"
            onClick={() => setCodexOpen(true)}
          >
            世界を読む
          </button>
        </div>
        <div className="title-meta">
          <span>
            <kbd>WASD</kbd>移動
          </span>
          <span>
            <kbd>マウス</kbd>視点
          </span>
          <span>
            <kbd>左クリック</kbd>斬撃
          </span>
          <span>
            <kbd>Shift</kbd>回避/疾走
          </span>
          <span>
            <kbd>Space</kbd>上昇 ／ <kbd>Ctrl</kbd>降下
          </span>
          <span>
            <kbd>1-3</kbd>キャラ切替
          </span>
          <span>
            <kbd>Q</kbd>ロック切替
          </span>
          <span>
            <kbd>右クリック長押し</kbd>ガード
          </span>
          <span>
            <kbd>F</kbd>術 ／ <kbd>E</kbd>調べる
          </span>

          <span className="title-touch-hint">
            左スティック：移動 ／ 右側スワイプ：視点 ／
            右下：攻撃・術・回避・ガード・上昇・降下
          </span>
        </div>
      </div>

      <aside className="roster-panel">
        <div className="roster-head">
          <div>
            <div className="panel-kicker">RESONATOR SELECT</div>
            <h3>
              {pickMode === "single"
                ? "操作キャラクターを選択"
                : "最大3体まで編成（1〜3キーで切替）"}
            </h3>
          </div>
          <span className="roster-count">{PLAYABLE_CHARACTERS.length} 体</span>
        </div>
        <div className="roster-grid">
          {PLAYABLE_CHARACTERS.map((c) => {
            const slotIdx = partyIds.indexOf(c.id);
            const selected = slotIdx >= 0;
            return (
              <button
                key={c.id}
                type="button"
                className={`roster-card ${selected ? "selected" : ""}`}
                style={{ "--char-color": c.color } as React.CSSProperties}
                onClick={() => {
                  if (pickMode === "single") selectSingleChar(c.id);
                  else togglePartyMember(c.id);
                }}
              >
                <div className="roster-thumb">
                  <img src={c.portraitUrl} alt={c.name} loading="lazy" />
                  {selected && (
                    <span className="roster-badge">{slotIdx + 1}</span>
                  )}
                </div>
                <div className="roster-meta">
                  <span className="roster-el" style={{ color: c.color }}>
                    {c.element}
                  </span>
                  <b>{c.name}</b>
                  <small>{c.title}</small>
                </div>
              </button>
            );
          })}
        </div>
      </aside>
    </div>
  );
}

function Codex() {
  const open = useGameStore((s) => s.codexOpen);
  const setOpen = useGameStore((s) => s.setCodexOpen);
  const wrapper = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open || !wrapper.current || !content.current) return;
    const lenis = new Lenis({
      wrapper: wrapper.current,
      content: content.current,
      autoRaf: true,
      lerp: 0.09,
      smoothWheel: true,
    });
    return () => lenis.destroy();
  }, [open]);

  if (!open) return null;

  return (
    <div className="codex-backdrop" onClick={() => setOpen(false)}>
      <section
        className="codex-panel"
        onClick={(event) => event.stopPropagation()}
      >
        <header className="codex-header">
          <div>
            <div className="panel-kicker">FIELD NOTES / 01</div>
            <h2>星紗の大地</h2>
          </div>
          <button
            className="button button-close"
            onClick={() => setOpen(false)}
          >
            閉じる
          </button>
        </header>
        <div className="codex-scroll" ref={wrapper}>
          <div className="codex-content" ref={content}>
            <p className="codex-lead">
              海に浮かぶ島の中央に、かつて世界を照らした灯がある。
            </p>
            <h3>六つの遺跡</h3>
            <p>
              {sites.map((s) => s.name).join("、")}
              。それぞれの環の中心に共鳴結晶が眠り、残響の守り手が見張っている。
            </p>
            <h3>戦いの呼吸</h3>
            <p>
              歩兵は踏み込む前に地面へ赤い予兆を描く。Shiftで抜け、三段斬りで返し、ゲージが満ちたらFで術を解放する。右クリック長押しのガードは攻撃直前に合わせると敵を大きく怯ませる。
            </p>
            <h3>この島について</h3>
            <p>
              地形は起動のたびに Zig で書かれた WebAssembly
              カーネルが生成する。島形状の生成、尾根ノイズ、26万滴の水滴浸食までを約1秒で行う。
              キャラクター・木・岩・遺跡は Blender をヘッドレスで動かす Python
              スクリプトがモデリングし、ボーン・ウェイト・アニメーションまで自動で作る。
              描画は three.js（WebGL2）、物理は Rapier（Wasm）、デスクトップ版は
              Tauri v2 を使う。
            </p>
            <div className="codex-spacer" />
          </div>
        </div>
      </section>
    </div>
  );
}

const QUALITIES: { id: Quality; label: string; note: string }[] = [
  { id: "low", label: "低", note: "影なし・草5万" },
  { id: "medium", label: "中", note: "影2K・草12万" },
  { id: "high", label: "高", note: "影4K・草22万" },
  { id: "ultra", label: "最高", note: "草36万・描画距離拡大" },
];

function Pause() {
  const phase = useGameStore((s) => s.phase);
  const resume = useGameStore((s) => s.resume);
  const restart = useGameStore((s) => s.restart);
  const returnToTitle = useGameStore((s) => s.returnToTitle);
  const reducedMotion = useGameStore((s) => s.reducedMotion);
  const setReducedMotion = useGameStore((s) => s.setReducedMotion);
  const settings = useGameStore((s) => s.settings);
  const setSettings = useGameStore((s) => s.setSettings);

  if (phase !== "paused") return null;
  const dpr = window.devicePixelRatio * settings.renderScale;
  const w = Math.round(window.innerWidth * dpr);
  const h = Math.round(window.innerHeight * dpr);

  return (
    <div className="modal-backdrop">
      <div className="settings">
        <aside className="settings-side">
          <div className="panel-kicker">PAUSED</div>
          <h2>設定</h2>
          <button
            className="button button-primary"
            onClick={() => {
              input.requestPointerLock();
              resume();
            }}
          >
            再開
          </button>
          <button
            className="button button-ghost"
            onClick={() => {
              input.requestPointerLock();
              restart();
            }}
          >
            最初から
          </button>
          <button className="button button-ghost" onClick={returnToTitle}>
            キャラ編成へ
          </button>
        </aside>
        <section className="settings-main">
          <div className="setting">
            <div className="setting-label">画質プリセット</div>
            <div className="seg">
              {QUALITIES.map((q) => (
                <button
                  key={q.id}
                  className={settings.quality === q.id ? "on" : ""}
                  onClick={() => setSettings({ quality: q.id })}
                >
                  <b>{q.label}</b>
                  <small>{q.note}</small>
                </button>
              ))}
            </div>
          </div>
          <div className="setting">
            <div className="setting-label">
              解像度スケール <b>{Math.round(settings.renderScale * 100)}%</b>
              <small>
                内部解像度 {w}×{h}
                {w >= 7000 ? "（8K相当）" : w >= 3500 ? "（4K相当）" : ""}
              </small>
              <button
                type="button"
                className="button button-ghost"
                onClick={() =>
                  setSettings({
                    quality: "ultra",
                    renderScale: Math.min(
                      2,
                      Math.max(
                        0.5,
                        3840 / (window.innerWidth * window.devicePixelRatio),
                      ),
                    ),
                  })
                }
              >
                4K解像度を目標にする
              </button>
            </div>
            <input
              type="range"
              min={0.5}
              max={2}
              step={0.05}
              value={settings.renderScale}
              onChange={(e) =>
                setSettings({ renderScale: Number(e.target.value) })
              }
            />
          </div>
          <label className="toggle-row">
            <input
              type="checkbox"
              checked={settings.showFps}
              onChange={(e) => setSettings({ showFps: e.target.checked })}
            />
            FPSを表示
          </label>
          <label className="toggle-row">
            <input
              type="checkbox"
              checked={reducedMotion}
              onChange={(e) => setReducedMotion(e.target.checked)}
            />
            画面の揺れを減らす
          </label>
          <p className="modal-hint">
            負荷が上がるとフレームレートを保つため内部解像度を自動で下げる（下限50%）。
          </p>
        </section>
      </div>
    </div>
  );
}

function Notice() {
  const notice = useGameStore((state) => state.notice);
  const noticeId = useGameStore((state) => state.noticeId);
  const [visible, setVisible] = useState(true);

  useEffect(() => {
    setVisible(true);
    const timeout = window.setTimeout(() => setVisible(false), 3200);
    return () => window.clearTimeout(timeout);
  }, [noticeId, setVisible]);

  return (
    <div className={`notice ${visible && notice ? "notice-visible" : ""}`}>
      {notice}
    </div>
  );
}

function Complete() {
  const phase = useGameStore((state) => state.phase);
  const health = useGameStore((state) => state.health);
  const restart = useGameStore((state) => state.restart);
  const returnToTitle = useGameStore((state) => state.returnToTitle);
  const enemies = useGameStore((state) => state.enemiesDefeated);
  const crystals = useGameStore((state) => state.crystals);

  if (phase !== "complete") return null;
  const victory = health > 0;

  return (
    <div className="modal-backdrop modal-complete">
      <div className="modal-card">
        <div className="panel-kicker">
          {victory ? "ENGINE DOWNED" : "FALLEN FROM THE SKY"}
        </div>
        <h2>{victory ? "星律の空を取り戻した。" : "空から墜ちた。"}</h2>
        <p>
          {victory
            ? "止まった機関の環が、夕空にほどけていった。"
            : "それでも、共鳴はもう一度取り戻せる。"}
        </p>
        <div className="result-row">
          <span>払った残留体</span>
          <strong>{enemies}</strong>
        </div>
        <div className="result-row">
          <span>集めた結晶</span>
          <strong>{crystals}</strong>
        </div>
        <div className="title-actions">
          <button className="button button-primary" onClick={restart}>
            もう一度降りる
          </button>
          <button className="button button-ghost" onClick={returnToTitle}>
            編成を変える
          </button>
        </div>
      </div>
    </div>
  );
}

type TouchAction = "attack" | "skill" | "dash" | "jump" | "lock" | "interact";

function TouchButton({
  label,
  caption,
  action,
  holdCode,
  repeatMs,
}: {
  label: string;
  caption: string;
  action?: TouchAction;
  holdCode?: string;
  repeatMs?: number;
}) {
  const repeat = useRef<number | null>(null);

  const stop = () => {
    if (holdCode) input.setHold(holdCode, false);
    if (repeat.current !== null) window.clearInterval(repeat.current);
    repeat.current = null;
  };

  useEffect(() => stop, [holdCode]);

  return (
    <button
      type="button"
      className={`touch-button touch-${action}`}
      aria-label={label}
      onPointerDown={(event) => {
        event.preventDefault();
        event.currentTarget.setPointerCapture(event.pointerId);
        if (holdCode) input.setHold(holdCode, true);
        if (action) input.press(action);
        if (repeatMs && action)
          repeat.current = window.setInterval(
            () => input.press(action),
            repeatMs,
          );
      }}
      onPointerUp={stop}
      onPointerCancel={stop}
      onLostPointerCapture={stop}
    >
      <b>{label}</b>
      <small>{caption}</small>
    </button>
  );
}

function TouchControls() {
  const phase = useGameStore((state) => state.phase);
  const stick = useRef<HTMLDivElement>(null);
  const stickPointer = useRef<number | null>(null);
  const lookPointer = useRef<{ id: number; x: number; y: number } | null>(null);
  const [stickOffset, setStickOffset] = useState({ x: 0, y: 0 });

  useEffect(() => () => input.setTouchMove(0, 0), []);
  if (phase !== "playing") return null;

  const updateStick = (event: React.PointerEvent<HTMLDivElement>) => {
    if (stickPointer.current !== event.pointerId || !stick.current) return;
    const rect = stick.current.getBoundingClientRect();
    const radius = rect.width * 0.34;
    const dx = event.clientX - (rect.left + rect.width / 2);
    const dy = event.clientY - (rect.top + rect.height / 2);
    const length = Math.hypot(dx, dy);
    const scale = length > radius ? radius / length : 1;
    const x = dx * scale;
    const y = dy * scale;
    setStickOffset({ x, y });
    const deadzone = 0.12;
    const axisX = x / radius;
    const axisZ = -y / radius;
    input.setTouchMove(
      Math.abs(axisX) < deadzone ? 0 : axisX,
      Math.abs(axisZ) < deadzone ? 0 : axisZ,
    );
  };

  return (
    <div className="touch-controls" aria-label="タッチ操作">
      <div
        className="touch-look-zone"
        aria-label="右側をスワイプして視点を操作"
        onPointerDown={(event) => {
          event.preventDefault();
          event.currentTarget.setPointerCapture(event.pointerId);
          lookPointer.current = {
            id: event.pointerId,
            x: event.clientX,
            y: event.clientY,
          };
        }}
        onPointerMove={(event) => {
          const last = lookPointer.current;
          if (!last || last.id !== event.pointerId) return;
          input.addLookDelta(event.clientX - last.x, event.clientY - last.y);
          lookPointer.current = {
            id: last.id,
            x: event.clientX,
            y: event.clientY,
          };
        }}
        onPointerUp={() => {
          lookPointer.current = null;
        }}
        onPointerCancel={() => {
          lookPointer.current = null;
        }}
      />
      <div
        className="touch-stick"
        ref={stick}
        aria-label="移動スティック"
        onPointerDown={(event) => {
          event.preventDefault();
          stickPointer.current = event.pointerId;
          event.currentTarget.setPointerCapture(event.pointerId);
          updateStick(event);
        }}
        onPointerMove={updateStick}
        onPointerUp={() => {
          stickPointer.current = null;
          setStickOffset({ x: 0, y: 0 });
          input.setTouchMove(0, 0);
        }}
        onPointerCancel={() => {
          stickPointer.current = null;
          setStickOffset({ x: 0, y: 0 });
          input.setTouchMove(0, 0);
        }}
      >
        <i
          style={{
            transform: `translate(calc(-50% + ${stickOffset.x}px), calc(-50% + ${stickOffset.y}px))`,
          }}
        />
      </div>
      <div className="touch-actions">
        <TouchButton
          label="斬"
          caption="ATTACK"
          action="attack"
          repeatMs={380}
        />
        <TouchButton label="術" caption="SKILL" action="skill" />
        <TouchButton
          label="避"
          caption="DASH"
          action="dash"
          holdCode="ShiftLeft"
        />
        <TouchButton label="盾" caption="GUARD" holdCode="MouseRight" />
        <TouchButton label="上昇" caption="FLY UP" holdCode="Space" />
        <TouchButton label="降" caption="FLY DOWN" holdCode="ControlLeft" />
        <TouchButton label="Q" caption="LOCK" action="lock" />
        <TouchButton label="E" caption="調べる" action="interact" />
      </div>
      <div className="touch-hint">右側をスワイプ：視点</div>
    </div>
  );
}

export function HUD() {
  const phase = useGameStore((state) => state.phase);
  const setReducedMotion = useGameStore((state) => state.setReducedMotion);

  useEffect(() => {
    const media = window.matchMedia("(prefers-reduced-motion: reduce)");
    const apply = () => setReducedMotion(media.matches);
    apply();
    media.addEventListener("change", apply);
    return () => media.removeEventListener("change", apply);
  }, [setReducedMotion]);

  return (
    <div className={`overlay ${phase === "playing" ? "overlay-playing" : ""}`}>
      <InputController />
      <Title />
      <Hud />
      <Reticle />
      <TouchControls />
      <Notice />
      <Codex />
      <Pause />
      <Complete />
    </div>
  );
}
