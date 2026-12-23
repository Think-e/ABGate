// @vitest-environment happy-dom
import * as THREE from 'three'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { eventBus } from '../../src/core/EventBus'
import type { Player } from '../../src/entities/Player'
import type { PlayerRenderer } from '../../src/entities/PlayerRenderer'
import { DebugPanel } from '../../src/ui/DebugPanel'
import { FakeLoopHost } from '../helpers/FakeLoopHost'

/**
 * The panel's two player reads: the simulation velocity from `Player`, the
 * rendered position and view angles from `PlayerRenderer`. One plain object
 * stands in for both surfaces.
 */
type TargetPlayer = {
  position: THREE.Vector3
  velocity: THREE.Vector3
  facingYaw: number
  viewPitch: number
}

let host: FakeLoopHost
let player: TargetPlayer
let camera: THREE.PerspectiveCamera
let container: HTMLDivElement
let panel: DebugPanel

function fieldText(name: string): string | null {
  return container.querySelector<HTMLElement>(`[data-field="${name}"]`)?.textContent ?? null
}

beforeEach(() => {
  host = new FakeLoopHost()
  player = {
    position: new THREE.Vector3(0, 1.15, 0),
    velocity: new THREE.Vector3(),
    facingYaw: 0,
    viewPitch: Math.atan2(3, 6),
  }
  camera = new THREE.PerspectiveCamera()
  camera.position.set(0, 4.15, 6)
  container = document.createElement('div')
  document.body.appendChild(container)

  panel = new DebugPanel(
    player as unknown as Player,
    player as unknown as PlayerRenderer,
    camera,
    container,
  )
  // The panel takes no engine: its per-frame update is driven by the
  // composition root's pipeline, which the test stands in for.
  host.onUpdate((deltaTime) => panel.update(deltaTime))
})

afterEach(() => {
  panel.dispose()
  container.remove()
})

describe('DebugPanel', () => {
  it('mounts in the container and displays initial player and camera metrics', () => {
    expect(container.querySelector('.debug-panel')).not.toBeNull()
    expect(fieldText('fps')).toBe('--')
    expect(fieldText('pos')).toBe('0.00, 1.15, 0.00')
    expect(fieldText('vel')).toBe('0.00, 0.00, 0.00')
    expect(fieldText('yaw')).toBe('0.0°')
    expect(fieldText('pitch')).toBe('26.6°')
    expect(fieldText('cam')).toBe('0.00, 4.15, 6.00')
  })

  it('updates velocity, coordinates, yaw, pitch, and camera position on each frame', () => {
    player.position.set(-2.5, 3.126, 4.004)
    player.velocity.set(5, -3, 0.004)
    player.facingYaw = -Math.PI / 2
    player.viewPitch = THREE.MathUtils.degToRad(-30)
    camera.position.set(-8.5, 1.25, 4)

    host.render(0, 1 / 60)

    expect(fieldText('pos')).toBe('-2.50, 3.13, 4.00')
    expect(fieldText('vel')).toBe('5.00, -3.00, 0.00')
    expect(fieldText('yaw')).toBe('-90.0°')
    expect(fieldText('pitch')).toBe('-30.0°')
    expect(fieldText('cam')).toBe('-8.50, 1.25, 4.00')
  })

  it('avoids displaying signed negative zero for near-zero values', () => {
    player.position.set(-0.0001, -0, 0)
    player.facingYaw = THREE.MathUtils.degToRad(-0.01)
    player.viewPitch = -0
    camera.position.set(-0.001, 0, -0.004)

    host.render(0, 1 / 60)

    expect(fieldText('pos')).toBe('0.00, 0.00, 0.00')
    expect(fieldText('yaw')).toBe('0.0°')
    expect(fieldText('pitch')).toBe('0.0°')
    expect(fieldText('cam')).toBe('0.00, 0.00, 0.00')
  })

  it('averages frame times into real-time FPS over the sampling window', () => {
    // 15 frames at 60 FPS cover ~0.25s; a 16th guarantees crossing the 0.25s threshold
    // regardless of floating-point rounding.
    for (let i = 0; i < 16; i++) {
      host.render(0, 1 / 60)
    }
    expect(fieldText('fps')).toBe('60')

    // Subsequent window at 30 FPS updates the readout to 30.
    for (let i = 0; i < 8; i++) {
      host.render(0, 1 / 30)
    }
    expect(fieldText('fps')).toBe('30')
  })

  it('ignores non-positive or non-finite frame deltas when measuring FPS', () => {
    host.render(0, 0)
    host.render(0, -0.5)
    host.render(0, Number.NaN)
    host.render(0, Number.POSITIVE_INFINITY)

    expect(fieldText('fps')).toBe('--')
  })

  it('removes its DOM node on dispose() and is safe to repeat', () => {
    panel.dispose()
    panel.dispose()

    expect(container.querySelector('.debug-panel')).toBeNull()
  })

  it('toggles visibility when F3 is pressed and ignores other keys', () => {
    const panelRoot = container.querySelector('.debug-panel') as HTMLElement

    eventBus.emit('input:keyDown', { code: 'F4' })
    expect(panelRoot.classList.contains('debug-panel--hidden')).toBe(false)

    eventBus.emit('input:keyDown', { code: 'F3' })
    expect(panelRoot.classList.contains('debug-panel--hidden')).toBe(true)

    eventBus.emit('input:keyDown', { code: 'F3' })
    expect(panelRoot.classList.contains('debug-panel--hidden')).toBe(false)
  })

  it('skips frame updates while hidden and refreshes once shown again', () => {
    eventBus.emit('input:keyDown', { code: 'F3' })

    player.position.set(9, 9, 9)
    host.render(0, 1 / 60)
    expect(fieldText('pos')).toBe('0.00, 1.15, 0.00')

    eventBus.emit('input:keyDown', { code: 'F3' })
    host.render(0, 1 / 60)
    expect(fieldText('pos')).toBe('9.00, 9.00, 9.00')
  })

  it('stops listening for the toggle key after dispose()', () => {
    const panelRoot = container.querySelector('.debug-panel') as HTMLElement

    panel.dispose()
    eventBus.emit('input:keyDown', { code: 'F3' })

    expect(panelRoot.classList.contains('debug-panel--hidden')).toBe(false)
  })
})
