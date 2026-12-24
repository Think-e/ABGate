import { Vector3 } from 'three'

import type { AudioBus, AudioClipName } from '../config/audio'
import { audioBuses, audioConfig } from '../config/audio'
import type { AudioSink, PlayOptions } from './AudioSink'

// Internal parameters of the sink, not gameplay tuning.
// A faded-out loop keeps sounding until this multiple of the loop ramp has
// passed, then its source is stopped for real.
const LOOP_STOP_MULTIPLIER = 4
// Plays queued while not yet ready: bounded count, and entries older than
// this are stale (the moment they belonged to is gone) and dropped.
const PENDING_PLAYS_MAX = 8
const PENDING_PLAY_TTL_MS = 3000

/** One sounding loop: a looping source behind its own gain node. */
interface LoopVoice {
  source: AudioBufferSourceNode
  gainNode: GainNode
}

/** One declared loop: its target loudness, and its voice once started. */
interface LoopEntry {
  target: number
  voice: LoopVoice | null
  /**
   * Context time at which a faded-out voice should be stopped for real; a
   * rising target before then cancels the stop. Checked on every `setLoop`
   * call, which the director makes every frame.
   */
  stopAt: number | null
}

/** A play that arrived before the sink was ready, held until it is. */
interface PendingPlay {
  clip: AudioClipName
  options?: PlayOptions
  at: number
}

/**
 * The real Web Audio output. Sound files are fetched at construction (no
 * gesture needed); the AudioContext is created and every buffer decoded on
 * the first `pointerdown` or `keydown` on the window — the autoplay policy
 * requires a user gesture, and `InputManager` cannot provide one (menu input
 * is disabled except Esc). Plays that arrive before the decode finishes are
 * held in a small queue (the run-start chime of the very first click lands
 * there) and fired once ready; stale entries are dropped; `isReady` reports
 * the progress. A file that fails to decode is recorded as settled: it alone
 * stays silent, and one bad asset cannot hold the whole sink shut.
 *
 * Output graph: one-shot voices → (panner, positional plays only) → per-bus
 * gain → master gain → compressor → destination. The compressor is the safety
 * net that keeps many stacked voices from clipping. Voice hygiene lives here
 * so the game side never thinks about it: simultaneous voices cap at
 * `audioConfig.maxVoices`, the same clip cannot restart within
 * `audioConfig.minIntervalMs`, variants of a clip play round-robin, and every
 * play gets a random pitch spread. A play with a `position` is panned by its
 * direction from the listener and attenuated by inverse distance from
 * `audioConfig.positional.referenceDistance`; one at or beyond
 * `audioConfig.positional.audibleDistance` is dropped before it starts.
 */
export class WebAudioSink implements AudioSink {
  private context: AudioContext | null = null
  private master: GainNode | null = null
  private readonly busNodes = new Map<AudioBus, GainNode>()
  private readonly buffers = new Map<string, AudioBuffer>()
  private readonly raw = new Map<string, ArrayBuffer>()
  // Files whose decode failed: they count as settled for readiness (fail
  // soft) but never produce a buffer, so their voices simply stay silent.
  private readonly decodeFailed = new Set<string>()
  // Desired per-bus gains, remembered so calls that arrive before the context
  // exists (menu ducking at boot) land on the graph once it is built.
  private readonly desiredBusGains = new Map<AudioBus, number>()
  private readonly lastStartedAt = new Map<AudioClipName, number>()
  private readonly nextVariant = new Map<AudioClipName, number>()
  private readonly activeSources = new Set<AudioBufferSourceNode>()
  private readonly pendingPlays: PendingPlay[] = []
  private readonly loops = new Map<AudioClipName, LoopEntry>()
  private readonly pendingLoops = new Map<AudioClipName, { gain: number }>()
  // The hearer's world position, remembered from the latest setListener call:
  // the hearability cutoff of positional plays is measured against it (and a
  // play that arrives before any listener update yet reads it as the origin).
  private readonly listenerPosition = new Vector3()
  private ready = false
  private isDisposed = false

