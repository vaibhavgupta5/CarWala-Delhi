/** Helpers for the ladder-frame SUVs (fortuner, thar, shera): swept rails and steps, honeycomb inserts, door grips. */
import * as THREE from 'three';
import type { Car } from './parts.ts';
import type { Wheel } from '../../src/cars/baked.ts';
import { addv, cross, nrm, outline, inside, type Pt, type V3, type View } from './engine.ts';

export const smooth = (a: number, b: number, t: number) => {
  const u = Math.max(0, Math.min(1, (t - a) / (b - a)));
  return u * u * (3 - 2 * u);
};

/**
 * A constant section swept along a path: rails, steps, bars. `prof` is a closed outline of [across, up];
 * across is the direction of travel x `up`. Flat facets keep their edges where they turn more than 40 degrees.
 */
export function sweep(c: Car, region: string, path: V3[], prof: Pt[], o: { up?: V3; single?: boolean; scale?: (t: number) => number } = {}) {
  const m = o.single ? c.single : c.parts, up = o.up ?? [0, 1, 0], P = outline(prof), M = P.length;
  let area = 0;
  P.forEach((p, i) => { const q = P[(i + 1) % M]; area += p[0] * q[1] - q[0] * p[1]; });
  if (area < 0) P.reverse();
  const en = P.map((p, i) => { const q = P[(i + 1) % M], l = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1; return [(q[1] - p[1]) / l, -(q[0] - p[0]) / l]; });
  const fr = path.map((p, i) => {
    const t = nrm(addv(path[Math.min(path.length - 1, i + 1)], path[Math.max(0, i - 1)], -1)), r = nrm(cross(t, up)), u = nrm(cross(r, t));
    return { p, t, r, u, k: o.scale ? o.scale(i / (path.length - 1)) : 1 };
  });
  const at = (f: (typeof fr)[0], q: [number, number]) => addv(addv(f.p, f.r, q[0] * f.k), f.u, q[1] * f.k);
  const dir = (f: (typeof fr)[0], n: number[]) => nrm(addv([f.r[0] * n[0], f.r[1] * n[0], f.r[2] * n[0]], f.u, n[1]));
  const tri = (a: number, b: number, d: number) => {
    const g = cross(addv(m.P(b), m.P(a), -1), addv(m.P(d), m.P(a), -1)), n = addv(addv(m.N(a), m.N(b)), m.N(d));
    if (g[0] * n[0] + g[1] * n[1] + g[2] * n[2] >= 0) m.tri(a, b, d, region);
    else m.tri(a, d, b, region);
  };
  for (let j = 0; j < M; j++) {
    const n0 = en[(j + M - 1) % M], n1 = en[j], n2 = en[(j + 1) % M], j2 = (j + 1) % M;
    const s0 = n0[0] * n1[0] + n0[1] * n1[1] > 0.76, s1 = n2[0] * n1[0] + n2[1] * n1[1] > 0.76;
    const na = s0 ? [n0[0] + n1[0], n0[1] + n1[1]] : n1, nb = s1 ? [n2[0] + n1[0], n2[1] + n1[1]] : n1;
    const rows = fr.map((f) => [m.add(at(f, P[j]), dir(f, na)), m.add(at(f, P[j2]), dir(f, nb))]);
    for (let i = 0; i < rows.length - 1; i++) tri(rows[i][0], rows[i][1], rows[i + 1][1]), tri(rows[i][0], rows[i + 1][1], rows[i + 1][0]);
  }
  for (const [f, sg] of [[fr[0], -1], [fr[fr.length - 1], 1]] as const) {
    if (f.k < 0.02) continue;
    const n: V3 = [f.t[0] * sg, f.t[1] * sg, f.t[2] * sg], mid: [number, number] = [0, 0];
    for (const p of P) (mid[0] += p[0] / M), (mid[1] += p[1] / M);
    const c0 = m.add(at(f, mid), n), v = P.map((p) => m.add(at(f, p), n));
    for (let j = 0; j < M; j++) tri(c0, v[j], v[(j + 1) % M]);
  }
}

