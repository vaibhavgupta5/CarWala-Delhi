/**
 * Indira Gandhi International Airport, built from its OpenStreetMap aerodrome: runways with their
 * paint, taxiways, aprons, stands, terminals with jet bridges, control towers, hangars, the
 * perimeter wall and its gates. All of it is drivable.
 *
 * Two steps, both for the 'airport' part only (see build-map.ts):
 *  - prepareAirport, before the road net is built: finds the airfield (a raster grown from the
 *    paving, cut by the public roads) and takes out of `ways` what must not be built on it as town
 *    (service roads with their poles and traffic, compound walls, ponds).
 *  - emitAirport, before the generated buildings: builds the airport, marks it as occupied, and
 *    returns what the game needs at runtime (public/maps/airport/airport.json, src/world/Airport.ts).
 */
import {
  type P, type Projection, add, sub, scale, dot, cross, norm, perp, dist, lerp2, cleanRing, positive, signedArea, centroid, pointInPoly, obb,
  cumulative, at, miters, SegmentGrid, mulberry32,
} from './geo.ts';
import { MAT, SURF, PROP, triangulate, setSeamClip, type TileWorld, type Tile, type V3, type RGB } from './mesh.ts';
import type { OsmWay, RoadNet } from './roads.ts';
import type { Occupancy } from './buildings.ts';
import {
  type Front, type Life, KEPT, STYLE, emitBlock, emitCanopy, emitCarPark, emitDecks, emitFireStation, emitForecourt, emitHoardings, emitKerbParking, emitLawns, emitLot, newLife, rect, wayOf,
} from './airport-town.ts';

interface Node { type: 'node'; id: number; lat: number; lon: number; tags?: Record<string, string> }
type Tags = Record<string, string>;
interface Line { id: number; ids: number[]; pts: P[]; tags: Tags }

/** Heights: each layer a little over the one below, so wheels and the eye both get the top one. */
const Y = { grass: 0.01, apron: 0.018, service: 0.024, shoulder: 0.027, taxi: 0.03, runway: 0.036, paint: 0.054 };
const TAXI_HW = 11.5;
const SERVICE_HW = 3.5;
/**
 * Glass: one of two panes kept clear for this in the brick facade's texture (512 x 256; see facade() in
 * src/world/delhi/materials.ts), stretched over a whole bay: blue by day, lit from inside at night, in a material the
 * city already has.
 */
const GLASS = MAT.facadeB;
type UV = [number, number];
const pane = (x0: number, x1: number, y0: number, y1: number): UV[] => [[x0 / 512, 1 - y1 / 256], [x1 / 512, 1 - y1 / 256], [x1 / 512, 1 - y0 / 256], [x0 / 512, 1 - y0 / 256]];
const WARM = pane(167, 178, 50, 61), COOL = pane(206, 217, 50, 61);
const MULLION: RGB = [0.8, 0.82, 0.84];
/** Painted metal: matte, no texture, coloured per vertex. */
const PAINTED = MAT.tank;
/**
 * Airfield tarmac: in the road paint's material (one mesh with the markings), which draws it by its uv, metres along
 * and across the strip plus 200 across per kind, with dust and tyre rubber (0..1) coded in its colour (see
 * src/world/delhi/groundNodes.ts). Paint itself has no uv.
 */
const TARMAC = { runway: 1, concrete: 2, taxi: 3 } as const, GREY = { 1: 27, 2: 61, 3: 31 } as const;
type Tarmac = 1 | 2 | 3;
const tarColor = (kind: Tarmac, dust: number, rubber: number): RGB => {
  const g = GREY[kind];
  return [(g + Math.round(dust * 12)) / 255, g / 255, (g - Math.round(rubber * 12)) / 255];
};

/** Red over green tells the lawn's shader that nobody waters this (groundNodes.ts). */
const DRY: RGB = [0.93, 0.9, 0.78];

const WHITE: RGB = [0.95, 0.95, 0.93];
const YELLOW: RGB = [0.98, 0.76, 0.1];
const ROOF: RGB = [0.86, 0.88, 0.9];
const PALE: RGB = [0.8, 0.8, 0.78];
const DARK: RGB = [0.16, 0.17, 0.19];
const RED: RGB = [0.78, 0.1, 0.08];

// --- The airfield raster --------------------------------------------------------------------------
const CELL = 8;
class Raster {
  readonly w: number;
  readonly h: number;
  readonly c: Uint8Array;
  readonly x0: number;
  readonly z0: number;
  constructor(x0: number, z0: number, x1: number, z1: number) {
    this.x0 = x0;
    this.z0 = z0;
    this.w = Math.ceil((x1 - x0) / CELL);
    this.h = Math.ceil((z1 - z0) / CELL);
    this.c = new Uint8Array(this.w * this.h);
  }
  centre(i: number, j: number): P {
    return [this.x0 + (i + 0.5) * CELL, this.z0 + (j + 0.5) * CELL];
  }
  private box(x0: number, z0: number, x1: number, z1: number, f: (p: P) => boolean, v: number) {
    for (let j = Math.max(0, Math.floor((z0 - this.z0) / CELL)); j <= Math.min(this.h - 1, Math.floor((z1 - this.z0) / CELL)); j++)
      for (let i = Math.max(0, Math.floor((x0 - this.x0) / CELL)); i <= Math.min(this.w - 1, Math.floor((x1 - this.x0) / CELL)); i++)
        if (f(this.centre(i, j))) this.c[j * this.w + i] = v;
  }
  line(pts: P[], r: number, v = 1) {
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1], b = pts[i];
      this.box(Math.min(a[0], b[0]) - r, Math.min(a[1], b[1]) - r, Math.max(a[0], b[0]) + r, Math.max(a[1], b[1]) + r, (p) => segDist(p, a, b) <= r, v);
    }
  }
  poly(ring: P[], margin: number, v = 1) {
    const xs = ring.map((p) => p[0]), zs = ring.map((p) => p[1]);
    this.box(Math.min(...xs), Math.min(...zs), Math.max(...xs), Math.max(...zs), (p) => pointInPoly(p, ring), v);
    if (margin > 0) this.line([...ring, ring[0]], margin, v);
  }
  at(p: P) {
    const i = Math.floor((p[0] - this.x0) / CELL), j = Math.floor((p[1] - this.z0) / CELL);
    return i >= 0 && j >= 0 && i < this.w && j < this.h ? this.c[j * this.w + i] : 0;
  }
  /** Connected areas of cells equal to v: [cells, touches the edge]. */
  areas(v: number) {
    const seen = new Uint8Array(this.c.length), out: { cells: number[]; edge: boolean }[] = [];
    for (let s = 0; s < this.c.length; s++) {
      if (seen[s] || this.c[s] !== v) continue;
      const cells = [s];
      let edge = false;
      seen[s] = 1;
      for (let k = 0; k < cells.length; k++) {
        const q = cells[k], i = q % this.w, j = (q - i) / this.w;
        if (!i || !j || i === this.w - 1 || j === this.h - 1) edge = true;
        for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const a = i + di, b = j + dj;
          if (a < 0 || b < 0 || a >= this.w || b >= this.h) continue;
          const n = b * this.w + a;
          if (!seen[n] && this.c[n] === v) {
            seen[n] = 1;
            cells.push(n);
          }
        }
      }
      out.push({ cells, edge });
    }
    return out;
  }
}

function segDist(p: P, a: P, b: P) {
  const ab = sub(b, a);
  const t = Math.max(0, Math.min(1, dot(sub(p, a), ab) / (dot(ab, ab) || 1)));
  return dist(p, lerp2(a, b, t));
}

/** Douglas-Peucker. */
function simplify(pts: P[], tol: number): P[] {
  if (pts.length < 3) return pts;
  let far = 0, fi = 0;
  const a = pts[0], b = pts[pts.length - 1];
  for (let i = 1; i < pts.length - 1; i++) {
    const d = segDist(pts[i], a, b);
    if (d > far) {
      far = d;
      fi = i;
    }
  }
  if (far <= tol) return [a, b];
  return [...simplify(pts.slice(0, fi + 1), tol).slice(0, -1), ...simplify(pts.slice(fi), tol)];
}

// --- Runways ----------------------------------------------------------------------------------------
interface Runway {
  /** Names by the end you start from: [0] at `a` heading along u, [1] at `b`. */
  names: [string, string];
  a: P;
  b: P;
  /** a -> b. */
  u: P;
  len: number;
  hw: number;
  /** Landing thresholds, metres from a. */
  thr: [number, number];
  /** Concrete stretches, metres from a. */
  concrete: [number, number][];
}

function findRunways(lines: Line[]): Runway[] {
  const out: Runway[] = [];
  const parts = lines.filter((l) => l.tags.aeroway === 'runway' || l.tags.aeroway === 'stopway');
  // Compass bearing of a direction (+x is west, +z north).
  const bearing = (u: P) => ((Math.atan2(-u[0], u[1]) * 180) / Math.PI + 360) % 360;
  for (const m of parts.filter((l) => l.tags.ref)) {
    let u = norm(sub(m.pts[m.pts.length - 1], m.pts[0]));
    const names = m.tags.ref.split('/') as [string, string];
    const off = Math.abs(((bearing(u) - parseInt(names[0], 10) * 10 + 540) % 360) - 180);
    if (off > 90) u = scale(u, -1);
    const o = m.pts[0], n = perp(u);
    const mine = parts.filter((l) => l.pts.every((p) => Math.abs(dot(sub(p, o), n)) < 25));
    const s = (p: P) => dot(sub(p, o), u);
    const all = mine.flatMap((l) => l.pts), s0 = Math.min(...all.map(s)), s1 = Math.max(...all.map(s));
    // The centre line through all of its points (least squares would do; the end points are surveyed).
    const near = (v: number) => all.reduce((q, p) => (Math.abs(s(p) - v) < Math.abs(s(q) - v) ? p : q));
    const a = near(s0), b = near(s1), ax = norm(sub(b, a)), len = dist(a, b);
    const along = (p: P) => dot(sub(p, a), ax);
    const span = (l: Line): [number, number] => [Math.min(...l.pts.map(along)), Math.max(...l.pts.map(along))];
    // Displaced pieces and stopways touching an end push the landing threshold in.
    const disp = mine.filter((l) => l.tags.runway === 'displaced_threshold' || l.tags.aeroway === 'stopway').map(span).sort((x, y) => x[0] - y[0]);
    let t0 = 0, t1 = len;
    for (const d of disp) if (d[0] < t0 + 2) t0 = Math.max(t0, d[1]);
    for (const d of [...disp].sort((x, y) => y[1] - x[1])) if (d[1] > t1 - 2) t1 = Math.min(t1, d[0]);
    out.push({
      names, a, b, u: ax, len, hw: (parseFloat(m.tags.width) || 45) / 2, thr: [t0, t1],
      concrete: mine.filter((l) => /concrete/.test(l.tags.surface ?? '')).map(span),
    });
  }
  return out;
}

const onRunway = (r: Runway, p: P, m = 0) => {
  const d = sub(p, r.a), s = dot(d, r.u);
  return s > -m && s < r.len + m && Math.abs(cross(r.u, d)) < r.hw + m;
};

// --- Step 1: the airfield ------------------------------------------------------------------------
export interface Airfield {
  air: Raster;
  proj: Projection;
  runways: Runway[];
  taxis: Line[];
  aprons: P[][];
  /** Airside service roads, taken out of the road net and paved here. */
  service: Line[];
  bridges: Line[];
  terminals: { id: number; ring: P[]; name: string }[];
  hangars: { id: number; ring: P[] }[];
  towers: { id: number; ring: P[] }[];
  nodes: Node[];
  /** The kerbs in front of the terminals. */
  fronts: Front[];
  /** Buildings on the public side made here: hotels, offices, the multi-storey car park. */
  blocks: { id: number; ring: P[]; name?: string; h: number; kind: 'glass' | 'decks' }[];
  /** Car parks and empty lots on the public side. */
  parks: { id: number; ring: P[] }[];
  lots: { id: number; ring: P[] }[];
  /** OSM ids of the buildings made here (build-map must not build them again). */
  built: Set<number>;
  bounds: [number, number, number, number];
}

