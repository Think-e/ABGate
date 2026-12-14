import * as THREE from 'three'
import { FBXLoader } from 'three/examples/jsm/loaders/FBXLoader.js'
import { characterConfig } from '../config/character'
import type { CharacterStateName } from '../config/character'
import type { CharacterBody, CharacterFrameState } from './CharacterBody'

/**
 * FBXLoader's result: a group with the parsed animation clips attached. The
 * field exists at runtime but is not part of the `Group` type.
 */
export interface FbxRoot extends THREE.Group {
  animations: THREE.AnimationClip[]
}

/**
 * Visible character built from the seven Mixamo FBX files: the skinned model
 * of `idle.fbx` plus one animation clip per state, all sharing the same
 * skeleton (the downloads must come from one Mixamo character).
 *
 * Phase 2 plays `idle` only; per-state switching arrives with the animator.
 */
export class FbxCharacterBody implements CharacterBody {
  readonly object: THREE.Group
  private readonly mixer: THREE.AnimationMixer
  private readonly clips = new Map<CharacterStateName, THREE.AnimationClip>()
  private isDisposed = false

  /**
   * Build the body from one parsed FBX root per state name. Throws with a
   * precise reason when the set cannot drive one model, so the caller keeps
   * the capsule fallback instead of a broken character.
   */
  constructor(roots: ReadonlyMap<CharacterStateName, FbxRoot>) {
    const idleRoot = roots.get('idle')
    if (!idleRoot) {
      throw new Error('character assets are missing the idle root')
    }

    const meshes: THREE.Mesh[] = []
    const boneNames = new Set<string>()
    idleRoot.traverse((node) => {
      if (node instanceof THREE.Mesh) {
        meshes.push(node)
      } else if (node instanceof THREE.Bone) {
        boneNames.add(node.name)
      }
    })
    if (meshes.length === 0) {
      throw new Error('idle.fbx carries no skinned mesh; re-download it with With Skin')
    }

    for (const [state, root] of roots) {
      const clip = root.animations[0]
      if (!clip) {
        throw new Error(`the ${state} animation carries no clip`)
      }
      // One shared clip per state; renaming keeps mixer lookups readable.
      clip.name = state
      this.clips.set(state, clip)
      // The clip must target this skeleton, or the model would stand frozen.
      const missing = this.unreachableTrackNodes(clip, boneNames)
      if (missing.length > 0) {
        throw new Error(
          `the ${state} animation targets bones the idle skeleton does not have: ` +
            `${missing.join(', ')}; all files must come from the same Mixamo character`,
        )
      }
    }

    this.object = this.normalize(idleRoot)
    this.mixer = new THREE.AnimationMixer(this.object)
    this.mixer.clipAction(this.clips.get('idle')!).play()
  }

  update(deltaTime: number, state: CharacterFrameState): void {
    // Paused simulation (menu, cleared) freezes the pose behind the still frame.
    if (!state.paused) {
      this.mixer.update(deltaTime)
    }
  }

  reset(): void {
    this.mixer.stopAllAction()
    this.mixer.clipAction(this.clips.get('idle')!).reset().play()
  }

  dispose(): void {
    if (this.isDisposed) return

    this.isDisposed = true
    this.mixer.stopAllAction()
    this.mixer.uncacheRoot(this.object)
    this.object.traverse((node) => {
      if (node instanceof THREE.Mesh) {
        node.geometry.dispose()
        const materials = Array.isArray(node.material) ? node.material : [node.material]
        for (const material of materials) {
          for (const value of Object.values(material)) {
            if (value instanceof THREE.Texture) {
              value.dispose()
            }
          }
          material.dispose()
        }
      }
    })
  }

  /**
   * Scale the model to the collision cylinder's height, put the feet on the
   * cylinder's bottom (halfHeight below the player root's center — the root
   * tracks the cylinder's center, not its feet), and turn the front toward
   * the character's facing. Returns the root that the player mounts under its
   * transform.
   */
  private normalize(root: THREE.Group): THREE.Group {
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
  private unreachableTrackNodes(clip: THREE.AnimationClip, boneNames: Set<string>): string[] {
    const missing = new Set<string>()
    for (const track of clip.tracks) {
      const nodeName = track.name.slice(0, track.name.lastIndexOf('.'))
      if (!boneNames.has(nodeName)) {
        missing.add(nodeName)
      }
    }
    return [...missing]
  }
}

/**
 * Load the seven character FBX files concurrently and build the body. Rejects
 * when any file is missing or inconsistent, leaving the caller's fallback in
 * place.
 */
export async function loadCharacter(baseUrl = characterConfig.baseUrl): Promise<CharacterBody> {
  const loader = new FBXLoader()
  const entries = await Promise.all(
    (Object.entries(characterConfig.files) as Array<[CharacterStateName, string]>).map(
      async ([state, file]) =>
        [state, (await loader.loadAsync(baseUrl + file)) as FbxRoot] as const,
    ),
  )
  return new FbxCharacterBody(new Map(entries))
}
