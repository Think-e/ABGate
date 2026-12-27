import { uiConfig } from '../config/ui'
import type { PlayerVitals } from '../entities/PlayerVitals'
import { eventBus } from '../events'
import { el, setText } from './dom'

/** Clamp a bar ratio into [0, 1]. */
function clamp01(ratio: number): number {
  return Math.min(Math.max(ratio, 0), 1)
}

/** Update a fill bar's width only when its clamped percentage has changed. */
function setFillWidth(element: HTMLElement, ratio: number): void {
  const width = `${Math.round(clamp01(ratio) * 100)}%`
  if (element.style.width !== width) {
    element.style.width = width
  }
}

/**
 * Bottom-left HUD: health (red) and mana (blue) bars with their values, and a
 * red vignette flash on damage. Pure display: every element ignores pointer
 * events so clicks pass through to the canvas. The controls themselves are in
 * the user manual (`Manual`), reached from the bottom-right corner; the
 * manipulation's stretch state reads off the block's own highlight, so the
 * HUD carries no axis hint of its own.
 *
 * The HUD needs no engine: the composition root's per-frame pipeline (see
 * `createGame`) calls `update()`.
 */
export class Hud {
  private readonly vitals: PlayerVitals
  private readonly root: HTMLDivElement
  private readonly vignette: HTMLDivElement
  private readonly healthFill: HTMLDivElement
  private readonly healthValue: HTMLSpanElement
  private readonly manaFill: HTMLDivElement
  private readonly manaValue: HTMLSpanElement
  private hurtFlashTimer: ReturnType<typeof setTimeout> | null = null
  private readonly unsubscribeDamaged: () => void
  private isDisposed = false

  /**
   * Create the HUD and mount it into `container`.
   * @param vitals The pools displayed by the two bars.
   * @param container DOM element that hosts the overlay (`document.body` in
   *   the game).
   */
  constructor(vitals: PlayerVitals, container: HTMLElement) {
    this.vitals = vitals

    this.root = el('div', 'hud')
    this.vignette = el('div', 'hud__vignette')

    const status = el('div', 'hud__status')
    ;[this.healthFill, this.healthValue] = this.addBar(status, 'hud__bar--health')
    ;[this.manaFill, this.manaValue] = this.addBar(status, 'hud__bar--mana')

    this.root.append(this.vignette, status)
    container.appendChild(this.root)

    this.unsubscribeDamaged = eventBus.on('player:damaged', () => this.flashHurt())
    // Draw the initial bars before the first frame runs.
    this.update()
  }

  /** Unsubscribe from events, stop the flash timer, and remove the HUD. */
  dispose(): void {
    if (this.isDisposed) return

    if (this.hurtFlashTimer !== null) {
      clearTimeout(this.hurtFlashTimer)
      this.hurtFlashTimer = null
    }
    this.unsubscribeDamaged()
    this.root.remove()
    this.isDisposed = true
  }

  /**
   * Refresh the bars from the current simulation state. Driven by the
   * composition root's per-frame pipeline (see `createGame`).
   */
  update(): void {
    if (this.isDisposed) return

    setFillWidth(this.healthFill, this.vitals.health / this.vitals.maxHealth)
    setText(this.healthValue, `${Math.ceil(this.vitals.health)} / ${this.vitals.maxHealth}`)
    setFillWidth(this.manaFill, this.vitals.mana / this.vitals.maxMana)
    setText(this.manaValue, `${Math.ceil(this.vitals.mana)} / ${this.vitals.maxMana}`)
  }

  /** Light the damage vignette up instantly, then let CSS fade it back out. */
  private flashHurt(): void {
    if (this.isDisposed) return

    this.vignette.classList.add('hud__vignette--active')
    if (this.hurtFlashTimer !== null) {
      clearTimeout(this.hurtFlashTimer)
    }
    this.hurtFlashTimer = setTimeout(() => {
      this.hurtFlashTimer = null
      this.vignette.classList.remove('hud__vignette--active')
    }, uiConfig.hurtFlashMs)
  }

  /**
   * Add one bar row: a dark track with a colored fill and a centered numeric
   * readout on top.
   */
  private addBar(status: HTMLDivElement, modifier: string): [HTMLDivElement, HTMLSpanElement] {
    const bar = el('div', `hud__bar ${modifier}`)
    const fill = el('div', 'hud__fill')
    const value = el('span', 'hud__value')
    bar.append(fill, value)
    status.appendChild(bar)
    return [fill, value]
  }
}