export function prepareAirport(o: {
  elements: unknown[];
  ways: OsmWay[];
  pos: Map<number, P>;
  proj: Projection;
  bounds: [number, number, number, number];
}): Airfield {
  const { ways, pos, proj, bounds } = o;
  const els = o.elements as (OsmWay | Node)[];
  const line = (w: OsmWay): Line => ({ id: w.id, ids: w.nodes, pts: w.nodes.map((n) => pos.get(n)).filter((p): p is P => !!p), tags: w.tags });
  const all = els.filter((e): e is OsmWay => e.type === 'way' && !!e.tags && !!e.geometry).map(line).filter((l) => l.pts.length > 1);
  terminal1Road(ways, all, pos);
  const aero = (k: string) => all.filter((l) => l.tags.aeroway === k);
  const runways = findRunways(all);
  const taxis = aero('taxiway');
  const aprons = aero('apron').map((l) => positive(cleanRing(l.pts))).filter((r) => r.length > 2);
  const hangars = aero('hangar').map((l) => ({ id: l.id, ring: positive(cleanRing(l.pts)) }));
  const terminals = aero('terminal').map((l) => ({ id: l.id, ring: positive(cleanRing(l.pts)), name: l.tags.name ?? '' }));
  const towers = aero('tower').map((l) => ({ id: l.id, ring: positive(cleanRing(l.pts)) }));
  const { blocks, parks, lots } = publicSide(els, line, proj);
  const built = new Set([...hangars, ...terminals, ...towers, ...blocks].map((b) => b.id));
  // A hut on Terminal 3's lawn, right before the hall: it would be made a town house with shops.
  built.add(1182816023);
  const fronts = terminalFronts(terminals);

  const air = new Raster(...bounds);
  const paving = (v: number) => {
    for (const r of runways) air.line([add(r.a, scale(r.u, -60)), add(r.b, scale(r.u, 60))], r.hw + 85, v);
    for (const t of taxis) air.line(t.pts, 38, v);
    for (const a of aprons) air.poly(a, 16, v);
  };
  paving(1);
  const inside = (pts: P[]) => {
    const cum = cumulative(pts), n = Math.max(2, Math.ceil(cum[cum.length - 1] / 8));
    let k = 0;
    for (let i = 0; i <= n; i++) if (air.at(at(pts, cum, (cum[cum.length - 1] * i) / n).p)) k++;
    return k / (n + 1);
  };
  // Service roads on the airfield are the airport's own; every other road stays public and is cut out.
  const DRIVE = /^(motorway|trunk|primary|secondary|tertiary|unclassified|residential|living_street|service)(_link)?$/;
  const roads = all.filter((l) => DRIVE.test(l.tags.highway ?? '') && !l.tags.tunnel);
  const service: Line[] = [];
  const airside = new Set<number>();
  for (const l of roads) {
    const own = l.tags.highway === 'service' && !/parking|drive-through/.test(l.tags.service ?? '');
    if (own && inside(l.pts) > (/private|no/.test(l.tags.access ?? '') ? 0.35 : 0.8)) {
      service.push(l);
      airside.add(l.id);
    }
  }
  const kept = new Set(ways.map((w) => w.id));
  for (const l of roads) if (!airside.has(l.id) && kept.has(l.id)) air.line(l.pts, 10, 0);
  // Pockets of grass between taxiways belong to it; scraps of it cut off by roads don't.
  for (const g of air.areas(0)) if (!g.edge && g.cells.length * CELL * CELL < 700_000) {
    const road = roads.some((l) => !airside.has(l.id) && kept.has(l.id) && l.pts.some((p) => {
      const i = Math.floor((p[0] - air.x0) / CELL), j = Math.floor((p[1] - air.z0) / CELL);
      return g.cells.includes(j * air.w + i);
    }));
    const town = all.some((l) => l.tags.building && !l.tags.aeroway && g.cells.length > 300 && g.cells.includes(Math.floor((l.pts[0][1] - air.z0) / CELL) * air.w + Math.floor((l.pts[0][0] - air.x0) / CELL)));
    if (!road && !town) for (const c of g.cells) air.c[c] = 1;
  }
  for (const g of air.areas(1)) if (g.cells.length * CELL * CELL < 60_000) for (const c of g.cells) air.c[c] = 0;

  // What the town build must leave alone on the airfield.
  const near = (pts: P[], r: number) => pts.some((p) => air.at(p) || [0, 1, 2, 3, 4, 5, 6, 7].some((k) => air.at([p[0] + Math.cos(k * 0.785) * r, p[1] + Math.sin(k * 0.785) * r])));
  const have = new Set<number>();
  const keep = ways.filter((w) => {
    const t = w.tags;
    if (airside.has(w.id) || built.has(w.id)) return false;
    const pts = line(w).pts;
    if (!pts.length) return true;
    if (t.barrier && !t.building && near(pts, 45)) return false;
    if ((t.natural === 'water' || t.landuse === 'reservoir' || t.waterway) && near(pts, 0)) return false;
    if (/^(footway|path|cycleway|track|steps|pedestrian)$/.test(t.highway ?? '') && inside(pts) > 0.2) return false;
    if (t.building) have.add(w.id);
    return true;
  });
  // Cargo sheds, fire stations and offices beside the aprons (outside the corridor of main roads).
  for (const e of els) {
    if (e.type !== 'way' || !e.tags?.building || !e.geometry || have.has(e.id) || built.has(e.id)) continue;
    const l = line(e), r = cleanRing(l.pts);
    if (r.length < 3 || Math.abs(signedArea(r)) < 250) continue;
    if (!/residential|apartments|house/.test(e.tags.building) && near([centroid(positive(r))], 60)) keep.push(e);
  }
  ways.length = 0;
  for (const w of keep) ways.push(w);
  return {
    air, proj, runways, taxis, aprons, service, terminals, hangars, towers, built, bounds, fronts, blocks, parks, lots,
    bridges: aero('jet_bridge'), nodes: els.filter((e): e is Node => e.type === 'node' && !!e.tags),
  };
}

/**
 * Terminal 1's front as OSM has it is a tangle of ramps through the building: one road along the
 * whole front instead, from Ullan Batar Road at its south end to the way out at its north end.
 */
const T1_DROP = new Set([482876861, 482876862, 478814592, 1420918019, 1530278895, 1463030630, 1463030629, 1430595066, 187993684, 1182195667, 187993676, 1391510546, 243170317, 243170318, 243170319, 243170323, 243170325, 243170329, 243170330, 243170331, 235103558]);
const T1_FROM = 187993666, T1_TO = 1391510545, T1_WALL: [P, P] = [[-2690, 487], [-2810, 665]], T1_ROAD = 17;
function terminal1Road(ways: OsmWay[], all: Line[], pos: Map<number, P>) {
  const from = all.find((l) => l.id === T1_FROM), to = all.find((l) => l.id === T1_TO);
  if (!from || !to) return;
  const u = norm(sub(T1_WALL[1], T1_WALL[0])), n = perp(u), len = dist(T1_WALL[0], T1_WALL[1]);
  const at1 = (a: number): P => add(T1_WALL[0], add(scale(u, a), scale(n, T1_ROAD)));
  const end = from.pts[from.pts.length - 1], pts: P[] = [[end[0] - 1, end[1] + 22], [end[0] - 13, end[1] + 45], at1(-14), at1(0), at1(50), at1(100), at1(150), at1(len - 16)];
  const ids = pts.map((_, i) => 9_000_000_000 + i);
  ids.forEach((id, i) => pos.set(id, pts[i]));
  const road = wayOf(9_000_000_100, [from.ids[from.ids.length - 1], ...ids, to.ids[1]], { highway: 'tertiary', oneway: 'yes', lanes: '3', name: 'Terminal 1 Departure Road' });
  for (const list of [ways, all] as { id: number }[][]) for (let i = list.length - 1; i >= 0; i--) if (T1_DROP.has(list[i].id)) list.splice(i, 1);
  ways.push(road);
  all.push({ id: road.id, ids: road.nodes, pts: road.nodes.map((q) => pos.get(q)!), tags: road.tags });
}

/** The landward wall of a building as a front: the side facing `land`. */
function terminalFronts(terminals: Airfield['terminals']): Front[] {
  const out: Front[] = [];
  const t3 = terminals.find((t) => t.name === 'Terminal 3');
  if (t3) {
    const { p, u, v, hu, hv } = hallFrame(t3.ring, terminals);
    // Along the way the departure road runs.
    const s = dot(u, [0.505, 0.863]) > 0 ? 1 : -1;
    // The front wall proper: the hall is narrower there than the building behind it.
    const w = scale(u, s), o = p(-hu * s, hv), on = t3.ring.map((q) => sub(q, o)).filter((q) => dot(q, v) > -4).map((q) => dot(q, w)), a0 = Math.min(...on), a1 = Math.max(...on);
    out.push({ name: 'Terminal 3', o: add(o, scale(w, a0)), u: w, n: v, len: a1 - a0, y: 6.8, out: 33 });
  }
  const t1 = terminals.find((t) => t.name === 'Terminal 1');
  if (t1) {
    // The building's own corners nearest to where the road was laid out from.
    const near = (q: P) => t1.ring.reduce((s, c) => (dist(c, q) < dist(s, q) ? c : s));
    const [a, b] = T1_WALL.map(near), u = norm(sub(b, a));
    out.push({ name: 'Terminal 1', o: a, u, n: perp(u), len: dist(a, b) - 18, y: 0, out: 32 });
  }
  return out;
}
/** Terminal 3's main hall: u along its front, v towards the city. */
function hallFrame(ring: P[], terminals: { name: string; ring: P[] }[]) {
  const box = obb(ring), c = box.c;
  // Airside is the side the piers are on.
  const piers = terminals.filter((x) => /Domestic|International/.test(x.name)).map((x) => centroid(x.ring));
  const land = norm(piers.reduce((s, p) => sub(s, norm(sub(p, c))), [0, 0] as P));
  let v = perp(box.u), u = box.u, hu = box.hu, hv = box.hv;
  if (Math.abs(dot(v, land)) < Math.abs(dot(u, land))) [u, v, hu, hv] = [v, u, hv, hu];
  if (dot(v, land) < 0) v = scale(v, -1);
  return { c, u, v, hu, hv, p: (a: number, b: number): P => add(c, add(scale(u, a), scale(v, b))) };
}

/** Aerocity, and the ground between the terminals and the roads to them (part metres: x0, z0, x1, z1). */
const AEROCITY = [-3260, -1010, -2660, -380], LANDSIDE = [380, -500, 860, 60];
const within = (p: P, b: number[]) => p[0] > b[0] && p[0] < b[2] && p[1] > b[1] && p[1] < b[3];
/** The loop of roads before Terminal 3: lawns, no houses of the generator's. */
export const landside = (p: P) => within(p, LANDSIDE);
/** Where even the smallest road is looked after. */
export const wellKept = (p: P) => within(p, LANDSIDE) || within(p, AEROCITY);
/** What the buildings there call themselves: like the real ones, but not quite. */
const NAMES: [RegExp, string][] = [
  [/JW Marriott/i, 'JW Barriott'], [/Lemon Tree/i, 'Remon Tree Premier'], [/Worldmark 1|World Mark Tower 4/i, 'Borldmark'], [/Worldmark 2/i, 'Borldmark 2'], [/Worldmark 3/i, 'Borldmark 3'],
  [/Holiday Inn/i, 'Soliday Inn'], [/Pride Plaza/i, 'Tride Plaza'], [/Aloft/i, 'Eloft'], [/ibis/i, 'obis'], [/Roseate/i, 'Poseate House'], [/Metro Station|Delhi Aerocity/i, 'Airport Metro'],
];
function publicSide(els: (OsmWay | Node)[], line: (w: OsmWay) => Line, proj: Projection) {
  const blocks: Airfield['blocks'] = [], parks: Airfield['parks'] = [], lots: Airfield['lots'] = [];
  for (const e of els as (OsmWay & { type: string; members?: { type: string; role: string; geometry?: ({ lat: number; lon: number } | null)[] }[] })[]) {
    const t = e.tags;
    if (!t || e.type === 'node' || t.aeroway) continue;
    let pts: P[] = [];
    if (e.type === 'way' && e.geometry) pts = line(e).pts;
    // (A hotel round a court: its longest outer way, if that closes.)
    else for (const m of e.members ?? []) if (m.role === 'outer' && m.geometry && m.geometry.length > pts.length) pts = m.geometry.filter((g) => !!g).map((g) => proj.project(g!.lat, g!.lon));
    if (pts.length < 4 || dist(pts[0], pts[pts.length - 1]) > 1) continue;
    const ring = positive(cleanRing(pts)), c = centroid(ring), area = Math.abs(signedArea(ring));
    const aero = within(c, AEROCITY), land = within(c, LANDSIDE);
    if (t.building && t.building !== 'roof' && (aero || land) && area > 380) {
      const name = NAMES.find(([re]) => re.test(t.name ?? ''))?.[1], station = /station|transport/i.test(`${t.name} ${t.building}`);
      const h = station ? 11 : land ? 15 : Math.min(44, Math.max(18, 24 + (e.id % 5) * 4));
      blocks.push({ id: e.id, ring, name: name ?? (land && area > 2000 ? 'Airport Offices' : undefined), h, kind: /Parking/i.test(t.name ?? '') ? 'decks' : 'glass' });
    } else if (t.amenity === 'parking' && !t.building && area > 900 && (aero || land || c[0] < -2650)) parks.push({ id: e.id, ring });
    else if (/construction|commercial/.test(t.landuse ?? '') && aero && area > 5000) lots.push({ id: e.id, ring });
  }
  return { blocks, parks, lots };
}

// --- Step 2: building it ------------------------------------------------------------------------------
/** Runtime data (see src/world/Airport.ts). Coordinates are this part's own. */
export interface AirportData {
  version: 1;
  /** Where the part's x = z = 0 is, for placing it in the city. */
  origin: [number, number];
  runways: { names: [string, string]; a: P; b: P; hw: number; thr: [number, number] }[];
  /** x, z, yaw, class (0 narrow-body, 1 wide-body, 2 business jet), 1 if at a jet bridge, room for gear (1 on its left, 2 on its right). */
  stands: number[][];
  flights: { runway: number; dir: 1 | -1; stand: number; in: number[]; out: number[]; exit: number }[];
  /** Blue taxiway edge lights: x, z pairs in decimetres. */
  taxiLights: number[];
  /** Runway signs: x, z, yaw, text. */
  signs: [number, number, number, string][];
  windsocks: P[];
  /** Openings in the perimeter wall a car can take. */
  gates: { x: number; z: number; yaw: number; w: number; kind: string }[];
  service: number[][];
  speedRun: { x: number; z: number; yaw: number; length: number; hw: number; name: string };
  /** Far view of the ground, base64: see groundBin. */
  ground: string;
  /** Cars, people, boards, planes and vehicles that only stand there. */
  life: Life;
}

