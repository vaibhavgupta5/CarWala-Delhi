/**
 * Builds the car models: node scripts/cars/build-cars.ts [id ...] [--out DIR]
 * Reads scripts/cars/specs/<id>.ts, writes public/cars/<id>.bin and the traffic version <id>.far.bin
 * (format: src/cars/baked.ts).
 */
import { mkdirSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { MeshoptSimplifier } from 'three/examples/jsm/libs/meshopt_simplifier.module.js';
import { Mesh, mid, nrm } from './engine.ts';
import { far, HIDDEN, only } from './far.ts';
import { Pack, Q } from './pack.ts';
import type { Car } from './parts.ts';

const args = process.argv.slice(2), oi = args.indexOf('--out');
const out = oi >= 0 ? args.splice(oi, 2)[1] : 'public/cars';
const dir = join(import.meta.dirname, 'specs');
const ids = args.length ? args : readdirSync(dir).filter((f) => f.endsWith('.ts')).map((f) => f.slice(0, -3));
await MeshoptSimplifier.ready;
mkdirSync(out, { recursive: true });

/** Panels keep edges shorter than this, so they can still dent. */
const DENT = 0.17;

/** Things seen only through glass or in shadow take a coarser finish. */
const INSIDE = new Set(['lining', 'dash', 'seat', 'under', 'liner', 'soot']);

/** Finishes that mirror their surroundings: their shading has to be exact. */
const SHINY = new Set(['paint', 'glass', 'screen', 'lens', 'lensRed', 'lensAmber', 'chrome', 'gloss', 'bowl', 'silver']);
/** "trim@near": fine detail that only the full model has. */
const plain = (m: Mesh) => {
  const o = only(m, () => true);
  o.r = o.r.map((r) => r.replace('@near', ''));
  return o;
};
const finish = (q: Mesh, m = plain(q)) => simplify(only(m, (r) => !INSIDE.has(r)), 0.0008).append(simplify(only(m, (r) => INSIDE.has(r)), 0.004));

function simplify(m: Mesh, error: number, coarse = false): Mesh {
  if (!m.r.length) return m;
  // Weld: vertices of one region at one place become one where their normals nearly agree. What is
  // left as a seam is a real edge, which the simplifier keeps.
  const names = [...new Set(m.r)], P: number[] = [], A: number[] = [], reg: number[] = [], idx = new Uint32Array(m.t.length);
  const at = new Map<string, number[]>();
  for (let i = 0; i < m.t.length; i++) {
    const g = names.indexOf(m.r[(i / 3) | 0]), j = m.t[i] * 3, q = [0, 1, 2].map((c) => Math.round(m.p[j + c] * Q)), k = `${g},${q}`;
    let list = at.get(k);
    if (!list) at.set(k, (list = []));
    let v = list.find((u) => A[u * 3] * m.n[j] + A[u * 3 + 1] * m.n[j + 1] + A[u * 3 + 2] * m.n[j + 2] > (coarse ? 0.6 : SHINY.has(names[g]) ? 0.9995 : 0.8));
    if (v === undefined) {
      list.push((v = reg.length));
      reg.push(g);
      for (let c = 0; c < 3; c++) {
        P.push(q[c] / Q);
        A.push(m.n[j + c]);
      }
    }
    idx[i] = v;
  }
  // Normals count for more on finishes that mirror their surroundings.
  const wt = names.map((r) => (SHINY.has(r.split('@')[0]) ? 0.016 : 0.004) * (coarse ? 0.5 : 1));
  const [res] = MeshoptSimplifier.simplifyWithAttributes(idx, new Float32Array(P), 3, new Float32Array(A.map((v, i) => v * wt[reg[(i / 3) | 0]])), 3, [1, 1, 1], null, 0, error, coarse ? ['ErrorAbsolute', 'Prune', 'Permissive'] : ['ErrorAbsolute']);
  const o = new Mesh();
  o.p = P;
  o.n = A;
  for (let i = 0; i < res.length; i += 3) o.tri(res[i], res[i + 1], res[i + 2], names[reg[res[i]]]);
  // The cabin and floor only have to roughly follow a dent.
  const longest = m.r.length && m.r.every((r) => INSIDE.has(r)) ? DENT * 2.5 : DENT;
  for (let pass = 0; pass < (coarse ? 0 : 6); pass++) {
    const marks = new Map<number, number>();
    for (const [k, [a, b]] of o.edges(() => true)) if (o.dist(a, b) > longest) marks.set(k, o.add(mid(o.P(a), o.P(b)), nrm(mid(o.N(a), o.N(b)))));
    if (!marks.size) break;
    o.split(marks);
  }
  return o;
}

/** The coarse shell that casts the car's shadow. */
function shade(m: Mesh, error: number) {
  const o = only(m, (r) => !r.endsWith('@near') && !HIDDEN.has(r.split('@')[0]));
  o.r = o.r.map(() => 'dark');
  return simplify(o, error, true);
}

function pack(car: Car) {
  const { half, single } = car.all(), M = car.meta;
  // Body surfaces as height tables (mm), for the bolt-on aero and anything else placed at run time.
  const grid = (a0: number, a1: number, na: number, b0: number, b1: number, nb: number, f: (a: number, b: number) => number | undefined) => {
    const d: number[] = [];
    for (let j = 0; j < nb; j++) for (let i = 0; i < na; i++) d.push(Math.round((f(a0 + ((a1 - a0) * i) / (na - 1), b0 + ((b1 - b0) * j) / (nb - 1)) ?? -9) * 1000));
    return { a0, a1, na, b0, b1, nb, d };
  };
  const hw = M.W / 2;
  const tables = {
    top: grid(0, hw, 14, 0.02, M.L - 0.02, 56, (x, s) => car.hit('top', s, x)?.p[1]),
    side: grid(0.02, M.L - 0.02, 40, 0.15, M.H, 16, (s, y) => car.hit('side', s, y)?.p[0]),
    front: grid(0, hw, 12, 0.12, M.H * 0.7, 16, (x, y) => car.hit('front', x, y)?.p[2]),
    rear: grid(0, hw, 12, 0.12, M.H * 0.7, 16, (x, y) => car.hit('rear', x, y)?.p[2]),
  };
  const near = new Pack(), tris = near.put(finish(half), false) + near.put(finish(single), true), shadow = near.put(shade(half, 0.015), false, 'shadow:');
  const kb = near.write(join(out, `${M.id}.bin`), { meta: M, tables });
  const lo = new Pack(), skin = far(half, single), loTris = lo.put(skin.half, false) + lo.put(skin.single, true), loKb = lo.write(join(out, `${M.id}.far.bin`), { meta: M });
  return { raw: half.r.length * 2 + single.r.length, tris, shadow, kb, loTris, loKb, groups: near.groups.filter((g) => !g.m.startsWith('shadow')).map((g) => `${g.m}${g.single ? '*' : ''} ${(g.i / 3) * (g.single ? 1 : 2)}`) };
}

for (const id of ids) {
  const t0 = performance.now(), car = (await import(join(dir, `${id}.ts`))).default as Car, r = pack(car);
  console.log(`${id}: ${r.tris} triangles (from ${r.raw}), ${r.kb} KB; shadow ${r.shadow}; far ${r.loTris}, ${r.loKb} KB; ${((performance.now() - t0) / 1000).toFixed(1)} s\n   ${r.groups.join(' · ')}`);
}
