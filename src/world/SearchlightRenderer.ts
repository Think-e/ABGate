import * as THREE from 'three'
import type { Engine } from '../core/Engine'
import type { SearchlightState } from '../systems/Searchlights'

// One full turn, for wrapping interpolated yaws onto the shortest arc.
const TWO_PI = Math.PI * 2
// Shadow map resolution per searchlight; 1024 keeps four lights inside the
// texture-unit budget while staying crisp enough for gameplay shadows.
const SHADOW_MAP_SIZE = 1024
// Softness of the spotlight edge; the simulation damages on the hard cone, so
// the penumbra stays a thin visual band rather than a gameplay margin.
const EDGE_PENUMBRA = 0.15
// Opacity of the additive volumetric cone shell.
const CONE_OPACITY = 0.1
// How far in front of the lamp origin the lamp head sits, along the beam.
const HEAD_OFFSET = 0.3

/** Wrap a yaw difference into [-π, π), the shortest arc between two facings. */
function shortestArc(angle: number): number {
  return THREE.MathUtils.euclideanModulo(angle + Math.PI, TWO_PI) - Math.PI
}

/** One searchlight's rendered pieces: real light, lamp body, volumetric shell. */
interface SearchlightVisual {
  state: SearchlightState
  light: THREE.SpotLight
  target: THREE.Object3D
  cone: THREE.Mesh
  base: THREE.Mesh
  head: THREE.Mesh
  coneMaterial: THREE.MeshBasicMaterial
  bodyMaterial: THREE.MeshStandardMaterial
}

/**
 * Renders the simulation's searchlights: one real shadow-casting SpotLight per
 * lamp (so lit surfaces receive the same occlusion the damage raycast models),
 * a small lamp base and beam-aligned head, and a translucent additive cone
 * shell making the beam volume readable in the dark.
 *
 * Per frame `sync()` blends each lamp's facing between its last two fixed-step
 * yaws (the simulation sweeps in discrete steps) and re-aims the light target,
 * head, and cone. Visuals are rebuilt on `load()` and torn down on `clear()`,
 * mirroring the world's level lifecycle.
 */
export class SearchlightRenderer {
  private readonly engine: Engine
  private readonly scene: THREE.Scene
  private readonly visuals: SearchlightVisual[] = []
  private readonly unsubscribeUpdate: () => void
  // Scratch state, so syncing allocates nothing per frame.
  private readonly direction = new THREE.Vector3()
  private readonly downAxis = new THREE.Vector3(0, -1, 0)
  private readonly upAxis = new THREE.Vector3(0, 1, 0)
  private isDisposed = false

  constructor(engine: Engine, scene: THREE.Scene) {
    this.engine = engine
    this.scene = scene
    this.unsubscribeUpdate = engine.onUpdate(() => this.sync())
  }

  /** Rebuild the visuals for a loaded set of searchlight states. */
  load(states: readonly SearchlightState[]): void {
    if (this.isDisposed) return

    this.clear()
    for (const state of states) {
      const color = state.spec.color ?? 0xfff1cf
      const intensity = state.spec.intensity ?? 3

      const light = new THREE.SpotLight(
        color,
        intensity,
        state.spec.range,
        state.spec.halfAngle,
        EDGE_PENUMBRA,
        0,
      )
      light.position.copy(state.position)
      light.castShadow = true
      light.shadow.mapSize.set(SHADOW_MAP_SIZE, SHADOW_MAP_SIZE)
      light.shadow.camera.near = 0.5
      light.shadow.camera.far = state.spec.range
      // No depth bias. three renders back faces into the shadow map, so the
      // closed blocks and the character never self-shadow, and a negative bias
      // only buys light leaks at contacts: its world size grows with the square
      // of the distance from the lamp, and -0.0005 (~8 cm at 9 m) lit a hole
      // under the character's feet (browser-verified).
      light.shadow.bias = 0
      light.shadow.normalBias = 0
      const target = new THREE.Object3D()
      light.target = target

      const coneMaterial = new THREE.MeshBasicMaterial({
        color,
        transparent: true,
        opacity: CONE_OPACITY,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
      })
      // Apex at the lamp origin, shell opening toward -Y; sync() aims -Y along
      // the interpolated beam, so the shell always wraps the simulated cone.
      const coneRadius = Math.tan(state.spec.halfAngle) * state.spec.range
      const cone = new THREE.Mesh(
        new THREE.ConeGeometry(coneRadius, state.spec.range, 24, 1, true),
        coneMaterial,
      )
      cone.geometry.translate(0, -state.spec.range / 2, 0)
      cone.position.copy(state.position)

      const bodyMaterial = new THREE.MeshStandardMaterial({
        color: 0x2a2d33,
        roughness: 0.6,
        metalness: 0.4,
      })
      // Lamp body never casts shadows: the head sits on the beam axis inside
      // the shadow camera's near-to-far span and subtends wider than the cone
      // half-angle, so a casting head would shade the light's entire frustum
      // and the spotlight would illuminate nothing (browser-verified bug).
      const base = new THREE.Mesh(new THREE.CylinderGeometry(0.35, 0.45, 0.6, 12), bodyMaterial)
      base.position.copy(state.position)
      const head = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.22, 0.5, 12), bodyMaterial)

      this.scene.add(light, target, cone, base, head)
      this.visuals.push({
        state,
        light,
        target,
        cone,
        base,
        head,
        coneMaterial,
        bodyMaterial,
      })
    }
  }

  /** Blend every lamp between its last two fixed-step facings and re-aim it. */
  sync(): void {
    if (this.isDisposed) return

    const alpha = this.engine.fixedAlpha
    for (const visual of this.visuals) {
      const { spec, position, previousYaw, yaw } = visual.state
      const cosPitch = Math.cos(spec.pitch)
      const blended = previousYaw + shortestArc(yaw - previousYaw) * alpha
      this.direction.set(
        -Math.sin(blended) * cosPitch,
        -Math.sin(spec.pitch),
        -Math.cos(blended) * cosPitch,
      )

      // Any point along the beam axis aims the spotlight; the head and the
      // cone shell rotate to wrap it exactly.
      visual.target.position.copy(position).addScaledVector(this.direction, 10)
      visual.cone.quaternion.setFromUnitVectors(this.downAxis, this.direction)
      visual.head.position.copy(position).addScaledVector(this.direction, HEAD_OFFSET)
      visual.head.quaternion.setFromUnitVectors(this.upAxis, this.direction)
    }
  }

  /** Remove every visual while keeping the renderer reusable for the next level. */
  clear(): void {
    if (this.isDisposed) return

    for (const visual of this.visuals) {
      visual.light.removeFromParent()
      visual.light.dispose() // releases the shadow map
      visual.target.removeFromParent()
      visual.cone.removeFromParent()
      visual.cone.geometry.dispose()
      visual.coneMaterial.dispose()
      visual.base.removeFromParent()
      visual.base.geometry.dispose()
      visual.head.removeFromParent()
      visual.head.geometry.dispose()
      visual.bodyMaterial.dispose()
    }
    this.visuals.length = 0
  }

  /** Remove all visuals and unsubscribe from the frame loop. */
  dispose(): void {
    if (this.isDisposed) return

    this.clear()
    this.unsubscribeUpdate()
    this.isDisposed = true
  }
}
