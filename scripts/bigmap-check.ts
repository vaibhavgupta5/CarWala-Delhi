/**
 * Checks the map screen's logic on the built city: the screen ↔ map maths and hit-testing, the
 * tile levels and their memory, the list of places by area, the search box, and which names fit.
 *
 * Run: node scripts/bigmap-check.ts
 */
import { existsSync, readFileSync } from 'node:fs';
import type { Findable, Spot, View } from '../src/ui/delhiMap.ts';
// (The game's own files leave the .ts out of their imports; this lets node find them.)
await import('./traffic-sim-hooks.mjs');
const {
  AREA_COLOUR, Declutter, findAll, fit, fmtDist, notBuilt, openSpace, pickHit, placeGroups, plain, routeLeft, screenToWorld, spotArea, squareOf, streetLabels, STREET_K, toRect, worldToScreen, zoomAbout,
} = await import('../src/ui/delhiMap.ts');
const { MapTiles, RADAR_LEVEL, SCALE, sourceOf } = await import('../src/ui/MapTiles.ts');
const { indexed, paint } = await import('../src/ui/mapPaint.ts');
const { RoadGraph } = await import('../src/world/delhi/RoadGraph.ts');
const { AREAS, areaAt, areaRect, toWorld } = await import('../src/world/zones.ts');
const { DROP, settleSpots, startNear } = await import('../src/world/spots.ts');

let failed = 0, passed = 0;
const check = (ok: boolean, what: string) => {
  if (ok) passed++;
  else {
    failed++;
    console.log(`FAIL ${what}`);
  }
};
const near = (a: number, b: number, tol: number) => Math.abs(a - b) <= tol;

// --- Screen and map ---------------------------------------------------------------------------
const v: View = { cx: 1200, cz: -800, k: 0.4, w: 1366, h: 768 };
for (const [x, z] of [[0, 0], [-7000, 6900], [11700, -7200]]) {
  const [sx, sy] = worldToScreen(v, x, z), [bx, bz] = screenToWorld(v, sx, sy);
  check(near(bx, x, 1e-6) && near(bz, z, 1e-6), `there and back: ${x}, ${z}`);
}
check(worldToScreen(v, 1300, -800)[0] < 683, 'west is left');
check(worldToScreen(v, 1200, -700)[1] < 384, 'north is up');
{
  const [x, z] = screenToWorld(v, 200, 600), c = zoomAbout(v, 200, 600, 1.7);
  const [sx, sy] = worldToScreen({ ...v, ...c, k: 1.7 }, x, z);
  check(near(sx, 200, 1e-6) && near(sy, 600, 1e-6), 'zooming keeps the place under the pointer');
}
check(pickHit([{ x: 10, y: 10, r: 8 }, { x: 20, y: 10, r: 8 }], 17, 10)?.x === 20, 'the nearest marker wins');
check(pickHit([{ x: 10, y: 10, r: 8 }], 40, 10) === null, 'nothing near');
check(fmtDist(43) === '40 m' && fmtDist(1240) === '1.2 km' && fmtDist(12400) === '12 km', `distances: ${fmtDist(43)}, ${fmtDist(1240)}, ${fmtDist(12400)}`);
check(near(routeLeft([0, 0, 100, 0, 100, 100], 50, 0), 150, 1), 'route left');

// --- The city -----------------------------------------------------------------------------------
const dir = new URL('../public/maps/delhi/', import.meta.url);
if (!existsSync(dir)) {
  console.log('public/maps/delhi is not built: run scripts/map/merge.ts first.');
  process.exit(1);
}
const manifest = JSON.parse(readFileSync(new URL('manifest.json', dir), 'utf8')) as { bounds: [number, number, number, number]; spawns: Spot[] };
const graph = new RoadGraph(JSON.parse(readFileSync(new URL('world.json', dir), 'utf8')));
const spots = manifest.spawns;
const built = AREAS.filter((a) => spots.some((s) => spotArea(s) === a.id));
console.log(`${graph.edges.length} roads, ${graph.buildingCounts.length} buildings, ${spots.length} places in ${built.length} of ${AREAS.length} areas`);
if (built.length < AREAS.length) console.log(`Not built yet: ${AREAS.filter((a) => !built.includes(a)).map((a) => a.name).join(', ')}`);

