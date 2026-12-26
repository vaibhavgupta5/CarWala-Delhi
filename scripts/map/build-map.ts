/**
 * Offline map build: OSM extract -> 256 m tiles of render meshes + colliders.
 *
 *   node scripts/map/build-map.ts [zone]
 *
 * Reads data/osm/<zone>.json (see fetch-osm.ts), writes public/maps/<zone>/.
 */
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { type P, Projection, cleanRing, positive, signedArea, centroid, pointInPoly, dist, sub, norm, dot, at, mulberry32, add, scale } from './geo.ts';
import { TileWorld, MAT, SURF, setSeamClip, type ClipPlane } from './mesh.ts';
import { buildRoadNet, carriagewaysNear, emitRoads, type OsmWay, type Edge, ROAD_Y, PIERS, pierStats, parapetGaps, openDeck, elevAt, upkeep } from './roads.ts';
import { emitHighway } from './highway.ts';
import { Occupancy, emitBuilding, heightFor, infill, buildingStats, type BuildingDef } from './buildings.ts';
import { isGreen, isWater, isOpenArea, ground, emitWater, emitRailways, emitPlatform, emitWall, railStats } from './areas.ts';
import { emitFurniture } from './furniture.ts';
import { findRoundabouts, emitIslands, emitJunctions, emitMedianPlants } from './streets.ts';
import { emitTracks } from './tracks.ts';
import { footStats } from './roads.ts';
import { emitGate, emitWallPoly, emitWallLine, emitJamaMasjid, emitIndiaGate, emitCanopy, emitMughalTomb } from './landmarks.ts';
import { emitHeritage } from './landmarks-heritage.ts';
import { markSkyline, setLandmarkRoads } from './landmarks-kit.ts';
import { ZONES, seamsOf } from './zones.ts';
import { prepareAirport, emitAirport, landside, wellKept } from './airport.ts';
import { openFronts } from './airport-town.ts';

const zoneId = process.argv[2] ?? 'starter';
const zone = ZONES[zoneId];
if (!zone) throw new Error(`unknown zone ${zoneId}; known: ${Object.keys(ZONES).join(', ')}`);
const t0 = performance.now();

type Geo = { lat: number; lon: number } | null;
interface OsmNode { type: 'node'; id: number; lat: number; lon: number; tags?: Record<string, string> }
interface OsmRel { type: 'relation'; id: number; members: { type: string; role: string; geometry?: Geo[]; ref: number }[]; tags: Record<string, string> }
const osm = JSON.parse(await readFile(`data/osm/${zone.id}.json`, 'utf8')) as { elements: (OsmWay | OsmRel | OsmNode)[] };

const [south, west, north, east] = zone.bbox;
// What lies just past each seam, from the neighbour's extract.
const have = new Set(osm.elements.map((e) => `${e.type}/${e.id}`));
for (const m of seamsOf(zone.id)) {
  const box = [south - m.margin, west - m.margin, north + m.margin, east + m.margin];
  const inBox = (g: { lat: number; lon: number } | null | undefined) => !!g && g.lat > box[0] && g.lon > box[1] && g.lat < box[2] && g.lon < box[3];
  const other = JSON.parse(await readFile(`data/osm/${m.other}.json`, 'utf8')) as typeof osm;
  for (const e of other.elements) {
    const k = `${e.type}/${e.id}`;
    if (have.has(k)) continue;
    const near = e.type === 'node' ? inBox(e) : e.type === 'way' ? e.geometry?.some(inBox) : e.members?.some((q) => q.geometry?.some(inBox));
    if (!near) continue;
    have.add(k);
    osm.elements.push(e);
  }
}
const proj = new Projection(zone.origin[0], zone.origin[1], zone.scaleLat);
const pos = new Map<number, P>();
const ways: OsmWay[] = [];
const rels: OsmRel[] = [];
const tagged: OsmNode[] = [];
for (const e of osm.elements) {
  if (e.type === 'node') {
    if (e.tags) tagged.push(e);
  } else if (e.type === 'way') {
    if (!e.tags || !e.geometry) continue;
    e.nodes.forEach((id, i) => {
      const g = e.geometry[i];
      if (g) pos.set(id, proj.project(g.lat, g.lon));
    });
    ways.push(e);
  } else if (e.type === 'relation' && e.tags) rels.push(e);
}
// Station nodes fetched separately (scripts/map/fetch-stations.ts), if present.
try {
  const extra = JSON.parse(await readFile(`data/osm/${zone.id}.stations.json`, 'utf8')) as { elements: OsmNode[] };
  const seen = new Set(tagged.map((n) => n.id));
  for (const nd of extra.elements) if (nd.type === 'node' && nd.tags && !seen.has(nd.id)) tagged.push(nd);
} catch { /* optional */ }
const ring = (w: OsmWay): P[] => w.nodes.map((id) => pos.get(id)).filter((p): p is P => !!p);
const closed = (w: OsmWay) => w.nodes.length >= 4 && w.nodes[0] === w.nodes[w.nodes.length - 1];
/** Distance to the nearest main road, in a corridor part (see ZoneDef.corridor); 0 elsewhere. */
let mainRoadDist = (_p: P) => 0;
if (zone.corridor) {
  const MAIN = /^(motorway|trunk|primary|secondary)(_link)?$/, CELL = 200;
  const cells = new Map<string, [P, P][]>();
  for (const w of ways) {
    if (!MAIN.test(w.tags.highway ?? '')) continue;
    const pts = ring(w);
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1], b = pts[i];
      for (let gx = Math.floor((Math.min(a[0], b[0]) - CELL) / CELL); gx <= Math.floor((Math.max(a[0], b[0]) + CELL) / CELL); gx++)
        for (let gz = Math.floor((Math.min(a[1], b[1]) - CELL) / CELL); gz <= Math.floor((Math.max(a[1], b[1]) + CELL) / CELL); gz++) {
          const k = `${gx},${gz}`;
          if (!cells.has(k)) cells.set(k, []);
          cells.get(k)!.push([a, b]);
        }
    }
  }
  // (The streets of a neighbour carry on for a block across the line, rather than stop dead on it.)
  const lines = seamsOf(zone.id).map((m) => {
    const ns = m.side === 'north' || m.side === 'south', q = proj.project(ns ? m.deg : zone.origin[0], ns ? zone.origin[1] : m.deg);
    return { k: ns ? 1 : 0, at: q[ns ? 1 : 0] };
  });
  mainRoadDist = (p) => {
    let d = Infinity;
    for (const l of lines) d = Math.min(d, Math.abs(p[l.k] - l.at));
    for (const [a, b] of cells.get(`${Math.floor(p[0] / CELL)},${Math.floor(p[1] / CELL)}`) ?? []) {
      const ab = sub(b, a), t = Math.max(0, Math.min(1, dot(sub(p, a), ab) / (dot(ab, ab) || 1)));
      d = Math.min(d, dist(p, add(a, scale(ab, t))));
    }
    return d;
  };
  const far = zone.corridor.streets;
  const whole = (zone.corridor.whole ?? []).map(([s, w, n, e]) => [proj.project(s, w), proj.project(n, e)]);
  const keep = ways.filter((w) => {
    const h = w.tags.highway;
    if (!w.tags.building && (!h || MAIN.test(h))) return true;
    const pts = ring(w);
    if (whole.some(([a, b]) => pts.some((p) => p[0] > Math.min(a[0], b[0]) && p[0] < Math.max(a[0], b[0]) && p[1] > Math.min(a[1], b[1]) && p[1] < Math.max(a[1], b[1])))) return true;
    return w.tags.building ? pts.length > 0 && mainRoadDist(centroid(pts)) < far : pts.some((p) => mainRoadDist(p) < far);
  });
  ways.length = 0;
  for (const w of keep) ways.push(w);
}

/** Joins multipolygon member ways into closed rings. */
function assemble(r: OsmRel, role: string): P[][] {
  const parts = r.members.filter((m) => m.type === 'way' && m.role === role && m.geometry)
    .map((m) => m.geometry!.filter((g): g is { lat: number; lon: number } => !!g).map((g) => proj.project(g.lat, g.lon)));
  const rings: P[][] = [];
  while (parts.length) {
    let cur = parts.shift()!;
    let grown = true;
    while (grown && dist(cur[0], cur[cur.length - 1]) > 0.05) {
      grown = false;
      for (let i = 0; i < parts.length; i++) {
        const p = parts[i];
        const end = cur[cur.length - 1];
        if (dist(end, p[0]) < 0.05) cur = cur.concat(p.slice(1));
        else if (dist(end, p[p.length - 1]) < 0.05) cur = cur.concat(p.slice().reverse().slice(1));
        else continue;
        parts.splice(i, 1);
        grown = true;
        break;
      }
    }
    if (cur.length >= 4) rings.push(cur);
  }
  return rings;
}

