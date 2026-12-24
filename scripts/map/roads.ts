import {
  type P, add, sub, scale, dot, norm, perp, dist, cumulative, at, slice, miters, intersectLines, SegmentGrid, mulberry32,
} from './geo.ts';
import { MAT, PROP, SURF, type TileWorld, type V3, type RGB } from './mesh.ts';

export interface OsmWay {
  type: 'way';
  id: number;
  nodes: number[];
  geometry: ({ lat: number; lon: number } | null)[];
  tags: Record<string, string>;
}

/** Per class: lanes per direction (two-way), lane width, default footpath width, rank. */
const CLASSES: Record<string, { lanes: number; lw: number; sw: number; rank: number }> = {
  motorway: { lanes: 4, lw: 3.6, sw: 0, rank: 5 },
  trunk: { lanes: 2, lw: 3.5, sw: 3, rank: 5 },
  primary: { lanes: 2, lw: 3.5, sw: 3, rank: 4 },
  secondary: { lanes: 1, lw: 3.5, sw: 2.5, rank: 3 },
  tertiary: { lanes: 1, lw: 3.3, sw: 2, rank: 2 },
  unclassified: { lanes: 1, lw: 3.0, sw: 0, rank: 1 },
  residential: { lanes: 1, lw: 2.8, sw: 0, rank: 1 },
  living_street: { lanes: 1, lw: 2.5, sw: 0, rank: 0 },
  service: { lanes: 1, lw: 2.5, sw: 0, rank: 0 },
  pedestrian: { lanes: 1, lw: 3.0, sw: 0, rank: 0 },
  motorway_link: { lanes: 2, lw: 3.6, sw: 0, rank: 2 },
  trunk_link: { lanes: 1, lw: 3.8, sw: 0, rank: 2 },
  primary_link: { lanes: 1, lw: 3.8, sw: 0, rank: 2 },
  secondary_link: { lanes: 1, lw: 3.8, sw: 0, rank: 2 },
  tertiary_link: { lanes: 1, lw: 3.8, sw: 0, rank: 2 },
};

/** Road surface sits just above the ground slab so its colliders win the wheel ray casts. */
export const ROAD_Y = 0.03;
const KERB_H = 0.18;
/** Flyover deck height per OSM layer, and ramp gradient. */
const LAYER_H = 6.8;
const RAMP_GRADE = 0.065;
/** Where a ramp leaves a junction it climbs at least this steeply until it meets its profile. */
const RAMP_START_GRADE = RAMP_GRADE * 1.6;
/** Flyover carriageways: at least this wide (m), one-way and two-way. */
const FLYOVER_W = { oneway: 8, twoway: 15 };

export interface RoadSpec {
  cls: string;
  rank: number;
  halfW: number;
  oneway: boolean;
  lanesTotal: number;
  /** Footpath width on the left / right of the way's direction (0 = none). */
  swL: number;
  swR: number;
  sandstone: boolean;
  name: string;
}

export interface Edge {
  id: number;
  wayId: number;
  pts: P[];
  elev: number[];
  a: number; // OSM node id at start
  b: number; // OSM node id at end
  spec: RoadSpec;
  cum: number[];
  len: number;
  /** Carriageway cut-back at each end, and footpath cut-back per side: [left, right]. */
  cutA: number;
  cutB: number;
  swCutA: [number, number];
  swCutB: [number, number];
}

export interface RoadNet {
  edges: Edge[];
  /** Junction polygons (ground coords + height) for infill exclusion. */
  junctions: { poly: P[]; y: number }[];
  grid: SegmentGrid<Edge>;
  nodePos: Map<number, P>;
  nodeElev: Map<number, number>;
}

const isYes = (v?: string) => v !== undefined && v !== 'no' && v !== 'none' && v !== '0';
/** A road bridge that is a flyover (not a culvert over a drain). */
const isFlyover = (tags: Record<string, string>) => isYes(tags.bridge) && tags.bridge !== 'culvert';
/** The approaches OSM tags separately from a flyover's deck: embankments, or ways named after it. */
const isApproachWay = (tags: Record<string, string>) => !isYes(tags.bridge) && (tags.embankment === 'yes' || /flyover|setu|elevated/i.test(tags.name ?? ''));

function spec(tags: Record<string, string>): RoadSpec | null {
  const cls = tags.highway;
  const c = CLASSES[cls];
  if (!c || tags.area === 'yes') return null;
  const oneway = tags.oneway === 'yes' || tags.oneway === '1' || tags.oneway === '-1' || tags.junction === 'roundabout';
  // Flyovers: OSM rarely gives their lanes, and one lane leaves a deck too narrow to drive.
  const flyover = c.rank >= 2 && (isFlyover(tags) || isApproachWay(tags));
  let total = parseInt(tags.lanes ?? '', 10);
  if (!(total > 0 && total < 12)) total = (oneway ? c.lanes : c.lanes * 2) * (flyover && c.lanes < 2 ? 2 : 1);
  let width = parseFloat(tags.width ?? '');
  if (!(width > 2 && width < 40)) width = Math.max(total * c.lw, oneway ? 4.5 : 5.2);
  // A metre of shoulder beside the parapets.
  if (flyover) width = Math.max(width, total * Math.max(c.lw, 3.5) + 1, oneway ? FLYOVER_W.oneway : FLYOVER_W.twoway);
  const sw = c.sw;
  let left = sw, right = sw;
  const side = (v?: string) => (v === undefined ? undefined : v === 'no' || v === 'none' ? 0 : Math.max(sw, 1.8));
  switch (tags.sidewalk) {
    case 'no': case 'none': left = right = 0; break;
    case 'left': left = Math.max(sw, 1.8); right = 0; break;
    case 'right': right = Math.max(sw, 1.8); left = 0; break;
    case 'both': case 'separate': case 'yes': left = right = Math.max(sw, 1.8); break;
  }
  left = side(tags['sidewalk:left'] ?? tags['sidewalk:both']) ?? left;
  right = side(tags['sidewalk:right'] ?? tags['sidewalk:both']) ?? right;
  const reversed = tags.oneway === '-1';
  return {
    cls, rank: c.rank, halfW: width / 2, oneway, lanesTotal: total,
    swL: reversed ? right : left, swR: reversed ? left : right,
    sandstone: cls === 'pedestrian' || tags.motor_vehicle === 'no',
    name: tags.name ?? '',
  };
}

/**
 * Elevation of nodes on bridges: ramps up from the nearest at-grade
 * connection at RAMP_GRADE, capped at the layer height. Short bridges
 * (culverts over drains) stay at grade.
 */
