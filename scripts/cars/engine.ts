/**
 * Car body builder (build time, see build-cars.ts).
 *
 * A body is one or more solids. Each solid is the rounded intersection of a few measured
 * surfaces: a top (bonnet, roof, deck) y(x, s), sides x(y, s), a front and rear face s(x, y)
 * and an underside. Those are exactly what a side, plan, front and rear view of the real car give
 * you, so a car is described by curves read off drawings and photos. The solid is meshed by
 * shooting a grid of rays at it, finer where it curves, and its features (windows, lamps, grilles,
 * panel gaps, wheel arches, cladding) are then cut into the mesh along outlines traced in those same
 * views, pushed in or out, and given their own material.
 *
 * Spec coordinates, in metres: s = distance back from the front bumper, y = height above the
 * ground, x = distance from the centre line (only x >= 0 is modelled; the other half is mirrored).
 */
export type V3 = [number, number, number];
/** [a, b]: corner; [a, b, r]: corner rounded to radius r; [a, b, 's']: the curve runs smoothly through. */
export type Pt = [number, number] | [number, number, number | 's'];
export type Fn = (t: number) => number;
/** A curve through [t, v] points, or a constant. A third element 0 makes a corner there. */
export type Curve = number | [number, number, 0?][] | Fn;

const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);

/** Smooth monotone interpolation (no overshoot) through points, split at the ones marked as corners. */
export function curve(c: Curve): Fn {
  if (typeof c === 'number') return () => c;
  if (typeof c === 'function') return c;
  const p = [...c].sort((a, b) => a[0] - b[0]), n = p.length;
  if (n === 1) return () => p[0][1];
  const h: number[] = [], d: number[] = [];
  for (let i = 0; i < n - 1; i++) {
    h.push(Math.max(1e-9, p[i + 1][0] - p[i][0]));
    d.push((p[i + 1][1] - p[i][1]) / h[i]);
  }
  // Tangents either side of each point (they differ at corners).
  const L = new Array<number>(n), R = new Array<number>(n);
  for (let i = 0; i < n; i++) {
    if (i === 0) L[i] = R[i] = d[0];
    else if (i === n - 1) L[i] = R[i] = d[n - 2];
    else if (p[i][2] === 0) [L[i], R[i]] = [d[i - 1], d[i]];
    else if (d[i - 1] * d[i] <= 0) L[i] = R[i] = 0;
    else {
      const w1 = 2 * h[i] + h[i - 1], w2 = h[i] + 2 * h[i - 1];
      L[i] = R[i] = (w1 + w2) / (w1 / d[i - 1] + w2 / d[i]);
    }
  }
  return (t) => {
    if (t <= p[0][0]) return p[0][1];
    if (t >= p[n - 1][0]) return p[n - 1][1];
    let i = 0;
    while (t > p[i + 1][0]) i++;
    const u = (t - p[i][0]) / h[i], u2 = u * u, u3 = u2 * u;
    return (2 * u3 - 3 * u2 + 1) * p[i][1] + (u3 - 2 * u2 + u) * h[i] * R[i] + (3 * u2 - 2 * u3) * p[i + 1][1] + (u3 - u2) * h[i] * L[i + 1];
  };
}

/** Surface from a stack of curves, f(level, along): e.g. side(y, s), one curve in s per height (heights may vary with s). */
export function stack(levels: { at: Curve; v: Curve; corner?: boolean }[]): (level: number, along: number) => number {
  const at = levels.map((l) => curve(l.at)), v = levels.map((l) => curve(l.v)), n = levels.length;
  const cr = levels.map((l) => !!l.corner);
  const B = new Float64Array(n), X = new Float64Array(n);
  return (b, a) => {
    for (let i = 0; i < n; i++) {
      B[i] = at[i](a);
      X[i] = v[i](a);
    }
    if (n === 1 || b <= B[0]) return X[0];
    if (b >= B[n - 1]) return X[n - 1];
    let i = 0;
    while (i < n - 2 && b > B[i + 1]) i++;
    const h = Math.max(1e-9, B[i + 1] - B[i]), d = (X[i + 1] - X[i]) / h, u = (b - B[i]) / h;
    const tan = (k: number) => {
      if (k === 0 || k === n - 1 || cr[k]) return d;
      const h0 = Math.max(1e-9, B[k] - B[k - 1]), h1 = Math.max(1e-9, B[k + 1] - B[k]);
      const d0 = (X[k] - X[k - 1]) / h0, d1 = (X[k + 1] - X[k]) / h1;
      if (d0 * d1 <= 0) return 0;
      const w1 = 2 * h1 + h0, w2 = h1 + 2 * h0;
      return (w1 + w2) / (w1 / d0 + w2 / d1);
    };
    const u2 = u * u, u3 = u2 * u;
    return (2 * u3 - 3 * u2 + 1) * X[i] + (u3 - 2 * u2 + u) * h * tan(i) + (3 * u2 - 2 * u3) * X[i + 1] + (u3 - u2) * h * tan(i + 1);
  };
}