// Map rectangle in local coordinates.
const c0 = proj.project(south, west), c1 = proj.project(north, east);
const minX = Math.min(c0[0], c1[0]), maxX = Math.max(c0[0], c1[0]);
const minZ = Math.min(c0[1], c1[1]), maxZ = Math.max(c0[1], c1[1]);
const TILE = 256;
// (Takes the airfield's own ways out of the street network, so before the roads are laid.)
const airfield = zone.id === 'airport' ? prepareAirport({ elements: osm.elements, ways, pos, proj, bounds: [minX, minZ, maxX, maxZ] }) : null;
const world = new TileWorld(TILE, minX, minZ);
world.nx = Math.ceil((maxX - minX) / TILE);
world.nz = Math.ceil((maxZ - minZ) / TILE);
// Monuments again, alone and render-only: the game keeps these loaded so they stay on the skyline
// from across the map (the full tiles only stream in near the car).
const sky = new TileWorld(TILE, minX, minZ);
/** Tall walls (fort, city and enclosure walls), for the start-point line-of-sight check. */
const wallSegs: { a: P; b: P; h: number }[] = [];
sky.nx = world.nx;
markSkyline(sky); // monuments build a simpler far copy into it
sky.nz = world.nz;
// --- Seams (drive-across borders, see SEAMS in zones.ts) ----------------------------------
// Roads, ground and street furniture are cut exactly at the line; a building or landmark goes
// whole to the zone holding its centre. The extract reaches a little past the line (fetchBox), so
// both sides build the roads and junctions there the same way.
const seams = seamsOf(zone.id).map((m) => {
  const other = ZONES[m.other];
  if (other.scaleLat === undefined || other.scaleLat !== zone.scaleLat) throw new Error(`seam ${zone.id}/${m.other}: parts must share scaleLat`);
  const across = m.side === 'south' || m.side === 'north';
  const at = across ? proj.project(m.deg, zone.origin[1])[1] : proj.project(zone.origin[0], m.deg)[0];
  // (+x is west: this part keeps the larger x of a seam on its east side.)
  return { other, side: m.side, at, plane: { axis: across ? 2 : 0, at, keep: m.side === 'south' || m.side === 'east' ? 1 : -1 } as ClipPlane };
});
const planes = seams.map((m) => m.plane);
/** Past one of this zone's seams (the neighbour's side of the line)? */
const beyondSeam = (p: P) => planes.some((pl) => (p[pl.axis >> 1] - pl.at) * pl.keep < 0);
for (const w of [world, sky]) {
  w.clip = planes;
  w.extraRows = (['south', 'north', 'east', 'west'] as const).map((d) => (seams.some((m) => m.side === d) ? 1 : 0)) as [number, number, number, number];
}
// Generated buildings keep 30 m inside the map edge, but only 3 m from a seam, so the streets
// stay built up right to the line.
// (The extract and bounds reach past a seam: the raster stops 1 m short of the line itself, so a
// generated building never straddles it and overlaps the neighbour's own generated ones.)
const edgeAt = (side: 'south' | 'north' | 'east' | 'west', bound: number) => {
  const m = seams.find((q) => q.side === side), low = side === 'south' || side === 'east';
  return m ? (low ? Math.max(bound + 3, m.at + 1) : Math.min(bound - 3, m.at - 1)) : low ? bound + 30 : bound - 30;
};
const occ = new Occupancy(edgeAt('east', minX), edgeAt('south', minZ), edgeAt('west', maxX), edgeAt('north', maxZ), 1.5);

// --- Roads -----------------------------------------------------------------
const net = buildRoadNet(ways, pos);
setLandmarkRoads(net); // monuments keep their colliders off the carriageways
const fronts = airfield && openFronts(net, airfield.fronts);
if (fronts) openDeck.at = fronts.open;
// The expressways, the airport's roads and the main roads out there are kept up; its villages' lanes aren't.
if (zone.id === 'airport' || zone.id === 'highway') upkeep.good = (e) => e.spec.rank >= 2 || (!!airfield && wellKept(e.pts[e.pts.length >> 1]));
emitRoads(world, net);
for (const e of net.edges) {
  // Carriageway, then each side's footpath separately (many roads have one on one side only).
  for (let i = 0; i < e.pts.length - 1; i++) {
    const a = e.pts[i], b = e.pts[i + 1];
    occ.markSegment(a, b, e.spec.halfW + 0.3);
    const d = norm(sub(b, a));
    const left: P = [-d[1], d[0]];
    for (const [side, sw] of [[1, e.spec.swL], [-1, e.spec.swR]] as const) {
      if (sw <= 0) continue;
      const o = side * (e.spec.halfW + sw / 2);
      occ.markSegment([a[0] + left[0] * o, a[1] + left[1] * o], [b[0] + left[0] * o, b[1] + left[1] * o], sw / 2 + 0.3);
    }
  }
}
for (const j of net.junctions) occ.markPoly(j.poly, 1);
// Roundabout islands (kept clear of generated buildings; dressed after the buildings are known).
const islands = findRoundabouts(ways, net, occ);

// --- Landmark context --------------------------------------------------------
const fortWay = ways.find((w) => w.tags.historic === 'castle' && /Red Fort|Lal Qila/i.test(w.tags.name ?? ''));
const fortPoly = fortWay ? ring(fortWay) : [];
const fortC = fortPoly.length ? centroid(positive(fortPoly)) : ([0, 0] as P);
const inFort = (p: P) => fortPoly.length > 2 && pointInPoly(p, fortPoly);
const masjidRel = rels.find((r) => r.tags.building === 'mosque' && /Jama Masjid/i.test(r.tags.name ?? ''));
const cityCentre: P = masjidRel ? centroid(assemble(masjidRel, 'outer')[0]) : [0, 0];

// --- Areas -----------------------------------------------------------------------
const areaPolys: { tags: Record<string, string>; rings: P[][] }[] = [];
for (const w of ways) if (closed(w) && !w.tags.building && !w.tags.highway) areaPolys.push({ tags: w.tags, rings: [ring(w)] });
for (const r of rels) if (r.tags.type === 'multipolygon' && !r.tags.building) areaPolys.push({ tags: r.tags, rings: assemble(r, 'outer') });
let greens = 0, waters = 0;
for (const a of areaPolys) {
  for (const rg of a.rings) {
    if (isOpenArea(a.tags)) occ.markPoly(rg, isWater(a.tags) ? 3 : 0.5);
    if (isWater(a.tags)) { emitWater(world, rg, net); waters++; }
    else if (isGreen(a.tags) || a.tags.historic === 'castle') { ground(world, rg, 0.015, MAT.grass, 1 / 6, SURF.dirt); greens++; }
  }
}
const railLines: { name: string; metro: boolean; colour: string; pts: P[]; y: number[] }[] = [];
const rails = emitRailways(world, ways, pos, occ, net, railLines);
// Underground metro lines (not drawn in the world, but shown on the map and ridden from stations).
for (const w of ways) {
  if (w.tags.railway !== 'subway' || w.tags.tunnel !== 'yes') continue;
  const pts = ring(w);
  if (pts.length >= 2) railLines.push({ name: w.tags.name ?? '', metro: true, colour: w.tags.colour ?? '', pts, y: pts.map(() => -12) });
}
let platforms = 0;
for (const w of ways) {
  const t = w.tags;
  // Only those at street level: metro platforms under the road (Rajiv Chowk) or up on a viaduct are elsewhere.
  if (t.railway !== 'platform' || parseInt(t.layer ?? '0', 10) !== 0 || /^-/.test(t.level ?? '') || t.location === 'underground' || t.tunnel === 'yes') continue;
  emitPlatform(world, w, ring(w), occ);
  platforms++;
}

// --- Walls, gates, landmarks ----------------------------------------------------------
// Shahjahanabad's gates. OSM tags most as historic=city_gate, but some (Turkman Gate) only as
// historic=yes, so the named ones count too.
const isGate = (t: Record<string, string>) =>
  !!t.building && (t.historic === 'city_gate' || (!!t.historic && /^(Ajmeri|Turkman|Delhi|Lahori|Kashmiri|Mori|Kabuli|Lahore) Gate$/i.test(t['name:en'] ?? t.name ?? '')));
let walls = 0, gates = 0, wallGaps = 0;
/**
 * The stretches of a wall between the streets and lanes that go through it (OSM draws it straight
 * across them), opened `r` m past each kerb.
 */
const openRuns = (pts: P[], r: number) => {
  const runs: P[][] = [];
  // `corner`: the run's last point stays; otherwise the next one takes its place, so only bends are kept.
  let run: P[] = [], corner = true;
  const flush = () => {
    if (run.length > 1) runs.push(run);
    run = [];
  };
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i], b = pts[i + 1], n = Math.max(1, Math.ceil(dist(a, b) / 1.5));
    for (let k = i ? 1 : 0; k <= n; k++) {
      const p: P = [a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n];
      let open = false;
      carriagewaysNear(net, p, r, (e, _gap, y) => { if (y < 2.5 && e.spec.cls !== 'footway') open = true; });
      if (open) {
        if (run.length) wallGaps++;
        flush();
        continue;
      }
      const first = !run.length;
      if (first || corner) run.push(p);
      else run[run.length - 1] = p;
      corner = first || k === n;
    }
  }
  flush();
  return runs;
};
for (const w of ways) {
  const t = w.tags;
  const pts = ring(w);
  if (pts.length < 2) continue;
  if (isGate(t)) {
    const c = centroid(positive(pts));
    if (beyondSeam(c)) continue;
    const fortGate = inFort(c) || dist(c, fortC) < 700;
    const outward = norm(sub(c, fortGate ? fortC : cityCentre));
    setSeamClip(false);
    // (26 = Lahori Gate, 20 = another Red Fort gate, 16 = a city or garden gate: see emitGate.)
    for (const w of [world, sky]) emitGate(w, pts, outward, /Lahori/i.test(t.name ?? '') ? 26 : fortGate && fortPoly.length ? 20 : 16);
    setSeamClip(true);
    // The city gates stand in open squares and traffic islands: keep generated buildings well
    // back so the gate can be seen from the roads around it (Ajmeri Gate was walled in).
    occ.markPoly(pts, fortGate ? 2 : 14);
    gates++;
  } else if (t.building && (t.building === 'wall' || t.historic === 'citywalls') && closed(w)) {
    const c = centroid(positive(pts));
    if (beyondSeam(c)) continue;
    // (The forecourts in front of the fort's gates are lower than its walls, and OSM says so.)
    const h = parseFloat(t.height ?? '') || (inFort(c) ? 18 : 10);
    setSeamClip(false);
    for (const w of [world, sky]) emitWallPoly(w, pts, h);
    setSeamClip(true);
    for (let i = 0; i < pts.length - 1; i++) wallSegs.push({ a: pts[i], b: pts[i + 1], h });
    occ.markPoly(pts, 1);
    walls++;
  } else if (t.barrier === 'city_wall') {
    const mid = pts[Math.floor(pts.length / 2)];
    const fortWall = inFort(mid) || dist(mid, fortC) < 700;
    // (The fort's stands whole: its roads go in at the gates.)
    for (const run of fortWall ? [pts] : openRuns(pts, 1.6)) {
      for (const w of [world, sky]) emitWallLine(w, run, fortWall ? 4.5 : 2.5, fortWall ? 18 : 9);
      for (let i = 0; i < run.length - 1; i++) wallSegs.push({ a: run[i], b: run[i + 1], h: fortWall ? 18 : 9 });
      for (let i = 0; i < run.length - 1; i++) occ.markSegment(run[i], run[i + 1], 6);
    }
    walls++;
  } else if (t.barrier === 'wall' && !t.building) {
    for (const run of openRuns(pts, 0.3)) emitWall(world, run, false, occ);
    walls++;
  }
}
if (masjidRel) {
  const outer = assemble(masjidRel, 'outer')[0];
  emitJamaMasjid(world, outer);
  emitJamaMasjid(sky, outer);
  occ.markPoly(outer, 30);
}

