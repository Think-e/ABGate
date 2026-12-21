import * as THREE from 'three'

import type { ViewMode } from '../config/camera'
import type { ViewPitchSpec } from '../config/player'
import { playerConfig } from '../config/player'
import type { Engine } from '../core/Engine'
import { eventBus } from '../core/EventBus'
import { input, isActionKey, MouseButton } from '../core/InputManager'
import { wrapAngle, yawForward, yawRight } from '../core/math'
import type { PhysicsWorld } from '../systems/PhysicsWorld'
import { CapsuleBody } from './character/CapsuleBody'
import type { CharacterBody } from './character/CharacterBody'

/**
 * Player character with smoothed movement, gravity, and jumping, simulated at
 * the engine's fixed step against the block collision world. Owns the view
 * mode (third person orbit or first person eye, F5 toggles) and the view
 * angles (facing yaw and view pitch) that the camera follows, and mounts a
 * swappable `CharacterBody` under a render-interpolated transform root.
 */
export class Player {
  // The engine loops and collision world the player runs against, plus the
  // transform root and visible body it owns.
  private readonly engine: Engine
  private readonly physics: PhysicsWorld
  // The root's transform is the blended render state, written by the
  // constructor, spawn(), and update() only; the simulation never touches it.
  private readonly root: THREE.Group
  // Visible body mounted under `root`, replaceable at runtime through setBody().
  private body: CharacterBody

  // Simulation state: linear motion (velocity in world units per second,
  // position in world units).
  private readonly simVelocity = new THREE.Vector3()
  // The authoritative position (center of the collision cylinder) and its value
  // before the latest fixed step; update() blends between the two.
  private readonly simPosition = new THREE.Vector3(...playerConfig.spawnPosition)
  private readonly previousSimPosition = new THREE.Vector3(...playerConfig.spawnPosition)

  // Simulation state: view angles in radians, where yaw 0 looks down -Z and
  // positive pitch looks down from above.
  private currentYaw = 0
  // currentYaw before the latest fixed step, saved for blending.
  private previousYaw = 0
  // The facing requested through mouse input; currentYaw damps toward it.
  private targetYaw = 0
  private currentPitch = playerConfig.views.thirdPerson.initialPitchRadians
  // currentPitch before the latest fixed step, saved for blending.
  private previousPitch = playerConfig.views.thirdPerson.initialPitchRadians
  // The pitch requested through mouse input; currentPitch damps toward it.
  private targetPitch = playerConfig.views.thirdPerson.initialPitchRadians
  // The view mode: the camera reads it each frame; the view spec (pitch
  // limits and spawn pitch) and the visible body's visibility follow it.
  private viewModeValue: ViewMode = 'thirdPerson'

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
  private landingFallDistance = 0

  // Reusable vectors, so the simulation does not allocate per step.
  // Overwritten every step: unit vectors along the current facing.
  private readonly scratchForward = new THREE.Vector3()
  private readonly scratchRight = new THREE.Vector3()
  // Overwritten every step: the horizontal velocity the input asks for, before
  // smoothing.
  private readonly scratchTargetVelocity = new THREE.Vector3()
  // Reusable render-frame snapshot passed to body.update(), so rendering does
  // not allocate and a body cannot mutate `simVelocity`.
  private readonly frameVelocity = new THREE.Vector3()
  private readonly frameState: {
    velocity: THREE.Vector3
    facingYaw: number
    grounded: boolean
    landingFallDistance: number
    paused: boolean
    heldBlock: boolean
    heldBlockCenter: THREE.Vector3
  } = {
    velocity: this.frameVelocity,
    facingYaw: 0,
    grounded: false,
    landingFallDistance: 0,
    paused: false,
    heldBlock: false,
    heldBlockCenter: new THREE.Vector3(),
  }
  // Where the held block's center comes from each render frame; `createGame`
  // wires it to the manipulation system's selection. Null (the default, and
  // in tests) means no block source, so bodies never see a held block.
  private heldBlockSource: (() => { readonly position: THREE.Vector3 } | null) | null = null

  // Functions that remove this player's input subscriptions.
  private readonly unsubscribeKeyDown: () => void
  private readonly unsubscribeMouseMove: () => void

  // Set by dispose(); the step and the frame callback check it in case the
  // composition root's pipeline still runs them once.
  private isDisposed = false

