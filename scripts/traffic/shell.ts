import * as THREE from 'three/webgpu';

/** Triangles of a car's body with the surface each belongs to. */
export interface Skin { t: number[]; m: string[] }
type Hit = { d: number; m: string } | null;

/** First hit of an axis-aligned ray: along axis `a` from far outside towards minus (dir -1) or plus (dir 1). */
function hit(s: Skin, a: 0 | 1 | 2, dir: 1 | -1, u: number, v: number): Hit {
  const b = (a + 1) % 3, c = (a + 2) % 3, T = s.t;
  let best: Hit = null;
  for (let i = 0; i < T.length; i += 9) {
    const x0 = T[i + b] - u, y0 = T[i + c] - v, x1 = T[i + 3 + b] - u, y1 = T[i + 3 + c] - v, x2 = T[i + 6 + b] - u, y2 = T[i + 6 + c] - v;
    const w0 = x1 * y2 - x2 * y1, w1 = x2 * y0 - x0 * y2, w2 = x0 * y1 - x1 * y0, sum = w0 + w1 + w2;
    if (Math.abs(sum) < 1e-12 || !((w0 >= 0 && w1 >= 0 && w2 >= 0) || (w0 <= 0 && w1 <= 0 && w2 <= 0))) continue;
    const d = (w0 * T[i + a] + w1 * T[i + 3 + a] + w2 * T[i + 6 + a]) / sum;
    if (!best || d * dir < best.d * dir) best = { d, m: s.m[i / 9] };
  }
  return best;
}

/**
 * A car as a tube of sections, for far away: a section wherever the outline or the glass changes
 * (nose, screen foot and head, roof end, tail), each with its corners at the sill, the waist, the
 * window line, the roof edge and the middle of the roof. The simplifier can't get this low without
 * tearing the panels apart. Returns one geometry per surface.
 */
