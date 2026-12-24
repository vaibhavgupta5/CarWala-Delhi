/**
 * The car as it is far away (public/cars/<id>.far.bin): its skin in about 3,500 triangles.
 *
 * All its surfaces are boiled down in one piece. One by one, glass, window frames and paint would
 * each settle on an outline of their own, and the road shows through the slivers between them:
 * windows look torn. Here they share their corners. A corner on the line between two surfaces only
 * ever moves along that line, taking both with it, so they always meet, however few triangles are left.
 */
import { MeshoptSimplifier } from 'three/examples/jsm/libs/meshopt_simplifier.module.js';
import { Mesh, addv, cross, mid, nrm, type V3 } from './engine.ts';
import { Q } from './pack.ts';

await MeshoptSimplifier.ready;

/** The part of a mesh in a class of regions. */
export function only(m: Mesh, keep: (r: string) => boolean) {
  const o = new Mesh();
  o.p = m.p;
  o.n = m.n;
  o.q = m.q;
  for (let i = 0; i < m.r.length; i++) if (keep(m.r[i])) o.tri(m.t[i * 3], m.t[i * 3 + 1], m.t[i * 3 + 2], m.r[i]);
  return o;
}
/** Coarse finishes of the far-away model: what the region looks like from across the road. */
const FAR: Record<string, string> = {
  gap: 'paint', glass: 'glass', screen: 'glass', lens: 'lamp', head: 'lamp', drl: 'lamp', reverse: 'lamp', lensRed: 'tail', tail: 'tail', stop: 'tail', reflector: 'tail', lensAmber: 'amber', ind: 'amber',
  chrome: 'chrome', silver: 'chrome', mirror: 'dark', paint: 'paint', accent: 'paint',
};
export const HIDDEN = new Set(['lining', 'dash', 'seat', 'liner', 'bowl', 'soot', 'exhaust', 'head', 'reverse', 'stop', 'tail', 'ind', 'drl']);

/** Triangles of a far-away body. */
const FAR_TRIS = 3500;
/** The car as traffic sees it: the skin alone, everything small gone, its surfaces still meeting. */
export function far(half: Mesh, single: Mesh) {
  const all = new Mesh();
  for (const [m, body] of [[half, ''], [single, '|single']] as const) {
    // (Without red lenses the tail lamps themselves are what one sees.)
    const bare = !m.r.includes('lensRed');
    const o = only(m, (r) => !r.endsWith('@near') && (r === 'liner' || !HIDDEN.has(r.split('@')[0])));
    smoked(m, o);
    seams(o);
    const l = new Mesh().append(o);
    if (bare) {
      // In front of the clear lens they burn behind.
      const t = new Mesh().append(only(m, (r) => r === 'tail'));
      for (let i = 0; i < t.p.length; i++) t.p[i] += t.n[i] * 0.035;
      l.append(t);
    }
    // Wheel arch linings stay, very roughly: without them daylight shows above the tyres.
    l.r = l.r.map((r) => (r === 'liner' || r === 'under' ? 'dark~' : (FAR[r.split('@')[0]] ?? 'dark')) + body);
    all.append(l);
  }
  return boil(all, FAR_TRIS);
}

/** Boils a skin down to so many triangles (regions of the parts that exist once end in "|single"). */
function boil(all: Mesh, target: number, error = 0.03, gloss = 0.008) {
  const is = (...l: string[]) => (r: string) => l.includes(r.split('|')[0]), lit = is('lamp', 'tail', 'amber');
  const s = joint(all, { target, error, small: 0.05, keep: lit, twice: (r) => !r.endsWith('|single'), weight: (r) => (is('dark~')(r) ? 0.25 : 1), rim: (r) => (is('glass')(r) || lit(r) ? 2.5 : is('chrome')(r) ? 1.6 : 1), shine: (r) => (is('paint')(r) ? gloss : is('dark~')(r) ? 0.0005 : 0.0015), always: is('dark~') });
  const part = (one: boolean) => {
    const q = only(s, (r) => r.endsWith('|single') === one);
    q.r = q.r.map((r) => r.replace(/~?(\|single)?$/, ''));
    return q;
  };
  return { half: part(false), single: part(true) };
}

