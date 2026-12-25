/**
 * Runtime copy of the map's road graph (from `world.json`): nearest-road
 * lookups, A* routing for the GPS, and lane geometry for traffic.
 */

export interface RawEdge {
  a: number;
  b: number;
  pts: number[];
  y: number[];
  w: number;
  l: number;
  o: number;
  r: number;
  c: string;
  n: string;
  sl: number;
  sr: number;
  p: number;
  /** Past the city wall (see Edge.out). */
  x?: number;
}

export interface RawRail {
  n: string;
  m: number;
  c: string;
  pts: number[];
  y: number[];
}

export interface WorldJson {
  version: number;
  bounds: [number, number, number, number];
  nodes: [number, number, number][];
  edges: RawEdge[];
  areas: { k: 'water' | 'green'; pts: number[] }[];
  places: { name: string; x: number; z: number; kind: string }[];
  /** Rail lines: name, metro flag, OSM colour, x/z pairs, track-bed height per point (−12 = underground). */
  rails?: RawRail[];
  /** Stations (m = metro, e = entrance). */
  stations?: { n: string; x: number; z: number; m: number; e: number }[];
  /** Footprints; `wide`: 32-bit coordinates (the whole city) instead of 16-bit (one part). */
  buildings: { count: number; wide?: number; counts: string; heights: string; coords: string | Int32Array };
}

export interface Edge {
  id: number;
  a: number;
  b: number;
  /** Polyline x, z pairs (a → b). */
  xs: Float32Array;
  zs: Float32Array;
  /** Height of the road surface at each point. */
  ys: Float32Array;
  /** Cumulative length at each point. */
  cum: Float32Array;
  len: number;
  halfW: number;
  lanes: number;
  oneway: boolean;
  rank: number;
  cls: string;
  name: string;
  swL: number;
  swR: number;
  /** Pedestrianised street (sandstone): no motor traffic. */
  pedestrian: boolean;
  /** Runs past the city wall: 1 in part, 2 altogether. Traffic drives off there; the player can't follow. */
  out: number;
}

export interface Sample {
  x: number;
  y: number;
  z: number;
  /** Unit direction a → b. */
  dx: number;
  dz: number;
}

const CELL = 32;
const CLEAR_STEP = 2;

function b64<T extends ArrayBufferView>(s: string, Ctor: new (b: ArrayBuffer) => T): T {
  const bin = atob(s);
  const u8 = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
  return new Ctor(u8.buffer);
}

export class RoadGraph {
  readonly edges: Edge[];
  readonly nodes: Float32Array; // x, z, y per node
  /** Edge ids touching each node. */
  readonly adj: number[][];
  readonly bounds: [number, number, number, number];
  readonly areas: WorldJson['areas'];
  readonly places: WorldJson['places'];
  readonly rails: RawRail[];
  readonly stations: NonNullable<WorldJson['stations']>;
  readonly buildingCounts: Uint8Array;
  readonly buildingHeights: Uint8Array;
  /** Quarter-metre x, z pairs. */
  readonly buildingCoords: Int16Array | Int32Array;
  /**
   * Road ends at a seam (where the next map carries the road on): traffic drives off there
   * rather than turning round (see markSeams).
   */
  readonly seamNodes = new Set<number>();
  private grid = new Map<number, number[]>();
  /** Building polygons bucketed by 20 m cell (built on first clearance query). */
  /** Which buildings touch each 20 m square: a flat table over the built-up area (`at[k]`..`at[k + 1]` in `ids`), and where each one's corners start. */
  private bgrid: { x0: number; z0: number; w: number; h: number; at: Int32Array; ids: Int32Array; from: Int32Array } | null = null;
  /** Per edge: free space (m) left and right of the centre line every CLEAR_STEP metres, a→b frame. */
  private clear = new Map<number, { l: Float32Array; r: Float32Array }>();
  /** The same out across the footpaths, for pedestrians. */
  private walk = new Map<number, { l: Float32Array; r: Float32Array }>();

