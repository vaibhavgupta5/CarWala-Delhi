import { type P, add, sub, scale, dot, norm, perp, dist, cumulative, at, slice, miters, cleanRing, positive, signedArea, centroid, SegmentGrid } from './geo.ts';
import { MAT, SURF, PROP, type TileWorld, type V3 } from './mesh.ts';
import { isYes, carriagewaysNear, pierClear, portalFrame, PIERS, type OsmWay, type RoadNet } from './roads.ts';
import type { Occupancy } from './buildings.ts';

const GREEN = new Set(['park', 'garden', 'golf_course', 'common', 'playground', 'pitch', 'recreation_ground', 'grass', 'grassland', 'scrub', 'wood', 'farmland', 'meadow', 'village_green', 'heath']);

export function isGreen(t: Record<string, string>) {
  return GREEN.has(t.leisure) || GREEN.has(t.landuse) || GREEN.has(t.natural);
}
export function isWater(t: Record<string, string>) {
  return t.natural === 'water' || t.waterway === 'riverbank' || t.landuse === 'reservoir' || t.leisure === 'swimming_pool';
}
/** Areas where no generated building should appear. */
export function isOpenArea(t: Record<string, string>) {
  return (
    isGreen(t) || isWater(t) ||
    ['religious', 'railway', 'hospital', 'cemetery', 'military', 'construction'].includes(t.landuse) ||
    ['stadium', 'sports_centre'].includes(t.leisure) ||
    ['school', 'college', 'university', 'hospital', 'parking', 'marketplace', 'place_of_worship', 'bus_station'].includes(t.amenity) ||
    t.historic === 'castle' || t.historic === 'fort'
  );
}

/** Flat polygon at y with optional collider of a given surface; binned by centroid. */
export function ground(world: TileWorld, poly: P[], y: number, mat: number, uvScale: number, surface?: number) {
  const ring = positive(cleanRing(poly, 0.5));
  if (ring.length < 3 || Math.abs(signedArea(ring)) < 4) return;
  const c = centroid(ring);
  world.flat(world.tileAt(c[0], c[1]), ring, y, { mat, uvScale, collide: surface });
}

/** Invisible collision wall along a polyline (river banks, map edge). */
export function barrier(world: TileWorld, pts: P[], h: number) {
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i], b = pts[i + 1];
    const L = dist(a, b);
    const n = Math.max(1, Math.ceil(L / 60));
    for (let k = 0; k < n; k++) {
      const p = [a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n] as P;
      const q = [a[0] + ((b[0] - a[0]) * (k + 1)) / n, a[1] + ((b[1] - a[1]) * (k + 1)) / n] as P;
      const t = world.tileAt((p[0] + q[0]) / 2, (p[1] + q[1]) / 2);
      // Two-sided so it blocks from either side.
      world.solid(t, [[p[0], -1, p[1]], [q[0], -1, q[1]], [q[0], h, q[1]], [p[0], h, p[1]]], SURF.kerb);
      world.solid(t, [[p[0], h, p[1]], [q[0], h, q[1]], [q[0], -1, q[1]], [p[0], -1, p[1]]], SURF.kerb);
    }
  }
}

/** Water bodies: surface plus bank walls (big water only, with gaps where roads cross). */
export function emitWater(world: TileWorld, poly: P[], roads: RoadNet) {
  ground(world, poly, 0.02, MAT.water, 1 / 12);
  if (Math.abs(signedArea(poly)) < 20000) return;
  const ring = cleanRing(poly, 0.5);
  let run: P[] = [];
  const flush = () => {
    if (run.length > 1) barrier(world, run, 1.6);
    run = [];
  };
  for (let i = 0; i <= ring.length; i++) {
    const p = ring[i % ring.length];
    if (roads.grid.nearest(p, 18)) flush();
    else run.push(p);
  }
  flush();
}

/**
 * Railways and the elevated metro.
 *
 * Heights (rail level, per point every RESAMPLE m):
 *   - Elevated metro (a line OSM tags as a bridge, with the ways joining it to its tunnels) rides
 *     METRO_H above the street, like Delhi Metro's viaducts. Where it meets a tunnel it ramps down at
 *     METRO_GRADE to a portal; the portal moves further along the line until the ramp clears every
 *     road it crosses (5.5 m under the deck) or stays underground beneath it, so the low part of a
 *     ramp is never in a road. Past the portal the line is underground (shown on the map only).
 *   - Mainline railways are at grade. A long bridge (a river viaduct: the Old Iron Bridge) keeps its
 *     height, and its approaches come down at RAIL_GRADE; wherever that leaves a track too low over
 *     a road (or over a road deck under it), the track is raised to clear it and eased back down.
 *     Short rail bridges over streets become level crossings rather than humps a car hits.
 * Structure:
 *   - Decks per track, but two tracks side by side share one deck (each builds its half to the
 *     midline), so there are no overlapping slabs or parapets standing between the tracks.
 *   - Metro: U-girder deck with parapets, one pier per pair (an octagonal column with a hammerhead
 *     cap) about every PIER_EVERY m; piers move along the line to stay out of the lanes under them.
 *   - Below PIER_MIN the deck is a ramp on retaining walls (solid: nothing drives under it).
 *   - A metro portal is a walled trough with a dark mouth, where the rails go underground.
 */
