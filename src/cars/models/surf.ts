import * as THREE from 'three/webgpu';
import { mergeGeometries, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';

/**
 * Sheet metal for the hand-built two- and three-wheelers: a panel is a region (an outline in
 * surface coordinates) of a smooth surface S(u, v), so separate pieces of one pressing meet
 * without a seam, and everything fixed to a panel (lamps, ribs, rubber beading, stickers) sits on
 * its curve. Also pipes of varying thickness, turned parts with crisp edges, cushions, and a
 * collector that ends up as one indexed mesh per material.
 */

export type P2 = [number, number];
export type P3 = [number, number, number];
export type Surf = (u: number, v: number) => P3;

export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const clamp = (x: number, a = 0, b = 1) => Math.min(b, Math.max(a, x));
export const smooth = (a: number, b: number, x: number) => {
  const t = clamp((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};
const sub = (a: P3, b: P3): P3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a: P3, b: P3): P3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a: P3): P3 => {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};
const along = (a: P3, n: P3, k: number): P3 => [a[0] + n[0] * k, a[1] + n[1] * k, a[2] + n[2] * k];

/** A smooth curve through [x, y] knots (monotone cubic: no overshoot between them). */
export function curve(...k: P2[]) {
  const n = k.length, d: number[] = [], m: number[] = [];
  for (let i = 0; i < n - 1; i++) d.push((k[i + 1][1] - k[i][1]) / (k[i + 1][0] - k[i][0]));
  for (let i = 0; i < n; i++) m.push(i === 0 ? d[0] : i === n - 1 ? d[n - 2] : d[i - 1] * d[i] <= 0 ? 0 : (2 * d[i - 1] * d[i]) / (d[i - 1] + d[i]));
  return (x: number) => {
    if (x <= k[0][0]) return k[0][1];
    if (x >= k[n - 1][0]) return k[n - 1][1];
    let i = 0;
    while (x > k[i + 1][0]) i++;
    const h = k[i + 1][0] - k[i][0], t = (x - k[i][0]) / h, t2 = t * t, t3 = t2 * t;
    return (2 * t3 - 3 * t2 + 1) * k[i][1] + (t3 - 2 * t2 + t) * h * m[i] + (-2 * t3 + 3 * t2) * k[i + 1][1] + (t3 - t2) * h * m[i + 1];
  };
}

/** Outward normal of a surface: `side` 1 or -1 picks which way is out. */
export function normalOf(S: Surf, u: number, v: number, side: number, e = 5e-4): P3 {
  const n = unit(cross(sub(S(u + e, v), S(u - e, v)), sub(S(u, v + e), S(u, v - e))));
  return [n[0] * side, n[1] * side, n[2] * side];
}

/** Indexed geometry from vertex rows; triangles are turned to face the way their normals do. */
export function build(pos: number[], nor: number[] | null, idx: number[], uv?: number[]) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  if (nor) {
    const P = (i: number): P3 => [pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]];
    for (let t = 0; t < idx.length; t += 3) {
      const [a, b, c] = [idx[t], idx[t + 1], idx[t + 2]], f = cross(sub(P(b), P(a)), sub(P(c), P(a)));
      let d = 0;
      for (const i of [a, b, c]) d += f[0] * nor[i * 3] + f[1] * nor[i * 3 + 1] + f[2] * nor[i * 3 + 2];
      if (d < 0) (idx[t + 1] = c), (idx[t + 2] = b);
    }
    g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  }
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv ?? new Float32Array((pos.length / 3) * 2), 2));
  g.setIndex(idx);
  if (!nor) g.computeVertexNormals();
  return g;
}

/** Quads between rows of `w` vertices each. */
function quads(rows: number, w: number, base = 0) {
  const idx: number[] = [];
  for (let i = 0; i < rows - 1; i++)
    for (let j = 0; j < w - 1; j++) {
      const a = base + i * w + j;
      idx.push(a, a + w, a + 1, a + 1, a + w, a + w + 1);
    }
  return idx;
}

