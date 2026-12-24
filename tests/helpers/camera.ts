import type * as THREE from 'three'
import { expect } from 'vitest'

/** The camera's position, asserted component-wise. */
export function expectCameraAt(camera: THREE.Camera, x: number, y: number, z: number): void {
  expect(camera.position.x).toBeCloseTo(x, 3)
  expect(camera.position.y).toBeCloseTo(y, 3)
  expect(camera.position.z).toBeCloseTo(z, 3)
}
