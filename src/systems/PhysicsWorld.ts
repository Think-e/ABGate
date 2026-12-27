import * as THREE from 'three'

import { physicsConfig } from '../config/physics'
import type { CharacterShape } from '../config/player'
import { fromLocal, toLocal } from '../core/math'
import type { Block, BlockHit, BlockShape, BlockSpec } from './Blocks'
import {
  blocksOverlap,
  closestFootprintPoint,
  computeAabb,
  createBlock,
  createBlockRaycastScratch,
  distanceToFootprint,
  footprintsOverlap,
  raycastBlock,
  TOUCH_EPSILON,
} from './Blocks'
import { cellKeysForAabb, SpatialHash } from './SpatialHash'

// Tolerance for a face-to-face support match: |block bottom − surface top|.
const SUPPORT_FACE_EPSILON = 0.001
// Tolerance for "the block's bottom sits on the character's head".
const HEAD_SUPPORT_EPSILON = 1e-6

/** Contact flags produced by one character movement step. */
interface CharacterMoveResult {
  grounded: boolean
  hitCeiling: boolean
  /**
   * Speed in world units per second that wall surfaces removed from the
   * velocity this step (the component pointing into the wall), 0 when no wall
   * was touched. Landing on floors is not a wall.
   */
  wallSpeed: number
}

/** The closest hit of a ray against the block world. */
interface RaycastHit {
  /** Distance from the ray origin in world units. */
  distance: number
  /** World-space outward normal of the entered face; null when the origin starts inside. */
  normal: THREE.Vector3 | null
  /** The block that was hit. */
  block: Block
}

/** A block that just landed during `step()`, with its landing speed. */
export interface BlockLanding {
  /** The landing block, resting from now on. */
  block: Block
  /** The block's downward speed at the moment of landing, in world units per second. */
  impactSpeed: number
}

/** A block that just landed on the character's head during `step()`; the head
 * turns the speed into damage. */
export type HeadImpact = BlockLanding

/** The dynamic events one `step()` produced; the arrays are reused until the
 * same world's next `step()` call. */
export interface StepResult {
  /** Blocks that landed on the character's head this step, for damage. */
  readonly headImpacts: readonly HeadImpact[]
  /** Every block that landed this step — head landings included — for sound. */
  readonly landings: readonly BlockLanding[]
}

/**
 * Block collision world: yaw-rotated cuboids ("blocks") indexed in a sparse
 * hash, plus characters moved with vertical-then-horizontal resolution.
 * Pure simulation logic with no rendering or DOM dependencies.
 *
 * The hash is a coarse filter; each phase applies the precise test (footprint
 * distance, top-face height) per candidate. Per-step motion must stay smaller
 * than collider thickness: with 60 Hz steps and colliders at least 0.5 thick,
 * speeds up to 30 m/s are safe. Grounded support, vertical tunneling, and
 * horizontal push-out each get their own pass, in that order.
 *
 * Block dynamics are intentionally minimal: resting blocks never move, and a
 * block that loses its support falls straight down (`step`). The character's
 * head is a landing surface like any other: a released block lands on it and
 * stays until the character steps away. A held block — the current selection —
 * ignores gravity until `release` returns it to rest or fall; it presses
 * nothing, but resting blocks may stand on it, and they fall when it moves
 * out from under them. All pose changes go through `setPose`, which keeps the
 * index and the support relations (supports / pressedBy) in sync.
 */
export class PhysicsWorld {
  private readonly hash = new SpatialHash()
  private readonly blockSet = new Set<Block>()
  private readonly falling = new Set<Block>()
  // Blocks that landed during the latest step(). Their previousPosition still
  // holds the pre-landing pose — the landing blend's "from" side — and is
  // snapped onto the rest pose at the start of the next step() (see step()).
  private readonly landedLastStep = new Set<Block>()
  // Resting blocks whose only support is the character's head. They fall again
  // once the character steps out from under them.
  private readonly characterSupported = new Set<Block>()
  // The character cylinder from the latest moveCharacter call, for head landings.
  private characterPosition: THREE.Vector3 | null = null
  private characterShape: CharacterShape | null = null
  private readonly noLandingWarned = new WeakSet<Block>()
  // Head landings of this world's latest step; valid until this world's next
  // step() call. Per-instance, so two worlds' results cannot overwrite each
  // other through a shared buffer.
  private readonly stepHeadImpacts: HeadImpact[] = []
  // Every landing of this world's latest step (head landings included, as the
  // same objects); same validity and per-instance rules as above.
  private readonly stepLandings: BlockLanding[] = []
  // Scratch of the push-out while the character's center is inside a block's
  // footprint: the offset in the block's frame, then the way out in world axes.
  private readonly scratchLocal = new THREE.Vector3()
  // Scratch of this world's queries, so simulation allocates nothing. All of
  // it is per-instance, like the step-result arrays above, so two worlds'
  // interleaved queries cannot overwrite each other through a shared buffer.
  // A visit callback must still not start another query on this world: the
  // shared visit stamps and the scratch box itself would both be clobbered
  // (the rule lives on SpatialHash.query).
  private readonly scratchBox = new THREE.Box3()
  private readonly scratchClosest = new THREE.Vector2()
  private readonly scratchExpanded = new THREE.Vector3()
  private readonly scratchFootprint = new THREE.Vector3()
  private readonly scratchCellKeys: number[] = []
  private readonly raycastScratch = createBlockRaycastScratch()