export function emitAirport(f: Airfield, o: { world: TileWorld; sky: TileWorld; net: RoadNet; occ: Occupancy }): { data: AirportData; places: { name: string; p: P }[]; paved: { k: 'paved'; pts: number[] }[]; stats: Record<string, number>; clear(): void } {
  const { world, sky, net, occ } = o;
  const { runways, taxis, aprons, air } = f;
  const stats: Record<string, number> = {};
  const r1 = (v: number) => Math.round(v * 10) / 10;
  const inApron = (p: P) => aprons.some((a) => pointInPoly(p, a));
  const inRunway = (p: P, m = 0) => runways.some((r) => onRunway(r, p, m));
  const taxiGrid = new SegmentGrid<Line>(64);
  for (const t of taxis) for (let i = 1; i < t.pts.length; i++) taxiGrid.add(t.pts[i - 1], t.pts[i], t);
  /** Nothing built here goes on the paving. */
  const onPaving = (p: P, m: number) => inRunway(p, m) || !!taxiGrid.nearest(p, TAXI_HW + m) || inApron(p);

  // The whole airfield is taken: no generated buildings, trees or tracks.
  const rects = airRects(air);
  for (const [x0, z0, x1, z1] of rects) occ.markPoly([[x0, z0], [x1, z0], [x1, z1], [x0, z1]], 1);
  for (const b of [...f.terminals, ...f.hangars, ...f.towers]) occ.markPoly(b.ring, 6);

  // --- Ground ---------------------------------------------------------------------------------------
  const quad = (a: P, b: P, c: P, d: P, y: number, mat: number, uv: number, color: RGB, collide?: number) => {
    const m = scale(add(add(a, b), add(c, d)), 0.25);
    world.face(world.tileAt(m[0], m[1]), [a, b, c, d].map((p) => [p[0], y, p[1]] as V3), [a, b, c, d].map((p) => (mat === MAT.paint ? [0, 0] : [p[0] * uv, p[1] * uv]) as [number, number]), { mat, color, collide, normal: [0, 1, 0] });
  };
  // Grass: whole rectangles inside, trimmed cells along the edge.
  for (const [x0, z0, x1, z1] of rects) {
    for (let x = x0; x < x1; ) {
      const xe = Math.min(x1, world.originX + (Math.floor((x - world.originX) / 256 + 1e-6) + 1) * 256);
      for (let z = z0; z < z1; ) {
        const ze = Math.min(z1, world.originZ + (Math.floor((z - world.originZ) / 256 + 1e-6) + 1) * 256);
        quad([x, z], [xe, z], [xe, ze], [x, ze], Y.grass, MAT.grass, 1 / 6, DRY);
        z = ze;
      }
      x = xe;
    }
  }
  const pave = (poly: P[], y: number, mat: number, uv: number, color: RGB, collide: number) => {
    for (const [i, j, k] of triangulate(poly)) tiled(world, [poly[i], poly[j], poly[k]], (t, q) =>
      world.face(t, q.map((p) => [p[0], y, p[1]] as V3), q.map((p) => [p[0] * uv, p[1] * uv] as [number, number]), { mat, color, collide, normal: [0, 1, 0] }));
  };
  for (const a of aprons) pave(a, Y.apron, MAT.concrete, 1 / 7.5, [0.93, 0.93, 0.9], SURF.asphalt);

  /** Runs of a line outside `skip`, checked every `step` metres. */
  const runs = (pts: P[], skip: (p: P) => boolean, step = 6): P[][] => {
    const cum = cumulative(pts), len = cum[cum.length - 1], n = Math.max(1, Math.round(len / step));
    const out: P[][] = [];
    let from = -1;
    const cut = (s0: number, s1: number) => {
      const q: P[] = [at(pts, cum, s0).p];
      for (let i = 1; i < pts.length - 1; i++) if (cum[i] > s0 + 0.3 && cum[i] < s1 - 0.3) q.push(pts[i]);
      q.push(at(pts, cum, s1).p);
      out.push(q);
    };
    for (let i = 0; i < n; i++) {
      const off = skip(at(pts, cum, (len * (i + 0.5)) / n).p);
      if (!off && from < 0) from = (len * i) / n;
      if (off && from >= 0) {
        cut(from, (len * i) / n);
        from = -1;
      }
    }
    if (from >= 0) cut(from, len);
    return out;
  };
  const ribbon = (pts: P[], hw: number, y: number, mat: number, uv: number, color: RGB, collide?: number, max = 90) => {
    const m = miters(pts);
    for (let i = 1; i < pts.length; i++) {
      const L = dist(pts[i - 1], pts[i]), n = Math.max(1, Math.ceil(L / max));
      for (let k = 0; k < n; k++) {
        const e = (t: number, s: number): P => add(lerp2(pts[i - 1], pts[i], t), scale(lerp2(m[i - 1], m[i], t), hw * s));
        quad(e(k / n, 1), e(k / n, -1), e((k + 1) / n, -1), e((k + 1) / n, 1), y, mat, uv, color, collide);
      }
    }
  };
  /** A stretch of taxiway: dusty at its edges. */
  const taxiway = (pts: P[]) => {
    const m = miters(pts), E = TAXI_HW, lanes = [-E, -E + 3, E - 3, E];
    let s0 = 0;
    for (let i = 1; i < pts.length; i++) {
      const L = dist(pts[i - 1], pts[i]), n = Math.max(1, Math.ceil(L / 90));
      for (let k = 0; k < n; k++) {
        const e = (t: number, v: number): [P, number, number] => [add(lerp2(pts[i - 1], pts[i], t), scale(lerp2(m[i - 1], m[i], t), v)), s0 + L * t, v];
        quadCollider(world, [e(k / n, E), e(k / n, -E), e((k + 1) / n, -E), e((k + 1) / n, E)].map(([q]) => q), Y.taxi);
        for (let j = 1; j < lanes.length; j++) tarmac(world, 3, [e(k / n, lanes[j]), e(k / n, lanes[j - 1]), e((k + 1) / n, lanes[j - 1]), e((k + 1) / n, lanes[j])], Y.taxi, (v) => (Math.abs(v) > E - 1 ? 0.8 : 0.08), () => 0);
      }
      s0 += L;
    }
  };
  const taxiLights: number[] = [];
  for (const t of taxis) {
    const pts = simplify(t.pts, 0.2);
    for (const r of runs(pts, (p) => inApron(p) || inRunway(p, -1))) {
      taxiway(r);
    }
    ribbon(pts, 0.17, Y.paint, MAT.paint, 1, YELLOW);
    // Blue lights along both edges, not where another taxiway joins.
    const cum = cumulative(t.pts);
    for (let s = 15; s < cum[cum.length - 1] - 10; s += 45) {
      const q = at(t.pts, cum, s);
      for (const side of [1, -1]) {
        const p = add(q.p, scale(perp(q.dir), side * (TAXI_HW + 1)));
        if (inRunway(p, 6) || inApron(p) || taxiGrid.nearest(p, TAXI_HW - 0.5)) continue;
        taxiLights.push(Math.round(p[0] * 10), Math.round(p[1] * 10));
      }
    }
  }
  for (const s of f.service) {
    const pts = simplify(s.pts, 0.3);
    for (const r of runs(pts, (p) => inApron(p) || inRunway(p) || !!taxiGrid.nearest(p, TAXI_HW - 1))) ribbon(r, SERVICE_HW, Y.service, MAT.asphalt, 1 / 8, KEPT, SURF.asphalt);
  }
  for (const r of runways) emitRunway(world, r, quad);

  // Hold lines and red signs where a taxiway meets a runway.
  const signs: AirportData['signs'] = [];
  /** Where planes wait short of a runway: the taxiway from there on, away from it. */
  const holds: { rw: Runway; pts: P[]; s: number }[] = [];
  for (const t of taxis) for (const end of [0, 1]) {
    const pts = end ? [...t.pts].reverse() : t.pts;
    const rw = runways.find((r) => onRunway(r, pts[0], 2));
    if (!rw) continue;
    const cum = cumulative(pts);
    let s = 0;
    while (s < cum[cum.length - 1] && Math.abs(cross(rw.u, sub(at(pts, cum, s).p, rw.a))) < rw.hw + 42) s += 2;
    if (s >= cum[cum.length - 1] - 1) continue;
    const { p, dir } = at(pts, cum, s), n = perp(dir);
    // Across a taxiway square to the runway only (lead-in curves share their line with it).
    if (Math.abs(dot(dir, rw.u)) > 0.8 || signs.some((g) => dist([g[0], g[1]], p) < 28)) continue;
    const across = (d: number, dash: boolean) => {
      for (let k = -TAXI_HW; k < TAXI_HW - 0.1; k += dash ? 1.8 : TAXI_HW) {
        const w = dash ? 0.9 : TAXI_HW;
        const c = add(add(p, scale(dir, d)), scale(n, k));
        const e = add(c, scale(n, w)), h = scale(dir, 0.15);
        quad(sub(c, h), sub(e, h), add(e, h), add(c, h), Y.paint, MAT.paint, 1, YELLOW);
      }
    };
    across(0, true);
    across(0.6, true);
    across(1.2, false);
    across(1.8, false);
    holds.push({ rw, pts, s });
    const g = add(p, scale(n, TAXI_HW + 4));
    if (!onPaving(g, 1)) signs.push([r1(g[0]), r1(g[1]), +Math.atan2(dir[0], dir[1]).toFixed(3), rw.names.join('-')]);
  }

  // --- Buildings --------------------------------------------------------------------------------------
  setSeamClip(false);
  for (const w of [world, sky]) {
    const far = w === sky;
    for (const t of f.terminals) {
      const area = Math.abs(signedArea(t.ring)), box = obb(t.ring), fill = area / box.area;
      if (t.name === 'Terminal 3') terminalHall(w, t.ring, 21, far, f, net);
      else if (/Freight/.test(t.name)) shed(w, t.ring, 13, far);
      else concourse(w, t.ring, /Terminal 1/.test(t.name) ? 14 : fill < 0.6 ? 11.5 : 12, far);
    }
    for (const h of f.hangars) if (!far || Math.abs(signedArea(h.ring)) > 2500) hangar(w, h.ring, f, far);
  }
  // Two towers: the new one is 102 m, the old one about 60.
  const byArea = [...f.towers].sort((a, b) => Math.abs(signedArea(b.ring)) - Math.abs(signedArea(a.ring)));
  byArea.forEach((t, i) => { for (const w of [world, sky]) tower(w, centroid(t.ring), i ? 58 : 102, w === sky); });
  setSeamClip(true);

  // --- Stands and jet bridges ----------------------------------------------------------------------------
  const stands = placeStands(f, inApron, taxiGrid);
  stats.stands = stands.length;
  for (const b of f.bridges) jetBridge(world, b, f.terminals.map((t) => t.ring));
  // Lead-in line, stop bar and a red box round each parked plane's equipment area.
  for (const s of stands) {
    const c: P = [s[0], s[1]], h: P = [Math.sin(s[2]), Math.cos(s[2])], n = perp(h), L = [38, 64, 19][s[3]], W = [36, 60, 18][s[3]];
    const seg = (a: P, b: P, w: number, col: RGB) => {
      const d = norm(sub(b, a)), q = scale(perp(d), w / 2);
      quad(add(a, q), sub(a, q), sub(b, q), add(b, q), Y.paint, MAT.paint, 1, col);
    };
    const p = (u: number, v: number) => add(c, add(scale(h, u), scale(n, v)));
    seg(p(-L / 2 - 12, 0), p(L / 2 - 4, 0), 0.3, YELLOW);
    seg(p(L / 2 - 6, -2.2), p(L / 2 - 6, 2.2), 0.4, YELLOW);
    for (const v of [-1, 1]) {
      seg(p(L / 2 + 2, (v * (W + 3)) / 2), p(-L / 2, (v * (W + 3)) / 2), 0.2, RED);
      seg(p(L / 2 + 2, (v * (W + 3)) / 2), p(L / 2 + 2, v * 4), 0.2, RED);
    }
  }

  // --- Perimeter wall ---------------------------------------------------------------------------------
  const gates = emitPerimeter(world, f, net, taxiGrid, inApron, stats);
  const windsocks = f.nodes.filter((n) => n.tags!.aeroway === 'windsock').map((n) => f.proj.project(n.lat, n.lon)).filter((p) => !onPaving(p, 1)).map((p) => [r1(p[0]), r1(p[1])] as P);

  const strip = runways.reduce((a, b) => (b.len > a.len ? b : a));
  const start = add(strip.a, scale(strip.u, 40));
  const flights = findFlights(f, stands, strip);
  const life = newLife();
  Object.assign(stats, publicGround(world, f, net, occ, life));
  Object.assign(stats, besideRunway(world, f, net, strip, holds, stands, flights, life, onPaving));
  // Which side of each stand has room for the ground crew's gear (1 left, 2 right).
  const roadsHere = new SegmentGrid<Line>(64);
  for (const l of f.service) for (let i = 1; i < l.pts.length; i++) roadsHere.add(l.pts[i - 1], l.pts[i], l);
  for (const q of stands) {
    const c: P = [q[0], q[1]], h: P = [Math.sin(q[2]), Math.cos(q[2])], [far, back, front] = [[12, -15, 15], [17, -24, 24], [6.5, -5, 5]][q[3]];
    q[5] = 0;
    for (const side of [1, -1]) {
      // (A plane's own left is +x in its frame.)
      const left: P = [h[1] * side, -h[0] * side];
      let ok = true;
      for (let a = back; a <= front && ok; a += 5) for (let d = 3; d <= far && ok; d += 4) {
        const g = add(c, add(scale(h, a), scale(left, d)));
        if (roadsHere.nearest(g, SERVICE_HW + 0.6) || taxiGrid.nearest(g, TAXI_HW + 1.5) || f.terminals.some((t) => pointInPoly(g, t.ring))) ok = false;
        else if (stands.some((o) => o !== q && dist([o[0], o[1]], g) < 9)) ok = false;
      }
      if (ok) q[5] |= side > 0 ? 1 : 2;
    }
  }
  stats.gear = stands.filter((q) => q[5]).length;
  const data: AirportData = {
    version: 1,
    origin: [f.proj.lat0, f.proj.lon0],
    runways: runways.map((r) => ({ names: r.names, a: [r1(r.a[0]), r1(r.a[1])], b: [r1(r.b[0]), r1(r.b[1])], hw: r.hw, thr: [Math.round(r.thr[0]), Math.round(r.thr[1])] })),
    stands: stands.map((s) => [r1(s[0]), r1(s[1]), +s[2].toFixed(3), s[3], s[4], s[5]]),
    flights,
    taxiLights, signs, windsocks, gates,
    service: serviceLoops(f.service, inRunway),
    speedRun: { x: r1(start[0]), z: r1(start[1]), yaw: +Math.atan2(strip.u[0], strip.u[1]).toFixed(5), length: Math.round(strip.len - 40), hw: strip.hw, name: strip.names[0] },
    ground: groundBin(f, rects),
    life,
  };
  const places = f.terminals.filter((t) => /^Terminal [13]$/.test(t.name)).map((t) => ({ name: t.name, p: centroid(t.ring) }));
  Object.assign(stats, { runways: runways.length, taxiways: taxis.length, aprons: aprons.length, service: f.service.length, gates: gates.length, signs: signs.length, taxiLights: taxiLights.length / 2, flights: data.flights.length });
  // For the map screen: aprons, taxiways and runways as grey shapes.
  const shape = (pts: P[]) => ({ k: 'paved' as const, pts: pts.flatMap((p) => [Math.round(p[0]), Math.round(p[1])]) });
  const strips = (pts: P[], hw: number) => { const m = miters(pts); return shape([...pts.map((p, i) => add(p, scale(m[i], hw))), ...pts.map((p, i) => sub(p, scale(m[i], hw))).reverse()]); };
  const paved = [
    ...aprons.map((a) => shape(simplify([...a, a[0]], 2).slice(0, -1))).filter((a) => a.pts.length > 5),
    ...taxis.map((t) => strips(simplify(t.pts, 1.5), TAXI_HW)), ...runways.map((r) => strips([r.a, r.b], r.hw)),
  ];
  /** After the street furniture: trees, poles, lamps and tree guards that ended up on the paving go. */
  const clear = () => {
    const off = new Set<number>([PROP.tree, PROP.streetlight, PROP.pole, PROP.shrub, 13]);
    for (const t of world.tiles.values()) for (const [kind, list] of t.props) {
      if (!off.has(kind)) continue;
      const fix = t.propFix.get(kind)!, kept: number[] = [], kf: number[] = [];
      for (let i = 0; i < list.length; i += 8) {
        const p: P = [list[i], list[i + 2]];
        if (air.at(p) && onPaving(p, 2)) continue;
        kept.push(...list.slice(i, i + 8));
        kf.push(fix[i / 8]);
      }
      if (kept.length === list.length) continue;
      t.props.set(kind, kept);
      t.propFix.set(kind, kf);
    }
  };
  return { data, places, paved, stats, clear };
}

