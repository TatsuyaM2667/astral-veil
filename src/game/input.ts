type PressName =
  | "attack"
  | "skill"
  | "dash"
  | "jump"
  | "lock"
  | "interact"
  | "codex"
  | "pause"
  | "slot1"
  | "slot2"
  | "slot3";

class InputManager {
  keys = new Set<string>();
  mouseDX = 0;
  mouseDY = 0;
  pointerLocked = false;
  private touchX = 0;
  private touchZ = 0;
  private pressed: Record<PressName, boolean> = {
    attack: false,
    skill: false,
    dash: false,
    jump: false,
    lock: false,
    interact: false,
    codex: false,
    pause: false,
    slot1: false,
    slot2: false,
    slot3: false,
  };
  private initialized = false;

  init() {
    if (this.initialized) return;
    this.initialized = true;

    window.addEventListener("keydown", (event) => {
      const target = event.target;
      const editing =
        target instanceof HTMLElement &&
        (target.isContentEditable ||
          /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName));
      if (editing) return;

      this.keys.add(event.code);
      if (
        event.code === "Space" ||
        event.code.startsWith("Arrow") ||
        ["KeyW", "KeyA", "KeyS", "KeyD"].includes(event.code)
      ) {
        event.preventDefault();
      }
      if (event.repeat) return;
      if (event.code === "Space") this.pressed.jump = true;
      if (event.code === "ShiftLeft" || event.code === "ShiftRight")
        this.pressed.dash = true;
      if (event.code === "KeyQ") this.pressed.lock = true;
      if (event.code === "KeyF") this.pressed.skill = true;
      if (event.code === "KeyE") this.pressed.interact = true;
      if (event.code === "KeyC") this.pressed.codex = true;
      if (event.code === "Escape") this.pressed.pause = true;
      if (event.code === "Digit1") this.pressed.slot1 = true;
      if (event.code === "Digit2") this.pressed.slot2 = true;
      if (event.code === "Digit3") this.pressed.slot3 = true;
    });

    window.addEventListener("keyup", (event) => this.keys.delete(event.code));
    window.addEventListener("blur", () => this.keys.clear());

    window.addEventListener("mousedown", (event) => {
      const onCanvas = event.target instanceof HTMLCanvasElement;
      if (onCanvas && event.button === 0) {
        this.pressed.attack = true;
        this.keys.add("MouseLeft");
      }
      if (event.button === 2) this.keys.add("MouseRight");
      if (event.button === 1) this.pressed.lock = true;
    });
    window.addEventListener("mouseup", (event) => {
      if (event.button === 2) this.keys.delete("MouseRight");
      if (event.button === 0) this.keys.delete("MouseLeft");
    });

    window.addEventListener("contextmenu", (event) => event.preventDefault());

    window.addEventListener("mousemove", (event) => {
      if (!this.pointerLocked && event.buttons !== 1) return;
      this.mouseDX += event.movementX;
      this.mouseDY += event.movementY;
    });

    document.addEventListener("pointerlockchange", () => {
      this.pointerLocked =
        document.pointerLockElement instanceof HTMLCanvasElement;
    });
  }

  requestPointerLock() {
    if (window.matchMedia("(pointer: coarse)").matches) return;
    const canvas = document.querySelector("canvas");
    if (canvas && !this.pointerLocked) void canvas.requestPointerLock();
  }

  press(name: PressName) {
    this.pressed[name] = true;
  }

  setHold(code: string, down: boolean) {
    if (down) this.keys.add(code);
    else this.keys.delete(code);
  }

  setTouchMove(x: number, z: number) {
    this.touchX = Math.max(-1, Math.min(1, x));
    this.touchZ = Math.max(-1, Math.min(1, z));
  }

  movementAxis() {
    const x =
      (this.isDown("KeyD") || this.isDown("ArrowRight") ? 1 : 0) -
      (this.isDown("KeyA") || this.isDown("ArrowLeft") ? 1 : 0) +
      this.touchX;
    const z =
      (this.isDown("KeyW") || this.isDown("ArrowUp") ? 1 : 0) -
      (this.isDown("KeyS") || this.isDown("ArrowDown") ? 1 : 0) +
      this.touchZ;
    const length = Math.hypot(x, z);
    return length > 1 ? { x: x / length, z: z / length } : { x, z };
  }

  addLookDelta(dx: number, dy: number) {
    this.mouseDX += dx;
    this.mouseDY += dy;
  }

  releasePointerLock() {
    if (document.pointerLockElement) document.exitPointerLock();
  }

  consume(name: PressName) {
    const value = this.pressed[name];
    this.pressed[name] = false;
    return value;
  }

  consumeMouse() {
    const dx = this.mouseDX;
    const dy = this.mouseDY;
    this.mouseDX = 0;
    this.mouseDY = 0;
    return { dx, dy };
  }

  isDown(code: string) {
    return this.keys.has(code);
  }
}

export const input = new InputManager();
