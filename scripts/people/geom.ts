/** Mesh tools for scripts/people: normals, smoothing, rays, pictures. */
import { execFileSync } from 'node:child_process';

export type V3 = [number, number, number];
export const clamp = (v: number, a = 0, b = 1) => (v < a ? a : v > b ? b : v);
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
/** 0 at a, 1 at b (a may be above b), eased. */
export const ramp = (v: number, a: number, b: number) => {
  const t = clamp((v - a) / (b - a));
  return t * t * (3 - 2 * t);
};
/** A curve through [at, value] points, straight between them. */
export const line = (t: number[][], v: number) => {
  if (v <= t[0][0]) return t[0][1];
  for (let k = 1; k < t.length; k++) if (v <= t[k][0]) return lerp(t[k - 1][1], t[k][1], (v - t[k - 1][0]) / (t[k][0] - t[k - 1][0]));
  return t[t.length - 1][1];
};
/** Repeatable random numbers. */
export const random = (seed: number) => () => {
  seed = (Math.imul(seed ^ (seed >>> 15), 0x2c1b3c6d) + 0x9e3779b1) | 0;
  seed ^= seed >>> 13;
  return (seed >>> 0) / 4294967296;
};
/** Smooth noise, about -1 to 1. */
export const noise = (x: number, y: number, z = 0) => {
  const h = (i: number, j: number, k: number) => {
    let n = (Math.imul(i, 374761393) + Math.imul(j, 668265263) + Math.imul(k, 2147483647 ^ 0x5bd1e995)) | 0;
    n = Math.imul(n ^ (n >>> 13), 1274126177);
    return ((n ^ (n >>> 16)) >>> 0) / 2147483648 - 1;
  };
  const f = (v: number) => v * v * (3 - 2 * v), i = Math.floor(x), j = Math.floor(y), k = Math.floor(z), u = f(x - i), v = f(y - j), w = f(z - k);
  const s = (dk: number) => lerp(lerp(h(i, j, k + dk), h(i + 1, j, k + dk), u), lerp(h(i, j + 1, k + dk), h(i + 1, j + 1, k + dk), u), v);
  return lerp(s(0), s(1), w);
};

/** Smooth normals; `same`: for each vertex, the one whose normal it shares (split at a texture seam). */
export function normals(p: ArrayLike<number>, t: ArrayLike<number>, same?: ArrayLike<number>) {
  const n = new Float32Array(p.length), s = (i: number) => (same ? same[i] : i);
  for (let i = 0; i < t.length; i += 3) {
    const a = t[i] * 3, b = t[i + 1] * 3, c = t[i + 2] * 3;
    const ux = p[b] - p[a], uy = p[b + 1] - p[a + 1], uz = p[b + 2] - p[a + 2], vx = p[c] - p[a], vy = p[c + 1] - p[a + 1], vz = p[c + 2] - p[a + 2];
    const x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx;
    for (let k = 0; k < 3; k++) {
      const q = s(t[i + k]) * 3;
      n[q] += x;
      n[q + 1] += y;
      n[q + 2] += z;
    }
  }
  for (let i = 0; i < n.length / 3; i++) {
    const q = s(i) * 3;
    if (q === i * 3) {
      const l = Math.hypot(n[q], n[q + 1], n[q + 2]) || 1;
      n[q] /= l;
      n[q + 1] /= l;
      n[q + 2] /= l;
    }
  }
  if (same) for (let i = 0; i < n.length / 3; i++) for (let k = 0; k < 3; k++) n[i * 3 + k] = n[same[i] * 3 + k];
  return n;
}

