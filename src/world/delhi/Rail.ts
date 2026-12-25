import * as THREE from 'three/webgpu';
import type { SimBridge } from '../../sim/SimBridge';
import type { RawRail, RoadGraph } from './RoadGraph';
import { KINDS, NEAR, TrainMeshes, mainLivery, metroLivery, type Livery, type TrainKind } from './trainModels';

/**
 * Trains on the map's rail lines. Delhi Metro sets (six stainless-steel cars
 * with the line's colour band) run the metro lines, stopping at their
 * stations; Indian Railways trains (a locomotive with coaches or goods
 * wagons, or a Vande Bharat style set) run the mainline. Their looks are in
 * trainModels.ts. Underground metro trains are simulated too (they show on the
 * map) but not drawn. Cars near the player become kinematic physics boxes,
 * so a level crossing is as unforgiving as in real life.
 */

/** Delhi Metro line colours (by the name OSM gives the line). */
export const METRO_COLOURS: [RegExp, string][] = [
  [/yellow/i, '#f2c400'], [/blue/i, '#2a62b8'], [/violet/i, '#7b3f98'], [/magenta/i, '#b5197c'],
  [/airport|orange/i, '#e87722'], [/red/i, '#e3242b'], [/green/i, '#2e9e48'], [/pink/i, '#f06ea9'], [/grey|gray/i, '#8a8d91'],
];

