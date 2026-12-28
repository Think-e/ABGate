import type { LevelBlockSpec, LevelData, LevelSearchlightSpec } from '../world/LevelData'
import { NIGHT_ENVIRONMENT, OBSTACLE_COLOR, PLANK_COLOR, WALL_COLOR } from './palette'

// This level's own shade: a lighter ground than the palette's. The palette's
// cool moonlight keeps the searchlight beams and their shadows the dominant
// visual.
const GROUND_COLOR = 0xfcf7ec

const AIR_WALL_HEIGHT = 20
const AIR_SKIRT_BOTTOM = -3.5
const AIR_SKIRT_TOP = -1
const AIR_SKIRT_HEIGHT = AIR_SKIRT_TOP - AIR_SKIRT_BOTTOM
const AIR_SKIRT_MID_Y = (AIR_SKIRT_BOTTOM + AIR_SKIRT_TOP) / 2

// The course runs along -Z from the spawn. A 5 m trench splits the ground
// across the path at z ∈ [-11, -6]; the pit floor sits 2.5 m down, so the
// player (head at -0.25) fits under the bridge plank hanging over the trench.
// The three floor slabs draw the ground surface's quiet stone; cracks would
// repeat over them every tile.
const GROUND_AND_OBSTACLES: readonly LevelBlockSpec[] = [
  {
    center: [0, -0.5, 9.5],
    size: [50, 1, 31],
    color: GROUND_COLOR,
    fixed: true,
    surface: 'ground',
  },
  {
    center: [0, -0.5, -18],
    size: [50, 1, 14],
    color: GROUND_COLOR,
    fixed: true,
    surface: 'ground',
  },
  { center: [0, -3, -8.5], size: [50, 1, 5], color: GROUND_COLOR, fixed: true, surface: 'ground' },
  { center: [0, 0.2, -4], size: [2, 0.4, 1], color: OBSTACLE_COLOR, fixed: true },
  { center: [-2.5, 0.5, -3], size: [2, 1, 2], color: OBSTACLE_COLOR, fixed: true },
  { center: [0, 1, -13], size: [4, 2, 1], color: WALL_COLOR, fixed: true },
  { center: [-6, 0.5, -3.5], size: [3, 1, 3], color: OBSTACLE_COLOR, fixed: true },
  {
    center: [3.5, 0.4, -2.5],
    size: [4, 0.8, 1.5],
    yaw: Math.PI / 6,
    color: OBSTACLE_COLOR,
    fixed: true,
  },
]

// Movable props: bridge plank, two stacks, and a 2×2 crate wall.
const MOVABLE_PROPS: readonly LevelBlockSpec[] = [
  { center: [2, 0.5, -7.5], size: [1.5, 1, 4], color: PLANK_COLOR },
  { center: [-2.5, 0.5, 3], size: [1.5, 1, 1.5], color: OBSTACLE_COLOR },
  { center: [-2.5, 1.5, 3], size: [1.5, 1, 1.5], color: OBSTACLE_COLOR },
  { center: [-5, 0.5, -15], size: [1.5, 1, 1.5], color: OBSTACLE_COLOR },
  { center: [-5, 1.5, -15], size: [1.5, 1, 1.5], color: OBSTACLE_COLOR },
  { center: [3, 0.5, -14], size: [1.5, 1, 1.5], color: OBSTACLE_COLOR },
  { center: [4.5, 0.5, -14], size: [1.5, 1, 1.5], color: OBSTACLE_COLOR },
  { center: [3, 1.5, -14], size: [1.5, 1, 1.5], color: OBSTACLE_COLOR },
  { center: [4.5, 1.5, -14], size: [1.5, 1, 1.5], color: OBSTACLE_COLOR },
]

