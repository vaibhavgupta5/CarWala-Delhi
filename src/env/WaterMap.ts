import type { RoadGraph } from '../world/delhi/RoadGraph';

/** What a body of water is: it sets its depth, colour and banks. */
export const Kind = { Lake: 0, River: 1, /** Dug and edged with stone (Kartavya Path, a temple tank). */ Tank: 2, Pool: 3 } as const;
/** Deepest water (m) and the distance from the bank over which the bed falls away, by kind. */
const DEEP = [0.62, 0.8, 0.45, 0.4], FALL = [5, 6, 0.7, 0.5];

/** Distances to the bank are worked out this far (m); beyond it is simply far. */
export const REACH = 12;
/** The bank the player sees lies a little inside the outline (whole metres in the map's file): wet mud, or a stone rim. */
export const RIM = 0.45;
/** A road, bridge or track lower than this is at grade, and dry. */
const GRADE = 1.2;
const CELL = 16, BIG = 256;

/** Swimming pools with a curved edge, which would pass for ponds (x, z). */
const CURVED_POOLS = [[1726, -635], [-815, -4494], [-3767, 2314]];

export interface Body {
  kind: number;
  area: number;
  /** The outline: x, z pairs, the first one not repeated. */
  pts: Float32Array;
  x: number;
  z: number;
  box: [number, number, number, number];
}

interface Cell {
  /** For each body that reaches into the cell: its number, then where its sides start and end in `sides`. */
  bodies: number[];
  sides: number[];
  /** x0, z0, x1, z1, half-width of roads and tracks across it. */
  roads: number[];
}

/** Water at a point (see WaterMap.at). */
export interface Wet {
  /** Metres from the bank: > 0 in the water, capped at ±REACH. */
  sd: number;
  kind: number;
}

/**
 * Where the water is: every lake, river, tank and pool of the map, from the outlines in world.json, with the
 * distance to the bank. Roads and tracks that cross at grade are dry land; bridges are left out (the
 * height of whoever asks tells them from the water below).
 */
export class WaterMap {
  readonly bodies: Body[] = [];
  private cells = new Map<number, Cell>();
  private near = new Set<number>();

  constructor(graph: Pick<RoadGraph, 'areas' | 'edges' | 'rails'>) {
    for (const a of graph.areas) if (a.k === 'water') this.add(a.pts);
    this.bodies.forEach((b, i) => {
      const n = b.pts.length / 2;
      for (let k = 0; k < n; k++) {
        const j = (k + 1) % n;
        this.along(b.pts[k * 2], b.pts[k * 2 + 1], b.pts[j * 2], b.pts[j * 2 + 1], REACH, (c) => {
          if (c.bodies[c.bodies.length - 3] !== i) c.bodies.push(i, c.sides.length, 0);
          c.sides.push(k);
          c.bodies[c.bodies.length - 1] = c.sides.length;
        });
      }
      // The open middle has no sides near it.
      for (let x = Math.floor(b.box[0] / CELL); x <= b.box[2] / CELL; x++)
        for (let z = Math.floor(b.box[1] / CELL); z <= b.box[3] / CELL; z++) {
          const c = this.cells.get(key(x, z));
          if (c?.bodies.some((q, m) => m % 3 === 0 && q === i) || !inside(b.pts, (x + 0.5) * CELL, (z + 0.5) * CELL)) continue;
          const at = this.cell(x, z);
          at.bodies.push(i, at.sides.length, at.sides.length);
        }
      for (let x = Math.floor(b.box[0] / BIG) - 1; x <= b.box[2] / BIG + 1; x++)
        for (let z = Math.floor(b.box[1] / BIG) - 1; z <= b.box[3] / BIG + 1; z++) this.near.add(key(x, z));
    });
    const line = (xs: ArrayLike<number>, zs: ArrayLike<number>, ys: ArrayLike<number>, n: number, hw: number) => {
      for (let i = 1; i < n; i++) {
        if (Math.min(ys[i - 1], ys[i]) > GRADE || !this.wide(xs[i - 1], zs[i - 1]) || Math.max(ys[i - 1], ys[i]) < -2) continue;
        this.along(xs[i - 1], zs[i - 1], xs[i], zs[i], hw + REACH / 2, (c) => c.roads.push(xs[i - 1], zs[i - 1], xs[i], zs[i], hw), false);
      }
    };
    for (const e of graph.edges) line(e.xs, e.zs, e.ys, e.xs.length, e.halfW + 0.5);
    for (const r of graph.rails) {
      const n = r.pts.length / 2, xs = new Float32Array(n).map((_, i) => r.pts[i * 2]), zs = new Float32Array(n).map((_, i) => r.pts[i * 2 + 1]);
      line(xs, zs, Float32Array.from({ length: n }, (_, i) => r.y[Math.min(i, r.y.length - 1)] ?? 0), n, 2.4);
    }
  }

