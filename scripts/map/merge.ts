/**
 * Puts the parts of Delhi (scripts/map/zones.ts, each built on its own) together into the one map
 * the game loads:
 *
 *   node scripts/map/merge.ts        -> public/maps/delhi/{manifest,world}.json
 *
 * Tiles stay where they are (public/maps/<part>/): the manifest lists each with the shift that
 * puts it in the city's frame (src/world/zones.ts WORLD), which the tile worker adds as it unpacks.
 * Roads the seams cut are tied together here: the two ends on a seam line become one node.
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import type { WorldJson } from '../../src/world/delhi/RoadGraph.ts';
import { AREAS, WORLD } from '../../src/world/zones.ts';
import { Projection } from './geo.ts';
import { SEAMS, ZONES } from './zones.ts';

const city = new Projection(WORLD.lat0, WORLD.lon0, WORLD.scaleLat);
const r1 = (v: number) => Math.round(v * 10) / 10, r2 = (v: number) => Math.round(v * 100) / 100;

interface Part {
  id: string;
  off: [number, number];
  m: any;
  w: WorldJson;
}
const parts: Part[] = [];
for (const a of AREAS) {
  const z = ZONES[a.id];
  let m, w;
  try {
    [m, w] = await Promise.all(['manifest', 'world'].map(async (f) => JSON.parse(await readFile(`public/maps/${a.id}/${f}.json`, 'utf8'))));
  } catch {
    console.warn(`${a.id}: not built, left out`);
    continue;
  }
  if (z.scaleLat !== WORLD.scaleLat) throw new Error(`${a.id}: scaleLat differs from the city's`);
  const [x, zz] = city.project(z.origin[0], z.origin[1]);
  parts.push({ id: a.id, off: [r2(x), r2(zz)], m, w });
}

// --- Roads ------------------------------------------------------------------------------
const nodes: WorldJson['nodes'] = [], edges: WorldJson['edges'] = [], areas: WorldJson['areas'] = [];
const places: WorldJson['places'] = [], rails: NonNullable<WorldJson['rails']> = [], stations: NonNullable<WorldJson['stations']> = [];
const counts: Buffer[] = [], heights: Buffer[] = [], coords: Int32Array[] = [];
let buildings = 0;
/** Where each part's nodes start. */
const base = new Map<string, number>();
for (const { id, off: [ox, oz], w } of parts) {
  const b = nodes.length;
  base.set(id, b);
  for (const [x, z, y] of w.nodes) nodes.push([r1(x + ox), r1(z + oz), y]);
  const shift = (pts: number[], round: (v: number) => number) => pts.map((v, i) => round(v + (i % 2 ? oz : ox)));
  for (const e of w.edges) edges.push({ ...e, a: e.a + b, b: e.b + b, pts: shift(e.pts, r1) });
  for (const a of w.areas) areas.push({ ...a, pts: shift(a.pts, Math.round) });
  for (const p of w.places) if (!places.some((q) => q.name === p.name && Math.hypot(q.x - p.x - ox, q.z - p.z - oz) < 700)) places.push({ ...p, x: Math.round(p.x + ox), z: Math.round(p.z + oz) });
  for (const r of w.rails ?? []) rails.push({ ...r, pts: shift(r.pts, r1) });
  for (const s of w.stations ?? []) if (!stations.some((q) => q.n === s.n && q.e === s.e && (!s.e || Math.hypot(q.x - s.x - ox, q.z - s.z - oz) < 30))) stations.push({ ...s, x: Math.round(s.x + ox), z: Math.round(s.z + oz) });
  const c = Buffer.from(w.buildings.counts, 'base64');
  counts.push(c);
  heights.push(Buffer.from(w.buildings.heights, 'base64').subarray(0, c.length));
  const raw = Buffer.from(w.buildings.coords, 'base64');
  const q = new Int16Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength));
  coords.push(Int32Array.from(q, (v, i) => v + Math.round((i % 2 ? oz : ox) * 4)));
  buildings += c.length;
}

