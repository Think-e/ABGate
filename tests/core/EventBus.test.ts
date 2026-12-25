import * as THREE from 'three'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { EventBus } from '../../src/core/EventBus'

/** Local stand-in catalog: the class is generic; the catalog is the caller's. */
interface TestEvents {
  'input:keyDown': { code: string }
  'input:keyUp': { code: string }
  'input:keyRepeat': { code: string }
  'input:mouseDown': { button: number }
  'player:spawned': { position: THREE.Vector3 }
}

describe('EventBus', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('passes the payload to every subscriber of the event', () => {
    const bus = new EventBus<TestEvents>()
    const received: string[] = []
    bus.on('input:keyDown', ({ code }) => received.push(`a:${code}`))
    bus.on('input:keyDown', ({ code }) => received.push(`b:${code}`))
    bus.on('input:keyUp', ({ code }) => received.push(`keyUp:${code}`))

    bus.emit('input:keyDown', { code: 'KeyW' })

    expect(received).toEqual(['a:KeyW', 'b:KeyW'])
  })

  it('unsubscribes through the returned function and through off()', () => {
    const bus = new EventBus<TestEvents>()
    const handler = vi.fn()
    const unsubscribe = bus.on('player:spawned', handler)

    unsubscribe()
    bus.emit('player:spawned', { position: new THREE.Vector3() })
    expect(handler).not.toHaveBeenCalled()

    bus.on('player:spawned', handler)
    bus.off('player:spawned', handler)
    bus.emit('player:spawned', { position: new THREE.Vector3() })
    expect(handler).not.toHaveBeenCalled()
  })

  it('registers the same handler only once', () => {
    const bus = new EventBus<TestEvents>()
    const handler = vi.fn()
    bus.on('input:keyDown', handler)
    bus.on('input:keyDown', handler)

    bus.emit('input:keyDown', { code: 'Space' })

    expect(handler).toHaveBeenCalledTimes(1)
  })

  it('does not call a handler that another handler added mid-emit', () => {
    const bus = new EventBus<TestEvents>()
    const late = vi.fn()
    bus.on('input:keyDown', () => bus.on('input:keyDown', late))

    bus.emit('input:keyDown', { code: 'Space' })
    expect(late).not.toHaveBeenCalled()

    bus.emit('input:keyDown', { code: 'Space' })
    expect(late).toHaveBeenCalledTimes(1)
  })

  it('keeps notifying subscribers after one of them throws', () => {
    const bus = new EventBus<TestEvents>()
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
    const after = vi.fn()
    bus.on('input:keyDown', () => {
      throw new Error('boom')
    })
    bus.on('input:keyDown', after)

    bus.emit('input:keyDown', { code: 'Space' })

    expect(after).toHaveBeenCalledExactlyOnceWith({ code: 'Space' })
    expect(consoleError).toHaveBeenCalledTimes(1)
  })

  it('emitting an event nobody listens to does nothing', () => {
    const bus = new EventBus<TestEvents>()
    expect(() => bus.emit('input:mouseDown', { button: 0 })).not.toThrow()
  })
})
