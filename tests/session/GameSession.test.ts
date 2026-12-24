import * as THREE from 'three'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { physicsConfig } from '../../src/config/physics'
import { playerConfig } from '../../src/config/player'
import { eventBus, type GameEvents } from '../../src/core/EventBus'
import { input } from '../../src/core/InputManager'
import { PlayerVitals } from '../../src/entities/PlayerVitals'
import type { GamePlayerView, GameWorldView } from '../../src/session/GameSession'
import { GameSession, isInsideGoal } from '../../src/session/GameSession'
import type { LevelData, LevelGoalSpec } from '../../src/world/LevelData'
import { FakeLoopHost } from '../helpers/FakeLoopHost'
import { makeLevel } from '../helpers/level'

// A goal far enough from the spawn that standing at spawn does not clear.
const GOAL: LevelGoalSpec = { center: [10, 1, -10], size: [2, 2, 2] }

const LEVEL_A = makeLevel('a', { goal: GOAL })
const LEVEL_B = makeLevel('b')

class StubWorld implements GameWorldView {
  loaded: LevelData[] = []
  currentLevel: LevelData | null = null

  load(level: LevelData): void {
    this.loaded.push(level)
    this.currentLevel = level
  }
}

class StubPlayer implements GamePlayerView {
  readonly simulationPosition = new THREE.Vector3(0, 1.15, 0)
  spawns: { position: THREE.Vector3 | undefined; yaw: number | undefined }[] = []

  spawn(position?: THREE.Vector3, yaw?: number): void {
    if (position) {
      this.simulationPosition.copy(position)
    }
    this.spawns.push({ position: position?.clone(), yaw })
  }
}

let host: FakeLoopHost
let world: StubWorld
let player: StubPlayer
let vitals: PlayerVitals
let session: GameSession
// Undo the current test's bus subscriptions; the bus is a module singleton.
const unsubscribeAll: (() => void)[] = []

function on<K extends keyof GameEvents>(event: K, handler: (payload: GameEvents[K]) => void) {
  unsubscribeAll.push(eventBus.on(event, handler))
}

function pressEscape(): void {
  eventBus.emit('input:keyDown', { code: 'Escape' })
}

beforeEach(() => {
  host = new FakeLoopHost()
  world = new StubWorld()
  player = new StubPlayer()
  vitals = new PlayerVitals()
  session = new GameSession(host.asEngine(), world, player, vitals)
  // The session no longer subscribes to the loop itself; its step is driven
  // by the composition root's pipeline, which the tests mirror here.
  host.onFixedUpdate((deltaTime) => session.fixedUpdate(deltaTime))
})

afterEach(() => {
  session.dispose()
  for (const unsubscribe of unsubscribeAll.splice(0)) {
    unsubscribe()
  }
  // The session disables game input in non-playing states; restore for the
  // other suites sharing the singleton.
  input.setEnabled(true)
})

