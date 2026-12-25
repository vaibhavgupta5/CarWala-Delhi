import { type P, add, sub, scale, dot, norm, perp, dist, at, mulberry32, pointInPoly } from './geo.ts';
import { MAT, PROP, SURF, type TileWorld, type V3, type RGB, type Tile } from './mesh.ts';
import { ROAD_Y, carriagewaysNear, type RoadNet, type Edge, type OsmWay } from './roads.ts';
import type { Occupancy } from './buildings.ts';

/**
 * What Delhi's roundabouts and junctions have besides asphalt.
 *
 * Roundabouts (OSM junction=roundabout): a raised island inside the ring's inner footpath, its low
 * wall painted in black-and-yellow kerb stones (red sandstone on the big Lutyens' circles), a lawn
 * on top behind a low iron railing and a clipped hedge, flower beds and trees, and in the middle a
 * fountain (big ones), a statue on a sandstone plinth (middling) or a planter (small ones).
 *
 * Junctions (3+ arms): stop lines and lane arrows on the approaches, traffic signals at the left
 * kerb of each approach of the main crossings (opposite approaches show the same phase), a traffic
 * police booth with its umbrella on one corner of the big ones, green direction boards before them
 * (the cross roads' names; their faces are painted at runtime from the manifest, see DelhiWorld),
 * and a chai stall on the odd corner.
 */

export interface Island {
  c: P;
  /** Island outline (inside the ring's inner footpath), counter-clockwise. */
  poly: P[];
  /** Mean and least radius of the outline. */
  r: number;
  rMin: number;
  ring: Set<Edge>;
  /** OSM nodes on the ring (its junctions are dressed as a roundabout, not a crossing). */
  nodes: Set<number>;
}

/** Island wall height above the ground. */
const ISLAND_H = 0.45;

/** Edge clearance at q: metres from q to the nearest carriageway or footpath (negative inside). */
function clearance(net: RoadNet, q: P, r = 16) {
  let best = Infinity;
  net.grid.forEachNear(q, r, (d, e, a, b) => {
    const s = (b[0] - a[0]) * (q[1] - a[1]) - (b[1] - a[1]) * (q[0] - a[0]);
    const sw = s > 0 ? e.spec.swL : e.spec.swR;
    best = Math.min(best, d - e.spec.halfW - sw);
  });
  return best;
}

export function findRoundabouts(ways: OsmWay[], net: RoadNet, occ: Occupancy): Island[] {
  const rb = ways.filter((w) => (w.tags.junction === 'roundabout' || w.tags.junction === 'circular') && w.tags.highway);
  // Connected sets of roundabout ways (a ring is often split into several).
  const parent = rb.map((_, i) => i);
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  const byNode = new Map<number, number>();
  rb.forEach((w, i) => {
    for (const n of w.nodes) {
      const j = byNode.get(n);
      if (j === undefined) byNode.set(n, i);
      else parent[find(i)] = find(j);
    }
  });
  const comps = new Map<number, OsmWay[]>();
  rb.forEach((w, i) => {
    const k = find(i);
    if (!comps.has(k)) comps.set(k, []);
    comps.get(k)!.push(w);
  });
  const out: Island[] = [];
  for (const list of comps.values()) {
    // Closed: every way end meets another way end (or itself).
    const ends = new Map<number, number>();
    for (const w of list) for (const n of [w.nodes[0], w.nodes[w.nodes.length - 1]]) ends.set(n, (ends.get(n) ?? 0) + 1);
    if ([...ends.values()].some((v) => v % 2)) continue;
    const ids = new Set(list.map((w) => w.id));
    const ring = new Set(net.edges.filter((e) => ids.has(e.wayId)));
    if (!ring.size || [...ring].some((e) => e.elev.some((v) => v > 0.3))) continue;
    // Centre: the mean of points every 2 m round the ring.
    let sx = 0, sz = 0, n = 0;
    for (const e of ring)
      for (let d = 0; d < e.len; d += 2) {
        const { p } = at(e.pts, e.cum, d);
        sx += p[0];
        sz += p[1];
        n++;
      }
    if (!n) continue;
    const c: P = [sx / n, sz / n];
    if (clearance(net, c, 80) < 2.5) continue;
    // March out along rays until the ring's inner footpath (or any road) is near.
    let maxR = 0, minR = Infinity;
    for (const e of ring)
      for (let d = 0; d < e.len; d += 2) {
        const rr = dist(at(e.pts, e.cum, d).p, c);
        maxR = Math.max(maxR, rr);
        minR = Math.min(minR, rr);
      }
    if (maxR > 75) continue;
    // Rays start a little inside the ring's inner footpath at its nearest.
    const t0 = Math.max(0, minR - 16);
    if (t0 > 0 && clearance(net, c, 4) < 0.3) continue;
    const N = Math.max(20, Math.min(72, Math.round((2 * Math.PI * maxR) / 2.5)));
    const radii: number[] = [];
    for (let k = 0; k < N; k++) {
      const a = (k / N) * Math.PI * 2, u: P = [Math.cos(a), Math.sin(a)];
      let t = t0;
      while (t > 0 && clearance(net, add(c, scale(u, t))) <= 0.3) t = Math.max(0, t - 4);
      while (t < maxR + 2 && clearance(net, add(c, scale(u, t + 1))) > 0.3) t += 1;
      while (t < maxR + 2 && clearance(net, add(c, scale(u, t + 0.25))) > 0.3) t += 0.25;
      radii.push(t);
    }
    // No spikes out through a gap (where a road leaves the ring).
    const sm = radii.map((r, k) => Math.min(r, radii[(k + 1) % N] + 1.5, radii[(k + N - 1) % N] + 1.5));
    const rMin = Math.min(...sm), r = sm.reduce((s, v) => s + v, 0) / N;
    if (rMin < 2 || r > 62) continue;
    const poly = sm.map((rr, k) => add(c, scale([Math.cos((k / N) * Math.PI * 2), Math.sin((k / N) * Math.PI * 2)], rr)) as P);
    const nodes = new Set<number>();
    for (const w of list) for (const nd of w.nodes) nodes.add(nd);
    occ.markPoly(poly, 0);
    out.push({ c, poly, r, rMin, ring, nodes });
  }
  return out;
}