export function bridgeElevations(
  ways: { nodes: number[]; tags: Record<string, string> }[],
  pos: Map<number, P>,
  isGradeNode: (id: number) => boolean,
  /** Approach ramps: climb like the bridge they lead to, from where they meet grade roads. */
  isApproach: (w: { nodes: number[]; tags: Record<string, string> }) => boolean = () => false,
): Map<number, number> {
  const elev = new Map<number, number>();
  const adj = new Map<number, { to: number; d: number }[]>();
  const target = new Map<number, number>();
  for (const w of ways) {
    if ((!isYes(w.tags.bridge) || w.tags.bridge === 'culvert') && !isApproach(w)) continue;
    const layer = Math.max(1, parseInt(w.tags.layer ?? '1', 10) || 1);
    const h = Math.min(LAYER_H * layer, 16);
    for (let i = 0; i < w.nodes.length; i++) {
      const n = w.nodes[i];
      target.set(n, Math.max(target.get(n) ?? 0, h));
      if (i > 0) {
        const m = w.nodes[i - 1];
        const a = pos.get(m), b = pos.get(n);
        if (!a || !b) continue;
        const d = dist(a, b);
        if (!adj.has(m)) adj.set(m, []);
        if (!adj.has(n)) adj.set(n, []);
        adj.get(m)!.push({ to: n, d });
        adj.get(n)!.push({ to: m, d });
      }
    }
  }
  // Connected bridge components: drop short ones.
  const comp = new Map<number, number>();
  const compLen: number[] = [];
  for (const start of adj.keys()) {
    if (comp.has(start)) continue;
    const id = compLen.length;
    let total = 0;
    const stack = [start];
    comp.set(start, id);
    while (stack.length) {
      const n = stack.pop()!;
      for (const e of adj.get(n)!) {
        total += e.d / 2;
        if (!comp.has(e.to)) {
          comp.set(e.to, id);
          stack.push(e.to);
        }
      }
    }
    compLen.push(total);
  }
  // Multi-source Dijkstra from at-grade nodes (simple O(n²) is fine at this size).
  const distTo = new Map<number, number>();
  const open = new Set<number>();
  for (const n of adj.keys()) {
    if (compLen[comp.get(n)!] < 60) continue;
    distTo.set(n, isGradeNode(n) ? 0 : Infinity);
    open.add(n);
  }
  while (open.size) {
    let best = -1, bd = Infinity;
    for (const n of open) if (distTo.get(n)! < bd) { bd = distTo.get(n)!; best = n; }
    if (best < 0) break;
    open.delete(best);
    for (const e of adj.get(best)!) {
      if (!open.has(e.to)) continue;
      const nd = bd + e.d;
      if (nd < distTo.get(e.to)!) distTo.set(e.to, nd);
    }
  }
  for (const [n, d] of distTo) elev.set(n, Math.min(target.get(n)!, d * RAMP_GRADE));
  // Where a lower deck runs into a higher one, climb to it at the same grade, not in one step.
  // (Never above what the ramp from the ground allows: that falls off at the same grade.)
  const queue = [...elev.keys()];
  while (queue.length) {
    const n = queue.pop()!, y = elev.get(n)!;
    for (const e of adj.get(n)!) {
      const least = y - e.d * RAMP_GRADE;
      if (least <= (elev.get(e.to) ?? Infinity) + 0.01) continue;
      elev.set(e.to, least);
      queue.push(e.to);
    }
  }
  return elev;
}

export function buildRoadNet(ways: OsmWay[], pos: Map<number, P>, otherElev?: Map<number, number>): RoadNet {
  const roads: { w: OsmWay; s: RoadSpec }[] = [];
  for (const w of ways) {
    if (w.tags.tunnel === 'yes' || (parseInt(w.tags.layer ?? '0', 10) < 0 && w.tags.tunnel)) continue;
    const s = spec(w.tags);
    if (s && w.nodes.length >= 2) roads.push({ w, s });
  }
  // Nodes used by at-grade roads anchor the flyover ramps. OSM often tags only the deck over
  // the obstacle as a bridge; the approaches are separate ways named after the flyover (or
  // tagged as embankments), and the climb starts where they meet ordinary streets.
  const approach = (w: OsmWay) => isApproachWay(w.tags);
  const gradeUse = new Set<number>();
  for (const { w } of roads) if (!isYes(w.tags.bridge) && !approach(w)) for (const n of w.nodes) gradeUse.add(n);
  const nodeElev = bridgeElevations(roads.map((r) => r.w), pos, (n) => gradeUse.has(n), approach);
  if (otherElev) for (const [k, v] of otherElev) if (!nodeElev.has(k)) nodeElev.set(k, v);

  // Graph vertices: way ends and nodes shared between ways.
  const use = new Map<number, number>();
  for (const { w } of roads) {
    w.nodes.forEach((n, i) => use.set(n, (use.get(n) ?? 0) + (i === 0 || i === w.nodes.length - 1 ? 2 : 1)));
  }
  const edges: Edge[] = [];
  for (const { w, s } of roads) {
    let start = 0;
    for (let i = 1; i < w.nodes.length; i++) {
      if (i === w.nodes.length - 1 || (use.get(w.nodes[i]) ?? 0) >= 2) {
        const ids = w.nodes.slice(start, i + 1);
        const pts: P[] = [];
        const ev: number[] = [];
        for (const id of ids) {
          const p = pos.get(id);
          if (!p) continue;
          if (pts.length && dist(pts[pts.length - 1], p) < 0.05) continue;
          pts.push(p);
          ev.push(nodeElev.get(id) ?? 0);
        }
        if (pts.length >= 2) {
          const cum = cumulative(pts);
          edges.push({
            id: edges.length, wayId: w.id, pts, elev: ev, a: ids[0], b: ids[ids.length - 1], spec: s, cum, len: cum[cum.length - 1],
            cutA: 0, cutB: 0, swCutA: [0, 0], swCutB: [0, 0],
          });
        }
        start = i;
      }
    }
  }

  separateDecks(edges);

  // Junctions: cut each incident edge back until neighbouring carriageways
  // no longer overlap, then fill the middle with one polygon.
  const incident = new Map<number, { e: Edge; atStart: boolean }[]>();
  for (const e of edges) {
    for (const [n, atStart] of [[e.a, true], [e.b, false]] as const) {
      if (!incident.has(n)) incident.set(n, []);
      incident.get(n)!.push({ e, atStart });
    }
  }
  const junctions: { poly: P[]; y: number }[] = [];
  const junctionPolys = new Map<number, { poly: P[]; y: number; center: P }>();
  for (const [n, list] of incident) {
    if (list.length < 2) continue;
    const c = pos.get(n)!;
    const arms = list.map(({ e, atStart }) => {
      const probe = Math.min(4, e.len * 0.5);
      const p = atStart ? at(e.pts, e.cum, probe).p : at(e.pts, e.cum, e.len - probe).p;
      const d = norm(sub(p, c));
      // Footpath on the arm's +90° (ccw) side and -90° side, in arm-outgoing terms.
      const swCcw = atStart ? e.spec.swL : e.spec.swR;
      const swCw = atStart ? e.spec.swR : e.spec.swL;
      return { e, atStart, d, ang: Math.atan2(d[1], d[0]), w: e.spec.halfW, swCcw, swCw, cut: 0, swCutCcw: 0, swCutCw: 0 };
    });
    arms.sort((x, y) => x.ang - y.ang);
    const maxCut = (arm: (typeof arms)[number]) => Math.min(30, arm.e.len * 0.45);
    for (let i = 0; i < arms.length; i++) {
      const A = arms[i], B = arms[(i + 1) % arms.length];
      // A's ccw edge line vs B's cw edge line.
      const nA = perp(A.d), nB = scale(perp(B.d), -1);
      const hit = intersectLines(add(c, scale(nA, A.w)), A.d, add(c, scale(nB, B.w)), B.d);
      if (hit) {
        A.cut = Math.max(A.cut, Math.min(maxCut(A), Math.max(0, hit[0])));
        B.cut = Math.max(B.cut, Math.min(maxCut(B), Math.max(0, hit[1])));
      }
      // Footpaths stop before the neighbouring carriageway, leaving a crossing gap.
      if (A.swCcw > 0) {
        const h = intersectLines(add(c, scale(nA, A.w + A.swCcw)), A.d, add(c, scale(nB, B.w)), B.d);
        A.swCutCcw = Math.max(A.swCutCcw, Math.min(A.e.len * 0.5, Math.max(0, h ? h[0] : 0) + 1.2));
      }
      if (B.swCw > 0) {
        const h = intersectLines(add(c, scale(nA, A.w)), A.d, add(c, scale(nB, B.w + B.swCw)), B.d);
        B.swCutCw = Math.max(B.swCutCw, Math.min(B.e.len * 0.5, Math.max(0, h ? h[1] : 0) + 1.2));
      }
    }
    // Two nearly straight arms: tiny cut, no visible junction polygon needed beyond a seam fill.
    const y = (nodeElev.get(n) ?? 0) + ROAD_Y;
    const poly: P[] = [];
    for (const A of arms) {
      A.cut = Math.max(A.cut, 0.05);
      const base = add(c, scale(A.d, A.cut));
      poly.push(add(base, scale(perp(A.d), -A.w)), add(base, scale(perp(A.d), A.w)));
      if (A.atStart) {
        A.e.cutA = A.cut;
        A.e.swCutA = [Math.max(A.swCutCcw, A.cut), Math.max(A.swCutCw, A.cut)];
      } else {
        A.e.cutB = A.cut;
        // At the end, the arm's ccw side is the edge's right side.
        A.e.swCutB = [Math.max(A.swCutCw, A.cut), Math.max(A.swCutCcw, A.cut)];
      }
    }
    junctionPolys.set(n, { poly, y, center: c });
    junctions.push({ poly, y });
  }

  for (const e of edges) if (e.elev.some((v) => v > 0.3)) groundRampEnds(e);

  const grid = new SegmentGrid<Edge>(32);
  for (const e of edges) for (let i = 0; i < e.pts.length - 1; i++) grid.add(e.pts[i], e.pts[i + 1], e);
  return { edges, junctions, grid, nodePos: pos, nodeElev, junctionPolys } as RoadNet & { junctionPolys: typeof junctionPolys };
}

