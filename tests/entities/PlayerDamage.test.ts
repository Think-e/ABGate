import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import type { DamageConfig } from '../../src/config/damage'
import { damageConfig } from '../../src/config/damage'
import { resolveLevelTuning } from '../../src/config/level'
import type { DamageSource } from '../../src/core/EventSystem'
import { eventBus } from '../../src/core/EventSystem'
import { PlayerDamage } from '../../src/entities/PlayerDamage'
import { PlayerVitals } from '../../src/entities/PlayerVitals'

/**
 * Fresh rules on fresh pools running custom damage numbers: `applyTuning`
 * with a resolved set — the same path a level load takes.
 */
function rulesWith(tuning: Partial<DamageConfig>): { vitals: PlayerVitals; rules: PlayerDamage } {
  const vitals = new PlayerVitals()
  const rules = new PlayerDamage(vitals)
  rules.applyTuning(resolveLevelTuning({ tuning: { damage: tuning } }))
  return { vitals, rules }
}

interface DamageRecord {
  amount: number
  health: number
  source: DamageSource
}

let damages: DamageRecord[]
let unsubscribeDamaged: () => void

beforeEach(() => {
  damages = []
  unsubscribeDamaged = eventBus.on('player:damaged', (payload) => damages.push({ ...payload }))
})

afterEach(() => {
  unsubscribeDamaged()
})

describe('PlayerDamage', () => {
  it('leaves a landing inside the safe height free', () => {
    const vitals = new PlayerVitals()
    const rules = new PlayerDamage(vitals)

    rules.applyFall(damageConfig.safeFallHeight)
    rules.applyFall(1)

    expect(vitals.health).toBe(100)
    expect(damages).toEqual([])
  })

  it('deducts a landing by the distance beyond the safe height', () => {
    const { vitals, rules } = rulesWith({})

    rules.applyFall(damageConfig.safeFallHeight + 1.5)

    // 1.5 m beyond the safe height, at the default 15 per meter.
    const amount = 1.5 * damageConfig.fallDamagePerMeter
    expect(vitals.health).toBeCloseTo(100 - amount, 6)
    expect(damages).toEqual([{ amount, health: vitals.health, source: 'fall' }])
  })

  it('leaves a head impact below the threshold at zero cost', () => {
    const { vitals, rules } = rulesWith({})

    rules.applyHeadImpact(damageConfig.headImpactMinSpeed - 0.1)

    expect(vitals.health).toBe(100)
    expect(damages).toEqual([])
  })

  it('deducts a head impact at the threshold and above by the whole speed', () => {
    const { vitals, rules } = rulesWith({})

    rules.applyHeadImpact(damageConfig.headImpactMinSpeed)
    expect(vitals.health).toBe(
      100 - damageConfig.headImpactMinSpeed * damageConfig.headImpactDamagePerSpeed,
    )

    rules.applyHeadImpact(10)
    expect(vitals.health).toBe(
      100 -
        damageConfig.headImpactMinSpeed * damageConfig.headImpactDamagePerSpeed -
        10 * damageConfig.headImpactDamagePerSpeed,
    )
    expect(damages.map(({ source }) => source)).toEqual(['headImpact', 'headImpact'])
  })

  it('drains the pool on a fall death and takes nothing further once dead', () => {
    const { vitals, rules } = rulesWith({})

    vitals.damage(30, 'headImpact')
    rules.applyFallDeath()
    rules.applyFall(10)
    rules.applyFallDeath()

    expect(vitals.health).toBe(0)
    expect(vitals.isDead).toBe(true)
    expect(damages).toEqual([
      { amount: 30, health: 70, source: 'headImpact' },
      { amount: 70, health: 0, source: 'fall' },
    ])
  })

  it('applyTuning swaps the numbers wholesale; re-applying is idempotent', () => {
    const { vitals, rules } = rulesWith({ safeFallHeight: 1, fallDamagePerMeter: 20 })
    rules.applyTuning(
      resolveLevelTuning({ tuning: { damage: { safeFallHeight: 1, fallDamagePerMeter: 20 } } }),
    )

    rules.applyFall(2) // 1 m beyond the tuned safe height
    expect(vitals.health).toBe(80)

    // The head-impact rule was not part of the override, so the default
    // numbers still govern it; the pool clamps at zero.
    rules.applyHeadImpact(100)
    expect(vitals.health).toBe(0)
    expect(damages).toEqual([
      { amount: 20, health: 80, source: 'fall' },
      { amount: 80, health: 0, source: 'headImpact' },
    ])
  })

  it('hands sink damage straight to the pool, scaled by its source', () => {
    const { vitals, rules } = rulesWith({})

    rules.damage(0.5, 'searchlight')

    expect(vitals.health).toBe(99.5)
    expect(damages).toEqual([{ amount: 0.5, health: 99.5, source: 'searchlight' }])
  })
})
