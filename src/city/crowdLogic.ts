/**
 * The crowd's pure logic (no three.js), so it can be tested headless
 * (scripts/crowd-check.ts): the walk cycle (stride matched to ground speed so
 * feet stay planted), line of sight past buildings (people appear and vanish
 * where nobody is looking), and the street-fight director (when a scuffle may
 * start, what happens next, when it breaks up).
 */

import type { Edge, RoadGraph } from '../world/delhi/RoadGraph';

/** Joint indices: hips, knees, leg splay, shoulders, arm splay, elbows (L, R), head yaw and pitch, then how far folded arms bring the forearms in across the chest. */
export const J = { hipL: 0, hipR: 1, kneeL: 2, kneeR: 3, lsL: 4, lsR: 5, shL: 6, shR: 7, asL: 8, asR: 9, elL: 10, elR: 11, headY: 12, headP: 13, fold: 14 } as const;
export const NJ = 15;

/**
 * Arms folded: the left forearm flat on the chest, the right one over it, hands at the other elbow. One set of angles
 * [joint, rad] for each build of body, so that they rest on it: men, women, the posh gang's dinner suit, the street gang.
 */
const folded = (shL: number, elL: number, asL: number, shR: number, elR: number, asR: number, fold: number): [number, number][] =>
  [[J.shL, shL], [J.elL, elL], [J.asL, asL], [J.shR, shR], [J.elR, elR], [J.asR, asR], [J.fold, fold]];
export const FOLDED = {
  man: folded(-0.54, -1.92, 0.12, -0.51, -1.7, 0.12, 0.46),
  woman: folded(-0.41, -1.94, 0.11, -0.3, -1.74, 0.1, 0.34),
  posh: folded(-0.72, -1.87, 0.06, -0.46, -1.61, 0.11, 0.52),
  street: folded(-0.65, -1.87, 0.09, -0.46, -1.64, 0.08, 0.48),
};

/** Hip height of a size-1 person, and the leg segments (hip → knee → sole), m. */
export const LEG = 0.86;
export const THIGH = 0.42;
export const SHIN = 0.448;

const TAU = Math.PI * 2;
const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);
const smooth = (x: number) => {
  const t = clamp(x, 0, 1);
  return t * t * (3 - 2 * t);
};

/** Step length (m, one footfall to the next) at ground speed v (m/s), leg length L; `short` < 1 for the old and sarees. */
export function stepLength(v: number, L: number, short = 1) {
  return L * Math.min(1.45, 0.3 + 0.4 * Math.max(0, v)) * short;
}

/** 0 walking … 1 running, from ground speed. */
export function runBlend(v: number) {
  return smooth((v - 2.2) / 1.0);
}

/** How much the legs swing at all: 0 standing, 1 walking (eases in as they set off and out as they stop). */
export function moveAmount(v: number) {
  return smooth((v - 0.1) / 0.45);
}

/** Step length the pose uses (shrinks to nothing as they stop). */
export function poseStep(v: number, L: number, short: number) {
  return stepLength(Math.max(v, 0.6), L, short) * moveAmount(v);
}

/** Share of the cycle each foot is on the ground: half walking, about a third running (the rest is flight). */
export function stanceShare(run: number) {
  return 0.5 - 0.15 * run;
}

/**
 * Gait phase rate (rad/s; one step per π, a stride per 2π) so the planted foot
 * keeps still on the ground. Cadence is capped (about 2.4 steps/s walking, 3.6
 * running, a little quicker for small people), which only matters while setting
 * off or stopping.
 */
export function phaseRate(v: number, L: number, short: number, run: number, size: number) {
  const step = poseStep(v, L, short);
  return Math.min((Math.PI * v) / Math.max(step, 0.05), (Math.PI * (2.4 + run * 1.2)) / Math.sqrt(size));
}

/** Hip angle that puts the sole `z` ahead of the hip (model units) for a knee bend: two Newton steps from the straight leg. */
function hipFor(z: number, knee: number) {
  const straight = -Math.asin(clamp(z / (THIGH + SHIN), -0.95, 0.95));
  let hip = straight;
  for (let it = 0; it < 2; it++) {
    const f = -THIGH * Math.sin(hip) - SHIN * Math.sin(hip + knee) - z;
    const df = -THIGH * Math.cos(hip) - SHIN * Math.cos(hip + knee);
    if (Math.abs(df) < 0.2) break;
    hip -= f / df;
  }
  return Math.abs(hip - straight) < 0.6 ? hip : straight;
}

