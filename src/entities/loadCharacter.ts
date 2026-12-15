import * as THREE from 'three'
import { FBXLoader } from 'three/examples/jsm/loaders/FBXLoader.js'
import { characterConfig } from '../config/character'
import { REQUIRED_STATE_NAMES } from '../config/character'
import type { CharacterStateName } from '../config/character'
import { eventBus } from '../core/EventSystem'
import {
  advanceArmReachWeight,
  aimReachDirection,
  characterSpaceSpeeds,
  clipPlaybackRate,
  landingHoldDuration,
  selectAnimationState,
} from './CharacterAnimator'
import type { CharacterAnimationInput, ArmReachLimits } from './CharacterAnimator'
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
 * Drives a seven-state locomotion and posture machine over `AnimationMixer`
 * (`idle`, `forward`, `backward`, `left`, `right`, `air`, `landing`) with
 * crossfades, ground-speed playback scaling, and `player:landed` cushion holds.
 * While a block is held, the right arm is layered on top of every state,
 * reaching toward the block from the freshly mixed pose.
 */
export class FbxCharacterBody implements CharacterBody {
  readonly object: THREE.Group
  private readonly mixer: THREE.AnimationMixer
  private readonly clips = new Map<CharacterStateName, THREE.AnimationClip>()
  private readonly actions = new Map<CharacterStateName, THREE.AnimationAction>()
  private readonly animInput: CharacterAnimationInput = {
    grounded: true,
    speed: 0,
    forwardComponent: 0,
    lateralComponent: 0,
    landingHoldRemaining: 0,
    jumpHoldRemaining: 0,
  }
  // The right-arm chain bent toward the held block on top of any state's pose.
  // The bones are optional: a skeleton without them still plays every state,
  // just without the reach (checked against the real files by the assets test).
  private readonly armBone: THREE.Bone | null
  private readonly forearmBone: THREE.Bone | null
  private readonly handBone: THREE.Bone | null
  private armReachWeight = 0
  // The bones the reach writes (upper arm, plus the forearm when it can be
  // straightened). For each: the animated local quaternion as the mixer wrote
  // it this frame, and what the overlay left in the property. PropertyMixer
  // skips setValue when a clip's result is unchanged since the previous frame
  // (constant segments, clamped landing/jump end poses), so the property can
  // still hold last frame's aimed value; the pair detects that and restores
  // the true pose before overlaying again, keeping the overlay from
  // compounding onto itself.
  private readonly overlayBones: {
    bone: THREE.Bone
    animated: THREE.Quaternion
    overlayed: THREE.Quaternion
    overlaid: boolean
  }[] = []
  // Scratch state of the per-frame reach overlay, so it allocates nothing.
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
  private readonly unsubscribeLanded: () => void
  private currentState: CharacterStateName = 'idle'
  private landingHoldRemaining = 0
  private jumpHoldRemaining = 0
  // Last frame's grounded flag, so an upward takeoff (jump, not a ledge walk-off)
  // can start the `jump` hold.
  private previousGrounded = true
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

    for (const state of REQUIRED_STATE_NAMES) {
      if (!this.clips.has(state)) {
        throw new Error(`character assets are missing the ${state} animation`)
      }
    }

    this.object = this.normalize(idleRoot)
    this.mixer = new THREE.AnimationMixer(this.object)

    // The reach pose needs the real right-arm bones; a skeleton without them
    // skips the overlay instead of failing the whole body. Straightening the
    // forearm also needs the wrist as its direction probe.
    const armBone = this.object.getObjectByName(characterConfig.armReach.armBoneName)
    const forearmBone = this.object.getObjectByName(characterConfig.armReach.forearmBoneName)
    const handBone = this.object.getObjectByName(characterConfig.armReach.handBoneName)
    this.armBone = armBone instanceof THREE.Bone ? armBone : null
    this.forearmBone = forearmBone instanceof THREE.Bone ? forearmBone : null
    this.handBone = handBone instanceof THREE.Bone ? handBone : null
    if (this.armBone) {
      this.overlayBones.push({
        bone: this.armBone,
        animated: new THREE.Quaternion(),
        overlayed: new THREE.Quaternion(),
        overlaid: false,
      })
    }
    if (this.armBone && this.forearmBone && this.handBone) {
      this.overlayBones.push({
        bone: this.forearmBone,
        animated: new THREE.Quaternion(),
        overlayed: new THREE.Quaternion(),
        overlaid: false,
      })
    }

    for (const [state, clip] of this.clips) {
      if (state === 'jump') {
        // Mixamo's In Place zeroes X/Z root motion only, leaving a baked
        // vertical jump lift on the hips track. Clamp upward lift to frame 0's
        // standing height (keeping the downward push-off crouch) so physics
        // alone drives jump height and transitions into `air` / `landing` do
        // not pop vertically.
        this.clampUpwardRootLift(clip)
      }
      const action = this.mixer.clipAction(clip)
      if (state === 'landing' || state === 'jump') {
        // Play posture clips once and hold their end instead of looping.
        action.setLoop(THREE.LoopOnce, 1)
        action.clampWhenFinished = true
      }
      this.actions.set(state, action)
    }

