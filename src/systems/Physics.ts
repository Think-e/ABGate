import * as THREE from 'three'
import { closestFootprintPoint, createBlock, distanceToFootprint, raycastBlock } from './Blocks'
import type { Block, BlockHit, BlockSpec } from './Blocks'
import { SpatialHash } from './SpatialHash'

// Re-exported so callers only need the Physics module.
export type { Block, BlockSpec } from './Blocks'

// Gap kept between the character and a surface after a collision response, so
// resting contact never registers as a face-to-face overlap.
const CONTACT_SKIN = 0.05
// How far below the feet the grounded probe looks for support.
const GROUND_PROBE_DEPTH = 0.1
// A surface top this much above the feet is a wall side, not support.
const SUPPORT_UP_TOLERANCE = 0.01
// Horizontal depenetration pushes allowed per step, so a corner between two
// walls cannot ping-pong forever.
const MAX_PUSHOUT_ITERATIONS = 3

/** The character's collision cylinder: a circular footprint plus a height. */
export interface CharacterShape {
  readonly radius: number
  readonly halfHeight: number
}

/** Contact flags produced by one character movement step. */
export interface CharacterMoveResult {
  grounded: boolean
  hitCeiling: boolean
}

/** The closest hit of a ray against the block world. */
export interface RaycastHit {
  /** Distance from the ray origin in world units. */
  distance: number
  /** World-space outward normal of the entered face; null when the origin starts inside. */
  normal: THREE.Vector3 | null
  /** The block that was hit. */
  block: Block
}

// Reused across the queries of one step, so simulation allocates nothing.
const scratchBox = new THREE.Box3()
const scratchClosest = new THREE.Vector2()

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
 */
export class PhysicsWorld {
  private readonly hash = new SpatialHash()

  /**
   * Add a block and register it in the spatial index.
   * @param spec Center, full size, yaw, and flags of the block. Vectors are cloned.
   * @returns The created block.
   */
  addBlock(spec: BlockSpec): Block {
    const block = createBlock(spec)
    this.hash.insert(block)
    return block
  }

  /** Remove a block from the spatial index. The block object stays valid but is no longer simulated. */
  removeBlock(block: Block): void {
    this.hash.remove(block)
  }

