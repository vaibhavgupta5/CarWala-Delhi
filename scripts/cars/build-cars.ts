/**
 * Builds the car models: node scripts/cars/build-cars.ts [id ...] [--out DIR]
 * Reads scripts/cars/specs/<id>.ts, writes public/cars/<id>.bin and the traffic version <id>.far.bin
 * (format: src/cars/baked.ts).
 */
import { mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { MeshoptSimplifier } from 'three/examples/jsm/libs/meshopt_simplifier.module.js';
import { Mesh, mid, nrm } from './engine.ts';
import type { Car } from './parts.ts';

const args = process.argv.slice(2), oi = args.indexOf('--out');
const out = oi >= 0 ? args.splice(oi, 2)[1] : 'public/cars';
const dir = join(import.meta.dirname, 'specs');
const ids = args.length ? args : readdirSync(dir).filter((f) => f.endsWith('.ts')).map((f) => f.slice(0, -3));
await MeshoptSimplifier.ready;
mkdirSync(out, { recursive: true });

/** Positions are stored in steps of 1/8000 m. */
const Q = 8000;
/** Panels keep edges shorter than this, so they can still dent. */
const DENT = 0.17;

interface Group { m: string; single: boolean; v0: number; v: number; i0: number; i: number }

/** Things seen only through glass or in shadow take a coarser finish. */
const INSIDE = new Set(['lining', 'dash', 'seat', 'under', 'liner', 'soot']);

/** The part of a mesh in a class of regions. */
function only(m: Mesh, keep: (r: string) => boolean) {
  const o = new Mesh();
  o.p = m.p;
  o.n = m.n;
  o.q = m.q;
  for (let i = 0; i < m.r.length; i++) if (keep(m.r[i])) o.tri(m.t[i * 3], m.t[i * 3 + 1], m.t[i * 3 + 2], m.r[i]);
  return o;
}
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

/** Coarse finishes of the far-away model: what the region looks like from across the road. */
const FAR: Record<string, string> = {
  gap: 'paint', glass: 'glass', screen: 'glass', lens: 'lamp', head: 'lamp', drl: 'lamp', reverse: 'lamp', lensRed: 'tail', tail: 'tail', stop: 'tail', reflector: 'tail', lensAmber: 'amber', ind: 'amber',
  chrome: 'chrome', silver: 'chrome', mirror: 'dark', paint: 'paint', accent: 'paint',
};
const HIDDEN = new Set(['lining', 'dash', 'seat', 'liner', 'bowl', 'soot', 'exhaust', 'head', 'reverse', 'stop', 'tail', 'ind', 'drl']);

/** The car as traffic and shadows see it: the skin alone, everything small gone. */
function far(m: Mesh, error: number, shadow = false) {
  // (Without red lenses the tail lamps themselves are what one sees.)
  const bare = !shadow && !m.r.includes('lensRed');
  const o = only(m, (r) => !r.endsWith('@near') && ((bare && r === 'tail') || !HIDDEN.has(r.split('@')[0])));
  if (!shadow) smoked(m, o);
  o.r = o.r.map((r) => FAR[r.split('@')[0]] ?? 'dark');
  if (shadow) {
    o.r.fill('dark');
    return simplify(o, error, true);
  }
  // Wheel arch linings, very roughly: without them daylight shows above the tyres.
  const arch = only(m, (r) => r === 'liner');
  arch.r.fill('dark');
  // Each surface on its own: together, the simplifier smears dark trim into the paint beside it, and
  // leaves edges that three surfaces share (glass, frame, paint) as fine as they were.
  const parts = new Mesh().append(simplify(arch, 0.03, true));
  for (const g of new Set(o.r)) {
    const s = simplify(only(o, (r) => r === g), error, true);
    // Simplified paint closes over narrow lamps: bring them out in front of it.
    if (g === 'tail' || g === 'lamp' || g === 'amber') for (let i = 0; i < s.p.length; i++) s.p[i] += s.n[i] * (bare && g === 'tail' ? 0.035 : 0.012);
    parts.append(s);
  }
  return parts;
}

/** From afar a smoked lens (in `o`) is the lamp burning behind it (in `m`): red over a tail lamp, white over a headlamp. */
function smoked(m: Mesh, o: Mesh) {
  const panes = o.r.flatMap((r, i) => (r.split('@')[0] === 'lensDark' ? [i] : []));
  if (!panes.length) return;
  const mids = panes.map((i) => mid(mid(o.P(o.t[i * 3]), o.P(o.t[i * 3 + 1])), o.P(o.t[i * 3 + 2])));
  m.r.forEach((role, i) => {
    const r = role.split('@')[0], to = r === 'tail' || r === 'stop' ? 'tail' : r === 'head' || r === 'drl' ? 'lens' : null;
    if (!to) return;
    const c = mid(mid(m.P(m.t[i * 3]), m.P(m.t[i * 3 + 1])), m.P(m.t[i * 3 + 2]));
    let best = -1, bd = 0.09;
    mids.forEach((q, k) => {
      const d = Math.hypot(q[0] - c[0], q[1] - c[1], q[2] - c[2]);
      if (d < bd) (bd = d), (best = k);
    });
    if (best >= 0) o.r[panes[best]] = to;
  });
}

/** Collects meshes, one group per material, and writes the file (layout: src/cars/baked.ts). */
class Pack {
  groups: Group[] = [];
  pos: number[] = [];
  nor: number[] = [];
  ind: number[] = [];
  put(src: Mesh, single: boolean, prefix = '') {
    let tris = 0;
    for (const name of [...new Set(src.r)].sort()) {
      const g: Group = { m: prefix + name, single, v0: this.pos.length / 3, v: 0, i0: this.ind.length, i: 0 }, map = new Map<number, number>();
      for (let i = 0; i < src.r.length; i++) {
        if (src.r[i] !== name) continue;
        for (let k = 0; k < 3; k++) {
          const j = src.t[i * 3 + k];
          let v = map.get(j);
          if (v === undefined) {
            map.set(j, (v = g.v++));
            const n = nrm(src.N(j));
            for (let c = 0; c < 3; c++) {
              this.pos.push(Math.max(-32767, Math.min(32767, Math.round(src.p[j * 3 + c] * Q) - (c === 2 ? 4 * Q : 0))));
              this.nor.push(Math.round(n[c] * 32767));
            }
          }
          this.ind.push(v);
        }
        g.i += 3;
      }
      if (g.v > 65535) throw new Error(`${name}: more than 65535 vertices`);
      tris += (g.i / 3) * (single ? 1 : 2);
      this.groups.push(g);
    }
    return tris;
  }
  write(file: string, extra: object) {
    const head = Buffer.from(JSON.stringify({ ...extra, q: Q, groups: this.groups, nv: this.pos.length / 3, ni: this.ind.length }));
    const h = Buffer.concat([head, Buffer.alloc((4 - ((head.length + 4) % 4)) % 4, 32)]), len = Buffer.alloc(4);
    len.writeUInt32LE(h.length);
    const buf = Buffer.concat([len, h, Buffer.from(Int16Array.from(this.pos).buffer), Buffer.from(Int16Array.from(this.nor).buffer), Buffer.from(Uint16Array.from(this.ind).buffer)]);
    writeFileSync(file, buf);
    return Math.round(buf.length / 1024);
  }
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
  const near = new Pack(), tris = near.put(finish(half), false) + near.put(finish(single), true), shadow = near.put(far(half, 0.015, true), false, 'shadow:');
  const kb = near.write(join(out, `${M.id}.bin`), { meta: M, tables });
  const lo = new Pack(), loTris = lo.put(far(half, 0.008), false) + lo.put(far(single, 0.008), true), loKb = lo.write(join(out, `${M.id}.far.bin`), { meta: M });
  return { raw: half.r.length * 2 + single.r.length, tris, shadow, kb, loTris, loKb, groups: near.groups.filter((g) => !g.m.startsWith('shadow')).map((g) => `${g.m}${g.single ? '*' : ''} ${(g.i / 3) * (g.single ? 1 : 2)}`) };
}

for (const id of ids) {
  const t0 = performance.now(), car = (await import(join(dir, `${id}.ts`))).default as Car, r = pack(car);
  console.log(`${id}: ${r.tris} triangles (from ${r.raw}), ${r.kb} KB; shadow ${r.shadow}; far ${r.loTris}, ${r.loKb} KB; ${((performance.now() - t0) / 1000).toFixed(1)} s\n   ${r.groups.join(' · ')}`);
}
