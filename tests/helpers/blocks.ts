import * as THREE from 'three'

import type { Block } from '../../src/systems/Blocks'
import { createBlock } from '../../src/systems/Blocks'

/** A vector, for reading block specs and assertions compactly. */
export function vec(x: number, y: number, z: number): THREE.Vector3 {
  return new THREE.Vector3(x, y, z)
}

/** A block with the given full size centered on the given point. */
export function blockAt(
  x: number,
  y: number,
  z: number,
  sx: number,
  sy: number,
  sz: number,
  yaw = 0,
): Block {
  return createBlock({ center: vec(x, y, z), size: vec(sx, sy, sz), yaw })
}
