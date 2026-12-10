import './style.css'
import { Engine } from './core/Engine'
import { eventBus } from './core/EventSystem'
import { input } from './core/InputManager'
import { DEFAULT_LEVEL } from './levels'
import { PhysicsWorld } from './systems/Physics'
import { Manipulation } from './systems/Manipulation'
import { PlayerVitals } from './systems/PlayerVitals'
import { Searchlights } from './systems/Searchlights'
import { GameSession } from './systems/GameSession'
import { BlockRenderer } from './world/BlockRenderer'
import { toVector3 } from './world/LevelData'
import { World } from './world/World'
import { Player } from './entities/Player'
import { ThirdPersonCamera } from './entities/ThirdPersonCamera'
import { Hud } from './ui/Hud'
import { LevelMenu } from './ui/LevelMenu'
import { DebugPanel } from './ui/DebugPanel'

// Settle-frame damage rules; numbers are initial values, tuned with the first
// real level in step 5.
// A fall shorter than this hurts nothing (a jump arc reaches ~1.1 m).
const SAFE_FALL_HEIGHT = 3.5
// Health lost per meter of fall beyond the safe height.
const FALL_DAMAGE_PER_METER = 15
// Head impacts slower than this only push the character around.
const HEAD_IMPACT_MIN_SPEED = 3
// Health lost per m/s of head-impact speed beyond zero.
const HEAD_IMPACT_DAMAGE_PER_SPEED = 4
// The character cylinder's half height, to compare feet (not center) against
// the level's fall-death line.
const CHARACTER_HALF_HEIGHT = 1.1

const engine = new Engine()
input.init(engine.getRenderer().domElement)

// Health and mana pools; the mana side is charged by the manipulation system.
const vitals = new PlayerVitals()

const physics = new PhysicsWorld()
// Block dynamics run before everything else in a fixed step, so character
// movement and manipulation see settled blocks. Blocks landing on the
// character's head come back as impacts and turn into damage by speed.
engine.onFixedUpdate((deltaTime) => {
  const { headImpacts } = physics.step(deltaTime)
  for (const { impactSpeed } of headImpacts) {
    if (impactSpeed >= HEAD_IMPACT_MIN_SPEED) {
      vitals.damage(impactSpeed * HEAD_IMPACT_DAMAGE_PER_SPEED, 'headImpact')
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
  DEFAULT_LEVEL,
  searchlights,
)
const player = new Player(engine, physics)
new ThirdPersonCamera(engine, camera, player, physics)
// Registered after the player, so stretching validates against the latest position.
const manipulation = new Manipulation(engine, physics, player, vitals)
// Registered after manipulation, so beams test the latest player and block poses.
engine.onFixedUpdate((deltaTime) => {
  searchlights.tick(deltaTime, player.simulationPosition)
})
new Hud(engine, vitals, manipulation)
new DebugPanel(engine, player, camera)

// Landing damage: the player reports how far it fell, the excess over the
// safe height is deducted.
eventBus.on('player:landed', ({ fallDistance }) => {
  const excess = fallDistance - SAFE_FALL_HEIGHT
  if (excess > 0) {
    vitals.damage(excess * FALL_DAMAGE_PER_METER, 'fall')
  }
})
// A dead character drops whatever it is holding.
eventBus.on('player:died', () => manipulation.releaseSelected())

// Mana regrows after the last spend's delay; runs after manipulation so a
// step's spends restart the delay before regeneration is evaluated.
engine.onFixedUpdate((deltaTime) => vitals.tick(deltaTime))
// Falling below the level's death line drains health at once; safe to run
// every step because a dead character takes no further damage.
engine.onFixedUpdate(() => {
  const level = world.currentLevel
  if (level && player.simulationPosition.y - CHARACTER_HALF_HEIGHT <= level.fallDeathY) {
    vitals.depleteHealth('fall')
  }
})

// Flow state machine, registered after every settlement callback above so a
// death restarts the level only once the killing step has fully settled. It
// starts paused in the level menu, with this default level as the backdrop.
const session = new GameSession(engine, world, player, vitals)
new LevelMenu(session)

player.spawn(toVector3(DEFAULT_LEVEL.spawn.position), DEFAULT_LEVEL.spawn.yaw)
engine.start()

// Dev-only handle for probes and tests; stripped from production builds.
if (import.meta.env.DEV) {
  ;(window as unknown as { __game?: unknown }).__game = {
    player,
    physics,
    camera,
    world,
    blockRenderer,
    manipulation,
    searchlights,
    vitals,
    session,
  }
}
