import * as THREE from 'three'
import { FBXLoader } from 'three/examples/jsm/loaders/FBXLoader.js'
import { characterConfig } from '../../config/character'
import { REQUIRED_STATE_NAMES } from '../../config/character'
import type { CharacterStateName } from '../../config/character'
import { RiggedCharacterBody } from './RiggedCharacterBody'
import type { CharacterBody } from './CharacterBody'
import type { CharacterRig } from './RiggedCharacterBody'

/**
 * FBXLoader's result: a group with the parsed animation clips attached. The
 * field exists at runtime but is not part of the `Group` type.
 */
export interface FbxRoot extends THREE.Group {
  animations: THREE.AnimationClip[]
}

/**
 * Turn one parsed FBX root per state — the skinned model of `idle.fbx` plus
 * seven skeleton-only files, all downloaded from one Mixamo character — into
 * a rig. Throws with a precise reason when the set cannot drive one model, so
 * the caller keeps the capsule fallback instead of a broken character.
 *
 * Everything that knows the character comes from Mixamo as FBX lives here:
 * the body that plays the rig (`RiggedCharacterBody`) only sees a
 * `CharacterRig`.
 */
export function prepareMixamoRig(roots: ReadonlyMap<CharacterStateName, FbxRoot>): CharacterRig {
  const idleRoot = roots.get('idle')
  if (!idleRoot) {
    throw new Error('character assets are missing the idle root')
  }

  let hasSkin = false
  const boneNames = new Set<string>()
  idleRoot.traverse((node) => {
    if (node instanceof THREE.Mesh) {
      hasSkin = true
    } else if (node instanceof THREE.Bone) {
      boneNames.add(node.name)
    }
  })
  if (!hasSkin) {
    throw new Error('idle.fbx carries no skinned mesh; re-download it with With Skin')
  }

  const clips = new Map<CharacterStateName, THREE.AnimationClip>()
  for (const [state, root] of roots) {
    const clip = root.animations[0]
    if (!clip) {
      throw new Error(`the ${state} animation carries no clip`)
    }
    // One shared clip per state; renaming keeps mixer lookups readable.
    clip.name = state
    clips.set(state, clip)
    // The clip must target this skeleton, or the model would stand frozen.
    const missing = unreachableTrackNodes(clip, boneNames)
    if (missing.length > 0) {
      throw new Error(
        `the ${state} animation targets bones the idle skeleton does not have: ` +
          `${missing.join(', ')}; all files must come from the same Mixamo character`,
      )
    }
  }

  for (const state of REQUIRED_STATE_NAMES) {
    if (!clips.has(state)) {
      throw new Error(`character assets are missing the ${state} animation`)
    }
  }

  // Mixamo's In Place zeroes X/Z root motion only, leaving a baked vertical
  // jump lift on the hips track. Clamp upward lift to frame 0's standing height
  // (keeping the downward push-off crouch) so physics alone drives jump height
  // and transitions into `air` / `landing` do not pop vertically.
  clampUpwardRootLift(clips.get('jump')!)

  return { object: normalize(idleRoot), clips }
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
 * while leaving downward crouch motion untouched.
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
 * Load the eight character FBX files concurrently and build the body. Rejects
 * when any file is missing or inconsistent (including `jump.fbx`), leaving
 * the caller's capsule fallback in place.
 */
export async function loadCharacter(baseUrl = characterConfig.baseUrl): Promise<CharacterBody> {
  const loader = new FBXLoader()
  const entries = await Promise.all(
    REQUIRED_STATE_NAMES.map(async (state) => {
      const root = (await loader.loadAsync(baseUrl + characterConfig.files[state])) as FbxRoot
      return [state, root] as const
    }),
  )
  return new RiggedCharacterBody(prepareMixamoRig(new Map(entries)))
}
