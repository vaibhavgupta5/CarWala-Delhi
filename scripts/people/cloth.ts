/** Cutting, sewing and hanging cloth on the bodies of human.ts, for scripts/people. Metres, arms hanging down. */
import { clamp, lerp, noise, normals, ramp, ring, sample, smooth, Tree, type Img, type V3 } from './geom.ts';
import { mesh } from './sdf.ts';
import { ARM, HEAD, LEG, SKIRT, type Human, type Mesh, type Rigged } from './human.ts';

/** What moves a point of cloth or skin below the waist: legs, a shirt's tails (which half follow them), a skirt, a saree. */
export type Below = 'legs' | 'tail' | 'skirt' | 'wrap';
export function below(kind: Below, x: number, y: number): Rigged {
  const spine = ramp(y, 0.93, 1.32);
  if (kind === 'skirt') return { g: SKIRT, s: ramp(x, -0.13, 0.13), w1: ramp(y, 0.96, 0.74), w2: 0, spine, foot: 0 };
  if (kind === 'wrap') return { g: SKIRT, s: lerp(0.1, 0.9, ramp(x, -0.12, 0.12)), w1: ramp(y, 0.96, 0.72) * 0.92, w2: ramp(y, 0.54, 0.3) * 0.75, spine, foot: 0 };
  const tail = kind === 'tail';
  return { g: tail ? SKIRT : LEG, s: ramp(x, -0.028, 0.028), w1: ramp(y, 0.945, 0.785) * (tail ? 0.8 : 1), w2: tail ? 0 : ramp(y, 0.5, 0.385), spine, foot: tail ? 0 : ramp(y, 0.13, 0.07) };
}
/** Gives everything that isn't arm or head the movement of `kind`. */
export function hang(m: Mesh, kind: Below): Mesh {
  m.rig.forEach((r, i) => {
    if (r.g === LEG || r.g === SKIRT) m.rig[i] = below(kind, m.p[i * 3], m.p[i * 3 + 1]);
  });
  return m;
}

const copy = (r: Rigged): Rigged => ({ ...r });
const mixRig = (a: Rigged, b: Rigged, t: number): Rigged => {
  const o = t < 0.5 ? a : b, q = o === a ? b : a;
  if (a.g === b.g) return { g: a.g, s: lerp(a.s, b.s, t), w1: lerp(a.w1, b.w1, t), w2: lerp(a.w2, b.w2, t), spine: lerp(a.spine, b.spine, t), foot: lerp(a.foot, b.foot, t) };
  return { ...o, spine: lerp(a.spine, b.spine, t), w1: q.w1 < 0.05 ? o.w1 * (o === a ? 1 - t : t) : o.w1 };
};

