/** Cabin and floor for the compact SUVs (creta, nexon): lighter than common.ts's, with the wide twin screen, console and door cards. */
import type { Car } from './parts.ts';
import { outline, type Pt, type V3 } from './engine.ts';

export interface Inside {
  /** Floor and front hip height, seat rows (s), seat half-spacing. */
  floor: number;
  hip: number;
  rows: [number, number];
  x: number;
  /** Dashboard: rear edge (s), top (y), front edge (s). */
  dash: { s: number; y: number; to: number };
  /** Half-width of the cabin at the seats (inside the wheel arches) and at the dashboard. */
  half: number;
  wide: number;
  steer: V3;
  back?: number;
}

/** One flat face with a given normal; corners in order round it. */
export function sheet(c: Car, region: string, p: [V3, V3, V3, V3], n: V3) {
  const m = c.single, v = p.map((q) => m.add(q, n)), [a, b, d] = p;
  const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], w = [d[0] - a[0], d[1] - a[1], d[2] - a[2]];
  const g = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]], k = g[0] * n[0] + g[1] * n[1] + g[2] * n[2] >= 0;
  const t = k ? [0, 1, 2, 0, 2, 3] : [0, 2, 1, 0, 3, 2];
  m.tri(v[t[0]], v[t[1]], v[t[2]], region);
  m.tri(v[t[3]], v[t[4]], v[t[5]], region);
}

