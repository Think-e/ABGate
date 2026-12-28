// @vitest-environment happy-dom
import * as THREE from 'three'
import type { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js'
import type { LineSegments2 } from 'three/examples/jsm/lines/LineSegments2.js'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { resolveLevelTuning } from '../../src/config/level'
import { manipulationConfig } from '../../src/config/manipulation'
import { input, MouseButton } from '../../src/core/InputManager'
import { freeManaPool, Manipulation } from '../../src/entities/Manipulation'
import { Player } from '../../src/entities/Player'
import { PlayerRenderer } from '../../src/entities/PlayerRenderer'
import { eventBus } from '../../src/events'
import { blocksOverlap, distanceToFootprint } from '../../src/systems/Blocks'
import { PhysicsWorld } from '../../src/systems/PhysicsWorld'
import { FakeLoopHost } from '../helpers/FakeLoopHost'
import { mouse, press, release } from '../helpers/inputEvents'

const STEP = 1 / 60
// Scratch for the geometry helpers, which take caller-owned vectors.
const scratch = new THREE.Vector3()
// The window's center in client pixels: with the pointer here, the pick ray
// leaves the camera straight through its look-at point.
const CENTER_X = 512
const CENTER_Y = 384
// Radians of view angle per pixel of right-drag, matching the player's setting.
const MOUSE_SENSITIVITY = 0.005

let host: FakeLoopHost
let physics: PhysicsWorld
let player: Player
let playerRenderer: PlayerRenderer
let manipulation: Manipulation
let target: ReturnType<PhysicsWorld['addBlock']>

beforeEach(() => {
  input.init(document.createElement('canvas'), eventBus)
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

  player = new Player(physics)
  playerRenderer = new PlayerRenderer(host.asEngine(), player)
  player.spawn()
  manipulation = new Manipulation(host.asEngine(), physics, player, playerRenderer, freeManaPool)
  // Neither system subscribes to the loop itself; their fixed steps and frame
  // steps are driven by the composition root's pipelines, which the tests
  // mirror in its order. The manipulation callbacks read the current
  // `manipulation`, so the variants built in the mana-pool cases are driven
  // the same way.
  host.onFixedUpdate((deltaTime) => player.fixedUpdate(deltaTime))
  host.onFixedUpdate((deltaTime) => manipulation.fixedUpdate(deltaTime))
  host.onUpdate((deltaTime) => playerRenderer.update(deltaTime))
  host.onUpdate(() => manipulation.update())
  host.step(0.5)

  // Look straight at the target from above the player, pointer centered.
  host.getCamera().position.set(0, 2, 0)
  host.getCamera().lookAt(target.position)
  mouse('mousemove', { clientX: CENTER_X, clientY: CENTER_Y })
  host.render()
})

afterEach(() => {
  manipulation.dispose()
  playerRenderer.dispose()
  player.dispose()
  input.dispose()
  // Tests that disable game input share the singleton with the rest of the file.
  input.setEnabled(true)
})

/**
 * Dispatch a left click at the pointer's current position, then flush the
 * fixed step that processes it. The flush runs at dt 0, so it queues no
 * stretch time, upkeep, or movement of its own.
 */
function click(): void {
  mouse('mousedown', { button: MouseButton.left, clientX: CENTER_X, clientY: CENTER_Y })
  mouse('mouseup', { button: MouseButton.left, clientX: CENTER_X, clientY: CENTER_Y })
  manipulation.fixedUpdate(0)
}

/** Send one wheel notch; negative deltaY is the scroll-up direction. */
function wheel(deltaY: number): void {
  window.dispatchEvent(new WheelEvent('wheel', { deltaY }))
}

/** The manipulation highlight's wireframe, found by its palette colors. */
function findHighlight(): LineSegments2 | undefined {
  const palette = [manipulationConfig.colorOperable, manipulationConfig.colorSelected]
  const found = host
    .getScene()
    .getObjectsByProperty('type', 'LineSegments2')
    .find((object) => {
      const material = (object as LineSegments2).material as LineMaterial
      return palette.includes(material?.color?.getHex())
    })
  return found as LineSegments2 | undefined
}

/** Edge count in the highlight's fat-line geometry: 12 on the full box, 4
 * on the four edges along one stretch axis. */
function highlightEdgeCount(highlight: LineSegments2 | undefined): number | undefined {
  return highlight?.geometry.instanceCount
}

describe('Manipulation', () => {
  it('hovers the free block under the pointer', () => {
    expect(manipulation.hoveredBlock).toBe(target)
  })

  it('does not hover invisible blocks such as air walls', () => {
    // An invisible wall between the camera and empty space: the pick ray must
    // pass through it and find nothing, and the highlight must stay hidden.
    physics.addBlock({
      center: new THREE.Vector3(0, 1, -2.5),
      size: new THREE.Vector3(8, 2, 0.5),
      fixed: true,
      invisible: true,
    })
    // Aim off to the side, so the ray crosses the wall but misses the target.
    host.getCamera().position.set(0, 2, 0)
    host.getCamera().lookAt(2.5, 0.5, -5)
    mouse('mousemove', { clientX: CENTER_X, clientY: CENTER_Y })
    host.render()

    expect(manipulation.hoveredBlock).toBeNull()
    // The wireframe highlight (recognized by its colors) stays hidden.
    expect(findHighlight()?.visible).toBe(false)
  })

  it('draws no highlight for a hovered block out of reach', () => {
    // Beyond the 8 m interaction range: hoverable, but not operable, and
    // inoperable blocks are not announced anymore.
    const far = physics.addBlock({
      center: new THREE.Vector3(0, 0.5, -20),
      size: new THREE.Vector3(1.5, 1, 1.5),
    })
    host.getCamera().position.set(0, 2, 0)
    host.getCamera().lookAt(far.position)
    mouse('mousemove', { clientX: CENTER_X, clientY: CENTER_Y })
    host.render()

    expect(manipulation.hoveredBlock).toBe(far)
    expect(findHighlight()?.visible).toBe(false)
  })

  it('outlines the whole block until an axis is picked, then only that axis edges', () => {
    // Hover: the full 12-edge box in operable green.
    expect(findHighlight()?.visible).toBe(true)
    expect(findHighlight()?.material.color.getHex()).toBe(manipulationConfig.colorOperable)
    expect(highlightEdgeCount(findHighlight())).toBe(12)

    click()
    host.render()
    // The empty stretch state: still the full box, now in the selected yellow.
    expect(findHighlight()?.visible).toBe(true)
    expect(findHighlight()?.material.color.getHex()).toBe(manipulationConfig.colorSelected)
    expect(highlightEdgeCount(findHighlight())).toBe(12)

    press('KeyX') // none -> x
    release('KeyX')
    host.render()
    expect(highlightEdgeCount(findHighlight())).toBe(4)

    press('KeyX') // x -> y
    release('KeyX')
    press('KeyX') // y -> z
    release('KeyX')
    host.render()
    expect(highlightEdgeCount(findHighlight())).toBe(4)

    press('KeyX') // z -> none: back to the full box
    release('KeyX')
    host.render()
    expect(highlightEdgeCount(findHighlight())).toBe(12)
  })

  it('selects on a click and deselects on a second click', () => {
    click()
    expect(manipulation.selectedBlock).toBe(target)
    expect(manipulation.axis).toBe('none') // a fresh hold starts without a stretch axis
    // Selection holds the block: no gravity, pressing nothing.
    expect(target.state).toBe('held')

    click()
    expect(manipulation.selectedBlock).toBeNull()
    // Released over support: resting again.
    expect(target.state).toBe('resting')
  })

  it('does not queue a click from the release burst of a pause', () => {
    // Disabling input (as a pause does) releases everything held; the
    // synthetic mouseUp of that cleanup announces a release, not a click, so
    // nothing may be picked on the step after the resume.
    mouse('mousedown', { button: MouseButton.left, clientX: CENTER_X, clientY: CENTER_Y })
    input.setEnabled(false)
    input.setEnabled(true)

    manipulation.fixedUpdate(0)

    expect(manipulation.selectedBlock).toBeNull()
    expect(target.state).toBe('resting')
  })

  it('releases a held block into falling when deselected in mid-air', () => {
    click()
    expect(target.state).toBe('held')

    // Held blocks ignore gravity: carry it up with a direct pose change.
    physics.setPose(target, new THREE.Vector3(0, 4, -5), target.halfExtents, 0)
    host.step(STEP)
    expect(target.state).toBe('held')
    expect(target.position.y).toBeCloseTo(4)

    click() // deselect (the pointer no longer aims at the lifted block)
    expect(target.state).toBe('falling')

    for (let i = 0; i < 240 && target.state !== 'resting'; i++) {
      physics.step(STEP)
    }
    expect(target.state).toBe('resting')
    expect(target.position.y).toBeCloseTo(0.5) // landed on the ground below
    expect(physics.checkInvariants()).toEqual([])
  })

  it('drops the selection when the world announces its teardown', () => {
    click()
    press('KeyX') // pick an axis so the queued notch has a direction
    release('KeyX')
    wheel(-120) // a notch queued for the next fixed step
    expect(manipulation.hoveredBlock).toBe(target)

    // Sent by World.unload() before it clears the physics world.
    eventBus.emit('world:unloading', {})

    expect(manipulation.selectedBlock).toBeNull()
    expect(manipulation.hoveredBlock).toBeNull()
    expect(target.state).toBe('resting') // released over its support, while still in the world
    host.step(STEP)
    expect(target.halfExtents.x).toBeCloseTo(0.75) // the queued notch went with the hold
  })

  it('rotates continuously while Q or E is held and wraps into [-π, π)', () => {
    click()
    press('KeyQ') // counterclockwise from above: yaw increases
    host.step(0.5) // 0.5 s × 120°/s = 60°
    release('KeyQ')
    expect(target.yaw).toBeCloseTo(Math.PI / 3, 1)
    expect(Math.abs(target.yaw)).toBeLessThanOrEqual(Math.PI)

    press('KeyE') // clockwise: yaw decreases
    host.step(0.5)
    release('KeyE')
    expect(target.yaw).toBeCloseTo(0, 1)

    press('KeyQ')
    host.step(4) // 480° wraps to 120°
    release('KeyQ')
    expect(target.yaw).toBeCloseTo((120 * Math.PI) / 180, 1)
    expect(physics.checkInvariants()).toEqual([])
  })

  it('stops rotating when the block reaches a neighbor', () => {
    const long = physics.addBlock({
      center: new THREE.Vector3(-6, 0.5, -2),
      size: new THREE.Vector3(4, 1, 1),
    })
    const stopper = physics.addBlock({
      center: new THREE.Vector3(-4.4, 0.5, -3.6),
      size: new THREE.Vector3(1.5, 1, 1.5),
    })

    host.getCamera().position.set(-6, 2, 0)
    host.getCamera().lookAt(long.position)
    host.render()
    click()
    expect(manipulation.selectedBlock).toBe(long)

    press('KeyQ')
    host.step(1.5) // free rotation would carry the long side well past the stopper
    const blockedYaw = long.yaw
    host.step(0.5)
    release('KeyQ')

    expect(long.yaw).toBe(blockedYaw) // fully stopped
    expect(long.yaw).toBeGreaterThan(0.1) // it did rotate toward the neighbor
    expect(blocksOverlap(long, stopper)).toBe(false)
    expect(physics.checkInvariants()).toEqual([])
  })

  it('keeps a block held when it rotates off its support, dropping it on deselect', () => {
    // Pedestal on the ground slab (which spans [-5, 5]²), plank cantilevered
    // 60 cm past the pedestal's edge.
    physics.addBlock({ center: new THREE.Vector3(2, 1.5, 2), size: new THREE.Vector3(1, 3, 1) })
    const plank = physics.addBlock({
      center: new THREE.Vector3(3.4, 3.5, 2),
      size: new THREE.Vector3(3, 1, 1.5),
    })
    expect(plank.state).toBe('resting')

    host.getCamera().position.set(3.4, 6, 4)
    host.getCamera().lookAt(plank.position)
    host.render()
    click()
    expect(manipulation.selectedBlock).toBe(plank)
    expect(plank.state).toBe('held')

    // Rotate ~90°: the footprint swings off the pedestal edge, but a held
    // block ignores gravity and hovers where it is.
    press('KeyQ')
    host.step(0.75)
    release('KeyQ')
    expect(plank.state).toBe('held')
    expect(plank.yaw).toBeGreaterThan(1.2)
    expect(plank.position.y).toBeCloseTo(3.5)

    for (let i = 0; i < 30; i++) {
      physics.step(STEP)
    }
    expect(plank.state).toBe('held') // still hovering

    // Deselect: released without support, it falls to the ground.
    click()
    expect(plank.state).toBe('falling')
    for (let i = 0; i < 240 && plank.state !== 'resting'; i++) {
      physics.step(STEP)
    }
    expect(plank.state).toBe('resting')
    expect(plank.position.y).toBeCloseTo(0.5) // landed on the ground
    expect(physics.checkInvariants()).toEqual([])
  })

  it('stretches along the chosen axis per wheel notch', () => {
    click()
    press('KeyX') // none -> x
    release('KeyX')
    wheel(-120) // scroll up: grow
    host.step(STEP)

    expect(target.halfExtents.x).toBeCloseTo(1)
    expect(target.halfExtents.z).toBeCloseTo(0.75)
    expect(target.halfExtents.y).toBeCloseTo(0.5)

    wheel(120) // scroll down: shrink back
    host.step(STEP)
    expect(target.halfExtents.x).toBeCloseTo(0.75)
  })

  it('ignores the wheel while the stretch axis is unset', () => {
    click()
    expect(manipulation.axis).toBe('none')
    wheel(-120)
    host.step(STEP)

    // No axis picked yet: the notch is dropped, nothing grows.
    expect(target.halfExtents.x).toBeCloseTo(0.75)
    expect(target.halfExtents.z).toBeCloseTo(0.75)
  })

  it('cycles the stretch state none -> x -> y -> z -> none with X', () => {
    click()
    press('KeyX')
    release('KeyX')
    expect(manipulation.axis).toBe('x')
    press('KeyX')
    release('KeyX')
    expect(manipulation.axis).toBe('y')
    press('KeyX')
    release('KeyX')
    expect(manipulation.axis).toBe('z')
    press('KeyX')
    release('KeyX')
    expect(manipulation.axis).toBe('none')

    // Back in the empty state the wheel is inert again.
    wheel(-120)
    host.step(STEP)
    expect(target.halfExtents.x).toBeCloseTo(0.75)
  })

  it('drops a notch queued in the frame the axis cycles back to none', () => {
    click()
    press('KeyX') // none -> x -> y -> z
    release('KeyX')
    press('KeyX')
    release('KeyX')
    press('KeyX')
    release('KeyX')
    expect(manipulation.axis).toBe('z')

    // Same-frame race: the wheel banks a notch and X picks the empty stretch
    // state before the next fixed step reads either — the banked meters must
    // be dropped, not applied along the stale z axis.
    wheel(-120)
    press('KeyX') // z -> none
    release('KeyX')
    host.step(STEP)

    expect(manipulation.axis).toBe('none')
    expect(target.halfExtents.z).toBeCloseTo(0.75)
    expect(target.halfExtents.y).toBeCloseTo(0.5)
  })

  it('anchors vertical stretches at the bottom face', () => {
    click()
    press('KeyX') // none -> x
    release('KeyX')
    press('KeyX') // x -> y
    release('KeyX')
    expect(manipulation.axis).toBe('y')

    wheel(-120)
    host.step(STEP)

    expect(target.halfExtents.y).toBeCloseTo(0.75)
    // Bottom stays at y = 0, so the center rises by the full stretch.
    expect(target.position.y).toBeCloseTo(0.75)
  })

  it('clamps stretch to the half-extent limits', () => {
    click()
    press('KeyX') // stretch along x: away from the character standing at z = 0
    release('KeyX')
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
    press('KeyX') // none -> x -> y -> z: stretch toward the neighbor
    release('KeyX')
    press('KeyX')
    release('KeyX')
    press('KeyX')
    release('KeyX')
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
    press('KeyX') // none -> x -> y -> z: stretch back toward the character
    release('KeyX')
    press('KeyX')
    release('KeyX')
    press('KeyX')
    release('KeyX')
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

    press('KeyX') // none -> x
    release('KeyX')
    press('KeyX') // x -> y: stretch vertically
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

  it('moves the held block with the arrow keys relative to the player facing', () => {
    // The player faces -z by default: forward = -z, right = +x.
    click()
    press('ArrowUp')
    host.step(0.25)
    release('ArrowUp')
    expect(target.state).toBe('held') // movement never interrupts the hold
    expect(target.position.z).toBeLessThan(-7)
    expect(target.position.y).toBeCloseTo(0.5)

    press('ArrowRight')
    host.step(0.25)
    release('ArrowRight')
    expect(target.position.x).toBeGreaterThan(1.5)

    // Turn the player to face +x (right-drag right by π/2 of view angle) and
    // forward becomes +x.
    mouse('mousedown', { button: MouseButton.right, clientX: 0 })
    mouse('mousemove', { clientX: Math.round(Math.PI / 2 / MOUSE_SENSITIVITY) })
    mouse('mouseup', {
      button: MouseButton.right,
      clientX: Math.round(Math.PI / 2 / MOUSE_SENSITIVITY),
    })
    host.step(2) // the view yaw damps toward the new facing

    press('ArrowUp')
    host.step(0.25)
    release('ArrowUp')
    expect(target.position.x).toBeGreaterThan(target.position.z + 1) // moved +x, not -z
    expect(physics.checkInvariants()).toEqual([])
  })

  it('steers keyboard movement by the simulation yaw, not the render blend', () => {
    click()
    // Turn the view a quarter turn right, then advance exactly one fixed step:
    // the simulation yaw has started to turn, the render blend still shows the
    // old facing (the blend fraction is 0 between the steps).
    mouse('mousedown', { button: MouseButton.right, clientX: 0 })
    mouse('mousemove', { clientX: Math.round(Math.PI / 2 / MOUSE_SENSITIVITY) })
    mouse('mouseup', {
      button: MouseButton.right,
      clientX: Math.round(Math.PI / 2 / MOUSE_SENSITIVITY),
    })
    host.step(STEP)
    expect(player.simulationYaw).toBeLessThan(-0.05)
    expect(playerRenderer.facingYaw).toBe(0)

    press('ArrowUp')
    host.step(STEP)
    release('ArrowUp')
    // Forward follows the simulation yaw, which is already swinging toward +x;
    // the render blend's forward would be straight -z and leave x untouched.
    expect(target.position.x).toBeGreaterThan(0.01)
    expect(target.position.z).toBeLessThan(-5.1)
    expect(physics.checkInvariants()).toEqual([])
  })

  it('measures the keyboard-move reach from the simulation position', () => {
    click()
    // Walk the character back while pushing the block away: while the
    // character moves, the render blend lags the simulation by a step, and a
    // gate reading the blend would let the block push past the 8 m cap.
    press('KeyS')
    press('ArrowUp')

    // Step until the block stops moving, then measure the reach right where
    // the gate cut it off, against the character's simulation position at
    // that moment: the cap plus one step of walking drift and sub-step slack
    // bounds it at 8.1. A blend-reading gate lands around 8.2 or further.
    let previousZ = target.position.z
    for (let i = 0; i < 45; i++) {
      host.step(STEP)
      if (target.position.z >= previousZ - 1e-9) break
      previousZ = target.position.z
    }
    release('KeyS')
    release('ArrowUp')

    const reach = (position: THREE.Vector3) => {
      const horizontal = distanceToFootprint(target, position.x, position.z, scratch)
      const vertical = Math.max(0, target.aabb.min.y - position.y, position.y - target.aabb.max.y)
      return Math.hypot(horizontal, vertical)
    }
    expect(reach(player.simulationPosition)).toBeGreaterThan(6) // it did travel out
    expect(reach(player.simulationPosition)).toBeLessThanOrEqual(8.1)
    expect(physics.checkInvariants()).toEqual([])
  })

  it('does not log to the console while moving the held block', () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    click()
    press('ArrowUp')
    host.step(0.25)
    release('ArrowUp')
    press('ArrowRight')
    host.step(0.25)
    release('ArrowRight')
    expect(log).not.toHaveBeenCalled()
    log.mockRestore()
  })

  it('raises and lowers the held block with R and C', () => {
    click()
    press('KeyR')
    host.step(0.3)
    release('KeyR')
    expect(target.state).toBe('held')
    expect(target.position.y).toBeGreaterThan(2.5)

    press('KeyC')
    host.step(0.35)
    release('KeyC')
    // Descends until the bottom face touches the ground (a held block may
    // rest flush on it without intersecting).
    expect(target.position.y).toBeCloseTo(0.5, 1)
    expect(physics.checkInvariants()).toEqual([])
  })

  it('stops keyboard movement against a neighbor and resumes on the opposite key', () => {
    physics.addBlock({
      center: new THREE.Vector3(0, 0.5, -6.75),
      size: new THREE.Vector3(1.5, 1, 1.5),
    })

    click()
    press('ArrowUp') // forward: -z, toward the neighbor
    host.step(1)
    release('ArrowUp')
    // The near face stops at the neighbor's face (touch allowed, overlap not).
    expect(target.position.z).toBeGreaterThan(-5.6)
    expect(target.position.z).toBeLessThan(-5)

    press('ArrowDown')
    host.step(0.25)
    release('ArrowDown')
    expect(target.position.z).toBeGreaterThan(-5.1)
    expect(physics.checkInvariants()).toEqual([])
  })

  it('keeps keyboard movement within the interaction range', () => {
    click()
    press('ArrowUp')
    host.step(3)
    release('ArrowUp')

    // The same range metric the movement validation uses.
    const reach = () => {
      const horizontal = distanceToFootprint(
        target,
        playerRenderer.position.x,
        playerRenderer.position.z,
        scratch,
      )
      const vertical = Math.max(
        0,
        target.aabb.min.y - playerRenderer.position.y,
        playerRenderer.position.y - target.aabb.max.y,
      )
      return Math.hypot(horizontal, vertical)
    }
    expect(reach()).toBeLessThanOrEqual(8.5)
    expect(reach()).toBeGreaterThan(6) // it did travel out

    const stable = reach()
    host.step(0.5)
    expect(reach()).toBeCloseTo(stable, 1)
  })

  it('can pull a held block back after the character walks out of its reach', () => {
    // Regression: the reach gate used to reject every sub-step once the
    // character's own walking had pushed the distance past the limit, so the
    // block was stuck there until the character walked back.
    click()
    press('ArrowUp')
    host.step(3) // send the block out to the reach cap
    release('ArrowUp')

    const reach = () => {
      const horizontal = distanceToFootprint(
        target,
        playerRenderer.position.x,
        playerRenderer.position.z,
        scratch,
      )
      const vertical = Math.max(
        0,
        target.aabb.min.y - playerRenderer.position.y,
        playerRenderer.position.y - target.aabb.max.y,
      )
      return Math.hypot(horizontal, vertical)
    }
    expect(reach()).toBeGreaterThan(6)

    // Walk away from the block: its distance grows past the limit. The walk
    // stays inside the 12 m hold range, so the selection survives.
    press('KeyS')
    host.step(0.5)
    release('KeyS')
    const stranded = reach()
    expect(stranded).toBeGreaterThan(8.5)

    // Pull it back: any key that shrinks the distance must keep working.
    press('ArrowDown') // block-backward = toward the character now
    host.step(1)
    release('ArrowDown')
    expect(reach()).toBeLessThan(stranded)
    expect(physics.checkInvariants()).toEqual([])
  })

  it('releases a held block automatically once the character walks beyond the hold range', () => {
    // Ground to walk on past the first slab, so the character stays level.
    physics.addBlock({
      center: new THREE.Vector3(0, -0.5, 25),
      size: new THREE.Vector3(10, 1, 40),
      fixed: true,
    })

    click()
    expect(target.state).toBe('held')

    // Walk backward away from the block (the character faces -z, so backward
    // is +z). Just past the 8 m interaction range the hold persists; past the
    // 12 m hold range the selection drops by itself.
    press('KeyS')
    host.step(1)
    expect(manipulation.selectedBlock).toBe(target)

    host.step(1.5)
    release('KeyS')
    expect(manipulation.selectedBlock).toBeNull()
    // Released where it started, over the ground slab: resting again.
    expect(target.state).toBe('resting')
    expect(physics.checkInvariants()).toEqual([])
  })

  it('moves a platform out from under the character with the arrow keys, dropping them', () => {
    const platform = physics.addBlock({
      center: new THREE.Vector3(0, 0.5, -2.5),
      size: new THREE.Vector3(3, 1, 3),
    })

    // Walk onto the platform: approach, jump once, land on its top.
    press('KeyW')
    host.step(0.18)
    press('Space')
    host.step(STEP)
    release('Space')
    host.step(0.6)
    release('KeyW')

    expect(player.isGrounded).toBe(true)
    expect(playerRenderer.position.y).toBeGreaterThan(1.9) // on the platform top
    expect(playerRenderer.position.z).toBeGreaterThan(-4.2)
    expect(playerRenderer.position.z).toBeLessThan(-0.8)

    // Select the platform from above and arrow it out sideways.
    host.getCamera().position.set(0, 10, -2.5)
    host.getCamera().lookAt(platform.position)
    host.render()
    click()
    press('ArrowRight') // 0.4 s × 10 m/s = 4 m: past the character, on the ground
    host.step(0.4)
    release('ArrowRight')

    expect(platform.position.x).toBeGreaterThan(1) // slid out
    expect(platform.state).toBe('held') // still selected, still hovering

    // The character, left behind, falls to the ground.
    host.step(0.5)
    expect(player.isGrounded).toBe(true)
    expect(playerRenderer.position.y).toBeCloseTo(1.15, 1)

    click() // deselect: it falls onto the ground below
    for (let i = 0; i < 240 && platform.state !== 'resting'; i++) {
      physics.step(STEP)
    }
    expect(platform.state).toBe('resting')
    expect(physics.checkInvariants()).toEqual([])
  })

  it('keeps a held block hovering while it is moved, releasing it only on deselect', () => {
    click()
    // Lift, carry forward, and carry back: three manipulations, still held.
    press('KeyR')
    host.step(0.3)
    release('KeyR')
    press('ArrowUp')
    host.step(0.2)
    release('ArrowUp')
    press('ArrowDown')
    host.step(0.25)
    release('ArrowDown')

    expect(target.state).toBe('held')
    expect(target.position.y).toBeGreaterThan(2) // held mid-air, no gravity
    host.step(0.5)
    expect(target.position.y).toBeGreaterThan(2) // it stays put

    click() // deselect in mid-air, above the ground slab
    expect(target.state).toBe('falling')
    for (let i = 0; i < 240 && target.state !== 'resting'; i++) {
      physics.step(STEP)
    }
    expect(target.state).toBe('resting')
    expect(target.position.y).toBeCloseTo(0.5)
    expect(physics.checkInvariants()).toEqual([])
  })

  it('holds no loop subscription of its own, so dispose() leaves the host as the test registered it', () => {
    const subscribers = host.subscriberCount
    manipulation.dispose()

    // Every registration on the host is the test's (the systems' two fixed
    // steps and two frame steps): both of this system's are driven from
    // outside.
    expect(host.subscriberCount).toBe(subscribers)
  })

  describe('with a mana pool', () => {
    // The target block: 1.5 × 1 × 1.5 → a full volume of 2.25 m³. Per fixed
    // step: upkeep (1/60)·3 = 0.05, one rotation step (1/60)·2.25·1.2 = 0.045,
    // one carried step (1/60)·2.25·1.5 = 0.05625; a full stretch notch to
    // half-extent x = 1.0 grows the block to 2 × 1 × 1.5 and costs 3·0.5 = 1.5.
    const UPKEEP = 0.05
    const ROTATION_STEP = 0.045
    const MOVE_STEP = 0.05625
    const FULL_NOTCH = 1.5

    class FakeManaPool {
      private manaValue: number

      constructor(mana: number) {
        this.manaValue = mana
      }

      get mana(): number {
        return this.manaValue
      }

      set mana(value: number) {
        this.manaValue = value
      }

      canAfford(cost: number): boolean {
        return this.manaValue >= this.idealize(cost)
      }

      spend(cost: number): boolean {
        const rounded = this.idealize(cost)
        if (!this.canAfford(rounded)) {
          return false
        }
        this.manaValue = Number((this.manaValue - rounded).toPrecision(12))
        return true
      }

      depleteMana(): void {
        this.manaValue = 0
      }

      /**
       * Idealized arithmetic: the fixed step leaves float noise in every cost
       * (dt·3 is not exactly 0.05 in binary, and accumulated sub-steps feed
       * the volume term), so round to 12 digits. Assertions on exact
       * thresholds then test the spending rules instead of rounding luck.
       */
      private idealize(cost: number): number {
        return Number(cost.toPrecision(12))
      }
    }

    let pool: FakeManaPool

    beforeEach(() => {
      // Replace the pool-less system from the outer beforeEach.
      manipulation.dispose()
      pool = new FakeManaPool(10)
      manipulation = new Manipulation(host.asEngine(), physics, player, playerRenderer, pool)
    })

    it('drains upkeep while a block stays held', () => {
      click()
      expect(manipulation.selectedBlock).toBe(target)

      host.step(1) // 60 steps × 0.05

      expect(manipulation.selectedBlock).toBe(target)
      expect(pool.mana).toBeCloseTo(10 - 60 * UPKEEP, 6)
    })

    it('applyTuning replaces the mana costs wholesale for the steps that follow', () => {
      manipulation.applyTuning(
        resolveLevelTuning({ tuning: { manaCosts: { manaSelectionPerSecond: 6 } } }),
      )

      click()
      expect(manipulation.selectedBlock).toBe(target)
      host.step(1) // 60 steps × (1/60)·6
      expect(pool.mana).toBeCloseTo(10 - 6, 6)

      manipulation.applyTuning(
        resolveLevelTuning({ tuning: { manaCosts: { manaSelectionPerSecond: 1.2 } } }),
      )
      host.step(1) // 60 steps × (1/60)·1.2
      expect(pool.mana).toBeCloseTo(10 - 6 - 1.2, 6)
    })

    it('depletes the pool and releases the hold when upkeep cannot be paid', () => {
      pool.mana = 0.049 // one upkeep tick short
      click()
      expect(manipulation.selectedBlock).toBe(target)

      host.step(STEP)

      expect(pool.mana).toBe(0)
      expect(manipulation.selectedBlock).toBeNull()
      expect(target.state).toBe('resting') // released over its support
    })

    it('charges one notch of stretch for the volume it grows into', () => {
      click()
      press('KeyX') // none -> x
      release('KeyX')
      wheel(-120)
      host.step(STEP)

      expect(target.halfExtents.x).toBeCloseTo(1)
      expect(pool.mana).toBeCloseTo(10 - UPKEEP - FULL_NOTCH, 6)
    })

    it('charges a partially blocked notch only for the applied volume', () => {
      // Neighbor face at z = -5.9: the notch stops at half-extent 0.9, so the
      // notch applies 0.15 of its 0.25 and costs 8·0.75·0.5·0.9·0.5 = 1.35.
      physics.addBlock({
        center: new THREE.Vector3(0, 0.5, -6.65),
        size: new THREE.Vector3(1.5, 1, 1.5),
      })
      click()
      press('KeyX') // none -> x -> y -> z: stretch toward the neighbor
      release('KeyX')
      press('KeyX')
      release('KeyX')
      press('KeyX')
      release('KeyX')
      wheel(-120)
      host.step(STEP)

      expect(target.halfExtents.z).toBeCloseTo(0.9, 6)
      expect(pool.mana).toBeCloseTo(10 - UPKEEP - 1.35, 6)
    })

    it('skips a stretch the pool cannot pay for, without touching mana', () => {
      click()
      press('KeyX') // none -> x
      release('KeyX')
      pool.mana = UPKEEP + FULL_NOTCH / 2 // after upkeep: half of one notch's cost
      wheel(-120)
      host.step(STEP)

      expect(target.halfExtents.x).toBeCloseTo(0.75)
      expect(pool.mana).toBeCloseTo(FULL_NOTCH / 2, 6)
      // The selection survives: only a depleted pool drops the hold.
      expect(manipulation.selectedBlock).toBe(target)
    })

    it('releases the hold once a stretch spends the last mana', () => {
      click()
      press('KeyX') // none -> x
      release('KeyX')
      pool.mana = UPKEEP + FULL_NOTCH // exactly one step of upkeep plus one notch
      wheel(-120)
      host.step(STEP)

      expect(target.halfExtents.x).toBeCloseTo(1)
      expect(pool.mana).toBe(0)
      expect(manipulation.selectedBlock).toBeNull()
    })

    it('gates rotation behind the per-step cost and pays by the turned arc', () => {
      click()
      press('KeyQ')

      pool.mana = UPKEEP + ROTATION_STEP / 2 // enough upkeep, not enough turning
      host.step(STEP)
      expect(target.yaw).toBe(0)
      expect(pool.mana).toBeCloseTo(ROTATION_STEP / 2, 6)

      pool.mana = 1
      host.step(STEP) // upkeep + one full 2° turn
      expect(target.yaw).toBeGreaterThan(0.03)
      expect(pool.mana).toBeCloseTo(1 - UPKEEP - ROTATION_STEP, 6)

      release('KeyQ')
    })

    it('gates keyboard movement behind the per-step cost and pays by the covered distance', () => {
      click()
      press('ArrowUp')

      pool.mana = UPKEEP + MOVE_STEP / 2
      host.step(STEP)
      expect(target.position.z).toBeCloseTo(-5, 6)
      expect(pool.mana).toBeCloseTo(MOVE_STEP / 2, 6)

      pool.mana = 1
      host.step(STEP) // upkeep + a full step of carrying at 10 m/s
      expect(target.position.z).toBeLessThan(-5.15)
      expect(pool.mana).toBeCloseTo(1 - UPKEEP - MOVE_STEP, 6)

      release('ArrowUp')
    })

    it('refuses a new selection while the pool is empty', () => {
      pool.mana = 0
      click()

      expect(manipulation.selectedBlock).toBeNull()
      expect(target.state).toBe('resting')
    })
  })

  describe('audio feedback events (batch B)', () => {
    it('announces the hold with the block volume and live position', () => {
      const events: Array<{ volume: number; position: THREE.Vector3 }> = []
      const off = eventBus.on('manipulation:selected', (payload) =>
        events.push({ volume: payload.volume, position: payload.position.clone() }),
      )
      try {
        click()
        expect(events).toHaveLength(1)
        expect(events[0].volume).toBeCloseTo(2.25, 5) // 1.5 × 1 × 1.5
        expect(events[0].position.x).toBeCloseTo(target.position.x, 5)
        expect(events[0].position.z).toBeCloseTo(target.position.z, 5)
      } finally {
        off()
      }
    })

    it('announces every committed stretch notch with its sign', () => {
      click()
      press('KeyX') // none -> x
      release('KeyX')
      const amounts: number[] = []
      const off = eventBus.on('manipulation:stretched', ({ amount }) => amounts.push(amount))
      try {
        wheel(-120) // one notch, grow
        manipulation.fixedUpdate(STEP)
        wheel(-120) // two notches banked across two events, one step
        wheel(-120)
        manipulation.fixedUpdate(STEP)
        wheel(120) // shrink one notch
        manipulation.fixedUpdate(STEP)
        expect(amounts).toEqual([0.25, 0.25, 0.25, -0.25])
      } finally {
        off()
      }
    })

    it('announces one rotation step per fixed step while Q is held, ending blocked', () => {
      // The stopper scenario: the block rotates freely, then jams against it.
      const long = physics.addBlock({
        center: new THREE.Vector3(-6, 0.5, -2),
        size: new THREE.Vector3(4, 1, 1),
      })
      const stopper = physics.addBlock({
        center: new THREE.Vector3(-4.4, 0.5, -3.6),
        size: new THREE.Vector3(1.5, 1, 1.5),
      })
      host.getCamera().position.set(-6, 2, 0)
      host.getCamera().lookAt(long.position)
      host.render()
      click()

      const events: Array<{ applied: number; blocked: boolean }> = []
      const off = eventBus.on('manipulation:rotated', ({ applied, blocked }) =>
        events.push({ applied, blocked }),
      )
      try {
        press('KeyQ')
        host.step(1.5) // 90 fixed steps, free first and jammed later
        release('KeyQ')
      } finally {
        off()
      }

      expect(events).toHaveLength(90) // one event per held step, blocked ones included
      expect(events[0].blocked).toBe(false)
      expect(events[events.length - 1].blocked).toBe(true)
      expect(events[events.length - 1].applied).toBe(0)
      expect(blocksOverlap(long, stopper)).toBe(false)
    })

    it('announces one carry step per fixed step while an arrow key is held', () => {
      click()
      const events: Array<{ applied: number; blocked: boolean }> = []
      const off = eventBus.on('manipulation:moved', ({ applied, blocked }) =>
        events.push({ applied, blocked }),
      )
      try {
        press('ArrowUp') // toward -Z, the way the player faces
        host.step(0.2) // 12 fixed steps at 10 m/s
        release('ArrowUp')
      } finally {
        off()
      }

      expect(events).toHaveLength(12)
      for (const event of events) {
        expect(event.applied).toBeGreaterThan(0)
        expect(event.blocked).toBe(false)
      }
    })
  })
})
