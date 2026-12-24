/**
 * Path maths for traffic: plain numbers, no three.js, so `scripts/traffic-smooth.ts` can drive
 * vehicles through exactly this code and measure how smooth they are.
 *
 * A vehicle's route is three road centre lines ("legs") in travel order: the one it came from,
 * the one it is on, the one it takes next. Distance along the route is `u`: 0 at the start of the
 * current leg, negative back along the previous one, past the current leg's length on the next.
 *
 * Centre lines are polylines with sharp corners (inside a road and at every junction). The drawn
 * line is their moving average over a window of ±r metres: a box-filtered polyline is a chain of
 * straights and parabolas (a 90° junction becomes a quadratic Bézier from r before the corner to
 * r after it), smooth in position and heading, with no corner sharper than the window allows.
 */

export interface Line {
  xs: ArrayLike<number>;
  zs: ArrayLike<number>;
  ys: ArrayLike<number>;
  cum: ArrayLike<number>;
  len: number;
}

export interface Legs {
  l0: Line | null;
  d0: number;
  l1: Line;
  d1: number;
  l2: Line | null;
  d2: number;
}

export interface Pose {
  x: number;
  y: number;
  z: number;
  /** Unit heading. */
  tx: number;
  tz: number;
  /** How much shorter the drawn line is than the centre line here (1 on straights, ~0.7 mid 90° turn). */
  k: number;
}

export const newPose = (): Pose => ({ x: 0, y: 0, z: 0, tx: 0, tz: 1, k: 1 });

const P0 = newPose(), P1 = newPose();

/** Point at distance `t` along a line in its travel direction `d`, with the travel heading. */
function onLine(l: Line, d: number, t: number, out: Pose) {
  const n = l.cum.length;
  let s = d > 0 ? t : l.len - t;
  s = s < 0 ? 0 : s > l.len ? l.len : s;
  let i = 0;
  while (i < n - 2 && l.cum[i + 1] < s) i++;
  const seg = l.cum[i + 1] - l.cum[i] || 1;
  const f = (s - l.cum[i]) / seg;
  const dx = l.xs[i + 1] - l.xs[i], dz = l.zs[i + 1] - l.zs[i];
  const len = Math.hypot(dx, dz) || 1;
  out.x = l.xs[i] + dx * f;
  out.z = l.zs[i] + dz * f;
  out.y = l.ys[i] + (l.ys[i + 1] - l.ys[i]) * f;
  out.tx = (dx / len) * d;
  out.tz = (dz / len) * d;
  return out;
}

/** Where the route starts and ends (u), counting only the legs it has. */
const routeStart = (g: Legs) => (g.l0 ? -g.l0.len : 0);
const routeEnd = (g: Legs) => g.l1.len + (g.l2 ? g.l2.len : 0);

/** Centre-line point at route distance u; straight on past either end of the route. */
export function pointAt(g: Legs, u: number, out: Pose) {
  const a = routeStart(g), b = routeEnd(g);
  if (u < a) {
    const l = g.l0 ?? g.l1, d = g.l0 ? g.d0 : g.d1;
    onLine(l, d, 0, out);
    const over = u - a;
    out.x += out.tx * over;
    out.z += out.tz * over;
    return out;
  }
  if (u > b) {
    const l = g.l2 ?? g.l1, d = g.l2 ? g.d2 : g.d1;
    onLine(l, d, l.len, out);
    const over = u - b;
    out.x += out.tx * over;
    out.z += out.tz * over;
    return out;
  }
  if (u < 0) return onLine(g.l0!, g.d0, g.l0!.len + u, out);
  if (u <= g.l1.len || !g.l2) return onLine(g.l1, g.d1, u, out);
  return onLine(g.l2, g.d2, u - g.l1.len, out);
}

const acc = { x: 0, y: 0, z: 0, w: 0 };

