import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import { distanceToFootprint, raycastBlock } from '../../src/systems/Blocks'
import type { Block } from '../../src/systems/Blocks'
import { PhysicsWorld, type CharacterShape } from '../../src/systems/Physics'
import { World } from '../../src/world/World'
import { mulberry32 } from '../helpers/random'

// The engine's fixed step, and the player's collision cylinder and gravity.
const DT = 1 / 60
const GRAVITY = 20
const SHAPE: CharacterShape = { radius: 0.5, halfHeight: 1.1 }
// Gap moveCharacter keeps between the character and a surface.
const SKIN = 0.05
// Rest height of the character standing on a surface whose top is at y = 0.
const REST_HEIGHT = SHAPE.halfHeight + SKIN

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
          const hit = raycastBlock(origin, direction, maxDistance, block)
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

      expect(move(position, vec(0, 0, 0))).toEqual({ grounded: false, hitCeiling: false })
      expect(position).toEqual(vec(0, 5, 0))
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
        smallestGap = Math.min(smallestGap, distanceToFootprint(wall, position.x, position.z))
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
      new World(new THREE.Scene(), physics)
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
          const horizontalGap = distanceToFootprint(block, position.x, position.z) - SHAPE.radius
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
})
