import * as THREE from 'three'
import { Engine } from '../core/Engine'
import { eventBus } from '../core/EventSystem'
import { buttonNames, input } from '../core/InputManager'
import type { PhysicsWorld } from '../systems/Physics'

const MOVE_SPEED = 5
const MOVEMENT_SMOOTHING = 8
const ROTATION_SMOOTHING = 8
const MOUSE_SENSITIVITY = 0.005
const GRAVITY = 20
const TERMINAL_FALL_SPEED = 30
const JUMP_SPEED = 6.6
const JUMP_BUFFER_TIME = 0.12
const COYOTE_TIME = 0.1
const SPAWN_POSITION = new THREE.Vector3(0, 1.15, 0)
// Matches the visible capsule (r=0.5, total height 2.2).
const CHARACTER_HALF_EXTENTS = new THREE.Vector3(0.5, 1.1, 0.5)

/**
 * Player placeholder with smoothed movement, gravity, and jumping, simulated at
 * the engine's fixed step against the static collision world.
 */
export class Player {
  private readonly physics: PhysicsWorld
  private readonly model: THREE.Mesh
  private readonly velocity = new THREE.Vector3()
  private readonly forward = new THREE.Vector3()
  private readonly right = new THREE.Vector3()
  private readonly targetVelocity = new THREE.Vector3()
  private readonly worldUp = new THREE.Vector3(0, 1, 0)
  private currentYaw = 0
  private targetYaw = 0
  private isGrounded = false
  private timeSinceGrounded = 0
  private jumpBufferTimer = 0
  private isDisposed = false
  private readonly unsubscribeJump: () => void
  private readonly unsubscribeMouseMove: () => void
  private readonly unsubscribeFixedUpdate: () => void
  private readonly unsubscribeUpdate: () => void

  /**
   * Create the player, add its placeholder model to the scene, and emit its spawn position.
   * @param engine The engine providing the scene, fixed-step loop, and update loop.
   * @param physics The collision world the player is simulated against.
   */
  constructor(engine: Engine, physics: PhysicsWorld) {
    this.physics = physics

    const geometry = new THREE.CapsuleGeometry(0.5, 1.2)
    const material = new THREE.MeshStandardMaterial({ color: 0x00ff88 })
    this.model = new THREE.Mesh(geometry, material)
    this.model.position.copy(SPAWN_POSITION)
    engine.getScene().add(this.model)

    this.unsubscribeMouseMove = eventBus.on('input:mouseMove', ({ deltaX, buttons }) => {
      if ((buttons & (1 << buttonNames.indexOf('right'))) !== 0) {
        this.targetYaw -= deltaX * MOUSE_SENSITIVITY
      }
    })

    this.unsubscribeJump = eventBus.on('input:keyDown', ({ code }) => {
      if (code === 'Space') {
        this.jumpBufferTimer = JUMP_BUFFER_TIME
      }
    })

    eventBus.emit('player:spawn', { position: this.model.position.clone() })
    this.unsubscribeFixedUpdate = engine.onFixedUpdate((deltaTime) => this.fixedUpdate(deltaTime))
    this.unsubscribeUpdate = engine.onUpdate(() => this.syncFacing())
  }

  /** Unsubscribe from input and loops, remove the model, and release its GPU resources. */
  dispose(): void {
    if (this.isDisposed) return

    this.unsubscribeJump()
    this.unsubscribeMouseMove()
    this.unsubscribeFixedUpdate()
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

  /** Whether the last simulation step found ground under the player's feet. */
  get grounded(): boolean {
    return this.isGrounded
  }

  /**
   * Run one fixed simulation step: gravity, input-driven horizontal velocity,
   * jump timers, and collision-resolved movement.
   */
  private fixedUpdate(deltaTime: number): void {
    if (this.isDisposed) return

    this.timeSinceGrounded += deltaTime
    if (this.jumpBufferTimer > 0) {
      this.jumpBufferTimer -= deltaTime
    }

    this.velocity.y = Math.max(this.velocity.y - GRAVITY * deltaTime, -TERMINAL_FALL_SPEED)

    this.currentYaw = THREE.MathUtils.damp(
      this.currentYaw,
      this.targetYaw,
      ROTATION_SMOOTHING,
      deltaTime,
    )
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

    this.velocity.x = THREE.MathUtils.damp(
      this.velocity.x,
      this.targetVelocity.x,
      MOVEMENT_SMOOTHING,
      deltaTime,
    )
    this.velocity.z = THREE.MathUtils.damp(
      this.velocity.z,
      this.targetVelocity.z,
      MOVEMENT_SMOOTHING,
      deltaTime,
    )

    // Consume a buffered jump while grounded or inside the coyote window left
    // by recently leaving ground; spend the window so one jump cannot chain.
    if (this.jumpBufferTimer > 0 && (this.isGrounded || this.timeSinceGrounded <= COYOTE_TIME)) {
      this.velocity.y = JUMP_SPEED
      this.jumpBufferTimer = 0
      this.timeSinceGrounded = COYOTE_TIME + 1
    }

    const contact = this.physics.moveCharacter(
      this.model.position,
      this.velocity,
      deltaTime,
      CHARACTER_HALF_EXTENTS,
    )
    if (contact.grounded) {
      this.timeSinceGrounded = 0
    }
    this.isGrounded = contact.grounded
  }

  /** Apply the simulated facing to the model once per rendered frame. */
  private syncFacing(): void {
    if (this.isDisposed) return

    this.model.rotation.y = this.currentYaw
  }
}
