// @vitest-environment happy-dom
// Probe for the Mixamo FBX assets behind the character body: parses the real
// files, prints clip and skeleton facts, and locks the file table and the
// normalization to what is on disk. All eight downloads (including jump.fbx)
// are required. Skipped entirely when the downloads are absent, so a clean
// checkout still runs the full suite.
import * as fs from 'node:fs'
import * as path from 'node:path'
import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import { characterConfig } from '../../src/config/character'
import { REQUIRED_STATE_NAMES } from '../../src/config/character'
import type { CharacterStateName } from '../../src/config/character'
import { prepareMixamoRig } from '../../src/entities/character/MixamoAssets'
import type { FbxRoot } from '../../src/entities/character/MixamoAssets'
import { RiggedCharacterBody } from '../../src/entities/character/RiggedCharacterBody'
import { FBXLoader } from 'three/examples/jsm/loaders/FBXLoader.js'

// Vitest runs from the repo root, where `public/` sits.
const ASSET_DIR = path.resolve(process.cwd(), 'public/models/character') + path.sep

/** Read one FBX file off disk and parse it exactly as the browser loader would. */
function parseFbx(file: string): FbxRoot {
  const buffer = fs.readFileSync(ASSET_DIR + file)
  const arrayBuffer = buffer.buffer.slice(
    buffer.byteOffset,
    buffer.byteOffset + buffer.byteLength,
  ) as ArrayBuffer
  return new FBXLoader().parse(arrayBuffer, '') as FbxRoot
}

function meshCount(root: THREE.Object3D): number {
  let count = 0
  root.traverse((node) => {
    if (node instanceof THREE.Mesh) count += 1
  })
  return count
}

function boneCount(root: THREE.Object3D): number {
  let count = 0
  root.traverse((node) => {
    if (node instanceof THREE.Bone) count += 1
  })
  return count
}

/** Track-target node names of a clip, the way PropertyBinding resolves them. */
function trackNodeNames(root: FbxRoot): string[] {
  const names = new Set<string>()
  for (const track of root.animations[0].tracks) {
    names.add(track.name.slice(0, track.name.lastIndexOf('.')))
  }
  return [...names]
}

const assetsExist = fs.existsSync(ASSET_DIR + characterConfig.files.idle)

describe.skipIf(!assetsExist)('Mixamo character assets', () => {
  let roots: Map<CharacterStateName, FbxRoot>

  it('every required state file exists, parses, and carries one clip', () => {
    roots = new Map()
    for (const state of REQUIRED_STATE_NAMES) {
      const file = characterConfig.files[state]
      expect(fs.existsSync(ASSET_DIR + file), `${file} is missing`).toBe(true)
      const root = parseFbx(file)
      expect(root.animations.length, `${file} carries no clip`).toBeGreaterThan(0)
      roots.set(state, root)
    }
  })

  it('only idle.fbx carries the skin; the rest are skeleton-only', () => {
    for (const state of REQUIRED_STATE_NAMES) {
      const root = roots.get(state)!
      if (state === 'idle') {
        expect(meshCount(root)).toBeGreaterThan(0)
        expect(boneCount(root)).toBeGreaterThan(0)
        console.log(
          `[idle] clip "${root.animations[0].name}" ${root.animations[0].duration.toFixed(2)}s, ` +
            `${boneCount(root)} bones, ${meshCount(root)} mesh(es)`,
        )
      } else {
        expect(meshCount(root), `${state} must be downloaded Without Skin`).toBe(0)
        console.log(
          `[${state}] clip "${root.animations[0].name}" ${root.animations[0].duration.toFixed(2)}s, ` +
            `${root.animations[0].tracks.length} tracks`,
        )
      }
    }
  })

  it('every clip targets bones that exist in the idle skeleton', () => {
    const boneNames = new Set<string>()
    roots.get('idle')!.traverse((node) => {
      if (node instanceof THREE.Bone) boneNames.add(node.name)
    })

    for (const state of REQUIRED_STATE_NAMES) {
      const unreachable = trackNodeNames(roots.get(state)!).filter((name) => !boneNames.has(name))
      expect(unreachable, `${state} targets bones outside the idle skeleton`).toEqual([])
    }
  })

  it('idle.fbx carries the arm bones the held-block reach pose aims', () => {
    // The reach overlay turns itself off when the bones are missing, so a
    // config typo would only ever show up as a silently missing pose.
    const boneNames = new Set<string>()
    roots.get('idle')!.traverse((node) => {
      if (node instanceof THREE.Bone) boneNames.add(node.name)
    })

    expect(
      boneNames.has(characterConfig.armReach.armBoneName),
      `missing arm bone ${characterConfig.armReach.armBoneName}`,
    ).toBe(true)
    expect(
      boneNames.has(characterConfig.armReach.forearmBoneName),
      `missing forearm bone ${characterConfig.armReach.forearmBoneName}`,
    ).toBe(true)
    expect(
      boneNames.has(characterConfig.armReach.handBoneName),
      `missing hand bone ${characterConfig.armReach.handBoneName}`,
    ).toBe(true)
  })

  it('the built body stands at the target height with the feet on the cylinder bottom', () => {
    const body = new RiggedCharacterBody(prepareMixamoRig(roots))
    body.object.updateMatrixWorld(true)

    const box = new THREE.Box3().setFromObject(body.object)
    const size = box.getSize(new THREE.Vector3())
    console.log(
      `[normalized] height ${size.y.toFixed(3)} m (target ${characterConfig.targetHeight}), ` +
        `feet at local y ${box.min.y.toFixed(4)} (cylinder bottom ${characterConfig.feetLocalY}), ` +
        `mesh count ${meshCount(body.object)}`,
    )
    expect(size.y).toBeCloseTo(characterConfig.targetHeight, 2)
    expect(box.min.y).toBeCloseTo(characterConfig.feetLocalY, 3)
    body.dispose()
  })
})
