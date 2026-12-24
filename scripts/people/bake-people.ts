/**
 * Builds the people of the city: node scripts/people/bake-people.ts [--out FILE]
 * Shapes are in bodies.ts; writes public/people.bin (read by src/city/people.ts), every type at three
 * levels of detail.
 *
 * File: u32 header length, JSON header (padded to 4 bytes), then for each level: int16 x, y, z, 0 (steps
 * of 1/Q m) · int8 normal x, y, z, 0 · u8 rig (limb, side, joint 1, joint 2) · u8 colour (r, g, b as
 * square roots, slot) · u8 (spine, foot, roughness, part) per vertex, then uint16 indices (padded to 4).
 */
import { writeFileSync } from 'node:fs';
import { isMainThread, parentPort, Worker, workerData } from 'node:worker_threads';
import { MeshoptSimplifier } from 'three/examples/jsm/libs/meshopt_simplifier.module.js';
import { ARM, BODIES, HELD, SLOT, type Body, type Piece } from './bodies.ts';
import { clamp, lerp, mesh, ramp, type V3 } from './sdf.ts';

const Q = 15000;
const args = process.argv.slice(2), oi = args.indexOf('--out');
const out = oi >= 0 ? args[oi + 1] : new URL('../../public/people.bin', import.meta.url).pathname;
await MeshoptSimplifier.ready;

/** Limb codes (see the vertex shader in src/city/people.ts). */
const LEG = 0, ARMS = 1, HEAD = 2, SKIRT = 3, POLE = 4;
interface Rigged { g: number; s: number; w1: number; w2: number; spine: number; foot: number }
/** How a point (arms held out) moves with the joints. */
function rigOf(p: Piece, sh: [number, number], x: number, y: number, z: number): Rigged {
  const cA = Math.cos(ARM), sA = Math.sin(ARM), X = Math.abs(x) - sh[0], Y = y - sh[1];
  const lx = X * cA + Y * sA, t = X * sA - Y * cA;
  let spine = ramp(y, 0.93, 1.32);
  if (p.rig === 'head') return { g: HEAD, s: 0.5, w1: ramp(y, 1.435, 1.525), w2: 0, spine: Math.max(spine, ramp(y, 1.2, 1.4)), foot: 0 };
  const near = p.rig === 'arm' ? 1 : 1 - ramp(Math.hypot(lx, z), 0.075, 0.125);
  const wa = ramp(t, -0.045, 0.07) * near;
  if (p.rig === 'arm' || (wa > 0.002 && y > 0.75 && Math.abs(x) > 0.09)) return { g: ARMS, s: x > 0 ? 1 : 0, w1: wa, w2: ramp(t, 0.25, 0.35), spine: Math.max(spine, wa), foot: 0 };
  if (p.rig === 'skirt') return { g: SKIRT, s: ramp(x, -0.13, 0.13), w1: ramp(y, 0.96, 0.74), w2: 0, spine, foot: 0 };
  if (p.rig === 'wrap') return { g: SKIRT, s: lerp(0.1, 0.9, ramp(x, -0.12, 0.12)), w1: ramp(y, 0.96, 0.72) * 0.92, w2: ramp(y, 0.54, 0.3) * 0.75, spine, foot: 0 };
  // Legs (and a shirt's tails, which only half follow them).
  const tail = p.slot === SLOT.top || p.slot === SLOT.accent;
  return { g: tail ? SKIRT : LEG, s: ramp(x, -0.028, 0.028), w1: ramp(y, 0.945, 0.785) * (tail ? 0.7 : 1), w2: tail ? 0 : ramp(y, 0.5, 0.385), spine, foot: p.rig === 'foot' ? ramp(y, 0.13, 0.07) : 0 };
}
/** Lowers the arms to hang straight down (the pose with every joint at 0). */
function lower(r: Rigged, sh: [number, number], x: number, y: number): [number, number] {
  if (r.g !== ARMS) return [x, y];
  const m = x < 0 ? -1 : 1, a = ARM * r.w1, c = Math.cos(a), s = Math.sin(a), X = x * m - sh[0], Y = y - sh[1];
  return [m * (sh[0] + X * c + Y * s), sh[1] - X * s + Y * c];
}

