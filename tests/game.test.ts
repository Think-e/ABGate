// @vitest-environment happy-dom
import * as THREE from 'three'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { cameraConfig } from '../src/config/camera'
import type { LevelTuning } from '../src/config/level'
import { input, MouseButton } from '../src/core/InputManager'
import { CameraShake } from '../src/entities/camera/CameraShake'
import type { CharacterBody } from '../src/entities/character/CharacterBody'
import { eventBus } from '../src/events'
import type { Game } from '../src/game'
import { createGame } from '../src/game'
import { LEVELS } from '../src/levels'
import type { Block } from '../src/systems/Blocks'
import { DebugPanel } from '../src/ui/DebugPanel'
import { Hud } from '../src/ui/Hud'
import type { LevelData, LevelGoalSpec, LevelSearchlightSpec } from '../src/world/LevelData'
import { expectCameraAt } from './helpers/camera'
import { FakeLoopHost } from './helpers/FakeLoopHost'
import { key, mouse, press } from './helpers/inputEvents'
import { makeLevel } from './helpers/level'

// Tuned numbers well away from the defaults, so which set is active is obvious.
const TUNING: LevelTuning = {
  vitals: { maxHealth: 80 },
  damage: { safeFallHeight: 1, fallDamagePerMeter: 20 },
  manaCosts: { manaSelectionPerSecond: 10 },
  searchlights: { damagePerSecond: 8 },
}

function tunedLevel(id: string, searchlights: readonly LevelSearchlightSpec[] = []): LevelData {
  return makeLevel(id, { searchlights, tuning: TUNING })
}

// One lamp whose beam only sweeps over the spawn after ~4 s, so a run that
// stays under that length opens unlit and its facings still visibly advance.
const LAMP: LevelSearchlightSpec = {
  position: [4, 9, -4],
  halfAngle: 0.3,
  range: 20,
  pitch: 0.7,
  initialYaw: 0.3,
  angularSpeed: 0.45,
}

// A goal beside the crate, with a lamp shining straight down onto it: anyone
// standing there is lit for as long as the simulation runs.
const GOAL: LevelGoalSpec = { center: [6, 1.5, -3], size: [2, 3, 2] }
const LAMP_OVER_GOAL: LevelSearchlightSpec = {
  position: [6, 9, -3],
  halfAngle: 0.3,
  range: 20,
  pitch: Math.PI / 2,
  initialYaw: 0,
  angularSpeed: 0,
}

