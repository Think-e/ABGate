import * as THREE from 'three'

export interface GameEvents {
  'player:spawn': { position: THREE.Vector3 }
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
