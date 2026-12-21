import * as THREE from 'three'

import type { LevelTuning } from '../config/level'

/** Plain three-component vector tuple so level definitions stay JSON-serializable. */
export type Vec3 = readonly [number, number, number]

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
export interface LevelGridSpec {
  readonly size: number
  readonly divisions: number
  readonly y?: number
}

/** Sky, base lighting, and optional ground grid for a level. */
export interface LevelEnvironmentSpec {
  readonly skyColor: number
  readonly ambientColor: number
  readonly ambientIntensity: number
  readonly directionalColor: number
  readonly directionalIntensity: number
  readonly directionalPosition: Vec3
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

/**
 * Generate non-overlapping invisible air walls enclosing the given interior box
 * (four side walls plus a ceiling, and an optional floor placed 0.1 m below
 * `minY` so it never forms a spurious face-flush support with level geometry).
 */
export function buildBoundaryWalls(bounds: LevelBoundsSpec): LevelBlockSpec[] {
  const thickness = bounds.thickness ?? 1
  const width = bounds.maxX - bounds.minX
  const depth = bounds.maxZ - bounds.minZ
  const height = bounds.maxY - bounds.minY
  const midX = (bounds.minX + bounds.maxX) / 2
  const midY = (bounds.minY + bounds.maxY) / 2
  const midZ = (bounds.minZ + bounds.maxZ) / 2

  const walls: LevelBlockSpec[] = [
    // North (-Z) and south (+Z) walls cover the corners too.
    {
      center: [midX, midY, bounds.minZ - thickness / 2],
      size: [width + thickness * 2, height, thickness],
      fixed: true,
      invisible: true,
    },
    {
      center: [midX, midY, bounds.maxZ + thickness / 2],
      size: [width + thickness * 2, height, thickness],
      fixed: true,
      invisible: true,
    },
    // East (+X) and west (-X) walls fit cleanly between north and south.
    {
      center: [bounds.maxX + thickness / 2, midY, midZ],
      size: [thickness, height, depth],
      fixed: true,
      invisible: true,
    },
    {
      center: [bounds.minX - thickness / 2, midY, midZ],
      size: [thickness, height, depth],
      fixed: true,
      invisible: true,
    },
    // Ceiling sits flush above the four side walls.
    {
      center: [midX, bounds.maxY + thickness / 2, midZ],
      size: [width + thickness * 2, thickness, depth + thickness * 2],
      fixed: true,
      invisible: true,
    },
  ]

  if (bounds.includeFloor) {
    walls.push({
      center: [midX, bounds.minY - 0.1 - thickness / 2, midZ],
      size: [width + thickness * 2, thickness, depth + thickness * 2],
      fixed: true,
      invisible: true,
    })
  }

  return walls
}

/**
 * Check whether a vertical cylinder centered at `position` overlaps the
 * axis-aligned goal zone.
 */
export function isInsideGoal(
  position: THREE.Vector3,
  radius: number,
  halfHeight: number,
  goal: LevelGoalSpec,
): boolean {
  const hx = goal.size[0] / 2
  const hy = goal.size[1] / 2
  const hz = goal.size[2] / 2
  const minY = goal.center[1] - hy
  const maxY = goal.center[1] + hy
  if (position.y + halfHeight < minY || position.y - halfHeight > maxY) {
    return false
  }
  const dx = Math.max(0, Math.abs(position.x - goal.center[0]) - hx)
  const dz = Math.max(0, Math.abs(position.z - goal.center[2]) - hz)
  return dx * dx + dz * dz <= radius * radius
}
