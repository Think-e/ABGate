import * as THREE from 'three'
import { Engine } from '../core/Engine'
import { eventBus } from '../core/EventSystem'
import { input } from '../core/InputManager'
import { ThirdPersonCamera } from './ThirdPersonCamera'

const MOVE_SPEED = 5
const MOVEMENT_SMOOTHING = 8

/**
 * Camera-relative player placeholder with smoothed movement and camera-locked facing.
 */
export class Player {
  private readonly cameraController: ThirdPersonCamera
  private readonly model: THREE.Mesh
  private readonly velocity = new THREE.Vector3()
  private readonly forward = new THREE.Vector3()
  private readonly right = new THREE.Vector3()
  private readonly desiredVelocity = new THREE.Vector3()
  private readonly worldUp = new THREE.Vector3(0, 1, 0)

  /**
   * Create the player, add its placeholder model to the scene, and emit its spawn position.
   * @param engine The engine providing the scene, camera, and update loop.
   * @param cameraController The source of camera orientation and movement direction.
   */
  constructor(engine: Engine, cameraController: ThirdPersonCamera) {
    this.cameraController = cameraController

    const geometry = new THREE.CapsuleGeometry(0.5, 1.2)
    const material = new THREE.MeshStandardMaterial({ color: 0x00ff88 })
    this.model = new THREE.Mesh(geometry, material)
    this.model.position.set(0, 1, 0)
    engine.getScene().add(this.model)

    eventBus.emit('player:spawn', { position: this.model.position.clone() })
    engine.onUpdate((deltaTime) => this.update(deltaTime))
  }

  /** Current world position of the player. */
  get position(): THREE.Vector3 {
    return this.model.position
  }

  /** Current world orientation of the player. */
  get quaternion(): THREE.Quaternion {
    return this.model.quaternion
  }

  private update(deltaTime: number): void {
    this.model.rotation.y = this.cameraController.getYaw()
    this.cameraController.getForward(this.forward)
    this.right.crossVectors(this.forward, this.worldUp).normalize()

    this.desiredVelocity.set(0, 0, 0)
    if (input.isPressed('KeyW')) this.desiredVelocity.add(this.forward)
    if (input.isPressed('KeyS')) this.desiredVelocity.sub(this.forward)
    if (input.isPressed('KeyD')) this.desiredVelocity.add(this.right)
    if (input.isPressed('KeyA')) this.desiredVelocity.sub(this.right)

    if (this.desiredVelocity.lengthSq() > 0) {
      this.desiredVelocity.normalize().multiplyScalar(MOVE_SPEED)
    }

    this.velocity.x = THREE.MathUtils.damp(
      this.velocity.x,
      this.desiredVelocity.x,
      MOVEMENT_SMOOTHING,
      deltaTime,
    )
    this.velocity.z = THREE.MathUtils.damp(
      this.velocity.z,
      this.desiredVelocity.z,
      MOVEMENT_SMOOTHING,
      deltaTime,
    )

    this.model.position.x += this.velocity.x * deltaTime
    this.model.position.z += this.velocity.z * deltaTime
  }
}
