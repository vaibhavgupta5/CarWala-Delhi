/** The coarser levels: a sleeve, a leg, a trunk or a head as a few rings of corners, found by rays from outside. */
import { meshOf } from './cloth.ts';
import { clamp, lerp, ramp, Tree, type V3 } from './geom.ts';
import { ARM, type Mesh, type Rigged } from './human.ts';
import type { Chart } from './bodies.ts';

/** Heights of the rings from the top down, corners in each (or their angles in degrees, -180 to 180, both ends given). */
export interface Rings { y: number[]; n: number | number[]; /** A point on top, this much higher. */ cap?: number; /** Reach (m) where nothing is hit. */ gap?: number; /** No further out than this (or: this for each ring, 0 for no limit). */ most?: number | number[]; /** The top ring slopes down outwards, as a shoulder does (share of the way out). */ tilt?: number; /** Further out all round (m). */ grow?: number }

/** Angle round a chart's axis and way down it, as shares of its cell. */
export const lie = (C: Chart, x: number, y: number, z: number): number => {
  const r = Math.min(0.24, Math.hypot(x - C.x, z - C.z));
  // Down the cloth: over the shoulders it runs outwards.
  return (C.y1 - (y - 0.55 * r * ramp(y, C.y1 - 0.28, C.y1 - 0.08))) / (C.y1 - C.y0 + 0.13);
};
export interface Low { m: Mesh; uv: [number, number][]; chart: number[]; /** Triangle of the source (its number in m.t) and weights, where each corner was found. */ from: { t: number[]; w: V3 }[] }

