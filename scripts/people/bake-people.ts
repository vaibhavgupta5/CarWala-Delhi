/**
 * Builds the people of the city: node scripts/people/bake-people.ts [--out FILE]
 * Who they are and what they wear is in bodies.ts, their faces in faces.ts; needs MakeHuman's CC0 files
 * (fetch-people.ts gets them). Writes public/people.bin (read by src/city/people.ts): every type at three levels of
 * detail, and one picture for all of them in two layers.
 *
 * File: u32 header length, JSON header (padded to 4 bytes), then for each level: int16 x, y, z, 0 (steps
 * of 1/Q m) · int8 normal x, y, z, 0 · u8 rig (limb, side, joint 1, joint 2) · u8 colour (r, g, b as square roots,
 * slot + 8 × how much of a paunch reaches it, 0..31) · u8 (spine, foot, roughness, part) · u16 place in the picture
 * per vertex, then uint16 indices (padded to 4); then the two layers as WebP: colour (share of the tint, 200 = as it
 * is), and direction x, y with the share of hair.
 */
import { writeFileSync } from 'node:fs';
import { isMainThread, parentPort, Worker, workerData } from 'node:worker_threads';
import { MeshoptSimplifier } from 'three/examples/jsm/libs/meshopt_simplifier.module.js';
import { HIGH, layout, paste, Patch, sheets, WIDE } from './atlas.ts';
import { BODIES, marks, MIX, SLOT, which, type Chart, type Piece } from './bodies.ts';
import { compact, like, slice } from './cloth.ts';
import { FACE_H, FACE_W, FACES, faceUv, fan, open, paintFace } from './faces.ts';
import { lie, rings } from './low.ts';
import { clamp, lerp, normals, ramp, ring, sample, Tree, webp, type V3 } from './geom.ts';
import { ARM, HEAD, Human, LEG, POLE, SKIRT, type Mesh, type Rigged } from './human.ts';

const Q = 15000;
const args = process.argv.slice(2), oi = args.indexOf('--out');
const out = oi >= 0 ? args[oi + 1] : new URL('../../public/people.bin', import.meta.url).pathname;
await MeshoptSimplifier.ready;

/** Cells of the picture, and the type each is painted from (others that use it have the same garment). */
const CELLS: [string, number, number, number][] = [
  ['man-top', 288, 224, 0], ['man-sleeve', 96, 96, 0], ['man-legs', 144, 256, 0], ['parted', 128, 128, 0], ['mop', 128, 128, 0], ['eyes', 64, 64, 0],
  ['kurta-top', 320, 320, 1], ['kurta-sleeve', 96, 176, 1], ['kurta-legs', 128, 224, 1],
  ['salwar-top', 320, 320, 2], ['salwar-sleeve', 96, 96, 2], ['dupatta', 64, 256, 2], ['drawn', 128, 128, 2],
  ['saree-top', 256, 112, 3], ['saree-sleeve', 96, 64, 3], ['saree-wrap', 320, 256, 3], ['pallu', 96, 320, 3],
  ['sikh-top', 288, 192, 4], ['sikh-sleeve', 96, 160, 4], ['sikh-legs', 128, 256, 4], ['turban', 128, 96, 4],
  ['suit-top', 320, 256, 5], ['suit-sleeve', 96, 176, 5], ['vest-top', 256, 160, 6], ['vest-legs', 144, 208, 6], ['gamcha', 64, 256, 6],
  ['faces', FACE_W * FACES.length, FACE_H, -1], ['plain', 16, 16, -1],
];
const { cells, high } = layout(CELLS.map(([id, w, h]) => ({ id, w, h })));
if (high > HIGH) throw new Error(`the picture needs ${high} rows`);
const PLAIN: [number, number] = [(cells.plain.x + 8) / WIDE, (cells.plain.y + 8) / HIGH];
/** From a place in a cell to the whole picture, half a texel in from its edge. */
const inPicture = (id: string, u: number, v: number): [number, number] => { const c = cells[id]; return [(c.x + clamp(u * c.w, 0.75, c.w - 0.75)) / WIDE, (c.y + clamp(v * c.h, 0.75, c.h - 0.75)) / HIGH]; };

