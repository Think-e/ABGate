import * as THREE from 'three'
import { describe, expect, it } from 'vitest'

import { resolveLevelTuning } from '../../src/config/level'
import type { DamageSource } from '../../src/core/EventBus'
import { PhysicsWorld } from '../../src/systems/PhysicsWorld'
import type { LevelSearchlightSpec } from '../../src/world/LevelData'
import { Searchlights } from '../../src/world/Searchlights'

const FIXED_DT = 1 / 60

// Lamp at the origin looking straight down -Z: a flat fan across the xz plane.
const FLAT_BEAM: LevelSearchlightSpec = {
  position: [0, 0, 0],
  halfAngle: 0.5,
  range: 10,
  pitch: 0,
  initialYaw: 0,
  angularSpeed: 0,
}

/** Recorded damage calls, standing in for PlayerVitals. */
function recordingSink() {
  const calls: Array<{ amount: number; source: DamageSource }> = []
  return {
    calls,
    damage(amount: number, source: DamageSource): void {
      calls.push({ amount, source })
    },
  }
}

/** A searchlight over an empty physics world, with its damage recorder. */
function buildSystem(specs: readonly LevelSearchlightSpec[] = [FLAT_BEAM]) {
  const physics = new PhysicsWorld()
  const sink = recordingSink()
  const searchlights = new Searchlights(physics, sink)
  searchlights.load(specs)
  return { physics, sink, searchlights }
}

