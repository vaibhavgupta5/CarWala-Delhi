import { retire } from '../render/retire';
import * as THREE from 'three/webgpu';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { Game } from './Game';
import { gangCars, type EventDef } from './events';
import { VisualCar } from '../net/VisualCar';
import { CARS, carById, carClass, type CarDef } from '../cars/catalog';
import type { Edge, RoadGraph } from '../world/delhi/RoadGraph';
import type { OtherBody } from '../city/Traffic';
import { NpcBoxes, contactPoint, give, inertiaOf, satBoxes, shareHit, sweeps, type Body2, type HitTaker, type Share } from '../city/contacts';
import { dentBody } from '../car/CarView';
import { skull } from '../city/Gangs';
import { buildSuvExtras } from '../city/gangMeshes';

export type BotLevel = 'easy' | 'medium' | 'hard';

/**
 * Rival tiers. `pace`: the field's target time as a multiple of the route's ideal time (a mid-range
 * car on the racing line with no traffic; before the car-class adjustment), never quicker than `gold`
 * × the event's gold time (wide, fast routes would otherwise be out of reach); `rubber`: how strongly rivals ease off when far ahead (and push when
 * far behind); `pay`: prize multiplier.
 */
export const BOT_LEVELS: Record<BotLevel, { label: string; pace: number; gold: number; rubber: number; count: number; pay: number; blurb: string }> = {
  easy: { label: 'Easy', pace: 1.45, gold: 1.12, rubber: 1, count: 3, pay: 0.6, blurb: '3 rivals · relaxed pace' },
  medium: { label: 'Medium', pace: 1.2, gold: 0.92, rubber: 0.6, count: 4, pay: 1, blurb: '4 rivals · quick, but they lift' },
  hard: { label: 'Hard', pace: 1.05, gold: 0.78, rubber: 0.3, count: 5, pay: 1.6, blurb: '5 rivals · close to flat out' },
};
/** How many rivals an event has at a tier. */
export const rivalCount = (e: EventDef, level: BotLevel) => Math.min(BOT_LEVELS[level].count, e.rivals ?? 9);
export const BOT_LEVEL_IDS = Object.keys(BOT_LEVELS) as BotLevel[];

/** Prize share by finishing place (1st takes the event's gold reward × the tier's multiplier). */
export const PLACE_PAY = [1, 0.55, 0.32, 0.18, 0.1, 0.06];

/** How a rival drives: by the book; gets in your way; flat out and prone to overcook it; a gangster. */
export type BotStyle = 'clean' | 'blocker' | 'daredevil' | 'gang';
export const STYLE_LABELS: Record<BotStyle, string> = { clean: 'Clean', blocker: 'Blocks', daredevil: 'Reckless', gang: 'Rams' };
/** Everybody always drives the same way, so you get to know them. */
const DRIVERS: Record<string, BotStyle> = {
  Bunty: 'daredevil', Pinky: 'clean', 'Sunny Paaji': 'blocker', Chintu: 'daredevil', Rocky: 'blocker', Goldy: 'clean', Monty: 'clean', Dimpy: 'daredevil', Lucky: 'clean', Happy: 'blocker',
};
const NAMES = Object.keys(DRIVERS);
/** Pace, nitro bursts in a race, and slips a second with somebody on their tail. */
const WAYS: Record<BotStyle, { pace: number; nitro: number; slip: number }> = {
  clean: { pace: 1, nitro: 2, slip: 0.012 },
  blocker: { pace: 0.99, nitro: 1, slip: 0.02 },
  daredevil: { pace: 1.025, nitro: 3, slip: 0.05 },
  gang: { pace: 1, nitro: 0, slip: 0 },
};
/** Length of a rival's nitro burst (s) and what it adds to its speed. */
const BURST = 2.2, BURST_K = 1.13;

/** Something a rival did (or had done to it) that the race should show. */
export type RaceMoment = 'slip' | 'nitro' | 'takedown' | 'hit';
const COLORS = [0xe8332a, 0x1f6fe0, 0xf2c230, 0x1aa36a, 0xf07a1a, 0x9b3fd8, 0x111317, 0xeeeeee];

/** Gang drivers: their names, and the most damage (0..1) they can do to the player's car in one race. */
const GANG_NAMES = ['Tijori Seth', 'Sannata Bhai', 'Zalim Zaveri', 'Ustad Dhamaka', 'Taala Lala', 'Chakku Chaudhary'];
export const GANG_DAMAGE_CAP = 0.06;
/** No barging in the first seconds (s) or this close to the finish (m). */
const GANG_TRUCE = 8;
const GANG_LAST = 30;
/** How they go about it at each tier: seconds between barges, sideways speed into it (m/s), whether they block. */
const GANG_WAYS: Record<BotLevel, { rest: number; push: number; block: boolean }> = {
  easy: { rest: 9, push: 1.9, block: false },
  medium: { rest: 6.5, push: 2.6, block: true },
  hard: { rest: 5, push: 3.1, block: true },
};
/** Seconds of warning (the skull turns red, the horn goes) before it swings over. */
const GANG_WARN = 0.35;

const STEP = 2; // path resampling (m)
const ACC = 3.6; // base straight-line acceleration (m/s²), scaled with the field's pace
const DEC = 7.5; // braking for corners (m/s²)
const A_LAT = 6.2; // cornering grip (m/s²) before the pace scale
const CAR_HW = 0.95; // half width used for spacing (m)

/** A point on the racing line. */
export interface PathPose {
  x: number;
  y: number;
  z: number;
  /** Unit tangent (direction of travel) and its left normal is (tz, -tx). */
  tx: number;
  tz: number;
  /** Room either side of the line (lateral offsets, + = left). */
  lo: number;
  hi: number;
  i: number;
}

/**
 * The race route as one polyline every STEP metres: a run-up from behind the grid, then the event's
 * legs through every checkpoint (laps unrolled), smoothed into a racing line that cuts corners
 * without leaving the road. Bots ride it; the player's progress is measured along it.
 */
export class RacePath {
  x: Float32Array;
  z: Float32Array;
  y: Float32Array;
  lo: Float32Array;
  hi: Float32Array;
  /** Fastest corner speed at each point for grip 1 m/s² (scale by sqrt of the real grip). */
  k: Float32Array;
  n: number;
  len: number;
  /** Path distance of the start line and of each checkpoint in race order (laps unrolled). */
  startS: number;
  cpS: number[];
  /** Path distance of the finish line (the run-out continues past it). */
  finishS: number;

  /** A drag strip: half its width, else 0. */
  readonly strip: number;

  constructor(roads: RoadGraph, e: EventDef, runUp: number) {
    this.strip = e.strip ?? 0;
    const graph = e.strip ? noRoads(roads) : roads;
    const okCar = (ed: Edge) => !ed.pedestrian && ed.cls !== 'footway';
    const tmp = { x: 0, y: 0, z: 0, dx: 0, dz: 0 };
    // Along the road from a point for `dist` m (backwards for the run-up behind the grid, forwards past the finish).
    const walk = (x0: number, z0: number, dx: number, dz: number, dist: number) => {
      const out: number[] = [];
      let px = x0, pz = z0;
      for (let d = 0; d < dist; d += 2) {
        const qx = px + dx * 2, qz = pz + dz * 2;
        const n = graph.nearest(qx, qz, 6, okCar);
        px = qx;
        pz = qz;
        if (n) {
          graph.sample(n.edge, n.s, tmp);
          const sgn = tmp.dx * dx + tmp.dz * dz >= 0 ? 1 : -1;
          const ndx = tmp.dx * sgn, ndz = tmp.dz * sgn;
          // Turn gently towards the road's heading (no snapping across junction corners).
          dx = dx * 0.6 + ndx * 0.4;
          dz = dz * 0.6 + ndz * 0.4;
          const l = Math.hypot(dx, dz) || 1;
          dx /= l;
          dz /= l;
          // Drift back onto the road if it bends away.
          const off = (qx - tmp.x) * ndz - (qz - tmp.z) * ndx;
          const room = Math.max(0, n.edge.halfW - 1.2);
          if (Math.abs(off) > room) {
            const k = off - Math.sign(off) * room;
            px -= ndz * k;
            pz += ndx * k;
          }
        }
        out.push(px, pz);
      }
      return out;
    };
    const yaw0 = startHeading(graph, e);
    const back = walk(e.start.x, e.start.z, -Math.sin(yaw0), -Math.cos(yaw0), runUp);
    const raw: number[] = [];
    for (let i = back.length - 2; i >= 0; i -= 2) raw.push(back[i], back[i + 1]);
    raw.push(e.start.x, e.start.z);
    const startIdxRaw = raw.length / 2 - 1;
    const stops: { x: number; z: number }[] = [e.start];
    for (let l = 0; l < e.laps; l++) stops.push(...e.checkpoints);
    const cpRaw: number[] = [];
    for (let i = 1; i < stops.length; i++) {
      const a = stops[i - 1], b = stops[i];
      const leg = legRoute(graph, a, b);
      for (let j = 0; j < leg.length; j += 2) {
        const lx = raw[raw.length - 2], lz = raw[raw.length - 1];
        if (Math.hypot(leg[j] - lx, leg[j + 1] - lz) < 0.5) continue;
        raw.push(leg[j], leg[j + 1]);
      }
      cpRaw.push(raw.length / 2 - 1);
    }
    // Run-out past the finish, for the field to brake on: longer the faster they come.
    const runOut = Math.max(60, ((e.length / e.medals[0]) * (e.strip ? 2 : 1.4)) ** 2 / 8);
    {
      const n = raw.length;
      const dx = raw[n - 2] - raw[n - 4], dz = raw[n - 1] - raw[n - 3], l = Math.hypot(dx, dz) || 1;
      raw.push(...walk(raw[n - 2], raw[n - 1], dx / l, dz / l, runOut));
    }
    // Resample every STEP m, keeping where the start and checkpoints fall.
    const xs: number[] = [], zs: number[] = [];
    const marks = new Map<number, number>();
    marks.set(startIdxRaw, -1);
    cpRaw.forEach((r, i) => marks.set(r, i));
    let startS = 0;
    const cpS: number[] = new Array(cpRaw.length).fill(0);
    xs.push(raw[0]);
    zs.push(raw[1]);
    let carry = 0, cum = 0;
    for (let i = 1; i < raw.length / 2; i++) {
      const ax = raw[i * 2 - 2], az = raw[i * 2 - 1], bx = raw[i * 2], bz = raw[i * 2 + 1];
      const seg = Math.hypot(bx - ax, bz - az);
      let t = STEP - carry;
      while (t <= seg) {
        xs.push(ax + ((bx - ax) * t) / seg);
        zs.push(az + ((bz - az) * t) / seg);
        t += STEP;
      }
      carry = seg - (t - STEP);
      cum += seg;
      const m = marks.get(i);
      if (m !== undefined) {
        if (m < 0) startS = cum;
        else cpS[m] = cum;
      }
    }
    if (carry > 0.3) {
      xs.push(raw[raw.length - 2]);
      zs.push(raw[raw.length - 1]);
    }
    // Out-and-back spikes (a leg that overshoots a checkpoint and U-turns onto the next one, a loop
    // round a block): where the line comes back within 4 m of itself soon after, cut the loop out.
    for (let i = 0; i < xs.length; i++) {
      for (let j = Math.min(xs.length - 1, i + 45); j >= i + 7; j--) {
        if (Math.hypot(xs[j] - xs[i], zs[j] - zs[i]) >= 4) continue;
        const cut = j - i - 1;
        xs.splice(i + 1, cut);
        zs.splice(i + 1, cut);
        const fix = (m: number) => (m <= i * STEP ? m : m < j * STEP ? i * STEP : m - cut * STEP);
        startS = fix(startS);
        for (let k = 0; k < cpS.length; k++) cpS[k] = fix(cpS[k]);
        break;
      }
    }
    const n = xs.length;
    this.n = n;
    this.x = Float32Array.from(xs);
    this.z = Float32Array.from(zs);
    this.y = new Float32Array(n);
    this.lo = new Float32Array(n);
    this.hi = new Float32Array(n);
    this.k = new Float32Array(n);
    // Height and road width at each point; on a flyover the road nearest in height wins.
    const hw = new Float32Array(n);
    let prevY = NaN;
    for (let i = 0; i < n; i++) {
      const skip = new Set<Edge>();
      let best: { y: number; hw: number } | null = null;
      for (let tries = 0; tries < 3; tries++) {
        const near = graph.nearest(xs[i], zs[i], 10, (ed) => okCar(ed) && !skip.has(ed));
        if (!near) break;
        graph.sample(near.edge, near.s, tmp);
        const cand = { y: tmp.y, hw: near.edge.halfW };
        if (!best) best = cand;
        if (isNaN(prevY) || Math.abs(tmp.y - prevY) < 2.5) {
          best = cand;
          break;
        }
        skip.add(near.edge);
      }
      this.y[i] = best ? best.y : isNaN(prevY) ? 0 : prevY;
      hw[i] = e.strip ?? (best ? best.hw : 3);
      prevY = this.y[i];
    }
    // Racing line: smooth the centre line, never more than the road allows from it.
    const ox = Float32Array.from(xs), oz = Float32Array.from(zs);
    const sx = Float32Array.from(xs), sz = Float32Array.from(zs);
    const room = (i: number) => Math.max(0, hw[i] - 1.7);
    for (let it = 0; it < 40; it++) {
      for (let i = 1; i < n - 1; i++) {
        let nx = sx[i] + ((sx[i - 1] + sx[i + 1]) / 2 - sx[i]) * 0.5;
        let nz = sz[i] + ((sz[i - 1] + sz[i + 1]) / 2 - sz[i]) * 0.5;
        const dx = nx - ox[i], dz = nz - oz[i], d = Math.hypot(dx, dz), r = room(i);
        if (d > r) {
          nx = ox[i] + (dx / d) * r;
          nz = oz[i] + (dz / d) * r;
        }
        sx[i] = nx;
        sz[i] = nz;
      }
    }
    // Check against the road actually under each point (near junctions the width picked above can be
    // the crossing road's): pull back towards the centre line where the line strays off the tarmac.
    for (let i = 0; i < n; i++) {
      for (let it = 0; it < 4; it++) {
        const near = graph.nearest(sx[i], sz[i], 14, okCar);
        if (!near || near.d <= Math.max(0.3, near.edge.halfW - 1.3)) break;
        sx[i] = ox[i] + (sx[i] - ox[i]) * 0.5;
        sz[i] = oz[i] + (sz[i] - oz[i]) * 0.5;
      }
    }
    this.x = sx;
    this.z = sz;
    // Room either side, from the nearest road's centre and width at each point.
    for (let i = 0; i < n; i++) {
      const [tx, tz] = this.tangent(i);
      const near = graph.nearest(sx[i], sz[i], 14, okCar);
      let off = 0, r = Math.max(0, hw[i] - CAR_HW - 0.25);
      if (near) {
        graph.sample(near.edge, near.s, tmp);
        off = (sx[i] - tmp.x) * tz - (sz[i] - tmp.z) * tx;
        r = Math.max(0, near.edge.halfW - CAR_HW - 0.25);
      }
      this.lo[i] = Math.min(0, -r - off);
      this.hi[i] = Math.max(0, r - off);
      // Never along a wall that stands out into the road.
      const clear = (lat: number, side: number) => {
        const l = lat + side * (CAR_HW + 0.2);
        for (let d = -2; d <= 2; d += 2) if (graph.inBuilding(sx[i] + tz * l + tx * d, sz[i] - tx * l + tz * d)) return false;
        return true;
      };
      while (this.lo[i] < 0 && !clear(this.lo[i], -1)) this.lo[i] = Math.min(0, this.lo[i] + 0.3);
      while (this.hi[i] > 0 && !clear(this.hi[i], 1)) this.hi[i] = Math.max(0, this.hi[i] - 0.3);
    }
    // Where the road narrows, the room runs out gradually beforehand: no sideways jerk at the corner.
    const taper = 0.25 * STEP;
    const ease = () => {
      for (let i = 1; i < n; i++) {
        this.lo[i] = Math.max(this.lo[i], this.lo[i - 1] - taper);
        this.hi[i] = Math.min(this.hi[i], this.hi[i - 1] + taper);
      }
      for (let i = n - 2; i >= 0; i--) {
        this.lo[i] = Math.max(this.lo[i], this.lo[i + 1] - taper);
        this.hi[i] = Math.min(this.hi[i], this.hi[i + 1] + taper);
        if (this.lo[i] > this.hi[i]) this.lo[i] = this.hi[i] = (this.lo[i] + this.hi[i]) / 2;
      }
    };
    ease();
    // Nor anywhere a whole car wouldn't fit: at a tight corner between houses the line itself can be too
    // near one, and the room is all on one side of it.
    const p: PathPose = { x: 0, y: 0, z: 0, tx: 0, tz: 1, lo: 0, hi: 0, i: 0 };
    const fits = (lat: number) => {
      for (const l of [lat - CAR_HW - 0.1, lat + CAR_HW + 0.1]) for (let d = -2.4; d < 2.5; d += 0.8) if (graph.inBuilding(p.x + p.tz * l + p.tx * d, p.z - p.tx * l + p.tz * d)) return false;
      return true;
    };
    for (let s = 0; s < (n - 1) * STEP; s++) {
      this.at(s, p);
      let l = p.lo, h = p.hi;
      while (h > l && !fits(h)) h -= 0.1;
      while (l < h && !fits(l)) l += 0.1;
      if (h <= l || (h === p.hi && l === p.lo)) continue;
      for (let i = p.i; i <= Math.min(n - 1, Math.ceil(s / STEP)); i++) {
        this.lo[i] = Math.max(this.lo[i], l);
        this.hi[i] = Math.min(this.hi[i], h);
      }
    }
    ease();
    this.len = (n - 1) * STEP;
    // Corner speed for unit grip: sqrt(R) over an 8 m chord either side.
    for (let i = 0; i < n; i++) {
      const a = Math.max(0, i - 4), c = Math.min(n - 1, i + 4);
      const ax = sx[a], az = sz[a], bx = sx[i], bz = sz[i], cx = sx[c], cz = sz[c];
      const ab = Math.hypot(bx - ax, bz - az), bc = Math.hypot(cx - bx, cz - bz), ca = Math.hypot(ax - cx, az - cz);
      const area2 = Math.abs((bx - ax) * (cz - az) - (bz - az) * (cx - ax));
      const R = area2 < 1e-3 ? 1e4 : (ab * bc * ca) / (2 * area2);
      this.k[i] = Math.sqrt(Math.min(R, 1e4));
    }
    // Spread the corner limit over the next few metres (the radius estimate is noisy).
    const k2 = Float32Array.from(this.k);
    for (let i = 0; i < n; i++) {
      let m = k2[i];
      for (let j = Math.max(0, i - 2); j <= Math.min(n - 1, i + 2); j++) m = Math.min(m, k2[j]);
      this.k[i] = m;
    }
    this.startS = startS;
    this.cpS = cpS;
    this.finishS = cpS[cpS.length - 1] ?? this.len;
  }

