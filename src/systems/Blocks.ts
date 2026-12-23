import * as THREE from 'three'

import { fromLocal, rotationExpandedHalfExtents, toLocal } from '../core/math'

/**
 * Lifecycle state of a block:
 * - `resting`: stationary, sitting on whatever is below it — resting blocks,
 *   held blocks, the ground, or the character's head.
 * - `held`: owned by the selection while the player operates it; ignores
 *   gravity, presses nothing, and hovers where it was picked up. Other
 *   blocks may stand on it, and fall when it moves out from under them.
 * - `falling`: unsupported, moving straight down until it lands on a support
 *   (which may be the character's head).
 */
type BlockState = 'resting' | 'held' | 'falling'

/** Creation parameters for one block. `size` is the full local size. */
export interface BlockSpec {
  /** World position of the block center. Cloned, so later changes have no effect. */
  center: THREE.Vector3
  /** Full width, height, and depth along the block's local axes. */
  size: THREE.Vector3
  /** Rotation about the vertical axis in radians (defaults to 0). */
  yaw?: number
  /** Level-owned blocks (ground, air walls) that the player cannot operate. */
  fixed?: boolean
  /** Air walls and other colliders that exist only in the physics world. */
  invisible?: boolean
}

/** The pose part of a block: everything the geometry helpers need. */
export interface BlockShape {
  readonly position: THREE.Vector3
  readonly halfExtents: THREE.Vector3
  yaw: number
}

/** One deformable cuboid: a rotated rectangle footprint in XZ times a vertical interval. */
export interface Block extends BlockShape {
  readonly id: number
  readonly fixed: boolean
  readonly invisible: boolean
  state: BlockState
  /** The blocks this one is resting on; empty unless it is `resting` on something. */
  readonly supports: Set<Block>
  /** The blocks resting on this one's top face. */
  readonly pressedBy: Set<Block>
  /** World-space bounding box, kept in sync with the pose. */
  readonly aabb: THREE.Box3
  /** Spatial-hash cell keys the block is currently registered under. */
  cells: number[]
  /** Position at the start of the latest simulation step, for render interpolation. */
  readonly previousPosition: THREE.Vector3
  /** Downward speed while falling, in world units per second. */
  fallSpeed: number
}

/**
 * The closest hit of a ray against one block. Generic over the block type so
 * a caller raycasting full `Block`s gets them back as `Block`s, while the
 * geometry helpers only ever need the pose.
 */
export interface BlockHit<T extends BlockShape = BlockShape> {
  /** The hit shape; the same object that was passed in. */
  readonly block: T
  /** Distance from the ray origin in world units; 0 when the origin starts inside the block. */
  readonly distance: number
  /** World-space outward normal of the entered face; null when the origin starts inside. */
  readonly normal: THREE.Vector3 | null
}

// Process-wide and never reset (not by a world's `clear()`), so an id is unique
// within a session but depends on how many blocks were created before it.
// Diagnostics only; not a stable identifier for saves or replays.
let nextBlockId = 0

/**
 * Scratch vectors one raycasting caller owns, so `raycastBlock` allocates
 * nothing and callers that raycast from nested contexts (queries on different
 * worlds) cannot overwrite each other. Hot callers keep one per instance;
 * helpers elsewhere in this module take their scratch the same way.
 */
export interface BlockRaycastScratch {
  /** The ray origin in the block's local frame. */
  readonly localOrigin: THREE.Vector3
  /** The normalized ray direction in the block's local frame. */
  readonly localDirection: THREE.Vector3
  /** The entry-face normal in world axes; cloned into the hit. */
  readonly normal: THREE.Vector3
}

/** Allocate a fresh scratch set, for one-off callers and tests. */
export function createBlockRaycastScratch(): BlockRaycastScratch {
  return {
    localOrigin: new THREE.Vector3(),
    localDirection: new THREE.Vector3(),
    normal: new THREE.Vector3(),
  }
}

/** Create a block from a spec: clone the vectors, compute the aabb, and leave it resting. */
export function createBlock(spec: BlockSpec): Block {
  const block: Block = {
    id: nextBlockId++,
    position: spec.center.clone(),
    halfExtents: spec.size.clone().multiplyScalar(0.5),
    yaw: spec.yaw ?? 0,
    fixed: spec.fixed ?? false,
    invisible: spec.invisible ?? false,
    state: 'resting',
    supports: new Set(),
    pressedBy: new Set(),
    aabb: new THREE.Box3(),
    cells: [],
    previousPosition: spec.center.clone(),
    fallSpeed: 0,
  }
  // Creation allocates anyway (the block, its clones, the box), so a
  // per-call scratch here costs nothing worth avoiding.
  computeAabb(block.position, block.halfExtents, block.yaw, block.aabb, new THREE.Vector3())
  return block
}

