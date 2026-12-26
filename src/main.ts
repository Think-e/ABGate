import './style.css'

import { Engine } from './core/Engine'
import { input } from './core/InputManager'
import { WebAudioSink } from './core/WebAudioSink'
import { loadCharacter } from './entities/character/MixamoAssets'
import { eventBus } from './events'
import { createGame } from './game'
import { loadBlockAlbedo } from './world/BlockMaterial'

const engine = new Engine()
input.init(engine.getRenderer().domElement, eventBus)

// Every system, wired together in createGame; the game opens in the level menu.
// The rigged character replaces the capsule once the GLB is loaded; until
// then (or when loading fails) the green capsule stays on screen. Likewise the
// blocks stay flat-colored until their sandstone texture has loaded. The audio
// sink fetches its sound files right away and unlocks on the first gesture.
const game = createGame(engine, {
  character: () => loadCharacter(),
  blockTextures: () => loadBlockAlbedo(engine.getRenderer()),
  audio: new WebAudioSink(),
})
engine.start()

// Dev-only handle for probes and tests; stripped from production builds.
if (import.meta.env.DEV) {
  ;(window as unknown as { __game?: unknown }).__game = game
}