export function lineColour(r: Pick<RawRail, 'n' | 'c' | 'm'>) {
  for (const [re, c] of METRO_COLOURS) if (re.test(r.n)) return c;
  if (r.c && /^#?[0-9a-f]{6}$/i.test(r.c)) return r.c.startsWith('#') ? r.c : `#${r.c}`;
  return r.m ? '#9aa0a6' : '#6b5b4b';
}

export interface Line {
  raw: RawRail;
  metro: boolean;
  underground: boolean;
  colour: string;
  xs: Float32Array;
  zs: Float32Array;
  ys: Float32Array;
  cum: Float32Array;
  len: number;
  /** Stop positions (arc length) and station names. */
  stops: { s: number; name: string }[];
  /** Where trains stand (arc length of the train's middle), from one end of the line to the other. */
  halts: number[];
}

interface Train {
  line: Line;
  /** Arc length of the train's centre, direction of travel, speed. */
  s: number;
  dir: 1 | -1;
  v: number;
  vmax: number;
  dwell: number;
  /** The way to its next halt is its own (see signal): it goes when its time is up. */
  clear: boolean;
  cars: number;
  carLen: number;
  /** Next stop index the train is heading to (−1 = line end). */
  lastStop: number;
  sim: number[];
  hornCd: number;
  /** Where its middle is, and whether any of it is a solid body right now. */
  x: number;
  z: number;
  solid: boolean;
  /** What each car is, front to back, and how it is painted. */
  kinds: TrainKind[];
  look: Livery;
  /** The locomotive's paint, where it isn't the train's. */
  engine: Livery;
}

const GAUGE_Y = 0.2;
/** Pick-up of a mainline train (m/s²). */
const RAIL_ACC = 0.55;
/** Level crossings: barriers begin to close this long before the train is on the road (s). */
export const NOTICE = 17;
/** A train asks the signalman for its way this long before it leaves (s): in time for a crossing right outside the station. */
const ASK = 40;
/** Trains that close together share one closing (s from the first on the road to the last off it); else the road has at least this long in between. */
const SHARE = 34, BETWEEN = 45;
/** A stop this close (m) is the one the train stands at. (Any more, and a train braking for a stop gives up on it just short.) */
const NEXT = 0.05;

/** The map's lines, cut where one turns back on itself (some are drawn through a switch and back): a train there would fold in two. */
function unfolded(rails: RawRail[]): RawRail[] {
  return rails.flatMap((r) => {
    const p = r.pts, n = p.length / 2, out: RawRail[] = [];
    let from = 0;
    for (let i = 1; i < n; i++) {
      const k = i * 2, end = i === n - 1;
      if (!end && (p[k] - p[k - 2]) * (p[k + 2] - p[k]) + (p[k + 1] - p[k - 1]) * (p[k + 3] - p[k + 1]) >= 0) continue;
      out.push({ ...r, pts: p.slice(from * 2, k + 2), y: r.y.slice(from, i + 1) });
      from = i;
    }
    return out;
  });
}

/**
 * The map's lines, with long mainline ways that carry straight on from one another (the Ring Railway is
 * drawn in two) as one, so trains run through instead of turning back at the join.
 */
function joined(rails: RawRail[]): RawRail[] {
  const out = rails.slice();
  const long = (r: RawRail) => {
    let l = 0;
    for (let i = 2; i < r.pts.length; i += 2) l += Math.hypot(r.pts[i] - r.pts[i - 2], r.pts[i + 1] - r.pts[i - 1]);
    return l > 3000;
  };
  /** One end of a line: where it is and which way it leaves (over its last 6 m or more). */
  const end = (r: RawRail, last: boolean) => {
    const n = r.pts.length / 2, at = (k: number) => (last ? n - 1 - k : k) * 2;
    const x = r.pts[at(0)], z = r.pts[at(0) + 1];
    let k = 1;
    while (k < n - 1 && Math.hypot(r.pts[at(k)] - x, r.pts[at(k) + 1] - z) < 6) k++;
    const dx = x - r.pts[at(k)], dz = z - r.pts[at(k) + 1], l = Math.hypot(dx, dz) || 1;
    return { x, z, dx: dx / l, dz: dz / l, y: r.y[last ? n - 1 : 0] ?? 0 };
  };
  const turned = (r: RawRail): RawRail => {
    const pts: number[] = [];
    for (let i = r.pts.length - 2; i >= 0; i -= 2) pts.push(r.pts[i], r.pts[i + 1]);
    return { ...r, pts, y: r.y.slice().reverse() };
  };
  const main = out.filter((r) => !r.m && long(r));
  for (;;) {
    let best: { a: RawRail; b: RawRail; ea: boolean; eb: boolean } | null = null, bc = 0.97;
    for (let i = 0; i < main.length; i++)
      for (let j = i + 1; j < main.length; j++)
        for (const ea of [true, false])
          for (const eb of [true, false]) {
            const p = end(main[i], ea), q = end(main[j], eb), c = -(p.dx * q.dx + p.dz * q.dz);
            if (c <= bc || Math.hypot(p.x - q.x, p.z - q.z) > 1 || Math.abs(p.y - q.y) > 0.5) continue;
            bc = c;
            best = { a: main[i], b: main[j], ea, eb };
          }
    if (!best) return out;
    const a = best.ea ? best.a : turned(best.a), b = best.eb ? turned(best.b) : best.b;
    const one: RawRail = { ...a, n: a.n || b.n, pts: a.pts.concat(b.pts.slice(2)), y: a.y.concat(b.y.slice(1)) };
    for (const list of [out, main]) {
      list.splice(list.indexOf(best.b), 1);
      list[list.indexOf(best.a)] = one;
    }
  }
}

const METRO_CARS = 6, METRO_LEN = 21.3;
const RAIL_COACHES = 12, COACH_LEN = 23.5, LOCO_LEN = 20.5;
const PHYS_R = 90;
/** Trains further off than this are lost in the haze (m). */
const FAR = 900;

/** The mainline's trains, in turn: what follows the locomotive, what comes last, and the paint of both. */
const RAKES: { engine: TrainKind; car: TrainKind; last: TrainKind; tint: string; engineTint: string }[] = [
  { engine: 'loco', car: 'coach', last: 'power', tint: '#b3252b', engineTint: '#e9e2cf' },
  { engine: 'loco', car: 'boxes', last: 'van', tint: '#7a3527', engineTint: '#3f6b48' },
  { engine: 'vbCab', car: 'vb', last: 'vbCab', tint: '#ffffff', engineTint: '#ffffff' },
  { engine: 'loco', car: 'coach', last: 'power', tint: '#3d78ad', engineTint: '#e9e2cf' },
  { engine: 'loco', car: 'tanks', last: 'van', tint: '#c4bba0', engineTint: '#3f6b48' },
  { engine: 'loco', car: 'coach', last: 'power', tint: '#a8232c', engineTint: '#ece9e2' },
  { engine: 'loco', car: 'boxes', last: 'van', tint: '#2f6d9e', engineTint: '#e9e2cf' },
];

export class Rail {
  readonly root = new THREE.Group();
  readonly lines: Line[] = [];
  /** Named metro stations (one per name). */
  readonly metroStations: { name: string; x: number; z: number; colour: string }[] = [];
  /** Metro entrances and stations: where the player can go down to ride. */
  readonly metroAccess: { name: string; x: number; z: number }[] = [];
  readonly trains: Train[] = [];
  /** A mainline train sounds its horn near the player (volume 0..1). */
  onHorn: ((vol: number) => void) | null = null;
  private meshes!: TrainMeshes;
  private poseBuf = new Float32Array(64 * 5);
  private m = new THREE.Matrix4();
  private q = new THREE.Quaternion();
  private e = new THREE.Euler(0, 0, 0, 'YXZ');
  private p = new THREE.Vector3();
  private one = new THREE.Vector3(1, 1, 1);
  private flip = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI);
  /** Proximity rumble 0..1 for the audio. */
  rumble = 0;

  constructor(graph: RoadGraph, private sim: SimBridge) {
    this.root.name = 'rail';
    for (const r of joined(unfolded(graph.rails))) {
      const n = r.pts.length / 2;
      if (n < 2) continue;
      const xs = new Float32Array(n), zs = new Float32Array(n), ys = new Float32Array(n), cum = new Float32Array(n);
      for (let i = 0; i < n; i++) {
        xs[i] = r.pts[i * 2];
        zs[i] = r.pts[i * 2 + 1];
        ys[i] = r.y[i] ?? 0;
        if (i) cum[i] = cum[i - 1] + Math.hypot(xs[i] - xs[i - 1], zs[i] - zs[i - 1]);
      }
      const metro = !!r.m;
      this.lines.push({ raw: r, metro, underground: ys[0] < -1, colour: lineColour(r), xs, zs, ys, cum, len: cum[n - 1], stops: [], halts: [] });
    }
    // Stations: project each onto the nearest line of its kind.
    const named = new Map<string, { x: number; z: number; m: number }>();
    for (const st of graph.stations) {
      if (st.e) {
        if (st.m) this.metroAccess.push({ name: st.n, x: st.x, z: st.z });
        continue;
      }
      if (st.n && !named.has(st.n)) named.set(st.n, st);
    }
    for (const [name, st] of named) {
      let best: Line | null = null, bs = 0, bd = 120;
      for (const l of this.lines) {
        if (l.metro !== !!st.m) continue;
        const pr = this.project(l, st.x, st.z);
        if (pr.d < bd) {
          bd = pr.d;
          best = l;
          bs = pr.s;
        }
      }
      if (best) best.stops.push({ s: bs, name });
      if (st.m) {
        this.metroStations.push({ name, x: st.x, z: st.z, colour: best?.colour ?? '#9aa0a6' });
        this.metroAccess.push({ name, x: st.x, z: st.z });
      }
    }
    for (const l of this.lines) {
      l.stops.sort((a, b) => a.s - b.s);
      this.keepClear(l, []);
    }
    // Entrances take the name of the nearest station.
    for (const a of this.metroAccess) {
      if (a.name) continue;
      let bd = Infinity;
      for (const s of this.metroStations) {
        const d = Math.hypot(s.x - a.x, s.z - a.z);
        if (d < bd) {
          bd = d;
          a.name = s.name;
        }
      }
    }
    this.spawnTrains();
    this.buildMeshes();
  }

  private project(l: Line, x: number, z: number) {
    let bd = Infinity, bs = 0;
    for (let i = 0; i < l.xs.length - 1; i++) {
      const ax = l.xs[i], az = l.zs[i], dx = l.xs[i + 1] - ax, dz = l.zs[i + 1] - az;
      const L2 = dx * dx + dz * dz || 1;
      const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / L2));
      const d = Math.hypot(ax + dx * t - x, az + dz * t - z);
      if (d < bd) {
        bd = d;
        bs = l.cum[i] + t * Math.sqrt(L2);
      }
    }
    return { d: bd, s: bs };
  }

  /** Position, height and heading at arc length s. */
  sample(l: Line, s: number, out: { x: number; y: number; z: number; dx: number; dz: number }) {
    s = Math.max(0, Math.min(l.len, s));
    let lo = 0, hi = l.cum.length - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (l.cum[mid] <= s) lo = mid;
      else hi = mid;
    }
    const seg = l.cum[hi] - l.cum[lo] || 1;
    const t = (s - l.cum[lo]) / seg;
    out.x = l.xs[lo] + (l.xs[hi] - l.xs[lo]) * t;
    out.z = l.zs[lo] + (l.zs[hi] - l.zs[lo]) * t;
    out.y = l.ys[lo] + (l.ys[hi] - l.ys[lo]) * t;
    out.dx = (l.xs[hi] - l.xs[lo]) / seg;
    out.dz = (l.zs[hi] - l.zs[lo]) / seg;
    return out;
  }

  private buildMeshes() {
    const count = Object.fromEntries(KINDS.map((k) => [k, 0])) as Record<TrainKind, number>;
    for (const t of this.trains) if (!t.line.underground) for (const k of t.kinds) count[k]++;
    this.meshes = new TrainMeshes(count);
    this.root.add(this.meshes.root);
  }

  private trainLen(l: Line) {
    return l.metro ? METRO_CARS * METRO_LEN : LOCO_LEN + RAIL_COACHES * COACH_LEN;
  }

  /** Unnamed short mainline track is a yard siding: some hold a parked rake. */
  private siding(l: Line) {
    return !l.metro && !l.raw.n && l.len < 1500;
  }

  private trainsFor(l: Line) {
    const tl = this.trainLen(l);
    if (this.siding(l)) {
      // Deterministic per line, about a third of the sidings.
      const h = Math.abs(Math.round(l.xs[0] * 7 + l.zs[0] * 13)) % 3;
      return l.len >= tl * 1.1 && h === 0 ? 1 : 0;
    }
    if (l.len < tl * 1.6) return 0;
    return l.len > 6000 ? 3 : l.len > 2600 ? 2 : 1;
  }

  private spawnTrains() {
    let main = 0;
    for (const l of this.lines) {
      const metro = l.metro ? metroLivery(l.raw.n, l.colour, l.xs[l.xs.length - 1] - l.xs[0], l.zs[l.zs.length - 1] - l.zs[0]) : null;
      const n = this.trainsFor(l);
      const tl = this.trainLen(l);
      for (let i = 0; i < n; i++) {
        const dir: 1 | -1 = i % 2 ? -1 : 1;
        const s = tl / 2 + Math.random() * (l.len - tl);
        const parked = this.siding(l), rake = RAKES[main % RAKES.length], cars = l.metro ? METRO_CARS : RAIL_COACHES + 1;
        const look = metro ?? mainLivery(rake.tint, main), engine = metro ?? mainLivery(rake.engineTint);
        const kinds = Array.from({ length: cars }, (_, c): TrainKind => (metro ? (c && c < cars - 1 ? 'metro' : 'metroCab') : c === 0 ? rake.engine : c === cars - 1 ? rake.last : rake.car));
        if (!metro) main++;
        this.trains.push({
          line: l, s: parked ? l.len / 2 : s, dir, v: 0, vmax: l.metro ? 22 : 24 + Math.random() * 6, dwell: parked ? Infinity : l.metro ? 2 + Math.random() * 10 : 5 + Math.random() * 60, clear: !!l.metro,
          cars, kinds, look, engine, carLen: l.metro ? METRO_LEN : COACH_LEN, lastStop: -2, sim: [], hornCd: 0, x: 0, z: 0, solid: false,
        });
      }
    }
  }

  /**
   * Trains on this line never stand across these places (arc lengths of its level crossings): stations
   * and turning points move to the nearest spot with the whole train clear of them, and a line too
   * short for that has no train.
   */
  keepClear(l: Line, at: number[]) {
    const half = this.trainLen(l) / 2;
    const stand = (s: number) => {
      const s0 = Math.max(half, Math.min(l.len - half, s));
      for (let d = 0; d < l.len; d += 4)
        for (const q of [s0 - d, s0 + d]) if (q >= half && q <= l.len - half && at.every((c) => Math.abs(c - q) >= half + 14)) return q;
      return null;
    };
    l.halts = [half, ...l.stops.map((st) => st.s), l.len - half].map(stand).filter((s) => s !== null).sort((a, b) => a - b);
    // (Two pushed to nearly the same spot are one stop.)
    l.halts = l.halts.filter((s, i) => !i || s - l.halts[i - 1] > 30);
    if (!at.length) return;
    // (One moving train on a shorter line: two would keep its barriers down for minutes on end.)
    let moving = 0;
    for (let i = this.trains.length - 1; i >= 0; i--) {
      const t = this.trains[i];
      if (t.line !== l) continue;
      const s = stand(t.s);
      if (s === null || (l.halts[l.halts.length - 1] - l.halts[0] < 60 && t.dwell !== Infinity) || (t.dwell !== Infinity && l.len < 6000 && ++moving > 1)) this.trains.splice(i, 1);
      else t.s = s;
    }
  }

  /** The next stop ahead of a train (arc length of its centre there), or the line end. */
  private nextStop(t: Train, dir = t.dir) {
    const h = t.line.halts;
    if (dir > 0) {
      for (let i = 0; i < h.length; i++) if (h[i] - t.s > NEXT) return h[i];
      return h[h.length - 1];
    }
    for (let i = h.length - 1; i >= 0; i--) if (t.s - h[i] > NEXT) return h[i];
    return h[0];
  }

  /**
   * Seconds until a train is on the stretch s0..s1 of a line (0: one is on it now; Infinity: none is on
   * its way there, or it stops at a station first).
   */
  due(l: Line, s0: number, s1: number) {
    let best = Infinity;
    for (const t of this.trains) {
      if (t.line !== l) continue;
      const half = this.trainLen(l) / 2;
      if (t.s + half > s0 && t.s - half < s1) return 0;
      if (t.dwell === Infinity || (t.dwell > 0 && !t.clear)) continue;
      // (Standing at the end of the line, it leaves the other way.)
      const dir = t.dwell > 0 && this.atEnd(t) ? -t.dir as 1 | -1 : t.dir;
      const d = dir > 0 ? s0 - t.s - half : t.s - half - s1;
      if (d < 0 || (this.nextStop(t, dir) - t.s) * dir < d) continue;
      const v = t.v, reach = (t.vmax * t.vmax - v * v) / (2 * RAIL_ACC);
      const run = d < reach ? (Math.sqrt(v * v + 2 * RAIL_ACC * d) - v) / RAIL_ACC : (t.vmax - v) / RAIL_ACC + (d - reach) / t.vmax;
      best = Math.min(best, Math.max(0, t.dwell) + run);
    }
    return best;
  }

  private atEnd(t: Train) {
    const h = t.line.halts;
    return t.dir > 0 ? t.s >= h[h.length - 1] - 1 : t.s <= h[0] + 1;
  }

  private tmp = { x: 0, y: 0, z: 0, dx: 0, dz: 0 };
  private tmp2 = { x: 0, y: 0, z: 0, dx: 0, dz: 0 };

  /** Drive: accelerate, then brake to stop at the next station (or the line end), dwell, go on. */
  private move(t: Train, dt: number) {
    if (t.dwell > 0) {
      t.dwell -= dt;
      t.v = 0;
      if (!t.clear && t.dwell < ASK && !this.signal(t)) t.dwell = ASK + 3;
      if (t.dwell <= 0 && this.atEnd(t)) t.dir = -t.dir as 1 | -1;
    } else {
      const target = this.nextStop(t);
      const dist = (target - t.s) * t.dir;
      const brake = t.line.metro ? 1.1 : 0.7;
      const vStop = Math.sqrt(Math.max(0, 2 * brake * dist));
      const want = Math.min(t.vmax, vStop);
      t.v = want > t.v ? Math.min(want, t.v + (t.line.metro ? 1.0 : RAIL_ACC) * dt) : Math.max(want, t.v - brake * 1.6 * dt);
      t.s += t.v * dt * t.dir;
      if (dist < 0.6 && t.v < 0.6) {
        t.s = target;
        t.v = 0;
        t.dwell = t.line.metro ? 18 + Math.random() * 10 : 40 + Math.random() * 40;
        t.clear = t.line.metro;
      }
    }
  }

  /** Level crossings: the tracks of each, and when trains with a clear way are on its road (first on, last off). */
  private roads: { tracks: { line: Line; s0: number; s1: number }[]; taken: { from: number; to: number }[] }[] = [];
  private clock = 0;

  /** The level crossings, whose trains then wait for each other's gaps (see signal). */
  guard(crossings: { tracks: { line: Line; s0: number; s1: number }[] }[]) {
    this.roads = crossings.map((c) => ({ tracks: c.tracks, taken: [] }));
  }

  /**
   * The signalman: may this train leave when its time is up? Run ahead to its next halt, it must come
   * over every road together with another train or well apart from it. One after the other at half a
   * minute's distance kept the barriers down for up to three minutes. If not, it asks again in a moment.
   */
  private signal(t: Train) {
    const half = this.trainLen(t.line) / 2, now = this.clock;
    const ways = this.roads.flatMap((r) => r.tracks.filter((k) => k.line === t.line).map((k) => ({ r, k, from: -1, to: -1 })));
    if (ways.length) {
      const g: Train = { ...t, clear: true };
      const stop = this.nextStop(g, this.atEnd(t) ? (-t.dir as 1 | -1) : t.dir);
      for (let at = now; at < now + 1200; at += 0.1) {
        this.move(g, 0.1);
        for (const w of ways) if (g.s + half > w.k.s0 && g.s - half < w.k.s1) {
          if (w.from < 0) w.from = at;
          w.to = at + 0.1;
        }
        if (g.s === stop && g.dwell > 0) break;
      }
      for (const w of ways) {
        if (w.from < 0) continue;
        w.r.taken = w.r.taken.filter((q) => q.to > now - BETWEEN);
        // (With whom it shares: those near it in time, and those near them.)
        let { from, to } = w, n = 0;
        for (let more = true; more; ) {
          more = false;
          for (const q of w.r.taken) if (q.from < to + BETWEEN && q.to > from - BETWEEN && (q.from < from || q.to > to || !n)) {
            from = Math.min(from, q.from);
            to = Math.max(to, q.to);
            more = ++n > 0;
          }
        }
        if (n && to - from > SHARE) return false;
      }
      for (const w of ways) if (w.from >= 0) w.r.taken.push({ from: w.from, to: w.to });
    }
    return (t.clear = true);
  }

  /** Time goes on for every train. */
  run(dt: number) {
    this.clock += dt;
    for (const t of this.trains) if (t.dwell !== Infinity) this.move(t, dt);
  }

  update(dt: number, px: number, py: number, pz: number) {
    dt = Math.min(dt, 0.1);
    let rumble = 0, k = 0;
    this.run(dt);
    for (const t of this.trains) {
      // Sound and physics near the player.
      this.sample(t.line, t.s, this.tmp);
      t.x = this.tmp.x;
      t.z = this.tmp.z;
      const d = Math.hypot(this.tmp.x - px, this.tmp.z - pz) - this.trainLen(t.line) / 2;
      if (!t.line.underground) rumble = Math.max(rumble, Math.min(1, t.v / 20) * Math.max(0, 1 - Math.max(0, d) / 260));
      t.hornCd -= dt;
      if (!t.line.metro && t.v > 8 && d < 180 && t.hornCd <= 0) {
        t.hornCd = 9 + Math.random() * 8;
        this.onHorn?.(Math.max(0.15, 1 - Math.max(0, d) / 200));
      }
      // (Most of the city's trains are nowhere near.)
      if (d < PHYS_R + 20 || t.solid) k = this.syncPhysics(t, px, py, pz, k);
    }
    this.sim.setNpcPoses(this.poseBuf, k);
    this.rumble = rumble;
    this.render();
  }

  /** Car centre i (0 = front) and its pose: position on the rail, yaw and pitch from the bogie positions. */
  private carPose(t: Train, i: number) {
    const l = t.line;
    const metro = l.metro;
    // (A driver's car at the back is as long as the one in front.)
    const len = metro ? METRO_LEN : i === 0 || t.kinds[i] === 'vbCab' ? LOCO_LEN : COACH_LEN;
    const off = metro ? (i + 0.5) * METRO_LEN : i === 0 ? LOCO_LEN / 2 : LOCO_LEN + (i - 1) * COACH_LEN + len / 2;
    const half = this.trainLen(l) / 2;
    const c = t.s + t.dir * (half - off);
    const a = this.sample(l, c + t.dir * len * 0.36, this.tmp);
    const b = this.sample(l, c - t.dir * len * 0.36, this.tmp2);
    const x = (a.x + b.x) / 2, z = (a.z + b.z) / 2, y = (a.y + b.y) / 2 + GAUGE_Y;
    const yaw = Math.atan2(a.x - b.x, a.z - b.z);
    const pitch = -Math.atan2(a.y - b.y, Math.hypot(a.x - b.x, a.z - b.z) || 1);
    // One reused pose (read straight away by the callers): no garbage per car per frame.
    const o = this.pose;
    o.x = x;
    o.y = y;
    o.z = z;
    o.yaw = yaw;
    o.pitch = pitch;
    o.len = len;
    return o;
  }
  private pose = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, len: 0 };

  private syncPhysics(t: Train, px: number, py: number, pz: number, k: number) {
    if (t.line.underground) return k;
    t.solid = false;
    for (let i = 0; i < t.cars; i++) {
      const c = this.carPose(t, i);
      const near = Math.hypot(c.x - px, c.z - pz) < PHYS_R && Math.abs(c.y - py) < 6;
      if (near && !t.sim[i]) t.sim[i] = this.sim.addNpc(1.6, 2.0, c.len / 2);
      else if (!near && t.sim[i]) {
        this.sim.removeNpc(t.sim[i]);
        t.sim[i] = 0;
      }
      if (t.sim[i]) t.solid = true;
      if (t.sim[i] && k < 64) {
        const o = k * 5, pb = this.poseBuf;
        pb[o] = t.sim[i];
        pb[o + 1] = c.x;
        pb[o + 2] = c.y;
        pb[o + 3] = c.z;
        pb[o + 4] = c.yaw;
        k++;
      }
    }
    return k;
  }

  /** The camera (last frame's view volume and position), set by the game: cars out of sight aren't drawn. */
  view: THREE.Frustum | null = null;
  eye = new THREE.Vector3();
  private ball = new THREE.Sphere(new THREE.Vector3(), 14);

  private render() {
    const eye = this.eye;
    for (const t of this.trains) {
      if (t.line.underground || (this.view && Math.hypot(t.x - eye.x, t.z - eye.z) > FAR + this.trainLen(t.line) / 2 + 20)) continue;
      for (let i = 0; i < t.cars; i++) {
        const c = this.carPose(t, i), d = this.view ? Math.hypot(c.x - eye.x, c.z - eye.z) : 0, last = i === t.cars - 1, kind = t.kinds[i];
        this.ball.center.set(c.x, c.y + 2, c.z);
        const seen = !this.view || this.view.intersectsSphere(this.ball);
        // (Out of the picture, one near by may still throw its shadow into it.)
        if (d > FAR || (!seen && d > NEAR)) continue;
        this.e.set(c.pitch, c.yaw, 0);
        this.q.setFromEuler(this.e);
        // The driver's car at the back faces the other way.
        const back = last && (kind === 'metroCab' || kind === 'vbCab');
        if (back) this.q.multiply(this.flip);
        this.m.compose(this.p.set(c.x, c.y, c.z), this.q, this.one);
        this.meshes.put(kind, this.m, c.len, i ? t.look : t.engine, t.dir, last ? 0 : 1, d, seen);
      }
    }
    this.meshes.flush();
  }

  /** Where each train is (for the map): centre, heading, colour. */
  positions() {
    return this.trains.map((t) => {
      const p = this.sample(t.line, t.s, { x: 0, y: 0, z: 0, dx: 0, dz: 0 });
      return { x: p.x, z: p.z, dx: p.dx * t.dir, dz: p.dz * t.dir, colour: t.line.colour, metro: t.line.metro, underground: t.line.underground };
    });
  }

  /** The nearest metro access point within r metres. */
  nearestAccess(x: number, z: number, r = 35) {
    let best: { name: string; x: number; z: number } | null = null, bd = r;
    for (const a of this.metroAccess) {
      const d = Math.hypot(a.x - x, a.z - z);
      if (d < bd) {
        bd = d;
        best = a;
      }
    }
    return best;
  }

  /**
   * Stops running these trains (the car drove into another map): their bodies leave the sim,
   * and update brings them back. The caller takes the root out of the scene.
   */
  park() {
    for (const t of this.trains)
      t.sim.forEach((id, i) => {
        if (id) this.sim.removeNpc(id);
        t.sim[i] = 0;
        t.solid = false;
      });
    this.rumble = 0;
  }

  dispose() {
    for (const t of this.trains) for (const id of t.sim) if (id) this.sim.removeNpc(id);
    this.trains.length = 0;
    this.meshes.dispose();
  }
}