/** Points on the skin along a path in a view, pushed off it along the normal. */
export function onSkin(c: Car, view: View, pts: Pt[], lift: number, only?: string, step = 0.03): V3[] {
  const raw = outline(pts, false), out: V3[] = [];
  for (let i = 0; i < raw.length - 1; i++) {
    const [a, b] = [raw[i], raw[i + 1]], k = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / step));
    for (let j = i ? 1 : 0; j <= k; j++) {
      const h = c.hit(view, a[0] + ((b[0] - a[0]) * j) / k, a[1] + ((b[1] - a[1]) * j) / k, only);
      if (h) out.push(addv(h.p, h.n, lift));
    }
  }
  return out;
}

/** Honeycomb of thin ribs over an opening: cells w by h, ribs t wide and `rise` deep, their faces `lift` off the uncut skin. */
export function honeycomb(c: Car, region: string, view: 'front' | 'rear', shape: Pt[], w: number, h: number, t: number, o: { lift?: number; rise?: number; inset?: number; only?: string } = {}) {
  const f = inside(shape), poly = outline(shape), xs = poly.map((p) => p[0]), ys = poly.map((p) => p[1]), m = c.parts, sg = view === 'front' ? -1 : 1;
  const x0 = Math.max(0, Math.min(...xs)), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys), N = 8;
  // The skin over the opening, sampled coarsely: ribs need no better.
  const g = Array.from({ length: (N + 1) ** 2 }, (_, i) => c.hit(view, x0 + ((x1 - x0) * (i % (N + 1))) / N, y0 + ((y1 - y0) * Math.floor(i / (N + 1))) / N, o.only)?.p[2] ?? NaN);
  const at = (x: number, y: number) => {
    const u = Math.max(0, Math.min(N - 1e-6, ((x - x0) / (x1 - x0)) * N)), v = Math.max(0, Math.min(N - 1e-6, ((y - y0) / (y1 - y0)) * N)), i = Math.floor(u), j = Math.floor(v), a = u - i, b = v - j;
    const q = (k: number, l: number) => g[(j + l) * (N + 1) + i + k];
    return (q(0, 0) * (1 - a) + q(1, 0) * a) * (1 - b) + (q(0, 1) * (1 - a) + q(1, 1) * a) * b;
  };
  const ok = (a: number, b: number) => a > 0.001 && f(a, b) < -(o.inset ?? 0.004), lift = o.lift ?? -0.03, rise = o.rise ?? 0.01;
  const quad = (p: V3[], n: V3) => {
    const v = p.map((q) => m.add(q, n)), k = cross(addv(p[1], p[0], -1), addv(p[2], p[0], -1));
    if (k[0] * n[0] + k[1] * n[1] + k[2] * n[2] >= 0) m.tri(v[0], v[1], v[2], region), m.tri(v[0], v[2], v[3], region);
    else m.tri(v[0], v[2], v[1], region), m.tri(v[0], v[3], v[2], region);
  };
  const bar = (a: [number, number], b: [number, number]) => {
    let lo = 0, hi = 1;
    const q = (k: number): [number, number] => [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k];
    while (lo < 1 && !ok(...q(lo))) lo += 0.1;
    while (hi > lo && !ok(...q(hi))) hi -= 0.1;
    if (hi - lo < 0.15) return;
    const p = q(lo), r = q(hi), l = Math.hypot(r[0] - p[0], r[1] - p[1]), nx = (-(r[1] - p[1]) / l) * t * 0.5, ny = ((r[0] - p[0]) / l) * t * 0.5;
    const z0 = at(...p) + sg * lift, z1 = at(...r) + sg * lift;
    if (!(Math.abs(z0) < 9 && Math.abs(z1) < 9)) return;
    const A: V3 = [p[0] + nx, p[1] + ny, z0], B: V3 = [r[0] + nx, r[1] + ny, z1], C: V3 = [r[0] - nx, r[1] - ny, z1], D: V3 = [p[0] - nx, p[1] - ny, z0], dn = (v: V3): V3 => [v[0], v[1], v[2] - sg * rise];
    quad([A, B, C, D], [0, 0, sg]);
    const u = nrm([nx, ny, 0]);
    quad([A, B, dn(B), dn(A)], u);
    quad([D, C, dn(C), dn(D)], [-u[0], -u[1], 0]);
  };
  const k = w * 0.28;
  for (let j = 0, y = y0; y < y1 + h; y += h / 2, j++)
    for (let x = x0 - w + (j % 2 ? w - k : 0); x < x1 + w; x += 2 * (w - k)) {
      bar([x - w / 2 + k, y], [x + w / 2 - k, y]);
      bar([x + w / 2 - k, y], [x + w / 2, y + h / 2]);
      bar([x + w / 2 - k, y], [x + w / 2, y - h / 2]);
    }
}

