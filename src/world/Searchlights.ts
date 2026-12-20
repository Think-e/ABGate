import * as THREE from 'three'

import type { SearchlightsConfig } from '../config/searchlights'
import { searchlightsConfig } from '../config/searchlights'
import type { DamageSource } from '../core/EventSystem'
import type { PhysicsWorld } from '../systems/Physics'
import type { SearchlightSpec } from './LevelData'

// Raycasts stop this short of the sample point, so a block face flush with the
// point (a plank resting on the head) counts as blocking instead of borderline.
const OCCLUSION_SKIN = searchlightsConfig.occlusionSkin
// A sample this close to the lamp origin has no meaningful beam direction.
const MIN_SAMPLE_DISTANCE = 1e-6

// Scratch state, so ticking allocates nothing.
const samplePoint = new THREE.Vector3()
const offset = new THREE.Vector3()
const direction = new THREE.Vector3()

/** Narrow damage interface `PlayerVitals` satisfies structurally. */
export interface DamageSink {
  damage(amount: number, source: DamageSource): void
}

/** Tunable searchlight numbers: the slice of `SearchlightsConfig` the
 * simulation reads (the beam renderer reads the rest of the category
 * directly). */
export type SearchlightsOptions = Pick<SearchlightsConfig, 'damagePerSecond' | 'shape'>

const DEFAULT_OPTIONS: SearchlightsOptions = {
  damagePerSecond: searchlightsConfig.damagePerSecond,
  shape: searchlightsConfig.shape,
}

/** One live searchlight: its immutable spec plus the mutable facing. */
export interface SearchlightState {
  readonly spec: SearchlightSpec
  /** Parsed lamp origin, so the hot path does not rebuild a vector per sample. */
  readonly position: THREE.Vector3
  /** cos(halfAngle), precomputed for the cone dot-product test. */
  readonly cosHalfAngle: number
  /** Current horizontal facing yaw in radians; 0 looks down -Z. */
  yaw: number
  /** Yaw before the latest tick, saved for render-side interpolation. */
  previousYaw: number
}

/**
 * Fixed-position rotating searchlights, simulated at the fixed step with no
 * rendering or DOM dependencies.
 *
 * Each tick sweeps every lamp's yaw by its constant angular speed, then tests
 * whether the character stands inside any beam: three sample points on the
 * character's cylinder axis (feet, center, head) must each pass the range
 * check, the cone half-angle dot product, and a `PhysicsWorld.raycast`
 * occlusion probe that skips invisible air walls — the same occlusion the real
 * shadow map renders. The cost is O(lamps) with a DDA ray each, independent of
 * the block count. Lighting the body applies `damagePerSecond` per second
 * through the injected damage sink; without a sink the system only reports
 * `isPlayerLit`, so tests can walk the geometry without a vitals instance.
 */
export class Searchlights {
  private readonly physics: PhysicsWorld
  private readonly sink: DamageSink | undefined
  // Replaced wholesale by `applyTuning` when a level with its own numbers loads.
  private options: SearchlightsOptions
  private readonly states: SearchlightState[] = []
  private playerLit = false

  constructor(
    physics: PhysicsWorld,
    sink?: DamageSink,
    options: Partial<SearchlightsOptions> = {},
  ) {
    this.physics = physics
    this.sink = sink
    this.options = { ...DEFAULT_OPTIONS, ...options }
  }

  /**
   * Replace the level-tunable numbers with a resolved set (see
   * `resolveLevelTuning` in src/config/level.ts). `damagePerSecond` is the
   * only searchlight number a level tunes; the sample shape stays the shared
   * character config.
   */
  applyTuning(options: { damagePerSecond: number }): void {
    this.options = { ...this.options, damagePerSecond: options.damagePerSecond }
  }

  /** The live searchlights, in load order; read by the renderer. */
  get lights(): readonly SearchlightState[] {
    return this.states
  }

  /** Whether the latest tick found the character inside an unblocked beam. */
  get isPlayerLit(): boolean {
    return this.playerLit
  }

  /** Replace the live set with `specs`, resetting every facing to its initial yaw. */
  load(specs: readonly SearchlightSpec[]): void {
    this.clear()
    for (const spec of specs) {
      this.states.push({
        spec,
        position: new THREE.Vector3(...spec.position),
        cosHalfAngle: Math.cos(spec.halfAngle),
        yaw: spec.initialYaw,
        previousYaw: spec.initialYaw,
      })
    }
  }

  /** Remove every searchlight and forget the lit state. */
  clear(): void {
    this.states.length = 0
    this.playerLit = false
  }

  /**
   * Advance one fixed step: sweep every yaw, then test the character against
   * the beams with the latest block poses and drain health while lit.
   * @param deltaTime Step length in seconds.
   * @param playerPosition Character cylinder center from the latest sim step.
   */
  tick(deltaTime: number, playerPosition: THREE.Vector3): void {
    for (const light of this.states) {
      light.previousYaw = light.yaw
      light.yaw += light.spec.angularSpeed * deltaTime
    }

    this.playerLit = this.isBodyLit(playerPosition)
    if (this.playerLit && this.sink) {
      this.sink.damage(this.options.damagePerSecond * deltaTime, 'searchlight')
    }
  }

  /**
   * Whether any of the three body samples (feet, center, head on the cylinder
   * axis) sits inside an unblocked beam. One lit sample means lit body.
   */
  isBodyLit(playerPosition: THREE.Vector3): boolean {
    const { shape } = this.options
    for (const offsetY of [-shape.halfHeight, 0, shape.halfHeight]) {
      samplePoint.set(playerPosition.x, playerPosition.y + offsetY, playerPosition.z)
      for (const light of this.states) {
        if (this.isSampleLit(light, samplePoint)) {
          return true
        }
      }
    }
    return false
  }

  /**
   * Whether one point is inside a searchlight's illuminated cone: within
   * `range` of the lamp, inside the half-angle around the facing, and with no
   * block between the lamp and the point.
   */
  isSampleLit(light: SearchlightState, point: THREE.Vector3): boolean {
    offset.copy(point).sub(light.position)
    const distance = offset.length()
    if (distance > light.spec.range || distance < MIN_SAMPLE_DISTANCE) {
      return false
    }
    offset.divideScalar(distance)
    // The beam axis tilts down by `pitch` from the horizontal facing.
    const cosPitch = Math.cos(light.spec.pitch)
    direction.set(
      -Math.sin(light.yaw) * cosPitch,
      -Math.sin(light.spec.pitch),
      -Math.cos(light.yaw) * cosPitch,
    )
    if (offset.dot(direction) < light.cosHalfAngle) {
      return false
    }
    // The point itself is not a blocker; shrink the probe past it.
    return this.physics.raycast(light.position, offset, distance - OCCLUSION_SKIN, true) === null
  }
}