/** A patch of surface over a mapped unit square: `map(a, b)` gives (u, v). `off` lifts it along the normal; `back` faces the other way. */
export function patch(S: Surf, side: number, na: number, nb: number, map: (a: number, b: number) => P2, off = 0, back = false) {
  const pos: number[] = [], nor: number[] = [], uv: number[] = [];
  for (let i = 0; i <= na; i++)
    for (let j = 0; j <= nb; j++) {
      const [u, v] = map(i / na, j / nb), n = normalOf(S, u, v, side), p = along(S(u, v), n, off), k = back ? -1 : 1;
      pos.push(...p);
      nor.push(n[0] * k, n[1] * k, n[2] * k);
      uv.push(i / na, j / nb);
    }
  return build(pos, nor, quads(na + 1, nb + 1), uv);
}

/** The panel between two outlines of equal length (a hole and what surrounds it). */
export const ring = (S: Surf, side: number, inner: P2[], outer: P2[], nb: number, off = 0, back = false) => {
  const n = inner.length;
  return patch(S, side, n, nb, (a, b) => {
    const i = Math.round(a * n) % n;
    return [lerp(inner[i][0], outer[i][0], b), lerp(inner[i][1], outer[i][1], b)];
  }, off, back);
};

const centreOf = (o: P2[]): P2 => [o.reduce((a, p) => a + p[0], 0) / o.length, o.reduce((a, p) => a + p[1], 0) / o.length];

/** Fills an outline (seen whole from `c`), lifted by `off`. */
export function fill(S: Surf, side: number, o: P2[], nb: number, off = 0, c: P2 = centreOf(o), back = false) {
  return ring(S, side, o.map(() => c), o, nb, off, back);
}

/** The edge of a raised panel: a strip along an outline from height a to height b, turned `out` of it. */
export function wall(S: Surf, side: number, o: P2[], a: number, b: number, c: P2 = centreOf(o), inward = false) {
  const n = o.length, pos: number[] = [], nor: number[] = [];
  const base = o.map(([u, v]) => ({ p: S(u, v), n: normalOf(S, u, v, side) }));
  const mid = S(c[0], c[1]);
  for (let i = 0; i <= n; i++) {
    const q = base[i % n], t = unit(sub(base[(i + 1) % n].p, base[(i + n - 1) % n].p));
    let x = unit(cross(t, q.n));
    const d = sub(q.p, mid);
    if ((d[0] * x[0] + d[1] * x[1] + d[2] * x[2] < 0) !== inward) x = [-x[0], -x[1], -x[2]];
    pos.push(...along(q.p, q.n, a), ...along(q.p, q.n, b));
    nor.push(...x, ...x);
  }
  return build(pos, nor, quads(n + 1, 2));
}

/** A raised panel (badge, lamp surround, door skin): top face, rounded shoulder and edge. */
export function raised(S: Surf, side: number, o: P2[], h: number, bevel: number, nb = 4, c: P2 = centreOf(o), sink = 0.004) {
  const n = o.length;
  // Inset outline for the top face, measured on the surface.
  const base = o.map(([u, v]) => S(u, v)), mid = S(c[0], c[1]);
  const ins = o.map((p, i): P2 => {
    const d = Math.hypot(...sub(base[i], mid)), k = Math.min(0.5, bevel / (d || 1));
    return [lerp(p[0], c[0], k), lerp(p[1], c[1], k)];
  });
  const pos: number[] = [], nor: number[] = [];
  const steps = 2;
  for (let i = 0; i <= n; i++) {
    const j = i % n, q = normalOf(S, o[j][0], o[j][1], side), qi = normalOf(S, ins[j][0], ins[j][1], side), t = unit(sub(base[(j + 1) % n], base[(j + n - 1) % n]));
    let x = unit(cross(t, q));
    const d = sub(base[j], mid);
    if (d[0] * x[0] + d[1] * x[1] + d[2] * x[2] < 0) x = [-x[0], -x[1], -x[2]];
    pos.push(...along(base[j], q, -sink));
    nor.push(...x);
    for (let k = 0; k <= steps; k++) {
      const a = (k / steps) * Math.PI / 2, f = 1 - Math.cos(a), z = h - Math.min(bevel, h) * (1 - Math.sin(a));
      const u = lerp(o[j][0], ins[j][0], f), v = lerp(o[j][1], ins[j][1], f);
      // (The last row meets the top face exactly, so nothing shows through the joint.)
      pos.push(...along(S(u, v), k === steps ? qi : q, z));
      nor.push(...unit([x[0] * Math.cos(a) + q[0] * Math.sin(a), x[1] * Math.cos(a) + q[1] * Math.sin(a), x[2] * Math.cos(a) + q[2] * Math.sin(a)]));
    }
  }
  return merge([build(pos, nor, quads(n + 1, steps + 2)), fill(S, side, ins, nb, h, c)]);
}

