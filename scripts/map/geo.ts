/** 2D geometry on the ground plane. Points are [x, z] in metres. */
export type P = [number, number];

/**
 * Local tangent-plane projection around the map origin. Matches the sim's
 * axes: +Z north, +X west (so +X is to the left when facing north), +Y up.
 * The metres-per-degree scale is taken at `scaleLat` (the origin's latitude by default); zones
 * that share it differ only by a shift, which is what lets the game drive from one to the next.
 */
export class Projection {
  readonly mLat: number;
  readonly mLon: number;
  readonly lat0: number;
  readonly lon0: number;
  constructor(lat0: number, lon0: number, scaleLat = lat0) {
    this.lat0 = lat0;
    this.lon0 = lon0;
    const φ = (scaleLat * Math.PI) / 180;
    this.mLat = 111132.92 - 559.82 * Math.cos(2 * φ) + 1.175 * Math.cos(4 * φ);
    this.mLon = 111412.84 * Math.cos(φ) - 93.5 * Math.cos(3 * φ);
  }
  project(lat: number, lon: number): P {
    return [-(lon - this.lon0) * this.mLon, (lat - this.lat0) * this.mLat];
  }
}

export const add = (a: P, b: P): P => [a[0] + b[0], a[1] + b[1]];
export const sub = (a: P, b: P): P => [a[0] - b[0], a[1] - b[1]];
export const scale = (a: P, s: number): P => [a[0] * s, a[1] * s];
export const dot = (a: P, b: P) => a[0] * b[0] + a[1] * b[1];
export const cross = (a: P, b: P) => a[0] * b[1] - a[1] * b[0];
export const len = (a: P) => Math.hypot(a[0], a[1]);
export const dist = (a: P, b: P) => Math.hypot(a[0] - b[0], a[1] - b[1]);
export const norm = (a: P): P => {
  const l = len(a) || 1;
  return [a[0] / l, a[1] / l];
};
/** Rotate +90° in the (x, z) plane. */
export const perp = (a: P): P => [-a[1], a[0]];
export const lerp2 = (a: P, b: P, t: number): P => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];

export function signedArea(poly: P[]) {
  let a = 0;
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i], q = poly[(i + 1) % poly.length];
    a += p[0] * q[1] - q[0] * p[1];
  }
  return a / 2;
}

/** Ring with positive signed area; for such rings the outward edge normal is (dz, -dx). */
export function positive(poly: P[]): P[] {
  return signedArea(poly) < 0 ? poly.slice().reverse() : poly;
}

export const outward = (a: P, b: P): P => norm([b[1] - a[1], -(b[0] - a[0])]);

/** Drops the closing duplicate, near-duplicate points and almost-collinear points. */
export function cleanRing(pts: P[], minEdge = 0.25): P[] {
  let r = pts.slice();
  if (r.length > 1 && dist(r[0], r[r.length - 1]) < 1e-6) r.pop();
  const out: P[] = [];
  for (const p of r) if (!out.length || dist(out[out.length - 1], p) >= minEdge) out.push(p);
  if (out.length > 2 && dist(out[0], out[out.length - 1]) < minEdge) out.pop();
  r = out;
  let changed = true;
  while (changed && r.length > 3) {
    changed = false;
    for (let i = 0; i < r.length; i++) {
      const a = r[(i + r.length - 1) % r.length], b = r[i], c = r[(i + 1) % r.length];
      const area2 = Math.abs(cross(sub(b, a), sub(c, a)));
      if (area2 < 0.02 * Math.max(dist(a, c), 1)) {
        r.splice(i, 1);
        changed = true;
        break;
      }
    }
  }
  return r;
}

export function pointInPoly(p: P, poly: P[]) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i], b = poly[j];
    if (a[1] > p[1] !== b[1] > p[1] && p[0] < ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1]) + a[0]) inside = !inside;
  }
  return inside;
}

export function centroid(poly: P[]): P {
  let x = 0, z = 0, a = 0;
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i], q = poly[(i + 1) % poly.length];
    const c = p[0] * q[1] - q[0] * p[1];
    x += (p[0] + q[0]) * c;
    z += (p[1] + q[1]) * c;
    a += c;
  }
  if (Math.abs(a) < 1e-9) return poly[0];
  return [x / (3 * a), z / (3 * a)];
}

/** Minimum-area oriented box: centre, unit major axis, half extents along (u, perp(u)). */
export function obb(poly: P[]) {
  let best = { c: poly[0] as P, u: [1, 0] as P, hu: 0, hv: 0, area: Infinity };
  for (let i = 0; i < poly.length; i++) {
    const u = norm(sub(poly[(i + 1) % poly.length], poly[i]));
    const v = perp(u);
    let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
    for (const p of poly) {
      const a = dot(p, u), b = dot(p, v);
      u0 = Math.min(u0, a); u1 = Math.max(u1, a);
      v0 = Math.min(v0, b); v1 = Math.max(v1, b);
    }
    const area = (u1 - u0) * (v1 - v0);
    if (area < best.area) {
      const cu = (u0 + u1) / 2, cv = (v0 + v1) / 2;
      best = { c: add(scale(u, cu), scale(v, cv)), u, hu: (u1 - u0) / 2, hv: (v1 - v0) / 2, area };
    }
  }
  if (best.hu < best.hv) best = { ...best, u: perp(best.u), hu: best.hv, hv: best.hu };
  return best;
}

/** Cumulative distances along a polyline. */
export function cumulative(pts: P[]) {
  const c = [0];
  for (let i = 1; i < pts.length; i++) c.push(c[i - 1] + dist(pts[i - 1], pts[i]));
  return c;
}