/** Pull handle with drawn-out ends over a scooped cup, as on most cars since 2000. */
export function grip(c: Car, s: number, y: number, o: { w?: number; h?: number; region?: string; only?: string; rise?: number } = {}) {
  const w = o.w ?? 0.24, h = (o.h ?? 0.032) / 2, off = o.rise ?? 0.03, path: V3[] = [];
  const mid = c.hit('side', s, y, o.only);
  if (!mid) return;
  c.ball('gap', 0.005, h * 2.1, w * 0.24, [mid.p[0] - 0.0015, y + 0.002, s], { seg: 12 });
  for (let i = 0; i <= 12; i++) {
    const t = i / 12, q = c.hit('side', s + (t - 0.5) * w, y, o.only)!, k = Math.sin(Math.PI * t) ** 0.45;
    path.push([q.p[0] + off * k - 0.004, y, s + (t - 0.5) * w]);
  }
  // Across the section is up, so its flat faces out.
  sweep(c, o.region ?? 'paint', path, [[-h, -0.007, 0.005], [h, -0.007, 0.005], [h * 0.8, 0.006, 0.006], [-h * 0.8, 0.006, 0.006]], { up: [1, 0, 0], scale: (t) => 0.55 + 0.45 * Math.sin(Math.PI * t) ** 0.5 });
}

/** A plain box of 12 triangles (long ones, that is, not split along rounded edges). */
export const block = (c: Car, region: string, w: number, h: number, d: number, at: V3, single = false) => c.box(region, w, h, d, at, { r: 0, single });

/** One flat sheet seen from above (up = 1) or below (-1), across the car from -x to x, from s0 to s1. */
export function flat(c: Car, region: string, x0: number, x1: number, s0: number, s1: number, y: number, up: 1 | -1, single = true) {
  const m = single ? c.single : c.parts, v = ([[x0, y, s0], [x1, y, s0], [x1, y, s1], [x0, y, s1]] as V3[]).map((p) => m.add(p, [0, up, 0]));
  if (up < 0) m.tri(v[0], v[1], v[2], region), m.tri(v[0], v[2], v[3], region);
  else m.tri(v[0], v[2], v[1], region), m.tri(v[0], v[3], v[2], region);
}

/** An outline's smooth runs as straight pieces of about `step`: plenty for arches, and far fewer triangles. */
export function coarse(pts: Pt[], step = 0.045): Pt[] {
  const o = outline(pts), out: Pt[] = [];
  let d = 1e9;
  o.forEach((p, i) => {
    const a = o[(i + o.length - 1) % o.length], b = o[(i + 1) % o.length], u = [p[0] - a[0], p[1] - a[1]], v = [b[0] - p[0], b[1] - p[1]], lu = Math.hypot(u[0], u[1]), lv = Math.hypot(v[0], v[1]);
    d += lu;
    if (d >= step || (u[0] * v[0] + u[1] * v[1]) / (lu * lv || 1) < 0.94) out.push([p[0], p[1]]), (d = 0);
  });
  return out;
}