  tangent(i: number): [number, number] {
    const a = Math.max(0, i - 1), b = Math.min(this.n - 1, i + 1);
    const dx = this.x[b] - this.x[a], dz = this.z[b] - this.z[a];
    const l = Math.hypot(dx, dz) || 1;
    return [dx / l, dz / l];
  }

  at(s: number, out: PathPose): PathPose {
    const f = Math.max(0, Math.min(this.n - 1.001, s / STEP));
    const i = Math.floor(f), t = f - i;
    const j = Math.min(this.n - 1, i + 1);
    out.x = this.x[i] + (this.x[j] - this.x[i]) * t;
    out.z = this.z[i] + (this.z[j] - this.z[i]) * t;
    out.y = this.y[i] + (this.y[j] - this.y[i]) * t;
    const [ax, az] = this.tangent(i), [bx, bz] = this.tangent(j);
    const tx = ax + (bx - ax) * t, tz = az + (bz - az) * t, l = Math.hypot(tx, tz) || 1;
    out.tx = tx / l;
    out.tz = tz / l;
    out.lo = this.lo[i] + (this.lo[j] - this.lo[i]) * t;
    out.hi = this.hi[i] + (this.hi[j] - this.hi[i]) * t;
    out.i = i;
    return out;
  }

  /** Points of the line by 16 m square (built on first use): which part of the route a spot is near, on whichever lap. */
  private squares: Map<number, number[]> | null = null;
  /**
   * The line's points within about 16 m of a spot, one per pass (laps, a road used twice), nearest
   * first in each: fills `out` with indices and returns how many.
   */
  passes(x: number, z: number, out: number[]) {
    if (!this.squares) {
      this.squares = new Map();
      for (let i = 0; i < this.n; i++) {
        const k = square(this.x[i], this.z[i]), l = this.squares.get(k);
        if (l) l.push(i);
        else this.squares.set(k, [i]);
      }
    }
    let n = 0;
    for (let q = 0; q < 9; q++) {
      const l = this.squares.get(square(x + ((q % 3) - 1) * 16, z + (((q / 3) | 0) - 1) * 16));
      if (!l) continue;
      for (const i of l) {
        const d = (this.x[i] - x) ** 2 + (this.z[i] - z) ** 2;
        if (d > 324) continue;
        let k = 0;
        while (k < n && Math.abs(out[k] - i) > 30) k++;
        if (k === n) out[n++] = i;
        else if (d < (this.x[out[k]] - x) ** 2 + (this.z[out[k]] - z) ** 2) out[k] = i;
      }
    }
    return n;
  }

  /** Distance along the line of the point nearest (x, z), searching s0..s1. Also returns the miss distance. */
  project(x: number, z: number, s0: number, s1: number): { s: number; d: number } {
    const i0 = Math.max(0, Math.floor(s0 / STEP)), i1 = Math.min(this.n - 2, Math.ceil(s1 / STEP));
    let bs = s0, bd = Infinity;
    for (let i = i0; i <= i1; i++) {
      const ax = this.x[i], az = this.z[i], vx = this.x[i + 1] - ax, vz = this.z[i + 1] - az;
      const l2 = vx * vx + vz * vz || 1;
      const t = Math.max(0, Math.min(1, ((x - ax) * vx + (z - az) * vz) / l2));
      const d = Math.hypot(x - ax - vx * t, z - az - vz * t);
      if (d < bd) {
        bd = d;
        bs = (i + t) * STEP;
      }
    }
    return { s: bs, d: bd };
  }

  /** Lap-time estimate (s) along the line for grip aLat, top speed vTop and acceleration acc. */
  time(aLat: number, vTop: number, acc: number, from = 0) {
    const n = this.n, v = new Float32Array(n);
    const g = Math.sqrt(aLat);
    for (let i = 0; i < n; i++) v[i] = Math.min(vTop, this.k[i] * g);
    for (let i = n - 2; i >= 0; i--) v[i] = Math.min(v[i], Math.sqrt(v[i + 1] ** 2 + 2 * DEC * STEP));
    let cur = 0, t = 0;
    for (let i = Math.max(0, Math.floor(from / STEP)); i < n - 1; i++) {
      const next = Math.min(v[i + 1], Math.sqrt(cur * cur + 2 * acc * STEP));
      t += STEP / Math.max(0.5, (cur + next) / 2);
      cur = next;
    }
    return t;
  }
}

const square = (x: number, z: number) => (Math.floor(x / 16) + 32768) * 65536 + (Math.floor(z / 16) + 32768);

/** Where the player is along a race's route. */
export class Tracker {
  /** Furthest point reached (m along the line), held at the next checkpoint until that has been passed. */
  s = 0;
  /** Where the car is now along the line (goes back when it does), and how far to the side of it (m). */
  at = 0;
  miss = 0;

  constructor(readonly path: RacePath) {}

  /** `cp` = index (laps unrolled) of the next checkpoint to pass. */
  update(x: number, z: number, cp: number) {
    const p = this.path;
    const cap = cp < p.cpS.length ? p.cpS[cp] + 6 : p.len;
    let r = p.project(x, z, this.s - 40, this.s + 160);
    // Off the route: anywhere between the last checkpoint and the next.
    if (r.d > 35) r = p.project(x, z, cp > 0 ? p.cpS[cp - 1] - 60 : 0, cap + 40);
    this.at = r.s;
    this.miss = r.d;
    // (Only what was driven on the route counts, not a street that runs beside it.)
    if (r.d < 30) this.s = Math.min(cap, Math.max(r.s, Math.min(this.s, cap)));
  }
}

/** Something on the road a bot must not drive into. */
interface Obstacle {
  x: number;
  z: number;
  yaw: number;
  vx: number;
  vz: number;
  hw: number;
  hl: number;
  bot?: Bot;
  you?: boolean;
  /** A bus or a truck: no shoving that aside. */
  heavy?: boolean;
  /** Progress along the race line when known (rivals, the player on the route): on a hairpin, a car
   *  next to you geometrically can be far ahead or behind along the road. */
  s?: number;
}

/** An obstacle as a bot sees it along the race line. */
interface Ahead {
  o: Obstacle;
  /** Centre to centre along the line (+ ahead), and its offset from the line. */
  ds: number;
  lat: number;
  /** Speed along the line. */
  v: number;
  /** Half sizes along and across the line. */
  hl: number;
  hw: number;
}

