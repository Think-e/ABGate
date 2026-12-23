import * as THREE from 'three'

/**
 * What a camera pose reads from its subject each frame: the blended render
 * position and the blended view angles. `Player` provides it; the poses
 * depend on this shape, never on the player class itself (the view state the
 * angles come from lives in `PlayerView`).
 */
export interface CameraTarget {
  /** The blended render position (the collision cylinder's center). */
  readonly position: THREE.Vector3
  /** Horizontal orientation blended for the current render frame, wrapped to [-π, π). */
  readonly facingYaw: number
  /** Vertical view angle blended for the current render frame, in radians. */
  readonly viewPitch: number
}

/**
 * Base of the two camera poses: both read the same `CameraTarget` (the
 * blended position, facing yaw, and view pitch) and write one pose per frame.
 * `game.ts` holds one instance per view mode behind its per-frame pipeline's
 * camera step and dispatches on the player's view mode, so exactly one pose
 * writer runs per frame.
 */
export abstract class PlayerCamera {
  protected readonly camera: THREE.Camera
  protected readonly target: CameraTarget
  // Reused per frame: the point this pose looks at.
  protected readonly lookAtPosition = new THREE.Vector3()

  constructor(camera: THREE.Camera, target: CameraTarget) {
    this.camera = camera
    this.target = target
  }

  /** Write the camera pose for the current render frame. */
  abstract update(): void
}
