import {
  type P, pointInPoly, add, sub, scale, dot, norm, perp, dist, cumulative, at, slice, miters, intersectLines, SegmentGrid, mulberry32,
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
/** The steepest a ramp gets: where it leaves the ground, or climbs to meet a deck it joins. */
const RAMP_MAX_GRADE = RAMP_GRADE * 1.6;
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
  /** Ends without a zebra crossing: at the foot of a ramp (see quietEnds). */
  bare?: [boolean, boolean];
  /** Raised roads only: the deck as it is laid (see layDecks), one entry per point of `pts`. */
  deck?: Deck;
}

/** A raised road's cross-sections. Left is perp(direction), as everywhere in the build. */
export interface Deck {
  /** The left and right edges (closer in where it narrows to meet a narrower road). */
  L: P[];
  R: P[];
  /** Heights of the left and right edges (the middle's is `elev`): they follow a deck this one runs into. */
  l: number[];
  r: number[];
  /** Ends on a joint with other decks (not on the ground), and whether more than two meet there. */
  joint: [boolean, boolean];
  fork: [boolean, boolean];
  /** Ends in mid-air. */
  end: [boolean, boolean];
}

export interface RoadNet {
  edges: Edge[];
  /** Junction polygons (ground coords + height) for infill exclusion. */
  junctions: { poly: P[]; y: number }[];
  grid: SegmentGrid<Edge>;
  /** The raised roads alone. */
  decks: SegmentGrid<Edge>;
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
  // (An embankment that leads to no bridge is the cutting down to an underpass: raised, it would be
  // a ramp up to nothing.)
  const lead = new Set<number>();
  for (const { w } of roads) if (isFlyover(w.tags) || (isApproachWay(w.tags) && (w.tags.embankment !== 'yes' || parseInt(w.tags.layer ?? '0', 10) > 0))) for (const n of w.nodes) lead.add(n);
  for (let grown = true; grown; ) {
    grown = false;
    for (const { w } of roads) if (isApproachWay(w.tags) && w.nodes.some((n) => lead.has(n))) for (const n of w.nodes) if (!lead.has(n)) { lead.add(n); grown = true; }
  }
  const approach = (w: OsmWay) => isApproachWay(w.tags) && lead.has(w.nodes[0]);
  const gradeUse = new Set<number>();
  for (const { w } of roads) if (!isYes(w.tags.bridge) && !approach(w)) for (const n of w.nodes) gradeUse.add(n);
  const nodeElev = bridgeElevations(roads.map((r) => r.w), pos, (n) => gradeUse.has(n), approach);
  /** A joint between decks, off the ground: laid by layDecks, not cut back and filled like a junction. */
  const raised = (n: number) => (nodeElev.get(n) ?? 0) > 0.05;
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
  carryOver(edges, incident, nodeElev);
  const junctions: { poly: P[]; y: number }[] = [];
  const junctionPolys: NonNullable<Parameters<typeof emitRoads>[1]['junctionPolys']> = new Map();
  for (const [n, list] of incident) {
    if (list.length < 2 || raised(n)) continue;
    const c = pos.get(n)!;
    const foot = list.some(({ e }) => isRaised(e));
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
      let base = add(c, scale(A.d, A.cut)), out = A.d;
      if (foot) {
        // (Where the road really is by then: a ramp may have curved away.)
        const s = at(A.e.pts, A.e.cum, A.atStart ? A.cut : A.e.len - A.cut);
        base = s.p;
        out = A.atStart ? s.dir : scale(s.dir, -1);
      }
      poly.push(add(base, scale(perp(out), -A.w)), add(base, scale(perp(out), A.w)));
      if (A.atStart) {
        A.e.cutA = A.cut;
        A.e.swCutA = [Math.max(A.swCutCcw, A.cut), Math.max(A.swCutCw, A.cut)];
      } else {
        A.e.cutB = A.cut;
        // At the end, the arm's ccw side is the edge's right side.
        A.e.swCutB = [Math.max(A.swCutCw, A.cut), Math.max(A.swCutCcw, A.cut)];
      }
    }
    junctionPolys.set(n, { poly, y, center: c, arms: arms.map(({ e, atStart }) => ({ e, atStart })) });
    junctions.push({ poly, y });
  }

  layDecks(edges, incident, pos, nodeElev, raised, junctions);
  quietEnds(incident, raised);

  const grid = new SegmentGrid<Edge>(32);
  for (const e of edges) for (let i = 0; i < e.pts.length - 1; i++) grid.add(e.pts[i], e.pts[i + 1], e);
  const decks = new SegmentGrid<Edge>(32);
  for (const e of edges) if (e.deck) for (let i = 0; i < e.pts.length - 1; i++) decks.add(e.pts[i], e.pts[i + 1], e);
  return { edges, junctions, grid, decks, nodePos: pos, nodeElev, junctionPolys } as RoadNet & { junctionPolys: typeof junctionPolys };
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

/** Off the ground somewhere: laid as a deck (parapets, piers, no footpaths) instead of on the ground. */
const isRaised = (e: Edge) => e.elev.some((v) => v > 0.05);

/** A deck's cross-sections are worked out this often, then the ones that change nothing dropped (m). */
const DECK_STEP = 2;
/** The steepest the inside edge of a bend gets. */
const EDGE_GRADE = 0.125;
/** Decks crossing with less than this between their surfaces meet on the level (m). */
const MIN_OVER = 3.2;
/** A deck over a road on the ground is lifted to this where the climb allows (m, its surface). */
const CLEAR_OVER = 4.4;
/** ... and one that stays under this (cars don't fit below) crosses on the ground instead. */
const LOW_OVER = 2.9;
/** A road narrows (or widens) to meet the next one over this length (m). */
const TAPER = 8;

/** Roads on the ground that cross under a point of a deck `w` wide each way, heading `dir` (not ones that run along it, nor those it meets at its ends). */
function crossedBy(ground: SegmentGrid<Edge>, e: Edge, p: P, dir: P, w: number) {
  let hit = false;
  ground.forEachNear(p, 26, (d, g, a, b, t) => {
    if (hit || t <= 0 || t >= 1 || g.a === e.a || g.a === e.b || g.b === e.a || g.b === e.b || g.spec.halfW < 2) return;
    const cos = Math.abs(dot(norm(sub(b, a)), dir));
    if (cos < 0.85 && d < g.spec.halfW + w * cos) hit = true;
  });
  return hit;
}

/**
 * A ramp whose foot is too close behind a road it crosses to clear it comes down further on, when
 * at its foot it does nothing but run on into one more road.
 */
function carryOver(edges: Edge[], incident: Map<number, { e: Edge; atStart: boolean }[]>, nodeElev: Map<number, number>) {
  const ground = new SegmentGrid<Edge>(32);
  for (const e of edges) if (!isRaised(e)) for (let i = 0; i < e.pts.length - 1; i++) ground.add(e.pts[i], e.pts[i + 1], e);
  for (const e of edges.filter(isRaised)) for (const atStart of [true, false]) {
    const n = atStart ? e.a : e.b, list = incident.get(n)!;
    if ((nodeElev.get(n) ?? 0) > 0.05 || list.length !== 2) continue;
    const on = list.find((q) => q.e !== e);
    if (!on || isRaised(on.e)) continue;
    const out = (q: Edge, start: boolean) => { const r = at(q.pts, q.cum, start ? Math.min(4, q.len / 2) : q.len - Math.min(4, q.len / 2)).dir; return start ? r : scale(r, -1); };
    if (dot(out(e, atStart), out(on.e, on.atStart)) > -0.9) continue;
    let need = 0;
    for (let s = 1; s < Math.min(80, e.len); s += 1) {
      const q = at(e.pts, e.cum, atStart ? s : e.len - s);
      if (crossedBy(ground, e, q.p, q.dir, e.spec.halfW)) need = Math.max(need, CLEAR_OVER - s * RAMP_MAX_GRADE);
    }
    // (Only for what the climb from the present foot, a few metres back from the joint, doesn't reach.)
    if (need < CLEAR_OVER - LOW_OVER || on.e.len * 0.6 < need / RAMP_MAX_GRADE + 10) continue;
    nodeElev.set(n, need);
    e.elev[atStart ? 0 : e.elev.length - 1] = need;
    on.e.elev[on.atStart ? 0 : on.e.elev.length - 1] = need;
    console.log(`  decks: ${e.spec.name || e.spec.cls} at ${at(e.pts, e.cum, atStart ? 0 : e.len).p.map(Math.round)} comes down further on, over the road it crosses`);
  }
}

/** One road at a junction, and the way it leaves it. */
interface Arm { e: Edge; atStart: boolean }
/** Direction of an arm away from the junction, over its first few metres. */
function outward({ e, atStart }: Arm) {
  const r = at(e.pts, e.cum, atStart ? Math.min(4, e.len / 2) : e.len - Math.min(4, e.len / 2)).dir;
  return atStart ? r : scale(r, -1);
}