/** A promise the test settles by hand. */
function deferred<T>(): {
  readonly promise: Promise<T>
  resolve(value: T): void
  reject(reason?: unknown): void
} {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

/** Drain pending microtasks created by promise chains. */
async function flushPromises(): Promise<void> {
  await Promise.resolve()
  await Promise.resolve()
}

let host: FakeLoopHost
let game: Game
let crate: Block

beforeEach(() => {
  input.init(document.createElement('canvas'), eventBus)
  host = new FakeLoopHost()
  game = createGame(host.asEngine(), { initialLevel: makeLevel('a') })
  // The game opens in the menu over its backdrop level; start that level, as
  // clicking its card does, and let everything settle for one step.
  game.session.startLevel(game.world.currentLevel!)
  crate = crateOf()
  host.step(1 / 60)
})

afterEach(() => {
  game.dispose()
  input.dispose()
  // The session disables game input outside `playing`; restore for whoever
  // shares the singleton next.
  input.setEnabled(true)
  vi.restoreAllMocks()
})

/** The level's only movable block: the crate in front of the spawn. */
function crateOf(): Block {
  const found = [...game.physics.blocks].find((block) => !block.fixed)
  expect(found, 'the crate should be registered').toBeDefined()
  return found!
}

/** Where a world point currently sits on screen, in client pixels. */
function onScreen(point: THREE.Vector3): { clientX: number; clientY: number } {
  game.camera.updateMatrixWorld()
  const ndc = point.clone().project(game.camera)
  return {
    clientX: ((ndc.x + 1) / 2) * window.innerWidth,
    clientY: ((1 - ndc.y) / 2) * window.innerHeight,
  }
}

/** Left-click a world point, the way the player clicks the block under the pointer. */
function clickOn(point: THREE.Vector3): void {
  const { clientX, clientY } = onScreen(point)
  mouse('mousemove', { clientX, clientY })
  mouse('mousedown', { button: MouseButton.left, clientX, clientY })
  mouse('mouseup', { button: MouseButton.left, clientX, clientY })
  // The click is picked inside the fixed step; flush it at dt 0, so it costs
  // no time, upkeep, or lamp sweep of its own.
  game.manipulation.fixedUpdate(0)
}

/** Grab the crate through a real click and check the hold took. */
function grabCrate(): void {
  clickOn(crate.position)
  expect(game.manipulation.selectedBlock).toBe(crate)
  expect(crate.state).toBe('held')
}

/** The level menu's cards, one per registered level. */
function levelCards(): HTMLButtonElement[] {
  return Array.from(document.querySelectorAll<HTMLButtonElement>('.level-menu__card'))
}

/** Click the menu button labeled `label` inside the in-play status strip. */
function clickStatusButton(label: string): void {
  const button = Array.from(
    document.querySelectorAll<HTMLButtonElement>('.level-menu__status .ui-button'),
  ).find((candidate) => candidate.textContent === label)
  expect(button, `the status strip should have a ${label} button`).toBeDefined()
  button!.click()
}

describe('createGame', () => {
  describe('a held block when the level reloads', () => {
    it('is released, not carried into the level started from the menu', () => {
      grabCrate()

      press('Escape') // playing → menu
      levelCards()[0].click() // start the first registered level
      expect(game.world.currentLevel).toBe(LEVELS[0])

      // Let go while the old level was still loaded: the crate was released
      // where it stood and left with that level.
      expect(game.manipulation.selectedBlock).toBeNull()
      expect(game.manipulation.hoveredBlock).toBeNull()
      expect(crate.state).toBe('resting')

      // A second of play in the new level: no upkeep for a vanished block.
      host.step(1)
      expect(game.vitals.mana).toBe(game.vitals.maxMana)
      expect(game.physics.checkInvariants()).toEqual([])
    })

    it('is released on restart, so nothing drops into the fresh run', () => {
      grabCrate()
      // Carry it overhead, as a player holding a block while walking around does.
      game.physics.setPose(crate, new THREE.Vector3(0, 4, 0), crate.halfExtents, crate.yaw)

      clickStatusButton('重开')

      expect(game.manipulation.selectedBlock).toBeNull()
      // Released into the old level, mid-air: unsupported, it began to fall
      // there and left with that level instead of hovering here as a hold.
      expect(crate.state).toBe('falling')
      // The reloaded level brought its own crate, back on the ground.
      const fresh = crateOf()
      expect(fresh).not.toBe(crate)
      expect(fresh.position).toEqual(new THREE.Vector3(0, 0.5, -3))

      // A click on bare ground releases nothing: two seconds on nothing has
      // fallen on the character, nothing invisible floats overhead, and both
      // pools are untouched.
      clickOn(new THREE.Vector3(6, 0, -3))
      host.step(2)
      expect(game.vitals.health).toBe(game.vitals.maxHealth)
      expect(game.vitals.mana).toBe(game.vitals.maxMana)
      expect(
        game.physics.raycast(new THREE.Vector3(0, 1.15, 0), new THREE.Vector3(0, 1, 0), 10),
      ).toBeNull()
      expect(game.physics.checkInvariants()).toEqual([])
    })
  })

  describe('death restart', () => {
    it('resets the character, both pools, the selection, and the level', () => {
      game.session.startLevel(makeLevel('a', { searchlights: [LAMP] }))
      crate = crateOf()
      const subscribers = host.subscriberCount
      grabCrate()
      host.step(2) // the lamp sweeps 0.9 rad away from its initial facing
      expect(game.searchlights.lights[0].yaw).toBeCloseTo(LAMP.initialYaw + 0.9, 5)

      game.vitals.depleteHealth('fall')
      host.step(1 / 60) // the restart is applied at the end of the fatal step

      expect(game.session.state).toBe('playing')
      expect(game.session.deaths).toBe(1)
      expect(game.vitals.health).toBe(game.vitals.maxHealth)
      expect(game.vitals.mana).toBe(game.vitals.maxMana)
      expect(game.player.simulationPosition).toEqual(new THREE.Vector3(0, 1.15, 0))
      expect(game.player.velocity.length()).toBe(0)
      expect(game.manipulation.selectedBlock).toBeNull()
      // The level is back to its initial state under new block objects.
      expect(game.physics.blocks).not.toContain(crate)
      expect(game.physics.blockCount).toBe(2)
      expect(game.physics.checkInvariants()).toEqual([])
      expect(game.searchlights.lights[0].yaw).toBeCloseTo(LAMP.initialYaw, 5)
      expect(game.searchlights.isPlayerLit).toBe(false)
      // Reloading reuses the systems; nothing re-registered behind the loop.
      expect(host.subscriberCount).toBe(subscribers)
    })
  })

  describe('camera poses', () => {
    it('switches the pose the frame after the view mode changes', () => {
      host.render()
      expectCameraAt(game.camera, 0, 4.15, 6)

      press('F5') // first person: the eye over the character
      host.render()
      expectCameraAt(game.camera, 0, 2.05, 0)

      press('F5') // back on the orbit
      host.render()
      expectCameraAt(game.camera, 0, 4.15, 6)
    })

    it('stops following once the game is disposed', () => {
      host.render()
      const drawn = game.camera.position.clone()

      game.dispose()
      game.playerRenderer.position.set(10, 0, 0)
      host.render()

      expect(game.camera.position).toEqual(drawn)
    })
  })

  describe('camera shake', () => {
    // The clock position where the sway sits at its quarter period, so the
    // expected offsets are plain amplitude multiples.
    const QUARTER_PERIOD = 1 / (4 * cameraConfig.shake.frequencyHz.right)
    const SWAY = cameraConfig.shake.thirdPerson.positionAmplitude

    it('leaves a still camera exactly on its pose, however long the frames run', () => {
      host.render(0, 1) // a long frame with no movement and no landing

      expectCameraAt(game.camera, 0, 4.15, 6)
    })

    it('kicks on a landing, swings up from zero, and settles back exactly', () => {
      eventBus.emit('player:landed', { fallDistance: 2 }) // trauma capped at 1
      host.render() // the event frame: every channel starts from zero phase
      expectCameraAt(game.camera, 0, 4.15, 6)

      // A quarter period later the sway is at full swing, but the same span
      // also decayed the trauma by 2/9 (1.6 per second over 1/(4·1.8) s),
      // leaving 7/9 of it.
      host.render(0, QUARTER_PERIOD)
      expectCameraAt(game.camera, SWAY * (7 / 9) ** 2, 4.15, 6)

      for (let time = 0; time < 1; time += 0.2) host.render(0, 0.2) // decay past 1/1.6
      expectCameraAt(game.camera, 0, 4.15, 6)
    })

    it('kicks on a wall impact with the speed beyond the threshold', () => {
      eventBus.emit('player:hitWall', { excessSpeed: 3 }) // trauma 0.25 × 3 = 0.75
      host.render() // the event frame: zero phase, no offset
      expectCameraAt(game.camera, 0, 4.15, 6)

      // The quarter period decays the trauma by 2/9, leaving 19/36 of it.
      host.render(0, QUARTER_PERIOD)
      expectCameraAt(game.camera, SWAY * (19 / 36) ** 2, 4.15, 6)

      for (let time = 0; time < 1; time += 0.2) host.render(0, 0.2) // decay to zero
      expectCameraAt(game.camera, 0, 4.15, 6)
    })

    it('shakes while walking and drains away after the step stops', () => {
      key('keydown', 'KeyD') // sideways, clear of the crate
      host.step(1) // up to speed; the frames' zero delta keeps the clock at 0
      const settled = game.camera.position.clone()

      host.render(0, QUARTER_PERIOD) // the movement floor at full speed: trauma ≈ 0.5
      expect(game.camera.position.x).toBeCloseTo(settled.x + 0.25 * SWAY, 3)
      expect(game.camera.position.y).toBeCloseTo(settled.y, 5)
      expect(game.camera.position.z).toBeCloseTo(settled.z, 5)

      key('keyup', 'KeyD')
      host.step(1) // the player coasts to a stop; the frames' zero delta also freeze the trauma
      host.render(0, 1) // real time: the decay drains it to the damped velocity's tiny floor
      // The orbit itself adds nothing along world x at this facing, so the
      // difference from the player is the shake — gone below a micrometer.
      expect(game.camera.position.x - game.playerRenderer.position.x).toBeCloseTo(0, 6)
    })

    it('freezes the offset while paused', () => {
      eventBus.emit('player:landed', { fallDistance: 2 })
      host.render(0, QUARTER_PERIOD)
      const shaken = game.camera.position.clone()
      expect(shaken).not.toEqual(new THREE.Vector3(0, 4.15, 6))

      press('Escape') // playing → menu, the engine pauses
      host.step(1) // menu frames must not advance the clock or the decay
      host.render(0, 1)

      expect(game.camera.position).toEqual(shaken)
    })

    it('ignores landings once disposed', () => {
      host.render()
      const drawn = game.camera.position.clone()

      game.dispose()
      eventBus.emit('player:landed', { fallDistance: 2 })
      host.render(0, 1)

      expect(game.camera.position).toEqual(drawn)
    })
  })

  describe('a cleared level', () => {
    it('cannot be resumed from the menu, so nothing runs and it does not clear twice', () => {
      game.session.startLevel(makeLevel('goal', { searchlights: [LAMP_OVER_GOAL], goal: GOAL }))
      game.player.spawn(new THREE.Vector3(6, 1.15, -3), 0) // in the goal, under the lamp
      host.step(1 / 60)
      expect(game.session.state).toBe('cleared')
      const health = game.vitals.health // the lit step that cleared the level hurt
      expect(health).toBeLessThan(game.vitals.maxHealth)

      press('Escape') // cleared → menu
      press('Escape') // would resume
      host.step(1 / 60)

      expect(game.session.state).toBe('menu')
      expect(game.session.elapsedSeconds).toBeCloseTo(1 / 60, 5)
      expect(game.vitals.health).toBe(health) // no leaked step under the lamp
    })
  })

  describe('pausing', () => {
    it('freezes the frame as it was drawn instead of a step back', () => {
      key('keydown', 'KeyD') // sideways, clear of the crate
      host.step(1) // walking speed
      host.render(0.9) // the frame on screen: 90% of the way to the latest step
      const drawn = game.playerRenderer.position.clone()
      const camera = game.camera.position.clone()
      expect(drawn).not.toEqual(game.player.simulationPosition) // mid-step

      press('Escape') // playing → menu
      host.step(1) // a second in the menu: still frames only

      // The camera rides on the blended position, so a player snapped back to
      // its previous step would drag the backdrop behind the menu with it.
      expect(game.playerRenderer.position).toEqual(drawn)
      expect(game.camera.position).toEqual(camera)
    })

    it('draws the step that cleared the level from the state that step began in', () => {
      game.session.startLevel(makeLevel('goal', { goal: GOAL }))
      game.player.spawn(new THREE.Vector3(4, 1.15, -3), 0) // a short walk to the goal
      key('keydown', 'KeyD')
      while (game.player.simulationPosition.x < 4.45) {
        host.step(1 / 60)
      }
      host.render(0.9) // the frame before: 90% of the way to the latest step

      host.step(1 / 60) // this step reaches the goal and pauses the loop
      expect(game.session.state).toBe('cleared')

      // Nothing of that step is blended into the still behind the dialog.
      expect(host.fixedAlpha).toBe(0)
    })

    it('pauses into the user manual from its corner button and continues on 返回', () => {
      host.step(1)
      const drawn = game.playerRenderer.position.clone()
      const elapsed = game.session.elapsedSeconds

      document.querySelector<HTMLButtonElement>('.manual__open')!.click()

      expect(game.session.state).toBe('manual')
      expect(host.isSimulationPaused).toBe(true)
      expect(input.enabled).toBe(false)
      expect(document.querySelector('.manual__panel--visible')).not.toBeNull()

      host.step(1) // still frames only while the manual is up
      expect(game.session.elapsedSeconds).toBe(elapsed)
      expect(game.playerRenderer.position).toEqual(drawn)

      document.querySelector<HTMLButtonElement>('.manual__back')!.click()

      expect(game.session.state).toBe('playing')
      expect(host.isSimulationPaused).toBe(false)
      expect(input.enabled).toBe(true)
      expect(document.querySelector('.manual__panel--visible')).toBeNull()
    })
  })

  describe('per-frame pipeline', () => {
    it('runs every frame step in the pinned order, from one loop subscription', () => {
      // One fixed-step pipeline and one per-frame pipeline: no system
      // subscribes to the loop by itself, so the order cannot drift with the
      // construction order in createGame.
      expect(host.subscriberCount).toBe(2)

      // Each spy calls through, and vitest numbers every call globally, so a
      // step's first call places it in the frame's sequence. The camera step
      // is marked by the shake it layers last onto the pose.
      const steps = [
        ['blocks', vi.spyOn(game.world.blockRenderer, 'update')],
        ['searchlights', vi.spyOn(game.world.searchlightRenderer, 'update')],
        ['player', vi.spyOn(game.playerRenderer, 'update')],
        ['camera', vi.spyOn(CameraShake.prototype, 'apply')],
        ['manipulation', vi.spyOn(game.manipulation, 'update')],
        ['hud', vi.spyOn(Hud.prototype, 'update')],
        ['debug panel', vi.spyOn(DebugPanel.prototype, 'update')],
        ['audio', vi.spyOn(game.audio, 'update')],
      ] as const

      host.render(0, 1 / 60)

      const ran = steps
        .map(([step, spy]) => ({
          step,
          calls: spy.mock.calls.length,
          at: spy.mock.invocationCallOrder[0],
        }))
        .sort((a, b) => a.at - b.at)
      expect(ran.map(({ step, calls }) => `${step} ×${calls}`)).toEqual(
        steps.map(([step]) => `${step} ×1`),
      )
    })
  })

  it('dispose() tears down every system, releasing what is held', () => {
    grabCrate()

    game.dispose()

    expect(host.subscriberCount).toBe(0)
    expect(host.getScene().children).toHaveLength(0)
    expect(game.physics.blockCount).toBe(0)
    expect(game.world.currentLevel).toBeNull()
    expect(crate.state).toBe('resting')
    expect(document.querySelector('.hud, .level-menu, .manual, .debug-panel')).toBeNull()
  })

  describe('per-level tuning', () => {
    it('boots into a tuned level with its numbers applied', () => {
      // A listener subscribed before the game exists, like any future
      // `world:loaded` subscriber: the boot level has to reach it like each
      // later load, instead of loading silently inside World's constructor.
      let loads = 0
      const unsubscribe = eventBus.on('world:loaded', () => {
        loads += 1
      })
      const bootHost = new FakeLoopHost()
      const bootGame = createGame(bootHost.asEngine(), { initialLevel: tunedLevel('tuned-boot') })
      try {
        expect(loads).toBe(1)
        expect(bootGame.vitals.maxHealth).toBe(80)
        expect(bootGame.vitals.health).toBe(80) // fresh pools at the level's max

        bootGame.session.startLevel(bootGame.world.currentLevel!)
        expect(loads).toBe(2) // a level started from the menu is announced too
      } finally {
        bootGame.dispose()
        unsubscribe()
      }
    })

    it('startLevel applies a level tuning and an untuned level restores the defaults', () => {
      game.session.startLevel(tunedLevel('tuned'))
      expect(game.vitals.maxHealth).toBe(80)
      expect(game.vitals.health).toBe(80)

      // The level's damage rules: a 2 m fall hurts (safe height 1, 20 per m).
      eventBus.emit('player:landed', { fallDistance: 2 })
      expect(game.vitals.health).toBe(60)

      game.session.startLevel(makeLevel('plain'))
      expect(game.vitals.maxHealth).toBe(100)
      expect(game.vitals.health).toBe(100)
      // The same fall is inside the default safe height: untouched.
      eventBus.emit('player:landed', { fallDistance: 2 })
      expect(game.vitals.health).toBe(100)

      // Selection upkeep is back to the default 3 per second.
      crate = crateOf()
      grabCrate()
      host.step(1)
      expect(game.vitals.mana).toBeCloseTo(100 - 3, 5)
    })

    it('uses the tuned searchlight damage and selection upkeep together', () => {
      game.session.startLevel(tunedLevel('lit', [LAMP_OVER_GOAL]))
      crate = crateOf()
      // Stand under the static lamp, holding the crate, for one second.
      game.player.spawn(new THREE.Vector3(6, 1.15, -3), 0)
      grabCrate()
      host.step(1)

      expect(game.vitals.health).toBeCloseTo(80 - 8, 5) // 8/s under the beam
      expect(game.vitals.mana).toBeCloseTo(100 - 10, 5) // 10/s selection upkeep
    })
  })

  describe('character body factory', () => {
    interface FakeBody extends CharacterBody {
      updates: number
      resets: number
      disposes: number
      readonly parentOnDispose: Array<THREE.Object3D | null>
    }

    function makeFakeBody(): FakeBody {
      const object = new THREE.Group()
      const body: FakeBody = {
        object,
        updates: 0,
        resets: 0,
        disposes: 0,
        parentOnDispose: [],
        update() {
          body.updates += 1
        },
        reset() {
          body.resets += 1
        },
        dispose() {
          body.disposes += 1
          body.parentOnDispose.push(object.parent)
        },
      }
      return body
    }

    /** Locate the default capsule mesh inside a scene graph, if still mounted. */
    function findCapsule(scene: THREE.Scene): THREE.Mesh | null {
      let found: THREE.Mesh | null = null
      scene.traverse((child) => {
        if (child instanceof THREE.Mesh && child.geometry instanceof THREE.CapsuleGeometry) {
          found = child
        }
      })
      return found
    }

    afterEach(() => {
      vi.restoreAllMocks()
    })

    it('keeps the capsule while loading, swaps on resolve, and disposes on teardown', async () => {
      const pending = deferred<CharacterBody>()
      const localHost = new FakeLoopHost()
      const localGame = createGame(localHost.asEngine(), {
        initialLevel: makeLevel('char'),
        character: () => pending.promise,
      })

      const loaded = makeFakeBody()
      try {
        // Default capsule stays in the scene until the async factory finishes.
        expect(findCapsule(localHost.getScene())).not.toBeNull()
        expect(loaded.object.parent).toBeNull()

        pending.resolve(loaded)
        await flushPromises()

        expect(findCapsule(localHost.getScene())).toBeNull()
        expect(loaded.object.parent).not.toBeNull()
        expect(loaded.object.parent?.parent).toBe(localHost.getScene())

        // Starting a level resets the swapped body, and rendering drives update().
        localGame.session.startLevel(localGame.world.currentLevel!)
        expect(loaded.resets).toBe(1)

        localHost.render(0, 1 / 60)
        expect(loaded.updates).toBe(1)
      } finally {
        localGame.dispose()
      }

      expect(loaded.disposes).toBe(1)
      expect(loaded.parentOnDispose).toEqual([null])
      expect(localHost.getScene().children).toHaveLength(0)
    })

    it('disposes the resolved body directly when the game was already disposed', async () => {
      const pending = deferred<CharacterBody>()
      const localHost = new FakeLoopHost()
      const localGame = createGame(localHost.asEngine(), {
        initialLevel: makeLevel('char-disposed'),
        character: () => pending.promise,
      })

      localGame.dispose()
      expect(localHost.getScene().children).toHaveLength(0)

      const late = makeFakeBody()
      pending.resolve(late)
      await flushPromises()

      expect(late.disposes).toBe(1)
      expect(late.parentOnDispose).toEqual([null])
      expect(late.object.parent).toBeNull()
      expect(late.updates).toBe(0)
      expect(localHost.getScene().children).toHaveLength(0)
    })

    it('keeps the default capsule when the factory rejects or throws', async () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
      const pending = deferred<CharacterBody>()
      const localHost = new FakeLoopHost()
      const localGame = createGame(localHost.asEngine(), {
        initialLevel: makeLevel('char-fail'),
        character: () => pending.promise,
      })

      try {
        pending.reject(new Error('404'))
        await flushPromises()

        expect(warn).toHaveBeenCalledTimes(1)
        expect(findCapsule(localHost.getScene())).not.toBeNull()
        localHost.render(0, 1 / 60)
      } finally {
        localGame.dispose()
      }

      // Rejection arriving after disposal stays silent and does not surface unhandled.
      const latePending = deferred<CharacterBody>()
      const lateHost = new FakeLoopHost()
      const lateGame = createGame(lateHost.asEngine(), {
        initialLevel: makeLevel('char-late-fail'),
        character: () => latePending.promise,
      })
      lateGame.dispose()
      latePending.reject(new Error('cancelled'))
      await flushPromises()
      expect(warn).toHaveBeenCalledTimes(1)

      // A synchronous throw from the factory also falls back to the capsule.
      const syncHost = new FakeLoopHost()
      const syncGame = createGame(syncHost.asEngine(), {
        initialLevel: makeLevel('char-sync-fail'),
        character: () => {
          throw new Error('sync boom')
        },
      })
      try {
        expect(warn).toHaveBeenCalledTimes(2)
        expect(findCapsule(syncHost.getScene())).not.toBeNull()
      } finally {
        syncGame.dispose()
      }
    })
  })

  // The block texture rides the same async-asset path as the character body.
  describe('block texture factory', () => {
    /** Every block material of a game; all of them should carry the texture. */
    function blockMaterials(of: Game): THREE.MeshStandardMaterial[] {
      return of.world.blockRenderer.instancedMeshes.map(
        (mesh) => mesh.material as THREE.MeshStandardMaterial,
      )
    }

    afterEach(() => {
      vi.restoreAllMocks()
    })

    it('textures the blocks once the factory resolves and releases both maps on teardown', async () => {
      const blockMap = new THREE.Texture()
      const groundMap = new THREE.Texture()
      let releases = 0
      for (const texture of [blockMap, groundMap]) {
        texture.addEventListener('dispose', () => {
          releases += 1
        })
      }
      const localHost = new FakeLoopHost()
      const localGame = createGame(localHost.asEngine(), {
        initialLevel: makeLevel('tex'),
        blockTextures: () => Promise.resolve({ block: blockMap, ground: groundMap }),
      })

      try {
        // The blocks exist before the textures do, flat-colored until then.
        const materials = blockMaterials(localGame)
        expect(materials.length).toBeGreaterThan(0)
        expect(materials.every((material) => material.map === null)).toBe(true)

        await flushPromises()

        expect(materials.every((material) => material.map === blockMap)).toBe(true)
      } finally {
        localGame.dispose()
      }

      expect(releases).toBe(2)
    })

    it('keeps the blocks flat-colored when the factory rejects, silently so after disposal', async () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
      const localHost = new FakeLoopHost()
      const localGame = createGame(localHost.asEngine(), {
        initialLevel: makeLevel('tex-fail'),
        blockTextures: () => Promise.reject(new Error('404')),
      })

      try {
        await flushPromises()

        expect(warn).toHaveBeenCalledTimes(1)
        expect(warn.mock.calls[0][0]).toBe('Failed to load block textures; keeping flat colors:')
        expect(blockMaterials(localGame).every((material) => material.map === null)).toBe(true)
      } finally {
        localGame.dispose()
      }

      // Textures that arrive once the game is gone are released, not applied.
      const pending = deferred<{ block: THREE.Texture; ground: THREE.Texture }>()
      const lateGame = createGame(new FakeLoopHost().asEngine(), {
        initialLevel: makeLevel('tex-disposed'),
        blockTextures: () => pending.promise,
      })
      const lateBlock = new THREE.Texture()
      const lateGround = new THREE.Texture()
      let lateReleases = 0
      for (const texture of [lateBlock, lateGround]) {
        texture.addEventListener('dispose', () => {
          lateReleases += 1
        })
      }
      lateGame.dispose()
      pending.resolve({ block: lateBlock, ground: lateGround })
      await flushPromises()

      expect(lateReleases).toBe(2)
      expect(warn).toHaveBeenCalledTimes(1)
    })
  })
})
