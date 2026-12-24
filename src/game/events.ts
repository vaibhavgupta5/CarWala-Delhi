import type { RoadGraph } from '../world/delhi/RoadGraph';
import type { BotLevel } from './RaceBots';
import { WORLD } from '../world/zones';
import FROZEN from './events.frozen.json' with { type: 'json' };
import CITY from './events.city.json' with { type: 'json' };

export type EventKind = 'sprint' | 'circuit' | 'timetrial' | 'rush' | 'delivery';

export const EVENT_LABELS: Record<EventKind, string> = {
  sprint: 'Sprint',
  circuit: 'Circuit',
  timetrial: 'Time trial',
  rush: 'Checkpoint rush',
  delivery: 'Parcel delivery',
};

export interface EventDef {
  id: string;
  kind: EventKind;
  name: string;
  /** Start position and heading. */
  start: { x: number; z: number; yaw: number };
  /** Checkpoints in order (rush: any order). */
  checkpoints: { x: number; z: number }[];
  laps: number;
  /** Medal times, seconds: gold, silver, bronze. Rush/delivery: bronze is the time limit. */
  medals: [number, number, number];
  reward: [number, number, number];
  length: number;
  /** Most rivals that fit (a drag strip has two or three lanes). */
  rivals?: number;
  /** A straight on open ground, not on the city's roads (a runway): half its width (m). */
  strip?: number;
}

/** Small deterministic RNG so events are the same every session. */
function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function polyLen(p: number[]) {
  let l = 0;
  for (let i = 2; i < p.length; i += 2) l += Math.hypot(p[i] - p[i - 2], p[i + 1] - p[i - 1]);
  return l;
}

/** Checkpoints every `step` metres along a polyline, always including the end. */
function along(p: number[], step: number) {
  const out: { x: number; z: number }[] = [];
  let acc = 0;
  for (let i = 2; i < p.length; i += 2) {
    const seg = Math.hypot(p[i] - p[i - 2], p[i + 1] - p[i - 1]);
    acc += seg;
    if (acc >= step) {
      out.push({ x: p[i], z: p[i + 1] });
      acc = 0;
    }
  }
  const last = { x: p[p.length - 2], z: p[p.length - 1] };
  if (!out.length || Math.hypot(out[out.length - 1].x - last.x, out[out.length - 1].z - last.z) > step * 0.4) out.push(last);
  else out[out.length - 1] = last;
  return out;
}

const CENTRAL_NAMES = {
  sprint: ['Janpath Jump', 'Barakhamba Blast', 'Kasturba Gandhi Kick', 'Tolstoy Marg Tear', 'Mandi House Mile'],
  circuit: ['Connaught Circus', 'India Gate Hexagon', 'Lutyens Loop'],
  timetrial: ['Kartavya Path Trial', 'Rajpath Run', 'Ashoka Road Attack'],
  rush: ['Palika Bazaar Rush', 'Coffee House Scramble', 'Bengali Market Hunt'],
  delivery: ['Embassy Envelope', 'Wedding Lehenga Drop', 'Chole Bhature Express', 'Office Tiffin Run'],
};

const NAMES_OLD = {
  sprint: ['Lahori Gate Dash', 'Daryaganj Drag', 'Fatehpuri Flyer', 'Ballimaran Blitz', 'Kinari Kick'],
  circuit: ['Jama Masjid Loop', 'Old City Ring', 'Chawri Bazaar Circuit'],
  timetrial: ['Red Fort Run', 'Netaji Subhash Marg Trial', 'Ring Road Rush'],
  rush: ['Parantha Hunt', 'Chaat Checkpoint Rush', 'Spice Market Scramble'],
  delivery: ['Shaadi Card Delivery', 'Mithai Express', 'Saree Parcel', 'Jalebi Run'],
};

const LODHI_NAMES = {
  sprint: ['Lodhi Road Launch', 'Mathura Road Missile', 'Golf Links Gallop', 'Khan Market Kick', 'Bharti Marg Blast'],
  circuit: ["Humayun's Tomb Loop", 'Lodhi Garden Lap', 'Nizamuddin Ring'],
  timetrial: ['Lodhi Road Trial', 'Mathura Road Attack', 'Pragati Run'],
  rush: ['Khan Market Coffee Rush', 'Nizamuddin Kebab Hunt', 'Meherchand Scramble'],
  delivery: ['Embassy Dinner Drop', 'Bookshop Parcel', 'Biryani Express', 'Habitat Centre Tiffin'],
};

