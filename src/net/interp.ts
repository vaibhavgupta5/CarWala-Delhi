/**
 * Smoothing for other players' cars: plain maths, no three.js, so `scripts/net-smooth.ts` can
 * replay a jittery network through exactly this code.
 *
 * Each client sends its state 20 times a second, stamped with its own clock; the server relays
 * everyone's latest state 30 times a second. The two ticks drift against each other, so some
 * relays repeat a state and the gaps between new ones vary. Spacing the states by when they were
 * sent (not when they arrived) and drawing a curve through them keeps the car's speed steady.
 */

export const SEND_HZ = 20;
/** How far past the newest state a car keeps going if the next one is late. */
export const EXTRAPOLATE_MS = 250;
/** How far in the past remote cars are drawn, plus their measured jitter. */
export const INTERP_DELAY = 60;

export interface Snap {
  /** When it happened, on our clock (from the sender's send time where the server relays it). */
  t: number;
  p: [number, number, number];
  q: [number, number, number, number];
  v: number;
  /** The sender's own clock when sent (0 from an older server). */
  st: number;
}

export interface Track {
  snaps: Snap[];
  /** Our clock minus theirs, for the fastest delivery so far. */
  off?: number;
  /** How late states have been arriving lately, in ms. */
  jitter: number;
}

/** How far behind now this track is drawn. */
export const drawDelay = (r: Track) => INTERP_DELAY + Math.min(200, r.jitter);

/**
 * Files a relayed state `s` (`[id, x, y, z, qx, qy, qz, qw, speed, sentAt]`) that arrived at
 * `now`. Repeats are dropped. Returns whether it was new.
 */
export function addSnap(r: Track, now: number, s: number[]): boolean {
  const st = s[9] ?? 0;
  const last = r.snaps[r.snaps.length - 1];
  const p: [number, number, number] = [s[1], s[2], s[3]];
  const q: [number, number, number, number] = [s[4], s[5], s[6], s[7]];
  if (last && (st ? st <= last.st : last.p[0] === p[0] && last.p[1] === p[1] && last.p[2] === p[2] && last.q[3] === q[3])) return false;
  let t = now;
  if (st) {
    const off = now - st;
    // Fastest delivery so far, let drift up by 0.05 ms per ms to follow clock drift.
    r.off = r.off === undefined ? off : Math.min(off, r.off + (last ? (now - last.t) * 0.0005 : 0));
    r.jitter += (Math.min(400, off - r.off) - r.jitter) * 0.1;
    t = st + r.off;
  } else if (last) {
    // Older server: no send times, so smooth the arrival times towards the send rate.
    t = Math.max(last.t + 1000 / SEND_HZ / 2, Math.min(now, last.t + (1000 / SEND_HZ) * 2));
  }
  r.snaps.push({ t, p, q, v: s[8], st });
  if (r.snaps.length > 30) r.snaps.shift();
  return true;
}

/**
 * Where a remote car was at time t, written into `out`: a Hermite curve through the snapshots
 * (velocities from the neighbours, so corners are round rather than polygonal), then along the
 * last velocity for a moment if the next state is late. Returns the two snapshots it is between
 * and how far along, for the caller to blend rotation and speed.
 */
export function pathAt(sn: Snap[], t: number, out: number[]): { a: number; b: number; f: number } {
  const n = sn.length;
  const vel = (i: number, k: number) => {
    const a = sn[Math.max(0, i - 1)], b = sn[Math.min(n - 1, i + 1)];
    const dt = b.t - a.t;
    return dt > 0 ? (b.p[k] - a.p[k]) / dt : 0;
  };
  if (n === 1 || t <= sn[0].t) {
    out[0] = sn[0].p[0]; out[1] = sn[0].p[1]; out[2] = sn[0].p[2];
    return { a: 0, b: 0, f: 0 };
  }
  if (t >= sn[n - 1].t) {
    const b = sn[n - 1];
    const ex = Math.min(t - b.t, EXTRAPOLATE_MS);
    for (let k = 0; k < 3; k++) out[k] = b.p[k] + vel(n - 1, k) * ex;
    return { a: n - 1, b: n - 1, f: 0 };
  }
  let i = n - 1;
  while (i > 0 && sn[i - 1].t > t) i--;
  const a = sn[i - 1], b = sn[i];
  const span = b.t - a.t;
  const f = span > 0 ? (t - a.t) / span : 1;
  // A teleport (reset, event start, fast travel) is a jump: don't curve through it.
  if (Math.hypot(b.p[0] - a.p[0], b.p[2] - a.p[2]) > 60) {
    out[0] = b.p[0]; out[1] = b.p[1]; out[2] = b.p[2];
  } else {
    const f2 = f * f, f3 = f2 * f;
    const h00 = 2 * f3 - 3 * f2 + 1, h10 = f3 - 2 * f2 + f, h01 = -2 * f3 + 3 * f2, h11 = f3 - f2;
    for (let k = 0; k < 3; k++) out[k] = h00 * a.p[k] + h10 * span * vel(i - 1, k) + h01 * b.p[k] + h11 * span * vel(i, k);
  }
  return { a: i - 1, b: i, f };
}

/** How quickly the drawn car eases onto the curve, per frame of `dt` seconds. */
export const followRate = (dt: number) => 1 - Math.exp(-dt * 40);
