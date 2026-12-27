import * as THREE from 'three'

import { searchlightsConfig } from '../config/searchlights'
import { TWO_PI } from '../core/math'

const TIPS = 4

/**
 * The lamp's body: a faceted four-pointed star, in its own space with the beam
 * along +Y and the tips on the XZ plane.
 *
 * The outline is a tip on each axis and a waist halfway between every two
 * tips (`waistRatio` of the tip radius), joined by straight sides. Each face
 * rises from that outline in two tiers of flat facets: an apron of eight
 * trapezoids out to a shoulder ring (`shoulder`), then a steep crown of eight
 * triangles up to the apex at ±(thickness / 2). The two faces meet along the
 * outline, an edge all the way round. Every facet is flat — the geometry is
 * non-indexed, so every crease is hard — and the star reads as cut rather than
 * puffed.
 *
 * No texture and no light take part in how it reads; see the material below.
 */
export function createLampStarGeometry(): THREE.BufferGeometry {
  const { tipRadius, waistRatio, thickness, shoulder } = searchlightsConfig.star
  const halfThickness = thickness / 2
  const corners = 2 * TIPS

  const outline = Array.from({ length: corners }, (_, step) => {
    const angle = (step / corners) * TWO_PI
    const radius = step % 2 === 0 ? tipRadius : tipRadius * waistRatio
    return new THREE.Vector3(Math.cos(angle) * radius, 0, Math.sin(angle) * radius)
  })

  const positions: number[] = []
  // One flat facet, wound to face outward. The star is star-shaped about its
  // centre, so an outward normal always points away from the centre.
  const facet = (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3): void => {
    const outward = b.clone().sub(a).cross(c.clone().sub(a)).dot(a.clone().add(b).add(c)) > 0
    for (const corner of outward ? [a, b, c] : [a, c, b]) {
      positions.push(corner.x, corner.y, corner.z)
    }
  }

  // The front face (+Y, the side the beam leaves from) comes first; the back
  // face mirrors it.
  for (const side of [1, -1]) {
    const at = (point: THREE.Vector3, share: number, height: number): THREE.Vector3 =>
      new THREE.Vector3(point.x * share, side * height, point.z * share)
    const apex = new THREE.Vector3(0, side * halfThickness, 0)
    const crest = outline.map((point) => at(point, shoulder.share, shoulder.height * halfThickness))
    const rim = outline.map((point) => at(point, 1, 0))
    for (let step = 0; step < corners; step++) {
      const next = (step + 1) % corners
      // The crown, then the apron: a trapezoid, planar because its two edges
      // run the same way.
      facet(apex, crest[step], crest[next])
      facet(crest[step], rim[step], rim[next])
      facet(crest[step], rim[next], crest[next])
    }
  }

  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  // Non-indexed, so this gives every facet its own flat normal.
  geometry.computeVertexNormals()
  return geometry
}

// The star's own space (its +Y is the beam) and the view-space pieces the
// glow reads: which way the facet faces and where the fragment sits.
const STAR_VERTEX = /* glsl */ `
#include <fog_pars_vertex>

varying vec3 vLocalPosition;
varying vec3 vViewNormal;
varying vec3 vViewPosition;

void main() {
	vLocalPosition = position;
	vViewNormal = normalMatrix * normal;
	vec4 mvPosition = modelViewMatrix * vec4( position, 1.0 );
	vViewPosition = - mvPosition.xyz;
	gl_Position = projectionMatrix * mvPosition;
	#include <fog_vertex>
}
`

