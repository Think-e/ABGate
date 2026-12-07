import * as THREE from 'three'
import type { Engine } from '../core/Engine'
import { eventBus } from '../core/EventSystem'
import { input, MouseButton } from '../core/InputManager'
import { distanceToFootprint } from './Blocks'
import type { Block } from './Blocks'
import type { PhysicsWorld } from './Physics'
import type { Player } from '../entities/Player'

// Tuning constants, grouped by the concern they shape.

// Interaction range, from the character's center to the block's surface.
const REACH_DISTANCE = 8
// Stretch per wheel notch, in meters.
const STRETCH_NOTCH = 0.25
// Half-extent clamp, so blocks stay 0.5–12 m per side.
const HALF_EXTENT_MIN = 0.25
const HALF_EXTENT_MAX = 6
// Largest pose change applied at once, in meters; larger changes are split
// into validated sub-steps so the block stops at the first obstruction. Also
// used as the rotation sub-step's arc length.
const STRETCH_SUB_STEP = 0.05
// Rotation speed while Q / E is held, in radians per second.
const ROTATION_SPEED = THREE.MathUtils.degToRad(120)
// One full turn, for wrapping the block yaw.
const TWO_PI = Math.PI * 2
// Pointer travel under which a left-click release counts as a click, in pixels.
const CLICK_SLOP_PIXELS = 4
// Wireframe grown by this much per axis, so it does not z-fight with the block.
const HIGHLIGHT_INFLATE = 0.02

// Highlight colors: operable, not operable, and currently selected.
const COLOR_OPERABLE = 0x22cc55
const COLOR_BLOCKED = 0xcc3344
const COLOR_SELECTED = 0xeecc33

/** The axis a stretch acts along: a block-local horizontal axis or vertical. */
export type StretchAxis = 'x' | 'z' | 'y'

/** Wrap an angle into [-π, π), the range block yaws are kept inside. */
function wrapAngle(angle: number): number {
  return THREE.MathUtils.euclideanModulo(angle + Math.PI, TWO_PI) - Math.PI
}

/**
 * Lets the player operate free blocks: hover highlighting, click selection,
 * wheel stretching along a chosen axis, and Q / E rotation around the center.
 * Selection and pose validation run in the fixed step; hover picking runs per
 * rendered frame, both through a raycast against the physics world.
 */
export class Manipulation {
  private readonly engine: Engine
  private readonly physics: PhysicsWorld
  private readonly player: Player
  private readonly camera: THREE.Camera
  private readonly raycaster = new THREE.Raycaster()
  private readonly pointerNDC = new THREE.Vector2()
  private readonly highlight: THREE.LineSegments
  private readonly highlightMaterial: THREE.LineBasicMaterial
  // Scratch poses for stretch sub-steps, so validation allocates nothing.
  private readonly scratchPosition = new THREE.Vector3()
  private readonly scratchHalfExtents = new THREE.Vector3()

  private hovered: Block | null = null
  private selected: Block | null = null
  private stretchAxis: StretchAxis = 'x'
  // Stretch requested by wheel notches since the last fixed step, in meters.
  private pendingStretch = 0
  private pressPointerX = 0
  private pressPointerY = 0
  private isPressActive = false
  private isDisposed = false

  // Functions that remove this system's input and loop subscriptions.
  private readonly unsubscribeMouseDown: () => void
  private readonly unsubscribeMouseUp: () => void
  private readonly unsubscribeWheel: () => void
  private readonly unsubscribeKeyDown: () => void
  private readonly unsubscribeFixedUpdate: () => void
  private readonly unsubscribeUpdate: () => void

