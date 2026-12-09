import { eventBus } from '../core/EventSystem'
import type { DamageSource } from '../core/EventSystem'

/** Tunable vitals numbers; the defaults await browser tuning in step 5. */
export interface PlayerVitalsOptions {
  /** Maximum and initial health. */
  maxHealth: number
  /** Maximum and initial mana. */
  maxMana: number
  /** Seconds after the last mana spend before regeneration starts. */
  manaRegenDelay: number
  /** Mana regenerated per second once the delay has passed. */
  manaRegenPerSecond: number
}

const DEFAULT_OPTIONS: PlayerVitalsOptions = {
  maxHealth: 100,
  maxMana: 100,
  manaRegenDelay: 0.4,
  manaRegenPerSecond: 12,
}

/**
 * The character's health (red) and mana (blue) pools, simulated at the fixed
 * step with no rendering or DOM dependencies.
 *
 * Health only ever goes down here; restoring it is a level-load concern.
 * Mana is spent by the manipulation system through the `ManaPool` narrow
 * interface this class satisfies structurally. Every spend restarts the
 * regeneration delay, so mana regrows exactly while the character holds no
 * block: a selection always pays upkeep each step, which keeps the timer at
 * zero without this class knowing what a selection is. Death is announced
 * once on the bus; resetting the level back to full pools is `reset()`.
 */
export class PlayerVitals {
  private readonly options: PlayerVitalsOptions
  private healthValue: number
  private manaValue: number
  // Time since the last mana spend; seeded past the delay so a pool that
  // starts below its cap regenerates immediately.
  private timeSinceManaSpend = Infinity

  constructor(options: Partial<PlayerVitalsOptions> = {}) {
    this.options = { ...DEFAULT_OPTIONS, ...options }
    this.healthValue = this.options.maxHealth
    this.manaValue = this.options.maxMana
  }

  /** Current health, in [0, maxHealth]. */
  get health(): number {
    return this.healthValue
  }

  /** Maximum health. */
  get maxHealth(): number {
    return this.options.maxHealth
  }

  /** Current mana, in [0, maxMana]. */
  get mana(): number {
    return this.manaValue
  }

  /** Maximum mana. */
  get maxMana(): number {
    return this.options.maxMana
  }

  /** Whether health has reached zero. */
  get isDead(): boolean {
    return this.healthValue <= 0
  }

  /**
   * Deduct health and announce it. Zero or negative amounts are ignored, and
   * a dead character takes no further damage, so repeated settle-frame calls
   * (e.g. standing below the fall-death line) are safe.
   */
  damage(amount: number, source: DamageSource): void {
    if (amount <= 0 || this.isDead) {
      return
    }

    const applied = Math.min(amount, this.healthValue)
    this.healthValue -= applied
    eventBus.emit('player:damaged', { amount: applied, health: this.healthValue, source })
    if (this.healthValue <= 0) {
      eventBus.emit('player:died', {})
    }
  }

  /** Drain all remaining health at once (falling below the level's death line). */
  depleteHealth(source: DamageSource): void {
    this.damage(this.healthValue, source)
  }

  /** Whether `cost` could be spent right now. */
  canAfford(cost: number): boolean {
    return this.manaValue >= cost
  }

  /**
   * Deduct `cost` from mana and restart the regeneration delay.
   * @returns false (leaving mana untouched) when unaffordable.
   */
  spend(cost: number): boolean {
    if (cost < 0 || !this.canAfford(cost)) {
      return false
    }

    this.manaValue -= cost
    this.timeSinceManaSpend = 0
    return true
  }

  /** Drop mana to zero; a selection whose upkeep failed drains the remainder. */
  deplete(): void {
    this.manaValue = 0
    this.timeSinceManaSpend = 0
  }

  /** Regenerate mana once the delay since the last spend has passed. */
  tick(deltaTime: number): void {
    if (this.manaValue >= this.options.maxMana) {
      return
    }

    this.timeSinceManaSpend += deltaTime
    if (this.timeSinceManaSpend >= this.options.manaRegenDelay) {
      this.manaValue = Math.min(
        this.manaValue + this.options.manaRegenPerSecond * deltaTime,
        this.options.maxMana,
      )
    }
  }

  /** Restore both pools to full; used when a level (re)starts. */
  reset(): void {
    this.healthValue = this.options.maxHealth
    this.manaValue = this.options.maxMana
    this.timeSinceManaSpend = Infinity
  }
}
