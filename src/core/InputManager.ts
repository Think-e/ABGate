import { eventBus } from './EventSystem'

export class InputManager {
  private readonly pressedKeys = new Set<string>()
  private isInitialized = false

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
  }

  /**
   * Attach keyboard and window blur listeners.
   */
  init(): void {
    if (this.isInitialized) {
      return
    }

    window.addEventListener('keydown', this.handleKeyDown)
    window.addEventListener('keyup', this.handleKeyUp)
    window.addEventListener('blur', this.handleBlur)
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
   * Remove keyboard listeners and clear all pressed-key state.
   */
  dispose(): void {
    if (this.isInitialized) {
      window.removeEventListener('keydown', this.handleKeyDown)
      window.removeEventListener('keyup', this.handleKeyUp)
      window.removeEventListener('blur', this.handleBlur)
      this.isInitialized = false
    }

    this.pressedKeys.clear()
  }
}

export const input = new InputManager()
