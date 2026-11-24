import * as THREE from 'three'

export class Engine {
  private static instance: Engine | null = null

  private readonly scene: THREE.Scene
  private readonly camera: THREE.PerspectiveCamera
  private readonly renderer: THREE.WebGLRenderer
  private readonly timer: THREE.Timer
  private readonly updateCallbacks: Array<(deltaTime: number) => void> = []
  private isRunning = false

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

  static getInstance(): Engine {
    if (!Engine.instance) {
      Engine.instance = new Engine()
    }

    return Engine.instance
  }

  start(): void {
    if (this.isRunning) {
      return
    }

    this.isRunning = true
    this.timer.update()
    this.animate()
  }

  getScene(): THREE.Scene {
    return this.scene
  }

  getCamera(): THREE.PerspectiveCamera {
    return this.camera
  }

  getRenderer(): THREE.WebGLRenderer {
    return this.renderer
  }

  onUpdate(callback: (deltaTime: number) => void): void {
    this.updateCallbacks.push(callback)
  }

  private animate(timestamp?: number): void {
    this.timer.update(timestamp)
    const deltaTime = this.timer.getDelta()
    for (const callback of this.updateCallbacks) {
      callback(deltaTime)
    }

    this.renderer.render(this.scene, this.camera)
    requestAnimationFrame((nextTimestamp) => this.animate(nextTimestamp))
  }
}
