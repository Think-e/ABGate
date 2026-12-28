import * as THREE from 'three'

import type { ResolvedLevelTuning } from '../config/level'
import type { ManaCosts } from '../config/manipulation'
import { defaultManaCosts, manipulationConfig } from '../config/manipulation'
import type { Engine } from '../core/Engine'
import { input, isActionKey, isMouseActionButton } from '../core/InputManager'
import { wrapAngle, yawForward, yawRight } from '../core/math'
import { eventBus } from '../events'
import type { Block, BlockShape } from '../systems/Blocks'
import { blockVolume, distanceToFootprint } from '../systems/Blocks'
import type { PhysicsWorld } from '../systems/PhysicsWorld'
import type { Player } from './Player'
import type { PlayerRenderer } from './PlayerRenderer'
import { SelectionHighlight } from './SelectionHighlight'

// The mana costs are instance state: a level tunes them (see `applyTuning`,
// wired to `world:loaded` in game.ts); every other number comes from
// src/config/manipulation.ts, read directly at its use site.

/**
 * Per-step feedback of the held-block manipulations that run while a key is
 * held (rotation, keyboard carry). Shared by `manipulation:rotated` and
 * `manipulation:moved`; the position is the held block's live simulation
 * position.
 */
export interface ManipulationStepFeedback {
  /** The held block's live simulation position; not retained by subscribers. */
  position: THREE.Vector3
  /** The held block's full volume in m³. */
  volume: number
  /** What this step actually applied: radians turned, or meters moved. */
  applied: number
  /** Whether the step was fully stopped by an obstruction (nothing applied). */
  blocked: boolean
}

/**
 * The manipulation events, declared by their emitter. The payloads reuse one
 * scratch object per event, so subscribers must read them in the handler and
 * never retain references.
 */
export interface ManipulationEvents {
  /** A free block was taken into the hold. `volume` is the block's full volume in m³. */
  'manipulation:selected': { position: THREE.Vector3; volume: number }
  /** One stretch notch was committed; `amount` is the signed meters applied. */
  'manipulation:stretched': { position: THREE.Vector3; volume: number; amount: number }
  /**
   * Raised every fixed step while a rotation key is held and affordable:
   * `applied` is the radians actually turned this step, `blocked` is whether
   * none was (the block is pressed against a neighbor or the character).
   */
  'manipulation:rotated': ManipulationStepFeedback
  /** Same contract as `rotated`, for the arrow-key carry: `applied` is meters. */
  'manipulation:moved': ManipulationStepFeedback
}

/**
 * The pool manipulation costs are charged to, kept narrow so any vitals
 * implementation satisfies it structurally. `PlayerVitals` is the game's
 * implementation; the default `freeManaPool` answers every cost, so a
 * manipulation system built without vitals never gates on mana.
 */
export interface ManaPool {
  /** Current mana; taking a new hold requires more than zero. */
  readonly mana: number
  /** Whether `cost` could be spent right now. */
  canAfford(cost: number): boolean
  /** Deduct `cost`; returns false (leaving mana untouched) when unaffordable. */
  spend(cost: number): boolean
  /** Drop mana to zero; failed upkeep drains the remainder. */
  depleteMana(): void
}

/** The mana-less pool: every cost is affordable and nothing is deducted. */
export const freeManaPool: ManaPool = {
  mana: Infinity,
  canAfford() {
    return true
  },
  spend() {
    return true
  },
  depleteMana() {},
}

/**
 * The axis a stretch acts along: a block-local horizontal axis or vertical,
 * or `'none'` for the empty stretch state, where the wheel does nothing.
 */
export type StretchAxis = 'none' | 'x' | 'y' | 'z'

/**
 * Lets the player operate free blocks: hover highlighting, click selection,
 * wheel stretching along an axis chosen with X (the key cycles
 * none → x → y → z, and the wheel does nothing until an axis is picked), Q / E
 * rotation around the center, and
 * arrow-key movement relative to the player's facing (R / C for height). A
 * selected block is held: it ignores gravity, so all three
 * manipulations compose freely until deselection releases it — by clicking
 * again, automatically once the character walks beyond the hold range, or when
 * the world unloads its level.
 *
 * Like the searchlights and the block dynamics, the pair is split along the
 * simulation and rendering lines. This class is the simulation: selection and
 * pose validation run in the fixed step, and the hover pick runs per rendered
 * frame — a query against the physics world through the camera pose, judging
 * which block the pointer is over and whether the player could operate it.
 * The rendering line is `SelectionHighlight`, the wireframe this system
 * drives from `update()` with the picked target and its judgment.
 *
 * Holding a block drains the mana pool each step (upkeep) and every
 * manipulation predicts its cost before acting: an unaffordable manipulation
 * skips itself, and an empty pool releases the block and refuses new
 * selections until mana has regenerated. The mana-less tests pass
 * `freeManaPool`, which answers every cost and leaves every manipulation free.
 */