// India Gate and the canopy (Central Delhi). OSM has India Gate as a node in
// some versions, so fall back to its surveyed position.
const inMap = (p: P) => p[0] > minX + 60 && p[0] < maxX - 60 && p[1] > minZ + 60 && p[1] < maxZ - 60;
const igWay = ways.find((w) => /^India Gate$/i.test(w.tags['name:en'] ?? w.tags.name ?? '') && closed(w));
const igC: P = igWay ? centroid(positive(ring(igWay))) : proj.project(28.61294, 77.22951);
const eastDir = norm(sub(proj.project(28.61294, 77.23951), proj.project(28.61294, 77.22951)));
const canopyC: P = add(igC, scale(eastDir, 150));
const hasIndiaGate = zone.id === 'central' && inMap(igC);
if (hasIndiaGate) {
  for (const w of [world, sky]) {
    emitIndiaGate(w, igC, eastDir);
    emitCanopy(w, canopyC);
  }
  const sq = (c: P, r: number): P[] => [[c[0] - r, c[1] - r], [c[0] + r, c[1] - r], [c[0] + r, c[1] + r], [c[0] - r, c[1] + r]];
  occ.markPoly(sq(igC, 20), 5);
  occ.markPoly(sq(canopyC, 12), 5);
}

// Humayun's Tomb: OSM has only its plinth (3 m), so the mausoleum and dome are built on it.
const humayun = ways.find((w) => /^Humayun.?s Tomb$/i.test(w.tags.name ?? '') && w.tags.building && closed(w));
if (humayun) {
  const r = positive(cleanRing(ring(humayun)));
  for (const w of [world, sky]) emitMughalTomb(w, r);
  occ.markPoly(r, 20);
}

// More monuments rebuilt from their footprints (gurdwaras, Jantar Mantar, the Lodi tombs, Hauz
// Khas; see landmarks-heritage.ts). Their OSM buildings are not built again as plain blocks.
const heritage = emitHeritage({ zone: zone.id, world, sky, ways, ring, closed, net, occ, beyondSeam, rels, assemble });

const airport = airfield && emitAirport(airfield, { world, sky, net, occ });
if (airport) console.log('  airport:', JSON.stringify(airport.stats));

// --- Buildings ------------------------------------------------------------------------
const defs: BuildingDef[] = [];
const addOsmBuilding = (id: number, tags: Record<string, string>, poly: P[]) => {
  const b = tags.building;
  if (!b || b === 'roof' || b === 'wall' || b === 'ruins' || tags.historic === 'citywalls' || isGate(tags)) return;
  if (parseInt(tags.layer ?? '0', 10) < 0 && tags.location !== 'surface') return;
  if (masjidRel && id === masjidRel.id) return;
  if (humayun && id === humayun.id) return;
  if (heritage.has(id) || airfield?.built.has(id)) return;
  const r = positive(cleanRing(poly));
  if (r.length < 3) return;
  const area = Math.abs(signedArea(r));
  const c = centroid(r);
  if (hasIndiaGate && (dist(c, igC) < 30 || dist(c, canopyC) < 18)) return;
  const historic = inFort(c) || !!tags.historic || tags['building:material'] === 'redstone' || tags['building:material'] === 'marble';
  const marble = tags['building:material'] === 'marble' || tags['building:colour'] === 'white';
  const rnd = mulberry32(id);
  defs.push({
    id, poly: r, height: heightFor(tags, id, area),
    style: historic ? (marble ? 'marble' : 'sandstone') : rnd() < 0.25 ? 'brick' : 'plaster',
    shops: !historic, tank: !historic && rnd() < 0.55,
  });
  occ.markPoly(r, 0.6);
};
for (const w of ways) if (w.tags.building && closed(w)) addOsmBuilding(w.id, w.tags, ring(w));
for (const r of rels) if (r.tags.building) for (const rg of assemble(r, 'outer')) addOsmBuilding(r.id, r.tags, rg);
// Nothing solid may stand across a street. Metro stations on stilts are mapped as buildings over the road
// (South Campus over the Ring Road), and some outlines lie over a street: those are left out. Lanes that
// really run under a building (car parks, back gates: "service") keep it.
{
  const boxes = defs.map((d) => [Math.min(...d.poly.map((q) => q[0])), Math.min(...d.poly.map((q) => q[1])), Math.max(...d.poly.map((q) => q[0])), Math.max(...d.poly.map((q) => q[1]))]);
  const across = new Set<number>();
  for (const ed of net.edges) {
    if (ed.spec.cls === 'pedestrian' || ed.spec.cls === 'footway' || ed.spec.cls === 'service') continue;
    for (let d = 1; d < ed.len; d += 3) {
      const { p, dir, i } = at(ed.pts, ed.cum, d), side = ed.spec.halfW * 0.7, up = ed.elev[i - 1] ?? 0;
      const L: P = [p[0] - dir[1] * side, p[1] + dir[0] * side], R: P = [p[0] + dir[1] * side, p[1] - dir[0] * side];
      boxes.forEach((b, k) => {
        if (p[0] < b[0] || p[0] > b[2] || p[1] < b[1] || p[1] > b[3] || across.has(k) || up > defs[k].height) return;
        if (pointInPoly(p, defs[k].poly) && pointInPoly(L, defs[k].poly) && pointInPoly(R, defs[k].poly)) across.add(k);
      });
    }
  }
  if (across.size) console.log(`  ${across.size} buildings left out: they stood across a street (${[...across].map((k) => defs[k].id).slice(0, 12).join(', ')})`);
  for (const k of [...across].sort((x, y) => y - x)) defs.splice(k, 1);
}
const osmBuildings = defs.length;
/** Buildings by 16 m cell, for keeping street furniture and tracks out of them. */
const furnGrid = new Map<string, P[][]>();
const gridBuilding = (poly: P[]) => {
  const xs = poly.map((q) => q[0]), zs = poly.map((q) => q[1]);
  for (let gx = Math.floor(Math.min(...xs) / 16); gx <= Math.floor(Math.max(...xs) / 16); gx++)
    for (let gz = Math.floor(Math.min(...zs) / 16); gz <= Math.floor(Math.max(...zs) / 16); gz++) {
      const k = `${gx},${gz}`;
      if (!furnGrid.has(k)) furnGrid.set(k, []);
      furnGrid.get(k)!.push(poly);
    }
};
const inBuilding = (p: P) => (furnGrid.get(`${Math.floor(p[0] / 16)},${Math.floor(p[1] / 16)}`) ?? []).some((poly) => pointInPoly(p, poly));
for (const b of defs) gridBuilding(b.poly);
// Kachcha tracks through the parks, the golf course and the ridge (before infill keeps clear of them).
const tracks = emitTracks(world, ways, pos, net, occ, inBuilding);
const infilled = infill(world, net, occ, (b) => {
  if (airfield && landside(centroid(b.poly))) return;
  if (!zone.corridor || mainRoadDist(centroid(b.poly)) < zone.corridor.infill) defs.push(b);
}, zone.id === 'central' || zone.id === 'link' || !!zone.corridor);
// A building straddling a seam is built whole by the zone holding its centre (the other side
// still keeps generated buildings off it).
setSeamClip(false);
for (const b of defs) if (!beyondSeam(centroid(b.poly))) emitBuilding(world, b, net);
setSeamClip(true);
for (const b of defs.slice(osmBuildings)) gridBuilding(b.poly);
const nearMonument = (p: P) => hasIndiaGate && (dist(p, igC) < 45 || dist(p, canopyC) < 25);
const islandStats = emitIslands(world, islands, (p) => inBuilding(p) || nearMonument(p));
const junctionDress = emitJunctions(world, net, islands, (p) => inBuilding(p) || nearMonument(p));
const medianPlants = emitMedianPlants(world, net);
// Expressways: crash barriers and overhead direction boards. A board names the places ahead and
// off to each side, nearest first.
const DESTINATIONS: [string, number, number][] = [
  ['IGI Airport', 28.5555, 77.0868], ['Gurugram', 28.4595, 77.0266], ['Dhaula Kuan', 28.5917, 77.1615], ['Vasant Kunj', 28.5293, 77.1545],
  ['AIIMS', 28.5672, 77.21], ['Connaught Place', 28.6315, 77.2167], ['Dwarka', 28.5921, 77.046], ['Noida', 28.5355, 77.391], ['Mahipalpur', 28.5445, 77.128],
];
const highway = emitHighway(world, net, (p) => inBuilding(p) || nearMonument(p), (p, dir) => {
  const out: [string, string, number][] = [];
  for (const [name, lat, lon] of DESTINATIONS) {
    const v = sub(proj.project(lat, lon), p), L = Math.hypot(v[0], v[1]);
    if (L < 900) continue;
    const c = dot(dir, v) / L;
    if (c < 0.25) continue;
    // Cross > 0 is towards perp(dir), the right (as in streets.ts).
    const side = dir[0] * v[1] - dir[1] * v[0];
    out.push([c > 0.8 ? 'U' : side > 0 ? 'R' : 'L', `${name} ${Math.max(1, Math.round(L / 1000))} km`, L]);
  }
  out.sort((a, b) => a[2] - b[2]);
  return out.slice(0, 3).sort((a, b) => 'ULR'.indexOf(a[0]) - 'ULR'.indexOf(b[0])).map(([k, n]) => [k, n]);
});
const greenRings = areaPolys.filter((a) => isGreen(a.tags) || a.tags.historic === 'castle').flatMap((a) => a.rings.map((r) => positive(r)));
// New Delhi's cables run underground, and the airport's.
const furniture = emitFurniture(world, net, occ, greenRings, zone.id !== 'central' && zone.id !== 'airport');
// (The terminals' kerbs get no street trees; their footpaths are there again for those on foot.)
fronts?.done();
airport?.clear();

