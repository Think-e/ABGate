import * as THREE from 'three'

import { worldConfig } from '../config/world'
import { disposeObject3D } from '../core/dispose'
import type { Engine } from '../core/Engine'
import { eventBus } from '../events'
import { computeAabb } from '../systems/Blocks'
import type { PhysicsWorld } from '../systems/PhysicsWorld'
import { BlockRenderer } from './BlockRenderer'
import type {
  LevelBlockSpec,
  LevelBoundsSpec,
  LevelData,
  LevelGoalSpec,
  LevelSpawnSpec,
} from './LevelData'
import { toVector3 } from './LevelData'
import { SearchlightRenderer } from './SearchlightRenderer'
import type { Searchlights } from './Searchlights'

/** The world's load-cycle events, declared by their emitter. */
export interface WorldEvents {
  /**
   * The level is about to be unloaded. Sent before anything is cleared, so
   * listeners can still release blocks into the level they belong to.
   */
  'world:unloading': Record<string, never>
  /**
   * A level finished loading. Sent after `World.currentLevel` is updated, so
   * listeners can apply level-scoped numbers to the level they belong to.
   */
  'world:loaded': Record<string, never>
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
  const blockBox = new THREE.Box3()
  const scratch = new THREE.Vector3()
  for (const block of level.blocks) {
    // One block's world AABB — its yawed footprint turned onto the world axes.
    box.union(
      computeAabb(
        toVector3(block.center),
        toVector3(block.size).multiplyScalar(0.5),
        block.yaw ?? 0,
        blockBox,
        scratch,
      ),
    )
  }

  if (box.isEmpty()) {
    return { center: new THREE.Vector3(), radius: 10 }
  }
  const center = box.getCenter(new THREE.Vector3())
  const size = box.getSize(new THREE.Vector3())
  const radius = Math.hypot(size.x, size.y, size.z) / 2 + worldConfig.directionalShadowMargin
  return { center, radius }
}

/**
 * Generate non-overlapping invisible air walls enclosing the given interior box
 * (four side walls plus a ceiling, and an optional floor placed 0.1 m below
 * `minY` so it never forms a spurious face-flush support with level geometry).
 */
export function buildBoundaryWalls(bounds: LevelBoundsSpec): LevelBlockSpec[] {
  const thickness = bounds.thickness ?? 1
  const width = bounds.maxX - bounds.minX
  const depth = bounds.maxZ - bounds.minZ
  const height = bounds.maxY - bounds.minY
  const midX = (bounds.minX + bounds.maxX) / 2
  const midY = (bounds.minY + bounds.maxY) / 2
  const midZ = (bounds.minZ + bounds.maxZ) / 2

  const walls: LevelBlockSpec[] = [
    // North (-Z) and south (+Z) walls cover the corners too.
    {
      center: [midX, midY, bounds.minZ - thickness / 2],
      size: [width + thickness * 2, height, thickness],
      fixed: true,
      invisible: true,
    },
    {
      center: [midX, midY, bounds.maxZ + thickness / 2],
      size: [width + thickness * 2, height, thickness],
      fixed: true,
      invisible: true,
    },
    // East (+X) and west (-X) walls fit cleanly between north and south.
    {
      center: [bounds.maxX + thickness / 2, midY, midZ],
      size: [thickness, height, depth],
      fixed: true,
      invisible: true,
    },
    {
      center: [bounds.minX - thickness / 2, midY, midZ],
      size: [thickness, height, depth],
      fixed: true,
      invisible: true,
    },
    // Ceiling sits flush above the four side walls.
    {
      center: [midX, bounds.maxY + thickness / 2, midZ],
      size: [width + thickness * 2, thickness, depth + thickness * 2],
      fixed: true,
      invisible: true,
    },
  ]

  if (bounds.includeFloor) {
    walls.push({
      center: [midX, bounds.minY - 0.1 - thickness / 2, midZ],
      size: [width + thickness * 2, thickness, depth + thickness * 2],
      fixed: true,
      invisible: true,
    })
  }

  return walls
}

