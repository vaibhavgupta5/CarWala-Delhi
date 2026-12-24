import * as THREE from 'three/webgpu';
import { Fn, abs, atan, attribute, clamp, cos, dot, float, floor, fract, length, max, mix, normalGeometry, normalLocal, positionGeometry, positionLocal, positionPrevious, referenceAttribute, sin, smoothstep, step, time, varying, vec2, vec3, vec4, instanceColor, acos } from 'three/tsl';

/**
 * Street cows (and bulls) and pariah dogs.
 *
 * Shape: each animal is described once as a smooth union of tapered capsules (muscle and bone, in
 * metres, taken from photos). A few tubes of quads (trunk + neck + head, four legs) are then shrunk
 * onto that surface, so every level of detail lies on the same skin, with its true normals.
 *
 * Movement: all in the vertex shader. Each vertex carries `rig` (which leg or part, how far down
 * the leg, how far up the neck); legs are solved from the hoof up, so a planted hoof stays put on
 * the road for as long as it carries weight. The CPU only fills `gait` (4 numbers per animal).
 *
 * Local frame as in meshes.ts: +z forward, +x left, y = 0 at the ground.
 */

export type AnimalKind = 'cow' | 'dog';
export interface AnimalMeshes {
  name: string;
  near: THREE.BufferGeometry;
  far: THREE.BufferGeometry;
  shadow: THREE.BufferGeometry;
  half: [number, number, number];
  colors: number[];
  /** Distance (m) beyond which `far` is drawn. */
  farAt: number;
}

/**
 * Next value of an animal's idle time for `gait.z`, from last frame's value `was` and the seconds it
 * has now stood still (0 while moving). It counts up as given; on setting off it runs down over most
 * of a second instead of dropping to 0, so a grazing head or a lying dog comes up rather than snaps.
 */
export function settleIdle(was: number, idle: number, dt: number) {
  return idle > 0 && idle >= was ? idle : Math.max(idle, Math.min(was, 24) * Math.exp(-dt * 7) - dt * 0.6, 0);
}

// ---- Special vertices (rig.x), 0..3 = legs: front left, front right, hind left, hind right. ----
const EAR = 4, TAIL = 6, UDDER = 7, HORN = 8, HUMP = 9, JAW = 10;

type V3 = [number, number, number];
type V2 = [number, number];

/** Capsule from a (radius ra) to b (radius rb), x squashed by sx, blended over k. set: 0 trunk, 1 limb. */
type Prim = [a: V3, ra: number, b: V3, rb: number, sx: number, k: number, set: number];

class Skin {
  private d: Float64Array;
  private n: number;
  constructor(prims: Prim[]) {
    this.n = prims.length;
    this.d = new Float64Array(this.n * 15);
    prims.forEach(([a, ra, b, rb, sx, k, set], i) => {
      const bx = (b[0] - a[0]) / sx, by = b[1] - a[1], bz = b[2] - a[2];
      this.d.set([a[0] / sx, a[1], a[2], ra, bx, by, bz, rb, 1 / Math.max(bx * bx + by * by + bz * bz, 1e-9), 1 / sx, Math.min(1, sx), k, set, Math.min(a[2] - ra, b[2] - rb), Math.max(a[2] + ra, b[2] + rb)], i * 15);
    });
  }
  /** Signed distance (close to the skin; it only has to be right near 0). all = false: trunk only. */
  dist(x: number, y: number, z: number, all: boolean) {
    const d = this.d;
    let r = 1e3;
    x = Math.abs(x);
    for (let i = 0, o = 0; i < this.n; i++, o += 15) {
      if (!all && d[o + 12] === 1) continue;
      // Too far along the body to matter.
      const far = z < d[o + 13] ? d[o + 13] - z : z - d[o + 14];
      if (far * d[o + 10] > r + d[o + 11]) continue;
      const px = x * d[o + 9] - d[o], py = y - d[o + 1], pz = z - d[o + 2];
      let t = (px * d[o + 4] + py * d[o + 5] + pz * d[o + 6]) * d[o + 8];
      t = t < 0 ? 0 : t > 1 ? 1 : t;
      const qx = px - d[o + 4] * t, qy = py - d[o + 5] * t, qz = pz - d[o + 6] * t;
      const e = (Math.sqrt(qx * qx + qy * qy + qz * qz) - (d[o + 3] + (d[o + 7] - d[o + 3]) * t)) * d[o + 10];
      const k = d[o + 11], h = k - Math.abs(r - e);
      r = (e < r ? e : r) - (h > 0 ? (h * h) / (4 * k) : 0);
    }
    return r;
  }
  /** Distance from c (inside) along dir to the skin, at most rmax. */
  reach(c: V3, dir: V3, rmax: number, all: boolean) {
    let t = 0;
    for (let i = 0; i < 26 && t < rmax; i++) {
      const d = this.dist(c[0] + dir[0] * t, c[1] + dir[1] * t, c[2] + dir[2] * t, all);
      if (d > -0.0008) break;
      t -= d * 0.95;
    }
    return Math.min(t, rmax);
  }
  /** Outward direction at a point of the skin (four samples at the corners of a tetrahedron). */
  normal(x: number, y: number, z: number, e: number): V3 {
    const a = this.dist(x + e, y - e, z - e, true), b = this.dist(x - e, y - e, z + e, true), c = this.dist(x - e, y + e, z - e, true), d = this.dist(x + e, y + e, z + e, true);
    const n: V3 = [a - b - c + d, c - a - b + d, b - a - c + d];
    const l = Math.hypot(...n) || 1;
    return [n[0] / l, n[1] / l, n[2] / l];
  }
}

const COAT = -1;
const lin = new THREE.Color();
const ss = (a: number, b: number, v: number) => { const t = Math.min(1, Math.max(0, (v - a) / (b - a))); return t * t * (3 - 2 * t); };
/** Distance from (y, z) to the segment a–b. */
const seg = (y: number, z: number, a: V2, b: V2) => {
  const dy = b[0] - a[0], dz = b[1] - a[1], t = Math.min(1, Math.max(0, ((y - a[0]) * dy + (z - a[1]) * dz) / (dy * dy + dz * dz)));
  return Math.hypot(y - a[0] - dy * t, z - a[1] - dz * t);
};

/** Growing mesh. color = rgb of bare parts (linear, 0 on hair) + brightness of the coat (0 on bare parts). */
class Out {
  pos: number[] = []; nor: number[] = []; col: number[] = []; rig: number[] = []; idx: number[] = [];
  get n() { return this.pos.length / 3; }
  v(p: V3, n: V3, c: number, shade: number, rig: [number, number, number, number]) {
    this.pos.push(...p); this.nor.push(...n); this.rig.push(...rig);
    if (c === COAT) this.col.push(0, 0, 0, shade);
    else { lin.setHex(c, THREE.SRGBColorSpace); this.col.push(lin.r * shade, lin.g * shade, lin.b * shade, 0); }
    return this.n - 1;
  }
  /** Joins two rings of m vertices starting at a and b (outside to the right going round). */
  join(a: number, b: number, m: number) {
    for (let k = 0; k < m; k++) { const k1 = (k + 1) % m; this.idx.push(a + k, b + k, a + k1, a + k1, b + k, b + k1); }
  }
  cap(a: number, m: number, c: number, flip: boolean) {
    for (let k = 0; k < m; k++) { const k1 = (k + 1) % m; flip ? this.idx.push(c, a + k1, a + k) : this.idx.push(c, a + k, a + k1); }
  }
  geometry(bare = false) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    if (!bare) {
      g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
      g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 4));
    }
    g.setAttribute('rig', new THREE.Float32BufferAttribute(this.rig, 4));
    g.setIndex(this.idx);
    g.computeBoundingSphere();
    return g;
  }
}

/** A ring across the trunk: centre (y, z), direction of travel in degrees (up = +), neck place 0..3, coarsest level that uses it. */
type Ring = [y: number, z: number, deg: number, neck: number, lod: number];
/** A ring across a leg: centre (y, z), place down the leg 0..4 (bone joints at 1, 2, 3, 4), coarsest level. */
type LegRing = [y: number, z: number, s: number, lod: number];

/** Joints (y, z) of a limb: shoulder/hip, elbow/stifle, knee/hock, fetlock, point of the toe. */
type Limb = [V2, V2, V2, V2, V2];

interface Plan {
  half: V3;
  skin: Prim[];
  rings: Ring[];
  end: V2;
  tail0: V2;
  front: Limb;
  hind: Limb;
  legX: V2;
  legs: [LegRing[], LegRing[]];
  /** Reach of shoulder and thigh muscle into the trunk (inner, outer). */
  grip: [V2, V2];
  neck: [V2, V2, V2];
  /** Trunk vertex colour and special part: returns [colour, code, amount]. */
  paint(p: V3, n: V3, ring: Ring): [number, number, number];
  legPaint(p: V3, s: number): number;
  extras(o: Out, lod: number): void;
}

