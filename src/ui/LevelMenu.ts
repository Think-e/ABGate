import type { GameFlowState } from '../core/EventBus'
import { eventBus } from '../core/EventBus'
import { LEVELS } from '../levels'
import type { LevelData } from '../world/LevelData'
import { addButton, el, setText } from './dom'

/**
 * The slice of `GameSession` the menu drives; `GameSession` satisfies it
 * structurally, and tests can pass a stub.
 */
export interface LevelMenuController {
  readonly state: GameFlowState
  readonly currentLevel: LevelData | null
  startLevel(level: LevelData): void
  restart(): void
  openMenu(): void
}

/**
 * Game flow overlay, driven by `game:stateChanged`:
 *
 * - `menu`: full-screen level select, one card per registered level, built
 *   from the `LEVELS` registry so new levels appear without UI changes.
 * - `playing`: a compact top-right strip with the current level name and
 *   重开 / 选关 buttons.
 * - `cleared`: a dialog with 重玩 / 下一关 / 选关; 下一关 hides on the last
 *   registered level.
 *
 * The root ignores pointer events; only the overlay surfaces and the buttons
 * take clicks, and those never reach the scene because `InputManager` drops
 * mouse events whose target is not the canvas.
 */
export class LevelMenu {
  private readonly session: LevelMenuController
  private readonly root: HTMLDivElement
  private readonly panel: HTMLDivElement
  private readonly status: HTMLDivElement
  private readonly levelName: HTMLSpanElement
  private readonly cleared: HTMLDivElement
  private readonly clearedLevel: HTMLSpanElement
  private readonly nextButton: HTMLButtonElement
  private readonly unsubscribeStateChanged: () => void
  private isDisposed = false

  /**
   * Create the menu overlay and mount it into `container`.
   * @param session The flow state machine this menu reads and drives.
   * @param container DOM element that hosts the overlay (`document.body` in the game).
   */
  constructor(session: LevelMenuController, container: HTMLElement) {
    this.session = session

    this.root = el('div', 'level-menu')

    this.panel = el('div', 'level-menu__panel')

    const title = el('div', 'level-menu__title', '选择关卡')

    const cards = el('div', 'level-menu__cards')
    for (const level of LEVELS) {
      cards.appendChild(this.addCard(level))
    }

    this.panel.append(title, cards)

    this.cleared = el('div', 'level-menu__cleared')

    const clearedTitle = el('div', 'level-menu__cleared-title', '过关！')
    this.clearedLevel = el('span', 'level-menu__cleared-level')

    const clearedActions = el('div', 'level-menu__actions')
    addButton(clearedActions, 'ui-button', '重玩', () => this.session.restart())
    this.nextButton = addButton(clearedActions, 'ui-button', '下一关', () => {
      const next = this.nextLevel()
      if (next) {
        this.session.startLevel(next)
      }
    })
    addButton(clearedActions, 'ui-button', '选关', () => this.session.openMenu())

    this.cleared.append(clearedTitle, this.clearedLevel, clearedActions)

    this.status = el('div', 'level-menu__status')
    this.levelName = el('span', 'level-menu__level-name')
    this.status.appendChild(this.levelName)
    addButton(this.status, 'ui-button', '重开', () => this.session.restart())
    addButton(this.status, 'ui-button', '选关', () => this.session.openMenu())

    this.root.append(this.panel, this.cleared, this.status)
    container.appendChild(this.root)

    this.unsubscribeStateChanged = eventBus.on('game:stateChanged', () => this.syncState())
    // Match the session's state at construction time (startup = menu).
    this.syncState()
  }

  /** Unsubscribe from state changes and remove the overlay. */
  dispose(): void {
    if (this.isDisposed) return

    this.unsubscribeStateChanged()
    this.root.remove()
    this.isDisposed = true
  }

  /** Show the surfaces matching the current flow state. */
  private syncState(): void {
    if (this.isDisposed) return

    const { state } = this.session
    this.panel.classList.toggle('level-menu__panel--visible', state === 'menu')
    this.cleared.classList.toggle('level-menu__cleared--visible', state === 'cleared')
    this.status.classList.toggle('level-menu__status--visible', state === 'playing')

    const levelName = this.session.currentLevel?.name ?? ''
    setText(this.levelName, levelName)
    setText(this.clearedLevel, levelName)

    // No successor for the last registered level (or nothing loaded): hide 下一关.
    this.nextButton.style.display = this.nextLevel() ? '' : 'none'
  }

  /** The level after the current one in registry order, or null. */
  private nextLevel(): LevelData | null {
    const current = this.session.currentLevel
    if (!current) {
      return null
    }

    const index = LEVELS.findIndex((level) => level.id === current.id)
    return index >= 0 ? (LEVELS[index + 1] ?? null) : null
  }

  /** Add one level card; clicking it starts that level. */
  private addCard(level: LevelData): HTMLButtonElement {
    const card = el('button', 'level-menu__card')
    const name = el('span', 'level-menu__card-name', level.name)
    const description = el('span', 'level-menu__card-desc', level.description ?? '')

    card.append(name, description)
    card.addEventListener('click', () => this.session.startLevel(level))
    return card
  }
}
