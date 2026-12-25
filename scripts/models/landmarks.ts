/**
 * Builds each monument on its own, from its OpenStreetMap footprint, with the same code the map build
 * uses (scripts/map/landmarks*.ts), and writes the triangles to a JSON file for scripts/models/export.ts.
 *
 *   node scripts/models/landmarks.ts OUT.json
 *
 * Every monument ends up with its footprint's middle at the origin and its front turned to +z.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { type P, Projection, add, centroid, cleanRing, dist, dot, norm, obb, perp, positive, scale, sub } from '../map/geo.ts';
import { TileWorld } from '../map/mesh.ts';
import { emitCanopy, emitGate, emitIndiaGate, emitJamaMasjid, emitMughalTomb, emitWallLine } from '../map/landmarks.ts';
import { emitHeritage } from '../map/landmarks-heritage.ts';
import { markSkyline } from '../map/landmarks-kit.ts';
import { ZONES } from '../map/zones.ts';

type LL = { lat: number; lon: number } | null;
interface Way { type: 'way'; id: number; nodes: number[]; geometry: LL[]; tags: Record<string, string> }
interface Rel { type: 'relation'; id: number; tags: Record<string, string>; members: { type: string; role: string; geometry?: LL[] }[] }
interface Out { id: string; meshes: { mat: number; pos: number[]; nrm: number[]; uv: number[]; col: number[]; idx: number[] }[]; props: { kind: number; data: number[] }[] }

const out: Out[] = [];
const compass = { east: [-1, 0], west: [1, 0], north: [0, 1], south: [0, -1] } as Record<string, P>;
const nameOf = (t: Record<string, string>) => t['name:en'] ?? t.name ?? '';

function load(zone: string) {
  const z = ZONES[zone], proj = new Projection(z.origin[0], z.origin[1], z.scaleLat);
  const all = (JSON.parse(readFileSync(`data/osm/${zone}.json`, 'utf8')) as { elements: (Way | Rel)[] }).elements;
  const pts = (g: LL[]) => g.filter((q): q is { lat: number; lon: number } => !!q).map((q) => proj.project(q.lat, q.lon));
  const ways = all.filter((e): e is Way => e.type === 'way' && !!e.tags && !!e.geometry), rels = all.filter((e): e is Rel => e.type === 'relation' && !!e.tags);
  return { proj, ways, rels, pts, ring: (w: Way) => pts(w.geometry), closed: (w: Way) => w.nodes.length >= 4 && w.nodes[0] === w.nodes[w.nodes.length - 1] };
}

/** Runs a builder in an empty world and keeps what it made, moved to `c` and turned so that `front` is +z. */
function take(id: string, c: P, front: P, build: (w: TileWorld) => void) {
  const w = new TileWorld(1e6, -5e5, -5e5);
  build(w);
  const f = norm(front), turn = (x: number, z: number): P => [x * f[1] - z * f[0], x * f[0] + z * f[1]];
  const o: Out = { id, meshes: [], props: [] };
  for (const t of w.tiles.values()) {
    for (const [mat, m] of t.meshes) {
      const pos: number[] = [], nrm: number[] = [];
      for (let i = 0; i < m.pos.length; i += 3) {
        const p = turn(m.pos[i] - c[0], m.pos[i + 2] - c[1]), n = turn(m.nrm[i], m.nrm[i + 2]);
        pos.push(p[0], m.pos[i + 1], p[1]);
        nrm.push(n[0], m.nrm[i + 1], n[1]);
      }
      o.meshes.push({ mat, pos, nrm, uv: m.uv, col: m.col, idx: m.idx });
    }
    for (const [kind, list] of t.props) {
      const data = list.slice(), a = Math.atan2(f[0], f[1]);
      for (let i = 0; i < data.length; i += 8) {
        const p = turn(data[i] - c[0], data[i + 2] - c[1]);
        (data[i] = p[0]), (data[i + 2] = p[1]), (data[i + 3] -= a);
      }
      o.props.push({ kind, data });
    }
  }
  if (!o.meshes.length) throw new Error(`${id}: nothing was built`);
  out.push(o);
}

/** The footprint's own axis nearest to a direction. */
function axis(ring: P[], toward: P) {
  const { u } = obb(ring);
  return [u, perp(u), scale(u, -1), scale(perp(u), -1)].reduce((a, b) => (dot(b, toward) > dot(a, toward) ? b : a));
}

// (The builders print a report.)
const log = console.log;
console.log = () => {};