const HEDGE: RGB[] = [[0.2, 0.36, 0.14], [0.17, 0.32, 0.12], [0.23, 0.4, 0.16]];
/** Bougainvillea magenta, marigold, canna red, white jasmine, ixora orange. */
const FLOWERS: RGB[] = [[0.86, 0.2, 0.55], [0.98, 0.62, 0.12], [0.85, 0.16, 0.14], [0.95, 0.93, 0.85], [0.96, 0.42, 0.16]];
const BRONZE: RGB = [0.52, 0.36, 0.2];
const RAIL: RGB = [0.1, 0.22, 0.14];

/** A thin bar (four sides and a top) between two points, w wide and h deep, on `mat`. */
export function bar(world: TileWorld, t: Tile, a: V3, b: V3, w: number, h: number, mat: number, color: RGB, collide?: number) {
  const dx = b[0] - a[0], dz = b[2] - a[2], L = Math.hypot(dx, dz);
  const vertical = L < 1e-3;
  const along: P = vertical ? [1, 0] : [dx / L, dz / L];
  const side: P = perp(along);
  const hw = w / 2;
  if (vertical) {
    // A post: a box from a up to b.
    const ring: P[] = [[a[0] - hw, a[2] - hw], [a[0] + hw, a[2] - hw], [a[0] + hw, a[2] + hw], [a[0] - hw, a[2] + hw]];
    for (let i = 0; i < 4; i++) {
      const p = ring[i], q = ring[(i + 1) % 4];
      const o = norm([q[1] - p[1], -(q[0] - p[0])]);
      world.wall(t, p, q, a[1], b[1], o, { mat, color, collide });
    }
    world.flat(t, ring, b[1], { mat, color });
    return;
  }
  const off = (p: V3, s: number, y: number): V3 => [p[0] + side[0] * s, p[1] + y, p[2] + side[1] * s];
  const quads: [V3, V3, V3, V3, V3][] = [
    [off(a, hw, -h / 2), off(b, hw, -h / 2), off(b, hw, h / 2), off(a, hw, h / 2), [side[0], 0, side[1]]],
    [off(a, -hw, -h / 2), off(b, -hw, -h / 2), off(b, -hw, h / 2), off(a, -hw, h / 2), [-side[0], 0, -side[1]]],
    [off(a, -hw, h / 2), off(b, -hw, h / 2), off(b, hw, h / 2), off(a, hw, h / 2), [0, 1, 0]],
  ];
  for (const [p, q, r, s, nrm] of quads) world.face(t, [p, q, r, s], [[0, 0], [1, 0], [1, 1], [0, 1]], { mat, color, normal: nrm, collide });
}

/**
 * Low railing round a closed ring: two flat rails and posts every 2.4 m, each a thin sheet facing
 * out and in (a dozen triangles a metre and a half rather than boxes).
 */
function railing(world: TileWorld, t: Tile, ring: P[], y: number) {
  const sheet = (a: P, b: P, y0: number, y1: number) => {
    const L = dist(a, b);
    if (L < 1e-3) return;
    const o = norm([b[1] - a[1], -(b[0] - a[0])]);
    world.wall(t, a, b, y0, y1, o, { mat: MAT.steel, color: RAIL });
    world.wall(t, b, a, y0, y1, [-o[0], -o[1]], { mat: MAT.steel, color: RAIL });
  };
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i], b = ring[(i + 1) % ring.length];
    sheet(a, b, y + 0.68, y + 0.75);
    sheet(a, b, y + 0.28, y + 0.32);
  }
  for (const { p, dir } of around(ring, 2.4)) sheet(add(p, scale(dir, -0.03)), add(p, scale(dir, 0.03)), y, y + 0.75);
}

