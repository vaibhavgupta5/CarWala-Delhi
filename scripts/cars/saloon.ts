/** Small shaping helpers for bodies modelled as one solid from bumper to bumper (dzire, badshah, bijli). */
import type { Car } from './parts.ts';
import { curve, gradient, inside, outline, type Curve, type Pt, type V3, type View } from './engine.ts';

/** Smooth step from 0 at a to 1 at b. */
export const ease = (t: number, a: number, b: number) => {
  const u = Math.max(0, Math.min(1, (t - a) / (b - a)));
  return u * u * (3 - 2 * u);
};
/** Lesser / greater of two heights, blended over k metres. */
export const smin = (a: number, b: number, k: number) => {
  const h = Math.max(0, k - Math.abs(a - b)) / k;
  return Math.min(a, b) - h * h * k * 0.25;
};
export const smax = (a: number, b: number, k: number) => -smin(-a, -b, k);
/** Raised lip round a wheel arch: 0 on the open panel, 1 at the opening. */
export const lip = (s: number, y: number, s0: number, y0: number, r0: number, r1: number) => 1 - ease(Math.hypot(s - s0, y - y0), r0, r1);

/** A point on the skin seen in a view, moved `lift` along its normal, with that normal. */
export function on(c: Car, view: View, a: number, b: number, lift = 0): { p: V3; n: V3 } {
  const h = c.hit(view, a, b);
  if (!h) throw new Error(`nothing at ${view} ${a}, ${b}`);
  return { p: [h.p[0] + h.n[0] * lift, h.p[1] + h.n[1] * lift, h.p[2] + h.n[2] * lift], n: h.n };
}

/** Outline mirrored about the centre line, for shapes that cross it: right half given from the bottom up. */
export const both2 = <T extends [number, number, (number | 's')?]>(half: T[]): T[] => [...half, ...half.filter((p) => p[0] > 1e-6).reverse().map((p) => [-p[0], ...p.slice(1)] as unknown as T)];

/** Painted bar handle over a cup pressed into the door. */
export function handle(c: Car, s: number, y: number, o: { w?: number; h?: number; bar?: string; fwd?: number; cup?: [number, number] } = {}) {
  const [cw, ch] = o.cup ?? [0.062, 0.03], w = o.w ?? 0.2, h = o.h ?? 0.03, a = c.hit('side', s, y)!, cs = s - (o.fwd ?? 0.02), N = 14, tilt: V3 = [0, 0, Math.atan2(a.n[1], a.n[0])];
  c.cut('body', { view: 'side', shape: Array.from({ length: N }, (_, i): Pt => [cs + cw * Math.cos((i / N) * 2 * Math.PI), y - 0.006 + ch * Math.sin((i / N) * 2 * Math.PI)]), to: 'paint', from: ['paint'], depth: 0.02, wall: 'paint', res: 0.014 });
  c.box(o.bar ?? 'paint', 0.014, h, w, [a.p[0] + 0.03, y, s], { r: 0.006, seg: 3, rot: tilt });
  for (const k of [-1, 1]) c.box(o.bar ?? 'paint', 0.034, h * 0.92, 0.04, [a.p[0] + 0.014, y, s + k * (w / 2 - 0.021)], { r: 0.007, rot: tilt });
}