  /**
   * Create the player and add its transform root (with the default capsule
   * body unless overridden) to the scene. The player subscribes to neither
   * loop itself: the composition root's pipelines (see `createGame`) drive
   * `fixedUpdate` and `update`.
   * @param engine The engine providing the scene, the render blend fraction, and the pause flag.
   * @param physics The collision world the player is simulated against.
   * @param body Initial visible body; defaults to a green capsule matching `characterShape`.
   */
  constructor(
    engine: Engine,
    physics: PhysicsWorld,
    body: CharacterBody = new CapsuleBody(playerConfig.characterShape),
  ) {
    this.engine = engine
    this.physics = physics

    this.root = new THREE.Group()
    this.root.position.set(...playerConfig.spawnPosition)
    this.body = body
    this.root.add(this.body.object)
    engine.getScene().add(this.root)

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
      if (isActionKey(code, 'jump')) {
        this.jumpBufferTimer = playerConfig.jumpBufferSeconds
      } else if (isActionKey(code, 'toggleViewMode')) {
        this.setViewMode(this.viewModeValue === 'firstPerson' ? 'thirdPerson' : 'firstPerson')
      }
    })
  }

  /**
   * Replace the visible body mounted under the player's root. Detaches and
   * disposes the previous body; if the player is already disposed, the
   * incoming body is detached and disposed right away instead of being mounted.
   */
  setBody(body: CharacterBody): void {
    if (this.isDisposed) {
      body.object.removeFromParent()
      body.dispose()
      return
    }
    if (body === this.body) return

    const previous = this.body
    previous.object.removeFromParent()
    this.body = body
    this.root.add(body.object)
    previous.dispose()
    // The view mode hides the body in first person; a replacement follows it.
    body.object.visible = this.viewModeValue === 'thirdPerson'
  }

  /**
   * Provide the per-frame source of the currently held block (or null when
   * nothing is held, including when passing null to clear). The composition
   * root (`createGame`) wires it to the manipulation system's selection;
   * bodies read it through their frame state.
   */
  setHeldBlockSource(source: (() => { readonly position: THREE.Vector3 } | null) | null): void {
    this.heldBlockSource = source
  }

  /**
   * Switch the view mode. The view pitch clamps into the new mode's range —
   * entering first person never moves it, leaving it can, because first
   * person looks further up than the third person orbit — and the visible
   * body hides while in first person. The mode survives spawn(), so the
   * choice carries across deaths and level loads.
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
    this.currentPitch = THREE.MathUtils.clamp(
      this.currentPitch,
      spec.minPitchRadians,
      spec.maxPitchRadians,
    )
    this.body.object.visible = mode === 'thirdPerson'
  }

  /**
   * Place the player at `position` (defaulting to the fallback spawn point),
   * reset its view to `yaw` (default 0) and the current view mode's default
   * pitch, zero velocity, reset the visible body, and announce the new
   * position through `player:spawned`.
   */
  spawn(position?: THREE.Vector3, yaw = 0): void {
    if (this.isDisposed) return

    const target = position ?? new THREE.Vector3(...playerConfig.spawnPosition)
    // Reset the history too, so blending cannot streak across the teleport.
    this.simPosition.copy(target)
    this.previousSimPosition.copy(target)
    this.root.position.copy(target)
    this.simVelocity.set(0, 0, 0)
    this.grounded = false
    this.timeSinceGrounded = 0
    this.jumpBufferTimer = 0
    this.peakFeetY = target.y - playerConfig.characterShape.halfHeight
    const wrapped = wrapAngle(yaw)
    this.currentYaw = wrapped
    this.previousYaw = wrapped
    this.targetYaw = wrapped
    const initialPitch = this.viewSpec.initialPitchRadians
    this.currentPitch = initialPitch
    this.previousPitch = initialPitch
    this.targetPitch = initialPitch
    this.root.rotation.y = wrapped
    this.body.reset()
    eventBus.emit('player:spawned', { position: this.root.position.clone() })
  }

  /** Unsubscribe from input, remove the root and body, and release GPU resources. */
  dispose(): void {
    if (this.isDisposed) return

    this.isDisposed = true
    this.unsubscribeKeyDown()
    this.unsubscribeMouseMove()
    this.body.object.removeFromParent()
    this.root.removeFromParent()
    this.body.dispose()
  }

  /** Current world position of the player. */
  get position(): THREE.Vector3 {
    return this.root.position
  }

  /**
   * Horizontal orientation blended for the current render frame, in radians,
   * wrapped to [-π, π).
   */
  get facingYaw(): number {
    return wrapAngle(
      THREE.MathUtils.lerp(this.previousYaw, this.currentYaw, this.engine.fixedAlpha),
    )
  }

  /** Vertical view angle blended for the current render frame, in radians. */
  get viewPitch(): number {
    return THREE.MathUtils.lerp(this.previousPitch, this.currentPitch, this.engine.fixedAlpha)
  }

  /** The current view mode; the camera reads it every frame. */
  get viewMode(): ViewMode {
    return this.viewModeValue
  }

  /** The current mode's view spec: pitch limits and spawn pitch. */
  private get viewSpec(): ViewPitchSpec {
    return playerConfig.views[this.viewModeValue]
  }

  /** The authoritative simulation position; fixed-step logic reads this, not `position`. */
  get simulationPosition(): THREE.Vector3 {
    return this.simPosition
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
    return this.currentYaw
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
   * Run one fixed simulation step: gravity, input-driven horizontal velocity,
   * jump timers, and collision-resolved movement. Driven by the composition
   * root's fixed-step pipeline (see `createGame`), after the block-dynamics
   * step so the character moves against settled blocks.
   */
  fixedUpdate(deltaTime: number): void {
    if (this.isDisposed) return

    // Remember the last state so rendering can blend toward the new one below.
    this.previousSimPosition.copy(this.simPosition)
    this.previousYaw = this.currentYaw
    this.previousPitch = this.currentPitch
    this.timeSinceGrounded += deltaTime
    if (this.jumpBufferTimer > 0) {
      this.jumpBufferTimer -= deltaTime
    }

    this.simVelocity.y = Math.max(
      this.simVelocity.y - playerConfig.gravityPerSecondSquared * deltaTime,
      -playerConfig.terminalFallSpeed,
    )

    // Chase the yaw target along the shortest arc so the wrapped view angle
    // never swings the long way around, and keep the blend endpoints on that
    // same short arc.
    this.targetYaw = this.currentYaw + wrapAngle(this.targetYaw - this.currentYaw)
    this.currentYaw = wrapAngle(
      THREE.MathUtils.damp(
        this.currentYaw,
        this.targetYaw,
        playerConfig.viewSmoothingPerSecond,
        deltaTime,
      ),
    )
    this.previousYaw = this.currentYaw - wrapAngle(this.currentYaw - this.previousYaw)
    this.currentPitch = THREE.MathUtils.damp(
      this.currentPitch,
      this.targetPitch,
      playerConfig.viewSmoothingPerSecond,
      deltaTime,
    )
    yawForward(this.currentYaw, this.scratchForward)
    yawRight(this.currentYaw, this.scratchRight)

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
        this.landingFallDistance = fallDistance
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

  /**
   * Blend the last two simulation states into the root, then update the
   * visible body. Driven by the composition root's per-frame pipeline (see
   * `createGame`), before the camera pose reads the blended transform.
   */
  update(deltaTime: number): void {
    if (this.isDisposed) return

    const alpha = this.engine.fixedAlpha
    this.root.position.lerpVectors(this.previousSimPosition, this.simPosition, alpha)
    const renderedYaw = THREE.MathUtils.lerp(this.previousYaw, this.currentYaw, alpha)
    this.root.rotation.y = renderedYaw

    this.frameVelocity.copy(this.simVelocity)
    this.frameState.facingYaw = wrapAngle(renderedYaw)
    this.frameState.grounded = this.grounded
    this.frameState.landingFallDistance = this.landingFallDistance
    this.frameState.paused = this.engine.isSimulationPaused
    const heldBlock = this.heldBlockSource?.() ?? null
    this.frameState.heldBlock = heldBlock !== null
    if (heldBlock) {
      // Copy: the block's live position is simulation state a body must not
      // retain (the interface doc forbids retaining frame-state references).
      this.frameState.heldBlockCenter.copy(heldBlock.position)
    }
    this.body.update(deltaTime, this.frameState)
  }
}