/** For each vertex, its neighbours. */
export function ring(count: number, t: ArrayLike<number>) {
  const r: Set<number>[] = Array.from({ length: count }, () => new Set());
  for (let i = 0; i < t.length; i += 3) for (let k = 0; k < 3; k++) {
    r[t[i + k]].add(t[i + ((k + 1) % 3)]);
    r[t[i + ((k + 1) % 3)]].add(t[i + k]);
  }
  return r.map((s) => [...s]);
}
/** Averages each vertex with its neighbours, `n` times; `how` much, per vertex. */
export function smooth(p: Float32Array, r: number[][], n: number, how: (i: number) => number = () => 1) {
  let a = Float32Array.from(p), b = Float32Array.from(p);
  const w = r.map((_, i) => how(i));
  for (let k = 0; k < n; k++) {
    for (let i = 0; i < r.length; i++) {
      if (!w[i] || !r[i].length) continue;
      for (let c = 0; c < 3; c++) {
        let s = 0;
        for (const j of r[i]) s += a[j * 3 + c];
        b[i * 3 + c] = lerp(a[i * 3 + c], s / r[i].length, w[i]);
      }
    }
    [a, b] = [b, a];
    b.set(a);
  }
  return a;
}

/** Triangles in boxes in boxes, for rays and nearest points. */
export class Tree {
  private o: Uint32Array;
  private nodes: Float64Array;
  private kids: Int32Array;
  private n = 0;
  p: ArrayLike<number>;
  t: ArrayLike<number>;
  constructor(p: ArrayLike<number>, t: ArrayLike<number>) {
    this.p = p;
    this.t = t;
    const m = t.length / 3, cen = new Float32Array(m * 3);
    this.o = Uint32Array.from({ length: m }, (_, i) => i);
    for (let i = 0; i < m; i++) for (let k = 0; k < 3; k++) cen[i * 3 + k] = (p[t[i * 3] * 3 + k] + p[t[i * 3 + 1] * 3 + k] + p[t[i * 3 + 2] * 3 + k]) / 3;
    this.nodes = new Float64Array(Math.max(1, m * 2) * 6);
    this.kids = new Int32Array(Math.max(1, m * 2) * 2);
    const build = (a: number, b: number): number => {
      const id = this.n++, q = id * 6, N = this.nodes;
      for (let k = 0; k < 3; k++) (N[q + k] = Infinity), (N[q + 3 + k] = -Infinity);
      for (let i = a; i < b; i++) for (let v = 0; v < 3; v++) for (let k = 0; k < 3; k++) {
        const x = p[t[this.o[i] * 3 + v] * 3 + k];
        if (x < N[q + k]) N[q + k] = x;
        if (x > N[q + 3 + k]) N[q + 3 + k] = x;
      }
      if (b - a <= 4) {
        this.kids[id * 2] = -a - 1;
        this.kids[id * 2 + 1] = b;
        return id;
      }
      let ax = 0;
      for (let k = 1; k < 3; k++) if (N[q + 3 + k] - N[q + k] > N[q + 3 + ax] - N[q + ax]) ax = k;
      const part = this.o.subarray(a, b).sort((i, j) => cen[i * 3 + ax] - cen[j * 3 + ax]), mid = a + (part.length >> 1);
      const l = build(a, mid), r = build(mid, b);
      this.kids[id * 2] = l;
      this.kids[id * 2 + 1] = r;
      return id;
    };
    if (m) build(0, m);
  }
  /** Nearest hit along a ray within `far`: [distance, triangle, u, v, whether from the front], or null. */
  ray(o: ArrayLike<number>, d: ArrayLike<number>, far = Infinity, any = false): { d: number; i: number; u: number; v: number; front: boolean } | null {
    if (!this.o.length) return null;
    const { nodes: N, kids: K, p, t } = this, st = [0], inv = [1 / d[0], 1 / d[1], 1 / d[2]];
    let best: { d: number; i: number; u: number; v: number; front: boolean } | null = null;
    while (st.length) {
      const id = st.pop()!, q = id * 6;
      let a = 0, b = far;
      for (let k = 0; k < 3; k++) {
        const x = (N[q + k] - 1e-7 - o[k]) * inv[k], y = (N[q + 3 + k] + 1e-7 - o[k]) * inv[k];
        a = Math.max(a, Math.min(x, y));
        b = Math.min(b, Math.max(x, y));
      }
      if (!(a <= b)) continue;
      if (K[id * 2] >= 0) {
        st.push(K[id * 2], K[id * 2 + 1]);
        continue;
      }
      for (let k = -K[id * 2] - 1; k < K[id * 2 + 1]; k++) {
        const i = this.o[k], A = t[i * 3] * 3, B = t[i * 3 + 1] * 3, C = t[i * 3 + 2] * 3;
        const e1x = p[B] - p[A], e1y = p[B + 1] - p[A + 1], e1z = p[B + 2] - p[A + 2], e2x = p[C] - p[A], e2y = p[C + 1] - p[A + 1], e2z = p[C + 2] - p[A + 2];
        const hx = d[1] * e2z - d[2] * e2y, hy = d[2] * e2x - d[0] * e2z, hz = d[0] * e2y - d[1] * e2x, det = e1x * hx + e1y * hy + e1z * hz;
        if (Math.abs(det) < 1e-14) continue;
        const sx = o[0] - p[A], sy = o[1] - p[A + 1], sz = o[2] - p[A + 2], u = (sx * hx + sy * hy + sz * hz) / det;
        if (u < -1e-6 || u > 1 + 1e-6) continue;
        const qx = sy * e1z - sz * e1y, qy = sz * e1x - sx * e1z, qz = sx * e1y - sy * e1x, v = (d[0] * qx + d[1] * qy + d[2] * qz) / det;
        if (v < -1e-6 || u + v > 1 + 1e-6) continue;
        const h = (e2x * qx + e2y * qy + e2z * qz) / det;
        if (h < 0 || h > far) continue;
        far = h;
        best = { d: h, i, u, v, front: det > 0 };
        if (any) return best;
      }
    }
    return best;
  }
  /** Nearest point on the triangles: distance, triangle, weights of its corners. */
  near(x: number, y: number, z: number, far = Infinity) {
    const { nodes: N, kids: K, p, t } = this, st = [0], best = { d: far, i: -1, w: [1, 0, 0] as V3 };
    let d2 = far * far;
    const box = (id: number) => {
      const q = id * 6, a = Math.max(N[q] - x, 0, x - N[q + 3]), b = Math.max(N[q + 1] - y, 0, y - N[q + 4]), c = Math.max(N[q + 2] - z, 0, z - N[q + 5]);
      return a * a + b * b + c * c;
    };
    while (st.length) {
      const id = st.pop()!;
      if (box(id) >= d2) continue;
      if (K[id * 2] >= 0) {
        const l = K[id * 2], r = K[id * 2 + 1];
        if (box(l) < box(r)) st.push(r, l);
        else st.push(l, r);
        continue;
      }
      for (let k = -K[id * 2] - 1; k < K[id * 2 + 1]; k++) {
        const i = this.o[k], A = t[i * 3] * 3, B = t[i * 3 + 1] * 3, C = t[i * 3 + 2] * 3;
        const abx = p[B] - p[A], aby = p[B + 1] - p[A + 1], abz = p[B + 2] - p[A + 2], acx = p[C] - p[A], acy = p[C + 1] - p[A + 1], acz = p[C + 2] - p[A + 2];
        const apx = x - p[A], apy = y - p[A + 1], apz = z - p[A + 2];
        const d00 = abx * abx + aby * aby + abz * abz, d01 = abx * acx + aby * acy + abz * acz, d11 = acx * acx + acy * acy + acz * acz, d20 = apx * abx + apy * aby + apz * abz, d21 = apx * acx + apy * acy + apz * acz, den = d00 * d11 - d01 * d01;
        let v = den ? (d11 * d20 - d01 * d21) / den : 0, w = den ? (d00 * d21 - d01 * d20) / den : 0;
        if (v < 0 || w < 0 || v + w > 1) {
          // On an edge: the nearest of the three.
          let bd = Infinity, bv = 0, bw = 0;
          const edge = (s: number, f: (s: number) => [number, number]) => {
            const [a, b] = f(clamp(s)), ex = apx - a * abx - b * acx, ey = apy - a * aby - b * acy, ez = apz - a * abz - b * acz, e = ex * ex + ey * ey + ez * ez;
            if (e < bd) (bd = e), (bv = a), (bw = b);
          };
          edge(d00 ? d20 / d00 : 0, (s) => [s, 0]);
          edge(d11 ? d21 / d11 : 0, (s) => [0, s]);
          const bc = d00 - 2 * d01 + d11;
          edge(bc ? (d21 - d20 + d00 - d01) / bc : 0, (s) => [1 - s, s]);
          (v = bv), (w = bw);
        }
        const ex = apx - v * abx - w * acx, ey = apy - v * aby - w * acy, ez = apz - v * abz - w * acz, e = ex * ex + ey * ey + ez * ez;
        if (e < d2) {
          d2 = e;
          best.d = Math.sqrt(e);
          best.i = i;
          best.w = [1 - v - w, v, w];
        }
      }
    }
    return best;
  }
}

