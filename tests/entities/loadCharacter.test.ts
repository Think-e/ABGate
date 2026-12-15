import * as THREE from 'three'
import { describe, expect, it, vi } from 'vitest'
import { characterConfig } from '../../src/config/character'
import type { CharacterStateName } from '../../src/config/character'
import { eventBus } from '../../src/core/EventSystem'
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

function frameState(
  overrides: Partial<{
    velocity: THREE.Vector3
    facingYaw: number
    grounded: boolean
    paused: boolean
    heldBlock: boolean
    heldBlockCenter: THREE.Vector3
  }> = {},
): CharacterFrameState {
  return {
    velocity: overrides.velocity ?? new THREE.Vector3(),
    facingYaw: overrides.facingYaw ?? 0,
    grounded: overrides.grounded ?? true,
    paused: overrides.paused ?? false,
    heldBlock: overrides.heldBlock ?? false,
    heldBlockCenter: overrides.heldBlockCenter ?? new THREE.Vector3(),
  }
}

/** Build a valid body around one model root, optionally giving clips per state. */
function makeBody(
  model: FbxRoot,
  overrides: Partial<Record<CharacterStateName, THREE.AnimationClip>> = {},
): FbxCharacterBody {
  const roots = new Map<CharacterStateName, FbxRoot>()
  roots.set('idle', model)
  for (const state of STATE_NAMES) {
    if (state !== 'idle') {
      const clip = overrides[state]
      const root = new THREE.Group() as FbxRoot
      root.animations = [clip ?? new THREE.AnimationClip(state, 1, [])]
      roots.set(state, root)
    }
  }
  return new FbxCharacterBody(roots)
}

/** The arm bones' config names, spelled out once. */
const ARM_BONE = characterConfig.armReach.armBoneName
const FOREARM_BONE = characterConfig.armReach.forearmBoneName
const HAND_BONE = characterConfig.armReach.handBoneName

/**
 * Constant bent poses for the arm chain, the way every Mixamo clip animates
 * the arm bones: the mixer rewrites the tracks each frame, so the reach
 * overlay's after-effect is observable as a deviation from exactly these
 * quaternions. The forearm carries a pronounced ~57° elbow bend so the
 * straightening has something visible to remove.
 */
function armIdleClip(): THREE.AnimationClip {
  const bend = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), 0.3)
  const elbowBend = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), 1.0)
  const flat = (q: THREE.Quaternion) => [q.x, q.y, q.z, q.w, q.x, q.y, q.z, q.w]
  return new THREE.AnimationClip('mixamo.com', 1, [
    new THREE.QuaternionKeyframeTrack(`${ARM_BONE}.quaternion`, [0, 1], flat(bend)),
    new THREE.QuaternionKeyframeTrack(`${FOREARM_BONE}.quaternion`, [0, 1], flat(elbowBend)),
  ])
}

/** The idle model plus a hanging right-arm chain: elbow 1 m down, hand below it. */
function makeArmModel(clips: THREE.AnimationClip[]): FbxRoot {
  const root = makeModelRoot(clips)
  const arm = new THREE.Bone()
  arm.name = ARM_BONE
  arm.position.set(0, 2, 0)
  const forearm = new THREE.Bone()
  forearm.name = FOREARM_BONE
  forearm.position.set(0, -1, 0)
  const hand = new THREE.Bone()
  hand.name = HAND_BONE
  hand.position.set(0, -0.5, 0)
  arm.add(forearm)
  forearm.add(hand)
  root.add(arm)
  return root
}

/** Fresh world matrices, then the unit direction the hanging arm points at. */
function armPointing(body: FbxCharacterBody, forearm: THREE.Object3D): THREE.Vector3 {
  body.object.updateMatrixWorld(true)
  const shoulder = body.object.getObjectByName(ARM_BONE)!.getWorldPosition(new THREE.Vector3())
  return forearm.getWorldPosition(new THREE.Vector3()).sub(shoulder).normalize()
}