/** Trunk and legs shrunk onto the skin. lod 0 near, 1 far, 2 shadow. */
function wrap(plan: Plan, lod: number, around: number, legAround: number) {
  const o = new Out(), skin = new Skin(plan.skin), half = around / 2;
  const eps = plan.half[1] * (lod ? 0.03 : 0.016);
  const shade = (p: V3, n: V3) => {
    if (lod === 2) return 1;
    const e = plan.half[1] * 0.14;
    return 0.62 + 0.38 * Math.min(1, Math.max(0, skin.dist(p[0] + n[0] * e, p[1] + n[1] * e, p[2] + n[2] * e, true) / e));
  };
  /** A point on the skin with its normal and how open it lies (creases are darker). */
  const point = (p: V3): [V3, V3, number] => {
    const n = lod === 2 ? ([0, 1, 0] as V3) : skin.normal(p[0], p[1], p[2], eps * 0.6);
    return [p, n, shade(p, n)];
  };
  const put = ([p, n, dark]: [V3, V3, number], sx: number, c: number, rig: [number, number, number, number]) => o.v([p[0] * sx, p[1], p[2]], [n[0] * sx, n[1], n[2]], c, dark, rig);
  // Trunk, neck and head: one tube.
  const rings = plan.rings.filter((r) => r[4] >= lod), mid = (plan.front[0][1] + plan.hind[0][1]) / 2;
  /** How far shoulder or thigh muscle at p moves with the leg (0..1); same for trunk and leg skin, so they stay together. */
  const pull = (p: V3, h: number) => {
    const L = h ? plan.hind : plan.front, [r0, r1] = plan.grip[h];
    return ss(r1, r0, seg(p[1], p[2], L[0], L[1])) * ss(0.3, 0.8, p[0] / plan.legX[h]);
  };
  let last = -1;
  for (const ring of rings) {
    const [y, z, deg, neck] = ring, t = (deg * Math.PI) / 180, uy = Math.cos(t), uz = -Math.sin(t), at = o.n;
    const pts: [[V3, V3, number], number, [number, number, number, number]][] = [];
    for (let k = 0; k <= half; k++) {
      // Closer together along the back and the belly line, where the hump and the dewlap are narrow.
      const a = Math.PI * (k / half) - 0.24 * Math.sin((2 * Math.PI * k) / half), dir: V3 = [Math.sin(a), Math.cos(a) * uy, Math.cos(a) * uz], r = skin.reach([0, y, z], dir, plan.half[1] * 0.75, false);
      const q = point([k === 0 || k === half ? 0 : dir[0] * r, y + dir[1] * r, z + dir[2] * r]), p = q[0];
      const h = p[2] > mid ? 0 : 1, [c, code, amount] = plan.paint(p, q[1], ring), w = pull(p, h) * ss(0.5, 0.2, neck) * 0.6;
      // The neck rings lean back over the withers: what lies behind the first neck joint stays with the trunk.
      const e = plan.half[1], n = neck > 1.6 ? neck : neck * ss(plan.neck[0][1] - 0.2 * e, plan.neck[0][1] + 0.12 * e, p[2]);
      pts.push([q, c, code >= 0 && w < 0.01 ? [code, 0, n, amount] : [h * 2, w, n, 0]]);
    }
    for (let k = 0; k < around; k++) {
      const sx = k <= half ? 1 : -1, [q, c, r] = pts[sx > 0 ? k : around - k];
      put(q, sx, c, sx < 0 && r[0] < 4 ? [r[0] + 1, r[1], r[2], r[3]] : r);
    }
    if (last >= 0) o.join(last, at, around);
    last = at;
  }
  const first = rings[0], tail = rings[rings.length - 1];
  const p0 = point([0, ...plan.tail0]), p1 = point([0, ...plan.end]);
  o.cap(0, around, put(p0, 1, plan.paint(p0[0], p0[1], first)[0], [0, 0, 0, 0]), false);
  o.cap(last, around, put(p1, 1, plan.paint(p1[0], p1[1], tail)[0], [0, 0, tail[3], 0]), true);
  // Legs.
  for (const hind of [0, 1]) {
    const rs = plan.legs[hind].filter((r) => r[3] >= lod), X = plan.legX[hind];
    const pts = rs.map((r, i) => {
      const a = rs[Math.max(0, i - 1)], b = rs[Math.min(rs.length - 1, i + 1)], l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
      // Across the path: forward and outward. Feet are cut level.
      const low = r[2] > 3.6, uy = low ? 0 : (b[1] - a[1]) / l, uz = low ? 1 : -(b[0] - a[0]) / l;
      return Array.from({ length: legAround }, (_, k) => {
        const w = ((k + 0.5) / legAround) * Math.PI * 2, dir: V3 = [Math.sin(w), Math.cos(w) * uy, Math.cos(w) * uz];
        // (The topmost ring is tucked inside the trunk, so the leg has no open edge.)
        const d = skin.reach([X, r[0], r[1]], dir, plan.half[1] * (r[2] <= 0.4 ? 0.1 : r[2] <= 1 ? (lod ? 0.2 : 0.36) : r[2] < 1.8 ? 0.24 : 0.15), true);
        return point([X + dir[0] * d, r[0] + dir[1] * d, r[1] + dir[2] * d]);
      });
    });
    for (const right of [0, 1]) {
      const leg = hind * 2 + right, sx = right ? -1 : 1, e = rs[rs.length - 1];
      last = -1;
      rs.forEach((r, i) => {
        const at = o.n;
        for (const q of pts[i]) put(q, sx, plan.legPaint(q[0], r[2]), [leg, r[2] <= 1 ? pull(q[0], hind) : r[2], 0, 0]);
        if (last >= 0) o.join(right ? at : last, right ? last : at, legAround);
        last = at;
      });
      o.cap(last, legAround, o.v([X * sx, e[0], e[1]], [0, -1, 0], plan.legPaint([X, 0, e[1]], 4), 0.6, [leg, e[2], 0, 0]), !right);
    }
  }
  plan.extras(o, lod);
  return o.geometry(lod === 2);
}

/** Tube along a path in space: [x, y, z, radius, colour, amount]. */
function tube(o: Out, path: [number, number, number, number, number, number][], m: number, code: number, neck: number, capped = true) {
  let last = -1;
  const up = new THREE.Vector3(1, 0, 0.001), t = new THREE.Vector3(), u = new THREE.Vector3(), w = new THREE.Vector3();
  path.forEach(([x, y, z, r, c, amt], i) => {
    const a = path[Math.max(0, i - 1)], b = path[Math.min(path.length - 1, i + 1)], at = o.n;
    t.set(b[0] - a[0], b[1] - a[1], b[2] - a[2]).normalize();
    if (i === 0 && Math.abs(t.x) > 0.7) up.set(0, 0, 1);
    u.copy(up).addScaledVector(t, -up.dot(t)).normalize();
    up.copy(u);
    w.crossVectors(t, u);
    for (let k = 0; k < m; k++) {
      const h = (k / m) * Math.PI * 2, cu = Math.cos(h), sw = Math.sin(h), n: V3 = [u.x * cu + w.x * sw, u.y * cu + w.y * sw, u.z * cu + w.z * sw];
      o.v([x + n[0] * r, y + n[1] * r, z + n[2] * r], n, c, 1, [code, 0, neck, amt]);
    }
    if (last >= 0) o.join(at, last, m);
    last = at;
  });
  if (capped) {
    const e = path[path.length - 1];
    o.cap(last, m, o.v([e[0] + t.x * e[3], e[1] + t.y * e[3], e[2] + t.z * e[3]], [t.x, t.y, t.z], e[4], 1, [code, 0, neck, e[5]]), true);
  }
}

/** Leaf-shaped ear, two skins: grows from `a` along `dir`, `wide` across, hollow towards `face`. */
function ear(o: Out, sx: number, a: V3, dir: V3, face: V3, len: number, wide: (t: number) => number, cup: number, inner: number, steps: number, neck: number) {
  const D = new THREE.Vector3(...dir).normalize(), F = new THREE.Vector3(...face), W = new THREE.Vector3().crossVectors(D, F).normalize();
  F.crossVectors(W, D).normalize();
  const code = EAR + (sx < 0 ? 1 : 0);
  for (const side of [1, -1]) {
    const at = o.n;
    for (let i = 0; i <= steps; i++) {
      const t = i / steps, h = wide(t);
      for (const j of [-1, 0, 1]) {
        const f = (Math.abs(j) - 0.5) * cup * h * 2 + (j === 0 ? side * 0.004 : 0);
        const p = [0, 1, 2].map((q) => a[q] + D.getComponent(q) * len * t + W.getComponent(q) * h * j + F.getComponent(q) * f) as V3;
        const n = new THREE.Vector3().copy(F).multiplyScalar(side).addScaledVector(W, -j * side * cup * 1.2).normalize();
        o.v([p[0] * sx, p[1], p[2]], [n.x * sx, n.y, n.z], side > 0 && j === 0 && t < 0.95 ? inner : COAT, side > 0 ? 0.8 : 0.95, [code, 0, neck, t]);
      }
    }
    for (let i = 0; i < steps; i++)
      for (let j = 0; j < 2; j++) {
        const q = at + i * 3 + j;
        const f = side * sx > 0;
        f ? o.idx.push(q, q + 1, q + 3, q + 1, q + 4, q + 3) : o.idx.push(q, q + 3, q + 1, q + 1, q + 3, q + 4);
      }
  }
}

