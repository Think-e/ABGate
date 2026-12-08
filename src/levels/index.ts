import type { LevelData } from '../world/LevelData'
import { SANDBOX_LEVEL } from './sandbox'

export { SANDBOX_LEVEL } from './sandbox'

/** All selectable levels, in menu order. */
export const LEVELS: readonly LevelData[] = [SANDBOX_LEVEL]

/** Level loaded initially at startup. */
export const DEFAULT_LEVEL: LevelData = LEVELS[0]

/** Look up a registered level by its stable id. */
export function findLevelById(id: string): LevelData | undefined {
  return LEVELS.find((level) => level.id === id)
}
