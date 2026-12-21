// @vitest-environment happy-dom
import * as THREE from 'three'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { eventBus } from '../../src/core/EventBus'
import { input, MouseButton } from '../../src/core/InputManager'
import type { CharacterBody, CharacterFrameState } from '../../src/entities/character/CharacterBody'
import { Player } from '../../src/entities/Player'
import { PhysicsWorld } from '../../src/systems/PhysicsWorld'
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
// The player subscribes to neither loop itself; its step and its frame are
// driven by the composition root's pipelines, which the tests mirror here.
let unsubscribePlayerStep: () => void

/** Spawn the player on a world made of the given solids, and let it settle. */
function spawnOn(...solids: Array<{ center: THREE.Vector3; size: THREE.Vector3 }>): void {
  const physics = new PhysicsWorld()
  for (const solid of solids) {
    physics.addBlock({ center: solid.center, size: solid.size, fixed: true })
  }
  player = new Player(host.asEngine(), physics)
  unsubscribePlayerStep = host.onFixedUpdate((deltaTime) => player.fixedUpdate(deltaTime))
  host.onUpdate((deltaTime) => player.update(deltaTime))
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
  while (player.isGrounded && steps++ < 300) {
    host.step(STEP)
  }
  expect(player.isGrounded).toBe(false)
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
    expect(player.isGrounded).toBe(true)
    expectPosition(0, REST_HEIGHT, 0)
  })

  it('spawn() returns to the spawn point and announces it', () => {
    const announced: THREE.Vector3[] = []
    const unsubscribe = eventBus.on('player:spawned', ({ position }) =>
      announced.push(position.clone()),
    )
    jump()
    host.step(0.1)
    expect(player.position.y).toBeGreaterThan(REST_HEIGHT)

    player.spawn()

    unsubscribe()
    expect(announced).toEqual([new THREE.Vector3(0, REST_HEIGHT, 0)])
    host.step(STEP)
    expect(player.isGrounded).toBe(true)
    expectPosition(0, REST_HEIGHT, 0)
  })

  it('spawn(position, yaw) places the player at a custom pose and resets facing', () => {
    mouse('mousedown', { button: MouseButton.right, clientX: 0 })
    mouse('mousemove', { clientX: 120, clientY: 80 })
    host.step(1)
    mouse('mouseup', { button: MouseButton.right, clientX: 120 })

    const target = new THREE.Vector3(4, REST_HEIGHT, -6)
    player.spawn(target, Math.PI / 2)

    expectPosition(4, REST_HEIGHT, -6)
    expect(player.facingYaw).toBeCloseTo(Math.PI / 2, 5)
    expect(player.simulationYaw).toBeCloseTo(Math.PI / 2, 5)
    expect(player.viewPitch).toBeCloseTo(Math.atan2(3, 6), 5)
    expect(player.velocity.lengthSq()).toBe(0)
  })

  it('spawn() resets the view even without a yaw', () => {
    mouse('mousedown', { button: MouseButton.right, clientX: 0 })
    mouse('mousemove', { clientX: 120, clientY: 3000 })
    host.step(1)
    expect(Math.abs(player.facingYaw)).toBeGreaterThan(0.3)
    expect(player.viewPitch).toBeGreaterThan(Math.PI / 4)

    mouse('mouseup', { button: MouseButton.right, clientX: 120 })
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
    expect(player.isGrounded).toBe(true)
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
    mouse('mousedown', { button: MouseButton.right, clientX: 0 })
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
    mouse('mousedown', { button: MouseButton.left, clientX: 0 })
    mouse('mousemove', { clientX: 100 }) // left-drag
    host.step(2)
    expect(player.facingYaw).toBeCloseTo(0, 3)

    mouse('mouseup', { button: MouseButton.left, clientX: 100 })
    mouse('mousemove', { clientX: 200 }) // no button
    host.step(2)
    expect(player.facingYaw).toBeCloseTo(0, 3)

    mouse('mousedown', { button: MouseButton.right, clientX: 200 })
    mouse('mousemove', { clientX: 300 }) // right-drag by 100 px
    host.step(2)
    expect(player.facingYaw).toBeCloseTo(-100 * MOUSE_SENSITIVITY, 3)
  })

  it('clamps the view pitch', () => {
    mouse('mousedown', { button: MouseButton.right })
    mouse('mousemove', { clientY: -1000 })
    host.step(2)
    expect(player.viewPitch).toBeCloseTo(THREE.MathUtils.degToRad(-30), 3)

    mouse('mousemove', { clientY: 3000 })
    host.step(2)
    expect(player.viewPitch).toBeCloseTo(THREE.MathUtils.degToRad(60), 3)
  })

  it('wraps the view yaw into [-180°, 180°) while turning continuously', () => {
    // 1000 px of left-drag adds 5 rad of yaw — past the ±180° wrap point.
    mouse('mousedown', { button: MouseButton.right, clientX: 0 })
    mouse('mousemove', { clientX: -1000 })
    host.step(2)

    expect(Math.abs(player.facingYaw)).toBeLessThanOrEqual(Math.PI)
    // 5 rad lands at its two-pi-shorter equivalent.
    expect(player.facingYaw).toBeCloseTo(5 - Math.PI * 2, 3)
  })

  it('turns along the short arc once the yaw target is over half a lap ahead', () => {
    mouse('mousedown', { button: MouseButton.right, clientX: 0 })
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
    expect(player.isGrounded).toBe(false)

    expect(peakHeight(1)).toBeCloseTo(JUMP_APEX, 1)

    expect(player.isGrounded).toBe(true)
    expectPosition(0, REST_HEIGHT, 0)
  })

  it('does not jump again in mid-air', () => {
    jump()
    host.step(0.2)
    expect(player.position.y).toBeGreaterThan(REST_HEIGHT)

    jump()

    expect(peakHeight(1)).toBeCloseTo(JUMP_APEX, 1)
    expect(player.isGrounded).toBe(true)
  })

  it('jumps on landing when the press came just before it', () => {
    jump()
    host.step(36 * STEP) // still 3 steps from the ground
    press('Space')

    host.step(6 * STEP) // lands, and the buffered jump fires

    expect(player.isGrounded).toBe(false)
    expect(peakHeight(1)).toBeCloseTo(JUMP_APEX, 1)
  })

  it('ignores a jump pressed long before landing', () => {
    jump()
    host.step(20 * STEP) // near the apex
    press('Space')
    release('Space')

    host.step(0.5) // lands long after the press expired

    expect(player.isGrounded).toBe(true)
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

  it('dispose() removes its model and leaves no subscription of its own behind', () => {
    // Both loop subscriptions are the test's registrations (step and frame):
    // the player never subscribes by itself, so its dispose leaves them be.
    expect(host.subscriberCount).toBe(2)

    player.dispose()
    player.dispose()

    expect(host.subscriberCount).toBe(2)
    expect(host.getScene().children).toHaveLength(0)
  })

  describe('jump announcement', () => {
    let jumps: number[]
    let unsubscribeJumped: () => void

    beforeEach(() => {
      jumps = []
      unsubscribeJumped = eventBus.on('player:jumped', () => jumps.push(1))
    })

    afterEach(() => {
      unsubscribeJumped()
    })

    it('announces a plain jump exactly once', () => {
      jump()
      expect(jumps).toHaveLength(1)
      host.step(0.2)
      expect(jumps).toHaveLength(1) // no repeat while airborne
    })

    it('announces a buffered jump at the moment it fires, not at the press', () => {
      jump()
      host.step(36 * STEP) // still 3 steps from the ground
      jumps.length = 0
      press('Space') // the buffered press itself is not a jump

      expect(jumps).toHaveLength(0)
      host.step(6 * STEP) // lands, and the buffered jump fires

      expect(jumps).toHaveLength(1)
    })

    it('announces a coyote jump shortly after walking off a ledge', () => {
      player.dispose()
      spawnOn(LEDGE)
      jumps.length = 0

      walkOffLedge()
      expect(jumps).toHaveLength(0) // walking off is not a jump
      jump() // inside the coyote window
      expect(jumps).toHaveLength(1)
    })

    it('does not announce a press that never finds ground', () => {
      jump()
      host.step(20 * STEP) // near the apex
      press('Space')
      release('Space')

      host.step(0.5) // lands long after the press expired

      expect(jumps).toHaveLength(1) // only the original jump
    })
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

      expect(player.isGrounded).toBe(false)
      expect(player.position.y).toBeGreaterThan(REST_HEIGHT)
    })

    it('no longer jumps once it has been falling for a while', () => {
      walkOffLedge()
      host.step(0.2)
      const before = player.position.y

      jump()
      host.step(0.1)

      expect(player.isGrounded).toBe(false)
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
      while (!player.isGrounded && steps++ < 300) {
        host.step(STEP)
      }
      expect(player.isGrounded).toBe(true)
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

  describe('wall impact reporting', () => {
    // A wall 3.5 m ahead of the spawn (the player faces -Z), tall enough to
    // block the whole body and wide enough that sliding stays on it. Far
    // enough that walking speed has finished its ramp before the impact.
    const WALL = { center: new THREE.Vector3(0, 0.5, -4), size: new THREE.Vector3(6, 3, 1) }

    it('fires player:hitWall once on the impact, not while pushing along it', () => {
      spawnOn(GROUND, WALL)
      const excessSpeeds: number[] = []
      const unsubscribe = eventBus.on('player:hitWall', ({ excessSpeed }) =>
        excessSpeeds.push(excessSpeed),
      )

      press('KeyW')
      host.step(2) // the impact, then a second and a half of pushing against it
      release('KeyW')
      unsubscribe()

      expect(excessSpeeds).toHaveLength(1)
      // Near full walking speed, minus the threshold the report already
      // subtracted (full speed ≈ 5, threshold 2).
      expect(excessSpeeds[0]).toBeGreaterThan(2.8)
    })

    it('stays silent while sliding along a wall it is already touching', () => {
      spawnOn(GROUND, WALL)
      const excessSpeeds: number[] = []
      const unsubscribe = eventBus.on('player:hitWall', ({ excessSpeed }) =>
        excessSpeeds.push(excessSpeed),
      )

      press('KeyW')
      host.step(1) // reach the wall; that impact is the other test's subject
      release('KeyW')
      excessSpeeds.length = 0

      press('KeyD') // slide along the face, half into and half off of it
      host.step(1.5)
      release('KeyD')
      unsubscribe()

      expect(excessSpeeds).toEqual([])
    })
  })

  describe('view modes', () => {
    it('toggles between third and first person on F5', () => {
      expect(player.viewMode).toBe('thirdPerson')

      press('F5')
      expect(player.viewMode).toBe('firstPerson')

      press('F5')
      expect(player.viewMode).toBe('thirdPerson')
    })

    it('tilts the full first-person range, wider than the third-person one', () => {
      press('F5')
      mouse('mousedown', { button: MouseButton.right })
      mouse('mousemove', { clientY: -1000 }) // past the third-person limit
      host.step(2)
      expect(player.viewPitch).toBeCloseTo(THREE.MathUtils.degToRad(-85), 3)

      mouse('mousemove', { clientY: 3000 })
      host.step(2)
      expect(player.viewPitch).toBeCloseTo(THREE.MathUtils.degToRad(85), 3)
    })

    it('clamps the pitch back into the third-person range when leaving first person', () => {
      press('F5')
      mouse('mousedown', { button: MouseButton.right })
      mouse('mousemove', { clientY: -1000 })
      host.step(2)
      expect(player.viewPitch).toBeCloseTo(THREE.MathUtils.degToRad(-85), 3)

      press('F5')
      host.step(2)
      expect(player.viewPitch).toBeCloseTo(THREE.MathUtils.degToRad(-30), 3)
    })

    it('spawns with a level view in first person and keeps the mode', () => {
      press('F5')
      mouse('mousedown', { button: MouseButton.right })
      mouse('mousemove', { clientY: -1000 })
      host.step(2)
      mouse('mouseup', { button: MouseButton.right, clientY: -1000 })

      player.spawn()

      expect(player.viewMode).toBe('firstPerson')
      expect(player.viewPitch).toBeCloseTo(0, 3)
    })

    it('hides the visible body in first person, including one set while hidden', () => {
      const root = host.getScene().children[0]
      const capsule = root.children[0] as THREE.Mesh
      expect(capsule.visible).toBe(true)

      press('F5')
      expect(capsule.visible).toBe(false)

      // The rigged model loads asynchronously; a body mounted in first person
      // follows the mode instead of popping in visible.
      const replacement = { object: new THREE.Group(), update() {}, reset() {}, dispose() {} }
      player.setBody(replacement as unknown as CharacterBody)
      expect(replacement.object.visible).toBe(false)

      press('F5')
      expect(replacement.object.visible).toBe(true)
    })
  })

  describe('character body', () => {
    interface UpdateRecord {
      deltaTime: number
      velocity: THREE.Vector3
      facingYaw: number
      grounded: boolean
      landingFallDistance: number
      paused: boolean
      rootPosition: THREE.Vector3 | null
      rootYaw: number | null
    }

    interface FakeBody extends CharacterBody {
      readonly updates: UpdateRecord[]
      readonly resetRoots: Array<{ position: THREE.Vector3 | null; yaw: number | null }>
      readonly parentOnDispose: Array<THREE.Object3D | null>
      mutateVelocityInUpdate: boolean
      resets: number
      disposes: number
    }

    function makeFakeBody(): FakeBody {
      const object = new THREE.Group()
      const body: FakeBody = {
        object,
        updates: [],
        resetRoots: [],
        parentOnDispose: [],
        mutateVelocityInUpdate: false,
        resets: 0,
        disposes: 0,
        update(deltaTime: number, state: CharacterFrameState) {
          body.updates.push({
            deltaTime,
            velocity: state.velocity.clone(),
            facingYaw: state.facingYaw,
            grounded: state.grounded,
            landingFallDistance: state.landingFallDistance,
            paused: state.paused,
            rootPosition: object.parent ? object.parent.position.clone() : null,
            rootYaw: object.parent ? object.parent.rotation.y : null,
          })
          if (body.mutateVelocityInUpdate) {
            state.velocity.set(999, 999, 999)
          }
        },
        reset() {
          body.resets += 1
          body.resetRoots.push({
            position: object.parent ? object.parent.position.clone() : null,
            yaw: object.parent ? object.parent.rotation.y : null,
          })
        },
        dispose() {
          body.disposes += 1
          body.parentOnDispose.push(object.parent)
        },
      }
      return body
    }

    afterEach(() => {
      vi.restoreAllMocks()
    })

    it('mounts the default shadow-casting green capsule under a root group', () => {
      const scene = host.getScene()
      expect(scene.children).toHaveLength(1)
      const root = scene.children[0]
      expect(root).toBeInstanceOf(THREE.Group)
      expect(root.children).toHaveLength(1)
      const mesh = root.children[0]
      expect(mesh).toBeInstanceOf(THREE.Mesh)
      expect((mesh as THREE.Mesh).geometry).toBeInstanceOf(THREE.CapsuleGeometry)
      expect(mesh.castShadow).toBe(true)
      expect(mesh.receiveShadow).toBe(true)
    })

    it('setBody() swaps bodies under the root, detaching and disposing the previous one', () => {
      const root = host.getScene().children[0]
      const capsule = root.children[0] as THREE.Mesh
      const geoDispose = vi.spyOn(capsule.geometry, 'dispose')
      const matDispose = vi.spyOn(capsule.material as THREE.Material, 'dispose')

      const first = makeFakeBody()
      player.setBody(first)

      expect(capsule.parent).toBeNull()
      expect(geoDispose).toHaveBeenCalledTimes(1)
      expect(matDispose).toHaveBeenCalledTimes(1)
      expect(root.children).toEqual([first.object])

      // Re-setting the active body is a no-op and never disposes it.
      player.setBody(first)
      expect(first.disposes).toBe(0)
      expect(root.children).toEqual([first.object])

      const second = makeFakeBody()
      player.setBody(second)

      expect(first.disposes).toBe(1)
      expect(first.parentOnDispose).toEqual([null])
      expect(root.children).toEqual([second.object])
    })

    it('spawn() resets the active body after placing the root transform', () => {
      const body = makeFakeBody()
      player.setBody(body)

      const target = new THREE.Vector3(3, REST_HEIGHT, -4)
      player.spawn(target, Math.PI / 3)

      expect(body.resets).toBe(1)
      expect(body.resetRoots[0].position).toEqual(target)
      expect(body.resetRoots[0].yaw).toBeCloseTo(Math.PI / 3, 5)
    })

    it('passes frame delta and read-only state to update() after syncing the root', () => {
      const body = makeFakeBody()
      body.mutateVelocityInUpdate = true
      player.setBody(body)

      press('KeyW')
      host.step(0.5)
      const expectedVelocity = player.velocity.clone()
      body.updates.length = 0

      host.render(0.5, 1 / 60)

      expect(body.updates).toHaveLength(1)
      const frame = body.updates[0]
      expect(frame.deltaTime).toBeCloseTo(1 / 60, 6)
      expect(frame.rootPosition).toEqual(player.position)
      expect(frame.rootYaw).toBeCloseTo(player.facingYaw, 5)
      expect(frame.velocity).toEqual(expectedVelocity)
      expect(frame.grounded).toBe(true)
      expect(frame.paused).toBe(false)
      // Mutating state.velocity inside update() cannot corrupt simulation velocity.
      expect(player.velocity).toEqual(expectedVelocity)

      // Airborne and paused flags follow simulation and engine state.
      release('KeyW')
      jump()
      body.updates.length = 0
      host.render(0, 1 / 30)
      expect(body.updates[0].grounded).toBe(false)
      expect(body.updates[0].deltaTime).toBeCloseTo(1 / 30, 6)

      host.setSimulationPaused(true)
      body.updates.length = 0
      host.render(0, 1 / 60)
      expect(body.updates[0].paused).toBe(true)
    })

    it('hands the landing fall distance to update() once the character is back on the ground', () => {
      const body = makeFakeBody()
      player.setBody(body)

      // A plain jump lasts ~0.66 s; the frame after touchdown reports its arc
      // height (~1.09 m) together with the grounded flag.
      jump()
      host.step(1)
      body.updates.length = 0
      host.render(1, 1 / 60)

      expect(player.isGrounded).toBe(true)
      const frame = body.updates.at(-1)!
      expect(frame.grounded).toBe(true)
      expect(frame.landingFallDistance).toBeGreaterThan(1.0)
      expect(frame.landingFallDistance).toBeLessThan(1.2)
    })

    it('dispose() detaches and disposes the active body once, and rejects late setBody()', () => {
      const active = makeFakeBody()
      player.setBody(active)

      player.dispose()
      player.dispose()

      expect(active.disposes).toBe(1)
      expect(active.parentOnDispose).toEqual([null])
      expect(host.getScene().children).toHaveLength(0)

      const late = makeFakeBody()
      player.setBody(late)
      expect(late.disposes).toBe(1)
      expect(late.parentOnDispose).toEqual([null])
      expect(host.getScene().children).toHaveLength(0)
    })
  })
})
