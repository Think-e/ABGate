/** The two ways the game camera is driven: an orbit behind the player or the player's eye. */
export type ViewMode = 'firstPerson' | 'thirdPerson'

/** Full-strength shake offset of one view mode. */
export interface ShakeAmplitudes {
  /** Offset along the camera's right and up axes at full strength, in world units. */
  readonly positionAmplitude: number
  /** Roll about the view axis at full strength, in degrees. */
  readonly rollDegrees: number
}

/** Camera shake numbers: a trauma value in [0, 1] drives offsets scaled by its square. */
export interface CameraShakeConfig {
  /** How much trauma drains per second, in trauma units. */
  readonly decayPerSecond: number
  /** Trauma floor at full walking speed while grounded; airborne the floor is 0. */
  readonly moveTrauma: number
  /** Trauma added per meter of fall distance when the player lands. */
  readonly landingTraumaPerMeter: number
  /** Trauma added per m/s of wall impact beyond the player's threshold. */
  readonly wallTraumaPerSpeed: number
  /**
   * Frequencies of the three offset channels, in hertz — the full-speed run
   * cadence, the vertical bounce twice the horizontal sway.
   */
  readonly frequencyHz: {
    readonly right: number
    readonly up: number
    readonly roll: number
  }
  /** Third person sits farther from the action, so it shakes a little harder. */
  readonly firstPerson: ShakeAmplitudes
  readonly thirdPerson: ShakeAmplitudes
}

/** Projection and third person orbit numbers shared by the camera modules. */
export interface CameraConfig {
  /** Vertical field of view of the game camera, in degrees. */
  readonly fovDegrees: number
  /** Distance of the near and far clipping planes, in world units. */
  readonly near: number
  readonly far: number
  /** Default orbit, described as `orbitUp` units up over `orbitBack` back:
   * the player's initial view pitch looks down this slope and the orbit
   * radius is its length. */
  readonly orbitUp: number
  readonly orbitBack: number
  /**
   * Height offsets above the target position — the collision cylinder's
   * center: where the first person eye rides, and the point above the
   * character the third person orbit looks at. The eye offset 0.9 puts the
   * first person eye 2 m above the feet.
   */
  readonly eyeHeightOffset: number
  readonly lookAtHeightOffset: number
  /** Fraction of the obstruction distance the eye keeps when pulled in. */
  readonly occlusionMargin: number
  /** Closest the eye may come to the pivot, even against a wall. */
  readonly minEyeDistance: number
  /** Movement and landing shake, layered onto the finished pose. */
  readonly shake: CameraShakeConfig
}

export const cameraConfig: CameraConfig = {
  fovDegrees: 75,
  near: 0.1,
  far: 1000,
  orbitUp: 3,
  orbitBack: 6,
  eyeHeightOffset: 0.9,
  lookAtHeightOffset: 1,
  occlusionMargin: 0.9,
  minEyeDistance: 0.5,
  shake: {
    decayPerSecond: 1.6,
    moveTrauma: 0.5,
    landingTraumaPerMeter: 0.6,
    wallTraumaPerSpeed: 0.25,
    frequencyHz: { right: 1.8, up: 3.6, roll: 1.8 },
    firstPerson: { positionAmplitude: 0.08, rollDegrees: 1.2 },
    thirdPerson: { positionAmplitude: 0.12, rollDegrees: 1.6 },
  },
}
