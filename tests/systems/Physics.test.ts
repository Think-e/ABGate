import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import { PhysicsWorld, type CharacterMoveResult } from '../../src/systems/Physics'

// The engine's fixed step, and the player's collision box and gravity.
const DT = 1 / 60
const GRAVITY = 20
const HALF_EXTENTS = new THREE.Vector3(0.5, 1.1, 0.5)
// Gap moveCharacter keeps between the character and a surface.
const SKIN = 0.05
// Rest height of the character standing on a surface whose top is at y = 0.
const REST_HEIGHT = HALF_EXTENTS.y + SKIN

function vec(x: number, y: number, z: number): THREE.Vector3 {
  return new THREE.Vector3(x, y, z)
}

/** A fresh world plus a mover bound to the player's box and the fixed step. */
function createWorld() {
  const physics = new PhysicsWorld()
  const move = (position: THREE.Vector3, velocity: THREE.Vector3) =>
    physics.moveCharacter(position, velocity, DT, HALF_EXTENTS)
  return { physics, move }
}

describe('PhysicsWorld', () => {
  describe('raycast', () => {
    it('returns the distance to the closest box', () => {
      const { physics } = createWorld()
      physics.addStaticBox(vec(0, 0, -5), vec(2, 2, 2))
      physics.addStaticBox(vec(0, 0, -10), vec(2, 2, 2))

      const hit = physics.raycast(vec(0, 0, 0), vec(0, 0, -1), 20)

      expect(hit).toEqual({ distance: 4 })
    })

    it('returns null on a miss or a hit beyond maxDistance', () => {
      const { physics } = createWorld()
      physics.addStaticBox(vec(0, 0, -5), vec(2, 2, 2))

      expect(physics.raycast(vec(0, 0, 0), vec(0, 0, -1), 3)).toBeNull()
      expect(physics.raycast(vec(0, 0, 0), vec(0, 0, 1), 20)).toBeNull()
      expect(physics.raycast(vec(5, 0, 0), vec(0, 0, -1), 20)).toBeNull()
    })

    it('normalizes the direction and reports 0 when the origin is inside a box', () => {
      const { physics } = createWorld()
      physics.addStaticBox(vec(0, 0, -5), vec(2, 2, 2))

      expect(physics.raycast(vec(0, 0, 0), vec(0, 0, -10), 20)).toEqual({ distance: 4 })
      expect(physics.raycast(vec(0, 0, -5), vec(0, 0, -1), 20)).toEqual({ distance: 0 })
    })

    it('is unaffected by later changes to the vectors passed to addStaticBox', () => {
      const { physics } = createWorld()
      const center = vec(0, 0, -5)
      const size = vec(2, 2, 2)
      physics.addStaticBox(center, size)
      center.set(100, 100, 100)
      size.set(0, 0, 0)

      expect(physics.raycast(vec(0, 0, 0), vec(0, 0, -1), 20)).toEqual({ distance: 4 })
    })
  })

  describe('moveCharacter', () => {
    it('settles a falling character onto the ground and keeps it there', () => {
      const { physics, move } = createWorld()
      // A 50 m ground slab whose top face is at y = 0.
      physics.addStaticBox(vec(0, -5, 0), vec(50, 10, 50))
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
      physics.addStaticBox(vec(0, -0.5, 0), vec(2, 1, 2))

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
      physics.addStaticBox(vec(2.5, 0, 0), vec(1, 2, 4))
      const position = vec(0, 0, 0)
      const velocity = vec(10, 0, 4)

      for (let step = 0; step < 10; step++) {
        move(position, velocity)
      }

      expect(position.x).toBeCloseTo(2 - HALF_EXTENTS.x - SKIN)
      expect(velocity.x).toBe(0)
      expect(position.z).toBeCloseTo(4 * 10 * DT)
      expect(velocity.z).toBe(4)
    })

    it('flags a ceiling hit and cancels the upward velocity', () => {
      const { physics, move } = createWorld()
      // A slab from y = 3 to 4 above the character.
      physics.addStaticBox(vec(0, 3.5, 0), vec(4, 1, 4))
      const position = vec(0, 0, 0)
      const velocity = vec(0, 5, 0)

      let result: CharacterMoveResult = move(position, velocity)
      for (let step = 0; step < 30 && !result.hitCeiling; step++) {
        result = move(position, velocity)
      }

      expect(result.hitCeiling).toBe(true)
      expect(position.y).toBeCloseTo(3 - HALF_EXTENTS.y - SKIN)
      expect(velocity.y).toBe(0)
    })

    it('leaves a character at rest untouched', () => {
      const { physics, move } = createWorld()
      physics.addStaticBox(vec(0, -5, 0), vec(50, 10, 50))
      const position = vec(0, 5, 0)

      expect(move(position, vec(0, 0, 0))).toEqual({ grounded: false, hitCeiling: false })
      expect(position).toEqual(vec(0, 5, 0))
    })

    it('stops a 30 m/s character against a 0.5 m wall', () => {
      // The documented safe limit: one step moves the character 0.5 m, so it
      // cannot skip a collider that thick in a single step.
      const { physics, move } = createWorld()
      physics.addStaticBox(vec(2.25, 0, 0), vec(0.5, 2, 4))
      const position = vec(1.49, 0, 0)
      const velocity = vec(30, 0, 0)

      move(position, velocity)

      expect(position.x).toBeCloseTo(2 - HALF_EXTENTS.x - SKIN)
      expect(velocity.x).toBe(0)
    })
  })
})
