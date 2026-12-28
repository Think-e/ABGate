import * as THREE from 'three'

import { type BlockSurface, texturesConfig } from '../config/textures'

// The places in three's stock shaders the surface shader hangs on: the chunk
// that sets the map coordinates, and the one after which the surface color is
// complete (map and vertex color multiplied in). A three upgrade that renames
// either would turn a replace into a no-op; tests/world/BlockMaterial.test.ts
// catches that.
const VERTEX_ANCHOR = '#include <uv_vertex>'
const FRAGMENT_ANCHOR = '#include <color_fragment>'

/**
 * Replaces the geometry's 0..1 face UV with coordinates measured on the face
 * itself: the stock `map_fragment` samples the map with `vMapUv` as before.
 * The same measurement gives the distance to the face's edges and the block's
 * shade, which the fragment stage reads.
 */
const FACE_UV_VERTEX = /* glsl */ `
#include <uv_vertex>
	// Outside instancing there is no block to measure: no edges, no shade.
	vFaceEdge = vec4( 1.0e3 );
	vBlockShade = 1.0;
#if defined( USE_INSTANCING )

	// The instance matrix carries yaw and a non-uniform scale, so its column
	// lengths are the block's full size.
	vec3 instanceSize = vec3(
		length( instanceMatrix[ 0 ].xyz ),
		length( instanceMatrix[ 1 ].xyz ),
		length( instanceMatrix[ 2 ].xyz )
	);
	// The two in-plane position axes follow the face normal, which the unit
	// box keeps axis-aligned.
	vec3 faceAxis = abs( normal );
	vec2 facePosition;
	vec2 faceHalfSize;
	if ( faceAxis.y >= faceAxis.x && faceAxis.y >= faceAxis.z ) {
		facePosition = position.xz * instanceSize.xz;
		faceHalfSize = 0.5 * instanceSize.xz;
	} else if ( faceAxis.x >= faceAxis.z ) {
		facePosition = position.zy * instanceSize.zy;
		faceHalfSize = 0.5 * instanceSize.zy;
	} else {
		facePosition = position.xy * instanceSize.xy;
		faceHalfSize = 0.5 * instanceSize.xy;
	}
	// How far the fragment is from each of the face's four edges, in meters.
	// These follow the signed position, which is linear across the face; the
	// distance to the nearest edge is not (it is zero at all four corners), so
	// it is taken in the fragment stage.
	vFaceEdge = vec4( faceHalfSize - facePosition, faceHalfSize + facePosition );

	// Every block reads a different piece of the tile, so same-sized neighbours
	// do not look like clones. A block's slot never changes once it is
	// registered, so its piece stays with it while it is carried.
	vec2 instanceSeed = vec2( float( gl_InstanceID ), float( gl_InstanceID ) + 0.5 );
	vec2 blockOffset = fract( sin( instanceSeed * 127.1 + 311.7 ) * 43758.5453 );
	// Every block also reads a little lighter or darker than the next. A second
	// hash, so a block's shade does not pair with its piece of the tile.
	vBlockShade = 1.0 + uBlockShadeVariation * ( 2.0 * fract( sin( instanceSeed.y * 419.2 + 239.5 ) * 43758.5453 ) - 1.0 );

	#ifdef USE_MAP

	vMapUv = facePosition / uTileSize + blockOffset;

	#endif

#endif
`

/**
 * Shades each block and inks the edges of its faces, once the surface color
 * is complete. Each of the two faces meeting at an edge inks its own half, so
 * together they make one line; where only one face shows, the line is single.
 *
 * The ramp is the share of a pixel the band covers: a line thinner than a
 * pixel, far away, fades out instead of breaking up.
 */
const INK_FRAGMENT = /* glsl */ `
#include <color_fragment>

	diffuseColor.rgb *= vBlockShade;

	float edgeDistance = min( min( vFaceEdge.x, vFaceEdge.y ), min( vFaceEdge.z, vFaceEdge.w ) );
	float ink = clamp( 0.5 + ( uInkHalfWidth - edgeDistance ) / max( fwidth( edgeDistance ), 1.0e-6 ), 0.0, 1.0 );
	diffuseColor.rgb *= 1.0 - uInkDarkness * ink;
`

/** One cache key for every block material: they differ only by uniforms. */
const PROGRAM_CACHE_KEY = 'block-surface'

/**
 * The uniforms and varyings the surface shader reads. They are declared ahead
 * of the stock shaders because the chunks they extend sit inside `main()`,
 * where a uniform cannot be declared.
 */
