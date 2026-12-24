import * as THREE from 'three'

import { cameraConfig } from '../../src/config/camera'
import { engineConfig } from '../../src/config/engine'
import type { Engine } from '../../src/core/Engine'

// The engine's fixed step.
const FIXED_DT = engineConfig.fixedDeltaTime
type FrameCallback = (deltaTime: number) => void

/**
 * Loop stand-in for entity tests: a real scene plus fixed and frame updates
 * that advance only when told to, in the order the engine runs them.
 */
export class FakeLoopHost {
  private readonly scene = new THREE.Scene()
  // Matches the Engine's camera, so pointer-ray math in tests behaves like the
  // game. Node-run tests have no window; fall back to the game's 16:9 aspect.
  private readonly camera = new THREE.PerspectiveCamera(
    cameraConfig.fovDegrees,
    typeof window === 'undefined' ? 16 / 9 : window.innerWidth / window.innerHeight,
    cameraConfig.near,
    cameraConfig.far,
  )
  private readonly fixedCallbacks = new Set<FrameCallback>()
  private readonly frameCallbacks = new Set<FrameCallback>()
  private fixedAccumulator = 0
  // Mirrors Engine.setSimulationPaused: paused hosts skip fixed steps entirely
  // and keep their pending fraction, so a drawn frame stays as it is.
  private simulationPaused = false

  /** Number of fixed and frame subscriptions still active. */
  get subscriberCount(): number {
    return this.fixedCallbacks.size + this.frameCallbacks.size
  }

  /** Fraction of the next fixed step pending, mirroring Engine.fixedAlpha. */
  get fixedAlpha(): number {
    return this.fixedAccumulator / FIXED_DT
  }

  getScene(): THREE.Scene {
    return this.scene
  }

  getCamera(): THREE.PerspectiveCamera {
    return this.camera
  }

  // Mirror the Engine's viewport getters, which the pointer pick maps client
  // pixels against: the browser window when one exists, the camera's 16:9
  // fallback otherwise.
  get viewportWidth(): number {
    return typeof window === 'undefined' ? 1280 : window.innerWidth
  }

  get viewportHeight(): number {
    return typeof window === 'undefined' ? 720 : window.innerHeight
  }

  onFixedUpdate(callback: FrameCallback): () => void {
    this.fixedCallbacks.add(callback)
    return () => {
      this.fixedCallbacks.delete(callback)
    }
  }

  onUpdate(callback: FrameCallback): () => void {
    this.frameCallbacks.add(callback)
    return () => {
      this.frameCallbacks.delete(callback)
    }
  }

  /** Whether fixed-step simulation is currently paused (mirrors Engine). */
  get isSimulationPaused(): boolean {
    return this.simulationPaused
  }

  /**
   * Pause or resume fixed-step simulation. The pending fraction is left where
   * it is (mirrors Engine.setSimulationPaused): a pause freezes the frame as
   * it was drawn and a resume carries on from it.
   */
  setSimulationPaused(paused: boolean): void {
    this.simulationPaused = paused
  }

  /** Run `seconds` of fixed steps, then render one frame with `alpha` of the next step pending. */
  step(seconds: number, alpha = 0): void {
    if (this.simulationPaused) {
      this.render(alpha)
      return
    }

    const steps = Math.round(seconds / FIXED_DT)
    for (let i = 0; i < steps; i++) {
      for (const callback of this.fixedCallbacks) callback(FIXED_DT)
      // Mirrors Engine: a step that paused the host leaves nothing pending.
      if (this.simulationPaused) {
        this.fixedAccumulator = 0
      }
    }
    this.render(alpha)
  }

  /**
   * Render one frame with `alpha` of the next fixed step pending; simulates
   * nothing. A paused host ignores `alpha` and keeps the frame as it is.
   */
  render(alpha = 0, deltaTime = 0): void {
    if (!this.simulationPaused) {
      this.fixedAccumulator = alpha * FIXED_DT
    }
    for (const callback of this.frameCallbacks) callback(deltaTime)
  }

  /** Pass this host wherever an entity asks for the engine. */
  asEngine(): Engine {
    return this as unknown as Engine
  }
}