/** Small ball (eyes, nose, udder): m round, h rings. */
function ball(o: Out, c: V3, r: V3, colour: number, m: number, h: number, rig: [number, number, number, number]) {
  let last = -1;
  const top = o.v([c[0], c[1] + r[1], c[2]], [0, 1, 0], colour, 1, rig);
  for (let i = 1; i <= h; i++) {
    const a = (i / (h + 1)) * Math.PI, at = o.n;
    for (let k = 0; k < m; k++) {
      const b = (k / m) * Math.PI * 2, n: V3 = [Math.sin(a) * Math.cos(b), Math.cos(a), Math.sin(a) * Math.sin(b)];
      o.v([c[0] + n[0] * r[0], c[1] + n[1] * r[1], c[2] + n[2] * r[2]], n, colour, 1, rig);
    }
    if (last < 0) o.cap(at, m, top, false); // fan from the top
    else o.join(at, last, m);
    last = at;
  }
  o.cap(last, m, o.v([c[0], c[1] - r[1], c[2]], [0, -1, 0], colour, 0.7, rig), true);
}

// ---- The cow: Hariana type, 1.3 m at the hips, from the side views listed in the report. ----

const HOOF = 0x2b2521;
const COW: Plan = {
  half: [0.34, 0.74, 1.14],
  tail0: [1.09, -1.075],
  end: [1.075, 1.065],
  front: [[0.93, 0.36], [0.7, 0.19], [0.375, 0.238], [0.1, 0.238], [0, 0.3]],
  hind: [[0.98, -0.82], [0.73, -0.64], [0.455, -0.86], [0.11, -0.775], [0, -0.71]],
  legX: [0.145, 0.14],
  grip: [[0.07, 0.24], [0.1, 0.3]],
  neck: [[1.06, 0.34], [1.2, 0.56], [1.35, 0.68]],
  skin: [
    // Barrel, loin, croup, spine.
    [[0, 0.95, -0.5], 0.285, [0, 0.935, 0.06], 0.305, 0.9, 0.05, 0],
    [[0, 1.08, -0.5], 0.17, [0, 1.07, -0.9], 0.13, 1.15, 0.1, 0],
    [[0, 1.235, -0.92], 0.03, [0, 1.215, 0.1], 0.03, 0.9, 0.08, 0],
    [[0.18, 1.185, -0.63], 0.05, [0.05, 1.23, -0.8], 0.045, 1, 0.09, 0],
    [[0.085, 1.13, -1.0], 0.04, [0.08, 1.13, -0.96], 0.045, 1, 0.06, 0],
    // Thigh and hamstring.
    [[0.13, 1.02, -0.79], 0.17, [0.15, 0.76, -0.68], 0.115, 0.72, 0.07, 1],
    [[0.09, 1.08, -0.97], 0.075, [0.11, 0.96, -0.95], 0.075, 0.95, 0.06, 0],
    [[0.11, 0.97, -0.95], 0.074, [0.125, 0.76, -0.9], 0.045, 0.9, 0.05, 1],
    // Shoulder, upper arm, brisket, hump.
    [[0.13, 1.1, 0.18], 0.13, [0.17, 0.87, 0.33], 0.1, 0.7, 0.07, 1],
    [[0.165, 0.86, 0.31], 0.095, [0.15, 0.71, 0.2], 0.085, 0.8, 0.05, 1],
    [[0, 0.86, 0.16], 0.21, [0, 0.87, 0.34], 0.14, 0.9, 0.08, 0],
    [[0, 1.27, 0.12], 0.08, [0, 1.335, 0.225], 0.095, 0.75, 0.05, 0],
    // Neck and dewlap.
    [[0, 1.04, 0.3], 0.2, [0, 1.3, 0.62], 0.115, 0.66, 0.08, 0],
    [[0, 1.13, 0.625], 0.05, [0, 0.96, 0.54], 0.1, 0.17, 0.05, 0],
    [[0, 0.96, 0.54], 0.1, [0, 0.79, 0.35], 0.11, 0.2, 0.05, 0],
    // Head: skull, poll, face, muzzle, jaw, eye sockets.
    [[0, 1.4, 0.7], 0.09, [0, 1.33, 0.79], 0.086, 0.95, 0.05, 0],
    [[0, 1.46, 0.69], 0.045, [0, 1.455, 0.7], 0.045, 1.35, 0.05, 0],
    [[0, 1.33, 0.8], 0.082, [0, 1.12, 0.99], 0.054, 0.9, 0.05, 0],
    [[0, 1.115, 0.995], 0.056, [0, 1.095, 1.01], 0.056, 1.12, 0.03, 0],
    [[0.035, 1.27, 0.73], 0.055, [0.02, 1.1, 0.95], 0.032, 1, 0.04, 0],
    [[0.078, 1.36, 0.79], 0.03, [0.07, 1.33, 0.83], 0.022, 1, 0.03, 0],
    // Foreleg: forearm, knee, cannon, fetlock, pastern.
    [[0.15, 0.71, 0.2], 0.082, [0.145, 0.42, 0.235], 0.044, 0.85, 0.05, 1],
    [[0.145, 0.395, 0.242], 0.047, [0.145, 0.36, 0.242], 0.045, 0.95, 0.03, 1],
    [[0.145, 0.34, 0.236], 0.034, [0.145, 0.14, 0.234], 0.031, 0.9, 0.03, 1],
    [[0.145, 0.115, 0.236], 0.042, [0.145, 0.1, 0.24], 0.04, 1, 0.02, 1],
    [[0.145, 0.09, 0.245], 0.036, [0.145, 0.06, 0.268], 0.041, 1, 0.02, 1],
    [[0.145, 0.045, 0.279], 0.044, [0.145, -0.03, 0.296], 0.056, 0.98, 0.012, 1],
    // Hind leg: gaskin, hock with its point, cannon, fetlock, pastern.
    [[0.145, 0.74, -0.68], 0.1, [0.14, 0.48, -0.845], 0.046, 0.75, 0.05, 1],
    [[0.14, 0.46, -0.855], 0.046, [0.14, 0.43, -0.85], 0.044, 0.85, 0.03, 1],
    [[0.125, 0.8, -0.91], 0.045, [0.14, 0.58, -0.893], 0.02, 0.8, 0.06, 1],
    [[0.14, 0.62, -0.893], 0.016, [0.14, 0.5, -0.9], 0.024, 1, 0.03, 1],
    [[0.14, 0.44, -0.85], 0.038, [0.14, 0.14, -0.782], 0.032, 0.85, 0.03, 1],
    [[0.14, 0.115, -0.775], 0.043, [0.14, 0.1, -0.77], 0.041, 1, 0.02, 1],
    [[0.14, 0.09, -0.765], 0.036, [0.14, 0.06, -0.742], 0.041, 1, 0.02, 1],
    [[0.14, 0.045, -0.731], 0.043, [0.14, -0.03, -0.714], 0.055, 0.96, 0.012, 1],
  ],
  rings: [
    [1.09, -1.02, 0, 0, 0], [1.07, -0.97, 0, 0, 1], [1.03, -0.88, 0, 0, 0], [1.0, -0.78, 0, 0, 2], [0.98, -0.67, 0, 0, 0], [0.97, -0.55, 0, 0, 1],
    [0.95, -0.41, 0, 0, 0], [0.94, -0.26, 0, 0, 2], [0.94, -0.1, 0, 0, 0], [0.94, 0.05, 0, 0, 1], [0.95, 0.13, 0, 0, 0], [0.955, 0.19, 2, 0, 0], [0.96, 0.245, 5, 0, 2], [0.965, 0.295, 10, 0.05, 0],
    [0.98, 0.35, 18, 0.2, 0], [1.03, 0.42, 28, 0.45, 1], [1.1, 0.48, 36, 0.8, 0], [1.165, 0.535, 41, 1.15, 0], [1.23, 0.59, 38, 1.6, 2], [1.29, 0.635, 24, 2.1, 0],
    [1.33, 0.68, 4, 2.6, 1], [1.345, 0.725, -18, 3, 0], [1.335, 0.77, -36, 3, 2], [1.3, 0.815, -45, 3, 0], [1.25, 0.86, -46, 3, 1], [1.19, 0.915, -47, 3, 0],
    [1.14, 0.965, -47, 3, 0], [1.11, 1.0, -46, 3, 2], [1.09, 1.03, -46, 3, 0],
  ],
  legs: [
    [[1.12, 0.2, 0.3, 0], [1.03, 0.25, 0.6, 1], [0.94, 0.28, 0.8, 0], [0.85, 0.28, 0.9, 1], [0.76, 0.24, 1.1, 0], [0.68, 0.212, 1.5, 2], [0.59, 0.216, 2, 0], [0.49, 0.228, 2, 1], [0.425, 0.238, 2.25, 0], [0.378, 0.242, 2.5, 1], [0.33, 0.237, 2.85, 0],
      [0.24, 0.235, 3, 2], [0.155, 0.235, 3.05, 0], [0.11, 0.238, 3.45, 1], [0.075, 0.256, 3.9, 0], [0.045, 0.278, 4, 0], [0.0, 0.285, 4, 2]],
    [[1.1, -0.85, 0.3, 0], [1.02, -0.84, 0.7, 1], [0.93, -0.82, 1, 0], [0.85, -0.8, 1, 1], [0.76, -0.77, 1.2, 0], [0.7, -0.765, 1.6, 2], [0.62, -0.79, 2, 0], [0.55, -0.825, 2, 1], [0.485, -0.846, 2.25, 0], [0.445, -0.858, 2.55, 1], [0.4, -0.845, 2.85, 0],
      [0.29, -0.817, 3, 2], [0.165, -0.788, 3.05, 0], [0.115, -0.775, 3.45, 1], [0.075, -0.756, 3.9, 0], [0.045, -0.734, 4, 0], [0.0, -0.727, 4, 2]],
  ],
  paint(p, n, [y, z, , neck]) {
    // Muzzle: black pad in front, a pale ring behind it (the shader paints that).
    if (neck >= 3 && z > 0.98 && (p[1] > 1.085 || p[2] > 1.05)) return [0x1d1918, -1, 0];
    if (neck >= 2.9 && p[1] < y - 0.03 && z > 0.8) return [COAT, JAW, ss(0.8, 0.95, z)];
    // The hump grows on bulls.
    const hump = Math.exp(-(((p[2] - 0.2) / 0.15) ** 2)) * ss(1.12, 1.34, p[1]) * Math.max(0, 1 - neck * 1.6);
    return neck < 1.2 && n[1] > -0.2 && hump > 0.02 ? [COAT, HUMP, hump ** 1.6] : [COAT, -1, 0];
  },
  legPaint: (p, s) => (s >= 4 && p[1] < 0.05 ? HOOF : COAT),
  extras(o, lod) {
    // Cloven hooves: the crack down the front.
    if (lod === 0)
      for (let leg = 0; leg < 4; leg++) {
        const h = leg > 1, X = (h ? 0.14 : 0.145) * (leg % 2 ? -1 : 1), z = h ? -0.73 : 0.28;
        const at = o.v([X - 0.007, 0.004, z + 0.054], [0, 0, 1], 0x080706, 1, [leg, 4, 0, 0]);
        o.v([X + 0.007, 0.004, z + 0.054], [0, 0, 1], 0x080706, 1, [leg, 4, 0, 0]);
        o.v([X, 0.05, z + 0.05], [0, 0, 1], 0x080706, 1, [leg, 4, 0, 0]);
        o.idx.push(at, at + 1, at + 2);
      }
    // Horns: out, then up in a lyre.
    const H: [number, number, number, number, number, number][] = [[0.05, 1.465, 0.69, 0.03, 0x8c8172, 0], [0.105, 1.505, 0.69, 0.027, 0xa89c88, 0.3], [0.15, 1.565, 0.7, 0.022, 0xb0a48e, 0.55], [0.165, 1.64, 0.715, 0.015, 0x6a5d4d, 0.8], [0.15, 1.71, 0.72, 0.006, 0x2a2420, 1]];
    for (const sx of [1, -1]) {
      if (lod < 2) tube(o, H.filter((_, i) => lod === 0 || i % 2 === 0).map(([x, y, z, r, c, a]) => [x * sx, y, z, r, c, a]), lod ? 3 : 6, HORN, 3, lod === 0);
      if (lod < 2) ear(o, sx, [0.085, 1.4, 0.7], [0.9, -0.36, -0.12], [0.05, -0.35, 1], 0.23, (t) => 0.02 + 0.052 * Math.sin(Math.PI * Math.min(1, 0.12 + t * 0.86)) ** 0.8, 0.45, 0xc08a78, lod ? 1 : 4, 3);
      if (lod === 0) ball(o, [0.0935 * sx, 1.345, 0.815], [0.013, 0.02, 0.022], 0x0c0806, 6, 3, [0, 0, 3, 0]);
    }
    // Tail with its dark switch.
    const T: [number, number, number, number, number, number][] = [[0, 1.17, -0.98, 0.04, COAT, 0], [0, 1.165, -1.06, 0.032, COAT, 0.04], [0, 1.07, -1.108, 0.023, COAT, 0.16], [0, 0.85, -1.115, 0.016, COAT, 0.4], [0, 0.66, -1.105, 0.013, COAT, 0.6], [0, 0.57, -1.1, 0.026, 0x1a1613, 0.7], [0, 0.46, -1.1, 0.036, 0x15110f, 0.82], [0, 0.36, -1.105, 0.024, 0x15110f, 0.93], [0, 0.29, -1.11, 0.006, 0x15110f, 1]];
    tube(o, T.filter((_, i) => lod === 0 || i % 2 === 0), lod === 0 ? 5 : 3, TAIL, 0, lod === 0);
    if (lod < 2) {
      ball(o, [0, 0.665, -0.52], [0.1, 0.07, 0.125], 0xb98a7c, lod ? 5 : 8, lod ? 1 : 3, [UDDER, 0, 0, 1]);
      if (lod === 0) for (const x of [0.045, -0.045]) for (const z of [-0.46, -0.56]) tube(o, [[x, 0.62, z, 0.014, 0xa87468, 1], [x * 1.1, 0.555, z, 0.01, 0x94645a, 1]], 4, UDDER, 0);
    }
  },
};