/** Builds a mesh from plain lists (welded: every vertex its own). */
export function meshOf(p: ArrayLike<number>, t: ArrayLike<number>, uv: ArrayLike<number>, rig: (i: number) => Rigged, same?: ArrayLike<number>): Mesh {
  const P = Float32Array.from(p), T = Uint32Array.from(t), S = same ? Uint32Array.from(same) : Uint32Array.from({ length: P.length / 3 }, (_, i) => i);
  return { p: P, t: T, n: normals(P, T, S), uv: Float32Array.from(uv), rig: Array.from({ length: P.length / 3 }, (_, i) => rig(i)), same: S };
}
const renormal = (m: Mesh) => {
  m.n = normals(m.p, m.t, m.same);
  return m;
};
/** Keeps the triangles all of whose corners pass. */
export function keep(m: Mesh, f: (i: number) => boolean): Mesh {
  const t: number[] = [];
  for (let i = 0; i < m.t.length; i += 3) if (f(m.t[i]) && f(m.t[i + 1]) && f(m.t[i + 2])) t.push(m.t[i], m.t[i + 1], m.t[i + 2]);
  return compact({ ...m, t: Uint32Array.from(t) });
}
export function compact(m: Mesh): Mesh {
  const id = new Int32Array(m.p.length / 3).fill(-1), from: number[] = [], t = Uint32Array.from(m.t, (v) => (id[v] < 0 && ((id[v] = from.length), from.push(v)), id[v]));
  const first = new Map<number, number>(), same = Uint32Array.from(from, (v, i) => {
    const s = m.same[v];
    if (!first.has(s)) first.set(s, i);
    return first.get(s)!;
  });
  const pick = (a: Float32Array, k: number) => Float32Array.from({ length: from.length * k }, (_, i) => a[from[Math.floor(i / k)] * k + (i % k)]);
  return { p: pick(m.p, 3), n: pick(m.n, 3), uv: pick(m.uv, 2), t, rig: from.map((v) => copy(m.rig[v])), same };
}
export function join(...ms: Mesh[]): Mesh {
  const o = { p: [] as number[], n: [] as number[], uv: [] as number[], t: [] as number[], same: [] as number[], rig: [] as Rigged[] };
  for (const m of ms) {
    const b = o.p.length / 3;
    for (const v of m.t) o.t.push(v + b);
    for (const v of m.same) o.same.push(v + b);
    for (const v of m.p) o.p.push(v);
    for (const v of m.n) o.n.push(v);
    for (const v of m.uv) o.uv.push(v);
    for (const r of m.rig) o.rig.push(copy(r));
  }
  return { p: Float32Array.from(o.p), n: Float32Array.from(o.n), uv: Float32Array.from(o.uv), t: Uint32Array.from(o.t), same: Uint32Array.from(o.same), rig: o.rig };
}
/** The pieces a mesh falls into, biggest first. */
export function pieces(m: Mesh): Mesh[] {
  const up = Uint32Array.from(m.same), root = (i: number) => {
    while (up[i] !== i) i = up[i] = up[up[i]];
    return i;
  };
  for (let i = 0; i < m.t.length; i += 3) for (const k of [1, 2]) {
    const a = root(m.same[m.t[i]]), b = root(m.same[m.t[i + k]]);
    if (a !== b) up[a] = b;
  }
  const n = new Map<number, number>();
  for (let i = 0; i < m.t.length; i += 3) n.set(root(m.same[m.t[i]]), (n.get(root(m.same[m.t[i]])) ?? 0) + 1);
  return [...n].sort((a, b) => b[1] - a[1]).map(([r]) => keep(m, (i) => root(m.same[i]) === r));
}
/** Cuts a mesh where f crosses 0, keeping what is above, or both sides (then only its triangles are cut along the line). */
export function slice(m: Mesh, f: (x: number, y: number, z: number, i: number) => number, both = false): Mesh {
  const v = Float32Array.from({ length: m.p.length / 3 }, (_, i) => { const q = f(m.p[i * 3], m.p[i * 3 + 1], m.p[i * 3 + 2], i); return both && Math.abs(q) < 1e-5 ? 0 : q; });
  const p = [...m.p], n = [...m.n], uv = [...m.uv], rig = m.rig.map(copy), same = [...m.same], t: number[] = [], made = new Map<string, number>(), weld = new Map<string, number>();
  const at = (a: number, b: number) => {
    if (a > b) [a, b] = [b, a];
    const k = `${a}/${b}`, was = made.get(k);
    if (was !== undefined) return was;
    const u = v[a] / (v[a] - v[b]), i = rig.length;
    for (let c = 0; c < 3; c++) p.push(lerp(p[a * 3 + c], p[b * 3 + c], u)), n.push(lerp(n[a * 3 + c], n[b * 3 + c], u));
    for (let c = 0; c < 2; c++) uv.push(lerp(uv[a * 2 + c], uv[b * 2 + c], u));
    rig.push(mixRig(rig[a], rig[b], u));
    const s = [m.same[a], m.same[b]].sort((x, y) => x - y).join('/');
    if (!weld.has(s)) weld.set(s, i);
    same.push(weld.get(s)!);
    made.set(k, i);
    return i;
  };
  for (let i = 0; i < m.t.length; i += 3) {
    const q = [m.t[i], m.t[i + 1], m.t[i + 2]], inn = q.map((k) => v[k] >= 0), c = inn.filter(Boolean).length;
    if (c === 3 || (both && (c === 0 || q.every((k) => v[k] <= 0)))) t.push(...q);
    else if (c) {
      const k = c === 1 ? inn.indexOf(true) : inn.indexOf(false), [a, b, d] = [q[k], q[(k + 1) % 3], q[(k + 2) % 3]];
      // (One corner exactly on the line: two triangles, not three.)
      if (both && (v[b] === 0 || v[d] === 0)) {
        if (v[b] === 0) t.push(a, b, at(a, d), b, d, at(a, d));
        else t.push(a, at(a, b), d, at(a, b), b, d);
        continue;
      }
      if (c === 1 || both) t.push(a, at(a, b), at(a, d));
      if (c === 2 || both) t.push(at(a, b), b, d, at(a, b), d, at(a, d));
    }
  }
  return compact({ p: Float32Array.from(p), n: Float32Array.from(n), uv: Float32Array.from(uv), t: Uint32Array.from(t), rig, same: Uint32Array.from(same) });
}
/** Splits every triangle in four, `n` times (only where `f` holds, if given: then its neighbours are fitted to it). */
export function finer(m: Mesh, n = 1): Mesh {
  for (; n > 0; n--) {
    const p = [...m.p], nn = [...m.n], uv = [...m.uv], rig = m.rig.map(copy), same = [...m.same], t: number[] = [], made = new Map<string, number>(), weld = new Map<string, number>();
    const mid = (a: number, b: number) => {
      if (a > b) [a, b] = [b, a];
      const k = `${a}/${b}`, was = made.get(k);
      if (was !== undefined) return was;
      const i = rig.length;
      for (let c = 0; c < 3; c++) p.push((p[a * 3 + c] + p[b * 3 + c]) / 2), nn.push((nn[a * 3 + c] + nn[b * 3 + c]) / 2);
      for (let c = 0; c < 2; c++) uv.push((uv[a * 2 + c] + uv[b * 2 + c]) / 2);
      rig.push(mixRig(rig[a], rig[b], 0.5));
      const s = [m.same[a], m.same[b]].sort((x, y) => x - y).join('/');
      if (!weld.has(s)) weld.set(s, i);
      same.push(weld.get(s)!);
      made.set(k, i);
      return i;
    };
    for (let i = 0; i < m.t.length; i += 3) {
      const [a, b, c] = [m.t[i], m.t[i + 1], m.t[i + 2]], x = mid(a, b), y = mid(b, c), z = mid(c, a);
      t.push(a, x, z, x, b, y, z, y, c, x, y, z);
    }
    m = { p: Float32Array.from(p), n: Float32Array.from(nn), uv: Float32Array.from(uv), t: Uint32Array.from(t), rig, same: Uint32Array.from(same) };
  }
  return m;
}
/** The left half and its mirror image. */
export function mirror(m: Mesh): Mesh {
  const l = slice(m, (x) => x + 1e-6);
  for (let i = 0; i < l.p.length; i += 3) if (l.p[i] < 1e-4) l.p[i] = 0;
  const r = { ...l, p: Float32Array.from(l.p, (v, i) => (i % 3 ? v : -v)), n: Float32Array.from(l.n, (v, i) => (i % 3 ? v : -v)), t: Uint32Array.from(l.t, (_, i) => l.t[i % 3 === 0 ? i : i % 3 === 1 ? i + 1 : i - 1]), rig: l.rig.map((q) => ({ ...q, s: 1 - q.s })) };
  const o = join(l, r), n = l.p.length / 3;
  // One seam down the middle.
  for (let i = 0; i < n; i++) if (l.p[i * 3] === 0) o.same[n + i] = o.same[i];
  for (let i = 0; i < n; i++) o.same[n + i] = o.same[n + i] >= n && l.p[l.same[i] * 3] === 0 ? o.same[l.same[i]] : o.same[n + i];
  return renormal(o);
}
/** Moves each point by what `f` gives (new place), then lights it afresh. */
export function shift(m: Mesh, f: (p: V3, n: V3, i: number) => V3): Mesh {
  const q = new Float32Array(m.p.length);
  for (let i = 0; i < m.p.length / 3; i++) {
    const s = m.same[i] * 3;
    q.set(f([m.p[s], m.p[s + 1], m.p[s + 2]], [m.n[s], m.n[s + 1], m.n[s + 2]], m.same[i]), i * 3);
  }
  return renormal({ ...m, p: q });
}
/** A rim folded `d` metres in from the open edges for which `f` holds, so that a cuff or a hem has a thickness and no gap behind it. */
export function hem(m: Mesh, d: number, f: (x: number, y: number, z: number) => boolean = () => true): Mesh {
  const seen = new Map<string, [number, number]>();
  for (let i = 0; i < m.t.length; i += 3) for (let k = 0; k < 3; k++) {
    const a = m.t[i + k], b = m.t[i + ((k + 1) % 3)], A = m.same[a], B = m.same[b], key = A < B ? `${A}/${B}` : `${B}/${A}`;
    if (seen.has(key)) seen.set(key, [-1, -1]);
    else seen.set(key, [a, b]);
  }
  const p = [...m.p], n = [...m.n], uv = [...m.uv], rig = m.rig.map(copy), same = [...m.same], t = [...m.t], inn = new Map<number, number>(), dir = new Map<number, V3>();
  const edges = [...seen.values()].filter(([a, b]) => a >= 0 && f(p[a * 3], p[a * 3 + 1], p[a * 3 + 2]) && f(p[b * 3], p[b * 3 + 1], p[b * 3 + 2]));
  const add = (v: number) => {
    const s = m.same[v];
    if (inn.has(v)) return inn.get(v)!;
    const i = rig.length;
    for (let c = 0; c < 3; c++) p.push(p[s * 3 + c] - n[s * 3 + c] * d), n.push(-n[s * 3 + c]);
    uv.push(uv[v * 2], uv[v * 2 + 1]);
    rig.push(copy(rig[v]));
    let w = i;
    for (const [q, j] of inn) if (m.same[q] === s) w = same[j];
    same.push(w);
    inn.set(v, i);
    return i;
  };
  void dir;
  for (const [a, b] of edges) {
    const c = add(a), e = add(b);
    t.push(b, a, c, b, c, e);
  }
  return { p: Float32Array.from(p), n: Float32Array.from(n), uv: Float32Array.from(uv), t: Uint32Array.from(t), rig, same: Uint32Array.from(same) };
}