  /** Number of blocks in the world. */
  get blockCount(): number {
    return this.blockSet.size
  }

  /** Read-only traversal of every block registered in the world. */
  get blocks(): ReadonlySet<Block> {
    return this.blockSet
  }

  /**
   * Add a block and register it in the spatial index.
   * @param spec Center, full size, yaw, and flags of the block. Vectors are cloned.
   * @returns The created block.
   */
  addBlock(spec: BlockSpec): Block {
    const block = createBlock(spec)
    this.hash.insert(block)
    this.blockSet.add(block)
    this.refreshSupport(block)
    return block
  }

  /**
   * Remove a block from the simulation and the index, and clear its support
   * relations. The blocks resting on it are refreshed afterwards: they lose
   * this support and fall, or settle on whatever else is below them.
   */
  removeBlock(block: Block): void {
    // A block leaving the world is no longer held: whoever selected it drops
    // the selection once the state changes, instead of keeping a hold on a
    // block that is no longer here.
    if (block.state === 'held') {
      block.state = 'resting'
    }
    const riders = [...block.pressedBy]
    this.hash.remove(block)
    this.blockSet.delete(block)
    this.falling.delete(block)
    this.landedLastStep.delete(block)
    this.characterSupported.delete(block)
    this.detachSupports(block)
    for (const supported of block.pressedBy) {
      supported.supports.delete(block)
    }
    block.pressedBy.clear()
    // Refresh only after the block is gone from the index, or the riders'
    // bottom queries would still find it as a support.
    for (const rider of riders) {
      this.refreshSupport(rider)
    }
  }

  /**
   * Remove every block and reset simulation tracking state so a new level can
   * be loaded into the same physics world without stale state or references.
   */
  clear(): void {
    for (const block of this.blockSet) {
      block.supports.clear()
      block.pressedBy.clear()
      // Same as removeBlock(): nothing that leaves the world stays held.
      if (block.state === 'held') {
        block.state = 'resting'
      }
    }
    this.hash.clear()
    this.blockSet.clear()
    this.falling.clear()
    this.landedLastStep.clear()
    this.characterSupported.clear()
    this.characterPosition = null
    this.characterShape = null
  }

  /**
   * Visit every block whose cached aabb intersects the box (touching counts).
   * A coarse aabb-level query for region checks such as vision cones; use
   * the geometry helpers for precise tests.
   */
  query(aabb: THREE.Box3, visit: (block: Block) => void): void {
    this.hash.query(aabb, visit)
  }

  /**
   * Cast a ray against all blocks. The direction is normalized internally, so
   * the distance is in world units. Pass `skipInvisible` for rays that model
   * vision or pointing (camera occlusion, block picking) — invisible blocks
   * such as the level boundary air walls must not block them. Default false,
   * so gameplay queries like support checks still see every block.
   * @returns The closest hit with its block and face normal, or null when nothing is hit.
   */
  raycast(
    origin: THREE.Vector3,
    direction: THREE.Vector3,
    maxDistance: number,
    skipInvisible = false,
  ): RaycastHit | null {
    // Holder object: the closure writes it, and property narrowing survives
    // the call, unlike narrowing on closure-assigned locals. The hash only
    // holds full blocks, so the generic `raycastBlock` hands back a Block hit.
    const best = { hit: null as BlockHit<Block> | null, distance: Infinity }
    this.hash.raycast(origin, direction, maxDistance, (block) => {
      if (skipInvisible && block.invisible) {
        return best.hit === null ? null : best.distance
      }
      const hit = raycastBlock(origin, direction, maxDistance, block, this.raycastScratch)
      if (hit !== null && hit.distance < best.distance) {
        best.distance = hit.distance
        best.hit = hit
      }
      return best.hit === null ? null : best.distance
    })

    if (best.hit === null) {
      return null
    }
    return { distance: best.hit.distance, normal: best.hit.normal, block: best.hit.block }
  }