/** Lays a garment into its cells: a vertex for every place a corner has there. */
function unwrap(m: Mesh, charts: Chart[]) {
  // Cut along the lines where one part ends or a tube closes, so that both sides of each are straight.
  for (const c of charts) {
    if (c.pick) m = slice(m, (_x, _y, _z, i) => (m.rig[i].g === ARM ? m.rig[i].w1 : 0) - 0.5, true);
    if (c.mirror) m = slice(m, (_x, _y, z) => z - c.z, true);
    if (!c.mirror || !c.pick) m = slice(m, (x) => x, true);
  }
  const id = new Map<string, number>(), from: number[] = [], uv: number[] = [], chart: number[] = [], t: number[] = [];
  for (let i = 0; i < m.t.length; i += 3) {
    const v = [m.t[i], m.t[i + 1], m.t[i + 2]], P = (k: number, c: number) => m.p[v[k] * 3 + c], mid = [0, 1].map((c) => (P(0, c) + P(1, c) + P(2, c)) / 3);
    const c = charts.findIndex((q) => !q.pick || v.reduce((s, k) => s + (m.rig[k].g === ARM ? m.rig[k].w1 : 0), 0) > 1.5), C = charts[c], s = C.mirror && mid[0] < 0 ? -1 : 1;
    // (On the line itself, whichever end the triangle is at.)
    const side = Math.sign(C.mirror ? P(0, 2) + P(1, 2) + P(2, 2) - 3 * C.z : (P(0, 0) + P(1, 0) + P(2, 0)) * s) || 1;
    const u = v.map((_, k) => { const a = C.mirror ? P(k, 2) - C.z : P(k, 0) * s - C.x, b = C.mirror ? P(k, 0) * s - C.x : P(k, 2) - C.z; return Math.atan2(Math.abs(a) < 2e-5 ? side * 1e-7 : a, b) / (Math.PI * 2) + 0.5; });
    if (Math.max(...u) - Math.min(...u) > 0.5) u.forEach((q, k) => q < 0.5 && (u[k] += 1));
    v.forEach((k, j) => {
      const d = lie(C, m.p[k * 3] * s, m.p[k * 3 + 1], m.p[k * 3 + 2]), key = `${k}/${c}/${s}/${u[j] > 0.75 ? 2 : u[j] < 0.25 ? 0 : 1}`;
      let n = id.get(key);
      if (n === undefined) (n = from.length), id.set(key, n), from.push(k), chart.push(c), uv.push((u[j] + 0.06) / 1.12, d);
      t.push(n);
    });
  }
  const first = new Map<number, number>(), same = Uint32Array.from(from, (v, i) => { const s = m.same[v]; if (!first.has(s)) first.set(s, i); return first.get(s)!; });
  const pick = (a: Float32Array, k: number) => Float32Array.from({ length: from.length * k }, (_, i) => a[from[Math.floor(i / k)] * k + (i % k)]);
  return { m: { p: pick(m.p, 3), n: pick(m.n, 3), uv: pick(m.uv, 2), t: Uint32Array.from(t), rig: from.map((v) => m.rig[v]), same }, uv: Float32Array.from(uv), chart };
}