/** What a gang driver is up to. */
export interface Thug {
  /** Seconds left of a barge, and until the next one may start. */
  ram: number;
  rest: number;
  /** Seconds after a barge in which no other gang car starts one. */
  lull: number;
  /** Seconds until it swings over (the warning). */
  warn: number;
  /** Who it's after (null: the player), on which side of it (+1 left), and whether it has touched them yet. */
  at: Bot | null;
  side: number;
  hit: boolean;
  /** Seconds it has spent waiting for the player to draw level (forgotten again after a while). */
  wait: number;
  /** Giving the player a shove from behind (held up by them), not landed yet. */
  bump: boolean;
  /** Barges and shoves that landed, on the player and in all (for tests). */
  onYou: number;
  landed: number;
  mark: THREE.Sprite;
  bar: THREE.Mesh;
  /** The body it has been fitted to (it's rebuilt once loaded). */
  fitted: unknown;
}

export interface Bot {
  name: string;
  style: BotStyle;
  /** Nitro bursts left, seconds left of the one it's using, and until it thinks of the next. */
  bursts: number;
  burst: number;
  burstWait: number;
  /** Seconds with somebody right behind, seconds left of a slip (braked late, ran wide), and to which side. */
  pressed: number;
  slipT: number;
  slipSide: number;
  /** How well it gets off the line (multiplies its first seconds' acceleration). */
  launch: number;
  /** Getting in the player's way: seconds left (or, below zero, of leaving them be), its line, until it looks again. */
  block: number;
  line: number;
  look: number;
  /** Braking (lamps). */
  braking: boolean;
  /** Revs on the grid (0..1), how the body pitches (rad), its speed last frame. */
  rev: number;
  pitch: number;
  vWas: number;
  /** Seconds since the player sent it off the road. */
  downed: number;
  /** Set for a gang's car. */
  thug: Thug | null;
  car: CarDef;
  color: number;
  view: VisualCar;
  mass: number;
  hw: number;
  hl: number;
  s: number;
  v: number;
  lat: number;
  latV: number;
  latTarget: number;
  /** Preferred line offset (spreads the field across the road). */
  home: number;
  /** Personal pace multiplier around the field's. */
  skill: number;
  vTop: number;
  finished: number | null;
  /**
   * line: riding the racing line; slide: knocked off it, sliding on its own momentum;
   * back: turning round and driving back to it.
   */
  state: 'line' | 'slide' | 'back';
  /** Seconds in this state. */
  st: number;
  /** World velocity (m/s) and turn rate (rad/s). */
  vx: number;
  vz: number;
  spin: number;
  /** What's left of a knock on the line: offset from its place and heading, driven out over a few metres. */
  ox: number;
  oz: number;
  oyaw: number;
  /** Driving back: 1 forward, -1 in reverse, for at least `gearT` more seconds. */
  gear: 1 | -1;
  gearT: number;
  /** Seconds crawling behind something, and seconds it has been held up well below its pace. */
  slow: number;
  held: number;
  /** Seconds left squeezing past: tighter gaps, the road's edge, shoving traffic along. */
  squeeze: number;
  /** Shoving traffic out of its way (held up for long). */
  shoving: boolean;
  /** Seconds left of a nudge at a dawdling player, and the speed it goes at. */
  nudge: number;
  nudgeV: number;
  /** >0: backing up from something it can't pass (seconds left); below: since. */
  backing: number;
  /** Seconds it still counts as being pushed along by the player (brakes only lightly). */
  pushed: number;
  /** Seconds it has been jammed into the player's car. */
  jam: number;
  /** Seconds since the last hit (sounds, dents). */
  hitAge: number;
  simId: number;
  x: number;
  y: number;
  z: number;
  yaw: number;
  /** Time spent blocked (for the log). */
  blocked: number;
  /** Its grid spot. */
  s0: number;
  /** What the traffic sees of it. */
  seen: OtherBody;
}

export interface Standing {
  name: string;
  car: string;
  you: boolean;
  /** Race progress (m along the line from the start), or Infinity-ish once finished. */
  s: number;
  finished: number | null;
  color: number;
  gang: boolean;
  /** Speed now (m/s), for gaps in seconds. */
  v: number;
  style: BotStyle | null;
}

const wrap = (a: number) => {
  a %= 2 * Math.PI;
  return a > Math.PI ? a - 2 * Math.PI : a < -Math.PI ? a + 2 * Math.PI : a;
};
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/**
 * AI rivals for a race. They ride the racing line of the event's route, brake for corners, pull out
 * round traffic, each other and the player, with light rubber-banding by tier. They are solid: a hit
 * from the player, traffic or another rival is shared out by mass. A knock they can hold costs speed
 * and a wobble; a big one sends them sliding (off walls and posts too), and then they turn round and
 * drive back to the line. One stuck for good is put back on it where nobody is looking.
 */
export class RaceBots implements HitTaker {
  readonly bots: Bot[] = [];
  readonly path: RacePath;
  /** Pace scale fitted to the target time (speeds × k, accelerations × k²). */
  private k = 1;
  private pose: PathPose = { x: 0, y: 0, z: 0, tx: 0, tz: 1, lo: 0, hi: 0, i: 0 };
  private pose2: PathPose = { x: 0, y: 0, z: 0, tx: 0, tz: 1, lo: 0, hi: 0, i: 0 };
  private obstacles: Obstacle[] = [];
  private around: Ahead[] = [];
  private boxes: NpcBoxes;
  private hitOut = { dvx: 0, dvz: 0, spin: 0, mx: 0, mz: 0 };
  private view = new THREE.Frustum();
  private viewM = new THREE.Matrix4();
  private viewS = new THREE.Sphere(new THREE.Vector3(), 3);
  private dentAt = new THREE.Vector3();
  private logTimer = 0;
  private gridT = 0;
  /** The player's progress along the line, updated by trackPlayer. */
  readonly tracker: Tracker;
  get playerS() {
    return this.tracker.s;
  }
  set playerS(s: number) {
    this.tracker.s = s;
  }
  private get playerMiss() {
    return this.tracker.miss;
  }
  /** Told of things worth showing (set by the race's display). */
  onMoment: ((what: RaceMoment, b: Bot) => void) | null = null;
  /** Seconds since a gang car last touched the player's, the damage they've done in this race, and the car's as last seen. */
  private gangTouch = 9;
  gangDamage = 0;
  private damageWas = -1;
  readonly target: number;

  private game: Game;
  readonly e: EventDef;
  readonly level: BotLevel;

  constructor(game: Game, e: EventDef, level: BotLevel, gridSlots: { s: number; lat: number }[], path: RacePath, playerSlot: number, tracker = new Tracker(path)) {
    this.game = game;
    this.e = e;
    this.level = level;
    this.path = path;
    this.tracker = tracker;
    this.boxes = new NpcBoxes(game.sim);
    const L = BOT_LEVELS[level];
    const you = carById(game.save.data.current);
    // Rivals in a similar class to the player's car (four wheels, no specials), fastest field on Hard.
    const order = ['D', 'C', 'B', 'A', 'S'];
    const yc = order.indexOf(carClass(you.style === 'bike' || you.style === 'auto' ? CARS[0] : you));
    const pool = CARS.filter((c) => !c.model && !c.armour && c.style !== 'bike' && c.style !== 'auto' && c.id !== you.id && Math.abs(order.indexOf(carClass(c)) - yc) <= 1);
    const pick = pool.length ? pool : CARS.filter((c) => !c.model && !c.armour && c.style !== 'bike' && c.style !== 'auto');
    // How quick the player's car is, from its garage stats: rivals match it (within limits).
    const perf = (c: CarDef) => c.stats.speed * 0.45 + c.stats.accel * 0.35 + c.stats.handling * 0.2;
    const carK = Math.max(0.82, Math.min(1.25, Math.pow(5.2 / Math.max(1.5, perf(you)), 0.45)));
    // The ideal time is for a mid-range car (about 137 km/h flat out); carK scales it to yours.
    const vTopRef = 38;
    const t0 = path.time(A_LAT, vTopRef, ACC, path.startS);
    this.target = Math.max(t0 * L.pace, e.medals[0] * L.gold) * carK;
    // A drag: about what your car does it in (timed over a kilometre for every car), so it is won by the launch.
    if (path.strip) this.target = (Math.max(18, 30 - 0.11 * perf(you) ** 2) * e.length * { easy: 1.12, medium: 1.03, hard: 0.98 }[level]) / 1000;
    // (Off the line, with nobody to follow and a bottle to use, they beat the plain sum by a fifth.)
    this.k = path.strip ? Math.max(0.45, Math.min(2, (t0 / this.target) * 0.79)) : Math.max(0.45, Math.min(1.45, t0 / this.target));
    const names = [...NAMES].sort((a, b) => hash(a + e.id) - hash(b + e.id));
    const slots = gridSlots.filter((_, i) => i !== playerSlot);
    // Gang cars take the places of ordinary rivals: next to the player on the grid, and the one in front.
    const gangs = gangCars(e, level), gangAt = [2, 0].slice(0, gangs), suv = carById('fortuner');
    const field = gangs ? pick.filter((c) => c !== suv) : pick;
    const bosses = gangs ? [...GANG_NAMES].sort((a, b) => hash(a + e.id) - hash(b + e.id)) : [];
    for (let i = 0; i < rivalCount(e, level) && i < slots.length; i++) {
      const g = gangAt.indexOf(i);
      const car = g >= 0 ? suv : field[(hash(e.id + i) + i * 7) % field.length];
      const color = g >= 0 ? 0x050506 : COLORS[(i + hash(e.id)) % COLORS.length];
      const view = new VisualCar(car.id, color, false, g >= 0 ? { finish: 'gloss', tint: 1, rimColor: 0x1a1b1e, plate: `DL 1C GG 000${g + 1}` } : {});
      game.scene.add(view.root);
      // Skill spread: the front of the grid isn't always the quickest.
      const name = g >= 0 ? bosses[g] : names[i], style: BotStyle = g >= 0 ? 'gang' : DRIVERS[name];
      const skill = (1 + ((hash(`${e.id}:${level}:${i}`) % 1000) / 1000 - 0.5) * 0.07) * WAYS[style].pace;
      const hw = car.width / 2, hl = car.length / 2;
      const seen: OtherBody = { x: 0, z: 0, yaw: 0, vx: 0, vz: 0, hw, hl };
      game.traffic.others.push(seen);
      this.bots.push({
        name, style, bursts: level === 'easy' ? Math.min(1, WAYS[style].nitro) : WAYS[style].nitro, burst: 0, burstWait: 6 + Math.random() * 8,
        pressed: 0, slipT: 0, slipSide: 1, launch: 0.75 + Math.random() * (level === 'easy' ? 0.35 : 0.55), block: 0, line: 0, look: 0, braking: false, rev: 0, pitch: 0, vWas: 0, downed: 99,
        thug: g >= 0 ? newThug(view) : null, car, color, view, mass: (car.params.mass as number | undefined) ?? 1200, hw, hl,
        s: slots[i].s, v: 0, lat: slots[i].lat, latV: 0, latTarget: slots[i].lat, home: slots[i].lat * (path.strip ? 1 : 0.5),
        skill, vTop: vTopRef * (0.95 + skill * 0.05), finished: null, state: 'line', st: 0, vx: 0, vz: 0, spin: 0, ox: 0, oz: 0, oyaw: 0,
        gear: 1, gearT: 0, slow: 0, held: 0, squeeze: 0, shoving: false, nudge: 0, nudgeV: 0, backing: 0, pushed: 0, jam: 0, hitAge: 9, simId: 0, x: 0, y: 0, z: 0, yaw: 0, blocked: 0, s0: slots[i].s, seen,
      });
    }
    for (const b of this.bots) this.place(b, 0);
    game.hitTakers.push(this);
    console.info(`[race] ${e.name}: ${this.bots.length} ${level} rivals, path ${(path.len / 1000).toFixed(2)} km, target ${this.target.toFixed(0)} s (gold ${e.medals[0]}, ideal ${t0.toFixed(0)}), pace k ${this.k.toFixed(2)}`);
  }

  /** Projects the player onto the line. `cp` = index (laps unrolled) of the next checkpoint to pass. */
  trackPlayer(x: number, z: number, cp: number) {
    this.tracker.update(x, z, cp);
  }

  /** The field in race order. */
  standings(youName: string, youCar: string, youColor: number, youFinished: number | null, youV = 0): Standing[] {
    const all: Standing[] = this.bots.map((b) => ({ name: b.name, car: b.car.name, you: false, s: b.s - this.path.startS, finished: b.finished, color: b.color, gang: !!b.thug, v: b.v, style: b.style }));
    all.push({ name: youName, car: youCar, you: true, s: this.playerS - this.path.startS, finished: youFinished, color: youColor, gang: false, v: youV, style: null });
    return all.sort((a, b) => {
      if (a.finished !== null || b.finished !== null) return (a.finished ?? Infinity) - (b.finished ?? Infinity);
      return b.s - a.s;
    });
  }

