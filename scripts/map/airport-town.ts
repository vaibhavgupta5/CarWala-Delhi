/**
 * What makes the airport busy: the terminals' forecourts (kerbs, taxi ranks, doors, signs), marked
 * car parks, Aerocity's glass hotels and offices, lawns, hoardings, and what stands by the start of
 * the longest runway (cargo apron, fire station, planes waiting to take off).
 *
 * The ground and the buildings go into the tiles. Whatever is there in numbers (cars, people, signs,
 * planes) is only listed here, in `life`: the game draws it instanced (src/world/AirportLife.ts).
 */
import {
  type P, add, sub, scale, dot, norm, perp, dist, lerp2, positive, cleanRing, signedArea, centroid, pointInPoly, obb, cumulative, at, mulberry32,
} from './geo.ts';
import { MAT, SURF, PROP, setSeamClip, type TileWorld, type V3, type RGB } from './mesh.ts';
import { ROAD_Y, carriagewaysNear, elevAt, type OsmWay, type Edge, type RoadNet } from './roads.ts';
import type { Occupancy } from './buildings.ts';

/** Parked cars, as [x, y, z, yaw, kind]: the kinds are src/city/vehicles.ts's own names. */
export const CAR_KINDS = ['taxi', 'car', 'hatch', 'suv', 'mpv', 'van', 'auto', 'bus'] as const;
/** People, as [x, y, z, yaw, what]: 0 waiting, 1 with a trolley, 2 with a case, 3 crew in hi-vis, 4 a policeman. */
export type Folk = [number, number, number, number, number];
/** Boards, as [x, y, z, yaw it faces, width, height, style, words]: see Airport.ts placeSigns. */
export type Board = [number, number, number, number, number, number, number, string];
export const STYLE = { name: 0, way: 1, gate: 2, crown: 3, ad: 4, distance: 5 } as const;

export interface Life {
  cars: number[][];
  folk: number[][];
  boards: Board[];
  /** x, z, yaw, class, livery, 1 if its lights are on. */
  planes: number[][];
  /** x, z, yaw, kind: 0 crash tender, 1 pallets, 2 cargo loader. */
  gear: number[][];
}
export const newLife = (): Life => ({ cars: [], folk: [], boards: [], planes: [], gear: [] });

const PAINTED = MAT.tank;
const PAINT: RGB = [0.93, 0.93, 0.9], YELLOW: RGB = [0.98, 0.76, 0.1];
/** Kept asphalt without lanes (roads.ts roadTint). */
export const KEPT: RGB = [245 / 255, 245 / 255, 244 / 255];
const STEEL: RGB = [0.5, 0.52, 0.55], PALE: RGB = [0.86, 0.87, 0.88];
const KERB_H = 0.18;
const r1 = (v: number) => Math.round(v * 10) / 10, r2 = (v: number) => Math.round(v * 100) / 100;
const facing = (n: P) => Math.atan2(n[0], n[1]);

/** The rectangle o + u·[a0, a1] + n·[d0, d1]. */
const rect = (o: P, u: P, n: P, a0: number, a1: number, d0: number, d1: number): P[] => {
  const p = (a: number, d: number): P => add(o, add(scale(u, a), scale(n, d)));
  return [p(a0, d0), p(a1, d0), p(a1, d1), p(a0, d1)];
};
/** A level quad, in the tile of its middle. */
function slab(world: TileWorld, q: P[], y: number, mat: number, uv: number, color: RGB, collide?: number) {
  const m = lerp2(q[0], q[2], 0.5);
  world.face(world.tileAt(m[0], m[1]), q.map((p) => [p[0], y, p[1]] as V3), q.map((p) => (mat === MAT.paint ? [0, 0] : [p[0] * uv, p[1] * uv]) as [number, number]), { mat, color, collide, normal: [0, 1, 0] });
}
/** An upright post or beam between two points. */
function post(world: TileWorld, p: P, y0: number, y1: number, r: number, color: RGB, collide = false) {
  world.box(world.tileAt(p[0], p[1]), [p[0], (y0 + y1) / 2, p[1]], [r, (y1 - y0) / 2, r], 0, { mat: PAINTED, color, noBottom: true, collide: collide ? SURF.kerb : undefined });
}
/** A low planter with shrubs. */
function planter(world: TileWorld, p: P, y: number, u: P, hl: number, rnd: () => number) {
  const t = world.tileAt(p[0], p[1]);
  world.box(t, [p[0], y + 0.27, p[1]], [0.45, 0.27, hl], facing(u), { mat: MAT.concrete, color: [0.9, 0.88, 0.84], noBottom: true, collide: SURF.kerb });
  for (let a = -hl + 0.6; a < hl - 0.2; a += 1.1) {
    const q = add(p, scale(u, a)), s = 0.75 + rnd() * 0.3;
    world.prop(t, PROP.shrub, q[0], y + 0.42, q[1], rnd() * 6.28, s, s * 0.9, s, rnd() < 0.25 ? [0.85, 0.35, 0.45] : [0.35, 0.52, 0.22]);
  }
}

// --- Forecourts ---------------------------------------------------------------------------------------
/** The kerb in front of a terminal: from `o` along `u` for `len` metres, `n` pointing away from the building. */
export interface Front { name: string; o: P; u: P; n: P; len: number; /** Deck height of the roads. */ y: number; /** How far out it goes. */ out: number }

