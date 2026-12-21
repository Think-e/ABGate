import { playerConfig } from './player'

/**
 * The states the character animator switches among. All eight clips are
 * required: a missing clip falls back to the capsule for the whole set.
 */
export type CharacterStateName =
  'idle' | 'forward' | 'backward' | 'left' | 'right' | 'jump' | 'air' | 'landing'

/** The states every character asset must provide; there is no reduced set. */
export const REQUIRED_STATE_NAMES: CharacterStateName[] = [
  'idle',
  'forward',
  'backward',
  'left',
  'right',
  'jump',
  'air',
  'landing',
]

/** Visible character model and its Mixamo animation clips. */
interface CharacterConfig {
  /** Directory under `public/` the merged character GLB lives in, with trailing slash. */
  readonly baseUrl: string
  /**
   * The merged GLB: one skinned model plus one clip named after each state.
   * Built from the eight FBX downloads in `assets/models/character/` by
   * `tools/export_character_glb.py` (Blender headless).
   */
  readonly glbFile: string
  /** Height the loaded model is scaled to, matching the collision cylinder. */
  readonly targetHeight: number
  /**
   * Local Y the model's feet sit at inside the player root: the root's origin
   * is the collision cylinder's center, so the feet go on its bottom.
   */
  readonly feetLocalY: number
  /** Extra lift applied after the feet are aligned to the cylinder's bottom, in meters. */
  readonly groundOffset: number
  /**
   * Yaw offset applied to the model so its front matches the character's
   * front: the game's yaw 0 faces -Z, Mixamo models face +Z.
   */
  readonly facingYawOffset: number
  /** Horizontal speed below which the character counts as standing still, in m/s. */
  readonly idleSpeedThreshold: number
  /**
   * Ground speed each locomotion clip was authored for, in m/s: the clip plays
   * at actualSpeed / referenceSpeed so the feet track the ground. Only the
   * four locomotion states carry one; idle, jump, air, and landing always play
   * at 1× (see `clipPlaybackRate`), so they get no entry at all. Values are
   * measured from the clips' foot swing (see the literal below); switch the
   * Mixamo clip when the rate needed to match 5 m/s looks absurd.
   */
  readonly referenceSpeeds: Readonly<Partial<Record<CharacterStateName, number>>>
  /**
   * Falls shorter than this (in meters) do not trigger the landing crouch —
   * filters tiny settle drops on spawn without hiding a step-down or jump.
   */
  readonly landingMinFallDistance: number
  /** A landing holds the `landing` clip for base + perMeter × fall distance, capped. */
  readonly landingHoldBaseSeconds: number
  readonly landingHoldPerMeter: number
  readonly landingHoldMaxSeconds: number
  /**
   * Minimum seconds `jump` stays active before airborne falls through to
   * `air`. Set just past a flat-ground jump's 0.66 s airtime so normal jumps
   * never flash the high-altitude falling pose, while jumps off high ledges
   * transition smoothly into `air`.
   */
  readonly jumpHoldMinSeconds: number
  /**
   * Offset in seconds a clip starts from when entered. Used to skip the
   * mid-air approach baked into the start of Mixamo's `land.fbx` so touchdown
   * begins with feet on the ground.
   */
  readonly clipStartSeconds: Readonly<Partial<Record<CharacterStateName, number>>>
  /** Crossfade duration into a state, in seconds; falls back to the default. */
  readonly crossFadeSeconds: number
  readonly crossFadeByState: Readonly<Partial<Record<CharacterStateName, number>>>
  /** Right-arm reach layered over every state while a block is held. */
  readonly armReach: {
    /**
     * The upper-arm bone, rotated about its shoulder pivot so the whole arm
     * (forearm and hand riding along as children) swings toward the block.
     */
    readonly armBoneName: string
    /**
     * The elbow bone: its world offset from the arm bone is the pose's current
     * pointing direction that the aim rotation starts from.
     */
    readonly forearmBoneName: string
    /**
     * The wrist bone: its world offset from the forearm bone is the forearm's
     * current direction, which the straightening below aligns with the arm.
     */
    readonly handBoneName: string
    /** Seconds for the reach weight to rise to full while a block is held. */
    readonly riseSeconds: number
    /** Seconds for the weight to fall back to zero after release. */
    readonly fallSeconds: number
    /**
     * Asymmetric anatomy limits of the reach azimuth, measured from the
     * facing in the horizontal plane: the right hand may sweep the whole
     * front out to the pure right side, but only `leftAzimuthLimitDegrees`
     * to the left of forward (a right arm crossing further over the chest
     * reads wrong).
     */
    readonly leftAzimuthLimitDegrees: number
    readonly rightAzimuthLimitDegrees: number
    /**
     * Fraction of the elbow bend removed while the reach is active: 1 keeps
     * the forearm perfectly in line with the upper arm, a bit under 1 leaves
     * a sliver of natural bend. Without this the running and jumping clips
     * keep their elbow bends, so the upper arm points at the block while the
     * forearm and hand point somewhere else.
     */
    readonly elbowStraighten: number
  }
}

