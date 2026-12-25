/** The people's one picture (in two layers), for bake-people.ts: cells handed out, meshes painted into them by their texture coordinates. */
import { clamp, image, type Img, type V3 } from './geom.ts';

export interface Cell { x: number; y: number; w: number; h: number }
export const WIDE = 2048, HIGH = 1024;
/** Texture values at this level leave a tint as it is; brighter ones lift it. */
export const EVEN = 200 / 255;

/** Lays cells in rows, tallest first. */
export function layout(want: { id: string; w: number; h: number }[]) {
  const got: Record<string, Cell> = {};
  let x = 0, y = 0, row = 0;
  for (const c of [...want].sort((a, b) => b.h - a.h || b.w - a.w)) {
    if (x + c.w > WIDE) (x = 0), (y += row), (row = 0);
    got[c.id] = { x, y, w: c.w, h: c.h };
    x += c.w;
    row = Math.max(row, c.h);
  }
  return { cells: got, high: y + row };
}

/** One cell being painted: colour (share of the tint, 1 = as it is), the surface's direction, how much of it is hair. */
export class Patch {
  readonly w: number;
  readonly h: number;
  readonly c: Float32Array;
  readonly n: Float32Array;
  readonly hair: Float32Array;
  readonly map: Float32Array;
  private top: Float32Array;
  private on: Uint8Array;
  constructor(w: number, h: number) {
    (this.w = w), (this.h = h);
    this.c = new Float32Array(w * h * 3).fill(1);
    this.n = new Float32Array(w * h * 3);
    this.hair = new Float32Array(w * h);
    this.map = new Float32Array(w * h * 2);
    this.top = new Float32Array(w * h).fill(-Infinity);
    this.on = new Uint8Array(w * h);
  }
  /** Calls f for every texel of a triangle given by texture coordinates 0..1. */
  fill(a: ArrayLike<number>, b: ArrayLike<number>, c: ArrayLike<number>, f: (i: number, w: V3) => void, slack = 0.02) {
    const { w, h } = this, ax = a[0] * w, ay = a[1] * h, bx = b[0] * w, by = b[1] * h, cx = c[0] * w, cy = c[1] * h, d = (bx - ax) * (cy - ay) - (cx - ax) * (by - ay);
    if (Math.abs(d) < 1e-9) return;
    const x0 = Math.max(0, Math.floor(Math.min(ax, bx, cx) - 1)), x1 = Math.min(w - 1, Math.ceil(Math.max(ax, bx, cx) + 1)), y0 = Math.max(0, Math.floor(Math.min(ay, by, cy) - 1)), y1 = Math.min(h - 1, Math.ceil(Math.max(ay, by, cy) + 1));
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const px = x + 0.5 - ax, py = y + 0.5 - ay, v = (px * (cy - ay) - (cx - ax) * py) / d, q = ((bx - ax) * py - px * (by - ay)) / d, u = 1 - v - q;
      if (u >= -slack && v >= -slack && q >= -slack) f(y * w + x, [u, v, q]);
    }
  }
  put(i: number, depth: number, n: ArrayLike<number>, c: ArrayLike<number>, hair: number) {
    if (depth < this.top[i]) return;
    this.top[i] = depth;
    this.on[i] = 1;
    for (let k = 0; k < 3; k++) (this.n[i * 3 + k] = n[k]), (this.c[i * 3 + k] = c[k]);
    this.hair[i] = hair;
  }
  /** Marks a texel as painted. */
  touch(i: number) {
    this.on[i] = 1;
  }
  /** Turns the directions into ones relative to the coarse mesh's own (as the shader's cotangent frame will turn them back). */
  against(p: ArrayLike<number>, n: ArrayLike<number>, uv: ArrayLike<number>, t: ArrayLike<number>, gain = 1) {
    const { w, h, map } = this;
    for (let i = 0; i < t.length; i += 3) {
      const [A, B, C] = [t[i], t[i + 1], t[i + 2]], P = (v: number, k: number) => p[v * 3 + k];
      const q0 = [0, 1, 2].map((k) => P(B, k) - P(A, k)), q1 = [0, 1, 2].map((k) => P(C, k) - P(A, k));
      const s0 = [uv[B * 2] - uv[A * 2], uv[B * 2 + 1] - uv[A * 2 + 1]], s1 = [uv[C * 2] - uv[A * 2], uv[C * 2 + 1] - uv[A * 2 + 1]];
      // (The shader measures v and u in whole-texture terms: the cell's own shape comes in.)
      const [kx, ky] = [w / WIDE, h / HIGH];
      this.fill([uv[A * 2], uv[A * 2 + 1]], [uv[B * 2], uv[B * 2 + 1]], [uv[C * 2], uv[C * 2 + 1]], (j, W) => {
        const N = [0, 1, 2].map((k) => n[A * 3 + k] * W[0] + n[B * 3 + k] * W[1] + n[C * 3 + k] * W[2]), l = Math.hypot(N[0], N[1], N[2]) || 1;
        for (let k = 0; k < 3; k++) N[k] /= l;
        const a = cross(q1, N), b = cross(N, q0), T = [0, 1, 2].map((k) => (a[k] * s0[0] + b[k] * s1[0]) * kx), U = [0, 1, 2].map((k) => (a[k] * s0[1] + b[k] * s1[1]) * ky);
        const S = Math.sqrt(Math.max(dot(T, T), dot(U, U))) || 1, m = [this.n[j * 3], this.n[j * 3 + 1], this.n[j * 3 + 2]];
        const z = dot(m, N), tt = dot(T, T) / S / S, uu = dot(U, U) / S / S, tu = dot(T, U) / S / S, mt = dot(m, T) / S, mu = dot(m, U) / S, det = tt * uu - tu * tu;
        if (z < 0.1 || det < 1e-6) return;
        const x = clamp(((mt * uu - mu * tu) / det) * gain, -3, 3), y = clamp(((mu * tt - mt * tu) / det) * gain, -3, 3), r = Math.hypot(x, y, z);
        map[j * 2] = x / r;
        map[j * 2 + 1] = y / r;
      });
    }
  }
  /** Spreads what is painted over the empty texels round it, so nothing foreign shows at the seams. */
  bleed(n = 8) {
    const { w, h, on, c, hair, map } = this;
    for (let k = 0; k < n; k++) {
      const was = on.slice();
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const i = y * w + x;
        if (was[i]) continue;
        let m = 0;
        const s = [0, 0, 0, 0, 0, 0];
        for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) {
          const X = x + a, Y = y + b, j = Y * w + X;
          if (X < 0 || Y < 0 || X >= w || Y >= h || !was[j]) continue;
          m++;
          for (let q = 0; q < 3; q++) s[q] += c[j * 3 + q];
          s[3] += hair[j];
          s[4] += map[j * 2];
          s[5] += map[j * 2 + 1];
        }
        if (!m) continue;
        on[i] = 1;
        for (let q = 0; q < 3; q++) c[i * 3 + q] = s[q] / m;
        hair[i] = s[3] / m;
        map[i * 2] = s[4] / m;
        map[i * 2 + 1] = s[5] / m;
      }
    }
  }
}
const dot = (a: number[], b: number[]) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: number[], b: number[]) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

/** The two layers: colour, and direction x, y with the share of hair. */
export function sheets(): { col: Img; nor: Img } {
  const col = image(WIDE, HIGH, 3, EVEN), nor = image(WIDE, HIGH, 3, 0.5);
  for (let i = 2; i < nor.d.length; i += 3) nor.d[i] = 0;
  return { col, nor };
}
export function paste(s: { col: Img; nor: Img }, at: Cell, p: Pick<Patch, 'w' | 'h' | 'c' | 'hair' | 'map'>) {
  for (let y = 0; y < p.h; y++) for (let x = 0; x < p.w; x++) {
    const i = y * p.w + x, o = ((at.y + y) * WIDE + at.x + x) * 3;
    for (let k = 0; k < 3; k++) s.col.d[o + k] = clamp(p.c[i * 3 + k] * EVEN);
    s.nor.d[o] = p.map[i * 2] * 0.5 + 0.5;
    s.nor.d[o + 1] = p.map[i * 2 + 1] * 0.5 + 0.5;
    s.nor.d[o + 2] = clamp(p.hair[i]);
  }
}