  private readonly unlock = (): void => {
    window.removeEventListener('pointerdown', this.unlock)
    window.removeEventListener('keydown', this.unlock)
    void this.startContext()
  }

  constructor() {
    const files = new Set(Object.values(audioConfig.clips).flatMap((clip) => clip.files))
    for (const file of files) {
      void this.fetchFile(file)
    }
    window.addEventListener('pointerdown', this.unlock)
    window.addEventListener('keydown', this.unlock)
  }

  get isReady(): boolean {
    return this.ready
  }

  play(clip: AudioClipName, options?: PlayOptions): void {
    if (!this.ready) {
      // Not ready yet: hold the request so the first click's chime still
      // sounds when the decode settles. Bounded, and stale entries are
      // dropped at flush time, so a never-unlocked page holds nothing much.
      this.pendingPlays.push({ clip, options, at: performance.now() })
      if (this.pendingPlays.length > PENDING_PLAYS_MAX) {
        this.pendingPlays.shift()
      }
      return
    }
    this.playNow(clip, options)
  }

  /** The play path once ready; every gate (distance, interval, cap, missing buffer) is here. */
  private playNow(clip: AudioClipName, options?: PlayOptions): void {
    // The name type guarantees this lookup hits: unknown clips cannot compile.
    const definition = audioConfig.clips[clip]

    // Positional: a source past hearing distance gets no voice at all — and
    // does not consume this clip's restart interval.
    const position = options?.position
    if (
      position !== undefined &&
      position.distanceTo(this.listenerPosition) >= audioConfig.positional.audibleDistance
    ) {
      return
    }

    const now = performance.now()
    const last = this.lastStartedAt.get(clip)
    if (last !== undefined && now - last < audioConfig.minIntervalMs) return
    if (this.activeSources.size >= audioConfig.maxVoices) return

    // Round-robin over the clip's files, so one sound repeated quickly does
    // not play the same take twice in a row.
    const files = definition.files
    const variant = this.nextVariant.get(clip) ?? 0
    this.nextVariant.set(clip, (variant + 1) % files.length)
    const buffer = this.buffers.get(files[variant])
    const context = this.context
    const bus = this.busNodes.get(definition.bus)
    if (!buffer || !context || !bus) return

    const source = context.createBufferSource()
    source.buffer = buffer
    const spread = (Math.random() * 2 - 1) * audioConfig.detuneSpread
    source.playbackRate.value = Math.pow(2, (spread + (options?.detune ?? 0)) / 1200)
    const voice = context.createGain()
    const volume = Math.min(Math.max(options?.volume ?? 1, 0), 1)
    voice.gain.value = definition.gain * volume
    if (position !== undefined) {
      source.connect(this.createPanner(context, position, voice))
    } else {
      source.connect(voice)
    }
    voice.connect(bus)

    this.lastStartedAt.set(clip, now)
    this.activeSources.add(source)
    source.onended = () => {
      this.activeSources.delete(source)
    }
    source.start()
  }

  setLoop(clip: AudioClipName, gain: number): void {
    if (!this.ready) {
      // Remember the declaration; the graph materializes it on unlock. The
      // latest declaration of a loop wins.
      this.pendingLoops.set(clip, { gain })
      return
    }

    const context = this.context
    if (!context) return
    const entry = this.loops.get(clip) ?? { target: 0, voice: null, stopAt: null }
    this.loops.set(clip, entry)

    // Housekeeping: a voice whose fade-out has run its course is stopped.
    if (entry.voice && entry.stopAt !== null && context.currentTime >= entry.stopAt) {
      this.stopLoopVoice(entry)
    }

    const target = Math.min(Math.max(gain, 0), 1)
    if (target === entry.target) return
    entry.target = target

    if (target > 0) {
      if (!entry.voice) {
        entry.voice = this.startLoopVoice(clip)
        if (!entry.voice) return // missing buffer; the loop stays silent
      }
      entry.stopAt = null
      entry.voice.gainNode.gain.setTargetAtTime(
        target * audioConfig.clips[clip].gain,
        context.currentTime,
        audioConfig.loops.rampSeconds,
      )
    } else if (entry.voice) {
      entry.voice.gainNode.gain.setTargetAtTime(
        0,
        context.currentTime,
        audioConfig.loops.rampSeconds,
      )
      entry.stopAt = context.currentTime + audioConfig.loops.rampSeconds * LOOP_STOP_MULTIPLIER
    }
  }

