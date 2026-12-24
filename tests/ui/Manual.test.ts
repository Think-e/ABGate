// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { eventBus } from '../../src/core/EventBus'
import { ACTIONS } from '../../src/core/InputManager'
import type { ManualController } from '../../src/ui/Manual'
import { Manual } from '../../src/ui/Manual'

// The stub only records what the manual asks for; the real session changes
// the state, so the tests announce the change themselves, as it would.
class StubController implements ManualController {
  state: 'menu' | 'playing' | 'manual' | 'cleared' = 'menu'
  opens = 0
  closes = 0

  openManual(): void {
    this.opens += 1
  }

  closeManual(): void {
    this.closes += 1
  }
}

let controller: StubController
let manual: Manual
let container: HTMLElement

beforeEach(() => {
  controller = new StubController()
  container = document.createElement('div')
  document.body.appendChild(container)
  manual = new Manual(controller, container)
})

afterEach(() => {
  manual.dispose()
  container.remove()
})

function openButton(): HTMLButtonElement {
  return container.querySelector<HTMLButtonElement>('.manual__open')!
}

function backButton(): HTMLButtonElement {
  return container.querySelector<HTMLButtonElement>('.manual__back')!
}

function isSheetVisible(): boolean {
  return container
    .querySelector<HTMLDivElement>('.manual__panel')!
    .classList.contains('manual__panel--visible')
}

function isButtonHidden(): boolean {
  return openButton().classList.contains('manual__open--hidden')
}

/** Put the stub in `state` the way the session would: change it, then announce it. */
function flowTo(state: StubController['state']): void {
  controller.state = state
  eventBus.emit('game:stateChanged', { state, previous: 'menu' })
}

describe('Manual', () => {
  it('starts in the menu with the button showing and the sheet closed', () => {
    expect(isButtonHidden()).toBe(false)
    expect(isSheetVisible()).toBe(false)
  })

  it('asks the controller to open the manual from the corner button', () => {
    openButton().click()

    expect(controller.opens).toBe(1)
  })

  it('covers the screen with the sheet while the manual is open', () => {
    flowTo('manual')

    expect(isSheetVisible()).toBe(true)
    expect(isButtonHidden()).toBe(true)
  })

  it('asks the controller to close the manual from 返回', () => {
    flowTo('manual')

    backButton().click()

    expect(controller.closes).toBe(1)
  })

  it('sits the 返回 button after the scrolling content, below it in the sheet', () => {
    flowTo('manual')

    const sheet = container.querySelector<HTMLDivElement>('.manual__sheet')!
    // The sheet is a column: title, scrolling content, back button last — a
    // regression once appended the button first and it surfaced at the top.
    expect(sheet.lastElementChild).toBe(backButton())
    expect(sheet.children[0].classList.contains('manual__title')).toBe(true)
  })

  it('shows the button again when the manual closes back into play', () => {
    flowTo('manual')
    flowTo('playing')

    expect(isSheetVisible()).toBe(false)
    expect(isButtonHidden()).toBe(false)
  })

  it('hides the button under the cleared dialog', () => {
    flowTo('cleared')

    expect(isButtonHidden()).toBe(true)
    expect(isSheetVisible()).toBe(false)
  })

  it('names the bound keys from the ACTIONS binding table', () => {
    const text = container.querySelector<HTMLDivElement>('.manual__content')!.textContent!
    // Labels read back out of ACTIONS: rebinding an action changes the manual.
    const letter = (action: keyof typeof ACTIONS) => ACTIONS[action][0].slice(3) // 'KeyX' -> 'X'
    expect(text).toContain(
      `${letter('moveForward')}${letter('moveLeft')}${letter('moveBackward')}${letter('moveRight')}移动`,
    )
    expect(text).toContain(`${ACTIONS.jump[0]}跳跃`)
    expect(text).toContain(`${ACTIONS.toggleViewMode[0]}切换第一 / 第三人称`)
    expect(text).toContain(`${letter('cycleStretchAxis')}切换拉伸轴`)
    expect(text).toContain(
      `${letter('rotateBlockLeft')} / ${letter('rotateBlockRight')}逆时针 / 顺时针旋转`,
    )
    expect(text).toContain(`${letter('raiseBlock')} / ${letter('lowerBlock')}升高 / 降低`)
    // Arrows and Esc are display-only glyphs, asserted as-is.
    expect(text).toContain('↑↓←→按角色的朝向前后左右移动积木')
    expect(text).toContain('Esc暂停并打开选关菜单')
  })

  it('describes the rules without any tuning numbers', () => {
    const text = container.querySelector<HTMLDivElement>('.manual__content')!.textContent!
    // Key names may carry digits (F5); nothing else in the manual may.
    const keys = Object.values(ACTIONS)
      .flat()
      .flatMap((code) => [code, code.replace(/^Key/, '')])
    const prose = keys.reduce((rest, key) => rest.split(key).join(' '), text)

    expect(prose).not.toMatch(/\d/)
  })

  it('stops syncing and removes itself on dispose()', () => {
    manual.dispose()

    expect(container.querySelector('.manual')).toBeNull()
    expect(() => {
      eventBus.emit('game:stateChanged', { state: 'manual', previous: 'menu' })
    }).not.toThrow()
  })
})