// ---- The dog: Indian pariah, 0.53 m at the shoulder. ----

const DOG: Plan = {
  half: [0.13, 0.4, 0.42],
  tail0: [0.455, -0.372],
  end: [0.583, 0.41],
  front: [[0.4, 0.13], [0.29, 0.045], [0.12, 0.076], [0.035, 0.085], [0, 0.13]],
  hind: [[0.45, -0.29], [0.305, -0.195], [0.165, -0.34], [0.035, -0.305], [0, -0.255]],
  legX: [0.058, 0.058],
  grip: [[0.03, 0.1], [0.045, 0.12]],
  neck: [[0.47, 0.13], [0.55, 0.185], [0.62, 0.225]],
  skin: [
    // Chest, loin, croup, spine.
    [[0, 0.392, 0.0], 0.118, [0, 0.405, 0.09], 0.112, 0.74, 0.03, 0],
    [[0, 0.42, -0.02], 0.102, [0, 0.462, -0.2], 0.064, 0.88, 0.03, 0],
    [[0, 0.47, -0.2], 0.064, [0, 0.46, -0.31], 0.055, 1.05, 0.03, 0],
    [[0, 0.52, 0.02], 0.012, [0, 0.525, -0.24], 0.012, 1, 0.03, 0],
    // Thigh, hamstring.
    [[0.045, 0.45, -0.285], 0.07, [0.055, 0.325, -0.21], 0.05, 0.62, 0.025, 1],
    [[0.036, 0.45, -0.316], 0.032, [0.044, 0.4, -0.316], 0.034, 0.95, 0.025, 1],
    [[0.044, 0.41, -0.316], 0.034, [0.052, 0.335, -0.297], 0.022, 0.9, 0.02, 1],
    // Shoulder, upper arm, breastbone.
    [[0.045, 0.47, 0.06], 0.05, [0.06, 0.39, 0.125], 0.042, 0.65, 0.025, 1],
    [[0.06, 0.385, 0.12], 0.04, [0.06, 0.29, 0.05], 0.03, 0.8, 0.02, 1],
    [[0, 0.41, 0.15], 0.058, [0, 0.45, 0.16], 0.055, 0.85, 0.03, 0],
    // Neck.
    [[0, 0.47, 0.1], 0.08, [0, 0.605, 0.215], 0.05, 0.82, 0.035, 0],
    // Skull, stop, muzzle, jaw, cheeks, brows.
    [[0, 0.638, 0.232], 0.056, [0, 0.632, 0.268], 0.05, 0.98, 0.02, 0],
    [[0, 0.61, 0.29], 0.035, [0, 0.596, 0.385], 0.021, 0.92, 0.025, 0],
    [[0, 0.59, 0.28], 0.026, [0, 0.572, 0.37], 0.013, 1, 0.015, 0],
    [[0.03, 0.612, 0.255], 0.028, [0.024, 0.604, 0.28], 0.022, 1, 0.015, 0],
    [[0.024, 0.66, 0.285], 0.012, [0.026, 0.655, 0.28], 0.012, 1, 0.015, 0],
    // Foreleg: forearm, wrist, pastern, paw.
    [[0.06, 0.29, 0.052], 0.029, [0.058, 0.14, 0.075], 0.0165, 0.85, 0.02, 1],
    [[0.058, 0.13, 0.077], 0.0185, [0.058, 0.115, 0.077], 0.018, 1, 0.01, 1],
    [[0.058, 0.11, 0.077], 0.0155, [0.058, 0.045, 0.085], 0.0165, 1, 0.01, 1],
    [[0.058, 0.02, 0.09], 0.02, [0.058, 0.017, 0.122], 0.0195, 1.15, 0.012, 1],
    // Hind leg: gaskin, hock, metatarsus, paw.
    [[0.056, 0.315, -0.205], 0.043, [0.058, 0.185, -0.325], 0.018, 0.75, 0.02, 1],
    [[0.058, 0.172, -0.338], 0.018, [0.058, 0.16, -0.338], 0.018, 0.9, 0.012, 1],
    [[0.054, 0.33, -0.298], 0.015, [0.058, 0.22, -0.337], 0.007, 0.8, 0.02, 1],
    [[0.058, 0.24, -0.337], 0.006, [0.058, 0.182, -0.348], 0.011, 1, 0.012, 1],
    [[0.058, 0.155, -0.335], 0.0155, [0.058, 0.045, -0.31], 0.016, 0.95, 0.01, 1],
    [[0.058, 0.02, -0.3], 0.0195, [0.058, 0.017, -0.268], 0.019, 1.15, 0.012, 1],
  ],
  rings: [
    [0.456, -0.352, 0, 0, 0], [0.456, -0.325, 0, 0, 1], [0.462, -0.28, 0, 0, 2], [0.462, -0.225, 0, 0, 0], [0.458, -0.165, 0, 0, 1], [0.445, -0.1, 0, 0, 0],
    [0.43, -0.03, 0, 0, 2], [0.42, 0.04, 0, 0, 0], [0.42, 0.095, 6, 0, 1], [0.435, 0.135, 24, 0.2, 0], [0.475, 0.155, 42, 0.6, 2], [0.52, 0.175, 48, 1.1, 0],
    [0.565, 0.195, 44, 1.7, 1], [0.6, 0.212, 26, 2.3, 0], [0.622, 0.232, 4, 2.8, 2], [0.626, 0.256, -4, 3, 0], [0.618, 0.281, -8, 3, 1], [0.606, 0.308, -9, 3, 0], [0.597, 0.342, -9, 3, 0], [0.589, 0.378, -9, 3, 2], [0.586, 0.394, -9, 3, 0],
  ],
  legs: [
    [[0.475, 0.07, 0.4, 0], [0.435, 0.085, 0.6, 1], [0.39, 0.095, 0.8, 0], [0.34, 0.085, 1, 1], [0.285, 0.05, 1.5, 2], [0.23, 0.061, 2, 0], [0.165, 0.071, 2.05, 1], [0.122, 0.077, 2.5, 0], [0.08, 0.081, 3, 1], [0.042, 0.086, 3.5, 0], [0.024, 0.106, 4, 0], [0.003, 0.108, 4, 2]],
    [[0.475, -0.29, 0.4, 0], [0.435, -0.285, 0.7, 1], [0.39, -0.27, 1, 0], [0.345, -0.255, 1, 1], [0.305, -0.232, 1.5, 2], [0.265, -0.262, 1.9, 0], [0.2, -0.32, 2.15, 1], [0.163, -0.336, 2.55, 0], [0.105, -0.324, 3, 1], [0.045, -0.309, 3.5, 0], [0.024, -0.284, 4, 0], [0.003, -0.282, 4, 2]],
  ],
  paint(p, _n, [y, z, , neck]) {
    if (p[2] > 0.402) return [0x0d0a09, -1, 0];
    if (neck >= 3 && z > 0.3 && Math.abs(p[1] - y + 0.012) < 0.004) return [0x2a211d, -1, 0];
    if (neck >= 3 && z > 0.29 && p[1] < y - 0.008) return [COAT, JAW, ss(0.28, 0.38, z)];
    return [COAT, -1, 0];
  },
  legPaint: () => COAT,
  extras(o, lod) {
    for (const sx of [1, -1]) {
      if (lod < 2) ear(o, sx, [0.036, 0.664, 0.222], [0.5, 0.86, -0.06], [0.45, -0.1, 1], 0.082, (t) => 0.034 * (1 - t * 0.97) * (0.9 + t * 0.7), 0.4, 0x9c6a5c, lod ? 1 : 4, 3);
      if (lod === 0) ball(o, [0.0325 * sx, 0.645, 0.296], [0.008, 0.0085, 0.008], 0x0b0705, 6, 3, [0, 0, 3, 0]);
    }
    if (lod === 0) ball(o, [0, 0.602, 0.404], [0.0135, 0.0115, 0.011], 0x0d0a09, 6, 3, [0, 0, 3, 0]);
    // Sickle tail over the croup.
    const T: [number, number, number, number, number, number][] = [[0, 0.47, -0.325, 0.028, COAT, 0], [0, 0.525, -0.378, 0.02, COAT, 0.12], [0, 0.585, -0.402, 0.023, COAT, 0.3], [0, 0.645, -0.395, 0.026, COAT, 0.48], [0, 0.685, -0.355, 0.026, COAT, 0.65], [0, 0.685, -0.305, 0.022, COAT, 0.8], [0, 0.655, -0.275, 0.014, COAT, 0.92], [0, 0.635, -0.27, 0.004, COAT, 1]];
    tube(o, T.filter((_, i) => lod === 0 || i % 2 === 0 || i === 7), lod === 0 ? 6 : 3, TAIL, 0, lod === 0);
  },
};