export interface Cockpit {
  floor: number;
  /** Dashboard: rear edge (s), top (y), where it meets the screen (s). */
  dash: { s: number; y: number; to: number };
  /** Half-width at the dashboard, and between the door cards. */
  half: number;
  steer: V3;
  steerR?: number;
  /** Rows: s of the hip, its height, seat centres, seat width, back height; a bench where x is 0. */
  rows: { s: number; y: number; x: number; w: number; back?: number; rest?: number }[];
  /** Upright centre screen (as on the big SUVs) or a tall centre stack only. */
  screen?: [number, number];
  /** Rear edge of the load floor. */
  end: number;
}

/** Seats, dashboard, wheel and console, cheap but complete: everything seen through the glass. */
export function cockpit(c: Car, o: Cockpit) {
  const d = o.dash, S = { single: true };
  flat(c, 'dash', -o.half + 0.03, o.half - 0.03, d.to, o.end, o.floor, 1);
  // Dashboard: one section across the car, its roll towards the passengers and the knee panel below.
  const a = d.to, b = d.s, y = d.y;
  sweep(c, 'dash', [[-o.half, 0, 0], [0, 0, 0], [o.half, 0, 0]], [[a, y - 0.03], [a + (b - a) * 0.55, y, 0.05], [b - 0.02, y - 0.03, 0.03], [b, y - 0.09, 0.02], [b - 0.05, y - 0.13], [b - 0.01, y - 0.2, 0.03], [b - 0.1, y - 0.4], [a, y - 0.4]], S);
  sweep(c, 'silver', [[-o.half + 0.05, 0, 0], [o.half - 0.05, 0, 0]], [[b - 0.05, y - 0.135], [b - 0.028, y - 0.135], [b - 0.022, y - 0.15], [b - 0.05, y - 0.15]], S);
  const [sw, sh] = o.screen ?? [0.24, 0.15];
  c.box('housing', sw, sh, 0.025, [0, y - 0.03, b + 0.005], { r: 0, rot: [0.15, 0, 0], ...S });
  c.box('dash', 0.26, 0.3, 0.1, [0, y - 0.28, b - 0.05], { r: 0.02, seg: 1, rot: [0.2, 0, 0], ...S });
  c.box('dash', 0.22, 0.26, 0.85, [0, o.floor + 0.14, b + 0.3], { r: 0.03, seg: 1, ...S });
  c.rod('dash', [0, o.floor + 0.26, b + 0.12], [0, o.floor + 0.36, b + 0.1], 0.018, { seg: 8, ...S });
  c.box('dash', 0.19, 0.08, 0.34, [0, o.floor + 0.31, b + 0.55], { r: 0.03, seg: 1, ...S });
  // Binnacle, column, wheel.
  const [x, wy, s] = o.steer, r = o.steerR ?? 0.185, u: V3 = [0, 0.92, -0.4];
  c.box('dash', 0.36, 0.09, 0.15, [x, y + 0.01, b - 0.1], { r: 0.035, seg: 1, ...S });
  const at = (t: number, q: number): V3 => [x + Math.cos(t) * q, wy + Math.sin(t) * q * u[1], s + Math.sin(t) * q * u[2]];
  c.tube('dash', Array.from({ length: 14 }, (_, i) => at((i / 14) * Math.PI * 2, r)), 0.0145, { closed: true, n: 26, seg: 5, ...S });
  for (const t of [0.1, Math.PI - 0.1, -Math.PI / 2]) c.rod('silver', at(t, 0.05), at(t, r), 0.012, { seg: 5, ...S });
  c.ball('dash', 0.065, 0.055, 0.03, [x, wy, s], { look: [0, 0.4, 0.92], seg: 12, ...S });
  c.rod('dash', [x, wy, s], [x, wy - 0.13, s - 0.28], 0.032, { seg: 8, ...S });
  for (const q of o.rows) {
    const h = q.back ?? 0.6, k = { single: q.x === 0 }, rest = q.rest ?? (q.x === 0 ? q.w * 0.3 : 0);
    c.box('seat', q.w, 0.15, 0.5, [q.x, q.y - 0.09, q.s - 0.06], { r: 0.05, seg: 1, rot: [-0.14, 0, 0], ...k });
    c.box('seat', q.w * 0.94, h, 0.14, [q.x, q.y + h * 0.42, q.s + 0.24], { r: 0.055, seg: 1, rot: [-0.28, 0, 0], ...k });
    c.box('seat', 0.26, 0.17, 0.085, [q.x + rest, q.y + h * 0.99, q.s + 0.335], { r: 0.035, seg: 1, rot: [-0.2, 0, 0] });
    block(c, 'soot', q.w * 0.8, q.y - 0.16 - o.floor, 0.34, [q.x, (q.y - 0.16 + o.floor) / 2, q.s - 0.05], q.x === 0);
  }
}

