import * as THREE from 'three/webgpu';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { clean, Parts } from './kit';

/**
 * Sheet metal and bodywork for the hand-built models:
 * - `bevelled`: any closed or open mesh of flat polygons with every edge rounded off. Corners keep
 *   the face normals (face-weighted), so a cheap one-strip chamfer catches the light like a radius;
 * - `prism`, `block`, `loops`: the usual solids made with it;
 * - `skin`: smooth bodywork through a net of control points, with creases where points repeat;
 * - `flushPlain`: a collector's plain-coloured parts in as few draws as finishes.
 */

export type P3 = [number, number, number];
export type P2 = [number, number];

const sub = (a: P3, b: P3): P3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: P3, b: P3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: P3, b: P3): P3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a: P3): P3 => {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};

function geometry(pos: number[], nor: number[], uv?: number[]) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv ?? new Array((pos.length / 3) * 2).fill(0), 2));
  return g;
}

/** Newell normal of a polygon. */
function faceNormal(v: P3[], f: number[]): P3 {
  const n: P3 = [0, 0, 0];
  for (let i = 0; i < f.length; i++) {
    const a = v[f[i]], b = v[f[(i + 1) % f.length]];
    n[0] += (a[1] - b[1]) * (a[2] + b[2]);
    n[1] += (a[2] - b[2]) * (a[0] + b[0]);
    n[2] += (a[0] - b[0]) * (a[1] + b[1]);
  }
  return norm(n);
}

/**
 * A mesh of flat polygons (vertices, faces wound counter-clockwise seen from outside; concave faces
 * allowed) with each edge between two faces chamfered `b` wide. Edges with one face stay as they are.
 */
