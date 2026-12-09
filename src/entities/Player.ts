import * as THREE from 'three'
import { Engine } from '../core/Engine'
import { eventBus } from '../core/EventSystem'
import { input, isActionKey, MouseButton } from '../core/InputManager'
import type { CharacterShape, PhysicsWorld } from '../systems/Physics'

// Tuning constants, grouped by the concern they shape.

// Horizontal movement.
// Target walking speed, in world units per second.
const MOVE_SPEED = 5
// How fast velocity approaches the input direction, as exponential damping.
const MOVEMENT_SMOOTHING = 8

// View angles, driven by the mouse and followed by the third person camera.
// Radians of view angle per pixel of right-drag movement.
const MOUSE_SENSITIVITY = 0.005
// How fast yaw and pitch damp toward the mouse-driven targets.
const VIEW_SMOOTHING = 8
// Initial view pitch: looking down along the camera's default orbit (3 up over 6 back).
const INITIAL_PITCH = Math.atan2(3, 6)
// How far the view can tilt: negative looks up, positive looks down, in radians.
const MIN_PITCH = THREE.MathUtils.degToRad(-30)
const MAX_PITCH = THREE.MathUtils.degToRad(60)
// One full turn, for wrapping the yaw.
const TWO_PI = Math.PI * 2

// Gravity and jumping.
// Downward acceleration, in world units per second squared.
const GRAVITY = 20
// Fall speed cap, in world units per second.
const TERMINAL_FALL_SPEED = 30
// Upward launch speed of a jump, in world units per second.
const JUMP_SPEED = 6.6
// Window after a jump press, in seconds, in which landing still triggers it.
const JUMP_BUFFER_TIME = 0.12
// Window after leaving ground, in seconds, in which a jump is still allowed.
const COYOTE_TIME = 0.1

// Spawn point and collision shape.
// World position the player occupies on spawn.
const SPAWN_POSITION = new THREE.Vector3(0, 1.15, 0)
// Matches the visible capsule (r=0.5, total height 2.2).
const CHARACTER_SHAPE: CharacterShape = { radius: 0.5, halfHeight: 1.1 }

/** Wrap an angle into [-π, π), the half-open range the view yaw is kept inside. */
function wrapAngle(angle: number): number {
  return THREE.MathUtils.euclideanModulo(angle + Math.PI, TWO_PI) - Math.PI
}

/**
 * Player placeholder with smoothed movement, gravity, and jumping, simulated at
 * the engine's fixed step against the block collision world. Also owns the
 * view angles (facing yaw and view pitch) that the third person camera follows.
 */
export class Player {
  // The engine loops and collision world the player runs against, and the
  // visible model it owns.
  private readonly engine: Engine
  private readonly physics: PhysicsWorld
  // The model's transform is the blended render state, written by the
  // constructor, spawn(), and syncRender() only; the simulation never touches it.
  private readonly model: THREE.Mesh

  // Simulation state: linear motion (velocity in world units per second,
  // position in world units).
  private readonly simVelocity = new THREE.Vector3()
  // The authoritative position (center of the collision cylinder) and its value
  // before the latest fixed step; syncRender() blends between the two.
  private readonly simPosition = SPAWN_POSITION.clone()
  private readonly previousSimPosition = SPAWN_POSITION.clone()

  // Simulation state: view angles in radians, where yaw 0 looks down -Z and
  // positive pitch looks down from above.
  private currentYaw = 0
  // currentYaw before the latest fixed step, saved for blending.
  private previousYaw = 0
  // The facing requested through mouse input; currentYaw damps toward it.
  private targetYaw = 0
  private currentPitch = INITIAL_PITCH
  // currentPitch before the latest fixed step, saved for blending.
  private previousPitch = INITIAL_PITCH
  // The pitch requested through mouse input; currentPitch damps toward it.
  private targetPitch = INITIAL_PITCH

  // Simulation state: ground contact and jump timing, timed in seconds.
  // Whether the latest fixed step found ground under the character.
  private isGrounded = false
  // Time since the last grounded step. Allows a late jump (coyote time), which
  // then pushes the value past the window so it cannot be used twice.
  private timeSinceGrounded = 0
  // Time left on the latest jump press, so a press slightly before landing
  // still counts (jump buffering).
  private jumpBufferTimer = 0

  // Simulation state: fall damage. The highest feet height since the last
  // grounded step; landing compares it against the feet height to get the
  // fall distance (a jump arc counts, so jumps off ledges drop farther).
  private peakFeetY = SPAWN_POSITION.y - CHARACTER_SHAPE.halfHeight

