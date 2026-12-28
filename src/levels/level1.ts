import type { LevelBlockSpec, LevelData, LevelSearchlightSpec } from '../world/LevelData'
// The `.ts` extension keeps this module importable by tools/scene_to_level.mjs
// under plain node, which resolves no extensionless path.
import {
  CRATE_COLOR,
  GROUND_COLOR,
  NIGHT_ENVIRONMENT,
  OBSTACLE_COLOR,
  PLANK_COLOR,
  WALL_COLOR,
} from './palette.ts'

// The first real level: a ~60 m night course along -Z in three acts. Block
// numbers lean on measured player figures (design.md): jump height ~1.09 m,
// flat run-jump ~3.3 m, run-jump from a 1 m perch down ~4.4 m, plus ~0.5 m of
// cylinder support tolerance.

// This level's own shade: a dark pit floor that reads as depth.
const PIT_COLOR = 0x7a6a52

// Act 1, dark start (z 8 .. -12): the tutorial wall spans the full playable
// width and stands 2.25 m. A jump off one 1 m crate peaks at ~2.09 and fails,
// so the two crates must be carried and stacked to 2 m first — the act
// teaches select, carry, and stack before any light shows up.
const TUTORIAL_WALL_TOP = 2.25

// Act 3, abyss bridge (trench z -32 .. -38): the trench cuts the full width
// and is 6 m across, past the 4.4 m perch jump even with support tolerance,
// so no jump crosses it. The plank is 5 m long, a meter short of both banks:
// at least one meter of z-stretch (2 wheel notches — one notch adds 0.25 m to
// the half-extent, 0.5 m to the length) is mandatory, after
// moving it out over the gap (stretching in place cannot work — half-extents
// cap at 6 m, so a fully stretched plank centered at the bank edge still
// misses the far bank). The pit floor is real but sits below `fallDeathY`,
// so anything dropped into the gap is lost until a death resets the level.
const TRENCH_WIDTH = 6
const TRENCH_DEPTH = 6
const PLANK_LENGTH = 5
const PIT_TOP = -TRENCH_DEPTH

// The floors: the ground surface's quiet stone, cracks would repeat over
// them every tile. The pit floor carries it too — it is a floor first, and
// its own shade still reads as depth.
const GROUND: readonly LevelBlockSpec[] = [
  // South ground under the first two acts, z in [-32, 8], top at y = 0.
  {
    center: [0, -0.5, -12],
    size: [26, 1, 40],
    color: GROUND_COLOR,
    fixed: true,
    surface: 'ground',
  },
  // Pit floor, visible but unreachable: top 6 m down, below the death line.
  {
    center: [0, PIT_TOP - 0.5, -35],
    size: [26, 1, TRENCH_WIDTH],
    color: PIT_COLOR,
    fixed: true,
    surface: 'ground',
  },
  // North ground with the goal, z in [-56, -38], top at y = 0.
  {
    center: [0, -0.5, -47],
    size: [26, 1, 18],
    color: GROUND_COLOR,
    fixed: true,
    surface: 'ground',
  },
]

// Act 1 props: the full-width wall and the two free crates for the stack.
const DARK_START: readonly LevelBlockSpec[] = [
  {
    center: [0, TUTORIAL_WALL_TOP / 2, -4],
    size: [26, TUTORIAL_WALL_TOP, 1],
    color: WALL_COLOR,
    fixed: true,
  },
  { center: [3, 0.5, -1], size: [1, 1, 1], color: CRATE_COLOR },
  { center: [-3, 0.5, 0], size: [1, 1, 1], color: CRATE_COLOR },
]

// Act 2, searchlight courtyard (z -12 .. -32): three 4 m pillars throw moving
// shadow pockets as the beams sweep past them, and the two free crates can be
// stretched up to ~3 m and carried as a mobile shadow wall. Crossing unseen
// is the mana-free route; making and hauling cover spends mana.
const COURTYARD: readonly LevelBlockSpec[] = [
  { center: [-5, 2, -16], size: [2, 4, 2], color: OBSTACLE_COLOR, fixed: true },
  { center: [5, 2, -21], size: [2, 4, 2], color: OBSTACLE_COLOR, fixed: true },
  { center: [-5, 2, -27], size: [2, 4, 2], color: OBSTACLE_COLOR, fixed: true },
  { center: [2, 0.6, -18], size: [1.2, 1.2, 1.2], color: CRATE_COLOR },
  { center: [-2, 0.6, -29], size: [1.2, 1.2, 1.2], color: CRATE_COLOR },
]

// Act 3 props: the bridge plank parked on the south bank one meter from the
// trench edge, and two fixed covers on the north bank to duck behind while
// the high lamp rakes the landing zone.
const ABYSS: readonly LevelBlockSpec[] = [
  { center: [0, 0.5, -28.5], size: [1.5, 1, PLANK_LENGTH], color: PLANK_COLOR },
  { center: [-5, 1.5, -43], size: [3, 3, 3], color: OBSTACLE_COLOR, fixed: true },
  { center: [5, 1.25, -47], size: [2, 2.5, 2], color: OBSTACLE_COLOR, fixed: true },
]

// Three lamps. The two courtyard lamps paint ~9 m sweep circles inside the
// courtyard (their cones never reach back past the tutorial wall or forward
// past the trench); the tall north-bank lamp rakes the plank landing and the
// goal approach. Courtyard cones geometrically cannot touch the spawn (the
// spawn sits far below their pitch), so the level always opens unlit.
const SEARCHLIGHTS: readonly LevelSearchlightSpec[] = [
  {
    position: [3, 9, -18],
    halfAngle: 0.3,
    range: 26,
    pitch: 0.78,
    initialYaw: 0.3,
    angularSpeed: 0.45,
  },
  {
    position: [-6, 8.5, -15],
    halfAngle: 0.28,
    range: 24,
    pitch: 0.75,
    initialYaw: -0.6,
    angularSpeed: -0.55,
  },
  {
    position: [0, 11, -41],
    halfAngle: 0.26,
    range: 30,
    pitch: 0.85,
    initialYaw: 0,
    angularSpeed: 0.5,
  },
]

/** The first playable level: dark start, searchlight courtyard, abyss bridge. */
export const LEVEL1: LevelData = {
  id: 'level1',
  name: '暗夜峡谷',
  description:
    '三段推进：叠箱翻过挡墙，借柱影或自制遮光墙穿过探照灯庭院，延展桥板跨过深渊抵达信标。',
  spawn: { position: [0, 1.15, 4], yaw: 0 },
  goal: { center: [0, 1.5, -52], size: [4, 3, 4] },
  fallDeathY: -3.5,
  environment: { ...NIGHT_ENVIRONMENT },
  bounds: { minX: -13, maxX: 13, minZ: -56, maxZ: 8, minY: -7.1, maxY: 24, includeFloor: true },
  blocks: [...GROUND, ...DARK_START, ...COURTYARD, ...ABYSS],
  searchlights: SEARCHLIGHTS,
}
