import { MathUtils } from 'three'

// The relative imports keep their `.ts` extensions: tools/scene_to_level.mjs
// imports this module under plain node, which resolves no extensionless path.
import type { ViewMode } from './camera.ts'
import { cameraConfig } from './camera.ts'
import { physicsConfig } from './physics.ts'

/**
 * The character's collision cylinder: a circular footprint plus a height.
 * Defined here as the single source the player capsule geometry, the physics
 * character, the searchlight body samples, and the goal check all read.
 */
export interface CharacterShape {
  readonly radius: number
  readonly halfHeight: number
}

/** The character's collision cylinder dimensions, as `CharacterShape` states them. */
const CHARACTER_SHAPE: CharacterShape = { radius: 0.5, halfHeight: 1.1 }

// Cylinder center above the feet at rest: half height + contact skin, cut to
// two decimals (the raw sum lands one ulp high). The start marker's drop
// (config/world) and the level tool's spawn rise both read it through
// `playerConfig.spawnPosition[1]`.
const SPAWN_RISE = Number((CHARACTER_SHAPE.halfHeight + physicsConfig.contactSkin).toFixed(2))

/**
 * The pitch limits and spawn pitch of one view mode, all in radians (negative
 * looks up, positive looks down). Third person looks down its orbit, so it
 * starts tilted and may not look far up; the first person eye looks around
 * itself, so it starts level and sweeps the full range.
 */
export interface ViewPitchSpec {
  readonly initialPitchRadians: number
  readonly minPitchRadians: number
  readonly maxPitchRadians: number
}

/**
 * Character movement, view control, jumping, spawn point, collision shape,
 * and the default body's color.
 */
interface PlayerConfig {
  /** Target walking speed, in world units per second. */
  readonly moveSpeed: number
  /** How fast velocity approaches the input direction, as exponential damping per second. */
  readonly movementSmoothingPerSecond: number
  /** Radians of view angle per pixel of right-drag movement. */
  readonly mouseSensitivityRadiansPerPixel: number
  /** How fast yaw and pitch damp toward the mouse-driven targets, as exponential damping per second. */
  readonly viewSmoothingPerSecond: number
  /** View pitch per mode, grouped by `ViewMode` so consumers index, not reassemble. */
  readonly views: Record<ViewMode, ViewPitchSpec>
  /** Downward acceleration, in world units per second squared. */
  readonly gravityPerSecondSquared: number
  /** Fall speed cap, in world units per second. */
  readonly terminalFallSpeed: number
  /** Upward launch speed of a jump, in world units per second. */
  readonly jumpSpeed: number
  /** Window after a jump press, in seconds, in which landing still triggers it. */
  readonly jumpBufferSeconds: number
  /** Window after leaving ground, in seconds, in which a jump is still allowed. */
  readonly coyoteSeconds: number
  /**
   * A wall collision that removes more than this much speed, in world units
   * per second, counts as an impact and fires `player:hitWall` once — the
   * residue a held key re-applies against the wall every later step stays
   * far below it.
   */
  readonly wallHitMinSpeed: number
  /** Color of the default capsule body, shown until a character model loads. */
  readonly capsuleColor: number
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
  movementSmoothingPerSecond: 8,
  mouseSensitivityRadiansPerPixel: 0.005,
  viewSmoothingPerSecond: 8,
  views: {
    thirdPerson: {
      initialPitchRadians: Math.atan2(cameraConfig.orbitUp, cameraConfig.orbitBack),
      minPitchRadians: MathUtils.degToRad(-30),
      maxPitchRadians: MathUtils.degToRad(60),
    },
    firstPerson: {
      initialPitchRadians: 0,
      minPitchRadians: MathUtils.degToRad(-85),
      maxPitchRadians: MathUtils.degToRad(85),
    },
  },
  gravityPerSecondSquared: 20,
  terminalFallSpeed: 30,
  jumpSpeed: 6.6,
  jumpBufferSeconds: 0.12,
  coyoteSeconds: 0.1,
  wallHitMinSpeed: 2,
  capsuleColor: 0x00ff88,
  spawnPosition: [0, SPAWN_RISE, 0],
  characterShape: CHARACTER_SHAPE,
}