export function inside(c: Car, o: Inside) {
  const back = o.back ?? 0.62, d = o.dash, len = d.s - d.to, [s1, s2] = o.rows;
  const w0 = c.meta.fo + c.meta.wb - 0.485, narrow = c.meta.W / 2 - 0.37;
  sheet(c, 'under', [[-o.half, o.floor, d.to + 0.2], [o.half, o.floor, d.to + 0.2], [o.half, o.floor, w0], [-o.half, o.floor, w0]], [0, 1, 0]);
  sheet(c, 'under', [[-narrow, o.floor, w0], [narrow, o.floor, w0], [narrow, o.floor, s2 + 0.5], [-narrow, o.floor, s2 + 0.5]], [0, 1, 0]);
  // Front seats: cushion, backrest with side bolsters, headrest.
  c.box('seat', 0.5, 0.16, 0.52, [o.x, o.hip - 0.1, s1 - 0.05], { r: 0.055, seg: 1, rot: [-0.12, 0, 0] });
  c.box('seat', 0.46, back, 0.12, [o.x, o.hip + back * 0.42, s1 + 0.24], { r: 0.055, seg: 1, rot: [-0.3, 0, 0] });
  for (const k of [-1, 1]) c.box('seat', 0.09, back * 0.72, 0.17, [o.x + k * 0.2, o.hip + back * 0.34, s1 + 0.19], { r: 0.035, seg: 1, rot: [-0.3, 0, 0] });
  c.box('seat', 0.26, 0.17, 0.1, [o.x, o.hip + back * 0.99, s1 + 0.37], { r: 0.04, seg: 2, rot: [-0.2, 0, 0] });
  // Rear bench, two outer headrests and a small middle one.
  const w = o.half * 1.8;
  c.box('seat', w, 0.16, 0.5, [0, o.hip - 0.06, s2 - 0.05], { r: 0.05, seg: 1, rot: [-0.12, 0, 0], single: true });
  c.box('seat', w, back * 0.98, 0.13, [0, o.hip + 0.04 + back * 0.42, s2 + 0.24], { r: 0.05, seg: 1, rot: [-0.34, 0, 0], single: true });
  c.box('seat', 0.26, 0.15, 0.09, [o.x, o.hip + 0.04 + back * 0.96, s2 + 0.38], { r: 0.035, seg: 1, rot: [-0.25, 0, 0] });
  c.box('seat', 0.2, 0.09, 0.08, [0, o.hip + 0.02 + back * 0.92, s2 + 0.36], { r: 0.03, seg: 1, rot: [-0.25, 0, 0], single: true });
  // Dashboard in two tiers, console, tunnel.
  c.box('dash', o.wide * 2, 0.15, len, [0, d.y - 0.075, (d.s + d.to) / 2], { r: 0.05, seg: 2, single: true });
  c.box('lining', o.wide * 2 - 0.06, 0.1, 0.1, [0, d.y - 0.17, d.s - 0.06], { r: 0.03, seg: 2, single: true });
  c.box('dash', o.half * 2, 0.24, len * 0.7, [0, d.y - 0.31, d.s - len * 0.42], { r: 0.04, single: true });
  c.box('dash', 0.22, 0.34, 0.26, [0, d.y - 0.38, d.s - 0.02], { r: 0.03, single: true });
  c.box('dash', 0.22, 0.2, s1 - d.s + 0.35, [0, o.floor + 0.24, (d.s + s1 + 0.3) / 2], { r: 0.04, single: true });
  c.box('dash', 0.13, 0.22, len, [o.wide + 0.06, d.y - 0.12, (d.s + d.to) / 2 + 0.02], { r: 0.03, seg: 1 });
  // Twin screens in one frame, from the wheel to the middle; vents to its left.
  const [x, y, s] = o.steer, sx = Math.sign(x);
  c.box('gloss', 0.66, 0.135, 0.022, [x * 0.55, d.y + 0.02, d.s - 0.03], { r: 0.01, seg: 1, single: true, rot: [0.15, 0, 0] });
  c.box('gloss', 0.46, 0.03, 0.02, [-sx * 0.36, d.y - 0.1, d.s + 0.004], { r: 0.006, seg: 1, single: true });
  // Wheel: rim, two spokes and a split lower one, boss, column.
  const n: V3 = [0, 0.4, 0.92], u: V3 = [0, 0.92, -0.4], r = 0.182, at = (a: number, q: number): V3 => [x + Math.cos(a) * q, y + Math.sin(a) * q * u[1], s + Math.sin(a) * q * u[2]];
  c.tube('dash', Array.from({ length: 16 }, (_, i) => at((i / 16) * Math.PI * 2, r)), 0.015, { closed: true, n: 30, seg: 6, single: true });
  for (const a of [0, Math.PI, -Math.PI * 0.36, -Math.PI * 0.64]) c.rod('dash', at(a, 0.03), at(a, r), 0.012, { seg: 5, single: true });
  c.ball('dash', 0.066, 0.055, 0.03, [x, y, s], { single: true, look: n, seg: 14 });
  c.rod('dash', [x, y, s], [x, y - 0.12, s - 0.3], 0.035, { seg: 8, single: true });
  // Door cards: armrests front and rear.
  for (const [a, l] of [[s1 - 0.12, 0.62], [s2 - 0.18, 0.5]]) c.box('lining', 0.07, 0.07, l, [o.half + 0.1, o.hip + 0.14, a], { r: 0.025 });
}

/** Smooth inner walls along the doors from y0 up past the belt, the tailgate's inside and a parcel shelf over the boot. */
export function doorCards(c: Car, o: { from: number; to: number; y0: number; y1: (s: number) => number; shelf: V3 }) {
  const N = 9, m = c.parts, v: number[][] = [];
  const x = (s: number, y: number) => Math.min(...['body', 'cab'].map((n) => c.hit('side', s, Math.max(y, n === 'cab' ? 1.02 : 0), n)?.p[0] ?? 9)) - (y > 0.9 ? 0.05 : 0.03);
  for (let i = 0; i <= N; i++) {
    const s = o.from + ((o.to - o.from) * i) / N;
    const y1 = o.y1(s);
    v.push([o.y0, 1.0, y1].map((y) => m.add([x(s, y), y, s], [-1, 0.05, 0])));
  }
  for (let i = 0; i < N; i++) for (let j = 0; j < 2; j++) {
    m.tri(v[i][j], v[i + 1][j + 1], v[i][j + 1], 'dash');
    m.tri(v[i][j], v[i + 1][j], v[i + 1][j + 1], 'dash');
  }
  const [a, b, y] = o.shelf, w = Math.min(x(a, y), x(b, y)) + 0.02;
  sheet(c, 'dash', [[-w, y, a], [w, y, a], [w, y, b], [-w, y, b]], [0, 1, 0]);
}