export class Manipulation {
  private readonly engine: Engine
  private readonly physics: PhysicsWorld
  private readonly player: Player
  // The player's rendering line: the hover judgment measures from the rendered
  // position (what the pointer sees), the fixed step from the simulation.
  private readonly playerRenderer: PlayerRenderer
  // The pool the upkeep and manipulation costs are charged to; the game passes
  // `PlayerVitals`, tests (and any mana-less setup) get `freeManaPool`.
  private readonly mana: ManaPool
  // The mana costs in effect: the config defaults, replaced wholesale by
  // `applyTuning` on each level load.
  private tuning: ManaCosts
  private readonly camera: THREE.Camera
  private readonly raycaster = new THREE.Raycaster()
  private readonly pointerNDC = new THREE.Vector2()
  // The rendering line: the wireframe drawn over the hovered or held block.
  private readonly highlight: SelectionHighlight
  // Scratch poses for sub-steps, so validation allocates nothing.
  private readonly scratchPosition = new THREE.Vector3()
  private readonly scratchHalfExtents = new THREE.Vector3()
  private readonly scratchMoveDelta = new THREE.Vector3()
  private readonly scratchMoveCandidate = new THREE.Vector3()
  private readonly scratchMoveDirection = new THREE.Vector3()
  private readonly scratchFacingA = new THREE.Vector3()
  private readonly scratchFacingB = new THREE.Vector3()
  // Scratch for the footprint distance in the reach test.
  private readonly scratchFootprint = new THREE.Vector3()

  private hovered: Block | null = null
  private selected: Block | null = null
  // The wheel acts only once an axis is picked; every hold starts without one.
  private stretchAxis: StretchAxis = 'none'
  // Stretch requested by wheel notches since the last fixed step, in meters.
  private pendingStretch = 0
  // A left click arrived since the last fixed step; the step picks with it.
  private pendingClick = false
  // Scratch payloads of the audio feedback events: reused every step, so the
  // fixed step allocates nothing (subscribers must not retain them).
  private readonly selectedPayload: { position: THREE.Vector3; volume: number } = {
    position: new THREE.Vector3(),
    volume: 0,
  }
  private readonly stretchedPayload: {
    position: THREE.Vector3
    volume: number
    amount: number
  } = { position: new THREE.Vector3(), volume: 0, amount: 0 }
  private readonly rotatedPayload: ManipulationStepFeedback = {
    position: new THREE.Vector3(),
    volume: 0,
    applied: 0,
    blocked: false,
  }
  private readonly movedPayload: ManipulationStepFeedback = {
    position: new THREE.Vector3(),
    volume: 0,
    applied: 0,
    blocked: false,
  }
  private isDisposed = false

  // Functions that remove this system's input and world subscriptions.
  private readonly unsubscribeMouseUp: () => void
  private readonly unsubscribeWheel: () => void
  private readonly unsubscribeKeyDown: () => void
  private readonly unsubscribeWorldUnloading: () => void

