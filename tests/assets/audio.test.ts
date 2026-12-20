// Probe for the batch-A sound files behind the audio manifest: checks that
// every clip the config names exists on disk under public/audio/ and that the
// copied set stays within its download budget. Skipped entirely when the
// directory is absent, so a clean checkout still runs the full suite. Files
// are picked from the Kenney packs in assets/audio/ (see the plan's 槽位候选).
import * as fs from 'node:fs'
import * as path from 'node:path'

import { describe, expect, it } from 'vitest'

import { audioConfig } from '../../src/config/audio'

// Vitest runs from the repo root, where `public/` sits.
const AUDIO_DIR = path.resolve(process.cwd(), 'public/audio')
const dirExists = fs.existsSync(AUDIO_DIR)

/** The plan's budget for the copied asset set, in bytes. */
const BUDGET_BYTES = 2 * 1024 * 1024

describe.skipIf(!dirExists)('audio assets', () => {
  it('has every manifest file on disk', () => {
    for (const [name, clip] of Object.entries(audioConfig.clips)) {
      for (const file of clip.files) {
        expect(fs.existsSync(path.join(AUDIO_DIR, file)), `${name} -> ${file}`).toBe(true)
      }
    }
  })

  it('keeps the copied set within the download budget', () => {
    let total = 0
    for (const clip of Object.values(audioConfig.clips)) {
      for (const file of clip.files) {
        total += fs.statSync(path.join(AUDIO_DIR, file)).size
      }
    }
    expect(total).toBeLessThan(BUDGET_BYTES)
  })
})