  constructor(w: WorldJson) {
    this.bounds = w.bounds;
    this.areas = w.areas;
    this.places = w.places;
    this.rails = w.rails ?? [];
    this.stations = w.stations ?? [];
    this.nodes = new Float32Array(w.nodes.length * 3);
    w.nodes.forEach((n, i) => this.nodes.set(n, i * 3));
    this.adj = w.nodes.map(() => []);
    this.edges = w.edges.map((e, id) => {
      const n = e.pts.length / 2;
      const xs = new Float32Array(n), zs = new Float32Array(n), ys = new Float32Array(n), cum = new Float32Array(n);
      for (let i = 0; i < n; i++) {
        xs[i] = e.pts[i * 2];
        zs[i] = e.pts[i * 2 + 1];
        ys[i] = e.y[Math.min(i, e.y.length - 1)] ?? 0;
        if (i) cum[i] = cum[i - 1] + Math.hypot(xs[i] - xs[i - 1], zs[i] - zs[i - 1]);
      }
      this.adj[e.a].push(id);
      this.adj[e.b].push(id);
      const edge: Edge = {
        id, a: e.a, b: e.b, xs, zs, ys, cum, len: cum[n - 1], halfW: e.w, lanes: e.l, oneway: !!e.o, rank: e.r,
        cls: e.c, name: e.n, swL: e.sl, swR: e.sr, pedestrian: !!e.p, out: e.x ?? 0,
      };
      for (let i = 0; i < n - 1; i++) this.addToGrid(id, xs[i], zs[i], xs[i + 1], zs[i + 1]);
      return edge;
    });
    this.buildingCounts = b64(w.buildings.counts, Uint8Array);
    this.buildingHeights = b64(w.buildings.heights, Uint8Array);
    const c = w.buildings.coords;
    this.buildingCoords = typeof c !== 'string' ? c : w.buildings.wide ? b64(c, Int32Array) : b64(c, Int16Array);
  }

  /**
   * Marks the dead ends on the open stretch of a seam (z = at, span[0] ≤ x ≤ span[1]): the map
   * build cuts roads there. Where no map lies past the line, the road ends at the city wall and
   * traffic turns round as at any dead end.
   */
  markSeams(seams: { at: number; span: [number, number] }[]) {
    for (let i = 0; i < this.adj.length; i++) {
      const x = this.nodes[i * 3], z = this.nodes[i * 3 + 1];
      if (this.adj[i].length === 1 && seams.some((l) => Math.abs(z - l.at) < 0.6 && x >= l.span[0] - 1 && x <= l.span[1] + 1)) this.seamNodes.add(i);
    }
  }

  private buildBuildingGrid() {
    const N = this.buildingCounts.length, C = this.buildingCoords, Q = 80; // (20 m in quarter-metres)
    const box = new Int32Array(N * 4), from = new Int32Array(N + 1);
    let x0 = 0, z0 = 0, x1 = 0, z1 = 0;
    for (let i = 0, o = 0; i < N; i++) {
      const n = this.buildingCounts[i];
      let ax = Infinity, bx = -Infinity, az = Infinity, bz = -Infinity;
      for (let k = 0; k < n; k++) {
        const x = C[o++], z = C[o++];
        if (x < ax) ax = x;
        if (x > bx) bx = x;
        if (z < az) az = z;
        if (z > bz) bz = z;
      }
      from[i + 1] = o;
      box.set([Math.floor(ax / Q), Math.floor(az / Q), Math.floor(bx / Q), Math.floor(bz / Q)], i * 4);
      if (!i || box[i * 4] < x0) x0 = box[i * 4];
      if (!i || box[i * 4 + 1] < z0) z0 = box[i * 4 + 1];
      if (!i || box[i * 4 + 2] > x1) x1 = box[i * 4 + 2];
      if (!i || box[i * 4 + 3] > z1) z1 = box[i * 4 + 3];
    }
    const w = x1 - x0 + 1, h = z1 - z0 + 1, at = new Int32Array(w * h + 1);
    // Counted first, then filed.
    const each = (f: (k: number, i: number) => void) => {
      for (let i = 0; i < N; i++)
        for (let cz = box[i * 4 + 1]; cz <= box[i * 4 + 3]; cz++)
          for (let cx = box[i * 4]; cx <= box[i * 4 + 2]; cx++) f((cz - z0) * w + cx - x0, i);
    };
    each((k) => at[k + 1]++);
    for (let k = 0; k < w * h; k++) at[k + 1] += at[k];
    const ids = new Int32Array(at[w * h]), next = at.slice(0, w * h);
    each((k, i) => (ids[next[k]++] = i));
    this.bgrid = { x0, z0, w, h, at, ids, from };
  }

