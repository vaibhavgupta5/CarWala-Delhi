/**
 * Frame pacing shared between the loop and the renderer.
 *
 * On a 60 Hz display a frame that needs 18 ms is shown for 33 ms, the next one maybe for
 * 17 ms: the picture stutters between 30 and 60 fps. When frames keep missing the refresh
 * (and dynamic resolution has nothing left to give), the loop runs on every `divisor`-th
 * refresh instead, so every frame is on screen for the same time; it tries the faster
 * cadence again when frames clearly fit.
 */
export const pacing = {
  /** Present every n-th display refresh (1 = full rate). */
  divisor: 1,
  /** Learned display refresh interval (ms). */
  vsyncMs: 1000 / 60,
  /** Set by the renderer when dynamic resolution is at its floor. */
  resAtFloor: false,
};
