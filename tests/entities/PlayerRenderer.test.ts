// @vitest-environment happy-dom
import * as THREE from 'three'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { input } from '../../src/core/InputManager'
import type { CharacterBody, CharacterFrameState } from '../../src/entities/character/CharacterBody'
import { Player } from '../../src/entities/Player'
import { PlayerRenderer } from '../../src/entities/PlayerRenderer'
import { eventBus } from '../../src/events'
import { PhysicsWorld } from '../../src/systems/PhysicsWorld'
import { FakeLoopHost } from '../helpers/FakeLoopHost'
import { press, release } from '../helpers/inputEvents'

const STEP = 1 / 60
// The player's rest height on ground with its top at y = 0, and roughly the
// height a jump reaches from there.
const REST_HEIGHT = 1.15

const GROUND = { center: new THREE.Vector3(0, -5, 0), size: new THREE.Vector3(50, 10, 50) }

let host: FakeLoopHost
let player: Player
let playerRenderer: PlayerRenderer

/**
 * Neither the player nor its renderer subscribes to a loop itself; the step
 * and the frame are driven here in the composition root's order (the frame
 * after the step, so a render always reads the latest simulation state).
 */
function spawnOn(...solids: Array<{ center: THREE.Vector3; size: THREE.Vector3 }>): void {
  const physics = new PhysicsWorld()
  for (const solid of solids) {
    physics.addBlock({ center: solid.center, size: solid.size, fixed: true })
  }
  player = new Player(physics)
  playerRenderer = new PlayerRenderer(host.asEngine(), player)
  host.onFixedUpdate((deltaTime) => player.fixedUpdate(deltaTime))
  host.onUpdate((deltaTime) => playerRenderer.update(deltaTime))
  player.spawn()
  host.step(0.5)
}

/** Press jump for the step it takes effect on, then release it. */
function jump(): void {
  press('Space')
  host.step(STEP)
  release('Space')
}

beforeEach(() => {
  input.init(document.createElement('canvas'), eventBus)
  host = new FakeLoopHost()
  spawnOn(GROUND)
})

afterEach(() => {
  playerRenderer.dispose()
  player.dispose()
  input.dispose()
})

describe('PlayerRenderer', () => {
  it('renders between the last two simulation states', () => {
    press('Space')
    host.step(STEP) // the jump's first step, rendered at alpha 0
    expect(playerRenderer.position.y).toBeCloseTo(REST_HEIGHT, 3)

    host.render(0.5)
    const midway = playerRenderer.position.y
    host.render(1) // the latest simulation state
    expect(midway).toBeCloseTo((REST_HEIGHT + playerRenderer.position.y) / 2, 5)
  })

  it('hides the visible body in first person, including one set while hidden', () => {
    const root = host.getScene().children[0]
    const capsule = root.children[0] as THREE.Mesh
    expect(capsule.visible).toBe(true)

    press('F5')
    // The visibility follows the mode per frame in the render line: the first
    // frame drawn after the key lands already shows the switch — the same
    // frame the camera switches pose, so no gap is ever drawn.
    host.render()
    expect(capsule.visible).toBe(false)

    // The rigged model loads asynchronously; a body mounted in first person
    // follows the mode instead of popping in visible.
    const replacement = { object: new THREE.Group(), update() {}, reset() {}, dispose() {} }
    playerRenderer.setBody(replacement as unknown as CharacterBody)
    expect(replacement.object.visible).toBe(false)

    press('F5')
    host.render()
    expect(replacement.object.visible).toBe(true)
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
      playerRenderer.setBody(first)

      expect(capsule.parent).toBeNull()
      expect(geoDispose).toHaveBeenCalledTimes(1)
      expect(matDispose).toHaveBeenCalledTimes(1)
      expect(root.children).toEqual([first.object])

      // Re-setting the active body is a no-op and never disposes it.
      playerRenderer.setBody(first)
      expect(first.disposes).toBe(0)
      expect(root.children).toEqual([first.object])

      const second = makeFakeBody()
      playerRenderer.setBody(second)

      expect(first.disposes).toBe(1)
      expect(first.parentOnDispose).toEqual([null])
      expect(root.children).toEqual([second.object])
    })

    it('spawn() resets the active body after placing the root transform', () => {
      const body = makeFakeBody()
      playerRenderer.setBody(body)

      const target = new THREE.Vector3(3, REST_HEIGHT, -4)
      player.spawn(target, Math.PI / 3)

      expect(body.resets).toBe(1)
      expect(body.resetRoots[0].position).toEqual(target)
      expect(body.resetRoots[0].yaw).toBeCloseTo(Math.PI / 3, 5)
    })

    it('passes frame delta and read-only state to update() after syncing the root', () => {
      const body = makeFakeBody()
      body.mutateVelocityInUpdate = true
      playerRenderer.setBody(body)

      press('KeyW')
      host.step(0.5)
      const expectedVelocity = player.velocity.clone()
      body.updates.length = 0

      host.render(0.5, 1 / 60)

      expect(body.updates).toHaveLength(1)
      const frame = body.updates[0]
      expect(frame.deltaTime).toBeCloseTo(1 / 60, 6)
      expect(frame.rootPosition).toEqual(playerRenderer.position)
      expect(frame.rootYaw).toBeCloseTo(playerRenderer.facingYaw, 5)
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
      playerRenderer.setBody(body)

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
      playerRenderer.setBody(active)

      playerRenderer.dispose()
      playerRenderer.dispose()

      expect(active.disposes).toBe(1)
      expect(active.parentOnDispose).toEqual([null])
      expect(host.getScene().children).toHaveLength(0)

      const late = makeFakeBody()
      playerRenderer.setBody(late)
      expect(late.disposes).toBe(1)
      expect(late.parentOnDispose).toEqual([null])
      expect(host.getScene().children).toHaveLength(0)
    })
  })
})
