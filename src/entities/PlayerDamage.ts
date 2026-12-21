import type { DamageConfig } from '../config/damage'
import { damageConfig } from '../config/damage'
import type { ResolvedLevelTuning } from '../config/level'
import type { DamageSource } from '../core/EventSystem'
import type { PlayerVitals } from './PlayerVitals'

/**
 * The settle-frame damage rules in effect for the loaded level, applied to the
 * character's health pool. Every source funnels through this one class into
 * `PlayerVitals`: a landing deducts the fall distance beyond the safe height,
 * a block hitting the head deducts by impact speed, falling below the level's
 * death line drains the rest, and the searchlights reach the same pool through
 * the `DamageSink` narrow interface this class satisfies structurally (their
 * per-second scaling is their own tuning, applied before the call). A new
 * damage source adds one method here, not another call site in the wiring.
 *
 * The triggers — when a landing happened, which speed a block hit with,
 * whether the character is below the death line — stay with their events and
 * steps; only the rules (thresholds, rates, sources) live here.
 */
export class PlayerDamage {
  private readonly vitals: PlayerVitals
  // The damage numbers in effect: the config defaults, replaced wholesale by
  // `applyTuning` when a level with its own numbers loads.
  private tuning: DamageConfig

  constructor(vitals: PlayerVitals) {
    this.vitals = vitals
    this.tuning = damageConfig
  }

  /**
   * Replace the tuning with a resolved set's damage group (config defaults
   * plus one level's overrides; see `resolveLevelTuning` in
   * src/config/level.ts). Full replacement, not a merge, so re-applying is
   * idempotent.
   */
  applyTuning(tuning: ResolvedLevelTuning): void {
    this.tuning = tuning.damage
  }

  /**
   * A landing after a fall of `fallDistance` meters: the distance beyond the
   * safe height hurts, per meter. A fall inside the safe height is free.
   */
  applyFall(fallDistance: number): void {
    const excess = fallDistance - this.tuning.safeFallHeight
    if (excess > 0) {
      this.vitals.damage(excess * this.tuning.fallDamagePerMeter, 'fall')
    }
  }

  /**
   * A block landed on the character's head at `impactSpeed`: slower hits only
   * push the character around, faster ones deduct per m/s of the whole speed.
   */
  applyHeadImpact(impactSpeed: number): void {
    if (impactSpeed >= this.tuning.headImpactMinSpeed) {
      this.vitals.damage(impactSpeed * this.tuning.headImpactDamagePerSpeed, 'headImpact')
    }
  }

  /** The character fell below the level's death line: drain all remaining health. */
  applyFallDeath(): void {
    this.vitals.depleteHealth('fall')
  }

  /**
   * Damage already scaled by its source, handed to the pool unchanged — the
   * face the searchlights drain health through, once per lit fixed step.
   */
  damage(amount: number, source: DamageSource): void {
    this.vitals.damage(amount, source)
  }
}