/** Tailpipe with its bore, and the pipe leading to it. */
export function pipe(c: Car, e: V3, r: number, tip = 'exhaust') {
  c.rod('liner', [e[0], e[1], e[2] - 0.02], [e[0] * 0.95, e[1] + 0.03, e[2] - 0.5], r * 0.9, { seg: 10, single: true, open: true });
  c.lathe(tip, e, [0, -0.04, 1], [[r * 0.84, -0.05], [r * 0.86, 0], [r, 0.001], [r, -0.12]], { seg: 16, single: true });
  c.lathe('soot', [e[0], e[1], e[2] - 0.03], [0, 0, 1], [[0, 0], [r * 0.88, 0]], { seg: 12, single: true });
}

/** Wheel arch like Car.arch, its liner built from even patches (few triangles, no slivers). */
export function wheelhouse(c: Car, on: string | string[], shape: Pt[], inner: number, low = 0.4) {
  const o = coarse(shape, 0.055), f = inside(o), m = c.parts;
  for (const n of typeof on === 'string' ? [on] : on) c.cut(n, { view: 'side', shape: f, to: null, facing: -2, where: (p) => p[0] > inner, res: 0.02 });
  const q = o.filter((p) => p[1] >= low).map((p): [number, number] => [p[0], p[1]]).sort((a, b) => a[0] - b[0]);
  q.unshift([q[0][0], low]);
  q.push([q[q.length - 1][0], low]);
  const mid = (q[0][0] + q[q.length - 1][0]) / 2, top = Math.max(...q.map((p) => p[1]));
  for (let i = 0; i < q.length - 1; i++) {
    const [a, b] = [q[i], q[i + 1]];
    // Tunnel.
    const n = nrm([0, low - (a[1] + b[1]) / 2 - 0.02, mid - (a[0] + b[0]) / 2]), xo = (p: Pt) => { const h = c.hit('side', p[0], p[1] + 0.012); return h && h.p[0] > inner ? h.p[0] + 0.011 : c.meta.W / 2 - 0.07; };
    if (Math.hypot(b[0] - a[0], b[1] - a[1]) > 1e-4) {
      const A = xo(a), B = xo(b), v = ([[A, a[1], a[0]], [B, b[1], b[0]], [inner, b[1], b[0]], [inner, a[1], a[0]]] as V3[]).map((p) => m.add(p, n)), g = cross(addv(m.P(v[1]), m.P(v[0]), -1), addv(m.P(v[2]), m.P(v[0]), -1));
      const ok = g[1] * n[1] + g[2] * n[2] >= 0;
      m.tri(v[0], v[ok ? 1 : 2], v[ok ? 2 : 1], 'liner');
      m.tri(v[0], v[ok ? 2 : 3], v[ok ? 3 : 2], 'liner');
    }
    // Inner wall, column by column.
    if (b[0] - a[0] > 1e-4) {
      const v = ([[inner, low, a[0]], [inner, low, b[0]], [inner, b[1], b[0]], [inner, a[1], a[0]]] as V3[]).map((p) => m.add(p, [1, 0, 0]));
      m.tri(v[0], v[2], v[1], 'liner');
      m.tri(v[0], v[3], v[2], 'liner');
    }
  }
  void top;
}

