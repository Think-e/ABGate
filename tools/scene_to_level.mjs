/**
 * Convert a level designed in the three.js editor (threejs.org/editor) into a
 * LevelData module.
 *
 * Run from the repo root:
 *
 *   node tools/scene_to_level.mjs assets/levels/<id>.json [--fixed] [--no-ground]
 *
 * It writes src/levels/<id>.ts, exporting the id uppercased (level1 -> LEVEL1), and prints every value it
 * assumed. The module is complete: register it in src/levels/index.ts. Hand
 * edits to it are lost on the next run, so tune the scene, the flags, or the
 * meta file below.
 *
 * How the scene maps onto LevelData:
 *
 *   Mesh with a BoxGeometry       blocks[]: center is the world position, size
 *                                 the geometry size times the world scale, yaw
 *                                 the rotation about Y in radians.
 *   object userData               { movable: boolean } flips the block default,
 *                                 { invisible: true } makes it a collider that
 *                                 is never drawn, { angularSpeed: number } sets
 *                                 a lamp's rotation speed (positive is
 *                                 counterclockwise from above).
 *   object named SPAWN            spawn: its origin is the feet point on the
 *                                 ground, raised here to the cylinder center;
 *                                 its rotation about Y is the facing.
 *   Box named GOAL                goal: center and size, never rotated.
 *   SpotLight                     searchlights[]: position, distance is the
 *                                 range, angle the half angle in radians, and
 *                                 the direction points at its Target object.
 *   PointLight                    searchlights[] too, but it states only the
 *                                 position and range: it has no target and no
 *                                 cone.
 *   AmbientLight, DirectionalLight, Scene background color
 *                                 environment.
 *
 * Whatever the scene leaves out comes from shared sources: environment and
 * block colors from the night palette (src/levels/palette.ts), the fall death
 * line and a lamp's cone and direction from level 1 (src/levels/level1.ts),
 * and the spawn rise from the player config (src/config/player.ts). A lamp's
 * color and intensity are never read; the editor's defaults are not the game's.
 *
 * What the editor cannot state lives in the meta file next to the scene,
 * assets/levels/<id>.meta.json (git-ignored like the scene), read when that
 * file exists and kept across regenerations:
 *
 *   name, description             the level's display name and blurb
 *                                 (`--name <display name>` is a CLI fallback
 *                                 when no meta file sets `name`).
 *   angularSpeed                  rad/s for every lamp whose userData states none.
 *   tuning                        LevelTuning overrides (vitals, damage,
 *                                 manaCosts, searchlights), merged onto the
 *                                 config defaults on load.
 *
 * Blocks are movable by default (--fixed flips that). Unless the scene draws
 * its own floor (--no-ground), the first block is a ground slab with its top at
 * y = 0, drawn with the ground surface (`surface: 'ground'`, the floors'
 * crack-free stone), and `bounds` encloses the level: walls flush with the
 * ground, or with the outermost block, the ceiling CEILING_HEADROOM above the
 * highest block top.
 */

import { readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'

import * as prettier from 'prettier'
import * as THREE from 'three'

import { playerConfig } from '../src/config/player.ts'
import { rotationExpandedHalfExtents } from '../src/core/math.ts'
import { LEVEL1 } from '../src/levels/level1.ts'
import {
  CRATE_COLOR,
  GROUND_COLOR,
  NIGHT_ENVIRONMENT,
  OBSTACLE_COLOR,
} from '../src/levels/palette.ts'

// The character's cylinder center stands this far above its feet
// (playerConfig.spawnPosition[1], itself half height + contact skin).
const SPAWN_RISE = playerConfig.spawnPosition[1]

// Level 1 states everything a scene may leave unsaid.
const TEMPLATE_LAMP = LEVEL1.searchlights[0]
// Air walls rise this far above the highest block top, as level 1's do.
const CEILING_HEADROOM = LEVEL1.bounds.maxY - highestTop(LEVEL1.blocks)

// The generated ground slab: top face at y = 0, walkable margin around the
// outermost block and the spawn.
const GROUND_MARGIN = 3
const GROUND_THICKNESS = 1

// The shared night palette (src/levels/palette.ts), for blocks whose material
// is still the editor's white.
const EDITOR_WHITE = 0xffffff

// A rotation about X or Z beyond this many radians is a tilt the physics
// cannot hold: blocks turn about the vertical axis only.
const MAX_TILT = 1e-4

const DEGREES = 180 / Math.PI
const HEADER_WIDTH = 78

/** `value` cut to `digits` decimals, without a negative zero. */
function round(value, digits = 3) {
  const cut = Number(value.toFixed(digits))
  return Object.is(cut, -0) ? 0 : cut
}

function highestTop(blocks) {
  return Math.max(...blocks.map((block) => block.center[1] + block.size[1] / 2))
}

function lowestBottom(blocks) {
  return Math.min(...blocks.map((block) => block.center[1] - block.size[1] / 2))
}

/** r187 files the geometries and materials by uuid in arrays; older saves keyed them. */
function byUuid(library) {
  const entries = Array.isArray(library)
    ? library.map((entry) => [entry.uuid, entry])
    : Object.entries(library ?? {})
  return new Map(entries)
}

/** An object's local matrix: r187 writes `matrix`; older saves wrote the pose. */
function localMatrix(node) {
  if (node.matrix) return new THREE.Matrix4().fromArray(node.matrix)
  const [x, y, z, order = 'XYZ'] = node.rotation ?? []
  return new THREE.Matrix4().compose(
    new THREE.Vector3(...(node.position ?? [0, 0, 0])),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(x, y, z, order)),
    new THREE.Vector3(...(node.scale ?? [1, 1, 1])),
  )
}

/** Every object of the tree with its world matrix, in outliner order. */
function flatten(root) {
  const result = []
  const visit = (node, parentWorld) => {
    const world = parentWorld.clone().multiply(localMatrix(node))
    result.push({ node, world })
    for (const child of node.children ?? []) visit(child, world)
  }
  visit(root, new THREE.Matrix4())
  return result
}

/**
 * Position, scale and heading of one world matrix. The YXZ Euler order reads
 * a yawed, slightly tilted box as one heading plus two small tilts.
 */
function pose(world) {
  const position = new THREE.Vector3()
  const quaternion = new THREE.Quaternion()
  const scale = new THREE.Vector3()
  world.decompose(position, quaternion, scale)
  const euler = new THREE.Euler().setFromQuaternion(quaternion, 'YXZ')
  return { position, scale, yaw: euler.y, tilt: Math.hypot(euler.x, euler.z) }
}

/** The xz box around every block's yawed footprint and the spawn point. */
function xzExtent(blocks, spawn) {
  const box = { minX: Infinity, maxX: -Infinity, minZ: Infinity, maxZ: -Infinity }
  const grow = (x, z, halfX, halfZ) => {
    box.minX = Math.min(box.minX, x - halfX)
    box.maxX = Math.max(box.maxX, x + halfX)
    box.minZ = Math.min(box.minZ, z - halfZ)
    box.maxZ = Math.max(box.maxZ, z + halfZ)
  }
  // A block's footprint turned onto the world axes, as the game's own AABB sees it.
  const halfExtents = new THREE.Vector3()
  const expanded = new THREE.Vector3()
  for (const { center, size, yaw = 0 } of blocks) {
    rotationExpandedHalfExtents(
      halfExtents.set(size[0] / 2, size[1] / 2, size[2] / 2),
      yaw,
      expanded,
    )
    grow(center[0], center[2], expanded.x, expanded.z)
  }
  grow(spawn[0], spawn[2], 0, 0)
  return box
}

/**
 * One searchlight. A spot light states its cone and aims at its Target; the
 * rest comes from the meta file or from level 1's first lamp, which is all a
 * point light can get.
 */
