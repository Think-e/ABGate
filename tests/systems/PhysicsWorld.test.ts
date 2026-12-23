import * as THREE from 'three'
import { describe, expect, it, vi } from 'vitest'

import type { CharacterShape } from '../../src/config/player'
import { SANDBOX } from '../../src/levels'
import type { Block } from '../../src/systems/Blocks'
import {
  createBlockRaycastScratch,
  distanceToFootprint,
  footprintsOverlap,
  raycastBlock,
} from '../../src/systems/Blocks'
import {
  type BlockLanding,
  type HeadImpact,
  PhysicsWorld,
  type StepResult,
} from '../../src/systems/PhysicsWorld'
import { Searchlights } from '../../src/world/Searchlights'
import { World } from '../../src/world/World'
import { FakeLoopHost } from '../helpers/FakeLoopHost'
import { mulberry32 } from '../helpers/random'

// The engine's fixed step, and the player's collision cylinder and gravity.
const DT = 1 / 60
const GRAVITY = 20
const SHAPE: CharacterShape = { radius: 0.5, halfHeight: 1.1 }
// Gap moveCharacter keeps between the character and a surface.
const SKIN = 0.05
// Rest height of the character standing on a surface whose top is at y = 0.
const REST_HEIGHT = SHAPE.halfHeight + SKIN
// Scratch for the geometry helpers, which take caller-owned vectors. Tests
// run sequentially and each helper overwrites the scratch before reading it.
const scratch = new THREE.Vector3()
const raycastScratch = createBlockRaycastScratch()

function vec(x: number, y: number, z: number): THREE.Vector3 {
  return new THREE.Vector3(x, y, z)
}

/** A fresh world plus a mover bound to the player's cylinder and the fixed step. */
function createWorld() {
  const physics = new PhysicsWorld()
  const move = (position: THREE.Vector3, velocity: THREE.Vector3) =>
    physics.moveCharacter(position, velocity, DT, SHAPE)
  return { physics, move }
}

/** Load the real sandbox level into `physics`: ground plus boundary air walls. */
function loadSandbox(physics: PhysicsWorld): void {
  const boot = new FakeLoopHost().asEngine()
  new World(boot, physics, new Searchlights(physics)).load(SANDBOX)
}

/** A yaw-rotated block with the given full size centered on the given point. */
function addBlock(
  physics: PhysicsWorld,
  x: number,
  y: number,
  z: number,
  sx: number,
  sy: number,
  sz: number,
  yaw = 0,
): Block {
  return physics.addBlock({ center: vec(x, y, z), size: vec(sx, sy, sz), yaw, fixed: true })
}

/** A yaw-rotated, player-operable block centered on the given point. */
function addMovable(
  physics: PhysicsWorld,
  x: number,
  y: number,
  z: number,
  sx: number,
  sy: number,
  sz: number,
  yaw = 0,
): Block {
  return physics.addBlock({ center: vec(x, y, z), size: vec(sx, sy, sz), yaw })
}

