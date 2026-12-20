import * as THREE from 'three'
import { describe, expect, it } from 'vitest'

import { Footsteps } from '../../src/audio/Footsteps'
import { audioConfig } from '../../src/config/audio'
import { characterConfig } from '../../src/config/character'

const DT = 1 / 60
const STEP = audioConfig.footsteps.stepDistance
// Movement per frame at a brisk walk: 0.3 m per 1/60 s = 18 m/s, far above
// the idle threshold, so every walking frame counts.
const WALK_DELTA = 0.3
const IDLE_SPEED = characterConfig.idleSpeedThreshold

/** Feed `frames` frames of straight-line movement of `perFrame` meters. */
function walk(footsteps: Footsteps, frames: number, perFrame: number): number {
  let steps = 0
  const position = new THREE.Vector3()
  for (let i = 0; i < frames; i++) {
    position.z -= perFrame
    steps += footsteps.update(DT, position, true, false)
  }
  return steps
}

describe('Footsteps', () => {
  it('reports one step each time the walked distance fills stepDistance', () => {
    const footsteps = new Footsteps()
    const position = new THREE.Vector3()
    const stepOnce = (): number => {
      position.z -= WALK_DELTA
      return footsteps.update(DT, position, true, false)
    }

    // Hand count: 0.3 m per frame fills the 1.4 m on the 5th frame (1.5 m,
    // 0.1 m carried over); the next step completes on the 10th frame.
    expect(stepOnce()).toBe(0)
    expect(stepOnce()).toBe(0)
    expect(stepOnce()).toBe(0)
    expect(stepOnce()).toBe(0)
    expect(stepOnce()).toBe(1)
    expect(stepOnce()).toBe(0)
    expect(stepOnce()).toBe(0)
    expect(stepOnce()).toBe(0)
    expect(stepOnce()).toBe(0)
    expect(stepOnce()).toBe(1)

    // Sanity: over a long walk each step consumes exactly stepDistance, so
    // the count is the distance divided by the step length, rounded down.
    expect(walk(new Footsteps(), 60, WALK_DELTA)).toBe(Math.floor((60 * WALK_DELTA) / STEP))
  })

  it('counts nothing while airborne, and a landing does not burst', () => {
    const footsteps = new Footsteps()
    const position = new THREE.Vector3()

    // A long fall with horizontal drift: no step, and the drift is not
    // carried toward a later one.
    let steps = 0
    for (let i = 0; i < 30; i++) {
      position.z -= WALK_DELTA
      steps += footsteps.update(DT, position, false, false)
    }
    expect(steps).toBe(0)

    // After touching down, a normal frame is only the first slice of a step.
    position.z -= WALK_DELTA
    expect(footsteps.update(DT, position, true, false)).toBe(0)
  })

  it('counts nothing below the idle-speed threshold', () => {
    const footsteps = new Footsteps()
    const position = new THREE.Vector3()

    // A hair under the threshold, for many frames: standing, never stepping.
    // 400 frames of drift would exceed one full step if it were carried.
    const perFrame = IDLE_SPEED * 0.9 * DT // 90% of the threshold speed
    let steps = 0
    for (let i = 0; i < 400; i++) {
      position.z -= perFrame
      steps += footsteps.update(DT, position, true, false)
    }
    expect(steps).toBe(0)

    // A real step then starts from zero: the drift contributed nothing.
    position.z -= WALK_DELTA
    expect(footsteps.update(DT, position, true, false)).toBe(0)
  })

  it('counts nothing while the simulation is paused', () => {
    const footsteps = new Footsteps()
    const position = new THREE.Vector3()

    let steps = 0
    for (let i = 0; i < 30; i++) {
      position.z -= WALK_DELTA
      steps += footsteps.update(DT, position, true, true)
    }
    expect(steps).toBe(0)
  })

  it('reset() re-anchors, so a teleport is not travel', () => {
    const footsteps = new Footsteps()
    const position = new THREE.Vector3()

    // Walk most of a step, then teleport and reset: the carried distance
    // must not complete the pre-teleport step from post-teleport movement.
    position.z -= WALK_DELTA * 4 // 1.2 m of the 1.4 m
    footsteps.update(DT, position, true, false)
    position.set(100, 0, 100)
    footsteps.reset(position)

    position.z -= WALK_DELTA
    expect(footsteps.update(DT, position, true, false)).toBe(0)
    position.z -= WALK_DELTA * 4
    expect(footsteps.update(DT, position, true, false)).toBe(1)
  })

  it('reports several steps on one long frame', () => {
    const footsteps = new Footsteps()
    const position = new THREE.Vector3()

    // A huge frame (a stall): 3 m at once crosses the step distance twice.
    position.z -= 3
    expect(footsteps.update(DT, position, true, false)).toBe(2)
  })
})