/** Adds the integral of one leg (placed at route distance o) over [a, b]. */
function integrateLeg(l: Line, d: number, o: number, a: number, b: number) {
  if (b <= o || a >= o + l.len) return;
  const n = l.cum.length;
  for (let k = 0; k < n - 1; k++) {
    const i = d > 0 ? k : n - 1 - k, j = d > 0 ? k + 1 : n - 2 - k;
    const vi = o + (d > 0 ? l.cum[i] : l.len - l.cum[i]);
    const vj = o + (d > 0 ? l.cum[j] : l.len - l.cum[j]);
    if (vj <= a) continue;
    if (vi >= b) break;
    const seg = vj - vi;
    if (seg <= 1e-6) continue;
    const t0 = a > vi ? (a - vi) / seg : 0, t1 = b < vj ? (b - vi) / seg : 1;
    const w = (t1 - t0) * seg, tm = (t0 + t1) / 2;
    acc.x += w * (l.xs[i] + (l.xs[j] - l.xs[i]) * tm);
    acc.z += w * (l.zs[i] + (l.zs[j] - l.zs[i]) * tm);
    acc.y += w * (l.ys[i] + (l.ys[j] - l.ys[i]) * tm);
    acc.w += w;
  }
}

/** Integral of the straight run-out before or after the route over [a, b] (already clipped). */
function integrateRay(g: Legs, end: boolean, a: number, b: number) {
  if (b <= a) return;
  pointAt(g, end ? routeEnd(g) : routeStart(g), P0);
  const u0 = end ? routeEnd(g) : routeStart(g);
  const w = b - a, m = (a + b) / 2 - u0;
  acc.x += w * (P0.x + P0.tx * m);
  acc.z += w * (P0.z + P0.tz * m);
  acc.y += w * P0.y;
  acc.w += w;
}

/**
 * The drawn line at route distance u: the centre line averaged over [u − r, u + r], its heading
 * (the chord across the window, which turns smoothly) and its stretch factor.
 */
export function smoothAt(g: Legs, u: number, r: number, out: Pose) {
  if (r < 0.05) {
    pointAt(g, u, out);
    out.k = 1;
    return out;
  }
  const a = u - r, b = u + r;
  acc.x = acc.y = acc.z = acc.w = 0;
  const s0 = routeStart(g), s1 = routeEnd(g);
  if (a < s0) integrateRay(g, false, a, Math.min(b, s0));
  if (g.l0) integrateLeg(g.l0, g.d0, -g.l0.len, a, b);
  integrateLeg(g.l1, g.d1, 0, a, b);
  if (g.l2) integrateLeg(g.l2, g.d2, g.l1.len, a, b);
  if (b > s1) integrateRay(g, true, Math.max(a, s1), b);
  const w = acc.w || 1;
  out.x = acc.x / w;
  out.y = acc.y / w;
  out.z = acc.z / w;
  pointAt(g, b, P0);
  pointAt(g, a, P1);
  const cx = P0.x - P1.x, cz = P0.z - P1.z;
  const cl = Math.hypot(cx, cz);
  if (cl > 1e-3 * r) {
    out.tx = cx / cl;
    out.tz = cz / cl;
    out.k = cl / (2 * r);
  } else {
    pointAt(g, u, P0);
    out.tx = P0.tx;
    out.tz = P0.tz;
    out.k = 1;
  }
  return out;
}

const PA = newPose(), PB = newPose();

/**
 * The drawn line at route distance u, with the window varying along the leg (windowAt): point,
 * heading taken from the drawn line itself (so the vehicle points exactly where it moves) and
 * stretch k. Returns the curvature (rad/m, + = turning left).
 */
export function drawnAt(g: Legs, u: number, r0: number, r1: number, out: Pose) {
  const h = 0.25, len = g.l1.len;
  smoothAt(g, u - h, windowAt(u - h, len, r0, r1), PA);
  smoothAt(g, u + h, windowAt(u + h, len, r0, r1), PB);
  out.x = (PA.x + PB.x) / 2;
  out.y = (PA.y + PB.y) / 2;
  out.z = (PA.z + PB.z) / 2;
  const dx = PB.x - PA.x, dz = PB.z - PA.z, l = Math.hypot(dx, dz);
  if (l > 1e-4) {
    out.tx = dx / l;
    out.tz = dz / l;
  } else {
    out.tx = (PA.tx + PB.tx) / 2;
    out.tz = (PA.tz + PB.tz) / 2;
  }
  out.k = l / (2 * h);
  return wrap(Math.atan2(PB.tx, PB.tz) - Math.atan2(PA.tx, PA.tz)) / (2 * h);
}

/**
 * How far along the route (u) to move for a distance ds in a lane `lat` left of the drawn line,
 * with stretch k and curvature c: the lane runs (k − lat·c) times as fast as u, so the inside of a
 * bend isn't slower and the outside faster than the vehicle's speed.
 */
