import * as THREE from 'three'

/** One full turn, in radians. */
export const TWO_PI = Math.PI * 2

/**
 * Wrap `angle` into [-π, π). Applied to an angle it keeps it inside that
 * half-open range; applied to a difference of two angles it gives the shortest
 * signed arc between them, so a chase or a blend never takes the long way
 * around.
 */
export function wrapAngle(angle: number): number {
  return THREE.MathUtils.euclideanModulo(angle + Math.PI, TWO_PI) - Math.PI
}

// The yaw convention, shared by the player's facing, block poses, searchlight
// beams, and camera orbits, and matching `Object3D.rotation.y`: yaw 0 faces
// -Z, and positive yaw turns counterclockwise seen from above. A frame yawed
// by `yaw` has its +X axis along world (cos yaw, -sin yaw) and its +Z axis
// along (sin yaw, cos yaw). The facing itself is the frame's -Z, and "right"
// is its +X. Go through the functions below instead of spelling sin and cos
// of a yaw out again; the one exception is `footprintsOverlap` in
// systems/Blocks.ts, whose separating-axis test projects onto two blocks'
// axes at once and keeps the trig in scalars.

/** Write into `target` the unit horizontal vector that yaw `yaw` faces along. */
export function yawForward(yaw: number, target: THREE.Vector3): THREE.Vector3 {
  return target.set(-Math.sin(yaw), 0, -Math.cos(yaw))
}

/** Write into `target` the unit horizontal vector to the right of `yawForward`. */
export function yawRight(yaw: number, target: THREE.Vector3): THREE.Vector3 {
  return target.set(Math.cos(yaw), 0, -Math.sin(yaw))
}

/**
 * Write into `target` the unit direction looked along with facing `yaw` and
 * `pitch`: `yawForward` tilted down by `pitch` (positive looks down, π/2
 * straight down). The searchlight beam axis and both camera views use it.
 */
export function lookDirection(yaw: number, pitch: number, target: THREE.Vector3): THREE.Vector3 {
  const cosPitch = Math.cos(pitch)
  return target.set(-Math.sin(yaw) * cosPitch, -Math.sin(pitch), -Math.cos(yaw) * cosPitch)
}

/**
 * Express the horizontal world offset (`x`, `z`) in the frame yawed by `yaw`
 * (world → local): the inverse of `fromLocal`. Writes the local x and z into
 * `target.x` and `target.z`; `target.y` is left alone.
 */
export function toLocal(yaw: number, x: number, z: number, target: THREE.Vector3): THREE.Vector3 {
  const cos = Math.cos(yaw)
  const sin = Math.sin(yaw)
  return target.set(x * cos - z * sin, target.y, x * sin + z * cos)
}

/**
 * Express the horizontal local offset (`x`, `z`) of the frame yawed by `yaw`
 * in world axes (local → world). Writes into `target.x` and `target.z`;
 * `target.y` is left alone.
 */
export function fromLocal(yaw: number, x: number, z: number, target: THREE.Vector3): THREE.Vector3 {
  const cos = Math.cos(yaw)
  const sin = Math.sin(yaw)
  return target.set(x * cos + z * sin, target.y, -x * sin + z * cos)
}

/**
 * Half extents, on the world axes, of the box enclosing a box of `halfExtents`
 * yawed by `yaw`: its footprint is turned, so x grows to
 * hx·|cos yaw| + hz·|sin yaw| and z to hx·|sin yaw| + hz·|cos yaw|, while the
 * vertical extent is unchanged. Writes them into `target`.
 */
export function rotationExpandedHalfExtents(
  halfExtents: THREE.Vector3,
  yaw: number,
  target: THREE.Vector3,
): THREE.Vector3 {
  const cos = Math.abs(Math.cos(yaw))
  const sin = Math.abs(Math.sin(yaw))
  return target.set(
    halfExtents.x * cos + halfExtents.z * sin,
    halfExtents.y,
    halfExtents.x * sin + halfExtents.z * cos,
  )
}