  /**
   * Move one character cylinder through the block world for a single step.
   *
   * On contact the character keeps a small skin gap to the surface: horizontal
   * resolution slides along the surface by removing only the velocity component
   * pointing into it, so callers can re-apply forces every step.
   * @param position Cylinder center, updated in place.
   * @param velocity Character velocity in world units per second, updated in place.
   * @param deltaTime Step length in seconds.
   * @param shape Radius and half height of the character cylinder.
   * @returns Contact flags for this step.
   */
  moveCharacter(
    position: THREE.Vector3,
    velocity: THREE.Vector3,
    deltaTime: number,
    shape: CharacterShape,
  ): CharacterMoveResult {
    const result: CharacterMoveResult = { grounded: false, hitCeiling: false, wallSpeed: 0 }

    // Remember the character for hover checks in step().
    this.characterPosition = position
    this.characterShape = shape

    // Settle onto support so the rest height stays deterministic.
    const supportTop = this.findSupportTop(position, shape)
    if (supportTop !== null && velocity.y <= 0) {
      velocity.y = 0
      position.y = supportTop + shape.halfHeight + physicsConfig.contactSkin
      result.grounded = true
    }

    if (velocity.y !== 0) {
      this.resolveVertical(position, velocity, deltaTime, shape, result)
    }

    position.x += velocity.x * deltaTime
    position.z += velocity.z * deltaTime
    this.resolveHorizontal(position, velocity, shape, result)

    return result
  }

  /**
   * Find the highest surface below the character's feet within contact range.
   * @returns The support's top height, or null when the character is airborne.
   */
  private findSupportTop(position: THREE.Vector3, shape: CharacterShape): number | null {
    const bottom = position.y - shape.halfHeight
    this.scratchBox.min.set(
      position.x - shape.radius,
      bottom - physicsConfig.groundProbeDepth,
      position.z - shape.radius,
    )
    this.scratchBox.max.set(
      position.x + shape.radius,
      bottom + physicsConfig.supportUpTolerance,
      position.z + shape.radius,
    )

    let supportTop: number | null = null
    this.hash.query(this.scratchBox, (block) => {
      const top = block.aabb.max.y
      if (
        top > bottom + physicsConfig.supportUpTolerance ||
        top < bottom - physicsConfig.groundProbeDepth
      ) {
        return
      }
      if (
        distanceToFootprint(block, position.x, position.z, this.scratchFootprint) >= shape.radius
      ) {
        return
      }
      if (supportTop === null || top > supportTop) {
        supportTop = top
      }
    })

    return supportTop
  }

  /**
   * Integrate the vertical velocity and stop on the first top face crossed
   * from above (landing) or bottom face crossed from below (ceiling). Only
   * faces the character was clear of before the step can stop it, so a fast
   * fall cannot tunnel through a thin block and a wall side cannot fling the
   * character to a block top.
   */
  private resolveVertical(
    position: THREE.Vector3,
    velocity: THREE.Vector3,
    deltaTime: number,
    shape: CharacterShape,
    result: CharacterMoveResult,
  ): void {
    const falling = velocity.y < 0
    const bottomBefore = position.y - shape.halfHeight
    const headBefore = position.y + shape.halfHeight
    position.y += velocity.y * deltaTime
    const bottomAfter = position.y - shape.halfHeight
    const headAfter = position.y + shape.halfHeight

    // Sweep region between the pre- and post-step cylinder, padded for the
    // coarse query.
    this.scratchBox.min.set(
      position.x - shape.radius,
      Math.min(bottomBefore, bottomAfter),
      position.z - shape.radius,
    )
    this.scratchBox.max.set(
      position.x + shape.radius,
      Math.max(headBefore, headAfter),
      position.z + shape.radius,
    )

    // Landing picks the highest crossed top, ceiling the lowest crossed bottom.
    let resolvedY: number | null = null
    let bestTop = -Infinity
    let bestBottomFace = Infinity
    this.hash.query(this.scratchBox, (block) => {
      if (
        distanceToFootprint(block, position.x, position.z, this.scratchFootprint) >= shape.radius
      ) {
        return
      }
      const top = block.aabb.max.y
      const bottomFace = block.aabb.min.y
      if (falling) {
        if (bottomBefore >= top && bottomAfter < top && headAfter > bottomFace && top > bestTop) {
          bestTop = top
          resolvedY = top + shape.halfHeight + physicsConfig.contactSkin
        }
      } else if (
        headBefore <= bottomFace &&
        headAfter > bottomFace &&
        bottomAfter < top &&
        bottomFace < bestBottomFace
      ) {
        bestBottomFace = bottomFace
        resolvedY = bottomFace - shape.halfHeight - physicsConfig.contactSkin
      }
    })

    if (resolvedY !== null) {
      position.y = resolvedY
      velocity.y = 0
      if (falling) {
        result.grounded = true
      } else {
        result.hitCeiling = true
      }
    }
  }

