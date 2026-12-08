import * as THREE from 'three'
import type { Engine } from '../core/Engine'
import { SANDBOX_LEVEL } from '../levels/sandbox'
import type { PhysicsWorld } from '../systems/Physics'
import { BlockRenderer } from './BlockRenderer'
import { buildBoundaryWalls, toVector3 } from './LevelData'
import type { GoalSpec, LevelBlockSpec, LevelData, SpawnSpec } from './LevelData'

// Vertical offset from the player cylinder center at rest (top + 1.15) to just
// above the supporting ground face, avoiding z-fighting on the start pad.
const START_MARKER_DROP = 1.13
const START_MARKER_COLOR = 0x33dd88
const GOAL_COLOR = 0x33ccff
const GOAL_PAD_HEIGHT = 0.08

/** Dispose a material or material array cleanly. */
function disposeMaterial(material: THREE.Material | THREE.Material[]): void {
  if (Array.isArray(material)) {
    for (const item of material) {
      item.dispose()
    }
  } else {
    material.dispose()
  }
}

/**
 * Loads and unloads level definitions into the Three.js scene, physics world,
 * and instanced block renderer. Owns the level's sky, base lights, optional
 * reference grid, start/goal markers, and the block renderer (including one
 * injected through the constructor).
 *
 * `load()` unloads any previous level first, clearing both rendering pools and
 * physics blocks so levels can be restarted or switched cleanly.
 */
export class World {
  private readonly scene: THREE.Scene
  private readonly physics: PhysicsWorld
  readonly blockRenderer: BlockRenderer
  private readonly lights: THREE.Light[] = []
  private readonly markers: THREE.Mesh[] = []
  private grid: THREE.GridHelper | null = null
  private level: LevelData | null = null
  private isDisposed = false

  /**
   * Create the world manager and immediately load `level` (defaulting to the
   * built-in sandbox level).
   * @param engine The engine providing the frame loop for the block renderer.
   * @param scene The scene to populate with level geometry and lighting.
   * @param physics The collision world receiving level blocks.
   * @param blockRenderer Optional renderer for visible blocks; created on demand
   *   when omitted, and disposed together with the world.
   * @param level Initial level definition to load.
   */
  constructor(
    engine: Engine,
    scene: THREE.Scene,
    physics: PhysicsWorld,
    blockRenderer?: BlockRenderer,
    level: LevelData = SANDBOX_LEVEL,
  ) {
    this.scene = scene
    this.physics = physics
    this.blockRenderer = blockRenderer ?? new BlockRenderer(engine, scene)
    this.load(level)
  }

  /** The currently loaded level definition, or null after `unload()` / `dispose()`. */
  get currentLevel(): LevelData | null {
    return this.level
  }

  /**
   * Unload the current level (if any) and populate the scene, physics world,
   * and block renderer from `level`.
   */
  load(level: LevelData): void {
    if (this.isDisposed) return

    this.unload()

    const { environment } = level
    this.scene.background = new THREE.Color(environment.skyColor)

    const ambientLight = new THREE.AmbientLight(
      environment.ambientColor,
      environment.ambientIntensity,
    )
    const directionalLight = new THREE.DirectionalLight(
      environment.directionalColor,
      environment.directionalIntensity,
    )
    directionalLight.position.set(
      environment.directionalPosition[0],
      environment.directionalPosition[1],
      environment.directionalPosition[2],
    )
    this.scene.add(ambientLight, directionalLight)
    this.lights.push(ambientLight, directionalLight)

    if (environment.grid) {
      const grid = new THREE.GridHelper(environment.grid.size, environment.grid.divisions)
      grid.position.y = environment.grid.y ?? 0.01
      this.scene.add(grid)
      this.grid = grid
    }

    for (const block of level.blocks) {
      this.addBlock(block)
    }
    if (level.bounds) {
      for (const wall of buildBoundaryWalls(level.bounds)) {
        this.addBlock(wall)
      }
    }

    this.addStartMarker(level.spawn)
    if (level.goal) {
      this.addGoalBeacon(level.goal)
    }

    this.level = level
  }

  /**
   * Remove the loaded level from the scene, block renderer, and physics world,
   * leaving the world ready for another `load()` call.
   */
  unload(): void {
    if (this.isDisposed) return

    this.blockRenderer.clear()
    this.physics.clear()

    for (const light of this.lights) {
      light.removeFromParent()
    }
    this.lights.length = 0

    for (const marker of this.markers) {
      marker.removeFromParent()
      marker.geometry.dispose()
      disposeMaterial(marker.material)
    }
    this.markers.length = 0

    if (this.grid) {
      this.grid.removeFromParent()
      this.grid.geometry.dispose()
      disposeMaterial(this.grid.material)
      this.grid = null
    }

    this.scene.background = null
    this.level = null
  }

  /** Unload the level and permanently dispose the block renderer. */
  dispose(): void {
    if (this.isDisposed) return

    this.unload()
    this.blockRenderer.dispose()
    this.isDisposed = true
  }

  /** Register one level block in physics and, when visible, in the block renderer. */
  private addBlock(spec: LevelBlockSpec): void {
    const block = this.physics.addBlock({
      center: toVector3(spec.center),
      size: toVector3(spec.size),
      yaw: spec.yaw,
      fixed: !spec.movable,
      invisible: spec.invisible,
    })

    if (!spec.invisible) {
      this.blockRenderer.register(block, spec.color ?? 0xffffff)
    }
  }

  /** Draw a flat glowing ring on the ground beneath the level's spawn point. */
  private addStartMarker(spawn: SpawnSpec): void {
    const geometry = new THREE.RingGeometry(0.65, 0.9, 32)
    const material = new THREE.MeshBasicMaterial({
      color: START_MARKER_COLOR,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.7,
    })
    const ring = new THREE.Mesh(geometry, material)
    ring.rotation.x = -Math.PI / 2
    ring.position.set(spawn.position[0], spawn.position[1] - START_MARKER_DROP, spawn.position[2])
    this.scene.add(ring)
    this.markers.push(ring)
  }

  /** Draw a glowing base pad and translucent beacon column for the goal zone. */
  private addGoalBeacon(goal: GoalSpec): void {
    const [sx, sy, sz] = goal.size
    const [cx, cy, cz] = goal.center

    const pad = new THREE.Mesh(
      new THREE.BoxGeometry(sx, GOAL_PAD_HEIGHT, sz),
      new THREE.MeshBasicMaterial({
        color: GOAL_COLOR,
        transparent: true,
        opacity: 0.85,
      }),
    )
    pad.position.set(cx, cy - sy / 2 + GOAL_PAD_HEIGHT / 2, cz)
    this.scene.add(pad)
    this.markers.push(pad)

    const beam = new THREE.Mesh(
      new THREE.BoxGeometry(sx, sy, sz),
      new THREE.MeshBasicMaterial({
        color: GOAL_COLOR,
        transparent: true,
        opacity: 0.22,
        depthWrite: false,
      }),
    )
    beam.position.set(cx, cy, cz)
    this.scene.add(beam)
    this.markers.push(beam)
  }
}