/** The outline cloth stretched round the trunk and legs would take: radius at an angle (0 in front, + to the left) and height. */
export class Hull {
  private r: Float32Array;
  readonly N = 120;
  readonly y0 = 0;
  readonly dy = 0.01;
  readonly M = 150;
  constructor(h: Human, skip: (i: number) => boolean = (i) => h.body.rig[i].g === ARM || h.body.rig[i].g === HEAD) {
    const { N, M, dy } = this, P = h.body.p, by: number[][] = Array.from({ length: M }, () => []);
    for (let i = 0; i < P.length / 3; i++) {
      if (skip(i)) continue;
      const k = Math.round(P[i * 3 + 1] / dy);
      for (let j = -2; j <= 2; j++) if (k + j >= 0 && k + j < M) by[k + j].push(i);
    }
    this.r = new Float32Array(N * M);
    for (let k = 0; k < M; k++) {
      const s = new Float32Array(N).fill(-1);
      for (let a = 0; a < N; a++) {
        const q = (a / N) * Math.PI * 2, sx = Math.sin(q), cz = Math.cos(q);
        for (const i of by[k]) s[a] = Math.max(s[a], P[i * 3] * sx + P[i * 3 + 2] * cz);
      }
      for (let a = 0; a < N; a++) {
        let r = Infinity;
        for (let b = -N / 4 + 1; b < N / 4; b++) r = Math.min(r, s[(a + b + N) % N] / Math.cos((b / N) * Math.PI * 2));
        this.r[k * N + a] = Number.isFinite(r) && r > 0 ? r : 0.05;
      }
    }
  }
  at(a: number, y: number) {
    const { N, M, dy, r } = this, f = ((a / (Math.PI * 2)) % 1 + 1) % 1 * N, g = clamp(y / dy, 0, M - 1.001), i = Math.floor(f) % N, j = Math.floor(g), u = f - Math.floor(f), v = g - j;
    return lerp(lerp(r[j * N + i], r[j * N + ((i + 1) % N)], u), lerp(r[(j + 1) * N + i], r[(j + 1) * N + ((i + 1) % N)], u), v);
  }
}