/** A pressed rib along a line on a surface: `w` wide, `h` proud, tapering out at both ends unless `flat`. */
export function ridge(S: Surf, side: number, line: (t: number) => P2, w: number, h: number, n = 10, flat = false) {
  const prof: P2[] = [[-1, -0.12], [-0.5, 0.6], [0, 1], [0.5, 0.6], [1, -0.12]];
  const pos: number[] = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n, [u, v] = line(t), nn = normalOf(S, u, v, side), a = line(Math.max(0, t - 0.01)), b = line(Math.min(1, t + 0.01));
    const x = unit(cross(unit(sub(S(b[0], b[1]), S(a[0], a[1]))), nn)), k = flat ? 1 : Math.min(1, Math.sqrt(Math.max(0, 1 - Math.pow(Math.abs(t * 2 - 1), 8))) + 0.02);
    for (const [c, y] of prof) pos.push(...along(along(S(u, v), x, c * w * 0.5 * (0.3 + 0.7 * k)), nn, y > 0 ? y * h * k : y * h));
  }
  const g = build(pos, null, quads(n + 1, prof.length));
  // Faces out: checked against the surface's own normal in the middle of the rib.
  const [u, v] = line(0.5), q = normalOf(S, u, v, side), N = g.attributes.normal, m = Math.floor(n / 2) * prof.length + 2;
  if (N.getX(m) * q[0] + N.getY(m) * q[1] + N.getZ(m) * q[2] < 0) flip(g);
  return g;
}

export function flip(g: THREE.BufferGeometry) {
  const ix = g.index!.array, N = g.attributes.normal;
  for (let i = 0; i < ix.length; i += 3) [ix[i + 1], ix[i + 2]] = [ix[i + 2], ix[i + 1]];
  for (let i = 0; i < N.count; i++) N.setXYZ(i, -N.getX(i), -N.getY(i), -N.getZ(i));
  return g;
}

export const v3 = (p: P3) => new THREE.Vector3(...p);

/** Points of a line on a surface, `off` above it. */
export const trace = (S: Surf, side: number, line: P2[], off = 0): P3[] => line.map(([u, v]) => along(S(u, v), normalOf(S, u, v, side), off));

/** A round (or `flat`tened: section [width, height] factors) pipe through points; radius may vary along it. */
export function pipe(pts: P3[], r: number | ((t: number) => number), o: { seg?: number; radial?: number; closed?: boolean; straight?: boolean; caps?: boolean; section?: P2; up?: P3 } = {}) {
  const { radial = 8, closed = false, caps = !closed } = o, V = pts.map(v3);
  const c = o.straight ? null : new THREE.CatmullRomCurve3(V, closed, 'centripetal');
  const seg = o.straight ? pts.length - 1 : o.seg ?? Math.max(4, (pts.length - 1) * 5);
  const P = Array.from({ length: seg + 1 }, (_, i) => (c ? c.getPoint(i / seg) : V[i].clone()));
  const T = P.map((_, i) => {
    const a = closed && i === 0 ? P[seg - 1] : P[Math.max(0, i - 1)], b = closed && i === seg ? P[1] : P[Math.min(seg, i + 1)];
    return b.clone().sub(a).normalize();
  });
  // Frames carried along without twisting (or held to `up`).
  const up = o.up ? v3(o.up) : Math.abs(T[0].y) < 0.9 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0);
  let X = new THREE.Vector3().crossVectors(up, T[0]).normalize();
  const frames = T.map((t, i) => {
    if (o.up) X = new THREE.Vector3().crossVectors(up, t).normalize();
    else if (i) X = X.clone().addScaledVector(t, -X.dot(t)).normalize();
    return { x: X.clone(), y: new THREE.Vector3().crossVectors(t, X) };
  });
  const [sx, sy] = o.section ?? [1, 1], pos: number[] = [], nor: number[] = [], idx = quads(seg + 1, radial + 1);
  const R = (i: number) => (typeof r === 'number' ? r : r(i / seg));
  for (let i = 0; i <= seg; i++)
    for (let j = 0; j <= radial; j++) {
      const a = (j / radial) * Math.PI * 2, cs = Math.cos(a), sn = Math.sin(a), q = R(i), f = frames[i];
      const p = P[i].clone().addScaledVector(f.x, cs * q * sx).addScaledVector(f.y, sn * q * sy), n = f.x.clone().multiplyScalar(cs / sx).addScaledVector(f.y, sn / sy).normalize();
      pos.push(p.x, p.y, p.z);
      nor.push(n.x, n.y, n.z);
    }
  if (caps)
    for (const i of [0, seg]) {
      const b = pos.length / 3, d = T[i].clone().multiplyScalar(i ? 1 : -1);
      pos.push(P[i].x, P[i].y, P[i].z);
      nor.push(d.x, d.y, d.z);
      for (let j = 0; j <= radial; j++) {
        const k = (i * (radial + 1) + j) * 3;
        pos.push(pos[k], pos[k + 1], pos[k + 2]);
        nor.push(d.x, d.y, d.z);
        if (j) idx.push(b, b + j, b + j + 1);
      }
    }
  return build(pos, nor, idx);
}

