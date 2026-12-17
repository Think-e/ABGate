/**
 * The three output buses of the audio system. Declared in config (the bottom
 * layer) so the core output layer and the director can both reference it.
 * - `sfx`: world and gameplay sounds.
 * - `ui`: flow and menu sounds; menu ducking never touches this bus.
 * - `ambience`: level-wide loops (reserved for batch D).
 */
export type AudioBus = 'sfx' | 'ui' | 'ambience'

/** One playable entry of the manifest: a named sound and how it plays. */
export interface AudioClip {
  /**
   * Files under `baseUrl`, played round-robin so repeated triggers do not
   * sound identical. Every file must exist under `public/audio/` (the asset
   * probe in tests/assets checks the manifest against the disk).
   */
  readonly files: readonly string[]
  /** Loudness multiplier relative to the clip's bus. */
  readonly gain: number
  /** Which bus the clip plays through; menu ducking spares `ui`. */
  readonly bus: AudioBus
  /**
   * Play only [start, start + duration] seconds of each file. Reserved for
   * loopable machine sounds (batch B); unset plays the whole file.
   */
  readonly trim?: readonly [number, number]
  /** Seamless loop range in seconds; the whole file when omitted. */
  readonly loop?: readonly [number, number]
}

/** Audio output configuration: routing, voice limits, and the manifest. */
export interface AudioConfig {
  /** Directory under `public/` the sound files live in, with trailing slash. */
  readonly baseUrl: string
  /** Master output gain applied after the three buses. */
  readonly masterGain: number
  /** Per-bus gain at full loudness; menu ducking scales every bus but `ui`. */
  readonly busGains: Readonly<Record<AudioBus, number>>
  /** Multiplier applied to non-ui buses while the flow is not `playing`. */
  readonly duckFactor: number
  /** Simultaneous one-shot voice cap; plays beyond it are dropped. */
  readonly maxVoices: number
  /** Minimum interval between two starts of the same clip, in milliseconds. */
  readonly minIntervalMs: number
  /** Random pitch spread per play, in cents, so repeats do not sound identical. */
  readonly detuneSpread: number
  /** Landing loudness and pitch mapped from the reported fall distance. */
  readonly landing: {
    readonly baseVolume: number
    readonly volumePerMeter: number
    readonly maxVolume: number
    /** Pitch shift in cents per meter of fall (negative: bigger falls sound deeper). */
    readonly detunePerMeter: number
    readonly detuneCap: number
  }
  /** Wall-impact loudness mapped from speed beyond the hit threshold. */
  readonly wallHit: {
    readonly baseVolume: number
    readonly volumePerSpeed: number
    readonly maxVolume: number
  }
  /** Block-landing loudness mapped from the landing speed (batch C). */
  readonly blockLand: {
    readonly baseVolume: number
    readonly volumePerSpeed: number
    readonly maxVolume: number
  }
  /** Positional voices: how distance shapes loudness and where hearing ends. */
  readonly positional: {
    /** Distance where the inverse falloff starts, in meters; closer is full loudness. */
    readonly referenceDistance: number
    /** Sources at or beyond this distance are dropped before starting, in meters. */
    readonly audibleDistance: number
  }
  /** Footstep cadence. */
  readonly footsteps: {
    /** Grounded horizontal meters covered per footstep. */
    readonly stepDistance: number
  }
  /** One-shot pitch follows the block's volume: bigger blocks sound deeper. */
  readonly pitchByVolume: {
    /** Cents per volume doubling (negative: bigger is lower). */
    readonly centsPerDoubling: number
    readonly capCents: number
  }
  /** Loop voices (rotation, carry) and the activity model driving them. */
  readonly loops: {
    /** The sink's fade time constant toward a loop's target loudness, in seconds. */
    readonly rampSeconds: number
    /** Seconds without a step event before a loop's activity reaches zero. */
    readonly activityDecaySeconds: number
    /** Minimum interval between two blocked clicks, in milliseconds. */
    readonly blockedCooldownMs: number
  }
  /** The named sounds of the game, keyed by the names the director plays. */
  readonly clips: Readonly<Record<string, AudioClip>>
}

