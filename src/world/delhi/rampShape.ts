/**
 * Stunt-ramp shape, shared by the ramp builder (Ramps.ts) and the headless
 * handling test (scripts/handling.ts). No three.js here, so Node can load it.
 *
 * A ramp is two slopes and a short flat top, so it jumps either way. Each slope
 * eases in from the road (zero slope at the lip, so wheels roll on instead of
 * hitting a step) and then climbs at a constant angle to the top. Spreading the
 * bend over the first part of the slope, not the whole of it, keeps the take-off
 * angle low for the height (about 14° instead of 20°): cars fly a long way but
 * land inside the ramp's cleared landing zone, nose level, instead of flying
 * 45 m and landing on their bumpers.
 */

/** Flat top between the two slopes (m). */
export const TOP_LEN = 0.8;
/** Fraction of each slope spent easing in from the road. */
const EASE = 0.45;

/** Deck height fraction at t (0 = lip on the road, 1 = top of the slope). */
export function deck(t: number) {
  t = Math.max(0, Math.min(1, t));
  // Slope rises linearly over [0, EASE], then stays constant; integral normalised to 1.
  const k = 1 / (1 - EASE / 2);
  return t < EASE ? (k * t * t) / (2 * EASE) : k * (t - EASE / 2);
}

/** Height at z (−L/2..L/2) of a two-sided ramp of total length L and height H. */
export function prof(z: number, L: number, H: number) {
  const slope = (L - TOP_LEN) / 2, a = Math.abs(z);
  return a <= TOP_LEN / 2 ? H : deck(Math.max(0, (L / 2 - a) / slope)) * H;
}

export interface RampPose {
  x: number;
  y: number;
  z: number;
  yaw: number;
  /** Road gradient along the ramp's +z (rise per metre): the ramp follows the road, no step at either lip. */
  grade: number;
  len: number;
  width: number;
  height: number;
}

/**
 * Collision mesh in world space: deck, both sides and the bottom (both ends meet
 * the road). Wound outward, so it can use one-sided internal-edge fixing.
 */
export function rampCollider(r: RampPose) {
  const N = 28, L = r.len, W = r.width, H = r.height;
  const c = Math.cos(r.yaw), s = Math.sin(r.yaw);
  const pos: number[] = [];
  const put = (x: number, y: number, z: number) => pos.push(r.x + x * c + z * s, r.y + y + r.grade * z, r.z - x * s + z * c);
  for (let i = 0; i <= N; i++) {
    const t = i / N, z = -L / 2 + t * L, y = Math.max(0.005, prof(z, L, H));
    put(-W / 2, y, z);
    put(W / 2, y, z);
    put(-W / 2, -0.2, z);
    put(W / 2, -0.2, z);
  }
  const idx: number[] = [];
  for (let i = 0; i < N; i++) {
    const a = i * 4, b = (i + 1) * 4;
    idx.push(a, b, a + 1, a + 1, b, b + 1); // deck
    idx.push(a, a + 2, b, b, a + 2, b + 2); // left
    idx.push(a + 1, b + 1, a + 3, a + 3, b + 1, b + 3); // right
    idx.push(a + 2, a + 3, b + 2, b + 2, a + 3, b + 3); // bottom
  }
  return { pos: new Float32Array(pos), idx: new Uint32Array(idx) };
}