function lamp(node, world, userData, objects, meta, notes) {
  const { position } = pose(world)
  const spec = {
    position: [round(position.x), round(position.y), round(position.z)],
    halfAngle: TEMPLATE_LAMP.halfAngle,
    range: TEMPLATE_LAMP.range,
    pitch: TEMPLATE_LAMP.pitch,
    initialYaw: TEMPLATE_LAMP.initialYaw,
    angularSpeed: TEMPLATE_LAMP.angularSpeed,
  }
  const assumed = ['half angle', 'range', 'pitch', 'initial yaw', 'angular speed']
  const stated = (field) => {
    assumed.splice(assumed.indexOf(field), 1)
  }

  if (node.type === 'SpotLight') {
    if (typeof node.angle === 'number') {
      spec.halfAngle = round(node.angle, 4)
      stated('half angle')
    }
    const target = objects.find((entry) => entry.node.uuid === node.target)
    const direction = target
      ? new THREE.Vector3().setFromMatrixPosition(target.world).sub(position)
      : null
    if (direction && direction.lengthSq() > 1e-9) {
      direction.normalize()
      spec.pitch = round(Math.asin(-direction.y), 4)
      spec.initialYaw = round(Math.atan2(-direction.x, -direction.z), 4)
      stated('pitch')
      stated('initial yaw')
    }
  }
  if (node.distance > 0) {
    spec.range = round(node.distance)
    stated('range')
  }
  const speed =
    typeof userData.angularSpeed === 'number' ? userData.angularSpeed : meta.angularSpeed
  if (typeof speed === 'number') {
    spec.angularSpeed = speed
    stated('angular speed')
  }
  if (assumed.length > 0) {
    const subject = assumed.length === 1 ? 'it comes' : 'they come'
    notes.push(
      `The ${node.type} in the scene does not state its ${listText(assumed)}: ${subject} from level 1's first lamp.`,
    )
  }
  return spec
}

/** `items` as a list, with "and" before the last one. */
function listText(items) {
  const last = items[items.length - 1]
  return items.length === 1 ? last : `${items.slice(0, -1).join(', ')} and ${last}`
}

/** `text` as one or more `//` comment lines cut at HEADER_WIDTH columns. */
function commentLines(text) {
  const lines = ['']
  for (const word of text.split(' ')) {
    const current = lines[lines.length - 1]
    const joined = current ? `${current} ${word}` : word
    if (current && joined.length + 3 > HEADER_WIDTH) lines.push(word)
    else lines[lines.length - 1] = joined
  }
  return lines.map((line, index) => `${index === 0 ? '// ' : '//   '}${line}`)
}

/**
 * A plain object of numbers as a TypeScript literal: one line while its values
 * are numbers, one key per line once it nests.
 */
function literal(value, indent) {
  if (typeof value !== 'object') return String(value)
  const entries = Object.entries(value)
  const pad = ' '.repeat(indent)
  if (entries.every(([, entry]) => typeof entry !== 'object')) {
    return `{ ${entries.map(([key, entry]) => `${key}: ${entry}`).join(', ')} }`
  }
  const rows = entries.map(([key, entry]) => `${pad}  ${key}: ${literal(entry, indent + 2)}`)
  return `{\n${rows.join(',\n')}\n${pad}}`
}

