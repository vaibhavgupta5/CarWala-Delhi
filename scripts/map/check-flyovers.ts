/**
 * Drives a probe over every flyover, ramp and highway deck of the built city (public/maps/delhi and
 * the parts' tiles), on the real collision triangles, and lists what would stop a car or let it fall:
 *
 *   node scripts/map/check-flyovers.ts [--json out.json] [--show 40] [--part link,highway] [--drawn] [--jobs 4]
 *
 * Along every lane of every road that leaves the ground, and through every junction such a road
 * takes part in (each way in to each way out), every 25 cm:
 *   - no-deck: nothing to drive on at the road's height.
 *   - step: the surface jumps by more than STEP.
 *   - steep: over MAX_GRADE for 4 m.
 *   - blocked: something stands in the lane within a car's height (a wall across a ramp, a pier).
 *   - in-road: something of the flyover (its ramp's side, a pier) stands in a lane of a road on the
 *     ground beside or under it.
 *   - low: another deck or beam less than MIN_ROOM over the lane.
 * Then a flood over the decks themselves, half a metre at a time, that stops at walls: wherever it
 * can leave a deck more than MIN_H up and drop, there is an opening:
 *   - open-side: in the parapet, or where two walls do not meet.
 *   - hole: inside a road's own width, or in a junction.
 * An opening onto another deck (a slip road joining, a terminal's paved kerb) is no fault: only a
 * drop counts. `--drawn` floods over the drawn triangles instead of the solid ones, to find decks
 * and walls that look open but are not (and, against the plain run, the reverse).
 * Exits 1 on any failure.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { availableParallelism } from 'node:os';
import { parseTile } from '../../src/world/delhi/tileFormat.ts';

/** Faults left on purpose: a footbridge ramp's bend, the inner corner of a tight service road, an 11 cm lip at a fork. */
const KNOWN = [
  { kind: 'blocked', x: -6095.6, z: 6729.8, size: 0.4 },
  { kind: 'step', x: -6095.3, z: 6729.4, size: 0.3 },
  { kind: 'blocked', x: -3693.3, z: 2125.7, size: 0.4 },
  { kind: 'step', x: -4069.7, z: -2390, size: 0.15 },
];

const STEP = 0.08, MAX_GRADE = 0.14, MIN_ROOM = 2.6, MIN_H = 1.2, DS = 0.25, G = 0.5, ROAD_Y = 0.03;
/** Bumper height, and the heights something in the lane is looked for at. */
const BUMPER = 0.45, BODY = [0.32, 0.7, 1.3];
/** Drawn materials that are a surface or a wall (not paint, decals, wires or plants). */
const DRAWN = new Set([0, 1, 2, 4, 10, 12, 13, 14, 15, 18, 22]);
const DIR = 'public/maps/';

interface E { id: number; a: number; b: number; pts: number[]; y: number[]; w: number; o: number; r: number; n: string; c: string; l: number; x?: number; sl: number; sr: number }
interface Tile { file: string; at: [number, number]; min: number[]; max: number[] }
export interface Fault { kind: string; x: number; y: number; z: number; road: string; size: number; note: string }

const arg = (n: string) => { const i = process.argv.indexOf(n); return i > 0 ? process.argv[i + 1] : undefined; };

if (isMainThread) await main();
else {
  const { ids, drawn } = workerData as { ids: number[]; drawn: boolean };
  parentPort!.postMessage(run(ids, drawn));
}