/** Greedy rectangles over the airfield's cells. */
// --- The public side -----------------------------------------------------------------------------------
const ADS = ['Fly Goa from ₹2,999|IndiVo', 'Namaste, world|Air Vindia', 'Thanda matlab|Thumps Cup', 'Better sky ahead|Mistara', 'Mileage ka raja|Naruti', 'Chai, but faster|Chaayos Express'];
const OFFICES = ['Nadisson Blue', 'Aerohub One', 'Byatt Place', 'Runway House', 'Tovotel', 'Gateway Towers', 'Cullman', 'Skyline Offices'];

function publicGround(world: TileWorld, f: Airfield, net: RoadNet, occ: Occupancy, life: Life): Record<string, number> {
  const stats = { blocks: 0, bays: 0, parkedCars: 0, lots: 0, hoardings: 0, lawnTrees: 0, lawn: 0 };
  // The terminals' kerbs.
  for (const fr of f.fronts) {
    const p = (a: number, d: number): P => add(fr.o, add(scale(fr.u, a), scale(fr.n, d)));
    if (fr.y < 1) occ.markPoly([p(-4, 0), p(fr.len + 4, 0), p(fr.len + 4, fr.out), p(-4, fr.out)], 0);
    const three = fr.name === 'Terminal 3';
    emitForecourt(world, net, fr, life, three
      ? { doors: 8, rank: 'both', signs: ['↑ Departures|Gates 1-8', '← Drop-off|→ Taxis'] }
      : { doors: 6, rank: 'both', signs: ['↑ Departures|Gates 1-6', '← Drop-off|→ Parking'] });
    const face = +Math.atan2(fr.n[0], fr.n[1]).toFixed(3), back = scale(fr.u, -1), end = +Math.atan2(back[0], back[1]).toFixed(3);
    const board = (q: P, y: number, yaw: number, w: number, h: number, words: string) => life.boards.push([+q[0].toFixed(2), y, +q[1].toFixed(2), yaw, w, h, STYLE.name, words]);
    if (three) {
      board(p(fr.len / 2, 24.3), 25.4, face, 74, 4.4, 'Terminal 3   Indira Gandhi International Airport');
      // On the end wall, for those coming up the ramp.
      board(p(-0.9, -38), 17.6, end, 44, 4, 'Terminal 3   Departures');
    } else {
      // Shop glass all along the ground floor.
      setSeamClip(false);
      glassRing(world, world.tileAt(...p(fr.len / 2, 0)), positive([p(0, 0), p(fr.len, 0), p(fr.len, 0.1), p(0, 0.1)]), 0.25, 4.9, false);
      setSeamClip(true);
      emitCanopy(world, fr, 10.2, 8.2, 7.4);
      board(p(fr.len / 2, 10.4), 9.6, face, 56, 2.9, 'Terminal 1   Indira Gandhi International Airport');
      board(p(-0.3, 5), 9.6, end, 9.4, 1.6, 'Terminal 1');
    }
  }
  setSeamClip(false);
  for (const b of f.blocks) {
    if (net.edges.some((e) => e.spec.cls !== 'service' && e.pts.some((q, i) => e.elev[i] < b.h && pointInPoly(q, b.ring)))) continue;
    occ.markPoly(b.ring, 2);
    if (b.kind === 'decks') {
      emitDecks(world, b.ring, 5, inset);
      const o = obb(b.ring), v = perp(o.u);
      for (const s of [1, -1]) {
        const n = scale(v, s), q = add(o.c, scale(n, o.hv + 0.6));
        life.boards.push([+q[0].toFixed(2), 14.2, +q[1].toFixed(2), +Math.atan2(n[0], n[1]).toFixed(3), 26, 2.6, STYLE.name, 'P  Multi-level parking']);
      }
    } else emitBlock(world, b.ring, b.h, b.id % 8, glassRing, inset, life, b.name);
    stats.blocks++;
  }
  // (Buildings go up whole on either side of a seam; the ground stops at it.)
  setSeamClip(true);
  for (const q of f.parks) {
    occ.markPoly(q.ring, 1);
    const r = emitCarPark(world, net, q.ring, life, 0.55);
    stats.bays += r.bays;
    stats.parkedCars += r.cars;
  }
  life.cars.push(...emitKerbParking(world, net, (p) => within(p, AEROCITY) && p[0] > f.bounds[0] + 4, f.blocks.map((b) => b.ring)));
  for (const q of f.lots) stats.lots += emitLot(world, net, occ, (r) => !f.blocks.some((b) => b.ring.some((c) => pointInPoly(c, r)) || r.some((c) => pointInPoly(c, b.ring))), q.ring, life, glassRing, inset, OFFICES, q.id % 997);
  // Lawns and hoardings beside the public roads; none on the airfield, whose ground is its own.
  const skip = (p: P) => !!f.air.at(p) || f.terminals.some((t) => pointInPoly(p, t.ring));
  stats.hoardings = emitHoardings(world, net, occ, life, (p) => [0, 1, 2, 3].some((k) => skip(add(p, [Math.cos(k * 1.57) * 9, Math.sin(k * 1.57) * 9]))), ADS);
  const g = emitLawns(world, net, occ, f.bounds, 75, skip);
  stats.lawn = g.area;
  stats.lawnTrees = g.trees;
  return stats;
}

// --- Beside the longest runway ----------------------------------------------------------------------------
/** What a driver sees from the start of the speed run: planes waiting their turn, a cargo apron, the fire station, distance boards. */
function besideRunway(world: TileWorld, f: Airfield, net: RoadNet, strip: Runway, holds: { rw: Runway; pts: P[]; s: number }[], stands: number[][], flights: AirportData['flights'], life: Life, onPaving: (p: P, m: number) => boolean): Record<string, number> {
  const stats = { queued: 0, freighters: 0, station: 0, masts: 0 };
  const n = perp(strip.u), p = (s: number, v: number): P => add(strip.a, add(scale(strip.u, s), scale(n, v)));
  const roads = new SegmentGrid<number>(64);
  for (const l of f.service) for (let i = 1; i < l.pts.length; i++) roads.add(l.pts[i - 1], l.pts[i], 0);
  const routes = new SegmentGrid<number>(64);
  for (const fl of flights) for (const l of [fl.in, fl.out]) for (let i = 2; i < l.length; i += 2) routes.add([l[i - 2], l[i - 1]], [l[i], l[i + 1]], 0);
  const taken = (q: P, r: number) => life.planes.some((o) => dist([o[0], o[1]], q) < r) || stands.some((o) => dist([o[0], o[1]], q) < r);
  const plane = (q: P, h: P, cls: number, livery: number, lit: number) => life.planes.push([+q[0].toFixed(1), +q[1].toFixed(1), +Math.atan2(h[0], h[1]).toFixed(3), cls, livery, lit]);
  // The queue, on the taxiways that come up to the first part of the runway.
  for (const h of holds.filter((q) => q.rw === strip).sort((a, b) => dot(sub(a.pts[0], strip.a), strip.u) - dot(sub(b.pts[0], strip.a), strip.u))) {
    const from = dot(sub(h.pts[0], strip.a), strip.u);
    if (from < 60 || from > 1100 || stats.queued >= 6) continue;
    const cum = cumulative(h.pts), len = cum[cum.length - 1];
    let s = h.s + 23;
    for (let k = 0; k < 3; k++) {
      const cls = (stats.queued + k) % 4 === 1 ? 1 : 0, L = LEN[cls];
      if (k) s += L / 2;
      if (s + L / 2 > len) break;
      const q = at(h.pts, cum, s), nose = at(h.pts, cum, Math.max(0, s - 12)).p;
      if (taken(q.p, 48) || routes.nearest(q.p, 55) || onRunwayAny(f.runways, q.p, 45)) break;
      plane(q.p, norm(sub(nose, q.p)), cls, cls ? 1 : (stats.queued * 2 + k) % 3, 1);
      stats.queued++;
      s += L / 2 + 16;
    }
  }
  // Open grass for a rectangle s0..s1 by v0..v1.
  const open = (s0: number, s1: number, v0: number, v1: number) => {
    for (let s = s0; s <= s1; s += 10) for (let v = v0; v <= v1; v += 10) {
      const q = p(s, v);
      if (!f.air.at(q) || onPaving(q, 6) || roads.nearest(q, 9) || taken(q, 34)) return false;
      const g = net.grid.nearest(q, 30);
      if (g && g.d < g.item.spec.halfW + 8) return false;
    }
    return true;
  };
  const place = (len: number, near: number, deep: number, from: number, to: number) => {
    for (let s = from; s + len < to; s += 20) for (const side of [1, -1]) {
      const [a, b] = side > 0 ? [near, near + deep] : [-near - deep, -near];
      if (open(s, s + len, a, b)) return { s, side };
    }
    return null;
  };
  const pad = (s0: number, s1: number, v0: number, v1: number) => {
    for (let s = s0; s < s1 - 0.1; s += 45) {
      const e = Math.min(s1, s + 45), q = [p(s, v0), p(e, v0), p(e, v1), p(s, v1)], m = lerp2(q[0], q[2], 0.5);
      world.face(world.tileAt(m[0], m[1]), q.map((c) => [c[0], Y.apron, c[1]] as V3), q.map((c) => [c[0] / 7.5, c[1] / 7.5] as [number, number]), { mat: MAT.concrete, color: [0.93, 0.93, 0.9], collide: SURF.asphalt, normal: [0, 1, 0] });
    }
  };
  // The fire station first, nearest the start: its trucks face the runway.
  const near = strip.hw + 32;
  const fire = place(64, near, 60, 130, 1300);
  if (fire) {
    const { s, side } = fire, face = scale(n, -side);
    pad(s, s + 64, side > 0 ? strip.hw : -near - 60, side > 0 ? near + 60 : -strip.hw);
    emitFireStation(world, p(s + 28, side * (near + 34)), strip.u, scale(n, side), life, glassRing);
    for (let k = 0; k < 4; k++) {
      const q = p(s + 11 + k * 11, side * (near + 20));
      life.gear.push([+q[0].toFixed(1), +q[1].toFixed(1), +Math.atan2(face[0], face[1]).toFixed(3), 0]);
      life.folk.push([+(q[0] + strip.u[0] * 3).toFixed(1), 0.03, +(q[1] + strip.u[1] * 3).toFixed(1), +Math.atan2(face[0], face[1]).toFixed(2), 3]);
    }
    stats.station = 1;
  }
  // Freighters on a cargo apron, noses to the runway, close enough to the start to be the first thing seen.
  const W = 46, DEEP = 58, N = 3;
  const cargo = place(W * N, strip.hw + 18, DEEP, 90, 1700);
  if (cargo) {
    const { s, side } = cargo, face = scale(n, -side), v0 = strip.hw + 18;
    pad(s, s + W * N, side > 0 ? strip.hw : -v0 - DEEP, side > 0 ? v0 + DEEP : -strip.hw);
    for (let k = 0; k < N; k++) {
      const m = s + W * (k + 0.5), q = p(m, side * (v0 + 8 + LEN[0] / 2));
      plane(q, face, 0, 4, 0);
      stats.freighters++;
      // Pallets, a loader and crew by each.
      for (const [a, d, kind] of [[-17, 30, 1], [-17, 40, 1], [9, 22, 2], [16, 44, 1]]) {
        const g = p(m + a, side * (v0 + d));
        life.gear.push([+g[0].toFixed(1), +g[1].toFixed(1), +Math.atan2(face[0], face[1]).toFixed(3), kind]);
      }
      for (let i = 0; i < 3; i++) {
        const g = p(m - 14 + i * 2.2, side * (v0 + 26 + i * 3));
        life.folk.push([+g[0].toFixed(1), 0.03, +g[1].toFixed(1), i * 2.1, 3]);
      }
    }
  }
  // Orange approach masts past both ends of every runway, low and breakable (not solid).
  for (const r of f.runways) for (const [e, d] of [[r.a, -1], [r.b, 1]] as [P, number][]) for (let k = 1; k <= 10; k++) {
    const c = add(e, scale(r.u, d * k * 30)), m = perp(r.u), g = net.grid.nearest(c, 40);
    if (!f.air.at(c) || roads.nearest(c, 8) || (g && g.d < g.item.spec.halfW + 6) || onPaving(c, 1)) continue;
    const t = world.tileAt(c[0], c[1]), yaw = Math.atan2(r.u[0], r.u[1]), h = 1.1, w = k % 5 ? 2 : 12;
    world.box(t, [c[0], h, c[1]], [w, 0.07, 0.07], yaw, { mat: PAINTED, color: [0.9, 0.38, 0.08], noBottom: true });
    for (const v of [-w + 0.2, w - 0.2]) world.box(t, [c[0] + m[0] * v, h / 2, c[1] + m[1] * v], [0.05, h / 2, 0.05], yaw, { mat: PAINTED, color: [0.9, 0.38, 0.08], noBottom: true });
    stats.masts++;
  }
  // Markers along the grass edge, and how much runway is left in thousands of feet.
  for (let s = 60; s < strip.len - 30; s += 60) for (const v of [-1, 1]) {
    const q = p(s, v * (strip.hw + 6));
    if (onPaving(q, 0.5) || roads.nearest(q, 5)) continue;
    world.box(world.tileAt(q[0], q[1]), [q[0], 0.32, q[1]], [0.45, 0.32, 0.1], Math.atan2(strip.u[0], strip.u[1]), { mat: PAINTED, color: Math.round(s / 60) % 2 ? [0.95, 0.42, 0.06] : [0.94, 0.94, 0.92], noBottom: true });
  }
  const back = +Math.atan2(-strip.u[0], -strip.u[1]).toFixed(3);
  for (let k = 1; k * 304.8 < strip.len - 200; k++) {
    const q = p(strip.len - k * 304.8, strip.hw + 14);
    if (!onPaving(q, 1.5) && !roads.nearest(q, 6)) life.boards.push([+q[0].toFixed(1), 1.35, +q[1].toFixed(1), back, 1.7, 1.7, STYLE.distance, `${k}`]);
  }
  return stats;
}
const onRunwayAny = (rs: Runway[], p: P, m: number) => rs.some((r) => onRunway(r, p, m));

