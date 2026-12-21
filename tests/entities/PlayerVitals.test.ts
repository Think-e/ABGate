import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { resolveLevelTuning } from '../../src/config/level'
import type { VitalsConfig } from '../../src/config/vitals'
import type { DamageSource } from '../../src/core/EventBus'
import { eventBus } from '../../src/core/EventBus'
import { PlayerVitals } from '../../src/entities/PlayerVitals'

// Slightly above the fixed step, so a single step registers as elapsed time.
const STEP = 1 / 60 + 1e-9

/**
 * Fresh pools running on custom vitals numbers: `applyTuning` with a resolved
 * set, then `reset()` to fill the pools to the new maxima — the same path a
 * level load takes.
 */
function vitalsWith(tuning: Partial<VitalsConfig>): PlayerVitals {
  const vitals = new PlayerVitals()
  vitals.applyTuning(resolveLevelTuning({ tuning: { vitals: tuning } }))
  vitals.reset()
  return vitals
}

interface DamageRecord {
  amount: number
  health: number
  source: DamageSource
}

let damages: DamageRecord[]
let deaths: number[]
let unsubscribeDamaged: () => void
let unsubscribeDied: () => void

beforeEach(() => {
  damages = []
  deaths = []
  unsubscribeDamaged = eventBus.on('player:damaged', (payload) => damages.push({ ...payload }))
  unsubscribeDied = eventBus.on('player:died', () => deaths.push(1))
})

afterEach(() => {
  unsubscribeDamaged()
  unsubscribeDied()
})