/**
 * Leg and arm angles for the walk (or run) cycle into `o` (see J), and how far
 * the hips sit below standing height (m, ≤ 0 on the ground) so the planted
 * foot stays on it. Each foot is planted for part of the cycle, sliding back
 * under the hip at exactly the walking speed (so still in the world), then
 * swings forward with the knee lifted, easing off and back onto the ground
 * (still in the world at lift-off and touch-down). Running adds a flight
 * phase. Hip angles are negative forward, knees positive bent, shoulders
 * negative forward.
 */
export function walkPose(o: Float32Array, phase: number, v: number, L: number, short: number, run: number, limp: boolean) {
  const m = moveAmount(v);
  const step = poseStep(v, L, short);
  const beta = stanceShare(run);
  // Foot travel under the hip while planted.
  const travel = 2 * beta * step;
  const scale = L / LEG;
  const zMax = travel / 2 / scale;
  let bob = NaN;
  let flight = 0;
  for (let side = 0; side < 2; side++) {
    const u = (((phase + side * Math.PI) % TAU) + TAU) % TAU / TAU;
    let z: number, knee: number;
    if (u < beta) {
      // Planted: from in front to behind, at a steady rate; running, the knee gives a little.
      const w = u / beta;
      z = zMax - 2 * zMax * w;
      knee = 0.05 + run * 0.3 * Math.sin(Math.PI * w);
    } else {
      // Swinging through: in the world the foot covers a stride of ground, easing off and
      // back down; the knee folds early and is straight again before touch-down.
      const w = (u - beta) / (1 - beta);
      z = -zMax + ((2 * step) / scale) * ((1 - Math.cos(Math.PI * w)) / 2) - ((2 * step * (1 - beta)) / scale) * w;
      knee = (0.05 + (0.95 + run * 0.85) * Math.sin(Math.PI * Math.min(1, w / 0.8))) * m;
      // Running: both feet off the ground just after lift-off and before touch-down.
      if (run > 0 && (w < 0.5 - beta || w > 1 - (0.5 - beta))) flight = Math.sin(Math.PI * (w < 0.5 ? w : 1 - w) / (1 - 2 * beta + 1e-6));
    }
    knee = Math.max(0.04, knee);
    let hip = hipFor(z, knee);
    if (limp && side === 1) {
      hip *= 0.5;
      knee *= 0.4;
    }
    o[side === 0 ? J.hipL : J.hipR] = hip;
    o[side === 0 ? J.kneeL : J.kneeR] = knee;
    // The planted leg sets the hip height.
    if (u < beta) bob = (THIGH * Math.cos(hip) + SHIN * Math.cos(hip + knee) - THIGH - SHIN) * scale;
    // Arms swing against their own side's leg; bent and pumping when running.
    o[side === 0 ? J.shL : J.shR] = -hip * (0.75 - run * 0.15) - run * 0.25;
    o[side === 0 ? J.elL : J.elR] = -(0.18 + 0.75 * Math.max(0, hip) * m) * (1 - run) - 1.45 * run;
  }
  if (bob !== bob) {
    // In the air (running): from the height at lift-off, up a little and back.
    const r = hipFor(zMax, 0.05);
    bob = (THIGH * Math.cos(r) + SHIN * Math.cos(r + 0.05) - THIGH - SHIN) * scale + 0.05 * run * Math.max(0, Math.min(1, flight));
  }
  return bob;
}

/**
 * Whether a building stands between two points (seen from above, every `step`
 * metres): people behind one are out of sight, so they can appear or leave
 * there without anyone seeing it. The first and last metres are skipped (the
 * camera, and someone standing against a wall).
 */
export function lineBlocked(ax: number, az: number, bx: number, bz: number, solid: (x: number, z: number) => boolean, step = 2, skipA = 2.5, skipB = 1.2) {
  const dx = bx - ax, dz = bz - az;
  const d = Math.hypot(dx, dz);
  if (d < skipA + skipB) return false;
  const ux = dx / d, uz = dz / d;
  for (let t = skipA; t < d - skipB; t += step) if (solid(ax + ux * t, az + uz * t)) return true;
  return false;
}

/** Fade from distance: whole up close, gone by `far` (people never pop at the edge of the crowd). */
export function distanceFade(d: number, far: number, band: number) {
  return clamp((far - d) / band, 0, 1);
}