  /** Estimated finishing time of a bot still driving (for the results when the player finishes first). */
  eta(b: Bot, now: number) {
    if (b.finished !== null) return b.finished;
    const left = this.path.finishS - b.s;
    const avg = Math.max(6, ((b.s - this.path.startS) / Math.max(1, now)) * 0.95);
    return now + left / avg;
  }


  /**
   * One frame. `running`: the race clock (null during the countdown: the field waits on the grid).
   */
  update(dt: number, raceT: number | null) {
    dt = Math.min(dt, 0.05);
    const P = this.path;
    this.lookFrom();
    this.gatherObstacles();
    this.capDamage(dt);
    this.marshal(dt, raceT === null);
    for (const b of this.bots) {
      b.hitAge += dt;
      b.downed += dt;
      b.st += dt;
      if (raceT === null) {
        // On the grid: blips the throttle, and the keen ones creep.
        const t = (this.gridT += dt / this.bots.length) * (1.7 + (b.home * 7 + 9) % 1), w = Math.sin(t * 3.1 + b.lat * 5);
        b.rev = Math.max(0, w) ** 2 * 0.9 + 0.08;
        if (b.style === 'daredevil') b.s = b.s0 + Math.min(0.6, this.gridT * 0.12) * Math.max(0, w);
      } else {
        b.rev = 0;
        if (b.s >= P.finishS && b.finished === null) b.finished = raceT;
        if (b.state === 'slide') this.slide(b, dt);
        else if (b.state === 'back') this.driveBack(b, dt);
        else this.ride(b, dt, raceT);
      }
      this.place(b, dt);
    }
    if (raceT !== null) this.contacts(dt);
    this.syncPhysics(dt);
    // Progress log for QA, every 5 s.
    this.logTimer -= dt;
    if (raceT !== null && this.logTimer <= 0) {
      this.logTimer = 5;
      console.info(`[race] t ${raceT.toFixed(0)} you ${(this.playerS - P.startS).toFixed(0)} m (off ${this.playerMiss.toFixed(0)}) | ` +
        this.bots.map((b) => `${b.name} ${(b.s - P.startS).toFixed(0)}${b.finished !== null ? `✓${b.finished.toFixed(1)}` : ''} ${(b.v * 3.6).toFixed(0)}kmh${b.state === 'line' ? '' : ` (${b.state})`}`).join(' | '));
    }
  }

  // ---- The road ahead ----

  private marshalT = 0;
  private pass: number[] = [];
  /** Kinds that would block a street lane for good: off the route while the race goes by. */
  private static SLOW = new Set(['cow', 'dog', 'chaat', 'thela', 'cyclerick', 'bus', 'erick']);

  /**
   * The route is kept passable for the race, as marshals would: ahead of the cars, what stands still or
   * crawls on it, and what comes the other way where two don't fit, is taken off it (only ever out of
   * the player's sight, see Traffic.update), and side roads wait while racers come past. On the grid,
   * before the count, everything goes. The rest of the traffic drives on: it's there to be raced through.
   */
  private marshal(dt: number, grid: boolean) {
    if ((this.marshalT -= dt) > 0) return;
    this.marshalT = 0.25;
    const P = this.path, p = this.pose2, pass = this.pass;
    for (const a of this.game.traffic.agents) {
      if (a.gone) continue;
      const n = P.passes(a.x, a.z, pass);
      for (let k = 0; k < n; k++) {
        const s = pass[k] * STEP;
        if (grid) {
          if (s > P.startS - 45 && s < P.startS + 90) {
            // (As if out of sight: the car has only just been put here.)
            a.gone = true;
            a.seen = false;
            a.visT = Infinity;
          }
          continue;
        }
        // The next racer to come by here, and how soon.
        let eta = Infinity;
        for (const b of this.bots) if (b.finished === null && s > b.s - 6 && s - b.s < 260) eta = Math.min(eta, (s - b.s) / Math.max(8, b.v));
        if (this.playerS < P.finishS && s > this.playerS - 6 && s - this.playerS < 260) eta = Math.min(eta, (s - this.playerS) / 12);
        if (eta === Infinity) continue;
        P.at(s, p);
        const lat = (a.x - p.x) * p.tz - (a.z - p.z) * p.tx, along = Math.sin(a.yaw) * p.tx + Math.cos(a.yaw) * p.tz;
        const out = lat > 0 ? lat - p.hi : p.lo - lat;
        if (out < 1.8) {
          const slow = RaceBots.SLOW.has(a.kind) || (a.speed < 1.5 && Math.abs(along) < 0.8) || a.waitT > 2 || a.crashed || a.rage > 0 || a.knock > 0;
          if ((slow || (along < -0.3 && p.hi - p.lo < 5)) && !this.watched(a.x, a.y, a.z)) {
            a.gone = true;
            a.seen = false;
            a.visT = Infinity;
          }
        } else if (eta < 5 && out < 14 && (Math.sin(a.yaw) * p.tz - Math.cos(a.yaw) * p.tx) * Math.sign(lat) < -0.5 && a.stun < 0.3) a.stun = 0.5;
      }
    }
  }

  // ---- Driving ----

  /** On the racing line: throttle, brakes and which side to pass on. */
  private ride(b: Bot, dt: number, raceT: number) {
    const P = this.path, k2 = this.k * this.k;
    const pose = P.at(b.s, this.pose);
    const done = b.finished !== null;
    // Speed the line allows here and a little ahead (look further when quicker).
    const sq = Math.sqrt(A_LAT * k2) * b.skill;
    let want = b.vTop * this.k * b.skill;
    const look = Math.min(P.n - 1, pose.i + Math.ceil((b.v * b.v) / (2 * DEC * k2) / STEP) + 3);
    for (let i = pose.i; i <= look; i++) {
      const dist = Math.max(0, i * STEP - b.s);
      const vc = Math.max(4, P.k[i] * sq);
      const allowed = Math.sqrt(vc * vc + 2 * DEC * k2 * dist);
      if (allowed < want) want = allowed;
    }
    // Rubber band: ease off well ahead of the player, push a little well behind.
    const gap = b.s - this.playerS;
    const rb = BOT_LEVELS[this.level].rubber;
    const thug = b.thug, ramming = thug !== null && thug.ram > 0;
    // (A gang hardly lifts, and hurries to catch the player.)
    if (gap > 90) want *= 1 - Math.min(0.16, ((gap - 90) / 900) * rb * (thug ? 0.5 : 1));
    else if (thug && raceT > GANG_TRUCE && !done) {
      const keen = thug.rest <= 0;
      if (gap < -4 && gap > -120) want *= keen && gap > -35 ? 1.2 : 1.05;
      // Just ahead and spoiling for it: lets the player draw level, for a moment.
      else if (keen && gap > 3 && gap < 60 && thug.wait < 5) {
        thug.wait += dt;
        want *= gap < 14 ? 0.86 : 0.92;
      } else thug.wait = Math.max(0, thug.wait - dt * 0.3);
    }
    else if (gap < -120) want *= 1 + Math.min(0.08, ((-gap - 120) / 1200) * (1.2 - rb));
    // Held up earlier (traffic, a crash): makes up the time it lost, but not to run away from the player.
    // (Not in a drag: everyone is slow off the line.)
    const late = P.strip ? 0 : (raceT / this.target) * (P.finishS - P.startS) - (b.s - P.startS);
    // (A gang far off its own time makes some of it up wherever the player is.)
    const keenness = Math.max(Math.min(1, (40 - gap) / 40), thug ? Math.min(0.6, (late - 150) / 600) : 0);
    if (late > 25 && keenness > 0) want *= 1 + Math.min(this.level === 'easy' ? 0.1 : 0.3, (late - 25) / 500) * keenness;
    // Somebody on its tail for a while: sooner or later it brakes too late, runs wide and loses time.
    b.slipT -= dt;
    if (!done && b.slipT <= 0 && gap > 3 && gap < 16 && b.v > 9) {
      b.pressed += dt;
      if (b.pressed > 2.5 && Math.random() < WAYS[b.style].slip * (this.level === 'hard' ? 0.6 : this.level === 'easy' ? 1.6 : 1) * dt * Math.min(3, b.pressed)) {
        b.slipT = 1.5;
        b.slipSide = Math.random() < 0.5 ? -1 : 1;
        b.pressed = -6;
        b.burst = 0;
        this.onMoment?.('slip', b);
      }
    } else b.pressed = Math.max(Math.min(0, b.pressed), b.pressed - dt);
    if (b.slipT > 0) want *= 0.7;
    // Nitro where the road is open: to get away or to catch up, never when it's already far ahead.
    b.burstWait -= dt;
    b.burst -= dt;
    if (b.burst <= 0 && b.bursts > 0 && b.burstWait <= 0 && !done && b.held <= 0 && b.v > 10 && want > b.vTop * this.k * b.skill * 0.96 && gap < 60 && (gap > -160 || this.level !== 'easy')) {
      b.burst = BURST;
      b.bursts--;
      b.burstWait = 9 + Math.random() * 10;
      this.onMoment?.('nitro', b);
    }
    if (b.burst > 0) want *= BURST_K;
    // Over the line: roll to a stop on the run-out, at the left kerb (parked in the middle of the road
    // they jammed the traffic back over the finish).
    if (done) {
      want = Math.min(want, Math.sqrt(Math.max(0, 2 * 4 * (P.len - 8 - b.s))));
      b.home = 99;
    }
    const pace = want;

    // Traffic, rivals and the player ahead: pull out, or follow.
    const squeezing = b.squeeze > 0;
    b.squeeze -= dt;
    // Room to leave beside a car; on the grid and into the first bend everybody gets a bit more.
    const margin = squeezing ? 0.12 : raceT < 5 ? 0.6 : thug && raceT > GANG_TRUCE && thug.rest <= 0 && gap < 0 && gap > -25 ? 0.18 : 0.45;
    const edge = squeezing ? this.shoulder(b) : 0;
    const lo = pose.lo - edge, hi = pose.hi + edge;
    const reach = 12 + b.v * 1.3 + (b.v * b.v) / 13;
    this.lookAhead(b, reach);
    let follow = Infinity, mate = false, blocked = false, close = false, byYou = false, heavy = false, yourV = 0;
    for (const a of this.around) {
      // Ahead only: one alongside is kept apart sideways, not followed.
      const room = a.ds - a.hl - b.hl;
      if (room < -1 || a.ds < 0) continue;
      // (Nor the one it's barging.)
      if (ramming && room < 0.2 && (thug!.at ? a.o.bot === thug!.at : a.o.you)) continue;
      const w = a.hw + b.hw;
      const inWay = Math.abs(a.lat - b.latTarget) < w + margin - 0.15;
      // Still in front of it while pulling out: brake if there isn't the road left to get clear.
      const clear = (w + 0.15 - Math.abs(a.lat - b.lat)) / (1 + b.v * 0.1);
      const tooLate = clear > 0 && room < clear * (b.v - a.v) + (inWay ? 1 : 0.3);
      if ((!inWay && !tooLate) || a.v > b.v + 0.5) continue;
      if (inWay) blocked = true;
      if (tooLate) close = true;
      const keep = squeezing && !a.o.you && !a.o.bot && !a.o.heavy ? -0.3 : raceT < 5 ? 2 : inWay ? 1 : 0.3;
      // Off the brakes only if it could still stop behind it (or match its speed).
      const v = Math.max(0, a.v), r = Math.max(0, room - keep);
      const safe = Math.min(v + r * 1.6, Math.sqrt(v * v + 2 * 7 * r));
      if (safe < follow) {
        follow = safe;
        mate = !!a.o.bot;
        byYou = !!a.o.you;
        yourV = a.v;
        heavy = !!a.o.heavy;
      }
    }
    if (blocked) {
      // Look for a clear line: nearest first.
      let best = NaN, cost = Infinity;
      for (let n = Math.ceil((hi - lo) / 0.6 - 1e-3), i = 0; i <= n; i++) {
        const l = Math.min(hi, lo + i * 0.6);
        const c = Math.abs(l - b.lat) + Math.abs(l - b.latTarget) * 0.3;
        if (c < cost && !this.busy(b, l, reach, margin)) {
          best = l;
          cost = c;
        }
      }
      if (cost < Infinity) {
        // A big swerve costs some speed.
        if (Math.abs(best - b.lat) > 2) want *= 0.92;
        b.latTarget = best;
      }
    } else {
      const block = (thug !== null || b.style === 'blocker') && !done && b.slipT <= 0 && this.blocking(b, dt, raceT), home = block ? b.line : thug && !done && raceT > GANG_TRUCE && thug.rest <= 0 ? this.flank(b, pose) : b.home;
      if (!this.busy(b, home, reach, margin)) b.latTarget += (clamp(home, pose.lo, pose.hi) - b.latTarget) * Math.min(1, dt * (home !== b.home ? 1.8 : 0.6));
    }
    const prey = thug ? this.barge(b, thug, dt, raceT, close || done) : null;
    if (prey) {
      // Keeps level with them, then swings over.
      if (thug!.warn <= 0) b.latTarget = prey.lat;
      want = clamp(prey.v + prey.ds * 0.9, Math.min(pace, prey.v * 0.9), pace * 1.12);
    }
    // Side by side where the road is about to be too narrow for two: the one behind lets the other go first
    // (a gang lets the player go even from level; a bus always goes first), unless they're standing: it would wait there for good.
    if (!done) {
      for (const a of this.around) {
        if (!(a.o.you || a.o.bot || a.o.heavy) || a.v < 1.5 || Math.abs(a.ds) > a.hl + b.hl + 0.2 || a.ds < (a.o.you && thug ? -1.5 : 0) || Math.abs(a.lat - b.lat) < 0.9) continue;
        for (let d = 0; d <= b.v * 1.4; d += 3) {
          const p = P.at(b.s + d, this.pose2), al = clamp(a.lat, p.lo, p.hi);
          if ((b.lat > a.lat ? p.hi - al : al - p.lo) > a.hw + b.hw) continue;
          if (thug) {
            if (thug.ram > 0) thug.rest = 1.5;
            thug.ram = 0;
          }
          want = Math.min(want, Math.max(1.5, a.v - 3));
          break;
        }
      }
    }
    want = Math.min(want, follow);
    b.blocked += blocked ? dt : 0;

    // Held up: after a while it squeezes past, on the verge if need be; stuck behind a dawdling
    // player it gives them a nudge (not on Easy).
    // (Wedged counts too: cars across the road on either side of it, touching, and nothing right ahead to follow.)
    const wedged = !done && b.slow > 1 && want > 1.5 && follow > 2.5;
    const slowed = wedged || (!done && follow < pace * 0.5 && b.v < pace * 0.6);
    b.held = slowed ? b.held + dt : b.v > 3.5 ? Math.max(0, b.held - dt * 2) : b.held;
    b.slow = b.v < 1 && !done ? b.slow + dt : 0;
    if (b.held > 2.5 && b.squeeze <= 0) b.squeeze = 4;
    b.nudge -= dt;
    if (byYou && b.held > (thug ? 4 : 6) && b.nudge <= 0 && this.level !== 'easy' && !(thug && thug.rest > 0)) {
      if (thug) {
        thug.rest = GANG_WAYS[this.level].rest;
        thug.bump = true;
      }
      b.nudge = 2;
      b.nudgeV = Math.min(pace, Math.max(0, yourV) + 2.8);
      b.held = 2.5;
    }
    if (byYou && b.nudge > 0) want = b.nudgeV;
    // Nose to tail with something that won't move: backs up a little to get the room to go round it.
    b.backing -= dt;
    if (b.backing < (b.slow > 5 ? -3 : -8) && b.nudge <= 0 && b.slow > 1.5 && follow < 0.4 && (byYou || heavy || b.slow > 5)) b.backing = b.slow > 5 ? 2.6 : 1.6;
    if (b.backing > 0) {
      // (Boxed in for long: it pushes a bike or a small car behind it back.)
      for (const a of this.around) if (a.ds < 0 && !(b.slow > 5 && !a.o.you && !a.o.bot && !a.o.heavy) && a.ds + a.hl + b.hl > -0.8 && Math.abs(a.lat - b.lat) < a.hw + b.hw) b.backing = 0;
      if (b.backing > 0) want = -1.6;
    }
    // Behind traffic that isn't going anywhere: it leans on it and shoves through.
    b.shoving = b.held > 4 && (wedged || (!byYou && !heavy && !mate && follow < 2.5) || (b.shoving && wedged) || (b.backing > 0 && b.slow > 5));
    if (b.shoving && b.backing <= 0) want = Math.min(pace, 2.5);
    if (b.slow > 9 && this.putBack(b, true)) return;

    // Throttle and brakes.
    const acc = ACC * k2 * b.skill * Math.max(0.25, 1 - b.v / (b.vTop * 1.15)) * (raceT < 3 ? b.launch : 1) * (b.burst > 0 ? 1.8 : 1);
    b.braking = b.v > want + 0.4;
    if (b.v < want) b.v = Math.min(want, b.v + acc * dt);
    else b.v = Math.max(want, b.v - DEC * (b.pushed > 0 ? 0.3 : 1.3) * dt);
    b.pushed -= dt;
    // Steering: lateral offset towards its target, rate limited.
    if (b.slipT > 0.5 && !blocked) b.latTarget += b.slipSide * 2.2 * dt;
    b.latTarget = clamp(b.latTarget, lo, hi);
    const roll = Math.max(0, b.v), moving = b.backing > 0 ? Math.abs(b.v) : roll, push = GANG_WAYS[this.level].push;
    // (A barge: a set speed into it, then only a lean.)
    const maxLatV = Math.min(moving * 0.5, prey && thug!.warn <= 0 ? (thug!.hit ? 0.8 : push) : 1 + roll * 0.12);
    b.latV += (clamp((b.latTarget - b.lat) * 1.8, -maxLatV, maxLatV) - b.latV) * Math.min(1, dt * 5);
    b.lat += b.latV * dt;
    // A corner of it scraping a wall while it gets back into place: in at once.
    const out = b.lat < pose.lo || b.lat > pose.hi || Math.abs(b.ox) + Math.abs(b.oz) > 0.05, scrape = out && this.hits(b, b.x, b.z, b.yaw) > 0;
    if (scrape) {
      const f = Math.exp(-6 * dt), l = clamp(b.lat, pose.lo, pose.hi) - b.lat;
      b.ox *= f;
      b.oz *= f;
      b.lat += clamp(l, -4 * dt, 4 * dt);
    }
    if (b.lat < lo - 0.1 || b.lat > hi + 0.1) {
      // (Eased back in, at the rate the road can narrow.)
      const back = (2 + b.v * 0.3) * dt;
      b.lat += clamp(clamp(b.lat, lo - 0.1, hi + 0.1) - b.lat, -back, back);
      b.latV = 0;
    }
    b.s = clamp(b.s + b.v * dt, 0, P.len);
    // What's left of a knock is driven out.
    const f = Math.exp((-roll * dt) / 5);
    b.ox *= f;
    b.oz *= f;
    b.oyaw *= Math.exp((-roll * dt) / 4 - dt * 0.5);
  }

