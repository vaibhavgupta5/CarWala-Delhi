import { type P, at, mulberry32, pointInPoly } from './geo.ts';
import { MAT, PROP, SURF, type TileWorld, type V3, type RGB } from './mesh.ts';
import { ROAD_Y, carriagewaysNear, elevAt, decal, GRIME, type RoadNet, type Edge } from './roads.ts';
import type { Occupancy } from './buildings.ts';

/**
 * Street furniture: neem and peepal trees, street lights on main roads, and
 * Old Delhi's electricity poles with their sagging, tangled overhead wires.
 * Everything but the wires is an instanced prop. Only big tree trunks get
 * static colliders: poles, lamp posts and young trees are breakable and are
 * collided at runtime (src/world/Breakables.ts) from the prop positions.
 */

const CANOPY: RGB[] = [
  [0.29, 0.42, 0.18], [0.24, 0.37, 0.15], [0.34, 0.45, 0.2], [0.3, 0.38, 0.16], [0.38, 0.47, 0.22],
];

/** Vertical collider box (four sides) around a post. */
function post(world: TileWorld, x: number, y: number, z: number, r: number, h: number) {
  const t = world.tileAt(x, z);
  if (!t) return;
  const c: P[] = [[x - r, z - r], [x + r, z - r], [x + r, z + r], [x - r, z + r]];
  for (let i = 0; i < 4; i++) {
    const a = c[i], b = c[(i + 1) % 4];
    world.solid(t, [[a[0], y - 0.3, a[1]], [b[0], y - 0.3, b[1]], [b[0], y + h, b[1]], [a[0], y + h, a[1]]], SURF.asphalt);
  }
}

/** Trunk clearance from any carriageway's edge, metres. */
const TREE_CLEAR = 1;
/** Trees that would have stood in a road (another road at a junction, a slip road, under a deck). */
let treesOnRoad = 0;

/** True if (x, z) is on a road, or within TREE_CLEAR of one (at any height: decks included). */
function onRoad(net: RoadNet, x: number, z: number) {
  let hit = false;
  net.grid.forEachNear([x, z], 20, (d, e) => {
    if (d < e.spec.halfW + TREE_CLEAR) hit = true;
  });
  return hit;
}

function tree(world: TileWorld, net: RoadNet, x: number, y: number, z: number, rnd: () => number) {
  const t = world.tileAt(x, z);
  if (!t) return false;
  if (onRoad(net, x, z)) {
    treesOnRoad++;
    return false;
  }
  const s = 0.75 + rnd() * 0.6;
  world.prop(t, PROP.tree, x, y, z, rnd() * Math.PI * 2, s, s * (0.85 + rnd() * 0.35), s, CANOPY[Math.floor(rnd() * CANOPY.length)]);
  // Old trees are immovable; young ones (s <= 1.05) can be snapped by a fast car.
  if (s > 1.05) post(world, x, y, z, 0.22 * s, 2.5);
  return true;
}

/** Positions every `step` metres along an edge on one side, skipping junction mouths. */
function along(e: Edge, step: number, offset: number, side: 1 | -1, phase: number, cb: (p: P, dir: P, y: number, d: number) => void) {
  const start = e.cutA + 5 + phase, end = e.len - e.cutB - 5;
  for (let d = start; d < end; d += step) cb(...beside(e, d, offset, side), d);
}

/** The point `offset` m to one side of an edge at distance d along it, the edge's direction and height there. */
function beside(e: Edge, d: number, offset: number, side: 1 | -1): [P, P, number] {
  const { p, dir } = at(e.pts, e.cum, d);
  // Left normal of the way direction in the x-z plane.
  const n: P = [-dir[1], dir[0]];
  return [[p[0] + n[0] * offset * side, p[1] + n[1] * offset * side], dir, elevAt(e, d)];
}

/** Posts keep this far from any carriageway's kerb (m). */
const POST_CLEAR = 0.3;
/** Street lights and poles that would have stood in a lane (another road's, a deck's above or below). */
let postsInLane = 0;

/**
 * Can a post of height h stand at (x, z) with its foot at y? Not if any carriageway it would pass
 * through is within POST_CLEAR: a lane at its foot, a deck it would poke through, or one passing
 * over it. Decks well above its top (a flyover overhead) don't count.
 */
function postClear(net: RoadNet, p: P, y: number, h: number, own: Edge) {
  let ok = true;
  carriagewaysNear(net, p, POST_CLEAR, (e, gap, ry) => {
    // (Its own road only if it is in the lanes: deck lamps stand right on the parapet.)
    if (e === own && gap > 0) return;
    if (ry > y - 1.5 && ry < y + h + 1) ok = false;
  });
  return ok;
}

