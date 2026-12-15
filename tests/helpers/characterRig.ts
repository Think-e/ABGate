import * as THREE from 'three'
import type { CharacterAssetFile } from '../../src/entities/character/MixamoAssets'

/**
 * Stand-in for the loaded character GLB, so the rig and body tests run
 * without real files.
 */

/** A stand-in asset: a 4 m tall box on the ground plus one named bone. */
export function makeModelAsset(clips: THREE.AnimationClip[]): CharacterAssetFile {
  const root = new THREE.Group()
  // Bounding box spans y ∈ [0, 4], feet on the ground plane.
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(1, 4, 1))
  mesh.position.y = 2
  root.add(mesh)

  const bone = new THREE.Bone()
  bone.name = 'Hips'
  root.add(bone)
  return { object: root, animations: clips }
}

/** A one-second clip that lifts the `Hips` bone by one meter. */
export function hipsLiftClip(): THREE.AnimationClip {
  return new THREE.AnimationClip('mixamo.com', 1, [
    new THREE.VectorKeyframeTrack('Hips.position', [0, 1], [0, 1, 0, 0, 2, 0]),
  ])
}
