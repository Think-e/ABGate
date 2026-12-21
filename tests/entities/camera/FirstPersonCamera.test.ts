import * as THREE from 'three'
import { beforeEach, describe, expect, it } from 'vitest'

import { FirstPersonCamera } from '../../../src/entities/camera/FirstPersonCamera'
import type { Player } from '../../../src/entities/Player'

// The eye rides the target position — the collision cylinder's center, 1.15
// above the ground at rest — at eyeHeightOffset 0.9, i.e. 2 m above the feet.
const EYE_OFFSET = 0.9
const TARGET_HEIGHT = 1.15
const EYE_Y = TARGET_HEIGHT + EYE_OFFSET

// What the camera reads from its target; a plain object stands in for a Player.
type Target = { position: THREE.Vector3; facingYaw: number; viewPitch: number }

let camera: THREE.PerspectiveCamera
let rig: FirstPersonCamera
let target: Target

beforeEach(() => {
  camera = new THREE.PerspectiveCamera()
  target = { position: new THREE.Vector3(0, TARGET_HEIGHT, 0), facingYaw: 0, viewPitch: 0 }
  rig = new FirstPersonCamera(camera, target as unknown as Player)
})

function expectCameraAt(x: number, y: number, z: number): void {
  expect(camera.position.x).toBeCloseTo(x, 3)
  expect(camera.position.y).toBeCloseTo(y, 3)
  expect(camera.position.z).toBeCloseTo(z, 3)
}

describe('FirstPersonCamera', () => {
  it('stands at the eye over the target, looking along the level view', () => {
    rig.update()

    expectCameraAt(0, EYE_Y, 0)
    const direction = camera.getWorldDirection(new THREE.Vector3())
    expect(direction.x).toBeCloseTo(0, 3)
    expect(direction.y).toBeCloseTo(0, 3)
    expect(direction.z).toBeCloseTo(-1, 3)
  })

  it('pitches around the eye without moving it', () => {
    target.viewPitch = -0.5 // looking up
    rig.update()
    expectCameraAt(0, EYE_Y, 0)
    const upward = camera.getWorldDirection(new THREE.Vector3())
    expect(upward.x).toBeCloseTo(0, 3)
    expect(upward.y).toBeCloseTo(Math.sin(0.5), 3)
    expect(upward.z).toBeCloseTo(-Math.cos(0.5), 3)

    target.viewPitch = 0.5 // looking down
    rig.update()
    expectCameraAt(0, EYE_Y, 0)
    const downward = camera.getWorldDirection(new THREE.Vector3())
    expect(downward.x).toBeCloseTo(0, 3)
    expect(downward.y).toBeCloseTo(-Math.sin(0.5), 3)
    expect(downward.z).toBeCloseTo(-Math.cos(0.5), 3)
  })

  it('turns with the facing yaw', () => {
    target.facingYaw = Math.PI / 2 // facing -X
    rig.update()

    expectCameraAt(0, EYE_Y, 0)
    const direction = camera.getWorldDirection(new THREE.Vector3())
    expect(direction.x).toBeCloseTo(-1, 3)
    expect(direction.y).toBeCloseTo(0, 3)
    expect(direction.z).toBeCloseTo(0, 3)
  })
})
