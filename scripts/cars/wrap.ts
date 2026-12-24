/** Pieces that wrap round a corner of the body (lamp surrounds, tail lamp frames), raised in one go. */
import { Mesh, addv, cross, cut, nrm, type Pt, type V3, type View } from './engine.ts';
import type { Car } from './parts.ts';

const FAC = { side: 0, front: 2, rear: 2, top: 1 } as const;

/**
 * Turns the skin inside the outlines (one per view, each used where the skin faces that view most) into
 * `to`, stood off the body by `h` (or sunk, negative) along its normals, with a wall round its edge.
 */
export function wrap(c: Car, on: string, views: { view: View; shape: Pt[] }[], o: { to: string; wall?: string; h: number; from?: string[]; where?: (p: V3) => boolean; res?: number }) {
  const m = c.get(on);
  views.forEach((v, k) =>
    cut(m, {
      view: v.view, shape: v.shape, to: '_wrap', from: o.from ?? ['paint'], facing: 0.05, res: o.res ?? 0.012,
      where: (p, n) => (!o.where || o.where(p)) && Math.abs(n[FAC[v.view]]) >= Math.max(0, ...views.filter((u) => u !== v).map((u) => Math.abs(n[FAC[u.view]]))) - (k ? 0.12 : 1e-6),
    }));
  // The pieces, welded by place.
  const q = new Mesh(), at = new Map<string, number>(), keepT: number[] = [], keepR: string[] = [];
  for (let i = 0; i < m.r.length; i++) {
    const t = [m.t[i * 3], m.t[i * 3 + 1], m.t[i * 3 + 2]];
    if (m.r[i] !== '_wrap') {
      keepT.push(...t);
      keepR.push(m.r[i]);
      continue;
    }
    const u = t.map((j) => {
      const p = m.P(j), k = p.map((e) => Math.round(e * 1e4)).join();
      let w = at.get(k);
      if (w === undefined) at.set(k, (w = q.add(p, m.N(j))));
      return w;
    });
    if (u[0] !== u[1] && u[1] !== u[2] && u[2] !== u[0]) q.tri(u[0], u[1], u[2], o.to);
  }
  m.t = keepT;
  m.r = keepR;
  const rim = () => {
    const e = new Map<string, [number, number, number]>();
    for (let i = 0; i < q.r.length; i++)
      for (let k = 0; k < 3; k++) {
        const a = q.t[i * 3 + k], b = q.t[i * 3 + ((k + 1) % 3)];
        if (!e.delete(`${b},${a}`)) e.set(`${a},${b}`, [a, b, i * 3 + k]);
      }
    return [...e.values()];
  };
  // One view's piece may have extra points along the seam: give them to its neighbour too.
  for (let pass = 0; pass < 12; pass++) {
    const e = rim(), pts = [...new Set(e.flatMap((k) => [k[0], k[1]]))], done = new Set<number>();
    for (const [a, b, k] of e) {
      const i = (k / 3) | 0, L = q.dist(a, b);
      if (done.has(i)) continue;
      let best = -1, d = 1e-4;
      for (const v of pts) {
        if (v === a || v === b) continue;
        const la = q.dist(a, v), lb = q.dist(v, b);
        if (la > L || lb > L || la < 1e-5 || lb < 1e-5) continue;
        if (la + lb - L < d) (d = la + lb - L), (best = v);
      }
      if (best < 0) continue;
      const o3 = q.t[i * 3 + (((k % 3) + 2) % 3)];
      if (o3 === best) continue;
      done.add(i);
      q.t[i * 3] = a;
      q.t[i * 3 + 1] = best;
      q.t[i * 3 + 2] = o3;
      q.tri(best, b, o3, q.r[i]);
    }
    if (!done.size) break;
  }
  if (!o.h) return void m.append(q);
  // No wall along the turn itself, where two views' pieces meet edge to edge.
  const all = rim(), edge = all.filter(([a, b]) => {
    const A = q.P(a), B = q.P(b), M = A.map((v, k) => (v + B[k]) / 2), u = nrm(addv(B, A, -1));
    return !all.some(([d, e]) => {
      if (d === a && e === b) return false;
      const D = q.P(d), w = addv(q.P(e), D, -1), l2 = w[0] ** 2 + w[1] ** 2 + w[2] ** 2;
      if (l2 < 1e-12 || (w[0] * u[0] + w[1] * u[1] + w[2] * u[2]) / Math.sqrt(l2) > -0.8) return false;
      const t = Math.max(0, Math.min(1, (w[0] * (M[0] - D[0]) + w[1] * (M[1] - D[1]) + w[2] * (M[2] - D[2])) / l2));
      return Math.hypot(M[0] - D[0] - w[0] * t, M[1] - D[1] - w[1] * t, M[2] - D[2] - w[2] * t) < 0.0012;
    });
  }), base = q.count;
  for (let i = 0; i < base; i++) {
    const p = addv(q.P(i), q.N(i), o.h);
    if (q.p[i * 3] < 1e-6) p[0] = 0;
    q.add(p, q.N(i));
  }
  q.t = q.t.map((i) => i + base);
  for (const [a, b] of edge) {
    if (q.p[a * 3] < 1e-5 && q.p[b * 3] < 1e-5) continue;
    const A = q.P(a), B = q.P(b), C = q.P(b + base), D = q.P(a + base), n = nrm(cross(addv(B, A, -1), addv(D, A, -1))), v = [A, B, C, D].map((p) => q.add(p, n));
    q.tri(v[0], v[1], v[2], o.wall ?? o.to);
    q.tri(v[0], v[2], v[3], o.wall ?? o.to);
  }
  m.append(q);
}

/** A lamp that wraps round a corner, cut as one piece so no slivers of the surround are left along the turn. */
export function wrapLamp(c: Car, on: string, views: { view: View; shape: Pt[] }[], o: { depth: number; lens?: string; bowl?: string; from?: string[]; where?: (p: V3) => boolean }) {
  wrap(c, on, views, { to: '_glass', h: 0, from: o.from, where: o.where, res: 0.008 });
  const all: Pt[] = [[-9, -9], [9, -9], [9, 9], [-9, 9]];
  c.lamp(on, views.map((v) => ({ view: v.view, shape: all })), { depth: o.depth, lens: o.lens, bowl: o.bowl, from: ['_glass'] });
}

/** Lamp reflector with a clean separate rim: rim at `at`, opening towards `look`. */
export function dish(c: Car, at: V3, r: number, look: V3, o: { depth?: number; bulb?: string; size?: number; rim?: string } = {}) {
  const d = o.depth ?? r * 0.7, l = Math.hypot(...look), b = r * (o.size ?? 0.2);
  c.lathe('bowl', at, look, [0.08, 0.3, 0.55, 0.8, 1].map((k): [number, number] => [r * k, -d + d * k * k]), { seg: 24 });
  c.lathe(o.rim ?? 'silver', at, look, [[r, 0], [r * 1.02, 0.004], [r * 1.09, 0.004], [r * 1.1, -0.012]], { seg: 24 });
  c.ball(o.bulb ?? 'head', b, b, b * 1.3, [0, 1, 2].map((k) => at[k] - (look[k] / l) * d * 0.55) as V3, { look, seg: 12 });
}
