/**
 * Gameplay and rendering constants, grouped by the system they shape: one
 * file per category, each exporting its defaults as a read-only object.
 * Consumers import only the category they need, directly from its file.
 */
export { engineConfig } from './engine'
export type { EngineConfig } from './engine'
export { cameraConfig } from './camera'
export type { CameraConfig, ViewMode } from './camera'
export { playerConfig } from './player'
export type { PlayerConfig } from './player'
export { vitalsConfig } from './vitals'
export type { VitalsConfig } from './vitals'
export { damageConfig } from './damage'
export type { DamageConfig } from './damage'
export { manipulationConfig } from './manipulation'
export type { ManipulationConfig } from './manipulation'
export { searchlightsConfig } from './searchlights'
export type { SearchlightsConfig } from './searchlights'
export { physicsConfig } from './physics'
export type { PhysicsConfig } from './physics'
export { worldConfig } from './world'
export type { WorldConfig } from './world'
export { uiConfig } from './ui'
export type { UiConfig } from './ui'
export { audioConfig } from './audio'
export type { AudioConfig, AudioClip, AudioBus } from './audio'
export { resolveLevelTuning } from './level'
export type { LevelTuning, ResolvedLevelTuning } from './level'
