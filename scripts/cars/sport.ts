/**
 * Extra fittings for the sports cars (aandhi, raftaar, kitsune, toofan): honeycomb grilles, panels that follow
 * the skin, lofted shells (wings, mirrors), points inside a lamp. Coordinates as in engine.ts.
 */
import * as THREE from 'three';
import type { Car } from './parts.ts';
import { Mesh, addv, cross, inside, nrm, outline, type Pt, type V3, type View } from './engine.ts';

export const sm = (a: number, b: number, t: number) => {
  const u = Math.max(0, Math.min(1, (t - a) / (b - a)));
  return u * u * (3 - 2 * u);
};
const AX: Record<View, V3> = { side: [1, 0, 0], front: [0, 0, -1], rear: [0, 0, 1], top: [0, 1, 0] };
/** Mirrors the left half of an outline across the centre line (front/rear: x first; top: x second). */
export const both2 = (half: Pt[], view: 'front' | 'rear' | 'top' = 'front'): Pt[] => {
  const k = view === 'top' ? 1 : 0;
  const flip = half.filter((p) => p[k] > 1e-6).reverse().map((p) => { const q = [...p] as Pt; q[k] = -(p[k] as number); return q; });
  return [...half, ...flip];
};
/** Wheel arch outline: half an ellipse on straight legs. */
export const archOf = (s: number, r: number, top: number, cy = 0.34, rr = r): Pt[] => {
  const p: Pt[] = [[s - r, 0.03]];
  // Fine straight runs: within half a millimetre of the curve, and cheaper than a smoothed one.
  for (let a = 180; a >= -0.1; a -= 7.5) p.push([s + (a > 90 ? r : rr) * Math.cos((a * Math.PI) / 180), cy + (top - cy) * Math.sin((a * Math.PI) / 180)]);
  p.push([s + rr, 0.03]);
  return p;
};

/** Adds a triangle wound to agree with n. */
const face = (m: Mesh, a: number, b: number, c: number, n: V3, r: string) => {
  const g = cross(addv(m.P(b), m.P(a), -1), addv(m.P(c), m.P(a), -1));
  if (g[0] * n[0] + g[1] * n[1] + g[2] * n[2] >= 0) m.tri(a, b, c, r);
  else m.tri(a, c, b, r);
};

/** Point `d` behind (or, negative, in front of) the skin seen at (a, b) in a view, along the surface normal. */
export function behind(c: Car, view: View, a: number, b: number, d: number, only?: string): V3 {
  const h = c.hit(view, a, b, only);
  if (!h) throw new Error(`behind: nothing at ${view} ${a}, ${b}`);
  return addv(h.p, h.n, -d);
}

