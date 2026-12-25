import { EventBus } from './core/EventBus'
import type { InputEvents } from './core/InputManager'
import type { ManipulationEvents } from './entities/Manipulation'
import type { PlayerEvents } from './entities/Player'
import type { PlayerVitalsEvents } from './entities/PlayerVitals'
import type { SessionEvents } from './session/GameSession'
import type { WorldEvents } from './world/World'

/**
 * The full domain-event catalog: one interface per emitter, intersected here,
 * above the layers so every module can name the aggregate while each slice
 * stays with the system that emits it (this file type-imports the slices, so
 * the cycle is type-level only and erased at runtime). Event names read as
 * past tense — `player:landed` means the landing already happened (irregular
 * forms included: in `player:hitWall`, "hit" is past tense). Two deliberate
 * exceptions: a progressive name marks an event raised before its action, so
 * listeners can still react (only `world:unloading` today), and `input:*`
 * keeps the DOM event names it forwards.
 */
export interface GameEvents
  extends
    InputEvents,
    PlayerEvents,
    PlayerVitalsEvents,
    ManipulationEvents,
    WorldEvents,
    SessionEvents {}

/** The one bus every module publishes and subscribes through. */
export const eventBus = new EventBus<GameEvents>()