  /**
   * Push the character cylinder out of every wall-like block it overlaps or
   * stands within the contact skin of, sliding along the surface: the pass
   * contacts out to the push-out separation (radius plus the contact skin),
   * so a held key pressing into the wall has its into-wall velocity component
   * removed every step. Contacting only at bare overlap instead would let the
   * character drift through the skin gap with the input velocity rebuilt, and
   * wall contact would then sawtooth that velocity between "input rebuilt"
   * and "wall removed" every few steps — reading as a high-frequency pose
   * flicker to anything consuming the velocity, the animation state machine
   * included. Floor-like tops (at or below foot level) are steppable and left
   * alone. Corners can push the character back into a neighbor, so the pass
   * repeats up to physicsConfig.maxPushoutIterations times.
   */
  private resolveHorizontal(
    position: THREE.Vector3,
    velocity: THREE.Vector3,
    shape: CharacterShape,
    result: CharacterMoveResult,
  ): void {
    // The separation the push-out targets, and the contact band around it.
    const separation = shape.radius + physicsConfig.contactSkin
    for (let iteration = 0; iteration < physicsConfig.maxPushoutIterations; iteration++) {
      const feet = position.y - shape.halfHeight
      const head = position.y + shape.halfHeight
      this.scratchBox.min.set(
        position.x - separation,
        feet - physicsConfig.contactSkin,
        position.z - separation,
      )
      this.scratchBox.max.set(
        position.x + separation,
        head + physicsConfig.contactSkin,
        position.z + separation,
      )

      // Holder object, for the same narrowing reason as in raycast().
      const nearest = { block: null as Block | null, distance: separation }
      this.hash.query(this.scratchBox, (block) => {
        if (block.aabb.max.y <= feet + physicsConfig.supportUpTolerance) {
          return // floor-like: standing height or a steppable ledge
        }
        if (block.aabb.min.y >= head - TOUCH_EPSILON) {
          return // flush with the head (a block resting on it) or fully above it
        }
        const distance = distanceToFootprint(block, position.x, position.z, this.scratchFootprint)
        if (distance < nearest.distance) {
          nearest.distance = distance
          nearest.block = block
        }
      })

      if (nearest.block === null) {
        return
      }
      this.pushOutOfBlock(position, velocity, shape, nearest.block, result)
    }
  }

  /**
   * Push the character out of one block along the footprint surface. Outside
   * the footprint the normal runs from the closest footprint point to the
   * center; when the center is inside, the nearest face is chosen instead.
   * The velocity component pointing into the surface is removed, so motion
   * slides along walls.
   */
  private pushOutOfBlock(
    position: THREE.Vector3,
    velocity: THREE.Vector3,
    shape: CharacterShape,
    block: Block,
    result: CharacterMoveResult,
  ): void {
    closestFootprintPoint(block, position.x, position.z, this.scratchClosest, this.scratchFootprint)
    let normalX = position.x - this.scratchClosest.x
    let normalZ = position.z - this.scratchClosest.y // Vector2.y carries world z
    const distance = Math.hypot(normalX, normalZ)

    if (distance > 1e-9) {
      normalX /= distance
      normalZ /= distance
      const push = shape.radius - distance + physicsConfig.contactSkin
      position.x += normalX * push
      position.z += normalZ * push
    } else {
      // Center inside the footprint: exit through the nearest face in the
      // block's local frame.
      toLocal(
        block.yaw,
        position.x - block.position.x,
        position.z - block.position.z,
        this.scratchLocal,
      )
      const lx = this.scratchLocal.x
      const lz = this.scratchLocal.z
      const margin = shape.radius + physicsConfig.contactSkin
      // Distance to shift along each local axis (with its sign) to clear the face.
      const exits = [
        { shift: block.halfExtents.x + margin - lx, axisX: 1, axisZ: 0 },
        { shift: lx + block.halfExtents.x + margin, axisX: -1, axisZ: 0 },
        { shift: block.halfExtents.z + margin - lz, axisX: 0, axisZ: 1 },
        { shift: lz + block.halfExtents.z + margin, axisX: 0, axisZ: -1 },
      ]
      let best = exits[0]
      for (let i = 1; i < exits.length; i++) {
        if (exits[i].shift < best.shift) {
          best = exits[i]
        }
      }
      // Rotate the local shift and face normal back to world axes.
      const shift = fromLocal(
        block.yaw,
        best.axisX * best.shift,
        best.axisZ * best.shift,
        this.scratchLocal,
      )
      position.x += shift.x
      position.z += shift.z
      fromLocal(block.yaw, best.axisX, best.axisZ, this.scratchLocal)
      normalX = this.scratchLocal.x
      normalZ = this.scratchLocal.z
    }

    const intoSurface = velocity.x * normalX + velocity.z * normalZ
    if (intoSurface < 0) {
      velocity.x -= normalX * intoSurface
      velocity.z -= normalZ * intoSurface
      // Report the removed magnitude; a step may push out of several walls
      // (corner iterations), and the hardest impact is the one that counts.
      const removed = -intoSurface
      if (removed > result.wallSpeed) {
        result.wallSpeed = removed
      }
    }
  }

