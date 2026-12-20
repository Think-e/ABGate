import * as THREE from 'three'

import { worldConfig } from '../config/world'
import type { Engine } from '../core/Engine'
import { eventBus } from '../core/EventSystem'
import type { PhysicsWorld } from '../systems/Physics'
import { BlockRenderer } from './BlockRenderer'
import type { GoalSpec, LevelBlockSpec, LevelData, SpawnSpec } from './LevelData'
import { buildBoundaryWalls, toVector3 } from './LevelData'
import { SearchlightRenderer } from './SearchlightRenderer'
import { Searchlights } from './Searchlights'

// Level dressing and shadow parameters come from src/config/world.ts.
const START_MARKER_DROP = worldConfig.startMarkerDrop
const START_MARKER_COLOR = worldConfig.startMarkerColor
const GOAL_COLOR = worldConfig.goalColor
const GOAL_PAD_HEIGHT = worldConfig.goalPadHeight
const DIRECTIONAL_SHADOW_MAP_SIZE = worldConfig.directionalShadowMapSize
const DIRECTIONAL_SHADOW_MARGIN = worldConfig.directionalShadowMargin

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
 * Center and radius of everything in a level: the bounding-sphere radius of
 * the block bounding box (its 3D half-diagonal) plus a margin, sized to fit
 * the directional light's ortho shadow frustum. The height has to count: seen
 * from an oblique light, the low corners of a tall level reach as far sideways
 * as its far ones, and an xz-only radius leaves them outside the frustum.
 */
function levelExtent(level: LevelData): { center: THREE.Vector3; radius: number } {
  const box = new THREE.Box3()
  for (const block of level.blocks) {
    const [cx, cy, cz] = block.center
    const [sx, sy, sz] = block.size
    // Rotation-expanded xz half extents of the yawed block.
    const yawCos = Math.abs(Math.cos(block.yaw ?? 0))
    const yawSin = Math.abs(Math.sin(block.yaw ?? 0))
    const hx = (sx / 2) * yawCos + (sz / 2) * yawSin
    const hz = (sx / 2) * yawSin + (sz / 2) * yawCos
    const hy = sy / 2
    box.expandByPoint(new THREE.Vector3(cx - hx, cy - hy, cz - hz))
    box.expandByPoint(new THREE.Vector3(cx + hx, cy + hy, cz + hz))
  }

  if (box.isEmpty()) {
    return { center: new THREE.Vector3(), radius: 10 }
  }
  const center = box.getCenter(new THREE.Vector3())
  const size = box.getSize(new THREE.Vector3())
  const radius = Math.hypot(size.x, size.y, size.z) / 2 + DIRECTIONAL_SHADOW_MARGIN
  return { center, radius }
}

/**
 * Loads and unloads level definitions into the Three.js scene, physics world,
 * and instanced block renderer. Owns the level's sky, base lights, optional
 * reference grid, start/goal markers, the searchlight simulation and its
 * renderer, and the block renderer (including one injected through the
 * constructor).
 *
 * `load()` unloads any previous level first, clearing both rendering pools and
 * physics blocks so levels can be restarted or switched cleanly.
 */
export class World {
  private readonly scene: THREE.Scene
  private readonly physics: PhysicsWorld
  readonly blockRenderer: BlockRenderer
  readonly searchlights: Searchlights
  readonly searchlightRenderer: SearchlightRenderer
  private readonly lights: THREE.Light[] = []
  private directionalTarget: THREE.Object3D | null = null
  private readonly markers: THREE.Mesh[] = []
  private grid: THREE.GridHelper | null = null
  private level: LevelData | null = null
  private isDisposed = false