  /**
   * Create the manipulation system and its highlight renderer in the scene.
   * It subscribes to neither loop itself: the composition root's pipelines
   * (see `createGame`) drive `fixedUpdate` after `Player`'s step, so the step
   * sees the character's latest position, and `update` after the camera pose.
   * @param engine The engine providing the scene, camera, viewport size, and blend fraction.
   * @param physics The collision world whose blocks are operated.
   * @param player The player, for the interaction range and stretch-axis orientation.
   * @param playerRenderer The player's rendering line, for the rendered
   *   position the hover judgment measures from.
   * @param mana Pool the upkeep and manipulation costs are charged to
   *   (`PlayerVitals` in the game, `freeManaPool` in mana-less tests).
   */
  constructor(
    engine: Engine,
    physics: PhysicsWorld,
    player: Player,
    playerRenderer: PlayerRenderer,
    mana: ManaPool,
  ) {
    this.engine = engine
    this.physics = physics
    this.player = player
    this.playerRenderer = playerRenderer
    this.mana = mana
    this.tuning = defaultManaCosts
    this.camera = engine.getCamera()

    this.highlight = new SelectionHighlight(engine)

    // Like the wheel notches, a click is only queued here: it is picked, and
    // physics changes hold, inside the fixed step. A releaseAll burst (input
    // disabled by a pause or the menu) announces a cleanup, not a click, so it
    // does not bank a phantom selection for the resume step.
    this.unsubscribeMouseUp = eventBus.on('input:mouseUp', ({ button }) => {
      if (!isMouseActionButton(button, 'grabBlock')) return
      if (!input.enabled) return

      this.pendingClick = true
    })

    this.unsubscribeWheel = eventBus.on('input:wheel', ({ deltaY }) => {
      // The empty stretch state ignores the wheel: X must pick an axis first.
      if (!this.selected || this.stretchAxis === 'none') return

      this.pendingStretch += (deltaY < 0 ? 1 : -1) * manipulationConfig.stretchNotch
    })

    this.unsubscribeKeyDown = eventBus.on('input:keyDown', ({ code }) => {
      if (isActionKey(code, 'cycleStretchAxis') && this.selected) {
        // Cycle: no stretch -> x -> y -> z -> no stretch.
        this.stretchAxis =
          this.stretchAxis === 'none'
            ? 'x'
            : this.stretchAxis === 'x'
              ? 'y'
              : this.stretchAxis === 'y'
                ? 'z'
                : 'none'
      }
    })

    // The world announces its teardown while its blocks are still in the
    // physics world, so the hold ends inside the level the block belongs to.
    // A selection that outlived its block would keep paying upkeep for a block
    // that no longer exists and, once released, drop it into whatever level
    // loads next as an invisible collider.
    this.unsubscribeWorldUnloading = eventBus.on('world:unloading', () => {
      this.releaseSelected()
      this.hovered = null
    })
  }

  /**
   * Replace the mana costs with a resolved set's group (see
   * `resolveLevelTuning` in src/config/level.ts). Full replacement, not a
   * merge, so re-applying is idempotent.
   */
  applyTuning(tuning: ResolvedLevelTuning): void {
    this.tuning = tuning.manaCosts
  }

  /** Unsubscribe from input and world events, and remove the highlight from the scene. */
  dispose(): void {
    if (this.isDisposed) return

    // Release a held block so it does not float forever without an owner.
    this.releaseSelected()
    this.unsubscribeMouseUp()
    this.unsubscribeWheel()
    this.unsubscribeKeyDown()
    this.unsubscribeWorldUnloading()
    this.highlight.dispose()
    this.isDisposed = true
  }

  /** The block under the pointer, or null when the pointer is over nothing. */
  get hoveredBlock(): Block | null {
    return this.hovered
  }

  /** The block the player is operating, or null when nothing is selected. */
  get selectedBlock(): Block | null {
    return this.selected
  }

  /** The stretch state: the axis the next wheel notch acts along, or `'none'`. */
  get axis(): StretchAxis {
    return this.stretchAxis
  }

  /** Select or deselect the block under the pointer, keeping only operable ones. */
  private handleClick(): void {
    const picked = this.pickBlock()
    if (picked && this.isOperable(picked, this.player.simulationPosition)) {
      if (this.selected !== picked) {
        // A drained pool cannot take a new hold: the click changes nothing.
        if (this.mana.mana <= 0) {
          return
        }
        // Switching blocks (or picking a new one) releases the previous hold.
        this.releaseSelected()
        this.physics.hold(picked)
        this.selected = picked
        // The empty stretch state: the full highlight reads "nothing to
        // stretch yet", and the wheel stays inert until X picks an axis.
        this.stretchAxis = 'none'
        // Audio feedback: the pickup, pitched by the block's size.
        this.selectedPayload.position = picked.position
        this.selectedPayload.volume = blockVolume(picked.halfExtents)
        eventBus.emit('manipulation:selected', this.selectedPayload)
        return
      }
    }
    this.releaseSelected()
  }