  /**
   * Cast a ray against all blocks. The direction is normalized internally, so
   * the distance is in world units.
   * @returns The closest hit with its block and face normal, or null when nothing is hit.
   */
  raycast(origin: THREE.Vector3, direction: THREE.Vector3, maxDistance: number): RaycastHit | null {
    // Holder object: the closure writes it, and property narrowing survives
    // the call, unlike narrowing on closure-assigned locals.
    const best = { hit: null as BlockHit | null, distance: Infinity }
    this.hash.raycast(origin, direction, maxDistance, (block) => {
      const hit = raycastBlock(origin, direction, maxDistance, block)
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
    const result: CharacterMoveResult = { grounded: false, hitCeiling: false }

    // Settle onto support so the rest height stays deterministic.
    const supportTop = this.findSupportTop(position, shape)
    if (supportTop !== null && velocity.y <= 0) {
      velocity.y = 0
      position.y = supportTop + shape.halfHeight + CONTACT_SKIN
      result.grounded = true
    }

    if (velocity.y !== 0) {
      this.resolveVertical(position, velocity, deltaTime, shape, result)
    }

    position.x += velocity.x * deltaTime
    position.z += velocity.z * deltaTime
    this.resolveHorizontal(position, velocity, shape)

    return result
  }

  /**
   * Find the highest surface below the character's feet within contact range.
   * @returns The support's top height, or null when the character is airborne.
   */
  private findSupportTop(position: THREE.Vector3, shape: CharacterShape): number | null {
    const bottom = position.y - shape.halfHeight
    scratchBox.min.set(
      position.x - shape.radius,
      bottom - GROUND_PROBE_DEPTH,
      position.z - shape.radius,
    )
    scratchBox.max.set(
      position.x + shape.radius,
      bottom + SUPPORT_UP_TOLERANCE,
      position.z + shape.radius,
    )

    let supportTop: number | null = null
    this.hash.query(scratchBox, (block) => {
      const top = block.aabb.max.y
      if (top > bottom + SUPPORT_UP_TOLERANCE || top < bottom - GROUND_PROBE_DEPTH) {
        return
      }
      if (distanceToFootprint(block, position.x, position.z) >= shape.radius) {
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
    scratchBox.min.set(
      position.x - shape.radius,
      Math.min(bottomBefore, bottomAfter),
      position.z - shape.radius,
    )
    scratchBox.max.set(
      position.x + shape.radius,
      Math.max(headBefore, headAfter),
      position.z + shape.radius,
    )

    // Landing picks the highest crossed top, ceiling the lowest crossed bottom.
    let resolvedY: number | null = null
    let bestTop = -Infinity
    let bestBottomFace = Infinity
    this.hash.query(scratchBox, (block) => {
      if (distanceToFootprint(block, position.x, position.z) >= shape.radius) {
        return
      }
      const top = block.aabb.max.y
      const bottomFace = block.aabb.min.y
      if (falling) {
        if (bottomBefore >= top && bottomAfter < top && headAfter > bottomFace && top > bestTop) {
          bestTop = top
          resolvedY = top + shape.halfHeight + CONTACT_SKIN
        }
      } else if (
        headBefore <= bottomFace &&
        headAfter > bottomFace &&
        bottomAfter < top &&
        bottomFace < bestBottomFace
      ) {
        bestBottomFace = bottomFace
        resolvedY = bottomFace - shape.halfHeight - CONTACT_SKIN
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
   * Push the character cylinder out of every wall-like block it overlaps,
   * sliding along the surface. Floor-like tops (at or below foot level) are
   * steppable and left alone. Corners can push the character back into a
   * neighbor, so the pass repeats up to MAX_PUSHOUT_ITERATIONS times.
   */
  private resolveHorizontal(
    position: THREE.Vector3,
    velocity: THREE.Vector3,
    shape: CharacterShape,
  ): void {
    for (let iteration = 0; iteration < MAX_PUSHOUT_ITERATIONS; iteration++) {
      const feet = position.y - shape.halfHeight
      const head = position.y + shape.halfHeight
      scratchBox.min.set(
        position.x - shape.radius - CONTACT_SKIN,
        feet - CONTACT_SKIN,
        position.z - shape.radius - CONTACT_SKIN,
      )
      scratchBox.max.set(
        position.x + shape.radius + CONTACT_SKIN,
        head + CONTACT_SKIN,
        position.z + shape.radius + CONTACT_SKIN,
      )

      // Holder object, for the same narrowing reason as in raycast().
      const nearest = { block: null as Block | null, distance: shape.radius }
      this.hash.query(scratchBox, (block) => {
        if (block.aabb.max.y <= feet + SUPPORT_UP_TOLERANCE) {
          return // floor-like: standing height or a steppable ledge
        }
        if (block.aabb.min.y >= head) {
          return // fully below the head
        }
        const distance = distanceToFootprint(block, position.x, position.z)
        if (distance < nearest.distance) {
          nearest.distance = distance
          nearest.block = block
        }
      })

      if (nearest.block === null) {
        return
      }
      this.pushOutOfBlock(position, velocity, shape, nearest.block)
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
  ): void {
    closestFootprintPoint(block, position.x, position.z, scratchClosest)
    let normalX = position.x - scratchClosest.x
    let normalZ = position.z - scratchClosest.y // Vector2.y carries world z
    const distance = Math.hypot(normalX, normalZ)

    if (distance > 1e-9) {
      normalX /= distance
      normalZ /= distance
      const push = shape.radius - distance + CONTACT_SKIN
      position.x += normalX * push
      position.z += normalZ * push
    } else {
      // Center inside the footprint: exit through the nearest face in the
      // block's local frame.
      const cos = Math.cos(block.yaw)
      const sin = Math.sin(block.yaw)
      const dx = position.x - block.position.x
      const dz = position.z - block.position.z
      const lx = dx * cos - dz * sin
      const lz = dx * sin + dz * cos
      const margin = shape.radius + CONTACT_SKIN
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
      // Rotate the local shift and face normal back to world space.
      const shiftX = best.axisX * best.shift
      const shiftZ = best.axisZ * best.shift
      position.x += shiftX * cos + shiftZ * sin
      position.z += -shiftX * sin + shiftZ * cos
      normalX = best.axisX * cos + best.axisZ * sin
      normalZ = -best.axisX * sin + best.axisZ * cos
    }

    const intoSurface = velocity.x * normalX + velocity.z * normalZ
    if (intoSurface < 0) {
      velocity.x -= normalX * intoSurface
      velocity.z -= normalZ * intoSurface
    }
  }
}
