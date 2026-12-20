import type { PerspectiveCamera } from 'three'

import { GameAudio } from './audio/GameAudio'
import type { ShakeAmplitudes, ViewMode } from './config/camera'
import { cameraConfig } from './config/camera'
import type { DamageConfig } from './config/damage'
import { damageConfig } from './config/damage'
import { resolveLevelTuning } from './config/level'
import { playerConfig } from './config/player'
import type { AudioSink } from './core/AudioSink'
import { silentAudioSink } from './core/AudioSink'
import type { Engine } from './core/Engine'
import { eventBus } from './core/EventSystem'
import { CameraShake } from './entities/camera/CameraShake'
import { FirstPersonCamera } from './entities/camera/FirstPersonCamera'
import type { PlayerCamera } from './entities/camera/PlayerCamera'
import { ThirdPersonCamera } from './entities/camera/ThirdPersonCamera'
import type { CharacterBody } from './entities/character/CharacterBody'
import { Manipulation } from './entities/Manipulation'
import { Player } from './entities/Player'
import { PlayerVitals } from './entities/PlayerVitals'
import { DEFAULT_LEVEL } from './levels'
import { GameSession } from './session/GameSession'
import { PhysicsWorld } from './systems/Physics'
import { DebugPanel } from './ui/DebugPanel'
import { Hud } from './ui/Hud'
import { LevelMenu } from './ui/LevelMenu'
import { Manual } from './ui/Manual'
import { BlockRenderer } from './world/BlockRenderer'
import type { LevelData } from './world/LevelData'
import { toVector3 } from './world/LevelData'
import { Searchlights } from './world/Searchlights'
import { World } from './world/World'

// The character cylinder's half height, to compare feet (not center) against
// the level's fall-death line.
const CHARACTER_HALF_HEIGHT = playerConfig.characterShape.halfHeight

/**
 * A running game: every system plus the teardown matching its wiring. The
 * DEV-only `window.__game` handle is this object.
 */
export interface Game {
  readonly player: Player
  readonly physics: PhysicsWorld
  readonly camera: PerspectiveCamera
  readonly world: World
  readonly blockRenderer: BlockRenderer
  readonly manipulation: Manipulation
  readonly searchlights: Searchlights
  readonly vitals: PlayerVitals
  readonly session: GameSession
  /** The audio director; sounds only through the sink `options.audio` provided. */
  readonly audio: GameAudio
  /**
   * Tear the game down: the fixed-step pipeline stops first, then the UI,
   * audio, camera, and gameplay systems unwind before `world` unloads the
   * level, so every system lets go of its blocks while its level is still
   * loaded. The engine itself is left running.
   */
  dispose(): void
}

/** Optional hooks for `createGame`, used for async assets and test injection. */
export interface CreateGameOptions {
  /**
   * Async factory producing the player's visible body. The default capsule
   * stays mounted while loading or on failure; if the game is already disposed
   * when the promise resolves, the result is disposed directly.
   */
  readonly character?: () => Promise<CharacterBody>
  /**
   * The audio output layer. Defaults to a silent sink — happy-dom (the tests)
   * has no AudioContext — so only `main.ts` passes the Web Audio one.
   */
  readonly audio?: AudioSink
}

/**
 * Assemble the whole game on `engine` over `initialLevel`, which stays on
 * screen behind the level menu the game starts in.
 *
 * This is the only place systems are wired together, so the entry point
 * (`main.ts`) and the integration tests run the very same code; tests pass a
 * loop stand-in in place of the engine. The fixed-step pipeline near the end
 * of this function pins the steps' execution order in one array, instead of
 * leaving it to subscription order across the systems' constructors.
 */
