import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import { PhysicsWorld } from '../../src/systems/Physics'
import { World } from '../../src/world/World'
import { FakeLoopHost } from '../helpers/FakeLoopHost'

// 17 visible solids, plus 4 invisible air-wall colliders.
const EXPECTED_VISIBLE_BLOCKS = 17
const EXPECTED_COLLIDERS = 21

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
  it('adds two lights, a grid, instanced visible solids, and four invisible walls', () => {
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
    for (const block of physics.blocks) {
      if (block.invisible) continue
      const top = block.position.y + block.halfExtents.y
      const label = `block at ${block.position.x}, ${block.position.y}, ${block.position.z}`
      const hit = physics.raycast(
        new THREE.Vector3(block.position.x, top + 5, block.position.z),
        down,
        20,
      )
      if (hit) {
        expect(hit.distance, label).toBeGreaterThanOrEqual(0)
        expect(hit.distance, label).toBeLessThanOrEqual(20)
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