interface Made {
  piece: Piece;
  /** Arms out (as modelled), arms lowered, normals (lowered), rig. */
  bind: Float32Array;
  rest: Float32Array;
  nor: Float32Array;
  rig: Rigged[];
  lods: Uint32Array[];
  /** The fine mesh they come from. */
  all: Uint32Array;
  /** Normals of each level. */
  nors: Float32Array[];
}

/**
 * Smooth normals. Faces looking straight down (the closed ends of shirts, kurtas and sleeves) hardly count: they are
 * never seen, but they would turn the whole hem away from the light, and on the far meshes, where one triangle runs
 * from hem to chest, most of the garment with it. `fine`: what to use where the faces round a corner cancel out.
 */
function normals(p: Float32Array, t: ArrayLike<number>, fine?: Float32Array) {
  const n = new Float32Array(p.length), area = new Float32Array(p.length);
  for (let i = 0; i < t.length; i += 3) {
    const a = t[i] * 3, b = t[i + 1] * 3, c = t[i + 2] * 3;
    const ux = p[b] - p[a], uy = p[b + 1] - p[a + 1], uz = p[b + 2] - p[a + 2], vx = p[c] - p[a], vy = p[c + 1] - p[a + 1], vz = p[c + 2] - p[a + 2];
    const x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx;
    const size = Math.hypot(x, y, z), w = lerp(1, 0.02, ramp(-y / (size || 1), 0.6, 0.9));
    for (const k of [a, b, c]) {
      area[k] += size * w;
      n[k] += x * w;
      n[k + 1] += y * w;
      n[k + 2] += z * w;
    }
  }
  for (let i = 0; i < n.length; i += 3) {
    const l = Math.hypot(n[i], n[i + 1], n[i + 2]) || 1;
    if (fine && l < area[i] * 0.35) {
      for (let k = i; k < i + 3; k++) n[k] = fine[k];
      continue;
    }
    n[i] /= l;
    n[i + 1] /= l;
    n[i + 2] /= l;
  }
  return n;
}

/** A box with hard edges. */
function boxed(c: V3, h: V3) {
  const p: number[] = [], t: number[] = [];
  for (let a = 0; a < 3; a++)
    for (const s of [1, -1]) {
      const u = (a + 1) % 3, v = (a + 2) % 3, k = p.length / 3;
      for (const [i, j] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
        const q = [0, 0, 0];
        q[a] = c[a] + s * h[a];
        q[u] = c[u] + i * h[u];
        q[v] = c[v] + j * h[v];
        p.push(...q);
      }
      t.push(...(s > 0 ? [k, k + 1, k + 2, k, k + 2, k + 3] : [k, k + 2, k + 1, k, k + 3, k + 2]));
    }
  return { p, t };
}

/** A round pole along y, six-sided. */
function poled(rings: [number, number][]) {
  const p: number[] = [], t: number[] = [], n = 6;
  for (const [y, r] of rings) for (let i = 0; i < n; i++) p.push(r * Math.sin((i * Math.PI) / 3), y, r * Math.cos((i * Math.PI) / 3));
  for (let k = 0; k < rings.length - 1; k++)
    for (let i = 0; i < n; i++) {
      const a = k * n + i, b = k * n + ((i + 1) % n);
      t.push(a, b, a + n, b, b + n, a + n);
    }
  const e = (rings.length - 1) * n;
  for (let i = 1; i < n - 1; i++) t.push(0, i + 1, i, e, e + i, e + i + 1);
  return { p, t };
}

