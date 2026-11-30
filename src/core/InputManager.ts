import { eventBus } from './EventSystem'

export class InputManager {
  private readonly pressedKeys = new Set<string>()
  private readonly pressedMouseButtons = new Set<number>()
  private isInitialized = false
  private lastMouseX = 0
  private lastMouseY = 0
  private hasMousePosition = false

  private readonly handleKeyDown = (event: KeyboardEvent): void => {
    if (event.repeat) {
      eventBus.emit('input:keyRepeat', { code: event.code })
      return
    }

    this.pressedKeys.add(event.code)
    eventBus.emit('input:keyDown', { code: event.code })
  }

  private readonly handleKeyUp = (event: KeyboardEvent): void => {
    if (!this.pressedKeys.delete(event.code)) {
      return
    }

    eventBus.emit('input:keyUp', { code: event.code })
  }

  private readonly handleBlur = (_event: FocusEvent): void => {
    for (const code of this.pressedKeys) {
      eventBus.emit('input:keyUp', { code })
    }

    this.pressedKeys.clear()

    for (const button of this.pressedMouseButtons) {
      eventBus.emit('input:mouseUp', { button })
    }

    this.pressedMouseButtons.clear()
    this.hasMousePosition = false
  }

  private readonly handleMouseDown = (event: MouseEvent): void => {
    if (this.pressedMouseButtons.has(event.button)) return

    this.pressedMouseButtons.add(event.button)
    this.updateMousePosition(event)
    eventBus.emit('input:mouseDown', { button: event.button })
  }

  private readonly handleMouseUp = (event: MouseEvent): void => {
    if (!this.pressedMouseButtons.delete(event.button)) return

    this.updateMousePosition(event)
    eventBus.emit('input:mouseUp', { button: event.button })
  }

  private readonly handleMouseMove = (event: MouseEvent): void => {
    const deltaX = this.hasMousePosition ? event.clientX - this.lastMouseX : 0
    const deltaY = this.hasMousePosition ? event.clientY - this.lastMouseY : 0
    this.updateMousePosition(event)

    let buttons = 0
    for (const button of this.pressedMouseButtons) {
      buttons |= 1 << button
    }

    eventBus.emit('input:mouseMove', { deltaX, deltaY, buttons })
  }

  private readonly handleContextMenu = (event: MouseEvent): void => {
    event.preventDefault()
  }

  private updateMousePosition(event: MouseEvent): void {
    this.lastMouseX = event.clientX
    this.lastMouseY = event.clientY
    this.hasMousePosition = true
  }

  /**
   * Attach keyboard, mouse, and window blur listeners.
   */
  init(): void {
    if (this.isInitialized) {
      return
    }

    window.addEventListener('keydown', this.handleKeyDown)
    window.addEventListener('keyup', this.handleKeyUp)
    window.addEventListener('blur', this.handleBlur)
    window.addEventListener('mousedown', this.handleMouseDown)
    window.addEventListener('mouseup', this.handleMouseUp)
    window.addEventListener('mousemove', this.handleMouseMove)
    window.addEventListener('contextmenu', this.handleContextMenu)
    this.isInitialized = true
  }

  /**
   * Check whether a physical keyboard key is currently pressed.
   * @param code The key's KeyboardEvent.code value.
   */
  isPressed(code: string): boolean {
    return this.pressedKeys.has(code)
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
      window.removeEventListener('contextmenu', this.handleContextMenu)
      this.isInitialized = false
    }

    this.pressedKeys.clear()
    this.pressedMouseButtons.clear()
    this.hasMousePosition = false
  }
}

export const input = new InputManager()
