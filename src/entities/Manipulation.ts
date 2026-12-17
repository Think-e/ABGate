import * as THREE from 'three'
import { manipulationConfig } from '../config/manipulation'
import type { ManaCosts } from '../config/manipulation'
import type { Engine } from '../core/Engine'
import { eventBus } from '../core/EventSystem'
import type { ManipulationStepFeedback } from '../core/EventSystem'
import { input, isActionKey, MouseButton } from '../core/InputManager'
import { distanceToFootprint } from '../systems/Blocks'
import type { Block, BlockShape } from '../systems/Blocks'
import type { PhysicsWorld } from '../systems/Physics'
import type { Player } from './Player'

// Tuning constants come from src/config/manipulation.ts, grouped by the
// concern they shape; the local names below keep the step logic unchanged.
// The mana costs are instance state instead: a level tunes them (see
// `applyTuning`, wired to `world:loaded` in game.ts).

// Interaction range, from the character's center to the block's surface.
const REACH_DISTANCE = manipulationConfig.reachDistance
// Hold range: a held block is released automatically once the character walks
// farther than this from it; larger than the interaction range, so normal
// carrying never trips it.
const HOLD_DISTANCE = manipulationConfig.holdDistance
// Stretch per wheel notch, in meters.
const STRETCH_NOTCH = manipulationConfig.stretchNotch
// Half-extent clamp, so blocks stay 0.5–12 m per side.
const HALF_EXTENT_MIN = manipulationConfig.halfExtentMin
const HALF_EXTENT_MAX = manipulationConfig.halfExtentMax
// Largest pose change applied at once, in meters; larger changes are split
// into validated sub-steps so the block stops at the first obstruction. Also
// used as the rotation sub-step's arc length.
const STRETCH_SUB_STEP = manipulationConfig.stretchSubStep
// Rotation speed while Q / E is held, in radians per second.
const ROTATION_SPEED = THREE.MathUtils.degToRad(manipulationConfig.rotationSpeedDegreesPerSecond)
// Block movement speed while an arrow key is held, in meters per second.
const BLOCK_MOVE_SPEED = manipulationConfig.blockMoveSpeed
// One full turn, for wrapping the block yaw.
const TWO_PI = Math.PI * 2
// Wireframe grown by this much per axis, so it does not z-fight with the block.
const HIGHLIGHT_INFLATE = manipulationConfig.highlightInflate

// Highlight colors: operable, not operable, and currently selected.
const COLOR_OPERABLE = manipulationConfig.colorOperable
const COLOR_BLOCKED = manipulationConfig.colorBlocked
const COLOR_SELECTED = manipulationConfig.colorSelected

/**
 * The pool manipulation costs are charged to, kept narrow so any vitals
 * implementation satisfies it structurally. Omitting it (as tests do) leaves
 * every manipulation free.
 */
export interface ManaPool {
  /** Current mana; taking a new hold requires more than zero. */
  readonly mana: number
  /** Whether `cost` could be spent right now. */
  canAfford(cost: number): boolean
  /** Deduct `cost`; returns false (leaving mana untouched) when unaffordable. */
  spend(cost: number): boolean
  /** Drop mana to zero; failed upkeep drains the remainder. */
  deplete(): void
}

/** The axis a stretch acts along: a block-local horizontal axis or vertical. */
export type StretchAxis = 'x' | 'z' | 'y'

/** Wrap an angle into [-π, π), the range block yaws are kept inside. */
function wrapAngle(angle: number): number {
  return THREE.MathUtils.euclideanModulo(angle + Math.PI, TWO_PI) - Math.PI
}

/** Full volume of a block pose in m³, from its half-extents. */
function blockVolume(halfExtents: THREE.Vector3): number {
  return 8 * halfExtents.x * halfExtents.y * halfExtents.z
}

/**
 * Lets the player operate free blocks: hover highlighting, click selection,
 * wheel stretching along a chosen axis, Q / E rotation around the center, and
 * arrow-key movement relative to the player's facing (R / C for height). A
 * selected block is held: it ignores gravity, so all three
 * manipulations compose freely until deselection releases it — by clicking
 * again, automatically once the character walks beyond the hold range, or when
 * the world unloads its level.
 * Selection and pose validation run in the fixed step; hover picking runs per
 * rendered frame, both through a raycast against the physics world.
 *
 * When a `ManaPool` is provided, holding a block drains mana each step
 * (upkeep) and every manipulation predicts its cost before acting: an
 * unaffordable manipulation skips itself, and an empty pool releases the
 * block and refuses new selections until mana has regenerated.
 */
