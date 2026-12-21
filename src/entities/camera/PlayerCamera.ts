import * as THREE from 'three'

import type { Player } from '../Player'

/**
 * Base of the two camera poses: both read the same player view state (the
 * blended position, facing yaw, and view pitch) and write one pose per frame.
 * `game.ts` holds one instance per view mode behind its per-frame pipeline's
 * camera step and dispatches on the player's view mode, so exactly one pose
 * writer runs per frame.
 */
export abstract class PlayerCamera {
  protected readonly camera: THREE.Camera
  protected readonly target: Player
  // Reused per frame: the point this pose looks at.
  protected readonly lookAtPosition = new THREE.Vector3()

  constructor(camera: THREE.Camera, target: Player) {
    this.camera = camera
    this.target = target
  }

  /** Write the camera pose for the current render frame. */
  abstract update(): void
}