/** The roads of a front as strips [from, to] measured out from the wall, at `a` metres along it. */
function lanesAt(net: Pick<RoadNet, 'edges'>, f: Front, a: number): [number, number][] {
  const c = add(f.o, scale(f.u, a)), out: [number, number][] = [];
  for (const e of net.edges) for (let i = 1; i < e.pts.length; i++) {
    const p = sub(e.pts[i - 1], c), q = sub(e.pts[i], c), pa = dot(p, f.u), qa = dot(q, f.u);
    if (pa > 0 === qa > 0 || Math.abs(e.elev[i] - f.y) > 0.6) continue;
    const d = dot(lerp2(p, q, pa / (pa - qa)), f.n), run = Math.abs(dot(norm(sub(q, p)), f.u));
    if (d < 0 || d > f.out || run < 0.9) continue;
    out.push([d - e.spec.halfW / run, d + e.spec.halfW / run]);
  }
  out.sort((x, y) => x[0] - y[0]);
  const m: [number, number][] = [];
  for (const s of out) if (m.length && s[0] < m[m.length - 1][1] + 0.4) m[m.length - 1][1] = Math.max(m[m.length - 1][1], s[1]);
  else m.push([...s]);
  return m;
}

/**
 * Before the roads are built: the decks in front of a terminal lose the walls between them and their
 * own footpaths (the forecourt paves the whole width). Returns what puts the footpaths back in the
 * road net afterwards, for the people who walk there.
 */
export function openFronts(net: RoadNet, fronts: Front[]): { open: (q: V3) => boolean; done: () => void } {
  const inside = (f: Front, p: P, m: number) => {
    const q = sub(p, f.o), a = dot(q, f.u), d = dot(q, f.n);
    return a > -m && a < f.len + m && d > 0 && d < f.out;
  };
  const was: [Edge, number, number][] = [];
  for (const e of net.edges) {
    const mid = at(e.pts, e.cum, e.len / 2);
    const f = fronts.find((q) => inside(q, mid.p, 0) && Math.abs(elevAt(e, e.len / 2) - q.y) < 0.6 && Math.abs(dot(mid.dir, q.u)) > 0.9);
    if (!f) continue;
    was.push([e, e.spec.swL, e.spec.swR]);
    e.spec = { ...e.spec, swL: 0, swR: 0 };
  }
  // The outermost wall stays, wherever it runs: it is what keeps cars on the deck.
  const rows = fronts.map((f) => Array.from({ length: Math.ceil(f.len / 2) + 1 }, (_, k) => lanesAt(net, f, k * 2)));
  const inner = (f: Front, i: number, q: P) => {
    const c = sub(q, f.o), row = rows[i][Math.round(dot(c, f.u) / 2)];
    // (Only where emitForecourt paves: between two of its 6 m rows that have every lane.)
    const k = Math.floor(dot(c, f.u) / 6) * 3, full = Math.max(...rows[i].filter((_, j) => j % 3 === 0).map((r) => r.length));
    if (rows[i][k]?.length !== full || rows[i][k + 3]?.length !== full) return false;
    return !!row && row.length > 1 && dot(c, f.n) < row[row.length - 1][0] + 0.3;
  };
  return {
    open: (q) => fronts.some((f, i) => f.y > 1 && inside(f, [q[0], q[2]], 0) && Math.abs(q[1] - f.y) < 1 && inner(f, i, [q[0], q[2]])),
    done: () => { for (const [e, l, r] of was) Object.assign(e.spec, { swL: l, swR: r }); },
  };
}