// ---- Old Delhi ----
{
  const Z = load('starter'), gate = (re: RegExp) => Z.ways.find((w) => Z.closed(w) && w.tags.building && w.tags.historic && re.test(nameOf(w.tags)));
  const masjid = Z.rels.find((r) => r.tags.building && /Jama Masjid/i.test(`${nameOf(r.tags)} ${r.tags.name ?? ''}`))!;
  const fort = Z.ways.concat(Z.rels as never).find((w) => /^Red Fort$/i.test(nameOf(w.tags)));
  const fortC = fort && 'geometry' in fort ? centroid(positive(Z.ring(fort))) : Z.proj.project(28.6562, 77.241);
  const city = centroid(positive(longest(masjid, Z.pts)));
  for (const [id, re, H, from] of [['lahori-gate', /^Lahori Gate$/i, 26, fortC], ['ajmeri-gate', /^Ajmeri Gate$/i, 16, city], ['turkman-gate', /^Turkman Gate$/i, 16, city], ['delhi-gate', /^Delhi Gate$/i, 16, city]] as const) {
    const w = gate(re);
    if (!w) { log(`(no footprint for ${id})`); continue; }
    const r = Z.ring(w), c = centroid(positive(r)), outward = norm(sub(c, from));
    take(id, c, axis(positive(cleanRing(r)), outward), (world) => emitGate(world, r, outward, H));
  }
  const outer = longest(masjid, Z.pts);
  take('jama-masjid', centroid(positive(outer)), axis(positive(cleanRing(outer)), compass.east), (w) => emitJamaMasjid(w, outer));
  take('red-fort-wall', [0, 0], [0, 1], (w) => emitWallLine(w, [[-24, 0], [24, 0]], 4.5, 18));
}

function longest(r: Rel, pts: (g: LL[]) => P[]) {
  // The outline may be cut into several ways: join them end to end.
  const parts = r.members.filter((m) => m.type === 'way' && m.role === 'outer' && m.geometry).map((m) => pts(m.geometry!));
  let cur = parts.shift()!;
  for (let i = 0; i < parts.length; ) {
    const e = cur[cur.length - 1], p = parts[i];
    if (dist(e, p[0]) < 0.05) cur = cur.concat(p.slice(1));
    else if (dist(e, p[p.length - 1]) < 0.05) cur = cur.concat(p.slice().reverse().slice(1));
    else { i++; continue; }
    parts.splice(i, 1);
    i = 0;
  }
  return cur;
}

// ---- Central Delhi ----
{
  const { proj } = load('central'), c = proj.project(28.61294, 77.22951), east = norm(sub(proj.project(28.61294, 77.23951), c));
  take('india-gate', c, scale(east, -1), (w) => emitIndiaGate(w, c, east));
  const k = add(c, scale(east, 150));
  take('india-gate-canopy', k, scale(east, -1), (w) => emitCanopy(w, k));
}
{
  const Z = load('lodhi'), w = Z.ways.find((q) => /^Humayun.?s Tomb$/i.test(q.tags.name ?? '') && q.tags.building && Z.closed(q))!, r = positive(cleanRing(Z.ring(w)));
  take('humayuns-tomb', centroid(r), axis(r, compass.west), (q) => emitMughalTomb(q, r));
}