  /**
   * Apply a new pose to a block and refresh the index and support relations.
   * This is the only sanctioned way to move, stretch, or rotate a resting or
   * held block; it throws on a falling block, whose pose the fall owns until
   * it lands, and on a block that is not in this world. A non-fixed resting
   * block left without support starts falling.
   */
  setPose(block: Block, position: THREE.Vector3, halfExtents: THREE.Vector3, yaw: number): void {
    this.assertInWorld(block)
    if (block.state === 'falling') {
      throw new Error('setPose only accepts resting or held blocks')
    }
    block.position.copy(position)
    block.halfExtents.copy(halfExtents)
    block.yaw = yaw
    computeAabb(block.position, block.halfExtents, block.yaw, block.aabb, this.scratchExpanded)
    // A discrete pose change snaps: falls own the previous-position interpolation.
    block.previousPosition.copy(block.position)
    this.hash.update(block)
    this.refreshSupport(block)
  }

  /**
   * Check whether a hypothetical new pose for the block is free of overlaps
   * with other blocks and the character. Support consequences are not
   * considered: a pose that leaves the block unsupported is allowed, and the
   * block then falls. Throws when the block is not in this world.
   */
  canPose(block: Block, position: THREE.Vector3, halfExtents: THREE.Vector3, yaw: number): boolean {
    this.assertInWorld(block)
    const candidate: BlockShape = { position, halfExtents, yaw }
    computeAabb(position, halfExtents, yaw, this.scratchBox, this.scratchExpanded)

    let blocked = false
    this.hash.query(this.scratchBox, (other) => {
      if (other !== block && !blocked && blocksOverlap(candidate, other)) {
        blocked = true
      }
    })
    if (blocked) {
      return false
    }

    const character = this.characterPosition
    const shape = this.characterShape
    if (character && shape) {
      if (
        distanceToFootprint(candidate, character.x, character.z, this.scratchFootprint) <
        shape.radius
      ) {
        const feet = character.y - shape.halfHeight
        const head = character.y + shape.halfHeight
        const bottom = position.y - halfExtents.y
        const top = position.y + halfExtents.y
        if (feet < top && head > bottom) {
          return false
        }
      }
    }
    return true
  }

  /** Whether the block can be picked up: resting, not fixed, and with nothing on top. */
  isFree(block: Block): boolean {
    return block.state === 'resting' && !block.fixed && block.pressedBy.size === 0
  }

  /**
   * Take a free block into the held state: it ignores gravity, presses
   * nothing, and hovers where it is until released. Selecting a block calls
   * this. Returns false and leaves the block untouched when it is not free
   * (not resting, fixed, or with a block standing on it); throws when the
   * block is not in this world.
   */
  hold(block: Block): boolean {
    this.assertInWorld(block)
    if (!this.isFree(block)) {
      return false
    }
    this.detachSupports(block)
    this.characterSupported.delete(block)
    block.state = 'held'
    return true
  }

  /**
   * Release a held block back into the world: it rests on whatever is below
   * it, or starts falling (possibly onto the character's head). Deselecting
   * calls this. Throws when the block is not in this world.
   */
  release(block: Block): void {
    this.assertInWorld(block)
    if (block.state !== 'held') {
      return
    }
    block.state = 'resting'
    this.refreshSupport(block)
  }