/** A straight rod. */
export const rod = (a: P3, b: P3, r: number, radial = 8) => pipe([a, b], r, { straight: true, radial });

/** A part turned on a lathe: profile [radius, height] along `dir` from `at`; corners sharper than ~35° stay crisp. */
export function turned(prof: P2[], at: P3, dir: P3, seg = 24, arc = Math.PI * 2) {
  const n = prof.length, pos: number[] = [], nor: number[] = [], idx: number[] = [];
  const sn = prof.slice(1).map((p, i): P2 => {
    const dr = p[0] - prof[i][0], dh = p[1] - prof[i][1], l = Math.hypot(dr, dh) || 1;
    return [dh / l, -dr / l];
  });
  const D = v3(dir).normalize(), X = new THREE.Vector3().crossVectors(Math.abs(D.y) < 0.9 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(0, 0, 1), D).normalize(), Y = new THREE.Vector3().crossVectors(D, X);
  const ringAt = (p: P2, q: P2) => {
    const base = pos.length / 3;
    for (let j = 0; j <= seg; j++) {
      const a = (j / seg) * arc, c = Math.cos(a), s = Math.sin(a), e = X.clone().multiplyScalar(c).addScaledVector(Y, s);
      pos.push(at[0] + e.x * p[0] + D.x * p[1], at[1] + e.y * p[0] + D.y * p[1], at[2] + e.z * p[0] + D.z * p[1]);
      nor.push(e.x * q[0] + D.x * q[1], e.y * q[0] + D.y * q[1], e.z * q[0] + D.z * q[1]);
    }
    return base;
  };
  const mixN = (a: P2, b: P2): P2 => {
    const x = a[0] + b[0], y = a[1] + b[1], l = Math.hypot(x, y) || 1;
    return [x / l, y / l];
  };
  let prev = ringAt(prof[0], sn[0]);
  for (let i = 1; i < n; i++) {
    const a = sn[i - 1], b = sn[i], soft = b && a[0] * b[0] + a[1] * b[1] > 0.82;
    const cur = ringAt(prof[i], soft ? mixN(a, b) : a);
    for (let j = 0; j < seg; j++) idx.push(prev + j, cur + j, prev + j + 1, prev + j + 1, cur + j, cur + j + 1);
    prev = !b || soft ? cur : ringAt(prof[i], b);
  }
  return build(pos, nor, idx);
}

/** Rounded rectangle outline, `n` points per corner. */
export function rrect(u0: number, v0: number, u1: number, v1: number, r: number | [number, number, number, number], n = 6): P2[] {
  const [a, b, c, d] = typeof r === 'number' ? [r, r, r, r] : r;
  return rounded([[u0, v0, a], [u1, v0, b], [u1, v1, c], [u0, v1, d]], n);
}