/** Ring of points `inset` m inside the island outline (towards its centre). */
function inset(isl: Island, d: number): P[] {
  return isl.poly.map((p) => {
    const v = sub(p, isl.c), l = Math.hypot(v[0], v[1]) || 1;
    return add(isl.c, scale(v, Math.max(0, l - d) / l));
  });
}

/** Points every `step` m round a closed ring. */
function around(ring: P[], step: number, phase = 0): { p: P; dir: P }[] {
  const out: { p: P; dir: P }[] = [];
  let carry = phase;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i], b = ring[(i + 1) % ring.length];
    const L = dist(a, b);
    if (L < 1e-6) continue;
    const dir = scale(sub(b, a), 1 / L);
    let d = carry;
    for (; d < L; d += step) out.push({ p: add(a, scale(dir, d)), dir });
    carry = d - L;
  }
  return out;
}

export function emitIslands(world: TileWorld, islands: Island[], blocked: (p: P) => boolean) {
  const stats = { islands: 0, fountains: 0, statues: 0, planters: 0, shrubs: 0, trees: 0 };
  for (const isl of islands) {
    const rnd = mulberry32(Math.round(isl.c[0] * 31 + isl.c[1] * 17) | 0);
    const t = world.tileAt(isl.c[0], isl.c[1]);
    const H = ISLAND_H;
    const stone = isl.r >= 14;
    // The wall: painted kerb stones, or red sandstone on the big circles.
    let u = 0;
    for (let i = 0; i < isl.poly.length; i++) {
      const a = isl.poly[i], b = isl.poly[(i + 1) % isl.poly.length];
      const L = dist(a, b);
      if (L < 1e-3) continue;
      const o = norm([b[1] - a[1], -(b[0] - a[0])]);
      if (stone) world.wall(t, a, b, 0, H, o, { mat: MAT.redstone, collide: SURF.kerb, u0: u / 4, uScale: 1 / 4, v0: 0, vScale: 1 / 4 });
      else world.wall(t, a, b, 0, H, o, { mat: MAT.kerb, collide: SURF.kerb, u0: u, uScale: 1, v0: 0.01, vScale: 0.3 / H });
      u += L;
    }
    if (stone) {
      // Sandstone coping, 0.35 m wide.
      const inner = inset(isl, 0.35);
      for (let i = 0; i < isl.poly.length; i++) {
        const j = (i + 1) % isl.poly.length;
        world.face(t, [[isl.poly[i][0], H + 0.04, isl.poly[i][1]], [isl.poly[j][0], H + 0.04, isl.poly[j][1]], [inner[j][0], H + 0.04, inner[j][1]], [inner[i][0], H + 0.04, inner[i][1]]],
          [[0, 0], [1, 0], [1, 0.1], [0, 0.1]], { mat: MAT.redstone, normal: [0, 1, 0], color: [1.1, 1.05, 1] });
        const o = norm([isl.poly[j][1] - isl.poly[i][1], -(isl.poly[j][0] - isl.poly[i][0])]);
        world.wall(t, isl.poly[i], isl.poly[j], H, H + 0.04, o, { mat: MAT.redstone, v0: 0, vScale: 0.25 });
      }
      world.flat(t, inner, H, { mat: MAT.grass, uvScale: 1 / 6, collide: SURF.dirt });
    } else world.flat(t, isl.poly, H, { mat: MAT.grass, uvScale: 1 / 6, collide: SURF.dirt });
    // Low iron railing just inside the wall (not on the little ones).
    if (isl.r >= 5) railing(world, t, inset(isl, stone ? 0.55 : 0.25).filter((_, k) => k % 2 === 0), H);
    // Clipped hedge round the inside, then a flower bed.
    const hedgeIn = isl.r >= 5 ? 1.1 : 0.6;
    const hedgeStep = 1.05;
    for (const { p, dir } of around(inset(isl, hedgeIn), hedgeStep, rnd())) {
      const s = 0.85 + rnd() * 0.2;
      world.prop(t, PROP.shrub, p[0], H, p[1], Math.atan2(dir[0], dir[1]) + rnd() * 0.4, s * 1.25, s * (isl.r >= 5 ? 0.95 : 0.7), s, HEDGE[Math.floor(rnd() * HEDGE.length)]);
      stats.shrubs++;
    }
    if (isl.r >= 9) {
      const col = FLOWERS[Math.floor(rnd() * FLOWERS.length)], col2 = FLOWERS[Math.floor(rnd() * FLOWERS.length)];
      let k = 0;
      for (const { p } of around(inset(isl, hedgeIn + 1.4), 1.3, rnd())) {
        world.prop(t, PROP.shrub, p[0], H, p[1], rnd() * 6.28, 0.75, 0.55, 0.75, k++ % 2 ? col : col2);
        stats.shrubs++;
      }
    }
    // The centrepiece.
    // (Big circles: a fountain or a statue; some are just lawn and trees, as most of Lutyens' are.)
    const R = isl.rMin;
    const pick = rnd();
    const kind = blocked(isl.c) ? 'none' : R >= 18 ? (pick < 0.45 ? 'fountain' : pick < 0.75 ? 'statue' : 'none') : R >= 7 ? (pick < 0.7 ? 'statue' : 'planter') : 'planter';
    const feature = kind === 'fountain' ? fountain(world, t, isl.c, H, Math.min(6.5, R * 0.3)) : kind === 'statue' ? statue(world, t, isl.c, H, rnd) : kind === 'planter' ? planter(world, t, isl.c, H, Math.min(2.2, R * 0.45), rnd) : 0;
    if (kind === 'fountain') stats.fountains++;
    else if (kind === 'statue') stats.statues++;
    else if (kind === 'planter') stats.planters++;
    // A ring of trees between the beds and the centrepiece.
    if (R >= 9) {
      const tr = Math.max(feature + 3, R * 0.62);
      if (tr < R - hedgeIn - 2) {
        const count = Math.max(3, Math.floor((2 * Math.PI * tr) / 10));
        const a0 = rnd() * 6.28;
        for (let k = 0; k < count; k++) {
          const a = a0 + (k / count) * Math.PI * 2;
          const p = add(isl.c, scale([Math.cos(a), Math.sin(a)], tr + (rnd() - 0.5) * 1.5)) as P;
          if (!pointInPoly(p, inset(isl, hedgeIn + 1)) || blocked(p)) continue;
          const s = 0.85 + rnd() * 0.45;
          world.prop(world.tileAt(p[0], p[1]), PROP.tree, p[0], H, p[1], rnd() * 6.28, s, s * (0.9 + rnd() * 0.3), s, [0.27 + rnd() * 0.08, 0.41 + rnd() * 0.06, 0.17]);
          stats.trees++;
        }
      }
    }
    stats.islands++;
  }
  return stats;
}