/**
 * Nobody walks across the foot of a flyover: no zebra crossing on a road that climbs away from a
 * junction, nor on the others there if it is only the ramp's fork or merge (no street crosses).
 */
function quietEnds(incident: Map<number, Arm[]>, raised: (n: number) => boolean) {
  /** Over 1 m up within `left` metres along the road, or along the one it runs on into? */
  const climbs = (a: Arm, left: number): boolean => {
    const { e, atStart } = a;
    // (A ramp may run flat a good way beside the road it leaves before it climbs.)
    if (e.deck && !e.deck.joint[atStart ? 0 : 1]) left = Math.max(left, 120);
    for (let i = 0; i < e.pts.length; i++) if (e.elev[i] > 1 && (atStart ? e.cum[i] : e.len - e.cum[i]) <= left) return true;
    if (e.len >= left) return false;
    const from = outward({ e, atStart: !atStart });
    return (incident.get(atStart ? e.b : e.a) ?? []).some((q) => q.e !== e && dot(outward(q), from) < -0.9 && climbs(q, left - e.len));
  };
  for (const [n, list] of incident) {
    if (raised(n)) continue;
    const up = list.filter((a) => climbs(a, 60 + (a.atStart ? a.e.cutA : a.e.cutB)));
    if (!up.length) continue;
    // (Lanes too small for a crossing of their own don't make it a street junction.)
    const flat = list.filter((a) => !up.includes(a) && a.e.spec.rank >= 2), d = outward(up[0]);
    const fork = flat.every((a) => Math.abs(dot(outward(a), d)) > 0.75);
    for (const a of fork ? list : up) (a.e.bare ??= [false, false])[a.atStart ? 0 : 1] = true;
  }
}

/**
 * Lays the raised roads. On the ground, a junction is a flat polygon and the roads are cut back
 * round it. Off the ground that leaves lips (a deck has climbed or dropped a metre or two by the
 * end of a 30 m cut-back) and holes (the polygon runs straight on where the road curves, and has
 * no walls), so decks are joined without any cut:
 *
 *   - The two roads that run on through a joint share its cross-section: the same corners, the same
 *     width (the wider one narrows over TAPER) and the same heights.
 *   - Any other road starts inside them, at their height, and keeps to it for as long as the two
 *     overlap, however far that is: only past the point where they part does it climb or drop.
 *   - A ramp stays on the ground through the junction at its foot, and as long as it still runs
 *     over the road it leaves. From there it climbs at RAMP_MAX_GRADE until it meets its profile.
 *
 * Nothing is ever steeper than RAMP_MAX_GRADE: a deck a short ramp joins dips to it instead.
 */