  /** Deselect the held block, releasing it back into rest or fall. */
  releaseSelected(): void {
    this.pendingStretch = 0
    const block = this.selected
    if (!block) {
      return
    }
    this.selected = null
    if (block.state === 'held') {
      this.physics.release(block)
    }
  }

  /**
   * Run one fixed step: process a queued click, revalidate the selection, then
   * stretch, rotate, and move. Driven by the composition root's fixed-step
   * pipeline (see `createGame`) after `Player`'s step, so reach and direction
   * read the character's latest simulation state.
   */
  fixedUpdate(deltaTime: number): void {
    if (this.isDisposed) return

    // Pick with the queued click before anything else, so the newest user
    // intent decides what the rest of the step acts on. Holds and releases
    // change physics here, inside a step, like every other manipulation.
    if (this.pendingClick) {
      this.pendingClick = false
      this.handleClick()
    }

    // A held block stays held; only a state lost outside this system (which
    // should not happen) drops the selection.
    if (this.selected && this.selected.state !== 'held') {
      this.selected = null
    }
    if (!this.selected) {
      this.pendingStretch = 0
      return
    }

    // Selection upkeep runs before any manipulation: a pool that cannot pay
    // for this step drains to zero and the hold drops at once.
    if (!this.mana.spend(deltaTime * this.tuning.manaSelectionPerSecond)) {
      this.mana.depleteMana()
      this.releaseSelected()
      return
    }

    // The hold is not an infinite leash: past the hold range every
    // manipulation would act blindly, so the block is released and drops back
    // into rest or fall. Measured like every other reach check, from the
    // simulation position.
    const held = this.selected
    if (
      this.reachDistance(held, held.position, held.halfExtents, this.player.simulationPosition) >
      manipulationConfig.holdDistance
    ) {
      this.releaseSelected()
      return
    }

    // All three manipulations compose freely: the held block ignores gravity
    // until deselection releases it. Each predicts its step's cost first and
    // skips itself when the pool cannot pay.
    this.applyStretch()
    this.applyRotation(deltaTime)
    this.applyKeyboardMove(deltaTime)

    // A spend that used up the last mana ends the hold at once.
    if (this.mana.mana <= 0) {
      this.releaseSelected()
    }
  }

  /**
   * Move the selected block with the arrow keys, relative to the player's
   * facing; R raises it and C lowers it. Movement is split into validated
   * sub-steps, so the block stops against obstructions until the keys steer
   * it around them. Direction and reach read the simulation state, not the
   * render blend, so a step's outcome does not depend on the frame rate.
   */
  private applyKeyboardMove(deltaTime: number): void {
    const block = this.selected
    if (!block) {
      return
    }
    const forward =
      (input.isActionPressed('moveBlockForward') ? 1 : 0) -
      (input.isActionPressed('moveBlockBackward') ? 1 : 0)
    const strafe =
      (input.isActionPressed('moveBlockRight') ? 1 : 0) -
      (input.isActionPressed('moveBlockLeft') ? 1 : 0)
    const vertical =
      (input.isActionPressed('raiseBlock') ? 1 : 0) - (input.isActionPressed('lowerBlock') ? 1 : 0)
    if (forward === 0 && strafe === 0 && vertical === 0) {
      return
    }

    const yaw = this.player.simulationYaw
    const direction = this.scratchMoveDirection.set(0, 0, 0)
    yawForward(yaw, this.scratchFacingA)
    yawRight(yaw, this.scratchFacingB)
    if (forward !== 0) {
      direction.addScaledVector(this.scratchFacingA, forward)
    }
    if (strafe !== 0) {
      direction.addScaledVector(this.scratchFacingB, strafe)
    }
    direction.y += vertical
    if (direction.lengthSq() < 1e-9) {
      return
    }

    const stepDistance = manipulationConfig.blockMoveSpeed * deltaTime
    const stepCost =
      deltaTime * blockVolume(block.halfExtents) * this.tuning.manaMovePerSecondPerVolume
    if (!this.mana.canAfford(stepCost)) {
      return // the pool cannot pay for even one step of carrying
    }

    const delta = this.scratchMoveDelta.copy(direction).normalize().multiplyScalar(stepDistance)
    const distance = delta.length()
    const subSteps = Math.ceil(distance / manipulationConfig.stretchSubStep)
    delta.multiplyScalar(1 / subSteps)
    // Reach limits only pushing the block further out: once the character has
    // walked away from a held block, any move that shrinks its distance —
    // however far it currently is — must stay available, or the block would be
    // stuck until the character walked back.
    const playerPosition = this.player.simulationPosition
    let currentReach = this.reachDistance(block, block.position, block.halfExtents, playerPosition)
    let appliedSteps = 0
    for (let i = 0; i < subSteps; i++) {
      const candidate = this.scratchMoveCandidate.copy(block.position).add(delta)
      const candidateReach = this.reachDistance(block, candidate, block.halfExtents, playerPosition)
      const allowed =
        this.physics.canPose(block, candidate, block.halfExtents, block.yaw) &&
        (candidateReach <= manipulationConfig.reachDistance + 1e-9 ||
          candidateReach <= currentReach + 1e-9)
      if (!allowed) {
        break // stopped against a neighbor, the character, or the reach limit
      }
      this.physics.setPose(block, candidate, block.halfExtents, block.yaw)
      currentReach = candidateReach
      appliedSteps++
    }

    if (appliedSteps > 0) {
      // Charge by the distance actually covered: fully blocked costs nothing.
      this.mana.spend(stepCost * Math.min(appliedSteps / subSteps, 1))
    }
    // Audio feedback: one per held step, mirroring the rotation.
    this.movedPayload.position = block.position
    this.movedPayload.volume = blockVolume(block.halfExtents)
    this.movedPayload.applied = (stepDistance / subSteps) * appliedSteps
    this.movedPayload.blocked = appliedSteps === 0
    eventBus.emit('manipulation:moved', this.movedPayload)
  }