export function bevelled(v: P3[], faces: number[][], b = 0.01) {
  const pos: number[] = [], nor: number[] = [];
  const N = faces.map((f) => faceNormal(v, f));
  const key = (a: number, c: number) => a * 65536 + c;
  const edge = new Map<number, [number, number]>(); // directed edge → face, corner
  faces.forEach((f, i) => f.forEach((a, k) => edge.set(key(a, f[(k + 1) % f.length]), [i, k])));
  // Each face shrunk in its own plane.
  const inset = faces.map((f, i) => {
    const n = N[i], m = f.length;
    const inward = f.map((a, k) => norm(cross(n, sub(v[f[(k + 1) % m]], v[a]))));
    const w = f.map((a, k) => (edge.has(key(f[(k + 1) % m], a)) ? b : 0));
    return f.map((a, k): P3 => {
      const e0 = (k + m - 1) % m, m0 = inward[e0], m1 = inward[k], c = dot(m0, m1), d = 1 - c * c;
      let p = 0, q = 0;
      if (d < 0.02) q = Math.max(w[e0], w[k]);
      else {
        p = (w[e0] - w[k] * c) / d;
        q = (w[k] - w[e0] * c) / d;
      }
      const lim = b * 4;
      p = Math.max(-lim, Math.min(lim, p));
      q = Math.max(-lim, Math.min(lim, q));
      return [v[a][0] + m0[0] * p + m1[0] * q, v[a][1] + m0[1] * p + m1[1] * q, v[a][2] + m0[2] * p + m1[2] * q];
    });
  });
  const tri = (a: P3, na: P3, c: P3, nc: P3, d: P3, nd: P3, out: P3) => {
    const x = cross(sub(c, a), sub(d, a));
    if (Math.hypot(...x) < 1e-10) return;
    if (dot(x, out) < 0) {
      pos.push(...a, ...d, ...c);
      nor.push(...na, ...nd, ...nc);
    } else {
      pos.push(...a, ...c, ...d);
      nor.push(...na, ...nc, ...nd);
    }
  };
  faces.forEach((f, i) => {
    const q = inset[i], n = N[i];
    if (f.length === 3) return tri(q[0], n, q[1], n, q[2], n, n);
    if (f.length === 4 && f.every((_, k) => dot(cross(sub(q[(k + 1) % 4], q[k]), sub(q[(k + 2) % 4], q[(k + 1) % 4])), n) > 0)) {
      tri(q[0], n, q[1], n, q[2], n, n);
      return tri(q[0], n, q[2], n, q[3], n, n);
    }
    const ux = norm(sub(q[1], q[0])), uy = cross(n, ux);
    const flat = q.map((p) => new THREE.Vector2(dot(p, ux), dot(p, uy)));
    for (const [a, c, d] of THREE.ShapeUtils.triangulateShape(flat, [])) tri(q[a], n, q[c], n, q[d], n, n);
  });
  if (b > 0) {
    faces.forEach((f, i) => f.forEach((a, k) => {
      const c = f[(k + 1) % f.length], o = edge.get(key(c, a));
      if (!o || o[0] < i) return;
      const j = o[0], g = faces[j].length, F = inset[i], G = inset[j], ni = N[i], nj = N[j];
      const out: P3 = [ni[0] + nj[0], ni[1] + nj[1], ni[2] + nj[2]];
      const Fa = F[k], Fc = F[(k + 1) % f.length], Gc = G[o[1]], Ga = G[(o[1] + 1) % g];
      tri(Fa, ni, Fc, ni, Ga, nj, out);
      tri(Fc, ni, Gc, nj, Ga, nj, out);
    }));
    // Corners: the little polygon between the faces round a vertex.
    const done = new Set<number>();
    faces.forEach((f, i) => f.forEach((a, k) => {
      if (done.has(a)) return;
      const ring: [P3, P3][] = [];
      let fi = i, ki = k, closed = false;
      for (let s = 0; s < 16; s++) {
        ring.push([inset[fi][ki], N[fi]]);
        const m = faces[fi].length, prev = faces[fi][(ki + m - 1) % m];
        const nx = edge.get(key(a, prev)); // the face across the edge arriving at a
        if (!nx) break;
        [fi, ki] = nx;
        if (fi === i) {
          closed = true;
          break;
        }
      }
      if (!closed || ring.length < 3) return;
      done.add(a);
      const out: P3 = [0, 0, 0];
      for (const [, n] of ring) for (let q = 0; q < 3; q++) out[q] += n[q];
      for (let s = 1; s + 1 < ring.length; s++) tri(ring[0][0], ring[0][1], ring[s][0], ring[s][1], ring[s + 1][0], ring[s + 1][1], out);
    }));
  }
  return geometry(pos, nor);
}

/** Signed volume of a closed polygon mesh: tells whether its faces are wound outwards. */
function volume(v: P3[], faces: number[][]) {
  let s = 0;
  for (const f of faces) for (let k = 1; k + 1 < f.length; k++) s += dot(v[f[0]], cross(v[f[k]], v[f[k + 1]]));
  return s;
}

/** Closed solid through loops of the same number of points (hull sections, sheared boxes), flat ends, bevelled. */
export function loops(rings: P3[][], b = 0.01, ends: [boolean, boolean] = [true, true]) {
  const n = rings[0].length, v = rings.flat(), faces: number[][] = [];
  for (let r = 0; r + 1 < rings.length; r++)
    for (let k = 0; k < n; k++) {
      const a = r * n + k, c = r * n + ((k + 1) % n);
      faces.push([a, c, c + n, a + n]);
    }
  const cap = rings[0].map((_, k) => n - 1 - k), cap1 = rings[0].map((_, k) => (rings.length - 1) * n + k);
  if (volume(v, [...faces, cap, cap1]) < 0) {
    for (const f of faces) f.reverse();
    cap.reverse();
    cap1.reverse();
  }
  if (ends[0]) faces.push(cap);
  if (ends[1]) faces.push(cap1);
  return bevelled(v, faces, b);
}

/** A side outline (z, y) pushed out across x from x0 to x1, bevelled. */
export const prism = (outline: P2[], x0: number, x1: number, b = 0.01) =>
  loops([outline.map(([z, y]): P3 => [x0, y, z]), outline.map(([z, y]): P3 => [x1, y, z])], b);