describe('GameSession', () => {
  it('starts in the menu with the simulation paused and input disabled', () => {
    expect(session.state).toBe('menu')
    expect(host.isSimulationPaused).toBe(true)
    expect(input.enabled).toBe(false)
    expect(world.loaded).toHaveLength(0)
  })

  describe('startLevel', () => {
    it('loads the level, respawns, refills pools, unpauses, and enables input', () => {
      vitals.damage(40, 'fall')

      session.startLevel(LEVEL_A)

      expect(world.loaded).toEqual([LEVEL_A])
      expect(player.spawns).toEqual([{ position: new THREE.Vector3(0, 1.15, 0), yaw: 0 }])
      expect(vitals.health).toBe(100)
      expect(vitals.mana).toBe(100)
      expect(session.state).toBe('playing')
      expect(host.isSimulationPaused).toBe(false)
      expect(input.enabled).toBe(true)
      expect(session.currentLevel).toBe(LEVEL_A)
    })

    it('announces the menu → playing transition', () => {
      const transitions: GameEvents['game:stateChanged'][] = []
      on('game:stateChanged', (payload) => transitions.push({ ...payload }))

      session.startLevel(LEVEL_A)

      expect(transitions).toEqual([{ state: 'playing', previous: 'menu' }])
    })

    it('announces the fresh run with the level id and zeroed statistics', () => {
      const runs: GameEvents['game:runStarted'][] = []
      on('game:runStarted', (payload) => runs.push({ ...payload }))

      session.startLevel(LEVEL_A)

      expect(runs).toEqual([{ levelId: 'a' }])
    })

    it('announces the fresh run even when the flow state does not change', () => {
      // Review R14: restarting while already playing produces no
      // `game:stateChanged` (playing → playing is dropped by setState); the
      // run signal must fire regardless, so a timer/deaths HUD can reset.
      const transitions: GameEvents['game:stateChanged'][] = []
      const runs: GameEvents['game:runStarted'][] = []
      on('game:stateChanged', (payload) => transitions.push({ ...payload }))
      on('game:runStarted', (payload) => runs.push({ ...payload }))

      session.startLevel(LEVEL_A)
      host.step(1)
      vitals.damage(100, 'fall')
      host.step(1 / 60)
      session.startLevel(LEVEL_A) // the restart button while playing

      expect(transitions).toEqual([{ state: 'playing', previous: 'menu' }]) // the restart adds none
      expect(runs).toEqual([{ levelId: 'a' }, { levelId: 'a' }])
    })

    it('switches levels from any state and zeroes the statistics', () => {
      session.startLevel(LEVEL_A)
      host.step(1)
      vitals.damage(100, 'fall') // one death
      host.step(1 / 60) // apply the restart

      session.startLevel(LEVEL_B)

      expect(world.loaded).toEqual([LEVEL_A, LEVEL_A, LEVEL_B]) // death restart in between
      expect(session.state).toBe('playing')
      expect(session.elapsedSeconds).toBe(0)
      expect(session.deaths).toBe(0)
    })
  })

  it('accumulates elapsed time only while playing', () => {
    session.startLevel(LEVEL_A)
    host.step(1)
    expect(session.elapsedSeconds).toBeCloseTo(1, 5)

    session.openMenu()
    host.step(1)
    expect(session.elapsedSeconds).toBeCloseTo(1, 5)

    session.resume()
    host.step(0.5)
    expect(session.elapsedSeconds).toBeCloseTo(1.5, 5)
  })

  describe('death', () => {
    it('restarts the level at the end of the fatal step but keeps the statistics', () => {
      session.startLevel(LEVEL_A)
      host.step(2) // elapsed ≈ 2 s

      vitals.damage(100, 'fall')
      expect(session.deaths).toBe(1)
      // The reload is deferred to the session's fixed step — the pipeline's
      // last (see createGame) — so the fatal step settles before the world
      // tears down.
      expect(world.loaded).toHaveLength(1)

      host.step(1 / 60)

      expect(world.loaded).toEqual([LEVEL_A, LEVEL_A])
      expect(player.spawns).toHaveLength(2)
      expect(player.spawns[1].position).toEqual(new THREE.Vector3(0, 1.15, 0))
      expect(vitals.health).toBe(100)
      expect(vitals.mana).toBe(100)
      expect(session.state).toBe('playing')
      // Statistics survive the death: elapsed keeps counting, deaths stays 1.
      expect(session.deaths).toBe(1)
      expect(session.elapsedSeconds).toBeCloseTo(2 + 1 / 60, 5)
    })

    it('counts every death across restarts', () => {
      session.startLevel(LEVEL_A)
      vitals.damage(100, 'fall')
      host.step(1 / 60)
      vitals.damage(100, 'fall')
      host.step(1 / 60)

      expect(session.deaths).toBe(2)
    })

    it('does not announce a fresh run on the death respawn', () => {
      // A respawn keeps the statistics, so it is not a new run; its reload
      // announces through the world events and `player:spawned` instead.
      const runs: GameEvents['game:runStarted'][] = []
      on('game:runStarted', (payload) => runs.push({ ...payload }))

      session.startLevel(LEVEL_A)
      vitals.damage(100, 'fall')
      host.step(1 / 60)

      expect(world.loaded).toHaveLength(2) // the respawn did reload
      expect(runs).toEqual([{ levelId: 'a' }]) // the start only
    })

    it('ignores deaths while not playing', () => {
      session.startLevel(LEVEL_A)
      session.openMenu()
      vitals.damage(100, 'fall')
      host.step(1 / 60)

      expect(session.deaths).toBe(0)
      expect(world.loaded).toHaveLength(1)
    })
  })

  describe('goal', () => {
    it('stays playing while the character is outside the goal zone', () => {
      session.startLevel(LEVEL_A)
      player.simulationPosition.set(13, 1.15, -10) // 2 m past the goal face
      host.step(1 / 60)

      expect(session.state).toBe('playing')
    })

    it('clears the level, pauses, and disables input inside the goal zone', () => {
      const transitions: GameEvents['game:stateChanged'][] = []
      on('game:stateChanged', (payload) => transitions.push({ ...payload }))

      session.startLevel(LEVEL_A)
      player.simulationPosition.set(10, 1.15, -10)
      host.step(1 / 60)

      expect(session.state).toBe('cleared')
      expect(transitions).toEqual([
        { state: 'playing', previous: 'menu' },
        { state: 'cleared', previous: 'playing' },
      ])
      expect(host.isSimulationPaused).toBe(true)
      expect(input.enabled).toBe(false)
    })

    it('ignores the goal check in levels without a goal', () => {
      session.startLevel(LEVEL_B)
      player.simulationPosition.set(10, 1.15, -10)
      host.step(1 / 60)

      expect(session.state).toBe('playing')
    })
  })

  describe('Esc menu toggle', () => {
    it('pauses into the menu and resumes without reloading the level', () => {
      session.startLevel(LEVEL_A)

      pressEscape()
      expect(session.state).toBe('menu')
      expect(host.isSimulationPaused).toBe(true)
      expect(input.enabled).toBe(false)

      pressEscape()
      expect(session.state).toBe('playing')
      expect(host.isSimulationPaused).toBe(false)
      expect(input.enabled).toBe(true)
      expect(world.loaded).toHaveLength(1) // resume, not a reload
    })

    it('dismisses a cleared dialog into the menu, not back into the goal', () => {
      session.startLevel(LEVEL_A)
      player.simulationPosition.set(10, 1.15, -10)
      host.step(1 / 60)
      expect(session.state).toBe('cleared')

      pressEscape()
      expect(session.state).toBe('menu')
    })

    it('does not resume a cleared level from the menu it was dismissed into', () => {
      session.startLevel(LEVEL_A)
      player.simulationPosition.set(10, 1.15, -10)
      host.step(1 / 60)
      pressEscape()
      expect(session.state).toBe('menu')

      pressEscape()
      session.resume() // the same request made through the API
      host.step(1)

      expect(session.state).toBe('menu')
      expect(host.isSimulationPaused).toBe(true)
      // Nothing ran: no time passed and the level did not clear a second time.
      expect(session.elapsedSeconds).toBeCloseTo(1 / 60, 5)
    })

    it('resumes again once the level is started afresh', () => {
      session.startLevel(LEVEL_A)
      player.simulationPosition.set(10, 1.15, -10)
      host.step(1 / 60)
      session.startLevel(LEVEL_A)

      pressEscape()
      pressEscape()

      expect(session.state).toBe('playing')
      expect(host.isSimulationPaused).toBe(false)
    })

    it('leaves other keys alone', () => {
      session.startLevel(LEVEL_A)
      eventBus.emit('input:keyDown', { code: 'KeyW' })

      expect(session.state).toBe('playing')
    })

    it('does nothing when the session is disposed', () => {
      session.dispose()
      pressEscape()

      expect(session.state).toBe('menu')
    })
  })

  describe('manual', () => {
    it('pauses into the manual and continues the same run on the way back', () => {
      const transitions: GameEvents['game:stateChanged'][] = []
      on('game:stateChanged', (payload) => transitions.push({ ...payload }))
      session.startLevel(LEVEL_A)
      host.step(1)

      session.openManual()
      expect(session.state).toBe('manual')
      expect(host.isSimulationPaused).toBe(true)
      expect(input.enabled).toBe(false)

      host.step(1)
      expect(session.elapsedSeconds).toBeCloseTo(1, 5) // no time passes in the manual

      session.closeManual()
      expect(session.state).toBe('playing')
      expect(host.isSimulationPaused).toBe(false)
      expect(input.enabled).toBe(true)
      expect(world.loaded).toHaveLength(1) // continued, not reloaded
      expect(transitions).toEqual([
        { state: 'playing', previous: 'menu' },
        { state: 'manual', previous: 'playing' },
        { state: 'playing', previous: 'manual' },
      ])
    })

    it('returns to the menu it was opened from, still paused', () => {
      session.openManual()
      expect(session.state).toBe('manual')

      session.closeManual()
      expect(session.state).toBe('menu')
      expect(host.isSimulationPaused).toBe(true)
      expect(world.loaded).toHaveLength(0)
    })

    it('does not open over the cleared dialog', () => {
      session.startLevel(LEVEL_A)
      player.simulationPosition.set(10, 1.15, -10)
      host.step(1 / 60)
      expect(session.state).toBe('cleared')

      session.openManual()
      expect(session.state).toBe('cleared')
    })

    it('announces one transition per open, and nothing for a close while it is shut', () => {
      const transitions: GameEvents['game:stateChanged'][] = []
      on('game:stateChanged', (payload) => transitions.push({ ...payload }))
      session.startLevel(LEVEL_A)

      session.closeManual() // not open
      session.openManual()
      session.openManual() // already open

      expect(transitions).toEqual([
        { state: 'playing', previous: 'menu' },
        { state: 'manual', previous: 'playing' },
      ])
    })

    it('is left by Esc the way it was entered', () => {
      session.startLevel(LEVEL_A)
      session.openManual()

      pressEscape()
      expect(session.state).toBe('playing')
      expect(host.isSimulationPaused).toBe(false)
      expect(input.enabled).toBe(true)

      session.openMenu()
      session.openManual()
      pressEscape()
      expect(session.state).toBe('menu')
      expect(host.isSimulationPaused).toBe(true)
    })

    it('does nothing when the session is disposed', () => {
      session.startLevel(LEVEL_A)
      session.dispose()

      session.openManual()
      session.closeManual()

      expect(session.state).toBe('playing')
    })
  })

  describe('restart and resume', () => {
    it('restart() starts the loaded level as a fresh run', () => {
      session.startLevel(LEVEL_A)
      host.step(1)
      vitals.damage(100, 'fall')
      host.step(1 / 60)
      expect(session.deaths).toBe(1)

      session.restart()

      expect(world.loaded).toEqual([LEVEL_A, LEVEL_A, LEVEL_A])
      expect(session.state).toBe('playing')
      expect(session.deaths).toBe(0)
      expect(session.elapsedSeconds).toBe(0)
    })

    it('restart() without a loaded level does nothing', () => {
      session.restart()

      expect(world.loaded).toHaveLength(0)
      expect(session.state).toBe('menu')
    })

    it('resume() needs a loaded level', () => {
      session.resume()

      expect(session.state).toBe('menu')
    })

    it('resume() while playing does nothing', () => {
      session.startLevel(LEVEL_A)
      session.resume()

      expect(session.state).toBe('playing')
    })

    it('resume() continues the same run without announcing a fresh one', () => {
      const runs: GameEvents['game:runStarted'][] = []
      on('game:runStarted', (payload) => runs.push({ ...payload }))

      session.startLevel(LEVEL_A)
      session.openMenu()
      session.resume()

      expect(runs).toEqual([{ levelId: 'a' }])
    })

    it('openMenu() from cleared pauses over the finished level', () => {
      session.startLevel(LEVEL_A)
      player.simulationPosition.set(10, 1.15, -10)
      host.step(1 / 60)

      session.openMenu()

      expect(session.state).toBe('menu')
      expect(host.isSimulationPaused).toBe(true)
      expect(world.loaded).toHaveLength(1)
    })
  })

  it('isInsideGoal detects cylinder overlap with the goal zone', () => {
    const goal = { center: [0, 1.5, -10] as const, size: [3, 3, 3] as const }
    const { radius, halfHeight } = playerConfig.characterShape
    // The cylinder standing at rest on a floor whose top is y = 0.
    const center = halfHeight + physicsConfig.contactSkin
    expect(isInsideGoal(new THREE.Vector3(0, center, -10), radius, halfHeight, goal)).toBe(true)
    // Edge overlap within cylinder radius (goal x extends to ±1.5).
    expect(isInsideGoal(new THREE.Vector3(1.9, center, -10), radius, halfHeight, goal)).toBe(true)
    // Outside horizontally.
    expect(isInsideGoal(new THREE.Vector3(2.2, center, -10), radius, halfHeight, goal)).toBe(false)
    // Above vertically (goal y extends to 3.0; feet at 3.2).
    expect(isInsideGoal(new THREE.Vector3(0, 4.3, -10), radius, halfHeight, goal)).toBe(false)
  })
})