export const advance = (ds: number, k: number, lat: number, c: number) => ds / Math.max(0.35, k - lat * c);

/**
 * The smoothing window at u: r0 (the junction behind) over the first 30% of the leg, r1 (the one
 * ahead) over the last 30%, eased between. Constant through each junction's curve, so the curve
 * doesn't move as the car drives it; the change happens mid-road, where a straight road has no
 * corner for it to act on.
 */
export function windowAt(u: number, len: number, r0: number, r1: number) {
  const t = Math.max(0, Math.min(1, (u / (len || 1) - 0.3) / 0.4));
  return r0 + (r1 - r0) * t * t * (3 - 2 * t);
}

/** Smoothing window for a junction: wider roads turn on wider curves, never more than 45% of either road. */
export function junctionWindow(hwIn: number, hwOut: number, lenIn: number, lenOut: number) {
  const r = Math.max(3, Math.min(9, Math.min(hwIn, hwOut) + 2.5));
  return Math.max(0, Math.min(r, 0.45 * lenIn, 0.45 * lenOut));
}

/**
 * Speed for a turn of deflection angle δ (from the cosine between the headings in and out) on a
 * window r: the tightest radius of the parabola is r·cos²(δ/2)/sin(δ/2); lateral grip aLat.
 */
export function turnSpeed(cosIn: number, r: number, aLat: number, vmax: number) {
  const c = Math.max(-1, Math.min(1, cosIn));
  const half = Math.acos(c) / 2;
  const sh = Math.sin(half);
  if (sh < 0.05) return vmax;
  const radius = Math.max(0.5, (r * Math.cos(half) ** 2) / sh);
  return Math.max(2.5, Math.min(vmax, Math.sqrt(aLat * radius)));
}

export interface Idm {
  /** Comfortable acceleration and braking, hardest braking (m/s²). */
  a: number;
  b: number;
  bMax: number;
  /** Time headway (s) and standstill gap (m). */
  T: number;
  s0: number;
}

/**
 * Intelligent Driver Model: acceleration for speed v wanting v0, with a gap (bumper to bumper)
 * to a leader doing vl. Smooth approach to stops and queues, no snapping.
 */
export function idm(v: number, v0: number, gap: number, vl: number, p: Idm) {
  const free = v0 > 0.05 ? 1 - (v / v0) ** 4 : -1;
  const ss = p.s0 + Math.max(0, v * p.T + (v * (v - vl)) / (2 * Math.sqrt(p.a * p.b)));
  const inter = gap > 0.05 ? (ss / gap) ** 2 : 400;
  const a = p.a * (free - inter);
  return a < -p.bMax ? -p.bMax : a > p.a ? p.a : a;
}

/**
 * One step of speed: IDM toward `want` behind a leader, and held under `cap` (a turn or U-turn
 * ahead, from approach()) by easing down to it rather than by IDM's soft free-road term.
 */
export function speedStep(v: number, want: number, cap: number, gap: number, vl: number, p: Idm, dt: number) {
  let a = idm(v, want, gap, vl, p);
  if (v > cap) a = Math.min(a, Math.max(-p.bMax, (cap - v) * 4));
  const nv = v + a * dt;
  return nv > 0 ? nv : 0;
}

/** Highest speed from which a car can still slow to v1 within distance d braking at b. */
export const approach = (v1: number, d: number, b: number) => Math.sqrt(v1 * v1 + 2 * b * Math.max(0, d));

/**
 * A U-turn as a half circle to the right (keep-left traffic): from a point `lat` left of the
 * centre line heading (fx, fz) at (qx, qz), radius R, angle θ ∈ [0, π].
 */
export function uturnAt(qx: number, qz: number, fx: number, fz: number, lat: number, R: number, th: number, out: Pose) {
  // Left of travel is (fz, −fx); the centre sits R to the right of the start point.
  const lx = fz, lz = -fx;
  const cx = qx + lx * (lat - R), cz = qz + lz * (lat - R);
  const c = Math.cos(th), s = Math.sin(th);
  out.x = cx + R * (lx * c + fx * s);
  out.z = cz + R * (lz * c + fz * s);
  out.tx = -lx * s + fx * c;
  out.tz = -lz * s + fz * c;
  out.k = 1;
  return out;
}

/** Wraps an angle to (−π, π]. */
export const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
