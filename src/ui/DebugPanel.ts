import * as THREE from 'three'
import { uiConfig } from '../config/ui'
import type { Engine } from '../core/Engine'
import { eventBus } from '../core/EventSystem'
import { isActionKey } from '../core/InputManager'
import type { Player } from '../entities/Player'

// Window over which frame times are averaged into the displayed FPS, in seconds.
const FPS_SAMPLE_INTERVAL = uiConfig.fpsSampleInterval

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
 * view angles, and camera position. F3 toggles its visibility.
 */
export class DebugPanel {
  private readonly player: Player
  private readonly camera: THREE.Camera
  private readonly root: HTMLDivElement
  private readonly fpsValue: HTMLSpanElement
  private readonly positionValue: HTMLSpanElement
  private readonly velocityValue: HTMLSpanElement
  private readonly yawValue: HTMLSpanElement
  private readonly pitchValue: HTMLSpanElement
  private readonly cameraValue: HTMLSpanElement
  private readonly unsubscribeToggle: () => void
  private readonly unsubscribeUpdate: () => void

  private frameCount = 0
  private fpsElapsed = 0
  private isVisible = true
  private isDisposed = false

  /**
   * Create the debug panel, mount it into `container`, and subscribe to frame updates.
   * Register after `Player` and `ThirdPersonCamera` so each readout reflects the current frame.
   * @param engine The engine providing the per-frame update loop.
   * @param player The player whose position and view angles are displayed.
   * @param camera The camera whose position is displayed.
   * @param container DOM element that hosts the overlay (defaults to `document.body`).
   */
  constructor(
    engine: Engine,
    player: Player,
    camera: THREE.Camera,
    container: HTMLElement = document.body,
  ) {
    this.player = player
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
    this.unsubscribeUpdate = engine.onUpdate((deltaTime) => this.update(deltaTime))
  }

  /** Unsubscribe from engine updates and remove the panel from the DOM. */
  dispose(): void {
    if (this.isDisposed) return

    this.unsubscribeToggle()
    this.unsubscribeUpdate()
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

  private update(deltaTime: number): void {
    if (this.isDisposed || !this.isVisible) return

    if (Number.isFinite(deltaTime) && deltaTime > 0) {
      this.frameCount += 1
      this.fpsElapsed += deltaTime
      if (this.fpsElapsed >= FPS_SAMPLE_INTERVAL) {
        const fps = Math.round(this.frameCount / this.fpsElapsed)
        setText(this.fpsValue, String(fps))
        this.frameCount = 0
        this.fpsElapsed = 0
      }
    }

    this.refreshMetrics()
  }

  private refreshMetrics(): void {
    setText(this.positionValue, formatVector(this.player.position))
    setText(this.velocityValue, formatVector(this.player.velocity))
    setText(this.yawValue, formatAngle(this.player.facingYaw))
    setText(this.pitchValue, formatAngle(this.player.viewPitch))
    setText(this.cameraValue, formatVector(this.camera.position))
  }
}