export function emitForecourt(world: TileWorld, net: RoadNet, f: Front, life: Life, o: { doors: number; rank: 'taxi' | 'both'; signs: string[] }) {
  const { u, n } = f, y0 = f.y + ROAD_Y, top = y0 + KERB_H, rnd = mulberry32(Math.round(f.o[0] * 7 + f.o[1]));
  const p = (a: number, d: number): P => add(f.o, add(scale(u, a), scale(n, d)));
  const STEP = 6, N = Math.floor(f.len / STEP);
  const rows = Array.from({ length: N + 1 }, (_, i) => lanesAt(net, f, i * STEP));
  const count = Math.max(...rows.map((r) => r.length)), typical = rows[N >> 1];
  /** Paved strips between the lanes, as [from, to] at each row, with the lay-by taken off. */
  const LAY = 2.45;
  // In the first strip cars stop on its road side; in the last, taxis wait on the far side.
  const strips: { from: (r: [number, number][]) => number; to: (r: [number, number][]) => number; bay: -1 | 0 | 1; first: boolean }[] = [];
  for (let k = 0; k < count; k++) {
    const w = (typical[k]?.[0] ?? 0) - (k ? typical[k - 1][1] : 0);
    if (w < 0.8) continue;
    strips.push({ from: (r) => (k ? r[k - 1][1] : f.y > 1 ? -1.8 : 0.1), to: (r) => r[k][0], bay: w > 4.6 ? 1 : 0, first: k === 0 });
  }
  if (f.y < 1) strips.push({ from: (r) => r[count - 1][1], to: (r) => r[count - 1][1] + 6.2, bay: -1, first: false });
  for (const s of strips) for (let i = 0; i < N; i++) {
    const A = rows[i], B = rows[i + 1];
    if (A.length !== count || B.length !== count) continue;
    const a0 = i * STEP, a1 = a0 + STEP, e = [s.from(A), s.from(B), s.to(B), s.to(A)];
    if (e[3] - e[0] < 0.5 || e[2] - e[1] < 0.5) continue;
    // The lay-by, level with the road.
    if (s.bay > 0) {
      slab(world, [p(a0, e[3] - LAY), p(a1, e[2] - LAY), p(a1, e[2]), p(a0, e[3])], y0 - 0.004, MAT.asphalt, 1 / 8, KEPT, SURF.asphalt);
      e[2] -= LAY;
      e[3] -= LAY;
    } else if (s.bay < 0) {
      slab(world, [p(a0, e[0]), p(a1, e[1]), p(a1, e[1] + LAY), p(a0, e[0] + LAY)], y0 - 0.004, MAT.asphalt, 1 / 8, KEPT, SURF.asphalt);
      e[0] += LAY;
      e[1] += LAY;
    }
    slab(world, [p(a0, e[0]), p(a1, e[1]), p(a1, e[2]), p(a0, e[3])], top, MAT.paving, 1 / 2, [0.98, 0.95, 0.9], SURF.asphalt);
    const t = world.tileAt(...p(a0 + STEP / 2, (e[0] + e[3]) / 2));
    const kerb = (d0: number, d1: number, side: 1 | -1) => {
      const q0 = p(a0, d0), q1 = p(a1, d1);
      world.face(t, [[q0[0], y0, q0[1]], [q1[0], y0, q1[1]], [q1[0], top, q1[1]], [q0[0], top, q0[1]]], [[0, 0], [STEP, 0], [STEP, 0.33], [0, 0.33]], { mat: MAT.kerb, collide: SURF.kerb, normal: [n[0] * side, 0, n[1] * side] });
    };
    if (!s.first) kerb(e[0], e[1], -1);
    kerb(e[3], e[2], 1);
    if (f.y > 1) {
      // Seen from the road below.
      const q = [p(a0, e[0]), p(a1, e[1]), p(a1, e[2]), p(a0, e[3])].map((c) => [c[0], f.y - 0.9, c[1]] as V3);
      world.face(t, q, [[0, 0], [1.5, 0], [1.5, 1], [0, 1]], { mat: MAT.concrete, normal: [0, -1, 0] });
    }
  }
  if (f.y > 1) for (const s of strips) for (const i of [rows.findIndex((r) => r.length === count), rows.findLastIndex((r) => r.length === count)]) {
    // A deck's paving ends in a wall, like the deck itself.
    if (i < 0) continue;
    const d0 = s.from(rows[i]), d1 = s.to(rows[i]), c = p(i * STEP, (d0 + d1) / 2);
    if (d1 - d0 > 0.5) world.box(world.tileAt(c[0], c[1]), [c[0], y0 + 0.4, c[1]], [(d1 - d0) / 2 + 0.1, 0.65, 0.12], facing(u), { mat: MAT.concrete, color: [0.88, 0.87, 0.84], collide: SURF.kerb });
  }
  const ok = (a: number) => a > 2 && a < f.len - 2 && rows[Math.floor(a / STEP)]?.length === count && rows[Math.floor(a / STEP) + 1]?.length === count;
  const lane = (a: number, g: (r: [number, number][]) => number) => {
    const i = Math.min(N - 1, Math.floor(a / STEP)), k = a / STEP - i;
    return g(rows[i]) * (1 - k) + g(rows[i + 1]) * k;
  };
  const car = (a: number, d: number, kind: number, back = false) => {
    const q = p(a, d);
    life.cars.push([r2(q[0]), r2(y0), r2(q[1]), +(facing(u) + (back ? Math.PI : 0) + (rnd() - 0.5) * 0.05).toFixed(3), kind]);
  };
  const person = (a: number, d: number, what: number, yaw = rnd() * 6.28) => {
    const q = p(a, d);
    life.folk.push([r2(q[0]), r2(top), r2(q[1]), +yaw.toFixed(2), what]);
  };
  const line = (a: number, d0: number, d1: number, w = 0.1) => slab(world, [p(a - w / 2, d0), p(a + w / 2, d0), p(a + w / 2, d1), p(a - w / 2, d1)], y0 + 0.014, MAT.paint, 1, PAINT);

  for (const s of strips) {
    const taxis = s.bay < 0 || (s.bay > 0 && !s.first);
    if (s.bay) for (let a = 6; a < f.len - 6; a += 6.4) {
      if (!ok(a) || !ok(a + 6)) continue;
      const edge = s.bay > 0 ? lane(a + 3, s.to) - LAY : lane(a + 3, s.from), mid = edge + LAY / 2;
      line(a, edge, edge + LAY);
      const h = rnd();
      if (taxis ? h < 0.88 : h < 0.72) car(a + 3.2, mid, taxis ? (h < 0.8 ? 0 : 6) : h < 0.12 ? 0 : h < 0.3 ? 1 : h < 0.42 ? 2 : h < 0.56 ? 3 : 4);
      // Beside the cars: someone loading, a driver waiting.
      const kerb = s.bay > 0 ? edge - 0.8 : edge + LAY + 0.8;
      if (rnd() < (taxis ? 0.4 : 0.75)) person(a + 1.2 + rnd() * 3, kerb, taxis ? 0 : 1 + (rnd() < 0.5 ? 1 : 0), facing(n) + (s.bay > 0 ? 0 : Math.PI) + (rnd() - 0.5));
    }
    // Lamps on the far pavement of a kerb at street level (decks have their own).
    if (s.bay < 0) for (let a = 14; a < f.len - 6; a += 26) if (ok(a)) {
      const q = p(a, lane(a, s.from) + LAY + 0.5);
      world.prop(world.tileAt(q[0], q[1]), PROP.streetlight, q[0], top, q[1], facing(scale(n, -1)), 1, 1, 1, [1, 0.95, 0.85]);
    }
    // Along the pavement: groups on the way in, bollards at the kerb, planters.
    for (let a = 8; a < f.len - 8; a += 13) {
      if (!ok(a)) continue;
      const d0 = Math.max(0.2, lane(a, s.from)) + (s.bay < 0 ? LAY : 0), d1 = lane(a, s.to) - (s.bay > 0 ? LAY : 0), w = d1 - d0;
      if (w > 2.9) {
        for (let k = 0, m = s.first ? 2 + Math.floor(rnd() * 2) : 1; k < m; k++) person(a + rnd() * 9, d0 + 0.9 + rnd() * (w - 2), s.first ? (rnd() < 0.45 ? 1 : rnd() < 0.6 ? 2 : 0) : 0, facing(n) + Math.PI + (rnd() - 0.5) * 1.6);
        if (!s.first) planter(world, p(a + 6, d0 + 0.75), top, u, 1.9, rnd);
      } else if (w > 1.6) planter(world, p(a + 6, d0 + 0.62), top, u, 1.6, rnd);
      if (s.first) for (let b = 0; b < 13; b += 2.6) if (ok(a + b)) {
        const q = p(a + b, lane(a + b, s.to) - LAY - 0.3);
        world.prop(world.tileAt(q[0], q[1]), PROP.bollard, q[0], top, q[1], 0, 1, 1, 1);
      }
    }
  }
  // Doors with their numbers over them, along the wall.
  for (let k = 0; k < o.doors; k++) {
    const a = (f.len * (k + 0.5)) / o.doors;
    if (!ok(a)) continue;
    const q = p(a, 0.12), t = world.tileAt(q[0], q[1]);
    const w = (h: number, d: number, ya: number, yb: number, c: RGB) => world.wall(t, p(a - h, d), p(a + h, d), ya, yb, n, { mat: PAINTED, color: c });
    w(3.1, 0.14, top, top + 3.1, [0.75, 0.77, 0.79]);
    w(2.85, 0.17, top + 0.05, top + 2.9, [0.05, 0.08, 0.1]);
    for (const c of [-1.42, 0, 1.42]) w(0.05, 0.19, top, top + 2.9, [0.75, 0.77, 0.79]);
    const b = p(a, 1.6);
    world.box(t, [p(a, 0.9)[0], top + 3.3, p(a, 0.9)[1]], [3.4, 0.1, 0.9], facing(n), { mat: PAINTED, color: PALE });
    life.boards.push([r2(b[0]), r2(top + 3.95), r2(b[1]), +facing(n).toFixed(3), 3, 0.8, STYLE.gate, `Gate ${k + 1}`]);
    // Seen by drivers coming along the kerb.
    const c = p(a - 4.2, Math.min(3, lane(a, strips[0].to) - LAY - 0.6));
    post(world, c, top, top + 3.6, 0.06, STEEL);
    life.boards.push([r2(c[0] - u[0] * 0.12), r2(top + 3.2), r2(c[1] - u[1] * 0.12), +facing(scale(u, -1)).toFixed(3), 1.5, 0.8, STYLE.gate, `${k + 1}`]);
    if (k % 2) person(a + 2.4, 1.3, 4, facing(n));
  }
  // Overhead signs across the lanes.
  o.signs.forEach((words, k) => {
    const a = 16 + ((f.len - 40) * k) / Math.max(1, o.signs.length);
    const s = strips.find((q) => !q.first) ?? strips[0];
    if (!ok(a)) return;
    const l = typical[Math.min(1, count - 1)], i = Math.min(1, count - 1);
    const d0 = lane(a, (r) => r[i][0]) - 0.45, d1 = lane(a, (r) => r[i][1]) + (s ? 0.45 : 0.45), mid = (d0 + d1) / 2;
    void l;
    for (const d of [d0, d1]) post(world, p(a, d), y0, y0 + 6.7, 0.14, STEEL, true);
    const c = p(a, mid);
    world.box(world.tileAt(c[0], c[1]), [c[0], y0 + 6.7, c[1]], [(d1 - d0) / 2, 0.12, 0.12], facing(u), { mat: PAINTED, color: STEEL });
    const b = sub(c, scale(u, 0.16));
    life.boards.push([r2(b[0]), r2(y0 + 5.9), r2(b[1]), +facing(scale(u, -1)).toFixed(3), d1 - d0 - 0.6, 1.5, STYLE.way, words]);
    const back = add(c, scale(u, 0.02)), hw = (d1 - d0 - 0.6) / 2;
    world.wall(world.tileAt(c[0], c[1]), add(back, scale(n, -hw)), add(back, scale(n, hw)), y0 + 5.15, y0 + 6.65, u, { mat: PAINTED, color: STEEL });
  });
}

