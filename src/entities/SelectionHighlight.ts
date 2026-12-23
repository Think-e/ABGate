import * as THREE from 'three'

import { manipulationConfig } from '../config/manipulation'
import { disposeObject3D } from '../core/dispose'
import type { Engine } from '../core/Engine'
import type { Block } from '../systems/Blocks'

/**
 * How the highlight reads the block it draws, judged by `Manipulation`: the
 * held block, a hovered one the player could operate, or one out of reach.
 */
export type HighlightJudgment = 'selected' | 'operable' | 'blocked'

/**
 * Renders the manipulation system's selection highlight: a wireframe box
 * grown slightly past the block so it does not z-fight with it, drawn over
 * the hovered or held block in the judgment's color. This is the rendering
 * line of the manipulation pair — the simulation (`Manipulation`) picks the
 * target and judges it, and this class only draws what it is told. Per frame
 * `update()` follows the block's blended pose, matching the block meshes. It
 * does not subscribe to the loop itself: the composition root's per-frame
 * pipeline (see `createGame`) reaches it through `Manipulation.update`.
 */
export class SelectionHighlight {
  private readonly engine: Engine
  private readonly wireframe: THREE.LineSegments
  private readonly material: THREE.LineBasicMaterial
  // The judgment-to-color palette, from the manipulation config.
  private readonly colors: Record<HighlightJudgment, number> = {
    selected: manipulationConfig.colorSelected,
    operable: manipulationConfig.colorOperable,
    blocked: manipulationConfig.colorBlocked,
  }
  private isDisposed = false

  constructor(engine: Engine, scene: THREE.Scene) {
    this.engine = engine
    this.material = new THREE.LineBasicMaterial({ color: manipulationConfig.colorOperable })
    this.wireframe = new THREE.LineSegments(
      new THREE.EdgesGeometry(new THREE.BoxGeometry(1, 1, 1)),
      this.material,
    )
    this.wireframe.visible = false
    scene.add(this.wireframe)
  }

  /**
   * Draw the wireframe over `target`'s blended pose in `judgment`'s color, or
   * hide it when `target` is null (`judgment` is ignored then).
   */
  update(target: Block | null, judgment: HighlightJudgment): void {
    if (this.isDisposed) return

    if (!target) {
      this.wireframe.visible = false
      return
    }

    this.material.color.setHex(this.colors[judgment])
    this.wireframe.visible = true
    // Follow the interpolated render pose, matching the block meshes.
    const alpha = this.engine.fixedAlpha
    this.wireframe.position.lerpVectors(target.previousPosition, target.position, alpha)
    this.wireframe.rotation.y = target.yaw
    const inflate = manipulationConfig.highlightInflate
    this.wireframe.scale.set(
      target.halfExtents.x * 2 + inflate,
      target.halfExtents.y * 2 + inflate,
      target.halfExtents.z * 2 + inflate,
    )
  }

  /** Remove the wireframe from the scene and release its GPU resources. */
  dispose(): void {
    if (this.isDisposed) return

    this.wireframe.removeFromParent()
    disposeObject3D(this.wireframe)
    this.isDisposed = true
  }
}