/** Projector lamp of few triangles: dark collar, bright ring, glass that lights up. */
export function eye(c: Car, at: V3, r: number, look: V3 = [0, 0, -1], o: { collar?: string; ring?: string } = {}) {
  c.lathe(o.collar ?? 'housing', at, look, [[r * 1.02, -r * 0.4], [r * 1.06, r * 0.02], [r * 1.45, r * 0.12], [r * 1.5, -r * 0.8]], { seg: 20 });
  c.lathe(o.ring ?? 'chrome', at, look, [[r * 0.9, r * 0.02], [r * 1.0, r * 0.12], [r * 1.12, r * 0.06]], { seg: 20 });
  c.lathe('head', at, look, [[0, r * 0.38], [r * 0.4, r * 0.32], [r * 0.75, r * 0.15], [r * 0.95, -r * 0.1]], { seg: 18 });
}

/** A ring laid on the skin (the place of a badge): half an ellipse, mirrored. */
export function ring(c: Car, view: 'front' | 'rear', y: number, rx: number, ry: number, w = 0.012, region = 'chrome') {
  const p = onSkin(c, view, Array.from({ length: 13 }, (_, i): Pt => [Math.sin((i / 12) * Math.PI) * rx + 1e-5, y - Math.cos((i / 12) * Math.PI) * ry]), 0, undefined, 1);
  sweep(c, region, p, [[-0.004, -w / 2], [0.005, -w / 2, 0.003], [0.005, w / 2, 0.003], [-0.004, w / 2]].map(([a, b, r]) => [b, a, r] as unknown as Pt), { up: view === 'front' ? [0, 0, -1] : [0, 0, 1] });
}

/**
 * A sheet through rows of points (every row alike), smooth except along the listed columns.
 * `away` tells its outer side.
 */
export function loft(c: Car, region: string, rows: V3[][], o: { sharp?: number[]; away?: V3; single?: boolean } = {}) {
  const m = o.single ? c.single : c.parts, M = rows[0].length, cuts = [0, ...(o.sharp ?? []), M - 1], away = o.away ?? [1, 0.3, 0];
  const fn = (i: number, k: number): V3 => {
    const a = rows[i][k], b = rows[i + 1][k], d = rows[i][k + 1], e = rows[i + 1][k + 1];
    return nrm(cross(addv(e, a, -1), addv(d, b, -1)));
  };
  let sum = 0;
  for (let i = 0; i < rows.length - 1; i++) for (let k = 0; k < M - 1; k++) { const n = fn(i, k); sum += n[0] * away[0] + n[1] * away[1] + n[2] * away[2]; }
  const sg = sum >= 0 ? 1 : -1;
  for (let q = 0; q < cuts.length - 1; q++) {
    const [k0, k1] = [cuts[q], cuts[q + 1]];
    const id = rows.map((r, i) => Array.from({ length: k1 - k0 + 1 }, (_, u) => {
      const k = k0 + u;
      let n: V3 = [0, 0, 0];
      for (const a of [i - 1, i]) for (const b of [k - 1, k]) if (a >= 0 && a < rows.length - 1 && b >= k0 && b < k1) n = addv(n, fn(a, b));
      return m.add(r[k], nrm([n[0] * sg, n[1] * sg, n[2] * sg]));
    }));
    for (let i = 0; i < rows.length - 1; i++) for (let u = 0; u < k1 - k0; u++) {
      const [a, b, d, e] = [id[i][u], id[i + 1][u], id[i][u + 1], id[i + 1][u + 1]];
      if (sg > 0) m.tri(a, b, e, region), m.tri(a, e, d, region);
      else m.tri(a, e, b, region), m.tri(a, d, e, region);
    }
  }
}

