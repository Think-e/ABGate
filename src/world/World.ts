import * as THREE from 'three'
import type { PhysicsWorld } from '../systems/Physics'

const SKY_COLOR = 0x87ceeb
const GROUND_COLOR = 0x8fb573
const OBSTACLE_COLOR = 0xb08e5a
const WALL_COLOR = 0xcc6b5a

// Static solids as full sizes centered on `center`. The course runs along -Z
// from the spawn: a low step, a jumpable block, a full wall, and a platform.
const GROUND = { center: new THREE.Vector3(0, -0.5, 0), size: new THREE.Vector3(50, 1, 50) }
const STEP = { center: new THREE.Vector3(0, 0.2, -4), size: new THREE.Vector3(2, 0.4, 1) }
const BLOCK = { center: new THREE.Vector3(0, 0.5, -8), size: new THREE.Vector3(2, 1, 2) }
const WALL = { center: new THREE.Vector3(0, 1, -13), size: new THREE.Vector3(4, 2, 1) }
const PLATFORM = { center: new THREE.Vector3(-6, 0.5, -6), size: new THREE.Vector3(3, 1, 3) }

/**
 * Builds the static level: sky, lights, ground, and test obstacles. Every
 * visible solid registers a matching physics collider. dispose() removes the
 * level from the scene and releases its GPU resources; the colliders stay
 * registered in the physics world.
 */
export class World {
  private readonly scene: THREE.Scene
  private readonly physics: PhysicsWorld
  private readonly solids: THREE.Mesh[] = []
  private readonly lights: THREE.Light[] = []
  private readonly grid: THREE.GridHelper
  // Shared per-color materials, so same-colored solids reference one instance.
  private readonly materials = new Map<number, THREE.MeshStandardMaterial>()
  private isDisposed = false

  /**
   * Populate the scene with lights and static solids, and register their colliders.
   * @param scene The scene to add level geometry to.
   * @param physics The collision world receiving the static colliders.
   */
  constructor(scene: THREE.Scene, physics: PhysicsWorld) {
    this.scene = scene
    this.physics = physics

    scene.background = new THREE.Color(SKY_COLOR)

    const ambientLight = new THREE.AmbientLight(0xffffff, 0.4)
    const directionalLight = new THREE.DirectionalLight(0xffffff, 1)
    directionalLight.position.set(5, 10, 7)
    scene.add(ambientLight, directionalLight)
    this.lights.push(ambientLight, directionalLight)

    // One-meter cells across the whole 50 m ground, raised a hair above the
    // ground's top face so the lines do not z-fight with it.
    this.grid = new THREE.GridHelper(50, 50)
    this.grid.position.y = 0.01
    scene.add(this.grid)

    this.addSolid(GROUND, GROUND_COLOR)
    this.addSolid(STEP, OBSTACLE_COLOR)
    this.addSolid(BLOCK, OBSTACLE_COLOR)
    this.addSolid(WALL, WALL_COLOR)
    this.addSolid(PLATFORM, OBSTACLE_COLOR)
  }

  /** Remove the level from the scene, release its GPU resources, and clear the sky. */
  dispose(): void {
    if (this.isDisposed) return

    for (const mesh of this.solids) {
      mesh.removeFromParent()
      mesh.geometry.dispose()
    }
    for (const material of this.materials.values()) {
      material.dispose()
    }
    for (const light of this.lights) {
      light.removeFromParent()
    }
    this.grid.removeFromParent()
    this.grid.geometry.dispose()
    const gridMaterial = this.grid.material
    if (Array.isArray(gridMaterial)) {
      for (const item of gridMaterial) {
        item.dispose()
      }
    } else {
      gridMaterial.dispose()
    }
    this.scene.background = null
    this.isDisposed = true
  }

  /** Return the shared material for a color, creating it on first use. */
  private material(color: number): THREE.MeshStandardMaterial {
    let material = this.materials.get(color)
    if (!material) {
      material = new THREE.MeshStandardMaterial({ color })
      this.materials.set(color, material)
    }
    return material
  }

  /** Add a visible box mesh plus its static collider. */
  private addSolid(
    solid: { readonly center: THREE.Vector3; readonly size: THREE.Vector3 },
    color: number,
  ): void {
    const mesh = new THREE.Mesh(
      new THREE.BoxGeometry(solid.size.x, solid.size.y, solid.size.z),
      this.material(color),
    )
    mesh.position.copy(solid.center)
    this.scene.add(mesh)
    this.solids.push(mesh)
    this.physics.addStaticBox(solid.center, solid.size)
  }
}