async function main() {
  const t0 = performance.now();
  const manifest = JSON.parse(readFileSync(`${DIR}delhi/manifest.json`, 'utf8'));
  const edges: E[] = JSON.parse(readFileSync(`${DIR}delhi/world.json`, 'utf8')).edges;
  const only = arg('--part')?.split(',');
  const rectOf = (x: number, z: number): string => {
    const i = manifest.rects.findIndex((r: number[]) => x >= r[0] && x <= r[2] && z >= r[1] && z <= r[3]);
    return manifest.parts[i]?.id ?? '-';
  };
  // Whole structures (decks that share a junction) go to one worker, the longest first.
  const up = edges.map((e, i) => ({ ...e, id: i })).filter((e) => e.x !== 2 && e.y.some((v) => v > 0.3));
  const at = new Map<number, number[]>();
  up.forEach((e, i) => { for (const n of [e.a, e.b]) at.set(n, [...(at.get(n) ?? []), i]); });
  const seen = new Set<number>(), groups: { ids: number[]; len: number }[] = [];
  up.forEach((_, s) => {
    if (seen.has(s)) return;
    const g = { ids: [] as number[], len: 0 }, stack = [s];
    seen.add(s);
    while (stack.length) {
      const e = up[stack.pop()!];
      g.ids.push(e.id);
      g.len += lengthOf(e.pts);
      for (const n of [e.a, e.b]) for (const k of at.get(n)!) if (!seen.has(k)) { seen.add(k); stack.push(k); }
    }
    groups.push(g);
  });
  const jobs = Math.max(2, Math.min(Number(arg('--jobs') ?? 4), availableParallelism() - 2)), piles = Array.from({ length: jobs }, () => ({ ids: [] as number[], len: 0 }));
  for (const g of groups.sort((p, q) => q.len - p.len)) {
    const p = piles.reduce((b, c) => (c.len < b.len ? c : b));
    p.ids.push(...g.ids);
    p.len += g.len;
  }
  const parts = await Promise.all(piles.filter((p) => p.ids.length).map((p) => new Promise<{ faults: Fault[]; probes: number; cells: number }>((ok, no) => {
    const w = new Worker(new URL(import.meta.url), { workerData: { ids: p.ids, drawn: process.argv.includes('--drawn') } });
    w.once('message', ok);
    w.once('error', no);
  })));
  // The same opening can be reached from two structures.
  const faults: (Fault & { part: string })[] = [];
  for (const f of parts.flatMap((p) => p.faults)) {
    if (faults.some((g) => g.kind === f.kind && Math.hypot(g.x - f.x, g.z - f.z) < 1.5 && Math.abs(g.y - f.y) < 1)) continue;
    const part = rectOf(f.x, f.z);
    if (!only || only.includes(part)) faults.push({ ...f, part });
  }
  const count = (l: Fault[]) => { const o: Record<string, number> = {}; for (const f of l) o[f.kind] = (o[f.kind] ?? 0) + 1; return o; };
  // Places: faults within 40 m of each other.
  const places: { x: number; z: number; list: typeof faults }[] = [];
  for (const f of faults) {
    const near = places.filter((p) => p.list.some((g) => Math.hypot(g.x - f.x, g.z - f.z) < 40));
    const into = near[0] ?? { x: f.x, z: f.z, list: [] };
    if (!near.length) places.push(into);
    into.list.push(f);
    for (const p of near.slice(1)) { into.list.push(...p.list); places.splice(places.indexOf(p), 1); }
  }
  places.sort((p, q) => q.list.length - p.list.length);
  const show = Number(arg('--show') ?? 25);
  console.log(`${up.length} raised roads (${(up.reduce((s, e) => s + lengthOf(e.pts), 0) / 1000).toFixed(1)} km) in ${groups.length} structures, ${parts.reduce((s, p) => s + p.probes, 0)} probes, ${parts.reduce((s, p) => s + p.cells, 0)} deck cells, ${((performance.now() - t0) / 1000).toFixed(0)} s`);
  for (const p of places.slice(0, show)) {
    const roads = [...new Set(p.list.map((f) => f.road))];
    console.log(`  ${p.list[0].part} (${p.x.toFixed(0)}, ${p.z.toFixed(0)}) ${roads.slice(0, 3).join(' / ')}: ${Object.entries(count(p.list)).map(([k, n]) => `${n} ${k}`).join(', ')}`);
    for (const f of p.list.slice(0, 4)) console.log(`      ${f.kind} ${f.size.toFixed(2)} m at ${f.x.toFixed(1)}, ${f.y.toFixed(1)}, ${f.z.toFixed(1)} ${f.note}`);
  }
  if (places.length > show) console.log(`  … ${places.length - show} more places`);
  const by: Record<string, Record<string, number>> = {};
  for (const id of new Set(faults.map((f) => f.part))) by[id] = count(faults.filter((f) => f.part === id));
  console.log(`total ${faults.length} in ${places.length} places: ${JSON.stringify(count(faults))}`);
  for (const [k, v] of Object.entries(by)) console.log(`  ${k}: ${JSON.stringify(v)}`);
  const out = arg('--json');
  if (out) writeFileSync(out, JSON.stringify({ total: count(faults), by, places: places.map((p) => ({ x: p.x, z: p.z, n: p.list.length })), faults }));
  // (The known ones were looked at one by one and do no harm; only something new fails.)
  const fresh = process.argv.includes('--drawn') ? faults : faults.filter((f) => !KNOWN.some((k) => k.kind === f.kind && f.size <= k.size && Math.hypot(k.x - f.x, k.z - f.z) < 3));
  if (faults.length > fresh.length) console.log(`  (${faults.length - fresh.length} known and harmless)`);
  console.log(fresh.length ? 'FAIL' : 'OK');
  process.exit(fresh.length ? 1 : 0);
}

