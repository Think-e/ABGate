import * as THREE from 'three'
import { Engine } from '../core/Engine'

const CAMERA_FOLLOW_SMOOTHING = 6
const MOUSE_SENSITIVITY = 0.005
const MIN_PITCH = THREE.MathUtils.degToRad(-30)
const MAX_PITCH = THREE.MathUtils.degToRad(60)

interface CameraTarget {
  readonly position: THREE.Vector3
}

/**
 * Smooth orbit camera that follows a target from behind and above.
 */
export class ThirdPersonCamera {
  private readonly camera: THREE.Camera
  private readonly target: CameraTarget
  private readonly distance = Math.hypot(3, 6)
  private readonly offset = new THREE.Vector3()
  private readonly lookAtPosition = new THREE.Vector3()
  private yaw = 0
  private pitch = Math.atan2(3, 6)
  private currentYaw = 0
  private currentPitch = Math.atan2(3, 6)
  private isDragging = false
  private lastPointerX = 0
  private lastPointerY = 0
  private isDisposed = false

  private readonly handleMouseDown = (event: MouseEvent): void => {
    if (event.button !== 2) return

    this.isDragging = true
    this.lastPointerX = event.clientX
    this.lastPointerY = event.clientY
  }

  private readonly handleMouseMove = (event: MouseEvent): void => {
    if (!this.isDragging) return

    this.yaw -= (event.clientX - this.lastPointerX) * MOUSE_SENSITIVITY
    this.pitch += (event.clientY - this.lastPointerY) * MOUSE_SENSITIVITY
    this.pitch = THREE.MathUtils.clamp(this.pitch, MIN_PITCH, MAX_PITCH)
    this.lastPointerX = event.clientX
    this.lastPointerY = event.clientY
  }

  private readonly handleMouseUp = (event: MouseEvent): void => {
    if (event.button === 2) this.isDragging = false
  }

  private readonly handleContextMenu = (event: MouseEvent): void => {
    event.preventDefault()
  }

  /**
   * Attach mouse controls and register camera following with the engine update loop.
   * @param engine The engine providing the update loop.
   * @param camera The camera to position and orient.
   * @param target An object exposing the followed position.
   */
  constructor(
    engine: Engine,
    camera: THREE.Camera,
    target: CameraTarget,
  ) {
    this.camera = camera
    this.target = target

    window.addEventListener('mousedown', this.handleMouseDown)
    window.addEventListener('mousemove', this.handleMouseMove)
    window.addEventListener('mouseup', this.handleMouseUp)
    window.addEventListener('contextmenu', this.handleContextMenu)

    engine.onUpdate((deltaTime) => this.update(deltaTime))
  }

  /** Remove the camera's mouse listeners and stop future updates. */
  dispose(): void {
    if (this.isDisposed) return

    window.removeEventListener('mousedown', this.handleMouseDown)
    window.removeEventListener('mousemove', this.handleMouseMove)
    window.removeEventListener('mouseup', this.handleMouseUp)
    window.removeEventListener('contextmenu', this.handleContextMenu)
    this.isDragging = false
    this.isDisposed = true
  }

  /** Get the camera's horizontal orbit angle, shared with the player's facing direction. */
  getYaw(): number {
    return this.yaw
  }

  /**
   * Write the normalized horizontal camera-forward direction into a reusable vector.
   * @param target The vector to receive the direction.
   * @returns The same vector passed in as target.
   */
  getForward(target: THREE.Vector3): THREE.Vector3 {
    return target.set(-Math.sin(this.yaw), 0, -Math.cos(this.yaw)).normalize()
  }

  private update(deltaTime: number): void {
    if (this.isDisposed) return

    this.currentYaw = THREE.MathUtils.damp(
      this.currentYaw,
      this.yaw,
      CAMERA_FOLLOW_SMOOTHING,
      deltaTime,
    )
    this.currentPitch = THREE.MathUtils.damp(
      this.currentPitch,
      this.pitch,
      CAMERA_FOLLOW_SMOOTHING,
      deltaTime,
    )

    this.offset.set(
      Math.sin(this.currentYaw) * Math.cos(this.currentPitch) * this.distance,
      Math.sin(this.currentPitch) * this.distance,
      Math.cos(this.currentYaw) * Math.cos(this.currentPitch) * this.distance,
    )

    this.camera.position.copy(this.target.position).add(this.offset)

    this.lookAtPosition.copy(this.target.position)
    this.lookAtPosition.y += 1
    this.camera.lookAt(this.lookAtPosition)
  }
}
