import type { Vector3 } from 'three'

import type { AudioBus, AudioClipName } from '../config/audio'

// Re-exported for consumers of this interface: the types are defined in
// config (the bottom layer).
export type { AudioBus, AudioClipName }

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
   * Play one shot of `clip` — a manifest key (`AudioClipName`), so an unknown
   * name cannot compile. Silently dropped before the sink is ready or beyond
   * its voice cap.
   */
  play(clip: AudioClipName, options?: PlayOptions): void
  /**
   * Declare the loop voice `clip`'s target loudness in [0, 1] (0 = silent);
   * the sink fades toward it and starts or stops the underlying source on its
   * own. One loop voice per clip name: declaring the same clip again only
   * retargets it. Declarations may arrive every frame — repeating the same
   * value is free.
   */
  setLoop(clip: AudioClipName, gain: number): void
  /**
   * Place the hearer in the world: `position` in world units, `forward` the
   * unit view direction. Directional panning and distance attenuation of
   * positional voices are measured against this. Written per rendered frame
   * by the director; a sink that is not ready yet ignores it.
   */
  setListener(position: Vector3, forward: Vector3): void
  /** Set one bus's output gain; the director ducks menus through this. */
  setBusGain(bus: AudioBus, gain: number): void
  /** Stop every sounding voice (one-shots and loops) at once. */
  stopAll(): void
  /**
   * Tear the sink down: stop every voice and release what it holds outside
   * the game — for the Web Audio sink, its unlock listeners and the
   * AudioContext. A disposed sink stays silent and never becomes ready again.
   * Idempotent.
   */
  dispose(): void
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
  dispose() {},
  get isReady(): boolean {
    return false
  },
}