function layDecks(
  edges: Edge[], incident: Map<number, { e: Edge; atStart: boolean }[]>, pos: Map<number, P>, nodeElev: Map<number, number>,
  raised: (n: number) => boolean, reserved: { poly: P[]; y: number }[],
) {
  const decks = edges.filter(isRaised);
  if (!decks.length) return;
  const ground = new SegmentGrid<Edge>(32);
  for (const e of edges) if (!isRaised(e)) for (let i = 0; i < e.pts.length - 1; i++) ground.add(e.pts[i], e.pts[i + 1], e);

  // --- Points along each deck ---------------------------------------------------------------
  interface Lane { e: Edge; d: number[]; p: P[]; y: number[]; v0: number; w: number[]; tie: ({ o: Lane; i: number; t: number } | null)[]; over: Set<Lane>; endM: [P | null, P | null]; endW: [number, number]; done: 0 | 1 | 2 }
  const lanes = new Map<Edge, Lane>();
  let count = 0;
  for (const e of decks) {
    // No footpaths up there: the parapet is the edge. (Their strip stays clear of generated buildings.)
    const { swL, swR, halfW } = e.spec;
    if (swL || swR) {
      for (let i = 0; i < e.pts.length - 1; i++) {
        const n = perp(norm(sub(e.pts[i + 1], e.pts[i]))), l = halfW + (swL ? swL + 0.3 : 0), r = halfW + (swR ? swR + 0.3 : 0);
        reserved.push({ poly: [add(e.pts[i], scale(n, l)), add(e.pts[i + 1], scale(n, l)), add(e.pts[i + 1], scale(n, -r)), add(e.pts[i], scale(n, -r))], y: Math.max(...e.elev) });
      }
      e.spec = { ...e.spec, swL: 0, swR: 0 };
      e.swCutA = e.swCutB = [0, 0];
    }
    const stops = new Set<number>([0, e.len, ...e.cum]);
    if (e.cutA) stops.add(e.cutA);
    if (e.cutB) stops.add(e.len - e.cutB);
    const d: number[] = [];
    for (const s of [...stops].sort((a, b) => a - b)) {
      const was = d[d.length - 1];
      if (was === undefined) { d.push(s); continue; }
      if (s - was < 0.05) { if (s === e.len) d[d.length - 1] = s; continue; }
      const n = Math.ceil((s - was) / DECK_STEP);
      for (let k = 1; k <= n; k++) d.push(k === n ? s : was + ((s - was) * k) / n);
    }
    lanes.set(e, {
      e, d, p: d.map((v) => at(e.pts, e.cum, v).p), y: d.map((v) => elevAt(e, v)), v0: count, w: d.map(() => halfW),
      tie: d.map(() => null), over: new Set(), endM: [null, null], endW: [halfW, halfW], done: 0,
    });
    count += d.length;
  }
  const y0 = new Float64Array(count);
  const next: { to: number; d: number }[][] = Array.from({ length: count }, () => []);
  const link = (a: number, b: number, d: number) => {
    next[a].push({ to: b, d });
    next[b].push({ to: a, d });
  };
  for (const l of lanes.values()) l.d.forEach((d, i) => {
    y0[l.v0 + i] = l.y[i];
    if (i) link(l.v0 + i - 1, l.v0 + i, d - l.d[i - 1]);
  });

  // --- Joints -------------------------------------------------------------------------------
  interface Arm { l: Lane; atStart: boolean; dir: P }
  const through = new Map<number, [Arm, Arm]>();
  const joints: { n: number; arms: Arm[] }[] = [];
  for (const [n, list] of incident) {
    if (!raised(n)) continue;
    const arms = list.filter(({ e }) => lanes.has(e)).map(({ e, atStart }): Arm => {
      const l = lanes.get(e)!, c = pos.get(n)!, probe = Math.min(4, e.len * 0.5);
      return { l, atStart, dir: norm(sub(at(e.pts, e.cum, atStart ? probe : e.len - probe).p, c)) };
    });
    const end = (a: Arm) => a.l.v0 + (a.atStart ? 0 : a.l.d.length - 1);
    for (let i = 1; i < arms.length; i++) link(end(arms[0]), end(arms[i]), 0);
    // The pair that runs on: the straightest, with a leaning to one road in, one out, the same name and the bigger roads.
    let best: [Arm, Arm] | null = null, bs = 0.2;
    for (let i = 0; i < arms.length; i++) for (let j = i + 1; j < arms.length; j++) {
      const A = arms[i], B = arms[j], a = A.l.e.spec, b = B.l.e.spec, straight = -dot(A.dir, B.dir);
      if (straight < 0.2) continue;
      const s = straight + (a.oneway && b.oneway && A.atStart === B.atStart ? -0.6 : 0) + (a.name && a.name === b.name ? 0.08 : 0) + (a.halfW + b.halfW) * 0.01;
      if (s > bs) { bs = s; best = [A, B]; }
    }
    if (best) through.set(n, best);
    arms.sort((a, b) => Number(best?.includes(b) ?? 0) - Number(best?.includes(a) ?? 0) || b.l.e.spec.halfW - a.l.e.spec.halfW || a.l.e.id - b.l.e.id);
    const wide = Math.min(...(best ?? arms.slice(0, 1)).map((a) => a.l.e.spec.halfW));
    for (const a of arms) a.l.endW[a.atStart ? 0 : 1] = Math.min(a.l.e.spec.halfW, best?.includes(a) ? wide : wide - 0.1);
    if (best) {
      const [A, B] = best, t = norm(sub(B.dir, A.dir));
      for (const a of best) {
        // The road's own way through the joint.
        const fwd = scale(t, (a === B ? 1 : -1) * (a.atStart ? 1 : -1)), own = scale(a.dir, a.atStart ? 1 : -1);
        a.l.endM[a.atStart ? 0 : 1] = scale(perp(fwd), 1 / Math.max(0.5, dot(fwd, own)));
      }
    }
    if (best) for (const a of arms) if (!best.includes(a)) for (const b of best) if (b.l !== a.l) a.l.over.add(b.l);
    joints.push({ n, arms });
  }
  for (const l of lanes.values()) l.w = l.d.map((d) => {
    const { len, spec: { halfW } } = l.e, ease = (w: number, s: number) => w + (halfW - w) * Math.min(1, s / Math.min(TAPER, len / 2));
    return Math.min(ease(l.endW[0], d), ease(l.endW[1], len - d));
  });

  // --- Roads side by side past a joint --------------------------------------------------------
  /** The points of a road going out from a joint, and of the ones it runs on into, up to `far` metres. */
  const walk = (arm: Arm, far: number) => {
    const out: { l: Lane; i: number; s: number }[] = [];
    let a: Arm | undefined = arm, s = 0;
    for (let hops = 0; a && hops < 60 && s < far; hops++) {
      const { l, atStart } = a, n: number = l.d.length;
      for (let k = 0; k < n; k++) {
        const i = atStart ? k : n - 1 - k;
        out.push({ l, i, s: s + (atStart ? l.d[i] : l.e.len - l.d[i]) });
      }
      s += l.e.len;
      const pair: [Arm, Arm] | undefined = through.get(atStart ? l.e.b : l.e.a);
      a = pair?.find((x) => x.l === l && x.atStart !== atStart) && pair.find((x) => x.l !== l);
    }
    return out;
  };
  const FAR = 900;
  for (const { arms } of joints) for (let m = 1; m < arms.length; m++) for (let k = 0; k < m; k++) {
    if (dot(arms[m].dir, arms[k].dir) < 0.1 || arms[m].l === arms[k].l) continue;
    const mine = walk(arms[m], FAR), main = walk(arms[k], FAR + 20);
    let from = 1;
    for (const { l, i, s } of mine) {
      if (s > FAR) break;
      const p = l.p[i];
      let best: { o: Lane; i: number; t: number; d: number; j: number } | null = null;
      // (Going out along both at once, so it can't find a later loop of the same road.)
      for (let j = from; j < main.length && main[j].s < s + 40; j++) {
        const a = main[j - 1], b = main[j];
        if (a.l !== b.l) continue;
        const A = a.l.p[a.i], ab = sub(b.l.p[b.i], A), t = Math.max(0, Math.min(1, dot(sub(p, A), ab) / (dot(ab, ab) || 1)));
        const d = dist(p, add(A, scale(ab, t)));
        if (!best || d < best.d) best = { o: a.l, i: Math.min(a.i, b.i), t: a.i < b.i ? t : 1 - t, d, j };
      }
      if (!best || best.o === l) break;
      if (best.d > l.e.spec.halfW + best.o.e.spec.halfW - 0.02) { if (s > 3) break; continue; }
      from = Math.max(1, best.j - 8);
      l.over.add(best.o);
      if (l.tie[i]) continue;
      l.tie[i] = best;
      const o = best.o, step = o.d[best.i + 1] - o.d[best.i];
      link(l.v0 + i, o.v0 + best.i, best.t * step);
      link(l.v0 + i, o.v0 + best.i + 1, (1 - best.t) * step);
    }
  }

  // --- Heights ------------------------------------------------------------------------------
  /** Spreads values out along the decks from every point, `better` first. */
  const spread = (v: Float64Array, slope: number) => {
    // A binary heap of [value * sign, point]: smallest first.
    const sign = slope > 0 ? 1 : -1, heap: [number, number][] = [];
    const push = (x: number, n: number) => {
      let i = heap.push([x, n]) - 1;
      while (i > 0) {
        const p = (i - 1) >> 1;
        if (heap[p][0] <= heap[i][0]) break;
        [heap[p], heap[i]] = [heap[i], heap[p]];
        i = p;
      }
    };
    const pop = () => {
      const top = heap[0], last = heap.pop()!;
      if (heap.length) {
        heap[0] = last;
        for (let i = 0; ; ) {
          const a = i * 2 + 1, b = a + 1;
          let c = i;
          if (a < heap.length && heap[a][0] < heap[c][0]) c = a;
          if (b < heap.length && heap[b][0] < heap[c][0]) c = b;
          if (c === i) break;
          [heap[c], heap[i]] = [heap[i], heap[c]];
          i = c;
        }
      }
      return top;
    };
    for (let i = 0; i < v.length; i++) if (Number.isFinite(v[i])) push(v[i] * sign, i);
    while (heap.length) {
      const [x, n] = pop();
      if (x > v[n] * sign + 1e-9) continue;
      for (const q of next[n]) {
        const y = v[n] + slope * q.d;
        if (y * sign < v[q.to] * sign - 1e-9) {
          v[q.to] = y;
          push(y * sign, q.to);
        }
      }
    }
  };
  // ... nor higher than the climb from the ground does.
  const lift = new Float64Array(count).fill(Infinity);
  for (const l of lanes.values()) for (const atStart of [true, false]) {
    const { e } = l, n = atStart ? e.a : e.b;
    if ((nodeElev.get(n) ?? 0) > 0.05 || (incident.get(n)?.length ?? 0) < 1) continue;
    const flat = (atStart ? e.cutA : e.cutB) + 1.5;
    for (const { l: o, i, s } of walk({ l, atStart, dir: [0, 0] }, 100)) {
      if (s > flat) {
        // Still running over a road on the ground, the same way as it.
        const dir = norm(sub(o.p[Math.min(o.p.length - 1, i + 1)], o.p[Math.max(0, i - 1)]));
        let over = 0;
        ground.forEachNear(o.p[i], 26, (d, g, a, b) => {
          if (Math.abs(dot(norm(sub(b, a)), dir)) > 0.85) over = Math.max(over, g.spec.halfW + o.w[i] - d);
        });
        if (over < (s > 45 ? 2 : 0.6)) break;
      }
      lift[o.v0 + i] = 0;
    }
  }
  const solve = () => {
    // Nowhere lower than a neighbour allows (both sides of a joint take the higher of the two),
    // nor higher than the climb from the ground does.
    const hi = y0.slice(), up = lift.slice();
    spread(hi, -RAMP_MAX_GRADE);
    spread(up, RAMP_MAX_GRADE);
    for (const l of lanes.values()) l.y = l.d.map((_, i) => Math.min(hi[l.v0 + i], up[l.v0 + i]));
  };
  solve();
  // Over a road on the ground: high enough to drive under, as far as the climb allows ...
  const dirOf = (l: Lane, i: number) => norm(sub(l.p[Math.min(i + 1, l.p.length - 1)], l.p[Math.max(0, i - 1)]));
  const under = [...lanes.values()].flatMap((l) => l.p.map((p, i) => ({ l, i, p }))).filter(({ l, i, p }) => l.y[i] < CLEAR_OVER && crossedBy(ground, l.e, p, dirOf(l, i), l.w[i]));
  if (under.length) {
    const up = lift.slice();
    spread(up, RAMP_MAX_GRADE);
    for (const { l, i } of under) y0[l.v0 + i] = Math.max(y0[l.v0 + i], Math.min(CLEAR_OVER, up[l.v0 + i]));
    solve();
    // ... or else right down on it, from there to the foot.
    let flat = 0;
    for (let round = 0; round < 8; round++) {
      const low = under.filter(({ l, i }) => l.y[i] < LOW_OVER && lift[l.v0 + i] > 0);
      if (!low.length) break;
      for (const { l, i } of low) {
        const a = (nodeElev.get(l.e.a) ?? 0) <= 0.05, b = (nodeElev.get(l.e.b) ?? 0) <= 0.05, toA = a && (!b || l.d[i] < l.e.len / 2);
        for (let k = i; k >= 0 && k < l.p.length; k += toA ? -1 : 1) {
          lift[l.v0 + k] = 0;
          if (!a && !b) break;
        }
        flat++;
      }
      solve();
    }
    console.log(`  decks: ${under.length} points low over roads on the ground, ${flat} of them put on the ground`);
  }
  // Decks that cross with no room for a car between them (a slip road over a ramp that has hardly
  // started down) meet on the level instead: the lesser road follows the other across it.
  const all = [...lanes.values()], segs = new SegmentGrid<{ l: Lane; i: number }>(32);
  for (const l of all) for (let i = 0; i < l.p.length - 1; i++) segs.add(l.p[i], l.p[i + 1], { l, i });
  let level = 0, ducked = 0;
  for (const l of all) {
    const meets = new Map<Lane, { i: number; k: number; t: number; d: number; dy: number }[]>();
    l.p.forEach((p, i) => {
      const at1 = new Map<Lane, { i: number; k: number; t: number; d: number; dy: number }>();
      segs.forEachNear(p, 20, (d, { l: o, i: k }, _a, _b, t) => {
        if (o === l || l.over.has(o) || o.over.has(l) || [l.e.a, l.e.b].some((n) => n === o.e.a || n === o.e.b)) return;
        if (o.e.spec.halfW < l.e.spec.halfW || (o.e.spec.halfW === l.e.spec.halfW && o.e.id > l.e.id) || d > l.w[i] + o.w[k]) return;
        if (d < (at1.get(o)?.d ?? Infinity)) at1.set(o, { i, k, t, d, dy: Math.abs(l.y[i] - o.y[k] - (o.y[k + 1] - o.y[k]) * t) });
      });
      for (const [o, m] of at1) meets.set(o, [...(meets.get(o) ?? []), m]);
    });
    for (const [o, list] of meets) {
      const c = list.reduce((a, b) => (b.d < a.d ? b : a));
      const across = c.d < 1.5;
      // (Or half over it: the rest of a road that crosses just past a joint.)
      if ((!across && (c.d > (l.e.spec.halfW + o.e.spec.halfW) / 2 || c.dy < 0.1)) || c.dy > MIN_OVER) continue;
      // First choice: the lower one stays down until it is through.
      const low = l.y[c.i] < o.y[c.k] ? list.map((m) => l.v0 + m.i) : [...new Set(list.map((m) => o.v0 + m.k))];
      const top = Math.max(l.y[c.i], o.y[c.k]) - MIN_OVER - 0.4;
      if (across && top > 1.5) {
        const was = lift.slice(), y = new Map(all.map((q) => [q, q.y]));
        for (const v of low) lift[v] = Math.min(lift[v], top);
        solve();
        // (Unless that drags down the one above, or some other deck by much.)
        const sag = all.reduce((worst, q) => Math.max(worst, ...q.y.map((v, i) => (low.includes(q.v0 + i) || q === (l.y[c.i] < o.y[c.k] ? l : o) ? 0 : y.get(q)![i] - v))), 0);
        if (sag < 0.8) { ducked++; continue; }
        lift.set(was);
        solve();
      }
      level++;
      l.over.add(o);
      for (const { i, k, t } of list) {
        // (Already keeping to another deck, on its other side: then all three stay level.)
        l.tie[i] ??= { o, i: k, t };
        const step = o.d[k + 1] - o.d[k];
        link(l.v0 + i, o.v0 + k, t * step);
        link(l.v0 + i, o.v0 + k + 1, (1 - t) * step);
      }
    }
  }
  if (level) solve();
  if (level || ducked) console.log(`  decks: ${ducked + level} crossings too low to pass under (${ducked} held down, ${level} levelled)`);

  // --- Cross-sections -------------------------------------------------------------------------
  /** A deck's height at a point beside its middle line, and how far past its edge that is (< 0: on it). */
  const heightOn = (o: Lane, q: P) => {
    let best = Infinity, y = 0, gap = 0;
    for (let i = 0; i < o.p.length - 1; i++) {
      const a = o.p[i], ab = sub(o.p[i + 1], a), t = Math.max(0, Math.min(1, dot(sub(q, a), ab) / (dot(ab, ab) || 1)));
      const d = dist(q, add(a, scale(ab, t)));
      if (d < best) {
        best = d;
        y = o.y[i] + (o.y[i + 1] - o.y[i]) * t;
        gap = d - (o.w[i] + (o.w[i + 1] - o.w[i]) * t);
      }
    }
    return { y, gap };
  };
  const settle = (l: Lane) => {
    if (l.done) return;
    l.done = 1;
    for (const o of l.over) settle(o);
    l.tie.forEach((t, i) => { if (t) l.y[i] = t.o.y[t.i] + (t.o.y[t.i + 1] - t.o.y[t.i]) * t.t; });
    l.done = 2;
  };
  for (const l of lanes.values()) settle(l);
  // Two decks side by side at different heights keep out of each other's lanes: each gives way in
  // proportion. (At the same height they are simply one wider deck there.)
  const beside = new SegmentGrid<{ l: Lane; i: number }>(32);
  for (const l of lanes.values()) for (let i = 1; i < l.p.length; i++) beside.add(l.p[i - 1], l.p[i], { l, i });
  const slim = [...lanes.values()].map((l) => {
    const wl = l.w.slice(), wr = l.w.slice();
    l.p.forEach((p, i) => {
      const dir = norm(sub(l.p[Math.min(i + 1, l.p.length - 1)], l.p[Math.max(0, i - 1)]));
      beside.forEachNear(p, 20, (d, { l: o, i: k }, a, b, t) => {
        // (Beside it, not the next stretch of the same road ahead.)
        if ((t <= 0 || t >= 1) && Math.abs(dot(norm(sub(p, t <= 0 ? a : b)), norm(sub(b, a)))) > 0.25) return;
        const dy = Math.abs(l.y[i] - o.y[k]), all = l.w[i] + o.w[k];
        if (o === l || l.tie[i]?.o === o || o.tie[k]?.o === l || d < all * 0.5 || d > all + 0.1 || dy < 0.25 || dy > 3 || Math.abs(dot(norm(sub(b, a)), dir)) < 0.8) return;
        const w = dot(sub(add(a, scale(sub(b, a), t)), p), perp(dir)) > 0 ? wl : wr;
        w[i] = Math.max(2.25, Math.min(w[i], ((d - 0.1) * l.w[i]) / all));
      });
      // Nor does a ramp's side stand in the lane of a road on the ground beside it.
      if (l.y[i] > 0.15 && l.y[i] < LOW_OVER + 1) ground.forEachNear(p, 20, (d, g, a, b, t) => {
        if ((t <= 0 || t >= 1) && Math.abs(dot(norm(sub(p, t <= 0 ? a : b)), norm(sub(b, a)))) > 0.25) return;
        if (g.spec.halfW < 2 || d < g.spec.halfW || d > g.spec.halfW + l.w[i] || Math.abs(dot(norm(sub(b, a)), dir)) < 0.8) return;
        const w = dot(sub(add(a, scale(sub(b, a), t)), p), perp(dir)) > 0 ? wl : wr;
        // (Each gives up half of what they share.)
        w[i] = Math.max(2.25, Math.min(w[i], l.w[i] - Math.min(0.8, (g.spec.halfW + l.w[i] - d) * 0.5)));
      });
    });
    // Eased in and out.
    for (const w of [wl, wr]) {
      for (let i = 1; i < w.length; i++) w[i] = Math.min(w[i], w[i - 1] + (l.d[i] - l.d[i - 1]) * 0.45);
      for (let i = w.length - 2; i >= 0; i--) w[i] = Math.min(w[i], w[i + 1] + (l.d[i + 1] - l.d[i]) * 0.45);
    }
    return { wl, wr };
  });

  /** A deck lies this much under the one it runs into, where both are drawn. */
  const UNDER = 0.015;
  /** ... and leans over to its own height within this far of it (m). */
  const FADE = 7;
  for (const [q, l] of [...lanes.values()].entries()) {
    const { e } = l, n = l.p.length, { wl, wr } = slim[q];
    const m = miters(l.p);
    if (l.endM[0]) m[0] = l.endM[0];
    if (l.endM[1]) m[n - 1] = l.endM[1];
    const L = l.p.map((p, i) => add(p, scale(m[i], wl[i]))), R = l.p.map((p, i) => sub(p, scale(m[i], wr[i])));
    // Inside a sharp bend the edge would double back on itself: it waits at the corner instead.
    for (const S of [L, R]) {
      const ahead = (i: number) => dot(sub(S[i], S[i - 1]), sub(l.p[i], l.p[i - 1])) > 0;
      for (let i = 1; i < n - 1; i++) if (!ahead(i)) S[i] = S[i - 1];
      for (let i = n - 1; i > 1; i--) if (!ahead(i)) S[i - 1] = S[i];
    }
    const tied = l.tie.reduce<number[]>((s, t, i) => (t ? [...s, i] : s), []);
    const near = (i: number) => tied.some((k) => Math.abs(k - i) < 14);
    const lie = (q: P, y: number, i: number) => {
      if (!l.over.size || !near(i)) return y;
      let out = y, least = FADE;
      for (const o of l.over) {
        const h = heightOn(o, q);
        const dy = Math.abs(h.y - y);
        if (h.gap < least && dy < 1) {
          least = Math.max(0, h.gap);
          out = h.gap < 0 ? h.y - (h.gap < -0.3 ? UNDER : 0) : h.y + (y - h.y) * Math.max(h.gap / FADE, dy);
        }
      }
      return out;
    };
    const yl = L.map((q, i) => lie(q, l.y[i], i)), yr = R.map((q, i) => lie(q, l.y[i], i)), yc = l.p.map((q, i) => lie(q, l.y[i], i));
    // (Where the edge waits at a corner it is at one height.)
    for (const [S, y] of [[L, yl], [R, yr]] as const) for (let i = 0; i < n; i++) {
      let j = i, sum = 0, least = Infinity;
      while (j < n && S[j] === S[i]) { sum += y[j]; least = Math.min(least, y[j++]); }
      if (j - i > 1) y.fill(least < 0.35 ? least : sum / (j - i), i, j);
      i = j - 1;
    }
    // (Nor does it climb faster than a car can along the short way round: it lags, and catches up.)
    for (const [S, y] of [[L, yl], [R, yr]] as const) {
      const top = (i: number, k: number) => { if (!l.tie[i]) y[i] = Math.min(y[i], y[k] + dist(S[i], S[k]) * EDGE_GRADE); };
      for (let i = 1; i < n - 1; i++) top(i, i - 1);
      for (let i = n - 2; i > 0; i--) top(i, i + 1);
    }
    // Only the sections that turn, climb or widen the road are kept.
    const keep = new Set([0, n - 1]);
    for (const c of [e.cutA, e.len - e.cutB]) if (c > 0.1 && c < e.len - 0.1) keep.add(l.d.reduce((b, d, i) => (Math.abs(d - c) < Math.abs(l.d[b] - c) ? i : b), 0));
    const split = (a: number, b: number) => {
      let worst = 0, k = -1;
      for (let i = a + 1; i < b; i++) {
        const t = (l.d[i] - l.d[a]) / (l.d[b] - l.d[a]);
        const off = (P: P[]) => dist(P[i], add(P[a], scale(sub(P[b], P[a]), t))) / 0.03;
        const dy = (Y: number[]) => Math.abs(Y[i] - Y[a] - (Y[b] - Y[a]) * t) / 0.012;
        const v = Math.max(off(L), off(R), off(l.p), dy(yl), dy(yr), dy(yc));
        if (v > worst) { worst = v; k = i; }
      }
      if (worst <= 1) return;
      keep.add(k);
      split(a, k);
      split(k, b);
    };
    const marks = [...keep].sort((a, b) => a - b);
    for (let i = 1; i < marks.length; i++) split(marks[i - 1], marks[i]);
    const ids = [...keep].sort((a, b) => a - b), pick = <T,>(v: T[]) => ids.map((i) => v[i]);
    e.pts = pick(l.p);
    e.elev = pick(yc);
    e.cum = cumulative(e.pts);
    e.len = e.cum[e.cum.length - 1];
    const joint = [e.a, e.b].map(raised) as [boolean, boolean];
    const tall = [yc[0], yc[n - 1]];
    e.deck = {
      end: [e.a, e.b].map((q, k) => tall[k] > 1 && incident.get(q)!.length < 2) as [boolean, boolean],
      L: pick(L), R: pick(R), l: pick(yl), r: pick(yr), joint,
      fork: [e.a, e.b].map((q, k) => joint[k] && incident.get(q)!.length > 2) as [boolean, boolean],
    };
  }
  for (const { n, arms } of joints) if (arms.length) nodeElev.set(n, Math.max(0.06, arms[0].atStart ? arms[0].l.y[0] : arms[0].l.y[arms[0].l.y.length - 1]));
}