  /** Buildings touching the 3×3 block of 20 m cells round a point: how built-up the street is. */
  builtUp(x: number, z: number) {
    if (!this.bgrid) this.buildBuildingGrid();
    const g = this.bgrid!, cx = Math.floor(x / 20) - g.x0, cz = Math.floor(z / 20) - g.z0;
    let n = 0;
    for (let i = cx - 1; i <= cx + 1; i++)
      for (let j = cz - 1; j <= cz + 1; j++) if (i >= 0 && j >= 0 && i < g.w && j < g.h) n += g.at[j * g.w + i + 1] - g.at[j * g.w + i];
    return n;
  }

  /** Whether (x, z) is inside a building footprint. */
  inBuilding(x: number, z: number) {
    if (!this.bgrid) this.buildBuildingGrid();
    const g = this.bgrid!, C = this.buildingCoords, cx = Math.floor(x / 20) - g.x0, cz = Math.floor(z / 20) - g.z0;
    if (cx < 0 || cz < 0 || cx >= g.w || cz >= g.h) return false;
    x *= 4;
    z *= 4;
    const k = cz * g.w + cx;
    for (let q = g.at[k]; q < g.at[k + 1]; q++) {
      const o = g.from[g.ids[q]], e = g.from[g.ids[q] + 1];
      let c = false;
      for (let a = o, b = e - 2; a < e; b = a, a += 2) {
        const za = C[a + 1], zb = C[b + 1];
        if (za > z !== zb > z && x < ((C[b] - C[a]) * (z - za)) / (zb - za) + C[a]) c = !c;
      }
      if (c) return true;
    }
    return false;
  }

  /**
   * Free space (m) to the left (+) or right (−) of the edge's centre line at
   * distance s, in the a→b frame: the carriageway width, cut short where a
   * building footprint overhangs the road (OSM often draws houses over narrow
   * galis). Measured lazily per edge and cached.
   */
  clearance(e: Edge, s: number, side: 1 | -1) {
    let c = this.clear.get(e.id);
    if (!c) this.clear.set(e.id, (c = this.scanFree(e, () => e.halfW, false)));
    return this.freeAt(c, s, side);
  }

  /**
   * Free space for people: like clearance, but out across the footpath on that
   * side too (carriageway half-width + footpath width), stopping at the first
   * building. A person's offset from the centre line must stay inside it.
   */
  walkway(e: Edge, s: number, side: 1 | -1) {
    let c = this.walk.get(e.id);
    if (!c) this.walk.set(e.id, (c = this.scanFree(e, (sd) => e.halfW + (sd > 0 ? e.swL : e.swR) + 0.4, true)));
    return this.freeAt(c, s, side);
  }