/** Tiered marble fountain in a round pool. Returns its radius. */
function fountain(world: TileWorld, t: Tile, c: P, y: number, rb: number) {
  // Pool wall (outside up, over the top, inside down), with a collider.
  world.lathe(t, c[0], c[1], [[rb, y], [rb, y + 0.55], [rb - 0.3, y + 0.6], [rb - 0.32, y + 0.35]], 28, { mat: MAT.marble, collide: SURF.kerb });
  const water: P[] = Array.from({ length: 32 }, (_, k) => add(c, scale([Math.cos((k / 32) * Math.PI * 2), Math.sin((k / 32) * Math.PI * 2)], rb - 0.3)) as P);
  world.flat(t, water, y + 0.42, { mat: MAT.water, uvScale: 1 / 4 });
  // Stem with two bowls and a finial; water in the bowls.
  world.lathe(t, c[0], c[1], [
    [0.6, y + 0.3], [0.45, y + 1.2], [0.35, y + 1.6], [1.6, y + 1.75], [1.75, y + 1.95], [1.5, y + 2.0], [0.3, y + 2.1],
    [0.25, y + 2.9], [0.9, y + 3.05], [1.0, y + 3.2], [0.8, y + 3.24], [0.16, y + 3.3], [0.12, y + 3.9], [0.22, y + 4.05], [0, y + 4.3],
  ], 14, { mat: MAT.marble });
  for (const [r, h] of [[1.5, 1.97], [0.82, 3.2]] as const) {
    const ring: P[] = Array.from({ length: 20 }, (_, k) => add(c, scale([Math.cos((k / 20) * Math.PI * 2), Math.sin((k / 20) * Math.PI * 2)], r)) as P);
    world.flat(t, ring, y + h, { mat: MAT.water, uvScale: 1 / 4 });
  }
  return rb;
}

/** A bronze figure on a red sandstone plinth. Returns its radius. */
function statue(world: TileWorld, t: Tile, c: P, y: number, rnd: () => number) {
  const yaw = rnd() * Math.PI * 2;
  world.box(t, [c[0], y + 0.15, c[1]], [1.6, 0.15, 1.6], yaw, { mat: MAT.redstone, collide: SURF.kerb, noBottom: true, uvScale: 1 / 4 });
  world.box(t, [c[0], y + 0.3 + 1.1, c[1]], [1.0, 1.1, 1.0], yaw, { mat: MAT.redstone, collide: SURF.kerb, noBottom: true, uvScale: 1 / 4 });
  world.box(t, [c[0], y + 2.6, c[1]], [1.15, 0.1, 1.15], yaw, { mat: MAT.marble, noBottom: true, uvScale: 1 / 4 });
  const top = y + 2.7;
  // Robed standing figure, a little larger than life (2.3 m).
  world.lathe(t, c[0], c[1], [[0.5, top], [0.48, top + 0.1], [0.38, top + 1.0], [0.3, top + 1.35], [0.34, top + 1.55], [0.36, top + 1.7], [0.22, top + 1.85], [0.09, top + 1.9]], 14, { mat: MAT.steel, color: BRONZE });
  world.lathe(t, c[0], c[1], [[0.09, top + 1.88], [0.13, top + 1.98], [0.14, top + 2.1], [0.12, top + 2.22], [0.06, top + 2.28], [0, top + 2.3]], 12, { mat: MAT.steel, color: BRONZE });
  // One arm raised forward (a stick or scroll in the hand).
  const fwd: P = [Math.sin(yaw), Math.cos(yaw)], side = perp(fwd);
  const sh: V3 = [c[0] + side[0] * 0.33, top + 1.62, c[1] + side[1] * 0.33];
  const hand: V3 = [sh[0] + fwd[0] * 0.55, top + 1.95, sh[2] + fwd[1] * 0.55];
  bar(world, t, sh, hand, 0.13, 0.13, MAT.steel, BRONZE);
  const sh2: V3 = [c[0] - side[0] * 0.33, top + 1.6, c[1] - side[1] * 0.33];
  bar(world, t, sh2, [sh2[0] + fwd[0] * 0.15, top + 1.05, sh2[2] + fwd[1] * 0.15], 0.12, 0.12, MAT.steel, BRONZE);
  return 1.6;
}