/** A polygon with rounded corners [u, v, radius]. */
export function rounded(p: [number, number, number][], n = 6): P2[] {
  const out: P2[] = [], N = p.length;
  p.forEach(([x, y, r], i) => {
    const a = p[(i + N - 1) % N], b = p[(i + 1) % N];
    const la = Math.hypot(a[0] - x, a[1] - y), lb = Math.hypot(b[0] - x, b[1] - y);
    const da: P2 = [(a[0] - x) / la, (a[1] - y) / la], db: P2 = [(b[0] - x) / lb, (b[1] - y) / lb];
    const half = Math.acos(clamp(da[0] * db[0] + da[1] * db[1], -1, 1)) / 2, cut = Math.min(r / Math.tan(half), la * 0.49, lb * 0.49);
    if (r <= 0) return void out.push([x, y]);
    // Quadratic corner: close enough to an arc at these sizes.
    for (let k = 0; k <= n; k++) {
      const t = k / n, u = (1 - t) * (1 - t), w = 2 * t * (1 - t), z = t * t;
      out.push([u * (x + da[0] * cut) + w * x + z * (x + db[0] * cut), u * (y + da[1] * cut) + w * y + z * (y + db[1] * cut)]);
    }
  });
  return out;
}

/** Splits long edges of an outline so panels follow the surface between its corners. */
export function dense(o: P2[], step: number): P2[] {
  const out: P2[] = [];
  o.forEach((p, i) => {
    const q = o[(i + 1) % o.length], k = Math.max(1, Math.round(Math.hypot(q[0] - p[0], q[1] - p[1]) / step));
    for (let j = 0; j < k; j++) out.push([lerp(p[0], q[0], j / k), lerp(p[1], q[1], j / k)]);
  });
  return out;
}

/** Where rays from `c` through each point of `outer` cross the outline `inner`: matching outlines for `ring`. */
export function matching(inner: P2[], outer: P2[], c: P2 = centreOf(inner)): P2[] {
  return outer.map(([x, y]) => {
    const dx = x - c[0], dy = y - c[1];
    let best = 1;
    for (let i = 0; i < inner.length; i++) {
      const a = inner[i], b = inner[(i + 1) % inner.length], ex = b[0] - a[0], ey = b[1] - a[1], det = dx * -ey + ex * dy;
      if (Math.abs(det) < 1e-12) continue;
      const wx = a[0] - c[0], wy = a[1] - c[1], t = (wx * -ey + ex * wy) / det, s = (dx * wy - dy * wx) / det;
      if (t > 0 && s >= -1e-6 && s <= 1 + 1e-6) best = Math.min(best === 1 ? Infinity : best, t);
    }
    return [c[0] + dx * best, c[1] + dy * best];
  });
}

export const roundBox = (w: number, h: number, d: number, r: number, x: number, y: number, z: number, rx = 0, ry = 0, rz = 0, seg = 1) =>
  place(new RoundedBoxGeometry(w, h, d, seg, Math.min(r, w / 2.01, h / 2.01, d / 2.01)), x, y, z, rx, ry, rz);

export function place(g: THREE.BufferGeometry, x: number, y: number, z: number, rx = 0, ry = 0, rz = 0, s: P3 = [1, 1, 1]) {
  return g.applyMatrix4(new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)), new THREE.Vector3(...s)));
}

/** An upholstered block: soft corners and a puffed top, centred. */
export function cushion(w: number, h: number, d: number, r: number, puff: number, seg = 3) {
  let g: THREE.BufferGeometry = new RoundedBoxGeometry(w, h, d, seg, r);
  // Welded, so the puffed shape shades smoothly.
  g.deleteAttribute('uv');
  g.deleteAttribute('normal');
  g = mergeVertices(g, 1e-5);
  const P = g.attributes.position;
  for (let i = 0; i < P.count; i++) {
    const x = P.getX(i) / (w / 2), y = P.getY(i), z = P.getZ(i) / (d / 2);
    if (y > 0) P.setY(i, y + puff * (1 - x * x) * (1 - z * z) * (y / (h / 2)));
  }
  g.computeVertexNormals();
  return g;
}