/** The LevelData module, unformatted. */
function render(level) {
  const vec = (tuple) => `[${tuple.join(', ')}]`
  const hex = (value) => `0x${value.toString(16).padStart(6, '0')}`
  const str = (value) => JSON.stringify(value)
  const blockText = (block, surface) =>
    `{ center: ${vec(block.center)}, size: ${vec(block.size)}${
      block.yaw ? `, yaw: ${block.yaw}` : ''
    }${!block.movable ? ', fixed: true' : ''}${
      block.invisible ? ', invisible: true' : ''
    }, color: ${hex(block.color)}${surface ? `, surface: '${surface}'` : ''} }`
  const { environment, bounds } = level

  const out = [
    `import type { LevelData } from '../world/LevelData'`,
    '',
    ...commentLines(
      `Generated by tools/scene_to_level.mjs from ${level.sceneRel}. Do not edit by hand: change the scene or the flags and regenerate from the repo root with`,
    ),
    `//`,
    `//   ${level.command}`,
  ]
  if (level.notes.length > 0) {
    out.push(`//`, `// Where these numbers come from:`)
    for (const note of level.notes) {
      out.push(...commentLines(note))
    }
  }
  out.push(
    '',
    `/** ${level.name}: designed in the three.js editor; numbers are provisional until a browser pass. */`,
    `export const ${level.variable}: LevelData = {`,
    `  id: ${str(level.id)},`,
    `  name: ${str(level.name)},`,
    ...(level.description ? [`  description: ${str(level.description)},`] : []),
    `  spawn: { position: ${vec(level.spawn.position)}${
      level.spawn.yaw ? `, yaw: ${level.spawn.yaw}` : ''
    } },`,
  )
  if (level.goal) {
    out.push(`  goal: { center: ${vec(level.goal.center)}, size: ${vec(level.goal.size)} },`)
  }
  out.push(
    `  fallDeathY: ${level.fallDeathY},`,
    `  environment: {`,
    `    skyColor: ${hex(environment.skyColor)},`,
    `    ambientColor: ${hex(environment.ambientColor)},`,
    `    ambientIntensity: ${environment.ambientIntensity},`,
    `    directionalColor: ${hex(environment.directionalColor)},`,
    `    directionalIntensity: ${environment.directionalIntensity},`,
    `    directionalPosition: ${vec(environment.directionalPosition)},`,
  )
  if (environment.grid) {
    const { size, divisions, y } = environment.grid
    out.push(`    grid: { size: ${size}, divisions: ${divisions}${y ? `, y: ${y}` : ''} },`)
  }
  out.push(
    `  },`,
    `  bounds: { minX: ${bounds.minX}, maxX: ${bounds.maxX}, minZ: ${bounds.minZ}, maxZ: ${bounds.maxZ}, minY: ${bounds.minY}, maxY: ${bounds.maxY}${
      bounds.includeFloor ? ', includeFloor: true' : ''
    } },`,
    `  blocks: [`,
  )
  if (level.ground) {
    out.push(
      `    // Ground slab: the scene has no floor.`,
      `    ${blockText(level.ground, 'ground')},`,
    )
  }
  out.push(`    // Scene blocks, in outliner order.`)
  for (const block of level.blocks) {
    const name = block.comment ? ` // ${block.comment}` : ''
    out.push(`    ${blockText(block)}${name},`)
  }
  out.push(`  ],`, `  searchlights: [`)
  for (const spec of level.searchlights) {
    out.push(
      `    {`,
      `      position: ${vec(spec.position)},`,
      `      halfAngle: ${spec.halfAngle},`,
      `      range: ${spec.range},`,
      `      pitch: ${spec.pitch},`,
      `      initialYaw: ${spec.initialYaw},`,
      `      angularSpeed: ${spec.angularSpeed},`,
      `    },`,
    )
  }
  out.push(`  ],`)
  if (level.tuning) out.push(`  tuning: ${literal(level.tuning, 2)},`)
  out.push(`}`, '')
  return out.join('\n')
}

function fail(message) {
  console.error(message)
  process.exit(1)
}

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    name: { type: 'string' },
    fixed: { type: 'boolean' },
    'no-ground': { type: 'boolean' },
  },
})

const [scenePath] = positionals
if (!scenePath) {
  fail('usage: node tools/scene_to_level.mjs <scene.json> [--fixed] [--no-ground]')
}

const repoRoot = fileURLToPath(new URL('../', import.meta.url))
const id = path.basename(scenePath, path.extname(scenePath))
const outPath = path.join(repoRoot, 'src', 'levels', `${id}.ts`)
const sceneRel = path.relative(repoRoot, path.resolve(scenePath)).split(path.sep).join('/')
// What the editor cannot state; empty when the level has no meta file.
const metaPath = path.join(path.dirname(path.resolve(scenePath)), `${id}.meta.json`)
const metaRel = path.relative(repoRoot, metaPath).split(path.sep).join('/')
const meta = await readFile(metaPath, 'utf8')
  .then(JSON.parse)
  .catch((error) => (error.code === 'ENOENT' ? {} : fail(`${metaRel}: ${error.message}`)))