  /**
   * Apply the wheel notches accumulated since the last fixed step, one 0.25 m
   * notch at a time. Each notch is validated as a whole first (the sub-steps
   * land on the last pose that fits), then charged for the volume the block
   * ends the notch with: a fully blocked notch changes nothing and costs
   * nothing, and one the pool cannot pay for is skipped.
   */
  private applyStretch(): void {
    // The empty stretch state drops the queued notches: the wheel banks meters
    // while an axis is picked, and X can cycle back to 'none' before the next
    // step reads them — they must not apply along the stale axis.
    if (this.stretchAxis === 'none') {
      this.pendingStretch = 0
      return
    }
    if (this.pendingStretch === 0) {
      return
    }

    const block = this.selected
    if (!block) {
      return
    }

    const total = this.pendingStretch
    this.pendingStretch = 0
    const sign = Math.sign(total)
    let remaining = Math.abs(total)
    while (remaining > 1e-9) {
      const wanted = Math.min(manipulationConfig.stretchNotch, remaining) * sign
      const applied = this.planStretch(wanted)
      if (applied === null) {
        break // fully stopped by the size limits, a neighbor, or the character
      }
      if (
        !this.mana.spend(blockVolume(this.scratchHalfExtents) * this.tuning.manaStretchPerVolume)
      ) {
        break // not enough mana for this notch's new size
      }
      this.physics.setPose(block, this.scratchPosition, this.scratchHalfExtents, block.yaw)
      remaining -= applied
      // Audio feedback: one per committed notch; sign picks the grow / shrink
      // clip, pitch follows the size grown into.
      this.stretchedPayload.position = block.position
      this.stretchedPayload.volume = blockVolume(block.halfExtents)
      this.stretchedPayload.amount = applied * sign
      eventBus.emit('manipulation:stretched', this.stretchedPayload)
    }
  }