  /** Walks out from the centre line every CLEAR_STEP metres until a building (or `reach`), both sides. */
  private scanFree(e: Edge, reach: (side: 1 | -1) => number, centre: boolean) {
    const n = Math.max(2, Math.ceil(e.len / CLEAR_STEP) + 1);
    const c = { l: new Float32Array(n), r: new Float32Array(n) };
    const t: Sample = { x: 0, y: 0, z: 0, dx: 0, dz: 0 };
    for (let i = 0; i < n; i++) {
      this.sample(e, Math.min(e.len, i * CLEAR_STEP), t);
      for (const sd of [1, -1] as const) {
        // Left of a→b is (dz, −dx).
        const max = reach(sd);
        let free = max;
        if (centre && this.inBuilding(t.x, t.z)) free = 0;
        else
          for (let d = 0.4; d <= max + 0.01; d += 0.4) {
            if (this.inBuilding(t.x + t.dz * d * sd, t.z - t.dx * d * sd)) {
              free = Math.max(0, d - 0.4);
              break;
            }
          }
        (sd > 0 ? c.l : c.r)[i] = free;
      }
    }
    return c;
  }

  private freeAt(c: { l: Float32Array; r: Float32Array }, s: number, side: 1 | -1) {
    const arr = side > 0 ? c.l : c.r;
    const f = Math.max(0, Math.min(arr.length - 1, s / CLEAR_STEP));
    const i = Math.floor(f);
    // The tighter of the two neighbouring samples, so nothing pokes into a wall between them.
    return Math.min(arr[i], arr[Math.min(arr.length - 1, i + 1)]);
  }

  /** Narrowest total free width along the edge (m). */
  minWidth(e: Edge) {
    let m = Infinity;
    for (let s = 0; s <= e.len; s += CLEAR_STEP) m = Math.min(m, this.clearance(e, s, 1) + this.clearance(e, s, -1));
    return m;
  }

  static async load(base: string) {
    const res = await fetch(`${base}world.json`);
    if (!res.ok) throw new Error(`world.json: ${res.status}`);
    return new RoadGraph((await res.json()) as WorldJson);
  }

  private key(cx: number, cz: number) {
    return (cx + 4096) * 8192 + (cz + 4096);
  }

  private addToGrid(id: number, x0: number, z0: number, x1: number, z1: number) {
    const ax = Math.floor(Math.min(x0, x1) / CELL), bx = Math.floor(Math.max(x0, x1) / CELL);
    const az = Math.floor(Math.min(z0, z1) / CELL), bz = Math.floor(Math.max(z0, z1) / CELL);
    for (let cx = ax; cx <= bx; cx++)
      for (let cz = az; cz <= bz; cz++) {
        const k = this.key(cx, cz);
        let list = this.grid.get(k);
        if (!list) this.grid.set(k, (list = []));
        if (list[list.length - 1] !== id) list.push(id);
      }
  }

  /** Nearest road point within `r` metres: edge, distance along it, lateral offset (+ = left of a→b). */
  nearest(x: number, z: number, r = 40, filter?: (e: Edge) => boolean) {
    let best: { edge: Edge; s: number; d: number; lat: number } | null = null;
    const c0x = Math.floor((x - r) / CELL), c1x = Math.floor((x + r) / CELL);
    const c0z = Math.floor((z - r) / CELL), c1z = Math.floor((z + r) / CELL);
    const seen = new Set<number>();
    for (let cx = c0x; cx <= c1x; cx++)
      for (let cz = c0z; cz <= c1z; cz++) {
        for (const id of this.grid.get(this.key(cx, cz)) ?? []) {
          if (seen.has(id)) continue;
          seen.add(id);
          const e = this.edges[id];
          if (e.out === 2 || (filter && !filter(e))) continue;
          for (let i = 0; i < e.xs.length - 1; i++) {
            const ax = e.xs[i], az = e.zs[i], bx = e.xs[i + 1], bz = e.zs[i + 1];
            const vx = bx - ax, vz = bz - az;
            const l2 = vx * vx + vz * vz || 1;
            const t = Math.max(0, Math.min(1, ((x - ax) * vx + (z - az) * vz) / l2));
            const px = ax + vx * t, pz = az + vz * t;
            const d = Math.hypot(x - px, z - pz);
            if (d < r && (!best || d < best.d)) {
              const l = Math.sqrt(l2);
              const lat = (vx * (z - az) - vz * (x - ax)) / l;
              best = { edge: e, s: e.cum[i] + t * l, d, lat };
            }
          }
        }
      }
    return best;
  }

