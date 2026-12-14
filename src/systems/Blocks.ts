import * as THREE from 'three'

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
export type BlockState = 'resting' | 'held' | 'falling'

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

/** The closest hit of a ray against one block. */
export interface BlockHit {
  /** The hit shape; a full Block when the ray came from the block world. */
  readonly block: BlockShape
  /** Distance from the ray origin in world units; 0 when the origin starts inside the block. */
  readonly distance: number
  /** World-space outward normal of the entered face; null when the origin starts inside. */
  readonly normal: THREE.Vector3 | null
}

// Process-wide and never reset (not by a world's `clear()`), so an id is unique
// within a session but depends on how many blocks were created before it.
// Diagnostics only; not a stable identifier for saves or replays.
let nextBlockId = 0

// Reusable vectors, so the geometry helpers allocate nothing per call beyond
// the hit object they return.
const scratchDirection = new THREE.Vector3()
const scratchLocalOrigin = new THREE.Vector3()
const scratchLocalDirection = new THREE.Vector3()
const scratchNormal = new THREE.Vector3()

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
  computeAabb(block.position, block.halfExtents, block.yaw, block.aabb)
  return block
}

/**
 * Write the world-space bounding box of a yaw-rotated box into `target`.
 * The yaw convention matches `mesh.rotation.y`: local +X maps to the world
 * direction (cos yaw, -sin yaw). Rotating the footprint therefore gives the
 * half extents hx·|cos yaw| + hz·|sin yaw| and hx·|sin yaw| + hz·|cos yaw|,
 * while the vertical extent is unchanged.
 */
export function computeAabb(
  position: THREE.Vector3,
  halfExtents: THREE.Vector3,
  yaw: number,
  target: THREE.Box3,
): THREE.Box3 {
  const cos = Math.abs(Math.cos(yaw))
  const sin = Math.abs(Math.sin(yaw))
  const ax = halfExtents.x * cos + halfExtents.z * sin
  const az = halfExtents.x * sin + halfExtents.z * cos
  target.min.set(position.x - ax, position.y - halfExtents.y, position.z - az)
  target.max.set(position.x + ax, position.y + halfExtents.y, position.z + az)
  return target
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
 */
export function distanceToFootprint(block: BlockShape, x: number, z: number): number {
  const dx = x - block.position.x
  const dz = z - block.position.z
  const cos = Math.cos(block.yaw)
  const sin = Math.sin(block.yaw)
  // The world offset expressed in the block's local frame (rotate by -yaw).
  const lx = dx * cos - dz * sin
  const lz = dx * sin + dz * cos
  const clampedX = THREE.MathUtils.clamp(lx, -block.halfExtents.x, block.halfExtents.x)
  const clampedZ = THREE.MathUtils.clamp(lz, -block.halfExtents.z, block.halfExtents.z)
  return Math.hypot(lx - clampedX, lz - clampedZ)
}

/**
 * Write the point of the block's footprint rectangle closest to (x, z) into
 * `target` — the point itself when it lies inside. Used as the push-out
 * direction for circle-versus-block resolution. `target.x` and `target.y`
 * carry world x and z.
 */
export function closestFootprintPoint(
  block: BlockShape,
  x: number,
  z: number,
  target: THREE.Vector2,
): THREE.Vector2 {
  const dx = x - block.position.x
  const dz = z - block.position.z
  const cos = Math.cos(block.yaw)
  const sin = Math.sin(block.yaw)
  const lx = dx * cos - dz * sin
  const lz = dx * sin + dz * cos
  const clampedX = THREE.MathUtils.clamp(lx, -block.halfExtents.x, block.halfExtents.x)
  const clampedZ = THREE.MathUtils.clamp(lz, -block.halfExtents.z, block.halfExtents.z)
  // Rotate the local point back to world space (see computeAabb for the
  // convention): local (1, 0) maps to world (cos, -sin).
  return target.set(
    block.position.x + clampedX * cos + clampedZ * sin,
    block.position.z - clampedX * sin + clampedZ * cos,
  )
}

/**
 * Closest hit of a ray against one block, using the slab method in the block's
 * local frame. `direction` is normalized internally, so the distance is in
 * world units regardless of the direction's length.
 */
export function raycastBlock(
  origin: THREE.Vector3,
  direction: THREE.Vector3,
  maxDistance: number,
  block: BlockShape,
): BlockHit | null {
  scratchDirection.copy(direction)
  if (scratchDirection.lengthSq() === 0) {
    return null
  }
  scratchDirection.normalize()

  // Move the ray into the block's local frame: subtract the center and rotate
  // the horizontal components by -yaw, per the convention on computeAabb.
  const cos = Math.cos(block.yaw)
  const sin = Math.sin(block.yaw)
  const offsetX = origin.x - block.position.x
  const offsetZ = origin.z - block.position.z
  scratchLocalOrigin.set(
    offsetX * cos - offsetZ * sin,
    origin.y - block.position.y,
    offsetX * sin + offsetZ * cos,
  )
  scratchLocalDirection.set(
    scratchDirection.x * cos - scratchDirection.z * sin,
    scratchDirection.y,
    scratchDirection.x * sin + scratchDirection.z * cos,
  )

  // Slab method against the local box [-hx, hx] × [-hy, hy] × [-hz, hz]. Track
  // which axis produced the entry, so the face normal follows from it.
  let tNear = -Infinity
  let tFar = maxDistance
  let entryAxis = -1
  let entrySign = 0
  for (let axis = 0; axis < 3; axis++) {
    const half = axisComponent(block.halfExtents, axis)
    const slabOrigin = axisComponent(scratchLocalOrigin, axis)
    const slabDirection = axisComponent(scratchLocalDirection, axis)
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

  // The entry normal is ±1 on the entry axis in local space; rotate it back to
  // world space with the same yaw convention.
  scratchNormal.set(0, 0, 0).setComponent(entryAxis, entrySign)
  const normalX = scratchNormal.x
  const normalY = scratchNormal.y
  const normalZ = scratchNormal.z
  scratchNormal.set(normalX * cos + normalZ * sin, normalY, -normalX * sin + normalZ * cos)
  return { block, distance: tNear, normal: scratchNormal.clone() }
}

/** Read one vector component by index (0: x, 1: y, 2: z) without allocating. */
function axisComponent(vector: THREE.Vector3, axis: number): number {
  return axis === 0 ? vector.x : axis === 1 ? vector.y : vector.z
}