const PLAN = { cow: COW, dog: DOG };

export function buildAnimals(): Record<AnimalKind, AnimalMeshes> {
  return {
    cow: { name: 'cow', near: wrap(COW, 0, 22, 8), far: wrap(COW, 1, 12, 5), shadow: wrap(COW, 2, 8, 4), half: [0.34, 0.74, 1.14], colors: [0xe9e4da, 0xd8d2c6, 0xb7b1a5, 0xa67c56, 0x7f5a3d, 0x563a2a, 0x2b2623], farAt: 35 },
    dog: { name: 'dog', near: wrap(DOG, 0, 16, 7), far: wrap(DOG, 1, 8, 4), shadow: wrap(DOG, 2, 6, 3), half: [0.13, 0.4, 0.42], colors: [0xc8925a, 0xa8703f, 0xd9c09a, 0x86532f, 0x28231f, 0xe4d8c4], farAt: 25 },
  };
}

// ---- Movement ----

/** Numbers of each kind's movement. */
const MOVE = {
  cow: {
    size: [0.93, 1.05], stride: 1.02, duty: [0.7, 0.7], full: 0.1, trot: [90, 99], lift: [0.085, 0.085], shift: 0.41, lead: [0.05, 0.0], curl: [0.95, 0.8], bob: [0.012, 0.012],
    walkNeck: [0.12, 0.12, 0.1], nod: 0.045, sway: 0.012,
  },
  dog: {
    size: [0.9, 1.08], stride: 0.66, duty: [0.62, 0.46], full: 0.25, trot: [0.95, 1.25], lift: [0.05, 0.07], shift: 0.28, lead: [0.015, 0.035], curl: [1.1, 0.9], bob: [0.006, 0.016],
    walkNeck: [0.22, 0.12, -0.12], nod: 0.03, sway: 0.006,
  },
};

// The shader graph is built from loosely typed nodes: their generated types fight every expression.
/* eslint-disable @typescript-eslint/no-explicit-any */
type N = any;
/** Turns (y, z) by a: + tips forward ends down and swings hanging ends back. */
const turn = (v: N, a: N): N => vec2(v.x.mul(cos(a)).sub(v.y.mul(sin(a))), v.x.mul(sin(a)).add(v.y.mul(cos(a))));
/** Angle of (y, z) from straight down, in the sense of `turn`. */
const hang = (v: N): N => atan(v.y.negate(), v.x.negate());
const hash = (v: N): N => fract(sin(v).mul(43758.547));
const is = (v: N, k: number): N => step(abs(v.sub(k)), 0.25);