  // Reusable vectors, so the simulation does not allocate per step.
  // Overwritten every step: unit vectors along the current facing.
  private readonly forward = new THREE.Vector3()
  private readonly right = new THREE.Vector3()
  // Overwritten every step: the horizontal velocity the input asks for, before
  // smoothing.
  private readonly targetVelocity = new THREE.Vector3()
  // Constant up axis, used to derive `right` from `forward`.
  private readonly worldUp = new THREE.Vector3(0, 1, 0)

  // Functions that remove this player's input and loop subscriptions.
  private readonly unsubscribeJump: () => void
  private readonly unsubscribeMouseMove: () => void
  private readonly unsubscribeFixedUpdate: () => void
  private readonly unsubscribeUpdate: () => void

  // Set by dispose(); the loop callbacks check it in case one is still queued
  // for the current frame.
  private isDisposed = false

  /**
   * Create the player and add its placeholder model to the scene.
   * @param engine The engine providing the scene, fixed-step loop, and update loop.
   * @param physics The collision world the player is simulated against.
   */
  constructor(engine: Engine, physics: PhysicsWorld) {
    this.engine = engine
    this.physics = physics

    // 8 cap × 32 radial segments: the defaults (4 × 8) read as an octagonal
    // model and cast an octagonal shadow.
    const geometry = new THREE.CapsuleGeometry(0.5, 1.2, 8, 32)
    const material = new THREE.MeshStandardMaterial({ color: 0x00ff88 })
    this.model = new THREE.Mesh(geometry, material)
    this.model.position.copy(SPAWN_POSITION)
    this.model.castShadow = true
    this.model.receiveShadow = true
    engine.getScene().add(this.model)

    this.unsubscribeMouseMove = eventBus.on('input:mouseMove', ({ deltaX, deltaY }) => {
      if (!input.isButtonDown(MouseButton.Right)) return

      this.targetYaw -= deltaX * MOUSE_SENSITIVITY
      this.targetPitch = THREE.MathUtils.clamp(
        this.targetPitch + deltaY * MOUSE_SENSITIVITY,
        MIN_PITCH,
        MAX_PITCH,
      )
    })

    this.unsubscribeJump = eventBus.on('input:keyDown', ({ code }) => {
      if (isActionKey(code, 'jump')) {
        this.jumpBufferTimer = JUMP_BUFFER_TIME
      }
    })

    this.unsubscribeFixedUpdate = engine.onFixedUpdate((deltaTime) => this.fixedUpdate(deltaTime))
    this.unsubscribeUpdate = engine.onUpdate(() => this.syncRender())
  }

