// @vitest-environment happy-dom
import * as THREE from 'three'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { audioConfig } from '../../src/config/audio'
import { playerConfig } from '../../src/config/player'
import type { AudioBus, AudioSink, PlayOptions } from '../../src/core/AudioSink'
import { eventBus } from '../../src/core/EventSystem'
import { input } from '../../src/core/InputManager'
import type { Game } from '../../src/game'
import { createGame } from '../../src/game'
import type { BlockLanding } from '../../src/systems/Physics'
import { PhysicsWorld } from '../../src/systems/Physics'
import type { LevelData } from '../../src/world/LevelData'
import { FakeLoopHost } from '../helpers/FakeLoopHost'
import { press, release } from '../helpers/inputEvents'

/** Records every call instead of sounding; the stand-in for the real sink. */
class RecordingSink implements AudioSink {
  readonly played: Array<{ clip: string; options?: PlayOptions }> = []
  readonly busGains = new Map<AudioBus, number>()
  readonly loopCalls: Array<{ key: string; gain: number }> = []
  readonly listenerCalls: Array<{ position: THREE.Vector3; forward: THREE.Vector3 }> = []
  stopAllCalls = 0

  play(clip: string, options?: PlayOptions): void {
    this.played.push({ clip, options })
  }

  setLoop(key: string, _clip: string, gain: number): void {
    this.loopCalls.push({ key, gain })
  }

  setListener(position: THREE.Vector3, forward: THREE.Vector3): void {
    this.listenerCalls.push({ position: position.clone(), forward: forward.clone() })
  }

  setBusGain(bus: AudioBus, gain: number): void {
    this.busGains.set(bus, gain)
  }

  stopAll(): void {
    this.stopAllCalls += 1
  }

  get isReady(): boolean {
    return true
  }

  /** Every play of one clip, oldest first. */
  playsOf(clip: string): Array<{ options?: PlayOptions }> {
    return this.played.filter((play) => play.clip === clip)
  }

  /** The latest target declared for one loop key. */
  lastLoopTarget(key: string): number | undefined {
    for (let i = this.loopCalls.length - 1; i >= 0; i--) {
      if (this.loopCalls[i].key === key) return this.loopCalls[i].gain
    }
    return undefined
  }
}

// A quiet level: flat ground, one free crate, a crate suspended 5 m up (the
// batch-C pipeline test listens to it land), and a goal far from the spawn
// (the cleared test teleports into it).
function makeLevel(id: string): LevelData {
  return {
    id,
    name: `测试关 ${id}`,
    spawn: { position: [0, 1.15, 0], yaw: 0 },
    fallDeathY: -20,
    environment: {
      skyColor: 0x000000,
      ambientColor: 0xffffff,
      ambientIntensity: 1,
      directionalColor: 0x000000,
      directionalIntensity: 0,
      directionalPosition: [0, 1, 0],
    },
    blocks: [
      { center: [0, -0.5, 0], size: [20, 1, 20] },
      { center: [0, 0.5, -3], size: [1, 1, 1], movable: true },
      { center: [3, 6, -3], size: [1, 1, 1], movable: true },
    ],
    searchlights: [],
    goal: { center: [6, 1.5, -3], size: [2, 3, 2] },
  }
}

let host: FakeLoopHost
let game: Game
let sink: RecordingSink

beforeEach(() => {
  input.init(document.createElement('canvas'))
  sink = new RecordingSink()
  host = new FakeLoopHost()
  game = createGame(host.asEngine(), makeLevel('a'), { audio: sink })
  // Starting the run emits `game:runStarted` (run-start chime) and the
  // `playing` state change (full bus gains); settle one step.
  game.session.startLevel(game.world.currentLevel!)
  host.step(1 / 60)
})

afterEach(() => {
  game.dispose()
  input.dispose()
  // The session disables game input outside `playing`; restore for whoever
  // shares the singleton next.
  input.setEnabled(true)
})