// --- Map edge --------------------------------------------------------------------------
// No invisible wall here: the game builds a visible city wall just outside the bounds, with its
// own colliders (src/world/delhi/Boundary.ts). An invisible one 25 m inside it stopped cars dead
// in the middle of roads, with people walking on past it, and wedged them against it.

// --- Spawn points ------------------------------------------------------------------------
/** Start points stay on this map: inside its bounds (the extract reaches past a seam). */
const onMap = (p: P) => p[0] > minX + 10 && p[0] < maxX - 10 && p[1] > minZ + 10 && p[1] < maxZ - 10;
function spawnOn(name: RegExp, target: P, toward?: P) {
  let best: { e: Edge; d: number; dist: number } | null = null;
  for (const ed of net.edges) {
    if (!name.test(ed.spec.name) || ed.len < 30) continue;
    for (let d = 12; d < ed.len - 12; d += 4) {
      const p = at(ed.pts, ed.cum, d).p;
      if (!onMap(p)) continue;
      const dd = dist(p, target);
      if (!best || dd < best.dist) best = { e: ed, d, dist: dd };
    }
  }
  if (!best) return null;
  const { p, dir, i } = at(best.e.pts, best.e.cum, best.d);
  let h = dir;
  if (!best.e.spec.oneway && toward && dot(h, sub(toward, p)) < 0) h = [-h[0], -h[1]];
  // (On a ramp, the height right there.)
  const y = zone.id === 'airport' ? elevAt(best.e, best.d) : best.e.elev[i - 1] ?? 0;
  return { x: +p[0].toFixed(2), y: +(y + ROAD_Y + 1.2).toFixed(2), z: +p[1].toFixed(2), yaw: +Math.atan2(h[0], h[1]).toFixed(4) };
}
/** Buildings by 32 m cell, for line-of-sight checks from start points. */
const bGrid = new Map<string, BuildingDef[]>();
for (const b of defs) {
  const xs = b.poly.map((q) => q[0]), zs = b.poly.map((q) => q[1]);
  for (let gx = Math.floor(Math.min(...xs) / 32); gx <= Math.floor(Math.max(...xs) / 32); gx++)
    for (let gz = Math.floor(Math.min(...zs) / 32); gz <= Math.floor(Math.max(...zs) / 32); gz++) {
      const k = `${gx},${gz}`;
      if (!bGrid.has(k)) bGrid.set(k, []);
      bGrid.get(k)!.push(b);
    }
}
const nameOf = (t: Record<string, string>) => t['name:en'] ?? t.name ?? '';
/** A place to look at: its centre and, when OSM maps it as an area, its outline. */
interface Target { c: P; ring: P[] | null; solid?: boolean }
/** Monuments, places of worship and buildings: what you want to see is the building itself. */
const solidTags = (t: Record<string, string>) => !!(t.building || t.historic || t.amenity === 'place_of_worship');
/** Points around a place's outline (or a 15 m circle round a point) to aim the view at. */
function outlineOf(t: Target): P[] {
  if (!t.ring) return Array.from({ length: 12 }, (_, i) => add(t.c, [15 * Math.cos(i * Math.PI / 6), 15 * Math.sin(i * Math.PI / 6)] as P));
  const out: P[] = [];
  for (let i = 0; i < t.ring.length; i++) {
    const a = t.ring[i], b = t.ring[(i + 1) % t.ring.length], n = Math.max(1, Math.ceil(dist(a, b) / 12));
    for (let k = 0; k < n; k++) out.push(add(a, scale(sub(b, a), k / n)));
  }
  return out;
}
/** Part of the place itself (not something in front of it)? */
const partOf = (b: BuildingDef, t: Target) =>
  pointInPoly(t.c, b.poly) ||
  // A park's or market's own buildings are part of it; shops on a monument's plinth are not.
  (t.solid ? false : t.ring ? pointInPoly(centroid(b.poly), t.ring) : b.poly.some((v) => dist(v, t.c) < 15));
/** Is nothing 6 m or taller between `from` and `to`? */
function clearLine(from: P, to: P, t: Target) {
  const L = dist(from, to);
  // A tall wall close in front hides what's behind it (within eight times its height).
  for (const w of wallSegs) {
    const s = crossAt(from, to, w.a, w.b);
    if (s !== null && s * L < w.h * 8 && !(t.ring && pointInPoly(w.a, t.ring))) return false;
  }
  for (let s = 6; s < L - 1; s += 2) {
    const q = add(from, scale(sub(to, from), s / L));
    for (const b of bGrid.get(`${Math.floor(q[0] / 32)},${Math.floor(q[1] / 32)}`) ?? [])
      if (b.height >= 6 && pointInPoly(q, b.poly) && !partOf(b, t)) return false;
  }
  return true;
}
/** Where segment p–q crosses segment a–b, as a fraction along p–q, or null. */
function crossAt(p: P, q: P, a: P, b: P): number | null {
  const r = sub(q, p), s = sub(b, a), den = r[0] * s[1] - r[1] * s[0];
  if (Math.abs(den) < 1e-9) return null;
  const ap = sub(a, p), t = (ap[0] * s[1] - ap[1] * s[0]) / den, u = (ap[0] * r[1] - ap[1] * r[0]) / den;
  return t >= 0 && t <= 1 && u >= 0 && u <= 1 ? t : null;
}
/**
 * Can you see the place from `from`, looking along `h`? A third or more of its outline that falls
 * within 35° of straight ahead (and at least two points of it) must be in clear view, so a corner
 * glimpsed past a building doesn't count.
 */
function seesPlace(from: P, h: P, t: Target, pts: P[]) {
  return viewOf(from, h, t, pts) >= 0.34;
}
/** How much of the place is in clear view ahead (0–1; see seesPlace). */
function viewOf(from: P, h: P, t: Target, pts: P[]) {
  if (t.ring && pointInPoly(from, t.ring)) return 1;
  // For a monument on a plinth or in grounds, aim halfway in, at the building itself.
  if (t.solid && t.ring) pts = pts.map((q) => add(t.c, scale(sub(q, t.c), 0.5)));
  const cone = pts.filter((q) => {
    const v = sub(q, from), L = Math.hypot(v[0], v[1]);
    return L > 1 && dot(h, v) / L > 0.82;
  });
  if (cone.length < 2) return 0;
  let ok = 0;
  for (const q of cone) if (clearLine(from, q, t)) ok++;
  return ok < 2 ? 0 : ok / cone.length;
}
/** Distance from a point to the place (0 inside its outline). */
function distTo(p: P, t: Target, pts: P[]) {
  if (t.ring && pointInPoly(p, t.ring)) return 0;
  return Math.min(...pts.map((q) => dist(p, q)));
}
/**
 * A start point looking at a place: on a road `near`–`far` m from its outline, heading along the
 * road towards it with part of it in view, so it is in front of the car on arrival.
 */
function spawnFacing(t: Target, { road = null, near = 8, far = 90, clear = true, minRank = 0 }: { road?: RegExp | null; near?: number; far?: number; clear?: boolean; minRank?: number } = {}) {
  const pts = outlineOf(t);
  const cands: { e: Edge; d: number; h: P; score: number; p: P }[] = [];
  for (const ed of net.edges) {
    // (road null = any road, named or not.)
    if (ed.len < 30 || ed.spec.rank < minRank || (road && !road.test(ed.spec.name))) continue;
    for (let d = 12; d < ed.len - 12; d += 4) {
      const { p, dir } = at(ed.pts, ed.cum, d);
      if (!onMap(p)) continue;
      const L = distTo(p, t, pts);
      // Inside its outline (a road through a park) is fine; outside, near–far from it.
      if (L > far || (L > 0 && L < near && near > 8)) continue;
      for (const fwd of ed.spec.oneway ? [true] : [true, false]) {
        const h = fwd ? dir : ([-dir[0], -dir[1]] as P);
        // The nearest bit of it should be roughly ahead.
        const v = sub(t.c, p), c = dot(h, v) / Math.max(1, Math.hypot(v[0], v[1]));
        const big = t.ring ? Math.max(...t.ring.map((q) => dist(q, t.c))) : 0;
        // (A park may be off to one side; a monument should be ahead.)
        if (c < (big > 60 && !t.solid ? 0.2 : 0.6)) continue;
        cands.push({ e: ed, d, h, p, score: c - ((L - near) / (far - near)) * 0.5 + Math.min(ed.spec.rank, 3) * 0.03 });
      }
    }
  }
  cands.sort((a, b) => b.score - a.score);
  // Of the best-placed few hundred, the one with the widest clear view (a third of it at least).
  let best = clear ? null : cands[0], bs = -Infinity;
  if (clear)
    for (const c of cands.slice(0, 300)) {
      const v = viewOf(c.p, c.h, t, pts);
      if (v >= 0.34 && c.score + v > bs) { bs = c.score + v; best = c; }
    }
  if (!best) return null;
  const { p, i } = at(best.e.pts, best.e.cum, best.d);
  const y = best.e.elev[i - 1] ?? 0;
  return { x: +p[0].toFixed(2), y: +(y + ROAD_Y + 1.2).toFixed(2), z: +p[1].toFixed(2), yaw: +Math.atan2(best.h[0], best.h[1]).toFixed(4), look: [Math.round(t.c[0]), Math.round(t.c[1])] as P, view: { d: Math.round(L0(p, t, pts)), clear: !clear ? seesPlace(p, best.h, t, pts) : true } };
}
const L0 = (p: P, t: Target, pts: P[]) => distTo(p, t, pts);
/**
 * The smallest named building, monument, place of worship, park or market (under 4 ha) containing a
 * point: the outline of a place OSM maps as a point. Neighbourhoods and wards don't count.
 */
