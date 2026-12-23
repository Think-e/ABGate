import type { PerspectiveCamera } from 'three'

import type { ViewMode } from '../../config/camera'
import { cameraConfig } from '../../config/camera'
import { playerConfig } from '../../config/player'
import type { Engine } from '../../core/Engine'
import { eventBus } from '../../core/EventBus'
import type { PhysicsWorld } from '../../systems/PhysicsWorld'
import type { Player } from '../Player'
import type { PlayerRenderer } from '../PlayerRenderer'
import { CameraShake } from './CameraShake'
import { FirstPersonCamera } from './FirstPersonCamera'
import type { PlayerCamera } from './PlayerCamera'
import { ThirdPersonCamera } from './ThirdPersonCamera'

/**
 * The per-frame camera writer: the one place the game camera's transform is
 * set each rendered frame. It holds one pose writer per view mode and the
 * shake, and its `update` applies the pose for the view mode the render line
 * reports, then layers the shake onto that finished pose along the camera's
 * own axes — base pose first, offset second, so the poses and the shake cannot
 * fight over the camera. It straddles the player's two lines on purpose: the
 * poses project the rendered state (`PlayerRenderer`, see `CameraTarget`),
 * while the shake's trauma inputs are the bus's landing and wall-impact
 * reports and its movement floor reads the simulation truth — grounded
 * horizontal speed over full walk speed, no floor while airborne — its damped
 * velocity is what makes the shake's start and stop smooth. Paused frames
 * still write the pose but freeze the shake's clock and decay, so the offset
 * stays as drawn. It knows nothing about the fixed step; the composition
 * root's per-frame pipeline drives `update`.
 */
export class CameraDriver {
  private readonly engine: Engine
  private readonly camera: PerspectiveCamera
  private readonly player: Player
  private readonly playerRenderer: PlayerRenderer
  private readonly poses: Readonly<Record<ViewMode, PlayerCamera>>
  private readonly shake = new CameraShake()
  private readonly unsubscribes: (() => void)[]

  constructor(
    engine: Engine,
    camera: PerspectiveCamera,
    player: Player,
    playerRenderer: PlayerRenderer,
    physics: PhysicsWorld,
  ) {
    this.engine = engine
    this.camera = camera
    this.player = player
    this.playerRenderer = playerRenderer
    this.poses = {
      firstPerson: new FirstPersonCamera(camera, playerRenderer),
      thirdPerson: new ThirdPersonCamera(camera, playerRenderer, physics),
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
    this.poses[this.playerRenderer.viewMode].update()
    if (!this.engine.isSimulationPaused) {
      const velocity = this.player.velocity
      const moveRatio = this.player.isGrounded
        ? Math.hypot(velocity.x, velocity.z) / playerConfig.moveSpeed
        : 0
      this.shake.update(deltaTime, moveRatio)
    }
    this.shake.apply(this.camera, cameraConfig.shake[this.playerRenderer.viewMode])
  }

  /** Unsubscribe the shake's trauma inputs; the poses and shake hold nothing else. */
  dispose(): void {
    for (const unsubscribe of this.unsubscribes) {
      unsubscribe()
    }
    this.unsubscribes.length = 0
  }
}
