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
  it('adds two lights, a grid, and five solids to the scene', () => {
    const { scene } = buildWorld()

    expect(scene.children).toHaveLength(8)
    expect(scene.children.filter((child) => child instanceof THREE.Light)).toHaveLength(2)
    expect(scene.children.filter((child) => child instanceof THREE.GridHelper)).toHaveLength(1)
    expect(solidMeshes(scene)).toHaveLength(5)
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

    const result = physics.moveCharacter(
      position,
      new THREE.Vector3(0, -1, 0),
      1 / 60,
      new THREE.Vector3(0.5, 1.1, 0.5),
    )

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
