import * as THREE from 'three'
import { describe, expect, it, vi } from 'vitest'

import { characterConfig } from '../../../src/config/character'
import { frameState, hipsLiftClip, makeBody, makeModelAsset } from '../../helpers/characterRig'

describe('RiggedCharacterBody', () => {
  it('applies idle frame 0 immediately on construction so a paused boot menu is not T-posed', () => {
    const body = makeBody(makeModelAsset([hipsLiftClip()]))
    const hips = body.object.getObjectByName('Hips')!

    expect(body.state).toBe('idle')
    expect(hips.position.y).toBeCloseTo(1, 5)
    body.dispose()
  })

  it('scales the model to the target height with the feet on the cylinder bottom', () => {
    const body = makeBody(makeModelAsset([hipsLiftClip()]))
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
    const body = makeBody(makeModelAsset([hipsLiftClip()]))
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
    const body = makeBody(makeModelAsset([hipsLiftClip()]))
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
    const body = makeBody(makeModelAsset([hipsLiftClip()]), { forward: forwardClip })
    const hips = body.object.getObjectByName('Hips')!

    // Move at half the forward reference speed: finish the crossfade first, then step 0.2 s
    // so Hips rises by 0.2 * 0.5 * 10 = 1.0 m (instead of 2.0 m at 1x).
    const halfSpeed = (characterConfig.referenceSpeeds.forward ?? 1) * 0.5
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

  it('plays landing from its touchdown offset when grounded turns true and scales hold to drop height', () => {
    // Landing clip maps time [0, 1] linearly onto Hips.y [0, 1] so clip start time is observable.
    const landClip = new THREE.AnimationClip('landing', 1, [
      new THREE.VectorKeyframeTrack('Hips.position', [0, 1], [0, 0, 0, 0, 1, 0]),
    ])
    const body = makeBody(makeModelAsset([hipsLiftClip()]), { landing: landClip })
    const hips = body.object.getObjectByName('Hips')!

    // Every landing here is one airborne frame, then the grounded frame that
    // reports the drop through the snapshot.

    // Tiny settle drop below landingMinFallDistance stays in idle.
    body.update(0.05, frameState({ grounded: false }))
    body.update(0.05, frameState({ landingFallDistance: 0.05 }))
    expect(body.state).toBe('idle')

    // Plain jump (~1.1 m): enters landing at clipStartSeconds.landing and holds for ~0.38 s.
    body.update(0.05, frameState({ grounded: false }))
    body.update(0.15, frameState({ landingFallDistance: 1.1 })) // finishes the 0.1 s landing crossfade
    expect(body.state).toBe('landing')
    expect(hips.position.y).toBeCloseTo((characterConfig.clipStartSeconds.landing ?? 0) + 0.15, 2)

    // Still holding at 0.30 s total, then exits to idle once the ~0.38 s hold expires.
    body.update(0.15, frameState())
    expect(body.state).toBe('landing')
    body.update(0.15, frameState())
    body.update(0.05, frameState())
    expect(body.state).toBe('idle')

    // High drop (3.5 m, ~0.67 s hold): stays in landing well past the plain-jump duration.
    body.update(0.05, frameState({ grounded: false }))
    body.update(0.5, frameState({ landingFallDistance: 3.5 }))
    expect(body.state).toBe('landing')

    // Moving away cancels the hold so stopping immediately after goes to idle, not landing.
    body.update(0.05, frameState({ velocity: new THREE.Vector3(0, 0, -5) }))
    expect(body.state).toBe('forward')
    body.update(0.05, frameState())
    expect(body.state).toBe('idle')

    // Reset clears an active landing hold and returns to idle immediately.
    body.update(0.05, frameState({ grounded: false }))
    body.update(0.05, frameState({ landingFallDistance: 3.5 }))
    expect(body.state).toBe('landing')
    body.reset()
    expect(body.state).toBe('idle')
    expect(hips.position.y).toBeCloseTo(1, 5)
    body.update(0.05, frameState())
    expect(body.state).toBe('idle')
    body.dispose()
  })

  it('plays jump on an upward takeoff, falls through to air, and lands back to idle', () => {
    const body = makeBody(makeModelAsset([hipsLiftClip()])) // default 1 s jump clip (0.67 s playable -> 0.70 s min hold)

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

    // Touching down again without a fall to hold settles into idle.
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
    const body = makeBody(makeModelAsset([hipsLiftClip()]), { jump: jumpClip })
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
    const body = makeBody(makeModelAsset([hipsLiftClip()]))

    // First airborne frame already falls (gravity applied during the step).
    body.update(0.05, frameState({ grounded: false, velocity: new THREE.Vector3(0, -0.33, 5) }))
    expect(body.state).toBe('air')

    // No delayed takeoff afterwards either.
    body.update(0.05, frameState({ grounded: false, velocity: new THREE.Vector3(0, -2, 5) }))
    expect(body.state).toBe('air')
    body.dispose()
  })

  it('reset() cancels an active jump hold back to idle and disarms the takeoff', () => {
    const body = makeBody(makeModelAsset([hipsLiftClip()]))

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

  it('dispose() releases every mesh and material once', () => {
    const model = makeModelAsset([hipsLiftClip()])
    const mesh = model.object.children.find(
      (child): child is THREE.Mesh => child instanceof THREE.Mesh,
    )!
    const geometryDispose = vi.spyOn(mesh.geometry, 'dispose')
    const materialDispose = vi.spyOn(mesh.material as THREE.MeshStandardMaterial, 'dispose')

    const body = makeBody(model)
    body.dispose()
    body.dispose()

    expect(geometryDispose).toHaveBeenCalledTimes(1)
    expect(materialDispose).toHaveBeenCalledTimes(1)

    // Touching down after dispose does not revive or throw.
    body.update(0.05, frameState({ grounded: false }))
    body.update(0.05, frameState({ landingFallDistance: 2 }))
    expect(body.state).toBe('idle')
  })
})