/** A plan outline (x, z) from y0 up to y1, bevelled. */
export const slabB = (outline: P2[], y0: number, y1: number, b = 0.01) =>
  loops([outline.map(([x, z]): P3 => [x, y0, z]), outline.map(([x, z]): P3 => [x, y1, z])], b);

/** A front outline (x, y) from z0 to z1, bevelled. */
export const plateZ = (outline: P2[], z0: number, z1: number, b = 0.006) =>
  loops([outline.map(([x, y]): P3 => [x, y, z0]), outline.map(([x, y]): P3 => [x, y, z1])], b);

/** A box by size and centre with rounded edges, optionally turned. */
export function block(w: number, h: number, d: number, x: number, y: number, z: number, b = 0.008, rx = 0, ry = 0, rz = 0) {
  const X = w / 2, Y = h / 2, Z = d / 2, bb = Math.min(b, X * 0.8, Y * 0.8, Z * 0.8);
  const g = loops([[[-X, -Y, -Z], [X, -Y, -Z], [X, Y, -Z], [-X, Y, -Z]], [[-X, -Y, Z], [X, -Y, Z], [X, Y, Z], [-X, Y, Z]]], bb);
  if (rx || ry || rz) g.applyMatrix4(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(rx, ry, rz)));
  return g.translate(x, y, z);
}

/** The other side's copy: mirrored in x, still facing out. */
export function mirrored(g: THREE.BufferGeometry) {
  const m = (g.index ? g.toNonIndexed() : g.clone());
  for (const k of Object.keys(m.attributes)) {
    const a = m.attributes[k], n = a.itemSize, arr = a.array;
    if (k === 'position' || k === 'normal') for (let i = 0; i < a.count; i++) arr[i * n] = -arr[i * n];
    for (let i = 0; i + 2 < a.count; i += 3)
      for (let c = 0; c < n; c++) {
        const t = arr[(i + 1) * n + c];
        arr[(i + 1) * n + c] = arr[(i + 2) * n + c];
        arr[(i + 2) * n + c] = t;
      }
  }
  return m;
}

/** A turned part (radius, height pairs from the bottom), axis along `dir`, base at `at`; profile corners stay sharp. */
export function turned(prof: P2[], at: P3, dir: P3 = [0, 1, 0], seg = 20) {
  const pos: number[] = [], nor: number[] = [];
  const cs = Array.from({ length: seg + 1 }, (_, i): P2 => [Math.sin((i / seg) * Math.PI * 2), Math.cos((i / seg) * Math.PI * 2)]);
  for (let i = 0; i + 1 < prof.length; i++) {
    const [r0, h0] = prof[i], [r1, h1] = prof[i + 1], l = Math.hypot(r1 - r0, h1 - h0);
    if (l < 1e-6) continue;
    const nr = (h1 - h0) / l, nh = -(r1 - r0) / l;
    for (let k = 0; k < seg; k++) {
      const a = cs[k], b = cs[k + 1];
      const v = (r: number, h: number, c: P2) => {
        pos.push(c[0] * r, h, c[1] * r);
        nor.push(c[0] * nr, nh, c[1] * nr);
      };
      if (r0 > 1e-6) { v(r0, h0, a); v(r0, h0, b); v(r1, h1, a); }
      if (r1 > 1e-6) { v(r1, h1, a); v(r0, h0, b); v(r1, h1, b); }
    }
  }
  const g = geometry(pos, nor);
  g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3(...dir).normalize()));
  return g.translate(...at);
}