  /**
   * Validate one stretch request without committing it: walk the 0.05 m
   * sub-steps through `canPose` and stop at the first that fails.
   * @returns The applied magnitude, with the final validated pose left in the
   *   scratch vectors for the caller to commit, or null when nothing applies
   *   (clamped away by the size limits, or the first sub-step is blocked).
   */
  private planStretch(delta: number): number | null {
    const block = this.selected
    if (!block || block.state !== 'held') {
      return null
    }

    // The empty stretch state stretches nothing: the explicit early return
    // keeps the axis switches below exhaustive over 'x' | 'y' | 'z' — an
    // else fallback here is what once applied a notch queued before X cycled
    // the axis back to 'none' along z.
    if (this.stretchAxis === 'none') {
      return null
    }
    const axis = this.stretchAxis

    const position = this.scratchPosition.copy(block.position)
    const halfExtents = this.scratchHalfExtents.copy(block.halfExtents)
    let current: number
    switch (axis) {
      case 'x':
        current = halfExtents.x
        break
      case 'y':
        current = halfExtents.y
        break
      case 'z':
        current = halfExtents.z
        break
    }
    const allowance =
      delta > 0
        ? manipulationConfig.halfExtentMax - current
        : current - manipulationConfig.halfExtentMin
    const wanted = THREE.MathUtils.clamp(delta, -allowance, allowance)
    if (Math.abs(wanted) < 1e-9) {
      return null
    }

    // Vertical stretches anchor at the bottom face. Deriving the center from
    // the anchor instead of accumulating position.y keeps a face-touching
    // support pair exactly separated under canPose's strict comparison —
    // accumulating both independently lets one ulp of rounding turn "touch"
    // into "overlap" and stall the stretch.
    const bottom = position.y - halfExtents.y
    const sign = Math.sign(wanted)
    let remaining = Math.abs(wanted)
    let applied = 0
    while (remaining > 1e-9) {
      const step = Math.min(manipulationConfig.stretchSubStep, remaining) * sign
      switch (axis) {
        case 'x':
          halfExtents.x += step
          break
        case 'y':
          halfExtents.y += step
          position.y = bottom + halfExtents.y
          break
        case 'z':
          halfExtents.z += step
          break
      }

      if (!this.physics.canPose(block, position, halfExtents, block.yaw)) {
        // Roll the failed sub-step back so the scratch pose stays valid.
        switch (axis) {
          case 'x':
            halfExtents.x -= step
            break
          case 'y':
            halfExtents.y -= step
            position.y = bottom + halfExtents.y
            break
          case 'z':
            halfExtents.z -= step
            break
        }
        break
      }
      applied += Math.abs(step)
      remaining -= Math.abs(step)
    }

    return applied > 1e-9 ? applied : null
  }

  /**
   * Rotate the selected block around its center by `angle` radians (positive:
   * counterclockwise).
   * @returns The applied magnitude; stops at the first blocked sub-step.
   */
  private rotateBy(angle: number): number {
    const block = this.selected
    if (!block || block.state !== 'held') {
      return 0
    }

    // Split the turn into sub-steps whose outer-edge arc stays under the
    // sub-step length, so the sweep cannot skip past an obstruction.
    const circumradius = Math.hypot(block.halfExtents.x, block.halfExtents.z)
    const maxAngle = manipulationConfig.stretchSubStep / Math.max(circumradius, 1e-6)
    const sign = Math.sign(angle)
    let remaining = Math.abs(angle)
    let applied = 0
    while (remaining > 1e-9) {
      const wanted = Math.min(maxAngle, remaining) * sign
      const appliedDelta = this.tryRotate(wanted)
      if (appliedDelta === 0) {
        break // stopped against a neighbor or the character
      }
      applied += appliedDelta
      remaining -= appliedDelta
    }
    return applied
  }

  /**
   * Rotate the selected block around its center by up to `delta` radians,
   * validated against neighbors and the character.
   * @returns The applied magnitude, or 0 when the pose change was blocked.
   */
  private tryRotate(delta: number): number {
    const block = this.selected
    if (!block || block.state !== 'held') {
      return 0
    }

    const yaw = wrapAngle(block.yaw + delta)
    if (!this.physics.canPose(block, block.position, block.halfExtents, yaw)) {
      return 0
    }
    this.physics.setPose(block, block.position, block.halfExtents, yaw)
    return Math.abs(delta)
  }

  /** Rotate the selected block while Q / E is held, paying by the turned time. */
  private applyRotation(deltaTime: number): void {
    const block = this.selected
    if (!block) {
      return
    }
    const turn =
      (input.isActionPressed('rotateBlockLeft') ? 1 : 0) -
      (input.isActionPressed('rotateBlockRight') ? 1 : 0)
    if (turn === 0) {
      return
    }

    const stepAngle =
      THREE.MathUtils.degToRad(manipulationConfig.rotationSpeedDegreesPerSecond) * deltaTime
    const stepCost =
      deltaTime * blockVolume(block.halfExtents) * this.tuning.manaRotationPerSecondPerVolume
    if (!this.mana.canAfford(stepCost)) {
      return // the pool cannot pay for even one step of turning
    }

    const applied = this.rotateBy(turn * stepAngle)
    if (applied > 0) {
      // Charge by the time actually spent turning: a sweep stopped by an
      // obstruction pays only for the arc it made.
      this.mana.spend(stepCost * Math.min(applied / stepAngle, 1))
    }
    // Audio feedback: one per held step; the blocked edge drives the
    // "pressed against something" click on the director's side.
    this.rotatedPayload.position = block.position
    this.rotatedPayload.volume = blockVolume(block.halfExtents)
    this.rotatedPayload.applied = applied
    this.rotatedPayload.blocked = applied === 0
    eventBus.emit('manipulation:rotated', this.rotatedPayload)
  }

