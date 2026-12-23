import * as THREE from 'three'
import { describe, expect, it } from 'vitest'

import type { Block } from '../../src/systems/Blocks'
import {
  blocksOverlap,
  computeAabb,
  createBlock,
  createBlockRaycastScratch,
  distanceToFootprint,
  footprintsOverlap,
  raycastBlock,
} from '../../src/systems/Blocks'
import { mulberry32 } from '../helpers/random'

function vec(x: number, y: number, z: number): THREE.Vector3 {
  return new THREE.Vector3(x, y, z)
}

// The geometry helpers take caller-owned scratch. A test file runs its cases
// sequentially and every helper overwrites the scratch before reading it, so
// one shared set is safe here.
const scratch = new THREE.Vector3()
const raycastScratch = createBlockRaycastScratch()

/** A block with the given full size centered on the given point. */
function blockAt(
  x: number,
  y: number,
  z: number,
  sx: number,
  sy: number,
  sz: number,
  yaw = 0,
): Block {
  return createBlock({ center: vec(x, y, z), size: vec(sx, sy, sz), yaw })
}

describe('createBlock', () => {
  it('clones the spec, computes half extents and aabb, and applies defaults', () => {
    const block = createBlock({ center: vec(1, 2, 3), size: vec(4, 2, 6) })

    expect(block.halfExtents).toEqual(vec(2, 1, 3))
    expect(block.yaw).toBe(0)
    expect(block.fixed).toBe(false)
    expect(block.invisible).toBe(false)
    expect(block.state).toBe('resting')
    expect(block.supports.size).toBe(0)
    expect(block.pressedBy.size).toBe(0)
    expect(block.cells).toEqual([])
    expect(block.aabb.min).toEqual(vec(-1, 1, 0))
    expect(block.aabb.max).toEqual(vec(3, 3, 6))
  })

  it('is unaffected by later changes to the spec vectors', () => {
    const center = vec(0, 0, 0)
    const size = vec(2, 2, 2)
    const block = createBlock({ center, size })
    center.set(100, 100, 100)
    size.set(50, 50, 50)

    expect(block.position).toEqual(vec(0, 0, 0))
    expect(block.halfExtents).toEqual(vec(1, 1, 1))
    expect(block.aabb.max).toEqual(vec(1, 1, 1))
  })
})

describe('computeAabb', () => {
  it('keeps the box itself at yaw 0', () => {
    const target = new THREE.Box3()
    computeAabb(vec(10, 0, -4), vec(1, 2, 3), 0, target, scratch)

    expect(target.min).toEqual(vec(9, -2, -7))
    expect(target.max).toEqual(vec(11, 2, -1))
  })

  it('swaps the footprint extents at yaw π/2, where local +x points along world -z', () => {
    const block = blockAt(0, 0, 0, 4, 2, 1, Math.PI / 2)

    expect(block.aabb.min.x).toBeCloseTo(-0.5)
    expect(block.aabb.max.x).toBeCloseTo(0.5)
    expect(block.aabb.min.z).toBeCloseTo(-2)
    expect(block.aabb.max.z).toBeCloseTo(2)
    expect(block.aabb.min.y).toBe(-1)
    expect(block.aabb.max.y).toBe(1)
  })

  it('grows a square footprint by √2 per full side at yaw π/4', () => {
    const target = new THREE.Box3()
    computeAabb(vec(10, 0, 10), vec(1, 1, 1), Math.PI / 4, target, scratch)

    const half = Math.SQRT2
    expect(target.min.x).toBeCloseTo(10 - half)
    expect(target.max.x).toBeCloseTo(10 + half)
    expect(target.min.z).toBeCloseTo(10 - half)
    expect(target.max.z).toBeCloseTo(10 + half)
  })
})