/** Heights and edges of a deck between two distances along it. */
function sections(e: Edge, a: number, b: number) {
  const k = e.deck!, out: { d: number; p: P; L: P; R: P; l: number; c: number; r: number }[] = [];
  const put = (d: number) => {
    const { i } = at(e.pts, e.cum, d), t = Math.max(0, Math.min(1, (d - e.cum[i - 1]) / (e.cum[i] - e.cum[i - 1] || 1)));
    const mix = (v: number[]) => v[i - 1] + (v[i] - v[i - 1]) * t, mixP = (v: P[]): P => [v[i - 1][0] + (v[i][0] - v[i - 1][0]) * t, v[i - 1][1] + (v[i][1] - v[i - 1][1]) * t];
    out.push({ d, p: mixP(e.pts), L: mixP(k.L), R: mixP(k.R), l: mix(k.l), c: mix(e.elev), r: mix(k.r) });
  };
  put(a);
  for (let i = 1; i < e.pts.length - 1; i++) if (e.cum[i] > a + 0.05 && e.cum[i] < b - 0.05) put(e.cum[i]);
  put(b);
  return out;
}

/** A line along a road, `o` metres left of its middle and `dy` over it: on a deck, by its own shape. */
function roadLine(e: Edge, a: number, b: number, o: number, dy: number): V3[] {
  if (!e.deck) {
    const part = slice(e.pts, e.elev, e.cum, a, b);
    return offsetLine(part.pts, part.vals, o, dy);
  }
  const f = Math.abs(o) / e.spec.halfW;
  return sections(e, a, b).map(({ p, L, R, l, c, r }) => {
    const q = o > 0 ? L : R, y = o > 0 ? l : r;
    return [p[0] + (q[0] - p[0]) * f, c + (y - c) * f + dy, p[1] + (q[1] - p[1]) * f];
  });
}

