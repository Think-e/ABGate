import * as THREE from 'three'
import { describe, expect, it } from 'vitest'

import { PhysicsWorld } from '../../src/systems/PhysicsWorld'
import { BlockRenderer } from '../../src/world/BlockRenderer'
import { FakeLoopHost } from '../helpers/FakeLoopHost'

describe('BlockRenderer', () => {
  it('pools visible blocks and keeps instance matrices at block poses', () => {
    const physics = new PhysicsWorld()
    const host = new FakeLoopHost()
    const renderer = new BlockRenderer(host.asEngine())
    const first = physics.addBlock({
      center: new THREE.Vector3(1, 2, 3),
      size: new THREE.Vector3(2, 4, 6),
      yaw: Math.PI / 2,
    })
    const second = physics.addBlock({
      center: new THREE.Vector3(2, 1, 4),
      size: new THREE.Vector3(1, 2, 3),
      invisible: false,
    })
    const third = physics.addBlock({
      center: new THREE.Vector3(3, 1, 5),
      size: new THREE.Vector3(2, 2, 2),
    })
    const fourth = physics.addBlock({
      center: new THREE.Vector3(4, 1, 6),
      size: new THREE.Vector3(3, 3, 3),
    })
    renderer.register(first, 0xff0000)
    renderer.register(second, 0xff0000)
    renderer.register(third, 0xff0000)
    renderer.register(fourth, 0xff0000)

    expect(renderer.instanceCount).toBe(4)
    expect(renderer.groupCount).toBe(1)
    expect(renderer.instancedMeshes).toHaveLength(1)
    const mesh = renderer.instancedMeshes[0]
    expect(mesh.count).toBe(4)
    expect(mesh.instanceMatrix.count).toBeGreaterThanOrEqual(mesh.count)

    const matrix = new THREE.Matrix4()
    const position = new THREE.Vector3()
    const quaternion = new THREE.Quaternion()
    const scale = new THREE.Vector3()
    for (const [index, expectedPosition] of [
      [0, [1, 2, 3]],
      [1, [2, 1, 4]],
      [2, [3, 1, 5]],
      [3, [4, 1, 6]],
    ] as const) {
      mesh.getMatrixAt(index, matrix)
      matrix.decompose(position, quaternion, scale)
      expect(position.toArray()).toEqual(expectedPosition)
    }
    expect(scale.toArray()).toEqual([3, 3, 3])
  })

  it('updates a moved block and dispose empties the scene', () => {
    const physics = new PhysicsWorld()
    const host = new FakeLoopHost()
    const scene = host.getScene()
    const renderer = new BlockRenderer(host.asEngine())
    // The renderer does not subscribe to the loop itself: the composition
    // root's per-frame pipeline calls sync(), which the test stands in for.
    host.onUpdate(() => renderer.update())
    const block = physics.addBlock({
      center: new THREE.Vector3(0, 1, 0),
      size: new THREE.Vector3(1, 1, 1),
      // Fixed: this test exercises the renderer, and a simulated block would
      // start falling with no ground under it.
      fixed: true,
    })
    renderer.register(block, 0x123456)

    physics.setPose(block, new THREE.Vector3(5, 3, -2), new THREE.Vector3(2, 2, 2), Math.PI / 4)
    host.render(0)

    const mesh = renderer.instancedMeshes[0]
    const matrix = new THREE.Matrix4()
    mesh.getMatrixAt(0, matrix)
    const position = new THREE.Vector3()
    const quaternion = new THREE.Quaternion()
    const scale = new THREE.Vector3()
    matrix.decompose(position, quaternion, scale)
    expect(position.toArray()).toEqual([5, 3, -2])
    expect(scale.x).toBeCloseTo(4)
    expect(scale.y).toBeCloseTo(4)
    expect(scale.z).toBeCloseTo(4)
    expect(mesh.boundingSphere).toBeNull()

    renderer.dispose()
    renderer.dispose()
    expect(renderer.instanceCount).toBe(0)
    expect(renderer.instancedMeshes).toHaveLength(0)
    expect(scene.children).toHaveLength(0)

    // Registering after dispose must not re-add meshes to the scene.
    renderer.register(block, 0x123456)
    expect(renderer.instanceCount).toBe(0)
    expect(scene.children).toHaveLength(0)
  })

  it('clear() removes instances while keeping the renderer usable for new blocks', () => {
    const physics = new PhysicsWorld()
    const host = new FakeLoopHost()
    const scene = host.getScene()
    const renderer = new BlockRenderer(host.asEngine())
    host.onUpdate(() => renderer.update()) // as the composition root's pipeline does

    const first = physics.addBlock({
      center: new THREE.Vector3(0, 1, 0),
      size: new THREE.Vector3(1, 1, 1),
      fixed: true,
    })
    renderer.register(first, 0xaa0000)
    expect(renderer.instanceCount).toBe(1)
    expect(scene.children).toHaveLength(1)

    renderer.clear()
    expect(renderer.instanceCount).toBe(0)
    expect(renderer.groupCount).toBe(0)
    expect(scene.children).toHaveLength(0)

    const second = physics.addBlock({
      center: new THREE.Vector3(4, 2, -3),
      size: new THREE.Vector3(2, 2, 2),
      fixed: true,
    })
    renderer.register(second, 0x00aa00)
    host.render(1)
    expect(renderer.instanceCount).toBe(1)
    expect(scene.children).toHaveLength(1)

    renderer.dispose()
  })

  it('gives every material its surface texture and releases each map once on dispose', () => {
    const physics = new PhysicsWorld()
    const host = new FakeLoopHost()
    const renderer = new BlockRenderer(host.asEngine())
    const first = physics.addBlock({
      center: new THREE.Vector3(0, 1, 0),
      size: new THREE.Vector3(1, 1, 1),
      fixed: true,
    })
    renderer.register(first, 0x123456)

    const blockMap = new THREE.Texture()
    const groundMap = new THREE.Texture()
    const releases = new Map<THREE.Texture, number>()
    for (const texture of [blockMap, groundMap]) {
      releases.set(texture, 0)
      texture.addEventListener('dispose', () => {
        releases.set(texture, releases.get(texture)! + 1)
      })
    }
    // A material made before the textures arrived picks its own surface's map
    // up and compiles again; `needsUpdate` is write-only in three, the
    // version is what it bumps.
    const existing = renderer.instancedMeshes[0].material as THREE.MeshStandardMaterial
    const versionBefore = existing.version
    renderer.setTextures({ block: blockMap, ground: groundMap })
    expect(existing.map).toBe(blockMap)
    expect(existing.version).toBe(versionBefore + 1)

    // Ones made after carry their surface's map from the start: a ground
    // block reads the ground map even in the same color, and pools apart from
    // the sandstone block beside it.
    const second = physics.addBlock({
      center: new THREE.Vector3(4, 2, -3),
      size: new THREE.Vector3(2, 2, 2),
      fixed: true,
    })
    renderer.register(second, 0x00aa00)
    const created = renderer.instancedMeshes[1].material as THREE.MeshStandardMaterial
    expect(created.map).toBe(blockMap)
    const ground = physics.addBlock({
      center: new THREE.Vector3(4, 0.5, -8),
      size: new THREE.Vector3(6, 1, 6),
      fixed: true,
    })
    renderer.register(ground, 0x00aa00, 'ground')
    const groundMaterial = renderer.instancedMeshes[2].material as THREE.MeshStandardMaterial
    expect(groundMaterial.map).toBe(groundMap)
    expect(renderer.groupCount).toBe(3)

    // All store front faces into the shadow maps: at a shadow boundary
    // hugging a block base the back-face depth's occlusion margin shrinks to
    // zero and the PCF disk bleeds lit samples into the contact (see
    // BlockRenderer.material).
    expect(existing.shadowSide).toBe(THREE.FrontSide)
    expect(created.shadowSide).toBe(THREE.FrontSide)
    expect(groundMaterial.shadowSide).toBe(THREE.FrontSide)

    renderer.dispose()
    renderer.dispose()
    expect(releases.get(blockMap)).toBe(1)
    expect(releases.get(groundMap)).toBe(1)
  })
})