// Ends on a seam line, matched across it: same spot (the two builds round to 0.1 m), same height.
const degree = new Map<number, number>();
for (const e of edges) for (const n of [e.a, e.b]) degree.set(n, (degree.get(n) ?? 0) + 1);
const partOf = (n: number) => {
  let p = parts[0].id;
  for (const [id, b] of base) if (n >= b) p = id;
  return p;
};
const into = new Map<number, number>();
let tied = 0, loose = 0;
const looseMain: string[] = [];
for (const s of SEAMS) {
  const across = 'lat' in s, [p, q] = across ? [s.north, s.south] : [s.east, s.west];
  if (!base.has(p) || !base.has(q)) continue;
  const k = across ? 1 : 0, at = across ? city.project(s.lat, 0)[1] : city.project(0, s.lon)[0];
  const ends = (id: string) => nodes.flatMap((n, i) => (Math.abs(n[k] - at) < 0.35 && degree.get(i) === 1 && !into.has(i) && partOf(i) === id ? [i] : []));
  const A = ends(p), B = new Set(ends(q));
  const pairs = A.flatMap((a) => [...B].map((b) => ({ a, b, d: Math.hypot(nodes[a][0] - nodes[b][0], nodes[a][1] - nodes[b][1]) + Math.abs(nodes[a][2] - nodes[b][2]) }))).filter((x) => x.d < 3).sort((x, y) => x.d - y.d);
  const done = new Set<number>();
  for (const { a, b } of pairs) {
    if (done.has(a) || done.has(b)) continue;
    done.add(a).add(b);
    into.set(b, a);
    tied++;
  }
  // A road that only touches the line: the other part's stops at its bend, not at an end.
  for (const [own, other] of [[A, q], [[...B], p]] as [number[], string][]) {
    for (const a of own) {
      if (done.has(a)) continue;
      const b = nodes.findIndex((n, i) => partOf(i) === other && !into.has(i) && degree.get(i)! > 1 && Math.hypot(n[0] - nodes[a][0], n[1] - nodes[a][1]) < 0.6 && Math.abs(n[2] - nodes[a][2]) < 0.2);
      if (b < 0) continue;
      done.add(a);
      into.set(a, b);
      tied++;
    }
  }
}
const rects = parts.map((p) => p.m.bounds.map((v: number, i: number) => r2(v + p.off[i % 2])) as [number, number, number, number]);
// What is left with a neighbour on the other side should have met something there (the rest is the city's edge).
const taken = new Set(into.values());
for (const m of SEAMS) {
  const across = 'lat' in m, [p, q] = across ? [m.north, m.south] : [m.east, m.west];
  if (!base.has(p) || !base.has(q)) continue;
  const k = across ? 1 : 0, at = across ? city.project(m.lat, 0)[1] : city.project(0, m.lon)[0];
  const span = (id: string) => { const r = rects[parts.findIndex((x) => x.id === id)]; return across ? [r[0], r[2]] : [r[1], r[3]]; };
  const [P, Q] = [span(p), span(q)], lo = Math.max(P[0], Q[0]), hi = Math.min(P[1], Q[1]);
  nodes.forEach((n, i) => {
    if (Math.abs(n[k] - at) > 0.35 || degree.get(i) !== 1 || into.has(i) || taken.has(i)) return;
    const o = n[1 - k];
    if (o < lo + 1 || o > hi - 1 || (partOf(i) !== p && partOf(i) !== q)) return;
    loose++;
    const e = edges.find((g) => g.a === i || g.b === i)!;
    if (e.r >= 3) looseMain.push(`${partOf(i)}: ${e.n || e.c} at ${n.map(Math.round)}`);
  });
}
for (const e of edges) {
  e.a = into.get(e.a) ?? e.a;
  e.b = into.get(e.b) ?? e.b;
}
// A road cut at a seam is one road again: join its two halves, so junctions are only where roads meet.
const at = new Map<number, number[]>();
edges.forEach((e, i) => { for (const n of [e.a, e.b]) at.set(n, [...(at.get(n) ?? []), i]); });
const gone = new Set<number>();
let joined = 0;
for (const n of into.values()) {
  const [i, j, more] = at.get(n) ?? [];
  if (i === undefined || j === undefined || more !== undefined || i === j || gone.has(i) || gone.has(j)) continue;
  const e = edges[i], f = edges[j];
  if (e.o !== f.o || e.c !== f.c || e.n !== f.n || Math.abs(e.w - f.w) > 0.6) continue;
  // e then f, both running the same way through n.
  const [x, y] = e.b === n && f.a === n ? [e, f] : f.b === n && e.a === n ? [f, e] : [null, null];
  if (!x || !y) continue;
  const k = x === e ? i : j, o = x === e ? j : i;
  edges[k] = { ...x, b: y.b, pts: [...x.pts, ...y.pts.slice(2)], y: [...x.y, ...y.y.slice(1)] };
  gone.add(o);
  const far = at.get(y.b)!;
  far[far.indexOf(o)] = k;
  joined++;
}
const keptEdges = edges.filter((_, i) => !gone.has(i));
// Whole roads are kept where they cross the city's edge, but the player can't get past the wall there.
const past = (x: number, z: number) => rects.every((r) => x < r[0] - 5 || x > r[2] + 5 || z < r[1] - 5 || z > r[3] + 5);
for (const e of keptEdges) {
  let n = 0;
  for (let i = 0; i < e.pts.length; i += 2) if (past(e.pts[i], e.pts[i + 1])) n++;
  if (n) e.x = n === e.pts.length / 2 ? 2 : 1;
}
// Drop the nodes nothing uses any more.
const used = new Map<number, number>(), keptNodes: WorldJson['nodes'] = [];
for (const e of keptEdges) for (const k of ['a', 'b'] as const) {
  if (!used.has(e[k])) {
    used.set(e[k], keptNodes.length);
    keptNodes.push(nodes[e[k]]);
  }
  e[k] = used.get(e[k])!;
}

