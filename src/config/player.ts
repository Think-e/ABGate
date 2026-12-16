import { cameraConfig } from './camera'

/**
 * The character's collision cylinder: a circular footprint plus a height.
 * Defined here as the single source the player capsule geometry, the physics
 * character, the searchlight body samples, and the goal check all read.
 */
export interface CharacterShape {
  readonly radius: number
  readonly halfHeight: number
}

/** Character movement, view control, jumping, spawn point, and collision shape. */
export interface PlayerConfig {
  /** Target walking speed, in world units per second. */
  readonly moveSpeed: number
  /** How fast velocity approaches the input direction, as exponential damping. */
  readonly movementSmoothing: number
  /** Radians of view angle per pixel of right-drag movement. */
  readonly mouseSensitivity: number
  /** How fast yaw and pitch damp toward the mouse-driven targets. */
  readonly viewSmoothing: number
  /**
   * View pitch per mode, same sign convention (negative looks up, positive
   * looks down). Third person looks down its orbit, so it starts tilted and
   * may not look far up; the first person eye looks around itself, so it
   * starts level and sweeps the full range.
   */
  readonly thirdPersonInitialPitch: number
  readonly thirdPersonMinPitchDegrees: number
  readonly thirdPersonMaxPitchDegrees: number
  readonly firstPersonInitialPitch: number
  readonly firstPersonMinPitchDegrees: number
  readonly firstPersonMaxPitchDegrees: number
  /** Downward acceleration, in world units per second squared. */
  readonly gravity: number
  /** Fall speed cap, in world units per second. */
  readonly terminalFallSpeed: number
  /** Upward launch speed of a jump, in world units per second. */
  readonly jumpSpeed: number
  /** Window after a jump press, in seconds, in which landing still triggers it. */
  readonly jumpBufferTime: number
  /** Window after leaving ground, in seconds, in which a jump is still allowed. */
  readonly coyoteTime: number
  /**
   * A wall collision that removes more than this much speed, in world units
   * per second, counts as an impact and fires `player:hitWall` once — the
   * residue a held key re-applies against the wall every later step stays
   * far below it.
   */
  readonly wallHitMinSpeed: number
  /** World position the player falls back to when no spawn point is given, as [x, y, z]. */
  readonly spawnPosition: readonly [number, number, number]
  /**
   * Collision cylinder, the single source the player capsule geometry, the
   * searchlight body samples, and the goal check all read.
   */
  readonly characterShape: CharacterShape
}

export const playerConfig: PlayerConfig = {
  moveSpeed: 5,
  movementSmoothing: 8,
  mouseSensitivity: 0.005,
  viewSmoothing: 8,
  thirdPersonInitialPitch: Math.atan2(cameraConfig.orbitUp, cameraConfig.orbitBack),
  thirdPersonMinPitchDegrees: -30,
  thirdPersonMaxPitchDegrees: 60,
  firstPersonInitialPitch: 0,
  firstPersonMinPitchDegrees: -85,
  firstPersonMaxPitchDegrees: 85,
  gravity: 20,
  terminalFallSpeed: 30,
  jumpSpeed: 6.6,
  jumpBufferTime: 0.12,
  coyoteTime: 0.1,
  wallHitMinSpeed: 2,
  spawnPosition: [0, 1.15, 0],
  characterShape: { radius: 0.5, halfHeight: 1.1 },
}