  /**
   * Fail loudly on a stale reference: a block that left this world through
   * `removeBlock()` or `clear()`, such as the held block of a level that was
   * just switched away from. Operating on one used to corrupt the index
   * silently — `setPose` registered the block again without it being part of
   * the world — so every entry point that poses, holds, or releases checks
   * membership first.
   */
  private assertInWorld(block: Block): void {
    if (!this.blockSet.has(block)) {
      throw new Error(
        `block ${block.id} is not in this world: it was removed or the world was cleared`,
      )
    }
  }

  /**
   * Advance block dynamics one fixed step: drop head-supported blocks the
   * character has stepped away from, then move falling blocks down onto the
   * highest support below (a resting or held block's top, or the character's
   * head). Call before character movement, so manipulations see settled
   * blocks.
   * @returns This step's dynamic events; the arrays are reused per world, so
   *   consume them before this world's next step.
   */
  step(deltaTime: number): StepResult {
    this.stepHeadImpacts.length = 0
    this.stepLandings.length = 0

    // Last step's landings have had their blend frames, so their stale
    // pre-landing previousPosition must stop feeding the render blend: a
    // resting block never moves again, and nobody else would resync the pose
    // pair — every frame would then draw the block somewhere between the
    // in-air pose and the rest pose, wherever that frame's leftover
    // accumulator (the blend fraction) happens to land, which reads as a
    // small up-down flicker while the frame pacing jitters. Falling blocks
    // rewrite previousPosition every step; resting ones never do.
    if (this.landedLastStep.size > 0) {
      for (const block of this.landedLastStep) {
        block.previousPosition.copy(block.position)
      }
      this.landedLastStep.clear()
    }

    if (this.characterSupported.size > 0) {
      const dropped: Block[] = []
      for (const block of this.characterSupported) {
        if (!this.characterSupports(block)) {
          dropped.push(block)
        }
      }
      for (const block of dropped) {
        this.characterSupported.delete(block)
        this.beginFall(block)
      }
    }

    if (this.falling.size === 0) {
      return { headImpacts: this.stepHeadImpacts, landings: this.stepLandings }
    }

    const landed: Array<{ block: Block; onCharacter: boolean }> = []
    for (const block of this.falling) {
      const landingTop = this.findLandingTop(block)
      if (landingTop === -Infinity) {
        if (!this.noLandingWarned.has(block)) {
          this.noLandingWarned.add(block)
          console.warn(
            `block ${block.id} has no landing surface below; ` +
              'the level is missing ground under its footprint.',
          )
        }
        if (block.position.y <= physicsConfig.fallFloorY) {
          // Stop descending at the safety floor so an escaped block never leaves
          // the indexed volume and freezes other falling blocks.
          block.previousPosition.copy(block.position)
          block.fallSpeed = 0
          continue
        }
      }

      block.previousPosition.copy(block.position)
      block.fallSpeed = Math.min(
        block.fallSpeed + physicsConfig.fallGravity * deltaTime,
        physicsConfig.fallTerminalSpeed,
      )
      let nextY = block.position.y - block.fallSpeed * deltaTime
      if (landingTop === -Infinity && nextY < physicsConfig.fallFloorY) {
        nextY = physicsConfig.fallFloorY
        block.fallSpeed = 0
      }
      block.position.y = nextY
      computeAabb(block.position, block.halfExtents, block.yaw, block.aabb, this.scratchExpanded)
      this.hash.update(block)

      if (block.aabb.min.y <= landingTop) {
        // The speed of the descent that just ended is the impact the landing
        // surface receives; the head turns it into damage.
        const impactSpeed = block.fallSpeed
        block.position.y = landingTop + block.halfExtents.y
        computeAabb(block.position, block.halfExtents, block.yaw, block.aabb, this.scratchExpanded)
        this.hash.update(block)
        block.fallSpeed = 0
        block.state = 'resting'
        // The landing blend keeps animating this step's descent for the frames
        // until the next step, which snaps the stale pose pair (see above).
        this.landedLastStep.add(block)
        const onCharacter = this.characterSupports(block)
        landed.push({ block, onCharacter })
        const landing: BlockLanding = { block, impactSpeed }
        this.stepLandings.push(landing)
        if (onCharacter) {
          this.stepHeadImpacts.push(landing)
        }
      }
    }

    for (const { block, onCharacter } of landed) {
      this.falling.delete(block)
      if (onCharacter) {
        // The head is the support: exempt the block from the unsupported
        // fall check inside refreshSupport.
        this.characterSupported.add(block)
      }
      this.refreshSupport(block)
    }

    return { headImpacts: this.stepHeadImpacts, landings: this.stepLandings }
  }

