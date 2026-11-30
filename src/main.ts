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

const player = new Player(engine)
new ThirdPersonCamera(engine, engine.getCamera(), player)
engine.start()