function airRects(air: Raster): [number, number, number, number][] {
  const used = new Uint8Array(air.c.length), out: [number, number, number, number][] = [];
  for (let j = 0; j < air.h; j++) for (let i = 0; i < air.w; i++) {
    const k = j * air.w + i;
    if (used[k] || !air.c[k]) continue;
    let w = 1;
    while (i + w < air.w && w < 96 && air.c[k + w] && !used[k + w]) w++;
    let h = 1;
    grow: while (j + h < air.h && h < 96) {
      for (let q = 0; q < w; q++) if (!air.c[k + h * air.w + q] || used[k + h * air.w + q]) break grow;
      h++;
    }
    for (let b = 0; b < h; b++) for (let a = 0; a < w; a++) used[k + b * air.w + a] = 1;
    out.push([air.x0 + i * CELL, air.z0 + j * CELL, air.x0 + (i + w) * CELL, air.z0 + (j + h) * CELL]);
  }
  return out;
}

/** Cuts a convex polygon at the tile lines and hands over each piece with its tile. */
function tiled(world: TileWorld, poly: P[], cb: (t: Tile, q: P[]) => void) {
  const S = world.size;
  const cut = (q: P[], k: 0 | 1, v: number, keep: 1 | -1) => {
    const out: P[] = [];
    for (let i = 0; i < q.length; i++) {
      const a = q[i], b = q[(i + 1) % q.length], da = (a[k] - v) * keep, db = (b[k] - v) * keep;
      if (da >= 0) out.push(a);
      if ((da > 0 && db < 0) || (da < 0 && db > 0)) out.push(lerp2(a, b, da / (da - db)));
    }
    return out;
  };
  const lo = (k: 0 | 1, o: number) => Math.floor((Math.min(...poly.map((p) => p[k])) - o) / S);
  const hi = (k: 0 | 1, o: number) => Math.floor((Math.max(...poly.map((p) => p[k])) - o - 1e-6) / S);
  for (let i = lo(0, world.originX); i <= hi(0, world.originX); i++) {
    const x = world.originX + i * S;
    const col = cut(cut(poly, 0, x, 1), 0, x + S, -1);
    if (col.length < 3) continue;
    for (let j = lo(1, world.originZ); j <= hi(1, world.originZ); j++) {
      const z = world.originZ + j * S;
      const q = cut(cut(col, 1, z, 1), 1, z + S, -1);
      if (q.length >= 3 && Math.abs(signedArea(q)) > 0.05) cb(world.tileAt(x + 1, z + 1), q);
    }
  }
}

type Quad = (a: P, b: P, c: P, d: P, y: number, mat: number, uv: number, color: RGB, collide?: number) => void;

/** Strokes of the runway letters in a unit box (x right, y up): [x0, y0, x1, y1]. */
const GLYPHS: Record<string, [number, number, number, number][]> = {
  0: [[0, 0, 0, 1], [1, 0, 1, 1], [0, 1, 1, 1], [0, 0, 1, 0]],
  1: [[0.5, 0, 0.5, 1]],
  2: [[0, 1, 1, 1], [1, 1, 1, 0.5], [0, 0.5, 1, 0.5], [0, 0.5, 0, 0], [0, 0, 1, 0]],
  7: [[0, 1, 1, 1], [1, 1, 0.35, 0]],
  8: [[0, 0, 0, 1], [1, 0, 1, 1], [0, 1, 1, 1], [0, 0, 1, 0], [0, 0.5, 1, 0.5]],
  9: [[1, 0, 1, 1], [0, 1, 1, 1], [0, 0.5, 0, 1], [0, 0.5, 1, 0.5], [0, 0, 1, 0]],
  L: [[0, 0, 0, 1], [0, 0, 1, 0]],
  R: [[0, 0, 0, 1], [0, 1, 1, 1], [1, 1, 1, 0.5], [0, 0.5, 1, 0.5], [0.4, 0.5, 1, 0]],
};

/** What the wheels feel of a piece of tarmac: one quad, however many lanes it is drawn in. */
function quadCollider(world: TileWorld, q: P[], y: number) {
  const c = lerp2(q[0], q[2], 0.5);
  world.solid(world.tileAt(c[0], c[1]), (signedArea(q) > 0 ? [...q].reverse() : q).map((p) => [p[0], y, p[1]] as V3), SURF.asphalt);
}

/** A piece of tarmac: each corner with its metres along and across the strip. */
function tarmac(world: TileWorld, kind: Tarmac, q: [P, number, number][], y: number, dust: (v: number) => number, rubber: (s: number) => number, collide?: number) {
  const c = scale(q.reduce((a, [p]) => add(a, p), [0, 0] as P), 1 / q.length);
  world.face(world.tileAt(c[0], c[1]), q.map(([p]) => [p[0], y, p[1]] as V3), q.map(([, s, v]) => [s, v + 200 * kind]),
    { mat: MAT.paint, colors: q.map(([, s, v]) => tarColor(kind, dust(v), rubber(s))), collide, normal: [0, 1, 0] });
}

function emitRunway(world: TileWorld, r: Runway, quad: Quad) {
  const n = perp(r.u);
  const p = (s: number, v: number): P => add(r.a, add(scale(r.u, s), scale(n, v)));
  const rect = (s0: number, s1: number, v0: number, v1: number, y: number, mat: number, uv: number, c: RGB, col?: number) => quad(p(s0, v0), p(s0, v1), p(s1, v1), p(s1, v0), y, mat, uv, c, col);
  /** Tyre rubber along the strip: where the wheels touch down, thickest some 300 m past each threshold. */
  const rubber = (s: number) => Math.max(0, ...[s - r.thr[0], r.thr[1] - s].map((d) => (d < 60 || d > 1100 ? 0 : d < 300 ? (d - 60) / 240 : 1 - (d - 300) / 800)));
  const lanes = [-1, -0.72, 0.72, 1].map((v) => v * r.hw), edge = (v: number) => (Math.abs(v) > r.hw * 0.9 ? 1 : 0.06);
  const SEG = 48, SHOULDER = 5;
  for (let s = 0; s < r.len - 0.1; s += SEG) {
    const e = Math.min(r.len, s + SEG), mid = (s + e) / 2;
    const kind = r.concrete.some(([a, b]) => mid > a && mid < b) ? TARMAC.concrete : TARMAC.runway;
    // Colliders are one quad across; the picture is in lanes.
    world.solid(world.tileAt(...p(mid, 0)), [p(s, r.hw), p(e, r.hw), p(e, -r.hw), p(s, -r.hw)].map((q) => [q[0], Y.runway, q[1]] as V3), SURF.asphalt);
    const piece = (k: Tarmac, v0: number, v1: number, y: number, dust: (v: number) => number, rub: (s: number) => number, col?: number) =>
      tarmac(world, k, [[p(s, v0), s, v0], [p(s, v1), s, v1], [p(e, v1), e, v1], [p(e, v0), e, v0]], y, dust, rub, col);
    for (let k = 1; k < lanes.length; k++) piece(kind, lanes[k - 1], lanes[k], Y.runway, edge, rubber);
    // Shoulders: thinner, older asphalt that sand blows over. (Under the taxiways that join.)
    for (const v of [-1, 1]) piece(TARMAC.taxi, v * r.hw, v * (r.hw + SHOULDER), Y.shoulder, (q) => (Math.abs(q) > r.hw + 1 ? 1 : 0.4), () => 0, SURF.asphalt);
  }
  // (Rubber blackens the paint too.)
  const paint = (s0: number, s1: number, v0: number, v1: number, c: RGB = WHITE) => {
    const k = 1 - 0.5 * rubber((s0 + s1) / 2) * Math.max(0, Math.min(1, (14 - Math.abs(v0 + v1) / 2) / 8));
    rect(s0, s1, v0, v1, Y.paint, MAT.paint, 1, c.map((q) => q * k) as RGB);
  };
  // Edge stripes, centre line.
  for (let s = 0; s < r.len; s += 64) for (const v of [-1, 1]) paint(s, Math.min(r.len, s + 64), v * (r.hw - 1.2) - 0.45, v * (r.hw - 1.2) + 0.45);
  for (let s = r.thr[0] + 80; s < r.thr[1] - 80; s += 50) paint(s, s + 30, -0.45, 0.45);
  for (const end of [0, 1]) {
    // d: metres past the landing threshold in this end's direction; v: to the right of it.
    const dir = end ? -1 : 1, t = r.thr[end];
    const box = (d0: number, d1: number, v0: number, v1: number, c?: RGB) => paint(t + dir * d0, t + dir * d1, dir * v0, dir * v1, c);
    box(-1.8, 0, -r.hw + 1, r.hw - 1);
    const pairs = r.hw > 25 ? 8 : 6;
    for (let k = 0; k < pairs; k++) for (const v of [-1, 1]) box(6, 36, v * (1.8 + k * 3.4), v * (3.6 + k * 3.4));
    const name = r.names[end], digits = name.replace(/\D/g, ''), letter = name.replace(/\d/g, '');
    const glyph = (ch: string, d: number, v: number, w: number, h: number) => {
      for (const [x0, y0, x1, y1] of GLYPHS[ch] ?? []) {
        // A stroke as a quad with squared-off ends, in (right, ahead).
        const a: P = [v + (x0 - 0.5) * w, d + y0 * h], b: P = [v + (x1 - 0.5) * w, d + y1 * h];
        const q = norm(sub(b, a)), hw = 0.75, side = scale(perp(q), hw), ext = scale(q, hw);
        const at2 = (g: P) => p(t + dir * g[1], dir * g[0]);
        const A = sub(a, ext), B = add(b, ext);
        quad(at2(add(A, side)), at2(sub(A, side)), at2(sub(B, side)), at2(add(B, side)), Y.paint, MAT.paint, 1, WHITE);
      }
    };
    if (letter) glyph(letter, 44, 0, 6, 12);
    const d0 = letter ? 66 : 48;
    [...digits].forEach((c, i) => glyph(c, d0, (i - (digits.length - 1) / 2) * 9.5, 5.4, 12));
    for (const v of [-1, 1]) {
      box(400, 455, v * 9, v * 17);
      for (const [d, k] of [[150, 3], [300, 2], [600, 2], [750, 1], [900, 1]]) for (let q = 0; q < k; q++) box(d, d + 22.5, v * (9 + q * 3.4), v * (10.8 + q * 3.4));
    }
    // Arrows along a displaced stretch, pointing at the threshold.
    const gone = end ? r.len - r.thr[1] : r.thr[0];
    for (let d = 40; d < gone - 20; d += 90) {
      box(-d, -d + 24, -0.45, 0.45);
      const tip = p(t + dir * (-d + 32), 0), base = -d + 22;
      for (const v of [-1, 1]) quad(tip, p(t + dir * base, v * 3.4), p(t + dir * base, v * 1.6), p(t + dir * (-d + 27), 0), Y.paint, MAT.paint, 1, WHITE);
    }
  }
}

// --- Buildings ----------------------------------------------------------------------------------------
/** A ring moved in by d (out if negative), corner by corner. */
function inset(ring: P[], d: number): P[] {
  const n = ring.length;
  return ring.map((p, i) => {
    const a = norm(sub(p, ring[(i + n - 1) % n])), b = norm(sub(ring[(i + 1) % n], p));
    const m = norm(add(perp(a), perp(b))), k = Math.max(0.45, dot(m, perp(b)));
    return add(p, scale(m, d / k));
  });
}

/** A sloped band between two rings of the same length. */
function band(world: TileWorld, t: Tile, a: P[], ya: number, b: P[], yb: number, mat: number, color: RGB, uv = 0.25) {
  for (let i = 0; i < a.length; i++) {
    const j = (i + 1) % a.length, L = dist(a[i], a[j]);
    if (L < 0.05) continue;
    const pts: V3[] = [[a[i][0], ya, a[i][1]], [a[j][0], ya, a[j][1]], [b[j][0], yb, b[j][1]], [b[i][0], yb, b[i][1]]];
    world.face(t, pts, [[0, 0], [L * uv, 0], [L * uv, uv * 4], [0, uv * 4]], { mat, color, normal: [0, 1, 0] });
  }
}