const SURFACE_VERTEX_DECLARATIONS = /* glsl */ `
uniform float uTileSize;
uniform float uBlockShadeVariation;
varying float vBlockShade;
varying vec4 vFaceEdge;
`

const SURFACE_FRAGMENT_DECLARATIONS = /* glsl */ `
uniform float uInkHalfWidth;
uniform float uInkDarkness;
varying float vBlockShade;
varying vec4 vFaceEdge;
`

/**
 * The loaded color maps, one per surface kind, as `setTextures` consumes
 * them. A surface whose file failed to load is null: its blocks stay
 * flat-colored while the other surfaces still get their map.
 */
export type BlockTextureSet = { readonly [S in BlockSurface]: THREE.Texture | null }

/**
 * Load every surface color map for `renderer`: repeating, sRGB, and filtered
 * as sharply as this GPU allows. Each file stands on its own: a file that
 * fails to load warns and settles null instead of dragging the others down,
 * so one broken texture costs only its own surface's pattern. Resolves once
 * every request has settled, so no material ever draws with a half-loaded map.
 */
export async function loadBlockTextures(renderer: THREE.WebGLRenderer): Promise<BlockTextureSet> {
  const loader = new THREE.TextureLoader()
  const load = async (file: string): Promise<THREE.Texture> => {
    const texture = await loader.loadAsync(texturesConfig.baseUrl + file)
    texture.wrapS = THREE.RepeatWrapping
    texture.wrapT = THREE.RepeatWrapping
    texture.colorSpace = THREE.SRGBColorSpace
    texture.anisotropy = Math.min(
      texturesConfig.anisotropy,
      renderer.capabilities.getMaxAnisotropy(),
    )
    return texture
  }
  // Object.keys degrades the keys to string; cast back to the surface union.
  const surfaces = Object.keys(texturesConfig.surfaces) as BlockSurface[]
  const outcomes = await Promise.allSettled(
    surfaces.map((surface) => load(texturesConfig.surfaces[surface].albedoFile)),
  )
  return Object.fromEntries(
    surfaces.map((surface, index) => {
      const outcome = outcomes[index]
      if (outcome.status === 'fulfilled') return [surface, outcome.value]
      console.warn(
        `Failed to load the ${surface} texture; those blocks stay flat-colored:`,
        outcome.reason,
      )
      return [surface, null]
    }),
  ) as BlockTextureSet
}

/**
 * Give a block material its hand-painted surface: face-space texture
 * coordinates, an ink line along every edge, and a shade of its own.
 * `surface` picks which color map the material samples and its tile size
 * (default the shared sandstone). Every block is the same unit box scaled by
 * its instance matrix, so the geometry's 0..1 UV would stretch one tile over
 * a 26 m ground slab and a 1 m crate alike. Instead the vertex shader
 * measures the fragment on its own face in meters — the two in-plane position
 * axes times the instance's size — and the map tiles at a fixed density
 * whatever the block. The same measurement is how far the fragment is from
 * the face's edges, which sets the line's width in meters whatever the
 * block; the shade is hashed from the instance's slot, which never changes
 * once the block is registered. Everything follows the block: carrying and
 * turning never slide the pattern, and stretching never magnifies it — a
 * grown block reveals more repeats while the pattern at the center stays
 * put.
 *
 * The map is a uniform sampler, not part of the shader: both surfaces
 * compile to the same program and share the one cache key.
 */
export function applyBlockSurface(
  material: THREE.MeshStandardMaterial,
  surface: BlockSurface = 'block',
): void {
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uTileSize = { value: texturesConfig.surfaces[surface].tileSize }
    shader.uniforms.uInkHalfWidth = { value: texturesConfig.inkHalfWidth }
    shader.uniforms.uInkDarkness = { value: texturesConfig.inkDarkness }
    shader.uniforms.uBlockShadeVariation = { value: texturesConfig.blockShadeVariation }
    shader.vertexShader =
      SURFACE_VERTEX_DECLARATIONS + shader.vertexShader.replace(VERTEX_ANCHOR, FACE_UV_VERTEX)
    shader.fragmentShader =
      SURFACE_FRAGMENT_DECLARATIONS + shader.fragmentShader.replace(FRAGMENT_ANCHOR, INK_FRAGMENT)
  }
  material.customProgramCacheKey = () => PROGRAM_CACHE_KEY
}
