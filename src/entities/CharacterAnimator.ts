import * as THREE from 'three'
import type { CharacterStateName } from '../config/character'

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
 * the rules are unit-testable without any FBX. Priority order:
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
export interface CharacterSpeedComponents {
  speed: number
  forwardComponent: number
  lateralComponent: number
}

/**
 * Split the horizontal simulation velocity into the character's axes at
 * `facingYaw`, matching the player's own frame vectors: forward is
 * (-sin yaw, -cos yaw) — yaw 0 looks down -Z — and right is forward × up.
 * Positive forward means moving the way the character faces, positive
 * lateral means moving to its right.
 */
export function characterSpaceSpeeds(
  out: CharacterSpeedComponents,
  velocity: THREE.Vector3,
  facingYaw: number,
): CharacterSpeedComponents {
  const sin = Math.sin(facingYaw)
  const cos = Math.cos(facingYaw)
  out.forwardComponent = velocity.x * -sin + velocity.z * -cos
  out.lateralComponent = velocity.x * cos + velocity.z * -sin
  out.speed = Math.hypot(velocity.x, velocity.z)
  return out
}

/** Parameters shaping how long a landing holds its cushion clip. */
export interface LandingHoldConfig {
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
 * ground, while non-locomotion clips always play at 1×.
 */
export function clipPlaybackRate(
  state: CharacterStateName,
  speed: number,
  referenceSpeeds: Readonly<Record<CharacterStateName, number>>,
): number {
  if (state === 'idle' || state === 'jump' || state === 'air' || state === 'landing') {
    return 1
  }
  const reference = referenceSpeeds[state]
  return reference > 0 ? speed / reference : 1
}

/** Seconds in `deltaTime` it takes the reach weight to move toward its target. */
export interface ArmReachTiming {
  readonly riseSeconds: number
  readonly fallSeconds: number
}

/**
 * Advance the held-block reach weight one render frame: a linear ramp to 1
 * over `riseSeconds` while a block is held, back to 0 over `fallSeconds` once
 * released, clamped at both ends so it can neither overshoot nor restart.
 */
export function advanceArmReachWeight(
  current: number,
  holding: boolean,
  deltaTime: number,
  timing: ArmReachTiming,
): number {
  const rate = holding ? 1 / timing.riseSeconds : -1 / timing.fallSeconds
  return THREE.MathUtils.clamp(current + rate * deltaTime, 0, 1)
}

/**
 * Anatomy limits of the reach azimuth in radians, measured from the facing:
 * negative is to the character's left, positive to its right. The right arm
 * sweeps the whole front out to the side, but stops short of crossing the
 * chest on the left.
 */
export interface ArmReachLimits {
  readonly leftRadians: number
  readonly rightRadians: number
}

/**
 * The unit world direction an arm reaches toward the block, from
 * `toBlock` (shoulder-to-block, unnormalized), never twisting backward and
 * never crossing over to the far left: the character-space azimuth is
 * clamped to `[leftRadians, rightRadians]` measured from the facing, so a
 * block behind or hard left reaches at most to the clamped side point while
 * the front-half is untouched. Elevation is left alone — reaching down at a
 * block on the ground or up at a raised one is wanted. Near-vertical
 * directions have no azimuth to clamp and pass through unchanged.
 */
export function aimReachDirection(
  out: THREE.Vector3,
  toBlock: THREE.Vector3,
  facingYaw: number,
  limits: ArmReachLimits,
): THREE.Vector3 {
  const sin = Math.sin(facingYaw)
  const cos = Math.cos(facingYaw)
  // Character space, matching `characterSpaceSpeeds`: positive x is right,
  // positive z is forward.
  const right = toBlock.x * cos + toBlock.z * -sin
  const forward = toBlock.x * -sin + toBlock.z * -cos
  const horizontal = Math.hypot(right, forward)
  if (horizontal < 1e-6) return out.copy(toBlock).normalize()

  const azimuth = THREE.MathUtils.clamp(
    Math.atan2(right, forward),
    limits.leftRadians,
    limits.rightRadians,
  )
  const clampedRight = horizontal * Math.sin(azimuth)
  const clampedForward = horizontal * Math.cos(azimuth)
  // Back to world: right = (cos, 0, -sin), forward = (-sin, 0, -cos).
  return out
    .set(
      clampedRight * cos + clampedForward * -sin,
      toBlock.y,
      clampedRight * -sin + clampedForward * -cos,
    )
    .normalize()
}