/** The elbow bend in degrees: angle between upper-arm and forearm directions. */
function elbowAngle(body: FbxCharacterBody): number {
  body.object.updateMatrixWorld(true)
  const shoulder = body.object.getObjectByName(ARM_BONE)!.getWorldPosition(new THREE.Vector3())
  const elbow = body.object.getObjectByName(FOREARM_BONE)!.getWorldPosition(new THREE.Vector3())
  const wrist = body.object.getObjectByName(HAND_BONE)!.getWorldPosition(new THREE.Vector3())
  const upper = elbow.clone().sub(shoulder).normalize()
  const fore = wrist.clone().sub(elbow).normalize()
  return (Math.acos(THREE.MathUtils.clamp(upper.dot(fore), -1, 1)) * 180) / Math.PI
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

  it('rejects a set missing one of the seven required state animations', () => {
    const roots = new Map<CharacterStateName, FbxRoot>()
    roots.set('idle', makeModelRoot([new THREE.AnimationClip('mixamo.com', 1, [])]))
    expect(() => new FbxCharacterBody(roots)).toThrow('missing the forward animation')
  })

  it('applies idle frame 0 immediately on construction so a paused boot menu is not T-posed', () => {
    const body = makeBody(makeModelRoot([hipsLiftClip()]))
    const hips = body.object.getObjectByName('Hips')!

    expect(body.state).toBe('idle')
    expect(hips.position.y).toBeCloseTo(1, 5)
    body.dispose()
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

    // Even moving velocity while paused leaves state and mixer frozen.
    body.update(1, frameState({ velocity: new THREE.Vector3(0, 0, -5), paused: true }))
    expect(body.state).toBe('idle')
    expect(hips.position.y).toBeCloseTo(1.3, 5)

    body.update(0.2, frameState())
    expect(hips.position.y).toBeCloseTo(1.5, 5)
    body.dispose()
  })

  it('switches among locomotion states and scales playback speed to ground speed', () => {
    // Forward clip rises 0 → 10 over 1 s so playback rate shows directly in Hips.y.
    const forwardClip = new THREE.AnimationClip('forward', 1, [
      new THREE.VectorKeyframeTrack('Hips.position', [0, 1], [0, 0, 0, 0, 10, 0]),
    ])
    const body = makeBody(makeModelRoot([hipsLiftClip()]), { forward: forwardClip })
    const hips = body.object.getObjectByName('Hips')!

    // Move at half the forward reference speed: finish the crossfade first, then step 0.2 s
    // so Hips rises by 0.2 * 0.5 * 10 = 1.0 m (instead of 2.0 m at 1x).
    const halfSpeed = characterConfig.referenceSpeeds.forward * 0.5
    const forwardVel = new THREE.Vector3(0, 0, -halfSpeed)
    body.update(characterConfig.crossFadeSeconds + 0.05, frameState({ velocity: forwardVel }))
    expect(body.state).toBe('forward')

    const before = hips.position.y
    body.update(0.2, frameState({ velocity: forwardVel }))
    expect(hips.position.y - before).toBeCloseTo(1, 3)

    // Backward, left, right, air, and back to idle.
    body.update(0.05, frameState({ velocity: new THREE.Vector3(0, 0, 4) }))
    expect(body.state).toBe('backward')

    body.update(0.05, frameState({ velocity: new THREE.Vector3(-4, 0, 0) }))
    expect(body.state).toBe('left')

    body.update(0.05, frameState({ velocity: new THREE.Vector3(4, 0, 0) }))
    expect(body.state).toBe('right')

    body.update(0.05, frameState({ grounded: false }))
    expect(body.state).toBe('air')

    body.update(0.05, frameState({ grounded: true }))
    expect(body.state).toBe('idle')
    body.dispose()
  })

  it('plays landing from its touchdown offset on player:landed and scales hold to drop height', () => {
    // Landing clip maps time [0, 1] linearly onto Hips.y [0, 1] so clip start time is observable.
    const landClip = new THREE.AnimationClip('landing', 1, [
      new THREE.VectorKeyframeTrack('Hips.position', [0, 1], [0, 0, 0, 0, 1, 0]),
    ])
    const body = makeBody(makeModelRoot([hipsLiftClip()]), { landing: landClip })
    const hips = body.object.getObjectByName('Hips')!

    // Tiny settle drop below landingMinFallDistance stays in idle.
    eventBus.emit('player:landed', { fallDistance: 0.05 })
    body.update(0.05, frameState())
    expect(body.state).toBe('idle')

    // Plain jump (~1.1 m): enters landing at clipStartSeconds.landing and holds for ~0.38 s.
    eventBus.emit('player:landed', { fallDistance: 1.1 })
    body.update(0.15, frameState()) // finishes the 0.1 s landing crossfade
    expect(body.state).toBe('landing')
    expect(hips.position.y).toBeCloseTo((characterConfig.clipStartSeconds.landing ?? 0) + 0.15, 2)

    // Still holding at 0.30 s total, then exits to idle once the ~0.38 s hold expires.
    body.update(0.15, frameState())
    expect(body.state).toBe('landing')
    body.update(0.15, frameState())
    body.update(0.05, frameState())
    expect(body.state).toBe('idle')

    // High drop (3.5 m, ~0.67 s hold): stays in landing well past the plain-jump duration.
    eventBus.emit('player:landed', { fallDistance: 3.5 })
    body.update(0.5, frameState())
    expect(body.state).toBe('landing')

    // Moving away cancels the hold so stopping immediately after goes to idle, not landing.
    body.update(0.05, frameState({ velocity: new THREE.Vector3(0, 0, -5) }))
    expect(body.state).toBe('forward')
    body.update(0.05, frameState())
    expect(body.state).toBe('idle')

    // Reset clears an active landing hold and returns to idle immediately.
    eventBus.emit('player:landed', { fallDistance: 3.5 })
    body.update(0.05, frameState())
    expect(body.state).toBe('landing')
    body.reset()
    expect(body.state).toBe('idle')
    expect(hips.position.y).toBeCloseTo(1, 5)
    body.update(0.05, frameState())
    expect(body.state).toBe('idle')
    body.dispose()
  })

  it('plays jump on an upward takeoff, falls through to air, and lands back to idle', () => {
    const body = makeBody(makeModelRoot([hipsLiftClip()])) // default 1 s jump clip (0.67 s playable -> 0.70 s min hold)

    // Takeoff: airborne with upward velocity arms the jump hold for at least jumpHoldMinSeconds.
    const rising = new THREE.Vector3(0, 6.6, 0)
    body.update(0.05, frameState({ grounded: false, velocity: rising }))
    expect(body.state).toBe('jump')

    // Still inside the 0.70 s hold: stays jump even past flat-jump airtime (~0.66 s).
    body.update(0.5, frameState({ grounded: false, velocity: new THREE.Vector3(0, 3, 0) }))
    expect(body.state).toBe('jump')

    body.update(0.2, frameState({ grounded: false, velocity: new THREE.Vector3(0, -2, 0) }))
    expect(body.state).toBe('jump')

    // Past the 0.70 s hold while still airborne: the fall pose takes over.
    body.update(0.05, frameState({ grounded: false, velocity: new THREE.Vector3(0, -2, 0) }))
    expect(body.state).toBe('air')

    // Touching down again without a landing event settles into idle.
    body.update(0.05, frameState())
    expect(body.state).toBe('idle')
    body.dispose()
  })

  it('clamps upward root lift in jump while preserving downward push-off crouch', () => {
    // Frame 0 stands at y = 1.0, crouches to 0.6 at t = 0.33, spikes to 1.8 by t = 0.83.
    const jumpClip = new THREE.AnimationClip('jump', 0.83, [
      new THREE.VectorKeyframeTrack(
        'Hips.position',
        [0, 0.33, 0.5, 0.83],
        [0, 1.0, 0, 0, 0.6, 0, 0, 1.0, 0, 0, 1.8, 0],
      ),
    ])
    const body = makeBody(makeModelRoot([hipsLiftClip()]), { jump: jumpClip })
    const hips = body.object.getObjectByName('Hips')!

    // Construction capped the takeoff spike to frame 0's standing height and
    // kept the push-off crouch in the clip data.
    const values = (jumpClip.tracks[0] as THREE.VectorKeyframeTrack).values
    expect(values[10]).toBeCloseTo(1.0, 5)
    expect(values[4]).toBeCloseTo(0.6, 5)

    // Entering jump starts at the crouch bottom (clipStartSeconds.jump), so
    // the crossfade masks the short 0.44–0.50 dip itself — but the pose never
    // spikes above the capped standing height.
    body.update(0.1, frameState({ grounded: false, velocity: new THREE.Vector3(0, 6.6, 0) }))
    expect(body.state).toBe('jump')
    expect(hips.position.y).toBeLessThan(1.001)

    // Advance past t = 0.83: the clip clamps at its end, capped to 1.0.
    body.update(0.45, frameState({ grounded: false, velocity: new THREE.Vector3(0, 1, 0) }))
    expect(hips.position.y).toBeCloseTo(1.0, 4)
    body.dispose()
  })

  it('walks off a ledge straight into air without arming the jump hold', () => {
    const body = makeBody(makeModelRoot([hipsLiftClip()]))

    // First airborne frame already falls (gravity applied during the step).
    body.update(0.05, frameState({ grounded: false, velocity: new THREE.Vector3(0, -0.33, 5) }))
    expect(body.state).toBe('air')

    // No delayed takeoff afterwards either.
    body.update(0.05, frameState({ grounded: false, velocity: new THREE.Vector3(0, -2, 5) }))
    expect(body.state).toBe('air')
    body.dispose()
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
    expect(() => new FbxCharacterBody(roots)).toThrow('missing the jump animation')
  })

  it('reset() cancels an active jump hold back to idle and disarms the takeoff', () => {
    const body = makeBody(makeModelRoot([hipsLiftClip()]))

    body.update(0.05, frameState({ grounded: false, velocity: new THREE.Vector3(0, 6.6, 0) }))
    expect(body.state).toBe('jump')

    body.reset()
    expect(body.state).toBe('idle')

    // Still airborne but falling: with the hold cleared, air plays instead of
    // jump (and no re-arm, because reset assumes a grounded spawn).
    body.update(0.05, frameState({ grounded: false, velocity: new THREE.Vector3(0, -2, 0) }))
    expect(body.state).toBe('air')

    // A fresh upward takeoff afterwards arms the hold again.
    body.update(0.05, frameState())
    body.update(0.05, frameState({ grounded: false, velocity: new THREE.Vector3(0, 6.6, 0) }))
    expect(body.state).toBe('jump')
    body.dispose()
  })

  it('dispose() releases every mesh and material once and unsubscribes from player:landed', () => {
    const model = makeModelRoot([hipsLiftClip()])
    const mesh = model.children.find((child): child is THREE.Mesh => child instanceof THREE.Mesh)!
    const geometryDispose = vi.spyOn(mesh.geometry, 'dispose')
    const materialDispose = vi.spyOn(mesh.material as THREE.MeshStandardMaterial, 'dispose')

    const body = makeBody(model)
    body.dispose()
    body.dispose()

    expect(geometryDispose).toHaveBeenCalledTimes(1)
    expect(materialDispose).toHaveBeenCalledTimes(1)

    // Late landing events after dispose do not revive or throw.
    eventBus.emit('player:landed', { fallDistance: 2 })
    body.update(0.05, frameState())
    expect(body.state).toBe('idle')
  })

  it('runs the state machine without the arm bones, reach silently off', () => {
    // A skeleton without the reach bones (unlike any Mixamo character) still
    // plays every state; holding a block neither throws nor disturbs it.
    const body = makeBody(makeModelRoot([hipsLiftClip()]))
    const hips = body.object.getObjectByName('Hips')!

    body.update(0.1, frameState({ heldBlock: true, heldBlockCenter: new THREE.Vector3(0, 0, -5) }))
    expect(body.state).toBe('idle')
    expect(hips.position.y).toBeCloseTo(1.1, 5)
    body.dispose()
  })

  it('leaves the arm pose untouched while no block is held', () => {
    const body = makeBody(makeArmModel([armIdleClip()]))
    const arm = body.object.getObjectByName(ARM_BONE)!
    const forearm = body.object.getObjectByName(FOREARM_BONE)!

    body.update(0.1, frameState())
    const bend = (armIdleClip().tracks[0] as THREE.QuaternionKeyframeTrack).values
    expect(arm.quaternion.x).toBeCloseTo(bend[0], 5)
    expect(arm.quaternion.w).toBeCloseTo(bend[3], 5)

    // The pointing direction matches the hanging chain, unchanged.
    const pointing = armPointing(body, forearm)
    expect(pointing.y).toBeLessThan(-0.9)
    body.dispose()
  })

  it('aims the right arm at a held block in front on top of the playing pose', () => {
    const body = makeBody(makeArmModel([armIdleClip()]))
    const arm = body.object.getObjectByName(ARM_BONE)!
    const forearm = body.object.getObjectByName(FOREARM_BONE)!

    // Settle into idle first, then place the block 3 m in front of the shoulder
    // (yaw 0 faces -Z) and hold long enough for the weight to rise fully.
    body.update(0.05, frameState())
    body.object.updateMatrixWorld(true)
    const shoulder = arm.getWorldPosition(new THREE.Vector3())
    const center = shoulder.clone().add(new THREE.Vector3(0, 0, -3))
    body.update(
      characterConfig.armReach.riseSeconds + 0.05,
      frameState({ heldBlock: true, heldBlockCenter: center }),
    )

    // The whole arm chain points at the block now, not down at the side.
    const pointing = armPointing(body, forearm)
    expect(pointing.z).toBeCloseTo(-1, 3)
    expect(pointing.x).toBeCloseTo(0, 3)
    expect(pointing.y).toBeCloseTo(0, 3)
    body.dispose()
  })

  it('clamps the reach to a side point when the block is behind the back', () => {
    const body = makeBody(makeArmModel([armIdleClip()]))
    const forearm = body.object.getObjectByName(FOREARM_BONE)!

    body.update(0.05, frameState())
    body.object.updateMatrixWorld(true)
    const shoulder = body.object.getObjectByName(ARM_BONE)!.getWorldPosition(new THREE.Vector3())
    // Dead behind at yaw 0 (world +Z): the arm reaches sideways (its own
    // right, world +X), never twisting backward.
    const center = shoulder.clone().add(new THREE.Vector3(0, 0, 3))
    body.update(
      characterConfig.armReach.riseSeconds + 0.05,
      frameState({ heldBlock: true, heldBlockCenter: center }),
    )

    const pointing = armPointing(body, forearm)
    expect(pointing.x).toBeCloseTo(1, 3)
    expect(pointing.z).toBeCloseTo(0, 3)
    body.dispose()
  })

  it('caps a hard-left block at the 45° left-front diagonal', () => {
    const body = makeBody(makeArmModel([armIdleClip()]))
    const forearm = body.object.getObjectByName(FOREARM_BONE)!

    body.update(0.05, frameState())
    body.object.updateMatrixWorld(true)
    const shoulder = body.object.getObjectByName(ARM_BONE)!.getWorldPosition(new THREE.Vector3())
    // Pure left of the character at yaw 0 (world -X): a right arm does not
    // cross over the chest; it stops 45° left of forward.
    const center = shoulder.clone().add(new THREE.Vector3(-3, 0, 0))
    body.update(
      characterConfig.armReach.riseSeconds + 0.05,
      frameState({ heldBlock: true, heldBlockCenter: center }),
    )

    const pointing = armPointing(body, forearm)
    expect(pointing.x).toBeCloseTo(-Math.SQRT1_2, 3)
    expect(pointing.z).toBeCloseTo(-Math.SQRT1_2, 3)
    body.dispose()
  })

  it('straightens the elbow while holding and restores the bend after release', () => {
    const body = makeBody(makeArmModel([armIdleClip()]))

    body.update(0.05, frameState())
    const bendIdle = elbowAngle(body)
    expect(bendIdle).toBeGreaterThan(50) // the authored ~57° elbow bend

    body.object.updateMatrixWorld(true)
    const shoulder = body.object.getObjectByName(ARM_BONE)!.getWorldPosition(new THREE.Vector3())
    const center = shoulder.clone().add(new THREE.Vector3(0, 0, -3))
    body.update(
      characterConfig.armReach.riseSeconds + 0.05,
      frameState({ heldBlock: true, heldBlockCenter: center }),
    )
    // Nearly straight (0.9 of the bend removed), and stable across further
    // frames: the straightening must not compound frame over frame.
    expect(elbowAngle(body)).toBeLessThan(10)
    body.update(0.1, frameState({ heldBlock: true, heldBlockCenter: center }))
    body.update(0.1, frameState({ heldBlock: true, heldBlockCenter: center }))
    expect(elbowAngle(body)).toBeLessThan(10)

    // Release: the mixer's own bent pose shows through again.
    body.update(characterConfig.armReach.fallSeconds + 0.05, frameState())
    expect(elbowAngle(body)).toBeGreaterThan(50)
    // The upper arm still aims and the forearm hangs as before, in line.
    body.dispose()
  })

  it('keeps reaching while the locomotion state switches underneath', () => {
    const body = makeBody(makeArmModel([armIdleClip()]))
    const forearm = body.object.getObjectByName(FOREARM_BONE)!

    body.update(0.05, frameState())
    body.object.updateMatrixWorld(true)
    const shoulder = body.object.getObjectByName(ARM_BONE)!.getWorldPosition(new THREE.Vector3())
    const center = shoulder.clone().add(new THREE.Vector3(0, 0, -3))
    body.update(0.3, frameState({ heldBlock: true, heldBlockCenter: center }))

    // Start running: the mixer now rewrites the pose every frame, and the
    // overlay must keep aiming the arm on top of the run cycle.
    body.update(
      0.3,
      frameState({
        heldBlock: true,
        heldBlockCenter: center,
        velocity: new THREE.Vector3(0, 0, -5),
      }),
    )
    expect(body.state).toBe('forward')

    const pointing = armPointing(body, forearm)
    expect(pointing.z).toBeCloseTo(-1, 3)
    expect(pointing.x).toBeCloseTo(0, 3)
    body.dispose()
  })

  it('lowers the arm over fallSeconds after release and reset drops the reach at once', () => {
    const body = makeBody(makeArmModel([armIdleClip()]))
    const forearm = body.object.getObjectByName(FOREARM_BONE)!

    body.update(0.05, frameState())
    const hanging = armPointing(body, forearm).clone()

    body.object.updateMatrixWorld(true)
    const shoulder = body.object.getObjectByName(ARM_BONE)!.getWorldPosition(new THREE.Vector3())
    const center = shoulder.clone().add(new THREE.Vector3(0, 0, -3))
    body.update(
      characterConfig.armReach.riseSeconds + 0.05,
      frameState({ heldBlock: true, heldBlockCenter: center }),
    )
    expect(armPointing(body, forearm).z).toBeCloseTo(-1, 3)

    // Release: after the fall time the weight is 0 and the mixer's own pose
    // (the constant bend track) shows through again.
    body.update(characterConfig.armReach.fallSeconds + 0.05, frameState())
    const settled = armPointing(body, forearm)
    expect(settled.distanceTo(hanging)).toBeLessThan(1e-3)

    // Full hold, then reset: the next frame must not carry any leftover reach
    // weight (it would re-aim on top of the 0.05 s frame otherwise).
    body.update(
      characterConfig.armReach.riseSeconds + 0.05,
      frameState({ heldBlock: true, heldBlockCenter: center }),
    )
    body.reset()
    body.update(0.05, frameState())
    expect(armPointing(body, forearm).distanceTo(hanging)).toBeLessThan(1e-3)
    body.dispose()
  })
})
