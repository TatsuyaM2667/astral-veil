type PressName = 'attack' | 'skill' | 'dash' | 'jump' | 'lock' | 'interact' | 'codex' | 'pause'

class InputManager {
  keys = new Set<string>()
  mouseDX = 0
  mouseDY = 0
  pointerLocked = false
  private pressed: Record<PressName, boolean> = {
    attack: false,
    skill: false,
    dash: false,
    jump: false,
    lock: false,
    interact: false,
    codex: false,
    pause: false,
  }
  private initialized = false

  init() {
    if (this.initialized) return
    this.initialized = true

    window.addEventListener('keydown', (event) => {
      this.keys.add(event.code)
      if (event.repeat) return
      if (event.code === 'Space') this.pressed.jump = true
      if (event.code === 'ShiftLeft' || event.code === 'ShiftRight') this.pressed.dash = true
      if (event.code === 'KeyQ' || event.code === 'KeyF') this.pressed.lock = true
      if (event.code === 'KeyE') this.pressed.interact = true
      if (event.code === 'KeyC') this.pressed.codex = true
      if (event.code === 'Escape') this.pressed.pause = true
      if (event.code === 'Space' || event.code.startsWith('Arrow')) event.preventDefault()
    })

    window.addEventListener('keyup', (event) => this.keys.delete(event.code))
    window.addEventListener('blur', () => this.keys.clear())

    window.addEventListener('mousedown', (event) => {
      const onCanvas = event.target instanceof HTMLCanvasElement
      if (onCanvas && event.button === 0) this.pressed.attack = true
      if (onCanvas && event.button === 2) this.pressed.skill = true
      if (event.button === 1) this.pressed.lock = true
    })

    window.addEventListener('contextmenu', (event) => event.preventDefault())

    window.addEventListener('mousemove', (event) => {
      if (!this.pointerLocked && event.buttons !== 1) return
      this.mouseDX += event.movementX
      this.mouseDY += event.movementY
    })

    document.addEventListener('pointerlockchange', () => {
      this.pointerLocked = document.pointerLockElement instanceof HTMLCanvasElement
    })
  }

  requestPointerLock() {
    const canvas = document.querySelector('canvas')
    if (canvas && !this.pointerLocked) void canvas.requestPointerLock()
  }

  releasePointerLock() {
    if (document.pointerLockElement) document.exitPointerLock()
  }

  consume(name: PressName) {
    const value = this.pressed[name]
    this.pressed[name] = false
    return value
  }

  consumeMouse() {
    const dx = this.mouseDX
    const dy = this.mouseDY
    this.mouseDX = 0
    this.mouseDY = 0
    return { dx, dy }
  }

  isDown(code: string) {
    return this.keys.has(code)
  }
}

export const input = new InputManager()
