import * as THREE from 'three'
import type { Engine } from '../core/Engine'
import type { Block } from '../systems/Blocks'
import type { PhysicsWorld } from '../systems/Physics'

const SKY_COLOR = 0x87ceeb
const GROUND_COLOR = 0x8fb573
const OBSTACLE_COLOR = 0xb08e5a
const WALL_COLOR = 0xcc6b5a
const BRIDGE_COLOR = 0x6f9fc8

/** Level solid: a block's spec plus whether it renders a box mesh and is operable. */
interface SolidSpec {
  readonly center: THREE.Vector3
  readonly size: THREE.Vector3
  readonly yaw?: number
  /** Colliders only: registered in the physics world but never rendered. */
  readonly invisible?: boolean
  /** Player-operable blocks (the default for movable props is set explicitly). */
  readonly movable?: boolean
}

// The course runs along -Z from the spawn. A 5 m trench splits the ground
// across the path at z ∈ [-11, -6]; the pit floor sits 2.5 m down, so the
// player (head at -0.25) fits under the bridge plank hanging over the trench.
// The drop is too tall to jump back out — falling in means no way out until a
// respawn.
const GROUND_SOUTH: SolidSpec = {
  center: new THREE.Vector3(0, -0.5, 9.5),
  size: new THREE.Vector3(50, 1, 31),
}
const GROUND_NORTH: SolidSpec = {
  center: new THREE.Vector3(0, -0.5, -18),
  size: new THREE.Vector3(50, 1, 14),
}
const PIT_FLOOR: SolidSpec = {
  center: new THREE.Vector3(0, -3, -8.5),
  size: new THREE.Vector3(50, 1, 5),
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

// Fixed obstacles. The 30° slab sits clear of the step; its 0.8 m top is
// reachable with a jump.
const STEP: SolidSpec = {
  center: new THREE.Vector3(0, 0.2, -4),
  size: new THREE.Vector3(2, 0.4, 1),
}
const BLOCK: SolidSpec = {
  center: new THREE.Vector3(-2.5, 0.5, -3),
  size: new THREE.Vector3(2, 1, 2),
}
const WALL: SolidSpec = { center: new THREE.Vector3(0, 1, -13), size: new THREE.Vector3(4, 2, 1) }
const PLATFORM: SolidSpec = {
  center: new THREE.Vector3(-6, 0.5, -3.5),
  size: new THREE.Vector3(3, 1, 3),
}
const SLAB: SolidSpec = {
  center: new THREE.Vector3(3.5, 0.4, -2.5),
  size: new THREE.Vector3(4, 0.8, 1.5),
  yaw: Math.PI / 6,
}

// Movable props: two stacks, a 2×2 wall of crates, and a bridge plank hanging
// over the trench's south edge. Stretching the plank 2.5 m reaches the north
// side and completes the crossing.
const BRIDGE: SolidSpec = {
  center: new THREE.Vector3(2, 0.5, -7.5),
  size: new THREE.Vector3(1.5, 1, 4),
  movable: true,
}
const STACK_A: readonly SolidSpec[] = [
  { center: new THREE.Vector3(-2.5, 0.5, 3), size: new THREE.Vector3(1.5, 1, 1.5), movable: true },
  { center: new THREE.Vector3(-2.5, 1.5, 3), size: new THREE.Vector3(1.5, 1, 1.5), movable: true },
]
const STACK_B: readonly SolidSpec[] = [
  { center: new THREE.Vector3(-5, 0.5, -15), size: new THREE.Vector3(1.5, 1, 1.5), movable: true },
  { center: new THREE.Vector3(-5, 1.5, -15), size: new THREE.Vector3(1.5, 1, 1.5), movable: true },
]
const CRATE_WALL: readonly SolidSpec[] = [
  { center: new THREE.Vector3(3, 0.5, -14), size: new THREE.Vector3(1.5, 1, 1.5), movable: true },
  { center: new THREE.Vector3(4.5, 0.5, -14), size: new THREE.Vector3(1.5, 1, 1.5), movable: true },
  { center: new THREE.Vector3(3, 1.5, -14), size: new THREE.Vector3(1.5, 1, 1.5), movable: true },
  { center: new THREE.Vector3(4.5, 1.5, -14), size: new THREE.Vector3(1.5, 1, 1.5), movable: true },
]

/**
 * Builds the level: sky, lights, ground with a trench, air walls, fixed
 * obstacles, and movable blocks. Every solid registers a physics block;
 * visible ones also add a unit box mesh whose pose follows the block each
 * frame (blocks can fall or be stretched). dispose() removes the level from
 * the scene, releases its GPU resources, and stops the sync; the blocks stay
 * registered in the physics world.
 */
export class World {
  private readonly engine: Engine
  private readonly scene: THREE.Scene
  private readonly physics: PhysicsWorld
  private readonly boxGeometry = new THREE.BoxGeometry(1, 1, 1)
  private readonly solidMeshes: Array<{ mesh: THREE.Mesh; block: Block }> = []
  private readonly lights: THREE.Light[] = []
  private readonly grid: THREE.GridHelper
  // Shared per-color materials, so same-colored solids reference one instance.
  private readonly materials = new Map<number, THREE.MeshStandardMaterial>()
  private readonly unsubscribeUpdate: () => void
  private isDisposed = false

  /**
   * Populate the scene with lights and static solids, register their blocks,
   * and start the per-frame mesh sync.
   * @param engine The engine providing the scene updates and the blend fraction.
   * @param scene The scene to add level geometry to.
   * @param physics The collision world receiving the static blocks.
   */
  constructor(engine: Engine, scene: THREE.Scene, physics: PhysicsWorld) {
    this.engine = engine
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

    this.addSolid(GROUND_SOUTH, GROUND_COLOR)
    this.addSolid(GROUND_NORTH, GROUND_COLOR)
    this.addSolid(PIT_FLOOR, GROUND_COLOR)
    this.addSolid(STEP, OBSTACLE_COLOR)
    this.addSolid(BLOCK, OBSTACLE_COLOR)
    this.addSolid(WALL, WALL_COLOR)
    this.addSolid(PLATFORM, OBSTACLE_COLOR)
    this.addSolid(SLAB, OBSTACLE_COLOR)
    this.addSolid(BRIDGE, BRIDGE_COLOR)
    for (const solid of [...STACK_A, ...STACK_B, ...CRATE_WALL]) {
      this.addSolid(solid, OBSTACLE_COLOR)
    }
    for (const wall of AIR_WALLS) {
      this.addSolid(wall)
    }

    this.unsubscribeUpdate = engine.onUpdate(() => this.syncMeshes())
  }

  /** Remove the level from the scene, release its GPU resources, and clear the sky. */
  dispose(): void {
    if (this.isDisposed) return

    this.unsubscribeUpdate()
    for (const entry of this.solidMeshes) {
      entry.mesh.removeFromParent()
    }
    this.solidMeshes.length = 0
    this.boxGeometry.dispose()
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

  /**
   * Register a solid as a physics block, plus a unit box mesh (unless the
   * solid is invisible) scaled to the block's size and moved with it.
   */
  private addSolid(solid: SolidSpec, color?: number): void {
    const block = this.physics.addBlock({
      center: solid.center,
      size: solid.size,
      yaw: solid.yaw,
      fixed: !solid.movable,
      invisible: solid.invisible,
    })

    if (!solid.invisible) {
      const mesh = new THREE.Mesh(this.boxGeometry, this.material(color ?? 0))
      mesh.position.copy(solid.center)
      if (solid.yaw !== undefined) {
        mesh.rotation.y = solid.yaw
      }
      mesh.scale.copy(solid.size)
      this.scene.add(mesh)
      this.solidMeshes.push({ mesh, block })
    }
  }

  /** Blend each mesh between its block's last two simulation poses. */
  private syncMeshes(): void {
    if (this.isDisposed) return

    const alpha = this.engine.fixedAlpha
    for (const { mesh, block } of this.solidMeshes) {
      mesh.position.lerpVectors(block.previousPosition, block.position, alpha)
      mesh.rotation.y = block.yaw
      mesh.scale.set(block.halfExtents.x * 2, block.halfExtents.y * 2, block.halfExtents.z * 2)
    }
  }
}