function make(body: Body, piece: Piece, solids: Piece[]): Made {
  const pole = piece.rig === 'pole', held = pole || piece.rig === 'hand';
  const boxes = () => piece.boxes!.map((b) => boxed(...b)).reduce((a, b) => ({ p: [...a.p, ...b.p], t: [...a.t, ...b.t.map((i) => i + a.p.length / 3)] }));
  let { p, t } = piece.boxes ? boxes() : piece.rings ? poled(piece.rings) : mesh(piece.f, piece.lo, piece.hi, piece.h);
  if (piece.mirror) {
    const n = p.length / 3, m = t.length;
    for (let i = 0; i < n; i++) p.push(-p[i * 3], p[i * 3 + 1], p[i * 3 + 2]);
    for (let i = 0; i < m; i += 3) t.push(t[i] + n, t[i + 2] + n, t[i + 1] + n);
  }
  const bind = new Float32Array(p), rest = new Float32Array(p.length), rig: Rigged[] = [], n = p.length / 3;
  for (let i = 0; i < n; i++) {
    const [x, y, z] = [p[i * 3], p[i * 3 + 1], p[i * 3 + 2]];
    if (held) {
      rig.push({ g: pole ? POLE : ARMS, s: 0, w1: 1, w2: 1, spine: 1, foot: 0 });
      rest.set(pole ? [x, y, z] : [x - body.sh[0], y + body.sh[1], z], i * 3);
      continue;
    }
    const r = rigOf(piece, body.sh, x, y, z), [a, b] = lower(r, body.sh, x, y);
    rig.push(r);
    rest.set([a, b, z], i * 3);
  }
  const nor = normals(rest, t);
  // Drop what lies inside another piece.
  let close: Uint32Array | null = null;
  if (!held) {
    const others = solids.filter((s) => s !== piece), deep = new Uint8Array(n), cover = new Float32Array(n).fill(1);
    for (let i = 0; i < n; i++) {
      const [x, y, z] = [p[i * 3], p[i * 3 + 1], p[i * 3 + 2]];
      for (const o of others) {
        if (x < (o.mirror ? -o.hi[0] : o.lo[0]) || x > o.hi[0] || y < o.lo[1] || y > o.hi[1] || z < o.lo[2] || z > o.hi[2]) continue;
        if (piece.keep && y < piece.keep && (o.rig === 'skirt' || o.rig === 'wrap')) continue;
        const d = o.f(x, y, z);
        if (d < -0.006) deep[i] = Math.max(deep[i], d < -0.012 ? 2 : 1);
        cover[i] = Math.min(cover[i], d);
        if (deep[i] === 2) break;
      }
    }
    // What goes on just under a shirt or a vest is drawn in a little, or it would show through where the coarser cloth cuts corners.
    if (piece.rig === 'body')
      for (let i = 0; i < n; i++) {
        const k = rig[i].g === ARMS ? 0 : 0.014 * ramp(cover[i], 0.003, -0.008);
        if (k) for (let c = i * 3; c < i * 3 + 3; c++) bind[c] = rest[c] = rest[c] - nor[c] * k;
      }
    const kept = (min: number) => {
      const k: number[] = [];
      for (let i = 0; i < t.length; i += 3) if (Math.min(deep[t[i]], deep[t[i + 1]], deep[t[i + 2]]) < min) k.push(t[i], t[i + 1], t[i + 2]);
      return k;
    };
    // Hair is thin and its hairline gets simplified: close up, keep a rim of the skull under it.
    if (piece.name === 'head') close = new Uint32Array(kept(2));
    t = kept(1);
  }
  const all = new Uint32Array(t), attr = new Float32Array(n * 5);
  for (let i = 0; i < n; i++) attr.set([nor[i * 3], nor[i * 3 + 1], nor[i * 3 + 2], rig[i].w1, rig[i].w2], i * 5);
  const scale = MeshoptSimplifier.getScale(rest, 3);
  const nw = piece.name === 'head' ? 0.012 : 0.02;
  const lods = piece.tris.map((want, L) => {
    const T = L === 0 && close ? close : all;
    if (!want || !T.length) return new Uint32Array(0);
    const target = want * 3 * (piece.mirror ? 2 : 1);
    if (T.length <= target) return T;
    // Boxes: the first ones (the biggest).
    if (piece.boxes) return T.slice(0, target);
    return MeshoptSimplifier.simplifyWithAttributes(T, rest, 3, attr, 5, [nw / scale, nw / scale, nw / scale, 0.02 / scale, 0.02 / scale], null, target, 1, ['Prune'])[0];
  });
  // Near, the fine mesh's own normals; further off, those of the few big triangles that are left (but where a thin
  // sheet's two sides share a corner those cancel out: there the fine ones again).
  const nors = lods.map((T, L) => (L && !held && T.length ? normals(rest, T, nor) : nor));
  return { piece, bind, rest, nor, rig, lods, all, nors };
}