  setListener(position: Vector3, forward: Vector3): void {
    const context = this.context
    if (!context) return // not unlocked yet; the next frame's call lands it
    this.listenerPosition.copy(position)

    const listener = context.listener
    if (listener.positionX) {
      listener.positionX.value = position.x
      listener.positionY.value = position.y
      listener.positionZ.value = position.z
      listener.forwardX.value = forward.x
      listener.forwardY.value = forward.y
      listener.forwardZ.value = forward.z
      listener.upX.value = 0
      listener.upY.value = 1
      listener.upZ.value = 0
    } else {
      // Legacy Safari: the same values through the pre-AudioParam methods.
      listener.setPosition(position.x, position.y, position.z)
      listener.setOrientation(forward.x, forward.y, forward.z, 0, 1, 0)
    }
  }

  setBusGain(bus: AudioBus, gain: number): void {
    this.desiredBusGains.set(bus, gain)
    const node = this.busNodes.get(bus)
    const context = this.context
    if (node && context) {
      node.gain.setTargetAtTime(gain, context.currentTime, audioConfig.duckRampSeconds)
    }
  }

  stopAll(): void {
    for (const source of this.activeSources) {
      source.onended = null
      source.stop()
    }
    this.activeSources.clear()
    for (const entry of this.loops.values()) {
      if (entry.voice) {
        this.stopLoopVoice(entry)
      }
    }
    this.loops.clear()
    this.pendingLoops.clear()
    this.pendingPlays.length = 0
  }

  /**
   * Tear the sink down: every voice stops, the unlock listeners come off the
   * window, and the AudioContext closes (freeing the graph and its audio
   * thread). A fetch still in flight lands afterward, but its decode and
   * readiness checks read the missing context and stay quiet, so it can no
   * longer sound.
   */
  dispose(): void {
    if (this.isDisposed) return
    this.isDisposed = true
    this.stopAll()
    window.removeEventListener('pointerdown', this.unlock)
    window.removeEventListener('keydown', this.unlock)
    this.ready = false
    this.busNodes.clear()
    const context = this.context
    this.context = null
    this.master = null
    if (context) {
      void context.close()
    }
  }

  /** Start one looping voice of `clip` on its bus; null when there is no buffer. */
  private startLoopVoice(clip: AudioClipName): LoopVoice | null {
    const context = this.context
    const definition = audioConfig.clips[clip]
    const bus = definition && this.busNodes.get(definition.bus)
    const buffer = definition && this.buffers.get(definition.files[0])
    if (!context || !definition || !bus || !buffer) {
      return null
    }

    const source = context.createBufferSource()
    source.buffer = buffer
    source.loop = true
    const gainNode = context.createGain()
    gainNode.gain.value = 0 // fades up from silence toward the target
    source.connect(gainNode)
    gainNode.connect(bus)
    source.start()
    return { source, gainNode }
  }

  /** Stop a loop's voice immediately and detach it from its entry. */
  private stopLoopVoice(entry: LoopEntry): void {
    if (entry.voice) {
      entry.voice.source.onended = null
      entry.voice.source.stop()
      entry.voice = null
    }
    entry.stopAt = null
  }