/**
 * A flyover's two carriageways are separate ways in OSM, often only 8–10 m apart: widened decks
 * must not overlap (each deck's parapet would stand in the other's lanes). Each elevated way
 * keeps 0.4 m clear of the other carriageway running alongside it.
 */
function separateDecks(edges: Edge[]) {
  const decks = edges.filter((e) => e.elev.some((v) => v > 2));
  const box = new Map(decks.map((e) => {
    const xs = e.pts.map((p) => p[0]), zs = e.pts.map((p) => p[1]);
    return [e, [Math.min(...xs), Math.min(...zs), Math.max(...xs), Math.max(...zs)]] as const;
  }));
  // Separations seen along each way (where both decks are up): branches and merges bring them
  // briefly together, so the cap goes by the typical (median) separation.
  const seps = new Map<RoadSpec, number[]>();
  for (const e of decks) {
    for (let d = 0; d <= e.len; d += 6) {
      const k = Math.max(1, e.cum.findIndex((c) => c >= d));
      const t = (d - e.cum[k - 1]) / (e.cum[k] - e.cum[k - 1] || 1);
      const y = e.elev[k - 1] + (e.elev[k] - e.elev[k - 1]) * t;
      if (y < 2) continue;
      const { p } = at(e.pts, e.cum, d);
      for (const o of decks) {
        const [x0, z0, x1, z1] = box.get(o)!;
        if (o === e || o.wayId === e.wayId || o.spec === e.spec || p[0] < x0 - 20 || p[0] > x1 + 20 || p[1] < z0 - 20 || p[1] > z1 + 20) continue;
        const sep = distToLine(p, o.pts);
        // Crossing or joining decks (sep ~0 at a merge) don't count: only ones alongside.
        if (sep < 3 || sep > 25) continue;
        for (const sp of [e.spec, o.spec]) {
          if (!seps.has(sp)) seps.set(sp, []);
          seps.get(sp)!.push(sep);
        }
      }
    }
  }
  for (const [sp, l] of seps) {
    l.sort((x, y) => x - y);
    sp.halfW = Math.max(Math.min(sp.halfW, (l[l.length >> 1] - 0.4) / 2), 2.25);
  }
}

/**
 * Carriageways near p (within r of their kerb): `cb(edge, gap, y)` with the gap from p to the kerb
 * (negative: inside the lanes) and the road's height at its nearest point. An edge may come more
 * than once (once per nearby segment).
 */
export function carriagewaysNear(net: Pick<RoadNet, 'grid'>, p: P, r: number, cb: (e: Edge, gap: number, y: number) => void) {
  net.grid.forEachNear(p, r + 20, (d, e, a, _b, t) => {
    if (d - e.spec.halfW > r) return;
    const i = e.pts.indexOf(a);
    const y = i < 0 ? Math.max(...e.elev) : e.elev[i] + ((e.elev[i + 1] ?? e.elev[i]) - e.elev[i]) * t;
    cb(e, d - e.spec.halfW, y);
  });
}

/** Height along an edge at distance d (linear between its points). */
export function elevAt(e: Edge, d: number) {
  const { i } = at(e.pts, e.cum, d);
  const seg = e.cum[i] - e.cum[i - 1] || 1;
  return e.elev[i - 1] + ((e.elev[i] - e.elev[i - 1]) * (Math.min(Math.max(d, e.cum[i - 1]), e.cum[i]) - e.cum[i - 1])) / seg;
}

function distToLine(p: P, pts: P[]) {
  let best = Infinity;
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i], ab = sub(pts[i + 1], a);
    const l2 = dot(ab, ab) || 1;
    const t = Math.max(0, Math.min(1, dot(sub(p, a), ab) / l2));
    best = Math.min(best, dist(p, add(a, scale(ab, t))));
  }
  return best;
}

