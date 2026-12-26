/**
 * Generate the blocks' sandstone surface texture.
 *
 * Run from the repo root (npm run textures):
 *
 *   node tools/gen_textures.mjs [--size 2048] [--seed 7]
 *
 * It writes the file src/config/textures.ts names under public/: a square,
 * seamlessly tiling color map in the hand-painted canyon style the levels go
 * for — soft light and dark patches, wavy strata, a few straight cracks that
 * run on through every seam, faint mottling. The seed fixes every random
 * choice, so the same arguments write the same bytes and regenerating does
 * not churn the repository. The output is committed and loaded by the game at
 * runtime, so playing needs no Node. To restyle the blocks with hand-painted
 * art, overwrite the file with an image of the same size; nothing in the code
 * names a pixel.
 *
 * --size is a multiple of 1024, and texturesConfig.tileSize grows with it (8 m
 * for 2048) so the texel density stays put: every feature keeps its size in
 * the world, and the tile just stops repeating over a larger area.
 */

import { Buffer } from 'node:buffer'
import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'

import { zlibSync } from 'fflate'

import { texturesConfig } from '../src/config/textures.ts'

// The look, written for a 1024-pixel tile: lengths in tile units or in pixels
// at 1024 as noted; the counts and periods grow with --size so that a larger
// tile keeps every feature's size in the world.
// Sand of the reference canyon, in sRGB.
const BASE_COLOR = [214, 188, 136]
// Cracks are inked in a dark warm grey: a brown one reads as ornament.
const INK_COLOR = [74, 68, 58]
// Patches: cells of the coarsest noise layer per 1024 pixels of tile, how
// much each finer layer adds to the one before, how far (tile units) a slow
// bend displaces the noise, and how wide the fade from one patch into the
// next is (noise units; smaller is crisper). PATCH_TONE is their amplitude.
const PATCH_CELLS = 3
const PATCH_GAIN = 0.5
const PATCH_BEND = 0.25
const PATCH_FADE = 0.22
const PATCH_TONE = 0.06
// Strata: horizontally stretched noise, bent by a slow wave. Mottling is
// isotropic. All three are amplitudes.
const STRATA_STRENGTH = 0.028
const STRATA_WAVE = 0.02
const MOTTLE_STRENGTH = 0.03
// How far each channel follows a tone change: darker patches turn ochre,
// lighter ones turn pale.
const CHANNEL_WEIGHT = [0.9, 1.05, 1.35]
// Cracks: how many cross a tile, and how many of them run top to bottom or
// corner to corner instead of along its width; how many corners each has and
// the shortest run between two of them (tile units); how far a corner may
// step off the course (tile units) and the steepest angle (radians) a run may
// take to it; the radius of the line in pixels at 1024 and how much that sways
// along the crack.
const CRACK_COUNT = 3
const CRACK_CROSSERS = 1
const CRACK_CORNERS = [1, 3]
const CRACK_MIN_RUN = 0.18
const CRACK_WANDER = 0.12
const CRACK_STEEPEST = 0.6
const CRACK_RADIUS = [4, 7]
const CRACK_WIDTH_SWAY = 0.3
// How much of the surface color the ink replaces.
const CRACK_DARKNESS = 0.9

// parseArgs reads strings and booleans only; the numbers are converted below.
const { values } = parseArgs({
  options: {
    size: { type: 'string', default: '2048' },
    seed: { type: 'string', default: '7' },
  },
})
const size = Number(values.size)
const seed = Number(values.seed)
if (![1024, 2048, 4096].includes(size)) {
  console.error(`--size must be 1024, 2048 or 4096 (got ${values.size})`)
  process.exit(1)
}

/** mulberry32: a small seeded generator, so the seed fixes every "random" step. */
function createRandom(seed) {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) | 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const clamp01 = (x) => Math.min(1, Math.max(0, x))

/**
 * Value noise in [-1, 1] over the unit square that repeats every unit, with
 * `periodX` by `periodY` lattice cells: stretched cells give streaks.
 */