  /**
   * Recompute support relations, overlaps, and index bookkeeping from scratch
   * and report every violation found. O(n²) in blocks; meant for tests and
   * debug tooling, not for the game loop.
   */
  checkInvariants(): string[] {
    const violations: string[] = []
    const all = [...this.blockSet]

    for (const block of all) {
      // 1. resting supports match geometry, recomputed by linear scan.
      if (block.state === 'resting') {
        const expected = this.supportsFromScratch(block, all)
        for (const a of expected) {
          if (!block.supports.has(a)) {
            violations.push(`block ${block.id}: missing support relation ${a.id} -> ${block.id}`)
          }
        }
        for (const a of block.supports) {
          if (!expected.has(a)) {
            violations.push(`block ${block.id}: stale support relation ${a.id} -> ${block.id}`)
          }
        }
        if (!block.fixed && block.supports.size === 0 && !this.characterSupported.has(block)) {
          violations.push(`block ${block.id}: resting without support`)
        }
      } else if (block.supports.size > 0) {
        violations.push(`block ${block.id}: ${block.state} but still holding support relations`)
      }

      // 2. support relations are symmetric.
      for (const a of block.supports) {
        if (!a.pressedBy.has(block)) {
          violations.push(`block ${block.id}: supports ${a.id} without being in its pressedBy`)
        }
      }
      for (const a of block.pressedBy) {
        if (!a.supports.has(block)) {
          violations.push(`block ${block.id}: pressed by ${a.id} without being in its supports`)
        }
      }

      // 3. index cells exactly cover the aabb.
      cellKeysForAabb(block.aabb, this.scratchCellKeys)
      if (this.scratchCellKeys.length !== block.cells.length) {
        violations.push(
          `block ${block.id}: registered in ${block.cells.length} cells, expected ${this.scratchCellKeys.length}`,
        )
      } else {
        for (let i = 0; i < this.scratchCellKeys.length; i++) {
          if (this.scratchCellKeys[i] !== block.cells[i]) {
            violations.push(`block ${block.id}: stale spatial-hash cells`)
            break
          }
        }
      }
    }

    // 4. no two resting blocks overlap.
    for (let i = 0; i < all.length; i++) {
      for (let j = i + 1; j < all.length; j++) {
        const a = all[i]
        const b = all[j]
        if (a.state === 'resting' && b.state === 'resting' && blocksOverlap(a, b)) {
          violations.push(`blocks ${a.id} and ${b.id} overlap while resting`)
        }
      }
    }

    for (const block of all) {
      if ((block.state === 'falling') !== this.falling.has(block)) {
        violations.push(
          `block ${block.id}: falling state ${block.state} out of sync with the fall set`,
        )
      }
    }
    for (const block of this.characterSupported) {
      if (block.state !== 'resting') {
        violations.push(`block ${block.id}: head-supported but in state ${block.state}`)
      }
    }

    return violations
  }

  /** Drop the block's half of its support relations. */
  private detachSupports(block: Block): void {
    for (const supported of block.supports) {
      supported.pressedBy.delete(block)
    }
    block.supports.clear()
  }

  /**
   * Recompute which resting or held blocks the block rests on (face flush
   * within epsilon and footprints overlapping), rebuild both sides of the
   * relations, and start a fall when a non-fixed resting block has no support
   * left. Held blocks press nothing and keep no supports of their own, but
   * they can be pressed: their riders are refreshed (and fall once the held
   * block moves out from under them), and flush overhangs above gain them as
   * a support.
   */
  private refreshSupport(block: Block): void {
    this.detachSupports(block)
    if (block.state === 'held') {
      // Refresh the riders while they are still in pressedBy: each detach
      // drops its relation to this block, so a rider left unsupported here
      // falls, and one still flush on the top face keeps its relation.
      for (const upper of [...block.pressedBy]) {
        this.refreshSupport(upper)
      }
      // The held block may just have poked flush under an overhang that is
      // not in pressedBy yet; the mirror refresh hands it the new support.
      this.refreshOverhangs(block)
      return
    }

    const bottom = block.aabb.min.y
    this.scratchBox.min.set(block.aabb.min.x, bottom - SUPPORT_FACE_EPSILON, block.aabb.min.z)
    this.scratchBox.max.set(block.aabb.max.x, bottom + SUPPORT_FACE_EPSILON, block.aabb.max.z)
    this.hash.query(this.scratchBox, (surface) => {
      // Falling surfaces are never supports; resting and held ones both are.
      if (surface === block || surface.state === 'falling') {
        return
      }
      if (Math.abs(surface.aabb.max.y - bottom) > SUPPORT_FACE_EPSILON) {
        return
      }
      if (!footprintsOverlap(surface, block)) {
        return
      }
      block.supports.add(surface)
      surface.pressedBy.add(block)
    })

    if (
      block.state === 'resting' &&
      !block.fixed &&
      block.supports.size === 0 &&
      // A block resting on the character's head has no block below it but is
      // still supported.
      !this.characterSupported.has(block)
    ) {
      this.beginFall(block)
    }

    this.refreshOverhangs(block)
  }

