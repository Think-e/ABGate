/**
 * The shared night palette: one sky-and-light setup for every level, and the
 * block color family the levels draw from. tools/scene_to_level.mjs imports
 * the same values, so a recolor here reaches every level and the next one the
 * tool generates. A level may still keep a private shade when its design
 * calls for one (the sandbox's lighter ground green, level 1's pit floor).
 */

/** Sky and base lighting shared by every night level; `grid` stays per level. */
export const NIGHT_ENVIRONMENT = {
  skyColor: 0x0b1020,
  ambientColor: 0x405070,
  ambientIntensity: 0.25,
  directionalColor: 0x88aadd,
  directionalIntensity: 0.3,
  directionalPosition: [5, 10, 7],
} as const

/** Ground terrain green. */
export const GROUND_COLOR = 0x86a55e
/** Terracotta of fixed walls. */
export const WALL_COLOR = 0xcc6b5a
/** Tan of fixed obstacles (the tool's default fixed-block color). */
export const OBSTACLE_COLOR = 0xb08e5a
/** Warm yellow of movable crates (the tool's default movable-block color). */
export const CRATE_COLOR = 0xc2a45a
/** Blue of movable planks and bridges. */
export const PLANK_COLOR = 0x6f9fc8
