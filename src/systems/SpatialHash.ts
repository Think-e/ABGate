import * as THREE from 'three'

import type { Block } from './Blocks'

/**
 * Cell edge length in world units — an internal parameter of the grid, not
 * gameplay tuning: it trades memory and candidate count, and nothing outside
 * the grid's behavior depends on its value.
 */
export const CELL_SIZE = 4

// Cell coordinates are biased into unsigned 17-bit integers and packed into
// one key: x·2^34 + y·2^17 + z. The largest key is 2^51 - 1, well inside the
// exact integer range of a double, and covers ±65536 cells = ±262 km at a
// 4 m cell size.
const CELL_COORD_BIAS = 1 << 16
const CELL_COORD_SPAN = 1 << 17
const KEY_STRIDE_Y = CELL_COORD_SPAN
const KEY_STRIDE_X = KEY_STRIDE_Y * KEY_STRIDE_Y

function cellKey(cx: number, cy: number, cz: number): number {
  return (
    (cx + CELL_COORD_BIAS) * KEY_STRIDE_X +
    (cy + CELL_COORD_BIAS) * KEY_STRIDE_Y +
    (cz + CELL_COORD_BIAS)
  )
}

/** Check whether an integer cell coordinate is inside the indexed volume. */
function cellCoordInRange(coordinate: number): boolean {
  return coordinate >= -CELL_COORD_BIAS && coordinate < CELL_COORD_BIAS
}

/** Clamp a cell coordinate into the indexed volume, for queries that poke outside it. */
function clampCellCoordinate(coordinate: number): number {
  if (coordinate < -CELL_COORD_BIAS) return -CELL_COORD_BIAS
  return coordinate >= CELL_COORD_BIAS ? CELL_COORD_BIAS - 1 : coordinate
}

/**
 * Write the cell keys covered by `aabb` into `out` (cleared first), in the
 * canonical x-then-y-then-z order. Exported so invariant checks can recompute
 * a block's expected keys from its aabb. Throws when the box leaves the
 * indexed volume.
 */
export function cellKeysForAabb(aabb: THREE.Box3, out: number[]): void {
  const minCx = Math.floor(aabb.min.x / CELL_SIZE)
  const maxCx = Math.floor(aabb.max.x / CELL_SIZE)
  const minCy = Math.floor(aabb.min.y / CELL_SIZE)
  const maxCy = Math.floor(aabb.max.y / CELL_SIZE)
  const minCz = Math.floor(aabb.min.z / CELL_SIZE)
  const maxCz = Math.floor(aabb.max.z / CELL_SIZE)
  if (
    !cellCoordInRange(minCx) ||
    !cellCoordInRange(maxCx) ||
    !cellCoordInRange(minCy) ||
    !cellCoordInRange(maxCy) ||
    !cellCoordInRange(minCz) ||
    !cellCoordInRange(maxCz)
  ) {
    throw new Error('block extends outside the indexed volume (±262144 m)')
  }

  out.length = 0
  for (let cx = minCx; cx <= maxCx; cx++) {
    for (let cy = minCy; cy <= maxCy; cy++) {
      for (let cz = minCz; cz <= maxCz; cz++) {
        out.push(cellKey(cx, cy, cz))
      }
    }
  }
}

/**
 * Sparse three-dimensional hash grid over the world's blocks. Cells only exist
 * where blocks are, so memory scales with the blocks, not the map size, and
 * every query walks only the cells its shape touches.
 *
 * The grid is a coarse filter: it yields the blocks whose cached aabb touches
 * the query shape, and the caller runs the precise test (SAT, slab, …) on each
 * candidate. Blocks register under `block.cells`, written by `insert`, so
 * `remove` needs no recomputation.
 */
export class SpatialHash {
  private readonly cells = new Map<number, Set<Block>>()
  // Per-block visit stamps deduplicate blocks that span several cells. The map
  // grows to one entry per registered block and never shrinks per query.
  private readonly visitStamps = new Map<Block, number>()
  private visitCounter = 0
  private registeredCount = 0
  // Per-instance scratch, so a raycast allocates nothing and two hashes'
  // raycasts cannot overwrite each other through a shared buffer.
  private readonly scratchDirection = new THREE.Vector3()

  /** Number of registered blocks. */
  get blockCount(): number {
    return this.registeredCount
  }

  /** Number of occupied cells. */
  get cellCount(): number {
    return this.cells.size
  }

  /**
   * Register a block under every cell its aabb covers.
   * The block must not be registered yet.
   */
  insert(block: Block): void {
    if (block.cells.length !== 0) {
      throw new Error('block is already registered in the spatial hash')
    }
    cellKeysForAabb(block.aabb, block.cells)
    for (const key of block.cells) {
      let bucket = this.cells.get(key)
      if (!bucket) {
        bucket = new Set()
        this.cells.set(key, bucket)
      }
      bucket.add(block)
    }
    this.registeredCount++
  }

  /** Unregister a block from every cell it is registered under. */
  remove(block: Block): void {
    if (block.cells.length === 0) {
      return
    }
    for (const key of block.cells) {
      const bucket = this.cells.get(key)
      if (bucket !== undefined) {
        bucket.delete(block)
        // Drop empty cells so memory follows the occupied volume.
        if (bucket.size === 0) {
          this.cells.delete(key)
        }
      }
    }
    block.cells.length = 0
    this.visitStamps.delete(block)
    this.registeredCount--
  }

  /** Re-register a block after its aabb changed. */
  update(block: Block): void {
    this.remove(block)
    this.insert(block)
  }

  /** Remove every registered block and release all occupied cells. */
  clear(): void {
    for (const bucket of this.cells.values()) {
      for (const block of bucket) {
        block.cells.length = 0
      }
    }
    this.cells.clear()
    this.visitStamps.clear()
    this.registeredCount = 0
  }