export function shell(s: Skin, L: number): { m: string; geo: THREE.BufferGeometry }[] {
  const top = (z: number, x = 0) => hit(s, 1, -1, z, x), side = (z: number, y: number) => hit(s, 0, -1, y, z), glass = (h: Hit) => h?.m === 'glass';
  const zs = [L / 2 - 0.05, L / 2 - 0.2, -L / 2 + 0.14, -L / 2 + 0.03], step = 0.03;
  // Where the middle of the car changes between metal and glass; a sunroof is not an outline.
  const cuts: number[] = [];
  let was = false;
  for (let z = L / 2 - 0.1; z > -L / 2 + 0.05; z -= step) {
    const g = glass(top(z));
    if (g !== was) cuts.push(z + step / 2);
    was = g;
  }
  if (cuts.length) zs.push(cuts[0], cuts[1] ?? cuts[0] - 0.6, ...(cuts.length > 3 ? cuts.slice(-2) : cuts.slice(2, 3)));
  zs.sort((a, b) => b - a);
  const z = zs.filter((v, i) => i === 0 || i === zs.length - 1 || zs[i - 1] - v > 0.05);
  for (let i = 0; i + 1 < z.length; ) z[i] - z[i + 1] > 0.95 ? z.splice(i + 1, 0, (z[i] + z[i + 1]) / 2) : i++;
  // The window line, where there are windows.
  const belts = z.map((v) => {
    const Y = top(v)?.d ?? 0.8;
    let lo = 0, hi = 0;
    for (let y = 0.7; y < Y - 0.02; y += 0.02) if (glass(side(v, y))) (lo ||= y), (hi = y);
    return hi - lo > 0.15 ? [lo - 0.01, hi + 0.02] : null;
  });
  // Pillars and the like: the line runs on from the windows either side.
  const seen = belts.map((b, i) => (b ? i : -1)).filter((i) => i >= 0);
  for (let i = seen[0] + 1; i < seen[seen.length - 1]; i++) {
    if (belts[i]) continue;
    const a = belts[i - 1]!, j = seen.find((q) => q > i)!, b = belts[j]!, f = (z[i - 1] - z[i]) / (z[i - 1] - z[j]);
    belts[i] = [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f];
  }
  // The ends curve away: where a ray misses, a little less than the section behind.
  const inner = (v: number) => (v > 0 ? v - 0.12 : v + 0.12);
  const ring = z.map((v, i): [number, number][] => {
    const Y = top(v)?.d ?? 0.7, near = belts[i] ?? null, b = near ? near[0] : Y - Math.min(0.14, (Y - 0.6) * 0.5), e = near ? Math.min(near[1], Y - 0.04) : Y - 0.045;
    const w = (y: number, or: number) => side(v, y)?.d ?? (side(inner(v), y)?.d ?? or / 0.92) * 0.92, x1 = Math.max(w(0.55, 0.6), w(0.45, 0.6)), x0 = Math.min(x1, w(0.3, x1 * 0.96)), x2 = w(b, x1 * 0.95), x3 = Math.min(x2, w(e, x2 * 0.9)), x4 = x3 * 0.6;
    return [[x0, 0.27], [x1, Math.min(0.56, b - 0.05)], [x2, b], [x3, e], [x4, Math.max(e, top(v, x4)?.d ?? Y)], [0, Y]];
  });
  const by = new Map<string, number[]>(), quad = (m: string, a: number[], b: number[], c: number[], d: number[]) => {
    if (!by.has(m)) by.set(m, []);
    by.get(m)!.push(...a, ...b, ...c, ...a, ...c, ...d);
  };
  const K = ring[0].length;
  for (let i = 0; i + 1 < z.length; i++)
    for (let k = 0; k + 1 < K; k++) {
      const zc = (z[i] + z[i + 1]) / 2, y = (ring[i][k][1] + ring[i][k + 1][1] + ring[i + 1][k][1] + ring[i + 1][k + 1][1]) / 4, x = (ring[i][k][0] + ring[i][k + 1][0] + ring[i + 1][k][0] + ring[i + 1][k + 1][0]) / 4;
      const h = k < 3 ? side(zc, y) : top(zc, x), m = k < 2 ? 'paint' : glass(h) ? 'glass' : 'paint';
      for (const sx of [1, -1]) {
        const p = (j: number, q: number) => [ring[j][q][0] * sx, ring[j][q][1], z[j]], a = p(i, k), b = p(i + 1, k), c = p(i + 1, k + 1), d = p(i, k + 1);
        if (sx > 0) quad(m, a, b, c, d);
        else quad(m, a, d, c, b);
      }
    }
  // Ends, and the lamps on them.
  for (const [i, dir] of [[0, 1], [z.length - 1, -1]] as const) {
    for (let k = 0; k + 1 < K; k++) {
      const [a, b] = [ring[i][k], ring[i][k + 1]], y = (a[1] + b[1]) / 2, h = hit(s, 2, dir > 0 ? -1 : 1, 0, y), m = h?.m === 'glass' ? 'glass' : k < 2 && h?.m === 'dark' ? 'dark' : 'paint', q = [[a[0], a[1], z[i]], [b[0], b[1], z[i]], [-b[0], b[1], z[i]], [-a[0], a[1], z[i]]];
      if (dir > 0) quad(m, q[0], q[1], q[2], q[3]);
      else quad(m, q[3], q[2], q[1], q[0]);
    }
    const name = dir > 0 ? 'lamp' : 'tail', lo = [9, 9], hi = [0, 0];
    for (let j = 0; j < s.m.length; j++)
      if (s.m[j] === name)
        for (let q = 0; q < 3; q++) {
          const X = s.t[j * 9 + q * 3], Y = s.t[j * 9 + q * 3 + 1];
          if (X < 0.25) continue;
          (lo[0] = Math.min(lo[0], X)), (hi[0] = Math.max(hi[0], X)), (lo[1] = Math.min(lo[1], Y)), (hi[1] = Math.max(hi[1], Y));
        }
    if (hi[0] <= lo[0]) continue;
    const cy = (lo[1] + hi[1]) / 2, hh = Math.min(0.12, (hi[1] - lo[1]) / 2), x1 = Math.min(hi[0] * 0.97, ring[i][1][0] * 0.98), x0 = Math.max(lo[0], x1 - 0.42), at = z[i] + dir * 0.02;
    for (const sx of [1, -1]) {
      const q = [[x1 * sx, cy - hh, at], [x1 * sx, cy + hh, at], [x0 * sx, cy + hh, at], [x0 * sx, cy - hh, at]];
      if (sx * dir > 0) quad(name, q[0], q[1], q[2], q[3]);
      else quad(name, q[3], q[2], q[1], q[0]);
    }
  }
  // Rounded shading along the body, flat across its ends.
  const sum = new Map<string, THREE.Vector3>(), key = (t: number[], i: number) => `${t[i].toFixed(3)},${t[i + 1].toFixed(3)},${t[i + 2].toFixed(3)}`, A = new THREE.Vector3(), B = new THREE.Vector3(), C = new THREE.Vector3();
  const face = (t: number[], i: number) => (A.fromArray(t, i), B.fromArray(t, i + 3).sub(A), C.fromArray(t, i + 6).sub(A), B.cross(C).clone());
  for (const t of by.values()) for (let i = 0; i < t.length; i += 9) { const n = face(t, i), end = Math.abs(n.z) > n.length() * 0.98; if (!end) for (let q = 0; q < 9; q += 3) { const k = key(t, i + q); sum.set(k, (sum.get(k) ?? new THREE.Vector3()).add(n)); } }
  return [...by].map(([m, t]) => {
    const geo = new THREE.BufferGeometry(), nor: number[] = [];
    for (let i = 0; i < t.length; i += 9) {
      const n = face(t, i), end = Math.abs(n.z) > n.length() * 0.98;
      n.normalize();
      for (let q = 0; q < 9; q += 3) {
        const v = end ? n : (sum.get(key(t, i + q)) ?? n).clone().normalize();
        nor.push(v.x, v.y, v.z);
      }
    }
    geo.setAttribute('position', new THREE.Float32BufferAttribute(t, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
    return { m, geo };
  });
}
