/**
 * What scripts/traffic/build-traffic.ts makes the traffic from: a model is a list of parts (geometry
 * plus a finish), drawn at full detail; `level()` boils it down to a triangle budget, bakes the
 * light that corners and undersides miss into the colours, and packs it for the GPU.
 */
import * as THREE from 'three/webgpu';
import { MeshoptSimplifier } from 'three/examples/jsm/libs/meshopt_simplifier.module.js';
import { ANIM, LAMP, OPT, CLOTH } from '../../src/city/vehicles.ts';

await MeshoptSimplifier.ready;

/** How a surface looks. `tint`: multiplied by the vehicle's own colour. `cloth`: by a colour picked per vehicle. */
export interface Finish {
  c: number;
  r?: number;
  m?: number;
  tint?: boolean;
  cloth?: boolean;
  lamp?: number;
  /** Seen from both sides (canvas, sheet metal seen from inside). */
  double?: boolean;
}

export interface Part {
  f: Finish;
  /** Triangles: positions and normals, three vertices each. */
  p: number[];
  n: number[];
  /** Moves in the shader: which way, and the axle (y, z) it turns about. */
  mode: number;
  py: number;
  pz: number;
  /** Only on some of the vehicles of its kind (a pillion, passengers). */
  opt: boolean;
  /** Levels it appears in (0 near, 1 mid, 2 far, 3 shadow). */
  on: number[];
  /** Allowed error relative to the rest: < 1 keeps more. */
  k: number;
}

export interface PartOpts { mode?: number; py?: number; pz?: number; opt?: boolean; on?: number[]; k?: number }

const ALL = [0, 1, 2, 3];

export class Model {
  parts: Part[] = [];
  constructor(readonly name: string, readonly budget: [number, number, number, number]) {}

  add(f: Finish, o: PartOpts, ...geo: (THREE.BufferGeometry | THREE.BufferGeometry[])[]) {
    const p: number[] = [], n: number[] = [];
    for (const g of geo.flat()) {
      const P = g.attributes.position, N = g.attributes.normal, ix = g.index?.array ?? [...Array(P.count).keys()];
      for (const i of ix) {
        p.push(P.getX(i), P.getY(i), P.getZ(i));
        n.push(N.getX(i), N.getY(i), N.getZ(i));
      }
    }
    this.parts.push({ f, p, n, mode: o.mode ?? 0, py: o.py ?? 0, pz: o.pz ?? 0, opt: o.opt ?? false, on: o.on ?? ALL, k: o.k ?? 1 });
    return this;
  }

  /** Everything under an object (a figure, a player's vehicle), finished as its materials say. */
  addObject(root: THREE.Object3D, o: PartOpts | ((mesh: THREE.Mesh) => PartOpts) = {}, finish: (m: any, mesh: THREE.Mesh) => Finish | null = plainFinish, move?: THREE.Matrix4) {
    root.updateMatrixWorld(true);
    root.traverse((q) => {
      const mesh = q as THREE.Mesh;
      if (!mesh.isMesh) return;
      const f = finish(mesh.material, mesh), po = typeof o === 'function' ? o(mesh) : o;
      if (!f) return;
      const g = mesh.geometry.clone().applyMatrix4(move ? move.clone().multiply(mesh.matrixWorld) : mesh.matrixWorld);
      // A mirrored copy: turn its triangles back.
      if (mesh.matrixWorld.determinant() < 0) {
        const ix = g.index ? [...g.index.array] : [...Array(g.attributes.position.count).keys()];
        for (let i = 0; i < ix.length; i += 3) [ix[i + 1], ix[i + 2]] = [ix[i + 2], ix[i + 1]];
        g.setIndex(ix);
      }
      const col = g.attributes.color;
      if (!col) return void this.add(f, po, g);
      // Vertex colours (several plain materials drawn as one mesh): a part per colour.
      const by = new Map<number, number[]>(), ix = g.index!.array, c = new THREE.Color();
      for (let i = 0; i < ix.length; i += 3) {
        const h = c.fromBufferAttribute(col, ix[i]).getHex();
        by.set(h, [...(by.get(h) ?? []), ix[i], ix[i + 1], ix[i + 2]]);
      }
      for (const [h, l] of by) {
        const s = g.clone();
        s.setIndex(l);
        this.add({ ...f, c: h }, po, s);
      }
    });
    return this;
  }

  move(x: number, y: number, z: number) {
    for (const p of this.parts) {
      for (let i = 0; i < p.p.length; i += 3) {
        p.p[i] += x;
        p.p[i + 1] += y;
        p.p[i + 2] += z;
      }
      p.py += y;
      p.pz += z;
    }
    return this;
  }
}