export interface Solid {
  name: string;
  /** Bounds [min, max] of the ray grid; a little larger than the solid. */
  s: [number, number];
  y: [number, number];
  x: number;
  /** Spine the rays aim at: height, and the s range it covers. */
  spineY: number;
  spine: [number, number];
  top?: (x: number, s: number) => number;
  bottom?: (x: number, s: number) => number;
  side?: (y: number, s: number) => number;
  front?: (x: number, y: number) => number;
  rear?: (x: number, y: number) => number;
  /** Edge radii (m), constant or along s. */
  rTop?: Curve;
  rFront?: Curve;
  rRear?: Curve;
  rBottom?: Curve;
  /** Grid spacing (m). */
  res?: number;
  /** Largest turn of the surface normal along one edge (degrees) before it is split. */
  bend?: number;
}

/** Rounded intersection: circular fillet of radius r where two surfaces meet. */
const meet = (a: number, b: number, r: number) => {
  if (r < 1e-5) return Math.max(a, b);
  const x = a + r, y = b + r;
  return x <= 0 || y <= 0 ? Math.max(a, b) : Math.min(-r, Math.max(a, b)) + Math.hypot(x, y);
};

/** Signed distance-like field of a solid: negative inside. */
export function field(o: Solid) {
  const rT = curve(o.rTop ?? 0.03), rF = curve(o.rFront ?? 0.04), rR = curve(o.rRear ?? 0.04), rB = curve(o.rBottom ?? 0.02);
  const e = 0.002;
  /** (v - f) scaled to a true distance by the slope of f. */
  const norm = (f: (a: number, b: number) => number, a: number, b: number, v: number, sign: number) => {
    const f0 = f(a, b), da = (f(a + e, b) - f0) / e, db = (f(a, b + e) - f0) / e;
    return (sign * (v - f0)) / Math.sqrt(1 + Math.min(400, da * da + db * db));
  };
  return (x: number, y: number, s: number) => {
    const ax = Math.abs(x);
    let d = -9;
    if (o.side) d = norm(o.side, y, s, ax, 1);
    if (o.top) d = meet(d, norm(o.top, ax, s, y, 1), rT(s));
    if (o.front) d = meet(d, norm(o.front, ax, y, s, -1), rF(y));
    if (o.rear) d = meet(d, norm(o.rear, ax, y, s, 1), rR(y));
    if (o.bottom) d = meet(d, norm(o.bottom, ax, s, y, -1), rB(s));
    return d;
  };
}