/** A round raised planter with a flowering shrub clump (and a small tree when there's room). */
function planter(world: TileWorld, t: Tile, c: P, y: number, r: number, rnd: () => number) {
  world.lathe(t, c[0], c[1], [[r, y], [r, y + 0.5], [r - 0.15, y + 0.55]], 24, { mat: MAT.concrete, color: [0.95, 0.9, 0.8], collide: SURF.kerb });
  const soil: P[] = Array.from({ length: 16 }, (_, k) => add(c, scale([Math.cos((k / 16) * Math.PI * 2), Math.sin((k / 16) * Math.PI * 2)], r - 0.15)) as P);
  world.flat(t, soil, y + 0.48, { mat: MAT.grass, uvScale: 1 / 3, color: [0.75, 0.65, 0.5] });
  const col = FLOWERS[Math.floor(rnd() * FLOWERS.length)];
  const n = Math.max(3, Math.round(r * 3));
  for (let k = 0; k < n; k++) {
    const a = (k / n) * Math.PI * 2;
    const p = add(c, scale([Math.cos(a), Math.sin(a)], r * 0.55));
    world.prop(t, PROP.shrub, p[0], y + 0.48, p[1], rnd() * 6.28, 0.8, 0.7, 0.8, k % 2 ? col : HEDGE[0]);
  }
  if (r >= 1.6) world.prop(t, PROP.tree, c[0], y + 0.48, c[1], rnd() * 6.28, 0.6, 0.7, 0.6, [0.3, 0.45, 0.2]);
  else world.prop(t, PROP.shrub, c[0], y + 0.48, c[1], 0, 1.1, 1.2, 1.1, col);
  return r;
}

// --- Junctions ----------------------------------------------------------------------------

export interface SignBoard {
  x: number;
  y: number;
  z: number;
  /** Facing (the board's front looks along +z turned by yaw). */
  yaw: number;
  /** Lines: [arrow, name]; arrow is 'L' (left), 'U' (ahead) or 'R'. */
  lines: [string, string][];
}

interface Arm {
  e: Edge;
  atStart: boolean;
  /** Unit direction away from the junction. */
  d: P;
  ang: number;
  cut: number;
}

const WHITE: RGB = [0.93, 0.93, 0.89];

/** Paint polygon (convex or fan from vertex 0) laid on the road at y. */
function paint(world: TileWorld, pts: P[], y: number, color: RGB = WHITE) {
  const c = pts[0];
  world.face(world.tileAt(c[0], c[1]), pts.map((p) => [p[0], y, p[1]] as V3), pts.map(() => [0, 0] as [number, number]), { mat: MAT.paint, color, normal: [0, 1, 0] });
}

/** Lane arrow at p pointing along f (5 m long). kind: 'U' ahead, 'L' ahead-or-left, 'R' ahead-or-right. */
function arrow(world: TileWorld, p: P, f: P, y: number, kind: 'U' | 'L' | 'R') {
  const s = scale(perp(f), -1); // left of travel
  const q = (along: number, lat: number): P => add(p, add(scale(f, along), scale(s, lat)));
  // Shaft and head.
  paint(world, [q(-2.5, -0.1), q(1.1, -0.1), q(1.1, 0.1), q(-2.5, 0.1)], y);
  paint(world, [q(2.5, 0), q(1.0, -0.45), q(1.0, 0.45)], y);
  if (kind !== 'U') {
    const k = kind === 'L' ? 1 : -1;
    paint(world, [q(-0.7, 0.1 * k), q(-0.2, 0.1 * k), q(0.25, 0.55 * k), q(-0.25, 0.55 * k)], y);
    paint(world, [q(0.15, 1.0 * k), q(-0.55, 0.42 * k), q(0.45, 0.32 * k)], y);
  }
}

