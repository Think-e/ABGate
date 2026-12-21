import type * as THREE from 'three'

/**
 * Per-frame read-only snapshot of the character's state passed to
 * `CharacterBody.update` after the player root's render transform is written.
 *
 * The containing object and its `velocity` vector are reused across frames so
 * rendering does not allocate; implementations must read from them during
 * `update` rather than retaining references.
 */
export interface CharacterFrameState {
  /** Authoritative simulation velocity, in world units per second. */
  readonly velocity: THREE.Vector3
  /** Blended render facing yaw, in radians, wrapped to [-π, π). */
  readonly facingYaw: number
  /** Whether the latest simulation step found ground under the character. */
  readonly grounded: boolean
  /**
   * Fall distance in meters of the latest landing, from the fall's highest
   * feet height to the feet height at touchdown; 0 before the first one.
   * Bodies read it on the frame `grounded` turns true.
   */
  readonly landingFallDistance: number
  /** Whether fixed-step simulation is currently paused (menu or cleared). */
  readonly paused: boolean
  /** Whether a block is currently held by the manipulation system. */
  readonly heldBlock: boolean
  /**
   * Center of the held block in world space, for aiming the reach pose; only
   * meaningful while `heldBlock` is true (kept from the last held frame then).
   */
  readonly heldBlockCenter: THREE.Vector3
}

/**
 * The producer-side twin of `CharacterFrameState`: the same fields, writable,
 * so the simulating side can overwrite its one reused snapshot in place.
 * Bodies receive the plain read-only interface.
 */
export type MutableCharacterFrameState = {
  -readonly [K in keyof CharacterFrameState]: CharacterFrameState[K]
}

/**
 * Narrow interface for the player's visible body. Mounted under the player's
 * transform root so implementations own only their visual hierarchy,
 * animation, and GPU resources — never simulation state or world placement.
 */
export interface CharacterBody {
  /** Visual hierarchy mounted under the player's root object. */
  readonly object: THREE.Object3D
  /** Called once per render frame, after the root's position and facing are written. */
  update(deltaTime: number, state: CharacterFrameState): void
  /** Return to the starting pose; called when the player spawns or respawns. */
  reset(): void
  /** Release GPU resources; `object` has already been detached from the scene. */
  dispose(): void
}