// ---------------------------------------------------------------------------
// Injuries: what a gangster's hit does to a passer-by. Nobody dies of one, and children are never hurt.

/** A lathi, knife or fist; a round; run down by the gang's car. */
export type Harm = 'blow' | 'bullet' | 'car';

export const INJURY = {
  /** Seconds on their feet again before they are over it (the limp, the hand on the wound, no running). */
  hurt: [55, 70],
  /** Seconds on the ground before they start to get up, and how long that takes. */
  lie: [11, 16],
  rise: 3.6,
  /** Seconds of reeling after the first blow. */
  reel: [0.9, 1.3],
  /** The fastest they can go (m/s), and their share of a normal walk. */
  hobble: 1.4,
  walk: 0.6,
} as const;

/**
 * Where people get hurt (number - 1 is the index): the spot on the body at rest (m, + left, up), and the arm that
 * holds it, as [joint, rad]. The bad leg is the right one (walkPose).
 */
export const WOUNDS: readonly { x: number; y: number; left: boolean; hold: readonly (readonly [number, number])[] }[] = [
  // Left upper arm, right side of the belly, right flank, right thigh.
  { x: 0.13, y: 1.27, left: false, hold: [[J.shR, -0.65], [J.elR, -1.9], [J.asR, -0.3], [J.fold, 0.7]] },
  { x: -0.03, y: 1.08, left: false, hold: [[J.shR, -0.05], [J.elR, -1.55], [J.asR, -0.1], [J.fold, 0.3]] },
  { x: -0.1, y: 1.12, left: true, hold: [[J.shL, 0], [J.elL, -1.55], [J.asL, -0.3], [J.fold, 0.4]] },
  { x: -0.1, y: 0.79, left: false, hold: [[J.shR, -0.15], [J.elR, -0.2], [J.asR, -0.1], [J.fold, 0.2]] },
];

/** Children are never injured, whoever does it. */
export const injurable = (age: 'adult' | 'child' | 'old') => age !== 'child';

/** Whether a hit takes them off their feet: rounds and the car always do, a blow if they were hurt already. */
export const fells = (harm: Harm, already: boolean) => harm !== 'blow' || already;

/** Which wound (1 on); `u` 0..1. Someone with a stick in the right hand holds it with the left. */
export function woundFor(harm: Harm, stick: boolean, u: number) {
  if (stick) return 3;
  const from = harm === 'blow' ? [1, 3, 2] : harm === 'car' ? [4, 3] : [1, 4, 2, 3];
  return from[Math.min(from.length - 1, Math.floor(u * from.length))];
}

/** How fast someone goes who would do v: injured, never above a hobble. */
export const paceHurt = (v: number, injured: boolean) => (injured ? Math.min(v, INJURY.hobble) : v);

/** Whether someone may run after the player, join a fight or be picked on: not while they are hurt. */
export const fitToFight = (hurt: number) => hurt <= 0;

/** A wound's spot as one whole number for the shader (cm: x + 50, y, and whether it is on the back); see people.ts. */
export function packStain(wound: number, back: boolean) {
  const w = WOUNDS[wound - 1];
  return Math.round(w.x * 100) + 50 + (Math.round(w.y * 100) << 7) + (back ? 1 << 15 : 0);
}

// ---------------------------------------------------------------------------
// Street fights.

/** Seconds before the first street fight can happen, and between one and the next. */
export const FIGHT_FIRST = 40;
export const FIGHT_GAP: [number, number] = [75, 150];
/** Mean extra wait once the gap is over, while the city is awake (s). */
export const FIGHT_MEAN = 25;

export interface FightWorld {
  hours: number;
  rain: boolean;
  /** Fights going on now (street or road rage). */
  active: number;
}

/**
 * Decides when a street fight may break out near the player: never two at
 * once, never within a minute or two of the last, not at night or in the rain,
 * and then at a random moment (so it isn't clockwork).
 */
export class FightDirector {
  wait: number;
  private retry = false;
  private rnd: () => number;
  constructor(rnd: () => number = Math.random) {
    this.rnd = rnd;
    this.wait = FIGHT_FIRST + rnd() * 20;
  }

