// Logical actions mapped to the physical KeyboardEvent.codes that trigger
// them; rebinding a control means editing this table.
export const ACTIONS = {
  moveForward: ['KeyW'],
  moveBackward: ['KeyS'],
  moveLeft: ['KeyA'],
  moveRight: ['KeyD'],
  jump: ['Space'],
  rotateBlockLeft: ['KeyQ'],
  rotateBlockRight: ['KeyE'],
  // Cycle the stretch state: no stretch -> x -> y -> z -> no stretch.
  cycleStretchAxis: ['KeyX'],
  // Block movement, relative to the player's facing.
  moveBlockForward: ['ArrowUp'],
  moveBlockBackward: ['ArrowDown'],
  moveBlockLeft: ['ArrowLeft'],
  moveBlockRight: ['ArrowRight'],
  raiseBlock: ['KeyR'],
  lowerBlock: ['KeyC'],
  // Toggle the debug panel's visibility.
  toggleDebugPanel: ['F3'],
  // Toggle between first and third person view.
  toggleViewMode: ['F5'],
  // Toggle the level menu (Esc pauses into the menu and back).
  toggleLevelMenu: ['Escape'],
} as const

export type ActionName = keyof typeof ACTIONS

/** Check whether a KeyboardEvent.code belongs to an action. */
export function isActionKey(code: string, action: ActionName): boolean {
  return (ACTIONS[action] as readonly string[]).includes(code)
}

/**
 * MouseEvent.button values: which single button an event is about, matching
 * the numbers stored by the mousedown and mouseup handlers.
 */
export const MouseButton = {
  left: 0,
  middle: 1,
  right: 2,
  back: 3,
  forward: 4,
} as const

/**
 * Logical mouse actions mapped to the physical MouseEvent.button values that
 * trigger them, parallel to ACTIONS; rebinding a control means editing this
 * table. (The wheel carries no binding to rebind, so the stretch stays wired
 * straight to the `input:wheel` event.)
 */
export const MOUSE_ACTIONS = {
  // Hold and drag: turn the view.
  lookAround: [MouseButton.right],
  // Click: grab or release a block.
  grabBlock: [MouseButton.left],
} as const

export type MouseActionName = keyof typeof MOUSE_ACTIONS

/** Check whether a MouseEvent.button value belongs to a mouse action. */
export function isMouseActionButton(button: number, action: MouseActionName): boolean {
  return (MOUSE_ACTIONS[action] as readonly number[]).includes(button)
}

/**
 * The events core itself emits: raw keyboard and mouse forwarding, under the
 * DOM names. They carry physical codes and button numbers only — no action
 * name crosses the bus.
 */
export interface InputEvents {
  'input:keyDown': { code: string }
  'input:keyUp': { code: string }
  'input:keyRepeat': { code: string }
  'input:mouseDown': { button: number }
  'input:mouseUp': { button: number }
  'input:mouseMove': { deltaX: number; deltaY: number }
  'input:wheel': { deltaY: number }
}

/**
 * The slice of the event bus the input manager emits through, injected at
 * `init` — core holds no bus import. The full-catalog `eventBus`
 * (src/events.ts) satisfies this structurally.
 */
export interface InputEventSink {
  emit<K extends keyof InputEvents>(event: K, payload: InputEvents[K]): void
}

export class InputManager {
  private readonly pressedKeys = new Set<string>()
  private readonly pressedMouseButtons = new Set<number>()
  private canvas: HTMLElement | null = null
  private sink: InputEventSink | null = null
  private isInitialized = false
  private lastMouseX = 0
  private lastMouseY = 0
  private hasMousePosition = false
  // While disabled every event is swallowed except the menu-toggle action, so
  // an open menu neither moves the character nor picks through itself.
  private inputEnabled = true