function lengthOf(p: number[]) {
  let L = 0;
  for (let i = 2; i < p.length; i += 2) L += Math.hypot(p[i] - p[i - 2], p[i + 1] - p[i - 1]);
  return L;
}

function run(ids: number[], drawn: boolean): { faults: Fault[]; probes: number; cells: number } {
  const manifest = JSON.parse(readFileSync(`${DIR}delhi/manifest.json`, 'utf8'));
  const world = JSON.parse(readFileSync(`${DIR}delhi/world.json`, 'utf8')) as { edges: E[]; nodes: number[][] };
  const edges = world.edges.map((e, i) => ({ ...e, id: i }));
  const mine = ids.map((i) => edges[i]);
  const rects = manifest.rects as number[][];
  /** Inside the city (and not within reach of its wall). */
  const inCity = (x: number, z: number) => rects.some((r) => x > r[0] - 0.01 && x < r[2] + 0.01 && z > r[1] - 0.01 && z < r[3] + 0.01)
    && [[4, 0], [-4, 0], [0, 4], [0, -4]].every(([a, b]) => rects.some((r) => x + a >= r[0] - 0.01 && x + a <= r[2] + 0.01 && z + b >= r[1] - 0.01 && z + b <= r[3] + 0.01));
  const nodeEdges = new Map<number, E[]>();
  for (const e of edges) for (const n of e.a === e.b ? [e.a] : [e.a, e.b]) nodeEdges.set(n, [...(nodeEdges.get(n) ?? []), e]);

  // --- Triangles near these roads, by 2 m square ---------------------------------------------
  const CELL = 2, key = (i: number, j: number) => (i + 8192) * 32768 + (j + 16384);
  const wanted = new Set<number>(), REACH = 16;
  const markWanted = (e: E, r: number) => {
    for (let i = 0; i + 3 < e.pts.length; i += 2) {
      const L = Math.hypot(e.pts[i + 2] - e.pts[i], e.pts[i + 3] - e.pts[i + 1]), n = Math.max(1, Math.ceil(L / 4));
      for (let k = 0; k <= n; k++) {
        const x = e.pts[i] + ((e.pts[i + 2] - e.pts[i]) * k) / n, z = e.pts[i + 1] + ((e.pts[i + 3] - e.pts[i + 1]) * k) / n;
        for (let a = Math.floor((x - r) / CELL); a <= Math.floor((x + r) / CELL); a++) for (let b = Math.floor((z - r) / CELL); b <= Math.floor((z + r) / CELL); b++) wanted.add(key(a, b));
      }
    }
  };
  for (const e of mine) {
    markWanted(e, REACH);
    for (const n of [e.a, e.b]) for (const f of nodeEdges.get(n)!) if (f !== e) markWanted(f, 10);
  }
  let box = [Infinity, Infinity, -Infinity, -Infinity];
  const boxes = mine.map((e) => {
    const xs = e.pts.filter((_, i) => i % 2 === 0), zs = e.pts.filter((_, i) => i % 2 === 1);
    return [Math.min(...xs) - 60, Math.min(...zs) - 60, Math.max(...xs) + 60, Math.max(...zs) + 60];
  });
  for (const b of boxes) box = [Math.min(box[0], b[0]), Math.min(box[1], b[1]), Math.max(box[2], b[2]), Math.max(box[3], b[3])];
  /** x, y, z of three corners each. */
  const tri: number[] = [];
  const flats = new Map<number, number[]>(), walls = new Map<number, number[]>();
  const put = (m: Map<number, number[]>, k: number, t: number) => { const l = m.get(k); if (l) l.push(t); else m.set(k, [t]); };
  for (const t of manifest.tiles as Tile[]) {
    if (t.max[0] < box[0] || t.min[0] > box[2] || t.max[2] < box[1] || t.min[2] > box[3]) continue;
    if (!boxes.some((b) => t.max[0] >= b[0] && t.min[0] <= b[2] && t.max[2] >= b[1] && t.min[2] <= b[3])) continue;
    const buf = readFileSync(DIR + t.file);
    const d = parseTile(t.file, buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer, t.at);
    const src = drawn
      ? d.header.meshes.filter((m) => DRAWN.has(m.mat)).map((m) => ({ pos: new Float32Array(d.buffer, d.base + m.pos, m.verts * 3), idx: m.idx16 ? new Uint16Array(d.buffer, d.base + m.idx, m.tris * 3) : new Uint32Array(d.buffer, d.base + m.idx, m.tris * 3) }))
      : d.header.colliders.map((c) => ({ pos: new Float32Array(d.buffer, d.base + c.pos, c.verts * 3), idx: new Uint32Array(d.buffer, d.base + c.idx, c.tris * 3) }));
    for (const { pos, idx } of src) for (let i = 0; i < idx.length; i += 3) {
      const p = [idx[i], idx[i + 1], idx[i + 2]].flatMap((v) => [pos[v * 3], pos[v * 3 + 1], pos[v * 3 + 2]]);
      const ux = p[3] - p[0], uy = p[4] - p[1], uz = p[5] - p[2], vx = p[6] - p[0], vy = p[7] - p[1], vz = p[8] - p[2];
      const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx, nl = Math.hypot(nx, ny, nz);
      if (nl < 1e-9) continue;
      const flat = Math.abs(ny) / nl > 0.5, id = tri.length;
      let used = false;
      const x0 = Math.min(p[0], p[3], p[6]), x1 = Math.max(p[0], p[3], p[6]), z0 = Math.min(p[2], p[5], p[8]), z1 = Math.max(p[2], p[5], p[8]);
      for (let a = Math.floor(x0 / CELL); a <= Math.floor(x1 / CELL); a++) for (let b = Math.floor(z0 / CELL); b <= Math.floor(z1 / CELL); b++) {
        const k = key(a, b);
        if (!wanted.has(k)) continue;
        put(flat ? flats : walls, k, id);
        used = true;
      }
      if (used) for (const v of p) tri.push(v);
    }
  }
  /** Heights of every surface at a point. */
  const surf: number[] = [];
  const surfaces = (x: number, z: number) => {
    surf.length = 0;
    surf.push(0); // the ground slab
    for (const t of flats.get(key(Math.floor(x / CELL), Math.floor(z / CELL))) ?? []) {
      const ax = tri[t], az = tri[t + 2], bx = tri[t + 3], bz = tri[t + 5], cx = tri[t + 6], cz = tri[t + 8];
      const den = (bz - cz) * (ax - cx) + (cx - bx) * (az - cz);
      if (Math.abs(den) < 1e-9) continue;
      const u = ((bz - cz) * (x - cx) + (cx - bx) * (z - cz)) / den, v = ((cz - az) * (x - cx) + (ax - cx) * (z - cz)) / den, w = 1 - u - v;
      // (A hair of slack: neighbours share an edge on a 4 mm grid.)
      if (u < -2e-3 || v < -2e-3 || w < -2e-3) continue;
      surf.push(u * tri[t + 1] + v * tri[t + 4] + w * tri[t + 7]);
    }
    return surf;
  };
  /** Does a level line from a to b at height y cross a wall? */
  const crosses = (ax: number, az: number, bx: number, bz: number, y: number) => {
    const i0 = Math.floor(Math.min(ax, bx) / CELL), i1 = Math.floor(Math.max(ax, bx) / CELL), j0 = Math.floor(Math.min(az, bz) / CELL), j1 = Math.floor(Math.max(az, bz) / CELL);
    const dx = bx - ax, dz = bz - az;
    for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) for (const t of walls.get(key(i, j)) ?? []) {
      // The wall cut at this height is a segment.
      let n = 0, px = 0, pz = 0, qx = 0, qz = 0;
      for (let k = 0; k < 3; k++) {
        const p = t + k * 3, q = t + ((k + 1) % 3) * 3, yp = tri[p + 1] - y, yq = tri[q + 1] - y;
        if ((yp < 0) === (yq < 0)) continue;
        const f = yp / (yp - yq), x = tri[p] + (tri[q] - tri[p]) * f, z = tri[p + 2] + (tri[q + 2] - tri[p + 2]) * f;
        if (n++ === 0) { px = x; pz = z; } else { qx = x; qz = z; }
      }
      if (n < 2) continue;
      const ex = qx - px, ez = qz - pz, den = dx * ez - dz * ex;
      if (Math.abs(den) < 1e-9) continue;
      const s = ((px - ax) * ez - (pz - az) * ex) / den, u = ((px - ax) * dz - (pz - az) * dx) / den;
      if (s >= -1e-3 && s <= 1.001 && u >= -0.01 && u <= 1.01) return true;
    }
    return false;
  };

  const faults: Fault[] = [];
  const nameOf = (e: E) => e.n || e.c;
  let probes = 0;
  const fault = (kind: string, x: number, y: number, z: number, road: string, size: number, note = '') => {
    // One a place: a fault right across the lanes is one fault.
    const old = faults.find((f) => f.kind === kind && Math.hypot(f.x - x, f.z - z) < (kind === 'no-deck' ? 6 : 4) && Math.abs(f.y - y) < 1.5);
    if (old) { if (size > old.size) Object.assign(old, { size, note, x, y, z }); }
    else faults.push({ kind, x, y, z, road, size, note });
  };

  /** Follows a line of points (x, z, the height the road should be at there) as a wheel would. */
  const follow = (line: [number, number, number][], road: string) => {
    let h = NaN, px = 0, pz = 0;
    const back: number[] = [];
    for (const [x, z, want] of line) {
      if (!inCity(x, z)) { h = NaN; back.length = 0; continue; }
      probes++;
      const from = Number.isNaN(h) ? want : h;
      let s = -1;
      for (const y of surfaces(x, z)) if (y <= Math.max(from, want) + 0.6 && y > s) s = y;
      if (s < want - 0.6 && s < from - 0.4) {
        fault('no-deck', x, want, z, road, want - s, `(${s.toFixed(1)} m is the next surface down)`);
        h = NaN;
        back.length = 0;
        continue;
      }
      if (!Number.isNaN(h)) {
        const d = Math.hypot(x - px, z - pz);
        if (d > 1e-3) {
          const jump = Math.abs(s - h) - 0.12 * d;
          if (jump > STEP) {
            fault('step', x, s, z, road, s - h);
            back.length = 0;
          }
          for (const up of BODY) if (crosses(px, pz, x, z, Math.max(h, s) + up)) {
            fault('blocked', x, s, z, road, up);
            break;
          }
        }
      }
      for (const y of surf) if (y > s + 0.9 && y < s + MIN_ROOM) fault('low', x, s, z, road, y - s);
      back.push(s);
      if (back.length > 4 / DS) {
        const g = Math.abs(s - back[back.length - 1 - 4 / DS]) / 4;
        if (g > MAX_GRADE) fault('steep', x, s, z, road, g);
      }
      h = s;
      px = x;
      pz = z;
    }
  };

  // --- Along the lanes ------------------------------------------------------------------------
  const geo = (e: E) => {
    const cum = [0];
    for (let i = 2; i < e.pts.length; i += 2) cum.push(cum[cum.length - 1] + Math.hypot(e.pts[i] - e.pts[i - 2], e.pts[i + 1] - e.pts[i - 1]));
    return cum;
  };
  const cums = new Map<number, number[]>();
  /** Point at distance d and lateral offset o (+ = left of a→b), its height and direction. */
  const spot = (e: E, d: number, o: number) => {
    let cum = cums.get(e.id);
    if (!cum) cums.set(e.id, (cum = geo(e)));
    let i = 1;
    while (i < cum.length - 1 && cum[i] < d) i++;
    const seg = cum[i] - cum[i - 1] || 1, t = Math.max(0, Math.min(1, (d - cum[i - 1]) / seg));
    // Directions eased over the bend, as the ribbon's mitres are.
    const dir = (k: number) => [(e.pts[k * 2] - e.pts[k * 2 - 2]) / (cum![k] - cum![k - 1] || 1), (e.pts[k * 2 + 1] - e.pts[k * 2 - 1]) / (cum![k] - cum![k - 1] || 1)];
    const [dx, dz] = dir(i);
    const near = t > 0.5 ? (i + 1 < cum.length ? dir(i + 1) : null) : i > 1 ? dir(i - 1) : null;
    const f = near ? 0.5 * Math.max(0, 1 - Math.min(t, 1 - t) * seg / Math.max(2, Math.min(6, seg / 2))) : 0;
    let mx = dx * (1 - f) + (near?.[0] ?? 0) * f, mz = dz * (1 - f) + (near?.[1] ?? 0) * f;
    const l = Math.hypot(mx, mz) || 1;
    mx /= l;
    mz /= l;
    return {
      x: e.pts[i * 2 - 2] + (e.pts[i * 2] - e.pts[i * 2 - 2]) * t + mz * o,
      z: e.pts[i * 2 - 1] + (e.pts[i * 2 + 1] - e.pts[i * 2 - 1]) * t - mx * o,
      y: e.y[i - 1] + (e.y[i] - e.y[i - 1]) * t + ROAD_Y, dx, dz, len: cum[cum.length - 1],
    };
  };
  const len = (e: E) => spot(e, 0, 0).len;
  /** Where a car's middle can be across a road: kept off the walls and the central divider. `side`: + left lanes, - right, 0 both. */
  const across = (e: E, side: number) => {
    const m = Math.max(0, e.w - 1.25), out: number[] = [], n = Math.max(1, Math.ceil((2 * m) / 1.8));
    for (let k = 0; k <= n; k++) out.push(m ? -m + (2 * m * k) / n : 0);
    const mid = !e.o && e.r >= 4 && e.w >= 6 ? 1.4 : 0;
    return out.filter((o) => Math.abs(o) >= mid && o * side >= 0);
  };
  /** How far from each end the junction itself reaches (the lanes start past it). */
  const reach = (e: E) => Math.min(14, len(e) * 0.45);
  /** Next to or under one of these roads: near enough for its ramp, wall or piers to be in the way. */
  const near = new Set<number>();
  for (const e of mine) for (let d = 0, L = len(e); d < L; d += 1.5) {
    const m = spot(e, d, 0);
    if (m.y > 0.2) for (let a = -e.w - 0.5; a <= e.w + 0.5; a += 1) { const p = spot(e, d, a); near.add(key(Math.floor(p.x), Math.floor(p.z))); }
  }
  const beside = (x: number, z: number) => { for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) if (near.has(key(Math.floor(x) + a, Math.floor(z) + b))) return true; return false; };
  const done = new Set<number>(), nodes = new Set<number>();
  for (const e of mine) {
    if (done.has(e.id)) continue;
    done.add(e.id);
    nodes.add(e.a);
    nodes.add(e.b);
    const L = len(e), c = reach(e);
    const ca = (nodeEdges.get(e.a)!.length > 1 ? c : 0.3), cb = (nodeEdges.get(e.b)!.length > 1 ? c : 0.3);
    for (const o of across(e, 0)) {
      const line: [number, number, number][] = [];
      for (let d = ca; d <= L - cb; d += DS) { const p = spot(e, d, o); line.push([p.x, p.z, p.y]); }
      follow(line, nameOf(e));
    }
  }
  // --- Roads on the ground beside and under them -------------------------------------------------
  for (const e of edges) {
    if (e.x === 2 || e.w < 2 || e.c === 'footway' || e.c === 'pedestrian' || e.y.some((v) => v > 0.05)) continue;
    const xs = e.pts.filter((_, i) => i % 2 === 0), zs = e.pts.filter((_, i) => i % 2 === 1);
    if (Math.min(...xs) > box[2] || Math.max(...xs) < box[0] || Math.min(...zs) > box[3] || Math.max(...zs) < box[1]) continue;
    const L = len(e), c = reach(e);
    for (let at = c; at <= L - c; at += 8) if (wanted.has(key(Math.floor(spot(e, at + 4, 0).x / CELL), Math.floor(spot(e, at + 4, 0).z / CELL)))) for (const o of across(e, 0)) for (let d = at; d < at + 8 && d <= L - c; d += DS) {
      const p = spot(e, d, o), q = spot(e, d + DS, o);
      if (!beside(p.x, p.z) || !inCity(p.x, p.z)) continue;
      probes++;
      const up = BODY.find((u) => crosses(p.x, p.z, q.x, q.z, u));
      if (up) fault('in-road', p.x, 0, p.z, nameOf(e), up);
    }
  }
  // --- Through the junctions ------------------------------------------------------------------
  for (const n of nodes) {
    const list = nodeEdges.get(n)!;
    for (const e of list) for (const f of list) {
      if (e === f || e.x === 2 || f.x === 2 || (e.y.every((v) => v < 0.3) && f.y.every((v) => v < 0.3))) continue;
      // In along e, out along f.
      const eb = e.b === n, fa = f.a === n;
      if ((e.o && !eb) || (f.o && !fa)) continue;
      const Le = len(e), Lf = len(f), ce = reach(e), cf = reach(f);
      const p0 = spot(e, eb ? Le - Math.min(ce, 5) : Math.min(ce, 5), 0), q0 = spot(f, fa ? Math.min(cf, 5) : Lf - Math.min(cf, 5), 0);
      const s = eb ? 1 : -1, t = fa ? 1 : -1;
      const cos = (p0.dx * q0.dx + p0.dz * q0.dz) * s * t;
      if (cos < 0.2) continue;
      const oe = across(e, e.o ? 0 : s), of = across(f, f.o ? 0 : t);
      if (!oe.length || !of.length) continue;
      for (let k = 0; k < oe.length; k++) {
        // The same place across the road, going the same way.
        const o = oe[k], g = oe.length > 1 ? (s > 0 ? k : oe.length - 1 - k) / (oe.length - 1) : 0.5;
        const oo = of[Math.round((t > 0 ? g : 1 - g) * (of.length - 1))];
        const line: [number, number, number][] = [];
        // Along e, over to f in an even curve (short where the road just runs on), and along f. Where
        // the two differ in width, the car has lined up with the narrower by the joint.
        const lead = 1, y = world.nodes[n][2] + ROAD_Y, on = y > 0.1, turn = cos > 0.95 ? 3 : on ? 6 : 14;
        const mid = on ? Math.min(Math.abs(o), Math.abs(oo), Math.max(0, Math.min(e.w, f.w) - 1.25) * (cos < 0.7 ? 0.4 : 1)) : Infinity;
        const ease = (v: number, d: number) => Math.sign(v) * (Math.min(Math.abs(v), mid) + (Math.abs(v) - Math.min(Math.abs(v), mid)) * Math.min(1, Math.max(0, d - 1) / 9));
        const te = Math.min(ce, turn), tf = Math.min(cf, turn);
        for (let d = ce + lead; d > te; d -= DS) { const p = spot(e, eb ? Le - d : d, ease(o, d)); line.push([p.x, p.z, p.y]); }
        const p = spot(e, eb ? Le - te : te, ease(o, te)), q = spot(f, fa ? tf : Lf - tf, ease(oo, tf));
        const h = Math.hypot(q.x - p.x, q.z - p.z) * 0.38;
        const x1 = p.x + p.dx * s * h, z1 = p.z + p.dz * s * h, x2 = q.x - q.dx * t * h, z2 = q.z - q.dz * t * h;
        const steps = Math.max(2, Math.ceil((h / 0.38) / DS));
        for (let i = 0; i <= steps; i++) {
          const u = i / steps, v = 1 - u, a = v * v * v, b = 3 * v * v * u, c = 3 * v * u * u, d = u * u * u;
          line.push([a * p.x + b * x1 + c * x2 + d * q.x, a * p.z + b * z1 + c * z2 + d * q.z, u < 0.5 ? p.y + (y - p.y) * u * 2 : y + (q.y - y) * (u * 2 - 1)]);
        }
        for (let d = tf + DS; d <= cf + 3 && d < Lf; d += DS) { const r = spot(f, fa ? d : Lf - d, ease(oo, d)); line.push([r.x, r.z, r.y]); }
        follow(line, nameOf(e) === nameOf(f) ? nameOf(e) : `${nameOf(e)} > ${nameOf(f)}`);
      }
    }
  }

  // --- Openings -------------------------------------------------------------------------------
  const grid = new Map<number, E[]>();
  for (const e of edges) {
    if (e.y.every((v) => v < 0.3)) continue;
    for (let i = 0; i + 3 < e.pts.length; i += 2) {
      const x0 = Math.min(e.pts[i], e.pts[i + 2]) - e.w, x1 = Math.max(e.pts[i], e.pts[i + 2]) + e.w, z0 = Math.min(e.pts[i + 1], e.pts[i + 3]) - e.w, z1 = Math.max(e.pts[i + 1], e.pts[i + 3]) + e.w;
      for (let a = Math.floor(x0 / 16); a <= Math.floor(x1 / 16); a++) for (let b = Math.floor(z0 / 16); b <= Math.floor(z1 / 16); b++) {
        const k = key(a, b), l = grid.get(k);
        if (!l) grid.set(k, [e]);
        else if (!l.includes(e)) l.push(e);
      }
    }
  }
  /** The raised road nearest a point at this height: how far inside its edge (+) and its name. */
  const roadAt = (x: number, z: number, y: number) => {
    let best = -Infinity, road = '';
    for (const e of grid.get(key(Math.floor(x / 16), Math.floor(z / 16))) ?? []) {
      for (let i = 0; i + 3 < e.pts.length; i += 2) {
        const dx = e.pts[i + 2] - e.pts[i], dz = e.pts[i + 3] - e.pts[i + 1], t = Math.max(0, Math.min(1, ((x - e.pts[i]) * dx + (z - e.pts[i + 1]) * dz) / (dx * dx + dz * dz || 1)));
        if (Math.abs(e.y[i / 2] + (e.y[i / 2 + 1] - e.y[i / 2]) * t - y) > 1.2) continue;
        const d = e.w - Math.hypot(x - e.pts[i] - dx * t, z - e.pts[i + 1] - dz * t);
        if (d > best) { best = d; road = nameOf(e); }
      }
    }
    return { inside: best, road };
  };
  const cell = new Map<number, number[]>();
  const stack: number[] = [];
  let cells = 0;
  const visit = (i: number, j: number, y: number) => {
    const k = (i + 65536) * 131072 * 2 + (j + 131072), l = cell.get(k);
    if (l?.some((v) => Math.abs(v - y) < 0.7)) return;
    if (l) l.push(y);
    else cell.set(k, [y]);
    cells++;
    stack.push(i, j, y);
  };
  for (const e of mine) for (let d = 0.5; d < len(e); d += 2) {
    const p = spot(e, d, 0);
    if (p.y < 0.8) continue;
    const i = Math.round(p.x / G), j = Math.round(p.z / G);
    let s = -1;
    for (const y of surfaces(i * G, j * G)) if (y < p.y + 0.4 && y > s) s = y;
    if (s > p.y - 0.5) visit(i, j, s);
  }
  const open: { x: number; y: number; z: number; drop: number }[] = [];
  while (stack.length) {
    const y = stack.pop()!, j = stack.pop()!, i = stack.pop()!, x = i * G, z = j * G;
    for (const [a, b] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const X = x + a * G, Z = z + b * G;
      if (!inCity(X, Z) || !wanted.has(key(Math.floor(X / CELL), Math.floor(Z / CELL)))) continue;
      if (crosses(x, z, X, Z, y + BUMPER)) continue;
      let s = 0;
      for (const v of surfaces(X, Z)) if (v < y + 0.35 && v > s) s = v;
      if (s > y - 0.45) { if (s > 0.5) visit(i + a, j + b, s); }
      else if (y > MIN_H && y - s > 0.8) open.push({ x: X, y, z: Z, drop: y - s });
    }
  }
  // Neighbouring drops are one opening, as wide as they reach.
  const og = new Map<number, number[]>();
  open.forEach((o, i) => { const k = key(Math.floor(o.x / 2), Math.floor(o.z / 2)); og.set(k, [...(og.get(k) ?? []), i]); });
  const got = new Uint8Array(open.length);
  for (let s = 0; s < open.length; s++) {
    if (got[s]) continue;
    got[s] = 1;
    const list = [s];
    for (let q = 0; q < list.length; q++) {
      const o = open[list[q]], gi = Math.floor(o.x / 2), gj = Math.floor(o.z / 2);
      for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (const k of og.get(key(gi + a, gj + b)) ?? []) {
        if (!got[k] && Math.hypot(open[k].x - o.x, open[k].z - o.z) < 1.3 && Math.abs(open[k].y - o.y) < 1) { got[k] = 1; list.push(k); }
      }
    }
    const pts = list.map((k) => open[k]);
    let wide = 0;
    const far = (from: { x: number; z: number }) => pts.reduce((b, p) => (Math.hypot(p.x - from.x, p.z - from.z) > Math.hypot(b.x - from.x, b.z - from.z) ? p : b));
    const u = far(pts[0]), v = far(u);
    wide = Math.hypot(u.x - v.x, u.z - v.z) + G;
    // (One lone probe slipping between two triangles is no gap a car, or a wheel, could find.)
    if (wide < 0.9) continue;
    const m = pts[pts.length >> 1], r = roadAt(m.x, m.z, m.y);
    faults.push({ kind: r.inside > 0.6 ? 'hole' : 'open-side', x: m.x, y: m.y, z: m.z, road: r.road || '-', size: wide, note: `(drop ${Math.max(...pts.map((p) => p.drop)).toFixed(1)} m)` });
  }
  return { faults, probes, cells };
}