  /**
   * A gang driver and whoever is alongside: a moment's warning, then it swings over into them, leans on
   * them for a bit and lets go for some seconds. Returns who it's after just now. Never with a wall or
   * a post close to the target's other side (nobody gets pinned), at low speed, in the first seconds or
   * near the finish.
   */
  private barge(b: Bot, t: Thug, dt: number, raceT: number, busy: boolean): Ahead | null {
    const P = this.path;
    t.rest -= dt;
    t.lull -= dt;
    const over = busy || b.s > P.finishS - GANG_LAST;
    if (t.ram <= 0) {
      if (over || t.rest > 0 || raceT < GANG_TRUCE || b.v < 6) return null;
      // One at a time: two of them would crush a car between them.
      for (const o of this.bots) if (o !== b && o.thug && (o.thug.ram > 0 || o.thug.lull > 0)) return null;
      for (const a of this.around) {
        if (!this.fairGame(a) || Math.abs(a.ds) > a.hl + b.hl - 0.7) continue;
        const side = Math.sign(a.lat - b.lat), gap = Math.abs(a.lat - b.lat) - a.hw - b.hw;
        if (gap < -0.2 || gap > 3 || !this.openPast(b, a, side, 1.6)) continue;
        t.ram = 3;
        t.warn = GANG_WARN;
        t.at = a.o.bot ?? null;
        t.side = side;
        t.hit = false;
        if (a.o.you) this.game.traffic.events.honk('car', b.x, b.z);
        break;
      }
      return null;
    }
    t.ram -= dt;
    t.warn -= dt;
    let prey: Ahead | null = null;
    for (const a of this.around) if (t.at ? a.o.bot === t.at : a.o.you) prey = a;
    if (t.ram <= 0 || over || !prey || !this.fairGame(prey) || Math.abs(prey.ds) > prey.hl + b.hl || !this.openPast(b, prey, t.side, 1)) {
      // Done: draws off a little.
      t.ram = 0;
      t.rest = GANG_WAYS[this.level].rest * (t.hit ? 1 : 0.4);
      t.wait = 0;
      t.lull = 2.5;
      b.latTarget = b.lat - t.side * 0.7;
      return null;
    }
    return prey;
  }

  /** The line that brings a gang car up beside the player just ahead (its own if they're not there, or there isn't the room). */
  private flank(b: Bot, p: PathPose) {
    for (const a of this.around) {
      if (!a.o.you || a.ds < 2 || a.ds > 25) continue;
      const w = a.hw + b.hw + 0.35, l = a.lat + w <= p.hi, r = a.lat - w >= p.lo;
      if (l && (!r || b.lat > a.lat)) return a.lat + w;
      if (r) return a.lat - w;
    }
    return b.home;
  }

  /** Whether a gang may have a go at this one: the player or an ordinary rival, still racing and moving. */
  private fairGame(a: Ahead) {
    return a.v > 5 && (a.o.you ? this.playerS < this.path.finishS - GANG_LAST : !!a.o.bot && !a.o.bot.thug && a.o.bot.finished === null && a.o.bot.state === 'line');
  }

  /** Whether there is `room` m free of walls, posts and other cars on the far side of a car alongside, here and over the next second and a half. */
  private openPast(b: Bot, a: Ahead, side: number, room: number) {
    const g = this.game, p = this.pose2;
    for (const c of this.around) {
      const d = (c.lat - a.lat) * side;
      if (c !== a && d > 0 && d - c.hw - a.hw < room && Math.abs(c.ds - a.ds) < c.hl + a.hl + 1.5) return false;
    }
    for (let k = 0; k <= 4; k++) {
      this.path.at(b.s + a.ds + b.v * 0.4 * k, p);
      for (let r = 0.4; r <= room; r += 0.6) {
        const lat = a.lat + side * (a.hw + r), x = p.x + p.tz * lat, z = p.z - p.tx * lat;
        if (g.graph.inBuilding(x, z) || g.postNear(x, z, 0.4)) return false;
      }
    }
    return true;
  }

  /** Whether this rival (a gang car, a blocker) ahead of the player is getting in their way now: a few seconds at a time, its line a bit behind theirs. */
  private blocking(b: Bot, dt: number, raceT: number) {
    if (!GANG_WAYS[this.level].block || this.path.strip) return false;
    b.block -= dt;
    b.look -= dt;
    if (b.block < (b.thug ? -4 : -6) && raceT > GANG_TRUCE) b.block = b.thug ? 5 : 4;
    if (b.block <= 0) return false;
    let you: Ahead | null = null;
    for (const a of this.around) if (a.o.you && a.ds < -b.hl - a.hl) you = a;
    if (!you || you.v < 5) return false;
    // It only looks in the mirror now and then: a quick change of line gets past.
    if (b.look <= 0) {
      b.look = 1.3;
      b.line = you.lat;
    }
    return true;
  }

  /** A barge has made contact: a short lean, then it lets go. */
  private landed(t: Thug, you: boolean) {
    if (t.ram <= 0 || t.hit) return;
    t.hit = true;
    t.ram = Math.min(t.ram, 0.45);
    t.landed++;
    if (you) t.onYou++;
  }

  /** Whatever gang cars do to the player's car, it stops at the cap for the race (the player's own crashes count in full). */
  private capDamage(dt: number) {
    const own = this.game.save.data.owned?.[this.game.save.data.current];
    if (!own) return;
    // (One right beside the car counts too: shoved into a wall by it, that's its doing.)
    const p = this.game.car.position, P = this.game.traffic.player;
    for (const b of this.bots) if (b.thug && Math.abs(b.x - p.x) < 7 && Math.abs(b.z - p.z) < 7 && satBoxes(p.x, p.z, this.game.carYaw, P.hw + 0.8, P.hl + 0.8, b.x, b.z, b.yaw, b.hw, b.hl)) this.gangTouch = 0;
    if (this.damageWas >= 0 && own.damage > this.damageWas && this.gangTouch < 0.3) {
      const grew = own.damage - this.damageWas, take = Math.min(grew, GANG_DAMAGE_CAP - this.gangDamage);
      this.gangDamage += take;
      own.damage = this.damageWas + take;
    }
    this.gangTouch += dt;
    this.damageWas = own.damage;
  }