/**
 * A ramp leaves its junction on the ground. Elevations are per OSM node, climbing from the node
 * where the ramp meets the street, but the deck starts only where the junction is cut back (up to
 * 30 m in), by then a metre or so up: a lip the wheels miss, so the car drove in under the deck.
 * Here a ramp end that meets the ground stays flat through the cut-back, then climbs at
 * RAMP_START_GRADE until it meets the original profile (steeper only where an edge is short).
 */
function groundRampEnds(e: Edge) {
  const n0 = e.elev.length - 1;
  const groundA = e.elev[0] < 0.05, groundB = e.elev[n0] < 0.05;
  if (!groundA && !groundB) return;
  // Resample every 4 m so the climb follows its curve rather than the OSM nodes'.
  const pts: P[] = [], ev: number[] = [];
  for (let i = 0; i < n0; i++) {
    const n = Math.max(1, Math.ceil((e.cum[i + 1] - e.cum[i]) / 4));
    for (let k = 0; k < n; k++) {
      const t = k / n;
      pts.push([e.pts[i][0] + (e.pts[i + 1][0] - e.pts[i][0]) * t, e.pts[i][1] + (e.pts[i + 1][1] - e.pts[i][1]) * t]);
      ev.push(e.elev[i] + (e.elev[i + 1] - e.elev[i]) * t);
    }
  }
  pts.push(e.pts[n0]);
  ev.push(e.elev[n0]);
  const cum = cumulative(pts);
  const len = cum[cum.length - 1];
  const flatA = e.cutA + 1.5, flatB = e.cutB + 1.5;
  // Steep enough to reach the far end's height before the far end.
  const top = Math.max(...ev);
  const gA = Math.max(RAMP_START_GRADE, (groundB ? top : ev[ev.length - 1]) / Math.max(1, len - flatA - (groundB ? flatB : 0)));
  const gB = Math.max(RAMP_START_GRADE, (groundA ? top : ev[0]) / Math.max(1, len - flatB - (groundA ? flatA : 0)));
  for (let i = 0; i < ev.length; i++) {
    let y = ev[i];
    if (groundA) y = Math.min(y, Math.max(0, cum[i] - flatA) * gA);
    if (groundB) y = Math.min(y, Math.max(0, len - cum[i] - flatB) * gB);
    ev[i] = y;
  }
  e.pts = pts;
  e.elev = ev;
  e.cum = cum;
}

const WHITE: RGB = [0.93, 0.93, 0.89];
const YELLOW: RGB = [0.96, 0.76, 0.12];

/** Kerb atlas bands (v ranges, see MAT.kerb): painted black/yellow, plain concrete, tactile paving. */
export const KERB_V = { painted: [0.01, 0.31], plain: [0.35, 0.64], tactile: [0.68, 0.98] } as const;

/** Decal cells in the grime atlas: [u0, u1, v0, v1]. Column 0 (u 0-.25, all of v) is the kerb dust band. */
export const GRIME = { manhole: 1, patch: 2, oil: 3, grating: 4, drain: 5, soil: 6 } as const;
export function grimeCell(k: number): [number, number, number, number] {
  const col = ((k - 1) % 3) + 1, row = k <= 3 ? 1 : 0;
  return [col * 0.25 + 0.004, col * 0.25 + 0.246, row * 0.5 + 0.004, row * 0.5 + 0.496];
}

/** A decal quad on the grime atlas, centred at c (y up), half extents along / across `dir`. */
export function decal(world: TileWorld, c: P, y: number, dir: P, hl: number, hw: number, cell: number, rot = 0) {
  const lft = perp(dir);
  const cs = Math.cos(rot), sn = Math.sin(rot);
  const ax = add(scale(dir, cs), scale(lft, sn)), az = add(scale(dir, -sn), scale(lft, cs));
  const corner = (u: number, v: number): V3 => {
    const q = add(add(c, scale(ax, u * hl)), scale(az, v * hw));
    return [q[0], y, q[1]];
  };
  const [u0, u1, v0, v1] = grimeCell(cell);
  world.face(world.tileAt(c[0], c[1]), [corner(-1, -1), corner(1, -1), corner(1, 1), corner(-1, 1)], [[u0, v0], [u1, v0], [u1, v1], [u0, v1]], { mat: MAT.grime, normal: [0, 1, 0] });
}

/** Emits road, junction, marking, footpath, flyover and pillar geometry. */
export function emitRoads(world: TileWorld, net: RoadNet & { junctionPolys?: Map<number, { poly: P[]; y: number; center: P }> }) {
  const CHUNK = 40;
  for (const e of net.edges) {
    const s = e.spec;
    const d0 = e.cutA, d1 = e.len - e.cutB;
    const elevated = e.elev.some((v) => v > 0.3);
    if (d1 - d0 > 0.1) {
      // Chunk the ribbon so it bins into tiles finely.
      const n = Math.max(1, Math.ceil((d1 - d0) / CHUNK));
      for (let k = 0; k < n; k++) {
        const a = d0 + ((d1 - d0) * k) / n, b = d0 + ((d1 - d0) * (k + 1)) / n;
        const part = slice(e.pts, e.elev, e.cum, a, b);
        const mid = at(e.pts, e.cum, (a + b) / 2).p;
        const t = world.tileAt(mid[0], mid[1]);
        const m = miters(part.pts);
        const cum = cumulative(part.pts).map((v) => v + a);
        const L: V3[] = [], R: V3[] = [];
        part.pts.forEach((p, i) => {
          const y = part.vals[i] + ROAD_Y;
          L.push([p[0] + m[i][0] * s.halfW, y, p[1] + m[i][1] * s.halfW]);
          R.push([p[0] - m[i][0] * s.halfW, y, p[1] - m[i][1] * s.halfW]);
        });
        const mat = s.sandstone ? MAT.sandstonePave : MAT.asphalt;
        const us = s.sandstone ? 1 / 3 : 1 / 8;
        world.strip(t, L, R, cum.map((v) => [0, v * us]), cum.map((v) => [s.halfW * 2 * us, v * us]), { mat, collide: SURF.asphalt });
        if (elevated) emitDeckUnderside(world, t, L, R, part.vals, net, e);
      }
      if (!s.sandstone) emitMarkings(world, e, d0, d1);
      if (!s.sandstone && !elevated) emitGrime(world, e, d0, d1);
      emitFootpaths(world, net, e, elevated);
      if (elevated) emitPillars(world, net, e, d0, d1);
    }
  }
  for (const [, j] of net.junctionPolys ?? []) {
    if (j.poly.length < 3) continue;
    const t = world.tileAt(j.center[0], j.center[1]);
    // Fan from the node centre (polygon is star-shaped around it).
    for (let i = 0; i < j.poly.length; i++) {
      const p = j.poly[i], q = j.poly[(i + 1) % j.poly.length];
      if (dist(p, q) < 0.01) continue;
      world.face(t, [[j.center[0], j.y, j.center[1]], [p[0], j.y, p[1]], [q[0], j.y, q[1]]],
        [[j.center[0] / 8, j.center[1] / 8], [p[0] / 8, p[1] / 8], [q[0] / 8, q[1] / 8]],
        { mat: MAT.asphalt, collide: SURF.asphalt, normal: [0, 1, 0] });
      if (j.y > 0.4) {
        world.face(t, [[j.center[0], j.y - 1, j.center[1]], [p[0], j.y - 1, p[1]], [q[0], j.y - 1, q[1]]],
          [[0, 0], [0.5, 0], [0, 0.5]], { mat: MAT.concrete, normal: [0, -1, 0] });
      }
    }
  }
}