  private readonly handleKeyDown = (event: KeyboardEvent): void => {
    // Disabled input lets only the menu toggle through; every other key keeps
    // its native behavior, so Enter / Space still activate the focused menu
    // button for keyboard menu navigation.
    if (!this.inputEnabled && !isActionKey(event.code, 'toggleLevelMenu')) {
      return
    }

    // Claim plain keys before the browser acts on them: Space and the arrows
    // would otherwise scroll the page or activate focused UI. Modifier combos
    // stay native so refresh, devtools, and tab shortcuts keep working.
    if (!this.isBrowserShortcut(event)) {
      event.preventDefault()
    }

    if (event.repeat) {
      this.sink?.emit('input:keyRepeat', { code: event.code })
      return
    }

    this.pressedKeys.add(event.code)
    this.sink?.emit('input:keyDown', { code: event.code })
  }

  private readonly handleKeyUp = (event: KeyboardEvent): void => {
    // Balance the keydown gate: untracked keys (never pressed, or pressed
    // while disabled) were already ignored by the pressed-set check below.
    if (!this.inputEnabled && !isActionKey(event.code, 'toggleLevelMenu')) {
      return
    }

    // Space activates a focused button on keyup, so the default needs blocking
    // here as well.
    if (!this.isBrowserShortcut(event)) {
      event.preventDefault()
    }

    if (!this.pressedKeys.delete(event.code)) {
      return
    }

    this.sink?.emit('input:keyUp', { code: event.code })
  }

  private readonly handleBlur = (_event: FocusEvent): void => {
    this.releaseAll()
  }

  private readonly handleMouseDown = (event: MouseEvent): void => {
    // Clicks landing on a HUD or menu element are DOM clicks on that element;
    // swallowing them here keeps them from reaching scene picking on the bus.
    // Synthetic events dispatched straight on `window` carry no element
    // target and pass, as every real pointer event targets the canvas or an
    // overlay element on top of it.
    const target = event.target
    if (!this.inputEnabled || (target instanceof Element && target !== this.canvas)) {
      return
    }

    if (this.pressedMouseButtons.has(event.button)) {
      return
    }

    this.pressedMouseButtons.add(event.button)
    this.updateMousePosition(event)
    this.sink?.emit('input:mouseDown', { button: event.button })
  }

  private readonly handleMouseUp = (event: MouseEvent): void => {
    if (!this.pressedMouseButtons.delete(event.button)) {
      return
    }

    this.updateMousePosition(event)
    this.sink?.emit('input:mouseUp', { button: event.button })
  }

  private readonly handleMouseMove = (event: MouseEvent): void => {
    if (!this.inputEnabled) {
      return
    }

    const deltaX = this.hasMousePosition ? event.clientX - this.lastMouseX : 0
    const deltaY = this.hasMousePosition ? event.clientY - this.lastMouseY : 0
    this.updateMousePosition(event)

    this.sink?.emit('input:mouseMove', { deltaX, deltaY })
  }

  private readonly handleWheel = (event: WheelEvent): void => {
    // Wheel notches queue a stretch for the next fixed step; dropping them
    // while disabled keeps a paused game from banking up a burst of stretches.
    if (!this.inputEnabled) {
      return
    }

    this.sink?.emit('input:wheel', { deltaY: event.deltaY })
  }

  private readonly handleContextMenu = (event: MouseEvent): void => {
    event.preventDefault()
  }

  /**
   * Check whether the key combo belongs to the browser instead of the game.
   * Ctrl, Cmd, and Alt shortcuts (refresh, tabs, devtools) keep their defaults.
   */
  private isBrowserShortcut(event: KeyboardEvent): boolean {
    return event.ctrlKey || event.metaKey || event.altKey
  }

  /**
   * Announce every held key and mouse button as released, then clear the
   * held-state; shared by the window blur handler and disabling input.
   */
  private releaseAll(): void {
    for (const code of this.pressedKeys) {
      this.sink?.emit('input:keyUp', { code })
    }

    this.pressedKeys.clear()

    for (const button of this.pressedMouseButtons) {
      this.sink?.emit('input:mouseUp', { button })
    }

    this.pressedMouseButtons.clear()
    this.hasMousePosition = false
  }

