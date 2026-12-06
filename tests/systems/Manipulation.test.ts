// @vitest-environment happy-dom
import * as THREE from 'three'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { input, MouseButton } from '../../src/core/InputManager'
import { Manipulation } from '../../src/systems/Manipulation'
import { PhysicsWorld } from '../../src/systems/Physics'
import { Player } from '../../src/entities/Player'
import { FakeLoopHost } from '../helpers/FakeLoopHost'
import { mouse, press, release } from '../helpers/inputEvents'

const STEP = 1 / 60
// The window's center in client pixels: with the pointer here, the pick ray
// leaves the camera straight through its look-at point.
const CENTER_X = 512
const CENTER_Y = 384

let host: FakeLoopHost
let physics: PhysicsWorld
let player: Player
let manipulation: Manipulation
let target: ReturnType<PhysicsWorld['addBlock']>

beforeEach(() => {
  input.init(document.createElement('canvas'))
  host = new FakeLoopHost()
  physics = new PhysicsWorld()
  physics.addBlock({
    center: new THREE.Vector3(0, -0.5, 0),
    size: new THREE.Vector3(10, 1, 10),
    fixed: true,
  })
  target = physics.addBlock({
    center: new THREE.Vector3(0, 0.5, -5),
    size: new THREE.Vector3(1.5, 1, 1.5),
  })

  player = new Player(host.asEngine(), physics)
  player.spawn()
  manipulation = new Manipulation(host.asEngine(), physics, player)
  host.step(0.5)

  // Look straight at the target from above the player, pointer centered.
  host.getCamera().position.set(0, 2, 0)
  host.getCamera().lookAt(target.position)
  mouse('mousemove', { clientX: CENTER_X, clientY: CENTER_Y })
  host.render()
})

afterEach(() => {
  manipulation.dispose()
  player.dispose()
  input.dispose()
})

/** Dispatch a left click at the pointer's current position. */
function click(): void {
  mouse('mousedown', { button: MouseButton.Left, clientX: CENTER_X, clientY: CENTER_Y })
  mouse('mouseup', { button: MouseButton.Left, clientX: CENTER_X, clientY: CENTER_Y })
}

/** Send one wheel notch; negative deltaY is the scroll-up direction. */
function wheel(deltaY: number): void {
  window.dispatchEvent(new WheelEvent('wheel', { deltaY }))
}