/** Offset a sliced polyline by `o` metres to the left (negative = right). */
function offsetLine(pts: P[], vals: number[], o: number, dy: number): V3[] {
  const m = miters(pts);
  return pts.map((p, i) => [p[0] + m[i][0] * o, vals[i] + dy, p[1] + m[i][1] * o] as V3);
}

function line(world: TileWorld, e: Edge, a: number, b: number, o: number, w: number, color: RGB) {
  if (b - a < 0.2) return;
  const part = slice(e.pts, e.elev, e.cum, a, b);
  const mid = at(e.pts, e.cum, (a + b) / 2).p;
  const t = world.tileAt(mid[0], mid[1]);
  const L = offsetLine(part.pts, part.vals, o + w / 2, ROAD_Y + 0.015);
  const R = offsetLine(part.pts, part.vals, o - w / 2, ROAD_Y + 0.015);
  const z = L.map(() => [0, 0] as [number, number]);
  world.strip(t, L, R, z, z, { mat: MAT.paint, color });
}

function dashed(world: TileWorld, e: Edge, d0: number, d1: number, o: number, w: number, on: number, off: number, color: RGB) {
  for (let d = d0 + 1; d < d1 - 1; d += on + off) line(world, e, d, Math.min(d + on, d1 - 1), o, w, color);
}

function emitMarkings(world: TileWorld, e: Edge, d0: number, d1: number) {
  const s = e.spec;
  if (s.rank < 2 || d1 - d0 < 4) return;
  const hw = s.halfW;
  if (s.rank >= 3) {
    // Edge lines.
    for (const side of [1, -1]) {
      const n = Math.ceil((d1 - d0) / 40);
      for (let k = 0; k < n; k++) line(world, e, d0 + ((d1 - d0) * k) / n, d0 + ((d1 - d0) * (k + 1)) / n, side * (hw - 0.35), 0.15, WHITE);
    }
  }
  if (s.oneway) {
    // Lane separators.
    const lw = (2 * hw) / s.lanesTotal;
    for (let i = 1; i < s.lanesTotal; i++) dashed(world, e, d0, d1, -hw + i * lw, 0.12, 3, 6, WHITE);
  } else {
    const perDir = Math.max(1, Math.floor(s.lanesTotal / 2));
    if (s.rank >= 4 && hw >= 6) emitDivider(world, e, d0, d1);
    else dashed(world, e, d0, d1, 0, 0.12, 3, 5, s.rank >= 4 ? YELLOW : WHITE);
    const lw = hw / perDir;
    for (let i = 1; i < perDir; i++) {
      dashed(world, e, d0, d1, i * lw, 0.12, 3, 6, WHITE);
      dashed(world, e, d0, d1, -i * lw, 0.12, 3, 6, WHITE);
    }
  }
  // Zebra crossings where the road meets a junction (not at dead ends).
  if (s.rank >= 2) {
    for (const [cut, dir] of [[e.cutA, 1], [e.cutB, -1]] as const) {
      if (cut < 1) continue;
      const startD = dir > 0 ? d0 + 1 : d1 - 4;
      if (startD < d0 || startD + 3 > d1) continue;
      for (let o = -hw + 0.6; o < hw - 0.4; o += 1.0) line(world, e, startD, startD + 3, o, 0.5, WHITE);
    }
  }
}

/** Concrete central divider with Delhi's black-and-yellow paint (collides). */
function emitDivider(world: TileWorld, e: Edge, d0: number, d1: number) {
  const a0 = d0 + 3, a1 = d1 - 3;
  if (a1 - a0 < 2) return;
  const n = Math.ceil((a1 - a0) / 30);
  for (let k = 0; k < n; k++) {
    const a = a0 + ((a1 - a0) * k) / n, b = a0 + ((a1 - a0) * (k + 1)) / n;
    const part = slice(e.pts, e.elev, e.cum, a, b);
    const mid = at(e.pts, e.cum, (a + b) / 2).p;
    const t = world.tileAt(mid[0], mid[1]);
    const cum = cumulative(part.pts).map((v) => v + a);
    const top = 0.4;
    const L0 = offsetLine(part.pts, part.vals, 0.3, ROAD_Y), L1 = offsetLine(part.pts, part.vals, 0.3, ROAD_Y + top);
    const R0 = offsetLine(part.pts, part.vals, -0.3, ROAD_Y), R1 = offsetLine(part.pts, part.vals, -0.3, ROAD_Y + top);
    const uv = cum.map((v) => [v, KERB_V.painted[0]] as [number, number]);
    const uv1 = cum.map((v) => [v, KERB_V.painted[1]] as [number, number]);
    // Sides (kerb paint), top (concrete).
    for (let i = 0; i < part.pts.length - 1; i++) {
      const dirv = norm(sub(part.pts[i + 1], part.pts[i]));
      const left: V3 = [perp(dirv)[0], 0, perp(dirv)[1]];
      world.face(t, [L0[i], L0[i + 1], L1[i + 1], L1[i]], [uv[i], uv[i + 1], uv1[i + 1], uv1[i]], { mat: MAT.kerb, collide: SURF.kerb, normal: left });
      world.face(t, [R0[i], R0[i + 1], R1[i + 1], R1[i]], [uv[i], uv[i + 1], uv1[i + 1], uv1[i]], { mat: MAT.kerb, collide: SURF.kerb, normal: [-left[0], 0, -left[2]] });
    }
    world.strip(t, L1, R1, uv.map(([u]) => [0, u / 4]), uv.map(([u]) => [0.15, u / 4]), { mat: MAT.concrete, collide: SURF.kerb });
  }
}

/**
 * Road decals on the grime atlas: a band of settled dust and sand along both
 * edges, then cast-iron manhole covers (560 mm), square-cut repair patches
 * and potholes, and oil drips down the lanes.
 */
