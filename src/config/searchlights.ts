import type { CharacterShape } from './player'
import { playerConfig } from './player'

/** Searchlight simulation numbers plus the beam renderer's visual parameters. */
export interface SearchlightsConfig {
  /** Health drained per second while the character stands in a beam. */
  readonly damagePerSecond: number
  /** Character collision cylinder the three body samples sit on. */
  readonly shape: CharacterShape
  /** Raycasts stop this short of the sample point, so a block face flush with
   * the point (a plank resting on the head) counts as blocking instead of
   * borderline. */
  readonly occlusionSkin: number
  /** Shadow map resolution per searchlight; keeps the lights inside the
   * texture-unit budget while staying crisp enough for gameplay shadows. */
  readonly shadowMapSize: number
  /** Softness of the spotlight edge; the simulation damages on the hard cone,
   * so the penumbra stays a thin visual band rather than a gameplay margin. */
  readonly edgePenumbra: number
  /** Opacity of the additive volumetric cone shell. */
  readonly coneOpacity: number
  /** How far in front of the lamp origin the lamp head sits, along the beam. */
  readonly headOffset: number
}

export const searchlightsConfig: SearchlightsConfig = {
  damagePerSecond: 40,
  shape: playerConfig.characterShape,
  occlusionSkin: 0.05,
  shadowMapSize: 1024,
  edgePenumbra: 0.15,
  coneOpacity: 0.1,
  headOffset: 0.3,
}

/** The slice of the category a level may tune. */
export type SearchlightTuning = Pick<SearchlightsConfig, 'damagePerSecond'>