/** Honeycomb (or, with `sx`, stretched hexagon) mesh across an outline: thin bars standing `h` deep, front edge `lift` off the skin. */
export function honey(c: Car, region: string, view: 'front' | 'rear', pts: Pt[], o: { size?: number; sx?: number; w?: number; h?: number; lift?: number; only?: string; up?: boolean; x0?: number } = {}) {
  const R = o.size ?? 0.024, sx = o.sx ?? 1, w = o.w ?? 0.005, h = o.h ?? 0.012, lift = o.lift ?? -0.015, f = inside(pts), poly = outline(pts), sg = view === 'front' ? 1 : -1;
  const x1 = Math.max(...poly.map((p) => p[0])), y0 = Math.min(...poly.map((p) => p[1])), y1 = Math.max(...poly.map((p) => p[1])), m = c.parts;
  // Cells in rows; `up`: points up and down, else flat top and bottom.
  const dx = o.up ? Math.sqrt(3) * R * sx : 1.5 * R * sx, dy = o.up ? 1.5 * R : Math.sqrt(3) * R, seen = new Set<string>();
  for (let i = -1; i * dx < x1 + R * 2; i++)
    for (let j = 0; y0 + (j - 1) * dy < y1 + R; j++) {
      const cx = (o.x0 ?? 0) + (i + (o.up && j % 2 ? 0.5 : 0)) * dx, cy = y0 + (j + (!o.up && i % 2 ? 0.5 : 0)) * dy;
      const v = Array.from({ length: 6 }, (_, k): [number, number] => { const a = ((k + (o.up ? 0.5 : 0)) * Math.PI) / 3; return [cx + Math.cos(a) * R * sx, cy + Math.sin(a) * R]; });
      for (let k = 0; k < 6; k++) {
        let a = v[k], b = v[(k + 1) % 6];
        const key = `${Math.round((a[0] + b[0]) * 2000)},${Math.round((a[1] + b[1]) * 2000)}`;
        if (seen.has(key)) continue;
        seen.add(key);
        // Trim to the outline and the centre line.
        const ok = (p: [number, number]) => f(p[0], p[1]) < 0 && p[0] >= 0;
        if (!ok(a) && !ok(b)) continue;
        const clip = (p: [number, number], q: [number, number]) => { let lo = 0, hi = 1; for (let n = 0; n < 9; n++) { const t = (lo + hi) / 2; if (ok([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t])) lo = t; else hi = t; } return [p[0] + (q[0] - p[0]) * lo, p[1] + (q[1] - p[1]) * lo] as [number, number]; };
        if (!ok(b)) b = clip(a, b);
        else if (!ok(a)) a = clip(b, a);
        const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
        if (l < 0.002) continue;
        const nx = (-(b[1] - a[1]) / l) * (w / 2), ny = ((b[0] - a[0]) / l) * (w / 2), A = c.hit(view, Math.max(0.012, a[0]), a[1], o.only), B = c.hit(view, Math.max(0.012, b[0]), b[1], o.only);
        if (!A || !B) continue;
        const za = A.p[2] - lift * sg, zb = B.p[2] - lift * sg, q = (x: number, y: number, z: number, n: V3) => m.add([Math.max(0, x), y, z], n);
        const F: V3 = [0, 0, -sg];
        const t = [q(a[0] - nx, a[1] - ny, za, F), q(b[0] - nx, b[1] - ny, zb, F), q(b[0] + nx, b[1] + ny, zb, F), q(a[0] + nx, a[1] + ny, za, F)];
        face(m, t[0], t[1], t[2], F, region);
        face(m, t[0], t[2], t[3], F, region);
        for (const s of [1, -1]) {
          const N = nrm([nx * s, ny * s, 0]), g = [q(a[0] + nx * s, a[1] + ny * s, za, N), q(b[0] + nx * s, b[1] + ny * s, zb, N), q(b[0] + nx * s, b[1] + ny * s, zb + h * sg, N), q(a[0] + nx * s, a[1] + ny * s, za + h * sg, N)];
          face(m, g[0], g[1], g[2], N, region);
          face(m, g[0], g[2], g[3], N, region);
        }
      }
    }
}

/**
 * A panel lying on the skin: the outline filled in, its face `lift` above the skin (negative: sunk) and its edge going `t` deep.
 * `normal` lifts it along the skin's normal instead of along the view.
 */