/** A flat canopy on slim columns over a ground-level kerb, with the terminal's name along its edge. */
export function emitCanopy(world: TileWorld, f: Front, depth: number, h: number, column: number) {
  const p = (a: number, d: number): P => add(f.o, add(scale(f.u, a), scale(f.n, d)));
  for (let a = 0; a < f.len - 1; a += 24) {
    const e = Math.min(f.len, a + 24), ring = positive([p(a, -0.5), p(e, -0.5), p(e, depth), p(a, depth)]), m = p((a + e) / 2, depth / 2), t = world.tileAt(m[0], m[1]);
    world.prism(t, ring, h, h + 0.9, { mat: PAINTED, color: [0.93, 0.93, 0.92] });
    world.flat(t, ring, h, { mat: PAINTED, color: [0.72, 0.68, 0.6], down: true });
    const q = p((a + e) / 2, column);
    world.lathe(world.tileAt(q[0], q[1]), q[0], q[1], [[0.3, 0], [0.3, h * 0.7], [1.3, h]], 8, { mat: MAT.steel, color: [0.85, 0.86, 0.87] });
    world.box(world.tileAt(q[0], q[1]), [q[0], 1, q[1]], [0.3, 1, 0.3], 0, { mat: PAINTED, color: [0.85, 0.86, 0.87], noBottom: true, collide: SURF.kerb });
  }
}