describe('footprintsOverlap', () => {
  it('rejects touching edges and accepts clear overlaps', () => {
    const a = blockAt(0, 0, 0, 2, 2, 2) // x ∈ [-1, 1]
    const touching = blockAt(2, 0, 0, 2, 2, 2) // x ∈ [1, 3]: faces touch at x = 1
    const overlapping = blockAt(1.9, 0, 0, 2, 2, 2)

    expect(footprintsOverlap(a, touching)).toBe(false)
    expect(footprintsOverlap(a, overlapping)).toBe(true)
  })

  it('detects contained footprints and rotated crosses', () => {
    const outer = blockAt(0, 0, 0, 10, 2, 10)
    const horizontal = blockAt(0, 0, 0, 8, 2, 0.5)
    const diagonal = blockAt(0, 0, 0, 8, 2, 0.5, Math.PI / 4)
    // The same diagonal block shifted past the end of the horizontal one.
    const missed = blockAt(0, 0, 4.5, 8, 2, 0.5, Math.PI / 4)

    expect(footprintsOverlap(outer, blockAt(1, 0, 1, 2, 2, 2))).toBe(true)
    expect(footprintsOverlap(horizontal, diagonal)).toBe(true)
    expect(footprintsOverlap(horizontal, missed)).toBe(false)
  })

  it('matches a generic polygon overlap test on random rectangles', () => {
    const random = mulberry32(7)
    for (let i = 0; i < 400; i++) {
      const a = blockAt(
        (random() - 0.5) * 10,
        0,
        (random() - 0.5) * 10,
        0.5 + random() * 4,
        2,
        0.5 + random() * 4,
        random() * Math.PI,
      )
      const b = blockAt(
        (random() - 0.5) * 10,
        0,
        (random() - 0.5) * 10,
        0.5 + random() * 4,
        2,
        0.5 + random() * 4,
        random() * Math.PI,
      )
      // Skip samples whose separation margin is inside floating-point noise:
      // the strict comparisons of the two methods disagree exactly there.
      if (Math.abs(satMargin(a, b)) < 1e-9) {
        continue
      }

      expect(footprintsOverlap(a, b)).toBe(rectsOverlapGenerically(a, b))
    }
  })
})

describe('blocksOverlap', () => {
  it('requires overlapping vertical intervals as well as footprints', () => {
    const base = blockAt(0, 0, 0, 2, 2, 2) // y ∈ [-1, 1]
    const stacked = blockAt(0, 2, 0, 2, 2, 2) // y ∈ [1, 3]: faces touch
    const sunk = blockAt(0, 1.5, 0, 2, 2, 2) // y ∈ [0.5, 2.5]
    const beside = blockAt(3, 0, 0, 2, 2, 2) // clear footprint gap

    expect(blocksOverlap(base, stacked)).toBe(false)
    expect(blocksOverlap(base, sunk)).toBe(true)
    expect(blocksOverlap(base, beside)).toBe(false)
  })
})

describe('distanceToFootprint', () => {
  it('is 0 inside the footprint and the clamped distance outside', () => {
    const block = blockAt(0, 0, 0, 2, 2, 4) // footprint x ∈ [-1, 1], z ∈ [-2, 2]

    expect(distanceToFootprint(block, 0.5, 1, scratch)).toBe(0)
    expect(distanceToFootprint(block, 3, 0, scratch)).toBeCloseTo(2)
    expect(distanceToFootprint(block, 3, 3, scratch)).toBeCloseTo(Math.hypot(2, 1))
  })

  it('uses the rotated footprint', () => {
    const rotated = blockAt(0, 0, 0, 4, 2, 1, Math.PI / 2) // footprint 1 wide in x, 4 long in z

    expect(distanceToFootprint(rotated, 3, 0, scratch)).toBeCloseTo(2.5)
  })
})

