import type { PerspectiveCamera } from 'three'
import { damageConfig } from './config/damage'
import type { DamageConfig } from './config/damage'
import { resolveLevelTuning } from './config/level'
import { playerConfig } from './config/player'
import type { Engine } from './core/Engine'
import { eventBus } from './core/EventSystem'
import { DEFAULT_LEVEL } from './levels'
import { PhysicsWorld } from './systems/Physics'
import { Manipulation } from './systems/Manipulation'
import { PlayerVitals } from './systems/PlayerVitals'
import { Searchlights } from './systems/Searchlights'
import { GameSession } from './systems/GameSession'
import { BlockRenderer } from './world/BlockRenderer'
import { toVector3 } from './world/LevelData'
import type { LevelData } from './world/LevelData'
import { World } from './world/World'
import { Player } from './entities/Player'
import { ThirdPersonCamera } from './entities/ThirdPersonCamera'
import { Hud } from './ui/Hud'
import { LevelMenu } from './ui/LevelMenu'
import { DebugPanel } from './ui/DebugPanel'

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
  /**
   * Tear the game down in the reverse of its construction order, so every
   * system lets go of its blocks while its level is still loaded. The engine
   * itself is left running.
   */
  dispose(): void
}

/**
 * Assemble the whole game on `engine` over `initialLevel`, which stays on
 * screen behind the level menu the game starts in.
 *
 * This is the only place systems are wired together, so the entry point
 * (`main.ts`) and the integration tests run the very same code; tests pass a
 * loop stand-in in place of the engine. `Engine` calls its subscribers in
 * registration order, which makes the order of the statements below (and the
 * comments saying what must register after what) part of the game's behavior.
 */
export function createGame(engine: Engine, initialLevel: LevelData = DEFAULT_LEVEL): Game {
  // Settle-frame damage rules in effect for the loaded level: the config
  // defaults, refreshed on every world load with the level's `tuning`.
  let activeDamage: DamageConfig = { ...damageConfig }

  // Health and mana pools; the mana side is charged by the manipulation system.
  const vitals = new PlayerVitals()

  const physics = new PhysicsWorld()
  // Block dynamics run before everything else in a fixed step, so character
  // movement and manipulation see settled blocks. Blocks landing on the
  // character's head come back as impacts and turn into damage by speed.
  const unsubscribeStep = engine.onFixedUpdate((deltaTime) => {
    const { headImpacts } = physics.step(deltaTime)
    for (const { impactSpeed } of headImpacts) {
      if (impactSpeed >= activeDamage.headImpactMinSpeed) {
        vitals.damage(impactSpeed * activeDamage.headImpactDamagePerSpeed, 'headImpact')
      }
    }
  })

  const camera = engine.getCamera()

  const blockRenderer = new BlockRenderer(engine, engine.getScene())
  // Searchlight beams drain health; occlusion is simulated with the same raycast
  // the shadow map renders, so hiding in a block's shadow stops the damage.
  const searchlights = new Searchlights(physics, vitals)
  const world = new World(
    engine,
    engine.getScene(),
    physics,
    blockRenderer,
    initialLevel,
    searchlights,
  )
  const player = new Player(engine, physics)
  const thirdPersonCamera = new ThirdPersonCamera(engine, camera, player, physics)
  // Registered after the player, so stretching validates against the latest position.
  const manipulation = new Manipulation(engine, physics, player, vitals)
  // Registered after manipulation, so beams test the latest player and block poses.
  const unsubscribeSearchlights = engine.onFixedUpdate((deltaTime) => {
    searchlights.tick(deltaTime, player.simulationPosition)
  })
  const hud = new Hud(engine, vitals, manipulation)
  const debugPanel = new DebugPanel(engine, player, camera)

  // Per-level tuning: on every world load, resolve the five gameplay numbers
  // (config defaults plus the loaded level's optional `tuning`) and hand them
  // to the systems. World.load emits `world:loaded` at the end of each load,
  // after `world.currentLevel` is updated; the boot level loaded during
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

  // Mana regrows after the last spend's delay; runs after manipulation so a
  // step's spends restart the delay before regeneration is evaluated.
  const unsubscribeVitals = engine.onFixedUpdate((deltaTime) => vitals.tick(deltaTime))
  // Falling below the level's death line drains health at once; safe to run
  // every step because a dead character takes no further damage.
  const unsubscribeDeathLine = engine.onFixedUpdate(() => {
    const level = world.currentLevel
    if (level && player.simulationPosition.y - CHARACTER_HALF_HEIGHT <= level.fallDeathY) {
      vitals.depleteHealth('fall')
    }
  })

  // Flow state machine, registered after every settlement callback above so a
  // death restarts the level only once the killing step has fully settled. It
  // starts paused in the level menu, with this default level as the backdrop.
  const session = new GameSession(engine, world, player, vitals)
  const levelMenu = new LevelMenu(session)

  player.spawn(toVector3(initialLevel.spawn.position), initialLevel.spawn.yaw)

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
    dispose() {
      levelMenu.dispose()
      session.dispose()
      unsubscribeWorldLoaded()
      unsubscribeDeathLine()
      unsubscribeVitals()
      unsubscribeLanded()
      debugPanel.dispose()
      hud.dispose()
      unsubscribeSearchlights()
      manipulation.dispose()
      thirdPersonCamera.dispose()
      player.dispose()
      world.dispose()
      unsubscribeStep()
    },
  }
}