export const audioConfig: AudioConfig = {
  baseUrl: 'audio/',
  masterGain: 0.9,
  busGains: { sfx: 1, ui: 0.9, ambience: 0.7 },
  duckFactor: 0.35,
  maxVoices: 24,
  minIntervalMs: 30,
  // 6% of pitch, expressed in cents (2^(100/1200) ≈ 1.06).
  detuneSpread: 100,
  landing: {
    baseVolume: 0.35,
    volumePerMeter: 0.15,
    maxVolume: 1,
    detunePerMeter: -60,
    detuneCap: -480,
  },
  wallHit: {
    baseVolume: 0.3,
    volumePerSpeed: 0.12,
    maxVolume: 1,
  },
  blockLand: {
    baseVolume: 0.45,
    volumePerSpeed: 0.05,
    maxVolume: 1,
  },
  // Inverse distance falloff from 2 m; 40 m out a source gets no voice at all
  // (matching the camera's far plane of 1000 m, so the cutoff is hearing, not
  // visibility).
  positional: {
    referenceDistance: 2,
    audibleDistance: 40,
  },
  // A full walk cycle at 5 m/s is ~2.8 m; one step is roughly half of it.
  footsteps: {
    stepDistance: 1.4,
  },
  // 1.2 semitones (120 cents) down per volume doubling, capped at ±600 cents.
  pitchByVolume: {
    centsPerDoubling: -120,
    capCents: 600,
  },
  loops: {
    rampSeconds: 0.15,
    activityDecaySeconds: 0.12,
    blockedCooldownMs: 300,
  },
  clips: {
    land: {
      files: [
        'impactSoft_heavy_000.ogg',
        'impactSoft_heavy_001.ogg',
        'impactSoft_heavy_002.ogg',
        'impactSoft_heavy_003.ogg',
        'impactSoft_heavy_004.ogg',
      ],
      gain: 0.9,
      bus: 'sfx',
    },
    hurt: {
      files: [
        'impactPunch_medium_000.ogg',
        'impactPunch_medium_001.ogg',
        'impactPunch_medium_002.ogg',
        'impactPunch_medium_003.ogg',
        'impactPunch_medium_004.ogg',
      ],
      gain: 0.8,
      bus: 'sfx',
    },
    wallHit: {
      files: [
        'impactPlate_medium_000.ogg',
        'impactPlate_medium_001.ogg',
        'impactPlate_medium_002.ogg',
        'impactPlate_medium_003.ogg',
        'impactPlate_medium_004.ogg',
      ],
      gain: 0.7,
      bus: 'sfx',
    },
    deathHit: {
      files: [
        'impactPunch_heavy_000.ogg',
        'impactPunch_heavy_001.ogg',
        'impactPunch_heavy_002.ogg',
        'impactPunch_heavy_003.ogg',
        'impactPunch_heavy_004.ogg',
      ],
      gain: 1,
      bus: 'sfx',
    },
    deathLow: {
      files: ['lowFrequency_explosion_000.ogg', 'lowFrequency_explosion_001.ogg'],
      gain: 0.9,
      bus: 'sfx',
    },
    runStart: {
      files: ['threeTone1.ogg'],
      gain: 0.5,
      bus: 'ui',
    },
    // Placeholder pick by filename: the jingles' numbers do not say which one
    // is a win fanfare; swap the file after listening (plan, 槽位候选).
    cleared: {
      files: ['jingles_PIZZI00.ogg'],
      gain: 0.7,
      bus: 'ui',
    },
    // Batch B: block-manipulation feedback, picked by filename, pending a listen.
    selected: {
      files: ['powerUp1.ogg'],
      gain: 0.55,
      bus: 'sfx',
    },
    stretchUp: {
      files: ['phaserUp3.ogg'],
      gain: 0.5,
      bus: 'sfx',
    },
    stretchDown: {
      files: ['phaserDown3.ogg'],
      gain: 0.5,
      bus: 'sfx',
    },
    blocked: {
      files: ['metalClick.ogg'],
      gain: 0.6,
      bus: 'sfx',
    },
    rotateLoop: {
      files: ['computerNoise_002.ogg'],
      gain: 0.3,
      bus: 'sfx',
    },
    carryLoop: {
      files: ['engineCircular_001.ogg'],
      gain: 0.3,
      bus: 'sfx',
    },
    // Batch C: the world's own noises, picked by filename, pending a listen.
    footstep: {
      files: [
        'footstep_concrete_000.ogg',
        'footstep_concrete_001.ogg',
        'footstep_concrete_002.ogg',
        'footstep_concrete_003.ogg',
        'footstep_concrete_004.ogg',
      ],
      gain: 0.5,
      bus: 'sfx',
    },
    jump: {
      files: ['cloth1.ogg', 'cloth2.ogg', 'cloth3.ogg', 'cloth4.ogg'],
      gain: 0.4,
      bus: 'sfx',
    },
    blockLand: {
      files: [
        'impactMining_000.ogg',
        'impactMining_001.ogg',
        'impactMining_002.ogg',
        'impactMining_003.ogg',
        'impactMining_004.ogg',
      ],
      gain: 0.8,
      bus: 'sfx',
    },
    litAlarm: {
      files: ['zapThreeToneUp.ogg'],
      gain: 0.55,
      bus: 'sfx',
    },
    litLoop: {
      files: ['forceField_003.ogg'],
      gain: 0.3,
      bus: 'sfx',
    },
  },
}