function areaAt(p: P): { ring: P[]; solid: boolean } | null {
  let best: { ring: P[]; solid: boolean } | null = null, ba = Infinity;
  for (const w of ways) {
    const t = w.tags;
    if (!closed(w) || t.highway || !(t.name || t['name:en'])) continue;
    if (!(t.building || t.historic || t.amenity || t.tourism || t.leisure || t.shop || t.landuse === 'religious')) continue;
    const r = ring(w);
    if (r.length < 3 || !pointInPoly(p, r)) continue;
    const a = Math.abs(signedArea(r));
    // Buildings and markets up to 4 ha; parks, gardens and monuments up to 40 ha (Lodhi Garden).
    const cap = t.leisure || t.historic || t.tourism ? 400_000 : 40_000;
    if (a < ba && a < cap) { ba = a; best = { ring: positive(cleanRing(r)), solid: solidTags(t) }; }
  }
  for (const rl of rels) {
    const t = rl.tags;
    if (!(t.name || t['name:en']) || !(t.building || t.historic || t.amenity || t.tourism || t.leisure || t.shop)) continue;
    for (const r of assemble(rl, 'outer')) {
      if (r.length < 3 || !pointInPoly(p, r)) continue;
      const a = Math.abs(signedArea(r));
      if (a < ba && a < 400_000) { ba = a; best = { ring: positive(cleanRing(r)), solid: solidTags(t) }; }
    }
  }
  return best;
}
const lahori = ways.find((w) => /Lahori Gate/i.test(w.tags.name ?? ''));
const lahoriC = lahori ? centroid(ring(lahori)) : fortC;
const cp = proj.project(28.63153, 77.21665);
// Named start points per zone: [label, road-name pattern, lat, lon, kind]. A 'place' start faces
// the place with a clear view of it (on any nearby road if its own roads don't give one);
// a 'road' start just puts you on that road.
type Kind = 'place' | 'road';
const ZONE_SPAWNS: Record<string, [string, RegExp, number, number, Kind][]> = {
  lodhi: [
    ["Humayun's Tomb", /Mathura Road|Lodhi Road|Bharat Scouts/i, 28.5933, 77.2507, 'place'],
    ['Lodhi Garden', /Lodhi Road|Max Mueller|Amrita Shergill|Lodi/i, 28.5918, 77.2196, 'place'],
    ['Khan Market', /Subramania|Rabindra|Khan Market|Golf Links|Prithviraj/i, 28.6003, 77.227, 'place'],
    ['Nizamuddin', /Mathura Road|Lala Lajpat Rai/i, 28.5888, 77.2453, 'road'],
    ['India Habitat Centre', /Lodhi Road|Lodi Road/i, 28.5893, 77.2252, 'place'],
  ],
  south: [
    ['Hauz Khas Village', /Hauz Khas|Deer Park|.+/i, 28.5535, 77.1945, 'place'],
    ['Aurobindo Marg', /Aurobindo/i, 28.5585, 77.2063, 'road'],
    ['Green Park', /Green Park|Aurobindo|.+/i, 28.5596, 77.2072, 'road'],
    ['IIT Gate', /Outer Ring|Aurobindo|.+/i, 28.5468, 77.1935, 'place'],
    ['Outer Ring Road', /Outer Ring/i, 28.5495, 77.2005, 'road'],
  ],
  link: [
    ['AIIMS Flyover', /Mahatma Gandhi Marg|Aurobindo/i, 28.5689, 77.2078, 'road'],
    ['Dilli Haat', /Aurobindo|.+/i, 28.5733, 77.2075, 'place'],
    ['South Extension', /Mahatma Gandhi Marg|South Ex/i, 28.5685, 77.2195, 'road'],
    ['Lajpat Nagar', /Mahatma Gandhi Marg|Lala Lajpat/i, 28.569, 77.2405, 'road'],
    ['Defence Colony', /Defence Colony|Bhishma|.+/i, 28.5735, 77.2325, 'road'],
    ['Barapullah Flyover', /Baba Banda Singh Bahadur Setu|Barapullah/i, 28.5805, 77.235, 'road'],
    ['Sarojini Nagar Market', /.+/i, 28.5775, 77.1965, 'road'],
  ],
  highway: [
    ['Dhaula Kuan', /Mahatma Gandhi Marg|NH48|Sardar Patel|Ring Road/i, 28.5917, 77.1615, 'road'],
    ['NH-48 Expressway', /Delhi-Gurugram Expressway|NH48/i, 28.572, 77.139, 'road'],
    ['Mahipalpur', /Mahipalpur|Delhi-Gurugram|Abdul Gaffar/i, 28.549, 77.129, 'road'],
    ['Shanti Path', /Shanti Path/i, 28.592, 77.182, 'road'],
    ['Moti Bagh', /Mahatma Gandhi Marg/i, 28.5795, 77.173, 'road'],
    ['Munirka Flyover', /Munirka|Rao Tula Ram/i, 28.5575, 77.17, 'road'],
    ['Vasant Kunj Malls', /Nelson Mandela/i, 28.5415, 77.156, 'road'],
  ],
  airport: [
    ['Terminal 3', /Departure Road/i, 28.55413, 77.08671, 'road'],
    ['Terminal 1', /Terminal 1/i, 28.56183, 77.12017, 'road'],
    ['Aerocity', /.*/, 28.55135, 77.12060, 'road'],
  ],
};
/**
 * Faces a place with a clear view: from its own roads first, then any road, closer first
 * (25–90 m, then 60–220 m, then 150–420 m for places deep in a garden). Failing that, the best
 * view even if something is in the way, and failing that just its nearest road.
 */
function faceOr(t: Target, road: RegExp | null = null) {
  const ranges: [number, number][] = [[8, 90], [40, 220], [120, 420]];
  for (const clear of [true, false])
    for (const r of road ? [road, null] : [null])
      for (const [near, far] of ranges)
        // A street before a service lane (car parks, alleys 2.5 m wide) at the same distance; for
        // a monument the best view wins (the lane facing the Jama Masjid's steps).
        for (const minRank of t.solid ? [0] : [1, 0]) {
          const s = spawnFacing(t, { road: r, near, far, clear, minRank });
          if (s) return s;
        }
  return spawnOn(road ?? /.*/, t.c, t.c);
}
const at0 = (c: P): Target => { const a = areaAt(c); return { c, ring: a?.ring ?? null, solid: a?.solid }; };
const spawns: { name: string; x: number; y: number; z: number; yaw: number; look?: P; view?: { d: number; clear: boolean } }[] = (ZONE_SPAWNS[zone.id] ? ZONE_SPAWNS[zone.id].map(([name, re, lat, lon, kind]) => {
  const t = proj.project(lat, lon);
  // The place's own outline by name when OSM has one near the given point, else the point's.
  const named = kind === 'place' ? findNamed(new RegExp(`^${name.replace(/[^\w\s]/g, '.')}$`, 'i')) : null;
  const tg = named && dist(named.c, t) < 600 ? named : at0(t);
  if (process.env.SPOT_DEBUG) console.log('  spot', name, named ? `named ${dist(named.c, t).toFixed(0)} m off` : 'no name', 'ring', tg.ring ? `${tg.ring.length} pts, ${Math.round(Math.abs(signedArea(tg.ring)))} m²` : 'none', 'solid', !!tg.solid);
  // Humayun's Tomb stands in a walled garden no public road sees into: start on the lawn inside
  // the west gate, the way visitors come in, with the tomb straight ahead.
  if (name === "Humayun's Tomb" && humayun) {
    const c = centroid(positive(cleanRing(ring(humayun))));
    return { name, s: { x: +(c[0] + 130).toFixed(2), y: +(ROAD_Y + 1.2).toFixed(2), z: +c[1].toFixed(2), yaw: +(-Math.PI / 2).toFixed(4), look: [Math.round(c[0]), Math.round(c[1])] as P, view: { d: 130 - 48, clear: true } } };
  }
  return { name, s: kind === 'place' ? faceOr(tg, re) : spawnOn(re, t, t) };
}) : zone.id === 'central' ? [
  { name: 'Connaught Place', s: spawnOn(/Connaught|Rajiv Chowk|Inner Circle|Middle Circle/i, cp) },
  { name: 'India Gate', s: spawnOn(/Kartavya Path|Rajpath/i, add(igC, scale(eastDir, -170)), igC) },
  { name: 'Janpath', s: spawnOn(/Janpath/i, proj.project(28.6235, 77.2188), cp) },
  { name: 'Barakhamba Road', s: spawnOn(/Barakhamba/i, proj.project(28.6285, 77.2262), cp) },
  { name: 'Mandi House', s: faceOr(at0(proj.project(28.6258, 77.2343)), /Sikandra|Copernicus|Tansen|Bhagwan Das/i) },
] : [
  { name: 'Chandni Chowk', s: spawnOn(/^Chandni Chowk$/, [lahoriC[0] + 520, lahoriC[1]], [lahoriC[0] + 2000, lahoriC[1]]) },
  { name: 'Red Fort, Lahori Gate', s: faceOr({ c: lahoriC, ring: lahori ? positive(cleanRing(ring(lahori))) : null, solid: true }, /Netaji Subhash Marg|Chandni Chowk/i) },
  { name: 'Jama Masjid', s: masjidRel ? faceOr({ c: cityCentre, ring: positive(assemble(masjidRel, 'outer')[0]), solid: true }) : spawnOn(/.+/, [cityCentre[0] - 100, cityCentre[1]], cityCentre) },
  { name: 'Daryaganj', s: spawnOn(/Netaji Subhash Marg/, [cityCentre[0] - 350, cityCentre[1] - 600]) },
  { name: 'Ring Road', s: spawnOn(/Ring Road/, [fortC[0] - 400, fortC[1]]) },
]).filter((x) => x.s).map((x) => ({ name: x.name, ...x.s! }));

