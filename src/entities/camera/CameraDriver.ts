import type { PerspectiveCamera } from 'three'

import type { ViewMode } from '../../config/camera'
import { cameraConfig } from '../../config/camera'
import { playerConfig } from '../../config/player'
import type { Engine } from '../../core/Engine'
import { eventBus } from '../../core/EventBus'
import type { PhysicsWorld } from '../../systems/PhysicsWorld'
import type { Player } from '../Player'
import { CameraShake } from './CameraShake'
import { FirstPersonCamera } from './FirstPersonCamera'
import type { PlayerCamera } from './PlayerCamera'
import { ThirdPersonCamera } from './ThirdPersonCamera'

/**
 * The per-frame camera writer: the one place the game camera's transform is
 * set each rendered frame. It holds one pose writer per view mode and the
 * shake, and its `update` applies the pose for the player's current view
 * mode, then layers the shake onto that finished pose along the camera's own
 * axes — base pose first, offset second, so the poses and the shake cannot
 * fight over the camera. The shake's trauma inputs are the bus's landing and
 * wall-impact reports (subscribed here, unsubscribed in `dispose`); the
 * movement floor reads the simulation truth: grounded horizontal speed over
 * full walk speed, no floor while airborne — its damped velocity is what
 * makes the shake's start and stop smooth. Paused frames still write the
 * pose but freeze the shake's clock and decay, so the offset stays as drawn.
 * It knows nothing about the fixed step; the composition root's per-frame
 * pipeline drives `update`.
 */
export class CameraDriver {
  private readonly engine: Engine
  private readonly camera: PerspectiveCamera
  private readonly player: Player
  private readonly poses: Readonly<Record<ViewMode, PlayerCamera>>
  private readonly shake = new CameraShake()
  private readonly unsubscribes: (() => void)[]

  constructor(engine: Engine, camera: PerspectiveCamera, player: Player, physics: PhysicsWorld) {
    this.engine = engine
    this.camera = camera
    this.player = player
    this.poses = {
      firstPerson: new FirstPersonCamera(camera, player),
      thirdPerson: new ThirdPersonCamera(camera, player, physics),
    }
    this.unsubscribes = [
      eventBus.on('player:landed', ({ fallDistance }) => this.shake.addLanding(fallDistance)),
      eventBus.on('player:hitWall', ({ excessSpeed }) => this.shake.addWallHit(excessSpeed)),
    ]
  }

  /**
   * Write the camera for one rendered frame: the current view mode's pose,
   * then (unless the simulation is paused) the shake's clock, decay, and
   * movement floor, then the shake offset on the finished pose.
   */
  update(deltaTime: number): void {
    this.poses[this.player.viewMode].update()
    if (!this.engine.isSimulationPaused) {
      const velocity = this.player.velocity
      const moveRatio = this.player.isGrounded
        ? Math.hypot(velocity.x, velocity.z) / playerConfig.moveSpeed
        : 0
      this.shake.update(deltaTime, moveRatio)
    }
    this.shake.apply(this.camera, cameraConfig.shake[this.player.viewMode])
  }

  /** Unsubscribe the shake's trauma inputs; the poses and shake hold nothing else. */
  dispose(): void {
    for (const unsubscribe of this.unsubscribes) {
      unsubscribe()
    }
    this.unsubscribes.length = 0
  }
}