function emitGrime(world: TileWorld, e: Edge, d0: number, d1: number) {
  const s = e.spec;
  const rnd = mulberry32(e.id * 104729 + 3);
  const n = Math.max(1, Math.ceil((d1 - d0) / 40));
  const band = Math.min(0.9, s.halfW * 0.3);
  for (let k = 0; k < n; k++) {
    const a = d0 + ((d1 - d0) * k) / n, b = d0 + ((d1 - d0) * (k + 1)) / n;
    const part = slice(e.pts, e.elev, e.cum, a, b);
    const mid = at(e.pts, e.cum, (a + b) / 2).p;
    const t = world.tileAt(mid[0], mid[1]);
    const cum = cumulative(part.pts).map((v) => (v + a) / 4);
    for (const side of [1, -1]) {
      // u = 0 at the kerb, fading to 0.25 towards the middle of the road.
      const edge = offsetLine(part.pts, part.vals, side * s.halfW, ROAD_Y + 0.008);
      const inner = offsetLine(part.pts, part.vals, side * (s.halfW - band), ROAD_Y + 0.008);
      world.strip(t, side > 0 ? edge : inner, side > 0 ? inner : edge,
        cum.map((v) => [side > 0 ? 0.002 : 0.248, v]), cum.map((v) => [side > 0 ? 0.248 : 0.002, v]), { mat: MAT.grime });
    }
  }
  // Spot decals.
  const quad = (d: number, lat: number, hw: number, hl: number, cell: number, rot = 0) => {
    const { p, dir } = at(e.pts, e.cum, d);
    decal(world, add(p, scale(perp(dir), lat)), ROAD_Y + 0.01 + interpElev(e, d), dir, hl, hw, cell, rot);
  };
  // Gully gratings in the gutter of the bigger roads, both sides.
  if (s.rank >= 2) {
    for (const side of [1, -1]) {
      for (let d = d0 + 6 + rnd() * 16; d < d1 - 4; d += 30 + rnd() * 20) quad(d, side * (s.halfW - 0.32), 0.24, 0.5, GRIME.grating);
    }
  }
  for (let d = d0 + 4 + rnd() * 20; d < d1 - 3; d += 14 + rnd() * 30) {
    const r = rnd();
    const lat = (rnd() * 2 - 1) * Math.max(0, s.halfW - 1.2);
    if (r < 0.28) quad(d, lat, 0.3, 0.3, 1, rnd() * 6.28);
    else if (r < 0.62) quad(d, lat, 0.4 + rnd() * 1.1, 0.5 + rnd() * 1.6, 2, (rnd() - 0.5) * 0.3);
    else quad(d, lat * 0.6, 0.35 + rnd() * 0.5, 0.6 + rnd() * 1.4, 3, rnd() * 0.4);
  }
}

function interpElev(e: Edge, d: number) {
  // Elevation along the edge, sampled like the ribbon (flat roads are 0).
  if (!e.elev.some((v) => v !== 0)) return 0;
  const part = slice(e.pts, e.elev, e.cum, Math.max(0, d - 0.01), Math.min(e.len, d + 0.01));
  return part.vals[0] ?? 0;
}

/** Kerb ramps down to the road where a footpath meets a crossing (m). */
const RAMP = 1.6;
/** Kerb stone width on top (m). */
const KERB_TOP = 0.15;

/**
 * Raised footpaths, per side, honouring the junction cut-backs: kerb stones (black-and-yellow
 * painted stretches, plain concrete elsewhere) with their tops showing, pavers behind them, ramps
 * down to the road at the crossings (with bollards on the main roads), yellow tactile tiles down
 * the wide ones, drain slabs along the kerb, the odd broken patch, and dust at the back edge.
 */
