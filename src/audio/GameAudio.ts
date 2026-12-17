import * as THREE from 'three'
import { audioConfig } from '../config/audio'
import { playerConfig } from '../config/player'
import type { Engine } from '../core/Engine'
import { eventBus } from '../core/EventSystem'
import type { GameFlowState, ManipulationStepFeedback } from '../core/EventSystem'
import type { AudioSink } from '../core/AudioSink'
import { Footsteps } from './Footsteps'
import type { Player } from '../entities/Player'
import type { BlockLanding } from '../systems/Physics'

/**
 * The audio director: subscribes to the game's events and decides what
 * sounds, how loud, and through which bus. It knows nothing about Web Audio —
 * everything goes through the injected `AudioSink`, whose default (and the
 * tests' stand-in) is silent.
 *
 * Batch A of the audio plan (.zcode/plans/audio-system.md): one-shots on the
 * events already on the bus — landing, wall impact, hurt, death, the run
 * start and cleared jingles — plus menu ducking, which scales every bus but
 * `ui` down while the flow is not `playing` and restores it on resume.
 *
 * Batch B: the held-block feedback. `selected` and `stretched` are one-shots
 * (stretch picks its clip by the sign of the amount, pitch follows the
 * block's volume); rotation and carry drive two loop voices through an
 * activity model — each step event holds the activity at full, and without a
 * new event it drains to zero over `audioConfig.loops.activityDecaySeconds`,
 * so the loop dies shortly after the key is released. The first step that
 * turns or moves nothing (`blocked`) clicks once, with a cooldown. All of it
 * is gated on `playing`: the menu silences the loops at once.
 *
 * Batch C: the world's own noises. Per rendered frame it writes the camera's
 * finished pose into the sink as the listener, ticks the `Footsteps` cadence
 * against the player's rendered position, and pulls every loop toward its
 * target. The fixed-step pipeline hands it the rest directly (`blocksLanded`,
 * `setSearchlightLit`), like `cameraShake.add()`: no bus events for what only
 * one step produces. Block landings are ranked by landing speed as heard at
 * the listener and only the loudest three sound, so a collapsing stack
 * stays a thud instead of a blast; the searchlight loop follows the lit
 * state while playing, with a one-shot alarm on the dark→lit edge.
 */
export class GameAudio {
  private readonly engine: Engine
  private readonly player: Player
  private readonly sink: AudioSink
  private readonly unsubscribes: (() => void)[] = []
  private readonly unsubscribeUpdate: () => void
  // Whether the flow is `playing`; the loop voices only sound then.
  private playing = false
  // Per-loop activity in [0, 1]: raised to 1 by each step event, drained by
  // the per-frame update.
  private rotateActivity = 0
  private carryActivity = 0
  // Last step's blocked flags, so the blocked click fires on the rising edge.
  private rotateBlocked = false
  private carryBlocked = false
  // The director's own clock, accumulated from the frame deltas, so the
  // blocked click's cooldown runs on game time (and is testable through the
  // loop host, whose renders carry explicit deltas).
  private clockSeconds = 0
  private lastBlockedClickAtSeconds = -Infinity
  // The step cadence of the character's own footsteps, and whether the latest
  // searchlight report found the player inside a beam.
  private readonly footsteps = new Footsteps()
  private lit = false
  // Scratch: the listener pose written to the sink per frame. The position is
  // kept as the hearer for the blocksLanded ranking.
  private readonly listenerPosition = new THREE.Vector3()
  private readonly listenerForward = new THREE.Vector3()
  // The at-most-three landings of one step that get a voice, ranked loudest
  // first; cleared again at the end of every blocksLanded call.
  private readonly heard: Array<{ landing: BlockLanding; score: number } | null> = [
    null,
    null,
    null,
  ]