  /** What is on the road round a bot, along the race line: from just behind to `reach` m ahead. */
  private lookAhead(b: Bot, reach: number) {
    const out = this.around;
    out.length = 0;
    const P = this.path, p = this.pose2;
    for (const o of this.obstacles) {
      if (o.bot === b || (o.s !== undefined && (o.s - b.s < -16 || o.s - b.s > reach + 8))) continue;
      const dx = o.x - b.x, dz = o.z - b.z, r = reach + 8;
      if (dx * dx + dz * dz > r * r) continue;
      const at = P.project(o.x, o.z, b.s - 16, b.s + reach + 8);
      if (at.d > 9) continue;
      P.at(at.s, p);
      const c = Math.abs(Math.sin(o.yaw) * p.tx + Math.cos(o.yaw) * p.tz), s = Math.sqrt(Math.max(0, 1 - c * c));
      out.push({
        o, ds: at.s - b.s, lat: (o.x - p.x) * p.tz - (o.z - p.z) * p.tx, v: o.vx * p.tx + o.vz * p.tz,
        hl: o.hl * c + o.hw * s, hw: o.hw * c + o.hl * s,
      });
    }
  }

  /** Whether anything is (or is about to be) in the way at this offset: alongside, coming up behind, ahead. */
  private busy(b: Bot, lat: number, reach: number, margin: number) {
    for (const a of this.around) {
      if (Math.abs(a.lat - lat) >= a.hw + b.hw + margin) continue;
      // (Queued up behind it already: no hindrance either.)
      if (b.v < 3 && a.ds + a.hl + b.hl < 0.3 && Math.abs(a.lat - b.lat) < a.hw + b.hw) continue;
      const rear = a.ds + a.hl + b.hl, front = a.ds - a.hl - b.hl;
      if (rear < -Math.max(0, a.v - b.v) * 0.8 - (Math.abs(a.v) < 0.3 ? 0 : 0.5)) continue;
      // Ahead and going at least as fast: no hindrance. Oncoming: seen from further off.
      if (front > 3 && a.v > b.v + 0.5) continue;
      if (front > reach && a.v > -1) continue;
      return true;
    }
    return false;
  }

  /** How far past the carriageway's edge a bot squeezing by may go here (no walls or posts there). */
  private shoulder(b: Bot) {
    const g = this.game, p = this.pose2;
    for (let d = 0; d <= 12; d += 4) {
      this.path.at(b.s + d, p);
      for (const lat of [p.lo - 0.7, p.hi + 0.7]) {
        const x = p.x + p.tz * lat, z = p.z - p.tx * lat, w = Math.sign(lat) * b.hw;
        if (g.graph.inBuilding(x + p.tz * w, z - p.tx * w) || g.postNear(x, z, b.hw + 0.2)) return 0;
      }
    }
    return 0.7;
  }

  /** How many of a bot's corners and ends would be in a building or a post here. */
  private hits(b: Bot, x: number, z: number, yaw: number) {
    const g = this.game, fx = Math.sin(yaw) * b.hl * 0.95, fz = Math.cos(yaw) * b.hl * 0.95, rx = Math.cos(yaw) * b.hw, rz = -Math.sin(yaw) * b.hw;
    let n = 0;
    for (let u = -1; u <= 1; u += 2) {
      for (let v = -1; v <= 1; v += 2) if (g.graph.inBuilding(x + fx * u + rx * v, z + fz * u + rz * v)) n++;
      if (g.postNear(x + fx * u * 0.8, z + fz * u * 0.8, b.hw * 0.9)) n++;
    }
    return n;
  }

  /** Whether a bot can move there: nothing in the way, or (caught in something) it leads out of it, towards the road. */
  private free(b: Bot, x: number, z: number, yaw: number) {
    const n = this.hits(b, x, z, yaw);
    if (!n) return true;
    const now = this.hits(b, b.x, b.z, b.yaw);
    if (n !== now) return n < now;
    const p = this.path.at(b.s, this.pose2);
    return Math.hypot(x - p.x, z - p.z) < Math.hypot(b.x - p.x, b.z - p.z);
  }

  /** Where along the line a bot that left it is now. */
  private locate(b: Bot) {
    const P = this.path, r = P.project(b.x, b.z, b.s - 20, b.s + 25), p = P.at(r.s, this.pose);
    b.s = r.s;
    b.lat = (b.x - p.x) * p.tz - (b.z - p.z) * p.tx;
    return p;
  }

  /** Knocked: slides on its own momentum, tyres scrubbing sideways, off walls and posts, till it's caught or stops. */
  private slide(b: Bot, dt: number) {
    const fx = Math.sin(b.yaw), fz = Math.cos(b.yaw);
    let along = b.vx * fx + b.vz * fz, side = b.vx * fz - b.vz * fx;
    along -= clamp(along, -3.5 * dt, 3.5 * dt);
    side -= clamp(side, -8 * dt, 8 * dt);
    b.vx = fx * along + fz * side;
    b.vz = fz * along - fx * side;
    // Over the edge of the road: the kerb and the rough ground past it soon stop it going any further out.
    const e = this.path.at(b.s, this.pose2), over = Math.max(e.lo - b.lat, b.lat - e.hi);
    if (over > 0.2) {
      const dir = b.lat > e.hi ? 1 : -1, out = (b.vx * e.tz - b.vz * e.tx) * dir;
      if (out > 0) {
        const cut = Math.min(out, (15 + 25 * over) * dt) * dir;
        b.vx -= e.tz * cut;
        b.vz += e.tx * cut;
      }
    }
    b.spin *= Math.max(0, 1 - dt * 1.8);
    b.spin -= clamp(b.spin, -0.8 * dt, 0.8 * dt);
    const nx = b.x + b.vx * dt, nz = b.z + b.vz * dt, nyaw = b.yaw + b.spin * dt;
    if (this.free(b, nx, nz, nyaw)) {
      b.x = nx;
      b.z = nz;
      b.yaw = nyaw;
    } else {
      // A wall or a post: along it if one way is open, else straight back off it.
      const v = Math.hypot(b.vx, b.vz);
      if (this.free(b, nx, b.z, b.yaw)) {
        b.x = nx;
        b.vz *= -0.25;
      } else if (this.free(b, b.x, nz, b.yaw)) {
        b.z = nz;
        b.vx *= -0.25;
      } else {
        b.vx *= -0.25;
        b.vz *= -0.25;
      }
      b.spin *= -0.4;
      const lost = v - Math.hypot(b.vx, b.vz);
      if (lost > 2 && b.hitAge > 0.3) {
        b.hitAge = 0;
        this.game.traffic.events.crash?.(b.x, b.z, lost);
        this.dent(b, nx - b.x || b.vx, nz - b.z || b.vz, lost);
      }
    }
    b.v = Math.max(0, along);
    b.latV = 0;
    const p = this.locate(b);
    const off = Math.abs(wrap(b.yaw - Math.atan2(p.tx, p.tz)));
    const onRoad = b.lat > p.lo - 1.2 && b.lat < p.hi + 1.2;
    // Got it back: pointing down the road, not turning much, mostly rolling.
    if (b.st > 0.25 && Math.abs(b.spin) < 0.9 && off < 0.55 && onRoad && along > 4 && Math.abs(side) < 2.5) return this.toLine(b, along);
    if (Math.hypot(b.vx, b.vz) > 0.5 || Math.abs(b.spin) > 0.3) {
      b.gearT = 0.5;
      return;
    }
    // At rest: a moment to gather itself, then off again.
    b.vx = b.vz = b.spin = 0;
    if ((b.gearT -= dt) > 0) return;
    if (off < 0.7 && onRoad) return this.toLine(b, 0);
    b.state = 'back';
    b.st = 0;
    b.gear = 1;
    b.gearT = 0;
    b.v = 0;
  }

  /** Turns round (in reverse if need be) and drives back to the line. */
  private driveBack(b: Bot, dt: number) {
    let p = this.locate(b);
    const t = this.path.at(b.s + 7, this.pose2), lat = clamp(b.lat, t.lo, t.hi);
    const err = wrap(Math.atan2(t.x + t.tz * lat - b.x, t.z - t.tx * lat - b.z) - b.yaw);
    b.gearT -= dt;
    if (b.gearT <= 0) b.gear = Math.abs(err) > (b.gear > 0 ? 1.7 : 1.1) ? -1 : 1;
    const v = b.gear > 0 ? 6 : -4;
    b.v += clamp(v - b.v, -7 * dt, 5 * dt);
    const steer = b.gear > 0 ? clamp(err * 1.3, -0.6, 0.6) : -Math.sign(err) * 0.55;
    const rate = (b.v / b.car.wheelbase) * Math.tan(steer);
    const nyaw = b.yaw + rate * dt, nx = b.x + Math.sin(nyaw) * b.v * dt, nz = b.z + Math.cos(nyaw) * b.v * dt;
    // Come to rest against a wall: eased off it first, towards the road and straight.
    if (this.hits(b, b.x, b.z, b.yaw) > 0) {
      const dx = p.x - b.x, dz = p.z - b.z, l = Math.hypot(dx, dz), m = Math.min(l, 1.5 * dt);
      if (l > 0) {
        b.x += (dx / l) * m;
        b.z += (dz / l) * m;
      }
      b.yaw += clamp(wrap(Math.atan2(p.tx, p.tz) - b.yaw), -1.2 * dt, 1.2 * dt);
      b.v = b.vx = b.vz = b.spin = 0;
      return;
    }
    // Never into a wall, the player or another rival: the other way for a bit.
    let stop = !this.free(b, nx, nz, nyaw);
    for (const o of this.obstacles) {
      // (Hemmed in for a while: it shoves the other rivals aside.)
      if (stop || o.bot === b || !(o.you || (o.bot && b.st < 4)) || Math.abs(o.x - nx) > 8 || Math.abs(o.z - nz) > 8) continue;
      const h = satBoxes(nx, nz, nyaw, b.hw + 0.3, b.hl + 0.5, o.x, o.z, o.yaw, o.hw, o.hl);
      if (h && (h.nx * (nx - b.x) + h.nz * (nz - b.z)) > 0) stop = true;
    }
    if (stop) {
      b.v = 0;
      b.spin = 0;
      if (b.gearT <= 0.3) {
        b.gear = b.gear > 0 ? -1 : 1;
        b.gearT = 1.1;
      }
    } else {
      b.x = nx;
      b.z = nz;
      b.yaw = nyaw;
      b.spin = rate;
    }
    b.vx = Math.sin(b.yaw) * b.v;
    b.vz = Math.cos(b.yaw) * b.v;
    p = this.locate(b);
    if (b.gear > 0 && b.v > 1 && Math.abs(wrap(b.yaw - Math.atan2(p.tx, p.tz))) < 0.5 && b.lat > p.lo - 1 && b.lat < p.hi + 1) return this.toLine(b, b.v);
    if (b.st > 7 && this.putBack(b, false)) return;
    // Everybody's watching and it still can't get out (or the others are queuing behind it): straighten up onto the line.
    if (b.st > 8 || (b.st > 3.5 && Math.abs(b.v) < 1)) this.toLine(b, 0);
  }

  /** Back on rails from where it is: the difference to its place on the line is driven out. */
  private toLine(b: Bot, v: number) {
    const p = this.locate(b);
    b.lat = clamp(b.lat, p.lo, p.hi);
    b.latTarget = b.lat;
    b.latV = 0;
    b.ox = b.x - (p.x + p.tz * b.lat);
    b.oz = b.z - (p.z - p.tx * b.lat);
    b.oyaw = wrap(b.yaw - Math.atan2(p.tx, p.tz));
    b.v = Math.max(0, v);
    b.state = 'line';
    b.st = b.slow = b.held = 0;
  }

  /**
   * Stuck for good: back on the line, only where the player sees neither end of it. `past`: just
   * beyond what's in the way (never by much: it lost far more time waiting). False: not now.
   */
  private putBack(b: Bot, past: boolean) {
    if (this.seen(b.x, b.y, b.z)) return false;
    const P = this.path, p = this.pose2;
    for (let d = past ? 8 : 0; d <= 40; d += 4) {
      const s = Math.min(P.len - 10, b.s + d);
      P.at(s, p);
      if (this.seen(p.x, p.y, p.z)) return false;
      if (this.obstacles.some((o) => o.bot !== b && Math.hypot(o.x - p.x, o.z - p.z) < o.hl + b.hl + 3)) continue;
      console.info(`[race] ${b.name} reset at ${(b.s - P.startS).toFixed(0)} m (+${d})`);
      b.s = s;
      b.lat = b.latTarget = clamp(0, p.lo, p.hi);
      b.v = b.latV = b.ox = b.oz = b.oyaw = b.spin = 0;
      b.state = 'line';
      b.st = b.slow = b.held = 0;
      return true;
    }
    return false;
  }

  /** The camera's view this frame (last frame's camera). */
  private lookFrom() {
    const c = this.game.camera;
    this.viewM.multiplyMatrices(c.projectionMatrix, c.matrixWorldInverse);
    this.view.setFromProjectionMatrix(this.viewM);
  }

  /** Whether the player could notice something here: close by, or in the picture within 200 m. */
  private seen(x: number, y: number, z: number) {
    const c = this.game.camera.position, d = Math.hypot(x - c.x, z - c.z);
    if (d < 25) return true;
    if (d > 200) return false;
    this.viewS.center.set(x, y + 1, z);
    return this.view.intersectsSphere(this.viewS);
  }