const STAR_FRAGMENT = /* glsl */ `
#include <fog_pars_fragment>

uniform vec3 uEdgeColor;
uniform vec3 uBodyColor;
uniform vec3 uCoreColor;
uniform float uHalfThickness;
uniform float uCoreRadius;
uniform float uFrontBrightness;
uniform float uBackBrightness;
uniform float uFacetShade;

varying vec3 vLocalPosition;
varying vec3 vViewNormal;
varying vec3 vViewPosition;

void main() {
	// How squarely the facet faces the viewer (the normals are flat, so this is one value per facet), 0 edge-on.
	float facing = clamp( dot( normalize( vViewNormal ), normalize( vViewPosition ) ), 0.0, 1.0 );
	// Height on the star's own axis: -1 at the back apex, 0 along the outline, 1 at the apex the beam leaves from.
	float height = vLocalPosition.y / uHalfThickness;
	float depth = clamp( abs( height ), 0.0, 1.0 );
	// Which face the fragment is on: 0 behind the lamp, 1 on the beam side, blending across the outline.
	float front = smoothstep( -0.15, 0.15, height );

	// The face the beam leaves from ramps orange to yellow with its thickness; the back keeps the outline orange all over.
	vec3 frontBase = mix( uEdgeColor, uBodyColor, smoothstep( 0.15, 0.5, depth ) );
	vec3 base = mix( uEdgeColor, frontBase, front );
	// A facet turned away from the viewer keeps less light: that is what makes the facets read. It only darkens.
	base *= mix( uFacetShade, 1.0, facing );

	// The white is a cap around the front apex - the tip of the face the beam leaves from - fading out over uCoreRadius meters. Seen from the front it is the star's middle; seen from the side only that tip reads white; the back stays orange because it lies too far from the apex, and the front blend cuts the cap at the outline as a guard for a much larger uCoreRadius.
	float cap = 1.0 - smoothstep( 0.5, 1.0, length( vLocalPosition - vec3( 0.0, uHalfThickness, 0.0 ) ) / uCoreRadius );
	cap *= front;
	vec3 color = mix( base, uCoreColor, cap );
	// Each face has one brightness of its own.
	color *= mix( uBackBrightness, uFrontBrightness, front );

	gl_FragColor = vec4( color, 1.0 );
	#include <tonemapping_fragment>
	#include <colorspace_fragment>
	#include <fog_fragment>
}
`

/**
 * The lamp's glow: an unlit `ShaderMaterial`, so the star reads the same in
 * every light and never takes a shadow.
 *
 * - The beam face's colour follows its thickness: orange along the thin
 *   outline, turning yellow toward the apex. The back keeps the outline
 *   orange all over.
 * - The white is a cap around the front apex — the tip of the face the beam
 *   leaves from — fading out over `coreRadius` meters. Seen from the front it
 *   is the star's middle; seen from the side only that tip reads white; the
 *   back never shows any. Three earlier definitions failed in the browser:
 *   taken from the view normal it slid out to the outline when seen
 *   obliquely, pinned to the apex on the smooth dome it read as stuck to the
 *   silhouette's edge, and following the sight line through the star's centre
 *   it whitened every surface the ray grazed — from the side the silhouette's
 *   edges, from the back the middle.
 * - The face the beam leaves from carries that white and `frontBrightness`;
 *   the back stays orange at `backBrightness`, dimmer than the front.
 * - How squarely a facet faces the viewer only dims it (`facetShade`), which
 *   is what makes the facets read without moving the centre.
 * - The scene fog, through three's own fog chunks, so a distant lamp sinks
 *   into the night like every other surface.
 *
 * The palette is authored in display colours and `toneMapped` is off:
 * Reinhard would take linear 1.0 down to 0.5 (sRGB 188) and grey the orange.
 * `new THREE.Color(hex)` hands the colours to the shader in linear space and
 * three's output conversion brings them back, so they reach the screen as
 * written.
 */
export function createLampStarMaterial(): THREE.ShaderMaterial {
  const {
    edgeColor,
    bodyColor,
    coreColor,
    frontBrightness,
    backBrightness,
    thickness,
    coreRadius,
    facetShade,
  } = searchlightsConfig.star
  return new THREE.ShaderMaterial({
    fog: true,
    toneMapped: false,
    uniforms: THREE.UniformsUtils.merge([
      THREE.UniformsLib.fog,
      {
        uEdgeColor: { value: new THREE.Color(edgeColor) },
        uBodyColor: { value: new THREE.Color(bodyColor) },
        uCoreColor: { value: new THREE.Color(coreColor) },
        uHalfThickness: { value: thickness / 2 },
        uCoreRadius: { value: coreRadius },
        uFrontBrightness: { value: frontBrightness },
        uBackBrightness: { value: backBrightness },
        uFacetShade: { value: facetShade },
      },
    ]),
    vertexShader: STAR_VERTEX,
    fragmentShader: STAR_FRAGMENT,
  })
}
