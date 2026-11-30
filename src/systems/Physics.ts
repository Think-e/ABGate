import * as THREE from 'three'

// Gap kept between a character and a surface after a collision response, so
// resting contact never registers as a face-to-face overlap.
const CONTACT_SKIN = 0.05
// How far below the feet the grounded probe looks for support.
const GROUND_PROBE_DEPTH = 0.1
// A collider top this much above the feet is a wall side, not support.
const SUPPORT_UP_TOLERANCE = 0.01

/** A static axis-aligned box collider. */
export interface BoxCollider {
  readonly center: THREE.Vector3
  readonly halfExtents: THREE.Vector3
}

/** Contact flags produced by one character movement step. */
export interface CharacterMoveResult {
  grounded: boolean
  hitCeiling: boolean
}

/** The closest hit of a ray against the static world. */
export interface RaycastHit {
  /** Distance from the ray origin in world units. */
  distance: number
  /** World position of the hit. */
  point: THREE.Vector3
}

type Axis = 'x' | 'y' | 'z'

const AXES: readonly Axis[] = ['x', 'y', 'z']

/**
 * Minimal kinematic collision world: static axis-aligned boxes plus characters
 * moved with per-axis resolution (Y first, then X, then Z). Pure simulation
 * logic with no rendering or DOM dependencies.
 *
 * Callers apply forces (gravity, impulses) to the velocity before calling
 * `moveCharacter`. Per-step motion must stay smaller than collider thickness:
 * with 60 Hz steps and colliders at least 0.5 thick, speeds up to 30 m/s are
 * safe.
 */
export class PhysicsWorld {
  private readonly colliders: BoxCollider[] = []
  private readonly rayDirection = new THREE.Vector3()

  /**
   * Register a static box collider.
   * @param center World position of the box center.
   * @param size Full width, height, and depth of the box.
   */
  addStaticBox(center: THREE.Vector3, size: THREE.Vector3): void {
    this.colliders.push({
      center: center.clone(),
      halfExtents: size.clone().multiplyScalar(0.5),
    })
  }

  /**
   * Move one character box through the static world for a single step.
   *
   * The character is a box described by `halfExtents` centered on `position`.
   * On contact the character keeps a small skin gap to the surface and the
   * colliding velocity component is zeroed, so callers can re-apply forces
   * every step.
   * @param position Character box center, updated in place.
   * @param velocity Character velocity in world units per second, updated in place.
   * @param deltaTime Step length in seconds.
   * @param halfExtents Half width, half height, and half depth of the character box.
   * @returns Contact flags for this step.
   */
  moveCharacter(
    position: THREE.Vector3,
    velocity: THREE.Vector3,
    deltaTime: number,
    halfExtents: THREE.Vector3,
  ): CharacterMoveResult {
    const result: CharacterMoveResult = { grounded: false, hitCeiling: false }

    const supportTop = this.findSupportTop(position, halfExtents)
    if (supportTop !== null && velocity.y <= 0) {
      // Settle onto the support so the rest height stays deterministic.
      velocity.y = 0
      position.y = supportTop + halfExtents.y + CONTACT_SKIN
      result.grounded = true
    }

    this.resolveAxis(position, velocity, halfExtents, deltaTime, 'y', result)
    this.resolveAxis(position, velocity, halfExtents, deltaTime, 'x', result)
    this.resolveAxis(position, velocity, halfExtents, deltaTime, 'z', result)

    return result
  }

  /**
   * Cast a ray against all static boxes using the slab method.
   * @param origin Ray origin.
   * @param direction Ray direction, normalized internally.
   * @param maxDistance Maximum hit distance in world units.
   * @returns The closest hit, or null when nothing is hit.
   */
  raycast(origin: THREE.Vector3, direction: THREE.Vector3, maxDistance: number): RaycastHit | null {
    this.rayDirection.copy(direction).normalize()

    let closest: number | null = null
    for (const collider of this.colliders) {
      let tNear = 0
      let tFar = maxDistance
      let missed = false
      for (const axis of AXES) {
        const originAxis = origin[axis]
        const directionAxis = this.rayDirection[axis]
        const min = collider.center[axis] - collider.halfExtents[axis]
        const max = collider.center[axis] + collider.halfExtents[axis]
        if (Math.abs(directionAxis) < 1e-8) {
          if (originAxis < min || originAxis > max) {
            missed = true
            break
          }
          continue
        }

        const t1 = (min - originAxis) / directionAxis
        const t2 = (max - originAxis) / directionAxis
        tNear = Math.max(tNear, Math.min(t1, t2))
        tFar = Math.min(tFar, Math.max(t1, t2))
        if (tNear > tFar) {
          missed = true
          break
        }
      }

      if (!missed && (closest === null || tNear < closest)) {
        closest = tNear
      }
    }

    if (closest === null) {
      return null
    }

    return { distance: closest, point: origin.clone().addScaledVector(this.rayDirection, closest) }
  }

  /**
   * Find the highest surface below the character's feet within contact range.
   * @returns The support's top height, or null when the character is airborne.
   */
  private findSupportTop(position: THREE.Vector3, halfExtents: THREE.Vector3): number | null {
    const bottom = position.y - halfExtents.y
    let supportTop: number | null = null
    for (const collider of this.colliders) {
      if (
        Math.abs(position.x - collider.center.x) >= halfExtents.x + collider.halfExtents.x ||
        Math.abs(position.z - collider.center.z) >= halfExtents.z + collider.halfExtents.z
      ) {
        continue
      }

      const top = collider.center.y + collider.halfExtents.y
      if (top > bottom + SUPPORT_UP_TOLERANCE || top < bottom - GROUND_PROBE_DEPTH) {
        continue
      }

      if (supportTop === null || top > supportTop) {
        supportTop = top
      }
    }

    return supportTop
  }

  /**
   * Integrate one velocity component and push the character out of any box it
   * ended up overlapping, keeping the contact skin gap.
   */
  private resolveAxis(
    position: THREE.Vector3,
    velocity: THREE.Vector3,
    halfExtents: THREE.Vector3,
    deltaTime: number,
    axis: Axis,
    result: CharacterMoveResult,
  ): void {
    const speed = velocity[axis]
    if (speed === 0) {
      return
    }

    position[axis] += speed * deltaTime
    for (const collider of this.colliders) {
      if (!this.boxesOverlap(position, halfExtents, collider)) {
        continue
      }

      if (axis === 'y') {
        if (speed < 0) {
          position.y = collider.center.y + collider.halfExtents.y + halfExtents.y + CONTACT_SKIN
          result.grounded = true
        } else {
          position.y = collider.center.y - collider.halfExtents.y - halfExtents.y - CONTACT_SKIN
          result.hitCeiling = true
        }
      } else {
        const side = speed > 0 ? -1 : 1
        position[axis] =
          collider.center[axis] +
          side * (collider.halfExtents[axis] + halfExtents[axis] + CONTACT_SKIN)
      }

      velocity[axis] = 0
    }
  }

  /** Check whether a box centered at `center` intersects a static collider. */
  private boxesOverlap(
    center: THREE.Vector3,
    halfExtents: THREE.Vector3,
    collider: BoxCollider,
  ): boolean {
    return (
      Math.abs(center.x - collider.center.x) < halfExtents.x + collider.halfExtents.x &&
      Math.abs(center.y - collider.center.y) < halfExtents.y + collider.halfExtents.y &&
      Math.abs(center.z - collider.center.z) < halfExtents.z + collider.halfExtents.z
    )
  }
}