  /** As `seen`, with nothing built standing in between. */
  private watched(x: number, y: number, z: number) {
    if (!this.seen(x, y, z)) return false;
    const c = this.game.camera.position, dx = x - c.x, dz = z - c.z, d = Math.hypot(dx, dz);
    for (let t = 8; t < d - 5; t += 5) if (this.game.graph.inBuilding(c.x + (dx * t) / d, c.z + (dz * t) / d)) return false;
    return true;
  }

  // ---- Contact ----

  /** Everything the rivals touch after this frame's moves: traffic, each other, and the player beside them. */
  private contacts(dt: number) {
    const g = this.game, out = this.hitOut, you = this.obstacles[0];
    for (let i = 0; i < this.bots.length; i++) {
      const b = this.bots[i];
      const hard = g.traffic.strike(this.body(b), out, b.shoving);
      if (hard > 0) {
        this.shift(b, out.mx, out.mz);
        if (b.state === 'line') this.squashed(b, dt);
        if (out.dvx || out.dvz) this.shove(b, out.dvx, out.dvz, out.spin);
        if (hard > 2.5 && b.hitAge > 0.3) {
          b.hitAge = 0;
          this.dent(b, -out.dvx, -out.dvz, hard);
        }
      }
      for (let j = i + 1; j < this.bots.length; j++) this.pair(b, this.bots[j], dt);
      if (you) this.beside(b, you, dt);
    }
  }

  private body(b: Bot): Body2 {
    return { x: b.x, z: b.z, yaw: b.yaw, vx: b.vx, vz: b.vz, hw: b.hw, hl: b.hl, mass: b.mass };
  }

  /** A bus or a truck closing in on it at the road's edge, with no room to give way: onto the verge if that's clear, and behind (or ahead of) it. */
  private squashed(b: Bot, dt: number) {
    for (const o of this.obstacles) {
      if (!o.heavy || Math.abs(o.x - b.x) > 12 || Math.abs(o.z - b.z) > 12) continue;
      const h = satBoxes(o.x, o.z, o.yaw, o.hw, o.hl, b.x, b.z, b.yaw, b.hw, b.hl);
      if (!h || h.depth < 0.05) continue;
      const p = this.path.at(b.s, this.pose), side = h.nx * p.tz - h.nz * p.tx, ahead = (o.x - b.x) * p.tx + (o.z - b.z) * p.tz > -o.hl * 0.5;
      const edge = this.shoulder(b) + 0.1, v = o.vx * p.tx + o.vz * p.tz;
      b.lat = clamp(b.lat + clamp(side * h.depth, -4 * dt, 4 * dt), Math.min(b.lat, p.lo - edge), Math.max(b.lat, p.hi + edge));
      b.v = ahead ? Math.min(b.v, Math.max(0, v - 3)) : Math.max(b.v, v + 2);
      b.s = clamp(b.s + (ahead ? -4 : 2) * dt, 0, this.path.len);
      this.place(b, 0);
    }
  }

  /** Two rivals touching: pushed apart and the closing speed shared by mass. */
  private pair(a: Bot, b: Bot, dt: number) {
    if (Math.abs(a.x - b.x) > 6 || Math.abs(a.z - b.z) > 6) return;
    const h = satBoxes(a.x, a.z, a.yaw, a.hw, a.hl, b.x, b.z, b.yaw, b.hw, b.hl);
    if (!h) return;
    if (a.thug?.at === b) this.landed(a.thug, false);
    if (b.thug?.at === a) this.landed(b.thug, false);
    const { nx, nz } = h, depth = Math.min(h.depth, 0.5), w = b.mass / (a.mass + b.mass);
    this.shift(a, -nx * depth * w, -nz * depth * w);
    this.shift(b, nx * depth * (1 - w), nz * depth * (1 - w));
    // No room to part sideways (a narrow lane): one after the other, then.
    if (a.state === 'line' && b.state === 'line' && (satBoxes(a.x, a.z, a.yaw, a.hw, a.hl, b.x, b.z, b.yaw, b.hw, b.hl)?.depth ?? 0) > 0.1) {
      const front = a.s > b.s ? a : b, back = front === a ? b : a;
      front.s = Math.min(this.path.len, front.s + 3 * dt);
      back.s = Math.max(0, back.s - 5 * dt);
      back.v = Math.min(back.v, Math.max(0, front.v - 2));
      this.place(front, 0);
      this.place(back, 0);
    }
    const vn = (a.vx - b.vx) * nx + (a.vz - b.vz) * nz;
    if (vn < 0.1 || (vn < 3 && (a.shoving || b.shoving))) return;
    const c = contactPoint(a.x, a.z, a.yaw, a.hw, a.hl, b.x, b.z, b.yaw, b.hw, b.hl), cx = c.x, cz = c.z;
    const J = (1.2 * vn) / (give(a.mass, a.hw, a.hl, a.x, a.z, cx, cz, nx, nz) + give(b.mass, b.hw, b.hl, b.x, b.z, cx, cz, nx, nz));
    const ta = -J * ((cz - a.z) * nx - (cx - a.x) * nz), tb = J * ((cz - b.z) * nx - (cx - b.x) * nz);
    // Racers rubbing each other keep it on the road; only a real crash or a gang car's barge spins one.
    const soft = vn < 8 && !(a.thug && a.thug.at === b) && !(b.thug && b.thug.at === a);
    this.shove(a, (-J / a.mass) * nx, (-J / a.mass) * nz, ta / inertiaOf(a.mass, a.hw, a.hl), soft);
    this.shove(b, (J / b.mass) * nx, (J / b.mass) * nz, tb / inertiaOf(b.mass, b.hw, b.hl), soft);
    if (vn > 1.5 && Math.min(a.hitAge, b.hitAge) > 0.3) {
      a.hitAge = b.hitAge = 0;
      this.game.traffic.events.crash?.(cx, cz, vn);
      this.dent(a, nx, nz, vn);
      this.dent(b, -nx, -nz, vn);
    }
  }

  /**
   * Door to door with the player, or pushed along by them: it gives way rather than being a wall on
   * rails. (The blow itself comes through hitBy.)
   */
  private beside(b: Bot, o: Obstacle, dt: number) {
    if (Math.abs(b.x - o.x) > 7 || Math.abs(b.z - o.z) > 7) return;
    const h = satBoxes(o.x, o.z, o.yaw, o.hw + 0.12, o.hl + 0.08, b.x, b.z, b.yaw, b.hw, b.hl);
    if (!h) {
      b.jam = 0;
      return;
    }
    const { nx, nz, depth } = h, P = this.game.traffic.player, t = b.thug;
    b.jam = depth > 0.35 ? b.jam + dt : Math.max(0, b.jam - dt);
    if (t && t.at === null) this.landed(t, true);
    if (t && t.bump && b.nudge > 0) {
      t.bump = false;
      t.landed++;
      t.onYou++;
    }
    const m = Math.min(depth, (depth > 0.3 ? 4 : 1.5) * dt);
    this.shift(b, nx * m, nz * m);
    // Not steering into them any further.
    if (b.state === 'line') {
      const p = this.path.at(b.s, this.pose), side = nx * p.tz - nz * p.tx;
      // Its nose or tail against them: it can only push as fast as they give way.
      const you = o.vx * p.tx + o.vz * p.tz, fwd = nx * p.tx + nz * p.tz;
      if (fwd < -0.7 && depth > (you > 0.5 ? 0.15 : 0.03)) b.v = Math.min(b.v, Math.max(0, you));
      // No room to give way at the road's edge: it edges past, it doesn't grind through.
      else if (depth > 0.25) b.v = Math.min(b.v, Math.max(0, you) + 1);
      // Jammed together in a narrow lane (side by side at the same speed, for good): the one ahead goes on, else it drops back.
      if (b.jam > 0.4) {
        const ahead = (b.x - o.x) * p.tx + (b.z - o.z) * p.tz > 0 && b.jam < 2.5;
        b.v = ahead ? Math.max(b.v, Math.max(0, you) + 2.5) : Math.min(b.v, Math.max(0, you - 3.5));
      }
      if (Math.abs(side) > 0.7 && !(t && t.ram > 0 && t.at === null && depth < 0.25)) {
        if (b.latV * side < 0) b.latV = 0;
        if ((b.latTarget - b.lat) * side < 0.3) b.latTarget = clamp(b.lat + side * 0.4, p.lo, p.hi);
      }
    }
    const f = (P.push ?? 0) * (Math.sin(o.yaw) * nx + Math.cos(o.yaw) * nz);
    // Rammed and still being overrun (a glancing or drawn-out hit): it's brought up to speed by its share.
    const over = (o.vx - b.vx) * nx + (o.vz - b.vz) * nz;
    if (depth > 0.25 && over > 0.5) {
      const dv = ((over * P.mass) / (P.mass + b.mass)) * Math.min(1, dt * 10);
      this.shove(b, nx * dv, nz * dv, 0);
    }
    if (f > 800 && (o.vx - b.vx) * nx + (o.vz - b.vz) * nz > -0.3) {
      const dv = (f / (P.mass + b.mass)) * dt;
      b.pushed = 0.15;
      this.shove(b, nx * dv, nz * dv, 0);
    }
  }

  /** Moves a bot out of something by (mx, mz) m, but not into a wall. */
  private shift(b: Bot, mx: number, mz: number) {
    if (b.state === 'line') {
      const p = this.path.at(b.s, this.pose);
      b.lat = clamp(b.lat + mx * p.tz - mz * p.tx, Math.min(b.lat, p.lo - 0.1), Math.max(b.lat, p.hi + 0.1));
      b.s = clamp(b.s + mx * p.tx + mz * p.tz, 0, this.path.len);
      this.place(b, 0);
    } else if (this.free(b, b.x + mx, b.z + mz, b.yaw)) {
      b.x += mx;
      b.z += mz;
      this.place(b, 0);
    }
  }

  /** A blow: a velocity change (m/s) and spin (rad/s). One it can hold costs speed and a wobble; else it's off. */
  private shove(b: Bot, dvx: number, dvz: number, spin: number, soft = false) {
    if (b.state !== 'slide') {
      const p = this.path.at(b.s, this.pose);
      const along = dvx * p.tx + dvz * p.tz;
      let side = dvx * p.tz - dvz * p.tx;
      if (soft && b.state === 'line') {
        side = clamp(side, -1.6, 1.6);
        spin = clamp(spin, -0.8, 0.8);
        // (Never a way out of a knock already turning it.)
        b.oyaw = clamp(b.oyaw, -0.5, 0.5);
      }
      if (b.state === 'line' && Math.abs(side) < 2.4 && Math.abs(spin) < 1.1 && Math.abs(b.oyaw) < 0.6) {
        b.v = Math.max(0, b.v + along);
        b.latV += side;
        b.oyaw += spin * 0.12;
        b.latTarget = clamp(b.lat + side * 0.6, p.lo, p.hi);
        this.motion(b);
        return;
      }
      if (b.state === 'back' && (soft || (Math.hypot(dvx, dvz) < 1 && Math.abs(spin) < 0.5))) {
        b.v *= 0.5;
        return;
      }
      b.state = 'slide';
      b.st = 0;
      b.gearT = 0.5;
      b.spin = 0;
    }
    b.vx += dvx;
    b.vz += dvz;
    b.spin = clamp(b.spin + spin, -5, 5);
  }

  /** World velocity of a bot on the line. */
  private motion(b: Bot) {
    const p = this.path.at(b.s, this.pose);
    b.vx = p.tx * b.v + p.tz * b.latV;
    b.vz = p.tz * b.v - p.tx * b.latV;
  }

  stepBoxes() {
    this.boxes.step();
  }

