import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import { characterConfig } from '../../src/config/character'
import {
  advanceArmReachWeight,
  aimReachDirection,
  characterSpaceSpeeds,
  clipPlaybackRate,
  landingHoldDuration,
  selectAnimationState,
} from '../../src/entities/CharacterAnimator'
import type { CharacterAnimationInput } from '../../src/entities/CharacterAnimator'

const IDLE_THRESHOLD = characterConfig.idleSpeedThreshold

function animInput(overrides: Partial<CharacterAnimationInput> = {}): CharacterAnimationInput {
  return {
    grounded: true,
    speed: 0,
    forwardComponent: 0,
    lateralComponent: 0,
    landingHoldRemaining: 0,
    jumpHoldRemaining: 0,
    ...overrides,
  }
}

describe('CharacterAnimator', () => {
  describe('selectAnimationState', () => {
    it('picks jump while airborne inside the takeoff hold, air once it expires', () => {
      expect(
        selectAnimationState(
          animInput({ grounded: false, speed: 5, forwardComponent: 5, jumpHoldRemaining: 0.4 }),
          IDLE_THRESHOLD,
        ),
      ).toBe('jump')
      expect(
        selectAnimationState(
          animInput({ grounded: false, speed: 5, forwardComponent: 5, jumpHoldRemaining: 0 }),
          IDLE_THRESHOLD,
        ),
      ).toBe('air')
    })

    it('always picks air when airborne, overrunning movement and landing hold', () => {
      expect(
        selectAnimationState(
          animInput({
            grounded: false,
            speed: 5,
            forwardComponent: 5,
            landingHoldRemaining: 0.5,
          }),
          IDLE_THRESHOLD,
        ),
      ).toBe('air')
    })

    it('holds landing when grounded, inside the hold timer, and barely moving', () => {
      expect(
        selectAnimationState(
          animInput({ grounded: true, speed: 0.1, landingHoldRemaining: 0.3 }),
          IDLE_THRESHOLD,
        ),
      ).toBe('landing')
    })

    it('breaks out of landing into locomotion when moving at or above the idle threshold', () => {
      expect(
        selectAnimationState(
          animInput({
            grounded: true,
            speed: 2,
            forwardComponent: 2,
            landingHoldRemaining: 0.3,
          }),
          IDLE_THRESHOLD,
        ),
      ).toBe('forward')
    })

    it('picks idle when grounded, no landing hold remains, and speed is below threshold', () => {
      expect(
        selectAnimationState(
          animInput({ speed: IDLE_THRESHOLD - 0.01, forwardComponent: IDLE_THRESHOLD - 0.01 }),
          IDLE_THRESHOLD,
        ),
      ).toBe('idle')
    })

    it('picks each of the four movement directions cleanly', () => {
      expect(
        selectAnimationState(animInput({ speed: 5, forwardComponent: 5 }), IDLE_THRESHOLD),
      ).toBe('forward')
      expect(
        selectAnimationState(animInput({ speed: 5, forwardComponent: -5 }), IDLE_THRESHOLD),
      ).toBe('backward')
      expect(
        selectAnimationState(animInput({ speed: 5, lateralComponent: 5 }), IDLE_THRESHOLD),
      ).toBe('right')
      expect(
        selectAnimationState(animInput({ speed: 5, lateralComponent: -5 }), IDLE_THRESHOLD),
      ).toBe('left')
    })

    it('picks the dominant component on diagonals, breaking exact ties along forward/backward', () => {
      expect(
        selectAnimationState(
          animInput({ speed: 5, forwardComponent: 4, lateralComponent: 3 }),
          IDLE_THRESHOLD,
        ),
      ).toBe('forward')
      expect(
        selectAnimationState(
          animInput({ speed: 5, forwardComponent: -2, lateralComponent: -4.5 }),
          IDLE_THRESHOLD,
        ),
      ).toBe('left')
      // Exact 45-degree diagonal tie prefers forward/backward over strafing.
      expect(
        selectAnimationState(
          animInput({ speed: 5, forwardComponent: 3.5, lateralComponent: 3.5 }),
          IDLE_THRESHOLD,
        ),
      ).toBe('forward')
      expect(
        selectAnimationState(
          animInput({ speed: 5, forwardComponent: -3.5, lateralComponent: 3.5 }),
          IDLE_THRESHOLD,
        ),
      ).toBe('backward')
    })
  })

  describe('characterSpaceSpeeds', () => {
    it('projects world velocity onto the character frame at yaw 0 (facing -Z)', () => {
      const out = { speed: 0, forwardComponent: 0, lateralComponent: 0 }

      characterSpaceSpeeds(out, new THREE.Vector3(0, 7, -5), 0)
      expect(out.speed).toBeCloseTo(5, 5)
      expect(out.forwardComponent).toBeCloseTo(5, 5)
      expect(out.lateralComponent).toBeCloseTo(0, 5)

      characterSpaceSpeeds(out, new THREE.Vector3(4, -10, 0), 0)
      expect(out.speed).toBeCloseTo(4, 5)
      expect(out.forwardComponent).toBeCloseTo(0, 5)
      expect(out.lateralComponent).toBeCloseTo(4, 5)
    })

    it('rotates with facingYaw (-pi/2 faces +X, pi faces +Z)', () => {
      const out = { speed: 0, forwardComponent: 0, lateralComponent: 0 }

      // Facing +X: world +X is forward, world +Z is right.
      characterSpaceSpeeds(out, new THREE.Vector3(3, 0, 4), -Math.PI / 2)
      expect(out.speed).toBeCloseTo(5, 5)
      expect(out.forwardComponent).toBeCloseTo(3, 5)
      expect(out.lateralComponent).toBeCloseTo(4, 5)

      // Facing +Z: world +Z is forward, world -X is right.
      characterSpaceSpeeds(out, new THREE.Vector3(-2, 0, 5), Math.PI)
      expect(out.forwardComponent).toBeCloseTo(5, 5)
      expect(out.lateralComponent).toBeCloseTo(2, 5)
    })
  })

  describe('landingHoldDuration', () => {
    it('ignores falls below the minimum threshold', () => {
      expect(landingHoldDuration(0, characterConfig)).toBe(0)
      expect(
        landingHoldDuration(characterConfig.landingMinFallDistance - 0.01, characterConfig),
      ).toBe(0)
    })

    it('holds longer for higher drops and caps at landingHoldMaxSeconds', () => {
      const jump = landingHoldDuration(1.1, characterConfig)
      const high = landingHoldDuration(3.5, characterConfig)
      const extreme = landingHoldDuration(50, characterConfig)

      expect(jump).toBeGreaterThan(0)
      expect(high).toBeGreaterThan(jump)
      expect(extreme).toBeCloseTo(characterConfig.landingHoldMaxSeconds, 5)
    })
  })

  describe('clipPlaybackRate', () => {
    it('keeps idle, jump, air, and landing at 1x regardless of speed', () => {
      expect(clipPlaybackRate('idle', 5, characterConfig.referenceSpeeds)).toBe(1)
      expect(clipPlaybackRate('jump', 5, characterConfig.referenceSpeeds)).toBe(1)
      expect(clipPlaybackRate('air', 5, characterConfig.referenceSpeeds)).toBe(1)
      expect(clipPlaybackRate('landing', 5, characterConfig.referenceSpeeds)).toBe(1)
    })

    it('scales locomotion clips proportionally to speed / referenceSpeed', () => {
      expect(clipPlaybackRate('forward', 5, characterConfig.referenceSpeeds)).toBeCloseTo(
        5 / characterConfig.referenceSpeeds.forward,
        5,
      )
      expect(clipPlaybackRate('backward', 2.5, characterConfig.referenceSpeeds)).toBeCloseTo(
        2.5 / characterConfig.referenceSpeeds.backward,
        5,
      )
      expect(clipPlaybackRate('left', 4, characterConfig.referenceSpeeds)).toBeCloseTo(
        4 / characterConfig.referenceSpeeds.left,
        5,
      )
      expect(clipPlaybackRate('right', 4, characterConfig.referenceSpeeds)).toBeCloseTo(
        4 / characterConfig.referenceSpeeds.right,
        5,
      )
    })
  })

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