export class Manipulation {
  private readonly engine: Engine
  private readonly physics: PhysicsWorld
  private readonly player: Player
  private readonly mana: ManaPool | undefined
  // The level-tunable mana costs; config defaults plus any constructor
  // overrides, replaced wholesale on each level load.
  private manaCosts: ManaCosts
  private readonly camera: THREE.Camera
  private readonly raycaster = new THREE.Raycaster()
  private readonly pointerNDC = new THREE.Vector2()
  private readonly highlight: THREE.LineSegments
  private readonly highlightMaterial: THREE.LineBasicMaterial
  // Scratch poses for sub-steps, so validation allocates nothing.
  private readonly scratchPosition = new THREE.Vector3()
  private readonly scratchHalfExtents = new THREE.Vector3()
  private readonly scratchMoveDelta = new THREE.Vector3()
  private readonly scratchMoveCandidate = new THREE.Vector3()
  private readonly scratchMoveDirection = new THREE.Vector3()
  private readonly scratchFacingA = new THREE.Vector3()
  private readonly scratchFacingB = new THREE.Vector3()

  private hovered: Block | null = null
  private selected: Block | null = null
  private stretchAxis: StretchAxis = 'x'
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

  // Functions that remove this system's input and loop subscriptions.
  private readonly unsubscribeMouseUp: () => void
  private readonly unsubscribeWheel: () => void
  private readonly unsubscribeKeyDown: () => void
  private readonly unsubscribeWorldUnloading: () => void
  private readonly unsubscribeUpdate: () => void