  private add(p: number[]) {
    let n = p.length / 2;
    if (n > 1 && p[0] === p[n * 2 - 2] && p[1] === p[n * 2 - 1]) n--;
    if (n < 3) return;
    const pts = Float32Array.from(p.slice(0, n * 2)), box: Body['box'] = [Infinity, Infinity, -Infinity, -Infinity];
    let area = 0, x = 0, z = 0;
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n, c = p[i * 2] * p[j * 2 + 1] - p[j * 2] * p[i * 2 + 1];
      area += c / 2;
      x += p[i * 2] / n;
      z += p[i * 2 + 1] / n;
      box[0] = Math.min(box[0], p[i * 2]);
      box[1] = Math.min(box[1], p[i * 2 + 1]);
      box[2] = Math.max(box[2], p[i * 2]);
      box[3] = Math.max(box[3], p[i * 2 + 1]);
    }
    area = Math.abs(area);
    // (Fountain basins a metre or two across stand above the ground.)
    if (area < 5) return;
    // The same lake from two parts of the city, a metre apart.
    if (this.bodies.some((b) => Math.hypot(b.x - x, b.z - z) < 4 && Math.abs(b.area / area - 1) < 0.1)) return;
    const pool = area < 1350 && (n < 7 || area < 260 || CURVED_POOLS.some(([a, b]) => Math.hypot(a - x, b - z) < 25));
    const kind = area > 40000 ? Kind.River : pool ? Kind.Pool : n < 5 ? Kind.Tank : Kind.Lake;
    this.bodies.push({ kind, area, pts, x, z, box });
  }

  private cell(x: number, z: number) {
    const k = key(x, z);
    let c = this.cells.get(k);
    if (!c) this.cells.set(k, (c = { bodies: [], sides: [], roads: [] }));
    return c;
  }

  /** Every cell within `r` of a line (those that have water already, unless `make`). */
  private along(x0: number, z0: number, x1: number, z1: number, r: number, put: (c: Cell) => void, make = true) {
    const reach = r + CELL * 0.71;
    for (let x = Math.floor((Math.min(x0, x1) - r) / CELL); x <= (Math.max(x0, x1) + r) / CELL; x++)
      for (let z = Math.floor((Math.min(z0, z1) - r) / CELL); z <= (Math.max(z0, z1) + r) / CELL; z++) {
        if (away((x + 0.5) * CELL, (z + 0.5) * CELL, x0, z0, x1, z1) > reach * reach) continue;
        const c = make ? this.cell(x, z) : this.cells.get(key(x, z));
        if (c) put(c);
      }
  }

  /** Any water within some 256 m? */
  wide(x: number, z: number) {
    return this.near.has(key(Math.floor(x / BIG), Math.floor(z / BIG)));
  }

  /** How far into the water a point is, and what water (or the nearest). No garbage: pass `out` in. */
  at(x: number, z: number, out: Wet): Wet {
    out.sd = -REACH;
    out.kind = 0;
    const c = this.cells.get(key(Math.floor(x / CELL), Math.floor(z / CELL)));
    if (!c) return out;
    for (let i = 0; i < c.bodies.length; i += 3) {
      const b = this.bodies[c.bodies[i]], p = b.pts, n = p.length / 2;
      let d = REACH * REACH;
      for (let s = c.bodies[i + 1]; s < c.bodies[i + 2]; s++) {
        const k = c.sides[s], j = (k + 1) % n;
        d = Math.min(d, away(x, z, p[k * 2], p[k * 2 + 1], p[j * 2], p[j * 2 + 1]));
      }
      const sd = Math.sqrt(d) * (inside(p, x, z) ? 1 : -1);
      if (sd >= out.sd) {
        out.sd = sd;
        out.kind = b.kind;
      }
    }
    for (let i = 0; i < c.roads.length && out.sd > 0; i += 5)
      out.sd = Math.min(out.sd, Math.sqrt(away(x, z, c.roads[i], c.roads[i + 1], c.roads[i + 2], c.roads[i + 3])) - c.roads[i + 4]);
    return out;
  }

  private tmp: Wet = { sd: 0, kind: 0 };
  /** Depth of the water (m) at a point; 0 on land and on roads through it. */
  depth(x: number, z: number) {
    const w = this.at(x, z, this.tmp);
    return bed(w.sd, w.kind);
  }
}

/** Depth at a distance from the outline. (Water.ts draws the same bed.) */
export function bed(sd: number, kind: number) {
  const d = sd - RIM;
  return d <= 0 ? 0 : DEEP[kind] * (1 - Math.exp(-d / FALL[kind]));
}
export const BED = { DEEP, FALL };

const key = (x: number, z: number) => (x + 4096) * 8192 + z + 4096;

/** Square of the distance from (x, z) to a line from a to b. */
function away(x: number, z: number, ax: number, az: number, bx: number, bz: number) {
  const dx = bx - ax, dz = bz - az, t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1)));
  const ex = x - ax - dx * t, ez = z - az - dz * t;
  return ex * ex + ez * ez;
}

function inside(p: Float32Array, x: number, z: number) {
  let c = false;
  for (let i = 0, j = p.length - 2; i < p.length; j = i, i += 2)
    if (p[i + 1] > z !== p[j + 1] > z && x < ((p[j] - p[i]) * (z - p[i + 1])) / (p[j + 1] - p[i + 1]) + p[i]) c = !c;
  return c;
}
