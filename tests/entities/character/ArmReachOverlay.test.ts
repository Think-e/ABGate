import * as THREE from 'three'
import { describe, expect, it } from 'vitest'

import { characterConfig } from '../../../src/config/character'
import {
  advanceArmReachWeight,
  aimReachDirection,
} from '../../../src/entities/character/ArmReachOverlay'
import type { CharacterAssetFile } from '../../../src/entities/character/MixamoAssets'
import type { RiggedCharacterBody } from '../../../src/entities/character/RiggedCharacterBody'
import { frameState, hipsLiftClip, makeBody, makeModelAsset } from '../../helpers/characterRig'

describe('ArmReachOverlay', () => {
  describe('advanceArmReachWeight', () => {
    const timing = characterConfig.armReach

    it('rises linearly to 1 over riseSeconds and clamps there', () => {
      expect(advanceArmReachWeight(0, true, 0.1, timing)).toBeCloseTo(0.5, 5)
      expect(advanceArmReachWeight(0, true, timing.riseSeconds, timing)).toBeCloseTo(1, 5)
      expect(advanceArmReachWeight(1, true, 0.5, timing)).toBe(1)
    })

    it('falls linearly to 0 over fallSeconds and clamps there', () => {
      expect(advanceArmReachWeight(1, false, 0.15, timing)).toBeCloseTo(0.5, 5)
      expect(advanceArmReachWeight(1, false, timing.fallSeconds, timing)).toBeCloseTo(0, 5)
      expect(advanceArmReachWeight(0.02, false, 1, timing)).toBe(0)
      expect(advanceArmReachWeight(0, false, 1, timing)).toBe(0)
    })
  })

  describe('aimReachDirection', () => {
    // Mirrors the config values the body resolves: right side allowed to 90°,
    // left only 45° (a right arm crossing further over the chest reads wrong).
    const LIMITS = {
      leftRadians: -THREE.MathUtils.degToRad(characterConfig.armReach.leftAzimuthLimitDegrees),
      rightRadians: THREE.MathUtils.degToRad(characterConfig.armReach.rightAzimuthLimitDegrees),
    }

    it('keeps a front block unchanged at yaw 0 (facing -Z), elevation included', () => {
      const out = new THREE.Vector3()
      aimReachDirection(out, new THREE.Vector3(0, 0, -5), 0, LIMITS)
      expect(out.x).toBeCloseTo(0, 4)
      expect(out.z).toBeCloseTo(-1, 4)

      aimReachDirection(out, new THREE.Vector3(0, 3, -4), 0, LIMITS)
      expect(out.y).toBeCloseTo(0.6, 4)
      expect(out.z).toBeCloseTo(-0.8, 4)
    })

    it('clamps behind blocks to the allowed side: right side for behind-right, left-front diagonal for behind-left', () => {
      const out = new THREE.Vector3()

      // Dead behind: reaches to the right.
      aimReachDirection(out, new THREE.Vector3(0, 0, 5), 0, LIMITS)
      expect(out.x).toBeCloseTo(1, 4)
      expect(out.z).toBeCloseTo(0, 4)

      // Behind and left: at most 45° to the left of forward.
      aimReachDirection(out, new THREE.Vector3(-3, 0, 4), 0, LIMITS)
      expect(out.x).toBeCloseTo(-Math.SQRT1_2, 4)
      expect(out.z).toBeCloseTo(-Math.SQRT1_2, 4)
    })

    it('caps a hard-left block at the 45° left-front diagonal, keeps right-side and front diagonals', () => {
      const out = new THREE.Vector3()

      // Pure left: beyond the chest limit, clamps to the same diagonal.
      aimReachDirection(out, new THREE.Vector3(-5, 0, 0), 0, LIMITS)
      expect(out.x).toBeCloseTo(-Math.SQRT1_2, 4)
      expect(out.z).toBeCloseTo(-Math.SQRT1_2, 4)

      // The exact 45° diagonal passes through.
      aimReachDirection(out, new THREE.Vector3(-4, 0, -4), 0, LIMITS)
      expect(out.x).toBeCloseTo(-Math.SQRT1_2, 4)
      expect(out.z).toBeCloseTo(-Math.SQRT1_2, 4)

      // The right side and a front-half diagonal stay untouched.
      aimReachDirection(out, new THREE.Vector3(5, 0, 0), 0, LIMITS)
      expect(out.x).toBeCloseTo(1, 4)
      expect(out.z).toBeCloseTo(0, 4)

      aimReachDirection(out, new THREE.Vector3(3, 0, -4), 0, LIMITS)
      expect(out.x).toBeCloseTo(0.6, 4)
      expect(out.z).toBeCloseTo(-0.8, 4)
    })

    it('rotates with facingYaw (yaw pi faces +Z) and passes vertical aims through', () => {
      const out = new THREE.Vector3()

      aimReachDirection(out, new THREE.Vector3(0, 0, 5), Math.PI, LIMITS)
      expect(out.z).toBeCloseTo(1, 4)

      aimReachDirection(out, new THREE.Vector3(0, -2, 0), 0, LIMITS)
      expect(out.y).toBeCloseTo(-1, 4)
    })
  })

  // The overlay runs inside `RiggedCharacterBody.update()` after
  // `mixer.update()`, so its cases drive it through a body built on a
  // synthetic right-arm chain.
  describe('over a playing body', () => {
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
    function makeArmModel(clips: THREE.AnimationClip[]): CharacterAssetFile {
      const asset = makeModelAsset(clips)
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
      asset.object.add(arm)
      return asset
    }

    /** Fresh world matrices, then the unit direction the arm points at. */
    function armPointing(body: RiggedCharacterBody, forearm: THREE.Object3D): THREE.Vector3 {
      body.object.updateMatrixWorld(true)
      const shoulder = body.object.getObjectByName(ARM_BONE)!.getWorldPosition(new THREE.Vector3())
      return forearm.getWorldPosition(new THREE.Vector3()).sub(shoulder).normalize()
    }

    /** The elbow bend in degrees: angle between upper-arm and forearm directions. */
    function elbowAngle(body: RiggedCharacterBody): number {
      body.object.updateMatrixWorld(true)
      const shoulder = body.object.getObjectByName(ARM_BONE)!.getWorldPosition(new THREE.Vector3())
      const elbow = body.object.getObjectByName(FOREARM_BONE)!.getWorldPosition(new THREE.Vector3())
      const wrist = body.object.getObjectByName(HAND_BONE)!.getWorldPosition(new THREE.Vector3())
      const upper = elbow.clone().sub(shoulder).normalize()
      const fore = wrist.clone().sub(elbow).normalize()
      return (Math.acos(THREE.MathUtils.clamp(upper.dot(fore), -1, 1)) * 180) / Math.PI
    }

    /** World position of the block the reach aims at: 3 m in front of the shoulder. */
    function blockInFront(body: RiggedCharacterBody): THREE.Vector3 {
      body.object.updateMatrixWorld(true)
      const shoulder = body.object.getObjectByName(ARM_BONE)!.getWorldPosition(new THREE.Vector3())
      return shoulder.add(new THREE.Vector3(0, 0, -3))
    }

    it('turns the reach off when the skeleton lacks the arm bones', () => {
      // A skeleton without the reach bones (unlike any Mixamo character) still
      // plays every state; holding a block neither throws nor disturbs it.
      const body = makeBody(makeModelAsset([hipsLiftClip()]))
      const hips = body.object.getObjectByName('Hips')!

      body.update(
        0.1,
        frameState({ heldBlock: true, heldBlockCenter: new THREE.Vector3(0, 0, -5) }),
      )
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
      const forearm = body.object.getObjectByName(FOREARM_BONE)!

      // Settle into idle first, then place the block 3 m in front of the shoulder
      // (yaw 0 faces -Z) and hold long enough for the weight to rise fully.
      body.update(0.05, frameState())
      const center = blockInFront(body)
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

      const center = blockInFront(body)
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
      body.dispose()
    })

    it('keeps reaching while the locomotion state switches underneath', () => {
      const body = makeBody(makeArmModel([armIdleClip()]))
      const forearm = body.object.getObjectByName(FOREARM_BONE)!

      body.update(0.05, frameState())
      const center = blockInFront(body)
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

      const center = blockInFront(body)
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
})