  /**
   * Visit every block whose cached aabb intersects `aabb` (touching counts;
   * the precise overlap is the caller's job). Each block is visited at most
   * once. The visit callback must not modify the hash or start another
   * query: nested queries share the visit stamps, and a caller that passes a
   * scratch box would see it rewritten mid-traversal.
   */
  query(aabb: THREE.Box3, visit: (block: Block) => void): void {
    const stamp = ++this.visitCounter
    const minCx = clampCellCoordinate(Math.floor(aabb.min.x / CELL_SIZE))
    const maxCx = clampCellCoordinate(Math.floor(aabb.max.x / CELL_SIZE))
    const minCy = clampCellCoordinate(Math.floor(aabb.min.y / CELL_SIZE))
    const maxCy = clampCellCoordinate(Math.floor(aabb.max.y / CELL_SIZE))
    const minCz = clampCellCoordinate(Math.floor(aabb.min.z / CELL_SIZE))
    const maxCz = clampCellCoordinate(Math.floor(aabb.max.z / CELL_SIZE))

    for (let cx = minCx; cx <= maxCx; cx++) {
      for (let cy = minCy; cy <= maxCy; cy++) {
        for (let cz = minCz; cz <= maxCz; cz++) {
          const bucket = this.cells.get(cellKey(cx, cy, cz))
          if (bucket === undefined) {
            continue
          }
          for (const block of bucket) {
            if (this.visitStamps.get(block) === stamp) {
              continue
            }
            this.visitStamps.set(block, stamp)
            if (aabb.intersectsBox(block.aabb)) {
              visit(block)
            }
          }
        }
      }
    }
  }

  /**
   * Visit the blocks in every cell the ray passes through, in order along the
   * ray (Amanatides & Woo grid traversal). Each block is visited at most once.
   *
   * `visit` runs the precise ray test and returns the caller's best hit
   * distance so far (null while nothing has been hit). Traversal stops as soon
   * as that distance is smaller than the distance to the next cell, because no
   * later cell can improve the hit, or once the ray leaves `maxDistance`.
   * Returns the last best distance reported, or null on no hit. The visit
   * callback follows the rules documented on `query`: no hash mutation, and
   * no queries started from inside it (the same visit stamps are shared).
   */
  raycast(
    origin: THREE.Vector3,
    direction: THREE.Vector3,
    maxDistance: number,
    visit: (block: Block) => number | null,
  ): number | null {
    this.scratchDirection.copy(direction)
    if (this.scratchDirection.lengthSq() === 0 || maxDistance < 0) {
      return null
    }
    this.scratchDirection.normalize()

    let cx = Math.floor(origin.x / CELL_SIZE)
    let cy = Math.floor(origin.y / CELL_SIZE)
    let cz = Math.floor(origin.z / CELL_SIZE)
    if (!cellCoordInRange(cx) || !cellCoordInRange(cy) || !cellCoordInRange(cz)) {
      return null
    }

    // Per-axis distance to the next cell boundary (tMax) and the distance
    // between boundaries (tDelta); axes parallel to the ray never step.
    const stepX = this.scratchDirection.x >= 0 ? 1 : -1
    const stepY = this.scratchDirection.y >= 0 ? 1 : -1
    const stepZ = this.scratchDirection.z >= 0 ? 1 : -1
    const tDeltaX =
      this.scratchDirection.x === 0 ? Infinity : CELL_SIZE / Math.abs(this.scratchDirection.x)
    const tDeltaY =
      this.scratchDirection.y === 0 ? Infinity : CELL_SIZE / Math.abs(this.scratchDirection.y)
    const tDeltaZ =
      this.scratchDirection.z === 0 ? Infinity : CELL_SIZE / Math.abs(this.scratchDirection.z)
    const faceX = stepX > 0 ? 1 : 0
    const faceY = stepY > 0 ? 1 : 0
    const faceZ = stepZ > 0 ? 1 : 0
    let tMaxX =
      this.scratchDirection.x === 0
        ? Infinity
        : ((cx + faceX) * CELL_SIZE - origin.x) / this.scratchDirection.x
    let tMaxY =
      this.scratchDirection.y === 0
        ? Infinity
        : ((cy + faceY) * CELL_SIZE - origin.y) / this.scratchDirection.y
    let tMaxZ =
      this.scratchDirection.z === 0
        ? Infinity
        : ((cz + faceZ) * CELL_SIZE - origin.z) / this.scratchDirection.z

    const stamp = ++this.visitCounter
    let best: number | null = null

    for (;;) {
      const bucket = this.cells.get(cellKey(cx, cy, cz))
      if (bucket !== undefined) {
        for (const block of bucket) {
          if (this.visitStamps.get(block) === stamp) {
            continue
          }
          this.visitStamps.set(block, stamp)
          const reported = visit(block)
          if (reported !== null && (best === null || reported < best)) {
            best = reported
          }
        }
      }

      const tNext = Math.min(tMaxX, tMaxY, tMaxZ)
      if ((best !== null && best < tNext) || tNext > maxDistance) {
        break
      }

      // Step into the neighboring cell across the nearest boundary.
      if (tMaxX <= tMaxY && tMaxX <= tMaxZ) {
        tMaxX += tDeltaX
        cx += stepX
      } else if (tMaxY <= tMaxZ) {
        tMaxY += tDeltaY
        cy += stepY
      } else {
        tMaxZ += tDeltaZ
        cz += stepZ
      }

      if (!cellCoordInRange(cx) || !cellCoordInRange(cy) || !cellCoordInRange(cz)) {
        break
      }
    }

    return best
  }
}