  constructor(engine: Engine, player: Player, sink: AudioSink) {
    this.engine = engine
    this.player = player
    this.sink = sink

    this.unsubscribes.push(
      eventBus.on('player:landed', ({ fallDistance }) => {
        const { landing } = audioConfig
        this.sink.play('land', {
          volume: Math.min(
            landing.maxVolume,
            landing.baseVolume + landing.volumePerMeter * fallDistance,
          ),
          detune: Math.max(landing.detuneCap, landing.detunePerMeter * fallDistance),
        })
      }),

      eventBus.on('player:hitWall', ({ speed }) => {
        const { wallHit } = audioConfig
        // Loudness follows the speed the wall actually removed, past the
        // threshold a graze stays silent under.
        const excess = speed - playerConfig.wallHitMinSpeed
        this.sink.play('wallHit', {
          volume: Math.min(wallHit.maxVolume, wallHit.baseVolume + wallHit.volumePerSpeed * excess),
        })
      }),

      // The searchlight beam damages every fixed step while lit; a one-shot
      // per step would rattle, so only the instantaneous sources sound here.
      eventBus.on('player:damaged', ({ source }) => {
        if (source === 'searchlight') return
        this.sink.play('hurt')
      }),

      // Two layers: the body hit and a low boom under it, so the death reads
      // over everything else that may still be sounding.
      eventBus.on('player:died', () => {
        this.sink.play('deathHit')
        this.sink.play('deathLow')
      }),

      eventBus.on('game:runStarted', () => {
        this.sink.play('runStart')
      }),

      eventBus.on('game:stateChanged', ({ state }) => {
        this.applyDuck(state)
        this.playing = state === 'playing'
        // Reaching the goal is announced like any other state change; the
        // jingle rides the ui bus, so ducking does not eat it.
        if (state === 'cleared') {
          this.sink.play('cleared')
        }
      }),

      // Held-block feedback (batch B). Deselection and refusals stay silent
      // for now (plan simplified: released / refused come later).
      eventBus.on('manipulation:selected', ({ volume }) => {
        this.sink.play('selected', { detune: this.pitchByVolume(volume) })
      }),

      eventBus.on('manipulation:stretched', ({ volume, amount }) => {
        this.sink.play(amount >= 0 ? 'stretchUp' : 'stretchDown', {
          detune: this.pitchByVolume(volume),
        })
      }),

      eventBus.on('manipulation:rotated', (feedback) => {
        this.rotateActivity = 1
        this.noteBlocked('rotate', feedback)
      }),

      eventBus.on('manipulation:moved', (feedback) => {
        this.carryActivity = 1
        this.noteBlocked('carry', feedback)
      }),

      // The character's own noises (batch C): a soft cloth takeoff, and the
      // footstep cadence re-anchored so a spawn teleport is not travel.
      eventBus.on('player:jumped', () => {
        this.sink.play('jump')
      }),

      eventBus.on('player:spawn', ({ position }) => {
        this.footsteps.reset(position)
      }),
    )

    // The loops' activity drains per rendered frame; paused frames keep
    // running this (only fixed steps pause), and `playing` is false there,
    // so the loops read zero and fall silent.
    this.unsubscribeUpdate = engine.onUpdate((deltaTime) => this.update(deltaTime))
  }

  /** Unsubscribe from the bus and the frame loop, and cut every sounding voice. */
  dispose(): void {
    for (const unsubscribe of this.unsubscribes) {
      unsubscribe()
    }
    this.unsubscribes.length = 0
    this.unsubscribeUpdate()
    this.sink.stopAll()
  }

  /**
   * One rendered frame: move the listener with the camera's finished pose
   * (this subscription runs after the camera pose writers, so what is heard
   * matches what is on screen), tick the footstep cadence against the
   * rendered position, and pull every loop toward its target loudness.
   */
  private update(deltaTime: number): void {
    this.clockSeconds += deltaTime

    const camera = this.engine.getCamera()
    this.listenerPosition.copy(camera.position)
    camera.getWorldDirection(this.listenerForward)
    this.sink.setListener(this.listenerPosition, this.listenerForward)

    // Footsteps read the render-interpolated position per frame, so catch-up
    // fixed steps cannot bunch them; paused frames neither move the player
    // nor pass the grounded check, so the menu walks no steps.
    const steps = this.footsteps.update(
      deltaTime,
      this.player.position,
      this.player.grounded,
      this.engine.isSimulationPaused,
    )
    for (let i = 0; i < steps; i++) {
      this.sink.play('footstep')
    }

    if (this.playing) {
      const decay = deltaTime / audioConfig.loops.activityDecaySeconds
      this.rotateActivity = Math.max(0, this.rotateActivity - decay)
      this.carryActivity = Math.max(0, this.carryActivity - decay)
    } else {
      this.rotateActivity = 0
      this.carryActivity = 0
    }
    this.sink.setLoop('rotateLoop', 'rotateLoop', this.rotateActivity)
    this.sink.setLoop('carryLoop', 'carryLoop', this.carryActivity)
    this.sink.setLoop('litLoop', 'litLoop', this.playing && this.lit ? 1 : 0)
  }