/** Tailpipe with its last bend, open at the end. */
export function pipe(c: Car, e: V3, r = 0.022) {
  c.tube('exhaust', [[e[0], e[1], e[2]], [e[0], e[1], e[2] - 0.12], [e[0] * 0.9, e[1] + 0.02, e[2] - 0.5]], r * 0.92, { n: 8, seg: 10, single: true });
  c.lathe('exhaust', e, [0, -0.04, 1], [[r * 0.82, -0.06], [r * 0.85, 0], [r, 0.002], [r, -0.09]], { seg: 16, single: true });
  c.lathe('soot', [e[0], e[1], e[2] - 0.03], [0, 0, 1], [[0, 0], [r * 0.86, 0]], { seg: 12, single: true });
}

/** The lower edge of a tailgate spoiler: a band round the trailing edge and its corners, a soffit under it and the stop lamp in it. */
export function lip(c: Car, o: { rear: (x: number) => number; side: (y: number, s: number) => number; to: number; r: number; top: (x: number) => number; bottom: (x: number) => number; under: (x: number) => number; stop: V3; region?: string; lean?: number }) {
  const m = c.parts, xe = o.side(1.42, o.rear(0.6)) + 0.001, P: { x: number; s: number; n: [number, number] }[] = [];
  const xs = Array.from({ length: 11 }, (_, i) => ((xe - o.r) * i) / 10), slope = (x: number) => (o.rear(x + 1e-3) - o.rear(x - 1e-3)) / 2e-3;
  for (const x of xs) { const k = slope(x), l = Math.hypot(k, 1); P.push({ x, s: o.rear(x), n: [-k / l, 1 / l] }); }
  // Round the corner, then forwards along the side.
  const a0 = Math.atan2(P[10].n[1], P[10].n[0]), cx = P[10].x - o.r * P[10].n[0], cs = P[10].s - o.r * P[10].n[1];
  for (let i = 1; i <= 5; i++) { const a = a0 * (1 - i / 5); P.push({ x: cx + o.r * Math.cos(a), s: cs + o.r * Math.sin(a), n: [Math.cos(a), Math.sin(a)] }); }
  const last = P[P.length - 1];
  P.push({ x: Math.max(last.x, o.side(1.42, o.to)), s: o.to, n: [1, 0] });
  const lean = o.lean ?? 0, tip = (p: { x: number; n: [number, number] }, y: number) => lean * p.n[1] * (o.top(p.x) - y);
  const band = (region: string, pts: typeof P, y0: (x: number) => number, y1: (x: number) => number, d: number) => {
    const v = pts.map((p) => [y0(p.x), y1(p.x)].map((y) => m.add([p.x + p.n[0] * d - (y - 1.42) * 0.5 * p.n[0] ** 2, y, p.s + p.n[1] * d - tip(p, y)], [p.n[0], 0.1 - lean * p.n[1], p.n[1]])));
    for (let i = 0; i + 1 < v.length; i++) m.tri(v[i][0], v[i][1], v[i + 1][1], region), m.tri(v[i][0], v[i + 1][1], v[i + 1][0], region);
  };
  const first = m.r.length;
  band(o.region ?? 'gloss', P, o.bottom, o.top, 0.002);
  const [w, y0, y1] = o.stop;
  band('stop', [0, 0.25, 0.5, 0.75, 1].map((k) => { const x = w * k, q = slope(x), l = Math.hypot(q, 1); return { x, s: o.rear(x), n: [-q / l, 1 / l] as [number, number] }; }), () => y0, () => y1, 0.0035);
  // Soffit.
  const v = P.slice(0, 14).map((p) => [m.add([p.x + p.n[0] * 0.002, o.bottom(p.x), p.s + p.n[1] * 0.002 - tip(p, o.bottom(p.x))], [0, -1, 0]), m.add([p.x * 0.97, o.bottom(p.x) + 0.004, Math.min(p.s, o.under(p.x))], [0, -1, 0])]);
  for (let i = 0; i + 1 < v.length; i++) m.tri(v[i][0], v[i + 1][0], v[i + 1][1], 'trim'), m.tri(v[i][0], v[i + 1][1], v[i][1], 'trim');
  // Every face turned to agree with its normals.
  for (let i = first; i < m.r.length; i++) {
    const [a, b, d] = [0, 1, 2].map((k) => m.t[i * 3 + k]), A = m.P(a), B = m.P(b), D = m.P(d), n = m.N(a);
    const e = [B[0] - A[0], B[1] - A[1], B[2] - A[2]], f = [D[0] - A[0], D[1] - A[1], D[2] - A[2]];
    if ((e[1] * f[2] - e[2] * f[1]) * n[0] + (e[2] * f[0] - e[0] * f[2]) * n[1] + (e[0] * f[1] - e[1] * f[0]) * n[2] < 0) m.t[i * 3 + 1] = d, m.t[i * 3 + 2] = b;
  }
}

