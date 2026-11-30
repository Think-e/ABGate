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
 * visible solid registers a matching physics collider.
 */
export class World {
  private readonly scene: THREE.Scene
  private readonly physics: PhysicsWorld

  /**
   * Populate the scene with lights and static solids, and register their colliders.
   * @param scene The scene to add level geometry to.
   * @param physics The collision world receiving the static colliders.
   */
  constructor(scene: THREE.Scene, physics: PhysicsWorld) {
    this.scene = scene
    this.physics = physics

    scene.background = new THREE.Color(SKY_COLOR)

    scene.add(new THREE.AmbientLight(0xffffff, 0.4))
    const directionalLight = new THREE.DirectionalLight(0xffffff, 1)
    directionalLight.position.set(5, 10, 7)
    scene.add(directionalLight)

    // Raised a hair above the ground's top face so the lines do not z-fight with it.
    const gridHelper = new THREE.GridHelper(10, 10)
    gridHelper.position.y = 0.01
    scene.add(gridHelper)

    this.addSolid(GROUND, GROUND_COLOR)
    this.addSolid(STEP, OBSTACLE_COLOR)
    this.addSolid(BLOCK, OBSTACLE_COLOR)
    this.addSolid(WALL, WALL_COLOR)
    this.addSolid(PLATFORM, OBSTACLE_COLOR)
  }

  /** Add a visible box mesh plus its static collider. */
  private addSolid(
    solid: { readonly center: THREE.Vector3; readonly size: THREE.Vector3 },
    color: number,
  ): void {
    const mesh = new THREE.Mesh(
      new THREE.BoxGeometry(solid.size.x, solid.size.y, solid.size.z),
      new THREE.MeshStandardMaterial({ color }),
    )
    mesh.position.copy(solid.center)
    this.scene.add(mesh)
    this.physics.addStaticBox(solid.center, solid.size)
  }
}