  /**
   * Sound this step's landed blocks (the fixed-step pipeline hands the
   * physics result straight over, like `cameraShake.add()`). Ranked by
   * landing speed as heard at the listener — speed attenuated by inverse
   * distance — with only the loudest three sounding, so a collapsing stack
   * reads as heavy rather than clipping; blocks past hearing distance get no
   * voice at all. Loudness follows the landing speed, pitch follows the
   * block's volume, and the voice is positional at the block.
   */
  blocksLanded(landings: readonly BlockLanding[]): void {
    if (landings.length === 0) return

    const { audibleDistance, referenceDistance } = audioConfig.positional
    for (const landing of landings) {
      const distance = landing.block.position.distanceTo(this.listenerPosition)
      if (distance >= audibleDistance) continue
      const score = landing.impactSpeed / Math.max(distance, referenceDistance)
      // Insert into the descending slots, dropping the weakest when full.
      let slot = this.heard.length - 1
      const weakest = this.heard[slot]
      if (weakest !== null && score <= weakest.score) continue
      while (slot > 0 && (this.heard[slot - 1] === null || this.heard[slot - 1]!.score < score)) {
        this.heard[slot] = this.heard[slot - 1]
        slot -= 1
      }
      this.heard[slot] = { landing, score }
    }

    const { blockLand } = audioConfig
    for (const heard of this.heard) {
      if (heard !== null) {
        const { block, impactSpeed } = heard.landing
        this.sink.play('blockLand', {
          volume: Math.min(
            blockLand.maxVolume,
            blockLand.baseVolume + blockLand.volumePerSpeed * impactSpeed,
          ),
          detune: this.pitchByVolume(
            8 * block.halfExtents.x * block.halfExtents.y * block.halfExtents.z,
          ),
          position: block.position,
        })
      }
    }
    this.heard.fill(null)
  }

  /**
   * The fixed-step pipeline's searchlight report: one alarm on the dark→lit
   * edge, and (through the update loop's target) the current hum while lit
   * and playing. Both go silent together when the player leaves the beam or
   * the flow leaves `playing`.
   */
  setSearchlightLit(lit: boolean): void {
    if (lit && !this.lit) {
      this.sink.play('litAlarm')
    }
    this.lit = lit
  }

  /** Click once when a manipulation goes from moving to fully blocked. */
  private noteBlocked(channel: 'rotate' | 'carry', feedback: ManipulationStepFeedback): void {
    const wasBlocked = channel === 'rotate' ? this.rotateBlocked : this.carryBlocked
    if (channel === 'rotate') {
      this.rotateBlocked = feedback.blocked
    } else {
      this.carryBlocked = feedback.blocked
    }
    if (!feedback.blocked || wasBlocked) return

    if (
      this.clockSeconds - this.lastBlockedClickAtSeconds <
      audioConfig.loops.blockedCooldownMs / 1000
    ) {
      return
    }
    this.lastBlockedClickAtSeconds = this.clockSeconds
    this.sink.play('blocked')
  }

  /** Pitch shift in cents for a block of `volume` m³ (bigger sounds deeper). */
  private pitchByVolume(volume: number): number {
    const { centsPerDoubling, capCents } = audioConfig.pitchByVolume
    const cents = centsPerDoubling * Math.log2(Math.max(volume, 1e-6))
    // Normalize -0 away: the reference volume must read as plain 0.
    const clamped = Math.min(capCents, Math.max(-capCents, cents))
    return clamped === 0 ? 0 : clamped
  }

  /** Full loudness while playing; ducked (except ui) in menu and cleared. */
  private applyDuck(state: GameFlowState): void {
    const ducked = state !== 'playing'
    for (const bus of ['sfx', 'ui', 'ambience'] as const) {
      const base = audioConfig.busGains[bus]
      const gain = ducked && bus !== 'ui' ? base * audioConfig.duckFactor : base
      this.sink.setBusGain(bus, gain)
    }
  }
}
