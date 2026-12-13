/** Loop timing and render sizing numbers owned by `core/Engine`. */
export interface EngineConfig {
  /** Fixed simulation step length, in seconds (60 Hz). */
  readonly fixedDeltaTime: number
  /** Most fixed steps run per rendered frame; excess time is dropped. */
  readonly maxFixedStepsPerFrame: number
  /** Upper bound on the device pixel ratio used for rendering. */
  readonly maxPixelRatio: number
}

export const engineConfig: EngineConfig = {
  fixedDeltaTime: 1 / 60,
  maxFixedStepsPerFrame: 5,
  maxPixelRatio: 2,
}
