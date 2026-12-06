import * as THREE from 'three'
import type { PhysicsWorld } from '../systems/Physics'

const SKY_COLOR = 0x87ceeb
const GROUND_COLOR = 0x8fb573
const OBSTACLE_COLOR = 0xb08e5a
const WALL_COLOR = 0xcc6b5a

/** Level solid: a block's spec plus whether it renders a box mesh. */
interface SolidSpec {
  readonly center: THREE.Vector3
  readonly size: THREE.Vector3
  readonly yaw?: number
  /** Colliders only: registered in the physics world but never rendered. */
  readonly invisible?: boolean
}

// Static solids as full sizes centered on `center`. The course runs along -Z
// from the spawn: a low step, a jumpable block, a full wall, and a platform.
const GROUND: SolidSpec = {
  center: new THREE.Vector3(0, -0.5, 0),
  size: new THREE.Vector3(50, 1, 50),
}
const STEP: SolidSpec = {
  center: new THREE.Vector3(0, 0.2, -4),
  size: new THREE.Vector3(2, 0.4, 1),
}
const BLOCK: SolidSpec = { center: new THREE.Vector3(0, 0.5, -8), size: new THREE.Vector3(2, 1, 2) }
const WALL: SolidSpec = { center: new THREE.Vector3(0, 1, -13), size: new THREE.Vector3(4, 2, 1) }
const PLATFORM: SolidSpec = {
  center: new THREE.Vector3(-6, 0.5, -6),
  size: new THREE.Vector3(3, 1, 3),
}
// A slab turned 30° about the vertical axis, far enough from the step not to
// overlap it; its 0.8 m top is reachable with a jump.
const SLAB: SolidSpec = {
  center: new THREE.Vector3(3.5, 0.4, -2.5),
  size: new THREE.Vector3(4, 0.8, 1.5),
  yaw: Math.PI / 6,
}

// Invisible walls just inside the ground's edges that keep the player and any
// block inside the level: north and south span the full width, east and west
// tuck between them so no two walls overlap.
const AIR_WALL_HEIGHT = 20
const AIR_WALLS: readonly SolidSpec[] = [
  {
    center: new THREE.Vector3(0, AIR_WALL_HEIGHT / 2, -24.5),
    size: new THREE.Vector3(50, AIR_WALL_HEIGHT, 1),
    invisible: true,
  },
  {
    center: new THREE.Vector3(0, AIR_WALL_HEIGHT / 2, 24.5),
    size: new THREE.Vector3(50, AIR_WALL_HEIGHT, 1),
    invisible: true,
  },
  {
    center: new THREE.Vector3(24.5, AIR_WALL_HEIGHT / 2, 0),
    size: new THREE.Vector3(1, AIR_WALL_HEIGHT, 48),
    invisible: true,
  },
  {
    center: new THREE.Vector3(-24.5, AIR_WALL_HEIGHT / 2, 0),
    size: new THREE.Vector3(1, AIR_WALL_HEIGHT, 48),
    invisible: true,
  },
]

/**
 * Builds the static level: sky, lights, ground, air walls, and test obstacles.
 * Every solid registers a physics block; visible ones also add a box mesh.
 * dispose() removes the level from the scene and releases its GPU resources;
 * the blocks stay registered in the physics world.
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
   * Populate the scene with lights and static solids, and register their blocks.
   * @param scene The scene to add level geometry to.
   * @param physics The collision world receiving the static blocks.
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
    this.addSolid(SLAB, OBSTACLE_COLOR)
    for (const wall of AIR_WALLS) {
      this.addSolid(wall)
    }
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

  /** Add a visible box mesh (unless the solid is invisible) plus its fixed collider block. */
  private addSolid(solid: SolidSpec, color?: number): void {
    if (!solid.invisible) {
      const mesh = new THREE.Mesh(
        new THREE.BoxGeometry(solid.size.x, solid.size.y, solid.size.z),
        this.material(color ?? 0),
      )
      mesh.position.copy(solid.center)
      if (solid.yaw !== undefined) {
        mesh.rotation.y = solid.yaw
      }
      this.scene.add(mesh)
      this.solids.push(mesh)
    }
    this.physics.addBlock({
      center: solid.center,
      size: solid.size,
      yaw: solid.yaw,
      fixed: true,
      invisible: solid.invisible,
    })
  }
}