/** A tube round the body: `r` radius at (angle, height). Seam at the back. */
export function tube(y0: number, y1: number, nu: number, nv: number, r: (a: number, y: number) => number | V3, rig: Below | ((x: number, y: number) => Rigged)): Mesh {
  const p: number[] = [], uv: number[] = [], t: number[] = [], same: number[] = [];
  for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) {
    const a = (i / nu - 0.5) * Math.PI * 2, y = lerp(y0, y1, j / nv), q = r(i === nu ? -Math.PI : a, y);
    p.push(...(typeof q === 'number' ? [q * Math.sin(a), y, q * Math.cos(a)] : q));
    uv.push(i / nu, 1 - j / nv);
    same.push(i === nu ? j * (nu + 1) : j * (nu + 1) + i);
  }
  for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) {
    const a = j * (nu + 1) + i, b = a + 1, c = a + nu + 1, d = c + 1;
    t.push(...(y1 > y0 ? [a, b, d, a, d, c] : [a, d, b, a, c, d]));
  }
  for (let i = 0; i < same.length; i++) if (same[i] !== i) for (let c = 0; c < 3; c++) p[i * 3 + c] = p[same[i] * 3 + c];
  return meshOf(p, t, uv, (i) => (typeof rig === 'function' ? rig(p[i * 3], p[i * 3 + 1]) : below(rig, p[i * 3], p[i * 3 + 1])), same);
}

export interface Fall {
  /** 0 free … 1 held where it is. */
  pin: (x: number, y: number, z: number) => number;
  /** How much wider and longer the cloth is than the shape it starts in. */
  wide?: (x: number, y: number, z: number) => number;
  long?: (x: number, y: number, z: number) => number;
  /** What it falls on: the body, or a hull round it. */
  on: Tree | Hull;
  gap?: number;
  steps?: number;
  stiff?: number;
  seed?: number;
  /** Extra pull at a point (m per step²). */
  pull?: (x: number, y: number, z: number) => V3;
}
/** Lets cloth fall into folds: every edge keeps its length, gravity pulls, the body holds it up. */
export function fall(m: Mesh, o: Fall): Mesh {
  const ids = [...new Set(m.same)], of = new Map(ids.map((s, i) => [s, i])), n = ids.length, W = Uint32Array.from(m.same, (s) => of.get(s)!), T = Uint32Array.from(m.t, (v) => W[v]);
  const x = new Float32Array(n * 3), w = new Float32Array(n), v = new Float32Array(n * 3);
  ids.forEach((s, i) => {
    for (let c = 0; c < 3; c++) x[i * 3 + c] = m.p[s * 3 + c];
    w[i] = 1 - clamp(o.pin(x[i * 3], x[i * 3 + 1], x[i * 3 + 2]));
  });
  // Edges, and the corners across from each other over every edge (which resist creasing).
  const A: number[] = [], B: number[] = [], L: number[] = [], K: number[] = [], over = new Map<string, number>();
  const rest = (a: number, b: number) => {
    const mx = (x[a * 3] + x[b * 3]) / 2, my = (x[a * 3 + 1] + x[b * 3 + 1]) / 2, mz = (x[a * 3 + 2] + x[b * 3 + 2]) / 2, h = Math.hypot(x[a * 3] - x[b * 3], x[a * 3 + 2] - x[b * 3 + 2]), d = x[a * 3 + 1] - x[b * 3 + 1];
    return Math.hypot(h * (o.wide?.(mx, my, mz) ?? 1), d * (o.long?.(mx, my, mz) ?? 1));
  };
  const link = (a: number, b: number, k: number) => A.push(a) && B.push(b) && L.push(rest(a, b)) && K.push(k);
  for (let i = 0; i < T.length; i += 3) for (let k = 0; k < 3; k++) {
    const a = T[i + k], b = T[i + ((k + 1) % 3)], c = T[i + ((k + 2) % 3)], key = a < b ? `${a}/${b}` : `${b}/${a}`, was = over.get(key);
    if (was === undefined) {
      over.set(key, c);
      link(a, b, 1);
    } else if (was !== c) link(was, c, o.stiff ?? 0.12);
  }
  const at = x.slice(), gap = o.gap ?? 0.006, steps = o.steps ?? 150, seed = o.seed ?? 1;
  for (let i = 0; i < n; i++) if (w[i]) {
    const k = 0.004 * w[i], q = Math.atan2(x[i * 3], x[i * 3 + 2]);
    const d = k * (noise(q * 4 + seed * 7, x[i * 3 + 1] * 3) + noise(q * 9 + seed * 3, x[i * 3 + 1] * 5));
    x[i * 3] += Math.sin(q) * d;
    x[i * 3 + 2] += Math.cos(q) * d;
  }
  for (let s = 0; s < steps; s++) {
    for (let i = 0; i < n; i++) {
      if (!w[i]) continue;
      const f = o.pull?.(x[i * 3], x[i * 3 + 1], x[i * 3 + 2]);
      for (let c = 0; c < 3; c++) {
        const q = i * 3 + c, vel = (x[q] - at[q]) * 0.94 + (c === 1 ? -0.00045 : 0) + (f ? f[c] : 0);
        v[q] = clamp(vel, -0.02, 0.02);
        at[q] = x[q];
        x[q] += v[q] * w[i];
      }
    }
    for (let it = 0; it < 10; it++) {
      for (let e = 0; e < A.length; e++) {
        const a = A[e] * 3, b = B[e] * 3, dx = x[b] - x[a], dy = x[b + 1] - x[a + 1], dz = x[b + 2] - x[a + 2], l = Math.hypot(dx, dy, dz) || 1e-9, wa = w[A[e]], wb = w[B[e]], sum = wa + wb;
        if (!sum) continue;
        const k = (((l - L[e]) / l) * K[e]) / sum, ka = k * wa, kb = k * wb;
        x[a] += dx * ka;
        x[a + 1] += dy * ka;
        x[a + 2] += dz * ka;
        x[b] -= dx * kb;
        x[b + 1] -= dy * kb;
        x[b + 2] -= dz * kb;
      }
    }
    if (o.on instanceof Hull)
      for (let i = 0; i < n; i++) {
        if (!w[i]) continue;
        const X = x[i * 3], Z = x[i * 3 + 2], r = Math.hypot(X, Z) || 1e-6, R = o.on.at(Math.atan2(X, Z), x[i * 3 + 1]) + gap;
        if (r < R) {
          x[i * 3] *= R / r;
          x[i * 3 + 2] *= R / r;
        }
      }
    else if (s % 2 === 0 || s > steps - 6)
      for (let i = 0; i < n; i++) {
        if (!w[i]) continue;
        const h = o.on.near(x[i * 3], x[i * 3 + 1], x[i * 3 + 2], 0.05);
        if (h.i < 0) continue;
        const { p, t } = o.on, c = [0, 1, 2].map((k) => p[t[h.i * 3] * 3 + k] * h.w[0] + p[t[h.i * 3 + 1] * 3 + k] * h.w[1] + p[t[h.i * 3 + 2] * 3 + k] * h.w[2]);
        const e = (a: number, k: number) => p[t[h.i * 3 + a] * 3 + k] - p[t[h.i * 3] * 3 + k];
        const N = [e(1, 1) * e(2, 2) - e(1, 2) * e(2, 1), e(1, 2) * e(2, 0) - e(1, 0) * e(2, 2), e(1, 0) * e(2, 1) - e(1, 1) * e(2, 0)], l = Math.hypot(N[0], N[1], N[2]) || 1;
        const d = [0, 1, 2].reduce((q, k) => q + ((x[i * 3 + k] - c[k]) * N[k]) / l, 0);
        if (d < gap) for (let k = 0; k < 3; k++) x[i * 3 + k] += ((gap - d) * N[k]) / l;
      }
  }
  const p = new Float32Array(m.p.length);
  for (let i = 0; i < W.length; i++) for (let c = 0; c < 3; c++) p[i * 3 + c] = x[W[i] * 3 + c];
  return renormal({ ...m, p });
}

