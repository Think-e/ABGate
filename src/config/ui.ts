/** Feedback timing windows for the HUD and the debug panel. */
export interface UiConfig {
  /** How long the red damage vignette stays at full strength before fading. */
  readonly hurtFlashMs: number
  /** Window over which frame times are averaged into the displayed FPS, in seconds. */
  readonly fpsSampleInterval: number
}

export const uiConfig: UiConfig = {
  hurtFlashMs: 180,
  fpsSampleInterval: 0.25,
}