const RESAMPLE = 8;
const METRO_H = 12.5;
const METRO_GRADE = 0.035;
const RAIL_GRADE = 0.04;
/** An approach that would touch the ground this little (m of height) short of a rail bridge over a street stays up over it. */
const TOUCHDOWN = 1.5;
/** Rail level needed over a road: 5.5 m clearance plus the deck's depth. */
const clearOver = (deck: { depth: number }) => 5.5 + deck.depth;
const METRO_DECK = { depth: 1.9, half: 2.6, parapet: 1.15 };
const RAIL_DECK = { depth: 1.4, half: 2.4, parapet: 1.1 };
const PIER_EVERY = 27;
/** A portal's trough, from the mouth back over the line underground (m). */
const PORTAL_LEN = 22;
/** Decks lower than this sit on retaining walls instead of piers. */
const PIER_MIN = 5;
/** A bridge component this long (m) is a real viaduct (over a river), not a street crossing. */
const VIADUCT_MIN = 250;

export const railStats = { portalsMoved: 0, raisedCrossings: 0, levelCrossings: 0, piersMoved: 0, frames: 0, piersDropped: 0, maxSpan: 0 };

interface Track {
  w: OsmWay;
  metro: boolean;
  pts: P[];
  /** Per point: [node a, node b, t, segment length] (the OSM segment it lies on). */
  seg: [number, number, number, number][];
  y: number[];
  cum: number[];
  /** Per point: spacing to the track alongside on its left / right (0 = none). */
  nL: number[];
  nR: number[];
  /** Per point: builds the piers for its group of tracks (the first one across), and where they go. */
  builder: boolean[];
  /** Offset of the group's middle (to the left, m) and the group's width between outer tracks. */
  gOff: number[];
  gSpan: number[];
}

const isMetroWay = (t: Record<string, string>) => t.railway === 'subway' || t.railway === 'light_rail' || /metro/i.test(t.network ?? t.name ?? '');