/** Posed position and normal of the current vertex, before the instance matrix. */
function pose(kind: AnimalKind, withNormal: boolean): N {
  const P = PLAN[kind], M = MOVE[kind], cow = kind === 'cow';
  return Fn(() => {
    const gait: N = attribute('gait', 'vec4'), rig: N = attribute('rig', 'vec4');
    const id: N = rig.x, s: N = rig.y, neck: N = rig.z, amt: N = rig.w, rnd: N = gait.w, v: N = gait.y, idle: N = gait.z;
    const p: N = positionGeometry.toVar(), n: N = (withNormal ? normalGeometry : vec3(0, 1, 0)).toVar();
    const r2 = hash(rnd.mul(91.7).add(1.3)).toVar(), r3 = hash(rnd.mul(47.3).add(4.1)).toVar();
    const bull: N = cow ? smoothstep(0.8, 0.84, rnd) : float(0);
    const size: N = mix(M.size[0], M.size[1], r2).mul(bull.mul(0.07).add(1)).toVar();
    // Whole strides in the 1000 m the distance wraps at, so the walk doesn't jump there.
    const turns: N = floor(float(1000 / M.stride).div(size).add(0.5)).toVar(), stride: N = float(1000).div(turns).div(size).toVar();
    const ph: N = fract(gait.x.mul(turns).div(1000)).toVar();
    const go: N = smoothstep(0.004, M.full, abs(v)).toVar(), trot: N = smoothstep(M.trot[0], M.trot[1], v).toVar();
    const t: N = time.add(rnd.mul(97)).toVar();
    const rest: N = smoothstep(0.2, 2.2, idle).toVar();
    // Dogs: half of them sit first; all lie down in the end.
    const lieAt: N = r2.mul(7).add(6);
    const lie: N = cow ? float(0) : smoothstep(lieAt, lieAt.add(1.3), idle).toVar();
    const sit: N = cow ? float(0) : smoothstep(2.5, 3.6, idle).mul(step(0.45, r3)).mul(lie.oneMinus()).toVar();

    // Parts that move on their own, in the standing pose.
    const isEar: N = is(id, EAR).add(is(id, EAR + 1)), isTail: N = is(id, TAIL), side: N = mix(1, -1, step(p.x, 0));
    const flick: N = max(0, sin(t.mul(cow ? 1.7 : 2.3).add(side.mul(1.4)).add(rnd.mul(9)))).pow(14).mul(sin(t.mul(21)).mul(0.5).add(0.6)).mul(isEar).mul(amt);
    if (cow) {
      p.assign(p.add(vec3(0, flick.mul(0.1), flick.mul(-0.05))));
      const e: N = is(id, UDDER), h: N = is(id, HUMP).mul(amt), k: N = is(id, HORN);
      p.assign(mix(p, vec3(0, 0.85, -0.5), e.mul(bull)));
      p.assign(p.add(vec3(p.x.mul(h).mul(bull).mul(0.5), h.mul(bull.mul(0.13).sub(r3.mul(0.02))), h.mul(bull).mul(-0.03))));
      // Horns: from stubs to full lyres; thicker and shorter on bulls.
      const root: N = vec3(side.mul(0.06), 1.47, 0.69);
      p.assign(mix(p, root.add(p.sub(root).mul(mix(0.35, 1.12, r2).mul(bull.mul(-0.25).add(1)))), k));
      // Chewing: the lower jaw goes round.
      const jaw: N = is(id, JAW).mul(amt).mul(rest);
      p.assign(p.add(vec3(sin(t.mul(6.5)).mul(0.012), sin(t.mul(6.5).add(1.3)).mul(0.008).sub(0.008), 0).mul(jaw)));
      // Bulls are thicker in front; some cows are thin.
      const barrel: N = smoothstep(-0.95, -0.5, p.z).mul(smoothstep(0.35, 0, p.z)).mul(s.mul(-1).add(1).clamp(0, 1)).mul(isTail.oneMinus());
      p.x.mulAssign(barrel.mul(r3.mul(0.16).sub(0.09).add(sin(t.mul(1.9)).mul(0.012))).add(1).add(bull.mul(smoothstep(0.0, 0.3, p.z)).mul(neck.mul(-0.33).add(1).max(0)).mul(0.16)));
    } else {
      // Ears: pricked, or folded over at the tip.
      const fold: N = smoothstep(0.35, 1, amt).mul(isEar).mul(step(0.5, r2).mul(0.75).add(rest.mul(lie).mul(0.3)));
      p.assign(p.add(vec3(side.mul(0.028), -0.062, 0.03).mul(fold)).add(vec3(0, flick.mul(-0.02), flick.mul(-0.02))));
      const jaw: N = is(id, JAW).mul(amt);
      p.y.subAssign(jaw.mul(go.mul(0.6).add(rest.mul(step(r3, 0.5)).mul(0.8))).mul(sin(t.mul(17)).mul(0.1).add(0.9)).mul(0.017));
      const chest: N = smoothstep(-0.22, 0, p.z).mul(smoothstep(0.2, 0.08, p.z)).mul(s.oneMinus().clamp(0, 1)).mul(isTail.oneMinus());
      p.x.mulAssign(chest.mul(sin(t.mul(cow ? 2 : mix(9, 3.2, rest))).mul(0.02).add(r3.mul(0.12)).sub(0.05)).add(1));
      // Tail: carried high, or hanging (always when lying down).
      const drop: N = mix(r3.mul(r3).mul(-1.9), -2.3, max(lie, sit)).mul(isTail).mul(amt.mul(1.5).add(0.25).clamp(0, 1));
      const root: N = vec2(0.5, -0.35);
      const q: N = turn(vec2(p.y, p.z).sub(root), drop).add(root);
      p.assign(vec3(p.x, q.x, q.y));
      const m: N = turn(vec2(n.y, n.z), drop);
      n.assign(vec3(n.x, m.x, m.y));
    }
    // Tail: a sway with each step; standing, a lazy swish every few seconds (dogs wag).
    const at: N = P.tail0[0] + (cow ? 0.1 : 0.03);
    const swish: N = cow
      ? sin(t.mul(2.4).sub(amt.mul(1.5))).mul(smoothstep(0.1, 0.9, sin(t.mul(0.43).add(rnd.mul(20))))).mul(0.95).add(sin(ph.mul(6.2832).sub(amt)).mul(go).mul(0.12))
      : sin(t.mul(mix(5, 13, step(0.75, r2))).sub(amt.mul(1.2))).mul(mix(0.16, 0.45, step(0.6, r2)).mul(lie.mul(-0.9).add(1)));
    const wag: N = swish.mul(isTail).mul(amt.mul(0.6).add(0.4)).mul(smoothstep(0, 0.15, amt)).toVar();
    const tx: N = p.x, ty: N = p.y.sub(at);
    p.assign(vec3(mix(p.x, tx.mul(cos(wag)).sub(ty.mul(sin(wag))), isTail), mix(p.y, tx.mul(sin(wag)).add(ty.mul(cos(wag))).add(at), isTail), p.z));

    // Neck and head: three joints, bent down to feed, up to look round, nodding with the steps.
    const look: N = smoothstep(-0.1, 0.5, sin(t.mul(cow ? 0.21 : 0.33).add(rnd.mul(31)))).toVar();
    const feed: N = rest.mul(look).mul(cow ? 1 : step(r3, 0.3).mul(max(lie, sit).oneMinus())).toVar();
    const nod: N = sin(ph.mul(12.566).add(cow ? 0.6 : 1.2)).mul(go).mul(M.nod).mul(trot.mul(-0.7).add(1));
    const idleBob: N = sin(t.mul(cow ? 0.9 : 0.7)).mul(rest).mul(0.03);
    const w = M.walkNeck, down: N = cow ? sin(t.mul(1.3)).mul(0.05).add(1) : float(1);
    const k1: N = nod.add(go.mul(w[0])).add(idleBob).add(feed.mul(cow ? 1.25 : 1.15).mul(down)).add(lie.mul(0.55)).add(sit.mul(0.62)).toVar();
    const k2: N = k1.add(go.mul(w[1])).add(feed.mul(cow ? 0.75 : 0.55)).add(lie.mul(r3.mul(0.5))).toVar();
    const k3: N = k2.add(go.mul(w[2])).add(nod.mul(-0.6)).sub(feed.mul(cow ? 1.0 : 0.75)).sub(lie.mul(r3.mul(0.6).add(0.5))).toVar();
    const yz: N = vec2(p.y, p.z).toVar(), nyz: N = vec2(n.y, n.z).toVar();
    const n0: N = vec2(...P.neck[0]), n1: N = vec2(...P.neck[1]), n2: N = vec2(...P.neck[2]);
    const j1: N = n0.add(turn(n1.sub(n0), k1)).toVar(), j2: N = j1.add(turn(n2.sub(n1), k2)).toVar();
    const h0: N = neck.oneMinus().clamp(0, 1), h1: N = abs(neck.sub(1)).oneMinus().clamp(0, 1), h2: N = abs(neck.sub(2)).oneMinus().clamp(0, 1), h3: N = neck.sub(2).clamp(0, 1);
    yz.assign(yz.mul(h0).add(n0.add(turn(yz.sub(n0), k1)).mul(h1)).add(j1.add(turn(yz.sub(n1), k2)).mul(h2)).add(j2.add(turn(yz.sub(n2), k3)).mul(h3)));
    nyz.assign(turn(nyz, h1.mul(k1).add(h2.mul(k2)).add(h3.mul(k3))));
    const yaw: N = neck.div(3).mul(sin(t.mul(cow ? 0.31 : 0.5).add(rnd.mul(50)))).mul(mix(0.12, cow ? 0.55 : 0.8, rest)).mul(feed.mul(-0.7).add(1)).toVar();
    const yx: N = p.x.mul(cos(yaw)).add(yz.y.sub(P.neck[0][1]).mul(sin(yaw))), yy: N = yz.y.sub(P.neck[0][1]).mul(cos(yaw)).sub(p.x.mul(sin(yaw))).add(P.neck[0][1]);
    const nx: N = n.x.mul(cos(yaw)).add(nyz.y.mul(sin(yaw))), ny: N = nyz.y.mul(cos(yaw)).sub(n.x.mul(sin(yaw)));
    p.x.assign(yx);
    yz.assign(vec2(yz.x, yy));
    n.x.assign(nx);
    nyz.assign(vec2(nyz.x, ny));

    // Trunk: rises and falls twice a stride; sitting tips it back about the shoulder; lying lowers it.
    const F0: N = vec2(...P.front[0]);
    const bob: N = cos(ph.mul(12.566).add(cow ? 2.2 : mix(2.2, 0.9, trot))).mul(go).mul(mix(M.bob[0], M.bob[1], trot));
    const tip: N = sit.mul(-0.68).add(lie.mul(-0.1)).add(sin(ph.mul(12.566)).mul(go).mul(cow ? 0.008 : 0.012)).add(feed.mul(cow ? 0.07 : 0)).toVar();
    const B: N = F0.add(vec2(bob.sub(go.mul(cow ? 0.006 : 0.012)).sub(lie.mul(0.262)).add(sit.mul(0.012)), sit.mul(-0.02))).sub(vec2(feed.mul(cow ? 0.08 : 0), 0)).toVar();
    const trunk = (q: N): N => B.add(turn(q.sub(F0), tip));

    // The vertex's own leg (0 when it has none: s = 0 then).
    const hind: N = step(1.5, id), right: N = fract(id.mul(0.5)).mul(2);
    const pick = (i: number): N => mix(vec2(...P.front[i]), vec2(...P.hind[i]), hind);
    const J0: N = pick(0).toVar(), J1: N = pick(1).toVar(), J2: N = pick(2).toVar(), J3: N = pick(3).toVar(), T0: N = pick(4).toVar();
    const off: N = mix(hind.oneMinus().mul(0.25), hind.oneMinus().mul(0.5), trot).add(right.mul(0.5));
    const f: N = fract(ph.sub(off).add(1)).toVar(), duty: N = mix(M.duty[0], M.duty[1], trot).toVar(), reach: N = duty.mul(stride).toVar();
    // Toe: on the ground it moves back exactly as fast as the animal goes forward; then swings through.
    const u: N = f.sub(duty).div(duty.oneMinus()).clamp(0, 1).toVar(), swing: N = step(duty, f);
    const ease: N = u.sub(sin(u.mul(6.2832)).mul(0.11));
    const lead: N = mix(M.lead[0], M.lead[1], hind);
    const tz: N = lead.add(mix(reach.mul(0.5).sub(f.mul(stride)), reach.mul(ease.sub(0.5)), swing)).toVar();
    const air: N = sin(u.pow(0.8).mul(3.1416)).mul(swing);
    const setting: N = go.mul(go.oneMinus()).mul(4).mul(abs(fract(hind.add(right).mul(0.5)).sub(0.25)).mul(2)).mul(0.4);
    const stand: N = hash(rnd.mul(13).add(id.mul(3.7))).sub(0.5).mul(cow ? 0.13 : 0.07).mul(max(lie, sit).oneMinus());
    const toe: N = T0.add(vec2(air.mul(go).add(setting).mul(mix(M.lift[0], M.lift[1], trot)), mix(stand, tz, go)))
      .add(lie.mul(mix(vec2(0, 0.225), vec2(0, 0.19), hind))).add(sit.mul(mix(vec2(0, 0), vec2(0, 0.23), hind))).toVar();
    // Heel lifts before the toe leaves; the foot curls in the air and opens to land.
    const heel: N = smoothstep(duty.sub(0.14), duty, f).mul(swing.oneMinus()).mul(0.55).add(swing.mul(mix(0.55, 1, sin(u.mul(3.1416).clamp(0, 3.1416))).mul(smoothstep(1, 0.55, u))));
    const w4: N = heel.mul(go).mul(mix(M.curl[0], M.curl[1], hind)).toVar();
    const ank: N = toe.add(turn(J3.sub(T0), w4)).toVar();
    // Shoulder blade and pelvis swing with the foot, which lengthens the step.
    const top: N = trunk(J0).add(vec2(0, tz.sub(lead).mul(go).mul(mix(M.shift, 0.08, hind)))).toVar();
    // Two-bone solve. The first and third bones turn together (as tendons make them), so they act as one.
    const flat: N = lie.mul(hind.oneMinus()).mul(-1.35);
    const a: N = J1.sub(J0).add(turn(J3.sub(J2), flat)).toVar(), b: N = J2.sub(J1).toVar();
    const la: N = length(a), lb: N = length(b), to: N = ank.sub(top).toVar();
    const L: N = clamp(length(to), abs(la.sub(lb)).add(0.004), la.add(lb).mul(0.9995)).toVar();
    const bend: N = acos(clamp(la.mul(la).add(L.mul(L)).sub(lb.mul(lb)).div(la.mul(L).mul(2)), -1, 1));
    const w1: N = hang(to).add(bend.mul(mix(1, -1, hind))).sub(hang(a)).toVar();
    const rest2: N = to.div(max(length(to), 0.001)).mul(L).sub(turn(a, w1));
    const w2: N = hang(rest2).sub(hang(b)).toVar();
    const w3: N = w1.add(flat).toVar();
    const q1: N = top.add(turn(J1.sub(J0), w1)).toVar(), q2: N = q1.add(turn(b, w2)).toVar(), q3: N = q2.add(turn(J3.sub(J2), w3)).toVar();
    const c0: N = s.oneMinus().clamp(0, 1), c1: N = abs(s.sub(1)).oneMinus().clamp(0, 1), c2: N = abs(s.sub(2)).oneMinus().clamp(0, 1), c3: N = abs(s.sub(3)).oneMinus().clamp(0, 1), c4: N = s.sub(3).clamp(0, 1);
    const legged: N = trunk(yz).mul(c0).add(top.add(turn(yz.sub(J0), w1)).mul(c1)).add(q1.add(turn(yz.sub(J1), w2)).mul(c2)).add(q2.add(turn(yz.sub(J2), w3)).mul(c3)).add(q3.add(turn(yz.sub(J3), w4)).mul(c4));
    nyz.assign(turn(nyz, tip.mul(c0).add(w1.mul(c1)).add(w2.mul(c2)).add(w3.mul(c3)).add(w4.mul(c4))));
    // Hips roll and the trunk sways over the planted feet; a lying dog's legs spread.
    const sway: N = sin(ph.mul(6.2832).add(p.z.mul(cow ? 1.6 : 4)).add(0.8)).mul(go).add(sin(t.mul(0.37)).mul(rest)).mul(M.sway).mul(s.mul(-0.3).add(1).max(0));
    const splay: N = side.mul(step(0.5, s)).mul(lie.mul(0.035).add(sit.mul(hind).mul(0.03)));
    if (withNormal) normalLocal.assign(vec3(n.x, nyz.x, nyz.y));
    return vec3(p.x.add(sway).add(splay), max(legged.x, cow ? 0 : lie.mul(0.004)), legged.y).mul(size);
  })();
}

