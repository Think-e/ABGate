/** Health and mana pool numbers; consumed through `PlayerVitals`' options. */
export interface VitalsConfig {
  /** Maximum and initial health. */
  readonly maxHealth: number
  /** Maximum and initial mana. */
  readonly maxMana: number
  /** Seconds after the last mana spend before regeneration starts. */
  readonly manaRegenDelay: number
  /** Mana regenerated per second once the delay has passed. */
  readonly manaRegenPerSecond: number
}

export const vitalsConfig: VitalsConfig = {
  maxHealth: 100,
  maxMana: 100,
  manaRegenDelay: 0.4,
  manaRegenPerSecond: 12,
}
