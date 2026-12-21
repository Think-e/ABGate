import * as THREE from 'three'
import { beforeEach, describe, expect, it } from 'vitest'

import { cameraConfig } from '../../../src/config/camera'
import { CameraShake } from '../../../src/entities/camera/CameraShake'

// The shake numbers the module reads, and the clock position where the sway
// sits at its quarter period: there sin(2π·f·t) = 1, the vertical bounce
// (twice the frequency) sits at sin(π) = 0, and the roll (opposite phase) is
// at its negative extreme.
const SHAKE = cameraConfig.shake
const QUARTER_PERIOD = 1 / (4 * SHAKE.frequencyHz.right)
// One fixed step, for clock time whose decay the tests account for.
const STEP = 1 / 60

// An identity-orientation camera parked away from the origin, so the shake's
// translateX / translateY read directly as world-axis offsets.
let camera: THREE.PerspectiveCamera
let basePosition: THREE.Vector3
let baseQuaternion: THREE.Quaternion
let shake: CameraShake

beforeEach(() => {
  camera = new THREE.PerspectiveCamera()
  camera.position.set(1, 2, 3)
  basePosition = camera.position.clone()
  baseQuaternion = camera.quaternion.clone()
  shake = new CameraShake()
})

describe('CameraShake', () => {
  /** Zero trauma must leave the camera untouched: position bit-exact, orientation at the identity. */
  function expectStill(): void {
    expect(camera.position).toEqual(basePosition)
    for (const component of ['x', 'y', 'z', 'w'] as const) {
      expect(camera.quaternion[component]).toBeCloseTo(baseQuaternion[component], 12)
    }
  }

  it('touches nothing while the trauma is zero', () => {
    shake.update(0.5, 0)
    shake.apply(camera, SHAKE.thirdPerson)

    expectStill()
  })

  it('starts every channel from zero when an event rewinds the clock', () => {
    shake.add(1)
    shake.update(0.25, 0) // part of a swing first
    shake.add(0.5) // the landing: clock back to zero, so all sines are 0
    shake.apply(camera, SHAKE.thirdPerson)

    expectStill()
  })

  it('caps the trauma at one even when the boosts sum past it', () => {
    shake.add(0.9)
    shake.add(0.9) // 1.8 total, held at the cap
    shake.update(QUARTER_PERIOD, 0)
    shake.apply(camera, SHAKE.firstPerson)

    // The quarter period also decays: 1.6 per second over 1/(4·1.8) s takes
    // 2/9 of the trauma, leaving 7/9 of the cap — not of the 1.8 the boosts
    // summed to.
    const scale = (7 / 9) ** 2
    expect(camera.position.x).toBeCloseTo(1 + SHAKE.firstPerson.positionAmplitude * scale, 5)
    expect(camera.position.y).toBeCloseTo(2, 5) // the bounce is at sin(π) = 0 here
    expect(camera.rotation.z).toBeCloseTo(
      -THREE.MathUtils.degToRad(SHAKE.firstPerson.rollDegrees) * scale,
      5,
    )
  })

  it('adds trauma per meter of landing and per m/s of wall impact', () => {
    shake.addLanding(0.5) // 0.6 trauma per meter × 0.5
    shake.addWallHit(2) // + 0.25 per m/s × 2; the hit rewinds the clock again
    shake.update(QUARTER_PERIOD, 0) // the quarter period drains 2/9 of full trauma
    shake.apply(camera, SHAKE.thirdPerson)

    const scale = (SHAKE.landingTraumaPerMeter * 0.5 + SHAKE.wallTraumaPerSpeed * 2 - 2 / 9) ** 2
    expect(camera.position.x).toBeCloseTo(1 + SHAKE.thirdPerson.positionAmplitude * scale, 5)
  })

  it('holds the trauma at the movement floor and scales offsets by its square', () => {
    // Full speed while grounded: the floor re-raises the trauma to moveTrauma
    // every frame even as the decay drains it.
    shake.update(STEP, 1)
    shake.update(QUARTER_PERIOD - STEP, 1)
    shake.apply(camera, SHAKE.thirdPerson)

    expect(camera.position.x).toBeCloseTo(1 + 0.25 * SHAKE.thirdPerson.positionAmplitude, 5)
    expect(camera.rotation.z).toBeCloseTo(
      -0.25 * THREE.MathUtils.degToRad(SHAKE.thirdPerson.rollDegrees),
      5,
    )
  })

  it('decays linearly to zero and stays there', () => {
    shake.add(1)
    shake.update(1 / SHAKE.decayPerSecond, 0)
    shake.apply(camera, SHAKE.thirdPerson)

    expectStill()
  })
})
