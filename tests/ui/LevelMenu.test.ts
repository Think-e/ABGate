// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { GameFlowState } from '../../src/core/EventSystem'
import { eventBus } from '../../src/core/EventSystem'
import type { LevelMenuController } from '../../src/ui/LevelMenu'
import { LevelMenu } from '../../src/ui/LevelMenu'
import type { LevelData } from '../../src/world/LevelData'

// Two registry entries so both the card grid and the 下一关 button can be
// exercised independently of what the real registry ships.
const { LEVELS, LEVEL_A, LEVEL_B } = vi.hoisted(() => {
  const makeLevel = (id: string, name: string, description: string): LevelData => ({
    id,
    name,
    description,
    spawn: { position: [0, 1.15, 0], yaw: 0 },
    fallDeathY: -20,
    environment: {
      skyColor: 0,
      ambientColor: 0,
      ambientIntensity: 0,
      directionalColor: 0,
      directionalIntensity: 0,
      directionalPosition: [0, 1, 0],
    },
    blocks: [],
    searchlights: [],
  })
  const levelA = makeLevel('a', '第一关', '热身与探照灯庭院')
  const levelB = makeLevel('b', '第二关', '深渊桥')
  return { LEVELS: [levelA, levelB], LEVEL_A: levelA, LEVEL_B: levelB }
})

vi.mock('../../src/levels', () => ({ LEVELS }))

class StubSession implements LevelMenuController {
  state: GameFlowState = 'menu'
  currentLevel: LevelData | null = LEVEL_A
  started: LevelData[] = []
  restarts = 0
  menuOpens = 0

  startLevel(level: LevelData): void {
    this.started.push(level)
    this.currentLevel = level
    this.state = 'playing'
  }

  restart(): void {
    this.restarts += 1
  }

  openMenu(): void {
    this.menuOpens += 1
    this.state = 'menu'
  }
}

let session: StubSession
let menu: LevelMenu
let container: HTMLElement

beforeEach(() => {
  session = new StubSession()
  container = document.createElement('div')
  document.body.appendChild(container)
  menu = new LevelMenu(session, container)
})

afterEach(() => {
  menu.dispose()
  container.remove()
})

function panel(): HTMLElement {
  return container.querySelector<HTMLDivElement>('.level-menu__panel')!
}

function status(): HTMLElement {
  return container.querySelector<HTMLDivElement>('.level-menu__status')!
}

function cleared(): HTMLElement {
  return container.querySelector<HTMLDivElement>('.level-menu__cleared')!
}

function clickButton(label: string, scope: ParentNode = container): void {
  const buttons = Array.from(scope.querySelectorAll<HTMLButtonElement>('.level-menu__button'))
  const button = buttons.find((candidate) => candidate.textContent === label)
  if (!button) {
    throw new Error(`no button labeled ${label}`)
  }
  button.click()
}

describe('LevelMenu', () => {
  it('lists one card per registered level in the startup menu', () => {
    const cards = container.querySelectorAll<HTMLButtonElement>('.level-menu__card')

    expect(cards).toHaveLength(2)
    expect(cards[0].textContent).toContain('第一关')
    expect(cards[0].textContent).toContain('热身与探照灯庭院')
    expect(cards[1].textContent).toContain('第二关')
    expect(panel().classList.contains('level-menu__panel--visible')).toBe(true)
    expect(status().classList.contains('level-menu__status--visible')).toBe(false)
    expect(cleared().classList.contains('level-menu__cleared--visible')).toBe(false)
  })

  it("starts the clicked card's level", () => {
    const cards = container.querySelectorAll<HTMLButtonElement>('.level-menu__card')

    cards[1].click()

    expect(session.started).toEqual([LEVEL_B])
    expect(session.state).toBe('playing')
  })

  it('shows the status strip with the level name while playing', () => {
    session.startLevel(LEVEL_B)
    eventBus.emit('game:stateChanged', { state: 'playing', previous: 'menu' })

    expect(status().classList.contains('level-menu__status--visible')).toBe(true)
    expect(panel().classList.contains('level-menu__panel--visible')).toBe(false)
    expect(container.querySelector<HTMLSpanElement>('.level-menu__level-name')!.textContent).toBe(
      '第二关',
    )
  })

  it('wires the status 重开 and 选关 buttons', () => {
    session.startLevel(LEVEL_B)
    eventBus.emit('game:stateChanged', { state: 'playing', previous: 'menu' })

    clickButton('重开', status())
    expect(session.restarts).toBe(1)

    clickButton('选关', status())
    expect(session.menuOpens).toBe(1)
  })

  it('shows the cleared dialog and wires 重玩 and 选关', () => {
    session.state = 'cleared'
    eventBus.emit('game:stateChanged', { state: 'cleared', previous: 'playing' })

    expect(cleared().classList.contains('level-menu__cleared--visible')).toBe(true)
    expect(
      container.querySelector<HTMLSpanElement>('.level-menu__cleared-level')!.textContent,
    ).toBe('第一关')

    clickButton('重玩', cleared())
    expect(session.restarts).toBe(1)

    clickButton('选关', cleared())
    expect(session.menuOpens).toBe(1)
  })

  it('starts the next registered level from 下一关', () => {
    session.state = 'cleared'
    session.currentLevel = LEVEL_A
    eventBus.emit('game:stateChanged', { state: 'cleared', previous: 'playing' })

    const next = Array.from(
      cleared().querySelectorAll<HTMLButtonElement>('.level-menu__button'),
    ).find((button) => button.textContent === '下一关')!
    expect(next.style.display).not.toBe('none')

    next.click()

    expect(session.started).toEqual([LEVEL_B])
  })

  it('hides 下一关 on the last registered level', () => {
    session.state = 'cleared'
    session.currentLevel = LEVEL_B
    eventBus.emit('game:stateChanged', { state: 'cleared', previous: 'playing' })

    const next = Array.from(
      cleared().querySelectorAll<HTMLButtonElement>('.level-menu__button'),
    ).find((button) => button.textContent === '下一关')!

    expect(next.style.display).toBe('none')
  })

  it('hides every surface while the user manual is laid over the flow', () => {
    // Opened from the menu, so the level select is the surface underneath.
    session.state = 'manual'
    eventBus.emit('game:stateChanged', { state: 'manual', previous: 'menu' })

    expect(panel().classList.contains('level-menu__panel--visible')).toBe(false)
    expect(status().classList.contains('level-menu__status--visible')).toBe(false)
    expect(cleared().classList.contains('level-menu__cleared--visible')).toBe(false)

    // Back out of the manual: the surface it was opened from returns.
    session.state = 'menu'
    eventBus.emit('game:stateChanged', { state: 'menu', previous: 'manual' })
    expect(panel().classList.contains('level-menu__panel--visible')).toBe(true)
  })

  it('stops syncing and removes itself on dispose()', () => {
    menu.dispose()

    expect(container.querySelector('.level-menu')).toBeNull()
    expect(() => {
      eventBus.emit('game:stateChanged', { state: 'playing', previous: 'menu' })
    }).not.toThrow()
  })
})
