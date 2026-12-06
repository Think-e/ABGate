import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import { PhysicsWorld } from '../../src/systems/Physics'
import { World } from '../../src/world/World'

function buildWorld() {
  const scene = new THREE.Scene()
  const physics = new PhysicsWorld()
  return { scene, physics, world: new World(scene, physics) }
}

function solidMeshes(scene: THREE.Scene): THREE.Mesh[] {
  return scene.children.filter((child): child is THREE.Mesh => child instanceof THREE.Mesh)
}

describe('World', () => {
  it('adds two lights, a grid, six visible solids, and four invisible boundary walls', () => {
    const { scene, physics } = buildWorld()

    expect(scene.children).toHaveLength(9) // 2 lights + grid + 6 visible solids
    expect(scene.children.filter((child) => child instanceof THREE.Light)).toHaveLength(2)
    expect(scene.children.filter((child) => child instanceof THREE.GridHelper)).toHaveLength(1)
    expect(solidMeshes(scene)).toHaveLength(6)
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

  it("registers a collider whose top sits at each solid's visible top face", () => {
    const { scene, physics } = buildWorld()
    const down = new THREE.Vector3(0, -1, 0)

    for (const mesh of solidMeshes(scene)) {
      mesh.geometry.computeBoundingBox()
      const top = mesh.position.y + (mesh.geometry.boundingBox?.max.y ?? 0)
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

  it('dispose() empties the scene, clears the sky, and is safe to repeat', () => {
    const { scene, world } = buildWorld()

    world.dispose()
    world.dispose()

    expect(scene.children).toHaveLength(0)
    expect(scene.background).toBeNull()
  })
})
