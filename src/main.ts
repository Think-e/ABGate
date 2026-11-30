import './style.css'
import { Engine } from './core/Engine'
import { input } from './core/InputManager'
import { PhysicsWorld } from './systems/Physics'
import { World } from './world/World'
import { Player } from './entities/Player'
import { ThirdPersonCamera } from './entities/ThirdPersonCamera'

const engine = Engine.getInstance()
input.init()

const physics = new PhysicsWorld()
new World(engine.getScene(), physics)

const camera = engine.getCamera()

const player = new Player(engine, physics)
new ThirdPersonCamera(engine, camera, player, physics)
engine.start()

// Dev-only handle for probes and tests; stripped from production builds.
if (import.meta.env.DEV) {
  ;(window as unknown as { __game?: unknown }).__game = { player, physics, camera }
}
