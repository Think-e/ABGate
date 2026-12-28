/** One surface's color map: where its image lives and how it is laid onto blocks. */
interface SurfaceConfig {
  /** Tiled surface color map, written by tools/gen_textures.mjs (--style). */
  readonly albedoFile: string
  /**
   * Edge length of the square image the generator writes for this surface, in
   * pixels (a power of two among 1024/2048/4096). The generator reads it, so
   * the two surfaces can grow apart.
   */
  readonly pixelSize: number
  /**
   * Edge length of one texture tile, in meters. Grows with `pixelSize` so the
   * texel density stays put (4096 pixels for 16 m, 2048 for 8 m — both 256
   * pixels per meter).
   */
  readonly tileSize: number
}

/** The blocks' surfaces: where their images live and how they are laid onto them. */
interface TexturesConfig {
  /** Base URL of the texture files, resolved against the page like the other assets. */
  readonly baseUrl: string
  /**
   * One color map per kind of surface. `block` is the canyon sandstone the
   * crates, walls and props carry; `ground` is the floors' darker, quieter
   * stone. The ground has no cracks on purpose: a seamless crack must wind
   * once around the tile, and a large floor then re-reads it every tile, but
   * a small block face only shows one piece of the tile (BlockMaterial
   * offsets every block differently) and escapes that repetition.
   */
  readonly surfaces: { readonly block: SurfaceConfig; readonly ground: SurfaceConfig }
  /** Anisotropic filtering samples for grazing views, clamped to what the GPU supports. */
  readonly anisotropy: number
  /**
   * Half the width of an ink line, in meters. Each of the two faces that meet
   * at an edge inks a band this wide from the edge inward, so together they
   * make one line; a line is the same width whatever the block's size.
   */
  readonly inkHalfWidth: number
  /**
   * How much of the surface color the ink line takes away at its full width
   * (0 none, 1 black). The line keeps the surface's hue and lighting, it is
   * only darkened.
   */
  readonly inkDarkness: number
  /**
   * How much lighter or darker one block reads than the next, at most (a
   * ratio). Small on purpose: the block kinds are told apart by shade, and
   * this must stay well under the gap between them.
   */
  readonly blockShadeVariation: number
}

export const texturesConfig: TexturesConfig = {
  baseUrl: 'textures/',
  surfaces: {
    block: { albedoFile: 'sandstone-albedo.png', pixelSize: 4096, tileSize: 16 },
    ground: { albedoFile: 'ground-albedo.png', pixelSize: 2048, tileSize: 8 },
  },
  anisotropy: 8,
  inkHalfWidth: 0.02,
  inkDarkness: 0.7,
  blockShadeVariation: 0.05,
}

/** The kinds of block surface a level can ask for; `block` is the default. */
export type BlockSurface = keyof TexturesConfig['surfaces']
