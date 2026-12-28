import * as THREE from 'three'
import { describe, expect, it, vi } from 'vitest'

import { searchlightsConfig } from '../../src/config/searchlights'
import { PhysicsWorld } from '../../src/systems/PhysicsWorld'
import { SearchlightRenderer } from '../../src/world/SearchlightRenderer'
import { Searchlights } from '../../src/world/Searchlights'
import { FakeLoopHost } from '../helpers/FakeLoopHost'

const FIXED_DT = 1 / 60

const SPEC = {
  position: [0, 8, 0] as const,
  halfAngle: 0.4,
  range: 20,
  pitch: 0.6,
  initialYaw: 0,
  angularSpeed: 1,
}

/** A sim system with one swept searchlight plus its renderer on a fake loop. */
function buildRenderer() {
  const host = new FakeLoopHost()
  const scene = host.getScene()
  const physics = new PhysicsWorld()
  const searchlights = new Searchlights(physics)
  searchlights.load([SPEC])
  const renderer = new SearchlightRenderer(host.asEngine())
  // The renderer does not subscribe to the loop itself: the composition
  // root's per-frame pipeline calls sync(), which the test stands in for.
  host.onUpdate(() => renderer.update())
  renderer.load(searchlights.lights)
  return { host, scene, searchlights, renderer }
}

/** The scene's meshes: one glowing star per searchlight, and nothing else. */
function starsOf(scene: THREE.Scene): THREE.Mesh[] {
  return scene.children.filter((child): child is THREE.Mesh => child instanceof THREE.Mesh)
}

/** The direction the star's beam side (+Y in its own space) points, in world space. */
function beamSideOf(star: THREE.Mesh): THREE.Vector3 {
  return new THREE.Vector3(0, 1, 0).applyQuaternion(star.quaternion)
}