/**
 * A length of cloth laid over the body: `path` gives, `s` along it (0..1), the point inside the body it is seen from,
 * the angle from which it lies on it (0 in front, π/2 on top, π behind) and its width there. `fold` lifts it off.
 */
export function strip(on: Tree, nu: number, nv: number, path: (s: number) => { x: number; y: number; a: number; w: number; tilt?: number }, fold: (u: number, s: number) => number, rig: (x: number, y: number, z: number) => Rigged, free = 0.17): Mesh {
  const p: number[] = [], uv: number[] = [], t: number[] = [];
  for (let j = 0; j <= nv; j++) {
    const s = j / nv, q = path(s), row: { o: V3; dir: V3; d: number | null; u: number }[] = [];
    for (let i = 0; i <= nu; i++) {
      const u = i / nu - 0.5, tilt = q.tilt ?? 0, dx = u * q.w * Math.cos(tilt), dt = u * q.w * Math.sin(tilt), dir: V3 = [0, Math.sin(q.a), Math.cos(q.a)];
      // Across: sideways, and for a slanting strip also along the way it goes.
      const o: V3 = [q.x + dx, q.y + dt * Math.cos(q.a), -dt * Math.sin(q.a)], from: V3 = [o[0] + dir[0] * 0.6, o[1] + dir[1] * 0.6, o[2] + dir[2] * 0.6];
      const h = on.ray(from, [-dir[0], -dir[1], -dir[2]], 0.6), d = h ? 0.6 - h.d : null;
      row.push({ o, dir, d, u });
      uv.push(i / nu, s);
    }
    // Where it reaches past the body it goes on level, falling away a little.
    row.forEach((c, i) => {
      let k = 0;
      while (k <= nu && row[i - k]?.d == null && row[i + k]?.d == null) k++;
      const d = Math.max(0, (row[i - k]?.d ?? row[i + k]?.d ?? free) - (k / nu) * 0.05) + fold(c.u, s);
      p.push(c.o[0] + c.dir[0] * d, c.o[1] + c.dir[1] * d, c.o[2] + c.dir[2] * d);
    });
  }
  for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) {
    const a = j * (nu + 1) + i, b = a + 1, c = a + nu + 1, d = c + 1;
    t.push(a, c, b, b, c, d);
  }
  const m = meshOf(p, t, uv, (i) => rig(p[i * 3], p[i * 3 + 1], p[i * 3 + 2]));
  // Its outside is the side it was seen from.
  let out = 0;
  for (let j = 0; j <= nv; j++) { const a = path(j / nv).a; for (let i = 0; i <= nu; i++) { const k = (j * (nu + 1) + i) * 3; out += m.n[k + 1] * Math.sin(a) + m.n[k + 2] * Math.cos(a); } }
  return out >= 0 ? m : meshOf(p, t.map((_, i) => t[i % 3 === 0 ? i : i % 3 === 1 ? i + 1 : i - 1]), uv, (i) => m.rig[i]);
}
/** The movement of the nearest point of another mesh. */
export function like(m: Mesh, tree = new Tree(m.p, m.t)) {
  return (x: number, y: number, z: number): Rigged => {
    const h = tree.near(x, y, z), a = [0, 1, 2].map((k) => m.rig[m.t[h.i * 3 + k]]), b = h.w[0] > h.w[1] ? (h.w[0] > h.w[2] ? 0 : 2) : h.w[1] > h.w[2] ? 1 : 2, g = a[b].g;
    const o: Rigged = { g, s: 0, w1: 0, w2: 0, spine: 0, foot: 0 };
    a.forEach((r, k) => {
      const w = h.w[k];
      o.spine += r.spine * w;
      if (r.g !== g) return void (o.s += a[b].s * w);
      o.s += r.s * w;
      o.w1 += r.w1 * w;
      o.w2 += r.w2 * w;
      o.foot += r.foot * w;
    });
    return o;
  };
}