/** Triangle mesh in spec space (x, y, s) with a region per triangle. */
export class Mesh {
  p: number[] = [];
  n: number[] = [];
  /** Ray target of each vertex (for exact refinement of solids). */
  q: number[] = [];
  t: number[] = [];
  /** Region (material name) of each triangle. */
  r: string[] = [];
  /** Vertices the last cut gave the piece it cut out. */
  own?: Set<number>;
  P(i: number): V3 {
    return [this.p[i * 3], this.p[i * 3 + 1], this.p[i * 3 + 2]];
  }
  N(i: number): V3 {
    return [this.n[i * 3], this.n[i * 3 + 1], this.n[i * 3 + 2]];
  }
  get count() {
    return this.p.length / 3;
  }
  add(p: V3, n: V3, q: V3 = p) {
    this.p.push(...p);
    this.n.push(...n);
    this.q.push(...q);
    return this.p.length / 3 - 1;
  }
  tri(a: number, b: number, c: number, r: string) {
    this.t.push(a, b, c);
    this.r.push(r);
  }
  append(m: Mesh, region?: string) {
    const o = this.count;
    for (const k of ['p', 'n', 'q'] as const) for (const v of m[k]) this[k].push(v);
    for (const i of m.t) this.t.push(i + o);
    for (const r of m.r) this.r.push(region ?? r);
    return this;
  }
  /** Splits marked edges (key a*2^26+b, a < b) of every triangle that has them, keeping the mesh closed. */
  split(marks: Map<number, number>) {
    const t: number[] = [], r: string[] = [];
    const key = (a: number, b: number) => (a < b ? a * 67108864 + b : b * 67108864 + a);
    for (let i = 0; i < this.r.length; i++) {
      const v = [this.t[i * 3], this.t[i * 3 + 1], this.t[i * 3 + 2]], g = this.r[i];
      const m = [marks.get(key(v[0], v[1])), marks.get(key(v[1], v[2])), marks.get(key(v[2], v[0]))];
      const k = m.filter((q) => q !== undefined).length;
      const out = (a: number, b: number, c: number) => {
        t.push(a, b, c);
        r.push(g);
      };
      if (k === 0) out(v[0], v[1], v[2]);
      else if (k === 3) {
        const [a, b, c] = m as number[];
        out(v[0], a, c);
        out(a, v[1], b);
        out(c, b, v[2]);
        out(a, b, c);
      } else {
        // Rotate so that the first edge is marked (and, with two marks, the third is not).
        let o = m.findIndex((q) => q !== undefined);
        if (k === 2) o = (m.findIndex((q) => q === undefined) + 1) % 3;
        const [A, B, C] = [v[o], v[(o + 1) % 3], v[(o + 2) % 3]], a = m[o]!, b = m[(o + 1) % 3];
        if (k === 1) {
          out(A, a, C);
          out(a, B, C);
        } else {
          out(a, B, b!);
          // Shorter diagonal of the remaining quad A a b C.
          if (this.dist(A, b!) < this.dist(a, C)) {
            out(A, a, b!);
            out(A, b!, C);
          } else {
            out(A, a, C);
            out(a, b!, C);
          }
        }
      }
    }
    this.t = t;
    this.r = r;
  }
  dist(a: number, b: number) {
    const p = this.p;
    return Math.hypot(p[a * 3] - p[b * 3], p[a * 3 + 1] - p[b * 3 + 1], p[a * 3 + 2] - p[b * 3 + 2]);
  }
  /** Unique edges of the triangles that pass `sel`. */
  edges(sel: (i: number) => boolean) {
    const out = new Map<number, [number, number]>();
    for (let i = 0; i < this.r.length; i++) {
      if (!sel(i)) continue;
      for (let k = 0; k < 3; k++) {
        const a = this.t[i * 3 + k], b = this.t[i * 3 + ((k + 1) % 3)];
        const lo = Math.min(a, b), hi = Math.max(a, b);
        out.set(lo * 67108864 + hi, [lo, hi]);
      }
    }
    return out;
  }
}

export const nrm = (v: V3): V3 => {
  const l = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / l, v[1] / l, v[2] / l];
};
export const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const addv = (a: V3, b: V3, k = 1): V3 => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
export const mid = (a: V3, b: V3, t = 0.5): V3 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

export function gradient(F: (x: number, y: number, s: number) => number, p: V3, h = 0.0015): V3 {
  const [x, y, s] = p;
  const g = nrm([F(x + h, y, s) - F(x - h, y, s), F(x, y + h, s) - F(x, y - h, s), F(x, y, s + h) - F(x, y, s - h)]);
  // On the centre line the surface is symmetrical.
  return x < 1e-6 ? nrm([0, g[1], g[2]]) : g;
}