describe('SearchlightRenderer', () => {
  it('builds a shadow-casting spotlight and one glowing star per searchlight', () => {
    const { scene } = buildRenderer()

    const spot = scene.children.find(
      (child): child is THREE.SpotLight => child instanceof THREE.SpotLight,
    )
    expect(spot).toBeDefined()
    expect(spot!.castShadow).toBe(true)
    expect(spot!.angle).toBeCloseTo(SPEC.halfAngle)
    expect(spot!.distance).toBe(SPEC.range)
    expect(spot!.position).toEqual(new THREE.Vector3(...SPEC.position))
    expect(spot!.shadow.mapSize.x).toBe(searchlightsConfig.shadowMapSize)
    // Regression: a depth bias leaks light where a caster meets its shadow (an
    // octagonal patch under the character's feet), so it stays at zero.
    expect(spot!.shadow.bias).toBe(0)
    // shadowNormalBiasTexels texels of normal offset at mid-range clear the
    // grazing-angle stripes the beam paints on the character.
    expect(spot!.shadow.normalBias).toBeCloseTo(
      ((SPEC.range * Math.tan(SPEC.halfAngle)) / searchlightsConfig.shadowMapSize) *
        searchlightsConfig.shadowNormalBiasTexels,
    )
    // The PCF filter disk is widened from its one-texel default.
    expect(spot!.shadow.radius).toBe(searchlightsConfig.shadowRadius)

    // The beam volume is not drawn: an unlit shell ignores the light's shadow
    // map, so it showed through blocks into the shadows the player hides in.
    const stars = starsOf(scene)
    expect(stars).toHaveLength(1)
    // The star is the lamp's whole body: an unlit glow that fogs with the scene.
    const glow = stars[0].material as THREE.ShaderMaterial
    expect(glow).toBeInstanceOf(THREE.ShaderMaterial)
    expect(glow.fog).toBe(true)
    // Regression: the star sits at its own light's origin, inside the shadow
    // frustum, so a casting star would shade the whole beam and the light
    // would illuminate nothing. Only blocks and the player may cast into the
    // light's depth map.
    expect(stars.every((star) => !star.castShadow)).toBe(true)
  })

  it('aims the light target and the star along the interpolated facing each frame', () => {
    const { host, scene, searchlights, renderer } = buildRenderer()
    const player = new THREE.Vector3(0, 0, 0)
    const spot = scene.children.find(
      (child): child is THREE.SpotLight => child instanceof THREE.SpotLight,
    )!
    const star = starsOf(scene)[0]
    expect(star.position).toEqual(new THREE.Vector3(...SPEC.position))

    // One sim step: yaw 0 -> angularSpeed * dt.
    searchlights.fixedUpdate(FIXED_DT, player)
    renderer.update()
    // alpha 0 renders the previous facing, yaw 0, straight down the pitch tilt.
    const cosPitch = Math.cos(SPEC.pitch)
    expect(spot.target.position.x).toBeCloseTo(0)
    expect(spot.target.position.y).toBeCloseTo(SPEC.position[1] - Math.sin(SPEC.pitch) * 10)
    expect(spot.target.position.z).toBeCloseTo(SPEC.position[2] - Math.cos(SPEC.pitch) * 10)
    // The star turns with the same vector: its beam side points down the beam.
    const beam = beamSideOf(star)
    expect(beam.x).toBeCloseTo(0)
    expect(beam.y).toBeCloseTo(-Math.sin(SPEC.pitch))
    expect(beam.z).toBeCloseTo(-Math.cos(SPEC.pitch))

    // Half a step pending: the facing blends halfway to the swept yaw.
    host.render(0.5)
    const blendedYaw = (FIXED_DT * SPEC.angularSpeed) / 2
    expect(spot.target.position.x).toBeCloseTo(-Math.sin(blendedYaw) * cosPitch * 10)
    expect(spot.target.position.z).toBeCloseTo(-Math.cos(blendedYaw) * cosPitch * 10)
    const blendedBeam = beamSideOf(star)
    expect(blendedBeam.x).toBeCloseTo(-Math.sin(blendedYaw) * cosPitch)
    expect(blendedBeam.y).toBeCloseTo(-Math.sin(SPEC.pitch))
    expect(blendedBeam.z).toBeCloseTo(-Math.cos(blendedYaw) * cosPitch)
  })

  it('shares one geometry and one glow between the lamps, released once on dispose()', () => {
    const { scene, searchlights, renderer } = buildRenderer()

    searchlights.load([
      SPEC,
      { ...SPEC, position: [4, 8, 0] as const },
      { ...SPEC, position: [-4, 8, 0] as const },
    ])
    renderer.load(searchlights.lights)
    const stars = starsOf(scene)
    expect(stars).toHaveLength(3)
    expect(new Set(stars.map((star) => star.geometry)).size).toBe(1)
    expect(new Set(stars.map((star) => star.material)).size).toBe(1)

    const geometry = stars[0].geometry
    const glow = stars[0].material as THREE.Material
    const released = [vi.spyOn(geometry, 'dispose'), vi.spyOn(glow, 'dispose')]
    // A level change keeps both: only the meshes go.
    renderer.clear()
    renderer.load(searchlights.lights)
    expect(released.every((spy) => spy.mock.calls.length === 0)).toBe(true)

    renderer.dispose()
    renderer.dispose()
    for (const spy of released) {
      expect(spy).toHaveBeenCalledTimes(1)
    }
  })

  it('clear() removes every visual and keeps the renderer reusable', () => {
    const { scene, searchlights, renderer } = buildRenderer()

    renderer.clear()
    expect(scene.children).toHaveLength(0)

    searchlights.load([SPEC])
    renderer.load(searchlights.lights)
    const spots = scene.children.filter((child) => child instanceof THREE.SpotLight)
    expect(spots).toHaveLength(1)
  })

  it('dispose() removes every visual and is safe to repeat', () => {
    const { scene, renderer } = buildRenderer()

    renderer.dispose()
    renderer.dispose()

    expect(scene.children).toHaveLength(0)
  })
})
