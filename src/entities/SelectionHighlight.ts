import * as THREE from 'three'
import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js'
import { LineSegments2 } from 'three/examples/jsm/lines/LineSegments2.js'
import { LineSegmentsGeometry } from 'three/examples/jsm/lines/LineSegmentsGeometry.js'

import { manipulationConfig } from '../config/manipulation'
import type { Engine } from '../core/Engine'
import type { Block } from '../systems/Blocks'

/**
 * How the highlight reads the block it draws, judged by `Manipulation`: the
 * held block, or a hovered one the player could operate. An out-of-reach
 * block draws nothing.
 */
export type HighlightJudgment = 'selected' | 'operable'

/**
 * Which edges of the block the highlight outlines: the whole box, or only the
 * four edges along one stretch axis (the axis the wheel would act on). The
 * empty stretch state and every hover draw the full box.
 */
export type HighlightOutline = 'full' | 'x' | 'y' | 'z'

/**
 * Renders the manipulation system's selection highlight: a wireframe grown
 * slightly past the block so it does not z-fight with it, drawn over the
 * hovered or held block in the judgment's color and the requested outline —
 * the full box, or only the chosen axis's four edges, which is how the
 * stretch axis is shown now that no HUD hint names it. The lines are the
 * fat-line meshes (`LineSegments2`), not `LineSegments`: WebGL clamps plain
 * lines to one pixel, which read thin and stair-stepped, while these draw at
 * a configurable screen-pixel width with a soft anti-aliased edge. This is
 * the rendering line of the manipulation pair — the simulation
 * (`Manipulation`) picks the target, judges it, and knows the stretch state,
 * and this class only draws what it is told. Per frame `update()` follows
 * the block's blended pose, matching the block meshes. It does not subscribe
 * to the loop itself: the composition root's per-frame pipeline (see
 * `createGame`) reaches it through `Manipulation.update`.
 */
export class SelectionHighlight {
  private readonly engine: Engine
  private readonly wireframe: LineSegments2
  private readonly material: LineMaterial
  // The outline geometries, keyed by outline: the full 12-edge box, or the
  // four edges parallel to one axis of the unit box. Swapped per frame, so
  // one LineSegments2 carries whichever shape the judgment asked for.
  private readonly geometries: Record<HighlightOutline, LineSegmentsGeometry>
  // The judgment-to-color palette, from the manipulation config.
  private readonly colors: Record<HighlightJudgment, number> = {
    selected: manipulationConfig.colorSelected,
    operable: manipulationConfig.colorOperable,
  }
  private isDisposed = false

  constructor(engine: Engine) {
    this.engine = engine
    // Alpha-to-coverage over the renderer's MSAA gives the soft edge; the
    // slight opacity lets the block's texture read through the line. Un-
    // tonemapped like the lamp star and the goal orb: the palette is config
    // language, and the screen shows those colors exactly.
    this.material = new LineMaterial({
      color: manipulationConfig.colorOperable,
      linewidth: manipulationConfig.highlightWidthPixels,
      transparent: true,
      opacity: manipulationConfig.highlightOpacity,
      alphaToCoverage: true,
      fog: true,
      toneMapped: false,
    })
    this.material.resolution.set(engine.viewportWidth, engine.viewportHeight)
    this.geometries = {
      full: new LineSegmentsGeometry().fromEdgesGeometry(
        new THREE.EdgesGeometry(new THREE.BoxGeometry(1, 1, 1)),
      ),
      x: axisEdgesGeometry('x'),
      y: axisEdgesGeometry('y'),
      z: axisEdgesGeometry('z'),
    }
    this.wireframe = new LineSegments2(this.geometries.full, this.material)
    this.wireframe.visible = false
    engine.getScene().add(this.wireframe)
  }

  /**
   * Draw the wireframe over `target`'s blended pose in `judgment`'s color and
   * `outline`'s shape, or hide it when `target` is null (`judgment` and
   * `outline` are ignored then).
   */
  update(
    target: Block | null,
    judgment: HighlightJudgment,
    outline: HighlightOutline = 'full',
  ): void {
    if (this.isDisposed) return

    // The pixel width converts against the viewport size, so follow resizes.
    this.material.resolution.set(this.engine.viewportWidth, this.engine.viewportHeight)

    if (!target) {
      this.wireframe.visible = false
      return
    }

    this.material.color.setHex(this.colors[judgment])
    this.wireframe.visible = true
    this.wireframe.geometry = this.geometries[outline]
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
    // Every cached outline geometry, not just the one the wireframe ends with.
    for (const geometry of Object.values(this.geometries)) {
      geometry.dispose()
    }
    this.material.dispose()
    this.isDisposed = true
  }
}

/**
 * The unit box's four edges parallel to `axis`, as a fat-line-segment
 * geometry: the box spans [-0.5, 0.5] on every axis, and each edge sits at
 * one corner pair of the other two.
 */
function axisEdgesGeometry(axis: 'x' | 'y' | 'z'): LineSegmentsGeometry {
  const positions: number[] = []
  for (const first of [-0.5, 0.5]) {
    for (const second of [-0.5, 0.5]) {
      if (axis === 'x') {
        positions.push(-0.5, first, second, 0.5, first, second)
      } else if (axis === 'y') {
        positions.push(first, -0.5, second, first, 0.5, second)
      } else {
        positions.push(first, second, -0.5, first, second, 0.5)
      }
    }
  }
  return new LineSegmentsGeometry().setPositions(positions)
}
