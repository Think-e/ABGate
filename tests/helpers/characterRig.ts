import * as THREE from 'three'

import type { CharacterStateName } from '../../src/config/character'
import { REQUIRED_STATE_NAMES } from '../../src/config/character'
import type { CharacterFrameState } from '../../src/entities/character/CharacterBody'
import type { CharacterAssetFile } from '../../src/entities/character/MixamoAssets'
import { prepareMixamoRig } from '../../src/entities/character/MixamoAssets'
import { RiggedCharacterBody } from '../../src/entities/character/RiggedCharacterBody'

/**
 * Stand-ins for the loaded character GLB and the frame snapshots handed to a
 * body, so the rig and body tests run without real files.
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

/** Fields of a frame snapshot that a test can override. */
export interface FrameStateOverrides {
  readonly velocity?: THREE.Vector3
  readonly facingYaw?: number
  readonly grounded?: boolean
  readonly landingFallDistance?: number
  readonly paused?: boolean
  readonly heldBlock?: boolean
  readonly heldBlockCenter?: THREE.Vector3
}

/**
 * A frame snapshot with `overrides` applied; everything else is at rest,
 * grounded, and unpaused.
 */
export function frameState(overrides: FrameStateOverrides = {}): CharacterFrameState {
  return {
    velocity: overrides.velocity ?? new THREE.Vector3(),
    facingYaw: overrides.facingYaw ?? 0,
    grounded: overrides.grounded ?? true,
    landingFallDistance: overrides.landingFallDistance ?? 0,
    paused: overrides.paused ?? false,
    heldBlock: overrides.heldBlock ?? false,
    heldBlockCenter: overrides.heldBlockCenter ?? new THREE.Vector3(),
  }
}

/** Build a valid body around one model asset, optionally giving clips per state. */
export function makeBody(
  model: CharacterAssetFile,
  overrides: Partial<Record<CharacterStateName, THREE.AnimationClip>> = {},
): RiggedCharacterBody {
  // The model's first clip is its idle motion; overrides win per state; the
  // remaining states get silent stand-in clips. Every clip is renamed to its
  // state, so the fixtures' own clip names never matter.
  const animations = REQUIRED_STATE_NAMES.map((state) =>
    state === 'idle'
      ? (model.animations[0] ?? new THREE.AnimationClip(state, 1, []))
      : (overrides[state] ?? new THREE.AnimationClip(state, 1, [])),
  )
  for (const [index, clip] of animations.entries()) {
    clip.name = REQUIRED_STATE_NAMES[index]
  }
  return new RiggedCharacterBody(prepareMixamoRig({ object: model.object, animations }))
}