const SOUTH_NAMES = {
  sprint: ['Aurobindo Dash', 'Hauz Khas Hustle', 'Ring Road Rocket', 'Green Park Gallop', 'IIT Gate Launch'],
  circuit: ['Deer Park Loop', 'Hauz Khas Village Lap', 'SDA Ring'],
  timetrial: ['Outer Ring Road Trial', 'Aurobindo Marg Attack', 'Safdarjung Run'],
  rush: ['Café Hopping Rush', 'Momo Stall Hunt', 'Student Scramble'],
  delivery: ['Hostel Pizza Run', 'Gallery Canvas Drop', 'Late-night Maggi Express', 'Gym Shake Delivery'],
};

/** Average speeds (m/s) that set the gold time for each kind of route. */
const PACE: Record<EventKind, number> = { sprint: 15, circuit: 14, timetrial: 17, rush: 11, delivery: 12 };

/**
 * Builds the event list from the road graph: sprints and time trials along
 * real streets, circuits looping through the old city, checkpoint rushes
 * around a market and parcel deliveries out of Chandni Chowk.
 */
/**
 * The city's events: a list frozen from the maps they were first made on, in the city's metres
 * (events.frozen.json; the Ring Road, NH-48 and airport ones in events.city.json, see
 * scripts/city-events.ts), so each event id keeps its route, records and ghosts whatever happens to
 * the roads. Any other map (tests) gets a generated list.
 */
export function buildEvents(graph: RoadGraph, hub?: { x: number; z: number }, zone = 'starter'): EventDef[] {
  return buildFrozen(zone) ?? generateEvents(graph, hub, zone);
}

function buildFrozen(zone: string) {
  const lists = [FROZEN, CITY] as unknown as Record<string, EventDef[]>[];
  return lists[0][zone]?.concat(lists[1][zone] ?? []).map((e) => ({ ...e, start: { ...e.start }, checkpoints: e.checkpoints.map((c) => ({ ...c })) }));
}