function createNoise(random, periodX, periodY) {
  const lattice = new Float32Array(periodX * periodY)
  for (let i = 0; i < lattice.length; i++) lattice[i] = random() * 2 - 1
  const at = (i, j) => lattice[((j + periodY) % periodY) * periodX + ((i + periodX) % periodX)]
  return (u, v) => {
    const x = u * periodX
    const y = v * periodY
    const x0 = Math.floor(x)
    const y0 = Math.floor(y)
    // Quintic fade: the slope is flat at the lattice points, so no cell edge
    // shows as a crease.
    const fade = (t) => t * t * t * (t * (t * 6 - 15) + 10)
    const fx = fade(x - x0)
    const fy = fade(y - y0)
    const top = at(x0, y0) + (at(x0 + 1, y0) - at(x0, y0)) * fx
    const bottom = at(x0, y0 + 1) + (at(x0 + 1, y0 + 1) - at(x0, y0 + 1)) * fx
    return top + (bottom - top) * fy
  }
}

/**
 * Fractional Brownian motion: `octaves` layers of value noise over the unit
 * square, each with twice the cells and `gain` times the amplitude of the one
 * before, so big blobs carry smaller ones.
 */
function createFbm(random, cells, gain, octaves) {
  const layers = []
  let amplitude = 1
  let total = 0
  for (let octave = 0; octave < octaves; octave++) {
    layers.push({ noise: createNoise(random, cells, cells), amplitude })
    total += amplitude
    amplitude *= gain
    cells *= 2
  }
  return (u, v) => {
    let sum = 0
    for (const { noise, amplitude } of layers) sum += amplitude * noise(u, v)
    return sum / total
  }
}

/**
 * The light and dark patches. Three octaves of noise give blobs of no one size
 * or shape; reading them through a slowly bent copy of the tile makes them
 * lean and flow instead of sitting where the lattice put them; a tanh then
 * parts the mid tones into patches that fade into each other rather than meet
 * at an edge. Returns a sampler in [-1, 1].
 */
function createPatches(random, linear) {
  const bendX = createNoise(random, 2 * linear, 2 * linear)
  const bendY = createNoise(random, 2 * linear, 2 * linear)
  const blobs = createFbm(random, PATCH_CELLS * linear, PATCH_GAIN, 3)
  return (u, v) =>
    Math.tanh(blobs(u + PATCH_BEND * bendX(u, v), v + PATCH_BEND * bendY(u, v)) / PATCH_FADE)
}

/** Ink a disc of `radius` with a one-pixel soft rim, wrapping across the tile edges. */
function stamp(alpha, size, x, y, radius) {
  const reach = Math.ceil(radius + 1)
  const cx = Math.floor(x)
  const cy = Math.floor(y)
  for (let dy = -reach; dy <= reach; dy++) {
    for (let dx = -reach; dx <= reach; dx++) {
      const distance = Math.hypot(cx + dx - x, cy + dy - y)
      const coverage = clamp01(radius + 0.5 - distance)
      const index =
        ((((cy + dy) % size) + size) % size) * size + ((((cx + dx) % size) + size) % size)
      if (coverage > alpha[index]) alpha[index] = coverage
    }
  }
}

/**
 * Ink a closed polyline of straight runs. The points are in unwrapped pixel
 * coordinates, the last one being the first a tile over. The line keeps its
 * width all the way round, swaying only as far as `sway` — a periodic noise
 * of the distance along the crack — takes it.
 */
function stampCrack(alpha, size, points, radius, sway) {
  const lengths = [0]
  for (let i = 1; i < points.length; i++) {
    lengths.push(
      lengths[i - 1] + Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]),
    )
  }
  const total = lengths[lengths.length - 1]
  for (let i = 0; i < points.length - 1; i++) {
    const run = lengths[i + 1] - lengths[i]
    // One sample per pixel of run, so the discs merge into a line.
    const steps = Math.ceil(run)
    for (let step = 0; step <= steps; step++) {
      const along = (step / steps) * run
      const fraction = along / run
      stamp(
        alpha,
        size,
        points[i][0] + (points[i + 1][0] - points[i][0]) * fraction,
        points[i][1] + (points[i + 1][1] - points[i][1]) * fraction,
        radius * (1 + CRACK_WIDTH_SWAY * sway((lengths[i] + along) / total, 0.5)),
      )
    }
  }
}