export function slab(c: Car, region: string, view: View, pts: Pt[], o: { lift?: number; t?: number; only?: string; wall?: string; single?: boolean; res?: number; normal?: boolean } = {}) {
  const lift = o.lift ?? 0.004, t = o.t ?? 0.01, res = o.res ?? 0.05, m = o.single ? c.single : c.parts, ax = AX[view], poly: [number, number][] = [];
  const raw = outline(pts);
  raw.forEach((a, i) => { const b = raw[(i + 1) % raw.length], k = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / res)); for (let j = 0; j < k; j++) poly.push([a[0] + ((b[0] - a[0]) * j) / k, a[1] + ((b[1] - a[1]) * j) / k]); });
  const xi = view === 'top' || view === 'side' ? 1 : 0;
  const at = (a: number, b: number, d: number) => {
    const q: [number, number] = [a, b], sx = view === 'side' ? 1 : Math.sign(q[xi]) || 1;
    if (view !== 'side') q[xi] = Math.abs(q[xi]);
    const h = c.hit(view, q[0], q[1], o.only);
    if (!h) return null;
    const dir = o.normal ? h.n : ax, p = addv(h.p, dir, d);
    return { p: [p[0] * sx, p[1], p[2]] as V3, n: [h.n[0] * sx, h.n[1], h.n[2]] as V3 };
  };
  const tri = THREE.ShapeUtils.triangulateShape(poly.map((p) => new THREE.Vector2(...p)), []), ids = new Map<string, number>();
  const vert = (p: [number, number]) => {
    const k = `${p[0].toFixed(5)},${p[1].toFixed(5)}`;
    let i = ids.get(k);
    if (i === undefined) {
      const h = at(p[0], p[1], lift);
      if (!h) return -1;
      ids.set(k, (i = m.add(h.p, h.n)));
    }
    return i;
  };
  const go = (a: [number, number], b: [number, number], d: [number, number], n: number) => {
    const L = [Math.hypot(a[0] - b[0], a[1] - b[1]), Math.hypot(b[0] - d[0], b[1] - d[1]), Math.hypot(d[0] - a[0], d[1] - a[1])], M = Math.max(...L);
    if (n < 8 && M > res * 1.05) {
      const i = L.indexOf(M), [p, q, r] = i === 0 ? [a, b, d] : i === 1 ? [b, d, a] : [d, a, b], h: [number, number] = [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2];
      go(p, h, r, n + 1);
      go(h, q, r, n + 1);
      return;
    }
    const v = [vert(a), vert(b), vert(d)];
    if (v.some((i) => i < 0)) return;
    face(m, v[0], v[1], v[2], m.N(v[0]), region);
  };
  for (const [a, b, d] of tri) go(poly[a], poly[b], poly[d], 0);
  const area = poly.reduce((a, p, i) => { const q = poly[(i + 1) % poly.length]; return a + p[0] * q[1] - q[0] * p[1]; }, 0);
  poly.forEach((a, i) => {
    const b = poly[(i + 1) % poly.length], A = at(a[0], a[1], lift), B = at(b[0], b[1], lift), C = at(b[0], b[1], lift - t), D = at(a[0], a[1], lift - t);
    if (!A || !B || !C || !D) return;
    const e = [b[0] - a[0], b[1] - a[1]], s = area > 0 ? 1 : -1, w = [e[1] * s, -e[0] * s];
    const n = nrm(view === 'side' ? [0, w[1], w[0]] : view === 'top' ? [w[1], 0, w[0]] : [w[0], w[1], 0]);
    const v = [A, B, C, D].map((p) => m.add(p.p, n));
    face(m, v[0], v[1], v[2], n, o.wall ?? region);
    face(m, v[0], v[2], v[3], n, o.wall ?? region);
  });
}

/**
 * Skin over a row of closed rings (each the same number of points, in the same order), smooth except where the surface
 * turns by more than `sharp` degrees. Ends are closed. `core`: a point inside, seen by the whole surface (rings that lie close or slant).
 */
export function loft(c: Car, region: string, rings: V3[][], o: { sharp?: number; single?: boolean; open?: boolean; caps?: string; core?: V3 } = {}) {
  const N = rings[0].length, tris: { v: V3[]; n: V3; r: string }[] = [];
  const mid: V3[] = rings.map((r) => r.reduce((a, p) => addv(a, p, 1 / N), [0, 0, 0] as V3));
  const put = (a: V3, b: V3, d: V3, away: V3, r: string) => {
    let n = cross(addv(b, a, -1), addv(d, a, -1));
    if (Math.hypot(...n) < 1e-9) return;
    n = nrm(n);
    const q = addv([(a[0] + b[0] + d[0]) / 3, (a[1] + b[1] + d[1]) / 3, (a[2] + b[2] + d[2]) / 3], away, -1);
    if (n[0] * q[0] + n[1] * q[1] + n[2] * q[2] < 0) tris.push({ v: [a, d, b], n: [-n[0], -n[1], -n[2]], r });
    else tris.push({ v: [a, b, d], n, r });
  };
  for (let i = 0; i < rings.length - 1; i++)
    for (let k = 0; k < N; k++) {
      const a = rings[i][k], b = rings[i][(k + 1) % N], d = rings[i + 1][(k + 1) % N], e = rings[i + 1][k], w = o.core ?? addv(mid[i], addv(mid[i + 1], mid[i], -1), 0.5);
      put(a, b, d, w, region);
      put(a, d, e, w, region);
    }
  if (!o.open)
    for (const [i, j] of [[0, 1], [rings.length - 1, rings.length - 2]]) for (let k = 0; k < N; k++) put(mid[i], rings[i][k], rings[i][(k + 1) % N], o.core ?? mid[j], i ? region : (o.caps ?? region));
  const key = (p: V3) => p.map((v) => Math.round(v * 2e4)).join(), at = new Map<string, V3[]>(), cs = Math.cos(((o.sharp ?? 40) * Math.PI) / 180);
  for (const t of tris) for (const p of t.v) { const k = key(p); (at.get(k) ?? at.set(k, []).get(k)!).push(t.n); }
  const m = o.single ? c.single : c.parts;
  for (const t of tris) {
    const v = t.v.map((p) => { let n: V3 = [0, 0, 0]; for (const q of at.get(key(p))!) if (q[0] * t.n[0] + q[1] * t.n[1] + q[2] * t.n[2] > cs) n = addv(n, q); return m.add(p, nrm(n)); });
    m.tri(v[0], v[1], v[2], t.r);
  }
}

