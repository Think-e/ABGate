import * as THREE from 'three'
import { describe, expect, it } from 'vitest'

import type { CharacterStateName } from '../../../src/config/character'
import { REQUIRED_STATE_NAMES } from '../../../src/config/character'
import type { CharacterAssetFile } from '../../../src/entities/character/MixamoAssets'
import { prepareMixamoRig } from '../../../src/entities/character/MixamoAssets'
import { makeModelAsset } from '../../helpers/characterRig'

/** A bare asset: no skeleton, just named clips. */
function bareAsset(clips: THREE.AnimationClip[]): CharacterAssetFile {
  return { object: new THREE.Group(), animations: clips }
}

/** One silent clip per required state, with `replace` swapped in. */
function fullClipSet(
  replace: Partial<Record<CharacterStateName, THREE.AnimationClip>> = {},
): THREE.AnimationClip[] {
  return REQUIRED_STATE_NAMES.map(
    (state) => replace[state] ?? new THREE.AnimationClip(state, 1, []),
  )
}

describe('prepareMixamoRig', () => {
  it('rejects an asset without a skinned mesh', () => {
    expect(() => prepareMixamoRig(bareAsset(fullClipSet()))).toThrow('carries no skinned mesh')
  })

  it('rejects a clip targeting bones the skeleton does not have', () => {
    const asset = makeModelAsset(
      fullClipSet({
        forward: new THREE.AnimationClip('forward', 1, [
          new THREE.VectorKeyframeTrack('Toe.position', [0, 1], [0, 0, 0]),
        ]),
      }),
    )
    expect(() => prepareMixamoRig(asset)).toThrow('targets bones the skeleton does not have: Toe')
  })

  it('rejects a set missing one of the required state animations', () => {
    const clips = REQUIRED_STATE_NAMES.filter((state) => state !== 'forward').map(
      (state) => new THREE.AnimationClip(state, 1, []),
    )
    expect(() => prepareMixamoRig(makeModelAsset(clips))).toThrow('missing the forward animation')
  })

  it('rejects a set missing the required jump animation (no reduced 7-state mode)', () => {
    const clips = REQUIRED_STATE_NAMES.filter((state) => state !== 'jump').map(
      (state) => new THREE.AnimationClip(state, 1, []),
    )
    expect(() => prepareMixamoRig(makeModelAsset(clips))).toThrow('missing the jump animation')
  })
})