/** Fewer triangles, keeping the shape, the way it bends and the seams of the picture. */
function simplify(t: Uint32Array, p: Float32Array, n: Float32Array, rig: Rigged[], want: number, nw: number, same?: Uint32Array, edge = 0) {
  if (!want || !t.length) return new Uint32Array(0);
  if (t.length <= want * 3) return t;
  const attr = new Float32Array(rig.length * 5), k = MeshoptSimplifier.getScale(p, 3);
  rig.forEach((r, i) => attr.set([n[i * 3], n[i * 3 + 1], n[i * 3 + 2], r.w1, r.w2], i * 5));
  // Open edges (waists, collars, hems) would shrink away: a corner is kept every `edge` metres.
  let lock: Uint8Array | null = null;
  if (edge && same) {
    const seen = new Map<string, number[]>(), ends = new Set<number>(), kept: number[] = [];
    for (let i = 0; i < t.length; i += 3) for (let k = 0; k < 3; k++) { const a = same[t[i + k]], b = same[t[i + ((k + 1) % 3)]], key = a < b ? `${a}/${b}` : `${b}/${a}`; seen.set(key, seen.has(key) ? [] : [a, b]); }
    for (const e of seen.values()) for (const v of e) ends.add(v);
    lock = new Uint8Array(rig.length);
    for (const v of ends) if (kept.every((q) => Math.hypot(p[q * 3] - p[v * 3], p[q * 3 + 1] - p[v * 3 + 1], p[q * 3 + 2] - p[v * 3 + 2]) > edge)) kept.push(v);
    const on = new Set(kept);
    for (let i = 0; i < rig.length; i++) if (on.has(same[i])) lock[i] = 1;
  }
  const go = (flags: ('Prune' | 'Permissive')[], lock: Uint8Array | null) => MeshoptSimplifier.simplifyWithAttributes(t, p, 3, attr, 5, [nw / k, nw / k, nw / k, 0.02 / k, 0.02 / k], lock, want * 3, 1, flags)[0];
  // (Left with nothing, or far too much: other ways.)
  let best = go(['Prune'], lock);
  for (const [f, l] of [[[], lock], [['Permissive'], lock], [['Permissive', 'Prune'], lock], [['Prune'], null], [[], null], [['Permissive'], null], [['Permissive', 'Prune'], null]] as [('Prune' | 'Permissive')[], Uint8Array | null][]) {
    if (best.length > want * 2.1 && best.length < want * 3.9) break;
    const q = go(f, l), off = (l: number) => Math.abs(Math.log(Math.max(1, l) / (want * 3)));
    if (off(q.length) < off(best.length)) best = q;
  }
  return best;
}
/** Heads, hands and feet: the same triangles in all men and in all women (MakeHuman's bodies share one mesh), so that faces fit them all. */
const LOOK: Record<string, [number, number, number]> = { head: [600, 116, 30], hands: [130, 40, 10], chest: [60, 20, 8], feet: [170, 34, 10] };
function shared(sex: 'male' | 'female') {
  const h = new Human({ sex, age: 1.15, sh: sex === 'male' ? MIX.man.sh : MIX.salwar.sh }), { body } = h, o: Record<string, { all: Uint32Array; lods: Uint32Array[] }> = {};
  const e: V3 = [0, h.top - 0.115, 0];
  for (const w of ['head', 'chest', 'hands', 'feet'] as const) {
    const all = which(h, w), p = body.p.slice();
    // Eyes, nose and mouth count for more than the back of the head.
    if (w === 'head') for (let i = 0; i < p.length; i += 3) { const k = 1 + 1.3 * ramp(p[i + 2], 0.03, 0.1) * ramp(Math.abs(p[i + 1] - e[1] + 0.03), 0.09, 0.05) + 0.9 * ramp(p[i + 2], 0.06, 0.11) * ramp(Math.abs(p[i]), 0.05, 0.03); for (let c = 0; c < 3; c++) p[i + c] = e[c] + (p[i + c] - e[c]) * k; }
    o[w] = { all, lods: LOOK[w].map((n, l) => simplify(all, p, body.n, body.rig, n, w === 'head' ? 0.018 : 0.01, body.same, [0.04, 0.07, 0.12][l])) };
  }
  return o;
}