/** Meshes the x >= 0 half of a solid. */
export function meshSolid(o: Solid, region = 'paint'): Mesh {
  const F = field(o), m = new Mesh();
  const res = o.res ?? 0.04;
  const X = o.x, [y0, y1] = o.y, [s0, s1] = o.s;
  const shoot = (q: V3): V3 => {
    const c: V3 = [0, o.spineY, clamp(q[2], o.spine[0], o.spine[1])];
    const D = Math.hypot(c[0] - q[0], c[1] - q[1], c[2] - q[2]);
    let a = 0, b = 1;
    for (let t = 0; t < 1; ) {
      const p = mid(q, c, t), d = F(p[0], p[1], p[2]);
      if (d <= 0) {
        b = t;
        break;
      }
      a = t;
      t += Math.min(0.1, Math.max(0.004, d * 0.6)) / D;
    }
    for (let i = 0; i < 15; i++) {
      const t = (a + b) / 2, p = mid(q, c, t);
      if (F(p[0], p[1], p[2]) <= 0) b = t;
      else a = t;
    }
    const p = mid(q, c, b);
    if (q[0] < 1e-9) p[0] = 0;
    return p;
  };
  const ids = new Map<string, number>();
  const vert = (q: V3) => {
    const k = q.map((v) => Math.round(v * 1e5)).join();
    let i = ids.get(k);
    if (i === undefined) {
      const p = shoot(q);
      ids.set(k, (i = m.add(p, gradient(F, p), q)));
    }
    return i;
  };
  const line = (a: number, b: number) => {
    const n = Math.max(1, Math.round((b - a) / res));
    return Array.from({ length: n + 1 }, (_, i) => a + ((b - a) * i) / n);
  };
  const face = (us: number[], vs: number[], at: (u: number, v: number) => V3) => {
    for (let i = 0; i < us.length - 1; i++)
      for (let j = 0; j < vs.length - 1; j++) {
        const a = vert(at(us[i], vs[j])), b = vert(at(us[i + 1], vs[j])), c = vert(at(us[i + 1], vs[j + 1])), d = vert(at(us[i], vs[j + 1]));
        // Alternate the diagonal so shading has no grain.
        if ((i + j) % 2) {
          m.tri(a, b, c, region);
          m.tri(a, c, d, region);
        } else {
          m.tri(a, b, d, region);
          m.tri(b, c, d, region);
        }
      }
  };
  const xs = line(0, X), ys = line(y0, y1), ss = line(s0, s1);
  face(ss, ys, (s, y) => [X, y, s]);
  face(xs, ss, (x, s) => [x, y1, s]);
  face(ss, xs, (s, x) => [x, y0, s]);
  face(ys, xs, (y, x) => [x, y, s0]);
  face(xs, ys, (x, y) => [x, y, s1]);
  orient(m);
  // Refine where the surface turns.
  const cosB = Math.cos(((o.bend ?? 9) * Math.PI) / 180);
  for (let pass = 0; pass < 4; pass++) {
    const marks = new Map<number, number>();
    for (const [k, [a, b]] of m.edges(() => true)) {
      const L = m.dist(a, b);
      if (L < 0.006) continue;
      const na = m.N(a), nb = m.N(b);
      if (na[0] * nb[0] + na[1] * nb[1] + na[2] * nb[2] > cosB) continue;
      const q = mid([m.q[a * 3], m.q[a * 3 + 1], m.q[a * 3 + 2]], [m.q[b * 3], m.q[b * 3 + 1], m.q[b * 3 + 2]]);
      const p = shoot(q);
      marks.set(k, m.add(p, gradient(F, p), q));
    }
    if (!marks.size) break;
    m.split(marks);
  }
  return clean(m);
}

/** Winds every triangle to face along its vertex normals. */
function orient(m: Mesh) {
  for (let i = 0; i < m.r.length; i++) {
    const [a, b, c] = [m.t[i * 3], m.t[i * 3 + 1], m.t[i * 3 + 2]];
    const g = cross(addv(m.P(b), m.P(a), -1), addv(m.P(c), m.P(a), -1));
    const n = addv(addv(m.N(a), m.N(b)), m.N(c));
    if (g[0] * n[0] + g[1] * n[1] + g[2] * n[2] < 0) [m.t[i * 3 + 1], m.t[i * 3 + 2]] = [c, b];
  }
}