/** n points spread evenly along an open outline. */
export function spread(pts: Pt[], n: number): [number, number][] {
  const o = outline(pts, false), l = [0];
  for (let i = 1; i < o.length; i++) l.push(l[i - 1] + Math.hypot(o[i][0] - o[i - 1][0], o[i][1] - o[i - 1][1]));
  return Array.from({ length: n }, (_, k) => {
    const d = (l[l.length - 1] * k) / (n - 1);
    let i = 1;
    while (i < l.length - 1 && l[i] < d) i++;
    const t = (d - l[i - 1]) / (l[i] - l[i - 1] || 1);
    return [o[i - 1][0] + (o[i][0] - o[i - 1][0]) * t, o[i - 1][1] + (o[i][1] - o[i - 1][1]) * t];
  });
}

/** Separate wheel-arch flare between two outlines (side view): section of [from outer 0 to inner 1, x]. */
export function flare(c: Car, outer: Pt[], inner: Pt[], sec: [number, number][], sharp: number[], n = 26, region = 'trim', bend: (t: number) => number = () => 0) {
  const a = spread(outer, n), b = spread(inner, n);
  const rows = a.map((p, i) => sec.map(([k, x], j): V3 => [x + (j && j < sec.length - 1 ? bend(i / (n - 1)) : 0), p[1] + (b[i][1] - p[1]) * k, p[0] + (b[i][0] - p[0]) * k]));
  loft(c, region, rows, { sharp });
}

/** Drops the skin of one solid where it lies inside others. */
export function bury(c: Car, name: string, others: string[], by = 0.004, where: (p: V3) => boolean = () => true) {
  const m = c.get(name), F = c.solids.filter((q) => others.includes(q.o.name)).map((q) => q.F), t: number[] = [], r: string[] = [];
  const inn = Array.from({ length: m.count }, (_, i) => { const p = m.P(i); return where(p) && F.some((f) => f(p[0], p[1], p[2]) < -by); });
  for (let i = 0; i < m.r.length; i++) {
    const v = [m.t[i * 3], m.t[i * 3 + 1], m.t[i * 3 + 2]];
    if (v.every((k) => inn[k])) continue;
    t.push(...v);
    r.push(m.r[i]);
  }
  m.t = t;
  m.r = r;
}

