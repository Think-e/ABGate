import * as THREE from 'three'
import { Engine } from '../core/Engine'
import { eventBus } from '../core/EventSystem'
import { buttonNames, input } from '../core/InputManager'

const MOVE_SPEED = 5
const MOVEMENT_SMOOTHING = 8
const ROTATION_SMOOTHING = 8
const MOUSE_SENSITIVITY = 0.005

/**
 * Player placeholder with smoothed movement and mouse-controlled facing.
 */
export class Player {
  private readonly model: THREE.Mesh
  private readonly currentVelocity = new THREE.Vector3()
  private readonly forward = new THREE.Vector3()
  private readonly right = new THREE.Vector3()
  private readonly targetVelocity = new THREE.Vector3()
  private readonly worldUp = new THREE.Vector3(0, 1, 0)
  private currentYaw = 0
  private targetYaw = 0
  private isDisposed = false
  private readonly unsubscribeMouseMove: () => void
  private readonly unsubscribeUpdate: () => void

  /**
   * Create the player, add its placeholder model to the scene, and emit its spawn position.
   * @param engine The engine providing the scene, camera, and update loop.
   */
  constructor(engine: Engine) {
    const geometry = new THREE.CapsuleGeometry(0.5, 1.2)
    const material = new THREE.MeshStandardMaterial({ color: 0x00ff88 })
    this.model = new THREE.Mesh(geometry, material)
    this.model.position.set(0, 1, 0)
    engine.getScene().add(this.model)

    this.unsubscribeMouseMove = eventBus.on('input:mouseMove', ({ deltaX, buttons }) => {
      if ((buttons & (1 << buttonNames.indexOf('right'))) !== 0) {
        this.targetYaw -= deltaX * MOUSE_SENSITIVITY
      }
    })

    eventBus.emit('player:spawn', { position: this.model.position.clone() })
    this.unsubscribeUpdate = engine.onUpdate((deltaTime) => this.update(deltaTime))
  }

  /** Unsubscribe from input, remove the model, and release its GPU resources. */
  dispose(): void {
    if (this.isDisposed) return

    this.unsubscribeMouseMove()
    this.unsubscribeUpdate()
    this.model.removeFromParent()
    this.model.geometry.dispose()

    const material = this.model.material
    if (Array.isArray(material)) {
      for (const item of material) {
        item.dispose()
      }
    } else {
      material.dispose()
    }

    this.isDisposed = true
  }

  /** Current world position of the player. */
  get position(): THREE.Vector3 {
    return this.model.position
  }

  /** Current world orientation of the player. */
  get quaternion(): THREE.Quaternion {
    return this.model.quaternion
  }

  /** Current smoothed horizontal orientation in radians. */
  get facingYaw(): number {
    return this.currentYaw
  }

  private update(deltaTime: number): void {
    if (this.isDisposed) return

    this.currentYaw = THREE.MathUtils.damp(
      this.currentYaw,
      this.targetYaw,
      ROTATION_SMOOTHING,
      deltaTime,
    )
    this.model.rotation.y = this.currentYaw

    this.forward.set(-Math.sin(this.currentYaw), 0, -Math.cos(this.currentYaw))
    this.right.crossVectors(this.forward, this.worldUp).normalize()

    this.targetVelocity.set(0, 0, 0)
    if (input.isPressed('KeyW')) this.targetVelocity.add(this.forward)
    if (input.isPressed('KeyS')) this.targetVelocity.sub(this.forward)
    if (input.isPressed('KeyD')) this.targetVelocity.add(this.right)
    if (input.isPressed('KeyA')) this.targetVelocity.sub(this.right)

    if (this.targetVelocity.lengthSq() > 0) {
      this.targetVelocity.normalize().multiplyScalar(MOVE_SPEED)
    }

    this.currentVelocity.x = THREE.MathUtils.damp(
      this.currentVelocity.x,
      this.targetVelocity.x,
      MOVEMENT_SMOOTHING,
      deltaTime,
    )
    this.currentVelocity.z = THREE.MathUtils.damp(
      this.currentVelocity.z,
      this.targetVelocity.z,
      MOVEMENT_SMOOTHING,
      deltaTime,
    )

    this.model.position.x += this.currentVelocity.x * deltaTime
    this.model.position.z += this.currentVelocity.z * deltaTime
  }
}
