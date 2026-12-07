// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { eventBus, type GameEvents } from '../../src/core/EventSystem'
import { InputManager, isActionKey, MouseButton } from '../../src/core/InputManager'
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
  manager.init(canvas)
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

    mouse('mousedown', { button: MouseButton.Right })
    mouse('mousedown', { button: MouseButton.Right })
    expect(manager.isButtonDown(MouseButton.Right)).toBe(true)
    expect(mouseDown).toHaveBeenCalledExactlyOnceWith({ button: MouseButton.Right })

    mouse('mouseup', { button: MouseButton.Right })
    expect(manager.isButtonDown(MouseButton.Right)).toBe(false)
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
    mouse('mousedown', { button: MouseButton.Left })

    window.dispatchEvent(new Event('blur'))

    expect(manager.isPressed('KeyW')).toBe(false)
    expect(manager.isButtonDown(MouseButton.Left)).toBe(false)
    expect(keyUp).toHaveBeenCalledExactlyOnceWith({ code: 'KeyW' })
    expect(mouseUp).toHaveBeenCalledExactlyOnceWith({ button: MouseButton.Left })
  })

  it('blocks the context menu on the canvas', () => {
    const event = new MouseEvent('contextmenu', { cancelable: true })

    canvas.dispatchEvent(event)

    expect(event.defaultPrevented).toBe(true)
  })

  it('attaches its listeners only once', () => {
    manager.init(canvas)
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