/**
 * open() for each vertex of a coarser level: the average over the part of the fine mesh it stands for (8 samples).
 * Those vertices mostly sit on hems, armholes and necklines, the darkest places, and would darken the whole garment.
 */
function openAround(solids: Piece[], m: Made, L: number) {
  const own = [...new Set(m.lods[L])], near = own.map((): number[] => []), P = m.bind, N = m.nor;
  for (const f of new Set(m.all)) {
    const i = f * 3;
    let best = 0, bd = Infinity;
    own.forEach((v, k) => {
      const j = v * 3, d = (P[i] - P[j]) ** 2 + (P[i + 1] - P[j + 1]) ** 2 + (P[i + 2] - P[j + 2]) ** 2 + 0.01 * (1 - N[i] * N[j] - N[i + 1] * N[j + 1] - N[i + 2] * N[j + 2]);
      if (d < bd) [bd, best] = [d, k];
    });
    near[best].push(i);
  }
  return new Map(own.map((v, k) => {
    const all = near[k].length ? near[k] : [v * 3], n = Math.min(8, all.length);
    let sum = 0;
    for (let q = 0; q < n; q++) {
      const i = all[Math.floor(((q + 0.5) * all.length) / n)];
      sum += open(solids, P[i], P[i + 1], P[i + 2], [N[i], N[i + 1], N[i + 2]]);
    }
    return [v, sum / n];
  }));
}

/** Vertices of one level of detail. */
class Out {
  pos: number[] = [];
  nor: number[] = [];
  rig: number[] = [];
  col: number[] = [];
  ext: number[] = [];
  idx: number[] = [];
  add(p: number[], n: number[], r: Rigged, c: number[], slot: number, rough: number, part: number) {
    const b = (v: number) => Math.round(clamp(v) * 255);
    this.pos.push(...p.map((v) => Math.round(v * Q)), 0);
    this.nor.push(...n.map((v) => Math.round(clamp(v, -1, 1) * 127)), 0);
    this.rig.push(r.g, b(r.s), b(r.w1), b(r.w2));
    this.col.push(...c.map((v) => b(v)), slot);
    this.ext.push(b(r.spine), b(r.foot), b(rough), part);
    return this.pos.length / 4 - 1;
  }
}

/** Light reaching a point: less in armpits, under hems, chins and folds. */
function open(solids: Piece[], x: number, y: number, z: number, n: number[]) {
  let occ = 0;
  for (const [h, w] of [[0.015, 0.5], [0.04, 0.35], [0.09, 0.3]]) {
    const a = x + n[0] * h, b = y + n[1] * h, c = z + n[2] * h;
    let d = h;
    for (const o of solids) {
      if (a < (o.mirror ? -o.hi[0] : o.lo[0]) - h || a > o.hi[0] + h || b < o.lo[1] - h || b > o.hi[1] + h || c < o.lo[2] - h || c > o.hi[2] + h) continue;
      d = Math.min(d, o.f(a, b, c));
    }
    occ += w * clamp((h - d) / h, 0, 1.3);
  }
  return clamp(1 - 0.75 * occ, 0.3, 1);
}

