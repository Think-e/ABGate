import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import { LEVELS } from '../../src/levels'
import { PhysicsWorld } from '../../src/systems/Physics'
import { buildBoundaryWalls, isInsideGoal, toVector3 } from '../../src/world/LevelData'
import type { LevelData } from '../../src/world/LevelData'
import { World } from '../../src/world/World'
import { FakeLoopHost } from '../helpers/FakeLoopHost'

// 17 visible solids, plus 14 invisible colliders enclosing the world: 4 side
// air walls, 2 trench end plugs, 6 below-ground skirts, an air floor, and an
// air ceiling.
const EXPECTED_VISIBLE_BLOCKS = 17
const EXPECTED_COLLIDERS = 31

function buildWorld() {
  const scene = new THREE.Scene()
  const physics = new PhysicsWorld()
  const host = new FakeLoopHost()
  const world = new World(host.asEngine(), scene, physics)
  return { host, scene, physics, world }
}

function instancedMeshes(scene: THREE.Scene): THREE.InstancedMesh[] {
  return scene.children.filter(
    (child): child is THREE.InstancedMesh => child instanceof THREE.InstancedMesh,
  )
}

describe('World', () => {
  it('adds two base lights and two searchlights, a grid, instanced visible solids, and fourteen invisible boundary colliders', () => {
    const { scene, physics } = buildWorld()

    const meshes = instancedMeshes(scene)
    const instanceCount = meshes.reduce((sum, mesh) => sum + mesh.count, 0)
    expect(instanceCount).toBe(EXPECTED_VISIBLE_BLOCKS)
    expect(physics.blockCount).toBe(EXPECTED_COLLIDERS)
    const lights = scene.children.filter((child) => child instanceof THREE.Light)
    expect(lights).toHaveLength(4) // ambient + directional + two searchlight spots
    const spots = lights.filter((light) => light instanceof THREE.SpotLight)
    expect(spots).toHaveLength(2)
    expect(spots.every((light) => light.castShadow)).toBe(true)
    // The sun (directional) casts over the whole level: its ortho shadow
    // frustum spans the arena's xz half-diagonal.
    const directional = lights.find(
      (light): light is THREE.DirectionalLight => light instanceof THREE.DirectionalLight,
    )
    expect(directional!.castShadow).toBe(true)
    expect(directional!.shadow.camera.right).toBeGreaterThan(25)
    expect(directional!.shadow.camera.far).toBeGreaterThan(20)
    // Same zero-bias rule as the searchlights: no light leak at contacts.
    expect(directional!.shadow.bias).toBe(0)
    expect(directional!.shadow.normalBias).toBe(0)
    expect(scene.children.filter((child) => child instanceof THREE.GridHelper)).toHaveLength(1)
    expect(meshes.length).toBeGreaterThan(0)
    // Invisible air walls exist only as colliders: a ray aimed -z from inside
    // the arena hits the north wall's inner face 1 m away, and a ray fired
    // outward from beyond the boundary hits nothing.
    expect(
      physics.raycast(new THREE.Vector3(0, 5, -23), new THREE.Vector3(0, 0, -1), 20)?.distance,
    ).toBeCloseTo(1)
    expect(
      physics.raycast(new THREE.Vector3(0, 5, -30), new THREE.Vector3(0, 0, -1), 20),
    ).toBeNull()
  })

  it('loads the level fully supported and free of overlaps', () => {
    const { physics } = buildWorld()

    expect(physics.checkInvariants()).toEqual([])
  })

  it("registers colliders whose tops sit at each visible block's top face", () => {
    const { physics } = buildWorld()
    const down = new THREE.Vector3(0, -1, 0)
    const blocks = [...physics.blocks]
    for (const block of blocks) {
      if (block.invisible) continue
      const top = block.position.y + block.halfExtents.y
      const label = `block at ${block.position.x}, ${block.position.y}, ${block.position.z}`
      // A stack mate resting flush on top of the block hides its top face from
      // a downward ray; the first hit then lands on the covering block, whose
      // top still sits at or above the covered block's top face.
      const covered = blocks.some(
        (other) =>
          other !== block &&
          other.aabb.min.x <= block.position.x &&
          block.position.x <= other.aabb.max.x &&
          other.aabb.min.z <= block.position.z &&
          block.position.z <= other.aabb.max.z &&
          other.aabb.min.y < top + 5 &&
          other.aabb.max.y > top,
      )
      const hit = physics.raycast(
        new THREE.Vector3(block.position.x, top + 5, block.position.z),
        down,
        20,
      )
      if (covered) {
        expect(hit, label).not.toBeNull()
        expect(hit?.distance, label).toBeLessThanOrEqual(5)
      } else {
        expect(hit?.block, label).toBe(block)
        expect(hit?.distance, label).toBeCloseTo(5)
      }
    }
  })

  it('supports the player at the spawn point', () => {
    const { physics } = buildWorld()
    const position = new THREE.Vector3(0, 1.15, 0)

    const result = physics.moveCharacter(position, new THREE.Vector3(0, -1, 0), 1 / 60, {
      radius: 0.5,
      halfHeight: 1.1,
    })

    expect(result.grounded).toBe(true)
    expect(position.y).toBeCloseTo(1.15)
  })

  it('dispose() empties the scene, unsubscribes, and is safe to repeat', () => {
    const { host, scene, physics, world } = buildWorld()

    world.dispose()
    world.dispose()

    expect(scene.children).toHaveLength(0)
    expect(scene.background).toBeNull()
    expect(physics.blockCount).toBe(0)
    expect(world.currentLevel).toBeNull()
    expect(host.subscriberCount).toBe(0)
  })

  it('load() switches cleanly between levels with auto-generated bounds and goal markers', () => {
    const { scene, physics, world } = buildWorld()
    const customLevel: LevelData = {
      id: 'custom-test',
      name: 'Custom',
      spawn: { position: [0, 1.15, 4], yaw: 0 },
      goal: { center: [0, 1.5, -4], size: [3, 3, 3] },
      fallDeathY: -10,
      environment: {
        skyColor: 0x0b1020,
        ambientColor: 0x405070,
        ambientIntensity: 0.25,
        directionalColor: 0x88aadd,
        directionalIntensity: 0.3,
        directionalPosition: [2, 8, 4],
      },
      bounds: { minX: -10, maxX: 10, minZ: -10, maxZ: 10, minY: -2, maxY: 12 },
      blocks: [
        { center: [0, -0.5, 0], size: [20, 1, 20], color: 0x334455 },
        { center: [0, 0.5, 0], size: [2, 1, 2], movable: true, color: 0x998877 },
      ],
      searchlights: [],
    }

    world.load(customLevel)

    expect(world.currentLevel).toBe(customLevel)
    // 2 visible blocks + 5 generated boundary walls (4 sides + ceiling).
    expect(physics.blockCount).toBe(7)
    expect(world.blockRenderer.instanceCount).toBe(2)
    expect(scene.children.filter((child) => child instanceof THREE.GridHelper)).toHaveLength(0)
    expect(physics.checkInvariants()).toEqual([])

    // Unload clears scene and physics, while keeping the world reusable.
    world.unload()
    expect(physics.blockCount).toBe(0)
    expect(scene.children).toHaveLength(0)
    expect(world.currentLevel).toBeNull()

    world.load(customLevel)
    expect(physics.blockCount).toBe(7)
    expect(world.blockRenderer.instanceCount).toBe(2)
  })

  it('validates every registered level in LEVELS', () => {
    for (const level of LEVELS) {
      const scene = new THREE.Scene()
      const physics = new PhysicsWorld()
      const host = new FakeLoopHost()
      const world = new World(host.asEngine(), scene, physics, undefined, level)

      expect(physics.checkInvariants(), level.id).toEqual([])
      const pos = toVector3(level.spawn.position)
      const result = physics.moveCharacter(pos, new THREE.Vector3(0, -1, 0), 1 / 60, {
        radius: 0.5,
        halfHeight: 1.1,
      })
      expect(result.grounded, `${level.id} spawn should have support`).toBe(true)
      // Lamps stand at their initial yaw right after load: a fresh spawn must
      // open out of every beam, or the level starts as an instant damage tick.
      expect(world.searchlights.isBodyLit(pos), `${level.id} spawn should start unlit`).toBe(false)

      world.dispose()
    }
  })

  it('buildBoundaryWalls generates non-overlapping colliders including optional floor', () => {
    const physics = new PhysicsWorld()
    const walls = buildBoundaryWalls({
      minX: -12,
      maxX: 12,
      minZ: -20,
      maxZ: 10,
      minY: -2,
      maxY: 15,
      includeFloor: true,
    })
    expect(walls).toHaveLength(6)
    for (const wall of walls) {
      physics.addBlock({
        center: toVector3(wall.center),
        size: toVector3(wall.size),
        fixed: true,
        invisible: wall.invisible,
      })
    }
    expect(physics.checkInvariants()).toEqual([])
  })

  it('isInsideGoal detects cylinder overlap with the goal zone', () => {
    const goal = { center: [0, 1.5, -10] as const, size: [3, 3, 3] as const }
    expect(isInsideGoal(new THREE.Vector3(0, 1.15, -10), 0.5, 1.1, goal)).toBe(true)
    // Edge overlap within cylinder radius (goal x extends to ±1.5).
    expect(isInsideGoal(new THREE.Vector3(1.9, 1.15, -10), 0.5, 1.1, goal)).toBe(true)
    // Outside horizontally.
    expect(isInsideGoal(new THREE.Vector3(2.2, 1.15, -10), 0.5, 1.1, goal)).toBe(false)
    // Above vertically (goal y extends to 3.0; feet at 3.2).
    expect(isInsideGoal(new THREE.Vector3(0, 4.3, -10), 0.5, 1.1, goal)).toBe(false)
  })
})
