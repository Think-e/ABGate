import * as THREE from 'three'
import { describe, expect, it } from 'vitest'

import { manipulationConfig } from '../../src/config/manipulation'
import { LEVEL1 } from '../../src/levels'
import type { Block } from '../../src/systems/Blocks'
import { PhysicsWorld } from '../../src/systems/PhysicsWorld'
import { Searchlights } from '../../src/world/Searchlights'
import { World } from '../../src/world/World'
import { FakeLoopHost } from '../helpers/FakeLoopHost'

// The trench band and the tutorial wall are read off LEVEL1 itself, so
// a layout change cannot slip past these tests: the trench must beat every
// jump, the plank must never bridge it unstretched, and the tutorial wall
// must demand the stacked crates. The player figures are measured values
// (design.md 实测结论): a full-speed flat jump crosses ~3.3 m and a jump off
// the 1 m plank top down to level ground ~4.4 m; the cylinder's support
// tolerance effectively adds ~0.5 m. A jump peaks ~1.09 m above the feet.
const BANK_JUMP_REACH = 3.3 + 0.5
const PERCH_JUMP_REACH = 4.4 + 0.5
const JUMP_HEIGHT = 1.09
// Matches the Player's collision cylinder.
const CHARACTER_SHAPE = { radius: 0.5, halfHeight: 1.1 }

function buildLevel() {
  const physics = new PhysicsWorld()
  const host = new FakeLoopHost()
  const world = new World(host.asEngine(), physics, new Searchlights(physics))
  world.load(LEVEL1)
  return { physics, world }
}

/** The 5 m bridge plank is the only movable block with a z half-extent over 2. */
function findPlank(physics: PhysicsWorld): Block {
  const plank = [...physics.blocks].find((block) => !block.fixed && block.halfExtents.z > 2)
  expect(plank, 'the bridge plank should be registered').toBeDefined()
  return plank!
}

/** The two fixed slabs whose top sits at ground level frame the trench band. */
function trenchBand(): { southEdge: number; northEdge: number } {
  const slabs = LEVEL1.blocks
    .filter((block) => block.fixed && block.center[1] + block.size[1] / 2 === 0)
    .sort((a, b) => b.center[2] - a.center[2])
  expect(slabs, 'two ground slabs with their top at y = 0 should frame the trench').toHaveLength(2)
  return {
    southEdge: slabs[0].center[2] - slabs[0].size[2] / 2,
    northEdge: slabs[1].center[2] + slabs[1].size[2] / 2,
  }
}

/** The tutorial wall: the fixed block spanning the full playable width above ground. */
function tutorialWallTop(): number {
  const bounds = LEVEL1.bounds!
  const width = bounds.maxX - bounds.minX
  const wall = LEVEL1.blocks.find(
    (block) => block.fixed && block.size[0] === width && block.center[1] + block.size[1] / 2 > 0,
  )
  expect(wall, 'the full-width tutorial wall should exist above the ground').toBeDefined()
  return wall!.center[1] + wall!.size[1] / 2
}

