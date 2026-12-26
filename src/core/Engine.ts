import * as THREE from 'three'

import { cameraConfig } from '../config/camera'
import { engineConfig } from '../config/engine'

// Loop timing and render sizing, from src/config.
const FIXED_DT = engineConfig.fixedDeltaTime
const MAX_FIXED_STEPS = engineConfig.maxFixedStepsPerFrame
const MAX_PIXEL_RATIO = engineConfig.maxPixelRatio

type FrameCallback = (deltaTime: number) => void

/**
 * Owns the scene, camera, renderer, and frame update loop for the application.
 */
export class Engine {
  private readonly scene: THREE.Scene
  private readonly camera: THREE.PerspectiveCamera
  private readonly renderer: THREE.WebGLRenderer
  private readonly timer: THREE.Timer
  private readonly handleResize = (): void => {
    this.camera.aspect = window.innerWidth / window.innerHeight
    this.camera.updateProjectionMatrix()
    // Re-apply so a window dragged onto a display with a different density stays sharp.
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, MAX_PIXEL_RATIO))
    this.renderer.setSize(window.innerWidth, window.innerHeight)
  }
  private readonly updateCallbacks = new Set<FrameCallback>()
  private readonly fixedUpdateCallbacks = new Set<FrameCallback>()
  // Iteration snapshots, rebuilt when subscriptions change so the loop reads a
  // stable array instead of copying the sets on every frame.
  private updateSnapshot: FrameCallback[] = []
  private fixedUpdateSnapshot: FrameCallback[] = []
  private fixedAccumulator = 0
  private frameRequestId: number | null = null
  private isRunning = false
  private isDisposed = false
  // While paused the loop keeps rendering, but no simulation time accrues.
  private simulationPaused = false

  /** Initialize the renderer and create the scene and camera. */
  constructor() {
    this.scene = new THREE.Scene()
    this.camera = new THREE.PerspectiveCamera(
      cameraConfig.fovDegrees,
      window.innerWidth / window.innerHeight,
      cameraConfig.near,
      cameraConfig.far,
    )

    this.renderer = new THREE.WebGLRenderer({ antialias: true })
    this.renderer.setSize(window.innerWidth, window.innerHeight)
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, MAX_PIXEL_RATIO))
    // Searchlight beams cast real shadows; soft edges hide the low map resolution.
    // PCFSoftShadowMap is gone from three: it warns and falls back to this.
    this.renderer.shadowMap.enabled = true
    this.renderer.shadowMap.type = THREE.PCFShadowMap
    this.renderer.toneMapping = engineConfig.toneMapping
    this.renderer.toneMappingExposure = engineConfig.toneMappingExposure
    document.body.appendChild(this.renderer.domElement)

    this.timer = new THREE.Timer()
    this.timer.connect(document)

    window.addEventListener('resize', this.handleResize)
  }

  /** Start the animation loop if it is not already running or disposed. */
  start(): void {
    if (this.isRunning || this.isDisposed) {
      return
    }

    this.isRunning = true
    this.timer.update()
    this.animate()
  }

  /** Stop the animation loop and drop any pending simulation time. */
  stop(): void {
    if (!this.isRunning) {
      return
    }

    this.isRunning = false
    if (this.frameRequestId !== null) {
      cancelAnimationFrame(this.frameRequestId)
      this.frameRequestId = null
    }
    this.fixedAccumulator = 0
  }

  /**
   * Stop the loop and release the renderer, resize listener, timer, and all
   * subscriptions. A disposed engine cannot be restarted; construct a new one instead.
   */
  dispose(): void {
    if (this.isDisposed) {
      return
    }

    this.stop()
    window.removeEventListener('resize', this.handleResize)
    this.timer.dispose()
    this.renderer.dispose()
    // Ask the browser to reclaim the WebGL context instead of waiting for GC.
    this.renderer.forceContextLoss()
    this.renderer.domElement.remove()
    this.updateCallbacks.clear()
    this.fixedUpdateCallbacks.clear()
    this.updateSnapshot = []
    this.fixedUpdateSnapshot = []
    this.isDisposed = true
  }

  /** Get the scene rendered by this engine. */
  getScene(): THREE.Scene {
    return this.scene
  }

  /** Get the perspective camera used for rendering. */
  getCamera(): THREE.PerspectiveCamera {
    return this.camera
  }

  /** Get the WebGL renderer owned by this engine. */
  getRenderer(): THREE.WebGLRenderer {
    return this.renderer
  }

  /**
   * Current viewport width, in client pixels. Read live from the window, so a
   * resize is picked up without the engine caching it; the pointer pick maps
   * client-pixel pointer positions to camera space against these.
   */
  get viewportWidth(): number {
    return window.innerWidth
  }

  /** Current viewport height, in client pixels (see `viewportWidth`). */
  get viewportHeight(): number {
    return window.innerHeight
  }

  /**
   * Fraction of the next fixed step accumulated but not yet simulated, in [0, 1).
   * Blend the last two simulation states with it to keep motion smooth between steps.
   * It holds still while paused, so the frame stays as it was last drawn.
   */
  get fixedAlpha(): number {
    return this.fixedAccumulator / FIXED_DT
  }

  /** Whether fixed-step simulation is currently paused. */
  get isSimulationPaused(): boolean {
    return this.simulationPaused
  }

  /**
   * Pause or resume fixed-step simulation while the frame loop keeps running,
   * so a menu can sit over a live still of the scene.
   *
   * The pending fraction of a step is what the last frame was blended with, so
   * it is left alone: a pause freezes the frame exactly as drawn (dropping it
   * would snap the picture back a step) and a resume carries on from it. Less
   * than one step is ever pending, so nothing accumulates into a backlog.
   */
  setSimulationPaused(paused: boolean): void {
    this.simulationPaused = paused
  }

  /**
   * Subscribe to each frame update.
   * @param callback Called with the elapsed time in seconds since the previous frame.
   * @returns A function that unsubscribes this callback.
   */
  onUpdate(callback: FrameCallback): () => void {
    this.updateCallbacks.add(callback)
    this.updateSnapshot = [...this.updateCallbacks]
    return () => {
      this.updateCallbacks.delete(callback)
      this.updateSnapshot = [...this.updateCallbacks]
    }
  }

  /**
   * Subscribe to fixed-rate simulation updates, run at the fixed step length
   * (`engineConfig.fixedDeltaTime`) before the per-frame update subscribers
   * regardless of the render frame rate.
   * @param callback Called with the fixed step length in seconds.
   * @returns A function that unsubscribes this callback.
   */
  onFixedUpdate(callback: FrameCallback): () => void {
    this.fixedUpdateCallbacks.add(callback)
    this.fixedUpdateSnapshot = [...this.fixedUpdateCallbacks]
    return () => {
      this.fixedUpdateCallbacks.delete(callback)
      this.fixedUpdateSnapshot = [...this.fixedUpdateCallbacks]
    }
  }

  /**
   * Advance the timer, run fixed and per-frame updates, render, and schedule the next frame.
   *
   * The next frame is scheduled before any work runs, and every callback and
   * render call is error-isolated, so a failing subscriber can never terminate
   * the loop; only stop() can break the chain.
   */
  private animate(timestamp?: number): void {
    if (!this.isRunning) {
      return
    }

    this.frameRequestId = requestAnimationFrame((nextTimestamp) => this.animate(nextTimestamp))

    this.timer.update(timestamp)
    const deltaTime = this.timer.getDelta()

    // Run accumulated simulation steps at the fixed rate; cap the catch-up so a
    // long frame drops excess time instead of queuing an unbounded backlog.
    // Paused, none of the frame's time accrues at all.
    if (!this.simulationPaused) {
      this.fixedAccumulator = Math.min(
        this.fixedAccumulator + deltaTime,
        FIXED_DT * MAX_FIXED_STEPS,
      )
      while (this.fixedAccumulator >= FIXED_DT) {
        this.fixedAccumulator -= FIXED_DT
        this.runCallbacks(this.fixedUpdateSnapshot, FIXED_DT)
        // A subscriber may pause mid-step (reaching the goal). The frame is
        // then drawn from the state that step started from, so the rest of the
        // frame's time is dropped rather than blended with.
        if (this.simulationPaused) {
          this.fixedAccumulator = 0
        }
      }
    }

    this.runCallbacks(this.updateSnapshot, deltaTime)

    try {
      this.renderer.render(this.scene, this.camera)
    } catch (error) {
      console.error('Error rendering frame:', error)
    }
  }

  /** Invoke each subscriber once, isolating a failure so the rest still run. */
  private runCallbacks(callbacks: FrameCallback[], deltaTime: number): void {
    for (const callback of callbacks) {
      try {
        callback(deltaTime)
      } catch (error) {
        console.error('Error in update callback:', error)
      }
    }
  }
}
