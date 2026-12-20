import * as THREE from 'three'
import { describe, expect, it } from 'vitest'

import {
  fromLocal,
  lookDirection,
  rotationExpandedHalfExtents,
  toLocal,
  TWO_PI,
  wrapAngle,
  yawForward,
  yawRight,
} from '../../src/core/math'
import { mulberry32 } from '../helpers/random'

const QUARTER = Math.PI / 2
const HALF = Math.PI
const THREE_QUARTERS = (3 * Math.PI) / 2
const UP = new THREE.Vector3(0, 1, 0)

/** Whether `vector` is (x, y, z), component by component. */
function expectVector(vector: THREE.Vector3, x: number, y: number, z: number): void {
  expect(vector.x).toBeCloseTo(x, 12)
  expect(vector.y).toBeCloseTo(y, 12)
  expect(vector.z).toBeCloseTo(z, 12)
}

describe('wrapAngle', () => {
  it('keeps an angle inside [-π, π) across whole turns', () => {
    for (const turns of [-3, -1, 0, 1, 2, 7]) {
      const wrapped = wrapAngle(turns * TWO_PI + 0.5)
      expect(wrapped).toBeCloseTo(0.5, 12)
      expect(wrapped).toBeGreaterThanOrEqual(-HALF)
      expect(wrapped).toBeLessThan(HALF)
    }
    // The range is half-open: both ends of a half turn read as -π.
    expect(wrapAngle(-HALF)).toBe(-HALF)
    expect(wrapAngle(HALF)).toBe(-HALF)
  })

  it('turns a difference of two angles into the shortest signed arc', () => {
    expect(wrapAngle(0.25 * TWO_PI)).toBeCloseTo(QUARTER, 12)
    // Nearly a full turn away is a short way back.
    expect(wrapAngle(0.9 * TWO_PI)).toBeCloseTo(-0.1 * TWO_PI, 12)
    expect(wrapAngle(-0.9 * TWO_PI)).toBeCloseTo(0.1 * TWO_PI, 12)

    // As Player chases its yaw target: the target re-expressed next to the
    // current facing is the nearby twin, 0.283 rad ahead, not 6 rad behind.
    const current = 3
    const target = -3
    expect(current + wrapAngle(target - current)).toBeCloseTo(target + TWO_PI, 12)
    expect(target + wrapAngle(current - target)).toBeCloseTo(current - TWO_PI, 12)
  })
})

describe('yaw frames', () => {
  it('faces -Z at yaw 0 and turns counterclockwise seen from above', () => {
    const forward = new THREE.Vector3()
    yawForward(0, forward)
    expectVector(forward, 0, 0, -1)
    yawForward(QUARTER, forward)
    expectVector(forward, -1, 0, 0) // a quarter turn to the left: -X
    yawForward(HALF, forward)
    expectVector(forward, 0, 0, 1)
    yawForward(THREE_QUARTERS, forward)
    expectVector(forward, 1, 0, 0)
  })

  it('keeps right a quarter turn clockwise from forward, both unit vectors', () => {
    const random = mulberry32(11)
    const forward = new THREE.Vector3()
    const right = new THREE.Vector3()
    for (let sample = 0; sample < 200; sample++) {
      const yaw = random() * TWO_PI
      yawForward(yaw, forward)
      yawRight(yaw, right)

      expect(forward.length()).toBeCloseTo(1, 12)
      expect(right.length()).toBeCloseTo(1, 12)
      // right = forward × up = (-forward.z, 0, forward.x).
      expectVector(right, -forward.z, 0, forward.x)
    }
    yawRight(0, right)
    expectVector(right, 1, 0, 0) // facing -Z, the right hand points at +X
  })
})

describe('lookDirection', () => {
  it('looks along the level facing, and straight down at a pitch of π/2', () => {
    const direction = new THREE.Vector3()
    lookDirection(0, 0, direction)
    expectVector(direction, 0, 0, -1)
    lookDirection(QUARTER, 0, direction)
    expectVector(direction, -1, 0, 0)
    lookDirection(0, QUARTER, direction)
    expectVector(direction, 0, -1, 0) // positive pitch looks down
    lookDirection(0, -QUARTER, direction)
    expectVector(direction, 0, 1, 0)
  })

  it('is the facing scaled by cos(pitch), lowered by sin(pitch), and stays unit', () => {
    const random = mulberry32(23)
    const forward = new THREE.Vector3()
    const direction = new THREE.Vector3()
    for (let sample = 0; sample < 200; sample++) {
      const yaw = random() * TWO_PI
      const pitch = (random() - 0.5) * HALF
      yawForward(yaw, forward)
      lookDirection(yaw, pitch, direction)

      expect(direction.length()).toBeCloseTo(1, 12)
      expectVector(
        direction,
        forward.x * Math.cos(pitch),
        -Math.sin(pitch),
        forward.z * Math.cos(pitch),
      )
    }
  })
})