/** Door mirror drawn from its front view: shell outline [x, y] at the glass (s), bulging forwards by `d` to a smaller nose. */
export function mirror(c: Car, pts: [number, number][], s: number, d: number, o: { shell?: string; low?: string; split?: number; foot?: V3[]; footR?: number; ind?: [number, number][]; sweep?: number; r?: number } = {}) {
  const P = outline(pts.map((p) => [p[0], p[1], o.r ?? 0.02] as Pt)), cx = P.reduce((a, p) => a + p[0], 0) / P.length, cy = P.reduce((a, p) => a + p[1], 0) / P.length, sw = o.sweep ?? 0.03;
  const rings = [[0, 0.93], [0.06, 1], [0.35, 0.98], [0.62, 0.88], [0.82, 0.7], [0.95, 0.42], [1, 0.12]].map(([t, k]) => P.map(([x, y]): V3 => [cx + (x - cx) * k, cy + (y - cy) * k - (1 - k) * 0.004, s - d * t + ((x - cx) * k * sw) / 0.1]));
  loft(c, o.shell ?? 'paint', rings, { sharp: 50, caps: 'housing', core: [cx, cy, s - d * 0.35] });
  if (o.low !== undefined) {
    const y1 = cy - (o.split ?? 0.02), low = rings.map((r) => r.map((p): V3 => [cx + (p[0] - cx) * 1.012, Math.min(y1, cy + (p[1] - cy) * 1.02), p[2]]));
    loft(c, o.low, low, { sharp: 50, core: [cx, y1 - 0.004, s - d * 0.35] });
  }
  const g = P.map(([x, y]): V3 => [cx + (x - cx) * 0.86, cy + (y - cy) * 0.84, s + 0.002 + ((x - cx) * sw) / 0.1]);
  loft(c, 'mirror', [g.map((p): V3 => [p[0], p[1], p[2] + 0.004]), g], { sharp: 30 });
  if (o.foot) c.tube(o.low ?? 'trim', o.foot, o.footR ?? 0.018, { seg: 8, n: 8 });
  if (o.ind) {
    // Lies on the shell: how far out a point is (as a share of the outline in that direction) tells which ring it is on.
    const prof = [[0.35, 0.98], [0.62, 0.88], [0.82, 0.7], [0.95, 0.42], [1, 0.12]];
    const out = (x: number, y: number) => {
      const a = Math.atan2(y - cy, x - cx), r = Math.hypot(x - cx, y - cy);
      let R = 1e-6;
      P.forEach((p, i) => { const q = P[(i + 1) % P.length], ex = q[0] - p[0], ey = q[1] - p[1], den = Math.cos(a) * ey - Math.sin(a) * ex; if (Math.abs(den) < 1e-9) return; const u = ((p[0] - cx) * ey - (p[1] - cy) * ex) / den, v = ((p[0] - cx) * Math.sin(a) - (p[1] - cy) * Math.cos(a)) / den; if (u > R && v >= 0 && v <= 1) R = u; });
      return r / R;
    };
    c.tube('ind@near', o.ind.map(([x, y]): V3 => { const k = Math.min(0.98, Math.max(0.12, out(x, y))), i = Math.max(1, prof.findIndex((p) => p[1] <= k)), [t0, k0] = prof[i - 1], [t1, k1] = prof[i]; return [x, y, s - d * (t0 + ((t1 - t0) * (k0 - k)) / (k0 - k1)) + ((x - cx) * sw) / 0.1 - 0.001]; }), 0.005, { seg: 6, n: 10 });
  }
}

/** Window like Car.window, with walls that `lining` leaves alone (it would shift each one sideways into the opening). */
export function glaze(c: Car, on: string, view: View, pts: Pt[], o: { seal?: number; glass?: string; to?: string; depth?: number; facing?: number } = {}) {
  const f = inside(pts), seal = o.seal ?? 0.014, facing = o.facing ?? 0.1, to = o.to ?? 'rubber';
  if (seal > 0) c.cut(on, { view, shape: f, to, res: 0.012, facing });
  c.cut(on, { view, shape: (a, b) => f(a, b) + seal, to: o.glass ?? 'glass', from: seal > 0 ? [to] : undefined, res: 0.012, depth: o.depth ?? 0.004, wall: 'housing@near', facing });
}