describe('PhysicsWorld', () => {
  describe('raycast', () => {
    it('returns the distance and block of the closest box', () => {
      const { physics } = createWorld()
      const near = addBlock(physics, 0, 0, -5, 2, 2, 2)
      addBlock(physics, 0, 0, -10, 2, 2, 2)

      const hit = physics.raycast(vec(0, 0, 0), vec(0, 0, -1), 20)

      expect(hit?.distance).toBeCloseTo(4)
      expect(hit?.block).toBe(near)
    })

    it('reports the entry face normal of an axis-aligned hit', () => {
      const { physics } = createWorld()
      addBlock(physics, 0, 0, -5, 2, 2, 2)
      const hit = physics.raycast(vec(0, 0, 0), vec(0, 0, -1), 20)

      expect(hit?.normal?.x).toBeCloseTo(0)
      expect(hit?.normal?.y).toBeCloseTo(0)
      expect(hit?.normal?.z).toBeCloseTo(1)
    })

    it('hits a rotated block with the rotated normal', () => {
      const { physics } = createWorld()
      // Long along local x; at yaw π/2 the long side faces point along world ±z.
      const block = addBlock(physics, 0, 0, 0, 4, 2, 2, Math.PI / 2)

      const front = physics.raycast(vec(0, 0, 5), vec(0, 0, -1), 20)
      expect(front?.distance).toBeCloseTo(3)
      expect(front?.block).toBe(block)
      expect(front?.normal?.x).toBeCloseTo(0)
      expect(front?.normal?.z).toBeCloseTo(1)

      const side = physics.raycast(vec(5, 0, 0), vec(-1, 0, 0), 20)
      expect(side?.distance).toBeCloseTo(4)
      expect(side?.normal?.x).toBeCloseTo(1)
      expect(side?.normal?.z).toBeCloseTo(0)
    })

    it('returns null on a miss or a hit beyond maxDistance', () => {
      const { physics } = createWorld()
      addBlock(physics, 0, 0, -5, 2, 2, 2)

      expect(physics.raycast(vec(0, 0, 0), vec(0, 0, -1), 3)).toBeNull()
      expect(physics.raycast(vec(0, 0, 0), vec(0, 0, 1), 20)).toBeNull()
      expect(physics.raycast(vec(5, 0, 0), vec(0, 0, -1), 20)).toBeNull()
    })

    it('normalizes the direction and reports 0 with no normal when the origin is inside a box', () => {
      const { physics } = createWorld()
      addBlock(physics, 0, 0, -5, 2, 2, 2)

      expect(physics.raycast(vec(0, 0, 0), vec(0, 0, -10), 20)?.distance).toBeCloseTo(4)
      expect(physics.raycast(vec(0, 0, -5), vec(0, 0, -1), 20)).toMatchObject({
        distance: 0,
        normal: null,
      })
    })

    it('is unaffected by later changes to the vectors passed to addBlock', () => {
      const { physics } = createWorld()
      const center = vec(0, 0, -5)
      const size = vec(2, 2, 2)
      physics.addBlock({ center, size, fixed: true })
      center.set(100, 100, 100)
      size.set(0, 0, 0)

      expect(physics.raycast(vec(0, 0, 0), vec(0, 0, -1), 20)?.distance).toBeCloseTo(4)
    })

    it('matches per-block slab tests on random rays over a rotated field', () => {
      const random = mulberry32(42)
      const { physics } = createWorld()
      const blocks: Block[] = []
      for (let i = 0; i < 25; i++) {
        blocks.push(
          addBlock(
            physics,
            (random() - 0.5) * 40,
            (random() - 0.5) * 20,
            (random() - 0.5) * 40,
            0.5 + random() * 5.5,
            0.5 + random() * 5.5,
            0.5 + random() * 5.5,
            random() * Math.PI * 2,
          ),
        )
      }

      for (let i = 0; i < 60; i++) {
        const origin = vec((random() - 0.5) * 40, (random() - 0.5) * 20, (random() - 0.5) * 40)
        const direction = vec(random() - 0.5, random() - 0.5, random() - 0.5)
        if (direction.lengthSq() === 0) {
          continue
        }
        const maxDistance = 5 + random() * 30

        let expectedDistance: number | null = null
        let expectedBlock: Block | null = null
        for (const block of blocks) {
          const hit = raycastBlock(origin, direction, maxDistance, block, raycastScratch)
          if (hit !== null && (expectedDistance === null || hit.distance < expectedDistance)) {
            expectedDistance = hit.distance
            expectedBlock = block
          }
        }

        const hit = physics.raycast(origin, direction, maxDistance)
        if (expectedDistance === null) {
          expect(hit, `ray ${i} should miss`).toBeNull()
        } else {
          expect(hit?.distance, `ray ${i}`).toBeCloseTo(expectedDistance, 6)
          expect(hit?.block ?? null, `ray ${i}`).toBe(expectedBlock)
        }
      }
    })
  })

  describe('moveCharacter', () => {
    it('settles a falling character onto the ground and keeps it there', () => {
      const { physics, move } = createWorld()
      // A 50 m ground slab whose top face is at y = 0.
      addBlock(physics, 0, -5, 0, 50, 10, 50)
      const position = vec(0, 3, 0)
      const velocity = vec(0, 0, 0)

      let grounded = false
      for (let step = 0; step < 120; step++) {
        // Gravity is re-applied every step, as the player does.
        velocity.y = Math.max(velocity.y - GRAVITY * DT, -30)
        grounded = move(position, velocity).grounded
      }

      expect(grounded).toBe(true)
      expect(position.y).toBeCloseTo(REST_HEIGHT)
      expect(velocity.y).toBe(0)
    })

    it('only treats a surface under the character as ground', () => {
      const { physics, move } = createWorld()
      // A 2 m ledge whose top is at y = 0.
      addBlock(physics, 0, -0.5, 0, 2, 1, 2)

      const onLedge = vec(0, REST_HEIGHT, 0)
      const besideLedge = vec(2, REST_HEIGHT, 0)
      const falling = () => vec(0, -1, 0)

      expect(move(onLedge, falling()).grounded).toBe(true)
      expect(move(besideLedge, falling()).grounded).toBe(false)
      expect(besideLedge.y).toBeLessThan(REST_HEIGHT)
    })

    it('stops at a wall while movement on the other axes continues', () => {
      const { physics, move } = createWorld()
      // A wall occupying x from 2 to 3.
      addBlock(physics, 2.5, 0, 0, 1, 2, 4)
      const position = vec(0, 0, 0)
      const velocity = vec(10, 0, 4)

      for (let step = 0; step < 10; step++) {
        move(position, velocity)
      }

      expect(position.x).toBeCloseTo(2 - SHAPE.radius - SKIN)
      expect(velocity.x).toBe(0)
      expect(position.z).toBeCloseTo(4 * 10 * DT)
      expect(velocity.z).toBe(4)
    })

    it('flags a ceiling hit and cancels the upward velocity', () => {
      const { physics, move } = createWorld()
      // A slab from y = 3 to 4 above the character.
      addBlock(physics, 0, 3.5, 0, 4, 1, 4)
      const position = vec(0, 0, 0)
      const velocity = vec(0, 5, 0)

      let result = move(position, velocity)
      for (let step = 0; step < 30 && !result.hitCeiling; step++) {
        result = move(position, velocity)
      }

      expect(result.hitCeiling).toBe(true)
      expect(position.y).toBeCloseTo(3 - SHAPE.halfHeight - SKIN)
      expect(velocity.y).toBe(0)
    })

    it('leaves a character at rest untouched', () => {
      const { physics, move } = createWorld()
      addBlock(physics, 0, -5, 0, 50, 10, 50)
      const position = vec(0, 5, 0)

      expect(move(position, vec(0, 0, 0))).toEqual({
        grounded: false,
        hitCeiling: false,
        wallSpeed: 0,
      })
      expect(position).toEqual(vec(0, 5, 0))
    })

    it('reports the speed a wall removed on the first step into it', () => {
      const { physics, move } = createWorld()
      // A wall occupying x from 2 to 3; the character starts inside one step
      // of it at 10 m/s with 4 m/s of sideways slide.
      addBlock(physics, 2.5, 0, 0, 1, 2, 4)
      const position = vec(1.49, 0, 0)
      const velocity = vec(10, 0, 4)

      const result = move(position, velocity)

      expect(result.wallSpeed).toBeCloseTo(10, 3)
      expect(velocity.x).toBe(0) // the into-wall component is gone
      expect(velocity.z).toBe(4) // the slide survives
    })

    it('reports only damped residues once a held press keeps pushing', () => {
      // As a held key would: the velocity damps back toward full speed, but
      // the contact skin means a re-contact only comes every other step, and
      // the removed speed is the small amount re-accumulated in between —
      // every report after the impact is a fraction of the first.
      const { physics, move } = createWorld()
      addBlock(physics, 2.5, 0, 0, 1, 2, 4)
      const position = vec(1.49, 0, 0)
      const velocity = vec(10, 0, 0)
      const SMOOTHING = 8

      const wallSpeeds: number[] = []
      for (let step = 0; step < 10; step++) {
        velocity.x = THREE.MathUtils.damp(velocity.x, 10, SMOOTHING, DT)
        const { wallSpeed } = move(position, velocity)
        if (wallSpeed > 0) wallSpeeds.push(wallSpeed)
      }

      expect(wallSpeeds[0]).toBeCloseTo(10, 3)
      expect(wallSpeeds.length).toBeGreaterThan(2) // re-contacts keep coming
      for (const residue of wallSpeeds.slice(1)) {
        expect(residue).toBeLessThan(wallSpeeds[0] / 4)
      }
    })

    it('stops a 30 m/s character against a 0.5 m wall', () => {
      // The documented safe limit: one step moves the character 0.5 m, so it
      // cannot skip a collider that thick in a single step.
      const { physics, move } = createWorld()
      addBlock(physics, 2.25, 0, 0, 0.5, 2, 4)
      const position = vec(1.49, 0, 0)
      const velocity = vec(30, 0, 0)

      move(position, velocity)

      expect(position.x).toBeCloseTo(2 - SHAPE.radius - SKIN)
      expect(velocity.x).toBe(0)
    })

    it('lands and stands on a yaw-rotated platform', () => {
      const { physics, move } = createWorld()
      // A slab whose top face is at y = 1, turned 30°.
      addBlock(physics, 0, 0.5, 0, 4, 1, 2, Math.PI / 6)
      const position = vec(0, 3, 0)
      const velocity = vec(0, 0, 0)

      let grounded = false
      for (let step = 0; step < 120; step++) {
        velocity.y = Math.max(velocity.y - GRAVITY * DT, -30)
        grounded = move(position, velocity).grounded
      }

      expect(grounded).toBe(true)
      expect(position.y).toBeCloseTo(1 + REST_HEIGHT)
      expect(position.x).toBeCloseTo(0)
      expect(position.z).toBeCloseTo(0)
    })

    it('slides along a yaw-rotated wall without entering it', () => {
      const { physics, move } = createWorld()
      // A wall turned 30°, facing the walking path.
      const wall = addBlock(physics, 2, 1, 0, 6, 2, 0.5, Math.PI / 6)
      const position = vec(0, 0, 0)
      const velocity = vec(0, 0, 0)

      let smallestGap = Infinity
      for (let step = 0; step < 60; step++) {
        // Press forward into the wall every step, as a held key would.
        velocity.set(5, 0, 0)
        move(position, velocity)
        smallestGap = Math.min(
          smallestGap,
          distanceToFootprint(wall, position.x, position.z, scratch),
        )
      }

      // The cylinder never dips into the wall footprint (small tolerance for
      // floating-point noise on the exact contact distance).
      expect(smallestGap).toBeGreaterThanOrEqual(SHAPE.radius - 1e-6)
      // The wall deflected the walk sideways instead of stopping it cold.
      expect(Math.abs(position.z)).toBeGreaterThan(0.5)
      expect(position.x).toBeGreaterThan(0)
      expect(position.x).toBeLessThan(5)
    })

    it('is stopped by the level boundary air walls', () => {
      const { physics, move } = createWorld()
      // The real level: ground plus invisible boundary walls at x = ±24.
      loadSandbox(physics)
      const position = vec(0, REST_HEIGHT, 0)
      const velocity = vec(0, 0, 0)

      for (let step = 0; step < 3600; step++) {
        // Hold forward and re-apply gravity, as the player does.
        velocity.set(5, Math.max(velocity.y - GRAVITY * DT, -30), 0)
        move(position, velocity)
      }

      expect(position.x).toBeCloseTo(24 - SHAPE.radius - SKIN)
      expect(position.y).toBeCloseTo(REST_HEIGHT)
      expect(position.z).toBeCloseTo(0)
    })

    it('is stopped by the trench end plugs while walking the pit floor', () => {
      const { physics, move } = createWorld()
      // The real level: the trench (pit floor top at y = -2.5) is capped at
      // both ends, so the player cannot walk out under the side air walls.
      loadSandbox(physics)
      const position = vec(0, REST_HEIGHT - 2.5, -8.5)
      const velocity = vec(0, 0, 0)

      for (let step = 0; step < 3600; step++) {
        velocity.set(5, Math.max(velocity.y - GRAVITY * DT, -30), 0)
        move(position, velocity)
      }

      expect(position.x).toBeCloseTo(24 - SHAPE.radius - SKIN)
      expect(position.y).toBeCloseTo(REST_HEIGHT - 2.5)
      expect(position.z).toBeCloseTo(-8.5)
    })

    it('keeps the character out of every block while wandering a random field', () => {
      const random = mulberry32(1234)
      const { physics, move } = createWorld()
      // Ground slab with top face at y = 0.
      addBlock(physics, 0, -5, 0, 60, 10, 60)
      // One jittered block per 8 m grid cell (some skipped), all resting on the
      // ground; the spacing keeps any corner wedge wider than the cylinder.
      const blocks: Block[] = []
      for (let gx = -3; gx <= 3; gx++) {
        for (let gz = -3; gz <= 3; gz++) {
          if (Math.abs(gx) < 1 && Math.abs(gz) < 1) {
            continue // keep the spawn cell clear
          }
          if (random() < 0.35) {
            continue
          }
          const height = 1 + Math.floor(random() * 2)
          blocks.push(
            addBlock(
              physics,
              gx * 8 + (random() - 0.5) * 2,
              height / 2,
              gz * 8 + (random() - 0.5) * 2,
              1 + random() * 3,
              height,
              1 + random() * 3,
              random() * Math.PI,
            ),
          )
        }
      }

      const position = vec(0, REST_HEIGHT, 0)
      const velocity = vec(0, 0, 0)
      let heading = random() * Math.PI * 2
      for (let step = 0; step < 900; step++) {
        heading += (random() - 0.5) * 0.6
        velocity.set(
          Math.sin(heading) * 4,
          Math.max(velocity.y - GRAVITY * DT, -30),
          Math.cos(heading) * 4,
        )
        // Occasionally jump, so vertical resolution is exercised too.
        if (position.y <= REST_HEIGHT + 1e-6 && random() < 0.02) {
          velocity.y = 6.6
        }
        move(position, velocity)

        for (const block of blocks) {
          const horizontalGap =
            distanceToFootprint(block, position.x, position.z, scratch) - SHAPE.radius
          const feet = position.y - SHAPE.halfHeight
          const head = position.y + SHAPE.halfHeight
          const overlapsHorizontally = horizontalGap < -1e-6
          const overlapsVertically =
            feet < block.aabb.max.y - 1e-6 && head > block.aabb.min.y + 1e-6
          expect(
            overlapsHorizontally && overlapsVertically,
            `step ${step}: cylinder entered block at ${block.position.x}, ${block.position.z}`,
          ).toBe(false)
        }
      }
    })
  })

  describe('support relations', () => {
    it('marks a fresh stack: the top free, the bottom pressed', () => {
      const { physics } = createWorld()
      addBlock(physics, 0, -0.5, 0, 10, 1, 10)
      const base = addMovable(physics, 0, 0.5, 0, 2, 1, 2)
      const top = addMovable(physics, 0, 1.5, 0, 1, 1, 1)

      expect(physics.isFree(top)).toBe(true)
      expect(physics.isFree(base)).toBe(false)
      expect(top.supports.has(base)).toBe(true)
      expect(base.pressedBy.has(top)).toBe(true)
      expect(physics.checkInvariants()).toEqual([])
    })

    it('releases the block below when the top block shrinks off its edge', () => {
      const { physics } = createWorld()
      addBlock(physics, 0, -0.5, 0, 10, 1, 10)
      const base = addMovable(physics, 0, 0.5, 0, 2, 1, 2)
      // Cantilevered 10 cm past the base's edge.
      const top = addMovable(physics, 1.4, 1.5, 0, 1, 1, 1)
      expect(physics.isFree(base)).toBe(false)

      // Shrink to a footprint clear of the base: it falls, and the base is released.
      physics.setPose(top, vec(1.4, 1.5, 0), vec(0.25, 0.5, 0.5), 0)
      for (let i = 0; i < 240 && top.state !== 'resting'; i++) {
        physics.step(DT)
      }

      expect(top.state).toBe('resting')
      expect(top.position.y).toBeCloseTo(0.5)
      expect(physics.isFree(base)).toBe(true)
      expect(physics.checkInvariants()).toEqual([])
    })

    it('a falling block lands on the highest top below and presses it', () => {
      const { physics } = createWorld()
      addBlock(physics, 0, -0.5, 0, 10, 1, 10)
      const tower = addBlock(physics, 0, 1, -4, 2, 2, 2)
      // Unsupported at creation, so it starts falling immediately.
      const dropped = addMovable(physics, 0, 6, -4.2, 1, 1, 1)
      expect(dropped.state).toBe('falling')

      for (let i = 0; i < 240 && dropped.state !== 'resting'; i++) {
        physics.step(DT)
      }

      expect(dropped.state).toBe('resting')
      expect(dropped.position.y).toBeCloseTo(2.5)
      expect(dropped.supports.has(tower)).toBe(true)
      expect(tower.pressedBy.has(dropped)).toBe(true)
      expect(physics.checkInvariants()).toEqual([])
    })

    it('a released block lands on the character below and follows when they step away', () => {
      const { physics, move } = createWorld()
      addBlock(physics, 0, -0.5, 0, 10, 1, 10)
      // A 3 m pedestal: high enough that the character (head 2.25) can stand
      // under the plank's overhang without touching it.
      addBlock(physics, 0, 1.5, 0, 1, 3, 1)
      // Plank cantilevered 40 cm past the pedestal's edge, bottom face at y = 3.
      const plank = addMovable(physics, 0.9, 3.5, 0, 2, 1, 2)
      expect(plank.state).toBe('resting')

      // The character stands in the plank's fall path.
      const character = vec(1.4, 1.15, 0)
      move(character, vec(0, 0, 0))
      physics.setPose(plank, vec(0.9, 3.5, 0), vec(0.25, 0.5, 1), 0)
      expect(plank.state).toBe('falling')

      for (let i = 0; i < 240 && plank.state !== 'resting'; i++) {
        physics.step(DT)
      }
      // Landed on the character's head: bottom at 1.15 + 1.1 = 2.25.
      expect(plank.state).toBe('resting')
      expect(plank.position.y).toBeCloseTo(2.75)

      // It stays there while the character stands still.
      physics.step(DT)
      expect(plank.state).toBe('resting')
      expect(plank.position.y).toBeCloseTo(2.75)

      // Walk along -z (clear of the pedestal) until the cylinder leaves the
      // footprint: the block follows.
      for (let i = 0; i < 40 && plank.state === 'resting'; i++) {
        move(character, vec(0, 0, -5))
        physics.step(DT)
      }
      expect(plank.state).toBe('falling')
      for (let i = 0; i < 240 && plank.state !== 'resting'; i++) {
        physics.step(DT)
      }
      expect(plank.position.y).toBeCloseTo(0.5)
      expect(physics.checkInvariants()).toEqual([])
    })

    it('gives every overhang flush above a released block its new support, in both add orders', () => {
      // Two cantilevered overhangs of different heights, bottoms flush at
      // y = 3, each resting on its own pillar standing clear of the plank's
      // footprint. Releasing the plank flush below them must refresh both,
      // whichever overhang was registered first.
      const addTall = (physics: PhysicsWorld): Block => {
        addBlock(physics, 2, 1.5, 0, 1, 3, 1)
        return addMovable(physics, 1, 4.5, 0, 2, 3, 1)
      }
      const addShort = (physics: PhysicsWorld): Block => {
        addBlock(physics, -2.05, 1.5, 0, 1, 3, 1)
        return addMovable(physics, -1.05, 3.5, 0, 2, 1, 1)
      }
      const releaseUnderOverhangs = (tallFirst: boolean) => {
        const { physics } = createWorld()
        addBlock(physics, 0, -0.5, 0, 30, 1, 30)
        const overhangs = tallFirst
          ? [addTall(physics), addShort(physics)]
          : [addShort(physics), addTall(physics)]
        addBlock(physics, 6, 0.5, 0, 1, 1, 1) // the plank's starting pillar
        addBlock(physics, 0, 0.5, 0, 1, 1, 1) // the pillar it ends up on
        const plank = addMovable(physics, 6, 2, 0, 2, 2, 1)

        physics.hold(plank)
        physics.setPose(plank, vec(0, 2, 0), vec(1, 1, 0.5), 0)
        physics.release(plank)

        expect(plank.state).toBe('resting')
        for (const overhang of overhangs) {
          expect(overhang.supports.has(plank)).toBe(true)
        }
        expect(physics.checkInvariants()).toEqual([])
      }

      releaseUnderOverhangs(true)
      releaseUnderOverhangs(false)
    })
  })

  describe('canPose and setPose', () => {
    it('rejects overlaps with neighbors and the character, and falls when unsupported', () => {
      const { physics, move } = createWorld()
      addBlock(physics, 0, -0.5, 0, 10, 1, 10)
      const block = addMovable(physics, 0, 0.5, 0, 1, 1, 1)
      addMovable(physics, 1.75, 0.5, 0, 1, 1, 1)

      // Overlap with the neighbor.
      expect(physics.canPose(block, vec(1.2, 0.5, 0), vec(0.5, 0.5, 0.5), 0)).toBe(false)
      // Its own place, clear of everything.
      expect(physics.canPose(block, vec(0, 0.5, 0), vec(0.5, 0.5, 0.5), 0)).toBe(true)

      // A character standing at (-2, ·, 2), clear of the neighbor.
      move(vec(-2, 1.15, 2), vec(0, 0, 0))
      expect(physics.canPose(block, vec(-2, 0.5, 2), vec(0.5, 0.5, 0.5), 0)).toBe(false)
      expect(physics.canPose(block, vec(0, 0.5, 0), vec(0.5, 0.5, 0.5), 0)).toBe(true)

      // A supported-nowhere pose starts falling and lands on the ground.
      physics.setPose(block, vec(0, 1.5, -3), vec(1, 0.5, 1), Math.PI / 4)
      expect(block.state).toBe('falling')
      for (let i = 0; i < 240 && block.state !== 'resting'; i++) {
        physics.step(DT)
      }
      expect(block.position.y).toBeCloseTo(0.5)
      // Half extents (1, ·, 1) rotated 45° give an aabb half width of √2.
      expect(block.aabb.min.x).toBeCloseTo(-Math.SQRT2)
      expect(physics.checkInvariants()).toEqual([])
    })

    it('throws when asked to pose a falling block', () => {
      const { physics } = createWorld()
      addBlock(physics, 0, -0.5, 0, 10, 1, 10)
      const falling = addMovable(physics, 0, 6, 2, 1, 1, 1)
      expect(falling.state).toBe('falling')

      expect(() => physics.setPose(falling, vec(0, 6, 2), vec(0.5, 0.5, 0.5), 0)).toThrow()
      expect(physics.checkInvariants()).toEqual([])
    })
  })

  describe('checkInvariants', () => {
    it('reports tampered support relations and stays quiet once they are clean', () => {
      const { physics } = createWorld()
      addBlock(physics, 0, -0.5, 0, 10, 1, 10)
      const block = addMovable(physics, 0, 0.5, 0, 1, 1, 1)
      expect(physics.checkInvariants()).toEqual([])

      const foreign = addMovable(physics, 5, 0.5, 5, 1, 1, 1)
      block.supports.add(foreign)
      expect(physics.checkInvariants().length).toBeGreaterThan(0)

      block.supports.clear()
      foreign.pressedBy.add(block)
      expect(physics.checkInvariants().length).toBeGreaterThan(0)

      // Clear the leftover half-relation, then rebuild the true relations with
      // a same-place setPose.
      foreign.pressedBy.clear()
      physics.setPose(block, block.position, block.halfExtents, block.yaw)
      expect(physics.checkInvariants()).toEqual([])
    })
  })

  describe('hold and release', () => {
    it('holds a selected block without gravity and releases it into rest or fall', () => {
      const { physics } = createWorld()
      addBlock(physics, 0, -0.5, 0, 10, 1, 10)
      const base = addMovable(physics, 0, 0.5, 0, 2, 1, 2)
      const top = addMovable(physics, 0, 1.5, 0, 1, 1, 1)

      physics.hold(top)
      expect(top.state).toBe('held')
      expect(top.supports.size).toBe(0)
      // The block below is freed from being pressed and becomes operable.
      expect(base.pressedBy.size).toBe(0)
      expect(physics.isFree(base)).toBe(true)

      physics.step(DT)
      expect(top.state).toBe('held') // no gravity while held
      expect(top.position.y).toBeCloseTo(1.5)

      // Releasing over support rests it again.
      physics.release(top)
      expect(top.state).toBe('resting')
      expect(top.supports.has(base)).toBe(true)
      expect(base.pressedBy.has(top)).toBe(true)

      // Lift it again, move it into mid-air, and release: it falls.
      physics.hold(top)
      physics.setPose(top, vec(3, 6, 0), top.halfExtents, 0)
      expect(top.state).toBe('held') // a pose change must not drop a held block
      physics.release(top)
      expect(top.state).toBe('falling')

      for (let i = 0; i < 240 && top.state !== 'resting'; i++) {
        physics.step(DT)
      }
      expect(top.position.y).toBeCloseTo(0.5)
      expect(physics.checkInvariants()).toEqual([])
    })

    it('a held block released above the character lands on the head', () => {
      const { physics, move } = createWorld()
      addBlock(physics, 0, -0.5, 0, 10, 1, 10)
      // Starts resting on the ground, so hold() accepts it.
      const block = addMovable(physics, 4, 0.5, 0, 1, 1, 1)

      move(vec(0, 1.15, 0), vec(0, 0, 0))
      physics.hold(block)
      // Hover one block above the standing character's head (2.25).
      physics.setPose(block, vec(0, 4, 0), block.halfExtents, 0)
      physics.release(block)

      expect(block.state).toBe('falling')
      for (let i = 0; i < 240 && block.state !== 'resting'; i++) {
        physics.step(DT)
      }
      // Resting on the character's head: bottom at 2.25.
      expect(block.state).toBe('resting')
      expect(block.position.y).toBeCloseTo(2.75)
      expect(physics.checkInvariants()).toEqual([])
    })

    it('a falling block lands on a held block and follows when it moves away', () => {
      const { physics } = createWorld()
      addBlock(physics, 0, -0.5, 0, 10, 1, 10)
      // A pedestal below the held block: without the held top as a landing
      // spot, the dropped block would fall through and end up inside it.
      addBlock(physics, 0, 0.5, 0, 2, 1, 2)
      const holder = addMovable(physics, 4, 0.5, 4, 2, 1, 2)
      physics.hold(holder)
      // Hover flush half a meter above the pedestal, top face at y = 2.5.
      physics.setPose(holder, vec(0, 2, 0), vec(1, 0.5, 1), 0)

      const dropped = addMovable(physics, 0, 5, 0, 1, 1, 1)
      expect(dropped.state).toBe('falling')
      for (let i = 0; i < 240 && dropped.state !== 'resting'; i++) {
        physics.step(DT)
      }
      // Landed on the held block's top instead of falling through it.
      expect(dropped.state).toBe('resting')
      expect(dropped.position.y).toBeCloseTo(3)
      expect(dropped.supports.has(holder)).toBe(true)
      expect(holder.pressedBy.has(dropped)).toBe(true)
      expect(physics.checkInvariants()).toEqual([])

      // Slide the held block away: the rider loses its support and falls
      // onto the pedestal.
      physics.setPose(holder, vec(8, 2, 0), vec(1, 0.5, 1), 0)
      expect(dropped.state).toBe('falling')
      for (let i = 0; i < 240 && dropped.state !== 'resting'; i++) {
        physics.step(DT)
      }
      expect(dropped.state).toBe('resting')
      expect(dropped.position.y).toBeCloseTo(1.5)
      expect(physics.checkInvariants()).toEqual([])
    })

    it('refuses to hold blocks that are not free', () => {
      const { physics } = createWorld()
      addBlock(physics, 0, -0.5, 0, 10, 1, 10)
      const base = addMovable(physics, 0, 0.5, 0, 2, 1, 2)
      const top = addMovable(physics, 0, 1.5, 0, 1, 1, 1)
      const fixedBlock = addBlock(physics, 4, 0.5, 0, 1, 1, 1)

      // Pressed, fixed, and already held blocks are not free.
      expect(physics.hold(base)).toBe(false)
      expect(physics.hold(fixedBlock)).toBe(false)
      expect(base.state).toBe('resting')
      expect(fixedBlock.state).toBe('resting')

      expect(physics.hold(top)).toBe(true)
      expect(top.state).toBe('held')
      expect(physics.hold(top)).toBe(false)
      expect(physics.checkInvariants()).toEqual([])
    })
  })

  describe('head impacts', () => {
    it('reports a block landing on the character with its landing speed', () => {
      const { physics, move } = createWorld()
      addBlock(physics, 0, -0.5, 0, 10, 1, 10)
      move(vec(0, 1.15, 0), vec(0, 0, 0))
      // Unsupported at creation, so it starts falling right above the head
      // (bottom at 3.5, head at 2.25): a 1.25 m drop reaches ~7 m/s.
      const block = addMovable(physics, 0, 4, 0, 1, 1, 1)
      expect(block.state).toBe('falling')

      const impacts: HeadImpact[] = []
      for (let i = 0; i < 240 && block.state !== 'resting'; i++) {
        impacts.push(...physics.step(DT).headImpacts)
      }

      expect(impacts).toHaveLength(1)
      expect(impacts[0].block).toBe(block)
      expect(impacts[0].impactSpeed).toBeGreaterThan(3)
      // Landed and stayed on the head: bottom at 2.25.
      expect(block.position.y).toBeCloseTo(2.75)
      expect(physics.checkInvariants()).toEqual([])
    })

    it('reports nothing for blocks landing on the ground', () => {
      const { physics } = createWorld()
      addBlock(physics, 0, -0.5, 0, 10, 1, 10)
      const block = addMovable(physics, 3, 4, 0, 1, 1, 1)
      expect(block.state).toBe('falling')

      let impactCount = 0
      for (let i = 0; i < 240 && block.state !== 'resting'; i++) {
        impactCount += physics.step(DT).headImpacts.length
      }

      expect(impactCount).toBe(0)
      expect(block.position.y).toBeCloseTo(0.5)
    })

    it('gives an empty list for a step with no falls', () => {
      const { physics } = createWorld()
      addBlock(physics, 0, -0.5, 0, 10, 1, 10)

      expect(physics.step(DT).headImpacts).toEqual([])
      expect(physics.step(DT).headImpacts).toEqual([])
    })

    it('keeps its returned events intact when another world steps afterwards', () => {
      const { physics, move } = createWorld()
      addBlock(physics, 0, -0.5, 0, 10, 1, 10)
      move(vec(0, 1.15, 0), vec(0, 0, 0))
      const block = addMovable(physics, 0, 4, 0, 1, 1, 1)
      let landed: StepResult | null = null
      for (let i = 0; i < 240 && landed === null; i++) {
        const result = physics.step(DT)
        if (result.headImpacts.length > 0) {
          landed = result
        }
      }

      // A second world stepping must not clear the first world's result: the
      // events used to live in one module-level buffer shared by every world.
      expect(new PhysicsWorld().step(DT).headImpacts).toEqual([])
      expect(landed!.headImpacts).toHaveLength(1)
      expect(landed!.headImpacts[0].block).toBe(block)
    })
  })

  describe('landings', () => {
    it('reports ground landings with their landing speed, outside headImpacts', () => {
      const { physics } = createWorld()
      addBlock(physics, 0, -0.5, 0, 10, 1, 10)
      const block = addMovable(physics, 3, 4, 0, 1, 1, 1)
      expect(block.state).toBe('falling')

      const landings: BlockLanding[] = []
      let headCount = 0
      for (let i = 0; i < 240 && block.state !== 'resting'; i++) {
        const result = physics.step(DT)
        landings.push(...result.landings)
        headCount += result.headImpacts.length
      }

      expect(landings).toHaveLength(1)
      expect(landings[0].block).toBe(block)
      // A 3 m drop from rest reaches ~11 m/s.
      expect(landings[0].impactSpeed).toBeGreaterThan(3)
      expect(headCount).toBe(0)
      expect(block.position.y).toBeCloseTo(0.5)
      expect(physics.checkInvariants()).toEqual([])
    })

    it('reports a head landing in both arrays with the same speed', () => {
      const { physics, move } = createWorld()
      addBlock(physics, 0, -0.5, 0, 10, 1, 10)
      move(vec(0, 1.15, 0), vec(0, 0, 0))
      const block = addMovable(physics, 0, 4, 0, 1, 1, 1)
      expect(block.state).toBe('falling')

      const landings: BlockLanding[] = []
      const headImpacts: HeadImpact[] = []
      for (let i = 0; i < 240 && block.state !== 'resting'; i++) {
        const result = physics.step(DT)
        landings.push(...result.landings)
        headImpacts.push(...result.headImpacts)
      }

      expect(landings).toHaveLength(1)
      expect(headImpacts).toHaveLength(1)
      expect(headImpacts[0]).toBe(landings[0]) // the same event object
      expect(headImpacts[0].impactSpeed).toBe(landings[0].impactSpeed)
    })

    it('gives empty lists for a step with no falls', () => {
      const { physics } = createWorld()
      addBlock(physics, 0, -0.5, 0, 10, 1, 10)

      expect(physics.step(DT).landings).toEqual([])
      expect(physics.step(DT).landings).toEqual([])
    })

    it('keeps its landings intact when another world steps afterwards', () => {
      const { physics } = createWorld()
      addBlock(physics, 0, -0.5, 0, 10, 1, 10)
      const block = addMovable(physics, 3, 4, 0, 1, 1, 1)
      let landed: StepResult | null = null
      for (let i = 0; i < 240 && landed === null; i++) {
        const result = physics.step(DT)
        if (result.landings.length > 0) {
          landed = result
        }
      }

      expect(new PhysicsWorld().step(DT).landings).toEqual([])
      expect(landed!.landings).toHaveLength(1)
      expect(landed!.landings[0].block).toBe(block)
    })
  })

  describe('removeBlock', () => {
    it('makes the blocks resting on the removed one fall', () => {
      const { physics } = createWorld()
      addBlock(physics, 0, -0.5, 0, 10, 1, 10)
      const base = addMovable(physics, 0, 0.5, 0, 2, 1, 2)
      const top = addMovable(physics, 0, 1.5, 0, 1, 1, 1)
      expect(top.supports.has(base)).toBe(true)

      physics.removeBlock(base)

      expect(top.state).toBe('falling')
      expect(top.supports.has(base)).toBe(false)
      for (let i = 0; i < 240 && top.state !== 'resting'; i++) {
        physics.step(DT)
      }
      expect(top.state).toBe('resting')
      expect(top.position.y).toBeCloseTo(0.5)
      expect(physics.checkInvariants()).toEqual([])
    })

    it('ends a hold on the removed block', () => {
      const { physics } = createWorld()
      addBlock(physics, 0, -0.5, 0, 10, 1, 10)
      const base = addMovable(physics, 0, 0.5, 0, 2, 1, 2)
      physics.hold(base)

      physics.removeBlock(base)

      // A selector drops its selection once the block stops being held, so it
      // never keeps a hold on a block that is no longer in the world.
      expect(base.state).toBe('resting')
      expect(physics.checkInvariants()).toEqual([])
    })
  })

  describe('blocks outside the world', () => {
    it('throws on posing, checking, holding, or releasing a block that was removed', () => {
      const { physics } = createWorld()
      addBlock(physics, 0, -0.5, 0, 10, 1, 10)
      const block = addMovable(physics, 0, 0.5, 0, 1, 1, 1)
      physics.removeBlock(block)

      expect(() => physics.canPose(block, vec(0, 0.5, 0), vec(0.5, 0.5, 0.5), 0)).toThrow()
      expect(() => physics.setPose(block, vec(0, 0.5, 0), vec(0.5, 0.5, 0.5), 0)).toThrow()
      expect(() => physics.hold(block)).toThrow()
      expect(() => physics.release(block)).toThrow()
      // The refused calls did not register the block in the index again: a
      // ray down through its old place reaches the ground, 5 m below.
      expect(physics.raycast(vec(0, 5, 0), vec(0, -1, 0), 20)?.distance).toBe(5)
      expect(physics.blockCount).toBe(1)
    })

    it('throws on a block that belongs to another world', () => {
      const { physics } = createWorld()
      addBlock(physics, 0, -0.5, 0, 10, 1, 10)
      const foreign = new PhysicsWorld().addBlock({ center: vec(0, 0.5, 0), size: vec(1, 1, 1) })

      expect(() => physics.hold(foreign)).toThrow()
      expect(() => physics.release(foreign)).toThrow()
      expect(() => physics.canPose(foreign, foreign.position, foreign.halfExtents, 0)).toThrow()
      expect(() => physics.setPose(foreign, foreign.position, foreign.halfExtents, 0)).toThrow()
    })

    it('refuses to release a held block after clear(), instead of registering it in the empty world', () => {
      const { physics } = createWorld()
      addBlock(physics, 0, -0.5, 0, 10, 1, 10)
      const block = addMovable(physics, 0, 0.5, 0, 1, 1, 1)
      physics.hold(block)

      physics.clear()
      // The stale-selection path: a selector that outlived the level.
      expect(() => physics.release(block)).toThrow()

      expect(physics.blockCount).toBe(0)
      expect(physics.raycast(vec(0, 5, 0), vec(0, -1, 0), 20)).toBeNull()
    })
  })

  describe('safety floor and clear', () => {
    it('clamps an escaping falling block at the safety floor without stalling other blocks', () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
      try {
        const { physics } = createWorld()
        // Ground only under x = 10; the escaping block at x = 0 has no ground below.
        addBlock(physics, 10, -0.5, 0, 4, 1, 4)
        const escaped = addMovable(physics, 0, -990, 0, 1, 1, 1)
        const grounded = addMovable(physics, 10, 5, 0, 1, 1, 1)

        // Enough steps for the escaped block to pass -1000 and for the other to land.
        for (let i = 0; i < 180; i++) {
          physics.step(DT)
        }

        expect(escaped.state).toBe('falling')
        expect(escaped.position.y).toBe(-1000)
        expect(escaped.fallSpeed).toBe(0)
        expect(grounded.state).toBe('resting')
        expect(grounded.position.y).toBeCloseTo(0.5)
        expect(warn).toHaveBeenCalledTimes(1)
        expect(physics.checkInvariants()).toEqual([])
      } finally {
        warn.mockRestore()
      }
    })

    it('clear() empties blocks and simulation state so a fresh level can be loaded', () => {
      const { physics, move } = createWorld()
      addBlock(physics, 0, -0.5, 0, 10, 1, 10)
      const crate = addMovable(physics, 0, 0.5, 0, 1, 1, 1)
      physics.hold(crate)
      move(vec(3, REST_HEIGHT, 0), vec(0, 0, 0))
      expect(physics.blockCount).toBe(2)

      physics.clear()

      expect(physics.blockCount).toBe(0)
      expect(crate.supports.size).toBe(0)
      expect(crate.cells).toEqual([])
      // Nothing that leaves the world stays held, same as removeBlock().
      expect(crate.state).toBe('resting')
      expect(physics.raycast(vec(0, 5, 0), vec(0, -1, 0), 20)).toBeNull()

      const freshGround = addBlock(physics, 0, -0.5, 0, 6, 1, 6)
      expect(physics.blockCount).toBe(1)
      expect(physics.raycast(vec(0, 5, 0), vec(0, -1, 0), 20)?.block).toBe(freshGround)
      expect(physics.checkInvariants()).toEqual([])
    })
  })

  describe('differential', () => {
    it('keeps index and support relations consistent through 1000 random stretches and drops', () => {
      const random = mulberry32(2026)
      const physics = new PhysicsWorld()
      const all: Block[] = [
        physics.addBlock({ center: vec(0, -0.5, 0), size: vec(40, 1, 40), fixed: true }),
      ]
      // Twelve columns on a 6 m grid, five blocks tall. Each level drifts
      // sideways a little, so some stacks cantilever and shrinking can
      // actually break a support.
      for (let column = 0; column < 12; column++) {
        const x = ((column % 4) - 1.5) * 6
        const z = (Math.floor(column / 4) - 1) * 6
        const yaw = random() * Math.PI
        const halfX = 0.5 + random() * 0.75
        const halfZ = 0.5 + random() * 0.75
        const driftX = (random() - 0.5) * 0.5
        const driftZ = (random() - 0.5) * 0.5
        for (let level = 0; level < 5; level++) {
          all.push(
            physics.addBlock({
              center: vec(x + driftX * level, level + 0.5, z + driftZ * level),
              size: vec(halfX * 2, 1, halfZ * 2),
              yaw,
            }),
          )
        }
      }
      expect(physics.checkInvariants()).toEqual([])

      const settle = (): void => {
        for (let k = 0; k < 600; k++) {
          let busy = false
          for (const block of all) {
            if (block.state !== 'resting') {
              busy = true
              break
            }
          }
          if (!busy) {
            return
          }
          physics.step(DT)
        }
      }
      const sameSet = (a: Set<Block>, b: Set<Block>): boolean =>
        a.size === b.size && [...a].every((block) => b.has(block))
      const wrapAngle = (angle: number): number =>
        THREE.MathUtils.euclideanModulo(angle + Math.PI, Math.PI * 2) - Math.PI

      for (let op = 0; op < 1000; op++) {
        const free = all.filter((block) => physics.isFree(block))
        expect(free.length, `op ${op}`).toBeGreaterThan(0)
        const block = free[Math.floor(random() * free.length)]
        const axes = ['x', 'y', 'z'] as const
        if (random() < 0.15) {
          // Drop: teleport the block into the air over a random spot.
          const position = vec((random() - 0.5) * 30, 5 + random() * 4, (random() - 0.5) * 30)
          if (physics.canPose(block, position, block.halfExtents, block.yaw)) {
            physics.setPose(block, position, block.halfExtents, block.yaw)
          }
        } else if (random() < 0.4) {
          // Rotate around the center by up to ±90°.
          const yaw = wrapAngle(block.yaw + (random() - 0.5) * Math.PI)
          if (physics.canPose(block, block.position, block.halfExtents, yaw)) {
            physics.setPose(block, block.position, block.halfExtents, yaw)
          }
        } else if (random() < 0.25) {
          // Drag-like move: an incremental relocation in validated sub-steps,
          // the way Manipulation's drag advances a block toward the pointer.
          const destination = vec(
            block.position.x + (random() - 0.5) * 6,
            block.position.y,
            block.position.z + (random() - 0.5) * 6,
          )
          const step = vec(0, 0, 0)
          for (let m = 0; m < 12; m++) {
            if (block.state !== 'resting') {
              // A sub-step left the block unsupported, so the fall owns its
              // pose until it lands. Manipulation never sees this: its block
              // is held and cannot fall mid-move.
              break
            }
            step.copy(destination).sub(block.position)
            if (step.length() < 1e-9) {
              break
            }
            if (step.length() > 0.4) {
              step.setLength(0.4)
            }
            const candidate = step.clone().add(block.position)
            if (physics.canPose(block, candidate, block.halfExtents, block.yaw)) {
              physics.setPose(block, candidate, block.halfExtents, block.yaw)
            } else {
              break
            }
          }
        } else {
          const axis = axes[Math.floor(random() * 3)]
          const delta = (random() - 0.5) * 1
          const halfExtents = block.halfExtents.clone()
          const position = block.position.clone()
          const allowance = delta > 0 ? 6 - halfExtents[axis] : halfExtents[axis] - 0.25
          const applied = THREE.MathUtils.clamp(delta, -allowance, allowance)
          if (Math.abs(applied) > 1e-9) {
            halfExtents[axis] += applied
            if (axis === 'y') {
              position.y += applied / 2
            }
            if (physics.canPose(block, position, halfExtents, block.yaw)) {
              physics.setPose(block, position, halfExtents, block.yaw)
            }
          }
        }

        settle()

        expect(physics.checkInvariants(), `op ${op}`).toEqual([])
        for (const candidate of all) {
          if (candidate.state !== 'resting') {
            continue
          }
          // Support relations match a from-scratch linear scan, independent
          // of the index (checkInvariants uses the index path).
          const expected = new Set<Block>()
          for (const surface of all) {
            if (
              surface !== candidate &&
              surface.state === 'resting' &&
              Math.abs(surface.aabb.max.y - candidate.aabb.min.y) <= 0.001 &&
              footprintsOverlap(surface, candidate)
            ) {
              expected.add(surface)
            }
          }
          expect(sameSet(candidate.supports, expected), `op ${op} block ${candidate.id}`).toBe(true)
        }

        // Every 10th op, cross-check index recall against a brute-force scan.
        if (op % 10 === 0) {
          for (const candidate of all) {
            const found = new Set<Block>()
            physics.query(candidate.aabb, (hit) => found.add(hit))
            expect(found.has(candidate), `op ${op} block ${candidate.id}`).toBe(true)
          }
        }
      }
    })
  })
})