/** Point and unit direction at distance d along a polyline. */
export function at(pts: P[], cum: number[], d: number): { p: P; dir: P; i: number } {
  const total = cum[cum.length - 1];
  d = Math.max(0, Math.min(total, d));
  let i = 1;
  while (i < cum.length - 1 && cum[i] < d) i++;
  const seg = cum[i] - cum[i - 1] || 1;
  const t = (d - cum[i - 1]) / seg;
  return { p: lerp2(pts[i - 1], pts[i], t), dir: norm(sub(pts[i], pts[i - 1])), i };
}

/** The part of a polyline between distances d0 and d1, with values interpolated alongside. */
export function slice(pts: P[], vals: number[], cum: number[], d0: number, d1: number): { pts: P[]; vals: number[] } {
  const out: P[] = [], ov: number[] = [];
  const val = (d: number) => {
    const { i } = at(pts, cum, d);
    const seg = cum[i] - cum[i - 1] || 1;
    return vals[i - 1] + ((vals[i] - vals[i - 1]) * (Math.min(Math.max(d, cum[i - 1]), cum[i]) - cum[i - 1])) / seg;
  };
  out.push(at(pts, cum, d0).p);
  ov.push(val(d0));
  for (let i = 1; i < pts.length - 1; i++) {
    if (cum[i] > d0 + 0.05 && cum[i] < d1 - 0.05) {
      out.push(pts[i]);
      ov.push(vals[i]);
    }
  }
  out.push(at(pts, cum, d1).p);
  ov.push(val(d1));
  return { pts: out, vals: ov };
}

/** Per-vertex miter offsets (unit-ish left normals scaled for corners) for a polyline. */
export function miters(pts: P[]): P[] {
  const n = pts.length;
  const out: P[] = [];
  for (let i = 0; i < n; i++) {
    const dPrev = i > 0 ? norm(sub(pts[i], pts[i - 1])) : null;
    const dNext = i < n - 1 ? norm(sub(pts[i + 1], pts[i])) : null;
    const d = dPrev && dNext ? norm(add(dPrev, dNext)) : (dPrev ?? dNext)!;
    const m = perp(d);
    const ref = perp(dNext ?? dPrev!);
    const k = Math.min(2, 1 / Math.max(0.5, dot(m, ref)));
    out.push(scale(m, k));
  }
  return out;
}

/** Intersection of lines p + d·t and q + e·s; returns [t, s] or null when parallel. */
export function intersectLines(p: P, d: P, q: P, e: P): [number, number] | null {
  const den = cross(d, e);
  if (Math.abs(den) < 1e-6) return null;
  const w = sub(q, p);
  return [cross(w, e) / den, cross(w, d) / den];
}

export function mulberry32(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Uniform spatial hash of segments, for "what's near this point" queries. */
export class SegmentGrid<T> {
  private cells = new Map<number, { a: P; b: P; item: T }[]>();
  private cell: number;
  constructor(cell = 32) {
    this.cell = cell;
  }
  private key(i: number, j: number) {
    return (i + 4096) * 8192 + (j + 4096);
  }
  add(a: P, b: P, item: T) {
    const c = this.cell;
    const i0 = Math.floor(Math.min(a[0], b[0]) / c), i1 = Math.floor(Math.max(a[0], b[0]) / c);
    const j0 = Math.floor(Math.min(a[1], b[1]) / c), j1 = Math.floor(Math.max(a[1], b[1]) / c);
    for (let i = i0; i <= i1; i++)
      for (let j = j0; j <= j1; j++) {
        const k = this.key(i, j);
        let list = this.cells.get(k);
        if (!list) this.cells.set(k, (list = []));
        list.push({ a, b, item });
      }
  }
  /**
   * Calls `cb` with the distance to each segment within r (a segment may come more than once), and
   * the segment with where along it (0..1) the nearest point is.
   */
  forEachNear(p: P, r: number, cb: (d: number, item: T, a: P, b: P, t: number) => void) {
    const c = this.cell;
    for (let i = Math.floor((p[0] - r) / c); i <= Math.floor((p[0] + r) / c); i++)
      for (let j = Math.floor((p[1] - r) / c); j <= Math.floor((p[1] + r) / c); j++)
        for (const s of this.cells.get(this.key(i, j)) ?? []) {
          const ab = sub(s.b, s.a);
          const t = Math.max(0, Math.min(1, dot(sub(p, s.a), ab) / (dot(ab, ab) || 1)));
          const d = dist(p, lerp2(s.a, s.b, t));
          if (d <= r) cb(d, s.item, s.a, s.b, t);
        }
  }
  /** Nearest segment within r: distance, item and closest point. */
  nearest(p: P, r: number) {
    const c = this.cell;
    let best: { d: number; item: T; q: P; a: P; b: P } | null = null;
    for (let i = Math.floor((p[0] - r) / c); i <= Math.floor((p[0] + r) / c); i++)
      for (let j = Math.floor((p[1] - r) / c); j <= Math.floor((p[1] + r) / c); j++) {
        for (const s of this.cells.get(this.key(i, j)) ?? []) {
          const ab = sub(s.b, s.a);
          const t = Math.max(0, Math.min(1, dot(sub(p, s.a), ab) / (dot(ab, ab) || 1)));
          const q = lerp2(s.a, s.b, t);
          const d = dist(p, q);
          if (d <= r && (!best || d < best.d)) best = { d, item: s.item, q, a: s.a, b: s.b };
        }
      }
    return best;
  }
}
