import type { LevelData } from '../world/LevelData'
import { LEVEL1_LEVEL } from './level1'
import { SANDBOX_LEVEL } from './sandbox'

export { LEVEL1_LEVEL } from './level1'
export { SANDBOX_LEVEL } from './sandbox'

/** All selectable levels, in menu order. */
export const LEVELS: readonly LevelData[] = [LEVEL1_LEVEL, SANDBOX_LEVEL]

/** Level loaded initially at startup (and the menu's backdrop). */
export const DEFAULT_LEVEL: LevelData = LEVELS[0]