  /**
   * Create the world manager and immediately load `level`.
   * @param engine The engine providing the frame loop for the block renderer.
   * @param scene The scene to populate with level geometry and lighting.
   * @param physics The collision world receiving level blocks.
   * @param level Initial level definition to load. Required: which level boots
   *   is the composition root's choice (see `createGame`), so this loader
   *   stays independent of the level registry.
   * @param blockRenderer Optional renderer for visible blocks; created on demand
   *   when omitted, and disposed together with the world.
   * @param searchlights Optional searchlight simulation; created without a
   *   damage sink when omitted (`createGame` injects one wired to the vitals).
   */
  constructor(
    engine: Engine,
    scene: THREE.Scene,
    physics: PhysicsWorld,
    level: LevelData,
    blockRenderer?: BlockRenderer,
    searchlights?: Searchlights,
  ) {
    this.scene = scene
    this.physics = physics
    this.blockRenderer = blockRenderer ?? new BlockRenderer(engine, scene)
    this.searchlights = searchlights ?? new Searchlights(physics)
    this.searchlightRenderer = new SearchlightRenderer(engine, scene)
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
    // Sun (or moon) shadows across the whole level: aim an ortho shadow
    // frustum at the level extent, along the direction the spec offset names.
    directionalLight.castShadow = true
    directionalLight.shadow.mapSize.set(DIRECTIONAL_SHADOW_MAP_SIZE, DIRECTIONAL_SHADOW_MAP_SIZE)
    // No depth bias: back-face depth keeps the closed blocks from self-shadowing
    // (same reasoning as the searchlights in SearchlightRenderer).
    directionalLight.shadow.bias = 0
    directionalLight.shadow.normalBias = 0

    const directionalTarget = new THREE.Object3D()
    const extent = levelExtent(level)
    directionalTarget.position.copy(extent.center)
    // Only the direction of `directionalPosition` matters: it points from the
    // extent's center toward the light, which stands back along it at twice the
    // extent radius. The shadow camera sits at the light, and seen from there
    // the extent's bounding sphere spans exactly its near-to-far range. Parked
    // at the raw offset instead (13 m from the center of the built-in levels),
    // the light ends up inside the level, with everything beyond it behind the
    // near plane and unshadowed.
    const [dx, dy, dz] = environment.directionalPosition
    const direction = new THREE.Vector3(dx, dy, dz).normalize()
    directionalLight.position.copy(extent.center).addScaledVector(direction, 2 * extent.radius)
    const shadowCamera = directionalLight.shadow.camera
    shadowCamera.left = -extent.radius
    shadowCamera.right = extent.radius
    shadowCamera.top = extent.radius
    shadowCamera.bottom = -extent.radius
    shadowCamera.near = extent.radius
    shadowCamera.far = 3 * extent.radius
    shadowCamera.updateProjectionMatrix()

    directionalLight.target = directionalTarget
    this.scene.add(ambientLight, directionalLight, directionalTarget)
    this.lights.push(ambientLight, directionalLight)
    this.directionalTarget = directionalTarget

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

    this.searchlights.load(level.searchlights)
    this.searchlightRenderer.load(this.searchlights.lights)

    this.level = level
    // Announce the completed load while the new level is the current one, so
    // listeners resolve level-scoped numbers against `world.currentLevel`.
    eventBus.emit('world:loaded', {})
  }

  /**
   * Remove the loaded level from the scene, block renderer, and physics world,
   * leaving the world ready for another `load()` call. Announces
   * `world:unloading` first, while the blocks are still in place.
   */
  unload(): void {
    if (this.isDisposed) return

    // Announce the teardown while the blocks are still in the physics world,
    // so whatever holds one lets go of it inside the level it belongs to: the
    // manipulation releases its selection here, instead of keeping a hold on a
    // block that is about to be cleared with the level.
    eventBus.emit('world:unloading', {})
    this.blockRenderer.clear()
    this.searchlights.clear()
    this.searchlightRenderer.clear()
    this.physics.clear()

    for (const light of this.lights) {
      light.removeFromParent()
      // A directional light's shadow map is a render target the renderer
      // allocates on the first shadow pass; only disposing the light releases
      // it, so every level change would otherwise keep the previous map.
      light.dispose()
    }
    this.lights.length = 0

    if (this.directionalTarget) {
      this.directionalTarget.removeFromParent()
      this.directionalTarget = null
    }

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

  /** Unload the level and permanently dispose the renderers. */
  dispose(): void {
    if (this.isDisposed) return

    this.unload()
    this.blockRenderer.dispose()
    this.searchlightRenderer.dispose()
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