// ---- The rest go through emitHeritage, one name at a time ----
const HERITAGE: [string, string, RegExp, string][] = [
  ['starter', 'gurdwara-sis-ganj', /^Gurdwara Sis Ganj Sahib$/i, 'south'],
  ['central', 'gurdwara-bangla-sahib', /^Gurdwara Bangla Sahib|^Gurudwara Bangla Sahib/i, 'east'],
  ['central', 'samrat-yantra', /^Samrat Yantra$/i, 'west'],
  ['central', 'ram-yantra', /^Ram Yantra$/i, 'south'],
  ['central', 'jai-prakash-yantra', /^Jai Prakash Yantra$/i, 'south'],
  ['central', 'misra-yantra', /^Misra Yantra$/i, 'west'],
  ['lodhi', 'muhammad-shah-tomb', /^Tomb of Muhammad Shah/i, 'south'],
  ['lodhi', 'sikandar-lodi-tomb', /^Tomb of Sikandar Lodh?i$/i, 'south'],
  ['lodhi', 'isa-khan-tomb', /^Isa Khan.?s Tomb$/i, 'south'],
  ['lodhi', 'sabz-burj', /^Sabz Burj$/i, 'south'],
  ['lodhi', 'shisha-gumbad', /^Shi?sh[a]? Gumbad$/i, 'south'],
  ['lodhi', 'bara-gumbad', /^Bara Gumbad$/i, 'south'],
  ['starter', 'fatehpuri-masjid', /^Fatehpuri Masjid$/i, 'east'],
  ['central', 'war-memorial', /^National War Memorial$/i, 'west'],
  ['central', 'old-parliament', /^Old Parliament House$/i, 'east'],
  ['central', 'new-parliament', /^New Parliament House$/i, 'east'],
  ['south', 'firoz-shah-tomb', /^Feroz Shah Tughlaq.?s Tomb$/i, 'south'],
  ['south', 'hauz-khas-madrasa', /^Hauz Khas Madrasa (West|North) Wing$/i, 'east'],
];
const is = (w: Way, re: RegExp) => re.test(nameOf(w.tags)) || re.test(w.tags.name ?? '');
for (const zone of ['starter', 'central', 'lodhi', 'south']) {
  const Z = load(zone), mine = HERITAGE.filter((h) => h[0] === zone);
  const edges = Z.ways.filter((w) => w.tags.highway && w.tags.name).map((w) => ({ pts: Z.ring(w), spec: { name: nameOf(w.tags), halfW: 5 } }));
  for (const [, id, re, side] of mine) {
    const rel = Z.rels.find((r) => r.tags.building && is(r as never, re));
    const found = Z.ways.filter((w) => Z.closed(w) && is(w, re) && !w.tags.highway);
    // (A building with a courtyard is a relation: its outline stands in for a way.)
    if (!found.length && rel) found.push({ type: 'way', id: rel.id, nodes: [1, 2, 3, 1], geometry: [], tags: rel.tags, outline: longest(rel, Z.pts) } as never);
    if (!found.length) { log(`(no footprint for ${id})`); continue; }
    // (Jantar Mantar's Ram and Jai Prakash Yantras are pairs; the madrasa's two wings belong together.)
    const only = id === 'hauz-khas-madrasa' ? found : found.slice(0, 1);
    const ways = Z.ways.filter((w) => w.tags.name !== 'Inner Circle').concat(only.filter((w) => 'outline' in w)).filter((w) => only.includes(w) || !HERITAGE.some((h) => is(w, h[2])));
    const ring = (w: Way): P[] => (w as { outline?: P[] }).outline ?? Z.ring(w);
    const rings = only.map((w) => positive(cleanRing(ring(w)))), c = centroid(rings.length > 1 ? positive(cleanRing(rings.flat())) : rings[0]);
    take(id, c, axis(rings[0], compass[side]), (world) => {
      const sky = new TileWorld(1e6, -5e5, -5e5);
      markSkyline(sky);
      emitHeritage({ zone, world, sky, ways, ring, closed: Z.closed, net: { edges, grid: { nearest: () => null } }, occ: { markPoly() {} }, beyondSeam: () => false });
    });
  }
}
// ---- One block of Connaught Place with its colonnade round the Inner Circle ----
{
  const Z = load('central'), circle = Z.ways.find((w) => w.tags.highway && w.tags.name === 'Inner Circle');
  if (circle) {
    const r = Z.ring(circle), mid = (k: 0 | 1) => (Math.min(...r.map((p) => p[k])) + Math.max(...r.map((p) => p[k]))) / 2, c: P = [mid(0), mid(1)];
    take('connaught-place', c, [0, 1], (world) => {
      const sky = new TileWorld(1e6, -5e5, -5e5);
      emitHeritage({ zone: 'central', world, sky, ways: Z.ways.filter((w) => w === circle || (w.tags.building && !HERITAGE.some((h) => is(w, h[2])))), rels: Z.rels.filter((r) => r.tags.building && !HERITAGE.some((h) => is(r as never, h[2]))), assemble: ((r: Rel) => [longest(r, Z.pts)]) as never, ring: Z.ring, closed: Z.closed, net: { edges: [], grid: { nearest: () => null } }, occ: { markPoly() {} }, beyondSeam: () => false });
    });
  }
}
console.log = log;
writeFileSync(process.argv[2], JSON.stringify(out, (_, v) => (typeof v === 'number' ? Math.round(v * 1e5) / 1e5 : v)));
console.log(`${out.length} monuments: ${out.map((o) => `${o.id} ${Math.round(o.meshes.reduce((a, m) => a + m.idx.length / 3, 0))}`).join(', ')}`);
