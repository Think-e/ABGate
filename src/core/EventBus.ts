import type * as THREE from 'three'

/**
 * Where a health deduction came from. Declared in core (the bottom layer) so
 * both the simulating systems and the UI can reference it without a cycle.
 */
export type DamageSource = 'fall' | 'headImpact' | 'searchlight'

/**
 * Game flow phases, owned by `GameSession`. Declared in core like
 * `DamageSource` so the UI can listen without importing the session. `manual`
 * is the user manual laid over the flow: it pauses like the menu and returns
 * to the state it was opened from.
 */
export type GameFlowState = 'menu' | 'playing' | 'manual' | 'cleared'

/**
 * Per-step feedback of the held-block manipulations that run while a key is
 * held (rotation, keyboard carry). Shared by `manipulation:rotated` and
 * `manipulation:moved`; the position is the held block's live simulation
 * position.
 */
export interface ManipulationStepFeedback {
  /** The held block's live simulation position; not retained by subscribers. */
  position: THREE.Vector3
  /** The held block's full volume in m³. */
  volume: number
  /** What this step actually applied: radians turned, or meters moved. */
  applied: number
  /** Whether the step was fully stopped by an obstruction (nothing applied). */
  blocked: boolean
}

/**
 * Event names read as past tense — `player:landed` means the landing already
 * happened (irregular forms included: in `player:hitWall`, "hit" is past
 * tense). Two deliberate exceptions: a progressive name marks an event raised
 * before its action, so listeners can still react (only `world:unloading`
 * today), and `input:*` keeps the DOM event names it forwards.
 */
export interface GameEvents {
  'player:spawned': { position: THREE.Vector3 }
  /**
   * The character transitioned from airborne to grounded; fall damage is
   * derived from `fallDistance`.
   */
  'player:landed': { fallDistance: number }
  /**
   * A wall removed more than the impact threshold of speed this step; raised
   * once per impact — a held key pressing into the wall keeps removing only a
   * damped residue, below the threshold, so it does not re-raise this. The
   * payload is the removed speed beyond that threshold: the amount both
   * reactions (camera shake, impact sound) scale with.
   */
  'player:hitWall': { excessSpeed: number }
  /**
   * The character launched into a jump this fixed step. Buffered jumps
   * (pressed slightly before landing) and coyote jumps (pressed shortly after
   * leaving ground) count; a press that never finds ground does not.
   */
  'player:jumped': Record<string, never>
  /** Health was deducted; `health` is the remaining value after the deduction. */
  'player:damaged': { amount: number; health: number; source: DamageSource }
  /** Health reached zero; raised once per death. */
  'player:died': Record<string, never>
  /**
   * A free block was taken into the hold. `volume` is the block's full
   * volume in m³. The payloads of the manipulation events reuse one scratch
   * object per event, so subscribers must read them in the handler and never
   * retain references.
   */
  'manipulation:selected': { position: THREE.Vector3; volume: number }
  /** One stretch notch was committed; `amount` is the signed meters applied. */
  'manipulation:stretched': { position: THREE.Vector3; volume: number; amount: number }
  /**
   * Raised every fixed step while a rotation key is held and affordable:
   * `applied` is the radians actually turned this step, `blocked` is whether
   * none was (the block is pressed against a neighbor or the character).
   */
  'manipulation:rotated': ManipulationStepFeedback
  /** Same contract as `rotated`, for the arrow-key carry: `applied` is meters. */
  'manipulation:moved': ManipulationStepFeedback
  /**
   * The level is about to be unloaded. Sent before anything is cleared, so
   * listeners can still release blocks into the level they belong to.
   */
  'world:unloading': Record<string, never>
  /**
   * A level finished loading. Sent after `World.currentLevel` is updated, so
   * listeners can apply level-scoped numbers to the level they belong to.
   */
  'world:loaded': Record<string, never>
  /**
   * The game flow entered `state`, leaving `previous`. The initial state is
   * never announced, so `previous` is always a real state.
   */
  'game:stateChanged': { state: GameFlowState; previous: GameFlowState }
  /**
   * A fresh run started: the level was loaded, the character respawned, both
   * pools refilled, and the statistics zeroed. Sent unconditionally at the end
   * of every `GameSession.startLevel`, including restarts that leave the flow
   * state at `playing` (those change nothing, so `game:stateChanged` stays
   * silent). Death respawns are not a new run — the statistics survive them —
   * and announce through `player:spawned` / the world events instead.
   */
  'game:runStarted': { levelId: string; elapsedSeconds: number; deaths: number }
  'input:keyDown': { code: string }
  'input:keyUp': { code: string }
  'input:keyRepeat': { code: string }
  'input:mouseDown': { button: number }
  'input:mouseUp': { button: number }
  'input:mouseMove': { deltaX: number; deltaY: number }
  'input:wheel': { deltaY: number }
}

type StoredHandler = (payload: never) => void

export class EventBus {
  private readonly listeners = new Map<keyof GameEvents, Set<StoredHandler>>()

  /**
   * Subscribe to an event.
   * @param event The event name.
   * @param handler The function called with the event payload.
   * @returns A function that unsubscribes this handler.
   */
  on<K extends keyof GameEvents>(event: K, handler: (payload: GameEvents[K]) => void): () => void {
    let handlers = this.listeners.get(event)
    if (!handlers) {
      handlers = new Set()
      this.listeners.set(event, handlers)
    }

    handlers.add(handler)
    return () => this.off(event, handler)
  }

  /**
   * Unsubscribe a handler from an event.
   * @param event The event name.
   * @param handler The handler to remove.
   */
  off<K extends keyof GameEvents>(event: K, handler: (payload: GameEvents[K]) => void): void {
    this.listeners.get(event)?.delete(handler)
  }

  /**
   * Emit an event to all of its subscribers.
   * @param event The event name.
   * @param payload The event data passed to each subscriber.
   */
  emit<K extends keyof GameEvents>(event: K, payload: GameEvents[K]): void {
    const handlers = this.listeners.get(event)
    if (!handlers) {
      return
    }

    for (const handler of [...handlers]) {
      try {
        handler(payload as never)
      } catch (error) {
        console.error(`Error in handler for event "${event}":`, error)
      }
    }
  }
}

export const eventBus = new EventBus()
