import { cameraConfig } from '../../config/camera'
import { PlayerCamera } from './PlayerCamera'

// Height of the eye above the target position — the collision cylinder's
// center. The offset 0.9 puts the eye 2 m above the feet.
const EYE_HEIGHT_OFFSET = cameraConfig.eyeHeightOffset

/**
 * First person pose: the eye rides the collision cylinder's center at eye
 * height, looking along the same view direction the third person orbit uses —
 * the negative of the unit vector the orbit's eye sits along — so the mouse's
 * horizontal and vertical feel is identical in both modes. The eye sits
 * inside the character's own cylinder, so no occlusion ray is needed; the
 * class takes no physics world at all.
 */
export class FirstPersonCamera extends PlayerCamera {
  apply(): void {
    const target = this.target
    this.camera.position.set(
      target.position.x,
      target.position.y + EYE_HEIGHT_OFFSET,
      target.position.z,
    )

    const pitch = target.viewPitch
    this.lookAtPosition.set(
      this.camera.position.x - Math.sin(target.facingYaw) * Math.cos(pitch),
      this.camera.position.y - Math.sin(pitch),
      this.camera.position.z - Math.cos(target.facingYaw) * Math.cos(pitch),
    )

    this.camera.lookAt(this.lookAtPosition)
  }
}
