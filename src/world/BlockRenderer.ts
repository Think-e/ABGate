import * as THREE from 'three'

import type { BlockSurface } from '../config/textures'
import type { Engine } from '../core/Engine'
import type { Block } from '../systems/Blocks'
import { applyBlockSurface, type BlockTextureSet } from './BlockMaterial'

// Internal parameters of the pooling, not gameplay tuning. Blocks pool into
// one InstancedMesh per (32 m chunk × material): each pool is a single draw
// call, and chunk-sized bounding spheres let the renderer skip whole groups
// that are off screen.
const GROUP_SIZE = 32
// Capacity growth headroom: pools re-allocate to double capacity, so repeated
// inserts amortize to an occasional buffer rebuild.
const CAPACITY_GROWTH = 2

const upAxis = new THREE.Vector3(0, 1, 0)

/** One rendered block and the render state used to skip unchanged uploads. */
interface InstanceEntry {
  block: Block
  /** Instance slot inside `group.mesh`. */
  index: number
  group: BlockGroup
  /** The pose last written to the instance matrix; changes mark it for upload. */
  lastPosition: THREE.Vector3
  lastScale: THREE.Vector3
  lastYaw: number
}

/** One InstancedMesh draw call plus the entries rendered by it. */
interface BlockGroup {
  mesh: THREE.InstancedMesh
  entries: InstanceEntry[]
}

/**
 * Renders collision blocks in 32 m spatial groups, pooling instances by
 * material so each group draws in one call. Invisible blocks (air walls) are
 * never registered; the selection highlight is a separate wireframe and does
 * not touch instance colors. A pool is one color and one surface kind, so a
 * ground slab never shares a draw call with sandstone blocks.
 *
 * The surface color maps arrive through `setTextures()`, normally once their
 * images have loaded; materials made before or after that call all carry
 * their surface's map, and until then they are flat-colored.
 *
 * Per frame `update()` blends every block between its last two fixed-step poses
 * and uploads only the instance matrices that actually changed. Growing a
 * group re-allocates its instance buffer with doubled capacity. The renderer
 * does not subscribe to the loop itself: the composition root's per-frame
 * pipeline (see `createGame`) calls `update()`.
 */
export class BlockRenderer {
  private readonly engine: Engine
  private readonly scene: THREE.Scene
  // One shared unit box; each instance matrix carries translation, yaw, and scale.
  private readonly geometry = new THREE.BoxGeometry(1, 1, 1)
  private readonly groups = new Map<string, BlockGroup>()
  private readonly entries = new Map<Block, InstanceEntry>()
  // One shared material per (color, surface): color for the palette tint,
  // surface for which color map it samples.
  private readonly materials = new Map<number, Map<BlockSurface, THREE.MeshStandardMaterial>>()
  // The surface color maps every block material samples; null until they
  // have loaded, and a surface stays null when its own file failed (its
  // materials then just keep their flat color).
  private textures: BlockTextureSet | null = null
  // Scratch state, so a frame allocates nothing.
  private readonly scratchInterpolatedPosition = new THREE.Vector3()
  private readonly scratchMatrix = new THREE.Matrix4()
  private readonly scratchQuaternion = new THREE.Quaternion()
  private readonly scratchScale = new THREE.Vector3()
  private isDisposed = false

  constructor(engine: Engine) {
    this.engine = engine
    this.scene = engine.getScene()
  }

  /**
   * Add a visible block to its 32 m group and material pool. `surface` picks
   * the color map the block samples (default the shared sandstone); blocks of
   * different surfaces pool separately.
   */
  register(block: Block, color: number, surface: BlockSurface = 'block'): void {
    if (this.isDisposed || block.invisible || this.entries.has(block)) return
    const gx = Math.floor(block.position.x / GROUP_SIZE)
    const gz = Math.floor(block.position.z / GROUP_SIZE)
    const key = `${gx}:${gz}:${color}:${surface}`
    let group = this.groups.get(key)
    if (!group) {
      const mesh = new THREE.InstancedMesh(this.geometry, this.material(color, surface), 1)
      // Blocks are moved, stretched, and rotated during play, so their
      // matrices change often.
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
      // Every instance both casts searchlight shadows and receives them.
      mesh.castShadow = true
      mesh.receiveShadow = true
      mesh.boundingSphere = null
      this.scene.add(mesh)
      group = { mesh, entries: [] }
      this.groups.set(key, group)
    }

    const index = group.entries.length
    this.ensureCapacity(group, index + 1)
    group.mesh.count = index + 1
    const entry: InstanceEntry = {
      block,
      index,
      group,
      lastPosition: new THREE.Vector3(),
      lastScale: new THREE.Vector3(),
      lastYaw: Number.NaN, // NaN never compares equal, so the first write lands
    }
    group.entries.push(entry)
    this.entries.set(block, entry)
    this.writeInstance(entry, 1)
  }

  /** Number of pooled InstancedMesh draw calls. */
  get groupCount(): number {
    return this.groups.size
  }

  /** Total number of visible block instances across every pool. */
  get instanceCount(): number {
    return this.entries.size
  }

  /** All InstancedMesh pools, for inspection and tests. */
  get instancedMeshes(): readonly THREE.InstancedMesh[] {
    return [...this.groups.values()].map((group) => group.mesh)
  }