/** Vertices of one level of detail. */
class Out {
  pos: number[] = [];
  nor: number[] = [];
  rig: number[] = [];
  col: number[] = [];
  ext: number[] = [];
  uv: number[] = [];
  idx: number[] = [];
  add(p: number[], n: number[], r: Rigged, c: ArrayLike<number>, slot: number, rough: number, part: number, uv: [number, number]) {
    const b = (v: number) => Math.round(clamp(v) * 255);
    this.pos.push(...p.map((v) => Math.round(v * Q)), 0);
    this.nor.push(...n.map((v) => Math.round(clamp(v, -1, 1) * 127)), 0);
    this.rig.push(r.g, b(r.s), b(r.w1), b(r.w2));
    this.col.push(b(c[0]), b(c[1]), b(c[2]), slot + 8 * Math.round(31 * belly(p, r)));
    this.ext.push(b(r.spine), b(r.foot), b(rough), part);
    this.uv.push(Math.round(clamp(uv[0]) * 65535), Math.round(clamp(uv[1]) * 65535));
    return this.pos.length / 4 - 1;
  }
}
/** How far a paunch pushes this point out (1 at the navel). */
function belly([x, y, z]: number[], r: Rigged) {
  if (r.g === POLE || r.g === HEAD) return 0;
  const a = Math.atan2(Math.abs(x), z), round = lerp(1, 0.22, ramp(a, 0.5, 2.4));
  return (r.g === ARM ? 1 - ramp(r.w1, 0.05, 0.3) : 1) * round * Math.exp(-(((y - 1.02) / (y > 1.02 ? 0.15 : 0.13)) ** 2)) * ramp(y, 0.62, 0.8);
}