describe('Searchlights', () => {
  it('lights points inside the cone and rejects points out of range or angle', () => {
    const { searchlights } = buildSystem()
    const light = searchlights.lights[0]

    expect(searchlights.isSampleLit(light, new THREE.Vector3(0, 0, -5))).toBe(true)
    // Off-axis but inside the half-angle (atan(2/5) ≈ 0.38 < 0.5).
    expect(searchlights.isSampleLit(light, new THREE.Vector3(0, 2, -5))).toBe(true)
    // Past the range.
    expect(searchlights.isSampleLit(light, new THREE.Vector3(0, 0, -11))).toBe(false)
    // Steeper than the half-angle (atan(6/5) ≈ 0.88 > 0.5).
    expect(searchlights.isSampleLit(light, new THREE.Vector3(0, 6, -5))).toBe(false)
  })

  it('sweeps yaw by angular speed per step and keeps the previous facing for blending', () => {
    const { searchlights } = buildSystem([{ ...FLAT_BEAM, angularSpeed: 1 }])
    const light = searchlights.lights[0]

    searchlights.fixedUpdate(FIXED_DT, new THREE.Vector3(0, 0, -5))
    expect(light.previousYaw).toBe(0)
    expect(light.yaw).toBeCloseTo(FIXED_DT)

    searchlights.fixedUpdate(FIXED_DT, new THREE.Vector3(0, 0, -5))
    expect(light.previousYaw).toBeCloseTo(FIXED_DT)
    expect(light.yaw).toBeCloseTo(FIXED_DT * 2)
  })

  it('a yawed beam keeps lighting along its new facing', () => {
    const { searchlights } = buildSystem()
    const light = searchlights.lights[0]
    // yaw 0 looks down -Z, yaw π/2 looks down -X.
    light.yaw = Math.PI / 2

    expect(searchlights.isSampleLit(light, new THREE.Vector3(-5, 0, 0))).toBe(true)
    expect(searchlights.isSampleLit(light, new THREE.Vector3(0, 0, -5))).toBe(false)
  })

  it('blocks a body behind a static wall and re-lights it once the wall moves aside', () => {
    const { physics, searchlights } = buildSystem()
    const player = new THREE.Vector3(0, 0, -5)
    // A wall covering all three body samples' rays (feet, center, head).
    const wall = physics.addBlock({
      center: new THREE.Vector3(0, 0, -2.5),
      size: new THREE.Vector3(2, 3, 1),
      fixed: true,
    })

    expect(searchlights.isBodyLit(player)).toBe(false)

    // Sliding the wall out of the beam re-lights the body on the same step.
    physics.setPose(wall, new THREE.Vector3(4, 0, -2.5), new THREE.Vector3(1, 1.5, 0.5), 0)
    expect(searchlights.isBodyLit(player)).toBe(true)
  })

  it('re-checks occlusion from a stretched block immediately', () => {
    const { physics, searchlights } = buildSystem()
    const player = new THREE.Vector3(0, 0, -5)
    // A thin plank off to the side, out of the beam.
    const plank = physics.addBlock({
      center: new THREE.Vector3(5, 0, -2.5),
      size: new THREE.Vector3(1, 1, 1),
      fixed: true,
    })
    expect(searchlights.isBodyLit(player)).toBe(true)

    // Stretching it across the beam shades the body at once.
    physics.setPose(plank, new THREE.Vector3(0, 0, -2.5), new THREE.Vector3(2, 1.5, 0.5), 0)
    expect(searchlights.isBodyLit(player)).toBe(false)
  })

  it('ignores invisible air walls when testing occlusion', () => {
    const { physics, searchlights } = buildSystem()
    const player = new THREE.Vector3(0, 0, -5)
    physics.addBlock({
      center: new THREE.Vector3(0, 0, -2.5),
      size: new THREE.Vector3(2, 3, 1),
      fixed: true,
      invisible: true,
    })

    expect(searchlights.isBodyLit(player)).toBe(true)
  })

  it('stays lit when only the head sample is blocked: one lit sample lights the body', () => {
    const { physics, searchlights } = buildSystem([
      // Lamp above and behind (+Z side), pitched down at the body center:
      // yaw π faces +Z, pitch atan2(5, 10) tilts onto the center sample.
      {
        position: [0, 5, -10],
        halfAngle: 0.5,
        range: 20,
        pitch: Math.atan2(5, 10),
        initialYaw: Math.PI,
        angularSpeed: 0,
      },
    ])
    const player = new THREE.Vector3(0, 0, 0)
    // Small cube crossing only the head ray (head ray height ≈ 3.05 at z = -5;
    // the center and feet rays sit below 2.65 there).
    physics.addBlock({
      center: new THREE.Vector3(0, 3.05, -5),
      size: new THREE.Vector3(0.4, 0.4, 0.4),
      fixed: true,
    })

    expect(searchlights.isBodyLit(player)).toBe(true)
  })

  it('drains health through the sink while lit and nothing while shaded', () => {
    const { searchlights, sink } = buildSystem()
    const litPosition = new THREE.Vector3(0, 0, -5)

    searchlights.fixedUpdate(FIXED_DT, litPosition)
    expect(searchlights.isPlayerLit).toBe(true)
    expect(sink.calls).toHaveLength(1)
    expect(sink.calls[0].amount).toBeCloseTo((40 / 1) * FIXED_DT)
    expect(sink.calls[0].source).toBe('searchlight')

    // Shade the body: the step reports unlit and drains nothing.
    searchlights.lights[0].yaw = Math.PI / 2
    searchlights.fixedUpdate(FIXED_DT, litPosition)
    expect(searchlights.isPlayerLit).toBe(false)
    expect(sink.calls).toHaveLength(1)
  })

  it('runs without a damage sink, reporting lit state only', () => {
    const physics = new PhysicsWorld()
    const searchlights = new Searchlights(physics)
    searchlights.load([FLAT_BEAM])

    expect(() => searchlights.fixedUpdate(FIXED_DT, new THREE.Vector3(0, 0, -5))).not.toThrow()
    expect(searchlights.isPlayerLit).toBe(true)
  })

  it('load() replaces the live set and clear() empties it', () => {
    const { searchlights } = buildSystem([FLAT_BEAM, { ...FLAT_BEAM, position: [3, 4, 0] }])
    expect(searchlights.lights).toHaveLength(2)

    searchlights.load([FLAT_BEAM])
    expect(searchlights.lights).toHaveLength(1)
    // A fresh load resets the facing to the spec's initial yaw.
    searchlights.fixedUpdate(FIXED_DT, new THREE.Vector3(0, 0, -5))
    expect(searchlights.lights[0].yaw).toBeCloseTo(0)

    searchlights.clear()
    expect(searchlights.lights).toHaveLength(0)
    expect(searchlights.isPlayerLit).toBe(false)
  })

  it('applyTuning replaces the damage rate for the steps that follow', () => {
    const { searchlights, sink } = buildSystem()
    const litPosition = new THREE.Vector3(0, 0, -5)
    const tuneTo = (damagePerSecond: number): void =>
      searchlights.applyTuning(
        resolveLevelTuning({ tuning: { searchlights: { damagePerSecond } } }),
      )

    tuneTo(8)
    searchlights.fixedUpdate(FIXED_DT, litPosition)
    expect(sink.calls).toHaveLength(1)
    expect(sink.calls[0].amount).toBeCloseTo(8 * FIXED_DT, 12)

    tuneTo(40)
    searchlights.fixedUpdate(FIXED_DT, litPosition)
    expect(sink.calls).toHaveLength(2)
    expect(sink.calls[1].amount).toBeCloseTo(40 * FIXED_DT, 12)
  })
})