// More fast-travel spots: real places found by their OpenStreetMap name, each started on the
// nearest road facing it (skipped if missing, 300 m+ from a road, or within 60 m of another spot). They are also
// labelled on the map.
// (A third entry starts on that street instead, this far (x, z) from the place: for a front that only one street sees.)
const EXTRA_SPOTS: Record<string, [string, RegExp, { road: RegExp; off: P }?][]> = {
  starter: [
    ['Old Delhi Railway Station', /^Old Delhi Junction$|^Delhi Junction$/i],
    ['Gurdwara Sis Ganj Sahib', /^Gurdwara Sis Ganj Sahib$/i, { road: /^Chandni Chowk$/i, off: [-46, 20] }],
    ['Fatehpuri Masjid', /^Fatehpuri Masjid$/i],
    ['Chawri Bazar', /^Chawri Bazar$/i],
    ['Lal Jain Mandir', /Digambar Lal Jain Temple/i],
    ['Raj Ghat', /^Raj Ghat$/i],
    ['Salimgarh Fort', /^Salimgarh Fort$/i],
    ['Delhi Gate', /^Delhi Gate$/i],
    ['Turkman Gate', /^Turkman Gate$/i],
    ['Ajmeri Gate', /^Ajmeri Gate$/i],
    ['Kamala Market', /^Kamala Market$/i],
    ['Ambedkar Stadium', /^Dr\. Ambedkar Stadium$/i],
  ],
  central: [
    ['Gurdwara Bangla Sahib', /^Sri Bangla Sahib Gurudwara$/i],
    ['Jantar Mantar', /^Jantar Mantar Astronomical/i],
    ['Agrasen ki Baoli', /^Agrasen ki Baoli$/i],
    ['National War Memorial', /^National War Memorial$/i],
    ['National Museum', /^National Museum$/i],
    ['Bengali Market', /^Bengali Market Park$/i],
    ['Dhyan Chand Stadium', /^Major Dhyan Chand National Stadium$/i],
    ['Shivaji Stadium', /^Shivaji Stadium$/i],
  ],
  lodhi: [
    ['Sunder Nursery', /^Sunder Nursery$/i],
    ['Nizamuddin Dargah', /^Nizamuddin Dargah$/i],
    ['JLN Stadium', /^Jawaharlal Nehru Stadium$/i],
    ['Indraprastha Park', /^Indraprastha Park$/i],
    ['Jor Bagh Market', /^Jor Bagh Market$/i],
    ['Sabz Burj', /^Sabz Burj$/i],
    ['Chausath Khamba', /^Chausath Khamba$/i],
    ['Khanna Market', /^Khanna Market$/i],
  ],
  south: [
    ['Deer Park', /^Deer Park$/i],
    ['Moth Ki Masjid', /^Moth Ki Masjid$/i],
    ['Siri Fort', /^Siri Fort Sports Complex$/i],
    ['Safdarjung Hospital', /^Safdarjung Hospital$/i],
    ['Gulmohar Park', /^GULMOHAR PARK$/i],
    ['Shahpur Jat', /^DDA Park Shahpur Jat$/i],
    ['Panchsheel Park', /^DDA Park III Panchsheel Park$/i],
    ['Safdarjung Enclave Market', /^B-6 Market, Safdarjung Enclave$/i],
  ],
};
function findNamed(re: RegExp): Target | null {
  // The building itself first (the stadium, not its grounds), then any outline, then a point.
  for (const r of rels) if (r.tags.building && re.test(nameOf(r.tags))) { const o = assemble(r, 'outer')[0]; if (o?.length > 2) return { c: centroid(o), ring: positive(cleanRing(o)), solid: true }; }
  for (const w of [...ways].sort((a, b) => +!!b.tags.building - +!!a.tags.building)) if (!w.tags.highway && re.test(nameOf(w.tags))) {
    const pts = ring(w);
    if (pts.length) return closed(w) && pts.length > 2 ? { c: centroid(positive(pts)), ring: positive(cleanRing(pts)), solid: solidTags(w.tags) } : at0(centroid(pts));
  }
  for (const r of rels) if (re.test(nameOf(r.tags))) { const o = assemble(r, 'outer')[0]; if (o?.length > 2) return { c: centroid(o), ring: positive(cleanRing(o)), solid: solidTags(r.tags) }; }
  for (const nd of tagged) if (nd.tags && re.test(nameOf(nd.tags))) return at0(proj.project(nd.lat, nd.lon));
  return null;
}
const spotPlaces: { name: string; p: P }[] = [];
for (const [name, re, from] of EXTRA_SPOTS[zone.id] ?? []) {
  const tg = findNamed(re);
  const p = tg?.c;
  if (process.env.SPOT_DEBUG) console.log('   spot', name, tg ? `at ${p!.map(Math.round)}` : 'not in OSM data');
  if (!tg) {
    // A bazaar that OSM has only as a street (Chawri Bazar): start on that street.
    const st = ways.find((w) => w.tags.highway && re.test(nameOf(w.tags)));
    const pts = st ? ring(st) : [];
    const mid = pts[pts.length >> 1];
    const sp = mid && spawnOn(re, mid, pts[pts.length - 1]);
    if (sp && !spawns.some((o) => dist([o.x, o.z], [sp.x, sp.z]) < 60)) {
      spawns.push({ name, ...sp });
      spotPlaces.push({ name, p: mid });
    }
    continue;
  }
  if (!tg || !p || p[0] < minX + 80 || p[0] > maxX - 80 || p[1] < minZ + 80 || p[1] > maxZ - 80) continue;
  // Skipped only when it's the same place as another spot (start points may share a road).
  if (spawns.some((o) => dist(o.look ?? [o.x, o.z], p) < 60)) continue;
  const street = from && spawnOn(from.road, add(p, from.off), p);
  const sp: ReturnType<typeof faceOr> = street ? { ...street, look: [Math.round(p[0]), Math.round(p[1])] } : faceOr(tg);
  if (!sp || (sp.view?.d ?? dist([sp.x, sp.z], p)) > 430) continue;
  spawns.push({ name, ...sp });
  spotPlaces.push({ name, p });
}
// The airport's longest runway, on its start box, looking down it.
if (airport) {
  const r = airport.data.speedRun, back = 25;
  spawns.push({ name: 'Runway Speed Run', x: +(r.x - Math.sin(r.yaw) * back).toFixed(2), y: 1.23, z: +(r.z - Math.cos(r.yaw) * back).toFixed(2), yaw: r.yaw });
  spotPlaces.push({ name: 'Runway Speed Run', p: [r.x, r.z] });
}


// Neighbourhoods (scripts/map/fetch-areas.ts), for the area name shown on entering one. A name
// not in Latin script with no English name is left out; suburbs that hold neighbourhoods (Old Delhi)
// are kept only where nothing finer is near.
const areas: { name: string; x: number; z: number; big: boolean }[] = [];
try {
  type AreaEl = { lat?: number; lon?: number; center?: { lat: number; lon: number }; tags: Record<string, string> };
  const src = JSON.parse(await readFile(`data/osm/${zone.id}.areas.json`, 'utf8')) as { elements: AreaEl[] };
  for (const e of src.elements) {
    const c = e.center ?? (e.lat !== undefined ? { lat: e.lat, lon: e.lon! } : null);
    // The first Latin-script name (OSM's name:en is sometimes in Urdu).
    const latin = (v?: string) => (v && /^[\x20-\x7e]+$/.test(v) ? v : '');
    const name = (latin(e.tags['name:en']) || latin(e.tags.name)).trim().replace(/ Block \d+$/i, '');
    if (!c || !name || !/^[\x20-\x7e]+$/.test(name) || /^(block|sector)\b/i.test(name)) continue;
    const [x, z] = proj.project(c.lat, c.lon);
    if (x < minX - 300 || x > maxX + 300 || z < minZ - 300 || z > maxZ + 300) continue;
    if (areas.some((a) => a.name === name)) continue;
    areas.push({ name, x: Math.round(x), z: Math.round(z), big: e.tags.place === 'suburb' });
  }
} catch { /* optional */ }

