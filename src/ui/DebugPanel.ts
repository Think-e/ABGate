import * as THREE from 'three'

import { uiConfig } from '../config/ui'
import { eventBus } from '../core/EventBus'
import { isActionKey } from '../core/InputManager'
import type { Player } from '../entities/Player'
import type { PlayerRenderer } from '../entities/PlayerRenderer'

/** Format a number to fixed decimal places without a signed "-0" display. */
function formatNumber(value: number, digits: number): string {
  const fixed = value.toFixed(digits)
  return Number(fixed) === 0 ? (0).toFixed(digits) : fixed
}

/** Format a 3D coordinate as "x, y, z" with two decimal places. */
function formatVector(vector: THREE.Vector3): string {
  return `${formatNumber(vector.x, 2)}, ${formatNumber(vector.y, 2)}, ${formatNumber(vector.z, 2)}`
}

/** Format an angle in radians as degrees with one decimal place. */
function formatAngle(radians: number): string {
  return `${formatNumber(THREE.MathUtils.radToDeg(radians), 1)}°`
}

/** Update a text element only when its displayed string has changed. */
function setText(element: HTMLElement, text: string): void {
  if (element.textContent !== text) {
    element.textContent = text
  }
}

/**
 * Top-left HUD overlay displaying real-time FPS, player velocity and position,
 * view angles, and camera position. F3 toggles its visibility. The panel
 * needs no engine: the composition root's per-frame pipeline (see
 * `createGame`) calls `update()`.
 */
export class DebugPanel {
  private readonly player: Player
  private readonly playerRenderer: PlayerRenderer
  private readonly camera: THREE.Camera
  private readonly root: HTMLDivElement
  private readonly fpsValue: HTMLSpanElement
  private readonly positionValue: HTMLSpanElement
  private readonly velocityValue: HTMLSpanElement
  private readonly yawValue: HTMLSpanElement
  private readonly pitchValue: HTMLSpanElement
  private readonly cameraValue: HTMLSpanElement
  private readonly unsubscribeToggle: () => void

  private frameCount = 0
  private fpsElapsed = 0
  private isVisible = true
  private isDisposed = false

  /**
   * Create the debug panel and mount it into `container`.
   * @param player The player whose simulation velocity is displayed.
   * @param playerRenderer The player's rendering line, whose rendered position
   *   and view angles are displayed.
   * @param camera The camera whose position is displayed.
   * @param container DOM element that hosts the overlay (defaults to `document.body`).
   */
  constructor(
    player: Player,
    playerRenderer: PlayerRenderer,
    camera: THREE.Camera,
    container: HTMLElement = document.body,
  ) {
    this.player = player
    this.playerRenderer = playerRenderer
    this.camera = camera

    this.root = document.createElement('div')
    this.root.className = 'debug-panel'

    this.fpsValue = this.addRow('fps', 'FPS', '--')
    this.positionValue = this.addRow('pos', 'Pos', '')
    this.velocityValue = this.addRow('vel', 'Vel', '')
    this.yawValue = this.addRow('yaw', 'Yaw', '')
    this.pitchValue = this.addRow('pitch', 'Pitch', '')
    this.cameraValue = this.addRow('cam', 'Cam', '')

    container.appendChild(this.root)
    this.refreshMetrics()

    this.unsubscribeToggle = eventBus.on('input:keyDown', ({ code }) => {
      if (isActionKey(code, 'toggleDebugPanel')) this.setVisible(!this.isVisible)
    })
  }

  /** Stop listening for the toggle key and remove the panel from the DOM. */
  dispose(): void {
    if (this.isDisposed) return

    this.unsubscribeToggle()
    this.root.remove()
    this.isDisposed = true
  }

  /** Show or hide the panel; hidden panels skip their per-frame DOM updates. */
  private setVisible(visible: boolean): void {
    this.isVisible = visible
    this.root.classList.toggle('debug-panel--hidden', !visible)
    if (!visible) {
      // Start the FPS window fresh when the panel is shown again.
      this.frameCount = 0
      this.fpsElapsed = 0
    }
  }

  private addRow(field: string, label: string, initialValue: string): HTMLSpanElement {
    const labelElement = document.createElement('span')
    labelElement.className = 'debug-panel__label'
    labelElement.textContent = label

    const valueElement = document.createElement('span')
    valueElement.className = 'debug-panel__value'
    valueElement.dataset.field = field
    valueElement.textContent = initialValue

    this.root.append(labelElement, valueElement)
    return valueElement
  }

  /**
   * One rendered frame: fold `deltaTime` into the FPS window and refresh the
   * readouts. Driven by the composition root's per-frame pipeline (see
   * `createGame`) after the player's and the camera's frame steps, so each
   * readout reflects the current frame.
   */
  update(deltaTime: number): void {
    if (this.isDisposed || !this.isVisible) return

    if (Number.isFinite(deltaTime) && deltaTime > 0) {
      this.frameCount += 1
      this.fpsElapsed += deltaTime
      if (this.fpsElapsed >= uiConfig.fpsSampleIntervalSeconds) {
        const fps = Math.round(this.frameCount / this.fpsElapsed)
        setText(this.fpsValue, String(fps))
        this.frameCount = 0
        this.fpsElapsed = 0
      }
    }

    this.refreshMetrics()
  }

  private refreshMetrics(): void {
    setText(this.positionValue, formatVector(this.playerRenderer.position))
    setText(this.velocityValue, formatVector(this.player.velocity))
    setText(this.yawValue, formatAngle(this.playerRenderer.facingYaw))
    setText(this.pitchValue, formatAngle(this.playerRenderer.viewPitch))
    setText(this.cameraValue, formatVector(this.camera.position))
  }
}
