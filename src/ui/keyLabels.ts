import {
  type ActionName,
  ACTIONS,
  MOUSE_ACTIONS,
  type MouseActionName,
  MouseButton,
} from '../core/InputManager'

// Key names for the on-screen text (the axis hint and the user manual) are
// read from the ACTIONS binding table, so rebinding an action updates them;
// mouse labels read MOUSE_ACTIONS the same way.

// Display glyphs for keys whose KeyboardEvent.code reads badly on screen;
// other non-letter keys show their code as-is (Space, F5).
const KEY_GLYPHS: Record<string, string> = {
  ArrowUp: '↑',
  ArrowDown: '↓',
  ArrowLeft: '←',
  ArrowRight: '→',
  Escape: 'Esc',
}

/** Display label for one key binding: letter keys show the letter, arrows the glyph. */
function keyLabel(code: string): string {
  if (/^Key[A-Z]$/.test(code)) {
    return code.slice(3)
  }
  return KEY_GLYPHS[code] ?? code
}

/** Every key bound to an action, joined for display ('Q / E', 'Space'). */
export function keysOf(action: ActionName): string {
  return ACTIONS[action].map(keyLabel).join(' / ')
}

/** The actions' labels back to back, for keys that read as one group ('WASD', '↑↓←→'). */
export function keysOfAll(...actions: ActionName[]): string {
  return actions.map(keysOf).join('')
}

// On-screen names for the mouse buttons, matching KEY_GLYPHS in spirit; the
// wheel has no binding to rebind, so its label is a constant.
const MOUSE_BUTTON_GLYPHS: Record<number, string> = {
  [MouseButton.left]: '左键',
  [MouseButton.middle]: '中键',
  [MouseButton.right]: '右键',
}

/** The on-screen name of the wheel, the one control with no alternative binding. */
export const WHEEL_LABEL = '滚轮'

/** Display label for one mouse action: its bound button plus the gesture ('右键拖拽'). */
export function mouseLabel(action: MouseActionName, gesture: string): string {
  const button = MOUSE_ACTIONS[action][0]
  return `${MOUSE_BUTTON_GLYPHS[button] ?? button}${gesture}`
}