// --- Write ------------------------------------------------------------------------------
const outDir = `public/maps/${zone.id}`;
const tiles = await world.write(outDir);
for (const t of sky.tiles.values()) {
  t.colliders.clear();
  t.props.clear();
}
const skyline = (await sky.write(outDir, 's')).map(({ ix, iz, file, bytes }) => ({ ix, iz, file, bytes }));
const manifest = {
  version: 2, zone: zone.id, name: zone.name, tileSize: TILE,
  origin: [minX, minZ], bounds: [minX, minZ, maxX, maxZ], lat0: proj.lat0, lon0: proj.lon0,
  groundSurface: SURF.broken,
  attribution: '© OpenStreetMap contributors (ODbL)',
  spawns: spawns.map(({ view: _v, ...sp }) => sp), tiles, skyline, areas,
  // Direction boards before the main junctions: posts and backs are in the tiles, the faces are
  // painted at runtime (src/world/delhi/DelhiWorld.ts). Only this map's side of a seam.
  signs: [...junctionDress.signs, ...highway.signs].filter((g) => !beyondSeam([g.x, g.z])),
};
await writeFile(`${outDir}/manifest.json`, JSON.stringify(manifest));
await writeFile(`${outDir}/world.json`, JSON.stringify(worldData()));
if (airport) await writeFile(`${outDir}/airport.json`, JSON.stringify(airport.data));
await writeFile(`${outDir}/debug.svg`, debugSvg());
// The piers placed, for scripts/map/check-structures.ts (not shipped with the game).
await mkdir('data/debug', { recursive: true });
await writeFile(`data/debug/${zone.id}.structures.json`, JSON.stringify({ piers: PIERS.map((q) => ({ ...q, x: +q.x.toFixed(2), z: +q.z.toFixed(2), yaw: +q.yaw.toFixed(4), top: +q.top.toFixed(2) })) }));
if (spawns[0]) {
  await writeFile(`${outDir}/debug-spawn.svg`, debugSvg([spawns[0].x, spawns[0].z, 160]));
  await writeFile(`${outDir}/debug-spawn-close.svg`, debugSvg([spawns[0].x, spawns[0].z, 50]));
}

const bytes = tiles.reduce((s, t) => s + t.bytes, 0);
const tris = tiles.reduce((s, t) => s + t.tris, 0);
const biggest = tiles.reduce((m, t) => (t.bytes > m.bytes ? t : m), tiles[0]);
console.log(`${zone.name}: ${net.edges.length} road edges, ${net.junctions.length} junctions, ${osmBuildings} OSM + ${infilled} generated buildings`);
console.log(`  ${greens} green, ${waters} water, ${rails} rail ways, ${platforms} platforms, ${walls} walls (opened for a street in ${wallGaps} places), ${Math.round(parapetGaps.m)} m of deck wall left out at joins, ${gates} gates, masjid ${masjidRel ? 'yes' : 'no'}`);
console.log(`  ${tiles.length} tiles, ${(bytes / 1048576).toFixed(1)} MB, ${(tris / 1e6).toFixed(2)} M tris; biggest ${biggest.file} ${(biggest.bytes / 1048576).toFixed(2)} MB / ${biggest.tris} tris`);
console.log(`  furniture: ${JSON.stringify(furniture)}`);
console.log(`  streets: islands ${JSON.stringify(islandStats)}, junctions ${JSON.stringify(junctionDress.stats)}, median plants ${medianPlants}, bollards ${footStats.bollards}`);
console.log(`  highway: ${JSON.stringify(highway.stats)}`);
console.log(`  tracks: ${JSON.stringify(tracks)}`);
console.log(`  piers: ${PIERS.length} (flyover piers moved off lanes ${pierStats.moved}, portal frames ${pierStats.frames}, dropped ${pierStats.dropped}); rail: ${JSON.stringify(railStats)}`);
console.log(`  spawns: ${spawns.map((s) => s.name).join(', ')}`);
for (const s of spawns) if (s.view) console.log(`    ${s.view.clear ? 'ok ' : 'BLOCKED'} ${s.name}: ${s.view.d} m from it`);
console.log(`  built in ${((performance.now() - t0) / 1000).toFixed(1)} s -> ${outDir}`);

function debugSvg(focus?: [number, number, number]) {
  const W = maxX - minX, H = maxZ - minZ;
  // +X is west, so mirror x to draw north-up with east on the right.
  const X = (x: number) => (maxX - x).toFixed(1), Z = (z: number) => (maxZ - z).toFixed(1);
  const vb = focus ? `${(maxX - focus[0] - focus[2]).toFixed(0)} ${(maxZ - focus[1] - focus[2]).toFixed(0)} ${focus[2] * 2} ${focus[2] * 2}` : `0 0 ${W.toFixed(0)} ${H.toFixed(0)}`;
  const out: string[] = [`<svg xmlns="http://www.w3.org/2000/svg" viewBox="${vb}" style="background:#d8d2c4">`];
  for (const a of areaPolys) for (const rg of a.rings) {
    const fill = isWater(a.tags) ? '#7fa6c6' : isGreen(a.tags) || a.tags.historic === 'castle' ? '#a9c48c' : null;
    if (fill) out.push(`<polygon fill="${fill}" points="${rg.map((p) => `${X(p[0])},${Z(p[1])}`).join(' ')}"/>`);
  }
  for (const ed of net.edges) out.push(`<polyline fill="none" stroke="${ed.elev.some((v) => v > 0.3) ? '#c0392b' : ed.spec.sandstone ? '#c98a5a' : '#555'}" stroke-width="${(ed.spec.halfW * 2).toFixed(1)}" stroke-linecap="round" points="${ed.pts.map((p) => `${X(p[0])},${Z(p[1])}`).join(' ')}"/>`);
  for (const w of ways) {
    const h = w.tags.highway;
    if (!h || !['footway', 'path', 'steps', 'cycleway'].includes(h) && !(h === 'pedestrian' && w.tags.area === 'yes')) continue;
    const pts = ring(w);
    out.push(`<polyline fill="${w.tags.area === 'yes' ? '#e8b48a88' : 'none'}" stroke="#2e86de" stroke-width="1" points="${pts.map((p) => `${X(p[0])},${Z(p[1])}`).join(' ')}"/>`);
  }
  for (const j of net.junctions) out.push(`<polygon fill="#777" points="${j.poly.map((p) => `${X(p[0])},${Z(p[1])}`).join(' ')}"/>`);
  for (const b of defs) out.push(`<polygon fill="${b.id >= 1_000_000 ? '#c7a77f' : b.style === 'sandstone' || b.style === 'marble' ? '#a0442a' : '#8c6d52'}" points="${b.poly.map((p) => `${X(p[0])},${Z(p[1])}`).join(' ')}"/>`);
  for (let i = 0; i * TILE < W; i++) out.push(`<line x1="${(W - i * TILE).toFixed(0)}" y1="0" x2="${(W - i * TILE).toFixed(0)}" y2="${H.toFixed(0)}" stroke="#0003"/>`);
  for (let j = 0; j * TILE < H; j++) out.push(`<line x1="0" y1="${(H - j * TILE).toFixed(0)}" x2="${W.toFixed(0)}" y2="${(H - j * TILE).toFixed(0)}" stroke="#0003"/>`);
  for (const s of spawns) out.push(`<circle cx="${X(s.x)}" cy="${Z(s.z)}" r="${focus ? 2 : 9}" fill="#e74c3c"/><text x="${X(s.x)}" y="${(+Z(s.z) - 14).toFixed(0)}" font-size="28" text-anchor="middle">${s.name}</text>`);
  out.push('</svg>');
  return out.join('\n');
}

/**
 * Runtime data besides the tiles: the road graph (minimap, GPS, traffic and
 * pedestrians), area outlines and building footprints for the map screens,
 * and named places. Building footprints are packed as base64 Int16 in
 * quarter metres to keep the file small.
 */
/**
 * The parts of a polyline (with per-point heights) on this side of every seam. cutA / cutB mark
 * ends made by the cut, at the line itself.
 */
function seamPieces(pts: P[], y: number[]) {
  const out: { pts: P[]; y: number[]; cutA: boolean; cutB: boolean }[] = [];
  if (!planes.length) return [{ pts, y, cutA: false, cutB: false }];
  const inside = (p: P) => !beyondSeam(p);
  let cur: { pts: P[]; y: number[]; cutA: boolean; cutB: boolean } | null = inside(pts[0]) ? { pts: [pts[0]], y: [y[0]], cutA: false, cutB: false } : null;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i], ia = inside(a), ib = inside(b);
    if (ia !== ib) {
      // Where the segment meets the line it crosses.
      let f = 1;
      for (const pl of planes) {
        const k = pl.axis >> 1, da = (a[k] - pl.at) * pl.keep, db = (b[k] - pl.at) * pl.keep;
        if ((da < 0) !== (db < 0)) f = Math.min(f, da / (da - db));
      }
      const c: P = [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f], cy = y[i - 1] + (y[i] - y[i - 1]) * f;
      if (ia && cur) {
        cur.pts.push(c);
        cur.y.push(cy);
        cur.cutB = true;
        out.push(cur);
        cur = null;
      } else cur = { pts: [c], y: [cy], cutA: true, cutB: false };
    }
    if (ib && cur) {
      cur.pts.push(b);
      cur.y.push(y[i]);
    }
  }
  if (cur) out.push(cur);
  return out.filter((pc) => pc.pts.length >= 2 && dist(pc.pts[0], pc.pts[pc.pts.length - 1]) > 0.5);
}