/**
 * Ink coverage of every crack in the tile. A crack is a closed polyline wound
 * once around the tile, so it has no ends: it leaves one edge and comes back
 * in at the opposite one, here and in every neighbour. Its corners split it
 * into straight runs, and the cross positions are a random walk that returns
 * to its start, so a crack steps off its course and comes back instead of
 * marching away from it.
 */
function drawCracks(random, size) {
  const alpha = new Float32Array(size * size)
  const between = (range) => range[0] + random() * (range[1] - range[0])
  const sway = createNoise(random, 8, 1)
  // The courses are drawn first, so that cracks on the same one can be spread
  // over the tile. Most cracks run along the tile's width, the way bedding
  // joints do; the others go top to bottom or corner to corner, so a tiled
  // floor does not read as rows. `course` is how many tiles a crack climbs
  // across for each one it runs along.
  const courses = Array.from({ length: CRACK_COUNT }, (_, crack) => {
    const crosser = crack >= CRACK_COUNT - CRACK_CROSSERS
    const alongY = crosser && random() < 0.5
    return { alongY, course: crosser && !alongY ? (random() < 0.5 ? -1 : 1) : 0 }
  })
  for (const [crack, { alongY, course }] of courses.entries()) {
    // Cracks on the same course each start in their own slice of the tile
    // across, so they spread out instead of bunching.
    const peers = courses.filter((other) => other.alongY === alongY && other.course === course)
    const origin = [
      random() * size,
      ((peers.indexOf(courses[crack]) + 0.1 + 0.8 * random()) / peers.length) * size,
    ]
    const corners = Math.round(between(CRACK_CORNERS))
    let points
    for (let attempt = 0; ; attempt++) {
      // Corners at stations along the run, no run shorter than CRACK_MIN_RUN
      // of the way; the last station closes the crack a tile over.
      const weights = Array.from({ length: corners + 1 }, () => random())
      const weightSum = weights.reduce((sum, weight) => sum + weight, 0)
      const stations = [0]
      for (const weight of weights) {
        stations.push(
          stations[stations.length - 1] +
            CRACK_MIN_RUN +
            ((1 - (corners + 1) * CRACK_MIN_RUN) * weight) / weightSum,
        )
      }
      stations[stations.length - 1] = 1
      // Each vertex sits `course` tiles across for every tile along, plus a
      // random walk through the corners that hands back its drift as it goes,
      // so the crack steps off its course and is back on it where it closes.
      const drift = [0]
      for (let i = 1; i <= corners; i++) {
        drift.push(drift[i - 1] + (random() - 0.5) * 2 * CRACK_WANDER)
      }
      const vertices = stations.map((station, i) => {
        const last = Math.min(i, corners)
        return [station, course * station + drift[last] - station * drift[corners]]
      })
      // A run that leaves the course more steeply than CRACK_STEEPEST reads as
      // a zigzag; draw it again.
      const steep = vertices.slice(1).some(([station, position], i) => {
        const run = station - vertices[i][0]
        return (
          Math.abs(Math.atan((position - vertices[i][1] - course * run) / run)) > CRACK_STEEPEST
        )
      })
      if (!steep || attempt === 15) {
        points = vertices.map(([station, position]) => {
          const run = origin[0] + station * size
          const across = origin[1] + position * size
          return alongY ? [across, run] : [run, across]
        })
        break
      }
    }
    stampCrack(alpha, size, points, between(CRACK_RADIUS), sway)
  }
  return alpha
}