// ---- Coat ----

/** Smooth 3D value noise, 0..1. */
const noise = Fn(([q]: [N]) => {
  const i: N = floor(q).toVar(), f: N = fract(q).toVar(), g: N = f.mul(f).mul(f.mul(-2).add(3)).toVar();
  const h = (x: number, y: number, z: number): N => fract(sin(dot(i.add(vec3(x, y, z)), vec3(12.99, 78.23, 37.72))).mul(4375.85));
  const lo: N = mix(mix(h(0, 0, 0), h(1, 0, 0), g.x), mix(h(0, 1, 0), h(1, 1, 0), g.x), g.y);
  const hi: N = mix(mix(h(0, 0, 1), h(1, 0, 1), g.x), mix(h(0, 1, 1), h(1, 1, 1), g.x), g.y);
  return mix(lo, hi, g.z);
}) as unknown as (q: N) => N;

/**
 * Coat colour from the instance tint, painted in the standing pose so it moves with the skin.
 * Which pattern an animal wears comes from its random number, so neighbours differ.
 */
function coat(kind: AnimalKind): N {
  const cow = kind === 'cow';
  return Fn(() => {
    const c: N = attribute('color', 'vec4'), rig: N = attribute('rig', 'vec4'), rnd: N = varying(attribute('gait', 'vec4').w);
    const q: N = varying(positionGeometry), leg: N = varying(rig.y), neck: N = varying(rig.z), up: N = varying(normalGeometry.y);
    const tail: N = varying(is(rig.x, TAIL).mul(rig.w)), lobe: N = varying(is(rig.x, EAR).add(is(rig.x, EAR + 1)));
    const tint: N = max(instanceColor, vec3(0.003)).toVar(), col: N = vec3(tint).toVar();
    const lum: N = dot(tint, vec3(0.3, 0.6, 0.1)).toVar();
    const a: N = fract(rnd.mul(17.31)).toVar(), b: N = fract(rnd.mul(53.7).add(0.37)).toVar();
    const w: N = noise(q.mul(cow ? vec3(2.6, 3.2, 3) : vec3(9, 9, 8)).add(rnd.mul(61))).toVar(), fine: N = noise(q.mul(cow ? vec3(26, 40, 22) : vec3(70, 70, 45))).toVar();
    const ragged: N = w.add(fine.sub(0.5).mul(0.035));
    if (cow) {
      const bull: N = smoothstep(0.8, 0.84, rnd);
      const pale: N = vec3(0.78, 0.74, 0.67);
      // Grey-white zebus darken over hump, neck, face and knees: strongly on bulls.
      const smoke: N = smoothstep(-0.12, 0.3, q.z).mul(smoothstep(0.75, 1.15, q.y)).mul(smoothstep(2.9, 2.2, neck)).max(smoothstep(-0.72, -1.05, q.z).mul(0.55)).max(smoothstep(0.5, 0.42, q.y).mul(smoothstep(0.32, 0.38, q.y))).mul(mix(a.mul(0.45), 0.85, bull)).mul(ragged.mul(0.5).add(0.7)).clamp(0, 1);
      col.assign(mix(col, col.mul(vec3(0.16, 0.15, 0.155)), smoke.mul(smoothstep(0.03, 0.3, lum))));
      // One in three is patched with white (or, on a white coat, with brown or black).
      const patched: N = step(0.66, b).mul(bull.oneMinus());
      const other: N = mix(pale, mix(vec3(0.19, 0.085, 0.045), vec3(0.028, 0.024, 0.022), step(0.5, a)), step(0.35, lum));
      col.assign(mix(col, other, smoothstep(0.5, 0.53, ragged.add(smoothstep(0.9, 0.55, q.y).mul(0.14).mul(step(lum, 0.35)))).mul(patched)));
      // A star or blaze on some dark faces.
      col.assign(mix(col, pale, smoothstep(0.05, 0.03, abs(q.x).add(fine.mul(0.02))).mul(smoothstep(1.28, 1.32, q.y)).mul(step(2.95, neck)).mul(smoothstep(1.46, 1.42, q.y)).mul(step(b, 0.3)).mul(step(lum, 0.3))));
      // Paler belly and inner legs, mealy ring round the muzzle, shaded eyes.
      col.mulAssign(up.negate().mul(0.5).add(0.5).mul(smoothstep(1, 0.6, q.y)).mul(0.25).add(1));
      col.assign(mix(col, pale, smoothstep(0.93, 0.975, q.z).mul(step(2.95, neck)).mul(0.75)));
      col.mulAssign(mix(1, 0.45, smoothstep(0.055, 0.02, length(q.sub(vec3(clamp(q.x, -0.09, 0.09), 1.345, 0.815)))).mul(smoothstep(0.05, 0.07, abs(q.x)))));
      // Ribs on the thin ones; the hollow in front of the hips.
      const rib: N = sin(q.z.mul(78).add(q.y.mul(16))).mul(smoothstep(-0.5, -0.38, q.z)).mul(smoothstep(0.08, -0.05, q.z)).mul(smoothstep(0.7, 0.8, q.y)).mul(smoothstep(1.16, 1.05, q.y)).mul(leg.oneMinus().clamp(0, 1));
      col.mulAssign(rib.mul(mix(0.1, 0.02, a)).add(1));
      // Street dirt: legs, belly, rump.
      const dirt: N = smoothstep(0.5, 0.05, q.y).mul(0.4).add(smoothstep(-0.8, -1.05, q.z).mul(smoothstep(1.15, 0.85, q.y)).mul(0.45)).mul(w.add(0.35)).mul(tail.oneMinus());
      col.assign(mix(col, vec3(0.13, 0.095, 0.06), dirt.clamp(0, 0.6)));
    } else {
      const pale: N = vec3(0.72, 0.64, 0.53);
      const dark: N = step(lum, 0.06);
      // Brindle: dark stripes round the body on some brown dogs.
      const stripe: N = smoothstep(0.45, 0.95, sin(q.z.mul(230).add(w.mul(16)).add(q.y.mul(40))).mul(0.35).add(fine).add(0.1)).mul(step(b, 0.2)).mul(dark.oneMinus()).mul(step(lum, 0.15)).mul(smoothstep(0.12, 0.28, q.y)).mul(smoothstep(3.1, 2, neck).mul(0.7).add(0.3));
      col.assign(mix(col, vec3(0.04, 0.03, 0.022), stripe.mul(0.5)));
      // Dark saddle on some, paler flanks on most.
      const back: N = smoothstep(0.42, 0.54, q.y.add(w.sub(0.5).mul(0.06))).mul(step(neck, 2.4));
      col.assign(mix(col, col.mul(0.4), back.mul(step(0.84, b))));
      col.assign(mix(col, col.mul(0.55).add(pale.mul(0.45)), smoothstep(0.1, -0.7, up).mul(dark.oneMinus()).mul(smoothstep(3, 2.4, neck).mul(0.6).add(0.2))));
      // White: chest and toes on most, high socks, blaze and patches on some, tail tip.
      const amount: N = a.mul(a);
      const socks: N = smoothstep(0.012, -0.012, q.y.sub(amount.mul(0.24)).add(fine.mul(0.02)).sub(0.012));
      const bib: N = smoothstep(0.02, 0.0, length(vec3(q.x.mul(1.3), q.y.sub(0.41).mul(0.75), q.z.sub(0.215))).sub(amount.mul(0.1)).add(fine.mul(0.02)).sub(0.02)).mul(step(0.3, a));
      const blaze: N = smoothstep(0.004, -0.004, abs(q.x).add(fine.mul(0.006)).sub(amount.mul(0.022))).mul(step(2.95, neck)).mul(smoothstep(0.60, 0.61, q.y)).mul(step(0.45, a));
      const patches: N = smoothstep(0.56, 0.59, ragged).mul(step(0.72, a)).mul(step(0.16, b)).mul(step(tail, 0.01));
      const tip: N = smoothstep(0.78, 0.86, tail).mul(step(0.3, a));
      col.assign(mix(col, pale, max(socks, max(bib, max(blaze, max(patches, tip)))).clamp(0, 1).mul(lobe.oneMinus())));
      // Black and tan: tan legs, cheeks and brows.
      col.assign(mix(col, vec3(0.3, 0.14, 0.055), dark.mul(step(0.5, b)).mul(step(a, 0.6)).mul(smoothstep(0.24, 0.16, q.y).max(smoothstep(0.31, 0.33, q.z).mul(step(q.y, 0.6)))).mul(0.85)));
      // Dark muzzle and lips, dusty feet.
      col.assign(mix(col, vec3(0.03, 0.024, 0.02), smoothstep(0.33, 0.395, q.z).mul(step(2.95, neck)).mul(smoothstep(0.1, 0.6, b)).mul(0.75)));
      col.mulAssign(mix(1, 0.45, smoothstep(0.017, 0.009, length(q.sub(vec3(clamp(q.x, -0.0325, 0.0325), 0.645, 0.296)))).mul(smoothstep(0.018, 0.026, abs(q.x)))));
      col.assign(mix(col, vec3(0.16, 0.12, 0.08), smoothstep(0.1, 0, q.y).mul(0.3)));
    }
    // Hair: slightly uneven tone.
    col.mulAssign(fine.mul(0.22).add(0.89));
    // three multiplies by the instance colour afterwards; hooves, horns and eyes must not get it.
    return vec4(c.rgb.add(col.mul(c.a)).div(tint), 1);
  })();
}

