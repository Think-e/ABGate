import type { ToneMapping } from 'three'
import { ReinhardToneMapping } from 'three'

/** Loop timing and render sizing numbers owned by `core/Engine`. */
interface EngineConfig {
  /** Fixed simulation step length, in seconds (60 Hz). */
  readonly fixedDeltaTime: number
  /** Most fixed steps run per rendered frame; excess time is dropped. */
  readonly maxFixedStepsPerFrame: number
  /** Upper bound on the device pixel ratio used for rendering. */
  readonly maxPixelRatio: number
  /**
   * Curve that maps a material's linear light into the display range. It runs
   * in every material's shader before the sRGB output and before fog, so the
   * fog still meets the sky color. Reinhard (`x / (1 + x)`) is all but the
   * identity for the night's dark end and only compresses the searchlight
   * pools; the other curves in three (Neutral, ACES, AgX) darken the dark end
   * and would need the lights retuned.
   */
  readonly toneMapping: ToneMapping
  /** Brightness multiplier fed into the curve; 1 is the curve as published. */
  readonly toneMappingExposure: number
}

export const engineConfig: EngineConfig = {
  fixedDeltaTime: 1 / 60,
  maxFixedStepsPerFrame: 5,
  maxPixelRatio: 2,
  toneMapping: ReinhardToneMapping,
  toneMappingExposure: 1,
}
