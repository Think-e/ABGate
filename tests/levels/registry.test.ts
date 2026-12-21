import { describe, expect, it } from 'vitest'

import { LEVELS } from '../../src/levels'

describe('the level registry', () => {
  it('gives every level a fixed block, so its scene has a base that cannot settle out from under the tower', () => {
    for (const level of LEVELS) {
      expect(
        level.blocks.some((block) => block.fixed === true),
        `${level.id}: every block is player-operable, so the whole scene settles as one dynamic pile on load`,
      ).toBe(true)
    }
  })
})