  /**
   * Create the manipulation system and its highlight wireframe in the scene.
   * Register after `Player`, so the fixed step sees the character's latest position.
   * @param engine The engine providing the scene, camera, loops, and blend fraction.
   * @param physics The collision world whose blocks are operated.
   * @param player The player, for the interaction range and stretch-axis orientation.
   */
  constructor(engine: Engine, physics: PhysicsWorld, player: Player) {
    this.engine = engine
    this.physics = physics
    this.player = player
    this.camera = engine.getCamera()

    this.highlightMaterial = new THREE.LineBasicMaterial({ color: COLOR_OPERABLE })
    this.highlight = new THREE.LineSegments(
      new THREE.EdgesGeometry(new THREE.BoxGeometry(1, 1, 1)),
      this.highlightMaterial,
    )
    this.highlight.visible = false
    engine.getScene().add(this.highlight)

    this.unsubscribeMouseDown = eventBus.on('input:mouseDown', ({ button }) => {
      if (button !== MouseButton.Left || !input.hasPointer) return

      this.isPressActive = true
      this.pressPointerX = input.pointerX
      this.pressPointerY = input.pointerY
    })

    this.unsubscribeMouseUp = eventBus.on('input:mouseUp', ({ button }) => {
      if (button !== MouseButton.Left || !this.isPressActive) return

      this.isPressActive = false
      const moved = Math.hypot(
        input.pointerX - this.pressPointerX,
        input.pointerY - this.pressPointerY,
      )
      if (moved >= CLICK_SLOP_PIXELS) {
        return // a drag: reserved for carrying in a later step
      }
      this.handleClick()
    })

    this.unsubscribeWheel = eventBus.on('input:wheel', ({ deltaY }) => {
      if (!this.selected) return

      this.pendingStretch += (deltaY < 0 ? 1 : -1) * STRETCH_NOTCH
    })

    this.unsubscribeKeyDown = eventBus.on('input:keyDown', ({ code }) => {
      if (code === 'KeyX' && this.selected) {
        // Cycle: first horizontal axis -> other horizontal axis -> vertical.
        this.stretchAxis = this.stretchAxis === 'x' ? 'z' : this.stretchAxis === 'z' ? 'y' : 'x'
      }
    })

    this.unsubscribeFixedUpdate = engine.onFixedUpdate((deltaTime) => this.fixedUpdate(deltaTime))
    this.unsubscribeUpdate = engine.onUpdate(() => this.update())
  }

  /** Unsubscribe from input and loops, and remove the highlight from the scene. */
  dispose(): void {
    if (this.isDisposed) return

    // Release a held block so it does not float forever without an owner.
    this.releaseSelected()
    this.unsubscribeMouseDown()
    this.unsubscribeMouseUp()
    this.unsubscribeWheel()
    this.unsubscribeKeyDown()
    this.unsubscribeFixedUpdate()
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
    if (picked && this.isOperable(picked)) {
      if (this.selected !== picked) {
        // Switching blocks (or picking a new one) releases the previous hold.
        this.releaseSelected()
        this.physics.hold(picked)
        this.selected = picked
        this.stretchAxis = this.defaultStretchAxis(picked)
        return
      }
    }
    this.releaseSelected()
  }

  /** Deselect the held block, releasing it back into rest or fall. */
  private releaseSelected(): void {
    const block = this.selected
    if (!block) {
      return
    }
    this.selected = null
    if (block.state === 'held') {
      this.physics.release(block)
    }
  }

  /** Run one fixed step: revalidate the selection, then stretch and rotate. */
  private fixedUpdate(deltaTime: number): void {
    if (this.isDisposed) return

    // A held block stays held; only a state lost outside this system (which
    // should not happen) drops the selection.
    if (this.selected && this.selected.state !== 'held') {
      this.selected = null
    }
    if (!this.selected) {
      this.pendingStretch = 0
      return
    }

    this.applyStretch()
    this.applyRotation(deltaTime)
  }

  /** Apply the wheel notches accumulated since the last fixed step. */
  private applyStretch(): void {
    if (this.pendingStretch === 0) {
      return
    }

    const total = this.pendingStretch
    this.pendingStretch = 0
    const sign = Math.sign(total)
    let remaining = Math.abs(total)
    while (remaining > 1e-9) {
      const wanted = Math.min(STRETCH_SUB_STEP, remaining) * sign
      const applied = this.tryStretch(wanted)
      if (applied === 0) {
        break // stopped against a neighbor or the character
      }
      remaining -= applied
    }
  }

  /** Rotate the selected block by `angle` radians (positive: counterclockwise). */
  private rotateBy(angle: number): void {
    const block = this.selected
    if (!block || (block.state !== 'resting' && block.state !== 'held')) {
      return
    }

    // Split the turn into sub-steps whose outer-edge arc stays under the
    // sub-step length, so the sweep cannot skip past an obstruction.
    const circumradius = Math.hypot(block.halfExtents.x, block.halfExtents.z)
    const maxAngle = STRETCH_SUB_STEP / Math.max(circumradius, 1e-6)
    const sign = Math.sign(angle)
    let remaining = Math.abs(angle)
    while (remaining > 1e-9) {
      const wanted = Math.min(maxAngle, remaining) * sign
      const applied = this.tryRotate(wanted)
      if (applied === 0) {
        break // stopped against a neighbor or the character
      }
      remaining -= applied
    }
  }