  /** True when a street fight should start now (the caller then picks two people, or reports none). */
  tick(dt: number, w: FightWorld) {
    if (w.active > 0) return false;
    this.wait -= dt;
    if (this.wait > 0) return false;
    if (w.rain || w.hours < 8.5 || w.hours > 23.5) {
      this.wait = 10;
      return false;
    }
    // Due, and the last look found nobody: look again now (the player has moved on a bit).
    if (this.retry) return true;
    return this.rnd() < dt / FIGHT_MEAN;
  }

  /** A fight started: nothing more until it has ended. */
  started() {
    this.wait = Infinity;
    this.retry = false;
  }

  /** It ended: wait the gap before the next. */
  ended() {
    this.wait = FIGHT_GAP[0] + this.rnd() * (FIGHT_GAP[1] - FIGHT_GAP[0]);
  }

  /** Nobody suitable in view: try again shortly. */
  none() {
    this.wait = 4;
    this.retry = true;
  }
}

export type BlowKind = 'shove' | 'punch' | 'swing' | 'point';

/**
 * The next thing a fighter does, and how long until the one after: the
 * face-off is chest-bumping, finger-pointing and shoves; the brawl is mostly
 * punches, some shoves and wild swings that miss. `len` is how long the move
 * takes (s), and `at` the fraction of it when it lands.
 */
export function nextBeat(stage: 1 | 2, rnd: () => number) {
  const r = rnd();
  let kind: BlowKind;
  if (stage === 1) kind = r < 0.45 ? 'shove' : 'point';
  else kind = r < 0.55 ? 'punch' : r < 0.8 ? 'shove' : 'swing';
  const len = kind === 'punch' ? 0.42 : kind === 'swing' ? 0.55 : kind === 'shove' ? 0.5 : 0.9;
  const at = kind === 'shove' ? 0.45 : kind === 'point' ? 1 : 0.55;
  const gap = stage === 1 ? 1.2 + rnd() * 1.4 : 0.65 + rnd() * 0.9;
  return { kind, len, at, gap };
}

/**
 * Whether the player breaks a fight up: driving at it (closing fast, on a line
 * that passes close), anything but a crawl right next to it, or a horn blast
 * nearby. `honkAge` is seconds since the horn was last pressed, at (hx, hz).
 */
export function threatens(cx: number, cz: number, car: { x: number; z: number; vx: number; vz: number }, honkAge: number, hx: number, hz: number) {
  // A horn carries: anywhere a fight can start in the player's view (up to 70 m off).
  if (honkAge < 0.3 && Math.hypot(hx - cx, hz - cz) < 75) return true;
  const dx = cx - car.x, dz = cz - car.z;
  const d = Math.hypot(dx, dz) || 1;
  const sp = Math.hypot(car.vx, car.vz);
  if (d < 6 && sp > 1.5) return true;
  const closing = (car.vx * dx + car.vz * dz) / d;
  if (d < 14 && closing > 4) return true;
  // Further out: coming straight at it quickly (passes within ~4.5 m).
  const miss = sp > 0.1 ? Math.abs(car.vx * dz - car.vz * dx) / sp : d;
  return d < 26 && closing > 6 && miss < 4.5;
}

/** Where people go on foot (see `onFoot`). */
export interface OnFoot {
  /** Roads with somewhere to walk: a footpath, or a lane or street people share with what drives there. */
  list: Edge[];
  walk: Set<number>;
  /** Whether that side (1 left of a→b, −1 right) has room for people at `s`: not a wide road's lane, not a flyover's ramp. */
  ok(e: Edge, s: number, side: number): boolean;
}
const onFootOf = new WeakMap<RoadGraph, OnFoot>();
/** How far a ramp's approach is kept clear (m), and how finely a footpath that runs across one is looked at. */
const APPROACH = 60, FOOT_STEP = 4;
/**
 * Worked out once for a map (which stretches of a footpath are closed: when somebody first walks there). Nobody walks on a road that climbs (flyovers and their ramps), nor on a wide road without
 * a footpath. The map also draws some footpaths right across the foot of a ramp that runs beside the street: those
 * stretches are closed too, except at the corner where the two roads meet (that is a crossing like any other).
 */
