import './style.css'
import { Engine } from './core/Engine'
import { input } from './core/InputManager'
import { DEFAULT_LEVEL } from './levels'
import { PhysicsWorld } from './systems/Physics'
import { Manipulation } from './systems/Manipulation'
import { BlockRenderer } from './world/BlockRenderer'
import { toVector3 } from './world/LevelData'
import { World } from './world/World'
import { Player } from './entities/Player'
import { ThirdPersonCamera } from './entities/ThirdPersonCamera'
import { DebugPanel } from './ui/DebugPanel'

const engine = new Engine()
input.init(engine.getRenderer().domElement)

const physics = new PhysicsWorld()
// Block dynamics run before everything else in a fixed step, so character
// movement and manipulation see settled blocks.
engine.onFixedUpdate((deltaTime) => physics.step(deltaTime))

const camera = engine.getCamera()

const blockRenderer = new BlockRenderer(engine, engine.getScene())
const world = new World(engine, engine.getScene(), physics, blockRenderer, DEFAULT_LEVEL)
const player = new Player(engine, physics)
new ThirdPersonCamera(engine, camera, player, physics)
// Registered after the player, so stretching validates against the latest position.
const manipulation = new Manipulation(engine, physics, player)
new DebugPanel(engine, player, camera)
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
  }
}
