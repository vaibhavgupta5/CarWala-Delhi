/** Signed distance shapes (metres, negative inside) and a mesher, for scripts/people/bake-people.ts. */
export type V3 = [number, number, number];
export type Sdf = (x: number, y: number, z: number) => number;

export const clamp = (v: number, a = 0, b = 1) => (v < a ? a : v > b ? b : v);
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
/** 0 at a, 1 at b (a may be above b), eased. */
export const ramp = (v: number, a: number, b: number) => {
  const t = clamp((v - a) / (b - a));
  return t * t * (3 - 2 * t);
};
/** Smooth union and smooth cut (k: how wide the blend is). */
export const join = (a: number, b: number, k: number) => {
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.min(a, b) - (h * h * k) / 4;
};
export const cut = (a: number, b: number, k: number) => -join(-a, b, k);

export const ball = (x: number, y: number, z: number, c: V3, r: V3) => {
  const px = (x - c[0]) / r[0], py = (y - c[1]) / r[1], pz = (z - c[2]) / r[2];
  const k0 = Math.hypot(px, py, pz);
  if (k0 < 1e-4) return -Math.min(...r);
  return (k0 * (k0 - 1)) / Math.hypot(px / r[0], py / r[1], pz / r[2]);
};
/** A rod from a to b, radius ra to rb. */
export const rod = (x: number, y: number, z: number, a: V3, b: V3, ra: number, rb = ra) => {
  const bx = b[0] - a[0], by = b[1] - a[1], bz = b[2] - a[2], px = x - a[0], py = y - a[1], pz = z - a[2];
  const t = clamp((px * bx + py * by + pz * bz) / (bx * bx + by * by + bz * bz));
  return Math.hypot(px - bx * t, py - by * t, pz - bz * t) - (ra + (rb - ra) * t);
};
/** A box (half sizes h) with edges rounded by r. */
export const block = (x: number, y: number, z: number, c: V3, h: V3, r: number) => {
  const qx = Math.abs(x - c[0]) - h[0] + r, qy = Math.abs(y - c[1]) - h[1] + r, qz = Math.abs(z - c[2]) - h[2] + r;
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0), Math.max(qz, 0)) + Math.min(Math.max(qx, qy, qz), 0) - r;
};

/** A curve through [at, value] points (monotone, no overshoot); `i` picks the column. */
export const curve = (t: number[][], v: number, i = 1) => {
  const n = t.length;
  if (v <= t[0][0]) return t[0][i];
  if (v >= t[n - 1][0]) return t[n - 1][i];
  let k = 0;
  while (v > t[k + 1][0]) k++;
  const h = t[k + 1][0] - t[k][0], u = (v - t[k][0]) / h, d = (t[k + 1][i] - t[k][i]) / h;
  const s = (j: number) => {
    if (j <= 0 || j >= n - 1) return d;
    const a = (t[j][i] - t[j - 1][i]) / (t[j][0] - t[j - 1][0]), b = (t[j + 1][i] - t[j][i]) / (t[j + 1][0] - t[j][0]);
    return a * b <= 0 ? 0 : (2 * a * b) / (a + b);
  };
  const m0 = s(k) * h, m1 = s(k + 1) * h, u2 = u * u, u3 = u2 * u;
  return (2 * u3 - 3 * u2 + 1) * t[k][i] + (u3 - 2 * u2 + u) * m0 + (-2 * u3 + 3 * u2) * t[k + 1][i] + (u3 - u2) * m1;
};

/**
 * A body of rounded cross-sections stacked in y. Rows: [y, half width, front depth, back depth, centre z];
 * `n` 2 is an ellipse, more is squarer. Open ended (cap it with max()).
 */
export const loft = (x: number, y: number, z: number, t: number[][], n = 2.2) => {
  const a = curve(t, y, 1), zc = t[0].length > 4 ? curve(t, y, 4) : 0, q = z - zc, b = curve(t, y, q > 0 ? 2 : 3);
  const k = (Math.abs(x / a) ** n + Math.abs(q / b) ** n) ** (1 / n);
  return (k - 1) * Math.min(a, b);
};

export interface Mesh {
  p: number[];
  t: number[];
}