  private updateMousePosition(event: MouseEvent): void {
    this.lastMouseX = event.clientX
    this.lastMouseY = event.clientY
    this.hasMousePosition = true
  }

  /**
   * Attach keyboard and mouse listeners, and block the context menu on the canvas.
   * @param canvas The renderer canvas whose context menu is suppressed.
   * @param sink The event bus slice the input events are emitted through.
   */
  init(canvas: HTMLElement, sink: InputEventSink): void {
    if (this.isInitialized) {
      return
    }

    this.canvas = canvas
    this.sink = sink
    window.addEventListener('keydown', this.handleKeyDown)
    window.addEventListener('keyup', this.handleKeyUp)
    window.addEventListener('blur', this.handleBlur)
    window.addEventListener('mousedown', this.handleMouseDown)
    window.addEventListener('mouseup', this.handleMouseUp)
    window.addEventListener('mousemove', this.handleMouseMove)
    window.addEventListener('wheel', this.handleWheel)
    canvas.addEventListener('contextmenu', this.handleContextMenu)
    this.isInitialized = true
  }

  /**
   * Check whether a physical keyboard key is currently pressed.
   * @param code The key's KeyboardEvent.code value.
   */
  isPressed(code: string): boolean {
    return this.pressedKeys.has(code)
  }

  /** Whether game input currently reaches the bus. */
  get enabled(): boolean {
    return this.inputEnabled
  }

  /**
   * Enable or disable game input. Disabling releases everything held (like a
   * window blur) and swallows all events except the `toggleLevelMenu` action,
   * whose keydown and keyup stay tracked so the menu can be opened and closed
   * with Esc regardless.
   */
  setEnabled(enabled: boolean): void {
    if (this.inputEnabled === enabled) {
      return
    }

    this.inputEnabled = enabled
    if (!enabled) {
      this.releaseAll()
    }
  }

  /**
   * Check whether any key bound to a logical action is currently pressed.
   * @param action An entry of the ACTIONS table.
   */
  isActionPressed(action: ActionName): boolean {
    return ACTIONS[action].some((code) => this.pressedKeys.has(code))
  }

  /**
   * Check whether any button bound to a logical mouse action is currently held.
   * @param action An entry of the MOUSE_ACTIONS table.
   */
  isMouseActionDown(action: MouseActionName): boolean {
    return MOUSE_ACTIONS[action].some((button) => this.pressedMouseButtons.has(button))
  }

  /**
   * Check whether a mouse button is currently held.
   * @param button A value from the MouseButton table.
   */
  isButtonDown(button: number): boolean {
    return this.pressedMouseButtons.has(button)
  }

  /** Latest pointer position in client pixels; meaningful only once `hasPointer` is true. */
  get pointerX(): number {
    return this.lastMouseX
  }

  /** Latest pointer position in client pixels; meaningful only once `hasPointer` is true. */
  get pointerY(): number {
    return this.lastMouseY
  }

  /** Whether a pointer position has been observed since the last blur. */
  get hasPointer(): boolean {
    return this.hasMousePosition
  }

  /**
   * Remove input listeners and clear all pressed-key and mouse-button state.
   */
  dispose(): void {
    if (this.isInitialized) {
      window.removeEventListener('keydown', this.handleKeyDown)
      window.removeEventListener('keyup', this.handleKeyUp)
      window.removeEventListener('blur', this.handleBlur)
      window.removeEventListener('mousedown', this.handleMouseDown)
      window.removeEventListener('mouseup', this.handleMouseUp)
      window.removeEventListener('mousemove', this.handleMouseMove)
      window.removeEventListener('wheel', this.handleWheel)
      this.canvas?.removeEventListener('contextmenu', this.handleContextMenu)
      this.canvas = null
      this.isInitialized = false
    }

    this.sink = null
    this.pressedKeys.clear()
    this.pressedMouseButtons.clear()
    this.hasMousePosition = false
  }
}

export const input = new InputManager()
