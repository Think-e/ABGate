import * as THREE from 'three'
import { describe, expect, it, vi } from 'vitest'
import { characterConfig } from '../../src/config/character'
import type { CharacterStateName } from '../../src/config/character'
import { FbxCharacterBody } from '../../src/entities/loadCharacter'
import type { FbxRoot } from '../../src/entities/loadCharacter'
import type { CharacterFrameState } from '../../src/entities/CharacterBody'

const STATE_NAMES = Object.keys(characterConfig.files) as CharacterStateName[]

/** A stand-in "model" root: a 4 m tall box on the ground plus one named bone. */
function makeModelRoot(clips: THREE.AnimationClip[]): FbxRoot {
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
function makeClipRoot(name: string, tracks: THREE.KeyframeTrack[] = []): FbxRoot {
  const root = new THREE.Group() as FbxRoot
  root.animations = [new THREE.AnimationClip(name, 1, tracks)]
  return root
}

/** A one-second clip that lifts the `Hips` bone by one meter. */
function hipsLiftClip(): THREE.AnimationClip {
  return new THREE.AnimationClip('mixamo.com', 1, [
    new THREE.VectorKeyframeTrack('Hips.position', [0, 1], [0, 1, 0, 0, 2, 0]),
  ])
}

function frameState(paused = false): CharacterFrameState {
  return { velocity: new THREE.Vector3(), facingYaw: 0, grounded: true, paused }
}

/** Build a valid body around one model root, reusing its clip for every state. */
function makeBody(model: FbxRoot): FbxCharacterBody {
  const roots = new Map<CharacterStateName, FbxRoot>()
  roots.set('idle', model)
  for (const state of STATE_NAMES) {
    if (state !== 'idle') {
      roots.set(state, makeClipRoot(state))
    }
  }
  return new FbxCharacterBody(roots)
}

describe('FbxCharacterBody', () => {
  it('rejects a set without the idle root', () => {
    const roots = new Map<CharacterStateName, FbxRoot>()
    roots.set('forward', makeClipRoot('forward'))
    expect(() => new FbxCharacterBody(roots)).toThrow('missing the idle root')
  })

  it('rejects an idle root without a skinned mesh', () => {
    const roots = new Map<CharacterStateName, FbxRoot>()
    roots.set('idle', makeClipRoot('idle'))
    expect(() => new FbxCharacterBody(roots)).toThrow('carries no skinned mesh')
  })

  it('rejects a state root without a clip', () => {
    const roots = new Map<CharacterStateName, FbxRoot>()
    roots.set('idle', makeModelRoot([new THREE.AnimationClip('mixamo.com', 1, [])]))
    const bare = new THREE.Group() as FbxRoot
    bare.animations = []
    roots.set('forward', bare)
    expect(() => new FbxCharacterBody(roots)).toThrow('carries no clip')
  })

  it('rejects a clip targeting bones the idle skeleton does not have', () => {
    const roots = new Map<CharacterStateName, FbxRoot>()
    roots.set('idle', makeModelRoot([new THREE.AnimationClip('mixamo.com', 1, [])]))
    roots.set(
      'forward',
      makeClipRoot('forward', [new THREE.VectorKeyframeTrack('Toe.position', [0, 1], [0, 0, 0])]),
    )
    expect(() => new FbxCharacterBody(roots)).toThrow(
      'targets bones the idle skeleton does not have: Toe',
    )
  })

  it('scales the model to the target height with the feet on the cylinder bottom', () => {
    const body = makeBody(makeModelRoot([hipsLiftClip()]))
    body.object.updateMatrixWorld(true)

    expect(body.object.rotation.y).toBeCloseTo(characterConfig.facingYawOffset, 5)

    // The player root's origin is the collision cylinder's center, so the
    // mounted body must span the cylinder: feet on its bottom, head on its top.
    const box = new THREE.Box3().setFromObject(body.object)
    const size = box.getSize(new THREE.Vector3())
    expect(size.y).toBeCloseTo(characterConfig.targetHeight, 3)
    expect(box.min.y).toBeCloseTo(characterConfig.feetLocalY, 3)
    expect(box.max.y).toBeCloseTo(-characterConfig.feetLocalY, 3)

    body.object.traverse((node) => {
      if (node instanceof THREE.Mesh) {
        expect(node.frustumCulled).toBe(false)
        expect(node.castShadow).toBe(true)
        expect(node.receiveShadow).toBe(true)
      }
    })
    body.dispose()
  })

  it('update() advances the idle clip and reset() rewinds it to the start pose', () => {
    const body = makeBody(makeModelRoot([hipsLiftClip()]))
    const hips = body.object.getObjectByName('Hips')!

    body.update(0.3, frameState())
    expect(hips.position.y).toBeCloseTo(1.3, 5)

    body.update(0.4, frameState())
    expect(hips.position.y).toBeCloseTo(1.7, 5)

    body.reset()
    body.update(0.1, frameState())
    expect(hips.position.y).toBeCloseTo(1.1, 5)
    body.dispose()
  })

  it('update() freezes the clip while the simulation is paused', () => {
    const body = makeBody(makeModelRoot([hipsLiftClip()]))
    const hips = body.object.getObjectByName('Hips')!

    body.update(0.3, frameState())
    expect(hips.position.y).toBeCloseTo(1.3, 5)

    body.update(1, frameState(true))
    expect(hips.position.y).toBeCloseTo(1.3, 5)

    body.update(0.2, frameState())
    expect(hips.position.y).toBeCloseTo(1.5, 5)
    body.dispose()
  })

  it('dispose() releases every mesh and material exactly once', () => {
    const model = makeModelRoot([hipsLiftClip()])
    const mesh = model.children.find((child): child is THREE.Mesh => child instanceof THREE.Mesh)!
    const geometryDispose = vi.spyOn(mesh.geometry, 'dispose')
    const materialDispose = vi.spyOn(mesh.material as THREE.MeshStandardMaterial, 'dispose')

    const body = makeBody(model)
    body.dispose()
    body.dispose()

    expect(geometryDispose).toHaveBeenCalledTimes(1)
    expect(materialDispose).toHaveBeenCalledTimes(1)
  })
})
