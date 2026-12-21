import * as THREE from 'three'

import type { CharacterStateName } from '../../config/character'
import { toLocal } from '../../core/math'

// Reusable, so splitting a velocity allocates nothing per frame.
const scratchLocal = new THREE.Vector3()

/**
 * Per-frame inputs of the animation state selection. The body keeps one
 * reusable instance, so the selection stays allocation-free; every field is
 * read-only inside `selectAnimationState`.
 */
export interface CharacterAnimationInput {
  /** Whether the latest simulation step found ground under the character. */
  grounded: boolean
  /** Horizontal speed in m/s, vertical excluded. */
  speed: number
  /** Velocity along the facing direction, in m/s: positive is forward. */
  forwardComponent: number
  /** Velocity along the right direction, in m/s: positive is right. */
  lateralComponent: number
  /** Seconds left of the landing hold; zero means the landing is over. */
  landingHoldRemaining: number
  /** Seconds left of the takeoff clip; zero means falling plays `air`. */
  jumpHoldRemaining: number
}

/**
 * Resolve the animation state for one render frame. Pure and asset-free, so
 * the rules are unit-testable without any asset files. Priority order:
 *
 * 1. airborne plays the takeoff clip while its hold lasts (`jump`) and the
 *    fall pose afterwards (`air`) — walking off a ledge goes straight to
 *    `air` because the hold only starts on an upward takeoff;
 * 2. grounded inside the landing hold and barely moving stays in `landing`
 *    (a landing that immediately runs on skips the hold);
 * 3. slower than `idleSpeedThreshold` stands in `idle`;
 * 4. otherwise the dominant character-space component picks the locomotion
 *    clip, ties go to the forward axis (diagonal blending is a later option).
 */
export function selectAnimationState(
  input: CharacterAnimationInput,
  idleSpeedThreshold: number,
): CharacterStateName {
  if (!input.grounded) {
    return input.jumpHoldRemaining > 0 ? 'jump' : 'air'
  }
  if (input.landingHoldRemaining > 0 && input.speed < idleSpeedThreshold) return 'landing'
  if (input.speed < idleSpeedThreshold) return 'idle'
  if (Math.abs(input.forwardComponent) >= Math.abs(input.lateralComponent)) {
    return input.forwardComponent >= 0 ? 'forward' : 'backward'
  }
  return input.lateralComponent >= 0 ? 'right' : 'left'
}

/** Character-space speed readings, reusable like `CharacterAnimationInput`. */
interface CharacterSpeedComponents {
  speed: number
  forwardComponent: number
  lateralComponent: number
}

/**
 * Split the horizontal simulation velocity into the character's axes at
 * `facingYaw`: its components along `yawForward` and `yawRight` (see
 * core/math — right is the facing frame's +X, forward its -Z). Positive
 * forward means moving the way the character faces, positive lateral means
 * moving to its right.
 */
export function characterSpaceSpeeds(
  out: CharacterSpeedComponents,
  velocity: THREE.Vector3,
  facingYaw: number,
): CharacterSpeedComponents {
  toLocal(facingYaw, velocity.x, velocity.z, scratchLocal)
  out.forwardComponent = -scratchLocal.z
  out.lateralComponent = scratchLocal.x
  out.speed = Math.hypot(velocity.x, velocity.z)
  return out
}

/** Parameters shaping how long a landing holds its cushion clip. */
interface LandingHoldConfig {
  readonly landingMinFallDistance: number
  readonly landingHoldBaseSeconds: number
  readonly landingHoldPerMeter: number
  readonly landingHoldMaxSeconds: number
}

/**
 * Duration in seconds to hold `landing` after falling `fallDistance` meters:
 * returns 0 below `landingMinFallDistance`, otherwise grows linearly with
 * drop height up to `landingHoldMaxSeconds`.
 */
export function landingHoldDuration(fallDistance: number, config: LandingHoldConfig): number {
  if (fallDistance < config.landingMinFallDistance) return 0
  return Math.min(
    config.landingHoldBaseSeconds + fallDistance * config.landingHoldPerMeter,
    config.landingHoldMaxSeconds,
  )
}

/**
 * Playback rate for `state` at horizontal ground `speed`: locomotion clips
 * scale proportionally to `speed / referenceSpeeds[state]` so feet track the
 * ground, while non-locomotion clips — and locomotion clips with no measured
 * reference — always play at 1×.
 */
export function clipPlaybackRate(
  state: CharacterStateName,
  speed: number,
  referenceSpeeds: Readonly<Partial<Record<CharacterStateName, number>>>,
): number {
  if (state === 'idle' || state === 'jump' || state === 'air' || state === 'landing') {
    return 1
  }
  const reference = referenceSpeeds[state]
  return reference !== undefined && reference > 0 ? speed / reference : 1
}