  /** Point and direction at distance `s` along an edge (clamped). */
  sample(e: Edge, s: number, out: Sample): Sample {
    s = Math.max(0, Math.min(e.len, s));
    let i = 0;
    // Edges are short (a few dozen points): a linear scan is fine.
    while (i < e.cum.length - 2 && e.cum[i + 1] < s) i++;
    const seg = e.cum[i + 1] - e.cum[i] || 1;
    const t = (s - e.cum[i]) / seg;
    const dx = e.xs[i + 1] - e.xs[i], dz = e.zs[i + 1] - e.zs[i];
    const l = Math.hypot(dx, dz) || 1;
    out.x = e.xs[i] + dx * t;
    out.z = e.zs[i] + dz * t;
    out.y = e.ys[i] + (e.ys[i + 1] - e.ys[i]) * t;
    out.dx = dx / l;
    out.dz = dz / l;
    return out;
  }

  nodePos(n: number): [number, number] {
    return [this.nodes[n * 3], this.nodes[n * 3 + 1]];
  }

  other(e: Edge, n: number) {
    return e.a === n ? e.b : e.a;
  }

  /** Can a car drive this edge leaving node `from`? */
  drivable(e: Edge, from: number, cars = true) {
    if (cars && (e.pedestrian || e.cls === 'footway')) return false;
    return !e.oneway || e.a === from;
  }

  /** Scratch space for route, kept from one search to the next. */
  private search: { g: Float32Array; prev: Int32Array; prevEdge: Int32Array; done: Uint8Array } | null = null;

