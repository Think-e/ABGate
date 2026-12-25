/** Where a health deduction came from — declared beside the rules it names. */
export type DamageSource = 'fall' | 'headImpact' | 'searchlight'

/**
 * Settle-frame damage rules, applied by `PlayerDamage`
 * (src/entities/PlayerDamage.ts), which the wiring feeds the events' numbers.
 * Numbers were tuned with the first real level.
 */
export interface DamageConfig {
  /** A fall shorter than this hurts nothing (a jump arc reaches ~1.1 m). */
  readonly safeFallHeight: number
  /** Health lost per meter of fall beyond the safe height. */
  readonly fallDamagePerMeter: number
  /** Head impacts slower than this only push the character around. */
  readonly headImpactMinSpeed: number
  /** Health lost per m/s of head-impact speed beyond zero. */
  readonly headImpactDamagePerSpeed: number
}

export const damageConfig: DamageConfig = {
  safeFallHeight: 3.5,
  fallDamagePerMeter: 15,
  headImpactMinSpeed: 3,
  headImpactDamagePerSpeed: 4,
}