function emitFootpaths(world: TileWorld, net: RoadNet, e: Edge, elevated: boolean) {
  const s = e.spec;
  const rnd = mulberry32(e.id * 6151 + 11);
  // Older lanes are grey, the redone main roads a warmer red-grey or a cleaner cream.
  const tint: RGB = s.rank >= 3 ? ([[1, 0.93, 0.88], [1.05, 1.02, 0.95], [0.97, 0.97, 0.97]] as RGB[])[e.wayId % 3] : [0.94, 0.93, 0.9];
  for (const [side, w, cA, cB] of [[1, s.swL, e.swCutA[0], e.swCutB[0]], [-1, s.swR, e.swCutA[1], e.swCutB[1]]] as const) {
    if (w <= 0) continue;
    const d0 = cA, d1 = e.len - cB;
    if (d1 - d0 < 1.5) continue;
    const ramps = !elevated && d1 - d0 > RAMP * 2 + 3 && w >= 1.5;
    const rampA = ramps && cA > 0.5, rampB = ramps && cB > 0.5;
    const hAt = (d: number) => {
      let k = 1;
      if (rampA) k = Math.min(k, (d - d0) / RAMP);
      if (rampB) k = Math.min(k, (d1 - d) / RAMP);
      return Math.max(0.12, Math.min(1, k)) * KERB_H;
    };
    // Chunk ends: the ramps, then pieces of up to 40 m.
    const m0 = rampA ? d0 + RAMP : d0, m1 = rampB ? d1 - RAMP : d1;
    const ends = [d0];
    if (rampA) ends.push(m0);
    const n = Math.max(1, Math.ceil((m1 - m0) / 40));
    for (let k = 1; k <= n; k++) ends.push(m0 + ((m1 - m0) * k) / n);
    if (rampB) ends.push(d1);
    let painted = s.rank >= 3 ? rnd() < 0.7 : rnd() < 0.3;
    for (let k = 0; k < ends.length - 1; k++) {
      const a = ends[k], b = ends[k + 1];
      if (b - a < 0.05) continue;
      // The paint comes and goes along a road (repainted for a VIP visit, then left to fade).
      if (b - a > 10 && rnd() < 0.35) painted = !painted;
      const band = painted || (k === 0 && rampA) || (k === ends.length - 2 && rampB) ? KERB_V.painted : KERB_V.plain;
      const part = slice(e.pts, e.elev, e.cum, a, b);
      const mid = at(e.pts, e.cum, (a + b) / 2).p;
      const t = world.tileAt(mid[0], mid[1]);
      const cum = cumulative(part.pts).map((v) => v + a);
      const hs = cum.map(hAt);
      const inner = side * s.halfW, kerbIn = side * (s.halfW + KERB_TOP), outer = side * (s.halfW + w);
      const line = (o: number, dy: (i: number) => number) => {
        const m = miters(part.pts);
        return part.pts.map((p, i) => [p[0] + m[i][0] * o, part.vals[i] + dy(i), p[1] + m[i][1] * o] as V3);
      };
      const iTop = line(inner, (i) => ROAD_Y + hs[i]);
      const kTop = line(kerbIn, (i) => ROAD_Y + hs[i]);
      const iBot = line(inner, () => ROAD_Y);
      const oTop = line(outer, (i) => ROAD_Y + hs[i]);
      const oBot = line(outer, () => (elevated ? ROAD_Y : 0));
      // Pavers, then the kerb stones' tops (the paint wraps over them).
      world.strip(t, kTop, oTop, cum.map((v) => [0, v / 2]), cum.map((v) => [(w - KERB_TOP) / 2, v / 2]), { mat: MAT.paving, collide: SURF.asphalt, color: tint });
      world.strip(t, iTop, kTop, cum.map((v) => [v, band[1] - 0.04]), cum.map((v) => [v, band[1] - 0.01]), { mat: MAT.kerb, collide: SURF.kerb });
      for (let i = 0; i < part.pts.length - 1; i++) {
        const dirv = norm(sub(part.pts[i + 1], part.pts[i]));
        const toRoad = scale(perp(dirv), -side);
        const vt = (h: number) => band[0] + ((band[1] - band[0]) * h) / KERB_H;
        // Kerb face toward the road.
        world.face(t, [iBot[i], iBot[i + 1], iTop[i + 1], iTop[i]], [[cum[i], band[0]], [cum[i + 1], band[0]], [cum[i + 1], vt(hs[i + 1])], [cum[i], vt(hs[i])]],
          { mat: MAT.kerb, collide: SURF.kerb, normal: [toRoad[0], 0, toRoad[1]] });
        // Back face (usually hidden by buildings).
        world.face(t, [oBot[i], oBot[i + 1], oTop[i + 1], oTop[i]], [[cum[i] / 2, 0], [cum[i + 1] / 2, 0], [cum[i + 1] / 2, 0.1], [cum[i] / 2, 0.1]],
          { mat: MAT.paving, normal: [-toRoad[0], 0, -toRoad[1]], color: tint });
      }
      if (elevated || s.rank < 2) continue;
      // Dust and litter blown against the back of the footpath.
      const dIn = line(outer - side * Math.min(0.7, w * 0.35), (i) => ROAD_Y + hs[i] + 0.006), dOut = line(outer, (i) => ROAD_Y + hs[i] + 0.006);
      world.strip(t, side > 0 ? dOut : dIn, side > 0 ? dIn : dOut, cum.map((v) => [side > 0 ? 0.002 : 0.2, v / 4]), cum.map((v) => [side > 0 ? 0.2 : 0.002, v / 4]), { mat: MAT.grime });
      // Yellow tactile tiles down the middle of the wide, rebuilt footpaths.
      if (s.rank >= 3 && w >= 2.4) {
        const c = side * (s.halfW + KERB_TOP + (w - KERB_TOP) * 0.5);
        const L = line(c + 0.15, (i) => ROAD_Y + hs[i] + 0.008), R = line(c - 0.15, (i) => ROAD_Y + hs[i] + 0.008);
        world.strip(t, L, R, cum.map((v) => [v / 0.6, KERB_V.tactile[1]]), cum.map((v) => [v / 0.6, KERB_V.tactile[0]]), { mat: MAT.kerb });
      }
    }
    if (elevated) continue;
    const y = (d: number) => ROAD_Y + hAt(d) + interpElev(e, d);
    const spot = (d: number, lat: number): [P, P] => {
      const { p, dir } = at(e.pts, e.cum, d);
      return [add(p, scale(perp(dir), side * lat)), dir];
    };
    // Drain slabs along the kerb, and broken patches.
    if (w >= 1.8) {
      for (let d = m0 + 4 + rnd() * 12; d < m1 - 2; d += 18 + rnd() * 26) {
        const [c, dir] = spot(d, s.halfW + KERB_TOP + 0.3);
        decal(world, c, y(d) + 0.007, dir, 0.45, 0.27, GRIME.drain);
      }
      for (let d = m0 + 8 + rnd() * 40; d < m1 - 2; d += 45 + rnd() * 70) {
        const [c, dir] = spot(d, s.halfW + KERB_TOP + 0.4 + rnd() * Math.max(0, w - 1.4));
        const r = 0.35 + rnd() * 0.45;
        decal(world, c, y(d) + 0.007, dir, r * (1 + rnd() * 0.6), r, GRIME.soil, rnd() * 6.28);
      }
    }
    // Bollards across the ramps on the main roads (two-wheelers ride the footpaths otherwise).
    if (s.rank >= 3 && w >= 2.2) {
      for (const [ok, d] of [[rampA, d0 + 0.45], [rampB, d1 - 0.45]] as const) {
        if (!ok || (s.rank < 4 && rnd() < 0.7)) continue;
        for (let o = s.halfW + 0.55; o < s.halfW + w - 0.3; o += 1.25) {
          const [c] = spot(d, o);
          let clear = true;
          carriagewaysNear(net, c, 0.35, () => (clear = false));
          if (!clear) continue;
          const yy = y(d);
          world.prop(world.tileAt(c[0], c[1]), PROP.bollard, c[0], yy, c[1], 0, 1, 1, 1);
          const tt = world.tileAt(c[0], c[1]), r = 0.1;
          const q: P[] = [[c[0] - r, c[1] - r], [c[0] + r, c[1] - r], [c[0] + r, c[1] + r], [c[0] - r, c[1] + r]];
          for (let i2 = 0; i2 < 4; i2++) {
            const qa = q[i2], qb = q[(i2 + 1) % 4];
            world.solid(tt, [[qa[0], yy - 0.2, qa[1]], [qb[0], yy - 0.2, qb[1]], [qb[0], yy + 0.8, qb[1]], [qa[0], yy + 0.8, qa[1]]], SURF.kerb);
          }
          footStats.bollards++;
        }
      }
    }
  }
}

/** Footpath extras placed, for the build log. */
export const footStats = { bollards: 0 };

function emitDeckUnderside(world: TileWorld, t: ReturnType<TileWorld['tileAt']>, L: V3[], R: V3[], vals: number[], net: Pick<RoadNet, 'grid'>, own: Edge) {
  if (Math.max(...vals) < 0.3) return;
  // In the lanes of another road at this height (a slip road joining): no wall there.
  const joins = (q: V3) => {
    let hit = false;
    carriagewaysNear(net, [q[0], q[2]], 0, (o, gap, y) => {
      if (o !== own && gap < -0.35 && Math.abs(y + ROAD_Y - q[1]) < 1.5) hit = true;
    });
    return hit;
  };
  const drop = (p: V3): V3 => [p[0], p[1] - 1.0, p[2]];
  const Ld = L.map(drop), Rd = R.map(drop);
  const z = L.map(() => [0, 0] as [number, number]);
  world.strip(t, Ld, Rd, z, z, { mat: MAT.concrete, normal: [0, -1, 0] });
  for (let i = 0; i < L.length - 1; i++) {
    const dx = L[i + 1][0] - L[i][0], dz = L[i + 1][2] - L[i][2];
    const l = Math.hypot(dx, dz) || 1;
    const left: V3 = [-dz / l, 0, dx / l];
    // Fascia and parapet walls on both sides (parapets collide).
    for (const [edge, n] of [[L, left], [R, [-left[0], 0, -left[2]] as V3]] as const) {
      const a = edge[i], b = edge[i + 1];
      const uv: [number, number][] = [[0, 0], [l / 4, 0], [l / 4, 0.3], [0, 0.3]];
      world.face(t, [drop(a), drop(b), b, a], uv, { mat: MAT.concrete, normal: n });
      const up = (p: V3): V3 => [p[0], p[1] + 0.9, p[2]];
      const inw = (p: V3): V3 => [p[0] - n[0] * 0.25, p[1], p[2] - n[2] * 0.25];
      // The stretches of wall between the openings (all of it, as a rule).
      const lerp = (f: number): V3 => [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f];
      const cuts = Math.max(1, Math.ceil(l / 1.5)), runs: [number, number][] = [];
      for (let k = 0; k < cuts; k++) {
        if (joins(lerp(k / cuts)) || joins(lerp((k + 1) / cuts))) {
          parapetGaps.m += l / cuts;
          continue;
        }
        const last = runs[runs.length - 1];
        if (last && last[1] === k) last[1] = k + 1;
        else runs.push([k, k + 1]);
      }
      for (const [k0, k1] of runs) {
        const p = lerp(k0 / cuts), q = lerp(k1 / cuts), w = ((k1 - k0) / cuts) * l;
        const pv: [number, number][] = [[0, 0], [w / 4, 0], [w / 4, 0.3], [0, 0.3]];
        world.face(t, [p, q, up(q), up(p)], pv, { mat: MAT.concrete, collide: SURF.kerb, normal: n });
        world.face(t, [inw(p), inw(q), up(inw(q)), up(inw(p))], pv, { mat: MAT.concrete, collide: SURF.kerb, normal: [-n[0], 0, -n[2]] });
        world.face(t, [up(p), up(q), up(inw(q)), up(inw(p))], pv, { mat: MAT.concrete, normal: [0, 1, 0] });
      }
    }
  }
}

