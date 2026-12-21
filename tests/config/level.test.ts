import { describe, expect, it } from 'vitest'

import { damageConfig } from '../../src/config/damage'
import { resolveLevelTuning } from '../../src/config/level'
import { manipulationConfig } from '../../src/config/manipulation'
import { searchlightsConfig } from '../../src/config/searchlights'
import { vitalsConfig } from '../../src/config/vitals'
import type { LevelData } from '../../src/world/LevelData'

// A minimal level carrying one override per tunable group.
const TUNED_LEVEL: LevelData = {
  id: 'tuned',
  name: 'tuned',
  spawn: { position: [0, 1.15, 0] },
  fallDeathY: -20,
  environment: {
    skyColor: 0x000000,
    ambientColor: 0xffffff,
    ambientIntensity: 1,
    directionalColor: 0x000000,
    directionalIntensity: 0,
    directionalPosition: [0, 1, 0],
  },
  blocks: [],
  searchlights: [],
  tuning: {
    vitals: { maxHealth: 80 },
    damage: { safeFallHeight: 1 },
    manaCosts: { manaSelectionPerSecond: 10 },
    searchlights: { damagePerSecond: 8 },
  },
}

describe('resolveLevelTuning', () => {
  it('returns the config defaults for a null level', () => {
    const tuning = resolveLevelTuning(null)
    expect(tuning.vitals).toEqual({ ...vitalsConfig })
    expect(tuning.damage).toEqual({ ...damageConfig })
    expect(tuning.manaCosts).toEqual({
      manaSelectionPerSecond: manipulationConfig.manaSelectionPerSecond,
      manaRotationPerSecondPerVolume: manipulationConfig.manaRotationPerSecondPerVolume,
      manaMovePerSecondPerVolume: manipulationConfig.manaMovePerSecondPerVolume,
      manaStretchPerVolume: manipulationConfig.manaStretchPerVolume,
    })
    expect(tuning.searchlights).toEqual({ damagePerSecond: searchlightsConfig.damagePerSecond })
  })

  it('merges a level tuning key by key onto the defaults', () => {
    const tuning = resolveLevelTuning(TUNED_LEVEL)
    expect(tuning.vitals).toEqual({ ...vitalsConfig, maxHealth: 80 })
    expect(tuning.damage).toEqual({ ...damageConfig, safeFallHeight: 1 })
    expect(tuning.manaCosts).toEqual({
      ...{
        manaSelectionPerSecond: manipulationConfig.manaSelectionPerSecond,
        manaRotationPerSecondPerVolume: manipulationConfig.manaRotationPerSecondPerVolume,
        manaMovePerSecondPerVolume: manipulationConfig.manaMovePerSecondPerVolume,
        manaStretchPerVolume: manipulationConfig.manaStretchPerVolume,
      },
      manaSelectionPerSecond: 10,
    })
    expect(tuning.searchlights).toEqual({ damagePerSecond: 8 })
  })
})