// --- Car parks ----------------------------------------------------------------------------------------
/** A marked car park: tarmac, bays, lamps, a hedge and cars in about `fill` of the bays. */
export function emitCarPark(world: TileWorld, net: RoadNet, ring: P[], life: Life, fill = 0.55, sign = 'Parking') {
  ring = positive(cleanRing(ring));
  const b = obb(ring), v = perp(b.u), rnd = mulberry32(Math.round(Math.abs(b.c[0] * 13 + b.c[1])));
  const p = (a: number, d: number): P => add(b.c, add(scale(b.u, a), scale(v, d)));
  const clear = (q: P, m: number) => {
    let ok = pointInPoly(q, ring);
    if (ok) carriagewaysNear(net, q, m, (_e, _g, y) => { if (y < 4) ok = false; });
    return ok;
  };
  const cells = 24;
  // (In pieces of up to 24 m: each lands in its own tile.)
  for (let a = -b.hu; a < b.hu; a += cells) for (let d = -b.hv; d < b.hv; d += cells) {
    const q = [p(a, d), p(Math.min(b.hu, a + cells), d), p(Math.min(b.hu, a + cells), Math.min(b.hv, d + cells)), p(a, Math.min(b.hv, d + cells))];
    if (q.every((c) => pointInPoly(lerp2(c, lerp2(q[0], q[2], 0.5), 0.02), ring))) slab(world, q, 0.016, MAT.asphalt, 1 / 8, KEPT, SURF.asphalt);
    else {
      let cut: P[] = q;
      // The lot's edge: the square cut by each side it crosses (lots are near enough convex).
      for (let i = 0; i < ring.length && cut.length; i++) {
        const s = ring[i], e = norm(sub(ring[(i + 1) % ring.length], s)), side = (c: P) => e[0] * (c[1] - s[1]) - e[1] * (c[0] - s[0]);
        if (q.every((c) => side(c) >= 0) || !crosses(q, s, ring[(i + 1) % ring.length])) continue;
        const next: P[] = [];
        cut.forEach((c, k) => {
          const z = cut[(k + 1) % cut.length], sc = side(c), sz = side(z);
          if (sc >= 0) next.push(c);
          if (sc >= 0 !== sz >= 0) next.push(lerp2(c, z, sc / (sc - sz)));
        });
        cut = next;
      }
      const mid = cut.length > 2 ? centroid(positive(cut)) : null;
      if (mid && pointInPoly(mid, ring)) world.flat(world.tileAt(mid[0], mid[1]), positive(cleanRing(cut)), 0.016, { mat: MAT.asphalt, color: KEPT, uvScale: 1 / 8, collide: SURF.asphalt });
    }
  }
  const BAY = 2.6, DEEP = 5, AISLE = 6.4, MOD = DEEP * 2 + AISLE;
  let n = 0, cars = 0;
  for (let d = -b.hv + 1.5; d + MOD <= b.hv; d += MOD) for (const [d0, dir] of [[d, 1], [d + DEEP + AISLE, -1]] as const) {
    let run = 0;
    for (let a = -b.hu + 2; a + BAY < b.hu - 1; a += BAY) {
      const q = p(a + BAY / 2, d0 + DEEP / 2);
      if (![p(a, d0), p(a + BAY, d0), p(a, d0 + DEEP), p(a + BAY, d0 + DEEP)].every((c) => clear(c, 1.2))) {
        run = 0;
        continue;
      }
      // Every ninth bay is a bed with a lamp.
      if (++run % 11 === 0) {
        planter(world, q, 0.016, v, 1.9, rnd);
        if (run % 22 === 0) world.prop(world.tileAt(q[0], q[1]), PROP.streetlight, q[0], 0, q[1], facing(scale(v, -dir)), 1, 0.85, 1, [1, 0.95, 0.85]);
        continue;
      }
      n++;
      slab(world, [p(a - 0.05, d0), p(a + 0.05, d0), p(a + 0.05, d0 + DEEP), p(a - 0.05, d0 + DEEP)], 0.03, MAT.paint, 1, PAINT);
      if (rnd() > fill) continue;
      const h = rnd();
      life.cars.push([r2(q[0]), 0.016, r2(q[1]), +(facing(scale(v, rnd() < 0.7 ? -dir : dir)) + (rnd() - 0.5) * 0.05).toFixed(3), h < 0.3 ? 1 : h < 0.55 ? 2 : h < 0.8 ? 3 : h < 0.94 ? 4 : 0]);
      cars++;
    }
  }
  // The blue P, at the corner nearest a road.
  let best: P | null = null, bd = Infinity;
  for (const q of ring) {
    const g = net.grid.nearest(q, 60);
    if (g && g.d < bd) [best, bd] = [lerp2(q, b.c, 0.06), g.d];
  }
  if (best && clear(best, 0.8)) {
    const g = net.grid.nearest(best, 80)!, h = norm(sub(g.q, best));
    post(world, best, 0, 4.4, 0.08, STEEL);
    life.boards.push([r2(best[0] + h[0] * 0.12), 4, r2(best[1] + h[1] * 0.12), +facing(h).toFixed(3), 3.2, 1.1, STYLE.name, `P  ${sign}`]);
  }
  return { bays: n, cars };
}
function crosses(q: P[], a: P, b: P) {
  const s = (p: P, x: P, y: P) => (y[0] - x[0]) * (p[1] - x[1]) - (y[1] - x[1]) * (p[0] - x[0]);
  if (q.some((_, i) => s(a, q[i], q[(i + 1) % 4]) * s(b, q[i], q[(i + 1) % 4]) < 0 && s(q[i], a, b) * s(q[(i + 1) % 4], a, b) < 0)) return true;
  return pointInPoly(a, q) || pointInPoly(b, q);
}

/** Cars left along the small roads round the hotels, each on its own bit of tarmac beside the lane. */
export function emitKerbParking(world: TileWorld, net: RoadNet, inside: (p: P) => boolean, blocks: P[][]): number[][] {
  const out: number[][] = [], rnd = mulberry32(611);
  for (const e of net.edges) {
    if (e.spec.cls !== 'service' || e.len < 24 || e.elev.some((v) => v > 0.3)) continue;
    for (let d = 9; d < e.len - 9; d += 6.1) for (const side of [1, -1]) {
      if (rnd() < 0.55) continue;
      const { p, dir } = at(e.pts, e.cum, d), n = scale(perp(dir), side), c = add(p, scale(n, e.spec.halfW + 1.25));
      if (!inside(c)) continue;
      const pad = rect(c, dir, n, -2.9, 2.9, -1.25, 1.2);
      let ok = !blocks.some((b) => pad.some((q) => pointInPoly(q, b)));
      for (const q of [...pad.slice(2), lerp2(pad[2], pad[3], 0.5), c]) if (ok) carriagewaysNear(net, q, 0.4, (o) => { if (o !== e || q !== c) ok = false; });
      if (!ok || out.some((o) => dist([o[0], o[2]], c) < 5.6)) continue;
      slab(world, pad, 0.02, MAT.asphalt, 1 / 8, KEPT, SURF.asphalt);
      const h = rnd();
      out.push([r2(c[0]), 0.02, r2(c[1]), +facing(scale(dir, side > 0 ? -1 : 1)).toFixed(3), h < 0.25 ? 0 : h < 0.45 ? 1 : h < 0.6 ? 2 : h < 0.85 ? 3 : 4]);
    }
  }
  return out;
}

