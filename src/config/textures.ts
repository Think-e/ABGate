/** The blocks' sandstone surface: where its image lives and how it is laid onto them. */
interface TexturesConfig {
  /** Base URL of the texture files, resolved against the page like the other assets. */
  readonly baseUrl: string
  /** Tiled surface color map, written by tools/gen_textures.mjs. */
  readonly albedoFile: string
  /**
   * Edge length of one texture tile, in meters. Grows with the image size the
   * generator writes (2048 pixels for 8 m), so the texel density stays put.
   */
  readonly tileSize: number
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
  albedoFile: 'sandstone-albedo.png',
  tileSize: 8,
  anisotropy: 8,
  inkHalfWidth: 0.02,
  inkDarkness: 0.7,
  blockShadeVariation: 0.05,
}