/** Shark-fin aerial on the roof from s0 (pointed) to s1 (upright), h high. */
export function shark(c: Car, s0: number, s1: number, h: number, region = 'paint') {
  const m = c.single, N = 12, rows: number[][] = [], M = 7;
  for (let i = 0; i <= N; i++) {
    const u = i / N, s = s0 + (s1 - s0) * u, y = c.hit('top', s, 0)!.p[1] - 0.004, up = Math.max(0.0005, h * Math.min(1, ease(u, -0.25, 0.75) * 1.02 - 0.06)), w = 0.004 + 0.017 * Math.sin(Math.min(1, u * 1.15) * Math.PI * 0.62);
    rows.push(Array.from({ length: M }, (_, k) => {
      const v = k / (M - 1) * 2 - 1, a = Math.abs(v), x = Math.sign(v) * w * (a < 0.34 ? a * 0.42 : 0.14 + ((a - 0.34) / 0.66) ** 1.6 * 0.86), q = a < 0.34 ? 1 - a * 0.1 : 0.966 - ((a - 0.34) / 0.66) * 0.966;
      return m.add([x, y + up * q, s + (u > 0.9 ? -0.012 * (1 - q) * -1 : 0)], nrmv([v * (a < 0.3 ? 0.6 : 1), a < 0.3 ? 1 : 0.35, -0.25]));
    }));
  }
  const one = (a: number, b: number, d: number) => {
    const [A, B, D] = [m.P(a), m.P(b), m.P(d)], n = m.N(a), e = B.map((v, k) => v - A[k]), f = D.map((v, k) => v - A[k]);
    if ((e[1] * f[2] - e[2] * f[1]) * n[0] + (e[2] * f[0] - e[0] * f[2]) * n[1] + (e[0] * f[1] - e[1] * f[0]) * n[2] >= 0) m.tri(a, b, d, region);
    else m.tri(a, d, b, region);
  };
  const quad = (a: number, b: number, d: number, e: number) => { one(a, b, d); one(a, d, e); };
  for (let i = 0; i < N; i++) for (let k = 0; k < M - 1; k++) quad(rows[i][k], rows[i][k + 1], rows[i + 1][k + 1], rows[i + 1][k]);
  const back = rows[N].map((i) => m.add(m.P(i), [0, 0.1, 1]));
  for (let k = 1; k < M - 1; k++) m.tri(back[0], back[k], back[k + 1], 'trim');
}
const nrmv = (v: V3): V3 => { const l = Math.hypot(...v); return [v[0] / l, v[1] / l, v[2] / l]; };

/** An outline as the fewest straight runs within `tol` metres of it: long smooth outlines cost bake time by the point. */
export function lean(pts: Pt[], closed: boolean, tol = 0.0005): Pt[] {
  if (!pts.some((p) => p[2])) return pts;
  const o = outline(pts, closed), keep = new Set([0, o.length - 1]);
  const walk = (a: number, b: number) => {
    let far = 0, at = -1;
    const [ax, ay] = o[a], ex = o[b][0] - ax, ey = o[b][1] - ay, l = ex * ex + ey * ey;
    for (let i = a + 1; i < b; i++) {
      const t = l > 1e-12 ? Math.max(0, Math.min(1, ((o[i][0] - ax) * ex + (o[i][1] - ay) * ey) / l)) : 0, d = Math.hypot(o[i][0] - ax - ex * t, o[i][1] - ay - ey * t);
      if (d > far) (far = d), (at = i);
    }
    if (far > tol) keep.add(at), walk(a, at), walk(at, b);
  };
  walk(0, o.length - 1);
  return [...keep].sort((a, b) => a - b).map((i) => [o[i][0], o[i][1]]);
}
/** Makes a car's cuts, gaps and windows use lean outlines. */
export function quick(c: Car) {
  const { cut, gap, window: win } = c;
  c.cut = (on_, o) => cut.call(c, on_, { ...o, shape: Array.isArray(o.shape) ? lean(o.shape, true) : o.shape });
  c.gap = (on_, v, p, o) => gap.call(c, on_, v, lean(p, false), { width: 0.0058, ...o });
  c.window = (on_, v, p, o) => win.call(c, on_, v, lean(p, true), o);
  return c;
}

/**
 * Inside trim: a coarse panel `inset` metres inside the skin, between two heights (side view) or
 * half-widths (top view) that vary with s. Far lighter than lining the finely cut skin itself.
 */