/** Events picked at random (deterministically) from a map's main roads. */
export function generateEvents(graph: RoadGraph, hub?: { x: number; z: number }, zone = 'starter'): EventDef[] {
  const r = rng({ starter: 1857, central: 1931, lodhi: 1565, south: 1352 }[zone] ?? 1931);
  const NAMES = { central: CENTRAL_NAMES, lodhi: LODHI_NAMES, south: SOUTH_NAMES }[zone] ?? NAMES_OLD;
  const events: EventDef[] = [];
  const main = graph.edges.filter((e) => e.rank >= 2 && e.len > 30 && !e.pedestrian);
  const center = hub ?? graph.places.find((p) => /chandni/i.test(p.name)) ?? graph.places[0] ?? { x: 0, z: 0 };
  const pick = (minD: number, maxD: number, from: { x: number; z: number }, rankMin = 2) => {
    for (let t = 0; t < 200; t++) {
      const e = main[Math.floor(r() * main.length)];
      if (e.rank < rankMin) continue;
      const i = Math.floor(e.xs.length / 2);
      const d = Math.hypot(e.xs[i] - from.x, e.zs[i] - from.z);
      if (d >= minD && d <= maxD) return { x: e.xs[i], z: e.zs[i] };
    }
    return null;
  };
  const startOf = (route: number[]) => ({
    x: route[0],
    z: route[1],
    yaw: Math.atan2(route[2] - route[0], route[3] - route[1]),
  });
  const medals = (len: number, kind: EventKind): [number, number, number] => {
    const g = Math.round(len / PACE[kind]);
    return [g, Math.round(g * 1.18), Math.round(g * 1.4)];
  };
  const reward = (len: number, mult = 1): [number, number, number] => {
    const base = Math.round((len * 0.9 * mult) / 50) * 50;
    return [base * 2, Math.round(base * 1.3), base];
  };

  // Sprints and time trials.
  for (const kind of ['sprint', 'timetrial'] as const) {
    const n = kind === 'sprint' ? 5 : 3;
    for (let k = 0, tries = 0; k < n && tries < 60; tries++) {
      const a = pick(0, 1100, center, kind === 'timetrial' ? 3 : 2);
      if (!a) continue;
      const b = pick(900, 1800, a, kind === 'timetrial' ? 3 : 2);
      if (!b) continue;
      const route = graph.route(a.x, a.z, b.x, b.z);
      if (!route || route.length < 8) continue;
      const len = polyLen(route);
      if (len < 700) continue;
      events.push({
        id: `${kind}${k}`, kind, name: NAMES[kind][k % NAMES[kind].length], start: startOf(route), checkpoints: along(route, 220), laps: 1,
        medals: medals(len, kind), reward: reward(len, kind === 'timetrial' ? 1.2 : 1), length: len,
      });
      k++;
    }
  }

  // Circuits: three points around a centre, looped.
  for (let k = 0, tries = 0; k < 3 && tries < 80; tries++) {
    const c = pick(0, 900, center);
    if (!c) continue;
    const pts = [c];
    for (let j = 0; j < 2; j++) {
      const p = pick(300, 650, pts[pts.length - 1]);
      if (p) pts.push(p);
    }
    if (pts.length < 3) continue;
    let route: number[] = [];
    let ok = true;
    for (let j = 0; j < 3; j++) {
      const a = pts[j], b = pts[(j + 1) % 3];
      const seg = graph.route(a.x, a.z, b.x, b.z);
      if (!seg) {
        ok = false;
        break;
      }
      route = route.length ? route.concat(seg.slice(2)) : seg;
    }
    if (!ok || route.length < 8) continue;
    const lap = polyLen(route);
    if (lap < 800 || lap > 3600) continue;
    const laps = 2;
    events.push({
      id: `circuit${k}`, kind: 'circuit', name: NAMES.circuit[k], start: startOf(route), checkpoints: along(route, 240), laps,
      medals: medals(lap * laps, 'circuit'), reward: reward(lap * laps, 0.9), length: lap * laps,
    });
    k++;
  }

  // Checkpoint rush: 8 checkpoints scattered around a market, any order.
  for (let k = 0; k < 3; k++) {
    const c = pick(0, 900, center, 1);
    if (!c) continue;
    const cps: { x: number; z: number }[] = [];
    for (let t = 0; t < 400 && cps.length < 8; t++) {
      const e = graph.edges[Math.floor(r() * graph.edges.length)];
      if (e.len < 15 || e.cls === 'footway') continue;
      const i = Math.floor(e.xs.length / 2);
      const p = { x: e.xs[i], z: e.zs[i] };
      const d = Math.hypot(p.x - c.x, p.z - c.z);
      if (d < 80 || d > 520 || cps.some((q) => Math.hypot(q.x - p.x, q.z - p.z) < 140)) continue;
      cps.push(p);
    }
    if (cps.length < 6) continue;
    const near = graph.nearest(c.x, c.z, 80);
    if (!near) continue;
    const s = graph.sample(near.edge, near.s, { x: 0, y: 0, z: 0, dx: 0, dz: 0 });
    const len = cps.length * 330;
    events.push({
      id: `rush${k}`, kind: 'rush', name: NAMES.rush[k], start: { x: s.x, z: s.z, yaw: Math.atan2(s.dx, s.dz) }, checkpoints: cps, laps: 1,
      medals: medals(len, 'rush'), reward: reward(len, 1.1), length: len,
    });
  }

  // Parcel deliveries from the heart of Chandni Chowk.
  for (let k = 0, tries = 0; k < 4 && tries < 60; tries++) {
    // Near the hub, but not on it: the hub is a fast-travel spot and the start marker would
    // stand over the car arriving there.
    const from = pick(60, 450, center, 1) ?? pick(60, 900, center, 1);
    if (!from) continue;
    const dest = pick(700, 1700, from);
    if (!dest) continue;
    const route = graph.route(from.x, from.z, dest.x, dest.z);
    if (!route || route.length < 8) continue;
    const len = polyLen(route);
    events.push({
      id: `delivery${k}`, kind: 'delivery', name: NAMES.delivery[k], start: startOf(route), checkpoints: [{ x: dest.x, z: dest.z }], laps: 1,
      medals: medals(len, 'delivery'), reward: reward(len, 1.3), length: len,
    });
    k++;
  }
  // Keep ids (records, ghosts, leaderboards) separate per zone.
  if (zone !== 'starter') for (const e of events) e.id = `${zone}:${e.id}`;
  return events;
}

