import './style.css'
import { Engine } from './core/Engine'
import { input } from './core/InputManager'
import { loadCharacter } from './entities/character/MixamoAssets'
import { createGame } from './game'

const engine = new Engine()
input.init(engine.getRenderer().domElement)

// Every system, wired together in createGame; the game opens in the level menu.
// The rigged character replaces the capsule once the FBX files are loaded; until
// then (or when loading fails) the green capsule stays on screen.
const game = createGame(engine, undefined, { character: () => loadCharacter() })
engine.start()

// Dev-only handle for probes and tests; stripped from production builds.
if (import.meta.env.DEV) {
  ;(window as unknown as { __game?: unknown }).__game = game
}