// --- Railways: a line cut at a seam runs on -----------------------------------------------------
for (let grown = true; grown; ) {
  grown = false;
  for (let i = 0; i < rails.length && !grown; i++) for (let j = i + 1; j < rails.length && !grown; j++) {
    const a = rails[i], b = rails[j];
    if (a.m !== b.m || (a.n && b.n && a.n !== b.n) || a.y[0] < -5 !== b.y[0] < -5) continue;
    const ends = [[a.pts[0], a.pts[1]], a.pts.slice(-2), [b.pts[0], b.pts[1]], b.pts.slice(-2)];
    const near = (p: number, q: number) => Math.hypot(ends[p][0] - ends[q][0], ends[p][1] - ends[q][1]) < 1.5;
    const flip = (r: typeof a) => {
      const p: number[] = [];
      for (let k = r.pts.length - 2; k >= 0; k -= 2) p.push(r.pts[k], r.pts[k + 1]);
      r.pts = p;
      r.y = [...r.y].reverse();
    };
    if (near(0, 2)) flip(a);
    else if (near(0, 3)) { flip(a); flip(b); }
    else if (near(1, 3)) flip(b);
    else if (!near(1, 2)) continue;
    a.pts.push(...b.pts.slice(2));
    a.y.push(...b.y.slice(1));
    a.n ||= b.n;
    a.c ||= b.c;
    rails.splice(j, 1);
    grown = true;
  }
}

