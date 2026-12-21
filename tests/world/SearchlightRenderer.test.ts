import * as THREE from 'three'
import { describe, expect, it } from 'vitest'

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
  const renderer = new SearchlightRenderer(host.asEngine(), scene)
  // The renderer does not subscribe to the loop itself: the composition
  // root's per-frame pipeline calls sync(), which the test stands in for.
  host.onUpdate(() => renderer.update())
  renderer.load(searchlights.lights)
  return { host, scene, searchlights, renderer }
}

describe('SearchlightRenderer', () => {
  it('builds a shadow-casting spotlight, cone shell, and lamp body per searchlight', () => {
    const { scene } = buildRenderer()

    const spot = scene.children.find(
      (child): child is THREE.SpotLight => child instanceof THREE.SpotLight,
    )
    expect(spot).toBeDefined()
    expect(spot!.castShadow).toBe(true)
    expect(spot!.angle).toBeCloseTo(SPEC.halfAngle)
    expect(spot!.distance).toBe(SPEC.range)
    expect(spot!.position).toEqual(new THREE.Vector3(...SPEC.position))
    expect(spot!.shadow.mapSize.x).toBe(1024)
    // Regression: a depth bias leaks light where a caster meets its shadow (an
    // octagonal patch under the character's feet), so it stays at zero.
    expect(spot!.shadow.bias).toBe(0)
    expect(spot!.shadow.normalBias).toBe(0)

    // Cone geometry: apex translated to the lamp origin, opening over the range.
    const cone = scene.children.find(
      (child): child is THREE.Mesh =>
        child instanceof THREE.Mesh && child.material instanceof THREE.MeshBasicMaterial,
    )
    expect(cone).toBeDefined()
    const coneMaterial = cone!.material as THREE.MeshBasicMaterial
    expect(coneMaterial.transparent).toBe(true)
    expect(coneMaterial.depthWrite).toBe(false)
    // Two body meshes (base + head) share one standard material.
    const bodies = scene.children.filter(
      (child): child is THREE.Mesh =>
        child instanceof THREE.Mesh && child.material instanceof THREE.MeshStandardMaterial,
    )
    expect(bodies).toHaveLength(2)
    // Regression: the lamp head sits inside its own light's shadow frustum, so
    // a casting head would shade the whole beam and the light would illuminate
    // nothing. Only blocks and the player may cast into the light's depth map.
    expect(cone!.castShadow).toBe(false)
    expect(bodies.every((body) => !body.castShadow)).toBe(true)
  })

  it('aims the light target and cone along the interpolated facing each frame', () => {
    const { host, scene, searchlights, renderer } = buildRenderer()
    const player = new THREE.Vector3(0, 0, 0)

    // One sim step: yaw 0 -> angularSpeed * dt.
    searchlights.fixedUpdate(FIXED_DT, player)
    renderer.update()
    const spot = scene.children.find(
      (child): child is THREE.SpotLight => child instanceof THREE.SpotLight,
    )!
    // alpha 0 renders the previous facing, yaw 0, straight down the pitch tilt.
    const cosPitch = Math.cos(SPEC.pitch)
    expect(spot.target.position.x).toBeCloseTo(0)
    expect(spot.target.position.y).toBeCloseTo(SPEC.position[1] - Math.sin(SPEC.pitch) * 10)
    expect(spot.target.position.z).toBeCloseTo(SPEC.position[2] - Math.cos(SPEC.pitch) * 10)

    // Half a step pending: the facing blends halfway to the swept yaw.
    host.render(0.5)
    const blendedYaw = (FIXED_DT * SPEC.angularSpeed) / 2
    expect(spot.target.position.x).toBeCloseTo(-Math.sin(blendedYaw) * cosPitch * 10)
    expect(spot.target.position.z).toBeCloseTo(-Math.cos(blendedYaw) * cosPitch * 10)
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