export const plainFinish = (m: any): Finish | null => (m.transparent && m.opacity < 0.1 ? null : { c: m.color?.getHex() ?? 0xffffff, r: m.roughness ?? 0.8, m: m.metalness ?? 0, double: m.side === THREE.DoubleSide });

/** A finished mesh: packed exactly as src/city/vehicles.ts hands it to the GPU. */
export interface Packed { v: number; pos: Int16Array; nor: Int8Array; col: Uint8Array; surf: Uint8Array; piv: Int16Array; idx: Uint16Array }

interface Group { part: Part; P: Float32Array; N: Float32Array; idx: Uint32Array }

/** Parts that look and move alike become one welded mesh: a seam stays only where the normals really break. */
function weld(parts: Part[], fine: boolean): Group[] {
  const by = new Map<string, Part[]>();
  for (const p of parts) {
    const k = JSON.stringify([p.f, p.mode, p.py, p.pz, p.opt, p.k]);
    by.set(k, [...(by.get(k) ?? []), p]);
  }
  return [...by.values()].map((l) => {
    const at = new Map<string, number[]>(), P: number[] = [], N: number[] = [], idx: number[] = [];
    for (const q of l)
      for (let i = 0; i < q.p.length; i += 3) {
        // (Where a surface is singular its normal can come out empty, which would shade black: the triangle's own will do.)
        if (!(Math.hypot(q.n[i], q.n[i + 1], q.n[i + 2]) > 0.1)) {
          const t = i - (i % 9), [ax, ay, az, bx, by, bz, cx, cy, cz] = q.p.slice(t, t + 9), ux = bx - ax, uy = by - ay, uz = bz - az, vx = cx - ax, vy = cy - ay, vz = cz - az;
          [q.n[i], q.n[i + 1], q.n[i + 2]] = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
        }
        const x = q.p[i], y = q.p[i + 1], z = q.p[i + 2], k = `${Math.round(x * 5000)},${Math.round(y * 5000)},${Math.round(z * 5000)}`;
        const nl = Math.hypot(q.n[i], q.n[i + 1], q.n[i + 2]) || 1, nx = q.n[i] / nl, ny = q.n[i + 1] / nl, nz = q.n[i + 2] / nl;
        let s = at.get(k);
        if (!s) at.set(k, (s = []));
        let v = s.find((u) => N[u * 3] * nx + N[u * 3 + 1] * ny + N[u * 3 + 2] * nz > (fine ? 0.85 : 0.5));
        if (v === undefined) {
          s.push((v = P.length / 3));
          P.push(x, y, z);
          N.push(nx, ny, nz);
        }
        idx.push(v);
      }
    // Slivers that the weld closed up.
    const keep: number[] = [];
    for (let i = 0; i < idx.length; i += 3) if (idx[i] !== idx[i + 1] && idx[i + 1] !== idx[i + 2] && idx[i] !== idx[i + 2]) keep.push(idx[i], idx[i + 1], idx[i + 2]);
    return { part: l[0], P: new Float32Array(P), N: new Float32Array(N), idx: Uint32Array.from(keep) };
  });
}

/** Draws a surface in by 2.5 cm, so that a coarse shadow caster stays inside the vehicle it shades and doesn't blotch it. */
function sink(q: Part): Part {
  const at = new Map<string, number[]>(), key = (i: number) => `${Math.round(q.p[i] * 1000)},${Math.round(q.p[i + 1] * 1000)},${Math.round(q.p[i + 2] * 1000)}`;
  for (let i = 0; i < q.p.length; i += 3) {
    const k = key(i), s = at.get(k) ?? [0, 0, 0];
    for (let c = 0; c < 3; c++) s[c] += q.n[i + c];
    at.set(k, s);
  }
  return { ...q, p: q.p.map((v, j) => { const i = j - (j % 3), s = at.get(key(i))!; return v - (s[j % 3] / Math.max(1, Math.hypot(...s))) * (q.k < 1 ? 0.05 : 0.025); }) };
}

function reduce(g: Group, error: number): Uint32Array {
  if (!g.idx.length) return g.idx;
  const A = g.N.map((v) => v * 0.012);
  return MeshoptSimplifier.simplifyWithAttributes(g.idx, g.P, 3, A, 3, [1, 1, 1], null, 0, error * g.part.k, ['ErrorAbsolute', 'Prune', 'Permissive'])[0];
}