/** Railway lines: ballast and rails; elevated where OSM marks a bridge/viaduct, with piers. */
export function emitRailways(world: TileWorld, ways: OsmWay[], pos: Map<number, P>, occ: Occupancy, net: RoadNet, out?: { name: string; metro: boolean; colour: string; pts: P[]; y: number[] }[]) {
  const kinds = ['rail', 'light_rail', 'subway', 'narrow_gauge', 'tram'];
  const rails = ways.filter((w) => kinds.includes(w.tags.railway) && w.tags.tunnel !== 'yes' && (parseInt(w.tags.layer ?? '0', 10) >= 0 || isYes(w.tags.bridge)));
  const tunnelNodes = new Set<number>();
  for (const w of ways) if (kinds.includes(w.tags.railway) && w.tags.tunnel === 'yes') for (const n of w.nodes) tunnelNodes.add(n);
  // Only the part of the world being written matters (OSM hands back whole lines, tens of km long).
  const x0 = world.originX - 300, z0 = world.originZ - 300 - world.size, x1 = world.originX + world.size * world.nx + 300, z1 = world.originZ + world.size * (world.nz + 1) + 300;
  const near = (p: P) => p[0] > x0 && p[0] < x1 && p[1] > z0 && p[1] < z1;

  // --- Graph over the rail nodes ---
  const adj = new Map<number, { to: number; d: number; w: OsmWay }[]>();
  const link = (a: number, b: number, d: number, w: OsmWay) => {
    if (!adj.has(a)) adj.set(a, []);
    adj.get(a)!.push({ to: b, d, w });
  };
  for (const w of rails)
    for (let i = 1; i < w.nodes.length; i++) {
      const a = pos.get(w.nodes[i - 1]), b = pos.get(w.nodes[i]);
      if (!a || !b) continue;
      link(w.nodes[i - 1], w.nodes[i], dist(a, b), w);
      link(w.nodes[i], w.nodes[i - 1], dist(a, b), w);
    }
  /** Connected components over ways passing `keep`, as node -> component id, with their lengths. */
  const components = (keep: (w: OsmWay) => boolean) => {
    const comp = new Map<number, number>(), len: number[] = [];
    for (const start of adj.keys()) {
      if (comp.has(start) || !adj.get(start)!.some((e) => keep(e.w))) continue;
      const id = len.length;
      let total = 0;
      comp.set(start, id);
      const stack = [start];
      while (stack.length) {
        const n = stack.pop()!;
        for (const e of adj.get(n)!) {
          if (!keep(e.w)) continue;
          total += e.d / 2;
          if (!comp.has(e.to)) { comp.set(e.to, id); stack.push(e.to); }
        }
      }
      len.push(total);
    }
    return { comp, len };
  };
  const dijkstra = (src: Map<number, number>, keep: (w: OsmWay) => boolean) => {
    const d = new Map(src);
    const open = new Set(src.keys());
    while (open.size) {
      let best = -1, bd = Infinity;
      for (const n of open) if (d.get(n)! < bd) { bd = d.get(n)!; best = n; }
      open.delete(best);
      for (const e of adj.get(best) ?? []) {
        if (!keep(e.w)) continue;
        const nd = bd + e.d;
        if (nd < (d.get(e.to) ?? Infinity)) { d.set(e.to, nd); open.add(e.to); }
      }
    }
    return d;
  };

  // --- Tracks, resampled ---
  const tracks: Track[] = [];
  for (const w of rails) {
    const pts: P[] = [], seg: Track['seg'] = [];
    for (let i = 1; i < w.nodes.length; i++) {
      const a = pos.get(w.nodes[i - 1]), b = pos.get(w.nodes[i]);
      if (!a || !b) continue;
      const L = dist(a, b);
      if (L < 0.05) continue;
      const n = near(a) || near(b) ? Math.max(1, Math.ceil(L / RESAMPLE)) : 1;
      for (let k = pts.length ? 1 : 0; k <= n; k++) {
        pts.push([a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n]);
        seg.push([w.nodes[i - 1], w.nodes[i], k / n, L]);
      }
    }
    if (pts.length < 2) continue;
    tracks.push({ w, metro: isMetroWay(w.tags), pts, seg, y: pts.map(() => 0), cum: cumulative(pts), nL: [], nR: [], builder: [], gOff: [], gSpan: [] });
  }
  /** Value at a track point from per-node values (shortest way round through either end). */
  const viaNodes = (m: Map<number, number>, s: Track['seg'][number], slope: number) => {
    const [a, b, t, L] = s;
    return slope > 0
      ? Math.min((m.get(a) ?? Infinity) + slope * t * L, (m.get(b) ?? Infinity) + slope * (1 - t) * L)
      : Math.max((m.get(a) ?? -Infinity) + slope * t * L, (m.get(b) ?? -Infinity) + slope * (1 - t) * L);
  };
  /**
   * The rail level a point at height y needs to clear the roads within `pad` of it, or null if
   * none is in the way (roads well above it, a flyover overhead, don't count).
   */
  const needOver = (p: P, y: number, pad: number, deck: { depth: number }) => {
    let need: number | null = null;
    carriagewaysNear(net, p, pad, (_e, _gap, ry) => {
      if (ry > y + 3) return;
      need = Math.max(need ?? -Infinity, ry + clearOver(deck));
    });
    return need as number | null;
  };

  // --- Elevated metro ---
  const metroBridge = (w: OsmWay) => isMetroWay(w.tags) && isYes(w.tags.bridge);
  const metroComp = components((w) => isMetroWay(w.tags));
  const elevComps = new Set<number>();
  for (const w of rails) if (metroBridge(w)) for (const n of w.nodes) if (metroComp.comp.has(n)) elevComps.add(metroComp.comp.get(n)!);
  const portals = [...tunnelNodes].filter((n) => metroComp.comp.has(n) && elevComps.has(metroComp.comp.get(n)!));
  const portalDist = portals.map((p) => dijkstra(new Map([[p, 0]]), (w) => isMetroWay(w.tags)));
  const shifts = portals.map(() => 0);
  const metroTracks = tracks.filter((t) => t.metro && metroComp.comp.has(t.w.nodes[0]) && elevComps.has(metroComp.comp.get(t.w.nodes[0])!));
  // Ramp samples over roads, per portal: the ramp must clear them (or stay underground beneath).
  const conflicts: { d: number; need: number }[][] = portals.map(() => []);
  const samples: { d: number[]; need: number }[] = [];
  /** Roads already up on a flyover, that the viaduct's usual height doesn't clear. */
  const humps: { p: P; need: number }[] = [];
  for (const t of metroTracks)
    t.pts.forEach((p, i) => {
      if (!near(p)) return;
      const need = needOver(p, METRO_H, METRO_DECK.half + 0.5, METRO_DECK);
      if (need === null) return;
      let bp = -1, bd = Infinity;
      portalDist.forEach((m, k) => { const d = viaNodes(m, t.seg[i], 1); if (d < bd) { bd = d; bp = k; } });
      if (bp >= 0) conflicts[bp].push({ d: bd, need });
      if (need > METRO_H) humps.push({ p, need });
      samples.push({ d: portalDist.map((m) => viaNodes(m, t.seg[i], 1)), need });
    });
  // (The portal's trough reaches PORTAL_LEN past it, over the line underground: keep it off the roads too.)
  const solve = (list: { d: number; need: number }[], start: number) => {
    let sh = start;
    for (const c of list) if (c.d >= sh - PORTAL_LEN - 3 && METRO_GRADE * (c.d - sh) < c.need && c.need <= METRO_H + 0.01) sh = c.d + PORTAL_LEN + 3;
    return sh;
  };
  for (const list of conflicts) list.sort((a, b) => a.d - b.d);
  // The two tracks of a line come out of the ground together: portals within 20 m share one shift.
  const done = new Set<number>();
  portals.forEach((p, k) => {
    if (done.has(k)) return;
    const group = portals.map((_q, j) => j).filter((j) => !done.has(j) && dist(pos.get(p)!, pos.get(portals[j])!) < 20);
    let sh = 0, prev = -1;
    while (sh !== prev) {
      prev = sh;
      for (const j of group) sh = Math.max(sh, solve(conflicts[j], sh));
    }
    for (const j of group) { shifts[j] = sh; done.add(j); }
    if (sh > 0) railStats.portalsMoved += group.length;
  });
  // Moving one portal can bring another's ramp (the line's far end, a branch) down on a road: whichever
  // ramp is lowest at a road it neither clears nor passes under moves on too.
  for (let round = 0, moved = true; moved && round < 40; round++) {
    moved = false;
    for (const c of samples) {
      let k = 0;
      for (let j = 1; j < c.d.length; j++) if (c.d[j] - shifts[j] < c.d[k] - shifts[k]) k = j;
      const past = c.d.length ? c.d[k] - shifts[k] : -Infinity;
      if (past < -PORTAL_LEN - 3 || METRO_GRADE * past >= c.need || c.need > METRO_H + 0.01) continue;
      const sh = c.d[k] + PORTAL_LEN + 3.5;
      portals.forEach((q, j) => { if (j === k || dist(pos.get(q)!, pos.get(portals[k])!) < 20) shifts[j] = Math.max(shifts[j], sh); });
      moved = true;
    }
  }
  for (const t of metroTracks)
    t.y = t.pts.map((_, i) => {
      let y = METRO_H;
      portalDist.forEach((m, k) => { y = Math.min(y, METRO_GRADE * (viaNodes(m, t.seg[i], 1) - shifts[k])); });
      // (By distance, not along the line, so both tracks and the ways they are cut into rise together.)
      if (y > METRO_H - 0.01) for (const h of humps) y = Math.max(y, h.need - METRO_GRADE * dist(t.pts[i], h.p));
      return y;
    });

  // --- Mainline: at grade, but river viaducts keep their height and every track clears the roads it crosses ---
  const mainKeep = (w: OsmWay) => !metroTracks.some((t) => t.w === w);
  const mainTracks = tracks.filter((t) => mainKeep(t.w));
  const bridges = components((w) => mainKeep(w) && isYes(w.tags.bridge));
  const lift = new Map<number, number>(); // node -> rail level it must reach
  for (const w of rails) {
    if (!mainKeep(w) || !isYes(w.tags.bridge)) continue;
    const c = bridges.comp.get(w.nodes[0]);
    if (c === undefined || bridges.len[c] < VIADUCT_MIN) continue;
    const h = Math.min(6.8 * Math.max(1, parseInt(w.tags.layer ?? '1', 10) || 1), 16);
    for (const n of w.nodes) lift.set(n, Math.max(lift.get(n) ?? 0, h));
  }
  const pointLift: Map<string, number> = new Map(); // "track:i" -> level needed at a point
  /** Per track and point: the level the approaches reach it at, below the ground too (just past where they touch down). */
  const reach: number[][] = [];
  /** Max-plus spread: each node's level is the highest any lift reaches it, coming down at RAIL_GRADE. */
  const spread = () => {
    const h = new Map(lift);
    for (const [k, v] of pointLift) {
      const [ti, i] = k.split(':').map(Number);
      const [a, b, t, L] = mainTracks[ti].seg[i];
      h.set(a, Math.max(h.get(a) ?? 0, v - RAIL_GRADE * t * L));
      h.set(b, Math.max(h.get(b) ?? 0, v - RAIL_GRADE * (1 - t) * L));
    }
    const open = new Set(h.keys());
    while (open.size) {
      let best = -1, bh = -Infinity;
      for (const n of open) if (h.get(n)! > bh) { bh = h.get(n)!; best = n; }
      open.delete(best);
      if (bh <= -TOUCHDOWN) break;
      for (const e of adj.get(best) ?? []) {
        if (!mainKeep(e.w)) continue;
        const nh = bh - RAIL_GRADE * e.d;
        if (nh > (h.get(e.to) ?? -TOUCHDOWN)) { h.set(e.to, nh); open.add(e.to); }
      }
    }
    mainTracks.forEach((t, ti) => {
      reach[ti] = t.pts.map((_, i) => Math.max(viaNodes(h, t.seg[i], -RAIL_GRADE), pointLift.get(`${ti}:${i}`) ?? -Infinity));
      t.y = reach[ti].map((v) => Math.max(0, v));
    });
  };
  spread();
  for (let iter = 0; iter < 20; iter++) {
    let added = 0;
    mainTracks.forEach((t, ti) => t.pts.forEach((p, i) => {
      if (!near(p) || (t.y[i] <= 0.3 && !(isYes(t.w.tags.bridge) && reach[ti][i] > -TOUCHDOWN))) return;
      // (A little over, and a little wide: the road may rise between the 8 m samples.)
      const need = needOver(p, t.y[i], RAIL_DECK.half + 1, RAIL_DECK);
      if (need === null || t.y[i] >= need - 0.05) return;
      pointLift.set(`${ti}:${i}`, need + 1);
      added++;
    }));
    if (!added) break;
    railStats.raisedCrossings += added;
    spread();
  }
  for (const t of mainTracks) t.pts.forEach((p, i) => { if (near(p) && t.y[i] <= 0.3 && isYes(t.w.tags.bridge) && needOver(p, 0, 0, RAIL_DECK) !== null) railStats.levelCrossings++; });

  // --- Tracks side by side: each builds its part of one shared deck, to the midlines ---
  // (A metro ramp counts right down to its portal, so its walls there are shared too.)
  const deckish = (t: Track, i: number) => t.y[i] > 0.3 || (t.metro && t.y[i] >= -0.01);
  const grid = new SegmentGrid<{ t: Track; i: number }>(32);
  for (const t of tracks) for (let i = 0; i < t.pts.length - 1; i++) if (near(t.pts[i]) && (deckish(t, i) || deckish(t, i + 1))) grid.add(t.pts[i], t.pts[i + 1], { t, i });
  /** Per point, the nearest track alongside on each side, in a direction shared by all tracks (so two tracks running opposite ways agree which is first). */
  const right = new Map<Track, ({ t: Track; i: number; d: number } | null)[]>();
  for (const t of tracks) {
    t.nL = t.pts.map(() => 0);
    t.nR = t.pts.map(() => 0);
    t.builder = t.pts.map(() => false);
    t.gOff = t.pts.map(() => 0);
    t.gSpan = t.pts.map(() => 0);
    const rt: ({ t: Track; i: number; d: number } | null)[] = t.pts.map(() => null);
    right.set(t, rt);
    t.pts.forEach((p, i) => {
      if (!deckish(t, i) || !near(p)) return;
      const dir = norm(sub(t.pts[Math.min(i + 1, t.pts.length - 1)], t.pts[Math.max(i - 1, 0)]));
      const flip = dir[0] > 1e-6 || (Math.abs(dir[0]) <= 1e-6 && dir[1] > 0) ? 1 : -1;
      const best = { l: Infinity, r: Infinity };
      let leftFound = false;
      grid.forEachNear(p, 7.5, (d, o, a, b, tt) => {
        if (o.t === t || d < 2.5 || d > 7.5) return;
        const oy = Math.max(0, o.t.y[o.i] + (o.t.y[o.i + 1] - o.t.y[o.i]) * tt);
        // Alongside (not crossing) and at the same height.
        if (Math.abs(oy - Math.max(0, t.y[i])) > 1.5 || Math.abs(dot(norm(sub(b, a)), dir)) < 0.9) return;
        const q: P = [a[0] + (b[0] - a[0]) * tt, a[1] + (b[1] - a[1]) * tt];
        // Beside this point, not ahead of or behind it (the same line going on as another way).
        if (Math.abs(dot(sub(q, p), dir)) > d / 2) return;
        const ownLeft = dot(sub(q, p), perp(dir)) > 0;
        if (ownLeft && d < best.l) { best.l = d; t.nL[i] = d; }
        if (!ownLeft && d < best.r) { best.r = d; t.nR[i] = d; }
        // Shared frame: "first" is the one with no track on its shared-left side.
        const sharedLeft = ownLeft === (flip > 0);
        if (sharedLeft) leftFound = true;
        else if (!rt[i] || d < rt[i]!.d) rt[i] = { t: o.t, i: tt < 0.5 ? o.i : o.i + 1, d };
      });
      t.builder[i] = !leftFound;
    });
  }
  // Each first track's group: walk across it to the far side.
  for (const t of tracks)
    t.pts.forEach((p, i) => {
      if (!t.builder[i] || t.y[i] <= 0.3 || !near(p)) return;
      const dir = norm(sub(t.pts[Math.min(i + 1, t.pts.length - 1)], t.pts[Math.max(i - 1, 0)]));
      const flip = dir[0] > 1e-6 || (Math.abs(dir[0]) <= 1e-6 && dir[1] > 0) ? 1 : -1;
      let span = 0, cur: { t: Track; i: number } = { t, i };
      for (let k = 0; k < 10; k++) {
        const nx = right.get(cur.t)![cur.i];
        if (!nx) break;
        span += nx.d;
        cur = nx;
      }
      t.gSpan[i] = span;
      // The shared right is the own right when the track runs the shared way.
      t.gOff[i] = -flip * span / 2;
    });

  // --- Emit ---
  let count = 0;
  for (const t of tracks) {
    const deck = t.metro ? METRO_DECK : RAIL_DECK;
    // Underground stretches (a metro line past its portal) leave the drawn line.
    const runs: { a: number; b: number }[] = [];
    let a = -1;
    for (let i = 0; i < t.pts.length; i++) {
      const above = t.y[i] >= -0.01;
      if (above && a < 0) a = i;
      if ((!above || i === t.pts.length - 1) && a >= 0) {
        runs.push({ a, b: above ? i : i - 1 });
        a = -1;
      }
    }
    const cutPts = (r: { a: number; b: number }) => {
      // Where the line meets the ground at a portal, exactly.
      const pts = t.pts.slice(r.a, r.b + 1), ys = t.y.slice(r.a, r.b + 1).map((v) => Math.max(0, v));
      const edge = (i: number, j: number): [P, number] => {
        const f = t.y[i] / (t.y[i] - t.y[j]);
        return [[t.pts[i][0] + (t.pts[j][0] - t.pts[i][0]) * f, t.pts[i][1] + (t.pts[j][1] - t.pts[i][1]) * f], 0];
      };
      const mouths: { p: P; dir: P; i: number }[] = [];
      if (r.a > 0) { const [p] = edge(r.a, r.a - 1); pts.unshift(p); ys.unshift(0); mouths.push({ p, dir: norm(sub(t.pts[r.a - 1], t.pts[r.a])), i: r.a }); }
      if (r.b < t.pts.length - 1) { const [p] = edge(r.b, r.b + 1); pts.push(p); ys.push(0); mouths.push({ p, dir: norm(sub(t.pts[r.b + 1], t.pts[r.b])), i: r.b }); }
      return { pts, ys, mouths };
    };
    const under = t.pts.map((p, i) => i).filter((i) => t.y[i] < -0.01);
    for (let i = 0; i < t.pts.length - 1; i++) if (near(t.pts[i])) occ.markSegment(t.pts[i], t.pts[i + 1], 4.5);
    if (under.length && out) {
      // Shown on the map with the tunnels.
      let run: P[] = [];
      const flush = () => { if (run.length >= 2) out.push({ name: t.w.tags.name ?? '', metro: true, colour: t.w.tags.colour ?? '', pts: run, y: run.map(() => -12) }); run = []; };
      t.pts.forEach((p, i) => { if (t.y[i] < -0.01) run.push(p); else flush(); });
      flush();
    }
    for (const r of runs) {
      const { pts, ys, mouths } = cutPts(r);
      if (pts.length < 2) continue;
      // Twin data for the cut run (end points borrow their neighbours').
      const idx = pts.map((_, k) => Math.min(r.b, Math.max(r.a, r.a + k - (r.a > 0 ? 1 : 0))));
      count++;
      out?.push({ name: t.w.tags.name ?? '', metro: t.metro, colour: t.w.tags.colour ?? '', pts, y: ys });
      emitTrack(world, net, t, deck, pts, ys, idx);
      for (const mo of mouths) {
        emitPortal(world, mo.p, mo.dir, t, mo.i);
        occ.markSegment(mo.p, add(mo.p, scale(mo.dir, PORTAL_LEN)), 5);
      }
    }
  }
  return count;
}