/** Drops triangles with no area. */
export function clean(m: Mesh) {
  const t: number[] = [], r: string[] = [];
  for (let i = 0; i < m.r.length; i++) {
    const [a, b, c] = [m.t[i * 3], m.t[i * 3 + 1], m.t[i * 3 + 2]];
    const g = cross(addv(m.P(b), m.P(a), -1), addv(m.P(c), m.P(a), -1));
    if (Math.hypot(...g) < 1e-10) continue;
    t.push(a, b, c);
    r.push(m.r[i]);
  }
  m.t = t;
  m.r = r;
  return m;
}

/* ---------------- Outlines ---------------- */

export type View = 'side' | 'front' | 'rear' | 'top';
/** Flattens an outline of corners, rounded corners and smooth runs into a polyline. */
export function outline(pts: Pt[], closed = true): [number, number][] {
  const n = pts.length, out: [number, number][] = [];
  const at = (i: number) => pts[closed ? (i + n * 4) % n : clamp(i, 0, n - 1)];
  for (let i = 0; i < n; i++) {
    const p = at(i), a = at(i - 1), b = at(i + 1), k = p[2];
    if (typeof k === 'number' && k > 0 && (closed || (i > 0 && i < n - 1))) {
      const u = [a[0] - p[0], a[1] - p[1]], v = [b[0] - p[0], b[1] - p[1]], lu = Math.hypot(u[0], u[1]), lv = Math.hypot(v[0], v[1]);
      const cos = clamp((u[0] * v[0] + u[1] * v[1]) / (lu * lv), -0.9999, 0.9999), half = Math.acos(cos) / 2;
      const d = Math.min(k / Math.tan(half), lu * 0.48, lv * 0.48);
      const p0 = [p[0] + (u[0] / lu) * d, p[1] + (u[1] / lu) * d], p1 = [p[0] + (v[0] / lv) * d, p[1] + (v[1] / lv) * d];
      const N = Math.max(3, Math.ceil((Math.PI - 2 * half) / 0.22));
      // Conic through the corner, weighted to a circular arc.
      const w = Math.sin(half);
      for (let j = 0; j <= N; j++) {
        const t = j / N, c0 = (1 - t) ** 2, c1 = 2 * t * (1 - t) * w, c2 = t * t, W = c0 + c1 + c2;
        out.push([(c0 * p0[0] + c1 * p[0] + c2 * p1[0]) / W, (c0 * p0[1] + c1 * p[1] + c2 * p1[1]) / W]);
      }
    } else out.push([p[0], p[1]]);
    // Smooth run to the next point: Catmull-Rom where either end is marked 's'.
    if ((k === 's' || b[2] === 's') && (closed || i < n - 1)) {
      const c = at(i + 2), t0 = k === 's' ? [(b[0] - a[0]) / 2, (b[1] - a[1]) / 2] : [b[0] - p[0], b[1] - p[1]], t1 = b[2] === 's' ? [(c[0] - p[0]) / 2, (c[1] - p[1]) / 2] : [b[0] - p[0], b[1] - p[1]];
      const L = Math.hypot(b[0] - p[0], b[1] - p[1]);
      // Tangents no longer than the chord, so uneven spacing cannot loop the curve.
      for (const q of [t0, t1]) {
        const l = Math.hypot(q[0], q[1]);
        if (l > L) (q[0] *= L / l), (q[1] *= L / l);
      }
      const N = Math.max(4, Math.min(24, Math.ceil(L / 0.012)));
      for (let j = 1; j < N; j++) {
        const u = j / N, u2 = u * u, u3 = u2 * u;
        const h = [2 * u3 - 3 * u2 + 1, u3 - 2 * u2 + u, 3 * u2 - 2 * u3, u3 - u2];
        out.push([h[0] * p[0] + h[1] * t0[0] + h[2] * b[0] + h[3] * t1[0], h[0] * p[1] + h[1] * t0[1] + h[2] * b[1] + h[3] * t1[1]]);
      }
    }
  }
  return out;
}

