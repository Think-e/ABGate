import * as THREE from 'three'

import { playerConfig } from '../config/player'
import { input, isActionKey } from '../core/InputManager'
import { yawForward, yawRight } from '../core/math'
import { eventBus } from '../events'
import type { PhysicsWorld } from '../systems/PhysicsWorld'
import { PlayerView } from './PlayerView'

/**
 * The player's movement-line events, declared by their emitter; the full
 * catalog is the aggregate in `src/events.ts`.
 */
export interface PlayerEvents {
  'player:spawned': { position: THREE.Vector3 }
  /**
   * The character transitioned from airborne to grounded; fall damage is
   * derived from `fallDistance`.
   */
  'player:landed': { fallDistance: number }
  /**
   * A wall removed more than the impact threshold of speed this step; raised
   * once per impact — a held key pressing into the wall keeps removing only a
   * damped residue, below the threshold, so it does not re-raise this. The
   * payload is the removed speed beyond that threshold: the amount both
   * reactions (camera shake, impact sound) scale with.
   */
  'player:hitWall': { excessSpeed: number }
  /**
   * The character launched into a jump this fixed step. Buffered jumps
   * (pressed slightly before landing) and coyote jumps (pressed shortly after
   * leaving ground) count; a press that never finds ground does not.
   */
  'player:jumped': Record<string, never>
}

/**
 * The player's simulation: smoothed movement, gravity, and jumping at the
 * fixed step against the block collision world, and the view state
 * (`PlayerView`) that the mouse and F5 drive — view mode, facing yaw, and
 * view pitch. Purely the fixed step and the state it advances; the rendered
 * half (the interpolated transform root, the mounted body, and the per-frame
 * projections the camera reads) is `PlayerRenderer`, which depends on this
 * state and follows `player:spawned` for teleports.
 */
export class Player {
  // The collision world the player runs against.
  private readonly physics: PhysicsWorld

  // The view state (mode, yaw, pitch) and the input driving it.
  private readonly viewValue = new PlayerView()

  // Simulation state: linear motion (velocity in world units per second,
  // position in world units).
  private readonly simVelocity = new THREE.Vector3()
  // The authoritative position (center of the collision cylinder) and its value
  // before the latest fixed step; the render line blends between the two.
  private readonly simPosition = new THREE.Vector3(...playerConfig.spawnPosition)
  private readonly previousSimPosition = new THREE.Vector3(...playerConfig.spawnPosition)

  // Simulation state: ground contact and jump timing, timed in seconds.
  // Whether the latest fixed step found ground under the character.
  private grounded = false
  // Time since the last grounded step. Allows a late jump (coyote time), which
  // then pushes the value past the window so it cannot be used twice.
  private timeSinceGrounded = 0
  // Time left on the latest jump press, so a press slightly before landing
  // still counts (jump buffering).
  private jumpBufferTimer = 0

  // Simulation state: fall damage. The highest feet height since the last
  // grounded step; landing compares it against the feet height to get the
  // fall distance (a jump arc counts, so jumps off ledges drop farther).
  private peakFeetY = playerConfig.spawnPosition[1] - playerConfig.characterShape.halfHeight
  // Fall distance of the latest landing, handed to the visible body through
  // the frame snapshot (the landing hold scales with it).
  private landingFallDistanceValue = 0

  // Reusable vectors, so the simulation does not allocate per step.
  // Overwritten every step: unit vectors along the current facing.
  private readonly scratchForward = new THREE.Vector3()
  private readonly scratchRight = new THREE.Vector3()
  // Overwritten every step: the horizontal velocity the input asks for, before
  // smoothing.
  private readonly scratchTargetVelocity = new THREE.Vector3()

  // Function that removes this player's input subscription.
  private readonly unsubscribeKeyDown: () => void

  // Set by dispose(); the step checks it in case the composition root's
  // pipeline still runs it once.
  private isDisposed = false

  /**
   * Create the player. It subscribes to no loop itself: the composition
   * root's fixed-step pipeline (see `createGame`) drives `fixedUpdate`, and
   * the render line follows `player:spawned` for the teleports `spawn()`
   * announces.
   * @param physics The collision world the player is simulated against.
   */
  constructor(physics: PhysicsWorld) {
    this.physics = physics

    this.unsubscribeKeyDown = eventBus.on('input:keyDown', ({ code }) => {
      if (isActionKey(code, 'jump')) {
        this.jumpBufferTimer = playerConfig.jumpBufferSeconds
      }
    })
  }

  /**
   * Place the player at `position` (defaulting to the fallback spawn point),
   * reset its view to `yaw` (default 0) and the current view mode's default
   * pitch, zero velocity, and announce the new position through
   * `player:spawned` — the render line follows it by placing the root and
   * resetting the body, so a teleport never streaks the blend.
   */
  spawn(position?: THREE.Vector3, yaw = 0): void {
    if (this.isDisposed) return

    const target = position ?? new THREE.Vector3(...playerConfig.spawnPosition)
    // Reset the history too, so blending cannot streak across the teleport.
    this.simPosition.copy(target)
    this.previousSimPosition.copy(target)
    this.simVelocity.set(0, 0, 0)
    this.grounded = false
    this.timeSinceGrounded = 0
    this.jumpBufferTimer = 0
    this.peakFeetY = target.y - playerConfig.characterShape.halfHeight
    this.view.reset(yaw)
    eventBus.emit('player:spawned', { position: this.simPosition.clone() })
  }

  /** Unsubscribe this player's and the view's input handling. */
  dispose(): void {
    if (this.isDisposed) return

    this.isDisposed = true
    this.unsubscribeKeyDown()
    this.viewValue.dispose()
  }

