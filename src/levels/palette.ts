/**
 * The shared night palette: one sky-and-light setup for every level, and the
 * block color family the levels draw from. tools/scene_to_level.mjs imports
 * the same values, so a recolor here reaches every level and the next one the
 * tool generates.
 *
 * Every block carries a surface texture of `src/world/BlockMaterial.ts` —
 * the sandstone unless the level says `surface: 'ground'`, the floors' quieter
 * stone — which brings the hue: a block color is only the tint multiplied over
 * it, so the family is near-white and says how light or dark a block reads.
 * Movable blocks read lightest, fixed ones darker. A level may still keep a
 * private shade when its design calls for one (the sandbox's lighter ground,
 * level 1's pit floor).
 *
 * How light the blocks read in the dark is mostly the base lighting, not the
 * tints: they are already close to white, so the last step to white is worth
 * about a tenth. To lighten or darken the night, move the two intensities.
 */

/** Sky and base lighting shared by every night level; `grid` stays per level. */
export const NIGHT_ENVIRONMENT = {
  skyColor: 0x0b1020,
  ambientColor: 0x405070,
  ambientIntensity: 0.45,
  directionalColor: 0x88aadd,
  directionalIntensity: 0.55,
  directionalPosition: [5, 10, 7],
} as const

/** Pale ground tint. */
export const GROUND_COLOR = 0xf8f2e6
/** Warm tint of fixed walls. */
export const WALL_COLOR = 0xeee0c6
/** Deeper tint of fixed obstacles (the tool's default fixed-block color). */
export const OBSTACLE_COLOR = 0xdcd0ba
/** Lightest tint of movable crates (the tool's default movable-block color). */
export const CRATE_COLOR = 0xfff8e4
/** Cool pale tint of movable planks and bridges. */
export const PLANK_COLOR = 0xecf1ea
