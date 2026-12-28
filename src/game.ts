import type { PerspectiveCamera } from 'three'

import { GameAudio } from './audio/GameAudio'
import { resolveLevelTuning } from './config/level'
import type { AudioSink } from './core/AudioSink'
import { silentAudioSink } from './core/AudioSink'
import type { Engine } from './core/Engine'
import { CameraDriver } from './entities/camera/CameraDriver'
import type { CharacterBody } from './entities/character/CharacterBody'
import { Manipulation } from './entities/Manipulation'
import { Player } from './entities/Player'
import { PlayerDamage } from './entities/PlayerDamage'
import { PlayerRenderer } from './entities/PlayerRenderer'
import { PlayerVitals } from './entities/PlayerVitals'
import { eventBus } from './events'
import { DEFAULT_LEVEL } from './levels'
import { GameSession } from './session/GameSession'
import { PhysicsWorld } from './systems/PhysicsWorld'
import { DebugPanel } from './ui/DebugPanel'
import { Hud } from './ui/Hud'
import { LevelMenu } from './ui/LevelMenu'
import { Manual } from './ui/Manual'
import type { BlockTextureSet } from './world/BlockMaterial'
import type { LevelData } from './world/LevelData'
import { toVector3 } from './world/LevelData'
import { Searchlights } from './world/Searchlights'
import { World } from './world/World'

/**
 * A running game: every system plus the teardown matching its wiring. The
 * DEV-only `window.__game` handle is this object.
 */
export interface Game {
  readonly player: Player
  readonly playerRenderer: PlayerRenderer
  readonly physics: PhysicsWorld
  readonly camera: PerspectiveCamera
  readonly world: World
  readonly manipulation: Manipulation
  readonly searchlights: Searchlights
  readonly vitals: PlayerVitals
  readonly playerDamage: PlayerDamage
  readonly session: GameSession
  /** The audio director; sounds only through the sink `options.audio` provided. */
  readonly audio: GameAudio
  /**
   * Tear the game down: both pipelines (fixed steps, then frames) stop first,
   * then the UI, audio, camera, and gameplay systems unwind before `world`
   * unloads the level, so every system lets go of its blocks while its level
   * is still loaded. The engine itself is left running.
   */
  dispose(): void
}

/** Injection points for `createGame`, used for async assets and test setup. */
interface CreateGameOptions {
  /**
   * The level loaded as the menu's live backdrop; defaults to `DEFAULT_LEVEL`.
   */
  readonly initialLevel?: LevelData
  /**
   * Async factory producing the player's visible body. The default capsule
   * stays mounted while loading or on failure; if the game is already disposed
   * when the promise resolves, the result is disposed directly.
   */
  readonly character?: () => Promise<CharacterBody>
  /**
   * Async factory producing the blocks' surface color maps, one per surface
   * kind. The blocks stay flat-colored while it loads or after a failure;
   * textures that resolve once the game is disposed are released directly.
   */
  readonly blockTextures?: () => Promise<BlockTextureSet>
  /**
   * The audio output layer. Defaults to a silent sink — happy-dom (the tests)
   * has no AudioContext — so only `main.ts` passes the Web Audio one.
   */
  readonly audio?: AudioSink
}

/**
 * Assemble the whole game on `engine` over `options.initialLevel` (the
 * default level when omitted), which stays on screen behind the level menu
 * the game starts in.
 *
 * This is the only place systems are wired together, so the entry point
 * (`main.ts`) and the integration tests run the very same code; tests pass a
 * loop stand-in in place of the engine. Each pipeline near the end of this
 * function (fixed steps, then frames) pins its execution order in one array,
 * instead of leaving it to subscription order across the systems'
 * constructors: no system subscribes to either loop itself.
 */
