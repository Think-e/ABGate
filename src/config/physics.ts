/** Character collision response and falling-block dynamics parameters. */
export interface PhysicsConfig {
  /** Gap kept between the character and a surface after a collision response,
   * so resting contact never registers as a face-to-face overlap. */
  readonly contactSkin: number
  /** How far below the feet the grounded probe looks for support. */
  readonly groundProbeDepth: number
  /** A surface top this much above the feet is a wall side, not support. */
  readonly supportUpTolerance: number
  /** Horizontal depenetration pushes allowed per step, so a corner between
   * two walls cannot ping-pong forever. */
  readonly maxPushoutIterations: number
  /** Gravity and terminal speed of a falling block, matching the character. */
  readonly fallGravity: number
  readonly fallTerminalSpeed: number
  /** How far below a falling block the landing search looks. */
  readonly landingSearchDepth: number
  /** Safety floor below any valid level geometry: a falling block with no
   * landing surface stops descending here instead of leaving the spatial
   * hash volume. */
  readonly fallFloorY: number
}

export const physicsConfig: PhysicsConfig = {
  contactSkin: 0.05,
  groundProbeDepth: 0.1,
  supportUpTolerance: 0.01,
  maxPushoutIterations: 3,
  fallGravity: 20,
  fallTerminalSpeed: 30,
  landingSearchDepth: 1000,
  fallFloorY: -1000,
}