/**
 * Hair as one shell: what a strand model looks like from all round the head, as a radius from `c` and a picture
 * (colour 0..1, how much hair there is). Mapped from the crown outwards, so it has no seam.
 */
export function shell(src: Mesh, look: Img, c: V3, reach: number, n = 90, lift = 0) {
  const tree = new Tree(src.p, src.t), px: number[] = [];
  const cast = (dir: V3) => {
    let far = 0.34;
    const o: V3 = [c[0] + dir[0] * far, c[1] + dir[1] * far, c[2] + dir[2] * far], d: V3 = [-dir[0], -dir[1], -dir[2]];
    let used = 0, first: { r: number; l: number; n: V3 } | null = null, a = 0;
    for (let k = 0; k < 10; k++) {
      const h = tree.ray([o[0] + d[0] * used, o[1] + d[1] * used, o[2] + d[2] * used], d, far - used - 0.03);
      if (!h) break;
      used += h.d + 1e-4;
      const [A, B, C] = [src.t[h.i * 3], src.t[h.i * 3 + 1], src.t[h.i * 3 + 2]], w = 1 - h.u - h.v;
      sample(look, src.uv[A * 2] * w + src.uv[B * 2] * h.u + src.uv[C * 2] * h.v, src.uv[A * 2 + 1] * w + src.uv[B * 2 + 1] * h.u + src.uv[C * 2 + 1] * h.v, px);
      const al = look.c === 4 ? px[3] : 1;
      if (al > 0.12 && !first) first = { r: far - used, l: 0, n: [0, 1, 2].map((q) => src.n[A * 3 + q] * w + src.n[B * 3 + q] * h.u + src.n[C * 3 + q] * h.v) as V3 };
      if (first) {
        first.l += (1 - a) * al * (px[0] * 0.35 + px[1] * 0.45 + px[2] * 0.2);
        a += (1 - a) * al;
      }
      if (a > 0.95) break;
    }
    return { a, r: first?.r ?? 0, l: a > 0.05 ? first!.l / a : 0, n: first?.n ?? dir };
  };
  const dirAt = (u: number, v: number): V3 | null => {
    const x = u * 2 - 1, y = v * 2 - 1, q = Math.hypot(x, y);
    if (q > 1) return null;
    const f = q * reach, s = Math.sin(f) / (q || 1);
    return [x * s, Math.cos(f), y * s];
  };
  // The shape.
  const N = n + 1, R = new Float32Array(N * N), on = new Uint8Array(N * N);
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const d = dirAt(i / n, j / n), h = d && cast(d);
    if (h && h.a > 0.25) (R[j * N + i] = h.r + lift), (on[j * N + i] = 1);
  }
  const has = Uint8Array.from(on);
  for (let k = 0; k < 14; k++) {
    const q = R.slice(), s = on.slice();
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
      let sum = 0, m = 0;
      for (const [a, b] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const I = i + a, J = j + b;
        if (I >= 0 && J >= 0 && I < N && J < N && on[J * N + I]) (sum += R[J * N + I]), m++;
      }
      if (!m) continue;
      if (!on[j * N + i]) (q[j * N + i] = sum / m), (s[j * N + i] = 1);
      else if (k < 3) q[j * N + i] = Math.max(lerp(R[j * N + i], sum / m, 0.5), R[j * N + i] - 0.002);
    }
    R.set(q);
    on.set(s);
  }
  // Triangles wherever there is hair, or next to it.
  const near = (i: number, j: number) => { for (let a = -1; a <= 2; a++) for (let b = -1; b <= 2; b++) if (has[clamp(j + b, 0, n) * N + clamp(i + a, 0, n)]) return true; return false; };
  const p: number[] = [], uv: number[] = [], t: number[] = [];
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const d = dirAt(i / n, j / n) ?? [0, 1, 0], r = R[j * N + i] || 0.09;
    p.push(c[0] + d[0] * r, c[1] + d[1] * r, c[2] + d[2] * r);
    uv.push(i / n, j / n);
  }
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    if (!near(i, j) || [[0, 0], [1, 0], [0, 1], [1, 1]].some(([a, b]) => !dirAt((i + a) / n, (j + b) / n))) continue;
    const a = j * N + i;
    t.push(a, a + N, a + 1, a + 1, a + N, a + N + 1);
  }
  const m = compact(meshOf(p, t, uv, () => ({ g: HEAD, s: 0.5, w1: 1, w2: 0, spine: 1, foot: 0 })));
  return { m, look: (u: number, v: number) => { const d = dirAt(u, v); return d ? cast(d) : null; } };
}
export { ring };

