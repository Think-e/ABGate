import * as THREE from 'three'

import { characterConfig } from '../../config/character'
import type { CharacterFrameState } from './CharacterBody'

/** Seconds in `deltaTime` it takes the reach weight to move toward its target. */
export interface ArmReachTiming {
  readonly riseSeconds: number
  readonly fallSeconds: number
}

/**
 * Advance the held-block reach weight one render frame: a linear ramp to 1
 * over `riseSeconds` while a block is held, back to 0 over `fallSeconds` once
 * released, clamped at both ends so it can neither overshoot nor restart.
 */
export function advanceArmReachWeight(
  current: number,
  holding: boolean,
  deltaTime: number,
  timing: ArmReachTiming,
): number {
  const rate = holding ? 1 / timing.riseSeconds : -1 / timing.fallSeconds
  return THREE.MathUtils.clamp(current + rate * deltaTime, 0, 1)
}

/**
 * Anatomy limits of the reach azimuth in radians, measured from the facing:
 * negative is to the character's left, positive to its right. The right arm
 * sweeps the whole front out to the side, but stops short of crossing the
 * chest on the left.
 */
export interface ArmReachLimits {
  readonly leftRadians: number
  readonly rightRadians: number
}

/**
 * The unit world direction an arm reaches toward the block, from
 * `toBlock` (shoulder-to-block, unnormalized), never twisting backward and
 * never crossing over to the far left: the character-space azimuth is
 * clamped to `[leftRadians, rightRadians]` measured from the facing, so a
 * block behind or hard left reaches at most to the clamped side point while
 * the front-half is untouched. Elevation is left alone — reaching down at a
 * block on the ground or up at a raised one is wanted. Near-vertical
 * directions have no azimuth to clamp and pass through unchanged.
 */
export function aimReachDirection(
  out: THREE.Vector3,
  toBlock: THREE.Vector3,
  facingYaw: number,
  limits: ArmReachLimits,
): THREE.Vector3 {
  const sin = Math.sin(facingYaw)
  const cos = Math.cos(facingYaw)
  // Character space, matching `characterSpaceSpeeds`: positive x is right,
  // positive z is forward.
  const right = toBlock.x * cos + toBlock.z * -sin
  const forward = toBlock.x * -sin + toBlock.z * -cos
  const horizontal = Math.hypot(right, forward)
  if (horizontal < 1e-6) return out.copy(toBlock).normalize()

  const azimuth = THREE.MathUtils.clamp(
    Math.atan2(right, forward),
    limits.leftRadians,
    limits.rightRadians,
  )
  const clampedRight = horizontal * Math.sin(azimuth)
  const clampedForward = horizontal * Math.cos(azimuth)
  // Back to world: right = (cos, 0, -sin), forward = (-sin, 0, -cos).
  return out
    .set(
      clampedRight * cos + clampedForward * -sin,
      toBlock.y,
      clampedRight * -sin + clampedForward * -cos,
    )
    .normalize()
}

/**
 * One bone the reach overlays. `animated` is the local quaternion as the
 * mixer wrote it this frame, `overlayed` what the overlay left in the
 * property. PropertyMixer skips setValue when a clip's result is unchanged
 * since the previous frame (constant segments, clamped landing/jump end
 * poses), so the property can still hold last frame's aimed value; the pair
 * detects that and restores the true pose before overlaying again, keeping
 * the overlay from compounding onto itself.
 */
interface OverlaidBone {
  readonly bone: THREE.Bone
  readonly animated: THREE.Quaternion
  readonly overlayed: THREE.Quaternion
  overlaid: boolean
}

/**
 * The held-block reach: the right-arm chain bent toward the block on top of
 * whatever pose the state machine is playing — idle, walking, and jumping
 * all carry it at once. The weight ramps up while a block is held and back
 * down after release; at zero both bones are left exactly as the mixer wrote
 * them.
 *
 * Runs after `mixer.update`. The mixer rewrites animated bone locals from
 * the clips every frame except where its change detection skips the write
 * (see `OverlaidBone`), so the overlay starts each frame from the true
 * animated pose and never accumulates across frames.
 */
export class ArmReachOverlay {
  /**
   * The right-arm chain, upper arm first, plus the wrist as the probe the
   * elbow straightening measures the forearm by. Null when the skeleton lacks
   * any of the three bones: the body then still plays every state, just
   * without the reach (checked against the real files by the assets test).
   */
  private readonly chain: {
    readonly bones: readonly [OverlaidBone, OverlaidBone]
    readonly hand: THREE.Bone
  } | null
  private weight = 0
  /** The reach azimuth limits in radians, resolved once from the config. */
  private readonly aimLimits: ArmReachLimits = {
    leftRadians: -THREE.MathUtils.degToRad(characterConfig.armReach.leftAzimuthLimitDegrees),
    rightRadians: THREE.MathUtils.degToRad(characterConfig.armReach.rightAzimuthLimitDegrees),
  }
  /** Fraction of the elbow bend the straightening removes. */
  private readonly elbowStraighten = characterConfig.armReach.elbowStraighten
  // Scratch state of the per-frame reach, so it allocates nothing.
  private readonly shoulderWorld = new THREE.Vector3()
  private readonly elbowWorld = new THREE.Vector3()
  private readonly wristWorld = new THREE.Vector3()
  private readonly toBlock = new THREE.Vector3()
  private readonly pointingDir = new THREE.Vector3()
  private readonly aimDir = new THREE.Vector3()
  private readonly forearmDir = new THREE.Vector3()
  private readonly fullAim = new THREE.Quaternion()
  private readonly aimRotation = new THREE.Quaternion()
  private readonly parentWorldQuat = new THREE.Quaternion()
  private readonly localAim = new THREE.Quaternion()