export function createGame(engine: Engine, options: CreateGameOptions): Game {
  const initialLevel = options.initialLevel ?? DEFAULT_LEVEL
  // Health and mana pools; the mana side is charged by the manipulation system.
  const vitals = new PlayerVitals()
  // The settle-frame damage rules in effect for the loaded level: every
  // damage source funnels through them into the pools, refreshed on every
  // world load with the level's `tuning`.
  const playerDamage = new PlayerDamage(vitals)

  const physics = new PhysicsWorld()

  const camera = engine.getCamera()

  // Scene rule: every system that renders takes the scene from the engine it
  // is built on (see `Engine.getScene`), never as a second constructor
  // argument — `engine.getScene()` is one object, so the two spellings could
  // only ever agree by discipline.
  // Searchlight beams drain health; occlusion is simulated with the same raycast
  // the shadow map renders, so hiding in a block's shadow stops the damage.
  // The simulation is injected (its damage sink is wired here and the fixed
  // step reads it); the renderers are the world's own and stay inside it.
  const searchlights = new Searchlights(physics, playerDamage)
  const world = new World(engine, physics, searchlights)
  // The player's two lines: the simulation (fixed step) and the renderer that
  // projects it per frame — the root transform, the mounted body, and the
  // blended pose the camera reads (see `CameraTarget`).
  const player = new Player(physics)
  const playerRenderer = new PlayerRenderer(engine, player)
  // The camera driver: pose first, then the shake rides on the finished pose
  // along the camera's own axes, so the two cannot fight over the camera. Its
  // slot in the per-frame pipeline below is after PlayerRenderer.update,
  // before Manipulation's pointer pick; the shake's trauma inputs are its own
  // bus subscriptions, and its movement floor reads the simulation truth.
  const cameraDriver = new CameraDriver(engine, camera, player, playerRenderer, physics)
  const manipulation = new Manipulation(engine, physics, player, playerRenderer, vitals)
  // The reach pose: the player's body reads the held block per rendered frame
  // to aim the right arm, so the wiring goes through a provider instead of
  // giving the renderer a whole-system dependency.
  playerRenderer.setHeldBlockSource(() => manipulation.selectedBlock)
  const hud = new Hud(vitals, document.body)
  const debugPanel = new DebugPanel(player, playerRenderer, camera, document.body)
  // The audio director: subscribes to the bus, writes the listener pose and
  // the footstep cadence per rendered frame, drains its loops' activity, and
  // sounds through the injected sink (silent unless main.ts provided the Web
  // Audio one).
  const audio = new GameAudio(engine, player, playerRenderer, options.audio ?? silentAudioSink)

  // Per-level tuning: on every world load, resolve the four gameplay parameter
  // groups (config defaults plus the loaded level's optional `tuning`) and hand
  // them to the systems. World.load emits `world:loaded` at the end of each
  // load, after `world.currentLevel` is updated.
  const applyLevelTuning = (): void => {
    const tuning = resolveLevelTuning(world.currentLevel)
    playerDamage.applyTuning(tuning)
    vitals.applyTuning(tuning)
    // A level load is a run (re)start: full pools at the level's maxima. The
    // spawn path's own reset re-runs to the same effect.
    vitals.reset()
    searchlights.applyTuning(tuning)
    manipulation.applyTuning(tuning)
  }
  const unsubscribeWorldLoaded = eventBus.on('world:loaded', applyLevelTuning)
  // The boot level loads here, after the wiring above and the subscription, so
  // its `world:loaded` reaches every listener the way each later load does.
  world.load(initialLevel)

  // Landing damage: the player reports how far it fell; the safe height and
  // per-meter rule live in `PlayerDamage`. (The camera shake reads the same
  // report, wired inside `CameraDriver`.)
  const unsubscribeLanded = eventBus.on('player:landed', ({ fallDistance }) => {
    playerDamage.applyFall(fallDistance)
  })

  // Flow state machine. It starts paused in the level menu, with this default
  // level as the backdrop. The manual is a pause over both the menu and play.
  const session = new GameSession(engine, world, player, vitals)
  const levelMenu = new LevelMenu(session, document.body)
  const manual = new Manual(session, document.body)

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
        playerDamage.applyHeadImpact(impactSpeed)
      }
    },
    (deltaTime) => player.fixedUpdate(deltaTime),
    (deltaTime) => manipulation.fixedUpdate(deltaTime),
    (deltaTime) => {
      searchlights.fixedUpdate(deltaTime, player.simulationPosition)
      audio.setSearchlightLit(searchlights.isPlayerLit)
    },
    (deltaTime) => vitals.fixedUpdate(deltaTime),
    () => {
      const level = world.currentLevel
      if (level && player.feetY <= level.fallDeathY) {
        playerDamage.applyFallDeath()
      }
    },
    (deltaTime) => session.fixedUpdate(deltaTime),
  ]
  const unsubscribeStep = engine.onFixedUpdate((deltaTime) => {
    for (const step of fixedSteps) {
      step(deltaTime)
    }
  })

  // The per-frame pipeline, in execution order. Like the fixed steps, it is
  // one engine subscription over an ordered array, so what each step reads
  // from the ones before it is written here rather than resting on the order
  // the systems were constructed in. (Engine error isolation covers the
  // pipeline as a whole, like the fixed steps.) The steps:
  // 1. block instances and 2. searchlight beams blend toward the frame; only
  //    the renderer reads them;
  // 3. the character blends its root and updates its body;
  // 4. the camera driver writes the pose from the blended character, then the
  //    shake rides on it. Every later step that reads the camera — the pointer
  //    pick, the debug readout, the audio listener — reads this finished
  //    pose, never the previous frame's;
  // 5. the pointer pick casts through that pose, so it picks what this frame
  //    draws, and the highlight follows the blended block;
  // 6. the HUD and 7. the debug panel refresh from the current state;
  // 8. the audio director writes the listener from the finished camera and
  //    ticks the footsteps against the rendered position.
  const frameSteps: ((deltaTime: number) => void)[] = [
    () => world.blockRenderer.update(),
    () => world.searchlightRenderer.update(),
    (deltaTime) => playerRenderer.update(deltaTime),
    (deltaTime) => cameraDriver.update(deltaTime),
    () => manipulation.update(),
    () => hud.update(),
    (deltaTime) => debugPanel.update(deltaTime),
    (deltaTime) => audio.update(deltaTime),
  ]
  const unsubscribeFrame = engine.onUpdate((deltaTime) => {
    for (const step of frameSteps) {
      step(deltaTime)
    }
  })

  player.spawn(toVector3(initialLevel.spawn.position), initialLevel.spawn.yaw)

  let isDisposed = false
  /**
   * Run an async asset factory against the running game: while the game lives
   * its result is `apply`d, a result that arrives after disposal is
   * `release`d instead, and a failure warns and leaves whatever fallback is on
   * screen (the capsule, the flat-colored blocks).
   */
  const loadAsset = <T>(
    factory: (() => Promise<T>) | undefined,
    apply: (asset: T) => void,
    release: (asset: T) => void,
    fallbackWarning: string,
  ): void => {
    if (!factory) return
    const warnFailure = (error: unknown): void => {
      console.warn(fallbackWarning, error)
    }
    try {
      factory().then(
        (asset) => {
          if (isDisposed) {
            release(asset)
            return
          }
          apply(asset)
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
  loadAsset(
    options.character,
    (body) => playerRenderer.setBody(body),
    (body) => {
      body.object.removeFromParent()
      body.dispose()
    },
    'Failed to load character body; keeping default capsule:',
  )
  loadAsset(
    options.blockTextures,
    (textures) => world.blockRenderer.setTextures(textures),
    (textures) => {
      for (const texture of Object.values(textures)) texture?.dispose()
    },
    'Failed to load block textures; keeping flat colors:',
  )

  return {
    player,
    playerRenderer,
    physics,
    camera,
    world,
    manipulation,
    searchlights,
    vitals,
    playerDamage,
    session,
    audio,
    dispose() {
      if (isDisposed) return
      isDisposed = true

      // Stop both pipelines first, so nothing simulates or syncs a frame
      // while the systems unwind; a hold still releases inside the loaded
      // level, through the `world:unloading` announce in World.dispose()
      // below.
      unsubscribeStep()
      unsubscribeFrame()
      manual.dispose()
      levelMenu.dispose()
      session.dispose()
      unsubscribeWorldLoaded()
      unsubscribeLanded()
      audio.dispose()
      debugPanel.dispose()
      hud.dispose()
      manipulation.dispose()
      cameraDriver.dispose()
      playerRenderer.dispose()
      player.dispose()
      world.dispose()
    },
  }
}