/** A far-away body in still fewer triangles (traffic's middle distance). */
export function coarser(half: Mesh, single: Mesh, target: number) {
  const all = new Mesh().append(half);
  const one = new Mesh().append(single);
  one.r = one.r.map((r) => `${r}|single`);
  // (So few triangles crease the doors unless smooth paint counts for more.)
  return boil(all.append(one), target, 0.1, target < 2000 ? 0.04 : 0.008);
}

/** Panel gaps are too fine to see from afar: each takes the finish it runs through (paint, or a black pillar). */
function seams(m: Mesh) {
  const at = new Map<string, number[]>(), k = (i: number, j: number) => [m.t[i * 3 + j], m.t[i * 3 + ((j + 1) % 3)]].map((v) => m.P(v).map((c) => Math.round(c * Q)).join()).sort().join(';');
  m.r.forEach((_, i) => [0, 1, 2].forEach((j) => { const e = k(i, j); at.set(e, [...(at.get(e) ?? []), i]); }));
  for (let left = m.r.flatMap((r, i) => (r === 'gap' ? [i] : [])), n = -1; left.length && left.length !== n; ) {
    n = left.length;
    const to = left.map((i) => [0, 1, 2].flatMap((j) => at.get(k(i, j))!).find((q) => m.r[q] !== 'gap'));
    left = left.filter((i, q) => (to[q] === undefined ? true : ((m.r[i] = m.r[to[q]!]), false)));
  }
}

/** From afar a smoked lens (in `o`) is the lamp burning behind it (in `m`): red over a tail lamp, white over a headlamp. */
function smoked(m: Mesh, o: Mesh) {
  const panes = o.r.flatMap((r, i) => (r.split('@')[0] === 'lensDark' ? [i] : []));
  if (!panes.length) return;
  const mids = panes.map((i) => mid(mid(o.P(o.t[i * 3]), o.P(o.t[i * 3 + 1])), o.P(o.t[i * 3 + 2])));
  m.r.forEach((role, i) => {
    const r = role.split('@')[0], to = r === 'tail' || r === 'stop' ? 'tail' : r === 'head' || r === 'drl' ? 'lens' : null;
    if (!to) return;
    const c = mid(mid(m.P(m.t[i * 3]), m.P(m.t[i * 3 + 1])), m.P(m.t[i * 3 + 2]));
    let best = -1, bd = 0.09;
    mids.forEach((q, k) => {
      const d = Math.hypot(q[0] - c[0], q[1] - c[1], q[2] - c[2]);
      if (d < bd) (bd = d), (best = k);
    });
    if (best >= 0) o.r[panes[best]] = to;
  });
}

export interface JointOpts {
  /** Stop at this many triangles (those of a mirrored half count twice)... */
  target: number;
  /** ...but don't strive for fewer than what this error needs (m). */
  error: number;
  /** How much the line round a region counts on top of its surface (default 1). */
  rim?: (r: string) => number;
  /** How much a region's own error counts (default 1): below 1 it is let go sooner. */
  weight?: (r: string) => number;
  /** How much a change of the shading counts (m for a right angle or so). */
  shine?: (r: string) => number;
  /** Counts double: this triangle is mirrored. */
  twice?: (r: string) => boolean;
  /** Loose bits and patches of colour smaller than this across are dropped or painted over (m); these regions never are. */
  small?: number;
  keep?: (r: string) => boolean;
  /** Stays though nobody can see it (it keeps the light out). */
  always?: (r: string) => boolean;
}

/** A quick first pass, true to a millimetre: takes most of the triangles off flat ground, but none along busy edges. */
function thin(m: Mesh): Mesh {
  const names = [...new Set(m.r)], P: number[] = [], A: number[] = [], reg: number[] = [], at = new Map<string, number[]>(), idx = new Uint32Array(m.t.length);
  for (let i = 0; i < m.t.length; i++) {
    const g = names.indexOf(m.r[(i / 3) | 0]), j = m.t[i] * 3, q = [0, 1, 2].map((c) => Math.round(m.p[j + c] * Q)), k = `${g},${q}`;
    let l = at.get(k);
    if (!l) at.set(k, (l = []));
    let v = l.find((u) => A[u * 3] * m.n[j] + A[u * 3 + 1] * m.n[j + 1] + A[u * 3 + 2] * m.n[j + 2] > 0.8);
    if (v === undefined) {
      l.push((v = reg.push(g) - 1));
      P.push(...q.map((c) => c / Q));
      A.push(m.n[j], m.n[j + 1], m.n[j + 2]);
    }
    idx[i] = v;
  }
  const [res] = MeshoptSimplifier.simplifyWithAttributes(idx, new Float32Array(P), 3, new Float32Array(A.map((v) => v * 0.006)), 3, [1, 1, 1], null, 0, 0.001, ['ErrorAbsolute']);
  const o = new Mesh();
  o.p = P;
  o.n = A;
  for (let i = 0; i < res.length; i += 3) o.tri(res[i], res[i + 1], res[i + 2], names[reg[res[i]]]);
  return o;
}