function worldData() {
  const r1 = (v: number) => Math.round(v * 10) / 10;
  const nodeIdx = new Map<number, number>();
  const nodes: number[][] = [];
  const node = (id: number) => {
    let i = nodeIdx.get(id);
    if (i === undefined) {
      const p = net.nodePos.get(id)!;
      i = nodes.length;
      nodeIdx.set(id, i);
      nodes.push([r1(p[0]), r1(p[1]), r1(net.nodeElev.get(id) ?? 0)]);
    }
    return i;
  };
  // A road crossing a seam stops at the line here (a dead end the neighbour's map continues).
  const cutNode = (p: P, y: number) => {
    nodes.push([r1(p[0]), r1(p[1]), r1(y)]);
    return nodes.length - 1;
  };
  const edges = net.edges.flatMap((e) => seamPieces(e.pts, e.elev).map((pc) => ({
    a: pc.cutA ? cutNode(pc.pts[0], pc.y[0]) : node(e.a), b: pc.cutB ? cutNode(pc.pts[pc.pts.length - 1], pc.y[pc.y.length - 1]) : node(e.b),
    pts: pc.pts.flatMap((p) => [r1(p[0]), r1(p[1])]),
    y: pc.y.map((v) => Math.round(v * 100) / 100),
    w: e.spec.halfW, l: e.spec.lanesTotal, o: e.spec.oneway ? 1 : 0, r: e.spec.rank, c: e.spec.cls,
    n: e.spec.name, sl: e.spec.swL, sr: e.spec.swR, p: e.spec.sandstone ? 1 : 0,
  })));
  const areas = areaPolys.flatMap((a) => {
    const kind = isWater(a.tags) ? 'water' : isGreen(a.tags) || a.tags.historic === 'castle' ? 'green' : null;
    return kind ? a.rings.filter((rg) => !rg.every(beyondSeam)).map((rg) => ({ k: kind as string, pts: rg.flatMap((p) => [Math.round(p[0]), Math.round(p[1])]) })) : [];
  }).concat(airport?.paved ?? []);
  const counts: number[] = [], coords: number[] = [], heights: number[] = [];
  for (const b of defs) {
    if (beyondSeam(centroid(b.poly))) continue;
    counts.push(b.poly.length);
    heights.push(Math.min(255, Math.round(b.height)));
    for (const p of b.poly) coords.push(Math.round(p[0] * 4), Math.round(p[1] * 4));
  }
  const b64 = (a: ArrayBufferView) => Buffer.from(a.buffer, a.byteOffset, a.byteLength).toString('base64');
  const places: { name: string; x: number; z: number; kind: string }[] = [];
  const addPlace = (name: string, p: P, kind: string) => !beyondSeam(p) && places.push({ name, x: Math.round(p[0]), z: Math.round(p[1]), kind });
  if (fortPoly.length) addPlace('Red Fort', fortC, 'landmark');
  if (masjidRel) addPlace('Jama Masjid', cityCentre, 'landmark');
  if (lahori) addPlace('Lahori Gate', lahoriC, 'landmark');
  if (hasIndiaGate) addPlace('India Gate', igC, 'landmark');
  if (zone.id === 'central') addPlace('Connaught Place', cp, 'landmark');
  for (const w of ways) {
    const n = w.tags['name:en'] ?? w.tags.name;
    if (!n || !/^[\x20-\x7e]+$/.test(n)) continue;
    if (w.tags.place || w.tags.tourism === 'attraction' || (w.tags.amenity === 'place_of_worship' && w.tags.building && closed(w) && Math.abs(signedArea(ring(w))) > 1500)) {
      const pts = ring(w);
      if (pts.length) addPlace(n, centroid(pts), w.tags.amenity === 'place_of_worship' ? 'worship' : 'place');
    }
  }
  // Monuments among them are landmarks: the area title and the location above the minimap name
  // them when you're close.
  const MONUMENTAL = /\b(gate|fort|masjid|mandir|gurdwara|ghat|tomb|dargah|baoli|mantar|memorial|burj|khamba)\b/i;
  for (const sp of spotPlaces) {
    const kind = MONUMENTAL.test(sp.name) ? 'landmark' : 'place';
    const had = places.find((q) => q.name === sp.name);
    if (!had) addPlace(sp.name, sp.p, kind);
    else if (kind === 'landmark') had.kind = kind;
  }
  // Smaller places (shown when the map is zoomed in): monuments, gates, markets, big parks and
  // stadiums, railway stations. One label per name.
  const minorKinds = (t: Record<string, string>, w: OsmWay) =>
    ['monument', 'memorial', 'fort', 'tomb', 'city_gate', 'ruins'].includes(t.historic ?? '') ||
    t.amenity === 'marketplace' || t.shop === 'mall' || t.tourism === 'museum' ||
    (t.railway === 'station' && t.station !== 'subway') ||
    (['park', 'stadium', 'garden'].includes(t.leisure ?? '') && closed(w) && Math.abs(signedArea(ring(w))) > 15000);
  for (const w of ways) {
    const n = nameOf(w.tags);
    if (!n || !/^[\x20-\x7e]+$/.test(n) || w.tags.highway || places.some((q) => q.name === n) || !minorKinds(w.tags, w)) continue;
    const pts = ring(w);
    if (!pts.length) continue;
    const c = centroid(closed(w) ? positive(pts) : pts);
    if (c[0] > minX && c[0] < maxX && c[1] > minZ && c[1] < maxZ) addPlace(n, c, 'minor');
  }
  // Named flyovers, labelled on the map at the middle of their longest stretch.
  const flyovers = new Map<string, P[]>();
  for (const w of ways) {
    const n = (w.tags['name:en'] ?? w.tags.name ?? '').replace(/ Ramp$/i, '');
    if (!w.tags.highway || !w.tags.bridge || w.tags.bridge === 'no' || !/flyover|setu|elevated/i.test(n) || /foot/i.test(n) || !/^[\x20-\x7e]+$/.test(n)) continue;
    const pts = ring(w);
    const len = pts.slice(1).reduce((s2, p, i) => s2 + dist(p, pts[i]), 0);
    const prev = flyovers.get(n);
    if (!prev || len > prev.slice(1).reduce((s2, p, i) => s2 + dist(p, prev[i]), 0)) flyovers.set(n, pts);
  }
  for (const [n, pts] of flyovers) {
    const mid = pts[Math.floor(pts.length / 2)];
    if (mid[0] > minX && mid[0] < maxX && mid[1] > minZ && mid[1] < maxZ) addPlace(n, mid, 'flyover');
  }
  // Rail lines (metro coloured by line) and stations.
  const inside = (p: P) => p[0] > minX && p[0] < maxX && p[1] > minZ && p[1] < maxZ;
  // OSM splits a line into many short ways: chain ways of the same kind and name end to end.
  const chains: typeof railLines = [];
  const close = (a: P, b: P) => Math.hypot(a[0] - b[0], a[1] - b[1]) < 1;
  const pool = railLines.map((l) => ({ ...l, pts: [...l.pts], y: [...l.y] }));
  while (pool.length) {
    const cur = pool.shift()!;
    let grown = true;
    while (grown) {
      grown = false;
      for (let i = 0; i < pool.length; i++) {
        const o = pool[i];
        if (o.metro !== cur.metro || (o.name && cur.name && o.name !== cur.name) || (o.y[0] < 0) !== (cur.y[0] < 0)) continue;
        const a0 = cur.pts[0], a1 = cur.pts[cur.pts.length - 1], b0 = o.pts[0], b1 = o.pts[o.pts.length - 1];
        if (close(a1, b0)) { cur.pts.push(...o.pts.slice(1)); cur.y.push(...o.y.slice(1)); }
        else if (close(a1, b1)) { cur.pts.push(...o.pts.slice(0, -1).reverse()); cur.y.push(...o.y.slice(0, -1).reverse()); }
        else if (close(a0, b1)) { cur.pts.unshift(...o.pts.slice(0, -1)); cur.y.unshift(...o.y.slice(0, -1)); }
        else if (close(a0, b0)) { cur.pts.unshift(...o.pts.slice(1).reverse()); cur.y.unshift(...o.y.slice(1).reverse()); }
        else continue;
        cur.name ||= o.name;
        cur.colour ||= o.colour;
        pool.splice(i, 1);
        grown = true;
        break;
      }
    }
    chains.push(cur);
  }
  // Keep only the parts on (or just off) the map: OSM hands back whole ways, tens of km long.
  const near = (p: P) => p[0] > minX - 150 && p[0] < maxX + 150 && p[1] > minZ - 150 && p[1] < maxZ + 150;
  const clipped: typeof railLines = [];
  for (const l of chains) {
    let run: P[] = [], ys: number[] = [];
    const flush = () => {
      if (run.length >= 2) clipped.push({ ...l, pts: run, y: ys });
      run = [];
      ys = [];
    };
    l.pts.forEach((p, i) => {
      if (near(p)) {
        run.push(p);
        ys.push(l.y[i]);
      } else flush();
    });
    flush();
  }
  // And cut at a seam, as the roads are: each map's trains run on its own side of the line, and
  // the neighbour's run on theirs (ZoneLinks), so a train is never drawn twice.
  const ownSide = clipped.flatMap((l) => seamPieces(l.pts, l.y).map((pc) => ({ ...l, pts: pc.pts, y: pc.y })));
  const rails = ownSide.map((l) => ({
    n: l.name, m: l.metro ? 1 : 0, c: l.colour,
    pts: l.pts.flatMap((p) => [Math.round(p[0] * 10) / 10, Math.round(p[1] * 10) / 10]),
    y: l.y.map((v) => Math.round(v * 10) / 10),
  }));
  const stations: { n: string; x: number; z: number; m: number; e: number }[] = [];
  for (const nd of tagged) {
    const t = nd.tags!;
    const p = proj.project(nd.lat, nd.lon);
    if (!inside(p)) continue;
    const metro = t.station === 'subway' || t.subway === 'yes' || /metro/i.test(t.network ?? '') || t.railway === 'subway_entrance' ? 1 : 0;
    const name = t['name:en'] ?? t.name ?? '';
    if (t.railway === 'subway_entrance') stations.push({ n: name, x: Math.round(p[0]), z: Math.round(p[1]), m: 1, e: 1 });
    else if (t.railway === 'station' || t.railway === 'halt' || (t.public_transport === 'station' && (t.train === 'yes' || t.subway === 'yes' || t.light_rail === 'yes'))) {
      if (t.bus === 'yes' || t.amenity === 'bus_station') continue;
      if (!name || stations.some((s) => s.e === 0 && s.n === name)) continue;
      stations.push({ n: name, x: Math.round(p[0]), z: Math.round(p[1]), m: metro, e: 0 });
    }
  }
  return {
    version: 1, bounds: [minX, minZ, maxX, maxZ], nodes, edges, areas, places, rails, stations,
    buildings: { count: counts.length, counts: b64(new Uint8Array(counts)), heights: b64(new Uint8Array(heights)), coords: b64(new Int16Array(coords)) },
  };
}