/** The zero surface of `f` inside the box, on a grid of `h` (surface nets, then each vertex pulled onto the surface). */
export function mesh(f: Sdf, lo: V3, hi: V3, h: number): Mesh {
  const B = 6;
  const n = [0, 1, 2].map((i) => Math.ceil((hi[i] - lo[i]) / h / B) * B + 1);
  const [nx, ny, nz] = n, val = new Float32Array(nx * ny * nz).fill(NaN);
  const at = (i: number, j: number, k: number) => (k * ny + j) * nx + i;
  const reach = B * h * 0.95;
  const live = new Uint8Array(((nx - 1) / B) * ((ny - 1) / B) * ((nz - 1) / B));
  let li = 0;
  for (let k = 0; k < nz - 1; k += B)
    for (let j = 0; j < ny - 1; j += B)
      for (let i = 0; i < nx - 1; i += B, li++) {
        const d = f(lo[0] + (i + B / 2) * h, lo[1] + (j + B / 2) * h, lo[2] + (k + B / 2) * h);
        if (Math.abs(d) > reach) continue;
        live[li] = 1;
        for (let c = 0; c <= B; c++)
          for (let b = 0; b <= B; b++)
            for (let a = 0; a <= B; a++) {
              const q = at(i + a, j + b, k + c);
              if (val[q] !== val[q]) val[q] = f(lo[0] + (i + a) * h, lo[1] + (j + b) * h, lo[2] + (k + c) * h);
            }
      }
  const id = new Int32Array(nx * ny * nz).fill(-1), p: number[] = [], t: number[] = [];
  const E = [[0, 1], [2, 3], [4, 5], [6, 7], [0, 2], [1, 3], [4, 6], [5, 7], [0, 4], [1, 5], [2, 6], [3, 7]];
  const e = h * 0.05;
  const cells: number[] = [];
  li = 0;
  for (let k0 = 0; k0 < nz - 1; k0 += B)
    for (let j0 = 0; j0 < ny - 1; j0 += B)
      for (let i0 = 0; i0 < nx - 1; i0 += B, li++) {
        if (!live[li]) continue;
        for (let k = k0; k < k0 + B; k++)
          for (let j = j0; j < j0 + B; j++)
            for (let i = i0; i < i0 + B; i++) {
              const v = [0, 1, 2, 3, 4, 5, 6, 7].map((c) => val[at(i + (c & 1), j + ((c >> 1) & 1), k + (c >> 2))]);
              let m = 0;
              for (let c = 0; c < 8; c++) if (v[c] < 0) m |= 1 << c;
              if (m === 0 || m === 255) continue;
              let sx = 0, sy = 0, sz = 0, s = 0;
              for (const [a, b] of E) {
                if (v[a] < 0 === v[b] < 0) continue;
                const u = v[a] / (v[a] - v[b]);
                sx += (a & 1) + u * ((b & 1) - (a & 1));
                sy += ((a >> 1) & 1) + u * (((b >> 1) & 1) - ((a >> 1) & 1));
                sz += (a >> 2) + u * ((b >> 2) - (a >> 2));
                s++;
              }
              let x = lo[0] + (i + sx / s) * h, y = lo[1] + (j + sy / s) * h, z = lo[2] + (k + sz / s) * h;
              for (let r = 0; r < 2; r++) {
                const d = f(x, y, z), gx = (f(x + e, y, z) - f(x - e, y, z)) / (2 * e), gy = (f(x, y + e, z) - f(x, y - e, z)) / (2 * e), gz = (f(x, y, z + e) - f(x, y, z - e)) / (2 * e);
                const g2 = Math.max(gx * gx + gy * gy + gz * gz, 0.05), w = clamp(d / g2, -h * 0.5, h * 0.5);
                x -= gx * w;
                y -= gy * w;
                z -= gz * w;
              }
              id[at(i, j, k)] = p.length / 3;
              p.push(x, y, z);
              cells.push(i, j, k);
            }
      }
  // One quad for each grid edge that crosses the surface.
  const quad = (a: number, b: number, c: number, d: number, flip: boolean) => {
    if (a < 0 || b < 0 || c < 0 || d < 0) return;
    if (flip) t.push(a, c, b, a, d, c);
    else t.push(a, b, c, a, c, d);
  };
  for (let q = 0; q < cells.length; q += 3) {
    const i = cells[q], j = cells[q + 1], k = cells[q + 2], v = val[at(i, j, k)] < 0;
    if (j > 0 && k > 0 && v !== val[at(i + 1, j, k)] < 0) quad(id[at(i, j - 1, k - 1)], id[at(i, j, k - 1)], id[at(i, j, k)], id[at(i, j - 1, k)], !v);
    if (i > 0 && k > 0 && v !== val[at(i, j + 1, k)] < 0) quad(id[at(i - 1, j, k - 1)], id[at(i - 1, j, k)], id[at(i, j, k)], id[at(i, j, k - 1)], !v);
    if (i > 0 && j > 0 && v !== val[at(i, j, k + 1)] < 0) quad(id[at(i - 1, j - 1, k)], id[at(i, j - 1, k)], id[at(i, j, k)], id[at(i - 1, j, k)], !v);
  }
  return { p, t };
}
