import { ACTIONS, type ActionName } from '../core/InputManager'

// Key names for the on-screen text (the axis hint and the user manual) are
// read from the ACTIONS binding table, so rebinding an action updates them.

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
