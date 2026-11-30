import * as THREE from 'three'

const FIXED_DT = 1 / 60
const MAX_FIXED_STEPS = 5

/**
 * Owns the scene, camera, renderer, and frame update loop for the application.
 */
export class Engine {
  private static instance: Engine | null = null

  private readonly scene: THREE.Scene
  private readonly camera: THREE.PerspectiveCamera
  private readonly renderer: THREE.WebGLRenderer
  private readonly timer: THREE.Timer
  private readonly updateCallbacks = new Set<(deltaTime: number) => void>()
  private readonly fixedUpdateCallbacks = new Set<(deltaTime: number) => void>()
  private fixedAccumulator = 0
  private isRunning = false

  /** Initialize the renderer and create the scene and camera. */
  private constructor() {
    this.scene = new THREE.Scene()
    this.camera = new THREE.PerspectiveCamera(75, window.innerWidth / window.innerHeight, 0.1, 1000)
    this.camera.position.set(0, 2, 5)
    this.camera.lookAt(0, 0, 0)

    this.renderer = new THREE.WebGLRenderer({ antialias: true })
    this.renderer.setSize(window.innerWidth, window.innerHeight)
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
    document.body.appendChild(this.renderer.domElement)

    this.timer = new THREE.Timer()
    this.timer.connect(document)

    window.addEventListener('resize', () => {
      this.camera.aspect = window.innerWidth / window.innerHeight
      this.camera.updateProjectionMatrix()
      this.renderer.setSize(window.innerWidth, window.innerHeight)
    })
  }

  /**
   * Get the shared engine instance, creating it on first access.
   * @returns The application engine.
   */
  static getInstance(): Engine {
    if (!Engine.instance) {
      Engine.instance = new Engine()
    }

    return Engine.instance
  }

  /** Start the animation loop if it is not already running. */
  start(): void {
    if (this.isRunning) {
      return
    }

    this.isRunning = true
    this.timer.update()
    this.animate()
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
   * Subscribe to each frame update.
   * @param callback Called with the elapsed time in seconds since the previous frame.
   * @returns A function that unsubscribes this callback.
   */
  onUpdate(callback: (deltaTime: number) => void): () => void {
    this.updateCallbacks.add(callback)
    return () => this.updateCallbacks.delete(callback)
  }

  /**
   * Subscribe to fixed-rate simulation updates, run at a constant 60 Hz before
   * the per-frame update subscribers regardless of the render frame rate.
   * @param callback Called with the fixed step length in seconds.
   * @returns A function that unsubscribes this callback.
   */
  onFixedUpdate(callback: (deltaTime: number) => void): () => void {
    this.fixedUpdateCallbacks.add(callback)
    return () => this.fixedUpdateCallbacks.delete(callback)
  }

  /** Advance the timer, run fixed and per-frame updates, render, and schedule the next frame. */
  private animate(timestamp?: number): void {
    this.timer.update(timestamp)
    const deltaTime = this.timer.getDelta()

    // Run accumulated simulation steps at the fixed rate; cap the catch-up so a
    // long frame drops excess time instead of queuing an unbounded backlog.
    this.fixedAccumulator = Math.min(this.fixedAccumulator + deltaTime, FIXED_DT * MAX_FIXED_STEPS)
    while (this.fixedAccumulator >= FIXED_DT) {
      this.fixedAccumulator -= FIXED_DT
      for (const callback of [...this.fixedUpdateCallbacks]) {
        callback(FIXED_DT)
      }
    }

    for (const callback of [...this.updateCallbacks]) {
      callback(deltaTime)
    }

    this.renderer.render(this.scene, this.camera)
    requestAnimationFrame((nextTimestamp) => this.animate(nextTimestamp))
  }
}