/** Pull handle in the door skin's colour over a scooped cup; `l` long, `h` high. */
export function handle(c: Car, on: string, s: number, y: number, o: { l?: number; h?: number; region?: string; cup?: number; tilt?: number } = {}) {
  const l = o.l ?? 0.2, h = o.h ?? 0.028, r = o.cup ?? 0.036, sl = o.tilt ?? 0;
  const cs = s - l * 0.08;
  // Hits first: they read the solid's field, which cuts do not change.
  c.cut(on, { view: 'side', shape: (a, b) => (Math.hypot((a - cs) / 1.7, b - y - sl * (a - s)) - r) * 0.8, to: 'gap', depth: 0.004, wall: 'paint@near', res: 0.007, from: ['paint'] });
  const rings: V3[][] = [];
  for (const [t, k, out] of [[-0.5, 0.5, 0.002], [-0.47, 0.85, 0.012], [-0.4, 1, 0.022], [-0.2, 1, 0.029], [0.1, 1, 0.031], [0.35, 1, 0.026], [0.46, 0.85, 0.014], [0.5, 0.5, 0.002]]) {
    const a = s + t * l, yy = y + sl * t * l, p = c.hit('side', a, yy, on)!, e = Math.atan2(p.n[1], p.n[0]), H = (h / 2) * k, inn = Math.abs(t) > 0.42 ? -0.006 : out - 0.014;
    const q = (u: number, v: number): V3 => [p.p[0] + u * Math.cos(e) - v * Math.sin(e), yy + u * Math.sin(e) + v * Math.cos(e), a];
    rings.push([q(inn, -H), q(out - 0.004, -H), q(out, -H * 0.55), q(out + 0.001, 0), q(out, H * 0.55), q(out - 0.004, H), q(inn, H)]);
  }
  loft(c, `${o.region ?? 'paint'}@near`, rings, { sharp: 60 });
}

/** Flat dark underside panels (plain plates: no rounding to pay for) and the tailpipes in the car's meta. */
export function belly(c: Car, plates: { y: number; from: number; to: number; half: number }[], o: { pipe?: number; tip?: string; len?: number; flat?: number } = {}) {
  for (const p of plates) {
    const m = c.single, v = [[p.half, p.from], [-p.half, p.from], [-p.half, p.to], [p.half, p.to]].map(([x, s]) => m.add([x, p.y, s], [0, -1, 0]));
    face(m, v[0], v[1], v[2], [0, -1, 0], 'under');
    face(m, v[0], v[2], v[3], [0, -1, 0], 'under');
  }
  const r = o.pipe ?? 0.03, len = o.len ?? 0.16, k = o.flat ?? 1;
  for (const e of c.meta.exhaust) {
    const ring = (q: number, s: number): V3[] => Array.from({ length: 24 }, (_, i) => { const a = (i / 24) * Math.PI * 2; return [e[0] + Math.cos(a) * q * k, e[1] + Math.sin(a) * q, s]; });
    loft(c, o.tip ?? 'exhaust', [ring(r, e[2] - len), ring(r, e[2] - 0.003), ring(r * 0.97, e[2])], { single: true, open: true });
    // Rolled mouth, then the inside of the pipe facing its own axis.
    const m = c.single, R = [ring(r * 0.97, e[2]), ring(r * 0.88, e[2] - 0.001), ring(r * 0.86, e[2] - 0.06)];
    for (let j = 0; j < 2; j++) for (let i = 0; i < 24; i++) {
      const q = [R[j][i], R[j][(i + 1) % 24], R[j + 1][(i + 1) % 24], R[j + 1][i]], a = ((i + 0.5) / 12) * Math.PI, n: V3 = j ? [-Math.cos(a), -Math.sin(a), 0] : [0, 0, 1], w = q.map((p) => m.add(p, n));
      face(m, w[0], w[1], w[2], n, j ? 'dark' : (o.tip ?? 'exhaust'));
      face(m, w[0], w[2], w[3], n, j ? 'dark' : (o.tip ?? 'exhaust'));
    }
    const d = R[2].map((p) => m.add(p, [0, 0, 1])), z = m.add([e[0], e[1], e[2] - 0.06], [0, 0, 1]);
    for (let i = 0; i < 24; i++) face(m, z, d[i], d[(i + 1) % 24], [0, 0, 1], 'soot');
  }
}
/** Loft whose cross-section [out, y] is carried along a path of [x, s]: lips, sills, skirts (left half). */
export function run(c: Car, region: string, path: [number, number][], sec: (t: number) => [number, number][], o: { sharp?: number; dir?: (t: number) => [number, number] } = {}) {
  const n = path.length;
  loft(c, region, path.map(([x, s], i) => {
    const a = path[Math.max(0, i - 1)], b = path[Math.min(n - 1, i + 1)], l = Math.hypot(b[0] - a[0], b[1] - a[1]), t = i / (n - 1);
    // Outward: to the left of travel from the centre line round to the flank.
    let d: [number, number] = [(b[1] - a[1]) / l, -(b[0] - a[0]) / l];
    if (i === 0 && x < 1e-6) d = [0, d[1] < 0 ? -1 : 1];
    if (o.dir) d = o.dir(t);
    return sec(t).map(([u, y]): V3 => [Math.max(0, x + d[0] * u), y, s + d[1] * u]);
  }), { sharp: o.sharp ?? 35 });
}

