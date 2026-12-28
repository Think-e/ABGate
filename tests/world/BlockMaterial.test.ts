import * as THREE from 'three'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { texturesConfig } from '../../src/config/textures'
import { applyBlockSurface, loadBlockTextures } from '../../src/world/BlockMaterial'

type ShaderParameters = Parameters<THREE.MeshStandardMaterial['onBeforeCompile']>[0]

/** The stock chunk the ink line is injected behind. */
const COLOR_CHUNK = '#include <color_fragment>'
/** First line of three's stock shaders: what the surface declarations precede. */
const STOCK_START = '#define STANDARD'

/** The stock shaders three would compile for a block material, before any injection. */
function stockShaders(): {
  uniforms: Record<string, unknown>
  vertexShader: string
  fragmentShader: string
} {
  return {
    uniforms: {},
    vertexShader: THREE.ShaderLib.standard.vertexShader,
    fragmentShader: THREE.ShaderLib.standard.fragmentShader,
  }
}

// The tests have no WebGL, so a shader that does not compile only shows up in
// the browser. What can be pinned here is the splice: the surface shader hangs
// on chunk names inside three's stock shader, and a three upgrade that renames
// one would turn the replace into a silent no-op.
describe('BlockMaterial', () => {
  it("replaces three's uv chunk with face-space coordinates", () => {
    const material = new THREE.MeshStandardMaterial()
    applyBlockSurface(material)

    const shader = stockShaders()
    material.onBeforeCompile(
      shader as unknown as ShaderParameters,
      {} as unknown as THREE.WebGLRenderer,
    )

    // The injected line follows three's own uv chunk. Were that chunk renamed,
    // the replace would be a silent no-op and the line would be missing.
    expect(shader.vertexShader).toContain('vMapUv = facePosition / uTileSize + blockOffset')
    // The same measurement gives the distance from each of the face's four
    // edges, handed on to the fragment stage. It has to be the signed
    // position: the distance to the nearest edge alone is zero at all four
    // corners of the face, so interpolating it inks the whole face.
    expect(shader.vertexShader).toContain(
      'vFaceEdge = vec4( faceHalfSize - facePosition, faceHalfSize + facePosition )',
    )
    expect(shader.uniforms.uTileSize).toEqual({ value: texturesConfig.surfaces.block.tileSize })
  })

  it('sizes the ground surface by its own tile', () => {
    const material = new THREE.MeshStandardMaterial()
    applyBlockSurface(material, 'ground')

    const shader = stockShaders()
    material.onBeforeCompile(
      shader as unknown as ShaderParameters,
      {} as unknown as THREE.WebGLRenderer,
    )

    // Each surface's tile size comes from its own config entry, so the two
    // maps can grow apart (a bigger ground tile against the repetition).
    expect(shader.uniforms.uTileSize).toEqual({ value: texturesConfig.surfaces.ground.tileSize })
  })

  it('declares its uniforms and varyings ahead of both stock shaders', () => {
    const material = new THREE.MeshStandardMaterial()
    applyBlockSurface(material)
    const shader = stockShaders()
    material.onBeforeCompile(
      shader as unknown as ShaderParameters,
      {} as unknown as THREE.WebGLRenderer,
    )
    // Declared ahead of three's code, not inside `main()`: a uniform declared
    // there does not compile, and the tests cannot see that (no WebGL).
    for (const stage of [shader.vertexShader, shader.fragmentShader]) {
      for (const declaration of ['varying vec4 vFaceEdge;', 'varying float vBlockShade;']) {
        expect(stage.indexOf(declaration)).toBeGreaterThan(-1)
        expect(stage.indexOf(declaration)).toBeLessThan(stage.indexOf(STOCK_START))
      }
    }
    expect(shader.vertexShader.indexOf('uniform float uTileSize;')).toBeLessThan(
      shader.vertexShader.indexOf(STOCK_START),
    )
    expect(shader.fragmentShader.indexOf('uniform float uInkHalfWidth;')).toBeLessThan(
      shader.fragmentShader.indexOf(STOCK_START),
    )
  })

  it('inks the edges and shades each block once the surface color is complete', () => {
    const material = new THREE.MeshStandardMaterial()
    applyBlockSurface(material)
    const shader = stockShaders()
    material.onBeforeCompile(
      shader as unknown as ShaderParameters,
      {} as unknown as THREE.WebGLRenderer,
    )

    // The uniforms come from the config.
    expect(shader.uniforms.uInkHalfWidth).toEqual({ value: texturesConfig.inkHalfWidth })
    expect(shader.uniforms.uInkDarkness).toEqual({ value: texturesConfig.inkDarkness })
    expect(shader.uniforms.uBlockShadeVariation).toEqual({
      value: texturesConfig.blockShadeVariation,
    })
    // The shade and the line multiply the diffuse color right after three's
    // color chunk (map and vertex color already in), before the stock shader
    // goes on to roughness, normals and light. Were the chunk renamed, the
    // replace would be a silent no-op and the lines would be missing.
    const positions = [
      '#include <map_fragment>',
      COLOR_CHUNK,
      'diffuseColor.rgb *= vBlockShade;',
      'diffuseColor.rgb *= 1.0 - uInkDarkness * ink;',
      '#include <alphamap_fragment>',
    ].map((text) => shader.fragmentShader.indexOf(text))
    expect(positions.every((at, i) => at > (i === 0 ? -1 : positions[i - 1]))).toBe(true)
    // Everything after the injected lines is three's shader, untouched.
    const stock = stockShaders().fragmentShader
    const alphaMapChunk = '#include <alphamap_fragment>'
    expect(shader.fragmentShader.slice(positions[4])).toBe(
      stock.slice(stock.indexOf(alphaMapChunk)),
    )
  })

  it('gives every block material the same program cache key', () => {
    const first = new THREE.MeshStandardMaterial({ color: 0x123456 })
    const second = new THREE.MeshStandardMaterial({ color: 0x654321 })
    const ground = new THREE.MeshStandardMaterial({ color: 0x123456 })
    applyBlockSurface(first)
    applyBlockSurface(second)
    applyBlockSurface(ground, 'ground')
    expect(first.customProgramCacheKey()).toBe(second.customProgramCacheKey())
    // The surface only swaps which texture a uniform sampler reads, so both
    // surfaces share the one program.
    expect(ground.customProgramCacheKey()).toBe(first.customProgramCacheKey())
  })

  describe('loadBlockTextures', () => {
    /** A renderer stand-in carrying the one member the loader reads. */
    const renderer = {
      capabilities: { getMaxAnisotropy: () => 8 },
    } as unknown as THREE.WebGLRenderer

    afterEach(() => {
      vi.restoreAllMocks()
    })

    /** The loader's own texture type; the stub's promises have to line up with it. */
    type LoadedTexture = THREE.Texture<HTMLImageElement, THREE.TextureEventMap>

    /** A fresh stand-in for one decoded file. */
    const decoded = (): LoadedTexture =>
      new THREE.Texture<HTMLImageElement, THREE.TextureEventMap>()

    /**
     * Route each configured file to its own outcome, the way a broken asset
     * would: one promise resolving, the other rejecting with the loader's
     * error.
     */
    function stubLoader(block: Promise<LoadedTexture>, ground: Promise<LoadedTexture>): void {
      vi.spyOn(THREE.TextureLoader.prototype, 'loadAsync').mockImplementation(
        async (url: string) => {
          if (url.endsWith(texturesConfig.surfaces.block.albedoFile)) return block
          if (url.endsWith(texturesConfig.surfaces.ground.albedoFile)) return ground
          throw new Error(`unexpected texture url: ${url}`)
        },
      )
    }

    it('hands both settled maps to the set, prepared for sampling', async () => {
      const blockMap = decoded()
      const groundMap = decoded()
      stubLoader(Promise.resolve(blockMap), Promise.resolve(groundMap))

      const set = await loadBlockTextures(renderer)

      expect(set.block).toBe(blockMap)
      expect(set.ground).toBe(groundMap)
      for (const texture of [set.block, set.ground]) {
        expect(texture!.wrapS).toBe(THREE.RepeatWrapping)
        expect(texture!.colorSpace).toBe(THREE.SRGBColorSpace)
        expect(texture!.anisotropy).toBe(8)
      }
    })

    it('keeps a failed file to its own surface instead of losing both', async () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
      const blockMap = decoded()
      stubLoader(Promise.resolve(blockMap), Promise.reject(new Error('404')))

      const set = await loadBlockTextures(renderer)

      // The sandstone still reaches its blocks; only the ground falls back
      // to flat colors, and the warning names the surface that failed.
      expect(set.block).toBe(blockMap)
      expect(set.ground).toBeNull()
      expect(warn).toHaveBeenCalledTimes(1)
      expect(warn.mock.calls[0][0]).toBe(
        'Failed to load the ground texture; those blocks stay flat-colored:',
      )
    })

    it('warns once per surface when every file fails', async () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
      stubLoader(Promise.reject(new Error('404')), Promise.reject(new Error('404')))

      const set = await loadBlockTextures(renderer)

      expect(set.block).toBeNull()
      expect(set.ground).toBeNull()
      expect(warn).toHaveBeenCalledTimes(2)
    })
  })
})