/**
 * Write the world-space bounding box of a yaw-rotated box into `target`: the
 * footprint's rotation-expanded half extents around the center. The vertical
 * extent is unchanged by the yaw.
 * @param scratch Scratch owned by the caller — keep one per instance in hot
 *   paths; the helper allocates nothing.
 */
export function computeAabb(
  position: THREE.Vector3,
  halfExtents: THREE.Vector3,
  yaw: number,
  target: THREE.Box3,
  scratch: THREE.Vector3,
): THREE.Box3 {
  rotationExpandedHalfExtents(halfExtents, yaw, scratch)
  const x = scratch.x
  const z = scratch.z
  target.min.set(position.x - x, position.y - halfExtents.y, position.z - z)
  target.max.set(position.x + x, position.y + halfExtents.y, position.z + z)
  return target
}

/** Full volume of a block pose in m³, from its half-extents. */
export function blockVolume(halfExtents: THREE.Vector3): number {
  return 8 * halfExtents.x * halfExtents.y * halfExtents.z
}

// Slack for the "touching counts as separated" comparisons: two block faces
// resting on each other satisfy the separation inequality only as an exact
// tie, and rounding on either side of it can flip the sign by one ulp. A
// billionth of a meter of overlap is invisible, so treat anything that close
// as touching. Exported for the character resolver's face-flush checks.
export const TOUCH_EPSILON = 1e-9

/**
 * Check whether the XZ footprints of two blocks overlap. The footprints are
 * rectangles rotated about the vertical axis; the overlap test is a separating
 * axis test over the two local axes of each rectangle (four axes total, which
 * is complete for two boxes sharing the up direction). Faces that merely
 * touch (within TOUCH_EPSILON) do not count as overlapping.
 */
export function footprintsOverlap(a: BlockShape, b: BlockShape): boolean {
  const cosA = Math.cos(a.yaw)
  const sinA = Math.sin(a.yaw)
  const cosB = Math.cos(b.yaw)
  const sinB = Math.sin(b.yaw)
  // cos(A - B) and sin(A - B): the projection of one block's local axes onto
  // the other's reduces to these two values.
  const cosDelta = cosA * cosB + sinA * sinB
  const sinDelta = sinA * cosB - cosA * sinB
  const dx = b.position.x - a.position.x
  const dz = b.position.z - a.position.z

  // For an axis n, a rect with half extents (hx, hz) and local axes (u, v)
  // projects to the half length hx·|n·u| + hz·|n·v|.
  if (
    Math.abs(dx * cosA - dz * sinA) >=
    a.halfExtents.x +
      b.halfExtents.x * Math.abs(cosDelta) +
      b.halfExtents.z * Math.abs(sinDelta) -
      TOUCH_EPSILON
  ) {
    return false
  }
  if (
    Math.abs(dx * sinA + dz * cosA) >=
    a.halfExtents.z +
      b.halfExtents.x * Math.abs(sinDelta) +
      b.halfExtents.z * Math.abs(cosDelta) -
      TOUCH_EPSILON
  ) {
    return false
  }
  if (
    Math.abs(dx * cosB - dz * sinB) >=
    b.halfExtents.x +
      a.halfExtents.x * Math.abs(cosDelta) +
      a.halfExtents.z * Math.abs(sinDelta) -
      TOUCH_EPSILON
  ) {
    return false
  }
  if (
    Math.abs(dx * sinB + dz * cosB) >=
    b.halfExtents.z +
      a.halfExtents.x * Math.abs(sinDelta) +
      a.halfExtents.z * Math.abs(cosDelta) -
      TOUCH_EPSILON
  ) {
    return false
  }
  return true
}

/**
 * Check whether two blocks intersect in 3D: overlapping footprints plus
 * overlapping vertical intervals. Strict inequality, so stacked blocks whose
 * faces touch are not overlapping.
 */
export function blocksOverlap(a: BlockShape, b: BlockShape): boolean {
  if (Math.abs(a.position.y - b.position.y) >= a.halfExtents.y + b.halfExtents.y - TOUCH_EPSILON) {
    return false
  }
  return footprintsOverlap(a, b)
}

/**
 * Distance in the XZ plane from a point to a block's footprint rectangle
 * (0 when the point is inside it). Used for circle-versus-block character
 * collision: the horizontal distance, combined with the vertical interval.
 * @param scratch Scratch owned by the caller — keep one per instance in hot
 *   paths; the helper allocates nothing.
 */