/** Curtain wall round a ring: dark glazing in 6 m bays of slightly different tint, with pale mullions and transoms. */
function glassRing(world: TileWorld, t: Tile, ring: P[], y0: number, y1: number, far: boolean, hue: RGB = [1, 1, 1]) {
  let u = 0;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i], b = ring[(i + 1) % ring.length], L = dist(a, b);
    if (L < 0.05) continue;
    const n: P = [(b[1] - a[1]) / L, -(b[0] - a[0]) / L], bays = far ? 1 : Math.max(1, Math.round(L / 6));
    const out = (k: number, d: number) => add(lerp2(a, b, k / bays), scale(n, d));
    for (let k = 0; k < bays; k++) {
      const tint = 0.85 + 0.15 * Math.abs(Math.sin((u + k) * 12.9898));
      const g = out(k, 0), h = out(k + 1, 0);
      world.face(t, [[g[0], y0, g[1]], [h[0], y0, h[1]], [h[0], y1, h[1]], [g[0], y1, g[1]]], (tint * 977) % 1 < 0.32 ? WARM : COOL, { mat: GLASS, color: [tint * hue[0], tint * hue[1], tint * hue[2]], normal: [n[0], 0, n[1]] });
      if (far) continue;
      const m = 0.16 / (L / bays);
      world.wall(t, out(k - (k ? m : 0), 0.07), out(k + m, 0.07), y0, y1, n, { mat: PAINTED, color: MULLION });
    }
    const rows = Math.max(1, Math.round((y1 - y0) / 4));
    if (!far) for (let k = 0; k <= rows; k++) {
      const y = y0 + ((y1 - y0 - 0.3) * k) / rows;
      world.wall(t, out(0, 0.08), out(bays, 0.08), y, y + 0.3, n, { mat: PAINTED, color: MULLION });
    }
    u += L;
  }
}

/** A long concourse: service level in concrete, glass above, and a roof that slopes up to its middle. */
function concourse(world: TileWorld, ring: P[], H: number, far: boolean) {
  const c = centroid(ring), t = world.tileAt(c[0], c[1]);
  const base = H > 12.5 ? 5 : 4.4;
  world.prism(t, ring, 0, base, { mat: MAT.concrete, color: [0.86, 0.85, 0.82], noTop: true });
  glassRing(world, t, ring, base, H - 1, far);
  const eave = inset(ring, -1.6), mid = inset(ring, 7);
  // (A narrow neck can fold the inner ring over itself: a flat roof does there.)
  const ok = signedArea(mid) > signedArea(ring) * 0.25 && mid.every((p) => pointInPoly(p, ring));
  world.prism(t, eave, H - 1, H, { mat: PAINTED, color: [0.93, 0.93, 0.92], noTop: ok });
  if (!far) world.flat(t, eave, H - 1, { mat: PAINTED, color: [0.7, 0.7, 0.7], down: true });
  if (ok) {
    band(world, t, eave, H, mid, H + 2.6, PAINTED, ROOF);
    world.flat(t, mid, H + 2.6, { mat: PAINTED, color: [0.8, 0.83, 0.86] });
  }
  if (!far) world.wallCollider(t, ring, -0.5, H, SURF.kerb);
}

/** How far out a canopy column can stand with the most room to the lanes on either side; null if under 0.7 m. */
export function canopyColumn(net: Pick<RoadNet, 'edges'>, at: (b: number) => P, from: number, to: number): number | null {
  const near = net.edges.filter((e) => e.pts.some((q) => dist(q, at(from)) < 400));
  let best: number | null = null, room = 0.7 + 0.55;
  for (let b = from; b <= to; b += 0.25) {
    const q = at(b);
    let gap = Infinity;
    for (const e of near) for (let i = 1; i < e.pts.length; i++) gap = Math.min(gap, segDist(q, e.pts[i - 1], e.pts[i]) - e.spec.halfW);
    if (gap > room) [best, room] = [b, gap];
  }
  return best;
}

/** Terminal 3's main hall: nine arched roof bays running from the airside to a deep canopy over the kerb. */
function terminalHall(world: TileWorld, ring: P[], H: number, far: boolean, f: Airfield, net: RoadNet) {
  const { c, u, v, hu, hv, p } = hallFrame(ring, f.terminals), t = world.tileAt(c[0], c[1]);
  world.prism(t, ring, 0, 5, { mat: MAT.concrete, color: [0.86, 0.85, 0.82], noTop: true });
  glassRing(world, t, ring, 5, H, far);
  world.prism(t, inset(ring, -0.6), H, H + 1, { mat: PAINTED, color: [0.92, 0.92, 0.9] });
  if (!far) world.wallCollider(t, ring, -0.5, H, SURF.kerb);
  // The roof: a slow swell along the hall, each bay arched, strips of skylight between them.
  const BAYS = far ? 5 : 9, NV = far ? 5 : 9, NU = far ? 2 : 4, b0 = -hv - 5, b1 = hv + 24, W = (2 * hu + 10) / BAYS;
  const rise = (b: number) => H + 2.2 + 6.5 * Math.sin(Math.PI * Math.min(1, Math.max(0, (b - b0) / (b1 - b0))) ** 0.85);
  for (let k = 0; k < BAYS; k++) {
    const u0 = -hu - 5 + k * W + 1.1, w = W - 2.2;
    for (let j = 0; j < NV; j++) {
      const v0 = b0 + ((b1 - b0) * j) / NV, v1 = b0 + ((b1 - b0) * (j + 1)) / NV;
      const e = (i: number, b: number): V3 => {
        const q = p(u0 + (w * i) / NU, b);
        return [q[0], rise(b) + 2.4 * Math.sin((Math.PI * i) / NU), q[1]];
      };
      for (let i = 0; i < NU; i++) {
        const q = [e(i, v0), e(i + 1, v0), e(i + 1, v1), e(i, v1)];
        const uv: [number, number][] = [[0, 0], [1, 0], [1, 1], [0, 1]];
        world.face(t, q, uv, { mat: PAINTED, color: ROOF, normal: [0, 1, 0] });
        if (!far) world.face(t, q.map(([x, y, z]) => [x, y - 0.7, z] as V3), uv, { mat: PAINTED, color: [0.62, 0.6, 0.56], normal: [0, -1, 0] });
      }
      // Skylight beside the bay.
      const s = (a: number, b: number): V3 => {
        const q = p(a, b);
        return [q[0], rise(b) - 0.1, q[1]];
      };
      if (k < BAYS - 1) world.face(t, [s(u0 + w, v0), s(u0 + w + 2.2, v0), s(u0 + w + 2.2, v1), s(u0 + w, v1)], WARM, { mat: GLASS, normal: [0, 1, 0] });
    }
    // The bay's ends: the arch closed with glass.
    for (const [b, o] of [[b0, -1], [b1, 1]] as const) {
      const pts: V3[] = [];
      for (let i = 0; i <= NU; i++) {
        const q = p(u0 + (w * i) / NU, b);
        pts.push([q[0], rise(b) + 2.4 * Math.sin((Math.PI * i) / NU), q[1]]);
      }
      const l = p(u0, b), r = p(u0 + w, b);
      pts.push([r[0], rise(b) - 0.8, r[1]], [l[0], rise(b) - 0.8, l[1]]);
      world.face(t, pts, pts.map(([, y], i) => [i / 4, y / 4.5]), { mat: PAINTED, color: [0.9, 0.9, 0.88], normal: [v[0] * o, 0, v[1] * o] });
    }
    // One column a bay under the canopy, between the carriageways (none where there is no room).
    const spot = far ? null : canopyColumn(net, (b) => p(u0 + w * 0.5, b), hv + 3, b1 - 2);
    if (spot !== null) {
      const q = p(u0 + w * 0.5, spot);
      world.lathe(t, q[0], q[1], [[0.55, 0], [0.45, rise(spot) + 1.6]], 8, { mat: MAT.steel, color: [0.9, 0.9, 0.9] });
      world.box(t, [q[0], 2, q[1]], [0.45, 2, 0.45], 0, { mat: PAINTED, color: [0.9, 0.9, 0.9], collide: SURF.kerb, noBottom: true });
    }
  }
}

/** Cargo terminal: metal walls, loading doors, a low gable. */
function shed(world: TileWorld, ring: P[], H: number, far: boolean) {
  const b = obb(ring), c = b.c, t = world.tileAt(c[0], c[1]), v = perp(b.u);
  const p = (a: number, d: number): P => add(c, add(scale(b.u, a), scale(v, d)));
  const r = positive([p(-b.hu, -b.hv), p(b.hu, -b.hv), p(b.hu, b.hv), p(-b.hu, b.hv)]);
  world.prism(t, r, 0, H, { mat: PAINTED, color: [0.74, 0.78, 0.82], noTop: true, collide: far ? undefined : SURF.kerb });
  gable(world, t, p, b.hu, b.hv, H, 4, [0.6, 0.64, 0.68]);
  if (far) return;
  for (const s of [-1, 1]) for (let a = -b.hu + 9; a < b.hu - 6; a += 14) {
    const q = [p(a - 3, s * (b.hv + 0.06)), p(a + 3, s * (b.hv + 0.06))];
    world.wall(t, q[0], q[1], 0, 5, scale(v, s), { mat: PAINTED, color: [0.33, 0.36, 0.4] });
  }
}

function gable(world: TileWorld, t: Tile, p: (a: number, d: number) => P, hu: number, hv: number, H: number, rise: number, color: RGB, n = 2) {
  // n = 2: a ridge; more: an arch.
  const y = (i: number) => H + rise * Math.sin((Math.PI * i) / n);
  const e = (a: number, i: number, k = 1): V3 => {
    const q = p(a, (-hv + (2 * hv * i) / n) * k);
    return [q[0], y(i), q[1]];
  };
  for (let i = 0; i < n; i++) world.face(t, [e(-hu - 1, i, 1.02), e(hu + 1, i, 1.02), e(hu + 1, i + 1, 1.02), e(-hu - 1, i + 1, 1.02)], [[0, 0], [1, 0], [1, 1], [0, 1]], { mat: PAINTED, color, normal: [0, 1, 0] });
  for (const s of [-1, 1]) {
    const pts = Array.from({ length: n + 1 }, (_, i) => e(s * hu, i)), d = sub(p(s, 0), p(0, 0));
    world.face(t, pts, pts.map(() => [0, 0]), { mat: PAINTED, color, normal: [d[0], 0, d[1]] });
  }
}

/** Aircraft hangar: an arched roof and tall sliding doors on the side facing the paving. */
function hangar(world: TileWorld, ring: P[], f: Airfield, far: boolean) {
  const b = obb(ring), c = b.c, t = world.tileAt(c[0], c[1]);
  const H = Math.min(19, 9 + b.hv * 0.3);
  let u = b.u, v = perp(b.u), hu = b.hu, hv = b.hv;
  // Doors: the side whose front is nearest an apron or a taxiway.
  let front: P = v, best = Infinity;
  for (const [d, h] of [[v, hv], [scale(v, -1), hv], [u, hu], [scale(u, -1), hu]] as [P, number][]) {
    const q = add(c, scale(d, h + 14));
    let m = f.aprons.some((a) => pointInPoly(q, a)) ? 0 : Infinity;
    for (const x of f.taxis) for (let i = 1; i < x.pts.length; i++) m = Math.min(m, segDist(q, x.pts[i - 1], x.pts[i]));
    if (m < best) {
      best = m;
      front = d;
    }
  }
  if (Math.abs(dot(front, v)) > 0.5) [u, v, hu, hv] = [v, scale(u, 1), hv, hu];
  // Now u points out of the doors (or away), v along them.
  const s = dot(front, u) > 0 ? 1 : -1;
  const p = (a: number, d: number): P => add(c, add(scale(u, a), scale(v, d)));
  const r = positive([p(-hu, -hv), p(hu, -hv), p(hu, hv), p(-hu, hv)]);
  world.prism(t, r, 0, H, { mat: PAINTED, color: [0.8, 0.82, 0.84], noTop: true, collide: far ? undefined : SURF.kerb });
  gable(world, t, p, hu, hv, H, Math.min(7, hv * 0.24), [0.62, 0.68, 0.74], far ? 4 : 8);
  if (far) return;
  const n = 6, dw = (2 * hv - 5) / n;
  for (let i = 0; i < n; i++) {
    const a = -hv + 2.5 + i * dw;
    world.wall(t, p(s * (hu + 0.08), a + 0.15), p(s * (hu + 0.08), a + dw - 0.15), 0, H - 2, front, { mat: PAINTED, color: i % 2 ? [0.42, 0.5, 0.58] : [0.38, 0.46, 0.54] });
  }
  world.wall(t, p(s * (hu + 0.07), -hv + 1), p(s * (hu + 0.07), hv - 1), H - 1.6, H - 0.4, front, { mat: PAINTED, color: [0.9, 0.55, 0.12] });
}