// Fourteen invisible colliders enclosing the sandbox without overlaps:
// 4 side air walls, 2 trench end plugs, 6 below-ground skirts, air floor, air ceiling.
const ENCLOSURE_COLLIDERS: readonly LevelBlockSpec[] = [
  {
    center: [0, AIR_WALL_HEIGHT / 2, -24.5],
    size: [50, AIR_WALL_HEIGHT, 1],
    fixed: true,
    invisible: true,
  },
  {
    center: [0, AIR_WALL_HEIGHT / 2, 24.5],
    size: [50, AIR_WALL_HEIGHT, 1],
    fixed: true,
    invisible: true,
  },
  {
    center: [24.5, AIR_WALL_HEIGHT / 2, 0],
    size: [1, AIR_WALL_HEIGHT, 48],
    fixed: true,
    invisible: true,
  },
  {
    center: [-24.5, AIR_WALL_HEIGHT / 2, 0],
    size: [1, AIR_WALL_HEIGHT, 48],
    fixed: true,
    invisible: true,
  },
  { center: [24.5, -1.25, -8.5], size: [1, 2.5, 5], fixed: true, invisible: true },
  { center: [-24.5, -1.25, -8.5], size: [1, 2.5, 5], fixed: true, invisible: true },
  {
    center: [0, AIR_SKIRT_MID_Y, -24.5],
    size: [50, AIR_SKIRT_HEIGHT, 1],
    fixed: true,
    invisible: true,
  },
  {
    center: [0, AIR_SKIRT_MID_Y, 24.5],
    size: [50, AIR_SKIRT_HEIGHT, 1],
    fixed: true,
    invisible: true,
  },
  {
    center: [24.5, AIR_SKIRT_MID_Y, -17.5],
    size: [1, AIR_SKIRT_HEIGHT, 13],
    fixed: true,
    invisible: true,
  },
  {
    center: [24.5, AIR_SKIRT_MID_Y, 9],
    size: [1, AIR_SKIRT_HEIGHT, 30],
    fixed: true,
    invisible: true,
  },
  {
    center: [-24.5, AIR_SKIRT_MID_Y, -17.5],
    size: [1, AIR_SKIRT_HEIGHT, 13],
    fixed: true,
    invisible: true,
  },
  {
    center: [-24.5, AIR_SKIRT_MID_Y, 9],
    size: [1, AIR_SKIRT_HEIGHT, 30],
    fixed: true,
    invisible: true,
  },
  // Top face sits 0.1 m below the pit floor's underside to avoid spurious support contact.
  { center: [0, AIR_SKIRT_BOTTOM - 0.6, 0], size: [50, 1, 50], fixed: true, invisible: true },
  { center: [0, AIR_WALL_HEIGHT + 0.5, 0], size: [50, 1, 50], fixed: true, invisible: true },
]

// Two rotating searchlights over the course: one sweeping the warm-up area,
// one the far half.
const SEARCHLIGHTS: readonly LevelSearchlightSpec[] = [
  {
    position: [5, 9, -3],
    halfAngle: 0.28,
    range: 25,
    pitch: 0.6,
    initialYaw: Math.PI / 2,
    angularSpeed: 0.5,
  },
  {
    position: [-6, 10, -14],
    halfAngle: 0.32,
    range: 28,
    pitch: 0.55,
    initialYaw: 0,
    angularSpeed: -0.42,
  },
]

/** Original test arena preserved as a selectable sandbox level. */
export const SANDBOX: LevelData = {
  id: 'sandbox',
  name: '暗夜演练场',
  description: '黑夜练习场地，含两盏旋转探照灯；自由测试积木搬运、拉伸、旋转与躲光。',
  spawn: {
    position: [0, 1.15, 0],
    yaw: 0,
  },
  fallDeathY: -20,
  environment: {
    ...NIGHT_ENVIRONMENT,
    grid: { size: 50, divisions: 50, y: 0.01 },
  },
  blocks: [...GROUND_AND_OBSTACLES, ...MOVABLE_PROPS, ...ENCLOSURE_COLLIDERS],
  searchlights: SEARCHLIGHTS,
}