/** Moved away from the middle of the body. */
const off = ([x, y, z]: V3, d: number): V3 => { const l = Math.hypot(x * 0.4, z) || 1; return [x + (d * x * 0.4) / l, y, z + (d * z) / l]; };
type Painted = { id: string; w: number; h: number; c: Float32Array; hair: Float32Array; map: Float32Array };
/** One type, all levels, and the cells painted from it. */
function bake(index: number) {
  const t0 = performance.now(), body = BODIES[index](), sex = body.h.mix.sex, common = shared(sex), levels = [new Out(), new Out(), new Out()], tally: string[] = [], painted: Painted[] = [];
  // Everything solid, for shade and for what is hidden; the arms apart, for they move.
  const solid = body.pieces.filter((p) => !p.thin && p.rough >= 0 && (!p.part || p.name === 'trousers' || p.name === 'shoes'));
  const heap = (list: Piece[], arms: boolean) => { const p: number[] = [], t: number[] = []; for (const q of list) { const b = p.length / 3; for (const v of q.m.p) p.push(v); for (let i = 0; i < q.m.t.length; i += 3) if (arms || ![0, 1, 2].every((k) => { const r = q.m.rig[q.m.t[i + k]]; return r.g === ARM && r.w1 > 0.5; })) t.push(q.m.t[i] + b, q.m.t[i + 1] + b, q.m.t[i + 2] + b); } return new Tree(Float32Array.from(p), Uint32Array.from(t)); };
  const eyes = body.pieces.find((p) => p.name === 'eyes')?.m, all = heap(solid, true), still = heap(solid, false), limbless = heap(solid.filter((p) => p.name !== 'arms' && p.name !== 'hands'), false), neck = marks(body.h).chin.y - 0.035, dirs = fan(20), wide = fan(26);
  const P = (m: Mesh, i: number): V3 => [m.p[i * 3], m.p[i * 3 + 1], m.p[i * 3 + 2]], N = (m: Mesh, i: number): V3 => [m.n[i * 3], m.n[i * 3 + 1], m.n[i * 3 + 2]];
  const light = (m: Mesh, i: number, thin: boolean, bare = false) => { const r = m.rig[i]; return r.g === POLE || m === eyes ? 1 : lerp(0.25, 1, open(bare ? limbless : r.g === ARM && r.w1 > 0.5 ? all : still, P(m, i), N(m, i), dirs, thin ? 0.05 : 0.13)) ** 0.8; };
  for (const q of body.pieces) {
    const part = q.part ?? 0, ref = q.body ? common[q.body] : null, src = q.body ? body.h.body : q.m;
    const lay = q.charts ? unwrap(src, q.charts) : null, m = lay?.m ?? src, T = ref?.all ?? m.t;
    // What other clothes cover for good is left out.
    let hidden: Uint8Array | null = null, cover: Tree | null = null;
    if (!q.whole) {
      const over = heap(solid.filter((s) => s !== q && !s.body && s.name !== 'waist' && s.name !== 'chest'), true), near = ring(m.p.length / 3, Uint32Array.from(T, (v) => m.same[v])), deep = new Uint8Array(near.length);
      cover = over;
      for (const v of new Set(Array.from(T, (k) => m.same[k]))) {
        const n = N(m, v), p = P(m, v), a: V3 = Math.abs(n[0]) < 0.8 ? [1, 0, 0] : [0, 1, 0], u: V3 = [n[1] * a[2] - n[2] * a[1], n[2] * a[0] - n[0] * a[2], n[0] * a[1] - n[1] * a[0]], l = Math.hypot(...u) || 1, U = u.map((k) => k / l), V = [n[1] * U[2] - n[2] * U[1], n[2] * U[0] - n[0] * U[2], n[0] * U[1] - n[1] * U[0]];
        let out = 0;
        const most = q.body ? 3 : 0;
        for (const d of wide) if (out <= most && !over.ray([p[0] + n[0] * 0.001, p[1] + n[1] * 0.001, p[2] + n[2] * 0.001], [0, 1, 2].map((k) => U[k] * d[0] + V[k] * d[1] + n[k] * d[2]), 0.3, true)) out++;
        deep[v] = out <= most ? 1 : 0;
      }
      const once = deep.map((d, v) => (d && near[v].every((k) => deep[k]) ? 1 : 0));
      hidden = Uint8Array.from(m.same, (s) => (once[s] && near[s].every((k) => once[k]) ? 1 : 0));
    }
    const seen = (t: Uint32Array) => (hidden ? t.filter((_, k) => { const a = k - (k % 3); return !(hidden![t[a]] && hidden![t[a + 1]] && hidden![t[a + 2]]); }) : t);
    const shown = seen(T), lods = ref ? ref.lods.map(seen) : (() => { const p = m.p; return q.tris.map((n, l) => simplify(shown, p, m.n, m.rig, n, q.charts ? 0.006 : 0.012, m.same, q.charts || q.name === 'waist' || q.name === 'chest' || q.name === 'cap' || q.name === 'capband' ? [0.055, 0.1, 0.18][l] : 0)); })();
    const low = [0, 1, 2].map((l) => { const s = l ? q.low?.[l - 1] : q.near; return s ? (s.length ? rings(q.m, q.charts ?? q.axis!, s, like(q.m)) : { m: { ...src, p: new Float32Array(0), t: new Uint32Array(0) }, uv: [], chart: [], from: [] }) : null; });
    tally.push(`${q.name} ${lods.map((l, i) => (low[i]?.m.t ?? l).length / 3).join('/')}`);
    const flat = q.flat ? Float32Array.from(m.uv) : null, uvOf = (i: number): [number, number] => {
      if (q.body === 'head') { const [u, v] = faceUv(m.uv[i * 2], m.uv[i * 2 + 1]); return [(cells.faces.x + u * FACE_W) / WIDE, (cells.faces.y + v * FACE_H) / HIGH]; }
      return lay ? inPicture(q.charts![lay.chart[i]].cell, lay.uv[i * 2], lay.uv[i * 2 + 1]) : flat ? inPicture(q.flat!, flat[i * 2], flat[i * 2 + 1]) : PLAIN;
    };
    // Skin is drawn in a little under cloth, or the coarser cloth would let it through where it cuts corners.
    const at0 = !q.whole && cover && (q.slot === SLOT.skin || q.slot === SLOT.face) ? (i: number): V3 => {
      const p = P(m, i), n = N(m, i);
      if (q.body === 'head' && p[1] > neck) return p;
      const s = hidden?.[i] ? 0.026 : cover!.ray([p[0] - n[0] * 0.004, p[1] - n[1] * 0.004, p[2] - n[2] * 0.004], n, 0.06) ? 0.014 : 0;
      return s ? [p[0] - n[0] * s, p[1] - n[1] * s, p[2] - n[2] * s] : p;
    } : (i: number) => P(m, i);
    const mapped = !!(q.charts || q.flat || q.body === 'head'), ao = new Map<number, number>(), lit = (i: number) => { const s = m.same[i]; if (!ao.has(s)) ao.set(s, light(m, s, !!q.thin, q.name === 'arms' || q.name === 'hands')); return ao.get(s)!; };
    lods.forEach((L, level) => {
      const R = low[level], out = level ? (q.out?.[level - 1] ?? 0) : 0;
      if (R) {
        const o = levels[level], base = o.pos.length / 4, { p, n } = R.m, srcUv = (i: number) => [0, 1].map((c) => R.from[i].t.reduce((s, v, k) => s + q.m.uv[v * 2 + c] * R.from[i].w[k], 0));
        const bright = (i: number) => R.from[i].t.reduce((s, v, k) => s + light(q.m, q.m.same[v], !!q.thin, q.name === 'arms') * R.from[i].w[k], 0);
        for (let i = 0; i < p.length / 3; i++) {
          const f = q.body === 'head' ? faceUv(...(srcUv(i) as [number, number])) : null, uv: [number, number] = f ? [(cells.faces.x + f[0] * FACE_W) / WIDE, (cells.faces.y + f[1] * FACE_H) / HIGH] : q.charts ? inPicture(q.charts[R.chart[i]].cell, ...R.uv[i]) : PLAIN, g = mapped ? 1 : bright(i);
          o.add(out ? off(P(R.m, i), out) : P(R.m, i), N(R.m, i), R.m.rig[i], (mapped ? [1, 1, 1] : (q.paint?.(...P(R.m, i), [0, 0], N(R.m, i)) ?? [1, 1, 1])).map((s) => s * g), q.slot, q.rough, part, uv);
        }
        void n;
        for (const v of R.m.t) o.idx.push(base + v);
        return;
      }
      if (!L.length) return;
      const o = levels[level], map = new Map<number, number>(), own = q.charts || q.name === 'shoes' || q.body === 'head' ? normals(m.p, L, m.same) : m.n;
      for (const v of L) {
        let k = map.get(v);
        if (k === undefined) {
          const bare = q.body === 'head' && m.uv[v * 2] < 0.62, c = mapped ? [1, 1, 1] : Array.from(q.paint?.(...P(m, v), [m.uv[v * 2], m.uv[v * 2 + 1]], N(m, v)) ?? [1, 1, 1], (s) => s * lit(v));
          k = o.add(out ? off(at0(v), out) : at0(v), [own[v * 3], own[v * 3 + 1], own[v * 3 + 2]], m.rig[v], bare ? [1, 1, 1].map((s) => s * lit(v)) : c, bare ? SLOT.skin : q.slot, q.rough, part, bare ? PLAIN : uvOf(v));
          map.set(v, k);
        }
        o.idx.push(k);
      }
    });
    if (!mapped || q.body) continue;
    const paintCell = (id: string, mine: (tri: number) => boolean, uv: Float32Array, wrap: boolean) => {
      const c = CELLS.find((s) => s[0] === id);
      if (!c) throw new Error(`no cell ${id}`);
      if (c[3] !== index || painted.some((s) => s.id === id)) return;
      const pt = new Patch(c[1], c[2]), smooth = () => {
        // Trousers between the legs: cloth on cloth, where the rays that measure the light find nothing but dark.
        const L = lay && q.charts!.find((k) => k.cell === id);
        if (!L || !id.endsWith('-legs')) return;
        for (let y = 0; y < c[2]; y++) for (let x = 0; x < c[1]; x++) {
          const Y = L.y1 - (y / c[2]) * (L.y1 - L.y0 + 0.13), i = y * c[1] + x, k = Math.max(0, Math.min(1, (Math.abs(x / c[1] - 0.5) - 0.3) / 0.08)) * Math.max(0, Math.min(1, (Y - 0.72) / 0.05));
          for (let j = 0; j < 3; j++) pt.c[i * 3 + j] = lerp(pt.c[i * 3 + j], 0.97, k);
          for (let j = 0; j < 2; j++) pt.map[i * 2 + j] *= 1 - 0.85 * k;
        }
      }, bump = q.bump, bb: number[] = [];
      for (let t = 0; t < shown.length; t += 3) {
        if (!mine(t)) continue;
        const v = [shown[t], shown[t + 1], shown[t + 2]], s = v.map(lit), at = (a: Float32Array, n: number, w: V3) => Array.from({ length: n }, (_, k) => a[v[0] * n + k] * w[0] + a[v[1] * n + k] * w[1] + a[v[2] * n + k] * w[2]);
        // Which way the garment's own picture runs, for its folds.
        const e1 = [0, 1, 2].map((k) => m.p[v[1] * 3 + k] - m.p[v[0] * 3 + k]), e2 = [0, 1, 2].map((k) => m.p[v[2] * 3 + k] - m.p[v[0] * 3 + k]), d1 = [m.uv[v[1] * 2] - m.uv[v[0] * 2], m.uv[v[1] * 2 + 1] - m.uv[v[0] * 2 + 1]], d2 = [m.uv[v[2] * 2] - m.uv[v[0] * 2], m.uv[v[2] * 2 + 1] - m.uv[v[0] * 2 + 1]], det = d1[0] * d2[1] - d2[0] * d1[1];
        const tu = unit([0, 1, 2].map((k) => (e1[k] * d2[1] - e2[k] * d1[1]) * Math.sign(det))), tv = unit([0, 1, 2].map((k) => (e2[k] * d1[0] - e1[k] * d2[0]) * Math.sign(det)));
        const C = lay ? q.charts![lay.chart[v[0]]] : null;
        for (const off of wrap ? [0, 1 / 1.12, -1 / 1.12] : [0])
          pt.fill([uv[v[0] * 2] + off, uv[v[0] * 2 + 1]], [uv[v[1] * 2] + off, uv[v[1] * 2 + 1]], [uv[v[2] * 2] + off, uv[v[2] * 2 + 1]], (i, w) => {
            const [x, y, z] = at(m.p, 3, w), src2 = at(m.uv, 2, w) as [number, number];
            let n = unit(at(m.n, 3, w));
            if (bump && det) {
              sample(bump, src2[0], src2[1], bb);
              const a = (bb[0] * 2 - 1) * (q.deep ?? 1), b = -(bb[1] * 2 - 1) * (q.deep ?? 1);
              n = unit([0, 1, 2].map((k) => n[k] + tu[k] * a + tv[k] * b));
            }
            const c3 = q.paint?.(x, y, z, src2, n as V3) ?? [1, 1, 1], g0 = s[0] * w[0] + s[1] * w[1] + s[2] * w[2], g = C?.mirror ? lerp(C.pick ? 0.86 : 0.84, 1, clamp((g0 - 0.45) / 0.55)) : g0, r = C ? Math.hypot(Math.abs(x) * (C.mirror ? 1 : Math.sign(x) || 1) - C.x, z - C.z) : 0;
            // (Two layers in one place: the outer one shows.)
            pt.put(i, C ? r : n[2] * 0, n, [c3[0] * g, c3[1] * g, c3[2] * g], 0);
          });
      }
      // (Laid out in rings: against those.)
      const N0 = low[0];
      if (N0 && lay) {
        const at = q.charts!.findIndex((k) => k.cell === id), use: number[] = [];
        for (let t = 0; t < N0.m.t.length; t += 3) if (N0.chart[N0.m.t[t]] === at && (!q.charts![at].mirror || N0.m.p[N0.m.t[t] * 3] > 0)) use.push(N0.m.t[t], N0.m.t[t + 1], N0.m.t[t + 2]);
        pt.against(N0.m.p, N0.m.n, N0.uv.flat(), use, 1);
        pt.bleed(24);
        smooth();
        painted.push({ id, w: c[1], h: c[2], c: pt.c, hair: pt.hair, map: pt.map });
        return;
      }
      const low0 = lods[0], ln = q.charts ? normals(m.p, low0, m.same) : m.n, use: number[] = [];
      for (let t = 0; t < low0.length; t += 3) if (!lay || (q.charts![lay.chart[low0[t]]].cell === id && (!q.charts![lay.chart[low0[t]]].mirror || m.p[low0[t] * 3] + m.p[low0[t + 1] * 3] + m.p[low0[t + 2] * 3] > 0))) use.push(low0[t], low0[t + 1], low0[t + 2]);
      pt.against(m.p, ln, uv, use, 1);
      pt.bleed(24);
      smooth();
      painted.push({ id, w: c[1], h: c[2], c: pt.c, hair: pt.hair, map: pt.map });
    };
    if (lay) for (const [k, c] of q.charts!.entries()) paintCell(c.cell, (t) => lay.chart[shown[t]] === k && (!c.mirror || m.p[shown[t] * 3] + m.p[shown[t + 1] * 3] + m.p[shown[t + 2] * 3] > 0), lay.uv, true);
    else paintCell(q.flat!, () => true, flat!, false);
  }
  const log = `${body.name}: ${levels.map((o) => `${o.idx.length / 3} tris / ${o.pos.length / 4} verts`).join(', ')} (${Math.round(performance.now() - t0)} ms)\n   ${tally.join(', ')}`;
  return { name: body.name, sh: body.sh, levels, painted, log };
}
function unit(v: number[]) {
  const l = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / l, v[1] / l, v[2] / l];
}
void [LEG, SKIRT, SLOT, compact];