describe('PlayerVitals', () => {
  it('starts with full health and mana', () => {
    const vitals = new PlayerVitals()
    expect(vitals.health).toBe(100)
    expect(vitals.maxHealth).toBe(100)
    expect(vitals.mana).toBe(100)
    expect(vitals.maxMana).toBe(100)
    expect(vitals.isDead).toBe(false)
  })

  it('accepts custom pool sizes', () => {
    const vitals = vitalsWith({ maxHealth: 50, maxMana: 20 })
    expect(vitals.health).toBe(50)
    expect(vitals.mana).toBe(20)
  })

  it('applyTuning replaces the whole tuning; pools follow on reset', () => {
    const vitals = new PlayerVitals()
    vitals.damage(40, 'fall')
    vitals.spend(30)

    vitals.applyTuning(
      resolveLevelTuning({
        tuning: {
          vitals: { maxHealth: 80, maxMana: 60, manaRegenDelay: 1, manaRegenPerSecond: 5 },
        },
      }),
    )

    // The getters and regeneration use the new numbers right away…
    expect(vitals.maxHealth).toBe(80)
    expect(vitals.maxMana).toBe(60)
    // …but the pools are not resized; the caller decides when that is safe.
    expect(vitals.health).toBe(60)
    expect(vitals.mana).toBe(70)

    vitals.reset()
    expect(vitals.health).toBe(80)
    expect(vitals.mana).toBe(60)

    // Regeneration runs on the new delay and rate.
    vitals.spend(10)
    vitals.fixedUpdate(1) // exactly the new delay: one second of regen at 5/s
    expect(vitals.mana).toBe(55)
  })

  describe('health', () => {
    it('deducts damage and reports the remainder with its source', () => {
      const vitals = new PlayerVitals()
      vitals.damage(30, 'fall')

      expect(vitals.health).toBe(70)
      expect(damages).toEqual([{ amount: 30, health: 70, source: 'fall' }])
      expect(deaths).toEqual([])
    })

    it('clamps at zero and announces death exactly once', () => {
      const vitals = new PlayerVitals()
      vitals.damage(60, 'headImpact')
      vitals.damage(60, 'headImpact')

      expect(vitals.health).toBe(0)
      expect(vitals.isDead).toBe(true)
      // The overkill shot reports only the health that was actually left.
      expect(damages[1]).toEqual({ amount: 40, health: 0, source: 'headImpact' })
      expect(deaths).toEqual([1])
    })

    it('ignores further damage once dead', () => {
      const vitals = new PlayerVitals()
      vitals.damage(100, 'fall')
      vitals.damage(50, 'fall')
      vitals.depleteHealth('fall')

      expect(vitals.health).toBe(0)
      expect(damages).toHaveLength(1)
      expect(deaths).toEqual([1])
    })

    it('ignores zero and negative amounts', () => {
      const vitals = new PlayerVitals()
      vitals.damage(0, 'fall')
      vitals.damage(-5, 'fall')

      expect(vitals.health).toBe(100)
      expect(damages).toEqual([])
    })

    it('depleteHealth drains everything at once', () => {
      const vitals = new PlayerVitals()
      vitals.damage(25, 'fall')
      vitals.depleteHealth('fall')

      expect(vitals.health).toBe(0)
      expect(vitals.isDead).toBe(true)
      // The drain reports the remaining 75 as the applied amount.
      expect(damages).toEqual([
        { amount: 25, health: 75, source: 'fall' },
        { amount: 75, health: 0, source: 'fall' },
      ])
    })
  })

  describe('mana', () => {
    it('spends only what is affordable, leaving the pool untouched otherwise', () => {
      const vitals = vitalsWith({ maxMana: 10 })
      expect(vitals.spend(4)).toBe(true)
      expect(vitals.mana).toBe(6)
      expect(vitals.spend(7)).toBe(false)
      expect(vitals.mana).toBe(6)
      expect(vitals.spend(-1)).toBe(false)
      expect(vitals.mana).toBe(6)
    })

    it('spends the exact remaining mana', () => {
      const vitals = vitalsWith({ maxMana: 10 })
      expect(vitals.spend(10)).toBe(true)
      expect(vitals.mana).toBe(0)
    })

    it('depleteMana drops mana to zero', () => {
      const vitals = vitalsWith({ maxMana: 10 })
      vitals.spend(3)
      vitals.depleteMana()
      expect(vitals.mana).toBe(0)
    })

    it('does not regenerate before the delay passes', () => {
      const vitals = vitalsWith({ maxMana: 10, manaRegenDelay: 0.4, manaRegenPerSecond: 12 })
      vitals.spend(10)

      vitals.fixedUpdate(STEP)
      expect(vitals.mana).toBe(0)
      vitals.fixedUpdate(0.3)
      expect(vitals.mana).toBe(0)
    })

    it('regenerates at the configured rate once the delay has passed', () => {
      const vitals = vitalsWith({ maxMana: 10, manaRegenDelay: 0.4, manaRegenPerSecond: 12 })
      vitals.spend(10)

      vitals.fixedUpdate(0.3)
      expect(vitals.mana).toBe(0) // still inside the delay
      vitals.fixedUpdate(0.1) // the delay is reached during this step
      expect(vitals.mana).toBeCloseTo(1.2, 6) // and regeneration starts right away
      vitals.fixedUpdate(0.5)
      expect(vitals.mana).toBeCloseTo(7.2, 6)
      vitals.fixedUpdate(1)
      expect(vitals.mana).toBe(10) // clamped at the cap
    })

    it('restarts the delay on every spend, so an active hold never regenerates', () => {
      const vitals = vitalsWith({ maxMana: 10, manaRegenDelay: 0.4, manaRegenPerSecond: 12 })
      vitals.spend(6) // mana 4; the remaining upkeep spends stand in for a held block

      vitals.fixedUpdate(0.3)
      vitals.spend(0.05)
      vitals.fixedUpdate(0.3)
      expect(vitals.mana).toBeCloseTo(3.95, 6) // 0.6 s passed, but only 0.3 s since the last spend

      vitals.fixedUpdate(0.1)
      expect(vitals.mana).toBeCloseTo(5.15, 6)
    })

    it('does not accumulate time while the pool is full', () => {
      const vitals = vitalsWith({ maxMana: 10 })
      vitals.fixedUpdate(10)
      expect(vitals.mana).toBe(10)
    })
  })

  it('reset restores both pools and the regen delay', () => {
    const vitals = vitalsWith({ maxMana: 10, manaRegenDelay: 0.4, manaRegenPerSecond: 12 })
    vitals.damage(40, 'fall')
    vitals.spend(8)
    vitals.fixedUpdate(0.3)
    vitals.reset()

    expect(vitals.health).toBe(100)
    expect(vitals.mana).toBe(10)
    // The delay restarts from scratch: 0.3 s of steps does not regenerate.
    vitals.spend(10)
    vitals.fixedUpdate(0.3)
    expect(vitals.mana).toBe(0)
  })
})
