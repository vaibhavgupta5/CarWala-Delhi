/**
 * Bakes the traffic's vehicles into public/traffic.bin (read by src/city/vehicles.ts):
 *
 *   node --import ./scripts/traffic-sim-hooks.mjs scripts/traffic/build-traffic.ts [--only auto,bus] [--out FILE]
 *
 * The cars are the coarse bodies in public/cars/<id>.far.bin: run this again after scripts/cars/build-cars.ts.
 */
import './no-canvas.ts';
import { readFileSync, writeFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { isMainThread, parentPort, Worker, workerData } from 'node:worker_threads';
import * as THREE from 'three/webgpu';
import { carById } from '../../src/cars/catalog.ts';
import { defaultLook } from '../../src/cars/CarModel.ts';
import { ANIM, LAMP } from '../../src/city/vehicles.ts';
import { turned } from '../../src/cars/models/surf.ts';
import { level, Model, type Finish, type Packed } from './kit.ts';
import * as M from './models.ts';
import { shell, type Skin } from './shell.ts';

const FINISH: Record<string, Finish> = {
  paint: { c: 0xffffff, r: 0.24, m: 0.05, tint: true }, dark: { c: 0x141517, r: 0.6 }, glass: { c: 0x182028, r: 0.06 }, lamp: { c: 0xf3f1ea, r: 0.12, lamp: LAMP.head }, tail: { c: 0xa3101a, r: 0.2, lamp: LAMP.tail },
  amber: { c: 0xc97018, r: 0.3 }, chrome: { c: 0xa9aeb3, r: 0.25, m: 0.7 },
};

/** A real car's coarse body (file layout: src/cars/baked.ts) with wheels that turn. z = 0 at the middle of the car. */
function car(name: string, id: string) {
  const f = readFileSync(`public/cars/${id}.far.bin`), buf = f.buffer.slice(f.byteOffset, f.byteOffset + f.byteLength) as ArrayBuffer;
  const len = new DataView(buf).getUint32(0, true), h = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 4, len))), at = 4 + len;
  const P = new Int16Array(buf, at, h.nv * 3), N = new Int16Array(buf, at + h.nv * 6, h.nv * 3), I = new Uint16Array(buf, at + h.nv * 12, h.ni);
  const m = new Model(name, [4700, 1250, 380, 240]), T = h.meta, def = carById(id);
  const skin: Skin = { t: [], m: [] };
  for (const g of h.groups)
    for (const s of g.single ? [1] : [1, -1]) {
      const geo = new THREE.BufferGeometry(), pos: number[] = [], nor: number[] = [], idx: number[] = [];
      for (let i = 0; i < g.v; i++) {
        const j = (g.v0 + i) * 3;
        pos.push((s * P[j]) / h.q, P[j + 1] / h.q, T.L / 2 - (P[j + 2] / h.q + 4));
        nor.push((s * N[j]) / 32767, N[j + 1] / 32767, -N[j + 2] / 32767);
      }
      // Ribs pressed into the roof are slivers in the coarse body: lit as the roof they are on, not as walls.
      if (g.m === 'paint') for (let i = 0; i < pos.length; i += 3) if (pos[i + 1] > T.H - 0.09 && Math.abs(pos[i]) < T.W * 0.3 && nor[i + 1] < 0.6) nor.splice(i, 3, 0, 1, 0);
      for (let i = g.i0; i < g.i0 + g.i; i += 3) idx.push(I[i], I[i + (s > 0 ? 2 : 1)], I[i + (s > 0 ? 1 : 2)]);
      geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      geo.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
      geo.setIndex(idx);
      for (let i = 0; i < idx.length; i += 3) {
        skin.m.push(FINISH[g.m] ? g.m : 'dark');
        for (let q = 0; q < 3; q++) skin.t.push(...pos.slice(idx[i + q] * 3, idx[i + q] * 3 + 3));
      }
      m.add(FINISH[g.m] ?? FINISH.dark, { k: g.m === 'paint' ? 1 : 1.3, on: [0, 1] }, geo);
    }
  for (const q of shell(skin, T.L)) m.add(FINISH[q.m], { on: [2, 3], k: 0.05 }, q.geo);
  const r = def.wheelRadius, w = T.wheel.width / 2, rim = r * T.wheel.rim, z0 = T.L / 2 - T.fo;
  for (const s of [1, -1])
    for (const z of [z0, z0 - T.wb]) {
      const c: [number, number, number] = [(s * def.track) / 2, r, z], o = (on: number[], k: number) => ({ mode: ANIM.wheel, py: r, pz: z, on, k }), ax: [number, number, number] = [s, 0, 0];
      const tyre: Finish = { c: 0x17171a, r: 0.9 }, alloy: Finish = { c: 0xa4a8ac, r: 0.4, m: 0.4 }, well: Finish = { c: 0x2b2d30, r: 0.6 };
      m.add(tyre, o([0], 0.3), turned([[rim, w * 0.96], [r * 0.95, w], [r, w * 0.6], [r, -w * 0.6], [r * 0.9, -w]].reverse() as [number, number][], c, ax, 18));
      m.add(well, o([0], 0.3), turned([[rim, w * 0.7], [0, w * 0.55]].reverse().reverse() as [number, number][], c, ax, 14));
      m.add(alloy, o([0], 0.3), turned([[rim, w * 0.97], [rim * 0.9, w * 0.9], [rim * 0.89, w * 0.6]], c, ax, 18), turned([[rim * 0.24, w * 0.6], [rim * 0.22, w * 0.98], [0, w]], c, ax, 8), ...[0, 1, 2, 3, 4].map((k) => new THREE.BoxGeometry(0.02, rim * 0.72, rim * 0.2).translate(0, rim * 0.55, 0).rotateX((k / 5) * Math.PI * 2).translate(c[0] + s * w * 0.86, r, z)));
      m.add(tyre, o([1], 0.05), turned([[0, -w], [r, -w], [r, w], [0, w]], c, ax, 12));
      m.add(alloy, o([1], 0.05), turned([[rim, w + 0.004], [0, w + 0.004]], c, ax, 9));
      m.add(tyre, o([2, 3], 0.05), turned([[r, -w], [r, w], [0, w]], c, ax, 8));
      m.add(alloy, o([2], 0.05), turned([[rim, w + 0.008], [0, w + 0.008]], c, ax, 6));
    }
  for (const [k, s] of [['front', 1], ['rear', -1]] as const) {
    const p = T.plates[k];
    if (p) m.add({ c: 0xf0f0ea, r: 0.5 }, { on: [0, 1], k: 0.3 }, new THREE.BoxGeometry(p.w, p.h, 0.015).translate(0, p.p[1], T.L / 2 - p.p[2] + s * 0.008));
  }
  return m;
}

