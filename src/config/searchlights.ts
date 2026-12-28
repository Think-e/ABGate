import type { CharacterShape } from './player'
import { playerConfig } from './player'

/** Searchlight simulation numbers plus the beam renderer's visual parameters. */
interface SearchlightsConfig {
  /** Health drained per second while the character stands in a beam. */
  readonly damagePerSecond: number
  /** Character collision cylinder the three body samples sit on. */
  readonly shape: CharacterShape
  /** Raycasts stop this short of the sample point, so a block face flush with
   * the point (a plank resting on the head) counts as blocking instead of
   * borderline. */
  readonly occlusionSkin: number
  /** Shadow map resolution per searchlight. The beam paints grazing-angle
   * acne stripes on the character at 1024 (the cone's footprint reaches
   * ~100 m across, so a texel is 5-10 cm); 2048 halves that, 4096 halves it
   * again and also halves the world size of every shadow distance — blur,
   * leak bands, and the contact shrink the normalBias buys. ~64 MB of depth
   * texture per lamp. */
  readonly shadowMapSize: number
  /** Radius of the PCF filter disk, in shadow-map texels. Wider = softer
   * beam-shadow edges, but the acne headroom the disk needs grows with it:
   * on a grazing lit face stored by front-face depth, uphill neighbor texels
   * sit `tan(incidence) × radius` depth-texels nearer the light, and each
   * texel of radius wants about a texel of `shadowNormalBiasTexels` to stay
   * clean. The contact light-leak band is not part of this coupling:
   * front-face storage (`BlockRenderer.material`) kills it regardless of
   * radius. */
  readonly shadowRadius: number
  /** The spotlight's `normalBias`, as a multiple of the cone's texel size at
   * mid-range (`range·tan(halfAngle) / mapSize`). The texel's world size
   * grows with the distance from the lamp, so mid-range is the value the
   * play area mostly sees. Keep it tracking `shadowRadius` — the disk's
   * uphill taps eat normalBias as headroom. */
  readonly shadowNormalBiasTexels: number
  /** Near plane of the lamp's shadow camera, in meters; `far` tracks the
   * beam range. */
  readonly shadowNear: number
  /** Softness of the spotlight edge; the simulation damages on the hard cone,
   * so the penumbra stays a thin visual band rather than a gameplay margin. */
  readonly edgePenumbra: number
  /** SpotLight brightness a lamp starts with when its level doesn't say. */
  readonly beamIntensity: number
  /** SpotLight colour a lamp starts with when its level doesn't say: a warm
   * white. */
  readonly beamColor: number
  /** How far along the beam axis the aim target sits, in meters; any point
   * on the axis gives the same facing. */
  readonly targetDistance: number
  /**
   * The lamp itself: the glowing faceted star that sits at the light's origin
   * and turns with its beam (`world/LampStar.ts`).
   */
  readonly star: {
    /** Distance from the star's centre to each of its four tips, in meters. */
    readonly tipRadius: number
    /** Radius where the outline dips between two tips, as a share of the tip radius. */
    readonly waistRatio: number
    /** Distance between the two apexes (front and back), in meters. */
    readonly thickness: number
    /**
     * The crease between the steep crown around an apex and the flat apron out
     * to the outline: how far out it sits, as a share of the way from the
     * centre to the outline, and how high, as a share of the half thickness.
     */
    readonly shoulder: {
      readonly share: number
      readonly height: number
    }
    /** The thin outline: an orange. */
    readonly edgeColor: number
    /** The thick body on the beam face, between outline and apex: a pale yellow. */
    readonly bodyColor: number
    /** The warm-white cap around the front apex. */
    readonly coreColor: number
    /**
     * How far from the front apex, in meters, the white cap has faded out;
     * smaller keeps it tighter.
     */
    readonly coreRadius: number
    /** Brightness of the face the beam leaves from, as a multiplier. */
    readonly frontBrightness: number
    /** Brightness of the face behind the lamp, as a multiplier. */
    readonly backBrightness: number
    /**
     * Brightness a facet keeps when it is turned edge-on to the viewer: what
     * makes the facets read. 1 switches the facet shading off.
     */
    readonly facetShade: number
  }
}

export const searchlightsConfig: SearchlightsConfig = {
  damagePerSecond: 40,
  shape: playerConfig.characterShape,
  occlusionSkin: 0.05,
  shadowMapSize: 4096,
  shadowRadius: 3,
  shadowNormalBiasTexels: 2,
  shadowNear: 0.5,
  edgePenumbra: 0.15,
  beamIntensity: 4.5,
  beamColor: 0xfff1cf,
  targetDistance: 10,
  star: {
    tipRadius: 1.1,
    waistRatio: 0.5,
    thickness: 1.4,
    shoulder: { share: 0.5, height: 0.3 },
    edgeColor: 0xf1915c,
    bodyColor: 0xf4e9b0,
    coreColor: 0xf3f2e0,
    coreRadius: 0.55,
    frontBrightness: 1,
    backBrightness: 0.55,
    facetShade: 0.55,
  },
}

/** The slice of the category a level may tune. */
export type SearchlightTuning = Pick<SearchlightsConfig, 'damagePerSecond'>