/** The underside: a wide sheet between the wheels and narrow ones between the front and the rear pair. */
export function floorPan(c: Car, o: { y: number; front: number; rear: number; half: number }) {
  const { fo, wb, W } = c.meta, a = fo + 0.485, b = fo + wb - 0.485, n = W / 2 - 0.37;
  for (const [w, s0, s1, y0, y1] of [[n, o.front, a, o.y - 0.015, o.y], [o.half, a, b, o.y, o.y], [n, b, o.rear, o.y, o.y + 0.04]])
    sheet(c, 'under', [[-w, y0, s0], [w, y0, s0], [w, y1, s1], [-w, y1, s1]], [0, -1, 0]);
}

/** The folded edge of a wheel arch: closes the gap between cladding standing `out` off the body and the liner. */
export function archLip(c: Car, shape: Pt[], out: number, deep = 0.035, low = 0.235) {
  const m = c.parts, q = outline(shape).map(([s, y]): [number, number] => [s, Math.max(y, low)]), n = q.length, cy = 0.34, cs = q.reduce((a, p) => a + p[0], 0) / n;
  const v = q.map(([s, y]) => {
    const x = (c.hit('side', s, y, 'body')?.p[0] ?? c.meta.W / 2 - 0.05) + out, l = Math.hypot(s - cs, y - cy) || 1, k: V3 = [0, -(y - cy) / l, -(s - cs) / l];
    return [m.add([x, y, s], k), m.add([x - deep, y, s], k)];
  });
  for (let i = 0; i < n; i++) {
    const a = v[i], b = v[(i + 1) % n];
    if (Math.max(q[i][1], q[(i + 1) % n][1]) < low + 0.005) continue;
    const A = m.P(a[0]), B = m.P(b[0]), D = m.P(b[1]), e = [B[0] - A[0], B[1] - A[1], B[2] - A[2]], f = [D[0] - A[0], D[1] - A[1], D[2] - A[2]], N = m.N(a[0]);
    const ok = (e[2] * f[0] - e[0] * f[2]) * N[1] + (e[0] * f[1] - e[1] * f[0]) * N[2] >= 0;
    for (const t of [[a[0], b[0], b[1]], [a[0], b[1], a[1]]]) m.tri(t[0], ok ? t[1] : t[2], ok ? t[2] : t[1], 'trim@near');
  }
}
