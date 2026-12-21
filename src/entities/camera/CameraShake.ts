import * as THREE from 'three'

import type { ShakeAmplitudes } from '../../config/camera'
import { cameraConfig } from '../../config/camera'
import { TWO_PI } from '../../core/math'

// Trauma in [0, 1] is the only intensity state; offsets scale with its square
// so small falls stay almost still while hard ones read clearly. The numbers
// come from src/config/camera.ts, read directly at each use.

/**
 * Camera shake as a single trauma value with a sine oscillator per channel.
 * Events push trauma up and rewind the clock so every channel starts its
 * swing from zero — a landing jumps straight to full intensity instead of
 * teleporting the eye to a random phase. The intensity formulas live here:
 * a landing adds trauma per meter of fall distance, a wall impact per m/s of
 * the speed beyond the player's threshold (the payload arrives already
 * reduced by it). `update` decays trauma linearly and holds it above a
 * movement floor (grounded speed; the caller passes 0 while airborne), and
 * `apply` layers the offset onto the finished pose along the camera's own
 * axes — right, up, then roll about the view axis. It knows neither the
 * player nor the view mode: amplitudes arrive per call.
 */
export class CameraShake {
  // The whole state: intensity in [0, 1] and the oscillator clock in seconds.
  private trauma = 0
  private clock = 0

  /**
   * A landing after a fall of `fallDistance` meters: trauma per meter, every
   * landing counts (the event only fires for real drops).
   */
  addLanding(fallDistance: number): void {
    this.add(cameraConfig.shake.landingTraumaPerMeter * fallDistance)
  }

  /**
   * A wall impact removing `excessSpeed` m/s beyond the player's hit
   * threshold: trauma per m/s, so a barely-too-fast graze shakes less than a
   * full-speed crash.
   */
  addWallHit(excessSpeed: number): void {
    this.add(cameraConfig.shake.wallTraumaPerSpeed * excessSpeed)
  }

  /**
   * Push the trauma up by `strength` (capped at 1) and rewind the clock, so
   * the new intensity starts all channels from zero phase.
   */
  add(strength: number): void {
    this.trauma = Math.min(1, this.trauma + strength)
    this.clock = 0
  }

  /**
   * Advance one frame: the clock runs, trauma decays linearly, and the
   * movement floor (`moveRatio` is horizontal speed over full walk speed,
   * 0 while airborne) holds the trauma up while grounded — so start and stop
   * ride the damped velocity instead of stepping.
   */
  update(deltaTime: number, moveRatio: number): void {
    this.clock += deltaTime
    this.trauma = Math.max(0, this.trauma - cameraConfig.shake.decayPerSecond * deltaTime)
    const floor = cameraConfig.shake.moveTrauma * moveRatio
    if (floor > this.trauma) this.trauma = floor
  }

  /**
   * Layer the offset onto the finished pose: a sway right, a bounce up, and a
   * roll about the view axis (opposite phase, so the roll reads as a tilt
   * under the bounce, not a spin). Zero trauma touches nothing, so a still
   * camera pose stays bit-identical to the unshaken one.
   */
  apply(camera: THREE.Camera, amplitudes: ShakeAmplitudes): void {
    const scale = this.trauma * this.trauma
    if (scale === 0) return

    camera.translateX(
      amplitudes.positionAmplitude *
        scale *
        Math.sin(TWO_PI * cameraConfig.shake.frequencyHz.right * this.clock),
    )
    camera.translateY(
      amplitudes.positionAmplitude *
        scale *
        Math.sin(TWO_PI * cameraConfig.shake.frequencyHz.up * this.clock),
    )
    const roll =
      THREE.MathUtils.degToRad(amplitudes.rollDegrees) *
      scale *
      Math.sin(TWO_PI * cameraConfig.shake.frequencyHz.roll * this.clock + Math.PI)
    camera.rotateZ(roll)
  }
}