const command = [
  'node tools/scene_to_level.mjs',
  ...process.argv
    .slice(2)
    .map((argument) => (/\s/.test(argument) ? JSON.stringify(argument) : argument)),
].join(' ')

const project = JSON.parse(await readFile(scenePath, 'utf8'))
const sceneRoot = project.scene?.object
if (!sceneRoot) fail(`${sceneRel} is not an editor project: it has no scene.object`)

const geometries = byUuid(project.scene.geometries)
const materials = byUuid(project.scene.materials)
const objects = flatten(sceneRoot)
const notes = []
const blocks = []
const searchlights = []
const environment = { ...NIGHT_ENVIRONMENT }
let environmentStated = 0
let spawn = null
let goal = null

const boxSize = (geometry, scale) =>
  [geometry.width ?? 1, geometry.height ?? 1, geometry.depth ?? 1].map((side, axis) =>
    round(Math.abs(side * [scale.x, scale.y, scale.z][axis])),
  )

objects.forEach(({ node, world }, index) => {
  // The scene itself is entry 0, so a top-level object's index is its outliner row.
  const label = `scene object ${index}`
  const userData = node.userData ?? {}
  const geometry = geometries.get(node.geometry)
  const { position, scale, yaw, tilt } = pose(world)
  const tuple = [round(position.x), round(position.y), round(position.z)]

  if (node.name === 'SPAWN') {
    spawn = { position: [tuple[0], round(position.y + SPAWN_RISE), tuple[2]], yaw: round(yaw, 4) }
    return
  }
  if (node.name === 'GOAL') {
    if (geometry?.type !== 'BoxGeometry') fail(`${label} (GOAL) must be a Box`)
    goal = { center: tuple, size: boxSize(geometry, scale) }
    if (tilt > MAX_TILT) {
      notes.push(
        `${label} (GOAL) is rotated; the goal volume is never rotated, so that is dropped.`,
      )
    }
    return
  }
  if (node.type === 'AmbientLight' || node.type === 'DirectionalLight') {
    environmentStated += 1
    if (node.type === 'AmbientLight') {
      environment.ambientColor = node.color
      environment.ambientIntensity = node.intensity
    } else {
      environment.directionalColor = node.color
      environment.directionalIntensity = node.intensity
      environment.directionalPosition = tuple
    }
    return
  }
  if (node.type === 'SpotLight' || node.type === 'PointLight') {
    searchlights.push(lamp(node, world, userData, objects, meta, notes))
    return
  }
  if (node.type !== 'Mesh') return // groups, light targets, cameras

  if (geometry?.type !== 'BoxGeometry') {
    notes.push(`${label} (${node.name || node.type}) is left out: only a Box becomes a block.`)
    return
  }
  const size = boxSize(geometry, scale)
  if (size.some((side) => side <= 0)) {
    fail(`${label}: a block needs a positive size, got ${size.join(' x ')}`)
  }
  const movable = typeof userData.movable === 'boolean' ? userData.movable : !values.fixed
  const color = materials.get(node.material)?.color
  const block = { center: tuple, size }
  if (round(yaw, 4) !== 0) block.yaw = round(yaw, 4)
  if (movable) block.movable = true
  if (userData.invisible === true) block.invisible = true
  block.color =
    color !== undefined && color !== EDITOR_WHITE ? color : movable ? CRATE_COLOR : OBSTACLE_COLOR
  if (node.name && node.name !== 'Box') block.comment = node.name
  if (tilt > MAX_TILT) {
    notes.push(
      `${label} tilts ${round(tilt * DEGREES, 1)} degrees off the vertical and is exported with its yaw only: blocks turn about the vertical axis.`,
    )
  }
  blocks.push(block)
})

if (typeof sceneRoot.background === 'number') {
  environmentStated += 1
  environment.skyColor = sceneRoot.background
}
if (!spawn) fail(`${sceneRel}: no object is named SPAWN`)