export function onFoot(g: RoadGraph): OnFoot {
  const was = onFootOf.get(g);
  if (was) return was;
  const climbs = (e: Edge) => { for (const y of e.ys) if (y > 1) return true; return false; };
  const lane = (e: Edge, side: number) => e.rank >= 2 && !e.pedestrian && (side > 0 ? e.swL : e.swR) <= 0;
  const list = g.edges.filter((e) => e.len > 10 && (e.swL > 0 || e.swR > 0 || e.rank <= 1 || e.pedestrian) && !climbs(e)), walk = new Set(list.map((e) => e.id));
  // Ramps, and what leads up to them: how much of it is near, from its a end and from its b end.
  const ramp = new Map<number, [number, number]>(), reach = new Map<number, number>(), todo: [node: number, left: number][] = [];
  for (const e of g.edges)
    if (climbs(e)) {
      ramp.set(e.id, [Infinity, Infinity]);
      for (const n of [e.a, e.b]) if (g.nodes[n * 3 + 2] < 1) todo.push([n, APPROACH]);
    }
  while (todo.length) {
    const [n, left] = todo.pop()!;
    if ((reach.get(n) ?? 0) >= left) continue;
    reach.set(n, left);
    for (const id of g.adj[n]) {
      const e = g.edges[id];
      if (walk.has(id) || climbs(e) || !lane(e, 1) || !lane(e, -1)) continue;
      const r = ramp.get(id) ?? [0, 0];
      if (e.a === n) r[0] = Math.max(r[0], left);
      else r[1] = Math.max(r[1], left);
      ramp.set(id, r);
      if (left > e.len) todo.push([e.a === n ? e.b : e.a, left - e.len]);
    }
  }
  const CELL = 40, cells = new Set<number>(), key = (x: number, z: number) => (Math.floor(x / CELL) + 5000) * 10000 + Math.floor(z / CELL) + 5000;
  for (const id of ramp.keys()) {
    const e = g.edges[id];
    for (let i = 1; i < e.xs.length; i++)
      for (let k = 0, n = Math.ceil((e.cum[i] - e.cum[i - 1]) / 10); k <= n; k++) {
        const x = e.xs[i - 1] + ((e.xs[i] - e.xs[i - 1]) * k) / (n || 1), z = e.zs[i - 1] + ((e.zs[i] - e.zs[i - 1]) * k) / (n || 1);
        for (const dx of [-16, 16]) for (const dz of [-16, 16]) cells.add(key(x + dx, z + dz));
      }
  }
  const shut = new Map<number, Uint8Array | null>(), t = { x: 0, y: 0, z: 0, dx: 0, dz: 0 }, isRamp = (e: Edge) => ramp.has(e.id);
  const look = (e: Edge) => {
    let near = false;
    for (let i = 1; i < e.xs.length && !near; i++)
      for (let k = 0, n = Math.ceil((e.cum[i] - e.cum[i - 1]) / 20); k <= n && !near; k++) near = cells.has(key(e.xs[i - 1] + ((e.xs[i] - e.xs[i - 1]) * k) / (n || 1), e.zs[i - 1] + ((e.zs[i] - e.zs[i - 1]) * k) / (n || 1)));
    if (!near) return null;
    const bits = new Uint8Array(Math.round(e.len / FOOT_STEP) + 1);
    let any = false;
    for (let i = 0; i < bits.length; i++) {
      const s = Math.min(e.len, i * FOOT_STEP);
      for (const side of [1, -1]) {
        const sw = side > 0 ? e.swL : e.swR, lat = side * (e.pedestrian ? 0 : sw > 0 ? e.halfW + sw / 2 : Math.max(0.6, e.halfW - 0.7));
        g.sample(e, s, t);
        const q = g.nearest(t.x + t.dz * lat, t.z - t.dx * lat, 14, isRamp);
        if (!q || q.d > q.edge.halfW + 0.2) continue;
        const r = ramp.get(q.edge.id)!, meet = q.edge.a === e.a || q.edge.b === e.a ? s : Infinity, meet2 = q.edge.a === e.b || q.edge.b === e.b ? e.len - s : Infinity;
        if ((q.s > r[0] && q.edge.len - q.s > r[1]) || Math.min(meet, meet2) < 14 || g.sample(q.edge, q.s, t).y > 2) continue;
        bits[i] |= side > 0 ? 1 : 2;
        any = true;
      }
    }
    return any ? bits : null;
  };
  const foot: OnFoot = {
    list, walk,
    ok(e, s, side) {
      if (lane(e, side)) return false;
      let b = shut.get(e.id);
      if (b === undefined) shut.set(e.id, (b = look(e)));
      return !b || !(b[Math.max(0, Math.min(b.length - 1, Math.round(s / FOOT_STEP)))] & (side > 0 ? 1 : 2));
    },
  };
  onFootOf.set(g, foot);
  return foot;
}
