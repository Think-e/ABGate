import * as THREE from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'

import type { CharacterStateName } from '../../config/character'
import { characterConfig } from '../../config/character'
import { REQUIRED_STATE_NAMES } from '../../config/character'
import type { CharacterBody } from './CharacterBody'
import type { CharacterRig } from './RiggedCharacterBody'
import { RiggedCharacterBody } from './RiggedCharacterBody'

/**
 * One loaded character asset: a model hierarchy plus the named clips that
 * drive it. The merged GLB (built from the Mixamo FBX downloads by
 * `tools/export_character_glb.py`) carries one skinned model and one clip per
 * state name; this is also the shape the tests fake.
 */
export interface CharacterAssetFile {
  readonly object: THREE.Group
  readonly animations: THREE.AnimationClip[]
}

/**
 * Turn one loaded GLB — the skinned model plus the eight state clips merged
 * from the Mixamo downloads — into a rig. Throws with a precise reason when
 * the asset cannot drive one model, so the caller keeps the capsule fallback
 * instead of a broken character.
 *
 * Everything that knows where the character asset comes from lives here: the
 * body that plays the rig (`RiggedCharacterBody`) only sees a
 * `CharacterRig`.
 */
export function prepareMixamoRig(asset: CharacterAssetFile): CharacterRig {
  const root = asset.object

  let hasSkin = false
  const boneNames = new Set<string>()
  root.traverse((node) => {
    if (node instanceof THREE.Mesh) {
      hasSkin = true
    } else if (node instanceof THREE.Bone) {
      boneNames.add(node.name)
    }
  })
  if (!hasSkin) {
    throw new Error(
      'character asset carries no skinned mesh; rebuild the GLB from an idle.fbx downloaded with With Skin',
    )
  }

  const clips = new Map<CharacterStateName, THREE.AnimationClip>()
  const byName = new Map(asset.animations.map((clip) => [clip.name, clip]))
  for (const state of REQUIRED_STATE_NAMES) {
    const clip = byName.get(state)
    if (!clip) {
      throw new Error(
        `character asset is missing the ${state} animation; rebuild the GLB with all eight downloads`,
      )
    }
    // One shared clip per state; renaming puts the state name into errors and
    // debugging (the mixer binds by node name, not clip name).
    clip.name = state
    clips.set(state, clip)
    // The clip must target this skeleton, or the model would stand frozen.
    const missing = unreachableTrackNodes(clip, boneNames)
    if (missing.length > 0) {
      throw new Error(
        `the ${state} animation targets bones the skeleton does not have: ` +
          `${missing.join(', ')}; the GLB must come from one Mixamo character`,
      )
    }
  }

  // Mixamo's In Place zeroes X/Z root motion only, so a clip may still carry a
  // baked vertical lift on the hips track. Clamp upward lift to frame 0's
  // standing height (keeping the downward push-off crouch) so physics alone
  // drives jump height and transitions into `air` / `landing` do not pop
  // vertically. The current GLB's jump clip has none (its hips never rise above
  // frame 0), so nothing is clamped; the guard stays for other clips.
  clampUpwardRootLift(clips.get('jump')!)

  return { object: normalize(root), clips }
}

/**
 * Scale the model to the collision cylinder's height, put the feet on the
 * cylinder's bottom (halfHeight below the player root's center — the root
 * tracks the cylinder's center, not its feet), and turn the front toward the
 * character's facing. Returns the root that the body mounts under the
 * player's transform.
 */
function normalize(root: THREE.Group): THREE.Group {
  root.updateMatrixWorld(true)
  // The bind-pose box is what the geometry says, independent of units: Mixamo
  // FBX is often authored in centimeters.
  const box = new THREE.Box3().setFromObject(root)
  const size = box.getSize(new THREE.Vector3())
  const scale = characterConfig.targetHeight / size.y
  root.scale.setScalar(scale)
  root.position.y = characterConfig.feetLocalY - box.min.y * scale + characterConfig.groundOffset
  root.rotation.y = characterConfig.facingYawOffset
  root.updateMatrixWorld(true)

  // Skinned meshes cull against the static bind-pose sphere, so a jumping or
  // running character would pop out of view; shadows stay enabled as before.
  root.traverse((node) => {
    if (node instanceof THREE.Mesh) {
      node.frustumCulled = false
      node.castShadow = true
      node.receiveShadow = true
    }
  })
  return root
}

/** Track-target node names of `clip` that are not in `boneNames`. */
function unreachableTrackNodes(clip: THREE.AnimationClip, boneNames: Set<string>): string[] {
  const missing = new Set<string>()
  for (const track of clip.tracks) {
    const nodeName = track.name.slice(0, track.name.lastIndexOf('.'))
    if (!boneNames.has(nodeName)) {
      missing.add(nodeName)
    }
  }
  return [...missing]
}

/**
 * Cap any upward Y lift on the root `.position` track to frame 0's height
 * while leaving downward crouch motion untouched. The root track is the first
 * `.position` track, which is the hips in Mixamo exports.
 */
function clampUpwardRootLift(clip: THREE.AnimationClip): void {
  const posTrack = clip.tracks.find((track) => track.name.endsWith('.position'))
  if (!posTrack || posTrack.values.length < 3) return

  const baselineY = posTrack.values[1]
  for (let i = 1; i < posTrack.values.length; i += 3) {
    if (posTrack.values[i] > baselineY) {
      posTrack.values[i] = baselineY
    }
  }
}

/**
 * Load the merged character GLB and build the body. Rejects when the file is
 * missing or inconsistent, leaving the caller's capsule fallback in place.
 * The GLB is merged from the eight FBX downloads in `assets/models/character/`
 * by `tools/export_character_glb.py` (Blender headless).
 */
export async function loadCharacter(baseUrl = characterConfig.baseUrl): Promise<CharacterBody> {
  const gltf = await new GLTFLoader().loadAsync(baseUrl + characterConfig.glbFile)
  return new RiggedCharacterBody(
    prepareMixamoRig({ object: gltf.scene, animations: gltf.animations }),
  )
}