/**
 * Places a post `offset` m to the side of an edge at d, or up to 6 m either way along it if that
 * spot is in a lane. Returns where it went, or null.
 */
function placePost(net: RoadNet, e: Edge, d: number, offset: number, side: 1 | -1, h: number, yOf: (y: number) => number): [P, P, number] | null {
  for (const k of [0, 3, -3, 6, -6]) {
    const dd = d + k;
    if (dd < e.cutA + 2 || dd > e.len - e.cutB - 2) continue;
    const [p, dir, y] = beside(e, dd, offset, side);
    if (postClear(net, p, yOf(y), h, e)) return [p, dir, y];
  }
  postsInLane++;
  return null;
}

export function emitFurniture(world: TileWorld, net: RoadNet, occ: Occupancy, greens: P[][], overhead = true) {
  let trees = 0, lights = 0, deckLights = 0, poles = 0, wires = 0, guards = 0;
  const rnd = mulberry32(4242);
  treesOnRoad = 0;
  postsInLane = 0;
  const lamp = (p: P, dir: P, y: number, side: 1 | -1, er: () => number) => {
    const t = world.tileAt(p[0], p[1]);
    const n: P = [-dir[1] * side, dir[0] * side];
    // Yaw so the lamp arm (local +z) reaches back over the road.
    const yaw = Math.atan2(-n[0], -n[1]);
    world.prop(t, PROP.streetlight, p[0], y, p[1], yaw, 1, 1, 1, er() < 0.65 ? [1, 0.93, 0.8] : [1, 0.72, 0.4]);
  };

  for (const e of net.edges) {
    const s = e.spec;
    if (e.len < 20) continue;
    const er = mulberry32(e.id * 131 + 7);
    if (e.elev.some((v) => v > 0.6)) {
      // Flyovers and their ramps: lamps on the parapets, both sides, where the deck is up off the
      // ground (none on the street under it: those stood in its lanes or poked up through it).
      if (s.rank < 2) continue;
      for (const side of [1, -1] as const) {
        along(e, 30, s.halfW + 0.12, side, side > 0 ? 4 : 19, (_p, _dir, y0, d) => {
          if (y0 < 1.5) return;
          const spot = placePost(net, e, d, s.halfW + 0.12, side, 9.5, (y) => y + ROAD_Y);
          if (!spot) return;
          lamp(spot[0], spot[1], spot[2] + ROAD_Y, side, er);
          deckLights++;
        });
      }
      continue;
    }

    // Street lights on main roads: both sides, at the kerb line.
    if (s.rank >= 3) {
      for (const side of [1, -1] as const) {
        along(e, 34, s.halfW + 0.45, side, side > 0 ? 0 : 17, (_p, _dir, _y, d) => {
          const spot = placePost(net, e, d, s.halfW + 0.45, side, 9.5, (y) => y + ROAD_Y);
          if (!spot) return;
          lamp(spot[0], spot[1], spot[2] + ROAD_Y, side, er);
          lights++;
        });
      }
    }

    // Trees along roads with footpaths wide enough.
    for (const side of [1, -1] as const) {
      const sw = side > 0 ? s.swL : s.swR;
      if (sw < 2 || s.rank < 2) continue;
      along(e, 11 + er() * 6, s.halfW + sw - 0.7, side, er() * 8, (p, dir, y) => {
        if (er() < 0.45 && tree(world, net, p[0], y + ROAD_Y + 0.15, p[1], rnd)) {
          trees += 1;
          // A square pit of bare earth in the paving, and on the main roads often an iron guard.
          decal(world, p, y + ROAD_Y + 0.188, dir, 0.6, 0.6, GRIME.soil, (er() - 0.5) * 0.1);
          if (s.rank >= 3 && er() < 0.55) {
            world.prop(world.tileAt(p[0], p[1]), PROP.guard, p[0], y + ROAD_Y + 0.18, p[1], er() * 6.28, 1, 0.9 + er() * 0.2, 1, er() < 0.6 ? [0.12, 0.25, 0.15] : [0.18, 0.18, 0.18]);
            guards++;
          }
        }
      });
    }

    // Electricity poles and overhead wires: lanes and minor roads, one side.
    if (overhead && s.rank <= 2 && !s.sandstone) {
      const side: 1 | -1 = er() < 0.5 ? 1 : -1;
      const sw = side > 0 ? s.swL : s.swR;
      const tops: V3[] = [];
      along(e, 24 + er() * 6, s.halfW + Math.max(0.35, sw - 0.3), side, er() * 6, (_p, _dir, _y, d) => {
        const spot = placePost(net, e, d, s.halfW + Math.max(0.35, sw - 0.3), side, 8.5, (y) => y + ROAD_Y);
        if (!spot) return;
        const [p, dir, y] = spot;
        const t = world.tileAt(p[0], p[1]);
        const lean = (er() - 0.5) * 0.06;
        world.prop(t, PROP.pole, p[0], y + ROAD_Y, p[1], Math.atan2(dir[0], dir[1]) + lean, 1, 0.9 + er() * 0.2, 1, [0.55, 0.55, 0.52]);
        tops.push([p[0], y + ROAD_Y + 7.2, p[1]]);
        poles++;
      });
      for (let i = 0; i < tops.length - 1; i++) wires += span(world, tops[i], tops[i + 1], er);
      // A few cables hop across the lane to the facades opposite.
      for (const top of tops) {
        if (er() < 0.35) {
          const c = net.grid.nearest([top[0], top[2]], 4);
          if (!c) continue;
          const dx = c.q[0] - top[0], dz = c.q[1] - top[2];
          const l = Math.hypot(dx, dz) || 1;
          const reach = s.halfW * 2 + 1.5;
          wires += span(world, top, [top[0] + (dx / l) * reach + (er() - 0.5) * 3, top[1] - 1 - er() * 2, top[2] + (dz / l) * reach + (er() - 0.5) * 3], er, 1);
        }
      }
    }
  }

  // Trees in parks and lawns.
  for (const g of greens) {
    if (g.length < 3) continue;
    let minX = Infinity, minZ = Infinity, maxX = -Infinity, maxZ = -Infinity;
    for (const p of g) {
      minX = Math.min(minX, p[0]);
      maxX = Math.max(maxX, p[0]);
      minZ = Math.min(minZ, p[1]);
      maxZ = Math.max(maxZ, p[1]);
    }
    const area = (maxX - minX) * (maxZ - minZ);
    if (area > 600_000) continue; // the river bank / huge precincts get edge trees only
    const step = 11;
    for (let x = minX + rnd() * step; x < maxX; x += step)
      for (let z = minZ + rnd() * step; z < maxZ; z += step) {
        const p: P = [x + (rnd() - 0.5) * 6, z + (rnd() - 0.5) * 6];
        if (rnd() < 0.35 || !pointInPoly(p, g)) continue;
        if (!occ.free([[p[0] - 1, p[1] - 1], [p[0] + 1, p[1] - 1], [p[0] + 1, p[1] + 1], [p[0] - 1, p[1] + 1]])) continue;
        if (tree(world, net, p[0], 0.05, p[1], rnd)) trees++;
      }
  }
  return { trees, guards, lights, deckLights, poles, wires, treesOnRoad, postsInLane };
}

