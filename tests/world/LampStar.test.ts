import * as THREE from 'three'
import { describe, expect, it } from 'vitest'

import { searchlightsConfig } from '../../src/config/searchlights'
import { createLampStarGeometry, createLampStarMaterial } from '../../src/world/LampStar'

const STAR = searchlightsConfig.star

/** Every vertex of `geometry` as a vector, in vertex order. */
function readVectors(geometry: THREE.BufferGeometry, name: string): THREE.Vector3[] {
  const attribute = geometry.getAttribute(name) as THREE.BufferAttribute
  return Array.from({ length: attribute.count }, (_, index) =>
    new THREE.Vector3().fromBufferAttribute(attribute, index),
  )
}

const isOnAxis = (point: THREE.Vector3): boolean =>
  Math.abs(point.x) < 1e-9 || Math.abs(point.z) < 1e-9

describe('LampStar', () => {
  const geometry = createLampStarGeometry()
  const points = readVectors(geometry, 'position')
  const normals = readVectors(geometry, 'normal')
  const half = points.length / 2

  it('spans the tip radius and the thickness, and no more', () => {
    geometry.computeBoundingBox()
    const { min, max } = geometry.boundingBox!
    expect(max.x).toBeCloseTo(STAR.tipRadius)
    expect(min.x).toBeCloseTo(-STAR.tipRadius)
    expect(max.z).toBeCloseTo(STAR.tipRadius)
    expect(min.z).toBeCloseTo(-STAR.tipRadius)
    expect(max.y).toBeCloseTo(STAR.thickness / 2)
    expect(min.y).toBeCloseTo(-STAR.thickness / 2)
  })

  it('puts four tips at the tip radius and a waist at its share between every two', () => {
    // The outline is the ring of vertices lying in the XZ plane.
    const outline = points.filter((point) => Math.abs(point.y) < 1e-9)
    const radii = outline.map((point) => Math.hypot(point.x, point.z))
    expect(Math.max(...radii)).toBeCloseTo(STAR.tipRadius)
    expect(Math.min(...radii)).toBeCloseTo(STAR.waistRatio * STAR.tipRadius)

    // The tips sit on the local ±X and ±Z axes, the waists between them.
    const tips = outline.filter(isOnAxis)
    const waists = outline.filter((point) => !isOnAxis(point))
    expect(tips.length).toBeGreaterThan(0)
    expect(waists.length).toBeGreaterThan(0)
    for (const tip of tips) {
      expect(Math.hypot(tip.x, tip.z)).toBeCloseTo(STAR.tipRadius)
    }
    for (const waist of waists) {
      expect(Math.hypot(waist.x, waist.z)).toBeCloseTo(STAR.waistRatio * STAR.tipRadius)
    }
  })

  it('rises in two tiers: out to a shoulder ring, then up to an apex', () => {
    const halfThickness = STAR.thickness / 2
    const apexes = points.filter((point) => Math.hypot(point.x, point.z) < 1e-9)
    expect(apexes.length).toBeGreaterThan(0)
    for (const apex of apexes) {
      expect(Math.abs(apex.y)).toBeCloseTo(halfThickness)
    }

    // Along a tip only two kinds of point exist below the apex: the outline,
    // and the shoulder at its share of the way out and its height.
    const alongTip = points.filter((point) => Math.abs(point.z) < 1e-9 && point.x > 1e-9)
    const kinds = { outline: 0, shoulder: 0 }
    for (const point of alongTip) {
      if (Math.abs(point.y) < 1e-9) {
        expect(point.x).toBeCloseTo(STAR.tipRadius)
        kinds.outline++
      } else {
        expect(point.x).toBeCloseTo(STAR.shoulder.share * STAR.tipRadius)
        expect(Math.abs(point.y)).toBeCloseTo(STAR.shoulder.height * halfThickness)
        kinds.shoulder++
      }
    }
    expect(kinds.outline).toBeGreaterThan(0)
    expect(kinds.shoulder).toBeGreaterThan(0)
  })

  it('mirrors the front face onto the back face', () => {
    const key = (point: THREE.Vector3): string =>
      `${point.x.toFixed(5)},${point.y.toFixed(5)},${point.z.toFixed(5)}`
    const back = new Set(points.slice(half).map(key))
    for (const front of points.slice(0, half)) {
      expect(back.has(key(new THREE.Vector3(front.x, -front.y, front.z)))).toBe(true)
    }
  })

  it('is faceted: every facet is flat and its front face looks outward', () => {
    // Flat facets need vertices of their own: nothing is shared across a crease.
    expect(geometry.index).toBeNull()
    for (let corner = 0; corner < points.length; corner += 3) {
      const [a, b, c] = points.slice(corner, corner + 3)
      const face = b.clone().sub(a).cross(c.clone().sub(a))
      // The star is star-shaped about its centre, so an outward normal always
      // points away from the centre.
      expect(face.dot(a.clone().add(b).add(c))).toBeGreaterThan(0)
      const unit = face.normalize()
      for (const offset of [0, 1, 2]) {
        expect(normals[corner + offset].distanceTo(unit)).toBeLessThan(1e-6)
      }
    }
  })

  it('gives every vertex an outward unit normal', () => {
    normals.forEach((normal, index) => {
      expect(normal.length()).toBeCloseTo(1, 5)
      // The face decides the sign of Y: the front half looks up, the back half down.
      if (index < half) {
        expect(normal.y).toBeGreaterThanOrEqual(-1e-6)
      } else {
        expect(normal.y).toBeLessThanOrEqual(1e-6)
      }
      // Both lean away from the beam axis.
      const { x, z } = points[index]
      if (Math.hypot(x, z) > 1e-9) {
        expect(normal.x * x + normal.z * z).toBeGreaterThan(0)
      }
    })
  })

  it('fogs with the scene and keeps its authored colours', () => {
    const material = createLampStarMaterial()
    expect(material.fog).toBe(true)
    expect(material.toneMapped).toBe(false)
    // A ShaderMaterial gets neither the fog nor the output conversion unless
    // it asks through these chunks.
    for (const chunk of ['<fog_pars_vertex>', '<fog_vertex>']) {
      expect(material.vertexShader).toContain(chunk)
    }
    for (const chunk of ['<fog_pars_fragment>', '<fog_fragment>', '<colorspace_fragment>']) {
      expect(material.fragmentShader).toContain(chunk)
    }
    for (const uniform of Object.keys(THREE.UniformsLib.fog)) {
      expect(material.uniforms).toHaveProperty(uniform)
    }

    expect(material.uniforms.uEdgeColor.value).toEqual(new THREE.Color(STAR.edgeColor))
    expect(material.uniforms.uBodyColor.value).toEqual(new THREE.Color(STAR.bodyColor))
    expect(material.uniforms.uCoreColor.value).toEqual(new THREE.Color(STAR.coreColor))
    expect(material.uniforms.uHalfThickness.value).toBe(STAR.thickness / 2)
    expect(material.uniforms.uCoreRadius.value).toBe(STAR.coreRadius)
    expect(material.uniforms.uFrontBrightness.value).toBe(STAR.frontBrightness)
    expect(material.uniforms.uBackBrightness.value).toBe(STAR.backBrightness)
    expect(material.uniforms.uFacetShade.value).toBe(STAR.facetShade)
  })
})