/** Bolt heads (low flat-topped domes) at points, all facing `dir`. */
export function bolts(at: P3[], dir: P3, r = 0.012, h = 0.008, sides = 5) {
  const pos: number[] = [], nor: number[] = [], c = (i: number, q: number, y: number): P3 => [Math.sin((i / sides) * Math.PI * 2) * q, y, Math.cos((i / sides) * Math.PI * 2) * q];
  for (let i = 0; i < sides; i++) {
    const a = c(i, r, 0), b = c(i + 1, r, 0), d = c(i, r * 0.68, h), e = c(i + 1, r * 0.68, h), na = norm([a[0], r * 0.5, a[2]]), nb = norm([b[0], r * 0.5, b[2]]);
    pos.push(...a, ...b, ...d, ...d, ...b, ...e);
    nor.push(...na, ...nb, ...na, ...na, ...nb, ...nb);
    if (i > 0 && i < sides - 1) {
      pos.push(...c(0, r * 0.68, h), ...d, ...e);
      nor.push(0, 1, 0, 0, 1, 0, 0, 1, 0);
    }
  }
  const one = geometry(pos, nor).applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3(...dir).normalize()));
  return mergeGeometries(at.map((p) => one.clone().translate(...p)))!;
}

/** A flat polygon in space (glass, lamp faces); wound to face `toward`. */
export function flatPoly(pts: P3[], toward: P3) {
  const n = faceNormal(pts, pts.map((_, i) => i));
  const f = pts.map((_, i) => i);
  if (dot(n, toward) < 0) f.reverse();
  return bevelled(pts, [f], 0);
}

/**
 * A raised frame round an opening: outer and inner loops of the same count, `h` along `up` proud
 * of the surface they lie on (window surrounds, hatch coamings).
 */
export function frame(outer: P3[], inner: P3[], up: P3, h: number, b = 0.004) {
  const n = outer.length, U = norm(up), lift = (p: P3): P3 => [p[0] + U[0] * h, p[1] + U[1] * h, p[2] + U[2] * h];
  const v = [...outer, ...outer.map(lift), ...inner.map(lift), ...inner];
  const faces: number[][] = [];
  const turn = dot(faceNormal(outer, outer.map((_, i) => i)), U) > 0;
  for (let k = 0; k < n; k++) {
    const c = (k + 1) % n;
    for (let r = 0; r < 3; r++) {
      const f = [r * n + k, r * n + c, (r + 1) * n + c, (r + 1) * n + k];
      faces.push(turn ? f : f.reverse());
    }
  }
  return bevelled(v, faces, b);
}

/** Moves a loop of coplanar points towards (or away from) its middle by `d` metres, edge by edge. */
export function insetLoop(pts: P3[], d: number): P3[] {
  const n = pts.length, N = faceNormal(pts, pts.map((_, i) => i));
  const inward = pts.map((a, k) => norm(cross(N, sub(pts[(k + 1) % n], a))));
  return pts.map((a, k): P3 => {
    const m0 = inward[(k + n - 1) % n], m1 = inward[k], s = d / Math.max(0.2, 1 + dot(m0, m1));
    return [a[0] + (m0[0] + m1[0]) * s, a[1] + (m0[1] + m1[1]) * s, a[2] + (m0[2] + m1[2]) * s];
  });
}

/** Cubic through points by chord length (no overshoot at uneven spacing); index space, clamped ends. */
function curve(p: P3[], per: number): { at: P3; i: number; t: number }[] {
  const n = p.length, out: { at: P3; i: number; t: number }[] = [];
  if (n === 1) return [{ at: p[0], i: 0, t: 0 }];
  const d = p.slice(1).map((q, i) => Math.max(1e-6, Math.sqrt(Math.hypot(...sub(q, p[i])))));
  const tan = p.map((_, i): P3 => {
    if (i === 0) return [0, 1, 2].map((k) => (p[1][k] - p[0][k]) / d[0]) as P3;
    if (i === n - 1) return [0, 1, 2].map((k) => (p[n - 1][k] - p[n - 2][k]) / d[n - 2]) as P3;
    const a = d[i - 1], b = d[i];
    return [0, 1, 2].map((k) => ((p[i][k] - p[i - 1][k]) / a) * (b / (a + b)) + ((p[i + 1][k] - p[i][k]) / b) * (a / (a + b))) as P3;
  });
  for (let i = 0; i < n - 1; i++)
    for (let s = 0; s < per || (i === n - 2 && s === per); s++) {
      const t = s / per, t2 = t * t, t3 = t2 * t, h = d[i];
      const a = 2 * t3 - 3 * t2 + 1, b = t3 - 2 * t2 + t, c = -2 * t3 + 3 * t2, e = t3 - t2;
      out.push({ at: [0, 1, 2].map((k) => a * p[i][k] + b * h * tan[i][k] + c * p[i + 1][k] + e * h * tan[i + 1][k]) as P3, i, t });
    }
  return out;
}

