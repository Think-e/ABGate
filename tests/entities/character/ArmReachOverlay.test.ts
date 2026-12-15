import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import { characterConfig } from '../../../src/config/character'
import {
  advanceArmReachWeight,
  aimReachDirection,
} from '../../../src/entities/character/ArmReachOverlay'

describe('ArmReachOverlay', () => {
  describe('advanceArmReachWeight', () => {
    const timing = characterConfig.armReach

    it('rises linearly to 1 over riseSeconds and clamps there', () => {
      expect(advanceArmReachWeight(0, true, 0.1, timing)).toBeCloseTo(0.5, 5)
      expect(advanceArmReachWeight(0, true, timing.riseSeconds, timing)).toBeCloseTo(1, 5)
      expect(advanceArmReachWeight(1, true, 0.5, timing)).toBe(1)
    })

    it('falls linearly to 0 over fallSeconds and clamps there', () => {
      expect(advanceArmReachWeight(1, false, 0.15, timing)).toBeCloseTo(0.5, 5)
      expect(advanceArmReachWeight(1, false, timing.fallSeconds, timing)).toBeCloseTo(0, 5)
      expect(advanceArmReachWeight(0.02, false, 1, timing)).toBe(0)
      expect(advanceArmReachWeight(0, false, 1, timing)).toBe(0)
    })
  })

  describe('aimReachDirection', () => {
    // Mirrors the config values the body resolves: right side allowed to 90°,
    // left only 45° (a right arm crossing further over the chest reads wrong).
    const LIMITS = {
      leftRadians: -THREE.MathUtils.degToRad(characterConfig.armReach.leftAzimuthLimitDegrees),
      rightRadians: THREE.MathUtils.degToRad(characterConfig.armReach.rightAzimuthLimitDegrees),
    }

    it('keeps a front block unchanged at yaw 0 (facing -Z), elevation included', () => {
      const out = new THREE.Vector3()
      aimReachDirection(out, new THREE.Vector3(0, 0, -5), 0, LIMITS)
      expect(out.x).toBeCloseTo(0, 4)
      expect(out.z).toBeCloseTo(-1, 4)

      aimReachDirection(out, new THREE.Vector3(0, 3, -4), 0, LIMITS)
      expect(out.y).toBeCloseTo(0.6, 4)
      expect(out.z).toBeCloseTo(-0.8, 4)
    })

    it('clamps behind blocks to the allowed side: right side for behind-right, left-front diagonal for behind-left', () => {
      const out = new THREE.Vector3()

      // Dead behind: reaches to the right.
      aimReachDirection(out, new THREE.Vector3(0, 0, 5), 0, LIMITS)
      expect(out.x).toBeCloseTo(1, 4)
      expect(out.z).toBeCloseTo(0, 4)

      // Behind and left: at most 45° to the left of forward.
      aimReachDirection(out, new THREE.Vector3(-3, 0, 4), 0, LIMITS)
      expect(out.x).toBeCloseTo(-Math.SQRT1_2, 4)
      expect(out.z).toBeCloseTo(-Math.SQRT1_2, 4)
    })

    it('caps a hard-left block at the 45° left-front diagonal, keeps right-side and front diagonals', () => {
      const out = new THREE.Vector3()

      // Pure left: beyond the chest limit, clamps to the same diagonal.
      aimReachDirection(out, new THREE.Vector3(-5, 0, 0), 0, LIMITS)
      expect(out.x).toBeCloseTo(-Math.SQRT1_2, 4)
      expect(out.z).toBeCloseTo(-Math.SQRT1_2, 4)

      // The exact 45° diagonal passes through.
      aimReachDirection(out, new THREE.Vector3(-4, 0, -4), 0, LIMITS)
      expect(out.x).toBeCloseTo(-Math.SQRT1_2, 4)
      expect(out.z).toBeCloseTo(-Math.SQRT1_2, 4)

      // The right side and a front-half diagonal stay untouched.
      aimReachDirection(out, new THREE.Vector3(5, 0, 0), 0, LIMITS)
      expect(out.x).toBeCloseTo(1, 4)
      expect(out.z).toBeCloseTo(0, 4)

      aimReachDirection(out, new THREE.Vector3(3, 0, -4), 0, LIMITS)
      expect(out.x).toBeCloseTo(0.6, 4)
      expect(out.z).toBeCloseTo(-0.8, 4)
    })

    it('rotates with facingYaw (yaw pi faces +Z) and passes vertical aims through', () => {
      const out = new THREE.Vector3()

      aimReachDirection(out, new THREE.Vector3(0, 0, 5), Math.PI, LIMITS)
      expect(out.z).toBeCloseTo(1, 4)

      aimReachDirection(out, new THREE.Vector3(0, -2, 0), 0, LIMITS)
      expect(out.y).toBeCloseTo(-1, 4)
    })
  })
})