/** Another deck under a point at this height (a slip road joining, a carriageway alongside)? */
function deckAt(net: Pick<RoadNet, 'decks'>, q: P, y: number, own: Edge) {
  let hit: Edge | null = null;
  net.decks.forEachNear(q, 24, (d, o, a) => {
    if (hit || o === own || d > o.spec.halfW * 2 + 1) return;
    const i = o.pts.indexOf(a), k = o.deck;
    if (i < 0 || !k.L[i + 1] || !pointInPoly(q, [k.L[i], k.R[i], k.R[i + 1], k.L[i + 1]])) return;
    const ab = sub(o.pts[i + 1], a), t = Math.max(0, Math.min(1, dot(sub(q, a), ab) / (dot(ab, ab) || 1)));
    if (Math.abs(o.elev[i] + (o.elev[i + 1] - o.elev[i]) * t - y) < 0.35) hit = o;
  });
  return hit as Edge | null;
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

/** Which roads are looked after (set per part of the city by build-map.ts): clean asphalt with worn lanes, few patches, little dust. */
export const upkeep: { good: (e: Edge) => boolean } = { good: () => false };
/** The colour of a kept road, which tells the shader the width of its lanes, from 2.02 m (src/world/delhi/groundNodes.ts); 0 for none. */
function roadTint(lane: number): RGB {
  const code = lane > 2.01 && lane < 6.8 ? 16 + Math.round((lane - 2) / 0.02) : 16, r = 245, g = r - (code & 15), b = g - (code >> 4);
  return [r / 255, g / 255, b / 255];
}
/** A road's own colour: none for the old streets. */
const surface = (e: Edge): RGB | undefined => {
  const s = e.spec, lanes = s.oneway ? s.lanesTotal : 2 * Math.max(1, Math.floor(s.lanesTotal / 2));
  return !s.sandstone && upkeep.good(e) ? roadTint((s.halfW * 2) / lanes) : undefined;
};

/** Emits road, junction, marking, footpath, flyover and pillar geometry. */
export function emitRoads(world: TileWorld, net: RoadNet & { junctionPolys?: Map<number, { poly: P[]; y: number; center: P; arms: { e: Edge; atStart: boolean }[] }> }) {
  const CHUNK = 40;
  for (const e of net.edges) {
    if (e.deck) {
      emitDeck(world, net, e);
      continue;
    }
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
        world.strip(t, L, R, cum.map((v) => [0, v * us]), cum.map((v) => [s.halfW * 2 * us, v * us]), { mat, color: surface(e), collide: SURF.asphalt });
      }
      if (!s.sandstone) emitMarkings(world, e, d0, d1);
      if (!s.sandstone && !elevated) emitGrime(world, e, d0, d1);
      emitFootpaths(world, net, e, elevated);
    }
  }
  for (const e of net.edges) for (const atStart of [true, false]) emitStopBlock(world, e, atStart);
  for (const [, j] of net.junctionPolys ?? []) {
    if (j.poly.length < 3) continue;
    if (j.arms.some(({ e, atStart }) => e.deck && e.bare?.[atStart ? 0 : 1])) emitMouth(world, j);
    const t = world.tileAt(j.center[0], j.center[1]);
    // Between one road and the next, dust drifts in over the edge, as along the roads themselves.
    if (j.y < 0.1 && !j.arms.some(({ e }) => e.spec.sandstone)) for (let k = 0; k < j.arms.length; k++) {
      const a = j.poly[2 * k + 1], b = j.poly[(2 * k + 2) % j.poly.length], L = dist(a, b);
      if (L < 0.3) continue;
      const n = perp(scale(sub(b, a), 1 / L)), deep = dot(n, sub(j.center, a)), w = Math.sign(deep) * Math.min(0.9, Math.abs(deep) * 0.4);
      const y = j.y + 0.008, v = (p: P, o: number): V3 => [p[0] + n[0] * o, y, p[1] + n[1] * o];
      world.face(t, [v(a, 0), v(b, 0), v(b, w), v(a, w)], [[0.002, 0], [0.002, L / 4], [0.248, L / 4], [0.248, 0]], { mat: MAT.grime, normal: [0, 1, 0] });
    }
    const kept = j.arms.some(({ e }) => !e.spec.sandstone && upkeep.good(e)) ? roadTint(0) : undefined;
    // Fan from the node centre (polygon is star-shaped around it).
    for (let i = 0; i < j.poly.length; i++) {
      const p = j.poly[i], q = j.poly[(i + 1) % j.poly.length];
      if (dist(p, q) < 0.01) continue;
      world.face(t, [[j.center[0], j.y, j.center[1]], [p[0], j.y, p[1]], [q[0], j.y, q[1]]],
        [[j.center[0] / 8, j.center[1] / 8], [p[0] / 8, p[1] / 8], [q[0] / 8, q[1] / 8]],
        { mat: MAT.asphalt, color: kept, collide: SURF.asphalt, normal: [0, 1, 0] });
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
  const mid = at(e.pts, e.cum, (a + b) / 2).p;
  const t = world.tileAt(mid[0], mid[1]);
  const L = roadLine(e, a, b, o + w / 2, ROAD_Y + 0.015), R = roadLine(e, a, b, o - w / 2, ROAD_Y + 0.015);
  const z = L.map(() => [0, 0] as [number, number]);
  world.strip(t, L, R, z, z, { mat: MAT.paint, color });
}

function dashed(world: TileWorld, e: Edge, d0: number, d1: number, o: number, w: number, on: number, off: number, color: RGB) {
  for (let d = d0 + 1; d < d1 - 1; d += on + off) line(world, e, d, Math.min(d + on, d1 - 1), o, w, color);
}

function emitMarkings(world: TileWorld, e: Edge, d0: number, d1: number, net?: RoadNet) {
  const s = e.spec;
  if (s.rank < 2 || d1 - d0 < 4) return;
  const hw = s.halfW;
  if (s.rank >= 3) {
    // Edge lines.
    for (const side of [1, -1]) {
      // (Not across the mouth of a deck that joins here.)
      if (e.deck && net) {
        const n = Math.ceil((d1 - d0) / 2), open = (d: number) => {
          const [q] = roadLine(e, d, d + 0.01, side * hw, 0);
          return !!deckAt(net, [q[0], q[2]], q[1], e);
        };
        let from = -1;
        for (let k = 0; k <= n; k++) {
          const d = d0 + ((d1 - d0) * k) / n, stop = k === n || open(d);
          if (from >= 0 && (stop || d - from >= 38)) { line(world, e, from, d, side * (hw - 0.35), 0.15, WHITE); from = stop ? -1 : d; }
          else if (from < 0 && !stop) from = d;
        }
        continue;
      }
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
      if (cut < 1 || e.bare?.[dir > 0 ? 0 : 1]) continue;
      const startD = dir > 0 ? d0 + 1 : d1 - 4;
      if (startD < d0 || startD + 3 > d1) continue;
      for (let o = -hw + 0.6; o < hw - 0.4; o += 1.0) line(world, e, startD, startD + 3, o, 0.5, WHITE);
    }
  }
}

/** Where the lanes part on a road: metres from its middle, and the paint. */
function separators(s: RoadSpec): [number, RGB][] {
  const hw = s.halfW;
  if (s.oneway) return Array.from({ length: s.lanesTotal - 1 }, (_, i) => [-hw + ((i + 1) * 2 * hw) / s.lanesTotal, WHITE]);
  const per = Math.max(1, Math.floor(s.lanesTotal / 2)), out: [number, RGB][] = [[0, s.rank >= 4 ? YELLOW : WHITE]];
  for (let i = 1; i < per; i++) out.unshift([(-i * hw) / per, WHITE]), out.push([(i * hw) / per, WHITE]);
  return out;
}

/**
 * The paint of a junction at the foot of a ramp, which is one road running on: the lane dashes go
 * through it, the edge lines follow its sides (not across another road's mouth), and where a slip
 * road and the ramp part there is a hatched nose.
 */
function emitMouth(world: TileWorld, j: { poly: P[]; y: number; center: P; arms: { e: Edge; atStart: boolean }[] }) {
  const y = j.y + 0.015, n = j.arms.length;
  const quad = (a: P, b: P, c: P, d: P, color: RGB) => {
    const v = (p: P): V3 => [p[0], y, p[1]], z: [number, number] = [0, 0];
    world.face(world.tileAt((a[0] + c[0]) / 2, (a[1] + c[1]) / 2), [a, b, c, d].map(v), [z, z, z, z], { mat: MAT.paint, color, normal: [0, 1, 0] });
  };
  const stroke = (a: P, b: P, w: number, color: RGB) => {
    if (dist(a, b) < 0.05) return;
    const o = scale(perp(norm(sub(b, a))), w / 2);
    quad(add(a, o), add(b, o), sub(b, o), sub(a, o), color);
  };
  // Each road's cross-section where the junction ends: `at(o)` is `o` metres left of its middle, looking out along it.
  const arms = j.arms.map(({ e, atStart }) => {
    const cut = atStart ? e.cutA : e.len - e.cutB, { p, dir } = at(e.pts, e.cum, cut), d = atStart ? dir : scale(dir, -1);
    return { s: e.spec, d, p, at: (o: number): P => add(p, scale(perp(d), o)), up: !!e.deck };
  });
  const big = (k: number) => arms[k].s.rank >= 3;
  for (let k = 0; k < n; k++) {
    // The side of the junction from one road to the next: an edge line along it if it carries on one of them.
    const m = (k + 1) % n, a = j.poly[2 * k + 1], b = j.poly[2 * m], L = dist(a, b);
    if (L > 1) {
      const u = norm(sub(b, a)), along = (big(k) && -dot(u, arms[k].d) > 0.9) || (big(m) && dot(u, arms[m].d) > 0.9);
      if (along) {
        const o = scale(perp(u), dot(perp(u), sub(j.center, a)) > 0 ? 0.35 : -0.35);
        stroke(add(a, o), add(b, o), 0.15, WHITE);
      }
    }
    // Two roads parting (the ramp and a slip road): two lines from the nose back to a point, hatched between.
    const c = dot(arms[k].d, arms[m].d);
    if (n > 2 && L < 4 && c > 0.8 && c < 0.9995 && (arms[k].up || arms[m].up) && Math.min(arms[k].s.rank, arms[m].s.rank) >= 1) {
      const back = scale(norm(add(arms[k].d, arms[m].d)), -1), mid = scale(add(a, b), 0.5), side = perp(back);
      const len = Math.min(9, dist(mid, j.center) * 0.7), half = 0.65;
      if (len < 3) continue;
      const tip = add(mid, scale(back, len)), on = (f: number, sd: number) => add(add(mid, scale(back, len * f)), scale(side, sd * half * (1 - f)));
      for (const sd of [1, -1]) stroke(on(0, sd), tip, 0.15, WHITE);
      for (let f = 0.02; f < 0.75; f += 1.5 / len) quad(on(f, 1), on(f + 0.5 / len, 1), on(f + 0.5 / len, -1), on(f, -1), WHITE);
    }
  }
  // The straightest way through between a ramp and the road facing it.
  let best: [number, number] | null = null, far = -Math.cos((25 * Math.PI) / 180);
  arms.forEach((r, k) => arms.forEach((q, m) => {
    if (m === k || !r.up || r.s.rank < 2 || q.s.rank < 2) return;
    // (Of two alike, the wider road.)
    const c = dot(r.d, q.d) - 0.01 * Math.min(r.s.lanesTotal, q.s.lanesTotal);
    if (c < far) { far = c; best = [m, k]; }
  }));
  if (!best) return;
  const [A, R] = [arms[best[0]], arms[best[1]]], len = dist(A.p, R.p);
  if (len < 5) return;
  const from = separators(A.s), to = separators(R.s);
  to.forEach(([o, color], i) => {
    // The same line on the road before it, or as far across it.
    const same = from.length === to.length ? from[i][0] : (o * A.s.halfW) / R.s.halfW;
    const a = A.at(-same), b = R.at(o), h = dist(a, b);
    const curve = (t: number): P => {
      const t2 = t * t, t3 = t2 * t;
      return add(add(scale(a, 2 * t3 - 3 * t2 + 1), scale(A.d, -h * (t3 - 2 * t2 + t))), add(scale(b, 3 * t2 - 2 * t3), scale(R.d, h * (t3 - t2))));
    };
    for (let d = 2; d < h - 1; d += 9) {
      const p = curve(d / h), q = curve(Math.min(1, (d + 3) / h));
      if (pointInPoly(p, j.poly) && pointInPoly(q, j.poly)) stroke(p, q, 0.12, color);
    }
  });
}

/** Concrete central divider with Delhi's black-and-yellow paint (collides). */
function emitDivider(world: TileWorld, e: Edge, d0: number, d1: number) {
  // (Room to cross over where other decks join; none is needed where one deck just runs on into the next.)
  const gap = (k: 0 | 1) => (e.deck?.joint[k] ? (e.deck.fork[k] ? 9 : 0) : 3);
  const a0 = d0 + gap(0), a1 = d1 - gap(1);
  if (a1 - a0 < 2) return;
  const n = Math.ceil((a1 - a0) / 30);
  for (let k = 0; k < n; k++) {
    const a = a0 + ((a1 - a0) * k) / n, b = a0 + ((a1 - a0) * (k + 1)) / n;
    const part = slice(e.pts, e.elev, e.cum, a, b);
    const mid = at(e.pts, e.cum, (a + b) / 2).p;
    const t = world.tileAt(mid[0], mid[1]);
    const cum = cumulative(part.pts).map((v) => v + a);
    const top = 0.4;
    const L0 = roadLine(e, a, b, 0.3, ROAD_Y), L1 = roadLine(e, a, b, 0.3, ROAD_Y + top);
    const R0 = roadLine(e, a, b, -0.3, ROAD_Y), R1 = roadLine(e, a, b, -0.3, ROAD_Y + top);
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
  const good = upkeep.good(e), band = Math.min(good ? 0.5 : 0.9, s.halfW * 0.3);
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
  for (let d = d0 + 4 + rnd() * 20; d < d1 - 3; d += (14 + rnd() * 30) * (good ? 3 : 1)) {
    // (A kept road: a manhole or a drip of oil, hardly ever a patch.)
    const r0 = rnd(), r = good && r0 > 0.34 ? 0.62 + r0 * 0.38 : r0;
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
  for (const [side, w, cA, cB] of footStrips(net, e)) {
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

/** A road's footpaths: side, width, and how far from each end they stop. Near a ramp, not across its mouth nor any other road there. */
function footStrips(net: RoadNet, e: Edge) {
  const s = e.spec, all: [1 | -1, number, number, number][] = [[1, s.swL, e.swCutA[0], e.swCutB[0]], [-1, s.swR, e.swCutA[1], e.swCutB[1]]];
  let near = false;
  for (let d = 0; !near && d < e.len + 16; d += 16) net.decks.forEachNear(at(e.pts, e.cum, d).p, 30, () => (near = true));
  if (!near) return all;
  return all.flatMap(([side, w, cA, cB]): typeof all => {
    const d0 = cA, d1 = e.len - cB, n = Math.ceil(d1 - d0), out: typeof all = [];
    if (w <= 0 || n < 1) return [];
    let from = -1;
    for (let k = 0; k <= n; k++) {
      const d = d0 + ((d1 - d0) * k) / n, { p, dir } = at(e.pts, e.cum, d), q = scale(perp(dir), side);
      const shut = [0.1, w / 2, w].some((o) => {
        const r = add(p, scale(q, s.halfW + o));
        let hit = !!deckAt(net, r, 0, e);
        carriagewaysNear(net, r, 0, (g, gap, y) => { if (g !== e && gap < -0.4 && y < 0.3) hit = true; });
        return hit;
      });
      if (from < 0 && !shut) from = k;
      if (from >= 0 && (shut || k === n)) {
        const a = d0 + ((d1 - d0) * from) / n, to = shut ? k - 1 : k, b = d0 + ((d1 - d0) * to) / n;
        out.push([side, w, from ? Math.max(a, 1) : cA, to < n ? Math.max(e.len - b, 1) : cB]);
        from = -1;
      }
    }
    return out;
  });
}

/** Footpath extras placed, for the build log. */
export const footStats = { bollards: 0 };

/** Parapet height and thickness, and the depth of a deck (m). */
const WALL_H = 0.9, WALL_T = 0.25, DECK_T = 1;
/** Lower than this, a ramp stands on solid sides down to the ground; higher, it is open under its deck. */
const SOLID_BELOW = 2.8;
/** The parapets start where a ramp is this far up. */
const WALL_FROM = 0.25;
/** Each end of a parapet is painted yellow and black for this far (m). */
const WALL_PAINT = 3.6;

/** A raised road: its surface, underside, sides, parapets, lines and piers. */
function emitDeck(world: TileWorld, net: RoadNet, e: Edge) {
  const s = e.spec, k = e.deck!;
  // (On the ground, the junction polygon reaches to the cut-back.)
  const d0 = k.joint[0] ? 0 : e.cutA, d1 = e.len - (k.joint[1] ? 0 : e.cutB);
  if (d1 - d0 < 0.1) return;
  const us = 1 / 8, n = Math.max(1, Math.ceil((d1 - d0) / 40));
  const walls: Wall[] = [];
  /** Where a tight bend leans the deck over, a wall on the low side gets this much taller: its height counts from the middle of the road there. */
  const lean = (q: ReturnType<typeof sections>[number], side: 1 | -1) => { const by = q.c - (side > 0 ? q.l : q.r); return Math.max(0, Math.min(by, (by - 0.33) * 15)); };
  for (let c = 0; c < n; c++) {
    const sec = sections(e, d0 + ((d1 - d0) * c) / n, d0 + ((d1 - d0) * (c + 1)) / n);
    // (A piece that reaches over the map's edge goes to a tile on this side of it: the others aren't written.)
    const mids = [at(e.pts, e.cum, (sec[0].d + sec[sec.length - 1].d) / 2).p, ...sec.map((q) => q.p)], mid = mids.find((q) => isWritten(world, q)) ?? mids[0];
    const t = world.tileAt(mid[0], mid[1]);
    const L = sec.map((q): V3 => [q.L[0], q.l + ROAD_Y, q.L[1]]), R = sec.map((q): V3 => [q.R[0], q.r + ROAD_Y, q.R[1]]);
    const uv = (x: number) => sec.map((q): [number, number] => [x, q.d * us]);
    world.strip(t, L, R, uv(0), uv(s.halfW * 2 * us), { mat: s.sandstone ? MAT.sandstonePave : MAT.asphalt, color: surface(e), collide: SURF.asphalt });
    // Down to the ground where it is low, a deck's depth elsewhere.
    const foot = (p: V3): V3 => [p[0], p[1] < SOLID_BELOW ? -0.05 : p[1] - DECK_T, p[2]];
    const z: [number, number] = [0, 0];
    for (let i = 0; i < sec.length - 1; i++) {
      if (Math.max(sec[i].c, sec[i + 1].c) < 0.05) continue;
      const a = [L[i], R[i], R[i + 1], L[i + 1]].map(foot);
      if (a.some((p) => p[1] > 0)) world.face(t, a, [z, z, z, z], { mat: MAT.concrete, normal: [0, -1, 0] });
      for (const [edge, side] of [[L, 1], [R, -1]] as const) walls.push(...deckSide(world, t, net, e, edge[i], edge[i + 1], side, foot, lean(sec[i], side), lean(sec[i + 1], side)));
    }
  }
  // A deck that ends in mid-air (where the survey stops) is closed off.
  for (const k01 of [0, 1] as const) if (k.end[k01]) {
    const [q] = sections(e, k01 ? e.len - 0.01 : 0, k01 ? e.len : 0.01), l: V3 = [q.L[0], q.l + ROAD_Y, q.L[1]], r: V3 = [q.R[0], q.r + ROAD_Y, q.R[1]];
    walls.push(...deckSide(world, world.tileAt(q.p[0], q.p[1]), net, e, k01 ? r : l, k01 ? l : r, -1, (p) => [p[0], p[1] - DECK_T, p[2]]));
  }
  for (const w of walls) emitParapet(world, w, walls);
  if (!s.sandstone) {
    emitMarkings(world, e, d0, d1, net);
    // Expansion joints: a strip of black rubber across, one span apart.
    if (upkeep.good(e)) for (let d = d0 + 15; d < d1 - 8; d += 30) if (elevAt(e, d) > 1.5) line(world, e, d, d + 0.24, 0, s.halfW * 2 - 0.1, [0.045, 0.045, 0.047]);
    // Dust along the edges of its foot, as on the roads around it.
    const sec = sections(e, d0, d1), band = Math.min(0.9, s.halfW * 0.3) / (2 * s.halfW);
    for (let i = 0; i < sec.length - 1; i++) {
      const q = sec[i], r = sec[i + 1];
      if (Math.max(q.c, r.c) > 0.8) continue;
      const on = (x: typeof q, f: number): V3 => [x.L[0] + (x.R[0] - x.L[0]) * f, x.l + (x.r - x.l) * f + ROAD_Y + 0.008, x.L[1] + (x.R[1] - x.L[1]) * f];
      const t = world.tileAt((q.p[0] + r.p[0]) / 2, (q.p[1] + r.p[1]) / 2);
      for (const [f, g, u, w] of [[0, band, 0.002, 0.248], [1 - band, 1, 0.248, 0.002]])
        world.strip(t, [on(q, f), on(r, f)], [on(q, g), on(r, g)], [[u, q.d / 4], [u, r.d / 4]], [[w, q.d / 4], [w, r.d / 4]], { mat: MAT.grime });
    }
  }
  emitPillars(world, net, e, d0, d1);
}

/** Is the tile at a point one the map keeps (see TileWorld.write)? */
function isWritten(world: TileWorld, p: P) {
  const ix = Math.floor((p[0] - world.originX) / world.size), iz = Math.floor((p[1] - world.originZ) / world.size), [s, n, e, w] = world.extraRows;
  return ix >= -e && iz >= -s && ix < world.nx + w && iz < world.nz + n;
}

/** A straight piece of parapet along a deck's edge from p to q; its normal looks off the deck. An end that shows is a cap. */
interface Wall { t: ReturnType<TileWorld['tileAt']>; p: V3; q: V3; n: V3; side: 1 | -1; capA: boolean; capB: boolean; hp: number; hq: number }

/** One side of a deck from a to b: the fascia, and (returned) the parapet wherever no other deck lies beyond it. */
function deckSide(world: TileWorld, t: ReturnType<TileWorld['tileAt']>, net: RoadNet, e: Edge, a: V3, b: V3, side: 1 | -1, foot: (p: V3) => V3, moreA = 0, moreB = 0): Wall[] {
  const dx = b[0] - a[0], dz = b[2] - a[2], len = Math.hypot(dx, dz), out: Wall[] = [];
  if (len < 0.01) return out;
  const n: V3 = [(-dz / len) * side, 0, (dx / len) * side];
  const lerp = (f: number): V3 => [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f];
  /** Is there more deck just past the edge here? */
  const joined = (f: number) => {
    const q = lerp(f);
    return !!openDeck.at?.(q) || !!deckAt(net, [q[0] + n[0] * 0.04, q[2] + n[2] * 0.04], q[1] - ROAD_Y, e);
  };
  // Cut exactly where that changes, so two walls meeting at a joint end on the same spot.
  const cuts = Math.max(1, Math.ceil(len / 0.4)), runs: [number, number, boolean, boolean][] = [];
  const f0 = (k: number) => Math.min(0.9999, Math.max(0.0001, k / cuts));
  let was = joined(f0(0)), from = 0, opened = false;
  for (let k = 1; k <= cuts; k++) {
    const now = joined(f0(k));
    if (now === was) continue;
    let lo = f0(k - 1), hi = f0(k);
    for (let i = 0; i < 12; i++) {
      const m = (lo + hi) / 2;
      if (joined(m) === was) lo = m;
      else hi = m;
    }
    if (!was) runs.push([from, hi, opened, true]);
    else parapetGaps.m += (hi - from) * len;
    from = hi;
    opened = true;
    was = now;
  }
  if (!was) runs.push([from, 1, opened, false]);
  else parapetGaps.m += (1 - from) * len;
  for (const [k0, k1, openA, openB] of runs) {
    let p = lerp(k0), q = lerp(k1);
    const w = (k1 - k0) * len, tall = (v: V3) => WALL_H + moreA + (moreB - moreA) * (Math.hypot(v[0] - a[0], v[2] - a[2]) / len);
    if (w < 0.02) continue;
    // (Solid down a low ramp's side, so nothing drives in under it.)
    const low = Math.min(p[1], q[1]) < SOLID_BELOW;
    world.face(t, [foot(p), foot(q), q, p], [[0, 0], [w / 4, 0], [w / 4, 0.3], [0, 0.3]], { mat: MAT.concrete, normal: n, ...(low ? { collide: SURF.kerb } : {}) });
    const hp = p[1] - ROAD_Y, hq = q[1] - ROAD_Y;
    let capA = openA, capB = openB;
    if (hp < WALL_FROM && hq < WALL_FROM) continue;
    // The end of the parapet, down on the ramp.
    if (hp < WALL_FROM) { p = lerp(k0 + ((k1 - k0) * (WALL_FROM - hp)) / (hq - hp)); capA = true; }
    else if (hq < WALL_FROM) { q = lerp(k1 - ((k1 - k0) * (WALL_FROM - hq)) / (hp - hq)); capB = true; }
    out.push({ t, p, q, n, side, capA, capB, hp: tall(p), hq: tall(q) });
  }
  return out;
}

/** A piece of parapet: concrete, but yellow and black near an end of the wall (its own or a neighbouring piece's). */
function emitParapet(world: TileWorld, { t, p, q, n, side, capA, capB, hp, hq }: Wall, all: Wall[]) {
  const dx = q[0] - p[0], dz = q[2] - p[2], w = Math.hypot(dx, dz) || 1, dir: V3 = [dx / w, 0, dz / w];
  const up = (v: V3, h: number): V3 => [v[0], v[1] + h, v[2]], inw = (v: V3): V3 => [v[0] - n[0] * WALL_T, v[1], v[2] - n[2] * WALL_T];
  const lerp = (f: number): V3 => [p[0] + dx * f, p[1] + (q[1] - p[1]) * f, p[2] + dz * f];
  // The stretch of this piece within WALL_PAINT of a wall's end, for each such end.
  const ends: { from: number; to: number; e: V3 }[] = [];
  for (const o of all) for (const [cap, e] of [[o.capA, o.p], [o.capB, o.q]] as const) {
    if (!cap || o.side !== side) continue;
    const s = (e[0] - p[0]) * dir[0] + (e[2] - p[2]) * dir[2], off2 = (e[0] - p[0]) ** 2 + (e[2] - p[2]) ** 2 - s * s;
    if (off2 > 1) continue;
    const from = Math.max(0, (s - WALL_PAINT) / w), to = Math.min(1, (s + WALL_PAINT) / w);
    if (to - from > 0.01) ends.push({ from, to, e });
  }
  ends.sort((a, b) => a.from - b.from);
  const parts: { a: number; b: number; e: V3 | null }[] = [];
  let done = 0;
  for (const { from, to, e } of ends) {
    if (to <= done + 0.01) continue;
    if (from > done + 0.01) parts.push({ a: done, b: from, e: null });
    parts.push({ a: Math.max(done, from), b: to, e });
    done = to;
  }
  if (done < 0.99) parts.push({ a: done, b: 1, e: null });
  else if (parts.length) parts[parts.length - 1].b = 1;
  const [v0, v1] = KERB_V.painted;
  for (const { a, b, e } of parts) {
    const P0 = lerp(a), P1 = lerp(b), I0 = inw(P0), I1 = inw(P1), l = (b - a) * w, h0 = hp + (hq - hp) * a, h1 = hp + (hq - hp) * b;
    // (One yellow and one black block to the metre, counted from the wall's end.)
    const u = (v: V3) => (e ? Math.hypot(v[0] - e[0], v[2] - e[2]) : 0);
    const uv: [number, number][] = e ? [[u(P0), v0], [u(P1), v0], [u(P1), v1], [u(P0), v1]] : [[0, 0], [l / 4, 0], [l / 4, 0.3], [0, 0.3]];
    const mat = e ? MAT.kerb : MAT.concrete;
    world.face(t, [P0, P1, up(P1, h1), up(P0, h0)], uv, { mat, normal: n });
    world.face(t, [I0, I1, up(I1, h1), up(I0, h0)], uv, { mat, normal: [-n[0], 0, -n[2]] });
    world.face(t, [up(P0, h0), up(P1, h1), up(I1, h1), up(I0, h0)], e ? uv.map(([x], i) => [x, i < 2 ? v1 - 0.08 : v1]) : uv, { mat, normal: [0, 1, 0] });
  }
  // The solid wall is one piece whatever its paint.
  const solid = (v: V3[], nn: V3) => {
    const g = (v[1][2] - v[0][2]) * nn[0] - (v[1][0] - v[0][0]) * nn[2];
    world.solid(t, g > 0 ? [...v].reverse() : v, SURF.kerb);
  };
  const pi = inw(p), qi = inw(q);
  solid([p, q, up(q, hq), up(p, hp)], n);
  solid([pi, qi, up(qi, hq), up(pi, hp)], [-n[0], 0, -n[2]]);
  for (const [cap, c, ci, sd, h] of [[capA, p, pi, -1, hp], [capB, q, qi, 1, hq]] as const) if (cap)
    world.face(t, [c, ci, up(ci, h), up(c, h)], [[0.02, v0], [0.98, v0], [0.98, v1], [0.02, v1]], { mat: MAT.kerb, collide: SURF.kerb, normal: [dir[0] * sd, 0, dir[2] * sd] });
}

/**
 * Vinay Marg dips under the railway in life; the map leaves that tunnel out, so its two carriageways
 * break off at the tracks. A painted block across each of the four ends (by OSM node, with how far
 * past the end its middle stands) keeps cars off the rails. It lies along the tracks, clear of the trains.
 */
const STOP_BLOCKS = new Map([[314505986, 2.2], [309858910, 1.25], [267193324, 3.6], [314505985, 3.6]]);
const STOP_ALONG: P = [0.9965, 0.0841];
function emitStopBlock(world: TileWorld, e: Edge, atStart: boolean) {
  const past = STOP_BLOCKS.get(atStart ? e.a : e.b);
  if (past === undefined) return;
  const { p, dir } = at(e.pts, e.cum, atStart ? 0 : e.len), k = atStart ? -1 : 1, out: P = [dir[0] * k, dir[1] * k];
  // As wide as the carriageway, measured across it.
  const half = e.spec.halfW / Math.abs(dot(STOP_ALONG, perp(out)));
  const c: P = [p[0] + out[0] * past, p[1] + out[1] * past], y = ROAD_Y - 0.03;
  const v = (d: number): V3 => [c[0] + STOP_ALONG[0] * d, y, c[1] + STOP_ALONG[1] * d];
  const face = dot(perp(STOP_ALONG), out) > 0 ? perp(STOP_ALONG) : perp(perp(perp(STOP_ALONG)));
  const base = { t: world.tileAt(c[0], c[1]), n: [face[0], 0, face[1]] as V3, side: 1 as const, hp: 0.55, hq: 0.55 };
  const walls: Wall[] = [{ ...base, p: v(-half), q: v(0), capA: true, capB: false }, { ...base, p: v(0), q: v(half), capA: false, capB: true }];
  // (Counted as ending in the middle too, so the paint runs right across.)
  for (const w of walls) emitParapet(world, w, walls.map((o) => ({ ...o, capA: true, capB: true })));
}

/** Decks side by side with paving between them (an airport terminal's kerb) have no walls between them. */
export const openDeck: { at: ((q: V3) => boolean) | null } = { at: null };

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