describe('toLocal and fromLocal', () => {
  it('leave the axes alone at yaw 0 and write only x and z', () => {
    const local = new THREE.Vector3(9, 9, 9)
    toLocal(0, 3, -4, local)
    expectVector(local, 3, 9, -4)

    const world = new THREE.Vector3(9, 9, 9)
    fromLocal(0, 3, -4, world)
    expectVector(world, 3, 9, -4)
  })

  it('put local +X along world (cos yaw, -sin yaw): at π/2 it points down -Z', () => {
    const world = new THREE.Vector3()
    fromLocal(QUARTER, 1, 0, world)
    expectVector(world, 0, 0, -1)
    fromLocal(QUARTER, 0, 1, world)
    expectVector(world, 1, 0, 0) // and local +Z along (sin yaw, cos yaw)
    toLocal(QUARTER, 0, -1, world)
    expectVector(world, 1, 0, 0) // so world -Z is that frame's +X
  })

  it('match a rotation of the same vector about the Y axis, three.js style', () => {
    const random = mulberry32(31)
    const local = new THREE.Vector3(5, 2, -7)
    const converted = new THREE.Vector3()
    for (let sample = 0; sample < 200; sample++) {
      const yaw = random() * TWO_PI
      fromLocal(yaw, local.x, local.z, converted)
      const rotated = local.clone().applyAxisAngle(UP, yaw)
      // Horizontal components only: the conversions never touch y.
      expect(converted.x).toBeCloseTo(rotated.x, 12)
      expect(converted.z).toBeCloseTo(rotated.z, 12)
      expect(converted.y).toBe(0)
    }
  })

  it('are inverses of each other at any yaw', () => {
    const random = mulberry32(37)
    const scratch = new THREE.Vector3()
    for (let sample = 0; sample < 200; sample++) {
      const yaw = random() * TWO_PI
      const x = (random() - 0.5) * 40
      const z = (random() - 0.5) * 40
      toLocal(yaw, x, z, scratch)
      fromLocal(yaw, scratch.x, scratch.z, scratch)
      expect(scratch.x).toBeCloseTo(x, 10)
      expect(scratch.z).toBeCloseTo(z, 10)
    }
  })
})

describe('rotationExpandedHalfExtents', () => {
  const halfExtents = new THREE.Vector3(2, 3, 5)
  const expanded = new THREE.Vector3()

  it('leaves an unrotated box alone and swaps x and z at a quarter turn', () => {
    rotationExpandedHalfExtents(halfExtents, 0, expanded)
    expectVector(expanded, 2, 3, 5)
    rotationExpandedHalfExtents(halfExtents, QUARTER, expanded)
    expectVector(expanded, 5, 3, 2)
    rotationExpandedHalfExtents(halfExtents, HALF, expanded)
    expectVector(expanded, 2, 3, 5)
  })

  it('grows both to half the footprint diagonal at 45°, keeping the height', () => {
    rotationExpandedHalfExtents(halfExtents, QUARTER / 2, expanded)
    expectVector(expanded, 7 / Math.SQRT2, 3, 7 / Math.SQRT2)
  })

  it('encloses every turned corner of the footprint, touching the farthest', () => {
    const random = mulberry32(41)
    const corners = [
      [-1, -1],
      [-1, 1],
      [1, -1],
      [1, 1],
    ]
    const corner = new THREE.Vector3()
    for (let sample = 0; sample < 100; sample++) {
      const yaw = random() * TWO_PI
      rotationExpandedHalfExtents(halfExtents, yaw, expanded)
      let widest = 0
      for (const [sx, sz] of corners) {
        fromLocal(yaw, sx * halfExtents.x, sz * halfExtents.z, corner)
        expect(Math.abs(corner.x)).toBeLessThanOrEqual(expanded.x + 1e-12)
        expect(Math.abs(corner.z)).toBeLessThanOrEqual(expanded.z + 1e-12)
        widest = Math.max(widest, Math.abs(corner.x))
      }
      expect(widest).toBeCloseTo(expanded.x, 10)
    }
  })
})