/** The nearest hit along a ray on a level of a piece's mesh (as modelled, arms out). */
function hit(m: Made, L: number, o: number[], d: number[]) {
  const T = m.lods[L], P = m.bind;
  let best: { t: number; n: number[] } | null = null;
  for (let i = 0; i < T.length; i += 3) {
    const [a, b, c] = [T[i] * 3, T[i + 1] * 3, T[i + 2] * 3];
    const e1 = [0, 1, 2].map((k) => P[b + k] - P[a + k]), e2 = [0, 1, 2].map((k) => P[c + k] - P[a + k]);
    const h = [d[1] * e2[2] - d[2] * e2[1], d[2] * e2[0] - d[0] * e2[2], d[0] * e2[1] - d[1] * e2[0]];
    const det = e1[0] * h[0] + e1[1] * h[1] + e1[2] * h[2];
    if (det < 1e-12) continue;
    const s = [0, 1, 2].map((k) => o[k] - P[a + k]), u = (s[0] * h[0] + s[1] * h[1] + s[2] * h[2]) / det;
    if (u < -1e-4 || u > 1.0001) continue;
    const q = [s[1] * e1[2] - s[2] * e1[1], s[2] * e1[0] - s[0] * e1[2], s[0] * e1[1] - s[1] * e1[0]], v = (d[0] * q[0] + d[1] * q[1] + d[2] * q[2]) / det;
    if (v < -1e-4 || u + v > 1.0001) continue;
    const t = (e2[0] * q[0] + e2[1] * q[1] + e2[2] * q[2]) / det;
    if (t < 0 || (best && t >= best.t)) continue;
    const w = 1 - u - v;
    best = { t, n: [0, 1, 2].map((k) => m.nors[L][a + k] * w + m.nors[L][b + k] * u + m.nors[L][c + k] * v) };
  }
  return best;
}

const blobs: Uint8Array[] = [];
let at = 0;
const push = (a: ArrayLike<number>, Ctor: typeof Int16Array | typeof Int8Array | typeof Uint8Array | typeof Uint16Array) => {
  const t = new Ctor(a as number[]), n = Math.ceil(t.byteLength / 4) * 4, b = new Uint8Array(n);
  b.set(new Uint8Array(t.buffer));
  blobs.push(b);
  at += n;
};
const types: { name: string; shoulder: [number, number]; lods: { at: number; v: number; i: number }[] }[] = [];

/** One type, all levels (in a worker each: about 15 s in all). */
function bake(which: number) {
  const t0 = performance.now(), body = BODIES[which]();
  const solids = body.pieces.filter((p) => !p.thin);
  const made = [...body.pieces.map((p) => make(body, p, solids)), ...(body.held ?? HELD).map((p) => make(body, p, []))];
  const levels = [new Out(), new Out(), new Out()];
  const tally: string[] = [];
  for (const m of made) {
    const { piece } = m;
    tally.push(`${piece.name} ${m.lods.map((l) => l.length / 3).join('/')}`);
    m.lods.forEach((T, L) => {
      const o = levels[L], map = new Map<number, number>(), held = piece.rig === 'hand' || piece.rig === 'pole';
      const light = L && !held && T.length ? openAround(solids, m, L) : null;
      for (const v of T) {
        let k = map.get(v);
        if (k === undefined) {
          const i = v * 3, b = [m.bind[i], m.bind[i + 1], m.bind[i + 2]], n = [m.nors[L][i], m.nors[L][i + 1], m.nors[L][i + 2]];
          const c = piece.shade?.(b[0], b[1], b[2]) ?? [1, 1, 1];
          const g = held ? 1 : Math.sqrt(lerp(1, light?.get(v) ?? open(solids, b[0], b[1], b[2], n), piece.rig === 'head' ? 0.6 : 1));
          k = o.add([m.rest[i], m.rest[i + 1], m.rest[i + 2]], n, m.rig[v], c.map((q) => q * g), piece.slot, piece.rough, piece.part ?? 0);
          map.set(v, k);
        }
        o.idx.push(k);
      }
    });
  }
  // Flat details, laid on the near mesh (rings, and those that ask for it, on the others too).
  for (const d of body.decals) {
    const m = made.find((q) => q.piece.name === d.on)!;
    const lay = (L: number, from: number[], dir: number[]) => {
      const o = levels[L], h = hit(m, L, from, dir);
      if (!h) return -1;
      // (Further off the surface where the mesh is coarser, or its corners would poke through.)
      const lift = (d.lift ?? 0.002) * (1 + L) + 0.002 * L, b = [0, 1, 2].map((k) => from[k] + dir[k] * (h.t - lift));
      const r = rigOf(m.piece, body.sh, b[0], b[1], b[2]), [x, y] = lower(r, body.sh, b[0], b[1]);
      return o.add([x, y, b[2]], h.n, r, d.c, d.slot, d.rough ?? 0.6, 0);
    };
    if (d.view === 'ring') {
      d.seg.forEach((n, L) => {
        if (!n) return;
        const cA = Math.cos(ARM), sA = Math.sin(ARM), ring: number[][] = [];
        for (let i = 0; i < n; i++) {
          const a = (i / n) * Math.PI * 2, c = Math.cos(a), s = Math.sin(a);
          ring.push([d.y0, d.y1].map((y) => {
            if (!d.arm) return lay(L, [s * 0.6, y, c * 0.6], [-s, 0, -c]);
            const side = Math.sign(y), t = Math.abs(y), f = (lx: number) => [side * (body.sh[0] + lx * cA + t * sA), body.sh[1] + lx * sA - t * cA];
            const o = f(s * 0.1), e = f(0);
            return lay(L, [o[0], o[1], c * 0.1 + 0.005], [(e[0] - o[0]) / 0.1, (e[1] - o[1]) / 0.1, -c]);
          }));
        }
        for (let i = 0; i < n; i++) {
          const [a, b] = ring[i], [c, e] = ring[(i + 1) % n];
          if (a < 0 || b < 0 || c < 0 || e < 0) continue;
          face(levels[L], a, c, b);
          face(levels[L], c, e, b);
        }
      });
      continue;
    }
    const s = d.view === 'front' ? 1 : -1, tris = d.tris ?? Array.from({ length: d.pts.length - 2 }, (_, i) => [0, i + 1, i + 2]).flat();
    for (let L = 0; L < (d.lods ?? 1); L++) {
      const v = d.pts.map(([x, y]) => lay(L, [x, y, 0.6 * s], [0, 0, -s]));
      for (let i = 0; i < tris.length; i += 3) {
        const [a, b, c] = [v[tris[i]], v[tris[i + 1]], v[tris[i + 2]]];
        if (a >= 0 && b >= 0 && c >= 0) face(levels[L], a, b, c);
      }
    }
  }
  const log = `${body.name}: ${levels.map((o) => `${o.idx.length / 3} tris / ${o.pos.length / 4} verts`).join(', ')} (${Math.round(performance.now() - t0)} ms)\n   ${tally.join(', ')}`;
  return { name: body.name, sh: body.sh, levels, log };
}
if (!isMainThread) {
  parentPort!.postMessage(bake(workerData as number));
  process.exit(0);
}

