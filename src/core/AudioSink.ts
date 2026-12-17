import type { Vector3 } from 'three'
import type { AudioBus } from '../config/audio'

// Re-exported for consumers of this interface, like `CharacterShape` is from
// systems/Physics: the type is defined in config (the bottom layer).
export type { AudioBus }

/** Optional modifiers of one play call. All fields are optional. */
export interface PlayOptions {
  /** Multiplier on the clip's own gain, clamped into [0, 1]. */
  readonly volume?: number
  /** Pitch shift in cents, on top of the sink's random spread. */
  readonly detune?: number
  /**
   * World-space source position. When given, the voice is positional: panned
   * by direction from the listener and attenuated by inverse distance; a
   * source at or beyond `audioConfig.positional.audibleDistance` is dropped
   * outright. Without it the voice is 2D — the character's own sounds.
   */
  readonly position?: Vector3
}

/**
 * The audio output layer's narrow interface: the game's director talks to
 * this, never to the Web Audio API directly. Everything the director needs —
 * one-shots, bus loudness, teardown — is here; the implementation decides
 * what actually sounds. The default is a sink that swallows everything, so
 * tests (happy-dom has no AudioContext) and builds without audio stay silent.
 */
export interface AudioSink {
  /**
   * Play one shot of `clip` (a key of `audioConfig.clips`). Silently dropped
   * before the sink is ready or beyond its voice cap.
   */
  play(clip: string, options?: PlayOptions): void
  /**
   * Declare a loop voice's target loudness in [0, 1] (0 = silent); the sink
   * fades toward it and starts or stops the underlying source on its own.
   * Declarations may arrive every frame — repeating the same value is free.
   * `position` is reserved for positional loops (a later batch).
   */
  setLoop(key: string, clip: string, gain: number, position?: Vector3): void
  /**
   * Place the hearer in the world: `position` in world units, `forward` the
   * unit view direction. Directional panning and distance attenuation of
   * positional voices are measured against this. Written per rendered frame
   * by the director; a sink that is not ready yet ignores it.
   */
  setListener(position: Vector3, forward: Vector3): void
  /** Set one bus's output gain; the director ducks menus through this. */
  setBusGain(bus: AudioBus, gain: number): void
  /** Stop every sounding voice (one-shots and loops); used on teardown. */
  stopAll(): void
  /** Whether the sink can sound right now (the Web Audio one unlocks on the first gesture). */
  readonly isReady: boolean
}

/** The no-op sink: the default of `createGame`, and what tests start from. */
export const silentAudioSink: AudioSink = {
  play() {},
  setLoop() {},
  setListener() {},
  setBusGain() {},
  stopAll() {},
  get isReady(): boolean {
    return false
  },
}