/** The tile as interleaved sRGB bytes. */
function renderSandstone(size, random) {
  const rgb = new Uint8Array(size * size * 3)
  const linear = size / 1024
  const patches = createPatches(random, linear)
  const strataWave = createNoise(random, 2 * linear, 2 * linear)
  const strata = createNoise(random, 2 * linear, 48 * linear)
  const mottle = createNoise(random, 6 * linear, 6 * linear)
  const cracks = drawCracks(random, size)
  for (let y = 0; y < size; y++) {
    const v = y / size
    for (let x = 0; x < size; x++) {
      const u = x / size
      const pixel = y * size + x
      const tone =
        PATCH_TONE * patches(u, v) +
        STRATA_STRENGTH * strata(u, v + STRATA_WAVE * strataWave(u, v)) +
        MOTTLE_STRENGTH * mottle(u, v)
      const ink = cracks[pixel] * CRACK_DARKNESS
      for (let channel = 0; channel < 3; channel++) {
        const surface = (BASE_COLOR[channel] * (1 + tone * CHANNEL_WEIGHT[channel])) / 255
        rgb[pixel * 3 + channel] = Math.round(
          255 * (surface * (1 - ink) + (INK_COLOR[channel] / 255) * ink),
        )
      }
    }
  }
  return rgb
}

const CRC_TABLE = new Int32Array(256)
for (let n = 0; n < 256; n++) {
  let c = n
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  CRC_TABLE[n] = c
}

function crc32(bytes) {
  let crc = -1
  for (const byte of bytes) crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8)
  return (crc ^ -1) >>> 0
}

function chunk(type, data) {
  // fflate hands back a plain Uint8Array; the rest is Buffer work.
  const bytes = Buffer.from(data)
  const out = Buffer.alloc(12 + bytes.length)
  out.writeUInt32BE(bytes.length, 0)
  out.write(type, 4, 'ascii')
  bytes.copy(out, 8)
  out.writeUInt32BE(crc32(out.subarray(4, 8 + bytes.length)), 8 + bytes.length)
  return out
}

/** Encode 8-bit RGB bytes as a PNG, picking per row the filter that compresses best. */
function encodePng(width, height, rgb) {
  const stride = width * 3
  const raw = Buffer.alloc((stride + 1) * height)
  const previous = Buffer.alloc(stride)
  for (let y = 0; y < height; y++) {
    const row = Buffer.from(rgb.buffer, rgb.byteOffset + y * stride, stride)
    // Filter 0 is the row as is, 1 subtracts the pixel to its left, 2 the row above.
    const candidates = [Buffer.from(row), Buffer.alloc(stride), Buffer.alloc(stride)]
    for (let x = 0; x < stride; x++) {
      candidates[1][x] = row[x] - (x < 3 ? 0 : row[x - 3])
      candidates[2][x] = row[x] - previous[x]
    }
    // The standard heuristic: the filter whose bytes have the smallest signed sum.
    const cost = (candidate) => {
      let sum = 0
      for (const byte of candidate) sum += byte < 128 ? byte : byte - 256
      return Math.abs(sum)
    }
    const filter = candidates.reduce(
      (best, candidate, index) => (cost(candidate) < cost(candidates[best]) ? index : best),
      0,
    )
    raw[y * (stride + 1)] = filter
    candidates[filter].copy(raw, y * (stride + 1) + 1)
    row.copy(previous)
  }
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width, 0)
  header.writeUInt32BE(height, 4)
  header[8] = 8 // bit depth
  header[9] = 2 // color type: truecolor
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', header),
    chunk('IDAT', zlibSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ])
}

const outPath = path.join(
  fileURLToPath(new URL('../', import.meta.url)),
  'public',
  texturesConfig.baseUrl,
  texturesConfig.albedoFile,
)
const png = encodePng(size, size, renderSandstone(size, createRandom(seed)))
await mkdir(path.dirname(outPath), { recursive: true })
await writeFile(outPath, png)
console.log(
  `wrote ${path.relative(process.cwd(), outPath).split(path.sep).join('/')} ` +
    `(${size}x${size}, ${(png.length / 1024).toFixed(0)} KB, seed ${seed})`,
)