const same = (a: P3, b: P3) => Math.hypot(...sub(a, b)) < 1e-5;

/**
 * Smooth bodywork through a net of points: `rows` are sections (each the same number of points,
 * ordered so that row direction × point direction faces out). A column or a row repeated in every
 * place is a crease. `cols` keeps only the net's columns [from, to] (paint above, carbon below).
 */
export function skin(rows: P3[][], perRow = 6, perCol = 4, cols?: [number, number], flip = false) {
  const pick = cols ? rows.map((r) => r) : rows;
  const nc = rows[0].length;
  const colBreaks = [0], rowBreaks = [0];
  for (let c = 0; c + 1 < nc; c++) if (rows.every((r) => same(r[c], r[c + 1]))) colBreaks.push(c + 1);
  for (let r = 0; r + 1 < rows.length; r++) if (rows[r].every((p, c) => same(p, rows[r + 1][c]))) rowBreaks.push(r + 1);
  colBreaks.push(nc);
  rowBreaks.push(rows.length);
  const pos: number[] = [], nor: number[] = [], uvs: number[] = [];
  for (let rb = 0; rb + 1 < rowBreaks.length; rb++)
    for (let cb = 0; cb + 1 < colBreaks.length; cb++) {
      const R = pick.slice(rowBreaks[rb], rowBreaks[rb + 1]).map((r) => r.slice(colBreaks[cb], colBreaks[cb + 1]));
      if (R.length < 2 || R[0].length < 2) continue;
      const lo = Math.max(0, (cols?.[0] ?? 0) - colBreaks[cb]), hi = Math.min(R[0].length - 1, (cols?.[1] ?? nc - 1) - colBreaks[cb]);
      if (hi <= lo) continue;
      // Along the columns first, then across each resulting row.
      const byCol = R[0].map((_, c) => curve(R.map((r) => r[c]), perRow));
      const grid = byCol[0].map((_, i) => curve(byCol.map((c) => c[i].at), perCol));
      const keep = grid[0].map((q, j) => (q.i + q.t >= lo - 1e-6 && q.i + q.t <= hi + 1e-6 ? j : -1)).filter((j) => j >= 0);
      const n = grid.map((row, i) => row.map((_, j) => {
        const a = grid[Math.min(grid.length - 1, i + 1)][j].at, b = grid[Math.max(0, i - 1)][j].at;
        const c = row[Math.min(row.length - 1, j + 1)].at, d = row[Math.max(0, j - 1)].at;
        let x = cross(sub(a, b), sub(c, d));
        // At a pole (a section shrunk to a point) borrow the next section's direction.
        if (Math.hypot(...x) < 1e-9) {
          const ii = i === 0 ? 1 : i - 1;
          x = cross(sub(grid[Math.min(grid.length - 1, ii + 1)][j].at, grid[Math.max(0, ii - 1)][j].at), sub(grid[ii][Math.min(row.length - 1, j + 1)].at, grid[ii][Math.max(0, j - 1)].at));
        }
        const m = norm(x);
        return flip ? ([-m[0], -m[1], -m[2]] as P3) : m;
      }));
      const put = (i: number, j: number) => {
        pos.push(...grid[i][j].at);
        nor.push(...n[i][j]);
        uvs.push(rowBreaks[rb] + (i / (grid.length - 1)) * (R.length - 1), colBreaks[cb] + grid[i][j].i + grid[i][j].t);
      };
      for (let i = 0; i + 1 < grid.length; i++)
        for (let q = 0; q + 1 < keep.length; q++) {
          const j = keep[q], k = keep[q + 1];
          const quad: [number, number][] = flip ? [[i, j], [i, k], [i + 1, j], [i, k], [i + 1, k], [i + 1, j]] : [[i, j], [i + 1, j], [i, k], [i, k], [i + 1, j], [i + 1, k]];
          for (let t = 0; t < 6; t += 3) {
            const [a, b, c] = [quad[t], quad[t + 1], quad[t + 2]].map(([x, y]) => grid[x][y].at);
            if (same(a, b) || same(b, c) || same(a, c)) continue;
            for (let s = 0; s < 3; s++) put(...quad[t + s]);
          }
        }
    }
  return geometry(pos, nor, uvs);
}