/** Regions named "a|b" are region a of a separate body b: bodies never share corners. */
export function joint(whole: Mesh, o: JointOpts): Mesh {
  const m = thin(whole);
  const names = [...new Set(m.r)], body = names.map((r) => r.split('|')[1] ?? ''), W = names.map((r) => o.weight?.(r) ?? 1), S = names.map((r) => o.shine?.(r) ?? 0.004), R = names.map((r) => o.rim?.(r) ?? 1), T = names.map((r) => (o.twice?.(r) ? 2 : 1));
  // One vertex per place; each corner of a triangle keeps its own normal.
  const P: V3[] = [], at = new Map<string, number>(), F: number[][] = [], M: number[] = [], N: V3[][] = [], of: number[][] = [];
  const vert = (i: number, b: string) => {
    const p = m.P(i), k = `${b}${Math.round(p[0] * Q)},${Math.round(p[1] * Q)},${Math.round(p[2] * Q)}`;
    let v = at.get(k);
    if (v === undefined) at.set(k, (v = P.push(p) - 1)), of.push([]);
    return v;
  };
  for (let i = 0; i < m.r.length; i++) {
    const g = names.indexOf(m.r[i]), c = [0, 1, 2].map((k) => m.t[i * 3 + k]), f = c.map((q) => vert(q, body[g]));
    if (f[0] === f[1] || f[1] === f[2] || f[2] === f[0]) continue;
    for (const v of f) of[v].push(F.length);
    F.push(f);
    M.push(g);
    N.push(c.map((q) => nrm(m.N(q))));
  }
  /** Triangles nobody can see (behind glass, inside bumpers) give way first, and don't count. */
  const seen = visible(F.map((f) => f.map((v) => P[v])), M.map((g) => T[g] > 1)).map((s, i) => s || !!o.always?.(names[M[i]]));
  const dead = new Uint8Array(F.length), dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const face = (f: number[]) => cross(addv(P[f[1]], P[f[0]], -1), addv(P[f[2]], P[f[0]], -1));
  const key = (a: number, b: number) => (a < b ? a * 67108864 + b : b * 67108864 + a);
  let left = 0;
  M.forEach((g, i) => (left += seen[i] ? T[g] : 0));
  const kill = (i: number) => {
    if (dead[i]) return;
    dead[i] = 1;
    if (seen[i]) left -= T[M[i]];
    for (const v of F[i]) of[v].splice(of[v].indexOf(i), 1);
  };
  tidy();

  /** Drops loose specks and paints over small patches: from afar they are noise, and their outlines cost more than all else. */
  function tidy() {
    const small = o.small ?? 0;
    if (!small) return;
    for (const loose of [true, false]) {
      const been = new Uint8Array(F.length);
      for (let s = 0; s < F.length; s++) {
        if (been[s] || dead[s]) continue;
        const l = [s], lo = [9, 9, 9], hi = [-9, -9, -9], round = new Map<number, number>();
        been[s] = 1;
        let kept = false;
        for (let q = 0; q < l.length; q++) {
          const f = F[l[q]];
          kept ||= !!o.keep?.(names[M[l[q]]]);
          for (let k = 0; k < 3; k++) {
            const a = f[k], b = f[(k + 1) % 3];
            for (let c = 0; c < 3; c++) (lo[c] = Math.min(lo[c], P[a][c])), (hi[c] = Math.max(hi[c], P[a][c]));
            for (const j of of[a]) {
              if (j === l[q] || !F[j].includes(b)) continue;
              if (!loose && M[j] !== M[s]) round.set(M[j], (round.get(M[j]) ?? 0) + Math.hypot(...addv(P[a], P[b], -1)));
              else if (!been[j]) (been[j] = 1), l.push(j);
            }
          }
        }
        if (kept || Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) > small) continue;
        if (loose) l.forEach(kill);
        else if (round.size) {
          const to = [...round].sort((a, b) => b[1] - a[1])[0][0];
          for (const i of l) (left += seen[i] ? T[to] - T[M[i]] : 0), (M[i] = to);
        }
      }
    }
  }

  // Squared distance to the planes a vertex stands for: of its triangles, and upright ones along its outlines.
  const n = P.length, G = new Float64Array(n * 11), B = new Float64Array(n * 11), turn = new Float64Array(n);
  const plane = (A: Float64Array, v: number, q: V3, p: V3, w: number) => {
    const d = -dot(q, p), i = v * 11;
    A[i] += w * q[0] * q[0]; A[i + 1] += w * q[0] * q[1]; A[i + 2] += w * q[0] * q[2]; A[i + 3] += w * q[0] * d;
    A[i + 4] += w * q[1] * q[1]; A[i + 5] += w * q[1] * q[2]; A[i + 6] += w * q[1] * d;
    A[i + 7] += w * q[2] * q[2]; A[i + 8] += w * q[2] * d; A[i + 9] += w * d * d; A[i + 10] += w;
  };
  const off = (A: Float64Array, v: number, [x, y, z]: V3) => {
    const i = v * 11;
    return A[i + 10] ? Math.max(0, (A[i] * x * x + 2 * A[i + 1] * x * y + 2 * A[i + 2] * x * z + 2 * A[i + 3] * x + A[i + 4] * y * y + 2 * A[i + 5] * y * z + 2 * A[i + 6] * y + A[i + 7] * z * z + 2 * A[i + 8] * z + A[i + 9]) / A[i + 10]) : 0;
  };
  /** Triangles on an edge. */
  const on = (a: number, b: number) => of[a].filter((i) => F[i].includes(b));
  /** An outline: where a surface ends or meets another. */
  const line = (l: number[]) => l.length !== 2 || M[l[0]] !== M[l[1]];
  for (let i = 0; i < F.length; i++) {
    if (dead[i]) continue;
    const f = F[i], g = face(f), a = Math.hypot(...g), q = nrm(g);
    if (a < 1e-12) continue;
    for (let k = 0; k < 3; k++) {
      plane(G, f[k], q, P[f[k]], a);
      const u = f[k], v = f[(k + 1) % 3];
      if (!line(on(u, v))) continue;
      const e = addv(P[v], P[u], -1), w = dot(e, e) * (seen[i] ? 1 : 0.05), s = nrm(cross(e, q));
      plane(B, u, s, P[u], w);
      plane(B, v, s, P[u], w);
    }
  }

  // Cheapest collapse first (u onto its neighbour v); stale entries are told by their stamp.
  const stamp = new Uint32Array(n), live = new Uint32Array(n), H: [number, number, number, number, number, number][] = [];
  let serial = 0;
  const push = (e: (typeof H)[number]) => {
    let i = H.push(e) - 1;
    for (; i && H[(i - 1) >> 1][0] > e[0]; i = (i - 1) >> 1) H[i] = H[(i - 1) >> 1];
    H[i] = e;
  };
  const pop = () => {
    const top = H[0], e = H.pop()!;
    if (H.length) {
      let i = 0;
      for (let c = 1; c < H.length; c = i * 2 + 1) {
        if (c + 1 < H.length && H[c + 1][0] < H[c][0]) c++;
        if (H[c][0] >= e[0]) break;
        H[i] = H[c];
        i = c;
      }
      H[i] = e;
    }
    return top;
  };
  /** The normal at v that carries on the surface `g` which had normal q at a neighbour. */
  const carry = (v: number, g: number, q: V3): V3 => {
    let best: V3 | null = null, d = 0.35;
    for (const i of of[v]) if (M[i] === g) { const c = N[i][F[i].indexOf(v)], k = dot(c, q); if (k > d) (d = k), (best = c); }
    return best ?? q;
  };
  const far2 = (a: number, b: number) => (P[a][0] - P[b][0]) ** 2 + (P[a][1] - P[b][1]) ** 2 + (P[a][2] - P[b][2]) ** 2;
  const long = (t: number[]) => Math.max(far2(t[0], t[1]), far2(t[1], t[2]), far2(t[2], t[0]));
  const ring = (u: number) => {
    const s = new Set<number>();
    for (const i of of[u]) for (const q of F[i]) if (q !== u) s.add(q);
    return s;
  };
  /** Where u may go: a vertex on an outline stays on it. */
  const ways = (u: number, near: Set<number>) => {
    const rim = [...near].filter((q) => line(on(u, q)));
    return { to: rim.length ? rim : [...near], seams: rim.filter((q) => on(u, q).some((i) => seen[i])) };
  };
  /** How far outlines `seams` through u come to lie from it when u moves onto v (the quadrics average, and let a corner slip along a long straight edge). */
  const strays = (u: number, v: number, seams: number[]) => {
    let d = 0;
    for (const w of seams) {
      if (w === v) continue;
      const e = addv(P[v], P[w], -1), p = addv(P[u], P[w], -1), k = Math.min(1, Math.max(0, dot(p, e) / (dot(e, e) || 1)));
      d = Math.max(d, Math.hypot(...addv(p, e, -k)));
    }
    return d;
  };
  /** (Of the last price: how far the shading turned.) */
  let bent = 0;
  /** What moving u onto v costs (m), or -1 if it can't be done. */
  const price = (u: number, v: number, mine: Set<number>, seams: number[] = []) => {
    const both = on(u, v);
    if (!both.length) return -1;
    let rim = 1;
    let common = 0;
    const theirs = ring(v);
    for (const q of mine) if (theirs.has(q)) common++;
    // (Sheets folded flat share their far corners, so those are counted, not the triangles.)
    if (common !== new Set(both.map((i) => F[i].find((q) => q !== u && q !== v))).size) return -1;
    let w = 0, bend = 0, area = 0;
    for (const i of of[u]) {
      const f = F[i], a0 = face(f), A = Math.hypot(...a0), g = M[i];
      w = Math.max(w, seen[i] ? W[g] : 0.1);
      if (seen[i]) rim = Math.max(rim, R[g]);
      const q = N[i][f.indexOf(u)];
      bend += A * S[g] * Math.hypot(...addv(carry(v, g, q), q, -1));
      area += A;
      if (f.includes(v)) continue;
      const f1 = f.map((c) => (c === u ? v : c)), a1 = face(f1), A1 = Math.hypot(...a1);
      const s1 = A1 / long(f1);
      if (s1 < 0.03 && s1 < (A / long(f)) * 0.9) return -1;
      if (A > 1e-10 && dot(a0, a1) < 0.3 * A * A1) return -1;
    }
    bent = bend / (area || 1);
    return w * Math.max(Math.sqrt(off(G, u, P[v]) + rim * rim * off(B, u, P[v])), rim * strays(u, v, seams)) + turn[u] + bent + 1e-7 * Math.hypot(...addv(P[u], P[v], -1));
  };
  const offer = (u: number) => {
    let best = -1, to = -1;
    const near = ring(u), way = ways(u, near);
    for (const v of way.to) {
      const c = price(u, v, near, way.seams);
      if (c >= 0 && (to < 0 || c < best)) (best = c), (to = v);
    }
    live[u] = to < 0 ? 0 : ++serial;
    if (to >= 0) push([best, u, to, stamp[u], stamp[to], serial]);
  };
  for (let v = 0; v < n; v++) if (of[v].length) offer(v);
  while (H.length && left > o.target) {
    const [c, u, v, su, sv, id] = pop();
    if (c > o.error) break;
    if (!of[u].length || live[u] !== id) continue;
    // Costs hardly ever fall, so a changed neighbourhood is only looked at again when its turn comes.
    if (su !== stamp[u] || sv !== stamp[v]) { offer(u); continue; }
    price(u, v, ring(u));
    const drift = Math.max(turn[v], turn[u] + bent);
    for (const i of [...of[u]]) {
      if (F[i].includes(v)) continue;
      const k = F[i].indexOf(u);
      N[i][k] = carry(v, M[i], N[i][k]);
    }
    for (const i of [...of[u]]) {
      if (F[i].includes(v)) { kill(i); continue; }
      F[i][F[i].indexOf(u)] = v;
      of[v].push(i);
    }
    of[u] = [];
    for (let k = 0; k < 11; k++) (G[v * 11 + k] += G[u * 11 + k]), (B[v * 11 + k] += B[u * 11 + k]);
    turn[v] = drift;
    stamp[v]++;
    for (const q of ring(v)) { stamp[q]++; if (!live[q]) offer(q); }
    offer(v);
  }

  const rest = F.map((_, i) => i).filter((i) => !dead[i]), show = visible(rest.map((i) => F[i].map((v) => P[v])), rest.map((i) => T[M[i]] > 1));
  rest.forEach((i, k) => { if (!show[k] && !o.always?.(names[M[i]])) kill(i); });
  const out = new Mesh(), made = new Map<string, number>();
  for (let i = 0; i < F.length; i++) {
    if (dead[i]) continue;
    const flat = nrm(face(F[i])), c = F[i].map((v, k) => {
      // (Shading left over from a corner that is gone would show as a smudge.)
      const q = dot(N[i][k], flat) > 0.7 ? N[i][k] : flat, id = `${v},${M[i]},${q.map((x) => Math.round(x * 50))}`;
      let j = made.get(id);
      if (j === undefined) made.set(id, (j = out.add(P[v], q)));
      return j;
    });
    out.tri(c[0], c[1], c[2], names[M[i]]);
  }
  return out;
}