  /**
   * The panner of one positional voice, routed into `voice`: equal-power
   * stereo panning (cheap, no HRTF coloration) and inverse distance falloff
   * from `audioConfig.positional.referenceDistance`.
   */
  private createPanner(context: AudioContext, position: Vector3, voice: GainNode): PannerNode {
    const panner = context.createPanner()
    panner.panningModel = 'equalpower'
    panner.distanceModel = 'inverse'
    panner.refDistance = audioConfig.positional.referenceDistance
    if (panner.positionX) {
      panner.positionX.value = position.x
      panner.positionY.value = position.y
      panner.positionZ.value = position.z
    } else {
      panner.setPosition(position.x, position.y, position.z)
    }
    panner.connect(voice)
    return panner
  }

  /** Fetch one manifest file; failures warn once and leave the clip silent. */
  private async fetchFile(file: string): Promise<void> {
    try {
      const response = await fetch(audioConfig.baseUrl + file)
      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`)
      }
      this.raw.set(file, await response.arrayBuffer())
      // The unlock gesture may have run ahead of a slow fetch; decode late
      // arrivals here so they still become playable.
      await this.decodeFile(file)
      this.markReadyIfSettled()
    } catch (error) {
      console.warn(`audio: failed to fetch ${file}:`, error)
    }
  }

  /** Decode one fetched file into the context; skips files already decoded. */
  private async decodeFile(file: string): Promise<void> {
    const context = this.context
    const raw = this.raw.get(file)
    if (!context || raw === undefined || this.buffers.has(file)) {
      return
    }
    try {
      this.buffers.set(file, await context.decodeAudioData(raw))
    } catch (error) {
      // Fail soft: the file is marked settled below, so readiness no longer
      // waits on it; its clips and loops read the missing buffer and stay
      // silent while everything else sounds.
      this.decodeFailed.add(file)
      console.warn(`audio: failed to decode ${file}:`, error)
    }
  }

  /** Build the graph, decode everything fetched so far, then open for plays. */
  private async startContext(): Promise<void> {
    const context = new AudioContext()
    this.context = context
    void context.resume()

    this.master = context.createGain()
    this.master.gain.value = audioConfig.masterGain
    const compressor = context.createDynamicsCompressor()
    this.master.connect(compressor)
    compressor.connect(context.destination)

    for (const bus of audioBuses) {
      const node = context.createGain()
      node.gain.value = this.desiredBusGains.get(bus) ?? audioConfig.busGains[bus]
      node.connect(this.master)
      this.busNodes.set(bus, node)
    }

    await Promise.all([...this.raw.keys()].map((file) => this.decodeFile(file)))
    this.markReadyIfSettled()
  }

  /**
   * Open for plays once the context exists and every fetched file has settled
   * into a buffer (or warned). Called from both the unlock path and late
   * fetches, so either order of fetch-versus-gesture reaches the same state.
   * Flipping to ready fires the plays that queued up meanwhile.
   */
  private markReadyIfSettled(): void {
    if (this.ready || this.context === null || this.raw.size === 0) {
      return
    }
    const everyFetchedIsSettled = [...this.raw.keys()].every(
      (file) => this.buffers.has(file) || this.decodeFailed.has(file),
    )
    if (!everyFetchedIsSettled) {
      return
    }
    this.ready = true
    const now = performance.now()
    const pending = this.pendingPlays.splice(0, this.pendingPlays.length)
    for (const play of pending) {
      if (now - play.at <= PENDING_PLAY_TTL_MS) {
        this.playNow(play.clip, play.options)
      }
    }
    // Loop declarations made before the graph existed: the latest of each
    // loop lands on the fresh graph.
    const pendingLoopDeclarations = [...this.pendingLoops.entries()]
    this.pendingLoops.clear()
    for (const [clip, declaration] of pendingLoopDeclarations) {
      this.setLoop(clip, declaration.gain)
    }
  }
}