  /**
   * Refresh the resting overhangs whose bottoms sit flush on the block's top
   * face: the face may have moved under them (a landed block poking flush
   * below one), giving them a new support. Collect first and refresh after
   * the query: refreshSupport starts queries of its own, and a query must
   * not nest (see SpatialHash.query).
   */
  private refreshOverhangs(block: Block): void {
    const top = block.aabb.max.y
    this.scratchBox.min.set(block.aabb.min.x, top - SUPPORT_FACE_EPSILON, block.aabb.min.z)
    this.scratchBox.max.set(block.aabb.max.x, top + SUPPORT_FACE_EPSILON, block.aabb.max.z)
    const stale: Block[] = []
    this.hash.query(this.scratchBox, (upper) => {
      if (
        upper !== block &&
        upper.state === 'resting' &&
        !upper.supports.has(block) &&
        Math.abs(upper.aabb.min.y - top) <= SUPPORT_FACE_EPSILON &&
        footprintsOverlap(upper, block)
      ) {
        stale.push(upper)
      }
    })
    for (const upper of stale) {
      this.refreshSupport(upper)
    }
  }

  /** Ground truth support computation by linear scan, for invariant checks. */
  private supportsFromScratch(block: Block, all: Block[]): Set<Block> {
    const result = new Set<Block>()
    for (const surface of all) {
      if (
        surface !== block &&
        surface.state !== 'falling' &&
        Math.abs(surface.aabb.max.y - block.aabb.min.y) <= SUPPORT_FACE_EPSILON &&
        footprintsOverlap(surface, block)
      ) {
        result.add(surface)
      }
    }
    return result
  }

  /**
   * Whether the character cylinder currently supports the block: the cylinder
   * overlaps the footprint and the head sits flush with the block's bottom.
   */
  private characterSupports(block: Block): boolean {
    const character = this.characterPosition
    const shape = this.characterShape
    if (!character || !shape) {
      return false
    }
    if (
      distanceToFootprint(block, character.x, character.z, this.scratchFootprint) >= shape.radius
    ) {
      return false
    }
    const head = character.y + shape.halfHeight
    return Math.abs(head - block.aabb.min.y) <= HEAD_SUPPORT_EPSILON
  }

  /**
   * Start a fall from rest. Anything resting on this block loses its support
   * and follows, cascading down a stack.
   */
  private beginFall(block: Block): void {
    block.state = 'falling'
    block.fallSpeed = 0
    this.falling.add(block)
    this.characterSupported.delete(block)
    for (const upper of [...block.pressedBy]) {
      // refreshSupport removes the stale relation and starts the upper's own
      // fall when nothing else holds it.
      this.refreshSupport(upper)
    }
  }

  /**
   * Highest surface at or below the block's bottom that its footprint
   * overlaps — a resting or held block's top face, or the character's head —
   * or -Infinity when the search finds nothing.
   */
  private findLandingTop(block: Block): number {
    this.scratchBox.min.set(
      block.aabb.min.x,
      block.aabb.min.y - physicsConfig.landingSearchDepth,
      block.aabb.min.z,
    )
    this.scratchBox.max.set(block.aabb.max.x, block.aabb.min.y, block.aabb.max.z)

    let best = -Infinity
    this.hash.query(this.scratchBox, (surface) => {
      // Falling surfaces are not landing spots; resting and held ones are.
      if (surface === block || surface.state === 'falling') {
        return
      }
      const top = surface.aabb.max.y
      if (top > block.aabb.min.y || !footprintsOverlap(surface, block)) {
        return
      }
      if (top > best) {
        best = top
      }
    })

    const character = this.characterPosition
    const shape = this.characterShape
    if (character && shape) {
      if (
        distanceToFootprint(block, character.x, character.z, this.scratchFootprint) < shape.radius
      ) {
        const head = character.y + shape.halfHeight
        if (head <= block.aabb.min.y && head > best) {
          best = head
        }
      }
    }
    return best
  }
}