describe('raycastBlock', () => {
  it('hits an axis-aligned block with the entry face normal', () => {
    const block = blockAt(0, 0, -5, 2, 2, 2)
    const hit = raycastBlock(vec(0, 0, 0), vec(0, 0, -1), 20, block, raycastScratch)

    expect(hit?.distance).toBeCloseTo(4)
    expect(hit?.normal).toEqual(vec(0, 0, 1))
    expect(hit?.block).toBe(block)
  })

  it('normalizes the direction, so the distance is in world units', () => {
    const block = blockAt(0, 0, -5, 2, 2, 2)
    const hit = raycastBlock(vec(0, 0, 0), vec(0, 0, -10), 20, block, raycastScratch)

    expect(hit?.distance).toBeCloseTo(4)
  })

  it('reports distance 0 and no normal when the origin starts inside', () => {
    const block = blockAt(0, 0, -5, 2, 2, 2)
    const hit = raycastBlock(vec(0, 0, -5), vec(0, 0, -1), 20, block, raycastScratch)

    expect(hit?.distance).toBe(0)
    expect(hit?.normal).toBeNull()
  })

  it('reports the top face for a downward ray', () => {
    const block = blockAt(0, 0, 0, 2, 2, 2)
    const hit = raycastBlock(vec(0, 5, 0), vec(0, -1, 0), 20, block, raycastScratch)

    expect(hit?.distance).toBeCloseTo(4)
    expect(hit?.normal).toEqual(vec(0, 1, 0))
  })

  it('hits a rotated block with the rotated normal', () => {
    // Long along local x; at yaw π/2 the long side faces point along world ±z.
    const block = blockAt(0, 0, 0, 4, 2, 2, Math.PI / 2)
    const front = raycastBlock(vec(0, 0, 5), vec(0, 0, -1), 20, block, raycastScratch)
    const side = raycastBlock(vec(5, 0, 0), vec(-1, 0, 0), 20, block, raycastScratch)

    expect(front?.distance).toBeCloseTo(3)
    // Component-wise closeTo: cos(π/2) leaves a ~1e-17 residual on the zero axis.
    expect(front?.normal?.x).toBeCloseTo(0)
    expect(front?.normal?.z).toBeCloseTo(1)
    expect(side?.distance).toBeCloseTo(4)
    expect(side?.normal?.x).toBeCloseTo(1)
    expect(side?.normal?.z).toBeCloseTo(0)
  })

  it('measures slab distances on a diagonal ray', () => {
    const block = blockAt(0, 0, 0, 2, 2, 2)
    // Enters through the x = 1 face at 2√2.
    const hit = raycastBlock(vec(3, 0, 2), vec(-1, 0, -1), 20, block, raycastScratch)

    expect(hit?.distance).toBeCloseTo(2 * Math.SQRT2)
    expect(hit?.normal).toEqual(vec(1, 0, 0))
  })

  it('returns null for a miss, a hit beyond the range, or a box behind the origin', () => {
    const block = blockAt(0, 0, -5, 2, 2, 2)

    expect(raycastBlock(vec(0, 0, 0), vec(0, 0, -1), 3, block, raycastScratch)).toBeNull()
    expect(raycastBlock(vec(0, 0, 0), vec(0, 0, -1), 0, block, raycastScratch)).toBeNull()
    expect(raycastBlock(vec(0, 0, 0), vec(0, 0, 1), 20, block, raycastScratch)).toBeNull()
    expect(raycastBlock(vec(5, 0, 0), vec(0, 0, -1), 20, block, raycastScratch)).toBeNull()
    expect(raycastBlock(vec(0, 0, 0), vec(0, 0, 0), 20, block, raycastScratch)).toBeNull()
  })
})

/** Corner points of a block's footprint rectangle in world XZ, in outline order. */
function footprintCorners(block: Block): Array<[number, number]> {
  const cos = Math.cos(block.yaw)
  const sin = Math.sin(block.yaw)
  const hx = block.halfExtents.x
  const hz = block.halfExtents.z
  // Local (lx, lz) maps to world x = lx·cos + lz·sin, z = -lx·sin + lz·cos.
  const corner = (lx: number, lz: number): [number, number] => [
    block.position.x + lx * cos + lz * sin,
    block.position.z - lx * sin + lz * cos,
  ]
  return [corner(-hx, -hz), corner(hx, -hz), corner(hx, hz), corner(-hx, hz)]
}