/** A closed body through sections: centre, the two directions of the section, half sizes along them, superellipse exponent. */
export interface Section { c: P3; x?: P3; y?: P3; rx: number; ry: number; n?: number; ry2?: number }
export function hull(rows: Section[], radial = 16, steps = 1, capped = true) {
  // Catmull-Rom between the sections.
  const R = rows.map((r) => [...r.c, ...(r.x ?? [1, 0, 0]), ...(r.y ?? [0, 0, 1]), r.rx, r.ry, r.ry2 ?? r.ry, r.n ?? 2]), fine: number[][] = [];
  for (let i = 0; i < R.length - 1; i++)
    for (let k = 0; k < steps; k++) {
      const t = k / steps, a = R[Math.max(0, i - 1)], b = R[i], c = R[i + 1], d = R[Math.min(R.length - 1, i + 2)];
      fine.push(b.map((_, j) => 0.5 * (2 * b[j] + (c[j] - a[j]) * t + (2 * a[j] - 5 * b[j] + 4 * c[j] - d[j]) * t * t + (3 * b[j] - a[j] - 3 * c[j] + d[j]) * t * t * t)));
    }
  fine.push(R[R.length - 1]);
  const pos: number[] = [], idx: number[] = [], N = fine.length;
  for (const q of fine)
    for (let j = 0; j < radial; j++) {
      const a = (j / radial) * Math.PI * 2, c = Math.cos(a), s = Math.sin(a), e = 2 / q[12], u = Math.sign(c) * Math.abs(c) ** e * q[9], v = Math.sign(s) * Math.abs(s) ** e * (s > 0 ? q[10] : q[11]);
      pos.push(q[0] + q[3] * u + q[6] * v, q[1] + q[4] * u + q[7] * v, q[2] + q[5] * u + q[8] * v);
    }
  for (let i = 0; i < N - 1; i++)
    for (let j = 0; j < radial; j++) {
      const a = i * radial + j, b = i * radial + ((j + 1) % radial);
      idx.push(a, a + radial, b, b, a + radial, b + radial);
    }
  if (capped)
    for (const i of [0, N - 1]) {
      const m = pos.length / 3;
      pos.push(fine[i][0], fine[i][1], fine[i][2]);
      for (let j = 0; j < radial; j++) idx.push(m, ...(i ? [i * radial + ((j + 1) % radial), i * radial + j] : [j, (j + 1) % radial]));
    }
  // Outside out: the signed volume says which way the winding goes.
  let vol = 0;
  const at = (i: number): P3 => [pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]];
  for (let i = 0; i < idx.length; i += 3) {
    const [a, b, c] = [at(idx[i]), at(idx[i + 1]), at(idx[i + 2])], x = cross(b, c);
    vol += a[0] * x[0] + a[1] * x[1] + a[2] * x[2];
  }
  if (vol < 0) for (let i = 0; i < idx.length; i += 3) [idx[i + 1], idx[i + 2]] = [idx[i + 2], idx[i + 1]];
  return build(pos, null, idx);
}

/** An ellipsoid. */
export const ball = (rx: number, ry: number, rz: number, x: number, y: number, z: number, a = 14, b = 10) => new THREE.SphereGeometry(1, a, b).scale(rx, ry, rz).translate(x, y, z);

/** A coil spring between two points. */
export function coil(a: P3, b: P3, R: number, r: number, turns: number, radial = 5) {
  const A = v3(a), D = v3(b).sub(A), L = D.length();
  D.normalize();
  const X = new THREE.Vector3().crossVectors(Math.abs(D.x) < 0.9 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 0, 1), D).normalize(), Y = new THREE.Vector3().crossVectors(D, X), pts: P3[] = [], n = Math.round(turns * 10);
  for (let i = 0; i <= n; i++) {
    const t = i / n, w = t * turns * Math.PI * 2, p = A.clone().addScaledVector(D, t * L).addScaledVector(X, Math.cos(w) * R).addScaledVector(Y, Math.sin(w) * R);
    pts.push([p.x, p.y, p.z]);
  }
  return pipe(pts, r, { straight: true, radial });
}

/** A flat shape in the (z, y) plane, `t` thick across x, edges rounded by `bevel`. */
export function sheet(o: P2[], t: number, x: number, bevel = 0, holes: P2[][] = []) {
  const s = new THREE.Shape(o.map(([z, y]) => new THREE.Vector2(-z, y)));
  for (const h of holes) s.holes.push(new THREE.Path(h.map(([z, y]) => new THREE.Vector2(-z, y))));
  const g = new THREE.ExtrudeGeometry(s, { depth: Math.max(1e-4, t - bevel * 2), bevelEnabled: bevel > 0, bevelThickness: bevel, bevelSize: bevel, bevelOffset: -bevel, bevelSegments: 2, curveSegments: 6 });
  return g.rotateY(Math.PI / 2).translate(x - t / 2 + bevel, 0, 0);
}