/** One level of a model, within its triangle budget. `blocks` = the triangles that keep light out (the near mesh). */
export function level(m: Model, lv: number, ao = 0.8): { mesh: Packed; tris: number; error: number } {
  const parts = m.parts.filter((p) => p.on.includes(lv)), budget = m.budget[lv];
  const solid = (double: boolean): Part => {
    const l = parts.filter((p) => !p.opt && p.mode <= ANIM.crank && !!p.f.double === double);
    // (Canopies are kept truer: a coarse one would poke out of the real one and shade it.)
    return { f: { c: 0 }, mode: 0, py: 0, pz: 0, opt: false, on: [3], k: double ? 0.3 : 1, p: l.flatMap((p) => p.p), n: l.flatMap((p) => p.n) };
  };
  const src = lv === 3 ? [solid(false), solid(true)] : parts;
  const groups = weld(lv === 3 ? src.map(sink) : src, lv === 0), count = (l: Uint32Array[]) => l.reduce((a, q, i) => a + (q.length / 3) * (groups[i].part.f.double ? 2 : 1), 0);
  // The least error that fits the budget.
  let lo = 0.0004, hi = 0.8, best = groups.map((g) => reduce(g, lo)), err = lo;
  if (count(best) > budget) {
    best = groups.map((g) => reduce(g, hi));
    err = hi;
    for (let k = 0; k < 14; k++) {
      const mid = Math.sqrt(lo * hi), l = groups.map((g) => reduce(g, mid));
      if (count(l) > budget) lo = mid;
      else (hi = mid), (best = l), (err = mid);
    }
  }
  const idx: number[] = [];
  let v = 0;
  const pos: number[] = [], nor: number[] = [], own: Part[] = [];
  groups.forEach((g, gi) => {
    for (const back of g.part.f.double ? [false, true] : [false]) {
      const map = new Map<number, number>(), l = best[gi];
      for (let i = 0; i < l.length; i += 3)
        for (const j of back ? [0, 2, 1] : [0, 1, 2]) {
          const s = l[i + j];
          let t = map.get(s);
          if (t === undefined) {
            map.set(s, (t = v++));
            pos.push(g.P[s * 3], g.P[s * 3 + 1], g.P[s * 3 + 2]);
            const k = back ? -1 : 1;
            nor.push(g.N[s * 3] * k, g.N[s * 3 + 1] * k, g.N[s * 3 + 2] * k);
            own.push(g.part);
          }
          idx.push(t);
        }
    }
  });
  if (v > 65535) throw new Error(`${m.name}: too many vertices`);
  return { mesh: pack(m, pos, nor, own, idx, lv === 3 ? 0 : ao), tris: idx.length / 3, error: err };
}

/** Triangles of a model that block light: coarse, legs in the shader's frame left out. */
const blockers = new WeakMap<Model, Float32Array>();
function occluders(m: Model) {
  let t = blockers.get(m);
  if (!t) {
    const groups = weld(m.parts.filter((p) => p.on.includes(1) && !p.opt && p.mode <= ANIM.crank), false), l: number[] = [];
    for (const g of groups) for (const i of reduce({ ...g, part: { ...g.part, k: 1 } }, 0.012)) l.push(g.P[i * 3], g.P[i * 3 + 1], g.P[i * 3 + 2]);
    blockers.set(m, (t = Float32Array.from(l)));
  }
  return t;
}