/** Strict point-in-convex-quad test: points exactly on an edge count as outside. */
function pointStrictlyInside(px: number, pz: number, corners: Array<[number, number]>): boolean {
  let sign = 0
  for (let i = 0; i < 4; i++) {
    const [ax, az] = corners[i]
    const [bx, bz] = corners[(i + 1) % 4]
    const crossProduct = (bx - ax) * (pz - az) - (bz - az) * (px - ax)
    if (crossProduct === 0) {
      return false
    }
    const side = crossProduct > 0 ? 1 : -1
    if (sign === 0) {
      sign = side
    } else if (side !== sign) {
      return false
    }
  }
  return true
}

/** Strict crossing test between two segments, ignoring shared endpoints. */
function segmentsCross(
  a1: [number, number],
  a2: [number, number],
  b1: [number, number],
  b2: [number, number],
): boolean {
  const sideOf = (p: [number, number], q1: [number, number], q2: [number, number]): number =>
    (q2[0] - q1[0]) * (p[1] - q1[1]) - (q2[1] - q1[1]) * (p[0] - q1[0])
  const d1 = sideOf(a1, b1, b2)
  const d2 = sideOf(a2, b1, b2)
  const d3 = sideOf(b1, a1, a2)
  const d4 = sideOf(b2, a1, a2)
  return ((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))
}

/** Reference overlap test via corners and edge crossings, independent of the SAT implementation. */
function rectsOverlapGenerically(a: Block, b: Block): boolean {
  const cornersA = footprintCorners(a)
  const cornersB = footprintCorners(b)
  for (const [px, pz] of cornersA) {
    if (pointStrictlyInside(px, pz, cornersB)) {
      return true
    }
  }
  for (const [px, pz] of cornersB) {
    if (pointStrictlyInside(px, pz, cornersA)) {
      return true
    }
  }
  for (let i = 0; i < 4; i++) {
    for (let j = 0; j < 4; j++) {
      if (segmentsCross(cornersA[i], cornersA[(i + 1) % 4], cornersB[j], cornersB[(j + 1) % 4])) {
        return true
      }
    }
  }
  return false
}

/**
 * SAT separation margin over the same four axes as `footprintsOverlap`:
 * positive means separated by that much, negative means overlapping.
 * Only used to skip floating-point-noise samples in the randomized test.
 */
function satMargin(a: Block, b: Block): number {
  const cosA = Math.cos(a.yaw)
  const sinA = Math.sin(a.yaw)
  const cosB = Math.cos(b.yaw)
  const sinB = Math.sin(b.yaw)
  const cosDelta = cosA * cosB + sinA * sinB
  const sinDelta = sinA * cosB - cosA * sinB
  const dx = b.position.x - a.position.x
  const dz = b.position.z - a.position.z
  const gaps = [
    Math.abs(dx * cosA - dz * sinA) -
      (a.halfExtents.x +
        b.halfExtents.x * Math.abs(cosDelta) +
        b.halfExtents.z * Math.abs(sinDelta)),
    Math.abs(dx * sinA + dz * cosA) -
      (a.halfExtents.z +
        b.halfExtents.x * Math.abs(sinDelta) +
        b.halfExtents.z * Math.abs(cosDelta)),
    Math.abs(dx * cosB - dz * sinB) -
      (b.halfExtents.x +
        a.halfExtents.x * Math.abs(cosDelta) +
        a.halfExtents.z * Math.abs(sinDelta)),
    Math.abs(dx * sinB + dz * cosB) -
      (b.halfExtents.z +
        a.halfExtents.x * Math.abs(sinDelta) +
        a.halfExtents.z * Math.abs(cosDelta)),
  ]
  return Math.max(...gaps)
}