export function createGame(
  engine: Engine,
  initialLevel: LevelData = DEFAULT_LEVEL,
  options?: CreateGameOptions,
): Game {
  // Settle-frame damage rules in effect for the loaded level: the config
  // defaults, refreshed on every world load with the level's `tuning`.
  let activeDamage: DamageConfig = { ...damageConfig }

  // Health and mana pools; the mana side is charged by the manipulation system.
  const vitals = new PlayerVitals()

  const physics = new PhysicsWorld()

  const camera = engine.getCamera()

  const blockRenderer = new BlockRenderer(engine, engine.getScene())
  // Searchlight beams drain health; occlusion is simulated with the same raycast
  // the shadow map renders, so hiding in a block's shadow stops the damage.
  const searchlights = new Searchlights(physics, vitals)
  const world = new World(
    engine,
    engine.getScene(),
    physics,
    initialLevel,
    blockRenderer,
    searchlights,
  )
  const player = new Player(engine, physics)
  // One pose writer per view mode; the single subscription below is the only
  // per-frame camera writer, so the two poses cannot fight over the camera.
  // Its slot in the per-frame order is this construction position: after
  // Player.syncRender, before Manipulation's pointer pick.
  const cameraPoses: Readonly<Record<ViewMode, PlayerCamera>> = {
    firstPerson: new FirstPersonCamera(camera, player),
    thirdPerson: new ThirdPersonCamera(camera, player, physics),
  }
  // The shake rides on the finished pose inside the same subscription, so the
  // poses and the shake still cannot fight over the camera: base pose first,
  // then the offset along the camera's own axes. Paused, the shake's clock and
  // decay freeze and the offset stays as drawn behind the menu.
  const shakeAmplitudes: Readonly<Record<ViewMode, ShakeAmplitudes>> = {
    firstPerson: cameraConfig.shake.firstPerson,
    thirdPerson: cameraConfig.shake.thirdPerson,
  }
  const cameraShake = new CameraShake()
  const unsubscribeShakeLanded = eventBus.on('player:landed', ({ fallDistance }) => {
    cameraShake.add(cameraConfig.shake.landingTraumaPerMeter * fallDistance)
  })
  // Wall impact: the speed beyond the threshold sets the intensity, so a
  // barely-too-fast graze shakes less than a full-speed crash.
  const unsubscribeShakeWallHit = eventBus.on('player:hitWall', ({ speed }) => {
    cameraShake.add(cameraConfig.shake.wallTraumaPerSpeed * (speed - playerConfig.wallHitMinSpeed))
  })
  const unsubscribeCameraPose = engine.onUpdate((deltaTime) => {
    cameraPoses[player.viewMode].apply()
    // The movement floor reads the simulation truth: grounded horizontal speed
    // over full walk speed, no floor while airborne. Its damped velocity is
    // what makes the shake's start and stop smooth.
    if (!engine.isSimulationPaused) {
      const velocity = player.velocity
      const moveRatio = player.grounded
        ? Math.hypot(velocity.x, velocity.z) / playerConfig.moveSpeed
        : 0
      cameraShake.update(deltaTime, moveRatio)
    }
    cameraShake.apply(camera, shakeAmplitudes[player.viewMode])
  })
  const manipulation = new Manipulation(engine, physics, player, vitals)
  // The reach pose: the player's body reads the held block per rendered frame
  // to aim the right arm, so the wiring goes through a provider instead of
  // giving the player a whole-system dependency.
  player.setHeldBlockSource(() => manipulation.selectedBlock)
  const hud = new Hud(engine, vitals, manipulation)
  const debugPanel = new DebugPanel(engine, player, camera)
  // The audio director: subscribes to the bus, writes the listener pose and
  // the footstep cadence per rendered frame, drains its loops' activity, and
  // sounds through the injected sink (silent unless main.ts provided the Web
  // Audio one).
  const audio = new GameAudio(engine, player, options?.audio ?? silentAudioSink)

  // Per-level tuning: on every world load, resolve the four gameplay parameter
  // groups (config defaults plus the loaded level's optional `tuning`) and hand
  // them to the systems. World.load emits `world:loaded` at the end of each
  // load, after `world.currentLevel` is updated; the boot level loaded during
  // World's construction, before this wiring existed, so it is applied once
  // here as well.
  const applyLevelTuning = (): void => {
    const tuning = resolveLevelTuning(world.currentLevel)
    activeDamage = tuning.damage
    vitals.applyTuning(tuning.vitals)
    // A level load is a run (re)start: full pools at the level's maxima. The
    // spawn path's own reset re-runs to the same effect.
    vitals.reset()
    searchlights.applyTuning({ damagePerSecond: tuning.searchlightDamagePerSecond })
    manipulation.applyTuning(tuning.manaCosts)
  }
  const unsubscribeWorldLoaded = eventBus.on('world:loaded', applyLevelTuning)
  applyLevelTuning()

  // Landing damage: the player reports how far it fell, the excess over the
  // safe height is deducted.
  const unsubscribeLanded = eventBus.on('player:landed', ({ fallDistance }) => {
    const excess = fallDistance - activeDamage.safeFallHeight
    if (excess > 0) {
      vitals.damage(excess * activeDamage.fallDamagePerMeter, 'fall')
    }
  })

  // Flow state machine. It starts paused in the level menu, with this default
  // level as the backdrop. The manual is a pause over both the menu and play.
  const session = new GameSession(engine, world, player, vitals)
  const levelMenu = new LevelMenu(session)
  const manual = new Manual(session)

  // The fixed-step pipeline, in execution order: one engine subscription over
  // an ordered array, so the order the game's behavior depends on is written
  // here rather than resting on subscription order across the constructors
  // above. (Engine error isolation covers the pipeline as a whole — a step
  // that throws logs and skips the rest of this step's entries.) The steps:
  // 1. block dynamics settle first, so every later step reads settled poses;
  //    blocks landing on the character's head come back as impacts and turn
  //    into damage by speed, and every landing goes to the audio director
  //    straight from the result (no bus event);
  // 2. the character moves against the settled blocks (landing damage is
  //    reported, and charged, inside this step);
  // 3. manipulation stretches and moves blocks against the latest position;
  // 4. searchlight beams test the latest player and block poses, and the lit
  //    state goes to the audio director for the alarm and the hum;
  // 5. mana regrows after the step's spends, so a spend restarts the delay
  //    before regeneration is evaluated;
  // 6. falling below the level's death line drains health at once; safe to run
  //    every step because a dead character takes no further damage;
  // 7. the session runs after every settlement callback above, so a death
  //    restarts the level only once the killing step has fully settled.
  const fixedSteps: ((deltaTime: number) => void)[] = [
    (deltaTime) => {
      const { headImpacts, landings } = physics.step(deltaTime)
      audio.blocksLanded(landings)
      for (const { impactSpeed } of headImpacts) {
        if (impactSpeed >= activeDamage.headImpactMinSpeed) {
          vitals.damage(impactSpeed * activeDamage.headImpactDamagePerSpeed, 'headImpact')
        }
      }
    },
    (deltaTime) => player.fixedUpdate(deltaTime),
    (deltaTime) => manipulation.fixedUpdate(deltaTime),
    (deltaTime) => {
      searchlights.tick(deltaTime, player.simulationPosition)
      audio.setSearchlightLit(searchlights.isPlayerLit)
    },
    (deltaTime) => vitals.tick(deltaTime),
    () => {
      const level = world.currentLevel
      if (level && player.simulationPosition.y - CHARACTER_HALF_HEIGHT <= level.fallDeathY) {
        vitals.depleteHealth('fall')
      }
    },
    (deltaTime) => session.fixedUpdate(deltaTime),
  ]
  const unsubscribeStep = engine.onFixedUpdate((deltaTime) => {
    for (const step of fixedSteps) {
      step(deltaTime)
    }
  })

  player.spawn(toVector3(initialLevel.spawn.position), initialLevel.spawn.yaw)

  let isDisposed = false
  if (options?.character) {
    const warnFailure = (error: unknown): void => {
      console.warn('Failed to load character body; keeping default capsule:', error)
    }
    try {
      options.character().then(
        (body) => {
          if (isDisposed) {
            body.object.removeFromParent()
            body.dispose()
            return
          }
          player.setBody(body)
        },
        (error) => {
          if (!isDisposed) {
            warnFailure(error)
          }
        },
      )
    } catch (error) {
      warnFailure(error)
    }
  }

  return {
    player,
    physics,
    camera,
    world,
    blockRenderer,
    manipulation,
    searchlights,
    vitals,
    session,
    audio,
    dispose() {
      if (isDisposed) return
      isDisposed = true

      // Stop the whole pipeline first, so nothing simulates while the systems
      // unwind; a hold still releases inside the loaded level, through the
      // `world:unloading` announce in World.dispose() below.
      unsubscribeStep()
      manual.dispose()
      levelMenu.dispose()
      session.dispose()
      unsubscribeWorldLoaded()
      unsubscribeLanded()
      audio.dispose()
      debugPanel.dispose()
      hud.dispose()
      manipulation.dispose()
      unsubscribeCameraPose()
      unsubscribeShakeLanded()
      unsubscribeShakeWallHit()
      player.dispose()
      world.dispose()
    },
  }
}
