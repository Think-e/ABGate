import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import { characterConfig } from '../../../src/config/character'
import type { CharacterStateName } from '../../../src/config/character'
import { prepareMixamoRig } from '../../../src/entities/character/MixamoAssets'
import type { FbxRoot } from '../../../src/entities/character/MixamoAssets'
import { hipsLiftClip, makeClipRoot, makeModelRoot } from '../../helpers/characterRig'

const STATE_NAMES = Object.keys(characterConfig.files) as CharacterStateName[]

describe('prepareMixamoRig', () => {
  it('rejects a set without the idle root', () => {
    const roots = new Map<CharacterStateName, FbxRoot>()
    roots.set('forward', makeClipRoot('forward'))
    expect(() => prepareMixamoRig(roots)).toThrow('missing the idle root')
  })

  it('rejects an idle root without a skinned mesh', () => {
    const roots = new Map<CharacterStateName, FbxRoot>()
    roots.set('idle', makeClipRoot('idle'))
    expect(() => prepareMixamoRig(roots)).toThrow('carries no skinned mesh')
  })

  it('rejects a state root without a clip', () => {
    const roots = new Map<CharacterStateName, FbxRoot>()
    roots.set('idle', makeModelRoot([new THREE.AnimationClip('mixamo.com', 1, [])]))
    const bare = new THREE.Group() as FbxRoot
    bare.animations = []
    roots.set('forward', bare)
    expect(() => prepareMixamoRig(roots)).toThrow('carries no clip')
  })

  it('rejects a clip targeting bones the idle skeleton does not have', () => {
    const roots = new Map<CharacterStateName, FbxRoot>()
    roots.set('idle', makeModelRoot([new THREE.AnimationClip('mixamo.com', 1, [])]))
    roots.set(
      'forward',
      makeClipRoot('forward', [new THREE.VectorKeyframeTrack('Toe.position', [0, 1], [0, 0, 0])]),
    )
    expect(() => prepareMixamoRig(roots)).toThrow(
      'targets bones the idle skeleton does not have: Toe',
    )
  })

  it('rejects a set missing one of the required state animations', () => {
    const roots = new Map<CharacterStateName, FbxRoot>()
    roots.set('idle', makeModelRoot([new THREE.AnimationClip('mixamo.com', 1, [])]))
    expect(() => prepareMixamoRig(roots)).toThrow('missing the forward animation')
  })

  it('rejects a set missing the required jump animation (no reduced 7-state mode)', () => {
    const roots = new Map<CharacterStateName, FbxRoot>()
    roots.set('idle', makeModelRoot([hipsLiftClip()]))
    for (const state of STATE_NAMES) {
      if (state !== 'idle' && state !== 'jump') {
        const root = new THREE.Group() as FbxRoot
        root.animations = [new THREE.AnimationClip(state, 1, [])]
        roots.set(state, root)
      }
    }
    expect(() => prepareMixamoRig(roots)).toThrow('missing the jump animation')
  })
})