  /** The player's car hit a rival (or was hit by one): the rival takes its share. */
  hitBy(p: Body2, dvx: number, dvz: number): Share | null {
    const dv = Math.hypot(dvx, dvz);
    if (dv < 0.05) return null;
    let best: Bot | null = null, bd = -Infinity, h2 = { nx: 0, nz: 0 };
    for (const b of this.bots) {
      if ((!b.simId && !sweeps(p, b.mass)) || Math.abs(b.x - p.x) > 8 || Math.abs(b.z - p.z) > 8) continue;
      // (After a hard hit by a gang the two are already some way apart by the time it's looked into.)
      const near = b.thug ? 0.3 + Math.min(0.5, dv * 0.03) : 0.3;
      const h = satBoxes(p.x, p.z, p.yaw, p.hw + near, p.hl + near, b.x, b.z, b.yaw, b.hw, b.hl);
      if (!h) continue;
      const facing = -(h.nx * dvx + h.nz * dvz) / dv;
      if (facing < 0.2 || facing + h.depth <= bd) continue;
      bd = facing + h.depth;
      best = b;
      h2 = h;
    }
    if (!best) return null;
    const b = best;
    if (b.thug) this.gangTouch = 0;
    const sh = shareHit(p, b.x, b.z, b.yaw, b.hw, b.hl, b.mass, dvx, dvz);
    const f = (-p.mass * (1 - sh.k)) / b.mass, vx = dvx * f, vz = dvz * f;
    const spin = (b.mass * ((sh.cz - b.z) * vx - (sh.cx - b.x) * vz)) / inertiaOf(b.mass, b.hw, b.hl);
    const was = b.state;
    this.shove(b, vx, vz, spin);
    // Sent off the road by the player (their nose or flank into it, not it into their back).
    const fwd = p.vx * h2.nx + p.vz * h2.nz;
    if (was !== 'slide' && (b.state as Bot['state']) === 'slide' && fwd > 1.5 && b.downed > 8 && b.finished === null) {
      b.downed = 0;
      this.onMoment?.('takedown', b);
    } else if (dv > 2 && b.hitAge > 2) this.onMoment?.('hit', b);
    if (dv > 1.5 && b.hitAge > 0.3) this.dent(b, -vx, -vz, Math.hypot(vx, vz) * 1.5);
    b.hitAge = 0;
    return sh;
  }

  /** Dents a rival on the side facing (dx, dz) in the world. */
  private dent(b: Bot, dx: number, dz: number, v: number) {
    const l = Math.hypot(dx, dz);
    if (!l || v < 1.5) return;
    const fx = Math.sin(b.yaw), fz = Math.cos(b.yaw), f = (dx * fx + dz * fz) / l, r = (dx * fz - dz * fx) / l;
    dentBody(b.view.car, this.dentAt.set(Math.abs(f) > 0.6 ? 0 : Math.sign(r) * b.hw, 0.2, Math.abs(f) > 0.4 ? Math.sign(f) * b.hl : 0), v);
  }

  private gatherObstacles() {
    const g = this.game, obs = this.obstacles, p = g.car.position, P = g.traffic.player;
    obs.length = 0;
    obs.push({ x: p.x, z: p.z, yaw: g.carYaw, vx: P.vx, vz: P.vz, hw: P.hw, hl: P.hl, you: true, s: this.playerMiss < 8 ? this.playerS : undefined });
    for (const b of this.bots) obs.push({ x: b.x, z: b.z, yaw: b.yaw, vx: b.vx, vz: b.vz, hw: b.hw, hl: b.hl, bot: b, s: b.s });
    // Traffic near any bot.
    for (const a of g.traffic.agents) {
      if (a.gone || !this.bots.some((b) => Math.abs(b.x - a.x) < 100 && Math.abs(b.z - a.z) < 100)) continue;
      const slid = a.knock > 0;
      obs.push({ x: a.x, z: a.z, yaw: a.yaw, vx: slid ? a.kvx : Math.sin(a.yaw) * a.speed, vz: slid ? a.kvz : Math.cos(a.yaw) * a.speed, hw: a.half[0], hl: a.half[2], heavy: g.traffic.massOf(a) > 5000 });
    }
  }

  /** Puts a bot's car at its place on the line (or where it slid to). */
  private place(b: Bot, dt: number) {
    const pose = this.path.at(b.s, this.pose);
    const nx = pose.tz, nz = -pose.tx;
    const was = b.yaw;
    if (b.state === 'line') {
      b.x = pose.x + nx * b.lat + b.ox;
      b.z = pose.z + nz * b.lat + b.oz;
      // Heading along the line, turned by the sideways drift.
      b.yaw = Math.atan2(pose.tx, pose.tz) + Math.atan2(b.latV, Math.max(4, b.v)) * 0.9 + b.oyaw;
      this.motion(b);
      if (dt > 0) b.spin = clamp(wrap(b.yaw - was) / dt, -2, 2);
    }
    b.y = pose.y;
    const y = pose.y, ahead = this.path.at(Math.min(this.path.len, b.s + 3), this.pose2);
    const slope = ((ahead.y - y) / 3) * Math.cos(b.yaw - Math.atan2(pose.tx, pose.tz));
    const root = b.view.root;
    root.position.set(b.x, b.y - b.view.car.groundY, b.z);
    if (dt > 0) {
      // Squats on the throttle, dives on the brakes (and rocks with the revs on the grid).
      const acc = clamp((b.v - b.vWas) / dt, -9, 6);
      b.vWas = b.v;
      b.pitch += (-acc * 0.0055 - b.rev * 0.008 - b.pitch) * Math.min(1, dt * 7);
    }
    root.rotation.set(b.pitch - Math.atan(slope), b.yaw, 0, 'YXZ');
    if (dt > 0) {
      b.view.update(dt, b.v, this.game.env.lampsOn, this.game.camera.position);
      const lamp = b.view.car.tailLamp;
      if (lamp && b.braking) lamp.emissiveIntensity = 7;
    }
    if (b.thug && dt > 0) this.mark(b, b.thug);
    Object.assign(b.seen, { x: b.x, z: b.z, yaw: b.yaw, vx: b.vx, vz: b.vz });
  }

  /** A gang car's skull (red while it's going for somebody) and bull bar. */
  private mark(b: Bot, t: Thug) {
    const car = b.view.car, c = this.game.camera.position, d = Math.hypot(b.x - c.x, b.z - c.z), sp = t.mark, hot = t.ram > 0 || b.nudge > 0;
    if (t.fitted !== car) {
      // Jet black, as the gang's own car (Gangs.buildSuv).
      t.fitted = car;
      car.paint.specularIntensity = 0.25;
      car.paint.roughness = 0.16;
      car.paint.envMapIntensity = 0.36;
      t.bar.position.y = car.groundY;
    }
    t.bar.visible = car.root.visible;
    sp.material = gangParts().marks[hot ? 1 : 0];
    // About the same size on screen from 12 m on.
    const k = (0.42 + clamp(d - 12, 0, 300) * 0.024) * (hot ? 1.3 : 1);
    sp.scale.setScalar(k);
    sp.position.y = car.groundY + b.car.height + 0.3 + k * 0.5;
  }

  /** Kinematic boxes in the sim for the bots near the player. */
  private syncPhysics(dt: number) {
    const g = this.game, p = g.car.position, B = this.boxes;
    B.begin(dt);
    for (const b of this.bots) {
      const d = Math.hypot(b.x - p.x, b.z - p.z);
      const swept = g.sweep(b, this);
      if (d < 45 && !b.simId && !swept) b.simId = g.sim.addNpc(b.hw, b.car.height / 2, b.hl);
      else if ((d > 55 || swept) && b.simId) {
        g.sim.removeNpc(b.simId);
        b.simId = 0;
      }
      if (b.simId) B.put(b.simId, b.x, b.y, b.z, b.yaw, b.vx, b.vz, b.spin);
    }
    B.end();
  }

  /** Radar dots for the minimap (ids below zero: not online players). */
  dots() {
    return this.bots.map((b, i) => ({ id: -1 - i, x: b.x, z: b.z, yaw: b.yaw, color: b.thug ? '#ff4b3b' : `#${b.color.toString(16).padStart(6, '0')}`, name: b.thug ? `☠ ${b.name}` : b.name }));
  }

  dispose() {
    const g = this.game, i = g.hitTakers.indexOf(this);
    if (i >= 0) g.hitTakers.splice(i, 1);
    for (const b of this.bots) {
      const j = g.traffic.others.indexOf(b.seen);
      if (j >= 0) g.traffic.others.splice(j, 1);
      g.scene.remove(b.view.root);
      // (The skull and the bull bar are shared between races.)
      if (b.thug) b.view.root.remove(b.thug.mark, b.thug.bar);
      b.view.dispose();
      retire(b.view.root);
      if (b.simId) g.sim.removeNpc(b.simId);
      b.simId = 0;
    }
    this.bots.length = 0;
  }
}

let parts: { marks: THREE.SpriteMaterial[]; bar: THREE.BufferGeometry; steel: THREE.Material } | null = null;

/** What a gang car carries, made once: the skulls (amber, red) and its bull bar and roof lamps in one piece. */
function gangParts() {
  if (parts) return parts;
  const d = carById('fortuner'), x = buildSuvExtras(d.length, d.width, d.height);
  return (parts = {
    marks: ['#ffb020', '#ff2d2d'].map((c) => new THREE.SpriteMaterial({ map: skull(c), transparent: true, depthWrite: false, fog: false })),
    bar: mergeGeometries([x.steel, x.rack, x.lamps])!,
    steel: new THREE.MeshStandardMaterial({ color: 0xc9ced4, metalness: 0.7, roughness: 0.3, vertexColors: true }),
  });
}

function newThug(view: VisualCar): Thug {
  const p = gangParts(), mark = new THREE.Sprite(p.marks[0]), bar = new THREE.Mesh(p.bar, p.steel);
  bar.castShadow = true;
  view.root.add(mark, bar);
  return { ram: 0, rest: 0, lull: 0, warn: 0, at: null, side: 1, hit: false, wait: 0, bump: false, onYou: 0, landed: 0, mark, bar, fitted: null };
}

/**
 * Grid spots on the road behind the start line: two abreast where the road has room, single file
 * where it doesn't. `s` along the race path, `lat` from its line (+ left).
 */
export function gridSlots(path: RacePath, n: number) {
  const out: { s: number; lat: number }[] = [];
  const pose = { x: 0, y: 0, z: 0, tx: 0, tz: 1, lo: 0, hi: 0, i: 0 };
  let s = path.startS - 3.5;
  // A drag strip: side by side, a lane each.
  if (path.strip) for (let i = 0; i < n; i++) out.push({ s, lat: (i - (n - 1) / 2) * 5 });
  while (out.length < n && s > 2) {
    path.at(s, pose);
    const room = Math.min(pose.hi, -pose.lo);
    if (room >= 1.15) {
      const side = Math.min(1.6, room);
      out.push({ s, lat: side });
      if (out.length < n) out.push({ s: s - 1.5, lat: -side });
      s -= 7.5;
    } else {
      out.push({ s, lat: Math.max(pose.lo, Math.min(pose.hi, 0)) });
      s -= 6.5;
    }
  }
  while (out.length < n) out.push({ s: Math.max(0, s), lat: 0 });
  return out;
}

/**
 * Which way the race leaves the start: along the roads to the first checkpoint (the stored heading can
 * point the other way where the map's roads changed since the event was made).
 */
export function startHeading(graph: RoadGraph, e: EventDef) {
  const c = e.checkpoints[0];
  if (!c || e.kind === 'rush' || e.strip) return e.start.yaw;
  const r = legRoute(graph, e.start, c);
  for (let j = 2; j < r.length; j += 2) {
    const dx = r[j] - e.start.x, dz = r[j + 1] - e.start.z;
    if (Math.hypot(dx, dz) > 8) return Math.atan2(dx, dz);
  }
  return e.start.yaw;
}

/** Open ground: the race goes straight from mark to mark, buildings apart. */
const noRoads = (g: RoadGraph) => ({ nearest: () => null, route: () => null, sample: g.sample, inBuilding: g.inBuilding.bind(g) }) as unknown as RoadGraph;

/**
 * Roads from one checkpoint to the next. A checkpoint on a junction can snap onto a one-way pointing
 * the wrong way (no route, or a long way round): nudging either end a few metres along the leg finds
 * the road the event meant. Straight across only if nothing works.
 */
export function legRoute(graph: RoadGraph, a: { x: number; z: number }, b: { x: number; z: number }): number[] {
  const len = (r: number[]) => {
    let l = 0;
    for (let j = 2; j < r.length; j += 2) l += Math.hypot(r[j] - r[j - 2], r[j + 1] - r[j - 1]);
    return l;
  };
  const d = Math.hypot(b.x - a.x, b.z - a.z) || 1;
  const ux = (b.x - a.x) / d, uz = (b.z - a.z) / d;
  let best: number[] | null = null, bestL = Infinity;
  for (const [na, nb] of [[0, 0], [6, 0], [0, 6], [6, 6], [14, 0], [0, 14]]) {
    if (na + nb >= d) continue;
    const r = graph.route(a.x + ux * na, a.z + uz * na, b.x - ux * nb, b.z - uz * nb);
    if (!r || r.length < 4) continue;
    const l = len(r) + na + nb;
    if (l < bestL) {
      best = [a.x, a.z, ...r, b.x, b.z];
      bestL = l;
    }
    // Close enough to the straight line: no need to look further.
    if (bestL < d * 1.6 + 60) break;
  }
  // No way, or a long way round for what is close by: a little against a one-way street is what was meant.
  if (bestL > d * 2 + 100) {
    const r = graph.route(a.x, a.z, b.x, b.z, true);
    if (r && r.length >= 4 && len(r) < bestL * 0.6) best = [a.x, a.z, ...r, b.x, b.z];
  }
  return best ?? [a.x, a.z, b.x, b.z];
}

function hash(s: string) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}
