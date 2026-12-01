// Only usable from tests that run in a DOM environment.

/** Dispatch a keyboard event on window; cancelable, so preventDefault is observable. */
export function key(
  type: 'keydown' | 'keyup',
  code: string,
  init: KeyboardEventInit = {},
): KeyboardEvent {
  const event = new KeyboardEvent(type, { code, cancelable: true, ...init })
  window.dispatchEvent(event)
  return event
}

/** Press a key, i.e. dispatch its keydown. */
export function press(code: string): void {
  key('keydown', code)
}

/** Release a key, i.e. dispatch its keyup. */
export function release(code: string): void {
  key('keyup', code)
}

/** Dispatch a mouse event on window; cancelable, so preventDefault is observable. */
export function mouse(
  type: 'mousedown' | 'mouseup' | 'mousemove',
  init: MouseEventInit = {},
): MouseEvent {
  const event = new MouseEvent(type, { cancelable: true, ...init })
  window.dispatchEvent(event)
  return event
}
