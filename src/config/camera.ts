/** Projection and third person orbit numbers shared by the camera modules. */
export interface CameraConfig {
  /** Vertical field of view of the game camera, in degrees. */
  readonly fov: number
  /** Distance of the near and far clipping planes, in world units. */
  readonly near: number
  readonly far: number
  /** Default orbit, described as `orbitUp` units up over `orbitBack` back:
   * the player's initial view pitch looks down this slope and the orbit
   * radius is its length. */
  readonly orbitUp: number
  readonly orbitBack: number
  /** Height above the target the camera looks at, in world units. */
  readonly lookAtHeightOffset: number
  /** Fraction of the obstruction distance the eye keeps when pulled in. */
  readonly occlusionMargin: number
  /** Closest the eye may come to the pivot, even against a wall. */
  readonly minEyeDistance: number
}

export const cameraConfig: CameraConfig = {
  fov: 75,
  near: 0.1,
  far: 1000,
  orbitUp: 3,
  orbitBack: 6,
  lookAtHeightOffset: 1,
  occlusionMargin: 0.9,
  minEyeDistance: 0.5,
}
