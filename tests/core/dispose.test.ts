import * as THREE from 'three'
import { describe, expect, it, vi } from 'vitest'

import { disposeObject3D } from '../../src/core/dispose'

describe('disposeObject3D', () => {
  it('releases the geometry and material of meshes and lines at any depth', () => {
    const scene = new THREE.Scene()
    const group = new THREE.Group()
    const meshGeometry = new THREE.BoxGeometry()
    const meshMaterial = new THREE.MeshBasicMaterial()
    const mesh = new THREE.Mesh(meshGeometry, meshMaterial)
    const inner = new THREE.Group()
    const lineGeometry = new THREE.EdgesGeometry(new THREE.BoxGeometry())
    const lineMaterial = new THREE.LineBasicMaterial()
    const line = new THREE.LineSegments(lineGeometry, lineMaterial)
    const light = new THREE.SpotLight()
    inner.add(line, light)
    group.add(mesh, inner)
    scene.add(group)
    const released = [
      vi.spyOn(meshGeometry, 'dispose'),
      vi.spyOn(meshMaterial, 'dispose'),
      vi.spyOn(lineGeometry, 'dispose'),
      vi.spyOn(lineMaterial, 'dispose'),
    ]
    const lightDispose = vi.spyOn(light, 'dispose')

    disposeObject3D(group)

    for (const dispose of released) {
      expect(dispose).toHaveBeenCalledTimes(1)
    }
    // Disposing frees resources only: the tree stays where it was, and a
    // light keeps its own dispose() for its shadow map.
    expect(group.parent).toBe(scene)
    expect(line.parent).toBe(inner)
    expect(lightDispose).not.toHaveBeenCalled()
  })

  it('releases a material shared by several meshes, and a material array, once', () => {
    const shared = new THREE.MeshBasicMaterial()
    const layers = [new THREE.MeshBasicMaterial(), new THREE.MeshStandardMaterial()]
    const base = new THREE.Mesh(new THREE.CylinderGeometry(), shared)
    const head = new THREE.Mesh(new THREE.CylinderGeometry(), shared)
    const layered = new THREE.Mesh(new THREE.BoxGeometry(), layers)
    const released = [shared, ...layers].map((material) => vi.spyOn(material, 'dispose'))

    disposeObject3D(base, head, layered)

    for (const dispose of released) {
      expect(dispose).toHaveBeenCalledTimes(1)
    }
  })

  it('releases the textures the materials reference, a shared one once', () => {
    const map = new THREE.Texture()
    const normalMap = new THREE.Texture()
    const skinned = new THREE.SkinnedMesh(
      new THREE.BoxGeometry(),
      new THREE.MeshStandardMaterial({ map, normalMap }),
    )
    const cloth = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial({ map }))
    const released = [map, normalMap].map((texture) => vi.spyOn(texture, 'dispose'))

    disposeObject3D(skinned, cloth)

    for (const dispose of released) {
      expect(dispose).toHaveBeenCalledTimes(1)
    }
  })
})