/** Moves the vertex before the instance transform is applied, so every pass sees the posed animal. */
class AnimalMaterial extends THREE.MeshStandardNodeMaterial {
  // (A plain field, not a parameter property, so the headless scripts can load this file in Node.)
  readonly animal: AnimalKind;
  constructor(animal: AnimalKind) {
    super({ roughness: animal === 'cow' ? 0.78 : 0.85, metalness: 0 });
    this.animal = animal;
    this.colorNode = coat(animal);
    // Only used if someone lets the drawn mesh itself cast shadows.
    this.castShadowPositionNode = placed(animal);
  }
  setupPosition(builder: any): N {
    const p: N = pose(this.animal, true).toVar();
    positionLocal.assign(p);
    // Motion vectors: the body's own movement between two frames is too small to matter.
    if (builder.needsPreviousData()) positionPrevious.assign(p);
    return super.setupPosition(builder);
  }
}

/** Posed position in the mesh's space, instance matrix included (three applies positionNode after it). */
const placed = (kind: AnimalKind): N => Fn(() => (referenceAttribute('instanceMatrix', 'mat4') as N).mul(vec4(pose(kind, false), 1)).xyz)();

/** One material for `near` and `far`. The mesh needs instanceMatrix, instanceColor and `gait`. */
export function animalMaterial(kind: AnimalKind): THREE.MeshStandardNodeMaterial {
  return new AnimalMaterial(kind);
}

/** For the `shadow` mesh (instanceMatrix and `gait` only). */
export function animalShadowMaterial(kind: AnimalKind): THREE.MeshBasicNodeMaterial {
  const m = new THREE.MeshBasicNodeMaterial();
  m.positionNode = placed(kind);
  return m;
}