// --- Glass blocks ---------------------------------------------------------------------------------------
export type Glass = (world: TileWorld, t: ReturnType<TileWorld['tileAt']>, ring: P[], y0: number, y1: number, far: boolean, tint?: RGB) => void;
/**
 * A hotel or office: stone and shop glass at street level, a curtain wall or bands of window and
 * stone above, plant on the roof, and its name along the top.
 */
export function emitBlock(world: TileWorld, ring: P[], H: number, kind: number, glass: Glass, inset: (r: P[], d: number) => P[], life: Life | null, name?: string, toward?: P) {
  ring = positive(cleanRing(ring, 1.2));
  if (ring.length < 3) return;
  const c = centroid(ring), t = world.tileAt(c[0], c[1]);
  const STONE: RGB[] = [[0.86, 0.82, 0.74], [0.78, 0.79, 0.8], [0.72, 0.62, 0.52], [0.92, 0.91, 0.88]];
  const TINT: RGB[] = [[1, 1, 1], [0.75, 0.95, 0.9], [1, 0.9, 0.75], [0.7, 0.8, 1]];
  const stone = STONE[kind % 4], tint = TINT[(kind >> 1) % 4];
  // Street level.
  world.prism(t, ring, 0, 0.7, { mat: MAT.concrete, color: stone, noTop: true });
  glass(world, t, ring, 0.7, 4.6, false, tint);
  const lip = inset(ring, -0.9), good = signedArea(lip) > signedArea(ring);
  world.prism(t, good ? lip : ring, 4.6, 5.3, { mat: MAT.concrete, color: stone });
  if (good) world.flat(t, lip, 4.6, { mat: MAT.concrete, color: stone, down: true });
  if (kind % 2) glass(world, t, ring, 5.3, H - 1, false, tint);
  else {
    // Bands: window, then slab.
    const n = Math.max(1, Math.round((H - 6) / 3.7)), h = (H - 1 - 5.3) / n;
    glass(world, t, ring, 5.3, H - 1, true, tint);
    const rim = inset(ring, -0.28);
    for (let k = 0; k < n; k++) {
      const y = 5.3 + k * h;
      for (let i = 0; i < rim.length; i++) {
        const a = rim[i], b = rim[(i + 1) % rim.length], L = dist(a, b);
        if (L < 0.3) continue;
        world.wall(t, a, b, y + h - 1.25, y + h, [(b[1] - a[1]) / L, -(b[0] - a[0]) / L], { mat: MAT.concrete, color: stone, uScale: 0.25, vScale: 0.25 });
      }
    }
  }
  world.prism(t, inset(ring, -0.35), H - 1, H + 0.6, { mat: MAT.concrete, color: stone, noTop: true });
  world.flat(t, ring, H, { mat: MAT.roof, color: [0.8, 0.8, 0.8], uvScale: 1 / 6 });
  const b = obb(ring), core = [b.hu * 0.35, b.hv * 0.35];
  if (pointInPoly(b.c, ring)) world.box(t, [b.c[0], H + 1.6, b.c[1]], [core[0], 1.6, core[1]], Math.atan2(-b.u[1], b.u[0]), { mat: PAINTED, color: [0.66, 0.68, 0.7], noBottom: true });
  world.wallCollider(t, ring, -0.5, 8, SURF.asphalt);
  if (!name || !life) return;
  // The name goes on the longest wall that looks at `toward`, or at the street.
  let best = -1, score = 0;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i], e = ring[(i + 1) % ring.length], L = dist(a, e), out: P = [(e[1] - a[1]) / L, -(e[0] - a[0]) / L];
    const s = L * (toward ? 0.2 + Math.max(0, dot(out, norm(sub(toward, lerp2(a, e, 0.5))))) : 1);
    if (s > score) [best, score] = [i, s];
  }
  const a = ring[best], e = ring[(best + 1) % ring.length], L = dist(a, e), out: P = [(e[1] - a[1]) / L, -(e[0] - a[0]) / L];
  const m = add(lerp2(a, e, 0.5), scale(out, 0.55)), w = Math.min(L * 0.7, 6 + name.length * 1.15);
  life.boards.push([r2(m[0]), r2(H - 2.4), r2(m[1]), +facing(out).toFixed(3), r1(w), r1(w * 0.13 + 0.6), STYLE.crown, name]);
  // And a smaller one over its door.
  const d = add(lerp2(a, e, 0.5), scale(out, 1.0));
  life.boards.push([r2(d[0]), 5, r2(d[1]), +facing(out).toFixed(3), Math.min(9, w * 0.6), 0.9, STYLE.crown, name]);
}

/** A multi-storey car park: open decks with a car or two showing. */
export function emitDecks(world: TileWorld, ring: P[], levels: number, inset: (r: P[], d: number) => P[]) {
  ring = positive(cleanRing(ring, 2));
  const c = centroid(ring), t = world.tileAt(c[0], c[1]), core = inset(ring, 3.5), H = levels * 3.3;
  world.prism(t, core, 0, H, { mat: PAINTED, color: [0.1, 0.105, 0.11], noTop: true });
  for (let k = 1; k <= levels; k++) {
    const y = k * 3.3;
    world.prism(t, ring, y - 0.45, y + 0.85, { mat: MAT.concrete, color: [0.88, 0.87, 0.84], noTop: true });
    world.flat(t, ring, y - 0.45, { mat: MAT.concrete, color: [0.5, 0.5, 0.5], down: true });
  }
  world.flat(t, ring, H, { mat: MAT.asphalt, color: KEPT, uvScale: 1 / 8 });
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i], b = ring[(i + 1) % ring.length], L = dist(a, b), n = Math.max(1, Math.round(L / 11));
    for (let k = 0; k < n; k++) {
      const q = lerp2(a, b, k / n);
      world.box(t, [q[0], H / 2, q[1]], [0.3, H / 2, 0.3], 0, { mat: MAT.concrete, color: [0.8, 0.79, 0.76], noBottom: true });
    }
  }
  world.wallCollider(t, ring, -0.5, 8, SURF.kerb);
}