type D2 = (a: number, b: number) => number;
/** Signed distance to a closed outline (negative inside). */
export function inside(pts: Pt[]): D2 {
  const o = outline(pts), n = o.length;
  // Edges laid out flat: this runs hundreds of millions of times in a build.
  const E = new Float64Array(n * 5);
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const ex = o[i][0] - o[j][0], ey = o[i][1] - o[j][1];
    E.set([o[j][0], o[j][1], ex, ey, 1 / (ex * ex + ey * ey || 1e-12)], i * 5);
  }
  return (a, b) => {
    let d = 1e9, c = false;
    for (let i = 0; i < n * 5; i += 5) {
      const ex = E[i + 2], ey = E[i + 3], wx = a - E[i], wy = b - E[i + 1];
      let t = (wx * ex + wy * ey) * E[i + 4];
      t = t < 0 ? 0 : t > 1 ? 1 : t;
      const x = wx - ex * t, y = wy - ey * t, q = x * x + y * y;
      if (q < d) d = q;
      if (wy < 0 !== wy < ey && wx < (ex * wy) / ey) c = !c;
    }
    return Math.sqrt(d) * (c ? -1 : 1);
  };
}
/** Distance to an open line, less half its width (negative on the line). */
export function along(pts: Pt[], width: number): D2 {
  const o = outline(pts, false);
  return (a, b) => {
    let d = 1e9;
    for (let i = 0; i < o.length - 1; i++) {
      const [ax, ay] = o[i], [bx, by] = o[i + 1], ex = bx - ax, ey = by - ay, wx = a - ax, wy = b - ay;
      const t = clamp((wx * ex + wy * ey) / (ex * ex + ey * ey || 1e-12), 0, 1);
      d = Math.min(d, (wx - ex * t) ** 2 + (wy - ey * t) ** 2);
    }
    return Math.sqrt(d) - width / 2;
  };
}
export const circle = (a: number, b: number, r: number): D2 => (u, v) => Math.hypot(u - a, v - b) - r;
export const either = (...f: D2[]): D2 => (a, b) => Math.min(...f.map((g) => g(a, b)));
export const both = (...f: D2[]): D2 => (a, b) => Math.max(...f.map((g) => g(a, b)));
export const without = (f: D2, g: D2): D2 => (a, b) => Math.max(f(a, b), -g(a, b));
export const grow = (f: D2, by: number): D2 => (a, b) => f(a, b) - by;

const UV: Record<View, (p: V3) => [number, number]> = { side: (p) => [p[2], p[1]], front: (p) => [p[0], p[1]], rear: (p) => [p[0], p[1]], top: (p) => [p[2], p[0]] };
const FACING: Record<View, (n: V3) => number> = { side: (n) => n[0], front: (n) => -n[2], rear: (n) => n[2], top: (n) => n[1] };

export interface Cut {
  view: View;
  /** Outline (or a distance function) in the view's own axes: side [s, y], front/rear [x, y], top [s, x]. */
  shape: Pt[] | D2;
  /** Region (material) of the piece cut out; '=' keeps its own, null removes it. */
  to: string | null;
  /** Only cut these regions (default: any). */
  from?: string[];
  /** Least the surface may face the view (0..1, default 0.2). */
  facing?: number;
  /** Extra condition on a point. */
  where?: (p: V3, n: V3) => boolean;
  /** Pushed in (m, positive) or out (negative) along the view, or along the surface normal with `normal`. */
  depth?: number;
  normal?: boolean;
  /** Material of the walls round a pushed piece (default: the piece's). */
  wall?: string;
  /** Rolled edge: width (m) over which the surrounding surface turns into the cut. */
  roll?: number;
  /** Finest edge length along the outline (m). */
  res?: number;
}

