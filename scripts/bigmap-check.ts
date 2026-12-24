/**
 * Checks the big map's pure logic against the built maps: PIN code typing and lookup, the PINs
 * in each manifest, where each map sits on the stitched map of Delhi (against the seams' own
 * offsets), the screen ↔ map maths and hit-testing.
 *
 * Run: node scripts/bigmap-check.ts
 */
import { readFileSync } from 'node:fs';
import { PINCODES, findPin, nearestPins, normalPin, pinProblem, pinSuggestions } from '../src/world/pincodes.ts';
import {
  apply, boundsIn, fit, gaps, geoOf, invert, pickHit, screenToWorld, toLatLon, worldToScreen, zoneAt, zoneToZone, zoomAbout,
  fmtDist, crossingsOf, nearestEdge, zonePath, viaCrossing, routeLeft, arrowOf, fromLatLon,
  type ManifestGeo, type View, type SeamLine, type Crossing,
} from '../src/ui/delhiMap.ts';
import { UNJOINED } from '../src/world/zones.ts';

let failed = 0, passed = 0;
const check = (ok: boolean, what: string) => {
  if (ok) passed++;
  else {
    failed++;
    console.log(`FAIL ${what}`);
  }
};
const near = (a: number, b: number, tol: number) => Math.abs(a - b) <= tol;