export function distanceToFootprint(
  block: BlockShape,
  x: number,
  z: number,
  scratch: THREE.Vector3,
): number {
  // The offset from the block's center, in the block's own frame.
  toLocal(block.yaw, x - block.position.x, z - block.position.z, scratch)
  const clampedX = THREE.MathUtils.clamp(scratch.x, -block.halfExtents.x, block.halfExtents.x)
  const clampedZ = THREE.MathUtils.clamp(scratch.z, -block.halfExtents.z, block.halfExtents.z)
  return Math.hypot(scratch.x - clampedX, scratch.z - clampedZ)
}

/**
 * Write the point of the block's footprint rectangle closest to (x, z) into
 * `target` — the point itself when it lies inside. Used as the push-out
 * direction for circle-versus-block resolution. `target.x` and `target.y`
 * carry world x and z.
 * @param scratch Scratch owned by the caller — keep one per instance in hot
 *   paths; the helper allocates nothing.
 */
export function closestFootprintPoint(
  block: BlockShape,
  x: number,
  z: number,
  target: THREE.Vector2,
  scratch: THREE.Vector3,
): THREE.Vector2 {
  toLocal(block.yaw, x - block.position.x, z - block.position.z, scratch)
  const clampedX = THREE.MathUtils.clamp(scratch.x, -block.halfExtents.x, block.halfExtents.x)
  const clampedZ = THREE.MathUtils.clamp(scratch.z, -block.halfExtents.z, block.halfExtents.z)
  // The clamped point back in world axes, measured from the block's center.
  fromLocal(block.yaw, clampedX, clampedZ, scratch)
  return target.set(block.position.x + scratch.x, block.position.z + scratch.z)
}

/**
 * Closest hit of a ray against one block, using the slab method in the block's
 * local frame. `direction` is normalized internally, so the distance is in
 * world units regardless of the direction's length.
 * @param scratch Scratch owned by the caller — keep one per instance in hot
 *   paths; the helper allocates nothing beyond the hit object it returns.
 */
export function raycastBlock<T extends BlockShape>(
  origin: THREE.Vector3,
  direction: THREE.Vector3,
  maxDistance: number,
  block: T,
  scratch: BlockRaycastScratch,
): BlockHit<T> | null {
  // Move the ray into the block's local frame: subtract the center and rotate
  // the horizontal components by -yaw. The rotation preserves lengths, so the
  // direction can normalize just as well after the move.
  toLocal(block.yaw, origin.x - block.position.x, origin.z - block.position.z, scratch.localOrigin)
  scratch.localOrigin.y = origin.y - block.position.y
  toLocal(block.yaw, direction.x, direction.z, scratch.localDirection)
  scratch.localDirection.y = direction.y
  if (scratch.localDirection.lengthSq() === 0) {
    return null
  }
  scratch.localDirection.normalize()

  // Slab method against the local box [-hx, hx] × [-hy, hy] × [-hz, hz]. Track
  // which axis produced the entry, so the face normal follows from it.
  let tNear = -Infinity
  let tFar = maxDistance
  let entryAxis = -1
  let entrySign = 0
  for (let axis = 0; axis < 3; axis++) {
    const half = axisComponent(block.halfExtents, axis)
    const slabOrigin = axisComponent(scratch.localOrigin, axis)
    const slabDirection = axisComponent(scratch.localDirection, axis)
    if (Math.abs(slabDirection) < 1e-8) {
      if (slabOrigin < -half || slabOrigin > half) {
        return null
      }
      continue
    }

    const inverse = 1 / slabDirection
    let tMin = (-half - slabOrigin) * inverse
    let tMax = (half - slabOrigin) * inverse
    // A positive direction enters through the lower face, otherwise the upper.
    let sign = -1
    if (tMin > tMax) {
      const swap = tMin
      tMin = tMax
      tMax = swap
      sign = 1
    }
    if (tMin > tNear) {
      tNear = tMin
      entryAxis = axis
      entrySign = sign
    }
    if (tMax < tFar) {
      tFar = tMax
    }
    if (tNear > tFar) {
      return null
    }
  }

  if (tNear > maxDistance) {
    return null
  }
  if (tNear <= 0) {
    // The origin is inside the box (or the whole box lies behind the ray).
    return tFar < 0 ? null : { block, distance: 0, normal: null }
  }

  // The entry normal is ±1 on the entry axis in local space; rotate it back
  // to world axes.
  scratch.normal.set(0, 0, 0).setComponent(entryAxis, entrySign)
  fromLocal(block.yaw, scratch.normal.x, scratch.normal.z, scratch.normal)
  return { block, distance: tNear, normal: scratch.normal.clone() }
}

/** Read one vector component by index (0: x, 1: y, 2: z) without allocating. */
function axisComponent(vector: THREE.Vector3, axis: number): number {
  return axis === 0 ? vector.x : axis === 1 ? vector.y : vector.z
}