const all = await Promise.all(BODIES.map((_, i) => new Promise<ReturnType<typeof bake>>((ok, no) => new Worker(new URL(import.meta.url), { workerData: i }).once('message', ok).once('error', no))));
for (const { name, sh, levels, log } of all) {
  types.push({
    name, shoulder: sh,
    lods: levels.map((o) => {
      const r = { at, v: o.pos.length / 4, i: o.idx.length };
      push(o.pos, Int16Array);
      push(o.nor, Int8Array);
      push(o.rig, Uint8Array);
      push(o.col, Uint8Array);
      push(o.ext, Uint8Array);
      push(o.idx, Uint16Array);
      return r;
    }),
  });
  console.log(log);
}

/** Adds a triangle facing the way its vertices' normals do. */
function face(o: Out, a: number, b: number, c: number) {
  const P = (i: number, k: number) => o.pos[i * 4 + k];
  const u = [0, 1, 2].map((k) => P(b, k) - P(a, k)), v = [0, 1, 2].map((k) => P(c, k) - P(a, k));
  const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
  const f = [0, 1, 2].reduce((s, k) => s + n[k] * (o.nor[a * 4 + k] + o.nor[b * 4 + k] + o.nor[c * 4 + k]), 0);
  if (f >= 0) o.idx.push(a, b, c);
  else o.idx.push(a, c, b);
}

const head = new TextEncoder().encode(JSON.stringify({ q: Q, types })), hn = Math.ceil(head.length / 4) * 4;
const file = new Uint8Array(4 + hn + at).fill(32, 4, 4 + hn);
new DataView(file.buffer).setUint32(0, hn, true);
file.set(head, 4);
let o = 4 + hn;
for (const b of blobs) {
  file.set(b, o);
  o += b.length;
}
writeFileSync(out, file);
console.log(`${out}: ${(file.length / 1024).toFixed(0)} KB`);