/**
 * Loads and unloads level definitions into the Three.js scene, physics world,
 * and instanced block renderer. Owns the level's sky, fog, base lights,
 * optional reference grid, start/goal markers, and both renderers (the block
 * pool and the searchlight visuals) — it builds them on its engine and
 * releases them in `dispose()`. Everything a level adds to the scene except
 * the sky color and the fog gathers under one `levelRoot` group, so an
 * unload is a single removal from the scene plus one disposal pass. The
 * searchlight simulation is the one
 * injected piece, because its wiring and consumers live outside the world: the
 * composition root wires its damage sink, and the fixed step reads the lit
 * state.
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
  // Everything one loaded level brought into the scene, in one container:
  // unloading is a single removal from the scene plus one disposal pass over
  // the children, instead of a registry per kind of object. The renderers'
  // own pools (the instanced blocks, the beam visuals) stay outside it — they
  // live across levels and clear through their renderers.
  private readonly levelRoot = new THREE.Group()
  private level: LevelData | null = null
  private isDisposed = false

  /**
   * Create the world manager, empty. Loading is left to the caller: it
   * subscribes to `world:loaded` first and then calls `load()`, so the boot
   * level reaches every listener like each later one. Loading here instead
   * would announce it before any listener exists.
   * @param engine The engine whose scene the level populates and whose blend
   *   fraction the renderers interpolate with.
   * @param physics The collision world receiving level blocks.
   * @param searchlights The searchlight simulation, built by the composition
   *   root with its damage sink wired.
   */
  constructor(engine: Engine, physics: PhysicsWorld, searchlights: Searchlights) {
    this.scene = engine.getScene()
    this.physics = physics
    this.searchlights = searchlights
    this.blockRenderer = new BlockRenderer(engine)
    this.searchlightRenderer = new SearchlightRenderer(engine)
  }

  /**
   * The currently loaded level definition, or null before the first `load()`
   * and after `unload()` / `dispose()`.
   */
  get currentLevel(): LevelData | null {
    return this.level
  }

  /**
   * Unload the current level (if any) and populate the scene, physics world,
   * and block renderer from `level`. Ends by announcing `world:loaded`.
   */
  load(level: LevelData): void {
    if (this.isDisposed) return

    this.unload()

    // The container re-enters the scene with each load; `unload()` removes it.
    this.scene.add(this.levelRoot)

    const { environment } = level
    this.scene.background = new THREE.Color(environment.skyColor)
    // The fog is the sky's color: the background itself is never fogged, so
    // geometry at `far` sinks into it without a visible edge. What the level
    // leaves out is the config default.
    const fog = environment.fog
    this.scene.fog = new THREE.Fog(
      fog?.color ?? environment.skyColor,
      fog?.near ?? worldConfig.fogNear,
      fog?.far ?? worldConfig.fogFar,
    )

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
    directionalLight.shadow.mapSize.set(
      worldConfig.directionalShadowMapSize,
      worldConfig.directionalShadowMapSize,
    )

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

    // No depth bias: block materials store front faces (why:
    // BlockRenderer.material), so the closed blocks self-shadow and grazing
    // acne goes to normalBias instead — directionalShadowNormalBiasTexels
    // world texels along the surface normal, sized by the texel the frustum
    // span gives, the coarsest this level's shadow map can see. The PCF disk
    // widens from its one-texel default to soften the outline staircase.
    directionalLight.shadow.bias = 0
    directionalLight.shadow.normalBias =
      ((2 * extent.radius) / worldConfig.directionalShadowMapSize) *
      worldConfig.directionalShadowNormalBiasTexels
    directionalLight.shadow.radius = worldConfig.directionalShadowRadius

    directionalLight.target = directionalTarget
    this.levelRoot.add(ambientLight, directionalLight, directionalTarget)

    if (environment.grid) {
      const grid = new THREE.GridHelper(environment.grid.size, environment.grid.divisions)
      grid.position.y = environment.grid.y ?? 0.01
      this.levelRoot.add(grid)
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
      this.addGoalOrb(level.goal)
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

    // One pass over the container, after removing it from the scene. Lights
    // release their own resources: a directional light's shadow map is a
    // render target the renderer allocates on the first shadow pass, and only
    // disposing the light frees it, so every level change would otherwise
    // keep the previous map alive. Everything else — markers, grid, the
    // light's aim target — hands its geometries, materials, and textures to
    // `disposeObject3D`.
    this.scene.remove(this.levelRoot)
    for (const child of this.levelRoot.children) {
      if (child instanceof THREE.Light) {
        child.dispose()
      } else {
        disposeObject3D(child)
      }
    }
    this.levelRoot.clear()

    this.scene.background = null
    this.scene.fog = null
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
      fixed: spec.fixed ?? false,
      invisible: spec.invisible,
    })

    if (!spec.invisible) {
      this.blockRenderer.register(block, spec.color ?? 0xffffff, spec.surface)
    }
  }

  /** Draw a flat glowing ring on the ground beneath the level's spawn point. */
  private addStartMarker(spawn: LevelSpawnSpec): void {
    const geometry = new THREE.RingGeometry(
      worldConfig.startMarkerInnerRadius,
      worldConfig.startMarkerOuterRadius,
      32,
    )
    // Untone-mapped like the goal orb: the ring is a beacon, and reads the
    // config color exactly as authored.
    const material = new THREE.MeshBasicMaterial({
      color: worldConfig.startMarkerColor,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: worldConfig.startMarkerOpacity,
      toneMapped: false,
    })
    const ring = new THREE.Mesh(geometry, material)
    ring.rotation.x = -Math.PI / 2
    ring.position.set(
      spawn.position[0],
      spawn.position[1] - worldConfig.startMarkerDrop,
      spawn.position[2],
    )
    this.levelRoot.add(ring)
  }

  /** Draw a floating glowing orb at the centre of the goal zone; the box
   * volume itself stays the gameplay judge. */
  private addGoalOrb(goal: LevelGoalSpec): void {
    const [sx, sy, sz] = goal.size
    const [cx, cy, cz] = goal.center
    // The orb reads smaller than the zone it marks and never leaves the box
    // the judge checks: capped to half the volume's smallest side.
    const radius = Math.min(worldConfig.goalSphereRadius, Math.min(sx, sy, sz) / 2)
    // Unlit, un-tonemapped, unfogged: the orb is a beacon — full fluorescent
    // blue in the night, exactly as authored, from any distance. Without
    // depth write the glow shell around the core can layer over it.
    const shared = {
      color: worldConfig.goalColor,
      transparent: true,
      depthWrite: false,
      toneMapped: false,
      fog: false,
    }

    const core = new THREE.Mesh(
      new THREE.SphereGeometry(radius, 32, 24),
      new THREE.MeshBasicMaterial({ ...shared, opacity: worldConfig.goalSphereOpacity }),
    )
    core.position.set(cx, cy, cz)
    this.levelRoot.add(core)

    // The fluorescence: a faint additive shell around the core.
    const halo = new THREE.Mesh(
      new THREE.SphereGeometry(radius * worldConfig.goalHaloScale, 32, 24),
      new THREE.MeshBasicMaterial({
        ...shared,
        opacity: worldConfig.goalHaloOpacity,
        blending: THREE.AdditiveBlending,
      }),
    )
    halo.position.copy(core.position)
    this.levelRoot.add(halo)
  }
}