/** Which triangles can be seen from anywhere round the car, at road height or above (one side will do); `two`: there is a mirrored one too. */
function visible(tri: V3[][], two: boolean[]): boolean[] {
  const got = tri.map(() => false), L = tri.reduce((a, t) => Math.max(a, t[0][2]), 0), S = 1100, px = (L + 0.6) / S, depth = new Float32Array(S * S), id = new Int32Array(S * S), q = new Float64Array(9);
  for (const up of [0.02, 0.25, 0.6, 1.1, 1.55])
    for (let k = 0; k < (up > 1.5 ? 1 : 6); k++) {
      const a = ((k + 0.5) / 6 - 0.5) * Math.PI, d: V3 = [Math.cos(a) * Math.cos(up), Math.sin(up), Math.sin(a) * Math.cos(up)], r: V3 = [-Math.sin(a), 0, Math.cos(a)], h = cross(d, r);
      depth.fill(-99);
      id.fill(-1);
      tri.forEach((t, i) => {
        for (let sx = 1; sx >= (two[i] ? -1 : 1); sx -= 2) {
          for (let c = 0; c < 3; c++) {
            const x = sx * t[c][0], y = t[c][1] - 0.8, s = t[c][2] - L / 2;
            q[c * 3] = (x * r[0] + s * r[2]) / px + S / 2;
            q[c * 3 + 1] = (x * h[0] + y * h[1] + s * h[2]) / px + S / 2;
            q[c * 3 + 2] = x * d[0] + y * d[1] + s * d[2];
          }
          const [ax, ay, az, bx, by, bz, cx, cy, cz] = q, area = (bx - ax) * (cy - ay) - (cx - ax) * (by - ay);
          // (Drawn from the front only: one facing away neither shows nor hides what is behind it.)
          if (area * sx < 1e-6) continue;
          const x0 = Math.max(0, Math.ceil(Math.min(ax, bx, cx))), x1 = Math.min(S - 1, Math.max(ax, bx, cx)), y1 = Math.min(S - 1, Math.max(ay, by, cy));
          for (let y = Math.max(0, Math.ceil(Math.min(ay, by, cy))); y <= y1; y++)
            for (let x = x0; x <= x1; x++) {
              const u = ((bx - x) * (cy - y) - (cx - x) * (by - y)) / area, v = ((cx - x) * (ay - y) - (ax - x) * (cy - y)) / area;
              if (u < 0 || v < 0 || u + v > 1) continue;
              const z = u * az + v * bz + (1 - u - v) * cz, o = y * S + x;
              if (z > depth[o]) (depth[o] = z), (id[o] = i);
            }
        }
      });
      for (const i of id) if (i >= 0) got[i] = true;
    }
  return got;
}
