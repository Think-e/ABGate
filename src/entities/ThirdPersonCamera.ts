import * as THREE from 'three'
import { Engine } from '../core/Engine'
import { eventBus } from '../core/EventSystem'
import type { Player } from './Player'
import { buttonNames } from '../core/InputManager'

const CAMERA_FOLLOW_SMOOTHING = 6
const MOUSE_SENSITIVITY = 0.005
const MIN_PITCH = THREE.MathUtils.degToRad(-30)
const MAX_PITCH = THREE.MathUtils.degToRad(60)

/**
 * Smooth orbit camera that follows a target from behind and above.
 */
export class ThirdPersonCamera {
  private readonly camera: THREE.Camera
  private readonly target: Player
  private readonly distance = Math.hypot(3, 6)
  private readonly offset = new THREE.Vector3()
  private readonly lookAtPosition = new THREE.Vector3()
  private targetPitch = Math.atan2(3, 6)
  private currentPitch = Math.atan2(3, 6)
  private isDisposed = false

  private readonly unsubscribeMouseMove: () => void
  private readonly unsubscribeUpdate: () => void

  /**
   * Subscribe to mouse controls and register camera following with the engine update loop.
   * @param engine The engine providing the update loop.
   * @param camera The camera to position and orient.
   * @param target The player to follow.
   */
  constructor(engine: Engine, camera: THREE.Camera, target: Player) {
    this.camera = camera
    this.target = target

    this.unsubscribeMouseMove = eventBus.on('input:mouseMove', ({ deltaY, buttons }) => {
      if ((buttons & (1 << buttonNames.indexOf('right'))) === 0) return

      this.targetPitch += deltaY * MOUSE_SENSITIVITY
      this.targetPitch = THREE.MathUtils.clamp(this.targetPitch, MIN_PITCH, MAX_PITCH)
    })

    this.unsubscribeUpdate = engine.onUpdate((deltaTime) => this.update(deltaTime))
  }

  /** Unsubscribe from mouse input and stop future updates. */
  dispose(): void {
    if (this.isDisposed) return

    this.unsubscribeMouseMove()
    this.unsubscribeUpdate()
    this.isDisposed = true
  }

  private update(deltaTime: number): void {
    if (this.isDisposed) return

    this.currentPitch = THREE.MathUtils.damp(
      this.currentPitch,
      this.targetPitch,
      CAMERA_FOLLOW_SMOOTHING,
      deltaTime,
    )

    this.offset.set(
      Math.sin(this.target.facingYaw) * Math.cos(this.currentPitch) * this.distance,
      Math.sin(this.currentPitch) * this.distance,
      Math.cos(this.target.facingYaw) * Math.cos(this.currentPitch) * this.distance,
    )

    this.camera.position.copy(this.target.position).add(this.offset)

    this.lookAtPosition.copy(this.target.position)
    this.lookAtPosition.y += 1
    this.camera.lookAt(this.lookAtPosition)
  }
}