/** One track's rails, bed and (where raised) its half or whole of the deck, walls and piers. */
function emitTrack(world: TileWorld, net: RoadNet, t: Track, deck: typeof METRO_DECK, pts: P[], ys: number[], idx: number[]) {
  const cum = cumulative(pts);
  const len = cum[cum.length - 1];
  const nL = idx.map((i) => t.nL[i]), nR = idx.map((i) => t.nR[i]);
  /** Deck edge offsets per point: left (+) and right (-) of the track centre. */
  const wL = nL.map((s) => (s > 0 ? s / 2 : deck.half));
  const wR = nR.map((s) => (s > 0 ? s / 2 : deck.half));
  const n = Math.max(1, Math.ceil(len / 40));
  for (let k = 0; k < n; k++) {
    const a = (len * k) / n, b = (len * (k + 1)) / n;
    const part = slice(pts, ys, cum, a, b);
    // Per-point offsets for the part (nearest original point).
    const near = part.pts.map((p) => { let bi = 0, bd = Infinity; pts.forEach((q, i) => { const d = dist(p, q); if (d < bd) { bd = d; bi = i; } }); return bi; });
    const mid = at(pts, cum, (a + b) / 2).p;
    if (mid[0] < world.originX - 300 || mid[1] < world.originZ - 600 || mid[0] > world.originX + world.size * world.nx + 300 || mid[1] > world.originZ + world.size * (world.nz + 1) + 300) continue;
    const tile = world.tileAt(mid[0], mid[1]);
    const m = miters(part.pts);
    const off = (o: number | ((i: number) => number), dy: number): V3[] => part.pts.map((p, i) => {
      const oo = typeof o === 'number' ? o : o(i);
      return [p[0] + m[i][0] * oo, part.vals[i] + dy, p[1] + m[i][1] * oo];
    });
    const c = cumulative(part.pts).map((v) => v + a);
    const raised = part.vals.some((v) => v > 0.3);
    const L = (i: number) => wL[near[i]], R = (i: number) => -wR[near[i]];
    if (raised && t.metro) {
      // Concrete track bed across the deck (ballastless track, as on Delhi Metro's viaducts).
      world.strip(tile, off(L, 0.06), off(R, 0.06), c.map((v) => [0, v / 4]), c.map((v) => [1.2, v / 4]), { mat: MAT.concrete, collide: SURF.asphalt });
    } else {
      world.strip(tile, off(1.9, 0.06), off(-1.9, 0.06), c.map((v) => [0, v / 3]), c.map((v) => [1.27, v / 3]), { mat: MAT.ballast });
    }
    for (const r of [0.72, -0.72]) world.strip(tile, off(r + 0.04, 0.2), off(r - 0.04, 0.2), c.map(() => [0, 0]), c.map(() => [0, 0]), { mat: MAT.steel });
    if (!raised) continue;
    // Soffit, webs, parapets. An outer side (no twin there) gets a parapet and a web; the side
    // towards a twin stops at the midline, where the twin's half of the deck takes over.
    const soffitIn = 0.62; // the web leans in by this much (a U-girder's sloped sides)
    const SL = off((i) => (nL[near[i]] > 0 ? L(i) : L(i) - soffitIn), -deck.depth);
    const SR = off((i) => (nR[near[i]] > 0 ? R(i) : R(i) + soffitIn), -deck.depth);
    world.strip(tile, SL, SR, c.map(() => [0, 0]), c.map(() => [0, 0]), { mat: MAT.concrete, normal: [0, -1, 0] });
    for (let i = 0; i < part.pts.length - 1; i++) {
      const d = norm(sub(part.pts[i + 1], part.pts[i]));
      const left = perp(d);
      const l = dist(part.pts[i], part.pts[i + 1]);
      const y0 = Math.min(part.vals[i], part.vals[i + 1]);
      const solid = y0 < PIER_MIN;
      for (const side of [1, -1] as const) {
        const outer = side > 0 ? !nL[near[i]] && !nL[near[i + 1]] : !nR[near[i]] && !nR[near[i + 1]];
        if (!outer) continue;
        const o = (j: number) => (side > 0 ? L(j) : R(j));
        const nn: V3 = [left[0] * side, 0, left[1] * side];
        const at3 = (j: number, oo: number, y: number): V3 => [part.pts[j][0] + m[j][0] * oo, y, part.pts[j][1] + m[j][1] * oo];
        const top = (j: number) => part.vals[j] + deck.parapet;
        const uv: [number, number][] = [[0, 0], [l / 4, 0], [l / 4, 0.6], [0, 0.6]];
        if (solid) {
          // Ramp on a retaining wall, ground to parapet top, colliding.
          world.face(tile, [at3(i, o(i), 0), at3(i + 1, o(i + 1), 0), at3(i + 1, o(i + 1), top(i + 1)), at3(i, o(i), top(i))], uv, { mat: MAT.concrete, collide: SURF.kerb, normal: nn });
        } else {
          // Web: from the soffit (set in) up and out to the deck edge, then the parapet's face.
          const inn = (j: number) => o(j) - side * soffitIn;
          world.face(tile, [at3(i, inn(i), part.vals[i] - deck.depth), at3(i + 1, inn(i + 1), part.vals[i + 1] - deck.depth), at3(i + 1, o(i + 1), part.vals[i + 1] - 0.3), at3(i, o(i), part.vals[i] - 0.3)], uv, { mat: MAT.concrete, normal: [nn[0], -0.5, nn[2]] });
          world.face(tile, [at3(i, o(i), part.vals[i] - 0.3), at3(i + 1, o(i + 1), part.vals[i + 1] - 0.3), at3(i + 1, o(i + 1), top(i + 1)), at3(i, o(i), top(i))], uv, { mat: MAT.concrete, collide: SURF.kerb, normal: nn });
        }
        // Parapet: inner face (collides: keeps a car that jumps onto the deck there) and top.
        const pin = (j: number) => o(j) - side * 0.25;
        world.face(tile, [at3(i, pin(i), part.vals[i]), at3(i + 1, pin(i + 1), part.vals[i + 1]), at3(i + 1, pin(i + 1), top(i + 1)), at3(i, pin(i), top(i))], uv, { mat: MAT.concrete, collide: SURF.kerb, normal: [-nn[0], 0, -nn[2]] });
        world.face(tile, [at3(i, pin(i), top(i)), at3(i + 1, pin(i + 1), top(i + 1)), at3(i + 1, o(i + 1), top(i + 1)), at3(i, o(i), top(i))], uv, { mat: MAT.concrete, normal: [0, 1, 0] });
      }
    }
  }
  emitRailPiers(world, net, t, deck, pts, ys, cum, idx);
}

