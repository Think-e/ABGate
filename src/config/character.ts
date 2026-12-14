import { playerConfig } from './player'

/**
 * The seven animation states the character body can play. Phase 2 uses only
 * `idle`; the state machine over the rest arrives with block-manipulation
 * layering in a later phase.
 */
export type CharacterStateName =
  'idle' | 'forward' | 'backward' | 'left' | 'right' | 'air' | 'landing'

/** Visible character model and its Mixamo animation clips. */
export interface CharacterConfig {
  /** Directory under `public/` the FBX files live in, with trailing slash. */
  readonly baseUrl: string
  /** Animation file per state name; `idle.fbx` carries the skin, the rest are skeleton-only. */
  readonly files: Readonly<Record<CharacterStateName, string>>
  /** Height the loaded model is scaled to, matching the collision cylinder. */
  readonly targetHeight: number
  /**
   * Local Y the model's feet sit at inside the player root: the root's origin
   * is the collision cylinder's center, so the feet go on its bottom.
   */
  readonly feetLocalY: number
  /** Extra lift applied after the feet are aligned to the cylinder's bottom, in meters. */
  readonly groundOffset: number
  /**
   * Yaw offset applied to the model so its front matches the character's
   * front: the game's yaw 0 faces -Z, Mixamo models face +Z.
   */
  readonly facingYawOffset: number
}

export const characterConfig: CharacterConfig = {
  baseUrl: 'models/character/',
  files: {
    idle: 'idle.fbx',
    forward: 'run-forward.fbx',
    backward: 'walk-backward.fbx',
    left: 'strafe-left.fbx',
    right: 'strafe-right.fbx',
    air: 'fall.fbx',
    landing: 'land.fbx',
  },
  // The visible model matches the collision cylinder's total height, and its
  // feet rest on the cylinder's bottom (halfHeight below the root's center).
  targetHeight: playerConfig.characterShape.halfHeight * 2,
  feetLocalY: -playerConfig.characterShape.halfHeight,
  groundOffset: 0,
  facingYawOffset: Math.PI,
}