export function mirrored(g: THREE.BufferGeometry) {
  const c = g.clone().applyMatrix4(new THREE.Matrix4().makeScale(-1, 1, 1));
  if (!c.index) c.setIndex([...Array(c.attributes.position.count).keys()]);
  const ix = c.index!.array;
  for (let i = 0; i < ix.length; i += 3) [ix[i + 1], ix[i + 2]] = [ix[i + 2], ix[i + 1]];
  return c;
}
/** A part and its mirror image on the other side. */
export const both = (...g: THREE.BufferGeometry[]) => g.flatMap((q) => [q, mirrored(q)]);

function tidy(g: THREE.BufferGeometry) {
  for (const k of Object.keys(g.attributes)) if (k !== 'position' && k !== 'normal' && k !== 'uv') g.deleteAttribute(k);
  if (!g.getAttribute('uv')) g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
  if (!g.index) g.setIndex([...Array(g.attributes.position.count).keys()]);
  g.clearGroups();
  return g;
}
export const merge = (l: THREE.BufferGeometry[]) => mergeGeometries(l.map(tidy))!;

/** Vertex-coloured stand-ins for plain materials, one per finish: a moving group with chrome, black and grey parts is then two or three draws. */
const inks = new Map<string, THREE.MeshStandardMaterial>();
const inkable = (m: THREE.Material): m is THREE.MeshStandardMaterial => m.type === 'MeshStandardMaterial' && !m.transparent && !(m as THREE.MeshStandardMaterial).map && !(m as THREE.MeshStandardMaterial).envMap && !(m as THREE.MeshStandardMaterial).emissive.getHex();

/** Collects geometry per material; `flush` makes one mesh of each. */
export class Bin {
  private map = new Map<THREE.Material, THREE.BufferGeometry[]>();
  add(mat: THREE.Material, ...g: (THREE.BufferGeometry | THREE.BufferGeometry[])[]) {
    let l = this.map.get(mat);
    if (!l) this.map.set(mat, (l = []));
    l.push(...g.flat());
    return this;
  }

  /** Puts the parts on `parent`; the bin keeps them, so a model built once can be flushed again. `swap` turns stand-in materials into this vehicle's own. `ink`: plain colours, matt or metal, share a vertex-coloured mesh each (for groups that move, which nothing merges later). */
  flush(parent: THREE.Object3D, o: { ink?: boolean; shadow?: (m: THREE.Material) => boolean; swap?: Map<THREE.Material, THREE.Material> } = {}) {
    const { ink, swap } = o;
    const out = new Map<THREE.Material, THREE.Mesh>(), pool = new Map<THREE.Material, THREE.BufferGeometry[]>();
    for (const [mat, l] of this.map) {
      // (Merged once, then copied: dents bend a vehicle's own copy.)
      if (l.length > 1) this.map.set(mat, [merge(l)]);
      let g = tidy(this.map.get(mat)![0].clone()), m = swap?.get(mat) ?? mat;
      if (ink && inkable(mat)) {
        const metal = mat.metalness > 0.3, key = `${metal}|${mat.side}`, n = g.attributes.position.count, col = new Float32Array(n * 3);
        for (let i = 0; i < n; i++) col.set([mat.color.r, mat.color.g, mat.color.b], i * 3);
        g.deleteAttribute('uv');
        g.setAttribute('color', new THREE.BufferAttribute(col, 3));
        let q = inks.get(key);
        if (!q) inks.set(key, (q = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: metal ? 0.4 : 0.7, metalness: metal ? 0.65 : 0, side: mat.side })));
        m = q;
      }
      const p = pool.get(m);
      if (p) p.push(g);
      else pool.set(m, [g]);
    }
    for (const [m, l] of pool) {
      const mesh = new THREE.Mesh(l.length > 1 ? mergeGeometries(l)! : l[0], m);
      mesh.castShadow = !m.transparent && (o.shadow?.(m) ?? true);
      mesh.receiveShadow = true;
      parent.add(mesh);
      out.set(m, mesh);
    }
    return out;
  }
}

/** Repaints a group's own plain-coloured meshes as one or two vertex-coloured ones. */
export function ink(g: THREE.Object3D) {
  const b = new Bin(), l = g.children.filter((c) => (c as THREE.Mesh).isMesh) as THREE.Mesh[];
  for (const m of l) b.add(m.material as THREE.Material, m.geometry);
  g.remove(...l);
  b.flush(g, { ink: true });
}