const RAYS = 40, REACH = 1.1;
/** Share of the sky a point sees (0..1), the road below included. */
function openness(T: Float32Array, px: number, py: number, pz: number, nx: number, ny: number, nz: number) {
  // Triangles near enough to matter.
  const near: number[] = [];
  for (let i = 0; i < T.length; i += 9) {
    if (Math.min(T[i], T[i + 3], T[i + 6]) > px + REACH || Math.max(T[i], T[i + 3], T[i + 6]) < px - REACH || Math.min(T[i + 1], T[i + 4], T[i + 7]) > py + REACH || Math.max(T[i + 1], T[i + 4], T[i + 7]) < py - REACH || Math.min(T[i + 2], T[i + 5], T[i + 8]) > pz + REACH || Math.max(T[i + 2], T[i + 5], T[i + 8]) < pz - REACH) continue;
    near.push(i);
  }
  const ax = Math.abs(nx) < 0.8 ? 1 : 0, ay = ax ? 0 : 1, ux0 = ay * nz, uy0 = -ax * nz, uz0 = ax * ny - ay * nx, ul = Math.hypot(ux0, uy0, uz0), ux = ux0 / ul, uy = uy0 / ul, uz = uz0 / ul;
  const wx = ny * uz - nz * uy, wy = nz * ux - nx * uz, wz = nx * uy - ny * ux, ox = px + nx * 0.012, oy = py + ny * 0.012, oz = pz + nz * 0.012;
  let open = 0;
  for (let k = 0; k < RAYS; k++) {
    const a = k * 2.399963, r = Math.sqrt((k + 0.5) / RAYS), h = Math.sqrt(1 - r * r), c = Math.cos(a) * r, s = Math.sin(a) * r;
    const dx = ux * c + wx * s + nx * h, dy = uy * c + wy * s + ny * h, dz = uz * c + wz * s + nz * h;
    let t = dy < -0.02 ? -oy / dy : 9;
    // The road is lit too: it only darkens what is close to it.
    let see = t < REACH ? 0.35 + 0.65 * (t / REACH) : 1;
    for (const i of near) {
      const ex = T[i + 3] - T[i], ey = T[i + 4] - T[i + 1], ez = T[i + 5] - T[i + 2], fx = T[i + 6] - T[i], fy = T[i + 7] - T[i + 1], fz = T[i + 8] - T[i + 2];
      const qx = dy * fz - dz * fy, qy = dz * fx - dx * fz, qz = dx * fy - dy * fx, det = ex * qx + ey * qy + ez * qz;
      if (Math.abs(det) < 1e-9) continue;
      const sx = ox - T[i], sy = oy - T[i + 1], sz = oz - T[i + 2], u = (sx * qx + sy * qy + sz * qz) / det;
      if (u < 0 || u > 1) continue;
      const rx = sy * ez - sz * ey, ry = sz * ex - sx * ez, rz = sx * ey - sy * ex, w = (dx * rx + dy * ry + dz * rz) / det;
      if (w < 0 || u + w > 1) continue;
      const d = (fx * rx + fy * ry + fz * rz) / det;
      // The blockers are coarser than the skin: just under one of them, its back is not in the way.
      if (d > (det < 0 ? 0.15 : 0.002) && d < Math.min(t, REACH)) {
        t = d;
        see = 0.6 * (d / REACH) ** 1.2;
      }
    }
    open += see;
  }
  return open / RAYS;
}

function pack(m: Model, pos: number[], nor: number[], own: Part[], idx: number[], ao: number): Packed {
  const v = own.length, o: Packed = { v, pos: new Int16Array(v * 4), nor: new Int8Array(v * 4), col: new Uint8Array(v * 4), surf: new Uint8Array(v * 4), piv: new Int16Array(v * 2), idx: Uint16Array.from(idx) };
  const T = ao ? occluders(m) : null, c = new THREE.Color(), q16 = (x: number) => Math.max(-32767, Math.min(32767, Math.round((x / 8) * 32767)));
  for (let i = 0; i < v; i++) {
    const p = own[i], f = p.f, [x, y, z] = [pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]], nl = Math.hypot(nor[i * 3], nor[i * 3 + 1], nor[i * 3 + 2]) || 1;
    const [nx, ny, nz] = [nor[i * 3] / nl, nor[i * 3 + 1] / nl, nor[i * 3 + 2] / nl];
    o.pos.set([q16(x), q16(y), q16(z), 0], i * 4);
    o.nor.set([Math.round(nx * 127), Math.round(ny * 127), Math.round(nz * 127), 0], i * 4);
    c.setHex(f.c);
    // Lamps glow; turning wheels are shaded alike all round.
    let k = 1;
    if (T && !f.lamp && p.mode <= ANIM.crank) k = 1 - ao * (1 - Math.min(1, openness(T, x, p.mode ? Math.max(y, p.py) : y, z, nx, ny, nz) * 1.12));
    if (p.mode === ANIM.wheel) k = Math.max(k, 0.7);
    // Square roots: eight bits then hold the darks as well as they do in sRGB, for one multiply in the shader.
    o.col.set([c.r, c.g, c.b].map((q) => Math.round(Math.sqrt(q * k) * 255)).concat(f.tint ? 255 : 0), i * 4);
    o.surf.set([Math.round((f.r ?? 0.7) * 255), Math.round((f.m ?? 0) * 255), Math.round(((f.lamp ?? LAMP.none) / 4) * 255), p.mode + (p.opt ? OPT : 0) + (f.cloth ? CLOTH : 0)], i * 4);
    o.piv.set([q16(p.py), q16(p.pz)], i * 2);
  }
  return o;
}
