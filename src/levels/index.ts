import type { LevelData } from '../world/LevelData'
import { LEVEL1 } from './level1'
import { SANDBOX } from './sandbox'
import { SPIRAL } from './spiral'

export { LEVEL1 } from './level1'
export { SANDBOX } from './sandbox'
export { SPIRAL } from './spiral'

/** All selectable levels, in menu order. */
export const LEVELS: readonly LevelData[] = [LEVEL1, SANDBOX, SPIRAL]

/** Level loaded initially at startup (and the menu's backdrop). */
export const DEFAULT_LEVEL: LevelData = LEVELS[0]