/** A picture, `c` numbers (0..1) a pixel. */
export interface Img { w: number; h: number; c: number; d: Float32Array }
export const image = (w: number, h: number, c: number, fill = 0): Img => ({ w, h, c, d: new Float32Array(w * h * c).fill(fill) });
/** Reads a picture with ImageMagick, `c` 1 grey, 3 colour, 4 with alpha; `crop`: part of it (0..1). */
export function read(file: string, w: number, h: number, c: 1 | 3 | 4, crop?: [number, number, number, number]): Img {
  const full = crop ? execFileSync('magick', ['identify', '-format', '%w %h', file]).toString().split(' ').map(Number) : [0, 0];
  const cut = crop ? ['-crop', `${Math.round((crop[2] - crop[0]) * full[0])}x${Math.round((crop[3] - crop[1]) * full[1])}+${Math.round(crop[0] * full[0])}+${Math.round(crop[1] * full[1])}`, '+repage'] : [];
  const b = execFileSync('magick', [file, ...cut, '-resize', `${w}x${h}!`, '-depth', '8', { 1: 'GRAY:-', 3: 'RGB:-', 4: 'RGBA:-' }[c]], { maxBuffer: 1 << 29 });
  return { w, h, c, d: Float32Array.from(b, (v) => v / 255) };
}
/** Colour at (u, v), v down, smoothed between pixels. */
export function sample(m: Img, u: number, v: number, out: number[] = []) {
  const x = clamp(u * m.w - 0.5, 0, m.w - 1), y = clamp(v * m.h - 0.5, 0, m.h - 1), i = Math.floor(x), j = Math.floor(y), I = Math.min(m.w - 1, i + 1), J = Math.min(m.h - 1, j + 1), a = x - i, b = y - j;
  for (let k = 0; k < m.c; k++) out[k] = lerp(lerp(m.d[(j * m.w + i) * m.c + k], m.d[(j * m.w + I) * m.c + k], a), lerp(m.d[(J * m.w + i) * m.c + k], m.d[(J * m.w + I) * m.c + k], a), b);
  return out;
}
/** Softens a picture by about r pixels. */
export function blur(m: Img, r: number): Img {
  let a = Float32Array.from(m.d);
  const { w, h, c } = m, R = Math.max(1, Math.round(r / 1.7));
  for (let pass = 0; pass < 3; pass++)
    for (const across of [true, false]) {
      const b = new Float32Array(a.length), n = across ? w : h, o = across ? h : w, step = (across ? 1 : w) * c, row = (across ? w : 1) * c;
      for (let j = 0; j < o; j++) for (let k = 0; k < c; k++) {
        const s = j * row + k;
        let sum = 0;
        for (let i = -R; i <= R; i++) sum += a[s + clamp(i, 0, n - 1) * step];
        for (let i = 0; i < n; i++) {
          b[s + i * step] = sum / (2 * R + 1);
          sum += a[s + Math.min(n - 1, i + R + 1) * step] - a[s + Math.max(0, i - R) * step];
        }
      }
      a = b;
    }
  return { w, h, c, d: a };
}
/** Writes a picture as WebP (ImageMagick) and gives the file's bytes. */
export function webp(m: Img, quality: number): Uint8Array {
  const raw = Uint8Array.from(m.d, (v) => Math.round(clamp(v) * 255));
  return new Uint8Array(execFileSync('magick', ['-size', `${m.w}x${m.h}`, '-depth', '8', m.c === 1 ? 'GRAY:-' : 'RGB:-', '-quality', String(quality), '-define', 'webp:method=6', '-define', 'webp:use-sharp-yuv=1', 'WEBP:-'], { input: raw, maxBuffer: 1 << 28 }));
}