/** Sagging cables between two points: thin vertical ribbons (cheap, visible from the street). */
function span(world: TileWorld, a: V3, b: V3, rnd: () => number, count = 2 + Math.floor(rnd() * 3)) {
  const len = Math.hypot(b[0] - a[0], b[2] - a[2]);
  if (len < 2 || len > 45) return 0;
  const t = world.tileAt((a[0] + b[0]) / 2, (a[2] + b[2]) / 2);
  if (!t) return 0;
  const SEG = 6;
  let n = 0;
  for (let w = 0; w < count; w++) {
    const off = (w - count / 2) * 0.18 + (rnd() - 0.5) * 0.1;
    const dz = -(b[0] - a[0]) / len, dx = (b[2] - a[2]) / len;
    const sag = 0.5 + rnd() * 1.4 + len * 0.02;
    const thick = 0.025 + rnd() * 0.02;
    const pts: V3[] = [];
    for (let i = 0; i <= SEG; i++) {
      const u = i / SEG;
      pts.push([
        a[0] + (b[0] - a[0]) * u + dx * off,
        a[1] + (b[1] - a[1]) * u - sag * 4 * u * (1 - u) - w * 0.12,
        a[2] + (b[2] - a[2]) * u + dz * off,
      ]);
    }
    for (let i = 0; i < SEG; i++) {
      const p = pts[i], q = pts[i + 1];
      world.face(t, [[p[0], p[1] - thick, p[2]], [q[0], q[1] - thick, q[2]], [q[0], q[1] + thick, q[2]], [p[0], p[1] + thick, p[2]]], [[0, 0], [1, 0], [1, 1], [0, 1]], { mat: MAT.cable, normal: [dx || 0.001, 0.3, dz] });
    }
    n++;
  }
  return n;
}