/** Kinds raced against rivals (the rest are against the clock: trials, rushes, deliveries). */
export const RACEABLE: Record<EventKind, boolean> = { sprint: true, circuit: true, timetrial: false, rush: false, delivery: false };

/** Out of 100 races, how many have a gang in the field at each tier (a race with one on Easy has one on Medium and Hard too). */
const GANG_SHARE: Record<BotLevel, number> = { easy: 17, medium: 36, hard: 56 };

/** The game's first event, and a South Delhi one whose lanes are too narrow for cars that barge. */
const NO_GANG = new Set(['sprint0', 'south:sprint0']);

/**
 * How many of a race's rivals are gangsters (0 to 2): fixed by the event and tier, so the same race
 * always has the same field. Never in the short easy ones, nor in the first event of the game.
 */
export function gangCars(e: EventDef, level: BotLevel): number {
  if (!RACEABLE[e.kind] || NO_GANG.has(e.id) || eventDifficulty(e) === 0) return 0;
  let h = 2166136261;
  for (const c of `gang:${e.id}`) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  const n = ((h ^ (h >>> 12)) >>> 0) % 100;
  return n >= GANG_SHARE[level] ? 0 : level === 'hard' && n < 30 ? 2 : 1;
}

/** Extra prize for winning against a gang (₹), on top of the tier's (`pay`: its multiplier). */
export function gangBonus(e: EventDef, level: BotLevel, pay: number) {
  return Math.round((e.reward[0] * pay * 0.15 * gangCars(e, level)) / 50) * 50;
}

/** One-line description of each kind, for the events screen. */
export const EVENT_BLURBS: Record<EventKind, string> = {
  sprint: 'Point to point through the streets. Race rivals or the clock.',
  circuit: 'Laps of a closed loop. Race rivals or the clock.',
  timetrial: 'Just you, the clock and the medal times. No rivals.',
  rush: 'Hit every checkpoint, in any order, before time runs out.',
  delivery: 'Get the parcel there in time. Damage comes out of the fee.',
};

/** The part of the city an event belongs to (ids outside Old Delhi start with the area's id). */
export function eventZone(id: string) {
  const i = id.indexOf(':');
  return i < 0 ? 'starter' : id.slice(0, i);
}

/** The events of one part of the city (an AREAS id), as frozen. */
export function frozenEvents(area: string): EventDef[] {
  return buildFrozen(WORLD.id)!.filter((e) => eventZone(e.id) === area);
}

export const DIFFICULTY_LABELS = ['Easy', 'Medium', 'Hard', 'Expert'] as const;

/**
 * How hard an event drives, 0..3 (Easy..Expert): how twisty the route is (heading change per km
 * through the checkpoints), how long, and how tight the gold time is for its kind.
 */
export function eventDifficulty(e: EventDef): number {
  const pts = [e.start, ...e.checkpoints];
  let turn = 0;
  for (let i = 1; i < pts.length - 1; i++) {
    const a = Math.atan2(pts[i].x - pts[i - 1].x, pts[i].z - pts[i - 1].z);
    const b = Math.atan2(pts[i + 1].x - pts[i].x, pts[i + 1].z - pts[i].z);
    turn += Math.abs(Math.atan2(Math.sin(b - a), Math.cos(b - a)));
  }
  const km = Math.max(0.3, e.length / 1000);
  // Rushes wander by design: their scatter isn't twistiness.
  const twist = e.kind === 'rush' ? 1.2 : turn / km;
  const score = twist * 0.55 + km * 0.32 + (e.kind === 'timetrial' ? 0.5 : e.kind === 'rush' ? 0.6 : 0) + (e.laps > 1 ? 0.4 : 0);
  return score < 1.3 ? 0 : score < 2.1 ? 1 : score < 3 ? 2 : 3;
}