/** Texture coordinates from above, in metres, offset by 10 (the paint shaders' mark for tread plate). */
export function treadUV(g: THREE.BufferGeometry) {
  const p = g.attributes.position, u = g.attributes.uv;
  for (let i = 0; i < p.count; i++) u.setXY(i, 10 + p.getX(i), 10 + p.getZ(i));
  return g;
}

/** Marks parts the paint shader must keep free of road dust (turrets: their own y starts at the roof). */
export function cleanUV(g: THREE.BufferGeometry) {
  const u = g.attributes.uv;
  for (let i = 0; i < u.count; i++) u.setXY(i, -10, -10);
  return g;
}

const finishes = new Map<string, THREE.MeshStandardMaterial>();

/**
 * Adds a collector's parts to `parent`, plain-coloured materials folded into one vertex-coloured
 * mesh per finish: for groups that move and so miss the car's own draw-call merge.
 */
export function flushPlain(parts: Parts, parent: THREE.Object3D, shadow = true, crew?: Parts) {
  const byFinish = new Map<THREE.Material, THREE.BufferGeometry[]>(), tail = new Map<THREE.Material, number>();
  // (`crew`: the people aboard, merged in last so the view through their eyes can leave them out; see car/Seat.ts.)
  const own = crew?.take() ?? [], all = parts.take();
  for (const [i, [mat, geos]] of [...all, ...own].entries()) {
    const m = mat as THREE.MeshStandardMaterial;
    const plain = m.type === 'MeshStandardMaterial' && !m.map && !m.transparent && !m.emissive.getHex() && !m.vertexColors && !m.polygonOffset;
    let key: THREE.Material = mat;
    let list = geos.map(clean);
    if (plain) {
      const r = Math.round(m.roughness * 5) / 5, mt = Math.round(m.metalness * 5) / 5, k = [r, mt, m.side].join('|');
      let f = finishes.get(k);
      if (!f) finishes.set(k, (f = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: r, metalness: mt, side: m.side })));
      key = f;
      list = list.map((g) => {
        const n = g.attributes.position.count, col = new Float32Array(n * 3);
        for (let i = 0; i < n; i++) col.set([m.color.r, m.color.g, m.color.b], i * 3);
        g.setAttribute('color', new THREE.BufferAttribute(col, 3));
        return g;
      });
    }
    if (i >= all.length) tail.set(key, (tail.get(key) ?? 0) + list.reduce((a, g) => a + (g.index ?? g.attributes.position).count, 0));
    const l = byFinish.get(key);
    if (l) l.push(...list);
    else byFinish.set(key, list);
  }
  for (const [mat, geos] of byFinish) {
    const mesh = new THREE.Mesh(mergeGeometries(geos)!, mat);
    if (tail.has(mat)) mesh.userData.tail = tail.get(mat);
    mesh.castShadow = shadow;
    mesh.receiveShadow = true;
    parent.add(mesh);
  }
}