  /**
   * Give every block material its surface's color map, including the
   * materials created after this call. A map adds a define to a material's
   * program, so each existing one compiles again.
   */
  setTextures(textures: BlockTextureSet): void {
    this.textures = textures
    for (const bySurface of this.materials.values()) {
      for (const [surface, material] of bySurface) {
        material.map = textures[surface]
        material.needsUpdate = true
      }
    }
  }

  /**
   * Blend every instance between its block's last two fixed-step poses and
   * upload only the matrices that changed since the previous frame.
   */
  update(): void {
    if (this.isDisposed) return
    const alpha = this.engine.fixedAlpha
    for (const entry of this.entries.values()) {
      this.writeInstance(entry, alpha)
    }
  }

  /** Remove all pooled meshes and registered entries while keeping the renderer reusable. */
  clear(): void {
    if (this.isDisposed) return

    for (const group of this.groups.values()) {
      group.mesh.removeFromParent()
      group.mesh.dispose()
    }
    this.groups.clear()
    this.entries.clear()
  }

  /** Remove all pools, releasing geometry, materials, and GPU buffers. */
  dispose(): void {
    if (this.isDisposed) return

    this.clear()
    this.geometry.dispose()
    for (const bySurface of this.materials.values()) {
      for (const material of bySurface.values()) {
        material.dispose()
      }
    }
    this.materials.clear()
    for (const texture of Object.values(this.textures ?? {})) texture?.dispose()
    this.isDisposed = true
  }

  /** Return the shared material for a color and surface, creating it on first use. */
  private material(color: number, surface: BlockSurface): THREE.MeshStandardMaterial {
    let bySurface = this.materials.get(color)
    if (!bySurface) {
      bySurface = new Map()
      this.materials.set(color, bySurface)
    }
    let material = bySurface.get(surface)
    if (!material) {
      material = new THREE.MeshStandardMaterial({ color, map: this.textures?.[surface] ?? null })
      // Store front faces into the shadow maps (three defaults to back faces
      // for FrontSide materials). At a shadow boundary hugging a block base,
      // the back-face depth is the far wall's exit just above the ground, and
      // its occlusion margin shrinks to zero at the contact — the PCF disk
      // straddling the boundary bleeds lit samples into the shadow's first
      // texels: a bright band hugging the base. The front-face depth is the
      // lit faces' entry crossing high up on the block, whose margin is the
      // whole block depth, so the same boundary samples read occluded and the
      // contact renders solidly shadowed (browser-verified 2026-12-27: the
      // base-edge row drops 5.7/255). The cost, mild acne on grazing lit
      // faces, is handled by the lights' normalBias — and a non-watertight
      // caster like the character keeps back-face storage in its own material.
      material.shadowSide = THREE.FrontSide
      applyBlockSurface(material, surface)
      bySurface.set(surface, material)
    }
    return material
  }

  /**
   * Grow a group's instance buffer when it would overflow: three sizes the
   * buffer at construction and never resizes it, so growth re-allocates at
   * double capacity, copies the old matrices, and swaps the attribute.
   */
  private ensureCapacity(group: BlockGroup, required: number): void {
    const current = group.mesh.instanceMatrix
    if (required <= current.count) return

    const capacity = Math.max(required, current.count * CAPACITY_GROWTH)
    const expanded = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 16), 16)
    expanded.setUsage(current.usage)
    expanded.array.set(current.array)
    current.dispose() // release the old GPU buffer
    group.mesh.instanceMatrix = expanded
    expanded.needsUpdate = true // full upload of the new buffer
  }

  /**
   * Write one instance matrix from the block's interpolated pose. Blocks whose
   * pose has not changed since the previous frame are skipped, leaving their
   * uploaded matrices untouched.
   */
  private writeInstance(entry: InstanceEntry, alpha: number): void {
    const block = entry.block
    this.scratchInterpolatedPosition.lerpVectors(block.previousPosition, block.position, alpha)
    this.scratchScale.set(block.halfExtents.x * 2, block.halfExtents.y * 2, block.halfExtents.z * 2)
    const unchanged =
      entry.lastPosition.distanceToSquared(this.scratchInterpolatedPosition) < 1e-12 &&
      entry.lastScale.distanceToSquared(this.scratchScale) < 1e-12 &&
      entry.lastYaw === block.yaw
    if (unchanged) {
      return
    }
    entry.lastPosition.copy(this.scratchInterpolatedPosition)
    entry.lastScale.copy(this.scratchScale)
    entry.lastYaw = block.yaw

    this.scratchQuaternion.setFromAxisAngle(upAxis, block.yaw)
    this.scratchMatrix.compose(
      this.scratchInterpolatedPosition,
      this.scratchQuaternion,
      this.scratchScale,
    )
    entry.group.mesh.setMatrixAt(entry.index, this.scratchMatrix)
    const matrixAttribute = entry.group.mesh.instanceMatrix
    matrixAttribute.addUpdateRange(entry.index * 16, 16)
    matrixAttribute.needsUpdate = true
    // The union bounding sphere no longer fits; three recomputes it on demand.
    entry.group.mesh.boundingSphere = null
  }
}