describe('Manipulation', () => {
  it('hovers the free block under the pointer', () => {
    expect(manipulation.hoveredBlock).toBe(target)
  })

  it('selects on a click and deselects on a second click', () => {
    click()
    expect(manipulation.selectedBlock).toBe(target)
    expect(manipulation.axis).toBe('z') // the block lies straight ahead

    click()
    expect(manipulation.selectedBlock).toBeNull()
  })

  it('stretches along the chosen axis per wheel notch', () => {
    click()
    wheel(-120) // scroll up: grow
    host.step(STEP)

    expect(target.halfExtents.z).toBeCloseTo(1)
    expect(target.halfExtents.x).toBeCloseTo(0.75)
    expect(target.halfExtents.y).toBeCloseTo(0.5)

    wheel(120) // scroll down: shrink back
    host.step(STEP)
    expect(target.halfExtents.z).toBeCloseTo(0.75)
  })

  it('anchors vertical stretches at the bottom face', () => {
    click()
    press('KeyX') // z -> y
    release('KeyX')
    expect(manipulation.axis).toBe('y')

    wheel(-120)
    host.step(STEP)

    expect(target.halfExtents.y).toBeCloseTo(0.75)
    // Bottom stays at y = 0, so the center rises by the full stretch.
    expect(target.position.y).toBeCloseTo(0.75)
  })

  it('grows past the next horizontal axis when X is pressed twice', () => {
    click()
    press('KeyX')
    release('KeyX')
    press('KeyX')
    release('KeyX')
    expect(manipulation.axis).toBe('x')

    wheel(-120)
    host.step(STEP)
    expect(target.halfExtents.x).toBeCloseTo(1)
  })

  it('clamps stretch to the half-extent limits', () => {
    click()
    press('KeyX')
    release('KeyX')
    press('KeyX')
    release('KeyX') // stretch along x: away from the character standing at z = 0
    for (let i = 0; i < 40; i++) {
      wheel(-120) // 40 notches × 0.25 m = 10 m, beyond the 12 m size cap
    }
    host.step(STEP)

    expect(target.halfExtents.x).toBeCloseTo(6)
  })

  it('stops stretching against a neighboring block', () => {
    physics.addBlock({
      center: new THREE.Vector3(0, 0.5, -7.25),
      size: new THREE.Vector3(1.5, 1, 1.5),
    })
    click()
    for (let i = 0; i < 40; i++) {
      wheel(-120)
    }
    host.step(STEP)

    // The footprint grows until its face touches the neighbor (faces touching
    // are allowed; overlap is not): center z = -5, the neighbor's near face is
    // at z = -6.5, so the half extent stops at 1.5. The exact boundary sits on
    // a sub-step edge, so allow one sub-step of slack.
    expect(target.halfExtents.z).toBeCloseTo(1.5, 1)
    expect(target.halfExtents.z).toBeLessThan(1.6)
    expect(physics.checkInvariants()).toEqual([])
  })

  it('stops stretching against the character', () => {
    click()
    for (let i = 0; i < 100; i++) {
      wheel(-120)
    }
    host.step(STEP)

    // The near edge stops half a radius short of the character's center:
    // center z = -5, half extent 4.5 puts the edge at z = -0.5.
    expect(target.halfExtents.z).toBeCloseTo(4.5)
  })

  it('does not select a pressed block', () => {
    // Stack a second block on top; the lower one is no longer operable.
    const top = physics.addBlock({
      center: new THREE.Vector3(0, 1.5, -5),
      size: new THREE.Vector3(1.5, 1, 1.5),
    })

    // Aim low enough to pass under the top block and hit the pressed one.
    host.getCamera().position.set(0, 0.8, 0)
    host.getCamera().lookAt(target.position)
    host.render()
    expect(manipulation.hoveredBlock).toBe(target)

    click()
    expect(manipulation.selectedBlock).toBeNull()

    // The top block itself is operable.
    host.getCamera().position.set(0, 2.5, 0)
    host.getCamera().lookAt(top.position)
    host.render()
    click()
    expect(manipulation.selectedBlock).toBe(top)
  })

  it('ignores wheel input while nothing is selected', () => {
    wheel(-120)
    host.step(STEP)

    expect(target.halfExtents.z).toBeCloseTo(0.75)
  })

  it('grows a stacked block to the vertical cap without float noise stalling it', () => {
    // Regression: a block resting face-to-face on another once stopped after
    // ~1 m of vertical growth, because the touching pair's separation tie
    // flipped to "overlap" on rounding.
    const base = physics.addBlock({
      center: new THREE.Vector3(0, 0.5, -2.5),
      size: new THREE.Vector3(1.5, 1, 1.5),
    })
    const top = physics.addBlock({
      center: new THREE.Vector3(0, 1.5, -2.5),
      size: new THREE.Vector3(1.5, 1, 1.5),
    })

    // Aim straight down from above so the top block is picked, not the base.
    host.getCamera().position.set(0, 6, -2.5)
    host.getCamera().lookAt(top.position)
    mouse('mousemove', { clientX: CENTER_X, clientY: CENTER_Y })
    host.render()
    expect(manipulation.hoveredBlock).toBe(top)
    click()
    expect(manipulation.selectedBlock).toBe(top)

    press('KeyX') // default horizontal axis -> vertical
    release('KeyX')
    for (let i = 0; i < 40; i++) {
      wheel(-120)
    }
    host.step(STEP)

    expect(top.halfExtents.y).toBeCloseTo(6)
    expect(top.position.y - top.halfExtents.y).toBeCloseTo(1) // bottom stayed put
    expect(base.halfExtents.y).toBeCloseTo(0.5)
    expect(physics.checkInvariants()).toEqual([])
  })

  it('unsubscribe from everything on dispose()', () => {
    const subscribers = host.subscriberCount
    manipulation.dispose()

    expect(host.subscriberCount).toBe(subscribers - 2)
  })
})
