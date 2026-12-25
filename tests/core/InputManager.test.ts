// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { InputManager, isActionKey, MouseButton } from '../../src/core/InputManager'
import { eventBus, type GameEvents } from '../../src/events'
import { key, mouse } from '../helpers/inputEvents'

let manager: InputManager
let canvas: HTMLCanvasElement
// Undo the current test's subscriptions; the bus is a module singleton.
const unsubscribeAll: (() => void)[] = []

function on<K extends keyof GameEvents>(event: K, handler: (payload: GameEvents[K]) => void) {
  unsubscribeAll.push(eventBus.on(event, handler))
}

beforeEach(() => {
  manager = new InputManager()
  canvas = document.createElement('canvas')
  manager.init(canvas, eventBus)
})

afterEach(() => {
  for (const unsubscribe of unsubscribeAll.splice(0)) {
    unsubscribe()
  }
  manager.dispose()
})

describe('InputManager', () => {
  it('tracks key presses and announces them on the event bus', () => {
    const keyDown = vi.fn()
    const keyUp = vi.fn()
    on('input:keyDown', keyDown)
    on('input:keyUp', keyUp)

    key('keydown', 'KeyW')
    expect(manager.isPressed('KeyW')).toBe(true)
    key('keyup', 'KeyW')
    expect(manager.isPressed('KeyW')).toBe(false)

    expect(keyDown).toHaveBeenCalledExactlyOnceWith({ code: 'KeyW' })
    expect(keyUp).toHaveBeenCalledExactlyOnceWith({ code: 'KeyW' })
  })

  it('ignores a keyup for a key that was never pressed', () => {
    const keyUp = vi.fn()
    on('input:keyUp', keyUp)

    key('keyup', 'KeyW')

    expect(keyUp).not.toHaveBeenCalled()
  })

  it("reports a held key's repeats as keyRepeat, not as new presses", () => {
    const keyDown = vi.fn()
    const keyRepeat = vi.fn()
    on('input:keyDown', keyDown)
    on('input:keyRepeat', keyRepeat)

    key('keydown', 'KeyW')
    key('keydown', 'KeyW', { repeat: true })

    expect(keyDown).toHaveBeenCalledTimes(1)
    expect(keyRepeat).toHaveBeenCalledExactlyOnceWith({ code: 'KeyW' })
  })

  it('claims plain keys but leaves browser shortcuts alone', () => {
    expect(key('keydown', 'Space').defaultPrevented).toBe(true)
    expect(key('keyup', 'Space').defaultPrevented).toBe(true)
    expect(key('keydown', 'KeyR', { ctrlKey: true }).defaultPrevented).toBe(false)
    expect(key('keydown', 'KeyW', { altKey: true }).defaultPrevented).toBe(false)
  })

  it('treats every key bound to an action as that action', () => {
    expect(isActionKey('KeyW', 'moveForward')).toBe(true)
    expect(isActionKey('ArrowUp', 'moveForward')).toBe(false) // arrows move blocks
    expect(isActionKey('ArrowUp', 'moveBlockForward')).toBe(true)
    expect(isActionKey('KeyS', 'moveForward')).toBe(false)

    key('keydown', 'KeyW')
    expect(manager.isActionPressed('moveForward')).toBe(true)
    key('keyup', 'KeyW')
    expect(manager.isActionPressed('moveForward')).toBe(false)
    key('keydown', 'ArrowUp')
    expect(manager.isActionPressed('moveBlockForward')).toBe(true)
    expect(manager.isActionPressed('moveForward')).toBe(false)
  })

  it('tracks mouse buttons and movement deltas', () => {
    const mouseDown = vi.fn()
    const mouseMove = vi.fn()
    on('input:mouseDown', mouseDown)
    on('input:mouseMove', mouseMove)

    // The first move only establishes a position to measure from.
    mouse('mousemove', { clientX: 100, clientY: 100 })
    expect(mouseMove).toHaveBeenLastCalledWith({ deltaX: 0, deltaY: 0 })
    mouse('mousemove', { clientX: 110, clientY: 90 })
    expect(mouseMove).toHaveBeenLastCalledWith({ deltaX: 10, deltaY: -10 })

    mouse('mousedown', { button: MouseButton.right })
    mouse('mousedown', { button: MouseButton.right })
    expect(manager.isButtonDown(MouseButton.right)).toBe(true)
    expect(mouseDown).toHaveBeenCalledExactlyOnceWith({ button: MouseButton.right })

    mouse('mouseup', { button: MouseButton.right })
    expect(manager.isButtonDown(MouseButton.right)).toBe(false)
  })

  it('exposes the latest pointer position once a move was seen', () => {
    expect(manager.hasPointer).toBe(false)

    mouse('mousemove', { clientX: 42, clientY: 24 })
    expect(manager.hasPointer).toBe(true)
    expect(manager.pointerX).toBe(42)
    expect(manager.pointerY).toBe(24)

    window.dispatchEvent(new Event('blur'))
    expect(manager.hasPointer).toBe(false)
  })

  it('forwards wheel events on the bus', () => {
    const wheel = vi.fn()
    on('input:wheel', wheel)

    window.dispatchEvent(new WheelEvent('wheel', { deltaY: -120 }))

    expect(wheel).toHaveBeenCalledExactlyOnceWith({ deltaY: -120 })
  })

  it('releases everything when the window loses focus', () => {
    const keyUp = vi.fn()
    const mouseUp = vi.fn()
    on('input:keyUp', keyUp)
    on('input:mouseUp', mouseUp)
    key('keydown', 'KeyW')
    mouse('mousedown', { button: MouseButton.left })

    window.dispatchEvent(new Event('blur'))

    expect(manager.isPressed('KeyW')).toBe(false)
    expect(manager.isButtonDown(MouseButton.left)).toBe(false)
    expect(keyUp).toHaveBeenCalledExactlyOnceWith({ code: 'KeyW' })
    expect(mouseUp).toHaveBeenCalledExactlyOnceWith({ button: MouseButton.left })
  })

  it('blocks the context menu on the canvas', () => {
    const event = new MouseEvent('contextmenu', { cancelable: true })

    canvas.dispatchEvent(event)

    expect(event.defaultPrevented).toBe(true)
  })

  it('binds Escape to the level-menu toggle', () => {
    expect(isActionKey('Escape', 'toggleLevelMenu')).toBe(true)
    expect(isActionKey('KeyW', 'toggleLevelMenu')).toBe(false)
  })

  it('ignores clicks that start on a UI element instead of the canvas', () => {
    const mouseDown = vi.fn()
    on('input:mouseDown', mouseDown)
    // Attached to the document, so events bubble up to the window listeners.
    const button = document.createElement('button')
    document.body.appendChild(button)
    document.body.appendChild(canvas)

    // A real UI click bubbles from the element with the element as target.
    button.dispatchEvent(new MouseEvent('mousedown', { button: MouseButton.left, bubbles: true }))
    button.remove()
    // A canvas click reaches the game.
    canvas.dispatchEvent(new MouseEvent('mousedown', { button: MouseButton.left, bubbles: true }))

    expect(mouseDown).toHaveBeenCalledExactlyOnceWith({ button: MouseButton.left })
    expect(manager.isButtonDown(MouseButton.left)).toBe(true)
  })

  describe('disabled input', () => {
    it('swallows keys except the menu toggle', () => {
      const keyDown = vi.fn()
      on('input:keyDown', keyDown)
      manager.setEnabled(false)

      const swallowed = key('keydown', 'KeyW')
      const menuKey = key('keydown', 'Escape')

      expect(manager.enabled).toBe(false)
      expect(manager.isPressed('KeyW')).toBe(false)
      expect(swallowed.defaultPrevented).toBe(false) // menu buttons keep native activation
      expect(menuKey.defaultPrevented).toBe(true)
      expect(keyDown).toHaveBeenCalledExactlyOnceWith({ code: 'Escape' })
      expect(manager.isPressed('Escape')).toBe(true)
    })

    it('still balances the menu toggle on keyup', () => {
      const keyUp = vi.fn()
      on('input:keyUp', keyUp)
      manager.setEnabled(false)

      key('keydown', 'Escape')
      key('keyup', 'Escape')
      key('keyup', 'KeyW') // never pressed while disabled

      expect(keyUp).toHaveBeenCalledExactlyOnceWith({ code: 'Escape' })
      expect(manager.isPressed('Escape')).toBe(false)
    })

    it('releases every held key and button when disabled', () => {
      const keyUp = vi.fn()
      const mouseUp = vi.fn()
      on('input:keyUp', keyUp)
      on('input:mouseUp', mouseUp)
      key('keydown', 'KeyW')
      mouse('mousedown', { button: MouseButton.left })

      manager.setEnabled(false)

      expect(manager.isPressed('KeyW')).toBe(false)
      expect(manager.isButtonDown(MouseButton.left)).toBe(false)
      expect(keyUp).toHaveBeenCalledExactlyOnceWith({ code: 'KeyW' })
      expect(mouseUp).toHaveBeenCalledExactlyOnceWith({ button: MouseButton.left })
    })

    it('ignores mouse, movement, and wheel events entirely', () => {
      const mouseDown = vi.fn()
      const mouseMove = vi.fn()
      const wheel = vi.fn()
      on('input:mouseDown', mouseDown)
      on('input:mouseMove', mouseMove)
      on('input:wheel', wheel)
      manager.setEnabled(false)

      mouse('mousemove', { clientX: 10, clientY: 10 })
      mouse('mousedown', { button: MouseButton.left })
      window.dispatchEvent(new WheelEvent('wheel', { deltaY: -120 }))

      expect(mouseDown).not.toHaveBeenCalled()
      expect(mouseMove).not.toHaveBeenCalled()
      expect(wheel).not.toHaveBeenCalled()
      expect(manager.hasPointer).toBe(false)
    })

    it('re-enabling resumes normal input', () => {
      manager.setEnabled(false)
      manager.setEnabled(true)

      const keyDown = vi.fn()
      on('input:keyDown', keyDown)
      key('keydown', 'KeyW')

      expect(manager.enabled).toBe(true)
      expect(keyDown).toHaveBeenCalledExactlyOnceWith({ code: 'KeyW' })
    })
  })

  it('attaches its listeners only once', () => {
    manager.init(canvas, eventBus)
    const keyDown = vi.fn()
    on('input:keyDown', keyDown)

    key('keydown', 'KeyW')

    expect(keyDown).toHaveBeenCalledTimes(1)
  })

  it('stops listening after dispose()', () => {
    manager.dispose()
    const keyDown = vi.fn()
    on('input:keyDown', keyDown)

    key('keydown', 'KeyW')

    expect(keyDown).not.toHaveBeenCalled()
    expect(manager.isPressed('KeyW')).toBe(false)
  })
})
