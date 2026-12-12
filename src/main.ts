import './style.css'
import { Engine } from './core/Engine'
import { input } from './core/InputManager'
import { createGame } from './game'

const engine = new Engine()
input.init(engine.getRenderer().domElement)

// Every system, wired together in createGame; the game opens in the level menu.
const game = createGame(engine)
engine.start()

// Dev-only handle for probes and tests; stripped from production builds.
if (import.meta.env.DEV) {
  ;(window as unknown as { __game?: unknown }).__game = game
}