  /**
   * One rendered frame: pick the block under the pointer, judge it, and drive
   * the highlight renderer onto it. Driven by the composition root's
   * per-frame pipeline (see `createGame`) after the camera pose is written, so
   * the pointer ray picks through the pose this frame draws.
   */
  update(): void {
    if (this.isDisposed) return

    this.hovered = input.hasPointer ? this.pickBlock() : null

    const target = this.selected ?? this.hovered
    if (!target) {
      this.highlight.update(null, 'operable')
      return
    }

    // The judgment: the held block reads as selected, outlining the whole box
    // in the empty stretch state and only the chosen axis's edges otherwise;
    // a hovered block reads as operable (green) or draws nothing — an
    // out-of-reach one is not announced anymore. Hover measures from the
    // rendered position (what the pointer sees).
    if (this.selected) {
      this.highlight.update(
        target,
        'selected',
        this.stretchAxis === 'none' ? 'full' : this.stretchAxis,
      )
    } else if (this.isOperable(target, this.playerRenderer.position)) {
      this.highlight.update(target, 'operable', 'full')
    } else {
      this.highlight.update(null, 'operable')
    }
  }

  /** The camera ray through the current pointer position. */
  private getPointerRay(): THREE.Ray {
    // lookAt only rotates the quaternion; matrixWorld needs a refresh before
    // the raycast reads it (the renderer does this every frame in-game).
    this.camera.updateMatrixWorld()
    // Client pixels to camera space, against the engine's viewport so the
    // pick needs no DOM access of its own.
    this.pointerNDC.set(
      (input.pointerX / this.engine.viewportWidth) * 2 - 1,
      -(input.pointerY / this.engine.viewportHeight) * 2 + 1,
    )
    this.raycaster.setFromCamera(this.pointerNDC, this.camera)
    return this.raycaster.ray
  }

  /** The closest block under the pointer, via a camera ray through its position. */
  private pickBlock(): Block | null {
    const ray = this.getPointerRay()
    // Invisible blocks are not operable, so skip them instead of flashing a
    // highlight on an air wall whenever the pointer crosses the map edge.
    const hit = this.physics.raycast(
      ray.origin,
      ray.direction,
      manipulationConfig.pickDistance,
      true,
    )
    return hit?.block ?? null
  }

  /**
   * Whether the block can be picked up: free and within the interaction range
   * of `playerPosition`. Hover measures from the render blend (what the
   * pointer sees), selection from the simulation state (the fixed step).
   */
  private isOperable(block: Block, playerPosition: THREE.Vector3): boolean {
    return (
      this.physics.isFree(block) &&
      this.reachDistance(block, block.position, block.halfExtents, playerPosition) <=
        manipulationConfig.reachDistance
    )
  }

  /**
   * Distance from the character's center to the nearest point of a
   * (possibly hypothetical) block pose: the footprint distance horizontally
   * and the gap to the block's vertical interval. The horizontal term must be
   * measured against the given pose — measuring the block's current footprint
   * instead would make every candidate look identical to the status quo.
   * @param playerPosition Which player state to measure from: the fixed step
   *   (selection and the hold range) passes the simulation position, hover the
   *   render blend.
   */
  private reachDistance(
    shape: BlockShape,
    position: THREE.Vector3,
    halfExtents: THREE.Vector3,
    playerPosition: THREE.Vector3,
  ): number {
    const horizontal = distanceToFootprint(
      { position, halfExtents, yaw: shape.yaw },
      playerPosition.x,
      playerPosition.z,
      this.scratchFootprint,
    )
    const vertical = Math.max(
      0,
      position.y - halfExtents.y - playerPosition.y,
      playerPosition.y - (position.y + halfExtents.y),
    )
    return Math.hypot(horizontal, vertical)
  }
}