describe('GameAudio through the real createGame wiring', () => {
  it('plays the run-start chime once; a death respawn does not replay it', () => {
    expect(sink.playsOf('runStart')).toHaveLength(1)

    game.vitals.damage(999, 'fall')
    expect(sink.playsOf('deathHit')).toHaveLength(1)
    expect(sink.playsOf('deathLow')).toHaveLength(1)
    host.step(1 / 60) // the session's end-of-step death restart

    expect(sink.playsOf('runStart')).toHaveLength(1)
    expect(sink.stopAllCalls).toBe(0)
  })

  it('maps the landing volume up and the pitch down with the fall distance', () => {
    eventBus.emit('player:landed', { fallDistance: 1 })
    eventBus.emit('player:landed', { fallDistance: 5 })

    const plays = sink.playsOf('land')
    expect(plays).toHaveLength(2)
    const [short, long] = plays.map((play) => play.options ?? {})
    expect(short.volume).toBeCloseTo(
      audioConfig.landing.baseVolume + audioConfig.landing.volumePerMeter,
      3,
    )
    expect(long.volume).toBeGreaterThan(short.volume!)
    expect(long.detune!).toBeLessThan(short.detune!)
    expect(long.volume).toBeLessThanOrEqual(audioConfig.landing.maxVolume)
    expect(long.detune!).toBeGreaterThanOrEqual(audioConfig.landing.detuneCap)
  })

  it('plays the hurt thud for fall and head impacts, not for the searchlight beam', () => {
    eventBus.emit('player:damaged', { amount: 10, health: 90, source: 'fall' })
    expect(sink.playsOf('hurt')).toHaveLength(1)

    // Lit while standing in a beam: damage arrives every fixed step and must
    // stay silent as a one-shot.
    eventBus.emit('player:damaged', { amount: 0.7, health: 89, source: 'searchlight' })
    expect(sink.playsOf('hurt')).toHaveLength(1)

    eventBus.emit('player:damaged', { amount: 5, health: 84, source: 'headImpact' })
    expect(sink.playsOf('hurt')).toHaveLength(2)
  })

  it('maps the wall-impact volume to the speed beyond the hit threshold', () => {
    // Speeds past the director's threshold (read from the same player config).
    eventBus.emit('player:hitWall', { speed: playerConfig.wallHitMinSpeed + 1 })
    eventBus.emit('player:hitWall', { speed: playerConfig.wallHitMinSpeed + 6 })

    const plays = sink.playsOf('wallHit')
    expect(plays).toHaveLength(2)
    const [graze, crash] = plays.map((play) => play.options?.volume ?? 0)
    expect(graze).toBeCloseTo(
      audioConfig.wallHit.baseVolume + audioConfig.wallHit.volumePerSpeed,
      3,
    )
    expect(crash).toBeGreaterThan(graze)
    expect(crash).toBeLessThanOrEqual(audioConfig.wallHit.maxVolume)
  })

  it('plays the cleared jingle and ducks the world buses on clearing', () => {
    game.player.spawn(new THREE.Vector3(6, 1.5, -3))
    host.step(1 / 60) // the session's goal check runs in its fixed step

    expect(game.session.state).toBe('cleared')
    expect(sink.playsOf('cleared')).toHaveLength(1)
    expect(sink.busGains.get('sfx')).toBeCloseTo(
      audioConfig.busGains.sfx * audioConfig.duckFactor,
      3,
    )
    // The jingle rides the ui bus, which ducking never touches.
    expect(sink.busGains.get('ui')).toBeCloseTo(audioConfig.busGains.ui, 3)
  })

  it('ducks the world buses in the menu and restores them on resume', () => {
    expect(sink.busGains.get('sfx')).toBeCloseTo(audioConfig.busGains.sfx, 3)

    game.session.openMenu()
    expect(sink.busGains.get('sfx')).toBeCloseTo(
      audioConfig.busGains.sfx * audioConfig.duckFactor,
      3,
    )
    expect(sink.busGains.get('ui')).toBeCloseTo(audioConfig.busGains.ui, 3)

    game.session.resume()
    expect(sink.busGains.get('sfx')).toBeCloseTo(audioConfig.busGains.sfx, 3)
  })

  it('stops everything and goes silent after dispose', () => {
    game.dispose()

    expect(sink.stopAllCalls).toBe(1)
    eventBus.emit('player:landed', { fallDistance: 2 })
    eventBus.emit('game:runStarted', { levelId: 'a', elapsedSeconds: 0, deaths: 0 })
    expect(sink.playsOf('land')).toHaveLength(0)
    expect(sink.playsOf('runStart')).toHaveLength(1) // only the beforeEach one
  })
})