export function emitJunctions(world: TileWorld, net: RoadNet, islands: Island[], buildings: (p: P) => boolean) {
  const stats = { stopLines: 0, arrows: 0, signals: 0, booths: 0, stalls: 0, signs: 0, giveWay: 0, inLane: 0 };
  const signs: SignBoard[] = [];
  const ringNodes = new Set<number>();
  const ringEdges = new Set<Edge>();
  for (const i of islands) {
    for (const n of i.nodes) ringNodes.add(n);
    for (const e of i.ring) ringEdges.add(e);
  }
  const incident = new Map<number, Arm[]>();
  for (const e of net.edges) {
    if (e.elev.some((v) => v > 0.3)) continue;
    for (const [n, atStart] of [[e.a, true], [e.b, false]] as const) {
      const c = net.nodePos.get(n);
      if (!c) continue;
      const probe = Math.min(4, e.len * 0.5);
      const p = atStart ? at(e.pts, e.cum, probe).p : at(e.pts, e.cum, e.len - probe).p;
      const d = norm(sub(p, c));
      if (!incident.has(n)) incident.set(n, []);
      incident.get(n)!.push({ e, atStart, d, ang: Math.atan2(d[1], d[0]), cut: atStart ? e.cutA : e.cutB });
    }
  }
  /** Is a post of height h at p clear of every carriageway (by 0.3 m) at its height? */
  const postOk = (p: P, y: number, h: number) => {
    let ok = true;
    carriagewaysNear(net, p, 0.35, (_e, _gap, ry) => {
      if (ry > y - 1.5 && ry < y + h + 1) ok = false;
    });
    return ok && !buildings(p);
  };
  /** Clear of carriageways by `gap` and of footpaths by `fp` (negative: may stand on one). */
  const spotOk = (p: P, r: number) => {
    let ok = true;
    carriagewaysNear(net, p, r, () => (ok = false));
    return ok && !buildings(p) && !islands.some((i) => pointInPoly(p, i.poly));
  };
  const booths: P[] = [], stalls: P[] = [];
  const signed = new Set<Edge>();
  for (const [n, arms] of incident) {
    if (arms.length < 2) continue;
    const c = net.nodePos.get(n)!;
    const yJ = (net.nodeElev.get(n) ?? 0) + ROAD_Y;
    if (yJ > 0.4) continue;
    arms.sort((a, b) => a.ang - b.ang);
    const rnd = mulberry32(n % 2147483647);
    const onRing = ringNodes.has(n);
    // A real junction: three or more arms, or two that aren't one road carrying on.
    if (arms.length < 3) continue;
    const major = arms.filter((a) => a.e.spec.rank >= 3 && a.e.len > 25).length;
    // Only a ramp's fork or merge, where no street crosses: nobody stops there (see quietEnds in roads.ts).
    const merge = arms.every((a) => a.e.bare?.[a.atStart ? 0 : 1]);
    const signalised = !merge && !onRing && major >= 2 && arms.some((a) => a.e.spec.rank >= 4 || a.e.spec.lanesTotal >= 3);
    for (let ai = 0; ai < arms.length; ai++) {
      const A = arms[ai], e = A.e, s = e.spec;
      if (ringEdges.has(e) || s.sandstone || s.rank < 2) continue;
      const avail = e.len - e.cutA - e.cutB;
      if (avail < 14) continue;
      // Traffic towards the junction keeps to its left. (perp(dir) points to the right of travel
      // along dir in world terms: +X is west, so the lanes on the left of travel along dir are at
      // negative lat; src/city/Traffic.ts places cars the same way.)
      const inbound = s.oneway ? !A.atStart : true;
      if (!inbound) continue;
      const lat0 = s.oneway ? -s.halfW : A.atStart ? 0 : -s.halfW;
      const lat1 = s.oneway ? s.halfW : A.atStart ? s.halfW : 0;
      const dist0 = A.cut;
      const pt = (dd: number, lat: number): P => {
        const d = A.atStart ? dd : e.len - dd;
        const { p, dir } = at(e.pts, e.cum, d);
        return add(p, scale(perp(dir), lat));
      };
      // Travel direction (towards the junction).
      const fwd = (dd: number): P => {
        const { dir } = at(e.pts, e.cum, A.atStart ? dd : e.len - dd);
        return A.atStart ? scale(dir, -1) : dir;
      };
      const y = yJ + 0.016;
      // Stop line behind the zebra (give-way dashes onto a roundabout).
      const sl = dist0 + 4.6;
      if (onRing) {
        for (let o = lat0 + 0.3; o < lat1 - 0.3; o += 1.2) paint(world, [pt(sl, o), pt(sl + 0.3, o), pt(sl + 0.3, Math.min(lat1 - 0.3, o + 0.6)), pt(sl, Math.min(lat1 - 0.3, o + 0.6))], y);
        stats.giveWay++;
      } else if (!merge) {
        paint(world, [pt(sl, lat0 + 0.2), pt(sl + 0.35, lat0 + 0.2), pt(sl + 0.35, lat1 - 0.2), pt(sl, lat1 - 0.2)], y);
        stats.stopLines++;
      }
      // Lane arrows on the main approaches: the left lane may turn left, the right one right.
      if (s.rank >= 3 && avail > 24 && !onRing && !merge) {
        const lanes = s.oneway ? s.lanesTotal : Math.max(1, Math.floor(s.lanesTotal / 2));
        const lw = (lat1 - lat0) / lanes;
        for (let k = 0; k < lanes; k++) {
          // Lane k counted from the left of travel: -lat when the edge points at the junction
          // (atStart false), +lat when it leaves it.
          const o = A.atStart ? lat1 - (k + 0.5) * lw : lat0 + (k + 0.5) * lw;
          const kind = lanes === 1 ? 'U' : k === 0 ? 'L' : k === lanes - 1 ? 'R' : 'U';
          arrow(world, pt(sl + 9, o), fwd(sl + 9), y, kind);
          stats.arrows++;
        }
      }
      // Signal at the left kerb of the approach, by the stop line; same phase as the opposite arm.
      if (signalised && avail > 20) {
        const sw = A.atStart ? s.swL : s.swR;
        const latK = (A.atStart ? 1 : -1) * (s.halfW + (sw > 0 ? Math.min(0.7, sw - 0.35) : 0.6));
        for (const dd of [sl + 0.8, sl + 2.5, sl + 4.5]) {
          const p = pt(dd, latK);
          if (!postOk(p, yJ, 5)) continue;
          const f = fwd(dd);
          // Faces the oncoming traffic.
          const yaw = Math.atan2(-f[0], -f[1]);
          const phase = Math.abs(Math.cos(A.ang)) > Math.abs(Math.sin(A.ang));
          world.prop(world.tileAt(p[0], p[1]), PROP.signal, p[0], yJ + (sw > 0 ? 0.18 : 0), p[1], yaw, 1, 1, 1, phase ? [1, 0.12, 0.12] : [0.12, 1, 1]);
          stats.signals++;
          break;
        }
      }
      // Direction board on the main approaches, 45-60 m out.
      if (!onRing && major >= 2 && s.rank >= 3 && avail > 70 && !signed.has(e)) {
        const others = arms.filter((o) => o !== A && o.e.spec.name && o.e.spec.name !== s.name && o.e.spec.rank >= 2);
        const lines: [string, string][] = [];
        const seen = new Set<string>();
        const back = fwd(dist0 + 5);
        for (const o of others) {
          if (seen.has(o.e.spec.name)) continue;
          // Turn relative to travel: cross > 0 is towards perp(travel), the right.
          const cr = back[0] * o.d[1] - back[1] * o.d[0], dt = dot(back, o.d);
          const k = dt > 0.6 ? 'U' : cr > 0 ? 'R' : 'L';
          seen.add(o.e.spec.name);
          lines.push([k, o.e.spec.name]);
        }
        // Ahead first, then left, then right.
        lines.sort((a, b) => 'ULR'.indexOf(a[0]) - 'ULR'.indexOf(b[0]));
        if (lines.length >= 1) {
          const sw = A.atStart ? s.swL : s.swR;
          const latK = (A.atStart ? 1 : -1) * (s.halfW + (sw > 0 ? Math.min(0.9, sw - 0.5) : 1.0));
          for (const dd of [dist0 + 50, dist0 + 44, dist0 + 58, dist0 + 38]) {
            if (dd > avail + dist0 - 8) continue;
            const p = pt(dd, latK);
            if (!postOk(p, yJ, 5.5)) continue;
            const f = fwd(dd);
            const yaw = Math.atan2(-f[0], -f[1]);
            signPosts(world, p, yJ + (sw > 0 ? 0.18 : 0), yaw);
            signs.push({ x: +p[0].toFixed(2), y: +(yJ + (sw > 0 ? 0.18 : 0)).toFixed(2), z: +p[1].toFixed(2), yaw: +yaw.toFixed(4), lines: lines.slice(0, 3) });
            signed.add(e);
            stats.signs++;
            break;
          }
        }
      }
    }
    // Corners: a police booth at the big crossings, a chai stall at some others.
    if (onRing) continue;
    const big = signalised && major >= 3;
    const wantStall = arms.filter((a) => a.e.spec.rank >= 2).length >= 3 && rnd() < 0.3;
    if (!big && !wantStall) continue;
    const corners: { p: P; dir: P }[] = [];
    for (let ai = 0; ai < arms.length; ai++) {
      const A = arms[ai], B = arms[(ai + 1) % arms.length];
      let gap = B.ang - A.ang;
      if (gap <= 0) gap += Math.PI * 2;
      if (gap < 0.9 || gap > 2.6) continue;
      const bis = norm(add(A.d, B.d));
      for (let tt = 4; tt < 30; tt += 0.5) {
        const p = add(c, scale(bis, tt));
        if (spotOk(p, 1.6)) {
          corners.push({ p, dir: scale(bis, -1) });
          break;
        }
      }
    }
    if (!corners.length) continue;
    if (big && !booths.some((b) => dist(b, c) < 90)) {
      const k = corners[Math.floor(rnd() * corners.length)];
      const p = add(k.p, scale(k.dir, -0.4));
      if (spotOk(p, 1.4)) {
        world.prop(world.tileAt(p[0], p[1]), PROP.booth, p[0], yJ - ROAD_Y + 0.18, p[1], Math.atan2(k.dir[0], k.dir[1]), 1, 1, 1);
        solidBox(world, p, 0.75, yJ, 2.6);
        booths.push(p);
        stats.booths++;
        corners.splice(corners.indexOf(k), 1);
      }
    }
    if (wantStall && corners.length && !stalls.some((s) => dist(s, c) < 120)) {
      const k = corners[Math.floor(rnd() * corners.length)];
      const p = add(k.p, scale(k.dir, -1.0));
      if (spotOk(p, 1.9)) {
        world.prop(world.tileAt(p[0], p[1]), PROP.stall, p[0], yJ - ROAD_Y + 0.18, p[1], Math.atan2(k.dir[0], k.dir[1]), 1, 1, 1);
        solidBox(world, p, 1.0, yJ, 1.0);
        stalls.push(p);
        stats.stalls++;
      }
    }
  }
  return { stats, signs };
}

