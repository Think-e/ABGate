import type * as THREE from 'three'

import { playerConfig } from '../config/player'
import type { Engine } from '../core/Engine'
import { input, isActionKey } from '../core/InputManager'
import { eventBus } from '../events'
import type { LevelData, LevelGoalSpec } from '../world/LevelData'
import { toVector3 } from '../world/LevelData'

/**
 * Game flow phases, owned by `GameSession`. Declared by the emitter, in the
 * layer the session owns, so ui and audio — the layer above it — import them
 * downward. `manual` is the user manual laid over the flow: it pauses like
 * the menu and returns to the state it was opened from.
 */
export type GameFlowState = 'menu' | 'playing' | 'manual' | 'cleared'

/** The flow's announcements, declared by their emitter. */
export interface SessionEvents {
  /**
   * The game flow entered `state`, leaving `previous`. The initial state is
   * never announced, so `previous` is always a real state.
   */
  'game:stateChanged': { state: GameFlowState; previous: GameFlowState }
  /**
   * A fresh run started: the level was loaded, the character respawned, both
   * pools refilled, and the statistics zeroed. Sent unconditionally at the end
   * of every `GameSession.startLevel`, including restarts that leave the flow
   * state at `playing` (those change nothing, so `game:stateChanged` stays
   * silent). Death respawns are not a new run — the statistics survive them —
   * and announce through `player:spawned` / the world events instead.
   */
  'game:runStarted': { levelId: string }
}

/**
 * Check whether a vertical cylinder centered at `position` overlaps the
 * axis-aligned goal zone.
 */
export function isInsideGoal(
  position: THREE.Vector3,
  radius: number,
  halfHeight: number,
  goal: LevelGoalSpec,
): boolean {
  const hx = goal.size[0] / 2
  const hy = goal.size[1] / 2
  const hz = goal.size[2] / 2
  const minY = goal.center[1] - hy
  const maxY = goal.center[1] + hy
  if (position.y + halfHeight < minY || position.y - halfHeight > maxY) {
    return false
  }
  const dx = Math.max(0, Math.abs(position.x - goal.center[0]) - hx)
  const dz = Math.max(0, Math.abs(position.z - goal.center[2]) - hz)
  return dx * dx + dz * dz <= radius * radius
}

/**
 * The slice of `World` the session drives: load a level, read what is loaded.
 * Narrow on purpose, so tests can stub the world without building a scene.
 */
export interface GameWorldView {
  readonly currentLevel: LevelData | null
  load(level: LevelData): void
}

/** The slice of `Player` the session drives: respawn it, read its position. */
export interface GamePlayerView {
  spawn(position?: THREE.Vector3, yaw?: number): void
  readonly simulationPosition: THREE.Vector3
}

/** The slice of the pools the session drives: refill both on a (re)start. */
export interface GameVitalsView {
  reset(): void
}

/**
 * Game flow state machine: `menu` → `playing` → `cleared`, starting in
 * `menu` over a live still of the loaded level (the engine keeps rendering
 * while the simulation is paused).
 *
 * Non-playing states pause the fixed-step simulation and disable game input
 * (except the Esc menu toggle), so menu clicks and keys cannot reach the
 * scene. Starting a level loads it fresh — blocks, searchlights, character,
 * and both pools — and resets the per-run statistics, announced as
 * `game:runStarted`. Death restarts the level the same way but keeps the
 * statistics (`elapsedSeconds`, `deaths`), so they read as totals across
 * attempts; a respawn is not a new run and only announces `player:spawned`.
 * Reaching the goal zone clears the level; the overlay UI decides what happens
 * next through `restart()`, `openMenu()`, or starting another level.
 *
 * Deaths are detected through the `player:died` event but applied at the end
 * of the same fixed step, so the fatal step finishes before the world tears
 * itself down mid-settlement. Esc toggles between `playing` and `menu`; in
 * `cleared` it dismisses into a menu that cannot be resumed (the character
 * still stands in the goal, so playing on would instantly re-clear it): play
 * again through `restart()` or `startLevel()`.
 *
 * The user manual is a pause laid over this flow: `openManual()` enters
 * `manual` from `menu` or `playing`, and `closeManual()` (the 返回 button or
 * Esc) returns to the state it was opened from, so a run continues exactly
 * where it was left.
 */
export class GameSession {
  private readonly engine: Engine
  private readonly world: GameWorldView
  private readonly player: GamePlayerView
  private readonly vitals: GameVitalsView
  private stateValue: GameFlowState = 'menu'
  private elapsedSecondsValue = 0
  private deathsValue = 0
  // This run reached the goal. Until the next startLevel the character still
  // stands in it, so a resume would clear the level again within a step.
  private clearedThisRun = false
  // The state the manual was opened from; `closeManual()` returns to it. Only
  // meaningful while in `manual`, and written by every `openManual()`.
  private manualReturnState: GameFlowState = 'menu'
  // Set by the death handler, consumed by this session's fixed-step callback,
  // which the fixed-step pipeline (see `createGame`) runs after every damage
  // source, so the fatal step settles first.
  private pendingDeathRestart = false
  private readonly unsubscribeDied: () => void
  private readonly unsubscribeKeyDown: () => void
  private isDisposed = false

  constructor(
    engine: Engine,
    world: GameWorldView,
    player: GamePlayerView,
    vitals: GameVitalsView,
  ) {
    this.engine = engine
    this.world = world
    this.player = player
    this.vitals = vitals

    this.unsubscribeDied = eventBus.on('player:died', () => this.handleDied())
    this.unsubscribeKeyDown = eventBus.on('input:keyDown', ({ code }) => this.handleKeyDown(code))

    // Startup sits in the menu over the level createGame preloads as a
    // backdrop; no `game:stateChanged` is emitted for this initial state.
    this.applyFlowState()
  }

