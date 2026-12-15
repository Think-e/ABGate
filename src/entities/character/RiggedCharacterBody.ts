import * as THREE from 'three'
import { characterConfig } from '../../config/character'
import type { CharacterStateName } from '../../config/character'
import { ArmReachOverlay } from './ArmReachOverlay'
import type { CharacterBody, CharacterFrameState } from './CharacterBody'
import {
  characterSpaceSpeeds,
  clipPlaybackRate,
  landingHoldDuration,
  selectAnimationState,
} from './CharacterLocomotion'
import type { CharacterAnimationInput } from './CharacterLocomotion'

/**
 * A rigged character ready to animate: one visible skeleton and one clip per
 * state, all sharing that skeleton. Carries nothing specific to an asset
 * format — `MixamoAssets` prepares one from the FBX downloads.
 */
export interface CharacterRig {
  /**
   * The visible hierarchy, already scaled and placed so it mounts under the
   * player's transform.
   */
  readonly object: THREE.Group
  /** One clip per state, each named after its state. */
  readonly clips: ReadonlyMap<CharacterStateName, THREE.AnimationClip>
}

/**
 * Visible character driven over `AnimationMixer` by the eight-state locomotion
 * and posture machine (`idle`, `forward`, `backward`, `left`, `right`, `jump`,
 * `air`, `landing`): crossfades, ground-speed playback scaling, and cushion
 * holds on `jump` and `landing`. While a block is held, `ArmReachOverlay`
 * layers the right-arm reach on top of every state.
 */
export class RiggedCharacterBody implements CharacterBody {
  readonly object: THREE.Group
  private readonly mixer: THREE.AnimationMixer
  private readonly actions = new Map<CharacterStateName, THREE.AnimationAction>()
  private readonly animInput: CharacterAnimationInput = {
    grounded: true,
    speed: 0,
    forwardComponent: 0,
    lateralComponent: 0,
    landingHoldRemaining: 0,
    jumpHoldRemaining: 0,
  }
  // Goes on after `mixer.update`, over whatever pose the current state plays.
  private readonly armReach: ArmReachOverlay
  private currentState: CharacterStateName = 'idle'
  private landingHoldRemaining = 0
  private jumpHoldRemaining = 0
  // Last frame's grounded flag, so an upward takeoff (jump, not a ledge walk-off)
  // can start the `jump` hold.
  private previousGrounded = true
  private isDisposed = false

  constructor(rig: CharacterRig) {
    this.object = rig.object
    this.mixer = new THREE.AnimationMixer(this.object)
    this.armReach = new ArmReachOverlay(this.object)

    for (const [state, clip] of rig.clips) {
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

    // Touching down after a fall holds the `landing` cushion for as long as
    // the drop warrants (a tiny settle drop warrants none).
    const touchdown = state.grounded && !this.previousGrounded
    if (touchdown) {
      const hold = landingHoldDuration(state.landingFallDistance, characterConfig)
      if (hold > 0) {
        this.landingHoldRemaining = hold
      }
    }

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
    this.armReach.update(deltaTime, state)
  }

  reset(): void {
    if (this.isDisposed) return

    this.landingHoldRemaining = 0
    this.jumpHoldRemaining = 0
    this.armReach.reset()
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
}