/**
 * Piers under the raised parts, about every PIER_EVERY m. A pair of tracks gets one, on the
 * midline, from the track with the lower way id. One that would stand in a lane under it moves
 * up to 12 m along the line; failing that the deck spans on.
 */
function emitRailPiers(world: TileWorld, net: RoadNet, t: Track, deck: typeof METRO_DECK, pts: P[], ys: number[], cum: number[], idx: number[]) {
  const len = cum[cum.length - 1];
  const valAt = (d: number) => slice(pts, ys, cum, Math.max(0, d - 0.01), Math.min(len, d + 0.01)).vals[0];
  const near = (d: number) => { const { i } = at(pts, cum, d); return d - cum[i - 1] < cum[i] - d ? i - 1 : i; };
  let last = -Infinity;
  for (let d = 10; d < len - 4; d += PIER_EVERY) {
    const mid = at(pts, cum, d).p;
    if (mid[0] < world.originX - 300 || mid[1] < world.originZ - 600 || mid[0] > world.originX + world.size * world.nx + 300 || mid[1] > world.originZ + world.size * (world.nz + 1) + 300) continue;
    if (valAt(d) < PIER_MIN) { last = -Infinity; continue; }
    let placed = false;
    for (const k of [0, 3, -3, 6, -6, 9, -9, 12, -12]) {
      const dd = d + k;
      if (dd < 2 || dd > len - 2) continue;
      const y = valAt(dd);
      if (y < PIER_MIN) continue;
      const j = idx[near(dd)];
      // Another track of the group builds this one.
      if (!t.builder[j]) { placed = true; break; }
      const { p, dir } = at(pts, cum, dd);
      const left = perp(dir);
      const c: P = add(p, scale(left, t.gOff[j]));
      const yaw = Math.atan2(dir[0], dir[1]);
      const capHalf = t.gSpan[j] / 2 + deck.half - 0.5;
      const capBot = y - deck.depth - 1.5;
      const col = t.metro ? 1.0 : 0.9;
      if (!pierClear(net, c, yaw, col, col, capBot)) continue;
      const tile = world.tileAt(c[0], c[1]);
      if (t.metro) {
        // Octagonal column, then a hammerhead cap under the girders.
        const ring: P[] = Array.from({ length: 8 }, (_, q) => {
          const a = yaw + (q + 0.5) * (Math.PI / 4);
          return [c[0] + Math.cos(a) * col * 1.08, c[1] + Math.sin(a) * col * 1.08];
        });
        world.prism(tile, ring, 0, capBot, { mat: MAT.concrete, collide: SURF.kerb, noTop: true });
        world.box(tile, [c[0], capBot + 0.75, c[1]], [capHalf, 0.75, 1.1], yaw, { mat: MAT.concrete, collide: SURF.kerb });
        world.box(tile, [c[0], capBot + 1.5 + 0.1, c[1]], [capHalf - 0.2, 0.1, 0.9], yaw, { mat: MAT.concrete });
      } else {
        // A wall pier across the tracks it carries.
        world.box(tile, [c[0], (y - deck.depth) / 2, c[1]], [Math.max(1.6, capHalf - 0.6), (y - deck.depth) / 2, 1.0], yaw, { mat: MAT.concrete, collide: SURF.kerb, noBottom: true });
      }
      PIERS.push({ x: c[0], z: c[1], yaw, hx: col, hz: col, top: capBot, kind: t.metro ? 'metro' : 'rail' });
      if (k) railStats.piersMoved++;
      if (last > -Infinity) railStats.maxSpan = Math.max(railStats.maxSpan, dd - last);
      if (process.env.SPAN_DEBUG && dd - last > 45) console.log('   span', (dd - last).toFixed(0), 'm to', c.map(Math.round), t.w.tags.name ?? t.w.id);
      last = dd;
      d = dd;
      placed = true;
      break;
    }
    if (!placed) {
      // A road too wide to miss: a portal frame, a column either side of it and a beam across.
      for (const k of [0, 5, -5, 10, -10]) {
        const dd = d + k;
        if (dd < 2 || dd > len - 2 || valAt(dd) < PIER_MIN) continue;
        const j = idx[near(dd)];
        if (!t.builder[j]) { placed = true; break; }
        const y = valAt(dd);
        const { p, dir } = at(pts, cum, dd);
        const left = perp(dir);
        const c: P = add(p, scale(left, t.gOff[j]));
        const half = t.gSpan[j] / 2 + deck.half;
        if (!portalFrame(world, net, c, dir, half - 0.8, y - deck.depth, `${t.metro ? 'metro' : 'rail'} frame`)) continue;
        railStats.frames++;
        if (last > -Infinity) railStats.maxSpan = Math.max(railStats.maxSpan, dd - last);
        last = dd;
        d = dd;
        placed = true;
        break;
      }
    }
    if (!placed) railStats.piersDropped++;
  }
}

