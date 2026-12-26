// Probe for the block surface texture behind the textures config: checks that
// the file the config names exists under public/ as a square power-of-two PNG
// and that the set stays within its download budget. Skipped entirely when the
// directory is absent, so a clean checkout still runs the full suite. The file
// is written by tools/gen_textures.mjs (npm run textures).
import * as fs from 'node:fs'
import * as path from 'node:path'

import { describe, expect, it } from 'vitest'

import { texturesConfig } from '../../src/config/textures'

// Vitest runs from the repo root, where `public/` sits.
const TEXTURE_DIR = path.resolve(process.cwd(), 'public', texturesConfig.baseUrl)
const dirExists = fs.existsSync(TEXTURE_DIR)
const ALBEDO_PATH = path.join(TEXTURE_DIR, texturesConfig.albedoFile)

/** The budget for the texture set, in bytes. */
const BUDGET_BYTES = 1024 * 1024

/** Width and height from a PNG's IHDR chunk, the first one after the signature. */
function readPngSize(file: string): { width: number; height: number } {
  const header = fs.readFileSync(file).subarray(0, 24)
  expect([...header.subarray(0, 8)]).toEqual([137, 80, 78, 71, 13, 10, 26, 10])
  expect(header.toString('ascii', 12, 16)).toBe('IHDR')
  return { width: header.readUInt32BE(16), height: header.readUInt32BE(20) }
}

const isPowerOfTwo = (n: number): boolean => Number.isInteger(n) && n > 0 && (n & (n - 1)) === 0

describe.skipIf(!dirExists)('texture assets', () => {
  it('has the configured albedo on disk as a square power-of-two PNG', () => {
    const { width, height } = readPngSize(ALBEDO_PATH)
    expect(height).toBe(width)
    expect(isPowerOfTwo(width)).toBe(true)
  })

  it('keeps the texture set within the download budget', () => {
    expect(fs.statSync(ALBEDO_PATH).size).toBeLessThan(BUDGET_BYTES)
  })
})
