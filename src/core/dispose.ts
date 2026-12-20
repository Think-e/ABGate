import * as THREE from 'three'

/**
 * Release the GPU resources that `objects` and everything below them hold:
 * every geometry, every material (a mesh may carry an array of them), and
 * every texture those materials reference — each once, even where meshes share
 * it. Disposing only frees the resources: the objects stay where they are in
 * the scene, so a caller that also wants them gone removes them from their
 * parent first. Lights are not covered; a light releases its shadow map
 * through its own `dispose()`.
 */
export function disposeObject3D(...objects: THREE.Object3D[]): void {
  const geometries = new Set<THREE.BufferGeometry>()
  const materials = new Set<THREE.Material>()
  const textures = new Set<THREE.Texture>()
  for (const object of objects) {
    object.traverse((node) => {
      if (
        node instanceof THREE.Mesh ||
        node instanceof THREE.Line ||
        node instanceof THREE.Points
      ) {
        geometries.add(node.geometry)
        for (const material of [node.material].flat()) {
          materials.add(material)
          for (const value of Object.values(material)) {
            if (value instanceof THREE.Texture) {
              textures.add(value)
            }
          }
        }
      }
    })
  }
  for (const geometry of geometries) geometry.dispose()
  for (const material of materials) material.dispose()
  for (const texture of textures) texture.dispose()
}