  /** Current game flow phase. */
  get state(): GameFlowState {
    return this.stateValue
  }

  /** The level currently loaded in the world, if any. */
  get currentLevel(): LevelData | null {
    return this.world.currentLevel
  }

  /** Seconds simulated in the current run; survives deaths, resets on a fresh start. */
  get elapsedSeconds(): number {
    return this.elapsedSecondsValue
  }

  /** Deaths in the current run; survives deaths, resets on a fresh start. */
  get deaths(): number {
    return this.deathsValue
  }

  /**
   * Start `level` from scratch: load it, respawn, refill both pools, and zero
   * the statistics. Works from any state, so it doubles as level switching
   * and the restart buttons. Ends by announcing `game:runStarted`
   * unconditionally: a restart from `playing` leaves the flow state unchanged
   * (`setState` stays silent), so this event is the only "a new run began"
   * signal for listeners like a future timer/deaths HUD.
   */
  startLevel(level: LevelData): void {
    if (this.isDisposed) return

    this.spawnLevel(level)
    this.elapsedSecondsValue = 0
    this.deathsValue = 0
    this.pendingDeathRestart = false
    this.clearedThisRun = false
    this.setState('playing')
    eventBus.emit('game:runStarted', { levelId: level.id })
  }

  /** Restart the loaded level as a fresh run (restart buttons). */
  restart(): void {
    const level = this.world.currentLevel
    if (level) {
      this.startLevel(level)
    }
  }

  /** Pause into the level menu (Esc while playing, 选关 button, cleared dialog). */
  openMenu(): void {
    if (this.isDisposed) return

    this.setState('menu')
  }

  /**
   * Resume the loaded level from the menu (Esc while in the menu). The scene
   * continues exactly as it was left; statistics keep accumulating. Does
   * nothing for a run that already cleared the level: it stays in the menu.
   */
  resume(): void {
    if (this.isDisposed) return
    if (this.stateValue !== 'menu' || !this.world.currentLevel || this.clearedThisRun) {
      return
    }

    this.setState('playing')
  }

  /**
   * Open the user manual (the 用户手册 button): pause into `manual` from
   * `menu` or `playing`. The cleared dialog is left alone — the manual would
   * return into it and announce the clear a second time. Does nothing while
   * the manual is already open.
   */
  openManual(): void {
    if (this.isDisposed || this.stateValue === 'manual' || this.stateValue === 'cleared') {
      return
    }

    this.manualReturnState = this.stateValue
    this.setState('manual')
  }

  /**
   * Leave the manual back to the state it was opened from (the 返回 button,
   * or Esc): a run that was playing continues exactly as it was left, with
   * its statistics; the menu stays paused. Does nothing while the manual is
   * not open.
   */
  closeManual(): void {
    if (this.isDisposed || this.stateValue !== 'manual') {
      return
    }

    this.setState(this.manualReturnState)
  }

  /** Unsubscribe from events; the session cannot be reused. */
  dispose(): void {
    if (this.isDisposed) return

    this.unsubscribeDied()
    this.unsubscribeKeyDown()
    this.isDisposed = true
  }

  /** Load `level` and put the character on its spawn point with full pools. */
  private spawnLevel(level: LevelData): void {
    this.world.load(level)
    this.player.spawn(toVector3(level.spawn.position), level.spawn.yaw)
    this.vitals.reset()
  }

  private setState(state: GameFlowState): void {
    if (this.stateValue === state) return

    const previous = this.stateValue
    this.stateValue = state
    this.applyFlowState()
    eventBus.emit('game:stateChanged', { state, previous })
  }

  /** Non-playing states freeze the simulation and silence game input. */
  private applyFlowState(): void {
    const playing = this.stateValue === 'playing'
    this.engine.setSimulationPaused(!playing)
    input.setEnabled(playing)
  }

  private handleDied(): void {
    if (this.isDisposed || this.stateValue !== 'playing') {
      return
    }

    this.deathsValue += 1
    this.pendingDeathRestart = true
  }

  private handleKeyDown(code: string): void {
    if (this.isDisposed || !isActionKey(code, 'toggleLevelMenu')) {
      return
    }

    if (this.stateValue === 'menu') {
      this.resume()
    } else if (this.stateValue === 'manual') {
      // Back out of the manual the way it was entered.
      this.closeManual()
    } else {
      // Playing opens the menu; cleared dismisses the dialog into it.
      this.openMenu()
    }
  }

  /**
   * Run one fixed step: accumulate time, apply a queued death restart, and
   * check the goal. Driven by the composition root's fixed-step pipeline (see
   * `createGame`) as its last entry, so every damage source of the same step
   * has settled by the time a death restart or a clear runs.
   */
  fixedUpdate(deltaTime: number): void {
    if (this.isDisposed || this.stateValue !== 'playing') {
      return
    }

    this.elapsedSecondsValue += deltaTime

    // Restart only after the fatal step settled (this step runs last).
    if (this.pendingDeathRestart) {
      this.pendingDeathRestart = false
      const level = this.world.currentLevel
      if (level) {
        this.spawnLevel(level) // statistics deliberately survive the death
      }
    }

    const level = this.world.currentLevel
    // The goal check tests the character cylinder (feet to head) against the
    // goal volume, on the same shape the Player simulates with.
    if (
      level?.goal &&
      isInsideGoal(
        this.player.simulationPosition,
        playerConfig.characterShape.radius,
        playerConfig.characterShape.halfHeight,
        level.goal,
      )
    ) {
      this.clearedThisRun = true
      this.setState('cleared')
    }
  }
}
