import './style.css'
import { Engine } from './core/Engine'
import { input } from './core/InputManager'
import { PhysicsWorld } from './systems/Physics'
import { World } from './world/World'
import { Player } from './entities/Player'
import { ThirdPersonCamera } from './entities/ThirdPersonCamera'
import { DebugPanel } from './ui/DebugPanel'

const engine = new Engine()
input.init(engine.getRenderer().domElement)

const physics = new PhysicsWorld()
const world = new World(engine.getScene(), physics)

const camera = engine.getCamera()

const player = new Player(engine, physics)
new ThirdPersonCamera(engine, camera, player, physics)
new DebugPanel(engine, player, camera)
player.spawn()
engine.start()

// Dev-only handle for probes and tests; stripped from production builds.
if (import.meta.env.DEV) {
  ;(window as unknown as { __game?: unknown }).__game = { player, physics, camera, world }
}