export const characterConfig: CharacterConfig = {
  baseUrl: 'models/character/',
  glbFile: 'character.glb',
  // The visible model matches the collision cylinder's total height, and its
  // feet rest on the cylinder's bottom (halfHeight below the root's center).
  targetHeight: playerConfig.characterShape.halfHeight * 2,
  feetLocalY: -playerConfig.characterShape.halfHeight,
  groundOffset: 0,
  facingYawOffset: Math.PI,
  // Below ~a quarter step per fixed second the run cycle reads as standing.
  idleSpeedThreshold: 0.3,
  // Measured from the scaled Y Bot clips' foot swing per cycle (run-forward
  // ~3.4 m/s static swing plus flight phase; walk-backward ~1.44 m/s;
  // strafe-left/right ~2.17 m/s). Recalibrate in the browser if needed.
  referenceSpeeds: {
    forward: 3.8,
    backward: 1.5,
    left: 2.2,
    right: 2.2,
  },
  // Ignore tiny (< 20 cm) settle drops while still catching step-downs (40 cm)
  // and jumps (~1.1 m). A plain jump holds ≈0.38 s; the fall-damage line 3.5 m
  // holds ≈0.67 s; the 0.80 s cap matches the grounded tail of land.fbx after
  // its 0.27 s touchdown offset.
  landingMinFallDistance: 0.2,
  landingHoldBaseSeconds: 0.25,
  landingHoldPerMeter: 0.12,
  landingHoldMaxSeconds: 0.8,
  // Flat-ground jumps stay airborne ~0.66 s; 0.70 s holds the clamped end pose
  // of jump.fbx (≈0.43 s playable after the 0.44 s crouch skip) until touchdown,
  // so `air` only appears on genuine drops off platforms or ledges.
  jumpHoldMinSeconds: 0.7,
  // Mixamo's land.fbx spends 0.00–0.26 s descending in mid-air; feet plant
  // at 0.27 s, knee-bend bottoms out at 0.47 s, recovery finishes at 0.87 s.
  // jump.fbx crouches 0.00–0.44 s before the explosive extension; entering
  // `jump` at the crouch bottom makes the takeoff snap instead of squatting
  // mid-flight. Both were measured on the FBX downloads; the merged GLB's
  // clips start one frame later, which leaves each offset one frame early
  // (accepted as is).
  clipStartSeconds: { jump: 0.44, landing: 0.27 },
  // Locomotion fades blend smoothly; jump, air, and landing snap so the
  // takeoff and the touchdown read immediately.
  crossFadeSeconds: 0.2,
  crossFadeByState: { air: 0.08, jump: 0.08, landing: 0.1 },
  // Right arm reaches toward the held block on top of any state's pose:
  // the weight rises while holding and settles back after release. The right
  // side sweeps to the pure side, the left stops 45° short of the chest;
  // the forearm straightens with the aim so walk/jump elbow bends do not
  // leave the hand pointing elsewhere. three's loaders sanitize
  // `mixamorig:RightArm` to `mixamorigRightArm` when they name nodes and
  // tracks, hence the bare names.
  armReach: {
    armBoneName: 'mixamorigRightArm',
    forearmBoneName: 'mixamorigRightForeArm',
    handBoneName: 'mixamorigRightHand',
    riseSeconds: 0.2,
    fallSeconds: 0.3,
    leftAzimuthLimitDegrees: 45,
    rightAzimuthLimitDegrees: 90,
    elbowStraighten: 0.9,
  },
}