export interface Cockpit {
  /** Front seats: half-spacing, hip point (s, y), width, back height; `lean` radians. */
  x: number; s: number; hip: number; w?: number; h?: number; lean?: number;
  /** Rear bench or buckets: s and hip height, back height, half-spacing. */
  rear?: { s: number; hip: number; h: number; x: number; w: number; lean?: number };
  floor: number; half: number; to: number; back: number;
  /** Dashboard: rear edge, top height, front edge. */
  dash: { s: number; y: number; to: number; half: number };
  steer: V3; steerR?: number; flat?: boolean;
  console?: { y: number; from: number; to: number; w: number };
  /** Cushion thickness (m). */
  th?: number;
}
/** Sports cabin: bucket seats, wrapped dashboard with a binnacle, console, flat-bottomed wheel, floor. */
export function cockpit(c: Car, o: Cockpit) {
  const bucket = (x: number, s: number, hip: number, w: number, h: number, lean: number, head: boolean) => {
    const sec = (cx: number, y: number, z: number, k: number, bol: number, th: number, up: V3, fwd: V3): V3[] =>
      [[-0.5, -th], [-0.5, bol * 0.8], [-0.4, bol], [-0.27, 0], [0.27, 0], [0.4, bol], [0.5, bol * 0.8], [0.5, -th], [0.3, -th * 1.5], [-0.3, -th * 1.5]].map(([a, d]): V3 => [cx + a * w * k, y + fwd[1] * d + up[1] * 0, z + fwd[2] * d]);
    // Cushion: rings from the back to the front edge.
    loft(c, 'seat', [[0.2, 0.86, 0.03, 0], [0.05, 0.98, 0.05, -0.005], [-0.15, 1, 0.055, 0.012], [-0.29, 0.96, 0.045, 0.02], [-0.35, 0.86, 0.01, -0.03]].map(([d, k, b, u]) => sec(x, hip - 0.055 + u, s + d, k, b, o.th ?? 0.09, [0, 0, 1], [0, 1, 0])), { sharp: 60 });
    const rows: [number, number, number, number][] = [[-0.08, 0.9, 0.03, 0.07], [0.12, 1, 0.075, 0.07], [0.4, 1.02, 0.08, 0.065], [0.66, 0.96, 0.06, 0.055], [0.8, 0.8, 0.03, 0.045]];
    if (head) rows.push([0.86, 0.5, 0.015, 0.045], [0.97, 0.54, 0.012, 0.045], [1.06, 0.48, 0.008, 0.035]);
    else rows.push([0.86, 0.55, 0.0, 0.02]);
    loft(c, 'seat', rows.map(([t, k, b, th]) => sec(x, hip + t * h * Math.cos(lean), s + 0.15 + t * h * Math.sin(lean), k, b, th, [0, 1, 0], [0, Math.sin(lean), -Math.cos(lean)])), { sharp: 60 });
  };
  bucket(o.x, o.s, o.hip, o.w ?? 0.5, o.h ?? 0.68, o.lean ?? 0.36, true);
  if (o.rear) bucket(o.rear.x, o.rear.s, o.rear.hip, o.rear.w, o.rear.h, o.rear.lean ?? 0.4, false);
  // Dashboard: one section [s, y] carried across, dipping either side of the binnacle.
  const d = o.dash, across = [-1, -0.92, -0.72, -0.5, -0.2, 0, 0.2, 0.5, 0.75, 0.92, 1];
  loft(c, 'dash', across.map((u): V3[] => {
    const e = Math.abs(u) > 0.95 ? 0.05 : 0, z = d.s + 0.03 * Math.abs(u) ** 3 + e * 0.4, x = u * d.half;
    return [[x, d.y - 0.42, d.to], [x, d.y - 0.02, d.to], [x, d.y + 0.004 - e * 0.2, d.to + (z - d.to) * 0.45], [x, d.y - 0.006 - e * 0.2, z - 0.1], [x, d.y - 0.03, z - 0.035], [x, d.y - 0.075, z], [x, d.y - 0.14, z - 0.03], [x, d.y - 0.18, z - 0.015], [x, d.y - 0.3, z - 0.1], [x, d.y - 0.42, z - 0.16]];
  }), { sharp: 45, single: true });
  const [x, y, s] = o.steer, r = o.steerR ?? 0.18;
  // Binnacle hood over the driver's instruments.
  loft(c, 'dash', [[d.s - 0.26, 0.6, 0.02], [d.s - 0.16, 0.95, 0.055], [d.s - 0.05, 1, 0.062], [d.s - 0.02, 0.97, 0.056]].map(([z, k, h]): V3[] => [[-0.19, -0.05], [-0.18, 0.5], [-0.12, 0.95], [0, 1.08], [0.12, 0.95], [0.18, 0.5], [0.19, -0.05]].map(([a, b]): V3 => [x + a * k, d.y - 0.03 + b * h * 1.25, z])), { sharp: 50, single: true, caps: 'dash' });
  const tl = 0.4, U: V3 = [0, Math.cos(tl), -Math.sin(tl)];
  const at = (a: number, q: number): V3 => { const v = Math.sin(a) * q, w = o.flat ? Math.max(v, -r * 0.8) : v; return [x + Math.cos(a) * q, y + w * U[1], s + w * U[2]]; };
  c.tube('dash', Array.from({ length: 20 }, (_, i) => at((i / 20) * Math.PI * 2, r)), 0.015, { closed: true, n: 32, seg: 6, single: true });
  for (const a of [0.05, Math.PI - 0.05, -Math.PI / 2]) c.rod('dark', at(a, 0.03), at(a, r * 0.95), 0.011, { seg: 5, single: true });
  c.ball('dash', 0.055, 0.045, 0.03, [x, y, s], { single: true, seg: 12, look: [0, 0.4, 0.92] });
  c.rod('dash', [x, y, s], [x, y - 0.1, s - 0.28], 0.032, { seg: 7, single: true });
  if (o.console) { const k = o.console; loft(c, 'dash', [k.from, k.from + 0.05, (k.from + k.to) / 2, k.to].map((z, i): V3[] => { const w = k.w / 2, h = k.y - (i === 2 ? 0.03 : i === 0 ? -0.05 : 0); return [[-w, o.floor, z], [-w, h - 0.03, z], [-w * 0.8, h, z], [w * 0.8, h, z], [w, h - 0.03, z], [w, o.floor, z]]; }), { sharp: 40, single: true }); }
  const m = c.single, v = [[o.half, o.to], [-o.half, o.to], [-o.half, o.back], [o.half, o.back]].map(([a, b]) => m.add([a, o.floor, b], [0, 1, 0]));
  face(m, v[0], v[1], v[2], [0, 1, 0], 'under');
  face(m, v[0], v[2], v[3], [0, 1, 0], 'under');
}

/** Car.crease under a shorter name. */
export const press = (c: Car, on: string, view: View, line: [number, number][], o: { from?: string[]; facing?: number; fade?: number } = {}) => c.crease(on, view, line, o);

/** Outline of a fuel flap on one side only (`side` 1: car's left, -1: right). */
export function flap(c: Car, on: string, s: number, y: number, rs: number, ry: number, side: 1 | -1) {
  const p: V3[] = [];
  for (let i = 0; i < 28; i++) { const a = (i / 28) * Math.PI * 2, h = c.hit('side', s + rs * Math.cos(a), y + ry * Math.sin(a), on); if (h) p.push([(h.p[0] - 0.0012) * side, h.p[1], h.p[2]]); }
  c.tube('gap@near', p, 0.0022, { closed: true, n: 40, seg: 4, single: true });
}
