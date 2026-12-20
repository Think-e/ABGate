import type { DamageConfig } from './damage'
import { damageConfig } from './damage'
import type { ManaCosts } from './manipulation'
import { manipulationConfig } from './manipulation'
import { searchlightsConfig } from './searchlights'
import type { VitalsConfig } from './vitals'
import { vitalsConfig } from './vitals'

/**
 * Per-level overrides for the four gameplay parameter groups a level may tune,
 * written in the level definition's optional `tuning` field. Every key is
 * optional and merges onto the config defaults. Movement, physics, and camera
 * numbers are deliberately not tunable per level: the character must handle
 * the same everywhere.
 */
export interface LevelTuning {
  /** Health and mana pools plus mana regeneration for this level. */
  vitals?: Partial<VitalsConfig>
  /** Settle-frame damage rules for this level. */
  damage?: Partial<DamageConfig>
  /** Manipulation mana costs for this level. */
  manaCosts?: Partial<ManaCosts>
  /** Health drained per second while the character stands in a beam. */
  searchlightDamagePerSecond?: number
}

/** The four gameplay parameter groups resolved against one level. */
export interface ResolvedLevelTuning {
  vitals: VitalsConfig
  damage: DamageConfig
  manaCosts: ManaCosts
  searchlightDamagePerSecond: number
}

/**
 * Resolve the effective gameplay numbers for `level`: the config defaults
 * with the level's `tuning` merged on top. Null yields the pure defaults.
 * The parameter is the shape of a loaded level's tuning slot only, so this
 * file depends on no module outside `src/config/` (a full `LevelData`
 * satisfies it).
 */
export function resolveLevelTuning(level: { tuning?: LevelTuning } | null): ResolvedLevelTuning {
  const tuning = level?.tuning
  // Pick the four costs out of the category: the resolved set must carry only
  // them, not the rest of the manipulation config.
  const {
    manaSelectionPerSecond,
    manaRotationPerSecondPerVolume,
    manaMovePerSecondPerVolume,
    manaStretchPerVolume,
  } = manipulationConfig
  return {
    vitals: { ...vitalsConfig, ...tuning?.vitals },
    damage: { ...damageConfig, ...tuning?.damage },
    manaCosts: {
      manaSelectionPerSecond,
      manaRotationPerSecondPerVolume,
      manaMovePerSecondPerVolume,
      manaStretchPerVolume,
      ...tuning?.manaCosts,
    },
    searchlightDamagePerSecond:
      tuning?.searchlightDamagePerSecond ?? searchlightsConfig.damagePerSecond,
  }
}