// The ground and the air walls around the level.
const pad = values['no-ground'] ? 0 : GROUND_MARGIN
const extent = xzExtent(blocks, spawn.position)
const minX = Math.floor(extent.minX - pad)
const maxX = Math.ceil(extent.maxX + pad)
const minZ = Math.floor(extent.minZ - pad)
const maxZ = Math.ceil(extent.maxZ + pad)
const ground = values['no-ground']
  ? null
  : {
      center: [round((minX + maxX) / 2), -GROUND_THICKNESS / 2, round((minZ + maxZ) / 2)],
      size: [maxX - minX, GROUND_THICKNESS, maxZ - minZ],
      color: GROUND_COLOR,
    }
const enclosed = ground ? [ground, ...blocks] : blocks
const bounds = {
  minX,
  maxX,
  minZ,
  maxZ,
  minY: round(lowestBottom(enclosed) - 0.1),
  maxY: round(highestTop(enclosed) + CEILING_HEADROOM),
  includeFloor: true,
}

if (ground) {
  notes.unshift(
    `The scene has no floor: the first block is a generated ground slab, top at y = 0, and the air walls of bounds stand at its edge.`,
  )
}
notes.push(
  values.fixed
    ? 'Blocks are fixed unless their userData says otherwise.'
    : 'Blocks are movable unless their userData says otherwise.',
)
if (environmentStated === 0) {
  notes.push(
    `Environment and the color of every block still on the editor's white material follow the night palette; the fall death line follows level 1.`,
  )
}
if (!goal) notes.push(`The scene has no GOAL box: the level has no goal zone.`)
const statedByMeta = [
  meta.name !== undefined && 'the display name',
  meta.description !== undefined && 'the description',
  typeof meta.angularSpeed === 'number' &&
    'the angular speed of every lamp whose userData states none',
  meta.tuning !== undefined && 'the per-level tuning',
].filter(Boolean)
if (statedByMeta.length > 0) notes.push(`${metaRel} states ${listText(statedByMeta)}.`)

const level = {
  id,
  name: meta.name ?? values.name ?? id,
  description: meta.description,
  variable: `${id.toUpperCase().replace(/[^A-Z0-9]/g, '_')}`,
  sceneRel,
  command,
  notes,
  spawn,
  goal,
  fallDeathY: LEVEL1.fallDeathY,
  environment,
  bounds,
  ground,
  blocks,
  searchlights,
  tuning: meta.tuning,
}

const formatted = await prettier.format(render(level), {
  ...(await prettier.resolveConfig(outPath)),
  filepath: outPath,
})
await writeFile(outPath, formatted)

// The report: the numbers that matter, then every assumption, which the
// generated file's header repeats.
const vec = (tuple) => `[${tuple.join(', ')}]`
console.log(
  `wrote ${path.relative(repoRoot, outPath).split(path.sep).join('/')} (${level.variable})`,
)
console.log(`  spawn ${vec(spawn.position)} yaw ${spawn.yaw}`)
console.log(goal ? `  goal center ${vec(goal.center)} size ${vec(goal.size)}` : '  goal: none')
const movable = blocks.filter((block) => block.movable).length
console.log(
  `  blocks ${blocks.length} from the scene, ${movable} movable` +
    (ground ? `; ground ${vec(ground.size)} with its top at y = 0` : ''),
)
console.log(`  bounds x ${minX}..${maxX}, z ${minZ}..${maxZ}, y ${bounds.minY}..${bounds.maxY}`)
for (const spec of searchlights) {
  console.log(
    `  searchlight at ${vec(spec.position)}: range ${spec.range}, half angle ${spec.halfAngle}, pitch ${spec.pitch}, initial yaw ${spec.initialYaw}, angular speed ${spec.angularSpeed}`,
  )
}
if (level.tuning) console.log(`  tuning ${JSON.stringify(level.tuning)}`)
for (const note of notes) console.log(`  - ${note}`)