for (const a of AREAS) check(/^#[0-9a-f]{6}$/.test(AREA_COLOUR[a.id] ?? ''), `${a.id} has a colour`);
for (const s of spots) {
  const area = areaAt(s.x, s.z).id;
  check(!s.area || s.area === area, `${s.name} is filed under ${s.area} but stands in ${area}`);
}
// Whole city on screen, at every size it must work at.
for (const [w, h, panel] of [[1366, 768, 284], [1920, 1080, 284], [1100, 620, 284], [844, 390, 236]]) {
  const q = squareOf(graph.bounds), f = fit(q, w - panel, h, Math.min(24, h * 0.04)), view: View = { ...f, w: w - panel, h };
  const [x0, y0] = worldToScreen(view, q[2], q[3]), [x1, y1] = worldToScreen(view, q[0], q[1]);
  check(x0 >= 0 && y0 >= 0 && x1 <= view.w && y1 <= h, `the whole city fits ${w}×${h}`);
  check(Math.abs(x1 - x0 - (y1 - y0)) < 0.01, `the map is a square at ${w}×${h}`);
}

// The square holds every area, and "Not built yet" is written where nothing is.
{
  const q = squareOf(graph.bounds), land = AREAS.map((a) => areaRect(a.id)), o = openSpace(q, land);
  for (const [i, b] of land.entries()) check(b[0] >= q[0] - 80 && b[1] >= q[1] - 80 && b[2] <= q[2] + 80 && b[3] <= q[3] + 80, `${AREAS[i].id} is inside the square`);
  check(o.r > 1000 && land.every((b) => o.x < b[0] || o.x > b[2] || o.z < b[1] || o.z > b[3]), 'the open space is clear of the city');
}

// --- Picture tiles --------------------------------------------------------------------------------
// (No worker or canvas here: a stand-in that only counts the pictures asked for.)
const jobs: { key: string; w: number; h: number; scale: number }[] = [];
let answer: ((e: { data: unknown }) => void) | null = null;
Object.assign(globalThis, {
  OffscreenCanvas: class { transferToImageBitmap() {} },
  Worker: class {
    onmessage: ((e: { data: unknown }) => void) | null = null;
    postMessage(m: { key?: string; w: number; h: number; scale: number }) {
      answer = this.onmessage;
      if (m.key) jobs.push(m as (typeof jobs)[number]);
    }
  },
});
const tiles = new MapTiles(graph, [graph.bounds]);
const g = { drawImage() {} } as unknown as CanvasRenderingContext2D;
let most = 0, painted = 0, asleep = 0;
const settle = (draw: () => void) => {
  for (let i = 0; i < 400; i++) {
    tiles.begin();
    draw();
    const waiting = jobs.splice(0);
    check(waiting.length <= 3, 'at most three pictures are painted at once');
    for (const j of waiting) {
      painted++;
      answer!({ data: { key: j.key, picture: { width: j.w, height: j.h, close() {} } } });
    }
    most = Math.max(most, tiles.bytes);
    asleep = waiting.length ? 0 : asleep + 1;
    if (asleep > 4) return true;
  }
  return false;
};
settle(() => {});
check(tiles.ready, 'the whole-city picture comes first');
const span = [graph.bounds[2] - graph.bounds[0], graph.bounds[3] - graph.bounds[1]];
// The radar, driving across the city, then the big map zooming in over several places.
for (let t = 0; t <= 1; t += 0.05) check(settle(() => tiles.draw(g, RADAR_LEVEL, t * span[0] * SCALE, t * span[1] * SCALE, 400, 400, 1)), 'radar tiles settle');
for (const [W, H, dpr] of [[1366, 768, 1], [1920, 1080, 1], [844, 390, 2], [1920, 1080, 2]])
  for (const k of [0.05, 0.1, 0.2, 0.4, 0.8, 1.6, 3.8]) for (const t of [0.2, 0.5, 0.8]) {
    const level = tiles.levelFor(k * dpr, W * dpr, H * dpr);
    const w = (W / k) * SCALE, h = (H / k) * SCALE;
    check(settle(() => tiles.draw(g, level, t * span[0] * SCALE - w / 2, t * span[1] * SCALE - h / 2, w, h)), `the view at ${k} px/m on ${W}×${H}@${dpr} settles (no tile is dropped while it shows)`);
  }
check(most < 60e6, `map pictures stay under 60 MB (${(most / 1e6).toFixed(1)})`);
console.log(`${painted} pictures painted, at most ${(most / 1e6).toFixed(1)} MB held`);

// Every tile is painted without a fault, and shows roads where there are some.
{
  let strokes = 0;
  const ctx = new Proxy({}, { get: (_, p) => (p === 'stroke' ? () => void strokes++ : () => {}), set: () => true }) as CanvasRenderingContext2D;
  const src = indexed(sourceOf(graph, AREAS.map((a) => areaRect(a.id))));
  const cp = toWorld(28.6315, 77.2167);
  for (const scale of [0.1, 0.625, 1.25]) {
    strokes = 0;
    for (const _ of paint(ctx, src, cp.x + 200 / scale, cp.z + 200 / scale, scale, 400, 400));
    check(strokes > 20, `Connaught Place has streets at ${scale} px/m (${strokes} strokes)`);
  }
}

// --- The list ---------------------------------------------------------------------------------------
{
  const me = spots[0], groups = placeGroups(spots, me.x, me.z);
  check(groups[0].area.id === areaAt(me.x, me.z).id && groups[0].dist === 0, 'the area you are in comes first');
  check(groups.every((q, i) => !i || q.dist >= groups[i - 1].dist), 'areas by distance');
  check(groups.reduce((n, q) => n + q.main.length + q.more.length, 0) === spots.length, 'every place is listed once');
  check(groups.every((q) => q.main.length && q.main.length <= 6), 'an open area shows at most six places before "more"');
  check(groups.every((q) => q.main.every((r, i) => !i || r.dist >= q.main[i - 1].dist)), 'places by distance');
  for (const q of groups) {
    const first = spots.findIndex((s) => spotArea(s) === q.area.id);
    check(q.main.some((r) => r.i === first), `${q.area.name}: its best-known place is not behind "more"`);
  }
  check(toRect([0, 0, 10, 10], 13, 14) === 5 && toRect([0, 0, 10, 10], 5, 5) === 0, 'distance to an area');
}
// The search box: spots, areas, streets, stations and colonies, short names and slips of the finger.
{
  const all: Findable[] = [
    ...AREAS.map((a) => ({ kind: 'area' as const, name: a.name, sub: '', x: areaRect(a.id)[0], z: areaRect(a.id)[1], spot: -1, id: a.id, also: a.short.toLowerCase() })),
    ...spots.map((s, spot) => ({ kind: 'spot' as const, name: s.name, sub: '', x: s.x, z: s.z, spot })),
    ...[...new Set(graph.edges.map((e) => e.name).filter(Boolean))].map((name) => ({ kind: 'street' as const, name, sub: '', x: 0, z: 0, spot: -1 })),
    ...(JSON.parse(readFileSync(new URL('places.json', dir), 'utf8')) as [string, string, number, number][]).map(([name, sub, x, z]) => ({ kind: 'place' as const, name, sub, x, z, spot: -1 })),
  ];
  const find = (t: string) => findAll(all, t, 0, 0);
  for (const f of all) check(find(f.name).some((r) => plain(r.name) === plain(f.name)), `searching "${f.name}" finds it`);
  for (const [typed, want] of [['red', 'Red Fort'], ['cp', 'Connaught Place'], ['igi', 'Indira Gandhi'], ['t3', 'Terminal 3'], ['conaught', 'Connaught'], ['mahipal', 'Mahipalpur'], ['chandini chowk', 'Chandni Chowk'],
    ['airport', 'Indira Gandhi Airport'], ['vasant vihar', 'Vasant Vihar'], ['janpth', 'Janpath'], ['HAUZ KHAS', 'Hauz Khas'], ['lodi', 'Lodhi']] as const)
    check(!!find(typed)[0]?.name.startsWith(want), `"${typed}" finds ${want} first (${find(typed).slice(0, 3).map((r) => r.name).join(', ')})`);
  check(!find('  ').length && !find('zzzz').length, 'nothing typed, nothing found');
  check(find('a').length <= 12, 'a short list');
  check(notBuilt('noida') === 'Noida' && notBuilt('karol') === 'Karol Bagh' && notBuilt('dwarka') === 'Dwarka' && notBuilt('zzzz') === null, 'says what is not in the game');
  const t0 = performance.now();
  for (let i = 0; i < 20; i++) find('conaught plce');
  check((performance.now() - t0) / 20 < 12, `a search takes ${((performance.now() - t0) / 20).toFixed(1)} ms`);
  // Every one of them can be driven to.
  let far = 0;
  for (const f of all) {
    if (f.kind === 'area' || f.kind === 'street') continue;
    const s = startNear(graph, f.x, f.z);
    if (!s) far++;
    else {
      const n = graph.nearest(s.x, s.z, 12);
      check(!!n && Number.isFinite(s.yaw), `${f.name}: put down on a road`);
    }
  }
  check(far < 8, `${far} places without a road near them`);
}
// Put down on the road, not in the deck of a flyover.
{
  const at = { x: 0, y: 0, z: 0, dx: 0, dz: 0 }, list = spots.map((s) => ({ ...s })) as unknown as Parameters<typeof settleSpots>[0];
  settleSpots(list, graph, []);
  for (const s of list) {
    if (s.y < 2) continue;
    const n = graph.nearest(s.x, s.z, 15, (e) => e.ys.some((v) => v > 1));
    check(!!n && Math.abs(graph.sample(n.edge, n.s, at).y + DROP - s.y) < 0.05, `${s.name} starts on its road`);
  }
}

// --- Names that fit ---------------------------------------------------------------------------------
{
  const d = new Declutter();
  check(d.take(0, 0, 40, 16) && !d.take(30, 0, 40, 16) && d.take(41, 0, 40, 16), 'boxes that touch are fine, overlapping ones are not');
  check(d.take(159, 100, 20, 16) && !d.take(165, 100, 20, 16), 'across the edge of a cell');
  d.reset();
  check(d.take(30, 0, 40, 16), 'empty again');
  const labels = streetLabels(graph.edges);
  check(labels.length > 200, `street names (${labels.length})`);
  check(labels.every((l) => l.angle > -Math.PI / 2 - 1e-6 && l.angle <= Math.PI / 2 + 1e-6), 'no street name is upside down');
  check(labels.every((l, i) => !i || l.rank <= labels[i - 1].rank), 'main roads are named first');
  for (const k of [0.25, 0.8, 3]) {
    const t0 = performance.now();
    d.reset();
    const n = labels.filter((l) => k >= STREET_K[Math.min(5, Math.max(0, l.rank))] && d.take(-l.x * k, -l.z * k, l.name.length * 6, 14)).length;
    check(performance.now() - t0 < 60, `placing names takes ${(performance.now() - t0).toFixed(0)} ms at ${k} px/m`);
    check(n > 0, `some street names show at ${k} px/m`);
  }
}

console.log(`${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