describe('level1 layout invariants', () => {
  it('is too wide for any jump from the bank or the parked plank', () => {
    const { physics } = buildLevel()

    // Nothing walkable crosses the trench band at any x: the only geometry
    // there is the pit floor, below the death line.
    const { southEdge, northEdge } = trenchBand()
    const down = new THREE.Vector3(0, -1, 0)
    for (const x of [-12.4, -6, 0, 6, 12.4]) {
      const hit = physics.raycast(new THREE.Vector3(x, 10, (southEdge + northEdge) / 2), down, 30)
      expect(hit, `pit floor should exist at x = ${x}`).not.toBeNull()
      expect(hit!.block.position.y + hit!.block.halfExtents.y, `x = ${x}`).toBeLessThanOrEqual(
        LEVEL1.fallDeathY,
      )
    }

    // Landing points (takeoff minus reach) stay inside the trench band —
    // north of the far bank edge — so both jumps drop into the abyss.
    const plank = findPlank(physics)
    const plankNorthEnd = plank.position.z - plank.halfExtents.z
    expect(BANK_JUMP_REACH + southEdge, 'bank edge jump falls in').toBeGreaterThan(northEdge)
    expect(plankNorthEnd - PERCH_JUMP_REACH, 'perch jump from the plank falls in').toBeGreaterThan(
      northEdge,
    )
  })

  it('drops the unstretched plank into the pit at its best rigid placement', () => {
    const { physics } = buildLevel()
    const plank = findPlank(physics)
    expect(physics.hold(plank)).toBe(true)

    // The best a 5 m plank can do without stretching: centered over the
    // 6 m trench it misses each bank by 0.5 m, so it is unsupported and
    // falls to the pit floor on release.
    physics.setPose(plank, new THREE.Vector3(0, 0.5, -35), plank.halfExtents.clone(), plank.yaw)
    physics.release(plank)

    for (let i = 0; i < 120; i++) {
      physics.step(1 / 60)
    }
    expect(plank.state).toBe('resting')
    expect(plank.position.y).toBeCloseTo(-5.5) // pit floor top -6 + half height 0.5
    expect(physics.checkInvariants()).toEqual([])
  })

  it('carries a character across once stretched and parked on the banks', () => {
    const { physics } = buildLevel()
    const plank = findPlank(physics)
    expect(physics.hold(plank)).toBe(true)

    // What the wheel produces: seven z notches, each adding one stretchNotch
    // (0.25 m) to the half-extent — 5 m -> 8.5 m end to end — then a push out
    // over the gap. Both ends gain a real overlap with a bank, so the release
    // settles into a resting bridge flush with the bank tops.
    const halfExtents = plank.halfExtents.clone()
    halfExtents.z += 7 * manipulationConfig.stretchNotch
    physics.setPose(plank, new THREE.Vector3(0, 0.5, -34.75), halfExtents, plank.yaw)
    physics.release(plank)
    physics.step(1 / 60)

    expect(plank.state).toBe('resting')
    expect(plank.position.y).toBeCloseTo(0.5)
    expect(physics.checkInvariants()).toEqual([])

    // A character set down mid-span walks to the north bank, stepping down
    // off the plank end (top 1 m) onto the bank (top 0 m) like the Player
    // does: gravity every step, no jump needed anywhere on the bridge.
    const position = new THREE.Vector3(0, 2.15, -35)
    const velocity = new THREE.Vector3(0, -1, 0)
    physics.moveCharacter(position, velocity, 1 / 60, CHARACTER_SHAPE)
    expect(position.y).toBeCloseTo(2.15)

    velocity.set(0, 0, -5)
    let groundedSteps = 0
    for (let i = 0; i < 180; i++) {
      velocity.y = Math.max(velocity.y - 20 / 60, -30)
      const contact = physics.moveCharacter(position, velocity, 1 / 60, CHARACTER_SHAPE)
      if (contact.grounded) {
        groundedSteps++
      }
    }
    expect(groundedSteps).toBeGreaterThan(100)
    expect(position.z).toBeLessThan(-39)
    expect(position.y).toBeCloseTo(1.15)
    expect(plank.state).toBe('resting')
    expect(physics.checkInvariants()).toEqual([])
  })

  it('needs the stacked crates to clear the tutorial wall', () => {
    // The wall's top comes from the level data. Any climbable pedestal tops
    // out near the jump height, and one crate underfoot peaks at ~2.09: no
    // single-crate pose clears the wall. The stacked pair peaks at ~3.09 and
    // clears it with margin.
    const wallTop = tutorialWallTop()
    expect(1 + JUMP_HEIGHT).toBeLessThan(wallTop)
    expect(2 + JUMP_HEIGHT).toBeGreaterThan(wallTop + 0.5)
  })
})
