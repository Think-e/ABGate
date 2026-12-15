import * as THREE from 'three'
import type { FbxRoot } from '../../src/entities/character/MixamoAssets'

/**
 * Stand-ins for the parsed Mixamo downloads, so the rig and body tests run
 * without real files.
 */

/** A stand-in "model" root: a 4 m tall box on the ground plus one named bone. */
export function makeModelRoot(clips: THREE.AnimationClip[]): FbxRoot {
  const root = new THREE.Group() as FbxRoot
  // Bounding box spans y ∈ [0, 4], feet on the ground plane.
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(1, 4, 1))
  mesh.position.y = 2
  root.add(mesh)

  const bone = new THREE.Bone()
  bone.name = 'Hips'
  root.add(bone)
  root.animations = clips
  return root
}

/** A skeleton-only stand-in, like the Without Skin downloads. */
export function makeClipRoot(name: string, tracks: THREE.KeyframeTrack[] = []): FbxRoot {
  const root = new THREE.Group() as FbxRoot
  root.animations = [new THREE.AnimationClip(name, 1, tracks)]
  return root
}

/** A one-second clip that lifts the `Hips` bone by one meter. */
export function hipsLiftClip(): THREE.AnimationClip {
  return new THREE.AnimationClip('mixamo.com', 1, [
    new THREE.VectorKeyframeTrack('Hips.position', [0, 1], [0, 1, 0, 0, 2, 0]),
  ])
}