describe('held-block feedback (batch B)', () => {
  it('pitches the selected sound by the block volume', () => {
    eventBus.emit('manipulation:selected', { position: new THREE.Vector3(), volume: 1 })
    eventBus.emit('manipulation:selected', { position: new THREE.Vector3(), volume: 8 })

    const plays = sink.playsOf('selected')
    expect(plays).toHaveLength(2)
    expect(plays[0].options?.detune).toBe(0) // 1 m³ is the reference
    // Three volume doublings down, per the config's cents-per-doubling.
    expect(plays[1].options?.detune).toBeCloseTo(audioConfig.pitchByVolume.centsPerDoubling * 3, 3)
  })

  it('picks the stretch clip by the sign of the amount', () => {
    eventBus.emit('manipulation:stretched', {
      position: new THREE.Vector3(),
      volume: 1,
      amount: 0.25,
    })
    eventBus.emit('manipulation:stretched', {
      position: new THREE.Vector3(),
      volume: 1,
      amount: -0.25,
    })

    expect(sink.playsOf('stretchUp')).toHaveLength(1)
    expect(sink.playsOf('stretchDown')).toHaveLength(1)
  })

  it('raises the rotation loop on a step event and drains it without one', () => {
    eventBus.emit('manipulation:rotated', stepFeedback())
    host.render(0, 1 / 1000) // the loop targets are pushed per rendered frame
    expect(sink.lastLoopTarget('rotateLoop')).toBeGreaterThan(0.9)
    expect(sink.lastLoopTarget('carryLoop')).toBe(0)

    host.render(0, 0.06) // half of the 0.12 s decay window
    expect(sink.lastLoopTarget('rotateLoop')).toBeGreaterThan(0)
    host.render(0, 0.1) // past the window
    expect(sink.lastLoopTarget('rotateLoop')).toBe(0)
  })

  it('keeps the carry loop separate and clicks once per blocked edge', () => {
    eventBus.emit('manipulation:moved', stepFeedback({ blocked: true }))
    host.render(0, 1 / 1000)
    expect(sink.lastLoopTarget('carryLoop')).toBeGreaterThan(0.9)
    expect(sink.playsOf('blocked')).toHaveLength(1)

    // Staying blocked does not re-click.
    eventBus.emit('manipulation:moved', stepFeedback({ blocked: true }))
    host.render(0, 1 / 120)
    expect(sink.playsOf('blocked')).toHaveLength(1)

    // A moving step re-arms the edge; past the cooldown the next block clicks.
    eventBus.emit('manipulation:moved', stepFeedback())
    host.render(0, audioConfig.loops.blockedCooldownMs / 1000 + 0.05)
    eventBus.emit('manipulation:moved', stepFeedback({ blocked: true }))
    host.render(0, 1 / 1000)
    expect(sink.playsOf('blocked')).toHaveLength(2)
  })

  it('silences the loops as soon as the flow leaves playing', () => {
    eventBus.emit('manipulation:rotated', stepFeedback())
    host.render(0, 1 / 1000)
    expect(sink.lastLoopTarget('rotateLoop')).toBeGreaterThan(0.9)

    game.session.openMenu()
    host.render(0, 1 / 1000)
    expect(sink.lastLoopTarget('rotateLoop')).toBe(0)
  })

  it('unsubscribes its frame update on dispose', () => {
    eventBus.emit('manipulation:rotated', stepFeedback())
    host.render(0, 1 / 120)

    game.dispose()
    const callsAfterDispose = sink.loopCalls.length
    host.render(0, 1 / 120)
    expect(sink.loopCalls.length).toBe(callsAfterDispose)
    expect(sink.stopAllCalls).toBe(1)
  })
})