  /**
   * Create the manipulation system and its highlight wireframe in the scene.
   * Drive `fixedUpdate` after `Player`'s in the composition root's fixed-step
   * pipeline (see `createGame`), so the step sees the character's latest position.
   * @param engine The engine providing the scene, camera, loops, and blend fraction.
   * @param physics The collision world whose blocks are operated.
   * @param player The player, for the interaction range and stretch-axis orientation.
   * @param mana Optional pool the upkeep and manipulation costs are charged to.
   */
  constructor(
    engine: Engine,
    physics: PhysicsWorld,
    player: Player,
    mana?: ManaPool,
    options: Partial<ManaCosts> = {},
  ) {
    this.engine = engine
    this.physics = physics
    this.player = player
    this.mana = mana
    const configCosts: ManaCosts = manipulationConfig
    this.manaCosts = { ...configCosts, ...options }
    this.camera = engine.getCamera()

    this.highlightMaterial = new THREE.LineBasicMaterial({ color: COLOR_OPERABLE })
    this.highlight = new THREE.LineSegments(
      new THREE.EdgesGeometry(new THREE.BoxGeometry(1, 1, 1)),
      this.highlightMaterial,
    )
    this.highlight.visible = false
    engine.getScene().add(this.highlight)

    // Like the wheel notches, a click is only queued here: it is picked, and
    // physics changes hold, inside the fixed step. A releaseAll burst (input
    // disabled by a pause or the menu) announces a cleanup, not a click, so it
    // does not bank a phantom selection for the resume step.
    this.unsubscribeMouseUp = eventBus.on('input:mouseUp', ({ button }) => {
      if (button !== MouseButton.Left) return
      if (!input.enabled) return

      this.pendingClick = true
    })

    this.unsubscribeWheel = eventBus.on('input:wheel', ({ deltaY }) => {
      if (!this.selected) return

      this.pendingStretch += (deltaY < 0 ? 1 : -1) * STRETCH_NOTCH
    })

    this.unsubscribeKeyDown = eventBus.on('input:keyDown', ({ code }) => {
      if (isActionKey(code, 'cycleStretchAxis') && this.selected) {
        // Cycle: first horizontal axis -> other horizontal axis -> vertical.
        this.stretchAxis = this.stretchAxis === 'x' ? 'z' : this.stretchAxis === 'z' ? 'y' : 'x'
      }
    })

    this.unsubscribeUpdate = engine.onUpdate(() => this.update())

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

  /** Unsubscribe from input and loops, and remove the highlight from the scene. */
  /**
   * Replace the per-level mana costs with a resolved set (see
   * `resolveLevelTuning` in src/config/level.ts). Full replacement, not a
   * merge, so re-applying is idempotent.
   */
  applyTuning(manaCosts: ManaCosts): void {
    this.manaCosts = { ...manaCosts }
  }

  dispose(): void {
    if (this.isDisposed) return

    // Release a held block so it does not float forever without an owner.
    this.releaseSelected()
    this.unsubscribeMouseUp()
    this.unsubscribeWheel()
    this.unsubscribeKeyDown()
    this.unsubscribeWorldUnloading()
    this.unsubscribeUpdate()
    this.highlight.removeFromParent()
    this.highlight.geometry.dispose()
    this.highlightMaterial.dispose()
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

  /** The axis the next wheel notch stretches along. */
  get axis(): StretchAxis {
    return this.stretchAxis
  }

  /** Select or deselect the block under the pointer, keeping only operable ones. */
  private handleClick(): void {
    const picked = this.pickBlock()
    if (picked && this.isOperable(picked, this.player.simulationPosition)) {
      if (this.selected !== picked) {
        // A drained pool cannot take a new hold: the click changes nothing.
        if (this.mana !== undefined && this.mana.mana <= 0) {
          return
        }
        // Switching blocks (or picking a new one) releases the previous hold.
        this.releaseSelected()
        this.physics.hold(picked)
        this.selected = picked
        this.stretchAxis = this.defaultStretchAxis(picked)
        // Audio feedback (batch B): the pickup, pitched by the block's size.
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
    if (
      this.mana !== undefined &&
      !this.mana.spend(deltaTime * this.manaCosts.manaSelectionPerSecond)
    ) {
      this.mana.deplete()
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
      HOLD_DISTANCE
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
    if (this.mana !== undefined && this.mana.mana <= 0) {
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
    if (forward !== 0) {
      // The player's forward: -sin(yaw) on x, -cos(yaw) on z.
      direction.addScaledVector(this.scratchFacingA.set(-Math.sin(yaw), 0, -Math.cos(yaw)), forward)
    }
    if (strafe !== 0) {
      // The player's right: cos(yaw) on x, -sin(yaw) on z.
      direction.addScaledVector(this.scratchFacingB.set(Math.cos(yaw), 0, -Math.sin(yaw)), strafe)
    }
    direction.y += vertical
    if (direction.lengthSq() < 1e-9) {
      return
    }

    const frameDistance = BLOCK_MOVE_SPEED * deltaTime
    let frameCost = 0
    if (this.mana !== undefined) {
      frameCost =
        deltaTime * blockVolume(block.halfExtents) * this.manaCosts.manaMovePerSecondPerVolume
      if (!this.mana.canAfford(frameCost)) {
        return // the pool cannot pay for even one step of carrying
      }
    }

    const delta = this.scratchMoveDelta.copy(direction).normalize().multiplyScalar(frameDistance)
    const distance = delta.length()
    const subSteps = Math.ceil(distance / STRETCH_SUB_STEP)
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
        (candidateReach <= REACH_DISTANCE + 1e-9 || candidateReach <= currentReach + 1e-9)
      if (!allowed) {
        break // stopped against a neighbor, the character, or the reach limit
      }
      this.physics.setPose(block, candidate, block.halfExtents, block.yaw)
      currentReach = candidateReach
      appliedSteps++
    }

    if (this.mana !== undefined && appliedSteps > 0) {
      // Charge by the distance actually covered: fully blocked costs nothing.
      this.mana.spend(frameCost * Math.min(appliedSteps / subSteps, 1))
    }
    // Audio feedback (batch B): one per held step, mirroring the rotation.
    this.movedPayload.position = block.position
    this.movedPayload.volume = blockVolume(block.halfExtents)
    this.movedPayload.applied = (frameDistance / subSteps) * appliedSteps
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
      const wanted = Math.min(STRETCH_NOTCH, remaining) * sign
      const applied = this.planStretch(wanted)
      if (applied === null) {
        break // fully stopped by the size limits, a neighbor, or the character
      }
      if (
        this.mana !== undefined &&
        !this.mana.spend(blockVolume(this.scratchHalfExtents) * this.manaCosts.manaStretchPerVolume)
      ) {
        break // not enough mana for this notch's new size
      }
      this.physics.setPose(block, this.scratchPosition, this.scratchHalfExtents, block.yaw)
      remaining -= applied
      // Audio feedback (batch B): one per committed notch, sign picks the
      // grow / shrink clip, pitch follows the size grown into.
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

    const position = this.scratchPosition.copy(block.position)
    const halfExtents = this.scratchHalfExtents.copy(block.halfExtents)
    const current =
      this.stretchAxis === 'x'
        ? halfExtents.x
        : this.stretchAxis === 'y'
          ? halfExtents.y
          : halfExtents.z
    const allowance = delta > 0 ? HALF_EXTENT_MAX - current : current - HALF_EXTENT_MIN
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
      const step = Math.min(STRETCH_SUB_STEP, remaining) * sign
      if (this.stretchAxis === 'x') {
        halfExtents.x += step
      } else if (this.stretchAxis === 'y') {
        halfExtents.y += step
        position.y = bottom + halfExtents.y
      } else {
        halfExtents.z += step
      }

      if (!this.physics.canPose(block, position, halfExtents, block.yaw)) {
        // Roll the failed sub-step back so the scratch pose stays valid.
        if (this.stretchAxis === 'x') {
          halfExtents.x -= step
        } else if (this.stretchAxis === 'y') {
          halfExtents.y -= step
          position.y = bottom + halfExtents.y
        } else {
          halfExtents.z -= step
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
    const maxAngle = STRETCH_SUB_STEP / Math.max(circumradius, 1e-6)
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

    const frameAngle = ROTATION_SPEED * deltaTime
    let frameCost = 0
    if (this.mana !== undefined) {
      frameCost =
        deltaTime * blockVolume(block.halfExtents) * this.manaCosts.manaRotationPerSecondPerVolume
      if (!this.mana.canAfford(frameCost)) {
        return // the pool cannot pay for even one step of turning
      }
    }

    const applied = this.rotateBy(turn * frameAngle)
    if (this.mana !== undefined && applied > 0) {
      // Charge by the time actually spent turning: a sweep stopped by an
      // obstruction pays only for the arc it made.
      this.mana.spend(frameCost * Math.min(applied / frameAngle, 1))
    }
    // Audio feedback (batch B): one per held step; the blocked edge drives
    // the "pressed against something" click on the director's side.
    this.rotatedPayload.position = block.position
    this.rotatedPayload.volume = blockVolume(block.halfExtents)
    this.rotatedPayload.applied = applied
    this.rotatedPayload.blocked = applied === 0
    eventBus.emit('manipulation:rotated', this.rotatedPayload)
  }

  /** Pick the hovered block and update the highlight wireframe. */
  private update(): void {
    if (this.isDisposed) return

    this.hovered = input.hasPointer ? this.pickBlock() : null

    const target = this.selected ?? this.hovered
    if (!target) {
      this.highlight.visible = false
      return
    }

    if (this.selected) {
      this.highlightMaterial.color.setHex(COLOR_SELECTED)
    } else {
      this.highlightMaterial.color.setHex(
        this.isOperable(target, this.player.position) ? COLOR_OPERABLE : COLOR_BLOCKED,
      )
    }
    this.highlight.visible = true
    // Follow the interpolated render pose, matching the block meshes.
    const alpha = this.engine.fixedAlpha
    this.highlight.position.lerpVectors(target.previousPosition, target.position, alpha)
    this.highlight.rotation.y = target.yaw
    this.highlight.scale.set(
      target.halfExtents.x * 2 + HIGHLIGHT_INFLATE,
      target.halfExtents.y * 2 + HIGHLIGHT_INFLATE,
      target.halfExtents.z * 2 + HIGHLIGHT_INFLATE,
    )
  }

  /** The camera ray through the current pointer position. */
  private getPointerRay(): THREE.Ray {
    // lookAt only rotates the quaternion; matrixWorld needs a refresh before
    // the raycast reads it (the renderer does this every frame in-game).
    this.camera.updateMatrixWorld()
    this.pointerNDC.set(
      (input.pointerX / window.innerWidth) * 2 - 1,
      -(input.pointerY / window.innerHeight) * 2 + 1,
    )
    this.raycaster.setFromCamera(this.pointerNDC, this.camera)
    return this.raycaster.ray
  }

  /** The closest block under the pointer, via a camera ray through its position. */
  private pickBlock(): Block | null {
    const ray = this.getPointerRay()
    // Invisible blocks are not operable, so skip them instead of flashing a
    // highlight on an air wall whenever the pointer crosses the map edge.
    const hit = this.physics.raycast(ray.origin, ray.direction, 200, true)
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
      this.reachDistance(block, block.position, block.halfExtents, playerPosition) <= REACH_DISTANCE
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
    )
    const vertical = Math.max(
      0,
      position.y - halfExtents.y - playerPosition.y,
      playerPosition.y - (position.y + halfExtents.y),
    )
    return Math.hypot(horizontal, vertical)
  }

  /**
   * The block-local horizontal axis most aligned with the character-to-block
   * direction, so the first wheel notch stretches toward where the player
   * looks.
   */
  private defaultStretchAxis(block: Block): StretchAxis {
    // The simulation position: selection runs inside the fixed step.
    const dx = block.position.x - this.player.simulationPosition.x
    const dz = block.position.z - this.player.simulationPosition.z
    const cos = Math.cos(block.yaw)
    const sin = Math.sin(block.yaw)
    const alongX = Math.abs(dx * cos - dz * sin)
    const alongZ = Math.abs(dx * sin + dz * cos)
    return alongX >= alongZ ? 'x' : 'z'
  }
}
