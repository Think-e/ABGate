import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import { PhysicsWorld } from '../../src/systems/Physics'
import { World } from '../../src/world/World'
import { FakeLoopHost } from '../helpers/FakeLoopHost'

// 2 lights + grid + 17 visible solids (8 fixed + 9 movable). The 4 air walls
// are invisible and add no meshes.
const EXPECTED_MESHES = 17

function buildWorld() {
  const scene = new THREE.Scene()
  const physics = new PhysicsWorld()
  const host = new FakeLoopHost()
  const world = new World(host.asEngine(), scene, physics)
  return { host, scene, physics, world }
}

function solidMeshes(scene: THREE.Scene): THREE.Mesh[] {
  return scene.children.filter((child): child is THREE.Mesh => child instanceof THREE.Mesh)
}

describe('World', () => {
  it('adds two lights, a grid, seventeen visible solids, and four invisible walls', () => {
    const { scene, physics } = buildWorld()

    expect(scene.children).toHaveLength(2 + 1 + EXPECTED_MESHES)
    expect(scene.children.filter((child) => child instanceof THREE.Light)).toHaveLength(2)
    expect(scene.children.filter((child) => child instanceof THREE.GridHelper)).toHaveLength(1)
    expect(solidMeshes(scene)).toHaveLength(EXPECTED_MESHES)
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

  it("registers a collider whose top sits at each solid's visible top face", () => {
    const { scene, physics } = buildWorld()
    const down = new THREE.Vector3(0, -1, 0)
    const meshes = solidMeshes(scene)

    for (const mesh of meshes) {
      const top = mesh.position.y + mesh.scale.y / 2
      const occluded = meshes.some((other) => {
        if (other === mesh) {
          return false
        }
        const otherBottom = other.position.y - other.scale.y / 2
        return (
          otherBottom >= top - 1e-6 &&
          Math.abs(other.position.x - mesh.position.x) <= other.scale.x / 2 - 1e-6 &&
          Math.abs(other.position.z - mesh.position.z) <= other.scale.z / 2 - 1e-6
        )
      })
      if (occluded) {
        continue // a stacked block above catches the ray first
      }
      const label = `solid at ${mesh.position.x}, ${mesh.position.y}, ${mesh.position.z}`

      const hit = physics.raycast(
        new THREE.Vector3(mesh.position.x, top + 5, mesh.position.z),
        down,
        20,
      )

      expect(hit?.distance, label).toBeCloseTo(5)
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
