import * as THREE from 'three'

import { audioConfig } from '../config/audio'
import { characterConfig } from '../config/character'

/**
 * Footstep cadence as pure logic: accumulates the horizontal distance covered
 * while grounded and reports one step every `audioConfig.footsteps
 * .stepDistance` meters. Frames while airborne, below the idle-speed
 * threshold (standing), or paused count nothing — not toward this frame, and
 * they leave no distance behind for a later step. It reads the
 * render-interpolated position and runs per rendered frame (from the audio
 * director's `update`), so catch-up fixed steps cannot bunch steps into a
 * burst. The distance between two calls is travel only if it could have been
 * walked: a spawn teleport re-anchors through `reset`.
 */
export class Footsteps {
  // The position of the previous update call, the anchor every delta is
  // measured from.
  private readonly previous = new THREE.Vector3()
  // Grounded horizontal meters accumulated toward the next step.
  private travelled = 0

  /** Re-anchor after a teleport (a spawn): the next delta is not travel. */
  reset(position: THREE.Vector3): void {
    this.previous.copy(position)
    this.travelled = 0
  }

  /**
   * Feed one rendered frame: the character's rendered position, whether the
   * latest fixed step found ground, and whether the simulation is paused.
   * @returns The steps completed this frame (0, or more on a long frame).
   */
  update(deltaTime: number, position: THREE.Vector3, grounded: boolean, paused: boolean): number {
    const deltaX = position.x - this.previous.x
    const deltaZ = position.z - this.previous.z
    this.previous.copy(position)
    if (paused || !grounded || deltaTime <= 0) {
      return 0
    }

    const distance = Math.hypot(deltaX, deltaZ)
    // Slow drift below the idle threshold reads as standing: not counted, and
    // not carried toward the next step.
    if (distance / deltaTime < characterConfig.idleSpeedThreshold) {
      return 0
    }

    this.travelled += distance
    let steps = 0
    while (this.travelled >= audioConfig.footsteps.stepDistance) {
      this.travelled -= audioConfig.footsteps.stepDistance
      steps += 1
    }
    return steps
  }
}