export function rings(m: Mesh, charts: Chart[], spec: Rings[], move: (x: number, y: number, z: number) => Rigged): Low {
  const p: number[] = [], t: number[] = [], uv: [number, number][] = [], chart: number[] = [], from: Low['from'] = [], whole = new Tree(m.p, m.t);
  charts.forEach((C, c) => {
    const S = spec[c];
    if (!S || !S.y.length) return;
    const angles = (Array.isArray(S.n) ? S.n.map((a) => (a / 180) * Math.PI) : Array.from({ length: S.n + 1 }, (_, i) => (i / (S.n as number)) * 2 * Math.PI - Math.PI)), nu = angles.length - 1;
    // A ring of n corners is narrower than the circle through them.
    const swell = Array.isArray(S.n) ? 1 : ([0, 0, 0, 1.2, 1.13, 1.08, 1.05, 1.04, 1.03][nu] ?? 1.015);
    for (const s of C.mirror ? [1, -1] : [1]) {
      const list: number[] = [];
      for (let i = 0; i < m.t.length; i += 3) {
        const v = [m.t[i], m.t[i + 1], m.t[i + 2]], arm = v.reduce((q, k) => q + (m.rig[k].g === ARM ? m.rig[k].w1 : 0), 0) > 1.5;
        if (C.pick ? !arm : arm && charts.some((q) => q.pick)) continue;
        if (C.mirror && Math.max(...v.map((k) => m.p[k * 3] * s)) < 0.0005) continue;
        list.push(...v);
      }
      const tree = new Tree(m.p, Uint32Array.from(list)), R0 = 0.42, base = p.length / 3, rows: { r: number; hit: Low['from'][0] | null }[][] = [];
      const sinks = (j: number, a: number) => (S.tilt && j < 2 ? S.tilt * (j ? 0.35 : 1) * Math.cos(a) * 0.06 : 0);
      for (const [j, y0] of S.y.entries()) rows.push(angles.map((a) => {
        const y = y0 - sinks(j, a);
        // (On the seam itself: a hair to the side of it, for the right end of the picture.)
        const q = clamp(a, -Math.PI + 1e-3, Math.PI - 1e-3), dx = (C.mirror ? Math.cos(q) : Math.sin(q)) * s, dz = C.mirror ? Math.sin(q) : Math.cos(q), cast = (Y: number) => tree.ray([C.x * s + dx * R0, Y, C.z + dz * R0], [-dx, 0, -dz], R0);
        // (A hem is not level: a little above or below it will do.)
        let h = cast(y);
        for (const e of [0.01, -0.01, 0.022, -0.022, 0.035]) h ??= cast(y + e);
        let r = h ? R0 - h.d : NaN;
        // Between the legs: as far as the middle.
        if (C.mirror && dx * s < 0 && C.x > 0) { const mid = C.x / -(dx * s); r = Number.isNaN(r) ? (mid < 0.14 ? mid : NaN) : Math.min(r, mid); }
        const most = Array.isArray(S.most) ? S.most[j] : S.most;
        if (most) r = Math.min(r, most);
        const T = h && [0, 1, 2].map((k) => tree.t[h.i * 3 + k]);
        r += S.grow ?? 0;
        return { r, hit: h && T ? { t: T, w: [1 - h.u - h.v, h.u, h.v] as V3 } : null };
      }));
      // Nothing there (an armhole, an open collar): as its neighbours in the ring, or as the ring below.
      rows.forEach((row, j) => row.forEach((q, i) => {
        if (!Number.isNaN(q.r)) return;
        const up = [rows[j + 1]?.[i], rows[j - 1]?.[i]].find((k) => k?.hit && !Number.isNaN(k.r)), near = up ?? [1, 2, 3].flatMap((d) => [row[(i + d) % nu], row[(i - d + nu) % nu]]).find((k) => !Number.isNaN(k.r)), o = near ?? rows[j + 1]?.[i] ?? rows[j - 1]?.[i];
        q.hit = near?.hit ?? null;
        const full = S.gap ? null : whole.ray([C.x * s + (C.mirror ? Math.cos(angles[i]) * s : Math.sin(angles[i])) * R0, S.y[j], C.z + (C.mirror ? Math.sin(angles[i]) : Math.cos(angles[i])) * R0], [-(C.mirror ? Math.cos(angles[i]) * s : Math.sin(angles[i])), 0, -(C.mirror ? Math.sin(angles[i]) : Math.cos(angles[i]))], R0);
        q.r = S.gap ?? Math.min(full ? R0 - full.d : 9, o && !Number.isNaN(o.r) ? o.r : 0.03, 0.2);
      }));
      const add = (x: number, y: number, z: number, u: number, k: number, hit: Low['from'][0] | null) => {
        p.push(x, y, z);
        uv.push([(u + 0.06) / 1.12, lie(C, C.mirror ? x * s : x, y, z)]);
        chart.push(k);
        from.push(hit ?? { t: [m.t[0], m.t[0], m.t[0]], w: [1, 0, 0] });
      };
      rows.forEach((row, j) => row.forEach((q, i) => { const a = angles[i], r = q.r * swell; add(C.x * s + (C.mirror ? Math.cos(a) * s : Math.sin(a)) * r, S.y[j] - sinks(j, a), C.z + (C.mirror ? Math.sin(a) : Math.cos(a)) * r, a / (Math.PI * 2) + 0.5, c, q.hit ?? rows[j].find((k) => k.hit)?.hit ?? null); }));
      const face = (a: number, b: number, d: number) => {
        // Outside out.
        const P = (i: number) => [p[i * 3], p[i * 3 + 1], p[i * 3 + 2]], A = P(a), B = P(b), D = P(d), e = [0, 1, 2].map((k) => B[k] - A[k]), f = [0, 1, 2].map((k) => D[k] - A[k]), n = [e[1] * f[2] - e[2] * f[1], e[2] * f[0] - e[0] * f[2], e[0] * f[1] - e[1] * f[0]], g = [(A[0] + B[0] + D[0]) / 3 - C.x * s, 0, (A[2] + B[2] + D[2]) / 3 - C.z];
        if (Math.hypot(n[0], n[1], n[2]) < 1e-9) return;
        n[0] * g[0] + n[2] * g[2] >= 0 ? t.push(a, b, d) : t.push(a, d, b);
      };
      const W = nu + 1;
      for (let j = 0; j < rows.length - 1; j++) for (let i = 0; i < nu; i++) { const a = base + j * W + i; face(a, a + W, a + 1), face(a + 1, a + W, a + W + 1); }
      if (S.cap !== undefined) {
        const k = p.length / 3, mid = [0, 1, 2].map((q) => { let v = 0; for (let i = 0; i < nu; i++) v += p[(base + i) * 3 + q]; return v / nu; });
        // (One for each side of the ring, for the picture.)
        for (let i = 0; i < nu; i++) add(mid[0], S.y[0] + S.cap!, mid[2], (lerp(angles[i], angles[i + 1], 0.5)) / (Math.PI * 2) + 0.5, c, rows[0][i].hit);
        for (let i = 0; i < nu; i++) {
          const a = base + i, b = a + 1, d = k + i, ny = (p[b * 3 + 2] - p[a * 3 + 2]) * (p[d * 3] - p[a * 3]) - (p[b * 3] - p[a * 3]) * (p[d * 3 + 2] - p[a * 3 + 2]);
          ny > 0 ? t.push(a, b, d) : t.push(a, d, b);
        }
      }
    }
  });
  const at = new Map<string, number>(), same = Array.from({ length: p.length / 3 }, (_, i) => { const k = [0, 1, 2].map((c) => Math.round(p[i * 3 + c] * 2000)).join(), s = at.get(k) ?? i; return at.set(k, s), s; });
  return { m: meshOf(p, t, new Float32Array((p.length / 3) * 2), (i) => move(p[i * 3], p[i * 3 + 1], p[i * 3 + 2]), same), uv, chart, from };
}