export function trimPanel(c: Car, region: string, view: 'side' | 'top', s0: number, s1: number, lo: Curve, hi: Curve, o: { inset?: number; ns?: number; n?: number } = {}) {
  const a = curve(lo), b = curve(hi), ns = o.ns ?? 12, n = o.n ?? 3, m = c.parts, t = o.inset ?? 0.022;
  const g = Array.from({ length: ns + 1 }, (_, i) => Array.from({ length: n + 1 }, (_, j) => {
    const s = s0 + ((s1 - s0) * i) / ns, v = a(s) + ((b(s) - a(s)) * j) / n, h = c.hit(view, s, v);
    return h && m.add([v < 1e-6 && view === 'top' ? 0 : h.p[0] - h.n[0] * t, h.p[1] - h.n[1] * t, h.p[2] - h.n[2] * t], [-h.n[0], -h.n[1], -h.n[2]]);
  }));
  for (let i = 0; i < ns; i++) for (let j = 0; j < n; j++) {
    const [p, q, r, u] = [g[i][j], g[i + 1][j], g[i + 1][j + 1], g[i][j + 1]];
    if (p === null || q === null || r === null || u === null) continue;
    const e1 = m.P(q).map((v, k) => v - m.P(p)[k]), e2 = m.P(r).map((v, k) => v - m.P(p)[k]), N = m.N(p);
    const up = (e1[1] * e2[2] - e1[2] * e2[1]) * N[0] + (e1[2] * e2[0] - e1[0] * e2[2]) * N[1] + (e1[0] * e2[1] - e1[1] * e2[0]) * N[2] > 0;
    if (up) m.tri(p, q, r, region), m.tri(p, r, u, region);
    else m.tri(p, r, q, region), m.tri(p, u, r, region);
  }
}
/** Inside of a pillar: a soft tube along points of the side view, sunk under the skin. */
export function pillar(c: Car, pts: [number, number][], r = 0.024, region = 'lining') {
  c.tube(region, pts.map(([s, y]) => on(c, 'side', s, y, -r - 0.004).p), r, { seg: 6, n: pts.length * 2 });
}

/**
 * Splits a solid's edges longer than `len` where `where` holds (call before any cut), so that ledges and
 * creases narrower than the ray grid are not stepped over. New points are drawn onto the surface.
 */
export function refine(c: Car, name: string, len: number, where: (p: V3) => boolean) {
  const q = c.solids.find((k) => k.o.name === name)!, m = q.mesh, F = q.F;
  const flat = 0.0001, turn = Math.cos((2.5 * Math.PI) / 180);
  for (let pass = 0; pass < 6; pass++) {
    const marks = new Map<number, number>();
    for (const [k, [a, b]] of m.edges(() => true)) {
      const L = m.dist(a, b);
      if (L <= len) continue;
      const A = m.P(a), B = m.P(b), p: V3 = [(A[0] + B[0]) / 2, (A[1] + B[1]) / 2, (A[2] + B[2]) / 2];
      if (!where(p)) continue;
      const x0 = p[0] < 1e-6, d0 = F(p[0], p[1], p[2]);
      // Flat between its ends and straight across: leave it, unless it is long enough to hide something.
      const na = m.N(a), nb = m.N(b);
      if (L < 0.05 && Math.abs(d0) < flat && na[0] * nb[0] + na[1] * nb[1] + na[2] * nb[2] > turn) continue;
      for (let i = 0; i < 4; i++) {
        const d = F(p[0], p[1], p[2]), g = gradient(F, p);
        for (let j = 0; j < 3; j++) p[j] -= g[j] * d;
        if (x0) p[0] = 0;
      }
      marks.set(k, m.add(p, gradient(F, p)));
    }
    if (!marks.size) break;
    m.split(marks);
  }
}

/** Diamond mesh: two sets of thin slanting wires, w x h each diamond, clipped to an outline. */
export function lattice(c: Car, region: string, view: 'front' | 'rear', shape: Pt[], w: number, h: number, t: number, o: { lift?: number; d?: number } = {}) {
  const f = inside(shape), xs = shape.map((p) => p[0]), ys = shape.map((p) => p[1]), y0 = Math.min(...ys), y1 = Math.max(...ys), x1 = Math.max(...xs), run = ((y1 - y0) * w) / h;
  for (const dir of [1, -1]) for (let x = -run; x < x1 + run; x += w) {
    let from: [number, number] | null = null, last: [number, number] | null = null;
    const end = () => { if (from && last && Math.hypot(last[0] - from[0], last[1] - from[1]) > 0.015) c.strip(region, view, [from, last], t, o.d ?? 0.006, { lift: o.lift ?? -0.03, axis: true, step: 0.12 }); from = last = null; };
    for (let i = 0; i <= 40; i++) {
      const u = i / 40, a = x + dir * (u - 0.5) * run, b = y0 + (y1 - y0) * u;
      if (a >= 0 && f(a, b) < 0) { from ??= [a, b]; last = [a, b]; } else end();
    }
    end();
  }
}