/** The spare on the tailgate, drawn from the car's own wheel: tyre radius r, its middle at `at`, facing back. */
export function spare(c: Car, at: V3, r: number, w: Wheel, o: { face?: string; dark?: string } = {}) {
  const R = r * w.rim, h = w.width / 2, look: V3 = [0, 0, 1], S = { single: true }, rad = Math.PI / 180;
  c.lathe('rubber', at, look, [[R * 0.99, h * 0.86], [R + (r - R) * 0.35, h], [R + (r - R) * 0.7, h * 1.02], [r - 0.02, h * 0.94], [r - 0.004, h * 0.8], [r, h * 0.62]], { seg: 44, ...S });
  // Tread: ribs with dark grooves between them.
  const g = 0.009, Y = [0.62, 0.36, 0.3, 0.04, -0.04, -0.3, -0.36, -0.62];
  for (let i = 0; i < 4; i++) c.lathe('rubber@near', at, look, [[r - g, h * Y[i * 2]], [r, h * Y[i * 2]], [r, h * Y[i * 2 + 1]], [r - g, h * Y[i * 2 + 1]]].map((p) => p as [number, number]), { seg: 44, ...S });
  c.lathe('rubber', at, look, [[r - g + 0.001, h * 0.6], [r - g + 0.001, -h * 0.6]], { seg: 30, ...S });
  c.lathe('rubber', at, look, [[r, -h * 0.62], [r - 0.02, -h * 0.94], [R, -h * 0.9], [0.02, -h * 0.7]], { seg: 30, ...S });
  c.lathe(o.face ?? 'silver', at, look, [[R * 0.93, h * 0.8], [R * 0.95, h * 0.88], [R * 1.0, h * 0.99], [R * 1.012, h * 0.86]], { seg: 40, ...S });
  c.lathe(o.dark ?? 'smoke', at, look, [[0, -h * 0.1], [R * 0.8, -h * 0.1], [R * 0.93, h * 0.8]], { seg: 32, ...S });
  const sh = new THREE.Shape(), k = 0.94 * R;
  sh.absarc(0, 0, k, 0, Math.PI * 2, false);
  for (let i = 0; i < w.n; i++) for (const q of w.windows) {
    const P = outline(q.map(([a, d, e]): Pt => { const t = (a + (360 / w.n) * i) * rad; return [Math.sin(t) * d * R, Math.cos(t) * d * R, (e ?? 0.03) * R]; }));
    sh.holes.push(new THREE.Path(P.map((p) => new THREE.Vector2(p[0], p[1]))));
  }
  const d = w.thick ?? 0.022;
  c.geo(new THREE.ExtrudeGeometry(sh, { depth: d, bevelEnabled: false, curveSegments: 28 }), `${o.face ?? 'silver'}@near`, { at: [at[0], at[1], at[2] + h * 0.86 - d], look, ...S });
  c.lathe(o.dark ?? 'smoke', [at[0], at[1], at[2] + h * 0.86], look, [[0, 0.012], [R * 0.1, 0.011], [R * 0.14, 0.004], [R * 0.145, -0.004]], { seg: 20, ...S });
  if (w.nuts) for (let i = 0; i < w.nuts[0]; i++) { const a = (i / w.nuts[0]) * Math.PI * 2, q = w.nuts[1] * R, p: V3 = [at[0] + Math.sin(a) * q, at[1] + Math.cos(a) * q, at[2] + h * 0.86]; c.rod('chrome', p, [p[0], p[1], p[2] + 0.012], 0.0105, { seg: 6, ...S }); }
}

/**
 * Leaves small separate pieces (bolts, badges, wipers, strips no longer than `size` metres) and the
 * running gear under the floor out of the far-away model, where they are smaller than a pixel.
 */
export function nearOnly(c: Car, size = 0.15) {
  for (const m of [c.parts, c.single]) {
    const up = new Map<string, string>(), key = (i: number) => m.P(i).map((v) => Math.round(v * 2e3)).join();
    const root = (k: string): string => { let r = k; while (up.get(r) !== r) r = up.get(r)!; while (up.get(k) !== r) { const n = up.get(k)!; up.set(k, r); k = n; } return r; };
    const K = Array.from({ length: m.count }, (_, i) => { const k = key(i); up.set(k, k); return k; });
    for (let i = 0; i < m.r.length; i++) { const [a, b, d] = [0, 1, 2].map((q) => root(K[m.t[i * 3 + q]])); up.set(b, a); up.set(root(d), root(a)); }
    const box = new Map<string, number[]>();
    for (const v of new Set(m.t)) {
      const r = root(K[v]), p = m.P(v), b = box.get(r) ?? [9, 9, 9, -9, -9, -9];
      for (let q = 0; q < 3; q++) (b[q] = Math.min(b[q], p[q])), (b[q + 3] = Math.max(b[q + 3], p[q]));
      box.set(r, b);
    }
    for (let i = 0; i < m.r.length; i++) {
      const g = m.r[i], b = box.get(root(K[m.t[i * 3]]))!;
      if (g.includes('@') || /^(lens|housing|paint|mesh)/.test(g)) continue;
      const small = Math.hypot(b[3] - b[0], b[4] - b[1], b[5] - b[2]) < size, below = /^(under|rubber|silver)$/.test(g) && b[4] < 0.55 && b[3] < 0.64;
      if (small || below) m.r[i] = g + '@near';
    }
  }
}
