// @vitest-environment happy-dom
// Probe for the merged character GLB behind the character body: parses the
// real file with the browser loader, prints clip and skeleton facts, and
// locks the model and its eight state clips to what is on disk. Skipped
// entirely when the GLB is absent, so a clean checkout still runs the full
// suite. Rebuild it from the FBX downloads in `assets/models/character/` with
// `tools/export_character_glb.py` (Blender headless).
import * as fs from 'node:fs'
import * as path from 'node:path'

import * as THREE from 'three'
import type { GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { beforeAll, describe, expect, it } from 'vitest'

import { characterConfig } from '../../src/config/character'
import { REQUIRED_STATE_NAMES } from '../../src/config/character'
import { prepareMixamoRig } from '../../src/entities/character/MixamoAssets'
import { RiggedCharacterBody } from '../../src/entities/character/RiggedCharacterBody'

// Vitest runs from the repo root, where `public/` sits.
const GLB_PATH = path.resolve(process.cwd(), 'public/models/character', characterConfig.glbFile)

/** Read the GLB off disk and parse it exactly as the browser loader would. */
async function parseGlb(): Promise<GLTF> {
  const buffer = fs.readFileSync(GLB_PATH)
  const arrayBuffer = buffer.buffer.slice(
    buffer.byteOffset,
    buffer.byteOffset + buffer.byteLength,
  ) as ArrayBuffer
  return await new Promise((resolve, reject) => {
    new GLTFLoader().parse(arrayBuffer, '', resolve, reject)
  })
}

function meshCount(root: THREE.Object3D): number {
  let count = 0
  root.traverse((node) => {
    if (node instanceof THREE.Mesh) count += 1
  })
  return count
}

function boneNames(root: THREE.Object3D): Set<string> {
  const names = new Set<string>()
  root.traverse((node) => {
    if (node instanceof THREE.Bone) names.add(node.name)
  })
  return names
}

/** Track-target node names of a clip, the way PropertyBinding resolves them. */
function trackNodeNames(clip: THREE.AnimationClip): string[] {
  const names = new Set<string>()
  for (const track of clip.tracks) {
    names.add(track.name.slice(0, track.name.lastIndexOf('.')))
  }
  return [...names]
}

const glbExists = fs.existsSync(GLB_PATH)

describe.skipIf(!glbExists)('merged character GLB', () => {
  let gltf: GLTF

  beforeAll(async () => {
    gltf = await parseGlb()
  })

  it('carries one clip per required state', () => {
    const names = new Set(gltf.animations.map((clip) => clip.name))
    for (const state of REQUIRED_STATE_NAMES) {
      expect(names.has(state), `the GLB has no "${state}" animation`).toBe(true)
    }
    for (const clip of gltf.animations) {
      console.log(`[${clip.name}] ${clip.duration.toFixed(2)}s, ${clip.tracks.length} tracks`)
    }
  })

  it('carries a skinned mesh with the arm bones the held-block reach pose aims', () => {
    // The reach overlay turns itself off when the bones are missing, so a
    // config typo would only ever show up as a silently missing pose.
    const bones = boneNames(gltf.scene)
    expect(meshCount(gltf.scene)).toBeGreaterThan(0)
    expect(bones.size).toBeGreaterThan(0)
    console.log(`[model] ${bones.size} bones, ${meshCount(gltf.scene)} mesh(es)`)

    for (const bone of [
      characterConfig.armReach.armBoneName,
      characterConfig.armReach.forearmBoneName,
      characterConfig.armReach.handBoneName,
    ]) {
      expect(bones.has(bone), `missing arm bone ${bone}`).toBe(true)
    }
  })

  it('every clip targets bones that exist in the skeleton', () => {
    const bones = boneNames(gltf.scene)
    for (const clip of gltf.animations) {
      const unreachable = trackNodeNames(clip).filter((name) => !bones.has(name))
      expect(unreachable, `${clip.name} targets bones outside the skeleton`).toEqual([])
    }
  })

  it('the built body stands at the target height with the feet on the cylinder bottom', () => {
    const body = new RiggedCharacterBody(
      prepareMixamoRig({ object: gltf.scene, animations: gltf.animations }),
    )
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