/** Control tower: a tapering shaft, a flared neck, the glass cab and a mast. */
function tower(world: TileWorld, c: P, H: number, far: boolean) {
  const t = world.tileAt(c[0], c[1]), n = far ? 10 : 18, k = H / 102;
  const cab = 86 * k, R = 6 + 5 * k;
  world.lathe(t, c[0], c[1], [[6.6 * (0.5 + k / 2), 0], [4.8 * (0.5 + k / 2), cab * 0.55], [4.6 * (0.5 + k / 2), cab - 9 * k]], n, { mat: MAT.marble, color: [0.93, 0.93, 0.92], uWraps: 6, vRange: [0, 14], collide: far ? undefined : SURF.kerb });
  world.lathe(t, c[0], c[1], [[4.6 * (0.5 + k / 2), cab - 9 * k], [R * 0.96, cab - 1.5], [R, cab]], n, { mat: MAT.steel, color: [0.8, 0.83, 0.86] });
  const ring = (r: number) => Array.from({ length: n }, (_, i) => [c[0] + Math.cos((i / n) * 2 * Math.PI) * r, c[1] + Math.sin((i / n) * 2 * Math.PI) * r] as P);
  const low = positive(ring(R * 0.9)), high = positive(ring(R));
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n, m = norm(sub(lerp2(low[i], low[j], 0.5), c));
    world.face(t, [[low[i][0], cab, low[i][1]], [low[j][0], cab, low[j][1]], [high[j][0], cab + 4.4, high[j][1]], [high[i][0], cab + 4.4, high[i][1]]], COOL, { mat: GLASS, normal: [m[0], -0.2, m[1]] });
  }
  world.prism(t, positive(ring(R + 0.7)), cab + 4.4, cab + 5.6, { mat: PAINTED, color: [0.94, 0.94, 0.93] });
  world.prism(t, positive(ring(R * 0.45)), cab + 5.6, cab + 8.6, { mat: PAINTED, color: [0.86, 0.87, 0.88] });
  for (let i = 0; i < 4; i++) world.box(t, [c[0], cab + 8.6 + (H - cab - 8.6) * ((i + 0.5) / 4), c[1]], [0.22, (H - cab - 8.6) / 8, 0.22], 0, { mat: PAINTED, color: i % 2 ? [0.92, 0.92, 0.9] : RED });
}

/** Jet bridge: a walkway on a rotunda and a wheeled leg, its hood at the plane's door. */
function jetBridge(world: TileWorld, b: Line, terminals: P[][]) {
  const pts = simplify(b.pts, 0.4), FLOOR = 4.3, TOP = 7.1;
  const inT = (p: P) => terminals.some((r) => pointInPoly(p, r));
  const col: RGB = [0.82, 0.83, 0.84];
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], c = pts[i], L = dist(a, c);
    if (L < 1) continue;
    const m = lerp2(a, c, 0.5), d = norm(sub(c, a)), t = world.tileAt(m[0], m[1]), yaw = Math.atan2(d[0], d[1]);
    world.box(t, [m[0], (FLOOR + TOP) / 2, m[1]], [1.55, (TOP - FLOOR) / 2, L / 2 + 0.6], yaw, { mat: PAINTED, color: col });
    // A dark window band down both sides.
    for (const s of [1, -1]) {
      const n = scale(perp(d), s), o = scale(n, 1.58);
      world.wall(t, add(a, o), add(c, o), 5.5, 6.4, n, { mat: PAINTED, color: DARK });
    }
  }
  // The plane's end is the one farther from the terminal: hood and leg there.
  const e0 = Math.min(...terminals.map((r) => ringDist(pts[0], r))), e1 = Math.min(...terminals.map((r) => ringDist(pts[pts.length - 1], r)));
  const [end, prev] = e0 > e1 ? [pts[0], pts[1]] : [pts[pts.length - 1], pts[pts.length - 2]];
  const d = norm(sub(end, prev)), t = world.tileAt(end[0], end[1]), yaw = Math.atan2(d[0], d[1]);
  if (inT(end)) return;
  world.box(t, [end[0], 5.6, end[1]], [2, 1.7, 1.5], yaw, { mat: PAINTED, color: [0.3, 0.32, 0.36] });
  const leg = add(end, scale(d, -Math.min(5, dist(end, prev) * 0.5)));
  if (inT(leg)) return;
  const n = perp(d);
  for (const s of [1, -1]) {
    const q = add(leg, scale(n, s * 1.4));
    world.box(t, [q[0], 2.4, q[1]], [0.18, 1.95, 0.18], yaw, { mat: PAINTED, color: YELLOW, noBottom: true });
  }
  world.box(t, [leg[0], 0.5, leg[1]], [1.9, 0.5, 0.55], yaw, { mat: PAINTED, color: DARK, collide: SURF.kerb, noBottom: true });
}

const ringDist = (p: P, r: P[]) => {
  let d = Infinity;
  for (let i = 0; i < r.length; i++) d = Math.min(d, segDist(p, r[i], r[(i + 1) % r.length]));
  return d;
};

// --- Stands --------------------------------------------------------------------------------------------
const LEN = [37.6, 63, 18], SPAN = [35.8, 60, 18];

function placeStands(f: Airfield, inApron: (p: P) => boolean, taxi: SegmentGrid<Line>): number[][] {
  const rings = f.terminals.filter((t) => !/Freight/.test(t.name)).map((t) => t.ring);
  const out: number[][] = [];
  const corners = (s: number[], k: number) => {
    const h: P = [Math.sin(s[2]), Math.cos(s[2])], n = perp(h), L = LEN[k] / 2, W = SPAN[k] / 2;
    // A plane as a cross: body and wing.
    return [[L, 0], [L * 0.5, 0], [0, 0], [-L, 0], [-L * 0.15, W], [-L * 0.15, -W], [0, W / 2], [0, -W / 2], [-L, W * 0.3], [-L, -W * 0.3]].map(([a, b]) => add([s[0], s[1]], add(scale(h, a), scale(n, b))));
  };
  const fits = (s: number[], k: number) => {
    const pts = corners(s, k);
    if (pts.some((p) => rings.some((r) => pointInPoly(p, r) || ringDist(p, r) < 2.5) || f.runways.some((r) => onRunway(r, p, 40)))) return false;
    if (pts.filter((p) => inApron(p)).length < pts.length * 0.6) return false;
    for (const q of out) {
      const d = dist([s[0], s[1]], [q[0], q[1]]);
      if (d > (LEN[k] + LEN[q[3]]) * 0.75) continue;
      const qp = corners(q, q[3]);
      if (pts.some((a) => qp.some((b) => dist(a, b) < 9)) || d < (SPAN[k] + SPAN[q[3]]) / 2 + 3.5) return false;
    }
    return true;
  };
  // At the jet bridges: the door is the bridge's free end, the nose points at the building.
  const used = new Map<number, number>();
  for (const b of f.bridges) for (const id of [b.ids[0], b.ids[b.ids.length - 1]]) used.set(id, (used.get(id) ?? 0) + 1);
  const doors: { p: P; n: P }[] = [];
  for (const b of f.bridges) {
    const ends = ([[b.pts[0], b.ids[0]], [b.pts[b.pts.length - 1], b.ids[b.ids.length - 1]]] as [P, number][])
      .filter(([, id]) => used.get(id) === 1)
      .map(([p]) => {
        let d = Infinity, n: P = [0, 1];
        for (const r of rings) for (let i = 0; i < r.length; i++) {
          const a = r[i], c = r[(i + 1) % r.length], q = segDist(p, a, c);
          if (q < d && dist(a, c) > 12) {
            d = q;
            n = norm([c[1] - a[1], -(c[0] - a[0])]);
          }
        }
        return { p, d, n };
      }).filter((e) => e.d > 6 && !rings.some((r) => pointInPoly(e.p, r))).sort((x, y) => y.d - x.d);
    if (ends[0]) doors.push(ends[0]);
  }
  const taken = new Set<number>();
  doors.forEach((d, i) => {
    if (taken.has(i)) return;
    // Two hoods close together serve one wide-body.
    const twin = doors.findIndex((e, j) => j !== i && !taken.has(j) && dist(d.p, e.p) < 17 && dot(d.n, e.n) > 0.9);
    const h = scale(d.n, -1), left: P = [h[1], -h[0]];
    for (const k of twin >= 0 ? [1, 0] : [0]) {
      let q = d;
      // The forward door is the one nearer the building.
      if (twin >= 0 && dot(sub(doors[twin].p, d.p), h) > 0) q = doors[twin];
      const c = sub(add(q.p, scale(h, (k ? 8.5 : 5.2) - LEN[k] / 2)), scale(left, k ? 4.6 : 3.4));
      const s = [c[0], c[1], Math.atan2(h[0], h[1]), k, 1];
      if (!fits(s, k)) continue;
      out.push(s);
      taken.add(i);
      if (k && twin >= 0) taken.add(twin);
      break;
    }
  });
  // Remote stands: nose away from the taxilane that serves them.
  const rnd = mulberry32(77);
  for (const nd of f.nodes) {
    if (nd.tags!.aeroway !== 'parking_position') continue;
    const p = f.proj.project(nd.lat, nd.lon), t = taxi.nearest(p, 95);
    if (!t || t.d < 14) continue;
    const h = norm(sub(p, t.q));
    for (const k of rnd() < 0.12 ? [1, 0, 2] : [0, 2]) {
      const c = add(p, scale(h, -LEN[k] / 2 + 6));
      const s = [c[0], c[1], Math.atan2(h[0], h[1]), k, 0];
      if (taxi.nearest(add(c, scale(h, -LEN[k] / 2)), 9) || !fits(s, k)) continue;
      out.push(s);
      break;
    }
  }
  // Business jets on the general aviation aprons in the north, in front of the hangars.
  for (const hg of f.hangars) {
    const c = centroid(hg.ring);
    for (const a of f.aprons) {
      if (ringDist(c, a) > 90 && !pointInPoly(c, a)) continue;
      for (let i = 0; i < 6; i++) {
        const ang = rnd() * 6.28, q = add(c, [Math.cos(ang) * (45 + rnd() * 40), Math.sin(ang) * (45 + rnd() * 40)]);
        const yaw = Math.atan2(c[0] - q[0], c[1] - q[1]) + Math.PI, s = [q[0], q[1], yaw, 2, 0];
        if (corners(s, 2).every((p) => pointInPoly(p, a) && !f.hangars.some((x) => pointInPoly(p, x.ring) || ringDist(p, x.ring) < 4)) && !taxi.nearest(q, 22) && fits(s, 2)) {
          out.push(s);
          break;
        }
      }
      break;
    }
  }
  return out;
}

// --- Perimeter wall --------------------------------------------------------------------------------------
function emitPerimeter(world: TileWorld, f: Airfield, net: RoadNet, taxi: SegmentGrid<Line>, inApron: (p: P) => boolean, stats: Record<string, number>): AirportData['gates'] {
  const { air } = f;
  // Outline: marching squares over cell centres, chained into loops.
  const v = (i: number, j: number) => (i >= 0 && j >= 0 && i < air.w && j < air.h && air.c[j * air.w + i] ? 1 : 0);
  const next = new Map<string, P[]>();
  const link = (a: P, b: P) => {
    const k = a.join();
    if (!next.has(k)) next.set(k, []);
    next.get(k)!.push(b);
  };
  for (let j = -1; j < air.h; j++) for (let i = -1; i < air.w; i++) {
    const c = air.centre(i, j), x = c[0], z = c[1], H = CELL / 2;
    const s: P = [x + H, z], e: P = [x + CELL, z + H], n: P = [x + H, z + CELL], w: P = [x, z + H];
    // Bits: (i,j) 1, (i+1,j) 2, (i+1,j+1) 4, (i,j+1) 8. Inside on the left of the link.
    switch (v(i, j) | (v(i + 1, j) << 1) | (v(i + 1, j + 1) << 2) | (v(i, j + 1) << 3)) {
      case 1: link(s, w); break;
      case 2: link(e, s); break;
      case 3: link(e, w); break;
      case 4: link(n, e); break;
      case 5: link(s, w); link(n, e); break;
      case 6: link(n, s); break;
      case 7: link(n, w); break;
      case 8: link(w, n); break;
      case 9: link(s, n); break;
      case 10: link(w, n); link(e, s); break;
      case 11: link(e, n); break;
      case 12: link(w, e); break;
      case 13: link(s, e); break;
      case 14: link(w, s); break;
    }
  }
  const loops: P[][] = [];
  for (const [k, list] of next) while (list.length) {
    const start = k.split(',').map(Number) as P, loop: P[] = [start];
    let cur = list.pop()!;
    while (cur.join() !== k) {
      loop.push(cur);
      const n = next.get(cur.join());
      if (!n?.length) break;
      cur = n.pop()!;
    }
    if (loop.length > 24) loops.push(loop);
  }
  const own = new SegmentGrid<Line>(32);
  for (const s of f.service) for (let i = 1; i < s.pts.length; i++) own.add(s.pts[i - 1], s.pts[i], s);
  const solid = [...f.terminals, ...f.hangars, ...f.towers].map((b) => b.ring);
  const [bx0, bz0, bx1, bz1] = f.bounds;
  const gates: AirportData['gates'] = [];
  let length = 0;
  for (const l of loops) {
    const ring = simplify([...l, l[0]], 5);
    for (let i = 1; i < ring.length; i++) {
      const a = ring[i - 1], b = ring[i], L = dist(a, b), d = norm(sub(b, a)), n = perp(d);
      // Walk it in half-metre steps: wall where nothing passes.
      const N = Math.max(1, Math.ceil(L / 0.5));
      let from = -1;
      const open = (p: P) => {
        if (p[0] < bx0 + 2 || p[1] < bz0 + 2 || p[0] > bx1 - 2 || p[1] > bz1 - 2) return 'edge';
        if (f.runways.some((r) => onRunway(r, p, 25))) return 'runway';
        if (taxi.nearest(p, TAXI_HW + 7)) return 'taxiway';
        if (inApron(p)) return 'apron';
        if (solid.some((r) => pointInPoly(p, r))) return 'building';
        const e = net.grid.nearest(p, 14);
        if (e && e.d < e.item.spec.halfW + 1.2) return 'road';
        if (own.nearest(p, SERVICE_HW + 1)) return 'service';
        return null;
      };
      let gap: { s: number; kind: string } | null = null;
      for (let k = 0; k <= N; k++) {
        const s = (L * k) / N, p = add(a, scale(d, s)), why = open(p);
        if (!why && from < 0) from = s;
        if ((why || k === N) && from >= 0) {
          if (s - from > 1) wall(add(a, scale(d, from)), add(a, scale(d, s)));
          length += s - from;
          from = -1;
        }
        if (why && !gap) gap = { s, kind: why };
        if (gap && (!why || k === N)) {
          const w = s - gap.s, m = add(a, scale(d, gap.s + w / 2));
          if (w > 4 && gap.kind === 'service' && !gates.some((g) => dist([g.x, g.z], m) < 25)) gate(m, d, n, w);
          else if (w > 12 && gap.kind === 'taxiway') gates.push({ x: Math.round(m[0]), z: Math.round(m[1]), yaw: +Math.atan2(n[0], n[1]).toFixed(3), w: Math.round(w), kind: 'taxiway' });
          gap = null;
        }
      }
    }
  }
  stats.wall = Math.round(length);
  return gates;

  function wall(a: P, b: P) {
    const L = dist(a, b), n = Math.max(1, Math.round(L / 40)), d = norm(sub(b, a)), q = perp(d), hw = 0.12, H = 2.4;
    for (let k = 0; k < n; k++) {
      const p = lerp2(a, b, k / n), e = lerp2(a, b, (k + 1) / n), t = world.tileAt((p[0] + e[0]) / 2, (p[1] + e[1]) / 2);
      for (const s of [1, -1]) {
        const o = scale(q, hw * s);
        world.wall(t, add(p, o), add(e, o), 0, H, scale(q, s), { mat: MAT.concrete, color: [0.86, 0.82, 0.74], uScale: 0.25, vScale: 0.25, collide: SURF.kerb });
        // Barbed wire leaning out over it.
        const w = scale(q, -0.35);
        for (const y of [H + 0.2, H + 0.45]) if (s > 0) world.face(t, [[p[0] + w[0], y, p[1] + w[1]], [e[0] + w[0], y, e[1] + w[1]], [e[0] + w[0], y + 0.03, e[1] + w[1]], [p[0] + w[0], y + 0.03, p[1] + w[1]]], [[0, 0], [1, 0], [1, 1], [0, 1]], { mat: MAT.cable, normal: [q[0], 0.2, q[1]] });
      }
      world.face(t, [add(p, scale(q, hw)), add(e, scale(q, hw)), add(e, scale(q, -hw)), add(p, scale(q, -hw))].map((g) => [g[0], H, g[1]] as V3), [[0, 0], [1, 0], [1, 0.1], [0, 0.1]], { mat: MAT.concrete, color: [0.8, 0.76, 0.68], normal: [0, 1, 0] });
    }
  }

  /** An opening for a service road: striped posts, a guard booth, and the barrier up. */
  function gate(m: P, d: P, n: P, w: number) {
    const t = world.tileAt(m[0], m[1]), yaw = Math.atan2(d[0], d[1]);
    for (const s of [1, -1]) {
      const p = add(m, scale(d, s * (w / 2 + 0.3)));
      for (let k = 0; k < 4; k++) world.box(t, [p[0], 0.35 + k * 0.7, p[1]], [0.28, 0.35, 0.28], yaw, { mat: PAINTED, color: k % 2 ? [0.95, 0.85, 0.1] : [0.1, 0.1, 0.1], collide: k ? undefined : SURF.kerb, noBottom: true });
    }
    // The barrier's arm, raised.
    const p = add(m, scale(d, w / 2 - 0.2));
    for (let k = 0; k < 5; k++) world.box(t, [p[0], 1.3 + k * 1.1, p[1]], [0.07, 0.55, 0.05], yaw, { mat: PAINTED, color: k % 2 ? [0.95, 0.95, 0.95] : RED });
    const b = add(add(m, scale(d, w / 2 + 2.4)), scale(n, 2.2));
    if (!net.grid.nearest(b, 6)) world.prop(world.tileAt(b[0], b[1]), PROP.booth, b[0], 0, b[1], Math.atan2(-d[0], -d[1]), 1, 1, 1);
    gates.push({ x: Math.round(m[0] * 10) / 10, z: Math.round(m[1] * 10) / 10, yaw: +Math.atan2(n[0], n[1]).toFixed(3), w: Math.round(w), kind: 'service' });
  }
}