/** Pushes cloth out of the body it is worn on, by at least `gap`, and eases its neighbours out with it. */
export function clear(m: Mesh, on: Tree, gap: number | ((x: number, y: number, z: number) => number), passes = 6): Mesh {
  const ids = [...new Set(m.same)], of = new Map(ids.map((s, i) => [s, i])), n = ids.length, W = Uint32Array.from(m.same, (s) => of.get(s)!), T = Uint32Array.from(m.t, (v) => W[v]), r = ring(n, T);
  const x = new Float32Array(n * 3);
  ids.forEach((s, i) => { for (let c = 0; c < 3; c++) x[i * 3 + c] = m.p[s * 3 + c]; });
  const { p, t } = on, bn = normals(p, t);
  for (let k = 0; k < passes; k++) {
    const d = new Float32Array(n), dir = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      const [a, b, c] = [x[i * 3], x[i * 3 + 1], x[i * 3 + 2]], h = on.near(a, b, c, 0.09);
      if (h.i < 0) continue;
      const v = [0, 1, 2].map((q) => t[h.i * 3 + q]), at = [0, 1, 2].map((q) => v.reduce((s, j, z) => s + p[j * 3 + q] * h.w[z], 0)), nn = [0, 1, 2].map((q) => v.reduce((s, j, z) => s + bn[j * 3 + q] * h.w[z], 0)), l = Math.hypot(nn[0], nn[1], nn[2]) || 1;
      const s = ((a - at[0]) * nn[0] + (b - at[1]) * nn[1] + (c - at[2]) * nn[2]) / l, g = typeof gap === 'number' ? gap : gap(a, b, c);
      if (s < g) (d[i] = g - s), dir.set(nn.map((q) => q / l), i * 3);
    }
    // (What is pushed takes those round it along, most of the way.)
    for (let i = 0; i < n; i++) {
      let w = d[i], [X, Y, Z] = [dir[i * 3] * d[i], dir[i * 3 + 1] * d[i], dir[i * 3 + 2] * d[i]];
      for (const j of r[i]) if (d[j] * 0.6 > w) (w = d[j] * 0.6), ([X, Y, Z] = [dir[j * 3] * w, dir[j * 3 + 1] * w, dir[j * 3 + 2] * w]);
      x[i * 3] += X;
      x[i * 3 + 1] += Y;
      x[i * 3 + 2] += Z;
    }
  }
  const q = new Float32Array(m.p.length);
  for (let i = 0; i < W.length; i++) for (let c = 0; c < 3; c++) q[i * 3 + c] = x[W[i] * 3 + c];
  return renormal({ ...m, p: q });
}
/** One closed skin round everything in a box (fingers that touch, a shoe and its sole and laces), about as big as what is in it. */
export function skinOver(m: Mesh, lo: V3, hi: V3, h: number, off: number, rig: (x: number, y: number, z: number) => Rigged = like(m)): Mesh {
  const tree = new Tree(m.p, m.t);
  const { p, t } = mesh((x, y, z) => {
    const q = tree.near(x, y, z), v = [0, 1, 2].map((k) => m.t[q.i * 3 + k]);
    let s = 0;
    for (let c = 0; c < 3; c++) { let a = 0, n = 0; v.forEach((j, k) => ((a += m.p[j * 3 + c] * q.w[k]), (n += m.n[j * 3 + c] * q.w[k]))); s += ([x, y, z][c] - a) * n; }
    return (s < 0 ? -q.d : q.d) - off;
  }, lo, hi, h);
  const o = meshOf(p, t, new Float32Array((p.length / 3) * 2), (i) => rig(p[i * 3], p[i * 3 + 1], p[i * 3 + 2]));
  return shift(o, (q, n) => [q[0] - n[0] * off * 0.75, q[1] - n[1] * off * 0.75, q[2] - n[2] * off * 0.75]);
}
/** Its mirror image across the middle, added. */
export const both = (m: Mesh): Mesh => join(m, { ...m, p: Float32Array.from(m.p, (v, i) => (i % 3 ? v : -v)), n: Float32Array.from(m.n, (v, i) => (i % 3 ? v : -v)), t: Uint32Array.from(m.t, (_, i) => m.t[i % 3 === 0 ? i : i % 3 === 1 ? i + 1 : i - 1]), rig: m.rig.map((r) => ({ ...r, s: 1 - r.s })) });
/** Smooths a mesh where `how` says. */
export function ease(m: Mesh, times: number, how: (x: number, y: number, z: number, i: number) => number): Mesh {
  const ids = [...new Set(m.same)], of = new Map(ids.map((s, i) => [s, i])), W = Uint32Array.from(m.same, (s) => of.get(s)!), r = ring(ids.length, Uint32Array.from(m.t, (v) => W[v]));
  const x = Float32Array.from({ length: ids.length * 3 }, (_, i) => m.p[ids[Math.floor(i / 3)] * 3 + (i % 3)]), y = smooth(x, r, times, (i) => how(x[i * 3], x[i * 3 + 1], x[i * 3 + 2], ids[i]));
  return renormal({ ...m, p: Float32Array.from(m.p, (_, i) => y[W[Math.floor(i / 3)] * 3 + (i % 3)]) });
}
/** Sews up an open front below `top`: the two edges meet on the middle line. */
export function zip(m: Mesh, top: number): Mesh {
  const seen = new Map<string, [number, number] | null>();
  for (let i = 0; i < m.t.length; i += 3) for (let k = 0; k < 3; k++) {
    const a = m.same[m.t[i + k]], b = m.same[m.t[i + ((k + 1) % 3)]], key = a < b ? `${a}/${b}` : `${b}/${a}`;
    seen.set(key, seen.has(key) ? null : [a, b]);
  }
  // Edges running up the front; the way they run tells the left panel's from the right's.
  const L = new Set<number>(), R = new Set<number>();
  for (const e of seen.values()) {
    if (!e) continue;
    const [a, b] = e, dy = m.p[b * 3 + 1] - m.p[a * 3 + 1], dx = m.p[b * 3] - m.p[a * 3];
    if (Math.abs(dy) < Math.abs(dx) || [a, b].some((v) => Math.abs(m.p[v * 3]) > 0.05 || m.p[v * 3 + 2] < 0 || m.p[v * 3 + 1] > top)) continue;
    for (const v of e) (dy > 0 ? L : R).add(v);
  }
  const p = m.p.slice(), same = m.same.slice(), to = new Map<number, number>(), ls = [...L].filter((v) => !R.has(v)), rs = [...R].filter((v) => !L.has(v));
  const near = (v: number, list: number[]) => list.reduce((q, w) => (Math.abs(m.p[w * 3 + 1] - m.p[v * 3 + 1]) < Math.abs(m.p[q * 3 + 1] - m.p[v * 3 + 1]) ? w : q));
  if (!ls.length || !rs.length) return m;
  for (const v of rs) to.set(v, near(v, ls));
  for (const v of ls) { const w = near(v, rs), z = Math.max(m.p[v * 3 + 2], m.p[w * 3 + 2]); (p[v * 3] = 0), (p[v * 3 + 2] = z); }
  // (A left one nobody chose joins the neighbour that was.)
  const used = new Set(to.values()), kept = [...used];
  for (const v of ls) if (!used.has(v)) to.set(v, near(v, kept));
  for (let i = 0; i < same.length; i++) { const t = to.get(same[i]); if (t !== undefined) same[i] = t; }
  for (let i = 0; i < same.length; i++) for (let c = 0; c < 3; c++) p[i * 3 + c] = p[same[i] * 3 + c];
  const flat: number[] = [];
  for (let i = 0; i < m.t.length; i += 3) { const q = [0, 1, 2].map((k) => same[m.t[i + k]]); if (q[0] !== q[1] && q[1] !== q[2] && q[2] !== q[0]) flat.push(m.t[i], m.t[i + 1], m.t[i + 2]); }
  return ease(compact(renormal({ ...m, p, same, t: Uint32Array.from(flat) })), 4, (x, y, z) => (z > 0 && y < top ? 0.7 * ramp(Math.abs(x), 0.05, 0.02) : 0));
}
/** Lengthens a garment: from its lowest open edge, rings of cloth down to `y`, `out` wider there. */
export function extend(m: Mesh, y: number, rows: number, out: number, kind: Below): Mesh {
  const seen = new Map<string, [number, number] | null>();
  for (let i = 0; i < m.t.length; i += 3) for (let k = 0; k < 3; k++) {
    const a = m.same[m.t[i + k]], b = m.same[m.t[i + ((k + 1) % 3)]], key = a < b ? `${a}/${b}` : `${b}/${a}`;
    seen.set(key, seen.has(key) ? null : [a, b]);
  }
  const next = new Map<number, number>();
  for (const e of seen.values()) if (e) next.set(e[0], e[1]);
  // The open loop that hangs lowest and is widest.
  let best: number[] = [], low = Infinity;
  const done = new Set<number>();
  for (const s of next.keys()) {
    if (done.has(s)) continue;
    const l: number[] = [];
    let v = s;
    while (v !== undefined && !done.has(v)) (done.add(v), l.push(v), (v = next.get(v)!));
    const x = l.map((q) => m.p[q * 3]), mean = l.reduce((a, q) => a + m.p[q * 3 + 1], 0) / l.length;
    if (Math.max(...x) - Math.min(...x) > 0.2 && l.length > 12 && mean < low) (low = mean), (best = l);
  }
  const n = best.length, p: number[] = [], uv: number[] = [], t: number[] = [], base = m.p.length / 3, same: number[] = [];
  const cx = 0, cz = best.reduce((a, q) => a + m.p[q * 3 + 2], 0) / n;
  for (let j = 1; j <= rows; j++) for (let i = 0; i <= n; i++) {
    const v = best[i % n], X = m.p[v * 3] - cx, Y = m.p[v * 3 + 1], Z = m.p[v * 3 + 2] - cz, r = Math.hypot(X, Z), k = 1 + (out * j) / rows / r;
    p.push(cx + X * k, lerp(Y, y, j / rows), cz + Z * k);
    uv.push(0, 0);
    same.push(base + (j - 1) * (n + 1) + (i % n));
  }
  const id = (i: number, j: number) => (j ? base + (j - 1) * (n + 1) + i : best[i % n]);
  // (An open edge runs with the cloth on its left: the new cloth is joined on its right.)
  for (let j = 0; j < rows; j++) for (let i = 0; i < n; i++) t.push(id(i + 1, j), id(i, j), id(i, j + 1), id(i + 1, j), id(i, j + 1), id(i + 1, j + 1));
  const P = [...m.p, ...p], rig = [...m.rig.map(copy)];
  for (let i = 0; i < p.length / 3; i++) rig.push(below(kind, p[i * 3], p[i * 3 + 1]));
  return renormal({ p: Float32Array.from(P), n: new Float32Array(P.length), uv: Float32Array.from([...m.uv, ...uv]), t: Uint32Array.from([...m.t, ...t]), rig, same: Uint32Array.from([...m.same, ...same]) });
}