// --- Lawns, avenue trees, hoardings -----------------------------------------------------------------------
/**
 * The open ground beside the public roads: mown grass instead of bare earth, out to `reach` metres of
 * a road, with a tree here and there. `skip`: the airfield (it has its own grass) and what must stay
 * as it is.
 */
export function emitLawns(world: TileWorld, net: RoadNet, occ: Occupancy, bounds: [number, number, number, number], reach: number, skip: (p: P) => boolean) {
  const C = 16, [x0, z0, x1, z1] = bounds, W = Math.ceil((x1 - x0) / C), H = Math.ceil((z1 - z0) / C), c = new Uint8Array(W * H), rnd = mulberry32(9191);
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
    const p: P = [x0 + (i + 0.5) * C, z0 + (j + 0.5) * C];
    if (skip(p)) continue;
    const g = net.grid.nearest(p, reach);
    if (g && g.d < reach) c[j * W + i] = 1;
  }
  let area = 0, trees = 0;
  // Whole rectangles, cut at the tiles.
  const T = Math.round(world.size / C);
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
    if (!c[j * W + i]) continue;
    const iMax = (Math.floor(i / T) + 1) * T, jMax = (Math.floor(j / T) + 1) * T;
    let w = 1, h = 1;
    while (i + w < Math.min(W, iMax) && c[j * W + i + w]) w++;
    for (; j + h < Math.min(H, jMax); h++) {
      let full = true;
      for (let k = 0; k < w && full; k++) if (!c[(j + h) * W + i + k]) full = false;
      if (!full) break;
    }
    for (let b = 0; b < h; b++) c.fill(0, (j + b) * W + i, (j + b) * W + i + w);
    const a: P = [x0 + i * C, z0 + j * C], e: P = [a[0] + w * C, a[1] + h * C];
    slab(world, [a, [e[0], a[1]], e, [a[0], e[1]]], 0.008, MAT.grass, 1 / 6, [0.8, 0.88, 0.66]);
    area += w * h * C * C;
    for (let k = 0; k < (w * h * C * C) / 2600; k++) {
      const p: P = [a[0] + rnd() * w * C, a[1] + rnd() * h * C], q = 2.2;
      if (!occ.free([[p[0] - q, p[1] - q], [p[0] + q, p[1] - q], [p[0] + q, p[1] + q], [p[0] - q, p[1] + q]])) continue;
      const s = 0.8 + rnd() * 0.4, g = 0.8 + rnd() * 0.2;
      world.prop(world.tileAt(p[0], p[1]), PROP.tree, p[0], 0, p[1], rnd() * 6.28, s, s, s, [g, g, g * 0.95]);
      trees++;
    }
  }
  return { area: Math.round(area), trees };
}

/** Big advertising boards on a single column beside the main roads, facing the traffic. */
export function emitHoardings(world: TileWorld, net: RoadNet, occ: Occupancy, life: Life, skip: (p: P) => boolean, ads: string[]) {
  const done: P[] = [];
  let k = 0;
  for (const e of [...net.edges].filter((q) => q.spec.rank >= 3 && q.len > 60).sort((a, b) => b.len - a.len)) for (let d = 30; d < e.len - 20; d += 45) {
    const { p, dir } = at(e.pts, e.cum, d);
    if (elevAt(e, d) > 0.5 || done.some((q) => dist(p, q) < 230)) continue;
    for (const side of [1, -1]) {
      const n = scale(perp(dir), side), q = add(p, scale(n, e.spec.halfW + Math.max(e.spec.swL, e.spec.swR) + 9));
      if (skip(q)) continue;
      let ok = occ.free(rect(q, dir, n, -3, 3, -5, 7));
      if (ok) carriagewaysNear(net, q, 6.8, (o) => { if (o !== e) ok = false; });
      if (!ok) continue;
      occ.markPoly(rect(q, dir, n, -4, 4, -6, 8), 0);
      const t = world.tileAt(q[0], q[1]), yaw = facing(dir);
      world.lathe(t, q[0], q[1], [[0.42, 0], [0.36, 8.2]], 8, { mat: MAT.steel, color: STEEL });
      world.box(t, [q[0], 1, q[1]], [0.35, 1, 0.35], 0, { mat: PAINTED, color: STEEL, noBottom: true, collide: SURF.kerb });
      world.box(t, [q[0], 10.4, q[1]], [6, 2.5, 0.22], yaw, { mat: PAINTED, color: [0.3, 0.32, 0.34] });
      for (const s of [1, -1]) {
        const b = add(q, scale(dir, s * 0.24));
        life.boards.push([r2(b[0]), 10.4, r2(b[1]), +facing(scale(dir, s)).toFixed(3), 11.6, 4.7, STYLE.ad, ads[k++ % ads.length]]);
      }
      done.push(p);
      break;
    }
  }
  return done.length;
}