  /**
   * Rotate the selected block around its center by up to `delta` radians,
   * validated against neighbors and the character.
   * @returns The applied magnitude, or 0 when the pose change was blocked.
   */
  private tryRotate(delta: number): number {
    const block = this.selected
    if (!block || (block.state !== 'resting' && block.state !== 'held')) {
      return 0
    }

    const yaw = wrapAngle(block.yaw + delta)
    if (!this.physics.canPose(block, block.position, block.halfExtents, yaw)) {
      return 0
    }
    this.physics.setPose(block, block.position, block.halfExtents, yaw)
    return Math.abs(delta)
  }

  /** Rotate the selected block while Q / E is held. */
  private applyRotation(deltaTime: number): void {
    const turn =
      (input.isActionPressed('rotateBlockLeft') ? 1 : 0) -
      (input.isActionPressed('rotateBlockRight') ? 1 : 0)
    if (turn !== 0) {
      this.rotateBy(turn * ROTATION_SPEED * deltaTime)
    }
  }

  /**
   * Stretch the selected block by up to `delta` meters along the current axis,
   * clamped to the size limits and validated against neighbors and the
   * character.
   * @returns The applied magnitude, or 0 when the pose change was blocked.
   */
  private tryStretch(delta: number): number {
    const block = this.selected
    if (!block || (block.state !== 'resting' && block.state !== 'held')) {
      return 0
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
    const applied = THREE.MathUtils.clamp(delta, -allowance, allowance)
    if (Math.abs(applied) < 1e-9) {
      return 0
    }

    if (this.stretchAxis === 'x') {
      halfExtents.x += applied
    } else if (this.stretchAxis === 'y') {
      // Vertical stretches anchor at the bottom face. Deriving the center from
      // the anchor instead of accumulating position.y keeps a face-touching
      // support pair exactly separated under canPose's strict comparison —
      // accumulating both independently lets one ulp of rounding turn "touch"
      // into "overlap" and stall the stretch.
      const bottom = block.position.y - block.halfExtents.y
      halfExtents.y += applied
      position.y = bottom + halfExtents.y
    } else {
      halfExtents.z += applied
    }

    if (!this.physics.canPose(block, position, halfExtents, block.yaw)) {
      return 0
    }
    this.physics.setPose(block, position, halfExtents, block.yaw)
    return Math.abs(applied)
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
      this.highlightMaterial.color.setHex(this.isOperable(target) ? COLOR_OPERABLE : COLOR_BLOCKED)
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

  /** The closest block under the pointer, via a camera ray through its position. */
  private pickBlock(): Block | null {
    // lookAt only rotates the quaternion; matrixWorld needs a refresh before
    // the raycast reads it (the renderer does this every frame in-game).
    this.camera.updateMatrixWorld()
    this.pointerNDC.set(
      (input.pointerX / window.innerWidth) * 2 - 1,
      -(input.pointerY / window.innerHeight) * 2 + 1,
    )
    this.raycaster.setFromCamera(this.pointerNDC, this.camera)
    const hit = this.physics.raycast(this.raycaster.ray.origin, this.raycaster.ray.direction, 200)
    return hit?.block ?? null
  }

  /** Whether the block can be operated: free and within the interaction range. */
  private isOperable(block: Block): boolean {
    if (!this.physics.isFree(block)) {
      return false
    }
    const position = this.player.position
    const horizontal = distanceToFootprint(block, position.x, position.z)
    const vertical = Math.max(0, block.aabb.min.y - position.y, position.y - block.aabb.max.y)
    return Math.hypot(horizontal, vertical) <= REACH_DISTANCE
  }

  /**
   * The block-local horizontal axis most aligned with the character-to-block
   * direction, so the first wheel notch stretches toward where the player
   * looks.
   */
  private defaultStretchAxis(block: Block): StretchAxis {
    const dx = block.position.x - this.player.position.x
    const dz = block.position.z - this.player.position.z
    const cos = Math.cos(block.yaw)
    const sin = Math.sin(block.yaw)
    const alongX = Math.abs(dx * cos - dz * sin)
    const alongZ = Math.abs(dx * sin + dz * cos)
    return alongX >= alongZ ? 'x' : 'z'
  }
}