    this.actions.get('idle')!.play()
    // Apply frame 0 right away so a body mounted while paused (boot menu)
    // shows the standing pose instead of the bind T-pose.
    this.mixer.update(0)

    this.unsubscribeLanded = eventBus.on('player:landed', ({ fallDistance }) => {
      if (this.isDisposed) return
      const hold = landingHoldDuration(fallDistance, characterConfig)
      if (hold > 0) {
        this.landingHoldRemaining = hold
      }
    })
  }

  /** Currently active animation state. */
  get state(): CharacterStateName {
    return this.currentState
  }

  update(deltaTime: number, state: CharacterFrameState): void {
    // Paused simulation (menu, cleared) freezes both the state machine and the
    // mixer so the backdrop stays completely still.
    if (this.isDisposed || state.paused) return

    characterSpaceSpeeds(this.animInput, state.velocity, state.facingYaw)
    this.animInput.grounded = state.grounded

    // An upward takeoff (a jump, not a ledge walk-off whose vertical velocity
    // is already negative) arms `jump` for at least `jumpHoldMinSeconds` (or
    // the clip's playable remainder if longer); staying airborne past that
    // falls through to `air`.
    const takeoff = !state.grounded && this.previousGrounded && state.velocity.y > 0
    if (takeoff) {
      const jumpAction = this.actions.get('jump')!
      const playable = jumpAction.getClip().duration - (characterConfig.clipStartSeconds.jump ?? 0)
      this.jumpHoldRemaining = Math.max(playable, characterConfig.jumpHoldMinSeconds)
    }
    this.previousGrounded = state.grounded

    this.animInput.landingHoldRemaining = this.landingHoldRemaining
    this.animInput.jumpHoldRemaining = this.jumpHoldRemaining

    const next = selectAnimationState(this.animInput, characterConfig.idleSpeedThreshold)
    if (next !== this.currentState) {
      this.transitionTo(next)
    }

    if (next === 'landing' || next === 'jump') {
      const field = next === 'landing' ? 'landingHoldRemaining' : 'jumpHoldRemaining'
      this[field] = Math.max(0, this[field] - deltaTime)
    } else {
      // Running away, jumping again, or falling on cancels any remaining hold
      // so a later stop does not replay a delayed crouch or takeoff.
      this.landingHoldRemaining = 0
      this.jumpHoldRemaining = 0
    }

    const active = this.actions.get(this.currentState)!
    active.setEffectiveTimeScale(
      clipPlaybackRate(this.currentState, this.animInput.speed, characterConfig.referenceSpeeds),
    )

    this.mixer.update(deltaTime)

    // The reach overlay goes on last: the mixer has written this frame's pose,
    // so the arm aims from whatever idle, walk, or jump pose is playing.
    this.applyArmReach(deltaTime, state)
  }

  reset(): void {
    if (this.isDisposed) return

    this.landingHoldRemaining = 0
    this.jumpHoldRemaining = 0
    this.armReachWeight = 0
    // Undo a leftover aimed value before the mixer rebinds, so the rebinding
    // saves the animated pose as its original instead of the reach pose.
    for (const entry of this.overlayBones) {
      if (entry.overlaid) {
        entry.bone.quaternion.copy(entry.animated)
        entry.overlaid = false
      }
    }
    this.previousGrounded = true
    this.mixer.stopAllAction()
    this.currentState = 'idle'
    const idle = this.actions.get('idle')!
    idle.reset()
    idle.setEffectiveTimeScale(1)
    idle.setEffectiveWeight(1)
    idle.play()
    this.mixer.update(0)
  }

  dispose(): void {
    if (this.isDisposed) return

    this.isDisposed = true
    this.unsubscribeLanded()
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

  /** Crossfade from the current state into `next`, applying any clip start offset. */
  private transitionTo(next: CharacterStateName): void {
    const from = this.actions.get(this.currentState)!
    const to = this.actions.get(next)!
    const duration = characterConfig.crossFadeByState[next] ?? characterConfig.crossFadeSeconds
    const startOffset = characterConfig.clipStartSeconds[next] ?? 0
    const clipDuration = to.getClip().duration

    to.reset()
    if (startOffset > 0 && clipDuration > 0) {
      to.time = Math.min(startOffset, clipDuration)
    }
    to.setEffectiveTimeScale(1)
    to.setEffectiveWeight(1)
    to.play()
    from.crossFadeTo(to, duration, false)
    this.currentState = next
  }

  /**
   * Layer the held-block reach over the freshly mixed pose: rotate the right
   * arm about its shoulder pivot toward the block, then straighten the elbow
   * so the forearm and hand come in line with the upper arm instead of
   * keeping the running and jumping clips' bends — idle, walking, and jumping
   * all carry the pose at once. The weight ramps up while a block is held and
   * back down after release; at zero both bones are left exactly as the mixer
   * wrote them.
   *
   * Runs after `mixer.update`. The mixer rewrites animated bone locals from
   * the clips every frame except where its change detection skips the write
   * (see `overlayBones`), so the overlay starts each frame from the true
   * animated pose and never accumulates across frames.
   */
  private applyArmReach(deltaTime: number, state: CharacterFrameState): void {
    this.armReachWeight = advanceArmReachWeight(
      this.armReachWeight,
      state.heldBlock,
      deltaTime,
      characterConfig.armReach,
    )
    const armBone = this.armBone
    if (!armBone) return

    if (this.armReachWeight <= 0) {
      // The reach is over: undo a leftover aimed value so the bone carries the
      // animated pose even where the mixer skips its own writes.
      for (const entry of this.overlayBones) {
        if (entry.overlaid) {
          entry.bone.quaternion.copy(entry.animated)
          entry.overlaid = false
        }
      }
      return
    }
    // The property equals what the overlay wrote last frame exactly when the
    // mixer skipped the write; put the animated pose back before overlaying.
    for (const entry of this.overlayBones) {
      if (entry.overlaid && entry.bone.quaternion.equals(entry.overlayed)) {
        entry.bone.quaternion.copy(entry.animated)
      }
      entry.overlaid = false
    }

    // World matrices of the shoulder chain: the mixer wrote fresh locals, but
    // the renderer only refreshes world matrices later, so this frame's aim
    // needs them updated now.
    armBone.updateWorldMatrix(true, true)
    armBone.getWorldPosition(this.shoulderWorld)
    this.forearmBone!.getWorldPosition(this.elbowWorld)
    // Where the pose points the arm now, and where it should point; the aim's
    // azimuth is clamped asymmetrically — never backward, and on the left only
    // as far as the chest allows.
    this.pointingDir.copy(this.elbowWorld).sub(this.shoulderWorld).normalize()
    this.toBlock.copy(state.heldBlockCenter).sub(this.shoulderWorld)
    aimReachDirection(this.aimDir, this.toBlock, state.facingYaw, this.aimLimits)

    // Partial weight = a partial turn toward the block, then into the arm
    // bone's local space (its parent's world rotation is the clavicle's).
    const armEntry = this.overlayBones[0]
    armEntry.animated.copy(armBone.quaternion)
    this.fullAim.setFromUnitVectors(this.pointingDir, this.aimDir)
    this.aimRotation.identity().slerp(this.fullAim, this.armReachWeight)
    armBone.parent!.getWorldQuaternion(this.parentWorldQuat)
    this.localAim.copy(this.parentWorldQuat).invert()
    this.localAim.multiply(this.aimRotation).multiply(this.parentWorldQuat)
    armBone.quaternion.premultiply(this.localAim)
    armEntry.overlayed.copy(armBone.quaternion)
    armEntry.overlaid = true

    // Straighten the elbow: refresh the chain with the aimed arm, then turn
    // the forearm so it lines up with the upper arm (a fraction under full
    // alignment keeps a sliver of bend), hand riding along as its child.
    const forearmEntry = this.overlayBones[1]
    if (!forearmEntry) return
    armBone.updateWorldMatrix(true, true)
    this.forearmBone!.getWorldPosition(this.elbowWorld)
    this.handBone!.getWorldPosition(this.wristWorld)
    this.forearmDir.copy(this.wristWorld).sub(this.elbowWorld).normalize()
    this.pointingDir.copy(this.elbowWorld).sub(this.shoulderWorld).normalize()
    this.fullAim.setFromUnitVectors(this.forearmDir, this.pointingDir)
    this.aimRotation.identity().slerp(this.fullAim, this.armReachWeight * this.elbowStraighten)
    armBone.getWorldQuaternion(this.parentWorldQuat)
    this.localAim.copy(this.parentWorldQuat).invert()
    this.localAim.multiply(this.aimRotation).multiply(this.parentWorldQuat)
    forearmEntry.animated.copy(this.forearmBone!.quaternion)
    this.forearmBone!.quaternion.premultiply(this.localAim)
    forearmEntry.overlayed.copy(this.forearmBone!.quaternion)
    forearmEntry.overlaid = true
  }

  /** The reach azimuth limits in radians, resolved once from the config. */
  private readonly aimLimits: ArmReachLimits = {
    leftRadians: -THREE.MathUtils.degToRad(characterConfig.armReach.leftAzimuthLimitDegrees),
    rightRadians: THREE.MathUtils.degToRad(characterConfig.armReach.rightAzimuthLimitDegrees),
  }
  /** Fraction of the elbow bend the straightening removes. */
  private readonly elbowStraighten = characterConfig.armReach.elbowStraighten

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

  /**
   * Cap any upward Y lift on the root `.position` track to frame 0's height
   * while leaving downward crouch motion untouched.
   */
  private clampUpwardRootLift(clip: THREE.AnimationClip): void {
    const posTrack = clip.tracks.find((track) => track.name.endsWith('.position'))
    if (!posTrack || posTrack.values.length < 3) return

    const baselineY = posTrack.values[1]
    for (let i = 1; i < posTrack.values.length; i += 3) {
      if (posTrack.values[i] > baselineY) {
        posTrack.values[i] = baselineY
      }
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
  return new FbxCharacterBody(new Map(entries))
}