  /**
   * A* over the graph from a point to a point (both snapped to the nearest
   * drivable road). Returns the route as a polyline of x, z pairs. `wrongWay`: goes against a
   * one-way street where that saves a very long way round, or is the only way (the GPS).
   */
  route(fx: number, fz: number, tx: number, tz: number, wrongWay = false): number[] | null {
    const okCar = (e: Edge) => !e.pedestrian;
    // (Far out on a lawn or a runway, look wider only when nothing is close: a wide search costs more.)
    const by = (x: number, z: number) => this.nearest(x, z, 120, okCar) ?? this.nearest(x, z, 500, okCar);
    const s = by(fx, fz), t = by(tx, tz);
    if (!s || !t) return null;
    if (s.edge === t.edge) return this.slicePts(s.edge, s.s, t.s);
    // Start from both ends of the start edge (respecting one-ways).
    const N = this.nodes.length / 3;
    const { g, prev, prevEdge, done } = (this.search ??= { g: new Float32Array(N), prev: new Int32Array(N), prevEdge: new Int32Array(N), done: new Uint8Array(N) });
    g.fill(Infinity);
    prev.fill(-1);
    prevEdge.fill(-1);
    done.fill(0);
    /** Extra metres it counts for to go `len` against a one-way. */
    const against = (len: number) => (wrongWay ? len * 5 + 250 : Infinity);
    const [gx, gz] = [t.edge.xs[0], t.edge.zs[0]];
    const h = (n: number) => Math.hypot(this.nodes[n * 3] - gx, this.nodes[n * 3 + 1] - gz);
    // A binary heap: costs and nodes side by side.
    const cost: number[] = [], open: number[] = [];
    const push = (n: number, f: number) => {
      let i = open.length;
      while (i > 0) {
        const p = (i - 1) >> 1;
        if (cost[p] <= f) break;
        cost[i] = cost[p];
        open[i] = open[p];
        i = p;
      }
      cost[i] = f;
      open[i] = n;
    };
    const pop = () => {
      const top = open[0], f = cost.pop()!, n = open.pop()!, len = open.length;
      if (len) {
        let i = 0;
        for (;;) {
          let m = i * 2 + 1;
          if (m >= len) break;
          if (m + 1 < len && cost[m + 1] < cost[m]) m++;
          if (cost[m] >= f) break;
          cost[i] = cost[m];
          open[i] = open[m];
          i = m;
        }
        cost[i] = f;
        open[i] = n;
      }
      return top;
    };
    const se = s.edge;
    if (!se.oneway || wrongWay) {
      g[se.a] = s.s + (se.oneway ? against(s.s) : 0);
      push(se.a, g[se.a] + h(se.a));
    }
    g[se.b] = Math.min(g[se.b], se.len - s.s);
    push(se.b, g[se.b] + h(se.b));
    const goalA = t.edge.a, goalB = t.edge.b;
    while (open.length) {
      const n = pop();
      if (done[n]) continue;
      done[n] = 1;
      if (n === goalA || n === goalB) break;
      for (const id of this.adj[n]) {
        const e = this.edges[id];
        if (e === se || e.pedestrian || e.out || e.cls === 'footway') continue;
        const back = e.oneway && e.a !== n;
        if (back && !wrongWay) continue;
        const m = this.other(e, n);
        // Prefer bigger roads a little, like a sensible driver.
        const c = e.len * (e.rank >= 5 ? 0.75 : e.rank >= 3 ? 0.85 : e.rank <= 0 ? 1.4 : 1) + (back ? against(e.len) : 0);
        if (!done[m] && g[n] + c < g[m]) {
          g[m] = g[n] + c;
          prev[m] = n;
          prevEdge[m] = id;
          push(m, g[m] + h(m));
        }
      }
    }
    // Pick the goal end that was reached more cheaply (including the last partial edge).
    const te = t.edge;
    const viaA = g[goalA] + t.s, viaB = g[goalB] + (te.len - t.s) + (te.oneway ? against(te.len - t.s) : 0);
    const end = viaA <= viaB ? goalA : goalB;
    if (!isFinite(g[end])) return null;
    const chain: number[] = [];
    for (let n = end; prevEdge[n] >= 0; n = prev[n]) chain.push(prevEdge[n]);
    chain.reverse();
    const out: number[] = [];
    // First partial edge: from the start point to the node the path left from.
    let at = this.walkStart(chain, end, prev);
    out.push(...this.slicePts(se, s.s, at === se.a ? 0 : se.len));
    for (const id of chain) {
      const e = this.edges[id];
      const fwd = e.a === at;
      out.push(...this.slicePts(e, fwd ? 0 : e.len, fwd ? e.len : 0));
      at = this.other(e, at);
    }
    out.push(...this.slicePts(te, at === te.a ? 0 : te.len, t.s));
    return out;
  }

  private walkStart(chain: number[], end: number, prev: Int32Array) {
    let n = end;
    for (let i = 0; i < chain.length; i++) n = prev[n];
    return n;
  }

  /** Polyline points along an edge from s0 to s1 (either direction). */
  slicePts(e: Edge, s0: number, s1: number): number[] {
    const out: number[] = [];
    const tmp: Sample = { x: 0, y: 0, z: 0, dx: 0, dz: 0 };
    this.sample(e, s0, tmp);
    out.push(tmp.x, tmp.z);
    if (s1 >= s0) {
      for (let i = 0; i < e.cum.length; i++) if (e.cum[i] > s0 && e.cum[i] < s1) out.push(e.xs[i], e.zs[i]);
    } else {
      for (let i = e.cum.length - 1; i >= 0; i--) if (e.cum[i] < s0 && e.cum[i] > s1) out.push(e.xs[i], e.zs[i]);
    }
    this.sample(e, s1, tmp);
    out.push(tmp.x, tmp.z);
    return out;
  }
}