// --- PIN codes ------------------------------------------------------------------------------
check(normalPin('110006') === '110006', 'plain pin');
check(normalPin('110 006') === '110006', 'spaced pin');
check(normalPin('110-0061') === '110006', 'dashed, too long');
check(normalPin(' abc ') === '', 'no digits');
check(findPin('110 001')?.area === 'Connaught Place', 'find 110001');
check(findPin('11000') === null, 'five digits is not a pin');
check(findPin('110005') === null, 'unknown pin');
check(pinSuggestions('').length === PINCODES.length, 'empty → all');
const s1 = pinSuggestions('11001', 'lodhi');
check(s1.length > 0 && s1.every((p) => p.pin.startsWith('11001')), 'prefix filter');
check(s1[0]?.zone === 'lodhi', "this map's PINs first");
check(pinSuggestions('1100', 'south').findIndex((p) => p.zone !== 'south') === PINCODES.filter((p) => p.zone === 'south').length, 'all of this map before others');
check(pinSuggestions('1105').length === 0, 'no match');
check(pinProblem('110001') === null, 'known pin is fine');
check(/6-digit/.test(pinProblem('') ?? ''), 'empty input message');
check(/all 6 digits/.test(pinProblem('1100') ?? ''), 'short input message');
check(/starts 1109/.test(pinProblem('1109') ?? ''), 'impossible prefix message');
check(/110005 isn't in the game yet\. Try 110006 Chandni Chowk/.test(pinProblem('110005') ?? ''), `unknown pin message: ${pinProblem('110005')}`);
check(nearestPins('110012')[0].pin === '110011' || nearestPins('110012')[0].pin === '110013', 'nearest pin');
check(new Set(PINCODES.map((p) => p.pin)).size === PINCODES.length, 'pins unique');

// --- The built maps ---------------------------------------------------------------------------
interface Manifest extends ManifestGeo {
  pins?: { pin: string; area: string; x: number; z: number }[];
  spawns?: { name: string; x: number; z: number }[];
  links?: { zone: string; side: string; at: number; offset: [number, number] }[];
}
const ids = ['starter', 'central', 'lodhi', 'south'];
const man: Record<string, Manifest> = {};
for (const id of ids) man[id] = JSON.parse(readFileSync(new URL(`../public/maps/${id}/manifest.json`, import.meta.url), 'utf8'));
const geo = Object.fromEntries(ids.map((id) => [id, geoOf(id, man[id])]));
const inside = (b: number[], x: number, z: number) => x >= b[0] - 1 && x <= b[2] + 1 && z >= b[1] - 1 && z <= b[3] + 1;

for (const id of ids) {
  const m = man[id];
  check(!!m.pins?.length, `${id}: manifest has pins`);
  for (const p of m.pins ?? []) {
    const def = PINCODES.find((q) => q.pin === p.pin);
    check(def?.zone === id, `${id}: pin ${p.pin} is listed for this map (${def?.zone})`);
    check(inside(m.bounds, p.x, p.z), `${id}: pin ${p.pin} inside the map`);
    if (def) {
      // Placed by the build near the area's post office; same projection as the game's.
      const [lat, lon] = toLatLon(geo[id], p.x, p.z);
      const d = Math.hypot((lat - def.lat) * geo[id].mLat, (lon - def.lon) * geo[id].mLon);
      check(d < 1500, `${id}: pin ${p.pin} is ${d.toFixed(0)} m from its post office`);
    }
  }
  for (const def of PINCODES.filter((q) => q.zone === id)) check(!!m.pins?.some((p) => p.pin === def.pin), `${id}: manifest has ${def.pin}`);
  for (const s of m.spawns ?? []) check(inside(m.bounds, s.x, s.z), `${id}: spot ${s.name} inside`);
}

// Seams: our transform must match each link's own offset (neighbour + offset = this map).
for (const id of ids)
  for (const l of man[id].links ?? []) {
    const T = zoneToZone(geo[l.zone], geo[id]);
    check(near(T.bx, l.offset[0], 0.5) && near(T.bz, l.offset[1], 0.5), `${l.zone} → ${id}: offset ${T.bx.toFixed(2)},${T.bz.toFixed(2)} vs link ${l.offset}`);
    check(near(T.ax, 1, 1e-9) && near(T.az, 1, 1e-9), `${l.zone} → ${id}: joined maps share a scale`);
    // The two maps meet exactly on the seam line.
    const nb = boundsIn(T, man[l.zone].bounds);
    const edge = l.side === 'north' ? nb[1] : nb[3];
    check(near(edge, l.at, 0.5), `${l.zone} meets ${id} at z=${l.at} (got ${edge.toFixed(2)})`);
  }

// Every map placed round each map in turn: no overlaps, Hauz Khas in its own place to the south.
for (const cur of ids) {
  const placed = ids.map((id) => ({ id, bounds: boundsIn(zoneToZone(geo[id], geo[cur]), man[id].bounds) }));
  for (const a of placed)
    for (const b of placed) {
      if (a === b) continue;
      const ox = Math.min(a.bounds[2], b.bounds[2]) - Math.max(a.bounds[0], b.bounds[0]);
      const oz = Math.min(a.bounds[3], b.bounds[3]) - Math.max(a.bounds[1], b.bounds[1]);
      check(!(ox > 1 && oz > 1), `from ${cur}: ${a.id} and ${b.id} overlap`);
    }
  const gs = gaps(placed);
  const g = gs.find((x) => x.south === 'south');
  check(!!g && g.north === 'lodhi' && g.width > 1500 && g.width < 2100, `from ${cur}: gap south↔lodhi ${g?.width.toFixed(0)} m`);
  check(gs.length === 1, `from ${cur}: one unmapped gap (${gs.length})`);
  // Round trip through another map and back.
  for (const other of ids) {
    const T = zoneToZone(geo[other], geo[cur]), U = zoneToZone(geo[cur], geo[other]);
    const [x, z] = apply(U, ...apply(T, 123.4, -567.8));
    check(near(x, 123.4, 1e-6) && near(z, -567.8, 1e-6), `${other} ↔ ${cur} round trip`);
    const I = invert(T);
    check(near(I.bx, U.bx, 1e-6) && near(I.bz, U.bz, 1e-6), `${other} ↔ ${cur} inverse`);
  }
  // Each map's PIN points land inside that map's placed bounds (and nowhere else).
  for (const id of ids)
    for (const p of man[id].pins ?? []) {
      const [x, z] = apply(zoneToZone(geo[id], geo[cur]), p.x, p.z);
      check(zoneAt(placed, x, z)?.id === id, `from ${cur}: pin ${p.pin} is in ${id}`);
    }
}
// True places: Hauz Khas is south-west of Lodhi Road, Old Delhi north of Central.
{
  const T = zoneToZone(geo.south, geo.lodhi), U = zoneToZone(geo.starter, geo.central);
  check(T.bz < -3000, `south is south of lodhi (${T.bz.toFixed(0)})`);
  check(T.bx > 0, `south is west of lodhi (x grows west: ${T.bx.toFixed(0)})`);
  check(U.bz > 2500, `starter is north of central (${U.bz.toFixed(0)})`);
}

// --- Screen maths and hit-testing ---------------------------------------------------------------
{
  const v: View = { cx: 100, cz: -200, k: 0.5, w: 1600, h: 900 };
  const [sx, sy] = worldToScreen(v, 100, -200);
  check(sx === 800 && sy === 450, 'centre maps to the middle');
  const [ex] = worldToScreen(v, 0, -200);
  check(ex > 800, 'east (smaller x) is to the right');
  const [, ny] = worldToScreen(v, 100, 0);
  check(ny < 450, 'north (larger z) is up');
  const [wx, wz] = screenToWorld(v, 321, 654);
  const [bx, by] = worldToScreen(v, wx, wz);
  check(near(bx, 321, 1e-9) && near(by, 654, 1e-9), 'screen round trip');
  const c = zoomAbout(v, 300, 200, 2);
  const [px0, pz0] = screenToWorld(v, 300, 200);
  const [qx, qy] = worldToScreen({ ...v, ...c, k: 2 }, px0, pz0);
  check(near(qx, 300, 1e-9) && near(qy, 200, 1e-9), 'zoom keeps the point under the pointer');
  const all = boundsIn(zoneToZone(geo.south, geo.starter), man.south.bounds);
  const f = fit([all[0], all[1], man.starter.bounds[2], man.starter.bounds[3]], 1600, 900, 40);
  const fv: View = { cx: f.cx, cz: f.cz, k: f.k, w: 1600, h: 900 };
  const [l, t] = worldToScreen(fv, man.starter.bounds[2], man.starter.bounds[3]);
  const [r, b] = worldToScreen(fv, all[0], all[1]);
  check(l >= 39 && t >= 39 && r <= 1561 && b <= 861, `fit keeps all of Delhi on screen (${l.toFixed(0)},${t.toFixed(0)} – ${r.toFixed(0)},${b.toFixed(0)}) at ${f.k.toFixed(3)} px/m`);
  const hits = [{ x: 10, y: 10, r: 8, id: 'a' }, { x: 22, y: 10, r: 8, id: 'b' }];
  check(pickHit(hits, 15, 10)?.id === 'a', 'nearest of two overlapping targets');
  check(pickHit(hits, 18, 10)?.id === 'b', 'nearest of two (other side)');
  check(pickHit(hits, 10, 23) === null, 'outside radius + slop');
  check(pickHit(hits, 10, 21)?.id === 'a', 'inside slop');
  check(pickHit([], 0, 0) === null, 'no targets');
}

// --- Distances ------------------------------------------------------------------------------------
for (const [m, want] of [[4, '10 m'], [44, '40 m'], [850, '850 m'], [994, '990 m'], [995, '1.0 km'], [1234, '1.2 km'], [9949, '9.9 km'], [12345, '12 km'], [NaN, '–'], [-1, '–']] as const)
  check(fmtDist(m) === want, `fmtDist(${m}) = ${fmtDist(m)}, want ${want}`);
{
  const r = [0, 0, 0, 100, 50, 100];
  check(near(routeLeft(r, 0, 0), 150, 1e-9), 'route left from its start');
  check(near(routeLeft(r, 0, 60), 90, 1e-9), 'route left from halfway up the first leg');
  check(near(routeLeft(r, 3, 60), 93, 1e-9), 'route left from beside it (plus the gap)');
  check(near(routeLeft(r, 50, 100), 0, 1e-9), 'route left at its end');
}
check(arrowOf(0, 10) === '↑' && arrowOf(0, -10) === '↓' && arrowOf(-10, 0) === '→' && arrowOf(10, 0) === '←' && arrowOf(-10, 10) === '↗', 'compass arrows (x grows west)');

// --- Seams: the roads that carry on across them, edge guidance, the road between maps -----------
interface World { nodes: [number, number, number][]; edges: { a: number; b: number; r: number; n: string; p: number; c: string; o: number }[] }
const crossings: Record<string, Crossing[]> = {};
for (const id of ids) {
  const w = JSON.parse(readFileSync(new URL(`../public/maps/${id}/world.json`, import.meta.url), 'utf8')) as World;
  const deg = new Uint16Array(w.nodes.length);
  for (const e of w.edges) {
    deg[e.a]++;
    deg[e.b]++;
  }
  const ends = w.edges.filter((e) => !e.p && e.c !== 'footway').flatMap((e) => [e.a, e.b].filter((n) => deg[n] === 1).map((n) => ({ x: w.nodes[n][0], z: w.nodes[n][1], rank: e.r, name: e.n ?? '', out: !e.o || e.b === n })));
  crossings[id] = crossingsOf((man[id].links ?? []) as SeamLine[], ends);
}
const linksOf = (id: string) => (man[id].links ?? []).map((l) => l.zone);
for (const id of ids)
  for (const l of (man[id].links ?? []) as (SeamLine & { offset: [number, number] })[]) {
    const mine = crossings[id].filter((c) => c.zone === l.zone);
    const theirs = crossings[l.zone].filter((c) => c.zone === id);
    check(mine.length >= 4, `${id} → ${l.zone}: ${mine.length} road crossings`);
    check(mine.some((c) => c.rank >= 3), `${id} → ${l.zone}: a main road crosses`);
    check(mine.filter((c) => c.goal).length >= mine.length * 0.7, `${id} → ${l.zone}: routes can end on ${mine.filter((c) => c.goal).length}/${mine.length} crossings`);
    check(mine.every((c) => !c.goal || Math.hypot(c.goal.x - c.x, c.goal.z - c.z) < 45), `${id} → ${l.zone}: route ends at their crossings`);
    check(mine.every((c) => Math.abs(c.z - l.at) < 0.01 && c.x >= l.span[0] - 2 && c.x <= l.span[1] + 2), `${id} → ${l.zone}: crossings on the open seam`);
    // The same crossings seen from both maps (the build cuts the roads at the same line).
    const T = zoneToZone(geo[l.zone], geo[id]);
    const matched = theirs.filter((c) => {
      const [x, z] = apply(T, c.x, c.z);
      return mine.some((m) => Math.hypot(m.x - x, m.z - z) < 25);
    }).length;
    check(matched >= Math.min(mine.length, theirs.length) * 0.8, `${id} ↔ ${l.zone}: ${matched}/${theirs.length} crossings match`);
    check(new Set(mine.map((c) => Math.round(c.x / 40))).size >= mine.length * 0.6, `${id} → ${l.zone}: dual carriageways merged`);
  }
check(zonePath('starter', 'lodhi', linksOf).join() === 'starter,central,lodhi', `road starter → lodhi: ${zonePath('starter', 'lodhi', linksOf)}`);
check(zonePath('lodhi', 'starter', linksOf).join() === 'lodhi,central,starter', 'road lodhi → starter');
check(zonePath('central', 'central', linksOf).join() === 'central', 'road to itself');
check(zonePath('lodhi', 'south', linksOf).length === 0 && zonePath('south', 'starter', linksOf).length === 0, 'Hauz Khas is not joined by road');
{
  // A waypoint in Lodhi Road from Old Delhi: head for a crossing into Central Delhi, on the side
  // towards it; from Central Delhi, into Lodhi Road.
  const tgt = apply(zoneToZone(geo.lodhi, geo.starter), 0, 0);
  const c = viaCrossing(crossings.starter, 'central', 0, 0, ...tgt);
  check(c?.zone === 'central' && c.z < 0, `via from starter: ${c?.zone} at ${c?.x.toFixed(0)},${c?.z.toFixed(0)}`);
  const t2 = apply(zoneToZone(geo.lodhi, geo.central), 0, 0);
  const c2 = viaCrossing(crossings.central, 'lodhi', 0, 1500, ...t2);
  check(c2?.zone === 'lodhi', `via from central: ${c2?.zone}`);
  check(viaCrossing(crossings.central, 'south', 0, 0, 0, -5000) === null, 'no crossing into an unjoined map');
  // Big roads win over a gali the same distance away.
  const pick = viaCrossing([{ zone: 'a', x: 0, z: 0, rank: 0, name: '' }, { zone: 'a', x: 10, z: 0, rank: 4, name: 'Big' }], null, 5, 100, 5, -100);
  check(pick?.name === 'Big', 'main road preferred');
}
{
  const b = man.central.bounds, ls = (man.central.links ?? []) as SeamLine[];
  const south = ls.find((l) => l.side === 'south')!;
  const e1 = nearestEdge(b, ls, (south.span[0] + south.span[1]) / 2, b[1] + 50);
  check(e1.side === 'south' && near(e1.dist, 50, 1e-6) && e1.open?.zone === 'lodhi', 'near the open seam to lodhi');
  const e2 = nearestEdge(b, ls, south.span[1] + 200, b[1] + 30);
  check(e2.side === 'south' && !e2.open, 'beside the seam: wall');
  const e3 = nearestEdge(b, ls, b[0] + 20, 0);
  check(e3.side === 'east' && near(e3.dist, 20, 1e-6) && !e3.open, 'east wall (smaller x)');
  const e4 = nearestEdge(b, ls, b[2] - 5, 0);
  check(e4.side === 'west' && near(e4.dist, 5, 1e-6), 'west wall');
}
// Unjoined maps the wall boards name: really on that side, and really not joined by road.
for (const [id, sides] of Object.entries(UNJOINED))
  for (const [side, other] of Object.entries(sides)) {
    const ob = boundsIn(zoneToZone(geo[other!], geo[id]), man[other!].bounds), b = man[id].bounds;
    const ok = side === 'south' ? ob[3] <= b[1] + 1 : side === 'north' ? ob[1] >= b[3] - 1 : side === 'east' ? ob[2] <= b[0] + 1 : ob[0] >= b[2] - 1;
    check(ok, `${other} lies ${side} of ${id}`);
    check(zonePath(id, other!, linksOf).length === 0, `${other} is not joined to ${id}`);
  }
// The roads between the maps: present, in Delhi, and filling the gap from Lodhi Road to Hauz Khas.
{
  const j = JSON.parse(readFileSync(new URL('../public/maps/delhi-roads.json', import.meta.url), 'utf8')) as { ways: [number, string, number[]][] };
  check(j.ways.length > 300, `${j.ways.length} roads between the maps`);
  const pts: [number, number][] = [];
  for (const [, , d] of j.ways) {
    let a = 0, o = 0;
    for (let i = 0; i < d.length; i += 2) {
      a += d[i];
      o += d[i + 1];
      pts.push([a / 1e5, o / 1e5]);
    }
  }
  check(pts.every(([la, lo]) => la > 28.5 && la < 28.7 && lo > 77.15 && lo < 77.3), 'roads inside Delhi');
  const placed = ids.map((id) => ({ id, bounds: boundsIn(zoneToZone(geo[id], geo.lodhi), man[id].bounds) }));
  const g = gaps(placed).find((x) => x.south === 'south')!;
  const inGap = pts.filter(([la, lo]) => {
    const [, z] = fromLatLon(geo.lodhi, la, lo);
    return z > g.z0 && z < g.z1;
  }).length;
  check(inGap > 200, `${inGap} road points in the gap south of Lodhi Road`);
  check(j.ways.some(([r, n]) => r >= 3 && /Aurobindo/i.test(n)), 'Aurobindo Marg is among them');
}

console.log(`${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
