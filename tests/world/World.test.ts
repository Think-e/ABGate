import * as THREE from 'three'
import { describe, expect, it, vi } from 'vitest'

import { engineConfig } from '../../src/config/engine'
import { physicsConfig } from '../../src/config/physics'
import { playerConfig } from '../../src/config/player'
import { worldConfig } from '../../src/config/world'
import { eventBus } from '../../src/events'
import { LEVELS, SANDBOX } from '../../src/levels'
import { PhysicsWorld } from '../../src/systems/PhysicsWorld'
import type { LevelData } from '../../src/world/LevelData'
import { toVector3 } from '../../src/world/LevelData'
import { Searchlights } from '../../src/world/Searchlights'
import { buildBoundaryWalls, World } from '../../src/world/World'
import { FakeLoopHost } from '../helpers/FakeLoopHost'

// 17 visible solids, plus 14 invisible colliders enclosing the world: 4 side
// air walls, 2 trench end plugs, 6 below-ground skirts, an air floor, and an
// air ceiling.
const EXPECTED_VISIBLE_BLOCKS = 17
const EXPECTED_COLLIDERS = 31
// The engine's fixed step, and the character cylinder standing at a level's
// spawn, the gravity it falls with, and the contact gap it keeps — all as the
// game reads them from src/config.
const DT = engineConfig.fixedDeltaTime
const CHARACTER_SHAPE = playerConfig.characterShape
const GRAVITY = playerConfig.gravityPerSecondSquared
const SKIN = physicsConfig.contactSkin
// Rest height of the character standing on a surface whose top is at y = 0.
const REST_HEIGHT = CHARACTER_SHAPE.halfHeight + SKIN

/**
 * Build a world over `level`, by default the sandbox the block counts above
 * describe: constructed empty, then loaded the way the game boots.
 */
function buildWorld(level: LevelData = SANDBOX) {
  const physics = new PhysicsWorld()
  const host = new FakeLoopHost()
  const world = new World(host.asEngine(), physics, new Searchlights(physics))
  world.load(level)
  return { host, scene: host.getScene(), physics, world }
}

/**
 * Every descendant of the scene that is a `kind`, wherever the world nested
 * it: level objects gather under the world's `levelRoot` group, while the
 * renderers' pools sit at the scene's top level.
 */
function descendants<T extends THREE.Object3D>(
  scene: THREE.Scene,
  kind: abstract new (...args: never[]) => T,
): T[] {
  const found: T[] = []
  scene.traverse((child) => {
    if (child instanceof kind) found.push(child)
  })
  return found
}

/** The level's sun (or moon): the one directional light. */
function directionalLightOf(scene: THREE.Scene): THREE.DirectionalLight {
  const light = descendants(scene, THREE.DirectionalLight)[0]
  expect(light, 'the level should bring a directional light').toBeDefined()
  return light!
}

/** The scene's fog, as the linear fog the world sets. */
function fogOf(scene: THREE.Scene): THREE.Fog {
  expect(scene.fog, 'the level should bring a fog').toBeInstanceOf(THREE.Fog)
  return scene.fog as THREE.Fog
}

/** Every light that owns a shadow map: the directional light and the searchlights. */
function shadowCasters(scene: THREE.Scene): (THREE.DirectionalLight | THREE.SpotLight)[] {
  return [
    ...descendants(scene, THREE.DirectionalLight),
    ...descendants(scene, THREE.SpotLight),
  ].filter((light) => light.castShadow)
}

function instancedMeshes(scene: THREE.Scene): THREE.InstancedMesh[] {
  return descendants(scene, THREE.InstancedMesh)
}