type Job = { type: number } | { face: number };
if (!isMainThread) {
  const job = workerData as Job;
  if ('type' in job) parentPort!.postMessage(bake(job.type));
  else {
    const s = shared(FACES[job.face].mix.sex!).head, p = paintFace(job.face, s.lods[0], s.all);
    parentPort!.postMessage({ id: `face${job.face}`, w: p.w, h: p.h, c: p.c, hair: p.hair, map: p.map } satisfies Painted);
  }
  process.exit(0);
}
/** Three at a time (each takes some 400 MB). */
let busy = 0;
const queue: (() => void)[] = [];
const run = async <T,>(job: Job) => {
  if (busy >= 3) await new Promise<void>((ok) => queue.push(ok));
  busy++;
  try {
    return await new Promise<T>((ok, no) => new Worker(new URL(import.meta.url), { workerData: job }).once('message', ok).once('error', no));
  } finally {
    busy--;
    queue.shift()?.();
  }
};
const [all, faces] = await Promise.all([Promise.all(BODIES.map((_, type) => run<ReturnType<typeof bake>>({ type }))), Promise.all(FACES.map((_, face) => run<Painted>({ face })))]);

const blobs: Uint8Array[] = [];
let at = 0;
const push = (a: ArrayLike<number>, Ctor: typeof Int16Array | typeof Int8Array | typeof Uint8Array | typeof Uint16Array) => {
  const t = new Ctor(a as number[]), n = Math.ceil(t.byteLength / 4) * 4, b = new Uint8Array(n);
  b.set(new Uint8Array(t.buffer, t.byteOffset, t.byteLength));
  blobs.push(b);
  at += n;
};
const types = all.map(({ name, sh, levels, log }) => {
  console.log(log);
  return {
    name, shoulder: sh,
    lods: levels.map((o) => {
      const r = { at, v: o.pos.length / 4, i: o.idx.length };
      push(o.pos, Int16Array);
      push(o.nor, Int8Array);
      push(o.rig, Uint8Array);
      push(o.col, Uint8Array);
      push(o.ext, Uint8Array);
      push(o.uv, Uint16Array);
      push(o.idx, Uint16Array);
      return r;
    }),
  };
});
const sheet = sheets();
for (const { painted } of all) for (const p of painted) paste(sheet, cells[p.id], p);
faces.forEach((p, k) => paste(sheet, { ...cells.faces, x: cells.faces.x + k * FACE_W }, p));
const meshes = at, pictures = [webp(sheet.col, 80), webp(sheet.nor, 82)].map((b) => {
  const r = { at, size: b.length };
  push(b, Uint8Array);
  return r;
});
const head = new TextEncoder().encode(JSON.stringify({ q: Q, types, faces: { n: FACES.length, step: FACE_W / WIDE }, pictures })), hn = Math.ceil(head.length / 4) * 4;
const file = new Uint8Array(4 + hn + at).fill(32, 4, 4 + hn);
new DataView(file.buffer).setUint32(0, hn, true);
file.set(head, 4);
let o = 4 + hn;
for (const b of blobs) {
  file.set(b, o);
  o += b.length;
}
writeFileSync(out, file);
console.log(`${out}: ${(file.length / 1024).toFixed(0)} KB (meshes ${(meshes / 1024).toFixed(0)}, pictures ${pictures.map((p) => (p.size / 1024).toFixed(0)).join(' + ')})`);
