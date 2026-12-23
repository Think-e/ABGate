import * as THREE from 'three'
import { describe, expect, it } from 'vitest'

import type { Block } from '../../src/systems/Blocks'
import {
  computeAabb,
  createBlock,
  createBlockRaycastScratch,
  raycastBlock,
} from '../../src/systems/Blocks'
import { CELL_SIZE, SpatialHash } from '../../src/systems/SpatialHash'
import { mulberry32 } from '../helpers/random'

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
  return createBlock({
    center: new THREE.Vector3(x, y, z),
    size: new THREE.Vector3(sx, sy, sz),
    yaw,
  })
}

/** Axis-aligned query box around a center with the given half size on every axis. */
function cubeAround(center: THREE.Vector3, half: number): THREE.Box3 {
  return new THREE.Box3(center.clone().subScalar(half), center.clone().addScalar(half))
}

describe('SpatialHash', () => {
  it('query returns exactly the blocks whose aabb intersects the query aabb', () => {
    const random = mulberry32(20261203)
    const hash = new SpatialHash()
    const blocks: Block[] = []
    for (let i = 0; i < 80; i++) {
      const block = blockAt(
        (random() - 0.5) * 80,
        (random() - 0.5) * 40,
        (random() - 0.5) * 80,
        0.5 + random() * 19.5,
        0.5 + random() * 9.5,
        0.5 + random() * 19.5,
        random() * Math.PI * 2,
      )
      hash.insert(block)
      blocks.push(block)
    }

    for (let i = 0; i < 200; i++) {
      const center = new THREE.Vector3(
        (random() - 0.5) * 80,
        (random() - 0.5) * 40,
        (random() - 0.5) * 80,
      )
      const half = new THREE.Vector3(random() * 8, random() * 8, random() * 8)
      const box = new THREE.Box3(center.clone().sub(half), center.clone().add(half))

      const visited: Block[] = []
      hash.query(box, (block) => visited.push(block))

      const expected = blocks.filter((block) => box.intersectsBox(block.aabb))
      expect(visited.length).toBe(new Set(visited).size) // no duplicates
      expect(new Set(visited)).toEqual(new Set(expected))
    }
  })

  it('visits a block spanning many cells exactly once per query', () => {
    const hash = new SpatialHash()
    const big = blockAt(0, 0, 0, CELL_SIZE * 3, CELL_SIZE, CELL_SIZE * 3) // 3 × 3 cells in XZ
    hash.insert(big)

    let visits = 0
    hash.query(cubeAround(new THREE.Vector3(0, 0, 0), CELL_SIZE * 2), () => visits++)

    expect(visits).toBe(1)
  })

  it('empties every cell when all blocks are removed and can be refilled', () => {
    const hash = new SpatialHash()
    const blocks = [
      blockAt(0, 0, 0, 4, 4, 4),
      blockAt(10, 2, -10, 8, 2, 8),
      blockAt(-12, 5, 6, 2, 2, 2, 0.7),
    ]
    for (const block of blocks) {
      hash.insert(block)
    }
    expect(hash.blockCount).toBe(3)
    expect(hash.cellCount).toBeGreaterThan(0)

    for (const block of blocks) {
      hash.remove(block)
    }
    expect(hash.blockCount).toBe(0)
    expect(hash.cellCount).toBe(0)

    let visits = 0
    hash.query(cubeAround(new THREE.Vector3(0, 0, 0), 100), () => visits++)
    expect(visits).toBe(0)

    hash.insert(blocks[1])
    let found = 0
    hash.query(cubeAround(new THREE.Vector3(10, 2, -10), 1), (block) => {
      expect(block).toBe(blocks[1])
      found++
    })
    expect(found).toBe(1)
  })

  it('rejects inserting the same block twice', () => {
    const hash = new SpatialHash()
    const block = blockAt(0, 0, 0, 2, 2, 2)
    hash.insert(block)

    expect(() => hash.insert(block)).toThrow()
  })

  it('treats faces that touch as intersecting and keys boundary-spanning cells consistently', () => {
    const hash = new SpatialHash()
    // aabb exactly [0, CELL_SIZE] per axis: its max faces lie on cell boundaries.
    const block = blockAt(
      CELL_SIZE / 2,
      CELL_SIZE / 2,
      CELL_SIZE / 2,
      CELL_SIZE,
      CELL_SIZE,
      CELL_SIZE,
    )
    hash.insert(block)
    // min face in cell 0, max face (at 4) in cell 1: 2 cells per axis.
    expect(block.cells.length).toBe(8)

    // A query whose min face touches the block's max face at x = 4 counts as intersecting.
    let touchingVisits = 0
    hash.query(
      new THREE.Box3(new THREE.Vector3(CELL_SIZE, 1, 1), new THREE.Vector3(CELL_SIZE + 2, 2, 2)),
      () => touchingVisits++,
    )
    expect(touchingVisits).toBe(1)

    // A hair past the touching face, nothing is found.
    let separatedVisits = 0
    hash.query(
      new THREE.Box3(
        new THREE.Vector3(CELL_SIZE + 0.001, 1, 1),
        new THREE.Vector3(CELL_SIZE + 2, 2, 2),
      ),
      () => separatedVisits++,
    )
    expect(separatedVisits).toBe(0)
  })

  it('update() moves a block between cells without leaving residue', () => {
    const hash = new SpatialHash()
    const block = blockAt(0, 0, 0, 2, 2, 2)
    hash.insert(block)
    block.position.set(100, 0, 0)
    computeAabb(block.position, block.halfExtents, block.yaw, block.aabb, scratch)
    hash.update(block)

    let oldVisits = 0
    hash.query(cubeAround(new THREE.Vector3(0, 0, 0), 3), () => oldVisits++)
    expect(oldVisits).toBe(0)

    let newVisits = 0
    hash.query(cubeAround(new THREE.Vector3(100, 0, 0), 3), (found) => {
      expect(found).toBe(block)
      newVisits++
    })
    expect(newVisits).toBe(1)
  })

  it('raycast returns the closest hit distance over all blocks', () => {
    const random = mulberry32(20261203)
    const hash = new SpatialHash()
    const blocks: Block[] = []
    for (let i = 0; i < 60; i++) {
      const block = blockAt(
        (random() - 0.5) * 60,
        (random() - 0.5) * 30,
        (random() - 0.5) * 60,
        0.5 + random() * 7.5,
        0.5 + random() * 7.5,
        0.5 + random() * 7.5,
        random() * Math.PI * 2,
      )
      hash.insert(block)
      blocks.push(block)
    }

    for (let i = 0; i < 150; i++) {
      const origin = new THREE.Vector3(
        (random() - 0.5) * 60,
        (random() - 0.5) * 30,
        (random() - 0.5) * 60,
      )
      const direction = new THREE.Vector3(random() - 0.5, random() - 0.5, random() - 0.5)
      if (i % 5 === 0) {
        // Axis-aligned rays exercise the parallel-axis paths of the traversal.
        direction.set(0, 0, 0).setComponent(i % 3, random() < 0.5 ? 1 : -1)
      }
      if (direction.lengthSq() === 0) {
        continue
      }
      direction.normalize()
      const maxDistance = 5 + random() * 40

      let expected: number | null = null
      for (const block of blocks) {
        const hit = raycastBlock(origin, direction, maxDistance, block, raycastScratch)
        if (hit !== null && (expected === null || hit.distance < expected)) {
          expected = hit.distance
        }
      }

      let best: number | null = null
      hash.raycast(origin, direction, maxDistance, (block) => {
        const hit = raycastBlock(origin, direction, maxDistance, block, raycastScratch)
        if (hit !== null && (best === null || hit.distance < best)) {
          best = hit.distance
        }
        return best
      })

      expect(best).toBe(expected)
    }
  })

  it('visits a block once even when the ray crosses several of its cells', () => {
    const hash = new SpatialHash()
    const tall = blockAt(0, 0, 0, 2, CELL_SIZE * 3, 2) // spans 4 cells vertically
    hash.insert(tall)

    const origin = new THREE.Vector3(0, 20, 0)
    const direction = new THREE.Vector3(0, -1, 0)
    let visits = 0
    let best: number | null = null
    const distance = hash.raycast(origin, direction, 40, (block) => {
      visits++
      expect(block).toBe(tall)
      const hit = raycastBlock(origin, direction, 40, block, raycastScratch)
      if (hit !== null && (best === null || hit.distance < best)) {
        best = hit.distance
      }
      return best
    })

    expect(visits).toBe(1)
    expect(distance).toBe(14) // top face at y = 6, ray starts at y = 20
  })

  it('returns null for a zero direction, a negative range, or a ray that hits nothing', () => {
    const hash = new SpatialHash()
    hash.insert(blockAt(0, 0, -5, 2, 2, 2))

    expect(
      hash.raycast(new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, 0, 0), 20, () => null),
    ).toBeNull()
    expect(
      hash.raycast(new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, 0, -1), -1, () => null),
    ).toBeNull()
    expect(
      hash.raycast(new THREE.Vector3(0, 0, 0), new THREE.Vector3(1, 0, 0), 20, () => null),
    ).toBeNull()
  })

  it('clear() empties every cell, resets block.cells, and allows reinserting blocks', () => {
    const hash = new SpatialHash()
    const a = blockAt(0, 0, 0, 4, 4, 4)
    const b = blockAt(12, 2, -8, 2, 2, 2)
    hash.insert(a)
    hash.insert(b)

    hash.clear()

    expect(hash.blockCount).toBe(0)
    expect(hash.cellCount).toBe(0)
    expect(a.cells).toEqual([])
    expect(b.cells).toEqual([])
    let visits = 0
    hash.query(cubeAround(new THREE.Vector3(0, 0, 0), 50), () => visits++)
    expect(visits).toBe(0)

    // Blocks can be inserted cleanly after clear().
    hash.insert(a)
    expect(hash.blockCount).toBe(1)
  })
})