// --- Manifest ------------------------------------------------------------------------------
const TILE = 256;
const moved = <T extends { x: number; z: number }>(p: Part, l: T[] | undefined) => (l ?? []).map((s) => ({ ...s, x: r2(s.x + p.off[0]), z: r2(s.z + p.off[1]) }));
const bounds = [Math.min(...rects.map((r) => r[0])), Math.min(...rects.map((r) => r[1])), Math.max(...rects.map((r) => r[2])), Math.max(...rects.map((r) => r[3]))];
const names: { name: string; x: number; z: number; big: boolean }[] = [];
for (const p of parts) for (const a of moved(p, p.m.areas as typeof names)) if (!names.some((n) => n.name === a.name)) names.push({ ...a, x: Math.round(a.x), z: Math.round(a.z) });
const tileOf = (p: Part, x: number, z: number) => {
  // (In the part's own grid, which its boards were placed by.)
  const ix = Math.floor((x - p.m.origin[0]) / TILE), iz = Math.floor((z - p.m.origin[1]) / TILE);
  return p.m.tiles.find((t: { ix: number; iz: number }) => t.ix === ix && t.iz === iz)?.file as string | undefined;
};
const box = (p: Part, v: number[]) => [r2(v[0] + p.off[0]), v[1], r2(v[2] + p.off[1])];
const manifest = {
  version: 3, zone: WORLD.id, name: WORLD.name, tileSize: TILE, bounds, rects, lat0: WORLD.lat0, lon0: WORLD.lon0,
  groundSurface: parts[0].m.groundSurface, attribution: parts[0].m.attribution,
  parts: parts.map((p) => ({ id: p.id, offset: p.off })),
  spawns: parts.flatMap((p) => moved(p, p.m.spawns as { x: number; z: number; look?: [number, number] }[]).map((s) => ({ ...s, ...(s.look ? { look: [Math.round(s.look[0] + p.off[0]), Math.round(s.look[1] + p.off[1])] } : {}), area: p.id }))),
  // `at`: the shift into the city's frame.
  tiles: parts.flatMap((p) => p.m.tiles.map((t: any) => ({ file: `${p.id}/${t.file}`, at: p.off, min: box(p, t.min), max: box(p, t.max) }))),
  skyline: parts.flatMap((p) => (p.m.skyline ?? []).map((t: any) => ({ file: `${p.id}/${t.file}`, tile: `${p.id}/t_${t.ix}_${t.iz}.bin`, at: p.off }))),
  areas: names,
  signs: parts.flatMap((p) => (p.m.signs ?? []).map((s: any) => ({ ...s, x: r2(s.x + p.off[0]), z: r2(s.z + p.off[1]), tile: `${p.id}/${tileOf(p, s.x, s.z) ?? ''}` }))),
};
const b64 = (l: Buffer[]) => Buffer.concat(l).toString('base64');
const world = {
  version: 2, bounds, nodes: keptNodes, edges: keptEdges, areas, places, rails, stations,
  // Quarter metres; 32-bit, since the city is wider than 16 bits of them.
  buildings: { count: buildings, wide: 1, counts: b64(counts), heights: b64(heights), coords: b64(coords.map((c) => Buffer.from(c.buffer, c.byteOffset, c.byteLength))) },
};
await mkdir('public/maps/delhi', { recursive: true });
await writeFile('public/maps/delhi/manifest.json', JSON.stringify(manifest));
await writeFile('public/maps/delhi/world.json', JSON.stringify(world));
const km = keptEdges.reduce((s, e) => { let L = 0; for (let i = 2; i < e.pts.length; i += 2) L += Math.hypot(e.pts[i] - e.pts[i - 2], e.pts[i + 1] - e.pts[i - 1]); return s + L; }, 0) / 1000;
console.log(`Delhi: ${parts.map((p) => p.id).join(', ')}`);
console.log(`  ${((bounds[2] - bounds[0]) / 1000).toFixed(1)} x ${((bounds[3] - bounds[1]) / 1000).toFixed(1)} km, ${manifest.tiles.length} tiles, ${keptNodes.length} junctions, ${keptEdges.length} roads (${km.toFixed(0)} km), ${buildings} buildings, ${rails.length} rail lines, ${manifest.spawns.length} spots, ${manifest.signs.length} boards`);
console.log(`  seams: ${tied} roads tied (${joined} made one again), ${loose} left open`);
for (const l of looseMain) console.log(`    open main road, ${l}`);