  constructor(root: THREE.Object3D) {
    const findBone = (name: string): THREE.Bone | null => {
      const node = root.getObjectByName(name)
      return node instanceof THREE.Bone ? node : null
    }
    const arm = findBone(characterConfig.armReach.armBoneName)
    const forearm = findBone(characterConfig.armReach.forearmBoneName)
    const hand = findBone(characterConfig.armReach.handBoneName)
    this.chain =
      arm && forearm && hand
        ? {
            bones: [
              {
                bone: arm,
                animated: new THREE.Quaternion(),
                overlayed: new THREE.Quaternion(),
                overlaid: false,
              },
              {
                bone: forearm,
                animated: new THREE.Quaternion(),
                overlayed: new THREE.Quaternion(),
                overlaid: false,
              },
            ],
            hand,
          }
        : null
  }

  /**
   * Layer the reach over the pose the mixer has just written: rotate the
   * right arm about its shoulder pivot toward the block, then straighten the
   * elbow so the forearm and hand come in line with the upper arm instead of
   * keeping the running and jumping clips' bends.
   */
  update(deltaTime: number, state: CharacterFrameState): void {
    this.weight = advanceArmReachWeight(
      this.weight,
      state.heldBlock,
      deltaTime,
      characterConfig.armReach,
    )
    const chain = this.chain
    if (!chain) return

    if (this.weight <= 0) {
      // The reach is over: undo a leftover aimed value so the bone carries the
      // animated pose even where the mixer skips its own writes.
      this.restoreAnimatedPose()
      return
    }
    // The property equals what the overlay wrote last frame exactly when the
    // mixer skipped the write; put the animated pose back before overlaying.
    for (const entry of chain.bones) {
      if (entry.overlaid && entry.bone.quaternion.equals(entry.overlayed)) {
        entry.bone.quaternion.copy(entry.animated)
      }
      entry.overlaid = false
    }
    const [upper, forearm] = chain.bones
    const armBone = upper.bone
    const forearmBone = forearm.bone

    // World matrices of the shoulder chain: the mixer wrote fresh locals, but
    // the renderer only refreshes world matrices later, so this frame's aim
    // needs them updated now.
    armBone.updateWorldMatrix(true, true)
    armBone.getWorldPosition(this.shoulderWorld)
    forearmBone.getWorldPosition(this.elbowWorld)
    // Where the pose points the arm now, and where it should point; the aim's
    // azimuth is clamped asymmetrically — never backward, and on the left only
    // as far as the chest allows.
    this.pointingDir.copy(this.elbowWorld).sub(this.shoulderWorld).normalize()
    this.toBlock.copy(state.heldBlockCenter).sub(this.shoulderWorld)
    aimReachDirection(this.aimDir, this.toBlock, state.facingYaw, this.aimLimits)

    // Partial weight = a partial turn toward the block, then into the arm
    // bone's local space (its parent's world rotation is the clavicle's).
    upper.animated.copy(armBone.quaternion)
    this.fullAim.setFromUnitVectors(this.pointingDir, this.aimDir)
    this.aimRotation.identity().slerp(this.fullAim, this.weight)
    armBone.parent!.getWorldQuaternion(this.parentWorldQuat)
    this.localAim.copy(this.parentWorldQuat).invert()
    this.localAim.multiply(this.aimRotation).multiply(this.parentWorldQuat)
    armBone.quaternion.premultiply(this.localAim)
    upper.overlayed.copy(armBone.quaternion)
    upper.overlaid = true

    // Straighten the elbow: refresh the chain with the aimed arm, then turn
    // the forearm so it lines up with the upper arm (a fraction under full
    // alignment keeps a sliver of bend), hand riding along as its child.
    armBone.updateWorldMatrix(true, true)
    forearmBone.getWorldPosition(this.elbowWorld)
    chain.hand.getWorldPosition(this.wristWorld)
    this.forearmDir.copy(this.wristWorld).sub(this.elbowWorld).normalize()
    this.pointingDir.copy(this.elbowWorld).sub(this.shoulderWorld).normalize()
    this.fullAim.setFromUnitVectors(this.forearmDir, this.pointingDir)
    this.aimRotation.identity().slerp(this.fullAim, this.weight * this.elbowStraighten)
    armBone.getWorldQuaternion(this.parentWorldQuat)
    this.localAim.copy(this.parentWorldQuat).invert()
    this.localAim.multiply(this.aimRotation).multiply(this.parentWorldQuat)
    forearm.animated.copy(forearmBone.quaternion)
    forearmBone.quaternion.premultiply(this.localAim)
    forearm.overlayed.copy(forearmBone.quaternion)
    forearm.overlaid = true
  }

  /**
   * Drop the reach at once, and put the animated pose back on every bone the
   * overlay still holds. Bones a clip binds get overwritten by the mixer
   * itself when its actions stop; the restore is for bones no clip drives,
   * which the mixer never touches and which would keep the aimed value.
   */
  reset(): void {
    this.weight = 0
    this.restoreAnimatedPose()
  }

  /** Put the animated pose back on every bone the reach still overlays. */
  private restoreAnimatedPose(): void {
    for (const entry of this.chain?.bones ?? []) {
      if (entry.overlaid) {
        entry.bone.quaternion.copy(entry.animated)
        entry.overlaid = false
      }
    }
  }
}
