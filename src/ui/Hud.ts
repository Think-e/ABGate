import * as THREE from 'three'
import { uiConfig } from '../config/ui'
import type { Engine } from '../core/Engine'
import { eventBus } from '../core/EventSystem'
import type { Manipulation, StretchAxis } from '../systems/Manipulation'
import type { PlayerVitals } from '../systems/PlayerVitals'

// How long the red damage vignette stays at full strength before fading.
const HURT_FLASH_MS = uiConfig.hurtFlashMs
// Uppercase letter shown for each stretch axis.
const AXIS_LABELS: Record<StretchAxis, string> = { x: 'X', z: 'Z', y: 'Y' }

// Right-hand key reference, one line per group; static for the whole session.
const KEY_HINTS = [
  '左键 选中 · 滚轮 拉伸 · X 切换轴',
  'Q / E 旋转 · 方向键 移动 · R / C 升降',
  'WASD 移动 · Space 跳跃 · 右键拖拽 视角',
].join('\n')

/** Update a DOM text node only when its string has changed. */
function setText(element: HTMLElement, text: string): void {
  if (element.textContent !== text) {
    element.textContent = text
  }
}

/** Update a fill bar's width only when its clamped percentage has changed. */
function setFillWidth(element: HTMLElement, ratio: number): void {
  const width = `${Math.round(THREE.MathUtils.clamp(ratio, 0, 1) * 100)}%`
  if (element.style.width !== width) {
    element.style.width = width
  }
}

/**
 * Bottom-left HUD: health (red) and mana (blue) bars with their values, the
 * current stretch axis while a block is selected, a red vignette flash on
 * damage, and a compact key reference in the bottom-right corner. Pure
 * display: every element ignores pointer events so clicks pass through to the
 * canvas.
 */
export class Hud {
  private readonly vitals: PlayerVitals
  private readonly manipulation: Manipulation | undefined
  private readonly root: HTMLDivElement
  private readonly vignette: HTMLDivElement
  private readonly healthFill: HTMLDivElement
  private readonly healthValue: HTMLSpanElement
  private readonly manaFill: HTMLDivElement
  private readonly manaValue: HTMLSpanElement
  private readonly axisHint: HTMLDivElement
  private hurtFlashTimer: ReturnType<typeof setTimeout> | null = null
  private readonly unsubscribeDamaged: () => void
  private readonly unsubscribeUpdate: () => void
  private isDisposed = false

  /**
   * Create the HUD and mount it into `container`.
   * @param engine The engine providing the per-frame update loop.
   * @param vitals The pools displayed by the two bars.
   * @param manipulation Optional manipulation system; when present, the
   *   stretch-axis hint appears while a block is selected.
   * @param container DOM element that hosts the overlay (defaults to `document.body`).
   */
  constructor(
    engine: Engine,
    vitals: PlayerVitals,
    manipulation?: Manipulation,
    container: HTMLElement = document.body,
  ) {
    this.vitals = vitals
    this.manipulation = manipulation

    this.root = document.createElement('div')
    this.root.className = 'hud'

    this.vignette = document.createElement('div')
    this.vignette.className = 'hud__vignette'

    const status = document.createElement('div')
    status.className = 'hud__status'
    ;[this.healthFill, this.healthValue] = this.addBar(status, 'hud__bar--health')
    ;[this.manaFill, this.manaValue] = this.addBar(status, 'hud__bar--mana')

    this.axisHint = document.createElement('div')
    this.axisHint.className = 'hud__axis'

    const hints = document.createElement('div')
    hints.className = 'hud__hints'
    hints.textContent = KEY_HINTS

    this.root.append(this.vignette, status, this.axisHint, hints)
    container.appendChild(this.root)

    this.unsubscribeDamaged = eventBus.on('player:damaged', () => this.flashHurt())
    this.unsubscribeUpdate = engine.onUpdate(() => this.update())
    // Draw the initial bars before the first frame callback runs.
    this.update()
  }

  /** Unsubscribe from events and updates, stop the flash timer, and remove the HUD. */
  dispose(): void {
    if (this.isDisposed) return

    if (this.hurtFlashTimer !== null) {
      clearTimeout(this.hurtFlashTimer)
      this.hurtFlashTimer = null
    }
    this.unsubscribeDamaged()
    this.unsubscribeUpdate()
    this.root.remove()
    this.isDisposed = true
  }

  /** Refresh the bars and the axis hint from the current simulation state. */
  private update(): void {
    if (this.isDisposed) return

    setFillWidth(this.healthFill, this.vitals.health / this.vitals.maxHealth)
    setText(this.healthValue, `${Math.ceil(this.vitals.health)} / ${this.vitals.maxHealth}`)
    setFillWidth(this.manaFill, this.vitals.mana / this.vitals.maxMana)
    setText(this.manaValue, `${Math.ceil(this.vitals.mana)} / ${this.vitals.maxMana}`)

    const selected = this.manipulation?.selectedBlock ?? null
    this.axisHint.classList.toggle('hud__axis--visible', selected !== null)
    if (selected) {
      setText(this.axisHint, `拉伸轴 ${AXIS_LABELS[this.manipulation!.axis]}（X 键切换）`)
    }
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
    }, HURT_FLASH_MS)
  }

  /**
   * Add one bar row: a dark track with a colored fill and a centered numeric
   * readout on top.
   */
  private addBar(status: HTMLDivElement, modifier: string): [HTMLDivElement, HTMLSpanElement] {
    const bar = document.createElement('div')
    bar.className = `hud__bar ${modifier}`
    const fill = document.createElement('div')
    fill.className = 'hud__fill'
    const value = document.createElement('span')
    value.className = 'hud__value'
    bar.append(fill, value)
    status.appendChild(bar)
    return [fill, value]
  }
}