  /** The view state this player simulates (mode, yaw, pitch endpoints). */
  get view(): PlayerView {
    return this.viewValue
  }

  /**
   * The authoritative simulation position (center of the collision cylinder);
   * fixed-step logic reads this, not the rendered position.
   */
  get simulationPosition(): THREE.Vector3 {
    return this.simPosition
  }

  /**
   * The simulation position before the latest fixed step; the render line
   * blends between the two. Read-only — mutating it would corrupt the blend.
   */
  get previousSimulationPosition(): THREE.Vector3 {
    return this.previousSimPosition
  }

  /**
   * The simulation position's feet height — the cylinder's center minus its
   * half height; the level's fall-death line is compared against this.
   */
  get feetY(): number {
    return this.simPosition.y - playerConfig.characterShape.halfHeight
  }

  /** The authoritative simulation facing yaw, in radians, wrapped to [-π, π). */
  get simulationYaw(): number {
    return this.viewValue.currentYaw
  }

  /** Whether the last simulation step found ground under the player's feet. */
  get isGrounded(): boolean {
    return this.grounded
  }

  /** Current velocity of the simulation state, in world units per second. */
  get velocity(): THREE.Vector3 {
    return this.simVelocity
  }

  /**
   * Fall distance of the latest landing; the render line hands it to the
   * visible body through the frame snapshot (the landing hold scales with it).
   */
  get landingFallDistance(): number {
    return this.landingFallDistanceValue
  }

  /**
   * Run one fixed simulation step: gravity, input-driven horizontal velocity,
   * jump timers, and collision-resolved movement. Driven by the composition
   * root's fixed-step pipeline (see `createGame`), after the block-dynamics
   * step so the character moves against settled blocks.
   */
  fixedUpdate(deltaTime: number): void {
    if (this.isDisposed) return

    // Remember the last state so rendering can blend toward the new one below.
    this.previousSimPosition.copy(this.simPosition)
    this.timeSinceGrounded += deltaTime
    if (this.jumpBufferTimer > 0) {
      this.jumpBufferTimer -= deltaTime
    }

    this.simVelocity.y = Math.max(
      this.simVelocity.y - playerConfig.gravityPerSecondSquared * deltaTime,
      -playerConfig.terminalFallSpeed,
    )

    // The view damps toward its mouse-driven targets before the step moves,
    // so the movement direction reads the facing this step settles on.
    this.viewValue.fixedUpdate(deltaTime)
    yawForward(this.viewValue.currentYaw, this.scratchForward)
    yawRight(this.viewValue.currentYaw, this.scratchRight)

    this.scratchTargetVelocity.set(0, 0, 0)
    if (input.isActionPressed('moveForward')) this.scratchTargetVelocity.add(this.scratchForward)
    if (input.isActionPressed('moveBackward')) this.scratchTargetVelocity.sub(this.scratchForward)
    if (input.isActionPressed('moveRight')) this.scratchTargetVelocity.add(this.scratchRight)
    if (input.isActionPressed('moveLeft')) this.scratchTargetVelocity.sub(this.scratchRight)

    if (this.scratchTargetVelocity.lengthSq() > 0) {
      this.scratchTargetVelocity.normalize().multiplyScalar(playerConfig.moveSpeed)
    }

    this.simVelocity.x = THREE.MathUtils.damp(
      this.simVelocity.x,
      this.scratchTargetVelocity.x,
      playerConfig.movementSmoothingPerSecond,
      deltaTime,
    )
    this.simVelocity.z = THREE.MathUtils.damp(
      this.simVelocity.z,
      this.scratchTargetVelocity.z,
      playerConfig.movementSmoothingPerSecond,
      deltaTime,
    )

    // Consume a buffered jump while grounded or inside the coyote window left
    // by recently leaving ground; spend the window so one jump cannot chain.
    if (
      this.jumpBufferTimer > 0 &&
      (this.grounded || this.timeSinceGrounded <= playerConfig.coyoteSeconds)
    ) {
      this.simVelocity.y = playerConfig.jumpSpeed
      this.jumpBufferTimer = 0
      this.timeSinceGrounded = playerConfig.coyoteSeconds + 1
      eventBus.emit('player:jumped', {})
    }

    const contact = this.physics.moveCharacter(
      this.simPosition,
      this.simVelocity,
      deltaTime,
      playerConfig.characterShape,
    )
    if (contact.grounded) {
      this.timeSinceGrounded = 0
    }
    // One impact per wall hit: only the first step into a wall removes near
    // full speed — afterwards the damped key re-applies a small residue the
    // threshold ignores, so pushing along the wall stays silent. The payload
    // is the removed speed beyond the threshold: the amount every reaction
    // (shake, sound) scales with.
    if (contact.wallSpeed > playerConfig.wallHitMinSpeed) {
      eventBus.emit('player:hitWall', {
        excessSpeed: contact.wallSpeed - playerConfig.wallHitMinSpeed,
      })
    }

    // Track the fall for damage: the peak covers the whole airborne phase, so
    // the reported distance includes any jump arc on the way down.
    const feetY = this.simPosition.y - playerConfig.characterShape.halfHeight
    if (contact.grounded) {
      if (!this.grounded) {
        const fallDistance = this.peakFeetY - feetY
        this.landingFallDistanceValue = fallDistance
        if (fallDistance > 1e-6) {
          eventBus.emit('player:landed', { fallDistance })
        }
      }
      this.peakFeetY = feetY
    } else {
      this.peakFeetY = Math.max(this.peakFeetY, feetY)
    }
    this.grounded = contact.grounded
  }
}