// --- Taxi routes ---------------------------------------------------------------------------------------------
/** Two flights each on two runways: in to a stand near the terminal and out again. */
function findFlights(f: Airfield, stands: number[][], strip: Runway): AirportData['flights'] {
  // Taxiway graph over OSM nodes (which ways share where taxiways meet).
  const pos = new Map<number, P>(), adj = new Map<number, { to: number; w: number }[]>();
  for (const t of f.taxis) {
    if (t.pts.length !== t.ids.length) continue;
    for (let i = 0; i < t.ids.length; i++) {
      pos.set(t.ids[i], t.pts[i]);
      if (!i) continue;
      const w = dist(t.pts[i - 1], t.pts[i]);
      for (const [a, b] of [[t.ids[i - 1], t.ids[i]], [t.ids[i], t.ids[i - 1]]]) {
        if (!adj.has(a)) adj.set(a, []);
        adj.get(a)!.push({ to: b, w });
      }
    }
  }
  const others = (r: Runway) => f.runways.filter((q) => q !== r);
  /** Shortest way with no turn sharper than 100° and no other runway crossed. */
  const path = (from: number, goal: (id: number) => boolean, r: Runway, first?: P): P[] | null => {
    const key = (a: number, b: number) => `${a}>${b}`;
    const heap: { c: number; prev: number; at: number }[] = [{ c: 0, prev: -1, at: from }];
    const seen = new Set<string>(), back = new Map<string, string>();
    while (heap.length) {
      let m = 0;
      for (let i = 1; i < heap.length; i++) if (heap[i].c < heap[m].c) m = i;
      const q = heap.splice(m, 1)[0], k = key(q.prev, q.at);
      if (seen.has(k)) continue;
      seen.add(k);
      if (goal(q.at)) {
        const ids: number[] = [];
        for (let x: string | undefined = k; x; x = back.get(x)) ids.unshift(+x.split('>')[1]);
        return ids.map((id) => pos.get(id)!);
      }
      const p = pos.get(q.at)!, d = q.prev >= 0 ? norm(sub(p, pos.get(q.prev)!)) : first;
      for (const e of adj.get(q.at) ?? []) {
        const t = pos.get(e.to)!, h = norm(sub(t, p));
        if (e.to === q.prev || (d && dot(d, h) < -0.17) || others(r).some((o) => onRunway(o, t, 0))) continue;
        const nk = key(q.at, e.to);
        if (seen.has(nk)) continue;
        const c = q.c + e.w * (onRunway(r, t, 0) && onRunway(r, p, 0) ? 4 : 1) + (d ? (1 - dot(d, h)) * 30 : 0);
        if (!back.has(nk) || c < (heap.find((x) => x.prev === q.at && x.at === e.to)?.c ?? Infinity)) {
          back.set(nk, k);
          heap.push({ c, prev: q.at, at: e.to });
        }
      }
    }
    return null;
  };
  const flat = (pts: P[]) => rounded(pts).flatMap((p) => [Math.round(p[0] * 10) / 10, Math.round(p[1] * 10) / 10]);
  const out: AirportData['flights'] = [];
  const ids = [...pos.keys()];
  const mid = (r: Runway) => lerp2(r.a, r.b, 0.5);
  for (const r of [...f.runways].filter((q) => q !== strip && !/^09/.test(q.names[0]))) {
    const along = (p: P) => dot(sub(p, r.a), r.u);
    const lineup = (id: number) => { const p = pos.get(id)!; return onRunway(r, p, -r.hw + 3) && along(p) < Math.max(r.thr[0] + 250, 500); };
    // Stands with a taxilane behind them, nearest the runway's middle first, one of each kind.
    const cand = stands.map((s, i) => ({ s, i, d: dist([s[0], s[1]], mid(r)) })).filter((c) => c.s[3] < 2).sort((a, b) => (b.s[4] - a.s[4]) * 800 + a.d - b.d);
    let n = 0;
    for (const { s, i } of cand.slice(0, 40)) {
      if (n >= 2) break;
      if (n === 1 && out.length && out[out.length - 1].stand >= 0 && dist([s[0], s[1]], [stands[out[out.length - 1].stand][0], stands[out[out.length - 1].stand][1]]) < 90) continue;
      const h: P = [Math.sin(s[2]), Math.cos(s[2])], tail = sub([s[0], s[1]], scale(h, LEN[s[3]] / 2 + 26));
      const near = ids.filter((id) => dist(pos.get(id)!, tail) < 60 && !f.runways.some((q) => onRunway(q, pos.get(id)!, 5))).sort((a, b) => dist(pos.get(a)!, tail) - dist(pos.get(b)!, tail)).slice(0, 5);
      let done = false;
      for (const id of near) {
        const dep = path(id, lineup, r);
        if (!dep) continue;
        // In: from the first way off the runway past the landing roll that gets there.
        const exits = ids.filter((x) => { const p = pos.get(x)!; return onRunway(r, p, -r.hw + 3) && along(p) > r.thr[0] + 1500; }).sort((a, b) => along(pos.get(a)!) - along(pos.get(b)!));
        for (const e of exits) {
          const arr = path(e, (x) => x === id, r, r.u);
          if (!arr || arr.length < 3 || dot(norm(sub(arr[1], arr[0])), r.u) < 0.2) continue;
          out.push({ runway: f.runways.indexOf(r), dir: 1, stand: i, in: flat(arr), out: flat(dep), exit: Math.round(along(pos.get(e)!)) });
          done = true;
          n++;
          break;
        }
        if (done) break;
      }
    }
  }
  return out;
}

/** Corners rounded off (Chaikin twice), then points no closer than they need to be. */
function rounded(pts: P[]): P[] {
  let q = simplify(pts, 0.4);
  for (let k = 0; k < 2; k++) {
    const o: P[] = [q[0]];
    for (let i = 1; i < q.length - 1; i++) {
      const a = q[i - 1], b = q[i], c = q[i + 1];
      const ra = Math.min(0.5, 14 / (dist(a, b) || 1)), rc = Math.min(0.5, 14 / (dist(b, c) || 1));
      o.push(lerp2(b, a, ra * (k ? 0.5 : 1)), lerp2(b, c, rc * (k ? 0.5 : 1)));
    }
    o.push(q[q.length - 1]);
    q = o;
  }
  return simplify(q, 0.25);
}

/** Longer service roads for the ground vehicles to run up and down. */
function serviceLoops(service: Line[], inRunway: (p: P, m?: number) => boolean): number[][] {
  return service.map((s) => simplify(s.pts, 0.5)).filter((p) => cumulative(p)[p.length - 1] > 260 && !p.some((q) => inRunway(q, 30)))
    .sort((a, b) => cumulative(b)[b.length - 1] - cumulative(a)[a.length - 1]).slice(0, 14)
    .map((p) => p.flatMap((q) => [Math.round(q[0]), Math.round(q[1])]));
}

// --- Far view --------------------------------------------------------------------------------------------------
/**
 * The airfield's ground as one coloured mesh, for looking down a runway past where the streets fade
 * out: u16 vertices, u16 indices; Int16 x, z (quarter metres) per vertex; u8 colour index per
 * vertex (0 grass, 1 apron, 2 taxiway, 3 runway, 4 paint), padded to even; u16 indices.
 */
function groundBin(f: Airfield, rects: [number, number, number, number][]): string {
  const pos: number[] = [], col: number[] = [], idx: number[] = [];
  const poly = (pts: P[], c: number, tris?: [number, number, number][]) => {
    const b = pos.length / 2;
    for (const p of pts) {
      pos.push(Math.max(-32767, Math.min(32767, Math.round(p[0] * 4))), Math.max(-32767, Math.min(32767, Math.round(p[1] * 4))));
      col.push(c);
    }
    for (const [i, j, k] of tris ?? pts.slice(2).map((_, n) => [0, n + 1, n + 2])) {
      // Facing up.
      const [a, q, r] = [pts[i], pts[j], pts[k]], s = cross(sub(q, a), sub(r, a));
      if (Math.abs(s) > 0.01) idx.push(b + i, b + (s < 0 ? j : k), b + (s < 0 ? k : j));
    }
  };
  const ribbon = (pts: P[], hw: number, c: number) => {
    for (let i = 1; i < pts.length; i++) {
      const n = scale(perp(norm(sub(pts[i], pts[i - 1]))), hw);
      poly([add(pts[i - 1], n), sub(pts[i - 1], n), sub(pts[i], n), add(pts[i], n)], c);
    }
  };
  for (const [x0, z0, x1, z1] of rects) if ((x1 - x0) * (z1 - z0) > 600) poly([[x0, z0], [x1, z0], [x1, z1], [x0, z1]], 0);
  for (const a of f.aprons) {
    const r = simplify([...a, a[0]], 1.5).slice(0, -1);
    if (r.length > 2) poly(r, 1, triangulate(r));
  }
  for (const t of f.taxis) ribbon(simplify(t.pts, 1.2), TAXI_HW, 2);
  for (const r of f.runways) {
    const n = perp(r.u), p = (s: number, v: number) => add(r.a, add(scale(r.u, s), scale(n, v)));
    for (let s = 0; s < r.len; s += 300) ribbon([p(s, 0), p(Math.min(r.len, s + 300), 0)], r.hw, 3);
    for (const v of [-1, 1]) ribbon([p(0, v * (r.hw - 1.2)), p(r.len, v * (r.hw - 1.2))], 0.6, 4);
    for (let s = r.thr[0] + 80; s < r.thr[1] - 80; s += 50) ribbon([p(s, 0), p(s + 30, 0)], 0.5, 4);
    for (const [e, d] of [[0, 1], [1, -1]]) for (let k = 0; k < 6; k++) for (const v of [-1, 1]) ribbon([p(r.thr[e] + d * 6, v * (2.7 + k * 3.4)), p(r.thr[e] + d * 36, v * (2.7 + k * 3.4))], 0.9, 4);
  }
  const nv = col.length;
  if (nv > 65535) throw new Error('airport ground has too many points');
  if (nv % 2) col.push(0);
  const buf = Buffer.concat([
    Buffer.from(new Uint16Array([nv, 0]).buffer), Buffer.from(new Uint32Array([idx.length]).buffer),
    Buffer.from(new Int16Array(pos).buffer), Buffer.from(new Uint8Array(col).buffer), Buffer.from(new Uint16Array(idx).buffer),
  ]);
  return buf.toString('base64');
}
