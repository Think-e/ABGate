import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import { PhysicsWorld } from '../../src/systems/Physics'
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
  it('adds two lights, a grid, instanced visible solids, and fourteen invisible boundary colliders', () => {
    const { scene, physics } = buildWorld()

    const meshes = instancedMeshes(scene)
    const instanceCount = meshes.reduce((sum, mesh) => sum + mesh.count, 0)
    expect(instanceCount).toBe(EXPECTED_VISIBLE_BLOCKS)
    expect(physics.blockCount).toBe(EXPECTED_COLLIDERS)
    expect(scene.children.filter((child) => child instanceof THREE.Light)).toHaveLength(2)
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
    const { host, scene, world } = buildWorld()

    world.dispose()
    world.dispose()

    expect(scene.children).toHaveLength(0)
    expect(scene.background).toBeNull()
    expect(host.subscriberCount).toBe(0)
  })
})