describe('World', () => {
  it('adds two base lights and two searchlights, a grid, instanced visible solids, and fourteen invisible boundary colliders', () => {
    const { scene, physics } = buildWorld()

    const meshes = instancedMeshes(scene)
    const instanceCount = meshes.reduce((sum, mesh) => sum + mesh.count, 0)
    expect(instanceCount).toBe(EXPECTED_VISIBLE_BLOCKS)
    expect(physics.blockCount).toBe(EXPECTED_COLLIDERS)
    const lights = descendants(scene, THREE.Light)
    expect(lights).toHaveLength(4) // ambient + directional + two searchlight spots
    const spots = lights.filter((light) => light instanceof THREE.SpotLight)
    expect(spots).toHaveLength(2)
    expect(spots.every((light) => light.castShadow)).toBe(true)
    // The sun (directional) casts over the whole level: its ortho shadow
    // frustum spans the arena's xz half-diagonal.
    const directional = directionalLightOf(scene)
    expect(directional.castShadow).toBe(true)
    expect(directional.shadow.camera.right).toBeGreaterThan(25)
    expect(directional.shadow.camera.far).toBeGreaterThan(20)
    // Same zero-bias rule as the searchlights: no light leak at contacts.
    // Grazing acne is normalBias's job instead: one world texel of the
    // level's shadow map, so it depends on the frustum the level gets.
    expect(directional.shadow.bias).toBe(0)
    expect(directional.shadow.normalBias).toBeGreaterThan(0)
    // The PCF filter disk is widened from its one-texel default.
    expect(directional.shadow.radius).toBeGreaterThan(1)
    expect(descendants(scene, THREE.GridHelper)).toHaveLength(1)
    expect(meshes.length).toBeGreaterThan(0)
    // Invisible air walls exist only as colliders: a ray aimed -z from inside
    // the arena hits the north wall's inner face 1 m away, and a ray fired
    // outward from beyond the boundary hits nothing.
    expect(
      physics.raycast(new THREE.Vector3(0, 5, -23), new THREE.Vector3(0, 0, -1), 20)?.distance,
    ).toBeCloseTo(1)
    expect(
      physics.raycast(new THREE.Vector3(0, 5, -30), new THREE.Vector3(0, 0, -1), 20),
    ).toBeNull()
  })

  it('loads the level fully supported and free of overlaps', () => {
    const { physics } = buildWorld()

    expect(physics.checkInvariants()).toEqual([])
  })

  it("registers colliders whose tops sit at each visible block's top face", () => {
    const { physics } = buildWorld()
    const down = new THREE.Vector3(0, -1, 0)
    const blocks = [...physics.blocks]
    for (const block of blocks) {
      if (block.invisible) continue
      const top = block.position.y + block.halfExtents.y
      const label = `block at ${block.position.x}, ${block.position.y}, ${block.position.z}`
      // A stack mate resting flush on top of the block hides its top face from
      // a downward ray; the first hit then lands on the covering block, whose
      // top still sits at or above the covered block's top face.
      const covered = blocks.some(
        (other) =>
          other !== block &&
          other.aabb.min.x <= block.position.x &&
          block.position.x <= other.aabb.max.x &&
          other.aabb.min.z <= block.position.z &&
          block.position.z <= other.aabb.max.z &&
          other.aabb.min.y < top + 5 &&
          other.aabb.max.y > top,
      )
      const hit = physics.raycast(
        new THREE.Vector3(block.position.x, top + 5, block.position.z),
        down,
        20,
      )
      if (covered) {
        expect(hit, label).not.toBeNull()
        expect(hit?.distance, label).toBeLessThanOrEqual(5)
      } else {
        expect(hit?.block, label).toBe(block)
        expect(hit?.distance, label).toBeCloseTo(5)
      }
    }
  })

  it("releases the outgoing level's shadow maps on unload", () => {
    const { scene, world } = buildWorld()
    // The renderer allocates a light's shadow map on its first shadow pass. No
    // WebGL runs here, so stand in for what it would have allocated.
    const maps = shadowCasters(scene).map((light) => {
      // At the size each light's shadow camera is configured for — the size
      // the renderer would allocate on its first shadow pass.
      const size = light.shadow.mapSize.x
      const map = new THREE.WebGLRenderTarget(size, size)
      light.shadow.map = map
      return map
    })
    const released = maps.map((map) => vi.spyOn(map, 'dispose'))

    world.load(LEVELS[1]) // a level switch unloads the outgoing level first

    // Regression: the moonlight was only removed from the scene, keeping its
    // shadow render target alive through every death restart and level change.
    expect(maps).toHaveLength(3) // the moonlight and both searchlights
    for (const dispose of released) {
      expect(dispose).toHaveBeenCalledTimes(1)
    }
  })

  it('supports the player at the spawn point', () => {
    const { physics } = buildWorld()
    const position = new THREE.Vector3(0, 1.15, 0)

    const result = physics.moveCharacter(position, new THREE.Vector3(0, -1, 0), DT, CHARACTER_SHAPE)

    expect(result.grounded).toBe(true)
    expect(position.y).toBeCloseTo(1.15)
  })

  /** Walk the loaded sandbox from `start`: hold forward, re-apply gravity, as the player does. */
  function walk(physics: PhysicsWorld, start: THREE.Vector3, steps: number): THREE.Vector3 {
    const velocity = new THREE.Vector3()
    for (let step = 0; step < steps; step++) {
      velocity.set(5, Math.max(velocity.y - GRAVITY * DT, -30), 0)
      physics.moveCharacter(start, velocity, DT, CHARACTER_SHAPE)
    }
    return start
  }

  it('stops a walking character at the boundary air walls', () => {
    const { physics } = buildWorld()
    // Invisible walls stand at x = ±24, so a minute's walk forward ends
    // against the east one instead of leaving the level.
    const position = walk(physics, new THREE.Vector3(0, REST_HEIGHT, 0), 3600)

    expect(position.x).toBeCloseTo(24 - CHARACTER_SHAPE.radius - SKIN)
    expect(position.y).toBeCloseTo(REST_HEIGHT)
    expect(position.z).toBeCloseTo(0)
  })

  it('stops a character walking the pit floor at the trench end plugs', () => {
    const { physics } = buildWorld()
    // The trench (pit floor top at y = -2.5) is capped at both ends, so the
    // player cannot walk out under the side air walls.
    const position = walk(physics, new THREE.Vector3(0, REST_HEIGHT - 2.5, -8.5), 3600)

    expect(position.x).toBeCloseTo(24 - CHARACTER_SHAPE.radius - SKIN)
    expect(position.y).toBeCloseTo(REST_HEIGHT - 2.5)
    expect(position.z).toBeCloseTo(-8.5)
  })

  it('loads nothing on construction, so no load happens before a listener exists', () => {
    const host = new FakeLoopHost()
    const physics = new PhysicsWorld()
    const world = new World(host.asEngine(), physics, new Searchlights(physics))

    expect(world.currentLevel).toBeNull()
    expect(physics.blockCount).toBe(0)
    expect(host.getScene().children).toHaveLength(0)
    expect(host.getScene().background).toBeNull()
    expect(host.getScene().fog).toBeNull()
  })

  it('fogs every level in its own sky color, at the config distances unless the level states its own', () => {
    const { scene, world } = buildWorld()

    // The sandbox states no fog: the config distances, in its own sky color.
    const fog = fogOf(scene)
    expect(fog.near).toBe(worldConfig.fogNear)
    expect(fog.far).toBe(worldConfig.fogFar)
    expect(fog.color.getHex()).toBe(SANDBOX.environment.skyColor)

    world.load({
      ...SANDBOX,
      environment: { ...SANDBOX.environment, skyColor: 0x101820, fog: { far: 45 } },
    })

    // A field the level leaves out still takes its default.
    const narrowed = fogOf(scene)
    expect(narrowed).not.toBe(fog)
    expect(narrowed.near).toBe(worldConfig.fogNear)
    expect(narrowed.far).toBe(45)
    expect(narrowed.color.getHex()).toBe(0x101820)
  })

  it('announces world:loaded once the new level is in place, the first load included', () => {
    const host = new FakeLoopHost()
    const physics = new PhysicsWorld()
    const world = new World(host.asEngine(), physics, new Searchlights(physics))
    // What each announcement saw, in order: the level it belongs to, with its
    // own colliders already registered.
    const seenAtLoaded: Array<{ level: LevelData | null; blocks: number }> = []
    const unsubscribe = eventBus.on('world:loaded', () => {
      seenAtLoaded.push({ level: world.currentLevel, blocks: physics.blockCount })
    })

    world.load(LEVELS[0])
    const firstBlocks = physics.blockCount
    world.load(LEVELS[2])
    const secondBlocks = physics.blockCount
    unsubscribe()

    expect(firstBlocks).toBeGreaterThan(0)
    expect(secondBlocks).not.toBe(firstBlocks)
    expect(seenAtLoaded).toEqual([
      { level: LEVELS[0], blocks: firstBlocks },
      { level: LEVELS[2], blocks: secondBlocks },
    ])
  })

  it('announces world:unloading while the outgoing level is still in the physics world', () => {
    const { physics, world } = buildWorld()
    const backdrop = physics.blockCount
    // What each announcement saw, in order: the level about to leave, intact.
    const seenAtUnloading: number[] = []
    const unsubscribe = eventBus.on('world:unloading', () => {
      seenAtUnloading.push(physics.blockCount)
    })

    world.load(LEVELS[1]) // a level switch announces the outgoing level first
    const loaded = physics.blockCount
    world.unload()

    unsubscribe()
    expect(loaded).toBeGreaterThan(0)
    expect(seenAtUnloading).toEqual([backdrop, loaded])
    expect(physics.blockCount).toBe(0)
  })

  it('dispose() empties the scene, leaves no loop subscription, and is safe to repeat', () => {
    const { host, scene, physics, world } = buildWorld()

    world.dispose()
    world.dispose()

    expect(scene.children).toHaveLength(0)
    expect(scene.background).toBeNull()
    expect(scene.fog).toBeNull()
    expect(physics.blockCount).toBe(0)
    expect(world.currentLevel).toBeNull()
    expect(host.subscriberCount).toBe(0)
  })

  it('load() switches cleanly between levels with auto-generated bounds and goal markers', () => {
    const { scene, physics, world } = buildWorld()
    const customLevel: LevelData = {
      id: 'custom-test',
      name: 'Custom',
      spawn: { position: [0, 1.15, 4], yaw: 0 },
      goal: { center: [0, 1.5, -4], size: [3, 3, 3] },
      fallDeathY: -10,
      environment: {
        skyColor: 0x0b1020,
        ambientColor: 0x405070,
        ambientIntensity: 0.25,
        directionalColor: 0x88aadd,
        directionalIntensity: 0.3,
        directionalPosition: [2, 8, 4],
      },
      bounds: { minX: -10, maxX: 10, minZ: -10, maxZ: 10, minY: -2, maxY: 12 },
      blocks: [
        { center: [0, -0.5, 0], size: [20, 1, 20], color: 0x334455, fixed: true },
        { center: [0, 0.5, 0], size: [2, 1, 2], color: 0x998877 },
      ],
      searchlights: [],
    }

    world.load(customLevel)

    expect(world.currentLevel).toBe(customLevel)
    // 2 visible blocks + 5 generated boundary walls (4 sides + ceiling).
    expect(physics.blockCount).toBe(7)
    expect(world.blockRenderer.instanceCount).toBe(2)
    expect(descendants(scene, THREE.GridHelper)).toHaveLength(0)
    expect(physics.checkInvariants()).toEqual([])

    // Unload clears scene and physics, while keeping the world reusable.
    world.unload()
    expect(physics.blockCount).toBe(0)
    expect(scene.children).toHaveLength(0)
    expect(scene.fog).toBeNull()
    expect(world.currentLevel).toBeNull()

    world.load(customLevel)
    expect(physics.blockCount).toBe(7)
    expect(world.blockRenderer.instanceCount).toBe(2)
    expect(scene.fog).toBeInstanceOf(THREE.Fog)
  })

  it('validates every registered level in LEVELS', () => {
    for (const level of LEVELS) {
      const { physics, world } = buildWorld(level)

      expect(physics.checkInvariants(), level.id).toEqual([])
      const pos = toVector3(level.spawn.position)
      const result = physics.moveCharacter(pos, new THREE.Vector3(0, -1, 0), DT, CHARACTER_SHAPE)
      expect(result.grounded, `${level.id} spawn should have support`).toBe(true)
      // Lamps stand at their initial yaw right after load: a fresh spawn must
      // open out of every beam, or the level starts as an instant damage tick.
      expect(world.searchlights.isBodyLit(pos), `${level.id} spawn should start unlit`).toBe(false)

      world.dispose()
    }
  })

  it('keeps every registered level inside the directional shadow frustum', () => {
    for (const level of LEVELS) {
      const { scene, physics, world } = buildWorld(level)
      const directional = directionalLightOf(scene)
      scene.updateMatrixWorld(true)
      // Place the shadow camera and derive its frustum the way the shadow pass
      // does before culling casters: anything outside is never drawn into the
      // shadow map, so it casts nothing.
      directional.shadow.updateMatrices(directional)
      const frustum = directional.shadow.getFrustum()

      // Regression: the light stood at the raw `directionalPosition` offset,
      // 13 m from the level's center and so inside the level, and everything
      // reaching farther than that fell behind the near plane. The whole spawn
      // end of level 1, character and tutorial wall included, cast no shadow.
      for (const block of physics.blocks) {
        if (block.invisible) continue
        const { min, max } = block.aabb
        for (const x of [min.x, max.x]) {
          for (const y of [min.y, max.y]) {
            for (const z of [min.z, max.z]) {
              expect(
                frustum.containsPoint(new THREE.Vector3(x, y, z)),
                `${level.id}: corner ${x}, ${y}, ${z} of a block`,
              ).toBe(true)
            }
          }
        }
      }
      // The character standing at the spawn, from the soles of its feet to the
      // top of its head.
      const spawn = toVector3(level.spawn.position)
      for (const y of [
        spawn.y - CHARACTER_SHAPE.halfHeight,
        spawn.y + CHARACTER_SHAPE.halfHeight,
      ]) {
        expect(
          frustum.containsPoint(new THREE.Vector3(spawn.x, y, spawn.z)),
          `${level.id}: the character at the spawn`,
        ).toBe(true)
      }
      // Standing back from the level must not turn the light: seen from the
      // level's center it still sits along `directionalPosition`, shining the
      // other way.
      const fromCenterToLight = directional
        .getWorldPosition(new THREE.Vector3())
        .sub(directional.target.getWorldPosition(new THREE.Vector3()))
        .normalize()
      const named = toVector3(level.environment.directionalPosition).normalize()
      expect(
        fromCenterToLight.distanceTo(named),
        `${level.id}: the light's direction`,
      ).toBeLessThan(1e-12)

      world.dispose()
    }
  })

  it('buildBoundaryWalls generates non-overlapping colliders including optional floor', () => {
    const physics = new PhysicsWorld()
    const walls = buildBoundaryWalls({
      minX: -12,
      maxX: 12,
      minZ: -20,
      maxZ: 10,
      minY: -2,
      maxY: 15,
      includeFloor: true,
    })
    expect(walls).toHaveLength(6)
    for (const wall of walls) {
      physics.addBlock({
        center: toVector3(wall.center),
        size: toVector3(wall.size),
        fixed: true,
        invisible: wall.invisible,
      })
    }
    expect(physics.checkInvariants()).toEqual([])
  })
})
