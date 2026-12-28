import * as THREE from 'three'

import { searchlightsConfig } from '../config/searchlights'
import type { Engine } from '../core/Engine'
import { lookDirection, wrapAngle } from '../core/math'
import { createLampStarGeometry, createLampStarMaterial } from './LampStar'
import type { SearchlightState } from './Searchlights'

/** One searchlight's rendered pieces: real light, and the glowing star at its source. */
interface SearchlightVisual {
  state: SearchlightState
  light: THREE.SpotLight
  target: THREE.Object3D
  star: THREE.Mesh
}

/**
 * Renders the simulation's searchlights: one real shadow-casting SpotLight per
 * lamp (so lit surfaces receive the same occlusion the damage raycast models)
 * and the glowing star that marks its source (`LampStar.ts`). The beam volume
 * itself is not drawn: the former unlit shell ignored the light's shadow map,
 * so it showed through blocks into the very shadows the player hides in
 * (removed 2026-12-26).
 *
 * Per frame `update()` blends each lamp's facing between its last two fixed-step
 * yaws (the simulation sweeps in discrete steps) and re-aims the light target
 * and the star. Visuals are rebuilt on `load()` and torn down on `clear()`,
 * mirroring the world's level lifecycle; the star's geometry and glow are the
 * same for every lamp and live until `dispose()`. The renderer does not
 * subscribe to the loop itself: the composition root's per-frame pipeline (see
 * `createGame`) calls `update()`.
 */
export class SearchlightRenderer {
  private readonly engine: Engine
  private readonly scene: THREE.Scene
  private readonly visuals: SearchlightVisual[] = []
  // Shared by every star: built once here, released once in dispose().
  private readonly starGeometry: THREE.BufferGeometry
  private readonly starMaterial: THREE.ShaderMaterial
  // Scratch state, so a frame allocates nothing.
  private readonly direction = new THREE.Vector3()
  private readonly upAxis = new THREE.Vector3(0, 1, 0)
  private isDisposed = false

  constructor(engine: Engine) {
    this.engine = engine
    this.scene = engine.getScene()
    this.starGeometry = createLampStarGeometry()
    this.starMaterial = createLampStarMaterial()
  }

  /** Rebuild the visuals for a loaded set of searchlight states. */
  load(states: readonly SearchlightState[]): void {
    if (this.isDisposed) return

    this.clear()
    for (const state of states) {
      const color = state.spec.color ?? 0xfff1cf
      const intensity = state.spec.intensity ?? searchlightsConfig.beamIntensity

      const light = new THREE.SpotLight(
        color,
        intensity,
        state.spec.range,
        state.spec.halfAngle,
        searchlightsConfig.edgePenumbra,
        0,
      )
      light.position.copy(state.position)
      light.castShadow = true
      light.shadow.mapSize.set(searchlightsConfig.shadowMapSize, searchlightsConfig.shadowMapSize)
      light.shadow.camera.near = 0.5
      light.shadow.camera.far = state.spec.range
      // No depth bias. Block materials store front faces (why:
      // BlockRenderer.material), so the closed blocks self-shadow and grazing
      // acne is normalBias's job below; only the character still stores back
      // faces. A negative bias would only buy light leaks at contacts: its
      // world size grows with the square of the distance from the lamp, and
      // -0.0005 (~8 cm at 9 m) lit a hole under the character's feet
      // (browser-verified).
      light.shadow.bias = 0
      // Grazing acne goes to normalBias instead: shadowNormalBiasTexels
      // texels of offset along the surface normal, with the texel taken at
      // mid-range because the cone's texel world size grows with the distance
      // from the lamp. The PCF disk widens from its one-texel default to
      // soften the outline staircase.
      light.shadow.normalBias =
        ((state.spec.range * Math.tan(state.spec.halfAngle)) / searchlightsConfig.shadowMapSize) *
        searchlightsConfig.shadowNormalBiasTexels
      light.shadow.radius = searchlightsConfig.shadowRadius
      const target = new THREE.Object3D()
      light.target = target

      // The star never casts shadows: it sits on the beam axis at the light's
      // origin, inside the shadow camera's near-to-far span, and subtends wider
      // than the cone half-angle, so a casting star would shade the light's
      // entire frustum and the spotlight would illuminate nothing
      // (browser-verified bug, back when the lamp was a head cylinder).
      const star = new THREE.Mesh(this.starGeometry, this.starMaterial)
      star.position.copy(state.position)
      star.castShadow = false

      this.scene.add(light, target, star)
      this.visuals.push({ state, light, target, star })
    }
  }

  /** Blend every lamp between its last two fixed-step facings and re-aim it. */
  update(): void {
    if (this.isDisposed) return

    const alpha = this.engine.fixedAlpha
    for (const visual of this.visuals) {
      const { spec, position, previousYaw, yaw } = visual.state
      // The facing blends along the shortest arc between the two steps.
      const blended = previousYaw + wrapAngle(yaw - previousYaw) * alpha
      lookDirection(blended, spec.pitch, this.direction)

      // Any point along the beam axis aims the spotlight; the star turns to
      // face along it, its beam side (+Y in its own space) in front.
      visual.target.position.copy(position).addScaledVector(this.direction, 10)
      visual.star.quaternion.setFromUnitVectors(this.upAxis, this.direction)
    }
  }

  /** Remove every visual while keeping the renderer reusable for the next level. */
  clear(): void {
    if (this.isDisposed) return

    for (const visual of this.visuals) {
      visual.light.removeFromParent()
      visual.light.dispose() // releases the shadow map
      visual.target.removeFromParent()
      visual.star.removeFromParent()
    }
    this.visuals.length = 0
  }

  /** Remove all visuals and release the shared star. */
  dispose(): void {
    if (this.isDisposed) return

    this.clear()
    this.starGeometry.dispose()
    this.starMaterial.dispose()
    this.isDisposed = true
  }
}