const def = carById('tuktuk'), { buildAuto } = await import('../../src/cars/models/auto.ts');
const built = buildAuto(def, { ...defaultLook(def) } as any, [[0.575, 0.225, 1.02], [-0.575, 0.225, 1.02], [0.575, 0.225, -0.98], [-0.575, 0.225, -0.98]], def.wheelRadius, 0);

const models = [
  car('car', 'dzire'), car('hatch', 'wagonr'), car('suv', 'creta'), car('mpv', 'ertiga'), car('van', 'dabba'),
  M.auto(built as any, 1.02), M.erick(), M.bus(), M.tempo(), M.bike(), M.cyclerick(), M.thela(), M.chaat(), M.door(), M.hazard(),
];
const LEVELS = ['near', 'mid', 'far', 'shadow'];
/** Every level of one model (door and lamp have only one). */
function bake(m: Model) {
  const t0 = performance.now(), line: string[] = [], out: Packed[] = [];
  for (const [lv, n] of LEVELS.entries()) {
    if (lv && (m.name === 'door' || m.name === 'hazard')) break;
    const { mesh, tris, error } = level(m, lv);
    out.push(mesh);
    line.push(`${n} ${tris}/${m.budget[lv]} (${mesh.v} v, ±${(error * 1000).toFixed(1)} mm)`);
  }
  console.log(`${m.name}: ${line.join(' · ')}; from ${m.parts.reduce((a, p) => a + p.p.length / 9, 0)}; ${((performance.now() - t0) / 1000).toFixed(1)} s`);
  return out;
}
// Each model is worked out in a thread of its own (one after the other they take minutes).
if (!isMainThread) {
  parentPort!.postMessage(bake(models.find((m) => m.name === workerData)!));
  process.exit(0);
}
const only = process.argv.includes('--only') ? process.argv[process.argv.indexOf('--only') + 1].split(',') : null;
const names = models.map((m) => m.name).filter((n) => !only || only.includes(n)), made = new Map<string, Packed[]>(), queue = [...names];
await Promise.all(Array.from({ length: Math.max(1, availableParallelism() - 2) }, async () => {
  for (let n = queue.shift(); n; n = queue.shift())
    made.set(n, await new Promise<Packed[]>((ok, no) => {
      new Worker(new URL(import.meta.url), { workerData: n }).once('message', ok).once('error', no).once('exit', (c) => c && no(new Error(`${n}: exit ${c}`)));
    }));
}));

const kinds: Record<string, Record<string, { v0: number; v: number; i0: number; i: number }>> = {}, all: Packed[] = [];
let nv = 0, ni = 0;
for (const n of names) {
  kinds[n] = {};
  made.get(n)!.forEach((mesh, lv) => {
    kinds[n][LEVELS[lv]] = { v0: nv, v: mesh.v, i0: ni, i: mesh.idx.length };
    nv += mesh.v;
    ni += mesh.idx.length;
    all.push(mesh);
  });
}
let head = JSON.stringify({ kinds, nv, ni });
head += ' '.repeat((4 - (Buffer.byteLength(head) % 4)) % 4);
const len = Buffer.alloc(4);
len.writeUInt32LE(head.length);
const bytes = (k: 'pos' | 'nor' | 'col' | 'surf' | 'piv' | 'idx') => all.map((q) => Buffer.from(q[k].buffer, q[k].byteOffset, q[k].byteLength));
const file = Buffer.concat([len, Buffer.from(head), ...bytes('pos'), ...bytes('nor'), ...bytes('col'), ...bytes('surf'), ...bytes('piv'), ...bytes('idx')]);
const oi = process.argv.indexOf('--out'), out = oi > 0 ? process.argv[oi + 1] : 'public/traffic.bin';
writeFileSync(out, file);
console.log(`${out}: ${(file.length / 1024).toFixed(0)} KB, ${nv} vertices`);