// --- Aerocity -----------------------------------------------------------------------------------------------
/** An empty lot made into a block of the business district: paving, towers round a plaza, some parking. */
export function emitLot(world: TileWorld, net: RoadNet, occ: Occupancy, empty: (r: P[]) => boolean, ring: P[], life: Life, glass: Glass, inset: (r: P[], d: number) => P[], names: string[], seed: number) {
  ring = positive(cleanRing(ring));
  const b = obb(ring), v = perp(b.u), rnd = mulberry32(seed);
  const p = (a: number, d: number): P => add(b.c, add(scale(b.u, a), scale(v, d)));
  const CW = 62, CD = 54, nu = Math.max(1, Math.floor((2 * b.hu) / CW)), nv = Math.max(1, Math.floor((2 * b.hv) / CD));
  const wu = (2 * b.hu) / nu, wv = (2 * b.hv) / nv;
  let built = 0;
  for (let i = 0; i < nu; i++) for (let j = 0; j < nv; j++) {
    const a = -b.hu + (i + 0.5) * wu, d = -b.hv + (j + 0.5) * wv, half = [wu / 2 - 9, wv / 2 - 9];
    const lot = [p(a - half[0], d - half[1]), p(a + half[0], d - half[1]), p(a + half[0], d + half[1]), p(a - half[0], d + half[1])];
    if (!lot.every((q) => pointInPoly(q, ring)) || !empty(lot)) continue;
    // (Building sites are kept clear by the caller's map of what is taken, so the roads are looked at here.)
    let road = false;
    for (let k = 0; k < 4 && !road; k++) for (let m = 0; m <= 6 && !road; m++) carriagewaysNear(net, lerp2(lot[k], lot[(k + 1) % 4], m / 6), 5, () => { road = true; });
    if (road) continue;
    const pad = [p(a - half[0] - 6, d - half[1] - 6), p(a + half[0] + 6, d - half[1] - 6), p(a + half[0] + 6, d + half[1] + 6), p(a - half[0] - 6, d + half[1] + 6)];
    if ((i + j * 2) % 4 === 3) {
      // A square: paving, trees in beds, people.
      slab(world, pad, 0.014, MAT.sandstonePave, 1 / 3, [0.95, 0.93, 0.9]);
      for (let k = 0; k < 8; k++) {
        const q = p(a + (k % 4 - 1.5) * half[0] * 0.55, d + (k < 4 ? -0.6 : 0.6) * half[1]);
        planter(world, add(q, scale(v, 1.6)), 0.014, b.u, 2, rnd);
        const s = 0.7 + rnd() * 0.2;
        world.prop(world.tileAt(q[0], q[1]), PROP.tree, q[0], 0, q[1], rnd() * 6.28, s, s, s);
      }
      for (let k = 0; k < 7; k++) {
        const q = p(a + (rnd() - 0.5) * half[0] * 1.6, d + (rnd() - 0.5) * half[1] * 0.7);
        life.folk.push([r2(q[0]), 0.02, r2(q[1]), +(rnd() * 6.28).toFixed(2), 0]);
      }
    } else {
      slab(world, pad, 0.012, MAT.paving, 1 / 2, [0.95, 0.94, 0.92]);
      // An L or a slab, so no two look alike.
      const cut = rnd() < 0.5 ? 0.45 : 0, h0 = half[0], h1 = half[1];
      const foot = cut ? [p(a - h0, d - h1), p(a + h0, d - h1), p(a + h0, d + h1 * (1 - 2 * cut)), p(a + h0 * (1 - 2 * cut), d + h1 * (1 - 2 * cut)), p(a + h0 * (1 - 2 * cut), d + h1), p(a - h0, d + h1)] : lot;
      const near = net.grid.nearest(p(a, d), 200);
      setSeamClip(false);
      emitBlock(world, foot, 22 + Math.floor(rnd() * 6) * 3.7, Math.floor(rnd() * 8), glass, inset, life, names[(seed + built) % names.length], near?.q);
      setSeamClip(true);
      built++;
    }
    occ.markPoly(positive(pad), 1);
  }
  return built;
}

// --- Beside the runway --------------------------------------------------------------------------------------
/** A fire station: bays with their doors up, crash tenders out front (drawn by the game), a watch tower. */
export function emitFireStation(world: TileWorld, o: P, u: P, n: P, life: Life, glass: Glass) {
  const p = (a: number, d: number): P => add(o, add(scale(u, a), scale(n, d))), t = world.tileAt(o[0], o[1]);
  const RED: RGB = [0.72, 0.09, 0.07], WALL: RGB = [0.9, 0.89, 0.86];
  const hall = positive([p(-24, 0), p(24, 0), p(24, 18), p(-24, 18)]);
  world.prism(t, hall, 0, 7.5, { mat: PAINTED, color: WALL, noTop: true, collide: SURF.kerb });
  world.flat(t, hall, 7.5, { mat: PAINTED, color: [0.7, 0.72, 0.74] });
  world.prism(t, positive([p(-24.5, -0.4), p(24.5, -0.4), p(24.5, 0.3), p(-24.5, 0.3)]), 6, 8.2, { mat: PAINTED, color: RED });
  for (let k = 0; k < 6; k++) world.wall(t, p(-20 + k * 8 - 3, -0.06), p(-20 + k * 8 + 3, -0.06), 0, 5.2, scale(n, -1), { mat: PAINTED, color: k % 3 === 1 ? [0.06, 0.06, 0.07] : RED });
  const m = p(0, -0.55);
  life.boards.push([r2(m[0]), 7.1, r2(m[1]), +facing(scale(n, -1)).toFixed(3), 18, 1.6, STYLE.crown, 'Airport Fire Station']);
  // Watch tower.
  const c = p(30, 9), sq = (r: number) => positive([[c[0] - r, c[1] - r], [c[0] + r, c[1] - r], [c[0] + r, c[1] + r], [c[0] - r, c[1] + r]] as P[]);
  world.prism(t, sq(2.4), 0, 19, { mat: PAINTED, color: WALL, collide: SURF.kerb });
  glass(world, t, sq(3.6), 19, 22.4, false);
  world.prism(t, sq(4.1), 22.4, 23.2, { mat: PAINTED, color: RED });
  world.flat(t, sq(3.6), 19, { mat: PAINTED, color: WALL, down: true });
}

/** Everything of OSM's `ways` that runs where the terminal's new forecourt goes is replaced by one road along it. */
export const wayOf = (id: number, nodes: number[], tags: Record<string, string>): OsmWay => ({ type: 'way', id, nodes, tags } as unknown as OsmWay);
export { rect, slab, post, facing, cumulative };
