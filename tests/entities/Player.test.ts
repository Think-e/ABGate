// @vitest-environment happy-dom
import * as THREE from 'three'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { eventBus } from '../../src/core/EventSystem'
import { input, MouseButton } from '../../src/core/InputManager'
import { Player } from '../../src/entities/Player'
import { PhysicsWorld } from '../../src/systems/Physics'
import { FakeLoopHost } from '../helpers/FakeLoopHost'
import { mouse, press, release } from '../helpers/inputEvents'

const STEP = 1 / 60
// Radians of view angle per pixel of right-drag, matching the player's sensitivity.
const MOUSE_SENSITIVITY = 0.005
// The player's rest height on ground with its top at y = 0, and roughly the
// height a jump reaches from there.
const REST_HEIGHT = 1.15
const JUMP_APEX = 2.29

const GROUND = { center: new THREE.Vector3(0, -5, 0), size: new THREE.Vector3(50, 10, 50) }
// Ground that ends 1.5 m ahead of the spawn point.
const LEDGE = { center: new THREE.Vector3(0, -0.5, 1.5), size: new THREE.Vector3(4, 1, 5) }

let host: FakeLoopHost
let player: Player
// The player no longer subscribes to the loop itself; its step is driven by
// the composition root's pipeline, which the tests mirror here.
let unsubscribePlayerStep: () => void

/** Spawn the player on a world made of the given solids, and let it settle. */
function spawnOn(...solids: Array<{ center: THREE.Vector3; size: THREE.Vector3 }>): void {
  const physics = new PhysicsWorld()
  for (const solid of solids) {
    physics.addBlock({ center: solid.center, size: solid.size, fixed: true })
  }
  player = new Player(host.asEngine(), physics)
  unsubscribePlayerStep = host.onFixedUpdate((deltaTime) => player.fixedUpdate(deltaTime))
  player.spawn()
  host.step(0.5)
}

/** Press jump for the step it takes effect on, then release it. */
function jump(): void {
  press('Space')
  host.step(STEP)
  release('Space')
}

/** Highest rendered height the player reaches over the next `seconds`. */
function peakHeight(seconds: number): number {
  let peak = 0
  for (let step = 0; step < Math.round(seconds / STEP); step++) {
    host.step(STEP)
    peak = Math.max(peak, player.position.y)
  }
  return peak
}

/** Hold the forward key until the ground disappears under the player. */
function walkOffLedge(): void {
  press('KeyW')
  let steps = 0
  while (player.grounded && steps++ < 300) {
    host.step(STEP)
  }
  expect(player.grounded).toBe(false)
}

function expectPosition(x: number, y: number, z: number): void {
  expect(player.position.x).toBeCloseTo(x, 3)
  expect(player.position.y).toBeCloseTo(y, 3)
  expect(player.position.z).toBeCloseTo(z, 3)
}

beforeEach(() => {
  input.init(document.createElement('canvas'))
  host = new FakeLoopHost()
  spawnOn(GROUND)
})

afterEach(() => {
  unsubscribePlayerStep()
  player.dispose()
  input.dispose()
})

