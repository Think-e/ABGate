import * as THREE from 'three'

import type { ViewMode } from '../config/camera'
import type { ViewPitchSpec } from '../config/player'
import { playerConfig } from '../config/player'
import { eventBus } from '../core/EventBus'
import { input, isActionKey, MouseButton } from '../core/InputManager'
import { wrapAngle } from '../core/math'

/**
 * The player's view state, held by `Player`: the view mode (third person
 * orbit or first person eye, F5 toggles), the facing yaw, and the view pitch,
 * plus the mouse-look and F5 input that drive them. Pure simulation, like the
 * player's motion — it reads no engine and no render state: yaw and pitch are
 * fixed-step values damped toward their mouse-driven targets (pitch clamped
 * into the current mode's limits), and the mode survives `reset()`, so the
 * choice carries across deaths and level loads. The per-frame projection of
 * these angles (the blended `facingYaw` / `viewPitch` the camera poses
 * consume) lives in `PlayerRenderer`, which blends between the endpoints
 * exposed below.
 */
export class PlayerView {
  // Simulation state: view angles in radians, where yaw 0 looks down -Z and
  // positive pitch looks down from above.
  private currentYawValue = 0
  // currentYawValue before the latest fixed step, saved for blending.
  private previousYawValue = 0
  // The facing requested through mouse input; the current yaw damps toward it.
  private targetYaw = 0
  private currentPitchValue = playerConfig.views.thirdPerson.initialPitchRadians
  // currentPitchValue before the latest fixed step, saved for blending.
  private previousPitchValue = playerConfig.views.thirdPerson.initialPitchRadians
  // The pitch requested through mouse input; the current pitch damps toward it.
  private targetPitch = playerConfig.views.thirdPerson.initialPitchRadians
  // The view mode: the render line reads it every frame; the view spec (pitch
  // limits and spawn pitch) follows it.
  private viewModeValue: ViewMode = 'thirdPerson'

  // Functions that remove this view's input subscriptions.
  private readonly unsubscribeMouseMove: () => void
  private readonly unsubscribeKeyDown: () => void

  private isDisposed = false

  constructor() {
    this.unsubscribeMouseMove = eventBus.on('input:mouseMove', ({ deltaX, deltaY }) => {
      if (!input.isButtonDown(MouseButton.right)) return

      this.targetYaw -= deltaX * playerConfig.mouseSensitivityRadiansPerPixel
      this.targetPitch = THREE.MathUtils.clamp(
        this.targetPitch + deltaY * playerConfig.mouseSensitivityRadiansPerPixel,
        this.viewSpec.minPitchRadians,
        this.viewSpec.maxPitchRadians,
      )
    })

    this.unsubscribeKeyDown = eventBus.on('input:keyDown', ({ code }) => {
      if (isActionKey(code, 'toggleViewMode')) {
        this.setViewMode(this.viewModeValue === 'firstPerson' ? 'thirdPerson' : 'firstPerson')
      }
    })
  }

  /** The current view mode; the render line reads it every frame. */
  get viewMode(): ViewMode {
    return this.viewModeValue
  }

  /** The current mode's view spec: pitch limits and spawn pitch. */
  private get viewSpec(): ViewPitchSpec {
    return playerConfig.views[this.viewModeValue]
  }

  /**
   * The yaw after the latest fixed step — the simulation's facing, wrapped to
   * [-π, π), and the blend's target endpoint.
   */
  get currentYaw(): number {
    return this.currentYawValue
  }

  /** The yaw before the latest fixed step: the blend's source endpoint. */
  get previousYaw(): number {
    return this.previousYawValue
  }

  /** The pitch after the latest fixed step: the blend's target endpoint. */
  get currentPitch(): number {
    return this.currentPitchValue
  }

  /** The pitch before the latest fixed step: the blend's source endpoint. */
  get previousPitch(): number {
    return this.previousPitchValue
  }

  /**
   * Switch the view mode. The view pitch clamps into the new mode's range —
   * entering first person never moves it, leaving it can, because first
   * person looks further up than the third person orbit. The visible body's
   * visibility follows the mode per frame in the render line (see
   * `PlayerRenderer.update`).
   */
  setViewMode(mode: ViewMode): void {
    if (this.isDisposed || this.viewModeValue === mode) return

    this.viewModeValue = mode
    const spec = this.viewSpec
    this.targetPitch = THREE.MathUtils.clamp(
      this.targetPitch,
      spec.minPitchRadians,
      spec.maxPitchRadians,
    )
    this.currentPitchValue = THREE.MathUtils.clamp(
      this.currentPitchValue,
      spec.minPitchRadians,
      spec.maxPitchRadians,
    )
  }

  /**
   * Reset the view to `yaw` (wrapped) and the current mode's default pitch;
   * `Player.spawn()` calls it, so the mode survives while the angles return
   * to the spawn pose.
   */
  reset(yaw: number): void {
    const wrapped = wrapAngle(yaw)
    this.currentYawValue = wrapped
    this.previousYawValue = wrapped
    this.targetYaw = wrapped
    const initialPitch = this.viewSpec.initialPitchRadians
    this.currentPitchValue = initialPitch
    this.previousPitchValue = initialPitch
    this.targetPitch = initialPitch
  }

  /**
   * Run one fixed step of the view: save the pre-step angles for blending,
   * then damp yaw and pitch toward their mouse-driven targets. Driven by
   * `Player.fixedUpdate` before the step reads the facing, so movement
   * follows the damped yaw.
   */
  fixedUpdate(deltaTime: number): void {
    this.previousYawValue = this.currentYawValue
    this.previousPitchValue = this.currentPitchValue

    // Chase the yaw target along the shortest arc so the wrapped view angle
    // never swings the long way around, and keep the blend endpoints on that
    // same short arc.
    this.targetYaw = this.currentYawValue + wrapAngle(this.targetYaw - this.currentYawValue)
    this.currentYawValue = wrapAngle(
      THREE.MathUtils.damp(
        this.currentYawValue,
        this.targetYaw,
        playerConfig.viewSmoothingPerSecond,
        deltaTime,
      ),
    )
    this.previousYawValue =
      this.currentYawValue - wrapAngle(this.currentYawValue - this.previousYawValue)
    this.currentPitchValue = THREE.MathUtils.damp(
      this.currentPitchValue,
      this.targetPitch,
      playerConfig.viewSmoothingPerSecond,
      deltaTime,
    )
  }

  /** Unsubscribe the view's input handling. */
  dispose(): void {
    if (this.isDisposed) return

    this.unsubscribeKeyDown()
    this.unsubscribeMouseMove()
    this.isDisposed = true
  }
}
