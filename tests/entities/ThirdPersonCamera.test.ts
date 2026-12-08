// @vitest-environment happy-dom
import * as THREE from 'three'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { Player } from '../../src/entities/Player'
import { ThirdPersonCamera } from '../../src/entities/ThirdPersonCamera'
import { PhysicsWorld } from '../../src/systems/Physics'
import { FakeLoopHost } from '../helpers/FakeLoopHost'

// Height above the target the camera looks at, and the player's default view
// pitch, whose orbit is 3 up over 6 back.
const LOOK_HEIGHT = 1
const INITIAL_PITCH = Math.atan2(3, 6)
const TARGET_HEIGHT = 1.15
const LOOK_AT_HEIGHT = TARGET_HEIGHT + LOOK_HEIGHT

// What the camera reads from its target; a plain object stands in for a Player.
type Target = { position: THREE.Vector3; facingYaw: number; viewPitch: number }

let host: FakeLoopHost
let physics: PhysicsWorld
let camera: THREE.PerspectiveCamera
let rig: ThirdPersonCamera
let target: Target

beforeEach(() => {
  host = new FakeLoopHost()
  physics = new PhysicsWorld()
  camera = new THREE.PerspectiveCamera()
  target = {
    position: new THREE.Vector3(0, TARGET_HEIGHT, 0),
    facingYaw: 0,
    viewPitch: INITIAL_PITCH,
  }
  rig = new ThirdPersonCamera(host.asEngine(), camera, target as unknown as Player, physics)
})

afterEach(() => {
  rig.dispose()
})

function expectCameraAt(x: number, y: number, z: number): void {
  expect(camera.position.x).toBeCloseTo(x, 3)
  expect(camera.position.y).toBeCloseTo(y, 3)
  expect(camera.position.z).toBeCloseTo(z, 3)
}

describe('ThirdPersonCamera', () => {
  it('sits behind and above the target, looking just above it', () => {
    host.render()

    expectCameraAt(0, TARGET_HEIGHT + 3, 6)
    const direction = camera.getWorldDirection(new THREE.Vector3())
    expect(direction.x).toBeCloseTo(0, 3)
    expect(direction.y).toBeCloseTo(-2 / Math.hypot(2, 6), 3)
    expect(direction.z).toBeCloseTo(-6 / Math.hypot(2, 6), 3)
  })

  it("orbits with the target's yaw and pitch, and follows its position", () => {
    target.facingYaw = Math.PI / 2 // facing -X
    host.render()
    expectCameraAt(6, TARGET_HEIGHT + 3, 0)

    target.position.set(10, 0, -3)
    target.facingYaw = Math.PI // facing +Z
    host.render()
    expectCameraAt(10, 3, -9)

    target.viewPitch = Math.PI / 2 // straight down
    host.render()
    expectCameraAt(10, Math.hypot(3, 6), -3)
  })

  it('pulls in front of geometry between it and the target', () => {
    // A slab 1.85 above the look-at point, straight up on a top-down view.
    physics.addBlock({
      center: new THREE.Vector3(0, LOOK_AT_HEIGHT + 2.35, 0),
      size: new THREE.Vector3(4, 1, 4),
      fixed: true,
    })
    target.viewPitch = Math.PI / 2

    host.render()

    expectCameraAt(0, LOOK_AT_HEIGHT + 0.9 * 1.85, 0)
  })

  it('never comes closer to the target than the minimum distance', () => {
    // A slab just above the look-at point.
    physics.addBlock({
      center: new THREE.Vector3(0, LOOK_AT_HEIGHT + 0.45, 0),
      size: new THREE.Vector3(4, 0.8, 4),
      fixed: true,
    })
    target.viewPitch = Math.PI / 2

    host.render()

    expectCameraAt(0, LOOK_AT_HEIGHT + 0.5, 0)
  })

  it('ignores invisible blocks such as air walls when pulling in', () => {
    // The same occluder as the pull-in case, but invisible like the level
    // boundary air walls: the camera must keep its distance from them.
    physics.addBlock({
      center: new THREE.Vector3(0, LOOK_AT_HEIGHT + 2.35, 0),
      size: new THREE.Vector3(4, 1, 4),
      fixed: true,
      invisible: true,
    })
    target.viewPitch = Math.PI / 2

    host.render()

    // Straight-down orbit puts the eye directly overhead, at the full distance.
    expectCameraAt(0, TARGET_HEIGHT + Math.hypot(3, 6), 0)
  })

  it('pulls in with the same margin when the surface sits just past the desired eye', () => {
    // A slab 6 above the look-at point: 0.29 past the desired eye (5.708), but
    // within the extended ray range of 5.708 / 0.9 ≈ 6.34.
    physics.addBlock({
      center: new THREE.Vector3(0, LOOK_AT_HEIGHT + 6.5, 0),
      size: new THREE.Vector3(4, 1, 4),
      fixed: true,
    })
    target.viewPitch = Math.PI / 2

    host.render()

    expectCameraAt(0, LOOK_AT_HEIGHT + 0.9 * 6, 0)
  })

  it('stops pulling once the surface reaches the extended ray limit', () => {
    // A slab whose bottom face sits exactly at 5.708 / 0.9: the 0.9 margin maps
    // it back onto the desired eye, so the camera stays at its default orbit.
    const rayLimit = (Math.hypot(3, 6) - 1) / 0.9
    physics.addBlock({
      center: new THREE.Vector3(0, LOOK_AT_HEIGHT + rayLimit + 0.5, 0),
      size: new THREE.Vector3(4, 1, 4),
      fixed: true,
    })
    target.viewPitch = Math.PI / 2

    host.render()

    expectCameraAt(0, TARGET_HEIGHT + Math.hypot(3, 6), 0)
  })

  it('stops following after dispose()', () => {
    host.render()
    rig.dispose()
    expect(host.subscriberCount).toBe(0)

    target.position.set(10, 0, 0)
    host.render()

    expectCameraAt(0, TARGET_HEIGHT + 3, 6)
  })
})
