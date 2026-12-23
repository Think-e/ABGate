import * as THREE from 'three'

import type { ViewMode } from '../config/camera'
import { playerConfig } from '../config/player'
import type { Engine } from '../core/Engine'
import { eventBus } from '../core/EventBus'
import { wrapAngle } from '../core/math'
import { CapsuleBody } from './character/CapsuleBody'
import type { CharacterBody, MutableCharacterFrameState } from './character/CharacterBody'
import type { Player } from './Player'
import type { PlayerView } from './PlayerView'

/**
 * The player's rendering line: it owns the transform root and the mounted
 * `CharacterBody`, and per frame it projects the player's simulation state —
 * blending the last two fixed-step positions and view angles into the root,
 * following the view mode with the body's visibility, and handing the body its
 * read-only frame snapshot. The camera poses read the rendered pose through
 * this class (see `CameraTarget` in PlayerCamera.ts): the blended position,
 * facing yaw, and view pitch, plus the view mode the camera driver dispatches
 * on. It follows `player:spawned` (emitted by `Player.spawn`) by placing the
 * root at the spawn pose and resetting the body, so a teleport never streaks
 * the blend. It subscribes to no loop itself: the composition root's
 * per-frame pipeline (see `createGame`) drives `update`.
 */
export class PlayerRenderer {
  private readonly engine: Engine
  private readonly player: Player
  // The view state the player simulates; its endpoints blend into the pose.
  private readonly view: PlayerView
  // The root's transform is the blended render state, written by the
  // constructor, the spawned handler, and update() only; the simulation never
  // touches it.
  private readonly root: THREE.Group
  // Visible body mounted under `root`, replaceable at runtime through setBody().
  private body: CharacterBody
  // Reusable render-frame snapshot passed to body.update(), so rendering does
  // not allocate and a body cannot mutate the simulation's velocity. The
  // writable twin keeps this overwritable in place; bodies only ever see
  // `CharacterFrameState`.
  private readonly frameVelocity = new THREE.Vector3()
  private readonly frameState: MutableCharacterFrameState = {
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

  // Function that removes the spawned subscription.
  private readonly unsubscribeSpawned: () => void

  // Set by dispose(); the frame callback and setBody() check it in case the
  // composition root's pipeline still runs them once.
  private isDisposed = false

  /**
   * Create the renderer and mount the default capsule body under a new root
   * in the scene.
   * @param engine The engine providing the scene, the render blend fraction, and the pause flag.
   * @param player The simulation whose state is projected each frame.
   */
  constructor(engine: Engine, player: Player) {
    this.engine = engine
    this.player = player
    this.view = player.view

    this.root = new THREE.Group()
    this.root.position.set(...playerConfig.spawnPosition)
    this.body = new CapsuleBody(playerConfig.characterShape)
    this.root.add(this.body.object)
    engine.getScene().add(this.root)

    // The simulation announces a teleport through `player:spawned`; placing
    // the root and resetting the body here keeps the drawn frame from
    // streaking across the level and the body from carrying its old pose.
    this.unsubscribeSpawned = eventBus.on('player:spawned', ({ position }) => {
      this.root.position.copy(position)
      this.root.rotation.y = this.view.currentYaw
      this.body.reset()
    })
  }

  /** Current world position of the player — the blended render transform. */
  get position(): THREE.Vector3 {
    return this.root.position
  }

  /**
   * Horizontal orientation blended for the current render frame, in radians,
   * wrapped to [-π, π).
   */
  get facingYaw(): number {
    return wrapAngle(
      THREE.MathUtils.lerp(this.view.previousYaw, this.view.currentYaw, this.engine.fixedAlpha),
    )
  }

  /** Vertical view angle blended for the current render frame, in radians. */
  get viewPitch(): number {
    return THREE.MathUtils.lerp(
      this.view.previousPitch,
      this.view.currentPitch,
      this.engine.fixedAlpha,
    )
  }

  /** The current view mode; the camera driver reads it every frame. */
  get viewMode(): ViewMode {
    return this.view.viewMode
  }

  /**
   * Replace the visible body mounted under the player's root. Detaches and
   * disposes the previous body; if the renderer is already disposed, the
   * incoming body is detached and disposed right away instead of being
   * mounted.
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
    body.object.visible = this.view.viewMode === 'thirdPerson'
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
   * Blend the last two simulation states into the root, then update the
   * visible body. Driven by the composition root's per-frame pipeline (see
   * `createGame`), before the camera pose reads the blended transform.
   */
  update(deltaTime: number): void {
    if (this.isDisposed) return

    const alpha = this.engine.fixedAlpha
    this.root.position.lerpVectors(
      this.player.previousSimulationPosition,
      this.player.simulationPosition,
      alpha,
    )
    const renderedYaw = this.facingYaw
    this.root.rotation.y = renderedYaw
    // The visible body shows only in third person; written every frame so the
    // switch holds for the first frame drawn after the key lands.
    this.body.object.visible = this.view.viewMode === 'thirdPerson'

    this.frameVelocity.copy(this.player.velocity)
    this.frameState.facingYaw = renderedYaw
    this.frameState.grounded = this.player.isGrounded
    this.frameState.landingFallDistance = this.player.landingFallDistance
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

  /** Unsubscribe from `player:spawned`, remove the root and body, and release the body's resources. */
  dispose(): void {
    if (this.isDisposed) return

    this.isDisposed = true
    this.unsubscribeSpawned()
    this.body.object.removeFromParent()
    this.root.removeFromParent()
    this.body.dispose()
  }
}
