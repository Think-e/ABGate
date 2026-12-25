type StoredHandler = (payload: never) => void

/**
 * Typed publish/subscribe machinery. The event catalog is the type argument —
 * core owns none of the game's catalog. Each owner layer declares its own
 * slice (`InputEvents` beside the input manager, `PlayerEvents` and
 * `ManipulationEvents` in entities, `WorldEvents` in world, `SessionEvents`
 * in session), and `src/events.ts` above the layers intersects them into
 * `GameEvents` and holds the shared `eventBus` instance.
 */
export class EventBus<TEvents extends object> {
  private readonly listeners = new Map<keyof TEvents, Set<StoredHandler>>()

  /**
   * Subscribe to an event.
   * @param event The event name.
   * @param handler The function called with the event payload.
   * @returns A function that unsubscribes this handler.
   */
  on<K extends keyof TEvents>(event: K, handler: (payload: TEvents[K]) => void): () => void {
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
  off<K extends keyof TEvents>(event: K, handler: (payload: TEvents[K]) => void): void {
    this.listeners.get(event)?.delete(handler)
  }

  /**
   * Emit an event to all of its subscribers.
   * @param event The event name.
   * @param payload The event data passed to each subscriber.
   */
  emit<K extends keyof TEvents>(event: K, payload: TEvents[K]): void {
    const handlers = this.listeners.get(event)
    if (!handlers) {
      return
    }

    for (const handler of [...handlers]) {
      try {
        handler(payload as never)
      } catch (error) {
        console.error(`Error in handler for event "${String(event)}":`, error)
      }
    }
  }
}