describe('Player', () => {
  it('spawns at rest on the ground', () => {
    expect(player.grounded).toBe(true)
    expectPosition(0, REST_HEIGHT, 0)
  })

  it('spawn() returns to the spawn point and announces it', () => {
    const announced: THREE.Vector3[] = []
    const unsubscribe = eventBus.on('player:spawn', ({ position }) =>
      announced.push(position.clone()),
    )
    jump()
    host.step(0.1)
    expect(player.position.y).toBeGreaterThan(REST_HEIGHT)

    player.spawn()

    unsubscribe()
    expect(announced).toEqual([new THREE.Vector3(0, REST_HEIGHT, 0)])
    host.step(STEP)
    expect(player.grounded).toBe(true)
    expectPosition(0, REST_HEIGHT, 0)
  })

  it('spawn(position, yaw) places the player at a custom pose and resets facing', () => {
    mouse('mousedown', { button: MouseButton.Right, clientX: 0 })
    mouse('mousemove', { clientX: 120, clientY: 80 })
    host.step(1)
    mouse('mouseup', { button: MouseButton.Right, clientX: 120 })

    const target = new THREE.Vector3(4, REST_HEIGHT, -6)
    player.spawn(target, Math.PI / 2)

    expectPosition(4, REST_HEIGHT, -6)
    expect(player.facingYaw).toBeCloseTo(Math.PI / 2, 5)
    expect(player.simulationYaw).toBeCloseTo(Math.PI / 2, 5)
    expect(player.viewPitch).toBeCloseTo(Math.atan2(3, 6), 5)
    expect(player.velocity.lengthSq()).toBe(0)
  })

  it('spawn() resets the view even without a yaw', () => {
    mouse('mousedown', { button: MouseButton.Right, clientX: 0 })
    mouse('mousemove', { clientX: 120, clientY: 3000 })
    host.step(1)
    expect(Math.abs(player.facingYaw)).toBeGreaterThan(0.3)
    expect(player.viewPitch).toBeGreaterThan(Math.PI / 4)

    mouse('mouseup', { button: MouseButton.Right, clientX: 120 })
    player.spawn()

    expect(player.facingYaw).toBeCloseTo(0, 5)
    expect(player.simulationYaw).toBeCloseTo(0, 5)
    expect(player.viewPitch).toBeCloseTo(Math.atan2(3, 6), 5)
  })

  it('walks forward at the move speed without leaving the ground', () => {
    press('KeyW')
    host.step(1.5) // reaches full speed
    const startZ = player.position.z
    host.step(0.5)

    expect(startZ - player.position.z).toBeCloseTo(2.5, 3)
    expectPosition(0, REST_HEIGHT, startZ - 2.5)
    expect(player.grounded).toBe(true)
  })

  it('moves diagonally at the same speed', () => {
    press('KeyW')
    press('KeyD')
    host.step(1.5)
    const start = player.position.clone()
    host.step(0.5)

    const dx = player.position.x - start.x
    const dz = start.z - player.position.z
    expect(Math.hypot(dx, dz)).toBeCloseTo(2.5, 3)
    expect(dx).toBeCloseTo(dz, 3)
  })

  it('walks in the direction it faces', () => {
    // A quarter turn to the right makes the player face +X.
    mouse('mousedown', { button: MouseButton.Right, clientX: 0 })
    mouse('mousemove', { clientX: Math.PI / 2 / MOUSE_SENSITIVITY }) // right-drag
    host.step(2)
    expect(player.facingYaw).toBeCloseTo(-Math.PI / 2, 3)

    press('KeyW')
    host.step(1.5)
    const start = player.position.clone()
    host.step(0.5)

    expect(player.position.x - start.x).toBeCloseTo(2.5, 3)
    expect(Math.abs(player.position.z - start.z)).toBeLessThan(0.01)
  })

  it('turns the view only while the right mouse button is held', () => {
    mouse('mousedown', { button: MouseButton.Left, clientX: 0 })
    mouse('mousemove', { clientX: 100 }) // left-drag
    host.step(2)
    expect(player.facingYaw).toBeCloseTo(0, 3)

    mouse('mouseup', { button: MouseButton.Left, clientX: 100 })
    mouse('mousemove', { clientX: 200 }) // no button
    host.step(2)
    expect(player.facingYaw).toBeCloseTo(0, 3)

    mouse('mousedown', { button: MouseButton.Right, clientX: 200 })
    mouse('mousemove', { clientX: 300 }) // right-drag by 100 px
    host.step(2)
    expect(player.facingYaw).toBeCloseTo(-100 * MOUSE_SENSITIVITY, 3)
  })

  it('clamps the view pitch', () => {
    mouse('mousedown', { button: MouseButton.Right })
    mouse('mousemove', { clientY: -1000 })
    host.step(2)
    expect(player.viewPitch).toBeCloseTo(THREE.MathUtils.degToRad(-30), 3)

    mouse('mousemove', { clientY: 3000 })
    host.step(2)
    expect(player.viewPitch).toBeCloseTo(THREE.MathUtils.degToRad(60), 3)
  })

  it('wraps the view yaw into [-180°, 180°) while turning continuously', () => {
    // 1000 px of left-drag adds 5 rad of yaw — past the ±180° wrap point.
    mouse('mousedown', { button: MouseButton.Right, clientX: 0 })
    mouse('mousemove', { clientX: -1000 })
    host.step(2)

    expect(Math.abs(player.facingYaw)).toBeLessThanOrEqual(Math.PI)
    // 5 rad lands at its two-pi-shorter equivalent.
    expect(player.facingYaw).toBeCloseTo(5 - Math.PI * 2, 3)
  })

  it('turns along the short arc once the yaw target is over half a lap ahead', () => {
    mouse('mousedown', { button: MouseButton.Right, clientX: 0 })
    mouse('mousemove', { clientX: -1000 }) // target yaw 5 rad, settles at ≈ -1.283
    host.step(2)
    mouse('mousemove', { clientX: -1100 }) // target yaw 5.5 rad, still stored unwrapped
    host.step(0.1)

    // The view covers part of the 0.5 rad short arc, not the 6.3 rad long way.
    expect(player.facingYaw).toBeGreaterThan(-1.2832)
    expect(player.facingYaw).toBeLessThan(-0.7832)
  })

  it('jumps off the ground and lands back on it', () => {
    jump()
    expect(player.grounded).toBe(false)

    expect(peakHeight(1)).toBeCloseTo(JUMP_APEX, 1)

    expect(player.grounded).toBe(true)
    expectPosition(0, REST_HEIGHT, 0)
  })

  it('does not jump again in mid-air', () => {
    jump()
    host.step(0.2)
    expect(player.position.y).toBeGreaterThan(REST_HEIGHT)

    jump()

    expect(peakHeight(1)).toBeCloseTo(JUMP_APEX, 1)
    expect(player.grounded).toBe(true)
  })

  it('jumps on landing when the press came just before it', () => {
    jump()
    host.step(36 * STEP) // still 3 steps from the ground
    press('Space')

    host.step(6 * STEP) // lands, and the buffered jump fires

    expect(player.grounded).toBe(false)
    expect(peakHeight(1)).toBeCloseTo(JUMP_APEX, 1)
  })

  it('ignores a jump pressed long before landing', () => {
    jump()
    host.step(20 * STEP) // near the apex
    press('Space')
    release('Space')

    host.step(0.5) // lands long after the press expired

    expect(player.grounded).toBe(true)
    expectPosition(0, REST_HEIGHT, 0)
  })

  it('renders between the last two simulation states', () => {
    press('Space')
    host.step(STEP) // the jump's first step, rendered at alpha 0
    expect(player.position.y).toBeCloseTo(REST_HEIGHT, 3)

    host.render(0.5)
    const midway = player.position.y
    host.render(1) // the latest simulation state
    expect(midway).toBeCloseTo((REST_HEIGHT + player.position.y) / 2, 5)
  })

  it('dispose() unsubscribes from the loop and removes its model', () => {
    // Two subscriptions: the test-registered step and the player's own render sync.
    expect(host.subscriberCount).toBe(2)

    player.dispose()
    player.dispose()

    // Only the test's own step registration is left.
    expect(host.subscriberCount).toBe(1)
    expect(host.getScene().children).toHaveLength(0)
  })

  describe('after walking off a ledge', () => {
    beforeEach(() => {
      player.dispose()
      spawnOn(LEDGE)
    })

    it('still jumps shortly after leaving the ground', () => {
      walkOffLedge()

      jump()
      host.step(0.1)

      expect(player.grounded).toBe(false)
      expect(player.position.y).toBeGreaterThan(REST_HEIGHT)
    })

    it('no longer jumps once it has been falling for a while', () => {
      walkOffLedge()
      host.step(0.2)
      const before = player.position.y

      jump()
      host.step(0.1)

      expect(player.grounded).toBe(false)
      expect(player.position.y).toBeLessThan(before)
    })
  })

  describe('fall reporting', () => {
    // A 2.5 m platform to drop from, over the flat ground.
    const PLATFORM = { center: new THREE.Vector3(0, 2, 0), size: new THREE.Vector3(4, 1, 5) }

    let landedDistances: number[]
    let unsubscribeLanded: () => void

    beforeEach(() => {
      landedDistances = []
      unsubscribeLanded = eventBus.on('player:landed', ({ fallDistance }) =>
        landedDistances.push(fallDistance),
      )
    })

    afterEach(() => {
      unsubscribeLanded()
    })

    /** Spawn on the platform top, settle, and forget the settle landing. */
    function spawnOnPlatform(): void {
      player.dispose()
      spawnOn(GROUND, PLATFORM)
      player.spawn(new THREE.Vector3(0, 3.65, 0))
      host.step(0.5)
      landedDistances.length = 0
    }

    /** Keep stepping until the next grounded step reports back. */
    function waitForLanding(): void {
      let steps = 0
      while (!player.grounded && steps++ < 300) {
        host.step(STEP)
      }
      expect(player.grounded).toBe(true)
    }

    it('reports the jump arc height on a plain jump', () => {
      jump()
      waitForLanding()

      expect(landedDistances).toHaveLength(1)
      expect(landedDistances[0]).toBeGreaterThan(1.0) // the ~1.09 m jump apex
      expect(landedDistances[0]).toBeLessThan(1.2)
    })

    it('reports the platform height when walking off and landing below', () => {
      spawnOnPlatform()

      walkOffLedge()
      waitForLanding()
      release('KeyW')

      expect(landedDistances).toHaveLength(1)
      expect(landedDistances[0]).toBeCloseTo(2.5, 1)
    })

    it('adds the jump arc to a jump off the platform', () => {
      spawnOnPlatform()

      walkOffLedge()
      release('KeyW')
      jump() // inside the coyote window: the arc stacks onto the drop
      waitForLanding()

      expect(landedDistances).toHaveLength(1)
      expect(landedDistances[0]).toBeGreaterThan(3.3)
      expect(landedDistances[0]).toBeLessThan(3.7)
    })

    it('reports nothing while staying grounded', () => {
      host.step(1)
      jump()
      host.step(1) // land and keep standing

      expect(landedDistances).toHaveLength(1) // only the jump itself
    })
  })
})
