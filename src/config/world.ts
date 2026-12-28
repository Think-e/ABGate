import { playerConfig } from './player'

/**
 * Level dressing (start marker, goal pad), fog, and level-wide shadow
 * parameters.
 */
interface WorldConfig {
  /** Vertical offset from the player cylinder center at rest down to just
   * above the supporting ground face, avoiding z-fighting on the start pad.
   * Derived: the spawn rise `playerConfig.spawnPosition[1]` (half height +
   * contact skin) minus a z-fight margin, cut to two decimals. */
  readonly startMarkerDrop: number
  /** Color of the ring drawn under the spawn point. Drawn untone-mapped,
   * so the screen shows it exactly (same rule as the goal orb). */
  readonly startMarkerColor: number
  /** Inner and outer radius of the spawn ring, in meters. */
  readonly startMarkerInnerRadius: number
  readonly startMarkerOuterRadius: number
  /** Opacity of the spawn ring. */
  readonly startMarkerOpacity: number
  /** Color of the goal orb and its glow shell. */
  readonly goalColor: number
  /**
   * The goal marker is a floating orb at the goal volume's centre; the box
   * volume itself stays the gameplay judge. The core's radius is capped per
   * level to half the volume's smallest side, so the orb stays inside the
   * box the judge checks (`World.addGoalOrb`).
   */
  readonly goalSphereRadius: number
  /** Opacity of the orb core. */
  readonly goalSphereOpacity: number
  /** Radius of the glow shell around the core, as a share of the core radius. */
  readonly goalHaloScale: number
  /** Opacity of the additive glow shell. */
  readonly goalHaloOpacity: number
  /**
   * Where the night fog starts and ends, in meters of view depth: clear up to
   * `fogNear`, the sky color from `fogFar` on, three's smoothstep in between.
   * Sized for the built-in levels, which reach about 60 m: the play area
   * stays clear and only the far end sinks into the night (about a third at
   * 60 m). A level widens or narrows the range in its `environment.fog`.
   */
  readonly fogNear: number
  readonly fogFar: number
  /** Resolution of the sun/moon shadow map covering the whole level extent.
   * 4096 (2026-12-27 tuning): the texel world size is frustum span / mapSize,
   * so this halves every shadow distance vs 2048 — outline steps, blur radii,
   * and the contact shrink the normalBias buys. ~64 MB of depth texture per
   * light. */
  readonly directionalShadowMapSize: number
  /** Extra shadow-frustum margin beyond the level's xz half-diagonal, so
   * blocks hugging the boundary still cast into the frustum. */
  readonly directionalShadowMargin: number
  /** Radius of the PCF filter disk, in shadow-map texels. r187's PCF scatters
   * five taps over this disk; wider = softer shadow outlines, but on grazing
   * lit faces stored by front-face depth the uphill neighbor texels sit
   * `tan(incidence) × radius` depth-texels nearer the light, so each texel of
   * radius wants about a texel of `directionalShadowNormalBiasTexels` to stay
   * acne-free. Kept at 1.25 for the moon (its outlines are already fine at
   * 4096); the contact light-leak band is not part of this coupling —
   * front-face storage (`BlockRenderer.material`) kills it regardless of
   * radius. */
  readonly directionalShadowRadius: number
  /** The directional light's `normalBias`, as a multiple of the shadow map's
   * world texel size (frustum span / mapSize). One texel of offset along the
   * surface normal clears grazing-angle acne; the scale is here so the offset
   * always tracks the level's texel size. */
  readonly directionalShadowNormalBiasTexels: number
}

export const worldConfig: WorldConfig = {
  // Spawn rise minus a 0.02 z-fight margin, cut to two decimals.
  startMarkerDrop: Number((playerConfig.spawnPosition[1] - 0.02).toFixed(2)),
  startMarkerColor: 0x33dd88,
  startMarkerInnerRadius: 0.65,
  startMarkerOuterRadius: 0.9,
  startMarkerOpacity: 0.7,
  goalColor: 0x33ccff,
  goalSphereRadius: 0.9,
  goalSphereOpacity: 0.85,
  goalHaloScale: 1.5,
  goalHaloOpacity: 0.35,
  fogNear: 25,
  fogFar: 110,
  directionalShadowMapSize: 4096,
  directionalShadowMargin: 2,
  directionalShadowRadius: 1.25,
  directionalShadowNormalBiasTexels: 1,
}