/** A metro portal: a walled trough with a dark mouth where the line goes underground. */
function emitPortal(world: TileWorld, p: P, dir: P, t: Track, i: number) {
  // Each track of a pair builds its own side; the wall between them is left out.
  // (dir points away from the line's own direction here at a start portal; nL/nR are the line's.)
  const left = perp(dir);
  const ownDir = norm(sub(t.pts[Math.min(i + 1, t.pts.length - 1)], t.pts[Math.max(i - 1, 0)]));
  const same = dot(ownDir, dir) > 0;
  const nl = same ? t.nL[i] : t.nR[i], nr = same ? t.nR[i] : t.nL[i];
  const wL = nl ? nl / 2 : METRO_DECK.half, wR = nr ? nr / 2 : METRO_DECK.half;
  const tile = world.tileAt(p[0], p[1]);
  const LEN = PORTAL_LEN;
  const q = (s: number, o: number, y: number): V3 => [p[0] + dir[0] * s + left[0] * o, y, p[1] + dir[1] * s + left[1] * o];
  // The mouth: a dark recess going down into the ground.
  world.face(tile, [q(0, wL, 0.05), q(LEN, wL, 0.05), q(LEN, -wR, 0.05), q(0, -wR, 0.05)], [[0, 0], [1, 0], [1, 1], [0, 1]], { mat: MAT.concrete, color: [0.06, 0.06, 0.07], normal: [0, 1, 0] });
  for (const [o, side] of [[wL, 1], [-wR, -1]] as const) {
    if ((side > 0 && nl) || (side < 0 && nr)) continue;
    world.box(tile, [p[0] + dir[0] * LEN / 2 + left[0] * (o - side * 0.15), 0.6, p[1] + dir[1] * LEN / 2 + left[1] * (o - side * 0.15)], [0.15, 0.6, LEN / 2], Math.atan2(dir[0], dir[1]), { mat: MAT.concrete, collide: SURF.kerb, noBottom: true });
  }
  // Headwall across the far end (its half of a pair's), with the lintel over the tunnel.
  const hw = (wL + wR) / 2, ho = (wL - wR) / 2;
  world.box(tile, [p[0] + dir[0] * LEN + left[0] * ho, 0.9, p[1] + dir[1] * LEN + left[1] * ho], [hw, 0.9, 0.3], Math.atan2(dir[0], dir[1]), { mat: MAT.concrete, collide: SURF.kerb, noBottom: true });
}