describe("batch C: the world's own noises", () => {
  /**
   * One audio frame with a real delta: the sim step, then a render at alpha 1
   * (the finished step's position — the internal render's dt is 0, so the
   * audio frame's delta is exactly this step's movement).
   */
  function frame(): void {
    host.step(1 / 60)
    host.render(1, 1 / 60)
  }

  /** Fabricate one block in a scratch world at the given camera-relative spot. */
  function blockAt(offset: THREE.Vector3, size = 1): BlockLanding['block'] {
    const scratch = new PhysicsWorld()
    const position = game.camera.position.clone().add(offset)
    return scratch.addBlock({
      center: position,
      size: new THREE.Vector3(size, size, size),
    })
  }

  function landing(block: BlockLanding['block'], impactSpeed: number): BlockLanding {
    return { block, impactSpeed }
  }

  it('writes the camera pose into the sink as the listener each frame', () => {
    expect(sink.listenerCalls.length).toBeGreaterThan(0) // the beforeEach frame
    const last = sink.listenerCalls.at(-1)!
    expect(last.position).toBeInstanceOf(THREE.Vector3)
    expect(last.forward.length()).toBeCloseTo(1, 5) // a unit view direction
  })

  it('sounds a real block landing through the fixed-step pipeline', () => {
    // The level's second crate starts suspended 5.5 m over the ground; step
    // until it lands and the pipeline (step 1) reports it to the director.
    for (let i = 0; i < 120 && sink.playsOf('blockLand').length === 0; i++) {
      host.step(1 / 60)
    }
    const plays = sink.playsOf('blockLand')
    expect(plays.length).toBeGreaterThanOrEqual(1)
    // The voice is positional at the resting crate.
    expect(plays[0].options?.position?.y).toBeCloseTo(0.5, 1)
  })

  it('keeps only the loudest three landings of one step', () => {
    // Five landings close to the listener, speeds 10 down to 2: the heard
    // ranking is the speed ranking here.
    const landings = [10, 8, 6, 4, 2].map((impactSpeed, index) =>
      landing(blockAt(new THREE.Vector3(1 + index * 0.1, 0, 0)), impactSpeed),
    )

    game.audio.blocksLanded(landings)

    const plays = sink.playsOf('blockLand')
    expect(plays).toHaveLength(3)
    // Loudest first, each with its speed mapped to volume.
    const { baseVolume, volumePerSpeed } = audioConfig.blockLand
    expect(plays[0].options?.volume).toBeCloseTo(baseVolume + volumePerSpeed * 10, 3)
    expect(plays[1].options?.volume).toBeCloseTo(baseVolume + volumePerSpeed * 8, 3)
    expect(plays[2].options?.volume).toBeCloseTo(baseVolume + volumePerSpeed * 6, 3)
    // Every voice is positional at its own block.
    expect(plays[0].options?.position).toEqual(landings[0].block.position)
    expect(plays[2].options?.position).toEqual(landings[2].block.position)
  })

  it('gives landings past hearing distance no voice at all', () => {
    const far = landing(
      blockAt(new THREE.Vector3(audioConfig.positional.audibleDistance, 0, 0)),
      30,
    )
    const near = landing(blockAt(new THREE.Vector3(1, 0, 0)), 3)

    game.audio.blocksLanded([far, near])

    const plays = sink.playsOf('blockLand')
    expect(plays).toHaveLength(1)
    expect(plays[0].options?.position).toBe(near.block.position)
  })

  it('pitches landing and selection sounds by the block volume', () => {
    const big = blockAt(new THREE.Vector3(1, 0, 0), 2) // 8 m³
    game.audio.blocksLanded([landing(big, 5)])
    expect(sink.playsOf('blockLand')[0].options?.detune).toBeCloseTo(
      audioConfig.pitchByVolume.centsPerDoubling * 3,
      3,
    )
  })

  it('plays footsteps while walking and stops within a second of standing still', () => {
    press('KeyW')
    for (let i = 0; i < 90; i++) frame() // ~7 m of walking
    const whileWalking = sink.playsOf('footstep').length
    expect(whileWalking).toBeGreaterThanOrEqual(2)

    release('KeyW')
    for (let i = 0; i < 90; i++) frame() // the damped stop, footsteps may still tick
    const afterDecay = sink.playsOf('footstep').length
    for (let i = 0; i < 90; i++) frame() // fully stopped: no more steps
    expect(sink.playsOf('footstep').length).toBe(afterDecay)
  })

  it('plays no footsteps while airborne or right after landing', () => {
    const before = sink.playsOf('footstep').length

    press('Space')
    frame()
    release('Space')
    for (let i = 0; i < 50; i++) frame() // the whole jump arc plus the landing

    expect(sink.playsOf('footstep').length).toBe(before)
  })

  it('plays a soft cloth sound when the character jumps', () => {
    press('Space')
    frame() // the jump fires on this step
    release('Space')

    expect(sink.playsOf('jump')).toHaveLength(1)
    host.step(0.2)
    expect(sink.playsOf('jump')).toHaveLength(1) // no repeat while airborne
  })

  it('alarms once on the dark-to-lit edge and loops while lit', () => {
    game.audio.setSearchlightLit(true)
    expect(sink.playsOf('litAlarm')).toHaveLength(1)
    host.render(0, 1 / 1000)
    expect(sink.lastLoopTarget('litLoop')).toBe(1)

    game.audio.setSearchlightLit(true) // staying lit: no second alarm
    expect(sink.playsOf('litAlarm')).toHaveLength(1)

    game.audio.setSearchlightLit(false)
    host.render(0, 1 / 1000)
    expect(sink.lastLoopTarget('litLoop')).toBe(0)
  })

  it('silences the lit loop when the flow leaves playing', () => {
    game.audio.setSearchlightLit(true)
    host.render(0, 1 / 1000)
    expect(sink.lastLoopTarget('litLoop')).toBe(1)

    game.session.openMenu()
    host.render(0, 1 / 1000)
    expect(sink.lastLoopTarget('litLoop')).toBe(0)

    game.session.resume() // still lit: the hum comes back with the run
    host.render(0, 1 / 1000)
    expect(sink.lastLoopTarget('litLoop')).toBe(1)
  })
})

/** A step-feedback payload shaped the way Manipulation emits it. */
function stepFeedback(overrides?: { blocked?: boolean }): {
  position: THREE.Vector3
  volume: number
  applied: number
  blocked: boolean
} {
  return { position: new THREE.Vector3(), volume: 1, applied: 1, blocked: false, ...overrides }
}