  /**
   * Place the player at `position` (defaulting to the fallback spawn point),
   * optionally reset its view yaw and pitch, zero velocity, and announce the
   * position. Call after all systems are wired up, so `player:spawn` listeners
   * exist.
   */
  spawn(position?: THREE.Vector3, yaw?: number): void {
    if (this.isDisposed) return

    const target = position ?? SPAWN_POSITION
    // Reset the history too, so blending cannot streak across the teleport.
    this.simPosition.copy(target)
    this.previousSimPosition.copy(target)
    this.model.position.copy(target)
    this.simVelocity.set(0, 0, 0)
    this.isGrounded = false
    this.timeSinceGrounded = 0
    this.jumpBufferTimer = 0
    this.peakFeetY = target.y - CHARACTER_SHAPE.halfHeight
    if (yaw !== undefined) {
      const wrapped = wrapAngle(yaw)
      this.currentYaw = wrapped
      this.previousYaw = wrapped
      this.targetYaw = wrapped
      this.currentPitch = INITIAL_PITCH
      this.previousPitch = INITIAL_PITCH
      this.targetPitch = INITIAL_PITCH
      this.model.rotation.y = wrapped
    }
    eventBus.emit('player:spawn', { position: this.model.position.clone() })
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

  /** Horizontal orientation blended for the current render frame, in radians, wrapped to [-π, π). */
  get facingYaw(): number {
    return wrapAngle(
      THREE.MathUtils.lerp(this.previousYaw, this.currentYaw, this.engine.fixedAlpha),
    )
  }

  /** Vertical view angle blended for the current render frame, in radians. */
  get viewPitch(): number {
    return THREE.MathUtils.lerp(this.previousPitch, this.currentPitch, this.engine.fixedAlpha)
  }

  /** The authoritative simulation position; fixed-step logic reads this, not `position`. */
  get simulationPosition(): THREE.Vector3 {
    return this.simPosition
  }

  /** The authoritative simulation facing yaw, in radians, wrapped to [-π, π). */
  get simulationYaw(): number {
    return this.currentYaw
  }

  /** Whether the last simulation step found ground under the player's feet. */
  get grounded(): boolean {
    return this.isGrounded
  }

  /** Current velocity of the simulation state, in world units per second. */
  get velocity(): THREE.Vector3 {
    return this.simVelocity
  }

  /**
   * Run one fixed simulation step: gravity, input-driven horizontal velocity,
   * jump timers, and collision-resolved movement.
   */
  private fixedUpdate(deltaTime: number): void {
    if (this.isDisposed) return

    // Remember the last state so rendering can blend toward the new one below.
    this.previousSimPosition.copy(this.simPosition)
    this.previousYaw = this.currentYaw
    this.previousPitch = this.currentPitch
    this.timeSinceGrounded += deltaTime
    if (this.jumpBufferTimer > 0) {
      this.jumpBufferTimer -= deltaTime
    }

    this.simVelocity.y = Math.max(this.simVelocity.y - GRAVITY * deltaTime, -TERMINAL_FALL_SPEED)

    // Chase the yaw target along the shortest arc so the wrapped view angle
    // never swings the long way around, and keep the blend endpoints on that
    // same short arc.
    this.targetYaw = this.currentYaw + wrapAngle(this.targetYaw - this.currentYaw)
    this.currentYaw = wrapAngle(
      THREE.MathUtils.damp(this.currentYaw, this.targetYaw, VIEW_SMOOTHING, deltaTime),
    )
    this.previousYaw = this.currentYaw - wrapAngle(this.currentYaw - this.previousYaw)
    this.currentPitch = THREE.MathUtils.damp(
      this.currentPitch,
      this.targetPitch,
      VIEW_SMOOTHING,
      deltaTime,
    )
    this.forward.set(-Math.sin(this.currentYaw), 0, -Math.cos(this.currentYaw))
    this.right.crossVectors(this.forward, this.worldUp).normalize()

    this.targetVelocity.set(0, 0, 0)
    if (input.isActionPressed('moveForward')) this.targetVelocity.add(this.forward)
    if (input.isActionPressed('moveBackward')) this.targetVelocity.sub(this.forward)
    if (input.isActionPressed('moveRight')) this.targetVelocity.add(this.right)
    if (input.isActionPressed('moveLeft')) this.targetVelocity.sub(this.right)

    if (this.targetVelocity.lengthSq() > 0) {
      this.targetVelocity.normalize().multiplyScalar(MOVE_SPEED)
    }

    this.simVelocity.x = THREE.MathUtils.damp(
      this.simVelocity.x,
      this.targetVelocity.x,
      MOVEMENT_SMOOTHING,
      deltaTime,
    )
    this.simVelocity.z = THREE.MathUtils.damp(
      this.simVelocity.z,
      this.targetVelocity.z,
      MOVEMENT_SMOOTHING,
      deltaTime,
    )

    // Consume a buffered jump while grounded or inside the coyote window left
    // by recently leaving ground; spend the window so one jump cannot chain.
    if (this.jumpBufferTimer > 0 && (this.isGrounded || this.timeSinceGrounded <= COYOTE_TIME)) {
      this.simVelocity.y = JUMP_SPEED
      this.jumpBufferTimer = 0
      this.timeSinceGrounded = COYOTE_TIME + 1
    }

    const contact = this.physics.moveCharacter(
      this.simPosition,
      this.simVelocity,
      deltaTime,
      CHARACTER_SHAPE,
    )
    if (contact.grounded) {
      this.timeSinceGrounded = 0
    }

    // Track the fall for damage: the peak covers the whole airborne phase, so
    // the reported distance includes any jump arc on the way down.
    const feetY = this.simPosition.y - CHARACTER_SHAPE.halfHeight
    if (contact.grounded) {
      if (!this.isGrounded) {
        const fallDistance = this.peakFeetY - feetY
        if (fallDistance > 1e-6) {
          eventBus.emit('player:landed', { fallDistance })
        }
      }
      this.peakFeetY = feetY
    } else {
      this.peakFeetY = Math.max(this.peakFeetY, feetY)
    }
    this.isGrounded = contact.grounded
  }

  /** Blend the last two simulation states into the mesh once per rendered frame. */
  private syncRender(): void {
    if (this.isDisposed) return

    const alpha = this.engine.fixedAlpha
    this.model.position.lerpVectors(this.previousSimPosition, this.simPosition, alpha)
    this.model.rotation.y = THREE.MathUtils.lerp(this.previousYaw, this.currentYaw, alpha)
  }
}