/** Metres of deck wall left out where another road joins, for the build log. */
export const parapetGaps = { m: 0 };

/** Every pier the build placed (flyovers here, railways in areas.ts), for the checks (data/debug). */
export const PIERS: { x: number; z: number; yaw: number; hx: number; hz: number; top: number; kind: string }[] = [];
/** Piers moved off a lane under them, and ones dropped because no spot near was clear. */
export const pierStats = { moved: 0, frames: 0, dropped: 0 };

/**
 * Is a pier's footprint (centre c, half extents hx across and hz along, turned by yaw) clear of
 * every carriageway passing under its top (or beside it at its foot)? Roads at its own height
 * or above (the deck it holds up) don't count.
 */
export function pierClear(net: Pick<RoadNet, 'grid'>, c: P, yaw: number, hx: number, hz: number, top: number, margin = 0.3) {
  const ax: P = [Math.cos(yaw), -Math.sin(yaw)], az: P = [Math.sin(yaw), Math.cos(yaw)];
  for (const u of [-1, -0.5, 0, 0.5, 1])
    for (const v of [-1, 0, 1]) {
      const q = add(c, add(scale(ax, hx * u), scale(az, hz * v)));
      let ok = true;
      carriagewaysNear(net, q, margin, (_e, _gap, y) => {
        // (The deck it holds up is a metre over its top. A lower deck beside that one is in the way too.)
        if (y < top - 0.1) ok = false;
      });
      if (!ok) return false;
    }
  return true;
}

/**
 * A portal frame where a single pier can't stand clear of a road under the deck: a column on each
 * side of the road (the first spot clear of every lane, out from `from` m off the centre line c),
 * and a beam across under the deck (top at beamTop). Up to 46 m between the columns.
 */
export function portalFrame(world: TileWorld, net: Pick<RoadNet, 'grid'>, c: P, dir: P, from: number, beamTop: number, kind: string) {
  const left = perp(dir), yaw = Math.atan2(dir[0], dir[1]);
  const beamBot = beamTop - 1.6;
  const free = (o: number) => pierClear(net, add(c, scale(left, o)), yaw, 0.8, 0.8, beamBot, 0.4);
  let lo = NaN, hi = NaN;
  for (let o = Math.max(0.5, from); o < 26; o += 0.5) if (free(o)) { hi = o; break; }
  for (let o = Math.max(0.5, from); o < 26; o += 0.5) if (free(-o)) { lo = -o; break; }
  if (!(hi - lo < 46) || beamBot < 3) return false;
  for (const o of [lo, hi]) {
    const q = add(c, scale(left, o));
    world.box(world.tileAt(q[0], q[1]), [q[0], beamBot / 2, q[1]], [0.8, beamBot / 2, 0.8], yaw, { mat: MAT.concrete, collide: SURF.kerb, noBottom: true });
    PIERS.push({ x: q[0], z: q[1], yaw, hx: 0.8, hz: 0.8, top: beamBot, kind });
  }
  const m = add(c, scale(left, (lo + hi) / 2));
  world.box(world.tileAt(m[0], m[1]), [m[0], (beamTop + beamBot) / 2, m[1]], [(hi - lo) / 2 + 0.8, 0.8, 1.0], yaw, { mat: MAT.concrete, collide: SURF.kerb });
  return true;
}

/**
 * Flyover piers every 28 m, each as wide as the deck allows. One that would stand in the lanes of
 * a road under the flyover moves up to 12 m along it, or narrows to a single column; failing that
 * the deck spans on to the next.
 */
function emitPillars(world: TileWorld, net: RoadNet, e: Edge, d0: number, d1: number) {
  for (let d = d0 + 12; d < d1 - 6; d += 28) {
    const pierW = Math.min(e.spec.halfW * 1.2, 7);
    let spot: { p: P; yaw: number; y: number; hx: number } | null = null;
    for (const [k, hx] of [[0, pierW / 2], [4, pierW / 2], [-4, pierW / 2], [0, 1], [8, pierW / 2], [-8, pierW / 2], [4, 1], [-4, 1], [12, 1], [-12, 1]] as const) {
      const dd = d + k;
      if (dd < d0 + 3 || dd > d1 - 3) continue;
      const { p, dir } = at(e.pts, e.cum, dd);
      const y = elevAt(e, dd);
      if (y < 3) continue;
      const yaw = Math.atan2(dir[0], dir[1]);
      if (pierClear(net, p, yaw, hx, 0.8, y - 1.0)) {
        spot = { p, yaw, y, hx };
        if (k !== 0 || hx !== pierW / 2) pierStats.moved++;
        break;
      }
    }
    if (!spot) {
      // Over a wide road: a portal frame either side of it.
      let framed = false;
      for (const k of [0, 5, -5, 10, -10]) {
        const dd = d + k;
        if (dd < d0 + 3 || dd > d1 - 3 || elevAt(e, dd) < 4.5) continue;
        const { p, dir } = at(e.pts, e.cum, dd);
        if (portalFrame(world, net, p, dir, 1, elevAt(e, dd) - 1.0, 'flyover frame')) { framed = true; pierStats.frames++; break; }
      }
      if (!framed && elevAt(e, d) >= 3) pierStats.dropped++;
      continue;
    }
    const { p, yaw, y, hx } = spot;
    const t = world.tileAt(p[0], p[1]);
    const h = y - 1.0;
    world.box(t, [p[0], h / 2, p[1]], [hx, h / 2, 0.8], yaw, { mat: MAT.concrete, collide: SURF.kerb, noBottom: true });
    PIERS.push({ x: p[0], z: p[1], yaw, hx, hz: 0.8, top: h, kind: 'flyover' });
  }
}

export { isYes, dot };
