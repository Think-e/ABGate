import { playerConfig } from './player'

/** Level dressing (start marker, goal pad) and level-wide shadow parameters. */
interface WorldConfig {
  /** Vertical offset from the player cylinder center at rest down to just
   * above the supporting ground face, avoiding z-fighting on the start pad.
   * Derived: the spawn rise `playerConfig.spawnPosition[1]` (half height +
   * contact skin) minus a z-fight margin, cut to two decimals. */
  readonly startMarkerDrop: number
  /** Color of the ring drawn under the spawn point. */
  readonly startMarkerColor: number
  /** Inner and outer radius of the spawn ring, in meters. */
  readonly startMarkerInnerRadius: number
  readonly startMarkerOuterRadius: number
  /** Opacity of the spawn ring. */
  readonly startMarkerOpacity: number
  /** Color of the goal pad and its volume edges. */
  readonly goalColor: number
  /** Thickness of the pad mesh drawn at the bottom of the goal volume. */
  readonly goalPadHeight: number
  /** Opacity of the goal pad and of the translucent beacon column. */
  readonly goalPadOpacity: number
  readonly goalBeamOpacity: number
  /** Resolution of the sun/moon shadow map covering the whole level extent. */
  readonly directionalShadowMapSize: number
  /** Extra shadow-frustum margin beyond the level's xz half-diagonal, so
   * blocks hugging the boundary still cast into the frustum. */
  readonly directionalShadowMargin: number
}

export const worldConfig: WorldConfig = {
  // Spawn rise minus a 0.02 z-fight margin, cut to two decimals.
  startMarkerDrop: Number((playerConfig.spawnPosition[1] - 0.02).toFixed(2)),
  startMarkerColor: 0x33dd88,
  startMarkerInnerRadius: 0.65,
  startMarkerOuterRadius: 0.9,
  startMarkerOpacity: 0.7,
  goalColor: 0x33ccff,
  goalPadHeight: 0.08,
  goalPadOpacity: 0.85,
  goalBeamOpacity: 0.22,
  directionalShadowMapSize: 2048,
  directionalShadowMargin: 2,
}
