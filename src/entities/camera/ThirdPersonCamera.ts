import * as THREE from 'three'

import { cameraConfig } from '../../config/camera'
import { lookDirection } from '../../core/math'
import type { PhysicsWorld } from '../../systems/PhysicsWorld'
import type { CameraTarget } from './PlayerCamera'
import { PlayerCamera } from './PlayerCamera'

// Orbit and occlusion numbers come from src/config/camera.ts. The occlusion
// ray also searches 1/margin past the desired eye, so a surface just beyond
// it pulls the eye in with the same margin and the pull fades out
// continuously.
const OCCLUSION_MARGIN = cameraConfig.occlusionMargin
// The eye never gets closer to the pivot than this, even against a wall.
const MIN_EYE_DISTANCE = cameraConfig.minEyeDistance
// Height above the target the camera looks at.
const LOOK_AT_HEIGHT_OFFSET = cameraConfig.lookAtHeightOffset

/**
 * Third person orbit pose: behind and above the target, orbiting with the
 * target's facing yaw and view pitch, pulled in front of solid geometry so
 * the eye never clips through blocks.
 */
export class ThirdPersonCamera extends PlayerCamera {
  private readonly physics: PhysicsWorld
  // Orbit radius from the target; the default view pitch in Player looks down
  // this orbit from `orbitUp` up over `orbitBack` back.
  private readonly distance = Math.hypot(cameraConfig.orbitUp, cameraConfig.orbitBack)
  private readonly offset = new THREE.Vector3()
  private readonly toEye = new THREE.Vector3()

  /**
   * @param camera The camera to position and orient.
   * @param target The subject whose facing yaw and view pitch drive the orbit.
   * @param physics The collision world used to keep the eye outside solid geometry.
   */
  constructor(camera: THREE.Camera, target: CameraTarget, physics: PhysicsWorld) {
    super(camera, target)
    this.physics = physics
  }

  /** Position and orient the camera on the orbit for the current frame. */
  update(): void {
    // The eye sits `distance` back along the view direction: behind and above.
    lookDirection(this.target.facingYaw, this.target.viewPitch, this.offset)
    this.offset.multiplyScalar(-this.distance)

    this.camera.position.copy(this.target.position).add(this.offset)

    this.lookAtPosition.copy(this.target.position)
    this.lookAtPosition.y += LOOK_AT_HEIGHT_OFFSET

    // Pull the eye in front of solid geometry along the ray from the pivot to
    // the desired eye position, so the camera never clips through ground or
    // walls. Invisible blocks (level boundary air walls) are skipped: they are
    // not part of the visible world, and letting them occlude would yank the
    // camera in whenever the character stands near the map edge. The ray
    // reaches 1/OCCLUSION_MARGIN past the eye, where the 0.9
    // factor maps the pull back onto the eye itself — so the response is
    // continuous and never pops as the ground passes the desired position.
    this.toEye.copy(this.camera.position).sub(this.lookAtPosition)
    const eyeDistance = this.toEye.length()
    const hit = this.physics.raycast(
      this.lookAtPosition,
      this.toEye,
      eyeDistance / OCCLUSION_MARGIN,
      true,
    )
    if (hit) {
      const pulledDistance = Math.max(hit.distance * OCCLUSION_MARGIN, MIN_EYE_DISTANCE)
      this.camera.position
        .copy(this.lookAtPosition)
        .addScaledVector(this.toEye, pulledDistance / eyeDistance)
    }

    this.camera.lookAt(this.lookAtPosition)
  }
}
