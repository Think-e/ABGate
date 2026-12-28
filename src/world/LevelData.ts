import * as THREE from 'three'

import type { LevelTuning } from '../config/level'
import type { BlockSurface } from '../config/textures'

/**
 * The level data model: the JSON-serializable types one level definition is
 * made of, plus the tuple → Vector3 conversion its consumers share. Level
 * generation (the boundary walls, in World) and gameplay judgment (the goal
 * check, in GameSession) live with their consumers.
 */

/** Plain three-component vector tuple so level definitions stay JSON-serializable. */
type Vec3 = readonly [number, number, number]

/** One solid block in a level definition. `size` is the full local size. */
export interface LevelBlockSpec {
  readonly center: Vec3
  readonly size: Vec3
  /** Rotation about the vertical axis in radians (defaults to 0). */
  readonly yaw?: number
  /** Fixed level geometry the player cannot operate (defaults to false, i.e. player-operable). */
  readonly fixed?: boolean
  /** Collision-only block, never rendered (defaults to false). */
  readonly invisible?: boolean
  /** RGB hex color for visible blocks (defaults to 0xffffff). */
  readonly color?: number
  /**
   * Which surface color map the block draws (defaults to `block`, the shared
   * sandstone; `ground` is the floors' quiet stone). Purely visual: physics
   * never reads it.
   */
  readonly surface?: BlockSurface
}

/**
 * One searchlight as a level defines it: fixed position, constant-speed
 * rotation. `color` and `intensity` are read by the beam renderer only.
 */
export interface LevelSearchlightSpec {
  /** Lamp origin. */
  readonly position: Vec3
  /** Cone half-angle in radians. */
  readonly halfAngle: number
  /** Illuminated beam range in meters. */
  readonly range: number
  /** Downward tilt angle from horizontal in radians. */
  readonly pitch: number
  /** Initial horizontal facing yaw in radians (0 looks down -Z). */
  readonly initialYaw: number
  /** Constant horizontal angular speed in radians per second. */
  readonly angularSpeed: number
  /** Light color as RGB hex (defaults to warm white). */
  readonly color?: number
  /** SpotLight intensity (defaults to renderer default). */
  readonly intensity?: number
}

/** Player starting pose in a level. */
export interface LevelSpawnSpec {
  readonly position: Vec3
  /** Initial horizontal facing yaw in radians (defaults to 0, looking down -Z). */
  readonly yaw?: number
}

/** Target goal volume; entering it clears the level. */
export interface LevelGoalSpec {
  readonly center: Vec3
  readonly size: Vec3
}

/** Optional reference grid drawn on the ground plane. */
interface LevelGridSpec {
  readonly size: number
  readonly divisions: number
  readonly y?: number
}

/**
 * Linear distance fog: clear up to `near` meters from the camera, the fog
 * color from `far` on. Every field is optional — the distances default to
 * `worldConfig`, the color to the level's `skyColor` — so every level is
 * fogged, and a level states a field only to widen or narrow the range.
 */
interface LevelFogSpec {
  readonly near?: number
  readonly far?: number
  /** RGB hex color (defaults to the environment's `skyColor`). */
  readonly color?: number
}

/** Sky, fog, base lighting, and optional ground grid for a level. */
interface LevelEnvironmentSpec {
  readonly skyColor: number
  readonly ambientColor: number
  readonly ambientIntensity: number
  readonly directionalColor: number
  readonly directionalIntensity: number
  readonly directionalPosition: Vec3
  /** Fog distances and color; each field left out takes its default. */
  readonly fog?: LevelFogSpec
  readonly grid?: LevelGridSpec
}

/**
 * Playable interior bounds for auto-generating non-overlapping invisible air
 * walls around the level perimeter and overhead.
 */
export interface LevelBoundsSpec {
  readonly minX: number
  readonly maxX: number
  readonly minZ: number
  readonly maxZ: number
  readonly minY: number
  readonly maxY: number
  /** Wall slab thickness in meters (defaults to 1). */
  readonly thickness?: number
  /** Include an invisible floor slab slightly below `minY` (defaults to false). */
  readonly includeFloor?: boolean
}

/** Complete JSON-serializable definition of one level. */
export interface LevelData {
  readonly id: string
  readonly name: string
  readonly description?: string
  readonly spawn: LevelSpawnSpec
  readonly goal?: LevelGoalSpec
  /** World Y below which falling is immediately lethal. */
  readonly fallDeathY: number
  readonly environment: LevelEnvironmentSpec
  readonly bounds?: LevelBoundsSpec
  readonly blocks: readonly LevelBlockSpec[]
  readonly searchlights: readonly LevelSearchlightSpec[]
  /**
   * Per-level gameplay numbers (vitals pools, damage rules, mana costs,
   * searchlight damage), merged onto the config defaults when the level
   * loads. Omitted, every number is the config default.
   */
  readonly tuning?: LevelTuning
}

/** Convert a plain Vec3 tuple into a fresh THREE.Vector3. */
export function toVector3(tuple: Vec3): THREE.Vector3 {
  return new THREE.Vector3(tuple[0], tuple[1], tuple[2])
}