/** Railway platforms: raised slabs (closed ways) or 6 m wide strips (open ways). */
export function emitPlatform(world: TileWorld, w: OsmWay, pts: P[], occ: Occupancy) {
  const closed = w.nodes[0] === w.nodes[w.nodes.length - 1] && pts.length >= 4;
  let poly: P[];
  if (closed) poly = pts;
  else {
    const m = miters(pts);
    const L = pts.map((p, i) => [p[0] + m[i][0] * 3, p[1] + m[i][1] * 3] as P);
    const R = pts.map((p, i) => [p[0] - m[i][0] * 3, p[1] - m[i][1] * 3] as P);
    poly = [...L, ...R.reverse()];
  }
  const ring = positive(cleanRing(poly, 0.3));
  if (ring.length < 3) return;
  occ.markPoly(ring, 1);
  const c = centroid(ring);
  world.prism(world.tileAt(c[0], c[1]), ring, 0, 0.9, { mat: MAT.concrete, top: MAT.paving, collide: SURF.asphalt, uvScale: 0.5 });
}

/** Free-standing walls: compound walls, and thick sandstone city walls. */
export function emitWall(world: TileWorld, pts: P[], city: boolean, occ: Occupancy) {
  const h = city ? 9 : 2.2;
  const hw = city ? 2.2 : 0.15;
  const mat = city ? MAT.redstone : MAT.concrete;
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i], b = pts[i + 1];
    const L = dist(a, b);
    if (L < 0.2) continue;
    occ.markSegment(a, b, hw + 0.5);
    const d = norm(sub(b, a)), n = perp(d);
    const ring: P[] = [
      [a[0] - n[0] * hw, a[1] - n[1] * hw], [b[0] - n[0] * hw, b[1] - n[1] * hw],
      [b[0] + n[0] * hw, b[1] + n[1] * hw], [a[0] + n[0] * hw, a[1] + n[1] * hw],
    ];
    const t = world.tileAt((a[0] + b[0]) / 2, (a[1] + b[1]) / 2);
    world.prism(t, ring, 0, h, { mat, collide: SURF.kerb, uvScale: city ? 0.25 : 0.25, color: city ? [1, 1, 1] : [0.85, 0.8, 0.72] });
    if (city) {
      // Merlons along both edges.
      for (let s = 1.3; s < L - 0.6; s += 2.6) {
        for (const side of [1, -1]) {
          const p: P = [a[0] + d[0] * s + n[0] * side * (hw - 0.35), a[1] + d[1] * s + n[1] * side * (hw - 0.35)];
          world.prop(t, PROP.merlon, p[0], h, p[1], Math.atan2(d[0], d[1]) + Math.PI / 2, 0.7, 0.8, 0.35);
        }
      }
    }
  }
}

export { scale };