/** Two posts and the board's steel back (the face is drawn at runtime, see DelhiWorld). */
function signPosts(world: TileWorld, p: P, y: number, yaw: number) {
  const t = world.tileAt(p[0], p[1]);
  const across: P = [Math.cos(yaw), -Math.sin(yaw)], f: P = [Math.sin(yaw), Math.cos(yaw)];
  for (const k of [-1.1, 1.1]) {
    const q = add(p, scale(across, k));
    bar(world, t, [q[0], y, q[1]], [q[0], y + 4.0, q[1]], 0.1, 0, MAT.steel, [0.55, 0.57, 0.6], SURF.kerb);
  }
  // Back of the 3 x 1.5 m board, 2.6-4.1 m up, a hand's breadth behind the posts' line.
  const b = add(p, scale(f, -0.06));
  const a0: V3 = [b[0] - across[0] * 1.5, y + 2.6, b[1] - across[1] * 1.5], a1: V3 = [b[0] + across[0] * 1.5, y + 2.6, b[1] + across[1] * 1.5];
  world.face(t, [a0, a1, [a1[0], y + 4.1, a1[2]], [a0[0], y + 4.1, a0[2]]], [[0, 0], [1, 0], [1, 1], [0, 1]], { mat: MAT.steel, color: [0.5, 0.52, 0.55], normal: [-f[0], 0, -f[1]] });
  // Its edges, back to the face's plane (0.06 m in front of the posts).
  const fr = (q: V3): V3 => [q[0] + f[0] * 0.121, q[1], q[2] + f[1] * 0.121];
  const top0: V3 = [a0[0], y + 4.1, a0[2]], top1: V3 = [a1[0], y + 4.1, a1[2]];
  const edge = (p0: V3, p1: V3, n: V3) => world.face(t, [p0, p1, fr(p1), fr(p0)], [[0, 0], [1, 0], [1, 1], [0, 1]], { mat: MAT.steel, color: [0.5, 0.52, 0.55], normal: n });
  edge(top0, top1, [0, 1, 0]);
  edge(a0, a1, [0, -1, 0]);
  edge(a0, top0, [-across[0], 0, -across[1]]);
  edge(a1, top1, [across[0], 0, across[1]]);
}

