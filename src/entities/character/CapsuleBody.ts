import * as THREE from 'three'

import type { CharacterShape } from '../../config/player'
import { playerConfig } from '../../config/player'
import type { CharacterBody, CharacterFrameState } from './CharacterBody'

/**
 * Default visible character body: the green capsule matching the collision
 * cylinder. Used at startup and whenever no rigged model is loaded.
 */
export class CapsuleBody implements CharacterBody {
  readonly object: THREE.Mesh
  private readonly geometry: THREE.CapsuleGeometry
  private readonly material: THREE.MeshStandardMaterial
  private isDisposed = false

  constructor(shape: CharacterShape = playerConfig.characterShape) {
    // 8 cap × 32 radial segments: the defaults (4 × 8) read as an octagonal
    // model and cast an octagonal shadow. The capsule matches the collision
    // cylinder: total height twice the half height, mid-section minus the caps.
    this.geometry = new THREE.CapsuleGeometry(
      shape.radius,
      shape.halfHeight * 2 - shape.radius * 2,
      8,
      32,
    )
    this.material = new THREE.MeshStandardMaterial({ color: playerConfig.capsuleColor })
    this.object = new THREE.Mesh(this.geometry, this.material)
    this.object.castShadow = true
    this.object.receiveShadow = true
  }

  update(_deltaTime: number, _state: CharacterFrameState): void {
    // Static placeholder has no animation to advance.
  }

  reset(): void {
    // Static placeholder has no pose state to reset.
  }

  dispose(): void {
    if (this.isDisposed) return

    this.isDisposed = true
    this.geometry.dispose()
    this.material.dispose()
  }
}