/** Cuts an outline into a mesh. */
export function cut(m: Mesh, c: Cut) {
  const f2 = typeof c.shape === 'function' ? c.shape : inside(c.shape), uv = UV[c.view], fc = FACING[c.view];
  const F = (p: V3) => f2(...uv(p));
  // Only the triangles in or near the outline are worked on; the rest wait in `idle`.
  const idleT: number[] = [], idleR: string[] = [];
  {
    const val = new Float32Array(m.count).fill(NaN), t: number[] = [], r: string[] = [];
    const v = (i: number) => (Number.isNaN(val[i]) ? (val[i] = F(m.P(i))) : val[i]);
    for (let i = 0; i < m.r.length; i++) {
      const [a, b, d] = [m.t[i * 3], m.t[i * 3 + 1], m.t[i * 3 + 2]], L = Math.max(m.dist(a, b), m.dist(b, d), m.dist(d, a));
      const busy = Math.min(v(a), v(b), v(d)) < L * 1.3 + (c.roll ?? 0);
      (busy ? t : idleT).push(a, b, d);
      (busy ? r : idleR).push(m.r[i]);
    }
    m.t = t;
    m.r = r;
  }
  const faces = (i: number) => {
    const g = c.from;
    if (g && !g.includes(m.r[i])) return false;
    const [a, b, d] = [m.t[i * 3], m.t[i * 3 + 1], m.t[i * 3 + 2]];
    const n = nrm(addv(addv(m.N(a), m.N(b)), m.N(d)));
    if (fc(n) < (c.facing ?? 0.2)) return false;
    if (!c.where) return true;
    return c.where([(m.p[a * 3] + m.p[b * 3] + m.p[d * 3]) / 3, (m.p[a * 3 + 1] + m.p[b * 3 + 1] + m.p[d * 3 + 1]) / 3, (m.p[a * 3 + 2] + m.p[b * 3 + 2] + m.p[d * 3 + 2]) / 3], n);
  };
  const edgeAt = (a: number, b: number, t: number) => m.add(mid(m.P(a), m.P(b), t), nrm(mid(m.N(a), m.N(b), t)));
  /** Refines along the contour F = iso, then splits the mesh exactly on it. */
  const contour = (iso: number, res: number) => {
    for (let pass = 0; pass < 7; pass++) {
      const marks = new Map<number, number>();
      for (const [k, [a, b]] of m.edges(faces)) {
        const L = m.dist(a, b);
        if (L <= res) continue;
        if (Math.abs(F(mid(m.P(a), m.P(b))) - iso) > L * 0.55) continue;
        marks.set(k, edgeAt(a, b, 0.5));
      }
      if (!marks.size) break;
      m.split(marks);
    }
    const val = new Map<number, number>();
    const v = (i: number) => {
      let q = val.get(i);
      if (q === undefined) val.set(i, (q = F(m.P(i)) - iso));
      return q;
    };
    const eps = Math.min(0.0004, res * 0.08), marks = new Map<number, number>();
    for (const [k, [a, b]] of m.edges(faces)) {
      const fa = v(a), fb = v(b);
      if (Math.abs(fa) < eps || Math.abs(fb) < eps || fa * fb > 0) continue;
      let lo = 0, hi = 1;
      for (let i = 0; i < 12; i++) {
        const t = (lo + hi) / 2;
        if ((F(mid(m.P(a), m.P(b), t)) - iso) * fa > 0) lo = t;
        else hi = t;
      }
      const i = edgeAt(a, b, (lo + hi) / 2);
      val.set(i, 0);
      marks.set(k, i);
    }
    m.split(marks);
  };
  const res = c.res ?? 0.012;
  if (c.roll) contour(c.roll, Math.max(res, 0.01));
  contour(0, res);
  const hit: boolean[] = [];
  for (let i = 0; i < m.r.length; i++) {
    const [a, b, d] = [m.t[i * 3], m.t[i * 3 + 1], m.t[i * 3 + 2]];
    const g: V3 = [(m.p[a * 3] + m.p[b * 3] + m.p[d * 3]) / 3, (m.p[a * 3 + 1] + m.p[b * 3 + 1] + m.p[d * 3 + 1]) / 3, (m.p[a * 3 + 2] + m.p[b * 3 + 2] + m.p[d * 3 + 2]) / 3];
    hit[i] = faces(i) && F(g) < 0;
  }
  // Border of the piece: directed edges used once inside it.
  const cnt = new Map<number, [number, number]>();
  for (let i = 0; i < m.r.length; i++) {
    if (!hit[i]) continue;
    for (let k = 0; k < 3; k++) {
      const a = m.t[i * 3 + k], b = m.t[i * 3 + ((k + 1) % 3)];
      const rev = b * 67108864 + a;
      if (cnt.has(rev)) cnt.delete(rev);
      else cnt.set(a * 67108864 + b, [a, b]);
    }
  }
  const border = [...cnt.values()];
  // The piece gets its own vertices.
  const own = new Map<number, number>();
  const copy = (i: number) => {
    let j = own.get(i);
    if (j === undefined) own.set(i, (j = m.add(m.P(i), m.N(i))));
    return j;
  };
  const axis: V3 = c.view === 'side' ? [-1, 0, 0] : c.view === 'front' ? [0, 0, 1] : c.view === 'rear' ? [0, 0, -1] : [0, -1, 0];
  const keepT: number[] = [], keepR: string[] = [];
  for (let i = 0; i < m.r.length; i++) {
    if (!hit[i]) {
      keepT.push(m.t[i * 3], m.t[i * 3 + 1], m.t[i * 3 + 2]);
      keepR.push(m.r[i]);
    } else if (c.to !== null) {
      keepT.push(copy(m.t[i * 3]), copy(m.t[i * 3 + 1]), copy(m.t[i * 3 + 2]));
      keepR.push(c.to === '=' ? m.r[i] : c.to);
    }
  }
  m.t = keepT;
  m.r = keepR;
  m.own = new Set(own.values());
  const wall = c.wall ?? (c.to === '=' ? (c.from?.[0] ?? 'paint') : c.to) ?? 'paint';
  if (c.depth) {
    for (const [i, j] of own) {
      const d = c.normal ? m.N(i).map((v) => -v) as V3 : axis;
      for (let k = 0; k < 3; k++) m.p[j * 3 + k] += d[k] * c.depth;
      // The centre line stays put.
      if (m.p[i * 3] < 1e-6) m.p[j * 3] = 0;
    }
    if (c.to !== null)
      for (const [a, b] of border) {
        // Not along the centre line: the other half carries on there.
        if (m.p[a * 3] < 1e-5 && m.p[b * 3] < 1e-5) continue;
        const A = own.get(a)!, B = own.get(b)!;
        const n = nrm(cross(addv(m.P(b), m.P(a), -1), addv(m.P(A), m.P(a), -1)));
        const v = [m.P(a), m.P(b), m.P(B), m.P(A)].map((p) => m.add(p, n));
        m.tri(v[0], v[1], v[2], wall);
        m.tri(v[0], v[2], v[3], wall);
      }
  }
  if (c.roll) {
    // Bend the rim's normals into the cut so its edge catches the light like pressed steel.
    const seen = new Set<number>();
    for (const [a, b] of border)
      for (const i of [a, b]) {
        if (seen.has(i)) continue;
        seen.add(i);
        const p = m.P(i), h = 0.002, n = m.N(i);
        const g: V3 = [F([p[0] + h, p[1], p[2]]) - F([p[0] - h, p[1], p[2]]), F([p[0], p[1] + h, p[2]]) - F([p[0], p[1] - h, p[2]]), F([p[0], p[1], p[2] + h]) - F([p[0], p[1], p[2] - h])];
        const t = nrm(addv(g, n, -(g[0] * n[0] + g[1] * n[1] + g[2] * n[2])));
        const e = nrm(addv(n, t, -0.75));
        for (let k = 0; k < 3; k++) m.n[i * 3 + k] = e[k];
      }
  }
  for (const i of idleT) m.t.push(i);
  for (const r of idleR) m.r.push(r);
  return m;
}

/** A panel gap: a dark line of the given width. */
export const gap = (m: Mesh, view: View, pts: Pt[] | D2, o: Partial<Cut> & { width?: number } = {}) => {
  const w = o.width ?? 0.0045;
  return cut(m, { view, shape: typeof pts === 'function' ? pts : along(pts, w), to: 'gap', from: ['paint'], res: Math.max(0.0035, w * 0.8), ...o });
};
