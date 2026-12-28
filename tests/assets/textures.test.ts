// Probe for the block surface textures behind the textures config: checks that
// every file the config names exists under public/ as a square power-of-two PNG
// and that the set stays within its download budget. Skipped entirely when the
// directory is absent, so a clean checkout still runs the full suite. The files
// are written by tools/gen_textures.mjs (npm run textures).
import * as fs from 'node:fs'
import * as path from 'node:path'

import { describe, expect, it } from 'vitest'

import { texturesConfig } from '../../src/config/textures'

// Vitest runs from the repo root, where `public/` sits.
const TEXTURE_DIR = path.resolve(process.cwd(), 'public', texturesConfig.baseUrl)
const dirExists = fs.existsSync(TEXTURE_DIR)

/** The budget for the texture set, in bytes: the 4096² sandstone plus the 2048² ground come to ~2.75 MB. */
const BUDGET_BYTES = 4 * 1024 * 1024

/** Width and height from a PNG's IHDR chunk, the first one after the signature. */
function readPngSize(file: string): { width: number; height: number } {
  const header = fs.readFileSync(file).subarray(0, 24)
  expect([...header.subarray(0, 8)]).toEqual([137, 80, 78, 71, 13, 10, 26, 10])
  expect(header.toString('ascii', 12, 16)).toBe('IHDR')
  return { width: header.readUInt32BE(16), height: header.readUInt32BE(20) }
}

const isPowerOfTwo = (n: number): boolean => Number.isInteger(n) && n > 0 && (n & (n - 1)) === 0

describe.skipIf(!dirExists)('texture assets', () => {
  it('has every configured albedo on disk as a square power-of-two PNG', () => {
    for (const [surface, config] of Object.entries(texturesConfig.surfaces)) {
      const { width, height } = readPngSize(path.join(TEXTURE_DIR, config.albedoFile))
      expect(height, surface).toBe(width)
      expect(isPowerOfTwo(width), surface).toBe(true)
      // The image is exactly the size the config asks the generator for —
      // `tileSize` is meaningful only against this pixel size.
      expect(width, surface).toBe(config.pixelSize)
    }
  })

  it('keeps the texture set within the download budget', () => {
    let total = 0
    for (const config of Object.values(texturesConfig.surfaces)) {
      total += fs.statSync(path.join(TEXTURE_DIR, config.albedoFile)).size
    }
    expect(total).toBeLessThan(BUDGET_BYTES)
  })
})

// The surfaces' `tileSize` is claimed to grow with their `pixelSize` so they
// share one texel density (256 pixels per meter today). Nothing else enforces
// the pairing, and the generator reads only `pixelSize` — a surface whose
// size grows without its tile would silently change how large the pattern
// reads in the world. Config-only, so it runs even without the images on disk.
describe('texture config', () => {
  it('keeps every surface at the same texel density (pixelSize / tileSize)', () => {
    const entries = Object.entries(texturesConfig.surfaces)
    const [, first] = entries[0]
    const density = first.pixelSize / first.tileSize
    for (const [surface, config] of entries) {
      expect(config.pixelSize / config.tileSize, surface).toBe(density)
    }
  })
})