/** A static box collider (four walls) round a prop. */
function solidBox(world: TileWorld, p: P, r: number, y: number, h: number) {
  const t = world.tileAt(p[0], p[1]);
  const c: P[] = [[p[0] - r, p[1] - r], [p[0] + r, p[1] - r], [p[0] + r, p[1] + r], [p[0] - r, p[1] + r]];
  for (let i = 0; i < 4; i++) {
    const a = c[i], b = c[(i + 1) % 4];
    world.solid(t, [[a[0], y - 0.3, a[1]], [b[0], y - 0.3, b[1]], [b[0], y + h, b[1]], [a[0], y + h, a[1]]], SURF.kerb);
  }
}

// --- Dividers: oleander and bougainvillea planted along the wide medians ------------------------

export function emitMedianPlants(world: TileWorld, net: RoadNet) {
  let n = 0;
  for (const e of net.edges) {
    const s = e.spec;
    if (s.oneway || s.rank < 4 || s.halfW < 6 || e.elev.some((v) => v > 0.3)) continue;
    const d0 = e.cutA + 6, d1 = e.len - e.cutB - 6;
    const rnd = mulberry32(e.id * 7919 + 1);
    const flower = FLOWERS[Math.floor(rnd() * FLOWERS.length)];
    for (let d = d0 + rnd() * 2; d < d1; d += 2.2 + rnd() * 1.4) {
      const { p, dir } = at(e.pts, e.cum, d);
      const fl = rnd() < 0.35;
      world.prop(world.tileAt(p[0], p[1]), PROP.shrub, p[0], ROAD_Y + 0.4, p[1], Math.atan2(dir[0], dir[1]), 0.42, fl ? 0.75 : 0.9, 1.1, fl ? flower : HEDGE[Math.floor(rnd() * 3)]);
      n++;
    }
  }
  return n;
}
