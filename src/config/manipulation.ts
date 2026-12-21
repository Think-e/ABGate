/** Block manipulation ranges, speeds, mana costs, and highlight visuals. */
export interface ManipulationConfig {
  /** Interaction range, from the character's center to the block's surface. */
  readonly reachDistance: number
  /** Hold range: a held block is released automatically once the character
   * walks farther than this from it, so manipulations cannot act blindly
   * across the map. Larger than the interaction range, so normal carrying
   * never trips it. */
  readonly holdDistance: number
  /** Length of the camera ray the pointer pick casts, in meters — longer than
   * any level's extent, so hovering and clicking are limited by the blocks
   * under the cursor, not by the ray. */
  readonly pickDistance: number
  /** Stretch per wheel notch, in meters. */
  readonly stretchNotch: number
  /** Half-extent clamp, so blocks stay 0.5–12 m per side. */
  readonly halfExtentMin: number
  readonly halfExtentMax: number
  /** Largest pose change applied at once, in meters; larger changes are split
   * into validated sub-steps so the block stops at the first obstruction.
   * Also used as the rotation sub-step's arc length. */
  readonly stretchSubStep: number
  /** Rotation speed while Q / E is held, in degrees per second. */
  readonly rotationSpeedDegreesPerSecond: number
  /** Block movement speed while an arrow key is held, in meters per second. */
  readonly blockMoveSpeed: number
  /** Wireframe grown by this much per axis, so it does not z-fight with the block. */
  readonly highlightInflate: number
  /**
   * Mana costs of the manipulations, charged to the pool every fixed step.
   * The volume term is the held block's full volume: turning or carrying a
   * bigger block costs proportionally more, and a stretch pays for the size
   * it grows into. Selection, rotation, and move are per second of upkeep;
   * stretch is charged once for the volume grown.
   */
  readonly manaSelectionPerSecond: number
  readonly manaRotationPerSecondPerVolume: number
  readonly manaMovePerSecondPerVolume: number
  readonly manaStretchPerVolume: number
  /** Highlight colors: operable, not operable, and currently selected. */
  readonly colorOperable: number
  readonly colorBlocked: number
  readonly colorSelected: number
}

export const manipulationConfig: ManipulationConfig = {
  reachDistance: 8,
  holdDistance: 12,
  pickDistance: 200,
  stretchNotch: 0.25,
  halfExtentMin: 0.25,
  halfExtentMax: 6,
  stretchSubStep: 0.05,
  rotationSpeedDegreesPerSecond: 120,
  blockMoveSpeed: 10,
  highlightInflate: 0.02,
  manaSelectionPerSecond: 3,
  manaRotationPerSecondPerVolume: 1.2,
  manaMovePerSecondPerVolume: 1.5,
  manaStretchPerVolume: 0.5,
  colorOperable: 0x22cc55,
  colorBlocked: 0xcc3344,
  colorSelected: 0xeecc33,
}

/** The four mana costs, the slice of the category a level may tune. */
export type ManaCosts = Pick<
  ManipulationConfig,
  | 'manaSelectionPerSecond'
  | 'manaRotationPerSecondPerVolume'
  | 'manaMovePerSecondPerVolume'
  | 'manaStretchPerVolume'
>

/** The category's costs as their own set: what a level tunes onto, and what
 * the manipulation system runs on until a level tunes them. */
export const defaultManaCosts: ManaCosts = {
  manaSelectionPerSecond: manipulationConfig.manaSelectionPerSecond,
  manaRotationPerSecondPerVolume: manipulationConfig.manaRotationPerSecondPerVolume,
  manaMovePerSecondPerVolume: manipulationConfig.manaMovePerSecondPerVolume,
  manaStretchPerVolume: manipulationConfig.manaStretchPerVolume,
}
