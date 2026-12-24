import type { LevelTuning } from '../../src/config/level'
import type { LevelData, LevelGoalSpec, LevelSearchlightSpec } from '../../src/world/LevelData'

/** Extras layered over the quiet base level. */
export interface MakeLevelOptions {
  /** Blocks added beside the base ground and the crate ahead of the spawn. */
  readonly blocks?: readonly LevelData['blocks'][number][]
  readonly searchlights?: readonly LevelSearchlightSpec[]
  readonly goal?: LevelGoalSpec
  readonly tuning?: LevelTuning
}

/**
 * A quiet level: flat ground and one free crate straight ahead of the spawn,
 * well inside the interaction range, so a click through the camera grabs it.
 * Everything a test wants beyond that comes in through `options`.
 */
export function makeLevel(id: string, options: MakeLevelOptions = {}): LevelData {
  return {
    id,
    name: `测试关 ${id}`,
    spawn: { position: [0, 1.15, 0], yaw: 0 },
    fallDeathY: -20,
    environment: {
      skyColor: 0x000000,
      ambientColor: 0xffffff,
      ambientIntensity: 1,
      directionalColor: 0x000000,
      directionalIntensity: 0,
      directionalPosition: [0, 1, 0],
    },
    blocks: [
      { center: [0, -0.5, 0], size: [20, 1, 20], fixed: true },
      { center: [0, 0.5, -3], size: [1, 1, 1] },
      ...(options.blocks ?? []),
    ],
    searchlights: options.searchlights ?? [],
    ...(options.goal ? { goal: options.goal } : {}),
    ...(options.tuning ? { tuning: options.tuning } : {}),
  }
}
