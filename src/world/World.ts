import * as THREE from 'three'
import type { Engine } from '../core/Engine'
import type { PhysicsWorld } from '../systems/Physics'
import { BlockRenderer } from './BlockRenderer'

const SKY_COLOR = 0x87ceeb
const GROUND_COLOR = 0x8fb573
const OBSTACLE_COLOR = 0xb08e5a
const WALL_COLOR = 0xcc6b5a
const BRIDGE_COLOR = 0x6f9fc8

/** Level solid: a block's spec plus whether it renders and is player-operable. */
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

// Invisible colliders enclosing the whole world so neither the player nor any
// block can escape, even through the trench. The shell is partitioned around
// the level solids so no two colliders overlap:
// - four side walls from the ground's top face (y = 0) up to the ceiling,
// - two plugs sealing the trench ends (the trench cuts through the ground, so
//   the side walls and the skirts below it both have a gap there),
// - below-ground skirts from the air floor up to the ground's underside
//   (y = -1), skipping the trench span,
// - an air floor just below the pit floor's underside and an air ceiling
//   overhead.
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
  // Trench end plugs: y ∈ [-2.5, 0], flush with the pit floor, the ground
  // slabs, and the side walls.
  {
    center: new THREE.Vector3(24.5, -1.25, -8.5),
    size: new THREE.Vector3(1, 2.5, 5),
    invisible: true,
  },
  {
    center: new THREE.Vector3(-24.5, -1.25, -8.5),
    size: new THREE.Vector3(1, 2.5, 5),
    invisible: true,
  },
]

const AIR_SKIRT_BOTTOM = -3.5
const AIR_SKIRT_TOP = -1
const AIR_SKIRT_HEIGHT = AIR_SKIRT_TOP - AIR_SKIRT_BOTTOM
const AIR_SKIRT_MID_Y = (AIR_SKIRT_BOTTOM + AIR_SKIRT_TOP) / 2
// East and west skirts split around the trench span z ∈ [-11, -6].
const AIR_SKIRTS: readonly SolidSpec[] = [
  {
    center: new THREE.Vector3(0, AIR_SKIRT_MID_Y, -24.5),
    size: new THREE.Vector3(50, AIR_SKIRT_HEIGHT, 1),
    invisible: true,
  },
  {
    center: new THREE.Vector3(0, AIR_SKIRT_MID_Y, 24.5),
    size: new THREE.Vector3(50, AIR_SKIRT_HEIGHT, 1),
    invisible: true,
  },
  {
    center: new THREE.Vector3(24.5, AIR_SKIRT_MID_Y, -17.5),
    size: new THREE.Vector3(1, AIR_SKIRT_HEIGHT, 13),
    invisible: true,
  },
  {
    center: new THREE.Vector3(24.5, AIR_SKIRT_MID_Y, 9),
    size: new THREE.Vector3(1, AIR_SKIRT_HEIGHT, 30),
    invisible: true,
  },
  {
    center: new THREE.Vector3(-24.5, AIR_SKIRT_MID_Y, -17.5),
    size: new THREE.Vector3(1, AIR_SKIRT_HEIGHT, 13),
    invisible: true,
  },
  {
    center: new THREE.Vector3(-24.5, AIR_SKIRT_MID_Y, 9),
    size: new THREE.Vector3(1, AIR_SKIRT_HEIGHT, 30),
    invisible: true,
  },
]

const AIR_FLOOR: SolidSpec = {
  // Top face sits a hair below the pit floor's underside: face-flush contact
  // would read as support in checkInvariants, and the pit floor (added first)
  // would then be missing that relation.
  center: new THREE.Vector3(0, AIR_SKIRT_BOTTOM - 0.6, 0),
  size: new THREE.Vector3(50, 1, 50),
  invisible: true,
}
const AIR_CEILING: SolidSpec = {
  center: new THREE.Vector3(0, AIR_WALL_HEIGHT + 0.5, 0),
  size: new THREE.Vector3(50, 1, 50),
  invisible: true,
}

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
 * visible ones register with the block renderer, which draws them as
 * instanced groups. dispose() removes the level from the scene and disposes
 * the block renderer (including one injected through the constructor); the
 * blocks stay registered in the physics world.
 */
export class World {
  private readonly scene: THREE.Scene
  private readonly physics: PhysicsWorld
  readonly blockRenderer: BlockRenderer
  private readonly lights: THREE.Light[] = []
  private readonly grid: THREE.GridHelper
  private isDisposed = false

  /**
   * Populate the scene with lights and level solids, register their blocks,
   * and hand the visible ones to the block renderer.
   * @param engine The engine providing the frame loop for the block renderer.
   * @param scene The scene to add level geometry to.
   * @param physics The collision world receiving the static blocks.
   * @param blockRenderer The renderer drawing the visible blocks. Created on
   *   demand when omitted, and always disposed together with the world.
   */
  constructor(
    engine: Engine,
    scene: THREE.Scene,
    physics: PhysicsWorld,
    blockRenderer?: BlockRenderer,
  ) {
    this.scene = scene
    this.physics = physics
    this.blockRenderer = blockRenderer ?? new BlockRenderer(engine, scene)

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
    for (const wall of [...AIR_WALLS, ...AIR_SKIRTS, AIR_FLOOR, AIR_CEILING]) {
      this.addSolid(wall)
    }
  }

  /** Remove the level from the scene, dispose the block renderer, and clear the sky. */
  dispose(): void {
    if (this.isDisposed) return

    this.blockRenderer.dispose()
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

  /** Register a solid as a physics block and as a visible rendering instance. */
  private addSolid(solid: SolidSpec, color?: number): void {
    const block = this.physics.addBlock({
      center: solid.center,
      size: solid.size,
      yaw: solid.yaw,
      fixed: !solid.movable,
      invisible: solid.invisible,
    })

    if (!solid.invisible) {
      this.blockRenderer.register(block, color ?? 0xffffff)
    }
  }
}
