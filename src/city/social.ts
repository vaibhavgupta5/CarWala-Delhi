/**
 * What people on the street do with each other, on top of the crowd (Crowd.ts), which goes on walking everybody
 * who isn't busy here and has the last word: whoever is knocked down, runs, fights or jumps out of a car's way
 * is out of his scene that moment, and the scene is over.
 *
 * A scene is a kind (KINDS: how many, where, when), a spot on the footway with room to pass (`room`), a place to
 * stand for each (`stand`), and stages. People who are near and suited walk over, do their part (gestures.ts)
 * and walk on; streets that fill up out of sight fill up with scenes already going (`seed`).
 *
 * Distances are the ones people keep: friends talk 0.8 to 1 m apart, three or four in a ring facing the middle,
 * strangers waiting for a bus over a metre; those who listen look at whoever speaks more than he looks at them
 * (listeners about 3/4 of the time, speakers half), nod now and then, and give the word back with a look.
 *
 * Costs: a scene thinks about six times a second and a person who has got where he was going does nothing between.
 */
import type { Edge } from '../world/delhi/RoadGraph';
import { areaAt } from '../world/zones';
import type { Crowd, CrowdVehicle, Ped } from './Crowd';
import { G } from './gestures';

/** What sort of person: in a hurry, a talker, never off the phone. (Old, young, with a child: see Ped.) */
export const TRAIT = { hurry: 1, chatty: 2, phone: 4 } as const;

export type Place = 'bazaar' | 'street' | 'monument' | 'stop' | 'park' | 'airport';
export type KindName = 'chat' | 'meet' | 'bargain' | 'bus' | 'photo' | 'selfie' | 'sit' | 'hail' | 'stall' | 'cart' | 'police' | 'gather' | 'help';

interface Kind {
  /** How many: from, to. */
  n: readonly [number, number];
  /** Room it takes along the footway and across it (m, half). */
  along: number;
  across: number;
  /** How much of it there is, by place (none where not named). */
  where: Partial<Record<Place, number>>;
  /** Hours it is at its height, and how much of it goes on outside them (0..1). */
  hours: readonly [number, number, number];
}

const KINDS: Record<KindName, Kind> = {
  chat: { n: [2, 4], along: 0.8, across: 0.6, where: { bazaar: 3, street: 3, monument: 2, stop: 1.5, park: 3, airport: 2 }, hours: [7, 22.5, 0.5] },
  meet: { n: [2, 2], along: 0.8, across: 0.3, where: { bazaar: 2.5, street: 2, monument: 1, stop: 2, park: 2, airport: 3 }, hours: [7, 22, 0.3] },
  bargain: { n: [2, 2], along: 0.4, across: 0.6, where: { bazaar: 3.5, street: 0.7, stop: 0.4 }, hours: [10, 21.5, 0] },
  bus: { n: [2, 5], along: 2.4, across: 0.3, where: { street: 1.4, stop: 4, airport: 2 }, hours: [6.5, 21.5, 0.25] },
  photo: { n: [3, 4], along: 2, across: 0.75, where: { monument: 3.2, park: 0.7, bazaar: 0.25, airport: 0.5 }, hours: [8, 20, 0.1] },
  selfie: { n: [1, 2], along: 0.4, across: 0.4, where: { monument: 2, park: 0.6, bazaar: 0.25, airport: 0.7, street: 0.1 }, hours: [8, 23, 0.2] },
  sit: { n: [1, 2], along: 0.7, across: 0.3, where: { bazaar: 0.8, street: 1.1, park: 1.6, monument: 0.8, stop: 0.6 }, hours: [15, 23.5, 0.45] },
  hail: { n: [1, 1], along: 0.4, across: 0.3, where: { street: 1.3, stop: 2, airport: 1.5, monument: 0.8, bazaar: 0.3 }, hours: [6, 23.5, 0.4] },
  // At a fixed place, or because something happened: never picked by the weights.
  stall: { n: [1, 6], along: 1.6, across: 1.6, where: {}, hours: [5.5, 23.5, 0] },
  cart: { n: [0, 4], along: 1, across: 0.8, where: {}, hours: [10, 23, 0] },
  police: { n: [1, 1], along: 0.6, across: 0.6, where: {}, hours: [7.5, 22, 0] },
  gather: { n: [2, 7], along: 0, across: 0, where: {}, hours: [0, 24, 1] },
  help: { n: [1, 2], along: 0, across: 0, where: {}, hours: [0, 24, 1] },
};
const PICKED = (Object.keys(KINDS) as KindName[]).filter((k) => Object.keys(KINDS[k].where).length);

export interface Scene {
  id: number;
  kind: KindName;
  /** Where it is, on which road and side, and its own axes: `ux, uz` along the road, `vx, vz` from the shops to the road. */
  x: number;
  y: number;
  z: number;
  edge: Edge;
  s: number;
  lat: number;
  ux: number;
  uz: number;
  vx: number;
  vz: number;
  /** Half the room it takes, for those walking round it. */
  along: number;
  across: number;
  cast: Ped[];
  stage: number;
  t: number;
  len: number;
  /** Turned by this much (a ring of people), or a side (−1, 1). */
  turn: number;
  /** Who has the word, and for how long still. */
  who: number;
  next: number;
  think: number;
  /** The auto that was hailed, the cart, the man on the ground, what happened. */
  veh: CrowdVehicle | null;
  victim: Ped | null;
  px: number;
  pz: number;
  spot: Fixture | null;
  /** People who are out together, and who leads them: they walk on together afterwards. */
  led: Ped | null;
  /** Pressed to the wall while something drives by (lanes without footpaths). */
  aside: boolean;
  over: boolean;
}

/** A thing in the street people gather at: a chai stall or a police booth (the map's), facing `yaw`. */
export interface Fixture {
  kind: 'stall' | 'booth';
  x: number;
  y: number;
  z: number;
  yaw: number;
}

/** Places at a chai stall, in its own frame (+z: the front): across, out, which way they face, and whether that is a seat. */
const STALL = { order: [[-0.32, 0.74], [0.36, 0.76]], seats: [[-0.33, 1.62, 0, 1], [0.35, 1.62, 0, 1], [-1.75, 0.95, 1.2, 0], [1.75, 1.25, -1.4, 0], [-1.65, -0.1, 1.5, 0]], server: [0, -0.88], counter: [0, 1.12, 0.3] } as const;
/** And at a golgappa cart by the kerb (its left is the footpath's side; the man behind it is part of the cart). */
const CART = { order: [[1.06, 0.12], [0.98, -0.62]], seats: [[1.05, 0.88, -2, 0], [1.75, 0.5, -1.7, 0], [1.72, -0.3, -1.57, 0], [1.02, -1.36, -1.1, 0]], server: [0, -0.6], counter: [0.5, 1.12, 0.05] } as const;

/** People this close get the full play; from there to FAR scenes start and stop only among those already there. */
const NEAR = 48, FAR = 112;
/** Most scenes at once, and how many should be going on within 40 m or so. */
const MOST = 40, ABOUT = 6;
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

export class Social {
  readonly scenes: Scene[] = [];
  /** Stalls and booths near the player (set by the game). */
  fixtures: (() => readonly Fixture[]) | null = null;
  /** For the checks: scenes begun and seen through, by kind, and those broken off. */
  readonly count = { begun: {} as Record<string, number>, done: {} as Record<string, number>, broken: 0 };
  private crowd: Crowd;
  private ids = 0;
  private t = -0;
  private tick = 0;
  private hours = 12;
  private wet = false;
  private places = new Map<number, Place>();
  private quiet = -0;
  /** The player's car: speed over the ground, sideways slip, and what it was doing last frame (a sudden stop is a crash). */
  private loud = -0;
  private slip = -0;
  private vx = -0;
  private vz = -0;
  private px = -0;
  private pz = -0;
  private hush = -0;
  private met: { p: Ped | null; d: number }[] = Array.from({ length: 8 }, () => ({ p: null, d: 0 }));
  /** What band() found. */
  readonly at = { in: -0, out: -0 };

  constructor(crowd: Crowd) {
    this.crowd = crowd;
  }

  private rnd(a = 0, b = 1) {
    return a + this.crowd.rnd() * (b - a);
  }
  private one<T>(list: readonly T[]) {
    return list[Math.floor(this.crowd.rnd() * list.length)];
  }

  clear() {
    for (const sc of this.scenes) {
      sc.over = true;
      for (const p of sc.cast) if (p.scene === sc) p.scene = null;
    }
    this.scenes.length = 0;
    this.places.clear();
  }

  // ---- Who and where -----------------------------------------------------------------------------------------

  /** Free to be asked: an ordinary walker with nothing on and nobody in tow. */
  free(p: Ped, withOthers = false) {
    return p.scene === null && p.role === 0 && p.down <= 0 && p.stagger <= 0 && p.chase <= 0 && p.flee <= 0 && p.hurt <= 0 && p.home === null && p.fadeDir >= 0 && !p.crossing && p.wait <= 0 && p.dodge <= 0 && p.react <= 0 && p.shock <= 0 && !p.removed && (withOthers || (p.lead === null && !p.leads));
  }

  /** What sort of place this is (worked out once for each 40 m square). */
  placeOf(e: Edge, x: number, z: number): Place {
    const key = (Math.floor(x / 40) + 8192) * 16384 + Math.floor(z / 40) + 8192;
    let w = this.places.get(key);
    if (w) return w;
    const g = this.crowd.graph, within = (l: readonly { x: number; z: number }[], r: number) => l.some((q) => (q.x - x) ** 2 + (q.z - z) ** 2 < r * r);
    const built = g.builtUp(x, z);
    if (within(g.places.filter((q) => q.kind === 'landmark' || q.kind === 'worship'), 130)) w = 'monument';
    else if (within(g.stations, 45)) w = 'stop';
    else if (areaAt(x, z).id === 'airport') w = 'airport';
    else if (built > 9 && (e.rank <= 1 || e.pedestrian)) w = 'bazaar';
    else if (built < 4 && g.areas.some((a) => a.k === 'green' && inside(a.pts, x, z, 14))) w = 'park';
    else w = 'street';
    if (this.places.size > 4000) this.places.clear();
    this.places.set(key, w);
    return w;
  }

  /** The part of the footway people stand on, on one side of a road at s: how far out from the middle it begins and ends (false: none). */
  band(e: Edge, s: number, side: 1 | -1) {
    const c = this.crowd, b = this.at, out = c.graph.walkway(e, s, side), sw = side > 0 ? e.swL : e.swR;
    if (!c.foot.ok(e, s, side)) return false;
    b.out = out - 0.34;
    if (e.pedestrian) b.in = 0;
    else if (sw > 0) b.in = e.halfW + 0.38;
    // (A lane without a footpath: along the houses, out of the way of what drives there.)
    else {
      const w = Math.min(out, e.halfW);
      b.in = Math.max(0.85, w - (e.rank < 1 && w > 2.2 ? 1.6 : 1.25));
    }
    return b.out > b.in;
  }

  /**
   * Room for a kind of scene near s on that side of a road: away from corners, crossings of the railway, posts,
   * parked cars, walls and other scenes, with space left to walk past. Gives how far out its middle is, or NaN.
   */
  private room(kind: KindName, e: Edge, s: number, side: 1 | -1, n: number) {
    const c = this.crowd, k = KINDS[kind], along = k.along, across = n > 2 && kind === 'chat' ? 0.62 : n === 2 && kind === 'chat' ? 0.2 : kind === 'photo' ? 0.28 * (n - 1) : k.across, b = this.at;
    const end = along + (e.pedestrian || e.rank < 2 ? 3 : 6);
    if (s < end || s > e.len - end || !this.band(e, s, side)) return NaN;
    let lo = b.in, hi = b.out;
    for (const o of [-along - 0.4, along + 0.4]) {
      if (!this.band(e, s + o, side)) return NaN;
      lo = Math.max(lo, b.in);
      hi = Math.min(hi, b.out);
    }
    if (c.nearRails(e, s, 12 + along)) return NaN;
    if (hi - lo < across * 2) return NaN;
    const kerbside = kind === 'bus' || kind === 'hail';
    let lat: number;
    // Up against the shops (or, waiting for something on the road, at the kerb), so the rest of the footway stays open.
    if (kerbside) lat = !e.pedestrian && (side > 0 ? e.swL : e.swR) <= 0 ? hi - 0.3 : lo + 0.12;
    else if (kind === 'sit') {
      if (!this.sitting(e, s, side)) return NaN;
      lat = e.halfW;
    }
    else if (e.pedestrian) lat = Math.max(lo + across, hi - across - (kind === 'bargain' ? 0 : this.rnd(0, Math.max(0, hi - lo - across * 2)) * 0.85));
    else lat = hi - across;
    // A metre to pass on one side (in a lane they pass where the lane is).
    const sw = side > 0 ? e.swL : e.swR;
    if (!e.pedestrian && sw > 0 && kind !== 'sit' && (kerbside ? hi - lat - across : lat - across - lo) < (kind === 'bargain' ? 0.2 : 0.5)) return NaN;
    lat *= side;
    const t = c.graph.sample(e, s, c.spotAt), x = t.x + t.dz * lat, z = t.z - t.dx * lat, r = Math.max(along, across);
    if (t.y > 1.5 || c.graph.inBuilding(x, z)) return NaN;
    // (Streets are drawn over each other in places: not where another one's traffic goes.)
    const on = c.graph.nearest(x, z, 14, (q) => q !== e && !q.pedestrian);
    if (on && on.d < on.edge.halfW + r) return NaN;
    for (const sc of this.scenes) if ((sc.x - x) ** 2 + (sc.z - z) ** 2 < (r + Math.max(sc.along, sc.across) + 1.1) ** 2) return NaN;
    for (const o of [-along, 0, along]) if (c.solid(x + t.dx * o, z + t.dz * o, across + 0.35)) return NaN;
    return lat;
  }

  /** A kerb to sit on: a real one, by a road that isn't a main one. */
  private sitting(e: Edge, _s: number, side: 1 | -1) {
    return !e.pedestrian && (side > 0 ? e.swL : e.swR) > 1.6 && e.rank <= 3;
  }

  /** How wanted a kind of scene is here and now. */
  private weight(k: KindName, place: Place, x: number, z: number) {
    const d = KINDS[k], h = this.hours;
    let w = (d.where[place] ?? 0) * (h > d.hours[0] && h < d.hours[1] ? 1 : d.hours[2]);
    if (this.wet) w *= k === 'photo' || k === 'selfie' || k === 'sit' ? 0 : 0.5;
    // Not three of the same in a row.
    if (w) for (const sc of this.scenes) if (sc.kind === k && (sc.x - x) ** 2 + (sc.z - z) ** 2 < 55 * 55) w *= 0.55;
    return w;
  }

  private pick(place: Place, x: number, z: number, most: number) {
    let sum = 0;
    for (const k of PICKED) if (KINDS[k].n[0] <= most) sum += this.weight(k, place, x, z);
    let u = this.rnd() * sum;
    for (const k of PICKED) if (KINDS[k].n[0] <= most && (u -= this.weight(k, place, x, z)) <= 0 && sum > 0) return k;
    return null;
  }

  // ---- Starting ----------------------------------------------------------------------------------------------

  private make(kind: KindName, e: Edge, s: number, lat: number): Scene {
    const t = this.crowd.graph.sample(e, s, this.crowd.spotAt), side = lat >= 0 ? 1 : -1, d = KINDS[kind];
    const sc: Scene = {
      id: ++this.ids, kind, x: t.x + t.dz * lat, y: t.y, z: t.z - t.dx * lat, edge: e, s, lat, ux: t.dx, uz: t.dz, vx: -t.dz * side, vz: t.dx * side,
      along: d.along, across: d.across, cast: [], stage: 0, t: -0, len: 9.5, turn: this.rnd(-0.35, 0.35), who: 0, next: -0, think: this.rnd(0, 0.16),
      veh: null, victim: null, px: 0.5, pz: 0.5, spot: null, led: null, aside: false, over: false,
    };
    sc.x += 0;
    this.scenes.push(sc);
    this.count.begun[kind] = (this.count.begun[kind] ?? 0) + 1;
    return sc;
  }

  private join(sc: Scene, p: Ped) {
    p.scene = sc;
    p.part = sc.cast.length;
    sc.cast.push(p);
    p.idle = p.wait = p.dodge = 0;
    p.crossing = false;
    p.next = null;
    p.avoid = p.avoidT = 0;
    p.step = 0;
    p.stepT = -0;
    p.set = false;
    p.partner = null;
    p.gaze = 0;
    this.do(p, 0);
    this.stand(sc, p.part, p);
  }

  /** Begins a gesture (0: none), from now; for `len` seconds if given, or until told otherwise. */
  do(p: Ped, g: number, len = Infinity) {
    if (p.g !== g) p.gT = 0;
    p.g = g;
    p.gLen = len;
  }

  /** Turned to someone: who looks at them from now on (null: nobody). */
  private face(p: Ped, q: Ped | null) {
    p.gaze = q ? 2 : 0;
    p.gazeAt = q;
  }
  private lookTo(p: Ped, x: number, y: number, z: number) {
    p.gaze = 1;
    p.gazeX = x;
    p.gazeY = y;
    p.gazeZ = z;
  }

  /** Where part `i` of a scene stands, and which way: into p.goX, goZ, goYaw. */
  private stand(sc: Scene, i: number, p: Ped) {
    let a = 0, b = 0, yaw = NaN;
    const n = sc.cast.length, out = Math.atan2(sc.vx, sc.vz);
    switch (sc.kind) {
      case 'chat':
      case 'meet': {
        const m = Math.max(n, 2), r = m === 2 ? 0.46 : m === 3 ? 0.6 : 0.74, two = m === 2;
        // Two stand along the footway; three or four in a ring (a corner of it left for the wall).
        const an = two ? Math.PI / 2 + i * Math.PI + sc.turn * (sc.edge.pedestrian ? 2 : 0.4) : (i / m) * Math.PI * 2 + sc.turn;
        a = Math.sin(an) * r;
        b = Math.cos(an) * r;
        yaw = Math.atan2(-a * sc.ux - b * sc.vx, -a * sc.uz - b * sc.vz);
        break;
      }
      case 'bargain':
        b = i ? 0.44 : -0.44;
        a = i ? 0.05 : 0;
        yaw = i ? out + Math.PI : out;
        break;
      case 'bus': {
        a = (i - (n - 1) / 2) * 1.05 + 0.22 * Math.sin(i * 2.4 + sc.id);
        b = -0.06 - 0.1 * Math.abs(Math.sin(i * 1.7 + sc.id));
        yaw = out + 0.35 * Math.sin(i * 3.1 + sc.id);
        break;
      }
      case 'photo': {
        // Part 0 takes the picture; the others in a row, shoulder to shoulder, what is behind them behind them.
        const w = sc.turn > 0 ? 1 : -1;
        if (i === 0) {
          a = 1.45 * w;
          yaw = Math.atan2(-sc.ux * w, -sc.uz * w);
        } else {
          a = -1.05 * w - (i === 2 ? 0.04 : 0);
          b = (i - n / 2) * 0.5;
          yaw = Math.atan2(sc.ux * w - 0.12 * b * sc.vx, sc.uz * w - 0.12 * b * sc.vz);
        }
        break;
      }
      case 'selfie':
        a = n > 1 ? (i ? 0.22 : -0.22) : 0;
        yaw = out + (i ? -0.12 : 0.12) * (sc.lat >= 0 ? 1 : -1) * -1;
        break;
      case 'sit': {
        // Feet on the road, a hand's breadth out from the kerb.
        a = i ? 0.42 : n > 1 ? -0.38 : 0;
        b = 0.17;
        yaw = out + (n > 1 ? (i ? 0.12 : -0.12) : 0);
        break;
      }
      case 'hail':
        yaw = out;
        break;
    }
    if (yaw === yaw) this.send(p, sc.x + sc.ux * a + sc.vx * b, sc.z + sc.uz * a + sc.vz * b, yaw);
    p.goY = sc.y + 0.03 + (sc.kind === 'sit' ? 0 : this.kerb(sc.edge, sc.lat));
  }

  private kerb(e: Edge, lat: number) {
    return (lat >= 0 ? e.swL : e.swR) > 0 && Math.abs(lat) > e.halfW + 0.05 ? 0.15 : 0;
  }

  /** Off to a place, to face `yaw` once there. */
  private send(p: Ped, x: number, z: number, yaw: number) {
    if ((x - p.goX) ** 2 + (z - p.goZ) ** 2 > 0.0004) p.set = false;
    p.goX = x;
    p.goZ = z;
    p.goYaw = yaw;
  }

  /** A scene of this kind around `lead` (and whoever is with him), or null if there is no room or nobody to join. For the game: the kind is picked. */
  begin(kind: KindName, lead: Ped): Scene | null {
    if (kind === 'sit' && !sits(lead)) return null;
    const d = KINDS[kind], near = this.met;
    // Whoever else is close, on the same side of the same street.
    let n = 0;
    const want = d.n[1] > d.n[0] ? d.n[0] + Math.floor(this.rnd() ** 1.5 * (d.n[1] - d.n[0] + 1)) : d.n[0];
    if (want > 1) {
      for (const q of this.crowd.peds) {
        if (q === lead || q.edge !== lead.edge || !(lead.edge.pedestrian || q.lat * lead.lat > 0) || q.met > 0 || !this.free(q) || !suits(kind, q, lead)) continue;
        const dd = Math.abs(q.s - lead.s) + Math.abs(q.lat - lead.lat);
        if (dd > (kind === 'meet' ? 11 : 9)) continue;
        // Kept in order, nearest first.
        let i = Math.min(n, near.length - 1);
        if (n === near.length && near[i].d < dd) continue;
        for (; i > 0 && near[i - 1].d > dd; i--) {
          near[i].p = near[i - 1].p;
          near[i].d = near[i - 1].d;
        }
        near[i].p = q;
        near[i].d = dd;
        n = Math.min(n + 1, near.length);
      }
      if (n + 1 < d.n[0]) return null;
    }
    const size = Math.min(want, n + 1), side = lead.lat >= 0 ? 1 : -1, e = lead.edge;
    let lat = NaN, s = 0;
    for (const o of [1.6, 0.4, 3.2, 4.6]) {
      s = lead.s + lead.dir * o;
      if ((lat = this.room(kind, e, s, side, size)) === lat) break;
    }
    if (lat !== lat) return null;
    const sc = this.make(kind, e, s, lat);
    this.join(sc, lead);
    for (let i = 0; i < size - 1; i++) this.join(sc, near[i].p!);
    this.cast(sc);
    return sc;
  }

  /** Those who walk with `lead` stop for something together: a talk, a photo, the bus. */
  private company(lead: Ped): Scene | null {
    const l = this.crowd.peds.filter((q) => q.lead === lead), n = l.length + 1;
    if (n > 5 || lead.crossing || lead.wait > 0 || !this.free(lead, true) || l.some((q) => !this.free(q, true) || (q.x - lead.x) ** 2 + (q.z - lead.z) ** 2 > 9)) return null;
    const place = this.placeOf(lead.edge, lead.x, lead.z), photo = n > 2 && (place === 'monument' || (place !== 'bazaar' && this.rnd() < 0.15)) && !this.wet && this.hours > 7 && this.hours < 21;
    const kind = photo ? 'photo' : n === 2 && place === 'monument' && this.rnd() < 0.5 ? 'selfie' : place === 'stop' || this.rnd() < 0.15 ? 'bus' : 'chat';
    if (kind === 'chat' && n > 4) return null;
    for (const o of [1.6, 3, 4.6]) {
      const s = lead.s + lead.dir * o, lat = this.room(kind, lead.edge, s, lead.lat >= 0 ? 1 : -1, n);
      if (lat !== lat) continue;
      const sc = this.make(kind, lead.edge, s, lat);
      this.join(sc, lead);
      for (const q of l) {
        q.lead = null;
        this.join(sc, q);
      }
      lead.leads = 0;
      sc.led = lead;
      this.cast(sc);
      return sc;
    }
    return null;
  }

  /** Everybody is known: places again (the number matters), and what else the kind needs settled. */
  private cast(sc: Scene) {
    const l = sc.cast;
    if (sc.kind === 'photo' || sc.kind === 'selfie') {
      // With their backs to the sight, if there is one.
      const m = this.sight(sc.x, sc.z);
      if (m) sc.turn = (m.x - sc.x) * sc.ux + (m.z - sc.z) * sc.uz > 0 ? -1 : 1;
      else sc.turn = sc.id & 1 ? 1 : -1;
    }
    if (sc.kind === 'chat') {
      sc.across = l.length > 2 ? 0.62 : 0.2;
      sc.along = l.length > 2 ? 0.7 : 0.55;
    }
    if (sc.kind === 'bus') sc.along = l.length * 0.55;
    for (let i = 0; i < l.length; i++) this.stand(sc, i, l[i]);
    sc.who = Math.floor(this.rnd() * l.length);
  }

  private sight(x: number, z: number) {
    let best = null, bd = 260 * 260;
    for (const q of this.crowd.graph.places) {
      if (q.kind !== 'landmark' && q.kind !== 'worship') continue;
      const d = (q.x - x) ** 2 + (q.z - z) ** 2;
      if (d < bd && d > 100) {
        bd = d;
        best = q;
      }
    }
    return best;
  }

  /**
   * Someone new has just come into the world out of sight at `p` (not drawn yet): sometimes a whole scene is there
   * instead, already going. `more` makes another person there.
   */
  seed(p: Ped, more: () => Ped | null): boolean {
    if (this.scenes.length >= MOST || !this.free(p) || p.age === 'child') return false;
    const place = this.placeOf(p.edge, p.x, p.z), kind = this.pick(place, p.x, p.z, 9);
    if (!kind || kind === 'hail' || (kind === 'sit' && !sits(p))) return false;
    const d = KINDS[kind], n = d.n[0] + Math.floor(this.rnd() ** 1.5 * (d.n[1] - d.n[0] + 1)), side = p.lat >= 0 ? 1 : -1;
    let size = n, lat = this.room(kind, p.edge, p.s, side, size);
    if (lat !== lat && size > d.n[0]) lat = this.room(kind, p.edge, p.s, side, (size = d.n[0]));
    if (lat !== lat) return false;
    const sc = this.make(kind, p.edge, p.s, lat);
    this.join(sc, p);
    for (let i = 1; i < size; i++) {
      const q = more();
      if (!q) break;
      if (suits(kind, q, p)) this.join(sc, q);
      else q.idle = 3;
    }
    if (sc.cast.length < d.n[0]) {
      this.end(sc, false);
      return false;
    }
    this.cast(sc);
    for (const q of sc.cast) {
      q.x = q.ox = q.goX;
      q.z = q.oz = q.goZ;
      q.y = q.goY;
      q.yaw = q.goYaw;
      q.set = true;
    }
    // In the middle of it.
    sc.stage = kind === 'chat' || kind === 'meet' ? 2 : 1;
    sc.len = this.rnd(8, 45);
    return true;
  }

  // ---- Ending ------------------------------------------------------------------------------------------------

  /** One person out of a scene, and on his way. */
  private release(p: Ped, walkOn: boolean) {
    p.scene = null;
    p.partner = null;
    p.met = this.rnd(14, 50);
    p.gaze = 0;
    p.cup = 0;
    if (walkOn) {
      this.do(p, 0);
      this.crowd.rejoin(p);
    } else if (p.role === 0) this.do(p, 0);
  }

  end(sc: Scene, done: boolean) {
    if (sc.over) return;
    sc.over = true;
    if (done) this.count.done[sc.kind] = (this.count.done[sc.kind] ?? 0) + 1;
    else this.count.broken++;
    const led = sc.led;
    for (const p of sc.cast) if (p.scene === sc) this.release(p, p.role === 0 && p.down <= 0 && p.stagger <= 0 && p.flee <= 0 && p.chase <= 0 && !p.removed);
    if (!led || !this.free(led)) return;
    for (const p of sc.cast) {
      if (p === led || !this.free(p)) continue;
      p.lead = led;
      p.rank = ++led.leads;
      p.off = p.gap = 0;
    }
  }

  /** Something happened to this one (hit, running, a fight, a car coming at him): it is over at once, for all of them. */
  drop(p: Ped) {
    const sc = p.scene;
    if (!sc) return;
    // (At a stall or a gathering one more or less makes no difference.)
    if (sc.cast.length > 2 && (sc.kind === 'stall' || sc.kind === 'cart' || sc.kind === 'gather' || sc.kind === 'bus') && p.fadeDir < 0) {
      sc.cast.splice(sc.cast.indexOf(p), 1);
      this.release(p, false);
      return;
    }
    for (const q of sc.cast) if (q !== p) q.shock = Math.max(q.shock, 2.5);
    this.end(sc, false);
  }

  // ---- Every frame -------------------------------------------------------------------------------------------

  /** On his way to his place in a scene, or standing there. */
  move(p: Ped, dt: number) {
    p.face = false;
    p.want = NaN;
    if (p.set) {
      p.face = true;
      p.want = p.goYaw;
      if (p.y !== p.goY) p.y += (p.goY - p.y) * Math.min(1, dt * 10);
      return;
    }
    const c = this.crowd;
    let dx = p.goX - p.x, dz = p.goZ - p.z;
    const d = Math.hypot(dx, dz);
    if (d < 0.05) {
      p.set = true;
      return;
    }
    // Round people, not through them: who is in the way is looked for every few frames.
    if (((c.frame + p.slot) & 3) === 0 && d > 0.5) {
      p.shX = p.shZ = 0;
      for (const q of c.peds) {
        const ex = p.x - q.x, ez = p.z - q.z, e2 = ex * ex + ez * ez;
        if (e2 > 0.72 || q === p || q.down > 0 || e2 < 1e-6) continue;
        const e = Math.sqrt(e2), k = (0.85 - e) / 0.85;
        // Away from him, and past him on the side we are on already.
        const side = ex * dz - ez * dx >= 0 ? 1 : -1;
        p.shX += (ex / e) * k + (dz / d) * side * k * 0.9;
        p.shZ += (ez / e) * k - (dx / d) * side * k * 0.9;
      }
    } else if (d <= 0.5) p.shX = p.shZ = 0;
    const v = Math.min(p.walk * (p.gaze === 2 ? 0.95 : 1.05), d * 2.2 + 0.14);
    dx = dx / d + p.shX * 1.2;
    dz = dz / d + p.shZ * 1.2;
    const l = Math.max(1, Math.hypot(dx, dz)), m = Math.min(d, v * dt);
    c.step(p, (dx / l) * m, (dz / l) * m);
    p.y += (p.goY - p.y) * Math.min(1, dt * 6);
    // The last half metre: already turning to where he will face.
    if (d < 0.3) {
      p.face = true;
      p.want = p.goYaw;
    }
  }

  update(dt: number, hours: number, weather: string) {
    const c = this.crowd, P = c.player;
    this.hours = hours;
    this.wet = weather === 'rain';
    this.t += dt;
    this.hush -= dt;
    this.quiet -= dt;
    // A sudden stop is a crash: people come and look.
    const jump = Math.hypot(P.vx - this.vx, P.vz - this.vz), was = Math.hypot(this.vx, this.vz), near = (c.car.x - this.px) ** 2 + (c.car.z - this.pz) ** 2 < 16;
    if (jump > 5 && was > 6 && Math.hypot(P.vx, P.vz) < was && near) this.accident(c.car.x, c.car.z, null);
    this.vx = P.vx;
    this.vz = P.vz;
    this.px = c.car.x;
    this.pz = c.car.z;
    this.slip = Math.abs(P.vx * c.car.fz - P.vz * c.car.fx);
    const noise = this.slip > 4 ? 1 : c.car.speed > 21 ? 0.7 : 0;
    this.loud += (noise - this.loud) * Math.min(1, dt * 4);

    for (let i = this.scenes.length - 1; i >= 0; i--) {
      const sc = this.scenes[i];
      if (!sc.over) {
        sc.t += dt;
        if ((sc.think -= dt) <= 0) {
          sc.think += 0.16;
          if (sc.think < 0) sc.think = 0.16;
          this.run(sc, 0.16);
        }
      }
      if (sc.over) this.scenes.splice(i, 1);
    }
    // One thing at a time: a new scene, a stall that wants serving, what the car stirs up.
    if (this.t < 0.12) return;
    this.t = 0;
    switch (this.tick++ & 3) {
      case 0:
      case 2:
        this.direct();
        break;
      case 1:
        this.serve();
        break;
      default:
        this.stir();
    }
  }

  /** Whether the player's car is about to be where these people are, or among them already. */
  private danger(sc: Scene) {
    const c = this.crowd.car, P = this.crowd.player, dx = sc.x - c.x, dz = sc.z - c.z, d = Math.hypot(dx, dz), r = Math.max(sc.along, sc.across) + P.hw;
    const sp = Math.hypot(P.vx, P.vz);
    if (sp < 2.5 || d > 45) return false;
    if (d < r + 0.8) return true;
    const on = (P.vx * dx + P.vz * dz) / sp;
    return on > 0 && on < sp * 1.3 + 3 && Math.abs(P.vx * dz - P.vz * dx) / sp < r + 0.35;
  }

  /** Something new to do for somebody, where there is too little going on. */
  private direct() {
    const c = this.crowd, l = c.peds, n = l.length;
    if (n < 20 || this.scenes.length >= MOST) return;
    let near = 0;
    for (const sc of this.scenes) if ((sc.x - c.car.x) ** 2 + (sc.z - c.car.z) ** 2 < 40 * 40) near++;
    const busy = Math.min(1, n / 190);
    if (near >= ABOUT * busy && this.scenes.length > n * 0.13) return;
    // A few people looked at; the first who will.
    for (let k = 0; k < 10; k++) {
      const p = l[Math.floor(this.rnd() * n)];
      if (p.leads > 0 && p.met <= 0 && Math.hypot(p.x - c.car.x, p.z - c.car.z) < (near < ABOUT * busy ? NEAR : FAR) && this.company(p)) return;
      if (p.met > 0 || !this.free(p) || p.age === 'child' || (p.trait & TRAIT.hurry && this.rnd() < 0.7)) continue;
      const d = Math.hypot(p.x - c.car.x, p.z - c.car.z);
      if (near < ABOUT * busy ? d > NEAR : d > FAR) continue;
      const kind = this.pick(this.placeOf(p.edge, p.x, p.z), p.x, p.z, 9);
      if (kind && (kind !== 'hail' || d < 60) && this.begin(kind, p)) return;
    }
  }

  /** Stalls and booths in reach get their people. */
  private serve() {
    const c = this.crowd;
    for (const f of this.fixtures?.() ?? []) {
      const d = Math.hypot(f.x - c.car.x, f.z - c.car.z);
      if (d > FAR || this.scenes.some((sc) => sc.spot === f)) continue;
      const kind = f.kind === 'booth' ? 'police' : 'stall', h = KINDS[kind].hours;
      if (this.hours < h[0] || this.hours > h[1]) continue;
      // (His turning up is not for anybody to see.)
      if (d < 70 && c.visible(f.x, f.y, f.z) && !c.filling) continue;
      this.open(f);
      return;
    }
    // The carts are the traffic's.
    for (const v of c.cars) {
      if (v.kind !== 'chaat' || (v.x - c.car.x) ** 2 + (v.z - c.car.z) ** 2 > 90 * 90 || this.hours < 10 || this.hours > 23 || this.scenes.some((sc) => sc.veh === v)) continue;
      const near = c.graph.nearest(v.x, v.z, 12, c.walks);
      if (!near || near.s < 6 || near.s > near.edge.len - 6 || c.nearRails(near.edge, near.s, 10)) continue;
      const sc = this.make('cart', near.edge, near.s, -near.lat);
      sc.veh = v;
      sc.x = v.x;
      sc.z = v.z;
      sc.across = 1.1;
      sc.along = 1;
      sc.stage = 1;
      return;
    }
  }

  /** The man behind the counter, or in front of the booth. */
  open(f: Fixture) {
    const c = this.crowd, near = c.graph.nearest(f.x, f.z, 30, c.walks);
    if (!near) return null;
    const fx = Math.sin(f.yaw), fz = Math.cos(f.yaw), at = f.kind === 'booth' ? 1.25 : STALL.server[1];
    const p = c.enter(f.x + fx * at, f.z + fz * at, f.yaw, f.kind === 'booth' ? 'police' : 'man');
    if (!p) return null;
    const sc = this.make(f.kind === 'booth' ? 'police' : 'stall', near.edge, near.s, -near.lat);
    sc.spot = f;
    sc.x = f.x;
    sc.z = f.z;
    sc.y = f.y;
    this.join(sc, p);
    p.y = p.goY = f.y + 0.02;
    this.send(p, p.x, p.z, f.yaw);
    p.set = true;
    sc.stage = 1;
    return sc;
  }

  /** What the car stirs up: heads turn, some film, some cheer, some hold their ears; someone nearly run over shakes a fist. */
  private stir() {
    const c = this.crowd;
    if (this.loud < 0.35) return;
    for (const p of c.peds) {
      if (p.g || p.role || p.down > 0 || p.flee > 0 || p.seen > 0 || p.stagger > 0 || p.crossing || p.lead || p.leads) continue;
      const d2 = (p.x - c.car.x) ** 2 + (p.z - c.car.z) ** 2;
      if (d2 > 34 * 34 || p.scene) continue;
      p.seen = 5.5;
      const r = this.rnd(), drift = this.slip > 4, young = p.age === 'adult' && !p.fem;
      if (d2 < 15 * 15 && r < (p.age === 'adult' ? 0.12 : 0.4)) this.do(p, G.ears, 1.8);
      else if (r < (p.age === 'child' ? 0.5 : drift && young ? 0.42 : 0.1)) this.stop(p, p.age === 'child' || (drift && r < 0.24) ? G.cheer : G.film, this.rnd(2.2, 4.5));
      else if (r > 0.86 && !drift && p.age !== 'child') this.stop(p, G.kya, 1.6);
    }
  }

  /** Stops and turns to the car for a while. */
  private stop(p: Ped, g: number, len: number) {
    this.do(p, g, len);
    p.idle = Math.max(p.idle, len);
    p.gaze = 3;
  }

  /** Nearly run over: once they are clear, they have something to say. */
  nearMiss(p: Ped) {
    p.shock = 3.4;
    if (p.age === 'child') return;
    p.angry = 1;
  }

  // ---- A crowd round an accident, and helping someone up --------------------------------------------------------

  /** Something bad has happened at (x, z): those near stop, come closer, stand round it at a distance. */
  accident(x: number, z: number, victim: Ped | null) {
    for (const sc of this.scenes) if (sc.kind === 'gather' && (sc.px - x) ** 2 + (sc.pz - z) ** 2 < 25 * 25) {
      sc.px = x;
      sc.pz = z;
      return;
    }
    const c = this.crowd, near = c.graph.nearest(x, z, 30, c.walks);
    if (!near || c.nearRails(near.edge, near.s, 30)) return;
    const sc = this.make('gather', near.edge, near.s, -near.lat);
    sc.px = x;
    sc.pz = z;
    sc.x = x;
    sc.z = z;
    sc.victim = victim;
    sc.along = sc.across = 0;
    sc.len = this.rnd(13, 22);
    if (!victim) return;
    const h = this.make('help', near.edge, near.s, -near.lat);
    h.px = x;
    h.pz = z;
    h.victim = victim;
    h.len = 26;
  }

  /** A place in the half circle for someone who comes to look: on the footway, not nearer than 3.5 m, clear of the rest. */
  private ring(sc: Scene, p: Ped) {
    const e = p.edge, side = p.lat >= 0 ? 1 : -1, c = this.crowd;
    if (!this.band(e, p.s, side)) return false;
    const { in: lo, out: hi } = this.at, t = c.spotAt;
    // As near to it as this footway gets, spread out along it to both sides.
    let s0 = p.s, bd = Infinity;
    for (let o = -14; o <= 14; o += 2) {
      const s = p.s + o;
      if (s < 2 || s > e.len - 2) continue;
      c.graph.sample(e, s, t);
      const lat = lo * side, d = (t.x + t.dz * lat - sc.px) ** 2 + (t.z - t.dx * lat - sc.pz) ** 2;
      if (d < bd) {
        bd = d;
        s0 = s;
      }
    }
    for (let k = 0; k < 14; k++) {
      const s = s0 + (k & 1 ? 1 : -1) * (0.45 + (k >> 1) * 0.95) + this.rnd(-0.15, 0.15);
      if (s < 2 || s > e.len - 2 || !this.band(e, s, side)) continue;
      c.graph.sample(e, s, t);
      const lat = side * Math.min(this.at.out, lo + this.rnd(0, Math.min(1, hi - lo))), x = t.x + t.dz * lat, z = t.z - t.dx * lat, d2 = (x - sc.px) ** 2 + (z - sc.pz) ** 2;
      if (d2 < 3.5 * 3.5 || d2 > 13 * 13 || c.solid(x, z, 0.3) || c.graph.inBuilding(x, z)) continue;
      if (sc.cast.some((q) => q !== p && (q.goX - x) ** 2 + (q.goZ - z) ** 2 < 0.65)) continue;
      this.send(p, x, z, Math.atan2(sc.px - x, sc.pz - z));
      p.goY = t.y + 0.03 + this.kerb(e, lat);
      return true;
    }
    return false;
  }

  // ---- The scenes --------------------------------------------------------------------------------------------

  /** Everybody has got there. */
  private there(sc: Scene) {
    for (const p of sc.cast) if (!p.set) return false;
    return true;
  }

  private to(sc: Scene, stage: number, len: number) {
    sc.stage = stage;
    sc.t = 0;
    sc.len = len;
  }

  private run(sc: Scene, dt: number) {
    if (this.danger(sc)) {
      for (const p of sc.cast) p.shock = 1.5;
      this.end(sc, false);
      return;
    }
    for (const p of sc.cast) {
      p.stepT += dt;
      // (Can't get there, for a wall or a crowd.)
      if (p.set) p.late = 0;
      else if ((p.late += dt) > 14) return this.drop(p);
    }
    if (sc.kind !== 'gather' && sc.kind !== 'help' && !sc.spot && !sc.veh && !sc.edge.pedestrian && this.letBy(sc)) return;
    switch (sc.kind) {
      case 'chat':
      case 'meet':
        return this.chat(sc, dt);
      case 'bargain':
        return this.bargain(sc);
      case 'bus':
        return this.bus(sc);
      case 'photo':
        return this.photo(sc);
      case 'selfie':
        return this.selfie(sc);
      case 'sit':
        return this.sit(sc, dt);
      case 'hail':
        return this.hail(sc);
      case 'stall':
      case 'cart':
        return this.stall(sc);
      case 'police':
        return this.police(sc);
      case 'gather':
        return this.gather(sc);
      case 'help':
        return this.help(sc);
    }
  }

  /** In a lane without a footpath: something drives by, close; they step back to the wall, look at it, and take their places again. */
  private letBy(sc: Scene) {
    if ((sc.lat >= 0 ? sc.edge.swL : sc.edge.swR) > 0 || sc.stage === 0) return false;
    const c = this.crowd;
    let edge = Infinity, by: CrowdVehicle | null = null;
    for (const v of c.cars) {
      const dx = v.x - sc.x, dz = v.z - sc.z;
      if (dx * dx + dz * dz > 144 || (v.speed ?? 0) < 0.6) continue;
      const on = -(dx * Math.sin(v.yaw) + dz * Math.cos(v.yaw)), out = dx * sc.vx + dz * sc.vz - v.half[0] - 0.32;
      if (on < -v.half[2] - 1.2 || out < -1.6 || out > edge) continue;
      edge = out;
      by = v;
    }
    let moved = false;
    if (by && this.band(sc.edge, sc.s, sc.lat >= 0 ? 1 : -1)) {
      const wall = Math.abs(sc.lat) - this.at.out - 0.06;
      for (let i = 0; i < sc.cast.length; i++) {
        const p = sc.cast[i];
        this.stand(sc, i, p);
        const b = (p.goX - sc.x) * sc.vx + (p.goZ - sc.z) * sc.vz;
        if (b <= edge) continue;
        moved = true;
        // (And along it, if somebody has that bit of wall already.)
        const to = Math.max(wall, edge) - b, a = to < -0.25 && sc.cast.length > 1 ? 0.42 * (i & 1 ? 1 : -1) : 0;
        this.send(p, p.goX + sc.vx * to + sc.ux * a, p.goZ + sc.vz * to + sc.uz * a, p.goYaw);
        this.lookTo(p, by.x, p.y + 1, by.z);
      }
    }
    if (sc.aside && !moved) for (let i = 0; i < sc.cast.length; i++) this.stand(sc, i, sc.cast[i]);
    if (moved && !sc.aside) for (const p of sc.cast) p.partner = null;
    sc.aside = moved;
    return moved;
  }

  /**
   * Whose turn it is and what the others do meanwhile. The one with the word talks with his hands and looks at one
   * and the other, now and then past them; the rest look at him, nod, sometimes answer with a word or a laugh.
   */
  private talk(sc: Scene, dt: number, tell: readonly number[], rest: readonly number[]) {
    const l = sc.cast, n = l.length;
    if ((sc.next -= dt) <= 0) {
      let k = Math.floor(this.rnd() * (n - 1));
      if (k >= sc.who) k++;
      // (Who talks a lot gets the word more often.)
      if (!(l[k % n].trait & TRAIT.chatty) && this.rnd() < 0.3) k = Math.floor(this.rnd() * n);
      sc.who = k % n;
      sc.next = this.rnd(2.2, 7.5);
      for (let i = 0; i < n; i++) l[i].stepT = 9;
    }
    const w = l[sc.who % n];
    for (let i = 0; i < n; i++) {
      const p = l[i];
      if (p.stepT < p.hold) continue;
      p.stepT = 0;
      const r = this.rnd();
      if (p === w) {
        p.hold = this.rnd(1, 2.6);
        // Starting off or thinking: past them; the end of it always to somebody.
        const o = l[(i + 1 + Math.floor(this.rnd() * (n - 1))) % n];
        if (r < 0.62 || sc.next < 1.4) this.face(p, o);
        else this.lookTo(p, p.x + Math.sin(p.goYaw + (r - 0.8) * 5) * 4, p.y + 1.35 - (r - 0.62), p.z + Math.cos(p.goYaw + (r - 0.8) * 5) * 4);
        this.do(p, this.rnd() < 0.8 ? this.one(tell) : this.one(rest));
      } else {
        p.hold = this.rnd(1.3, 3.8);
        if (r < 0.8) this.face(p, w);
        else if (r < 0.9 && n > 2) this.face(p, l[(i + 1) % n]);
        else this.lookTo(p, p.x + Math.sin(p.goYaw + (r - 0.95) * 22) * 6, p.y + 1.3, p.z + Math.cos(p.goYaw + (r - 0.95) * 22) * 6);
        const u = this.rnd();
        this.do(p, u < 0.27 ? G.nod : u < 0.36 ? G.wobble : u < 0.44 ? G.laugh : u < 0.5 ? this.one(tell) : this.one(rest));
      }
    }
  }

  private static TELL = [G.tell, G.tell, G.tell2, G.tell2, G.tell];
  private static REST = [0, 0, 0, G.folded, G.hips, G.behind];

  /** Friends who stop to talk, or run into each other: hello, a talk, goodbye. */
  private chat(sc: Scene, dt: number) {
    const l = sc.cast, n = l.length;
    switch (sc.stage) {
      case 0:
        // On the way: they have seen each other.
        for (let i = 0; i < n; i++) if (l[i].gaze !== 2) {
          this.face(l[i], l[(i + 1) % n]);
          if (i === sc.who && sc.kind === 'meet' && !sc.led) this.do(l[i], G.wave, 1.4);
        }
        if (this.there(sc) && sc.led) this.to(sc, 2, this.rnd(12, 40));
        else if (this.there(sc)) this.greet(sc);
        else if (sc.t > 9) this.end(sc, false);
        return;
      case 1:
        if (sc.t > 1.1 && l[0].partner && l[0].g === G.hug && sc.t > sc.len - 0.7) this.apart(sc);
        if (sc.t < sc.len) return;
        this.apart(sc);
        for (const p of l) this.do(p, 0);
        this.to(sc, 2, sc.kind === 'meet' ? this.rnd(8, 24) : this.rnd(16, 70));
        sc.next = 0;
        return;
      case 2:
        if (sc.t < sc.len) return this.talk(sc, dt, Social.TELL, Social.REST);
        if (sc.led) return this.end(sc, true);
        // A look at the watch, and off.
        for (let i = 0; i < n; i++) {
          this.face(l[i], l[(i + 1) % n]);
          this.do(l[i], sc.id % 3 && l[i].age !== 'old' ? G.wave : G.namaste);
        }
        this.to(sc, 3, 1.5);
        return;
      default:
        if (sc.t > sc.len) this.end(sc, true);
    }
  }

  /** How they say hello: by age and by who they are. */
  private greet(sc: Scene) {
    const [a, b] = sc.cast, old = (p: Ped) => p.age === 'old', r = this.rnd();
    let g: number = G.namaste, gap = 0.92, len = 2;
    if (sc.cast.length === 2) {
      a.partner = b;
      b.partner = a;
      if (old(a) !== old(b) && r < 0.5 && !(old(a) ? a : b).stick) {
        // The younger bends to touch the feet, the elder's hand goes to his head.
        const y = old(a) ? b : a, o = old(a) ? a : b;
        this.close(sc, 0.66, 0);
        this.do(y, G.pranam);
        this.do(o, G.bless);
        y.step = 1;
        this.to(sc, 1, 2.6);
        return;
      }
      if (a.fem === b.fem && !old(a) && !old(b)) {
        if (r < (a.fem ? 0.05 : 0.55)) (g = G.shake), (gap = 0.8), (len = 2.1);
        else if (r < (a.fem ? 0.5 : 0.85)) (g = G.hug), (gap = 0.29), (len = 2.7);
      }
      this.close(sc, gap, g === G.hug ? 0.09 : g === G.shake ? 0.09 : 0);
    }
    for (const p of sc.cast) this.do(p, g);
    if (g === G.namaste) this.say('greet', a);
    this.to(sc, 1, len);
  }

  /** Two people step up to `gap` m of each other, each `aside` m to his left of the line between. */
  private close(sc: Scene, gap: number, aside: number) {
    const [a, b] = sc.cast, mx = (a.x + b.x) / 2, mz = (a.z + b.z) / 2, dx = b.x - a.x, dz = b.z - a.z, l = Math.hypot(dx, dz) || 1, ux = dx / l, uz = dz / l, ya = Math.atan2(ux, uz);
    this.send(a, mx - (ux * gap) / 2 + uz * aside, mz - (uz * gap) / 2 - ux * aside, ya);
    this.send(b, mx + (ux * gap) / 2 - uz * aside, mz + (uz * gap) / 2 + ux * aside, wrap(ya + Math.PI));
  }

  private apart(sc: Scene) {
    for (let i = 0; i < sc.cast.length; i++) {
      sc.cast[i].partner = null;
      this.stand(sc, i, sc.cast[i]);
    }
  }

  /** Part 0 keeps the shop. How much? Too much; half; he turns to go, is called back; money, namaste. */
  private bargain(sc: Scene) {
    const [v, b] = sc.cast;
    const on = (stage: number, len: number, gv: number, gb: number) => {
      this.do(v, gv);
      this.do(b, gb);
      this.to(sc, stage, len);
    };
    if (sc.stage === 0) {
      this.face(v, b);
      if (this.there(sc)) on(1, 2.6, G.nod, G.point), this.face(b, null), this.lookTo(b, sc.x - sc.vx * 2, sc.y + 0.9, sc.z - sc.vz * 2);
      else if (sc.t > 9) this.end(sc, false);
      return;
    }
    if (sc.t < sc.len) return;
    const mid = sc.id % 3;
    switch (sc.stage) {
      case 1:
        this.face(b, v);
        this.say('bargain', v);
        return on(2, this.rnd(2.5, 4), G.tell2, G.folded);
      case 2:
        return on(3, this.rnd(1.8, 2.6), G.hips, G.no);
      case 3:
        return on(4, this.rnd(2.5, 3.5), G.tell, G.wobble);
      case 4:
        this.say('bargain', b);
        return on(mid ? 5 : 7, this.rnd(2, 3), G.no, G.tell);
      case 5:
        // Two steps away with his back turned.
        this.send(b, b.goX + sc.ux * 1.1 * (sc.id & 1 ? 1 : -1), b.goZ + sc.uz * 1.1 * (sc.id & 1 ? 1 : -1), Math.atan2(sc.ux * (sc.id & 1 ? 1 : -1), sc.uz * (sc.id & 1 ? 1 : -1)));
        this.face(b, null);
        this.say('bargain', v);
        return on(6, 2.4, G.wave, 0);
      case 6:
        this.stand(sc, 1, b);
        this.face(b, v);
        return on(7, 2.2, G.tell2, G.nod);
      case 7:
        // Money one way, a packet the other: the two hands meet over nothing but air and the note in between.
        v.partner = b;
        b.partner = v;
        return on(8, 1.9, G.take, G.take);
      case 8:
        v.partner = b.partner = null;
        return on(9, 1.5, G.namaste, G.nod);
      default:
        this.end(sc, true);
    }
  }

  /** Waiting for a bus: a look down the road, at the watch, at the phone, from one leg to the other. */
  private bus(sc: Scene) {
    if (sc.stage === 0) {
      if (sc.t > 0.4) this.to(sc, 1, this.rnd(35, 90));
      return;
    }
    // The near side's traffic comes from here (they keep left).
    const from = sc.lat >= 0 ? -1 : 1;
    for (const p of sc.cast) {
      if (!p.set || p.stepT < p.hold) continue;
      p.stepT = 0;
      p.hold = this.rnd(2, 6);
      const r = this.rnd();
      if (r < 0.42) {
        this.lookTo(p, p.x + sc.ux * from * 30 + sc.vx * 3, p.y + 1.4, p.z + sc.uz * from * 30 + sc.vz * 3);
        this.do(p, r < 0.1 ? G.hips : 0);
      } else if (r < 0.52 && !p.stick) this.do(p, G.watch, 2.2), (p.gaze = 0);
      else if (r < (p.trait & TRAIT.phone ? 0.85 : 0.64) && p.age !== 'old') this.do(p, G.text), (p.gaze = 0), (p.hold = this.rnd(5, 14));
      else {
        this.do(p, this.one(Social.REST));
        p.gaze = 0;
      }
    }
    if (sc.t > sc.len) this.end(sc, true);
  }

  private photo(sc: Scene) {
    const l = sc.cast;
    if (sc.stage === 0) {
      if (this.there(sc)) this.to(sc, 1, this.rnd(6, 11));
      else if (sc.t > 11) this.end(sc, false);
      return;
    }
    if (sc.stage === 1) {
      // Closer, a bit to the left; say cheese.
      const wave = sc.t < 2.2 && sc.t > 0.6;
      this.do(l[0], wave ? G.wave : G.film);
      this.face(l[0], l[1 + (l.length > 2 ? 1 : 0)]);
      for (let i = 1; i < l.length; i++) {
        this.face(l[i], l[0]);
        if (l[i].g === 0) this.do(l[i], (sc.id + i) % 3 === 0 ? G.pose : (sc.id + i) % 3 === 1 ? G.behind : G.hips);
      }
      if (sc.t > sc.len) this.to(sc, 2, 4);
      return;
    }
    // And all of them want to see it.
    if (sc.t < 0.4) {
      const p = l[0], x = p.goX, z = p.goZ, w = sc.turn > 0 ? 1 : -1;
      this.do(p, G.text);
      p.gaze = 0;
      for (let i = 1; i < l.length; i++) {
        const a = ((i - 1) / Math.max(1, l.length - 2) - 0.5) * 1.9, gx = -sc.ux * w * Math.cos(a) + sc.vx * Math.sin(a), gz = -sc.uz * w * Math.cos(a) + sc.vz * Math.sin(a);
        this.send(l[i], x + gx * 0.62, z + gz * 0.62, Math.atan2(-gx, -gz));
        this.lookTo(l[i], x + gx * 0.28, p.y + 1.17, z + gz * 0.28);
        this.do(l[i], 0);
      }
    } else if (sc.t > sc.len + 2) this.end(sc, true);
  }

  private selfie(sc: Scene) {
    const [p, q] = sc.cast;
    if (sc.stage === 0) {
      if (this.there(sc)) this.to(sc, 1, this.rnd(6, 12));
      else if (sc.t > 9) this.end(sc, false);
      return;
    }
    if (sc.stage === 1) {
      this.do(p, sc.t % 5 > 3.9 ? G.text : G.selfie);
      const s = Math.sin(p.yaw), k = Math.cos(p.yaw), hx = p.x + s * 0.42 - k * 0.15, hz = p.z + k * 0.42 + s * 0.15;
      if (p.g === G.text) p.gaze = 0;
      else this.lookTo(p, hx, p.y + 1.66 * p.size, hz);
      if (q) {
        this.lookTo(q, hx, p.y + (p.g === G.text ? 1.2 : 1.66) * p.size, hz);
        this.do(q, G.pose);
      }
      if (sc.t > sc.len) this.to(sc, 2, 3);
      return;
    }
    this.do(p, G.text);
    p.gaze = 0;
    if (q) this.do(q, sc.t < 1.5 ? G.laugh : 0), this.lookTo(q, p.x + Math.sin(p.yaw) * 0.27, p.y + 1.15, p.z + Math.cos(p.yaw) * 0.27);
    if (sc.t > sc.len) this.end(sc, true);
  }

  private sit(sc: Scene, dt: number) {
    const l = sc.cast;
    if (sc.stage === 0) {
      if (this.there(sc)) this.to(sc, 1, this.rnd(25, 80));
      else if (sc.t > 9) this.end(sc, false);
      return;
    }
    if (l.length > 1) this.talk(sc, dt, [G.kerb], [G.kerb]);
    for (const p of l) if (p.g !== G.kerb) this.do(p, G.kerb);
    if (sc.t > sc.len) this.end(sc, true);
  }

  /** Arm out for an auto; one that comes by empty pulls up; where to, how much; in. */
  private hail(sc: Scene) {
    const p = sc.cast[0], c = this.crowd, from = sc.lat >= 0 ? -1 : 1;
    if (sc.stage === 0) {
      if (this.there(sc)) this.to(sc, 1, this.rnd(28, 60));
      else if (sc.t > 9) this.end(sc, false);
      return;
    }
    let v = sc.veh;
    if (sc.stage === 1) {
      this.lookTo(p, p.x + sc.ux * from * 25 + sc.vx * 3, p.y + 1.3, p.z + sc.uz * from * 25 + sc.vz * 3);
      let came = false;
      for (const a of c.cars) {
        if (a.kind !== 'auto' && a.kind !== 'erick') continue;
        const dx = a.x - p.x, dz = a.z - p.z, up = (dx * sc.ux + dz * sc.uz) * from, off = dx * sc.vx + dz * sc.vz;
        // On this side of the road, coming towards us, and near enough to have seen him but not too near to stop.
        if (up < 5 || up > 30 || off < 0 || off > 5.4 || Math.sin(a.yaw) * sc.ux * -from + Math.cos(a.yaw) * sc.uz * -from < 0.8) continue;
        came = true;
        const sp = a.speed ?? 0;
        if (up < (sp * sp) / 5 + 4 || a.stun === undefined || a.stun > 0 || (this.rnd() > 0.5 && up > 9)) continue;
        sc.veh = a;
        this.to(sc, 2, 9);
        return;
      }
      this.do(p, came || sc.t % 6 < 2.5 ? G.hail : sc.t % 6 < 4 ? 0 : G.hips);
      if (sc.t > sc.len) this.end(sc, true);
      return;
    }
    if (!v || c.cars.indexOf(v) < 0) {
      this.end(sc, false);
      return;
    }
    const along = (v.x - p.x) * sc.ux * from + (v.z - p.z) * sc.uz * from, d = Math.hypot(v.x - p.x, v.z - p.z);
    this.lookTo(p, v.x, p.y + 1.15, v.z);
    if (sc.stage === 2) {
      // It rolls up to him.
      this.do(p, along > 3 ? G.hail : 0);
      const sp = v.speed ?? 0;
      if (along < (sp * sp) / 4.4 + 0.9) v.stun = 0.5;
      if (sp < 0.25 && Math.abs(along) < 3.4) {
        this.to(sc, 3, this.rnd(3.5, 6));
        this.say('hail', p);
        // Level with the driver, up to the side of it, to bend down to him.
        const off = Math.max(0, (v.x - p.x) * sc.vx + (v.z - p.z) * sc.vz - v.half[0] - 0.42), go = along * from - 0.3 * from;
        this.send(p, p.x + sc.ux * go + sc.vx * off, p.z + sc.uz * go + sc.vz * off, Math.atan2(sc.vx, sc.vz));
        if (off > 0.5) p.goY = sc.y + 0.03;
      } else if (sc.t > sc.len || along < -4 || d > 34) {
        sc.veh = null;
        this.to(sc, 1, 15);
      }
      return;
    }
    v.stun = 0.5;
    if (sc.stage === 3) {
      if (p.set) this.do(p, sc.t % 3 < 1.6 ? G.lean : G.leanTell);
      if (sc.t < sc.len) return;
      if (sc.id % 4 === 0) {
        // Too dear. It drives off, and he looks for the next.
        v.stun = 0;
        sc.veh = null;
        this.do(p, G.no, 1.6);
        this.to(sc, 1, 18);
        return;
      }
      this.do(p, 0);
      this.to(sc, 4, 2.6);
      this.send(p, p.x + sc.vx * Math.max(0, d - v.half[0] - 0.12), p.z + sc.vz * Math.max(0, d - v.half[0] - 0.12), p.goYaw);
      p.goY = sc.y + 0.1;
      return;
    }
    // Into the back of it (gone from sight as he ducks in), and it is off.
    if (p.set || sc.t > 1.6) {
      this.do(p, G.lean);
      if (p.fadeDir === 0) p.fadeDir = -1;
      sc.over = true;
      this.count.done.hail = (this.count.done.hail ?? 0) + 1;
      this.count.done.ride = (this.count.done.ride ?? 0) + 1;
      p.scene = null;
      p.role = 3;
    }
  }

  /** A tea stall or a golgappa cart: order, wait, take it, drink it with the others, throw the cup away, go. */
  private stall(sc: Scene) {
    const c = this.crowd, f = sc.spot, v = sc.veh, L = f ? STALL : CART, x0 = f ? f.x : v!.x, z0 = f ? f.z : v!.z, yaw = f ? f.yaw : v!.yaw, s = Math.sin(yaw), k = Math.cos(yaw);
    if (Math.hypot(x0 - c.car.x, z0 - c.car.z) > FAR + 25 || (v && (c.cars.indexOf(v) < 0 || (x0 - sc.x) ** 2 + (z0 - sc.z) ** 2 > 0.3 || Math.abs(v.speed ?? 0) > 0.3))) {
      this.end(sc, !v);
      return;
    }
    const wx = (a: number, b: number) => x0 + a * k + b * s, wz = (a: number, b: number) => z0 - a * s + b * k;
    const man = f ? sc.cast[0] : null, first = f ? 1 : 0;
    if (f && !man) return this.end(sc, false);
    let giving = 0, waiting = 0;
    for (let i = sc.cast.length - 1; i >= first; i--) {
      const p = sc.cast[i], at = p.part;
      const go = (a: number, b: number, w: number) => this.send(p, wx(a, b), wz(a, b), yaw + w);
      const seat = L.seats[at];
      switch (p.step) {
        case 0:
          // To the counter, if there is room there; else he stands by.
          if (!p.set) {
            if (p.stepT > 12) this.off(sc, p);
            break;
          }
          if (p.hold < 0) {
            const o = L.order.findIndex((_, n) => !sc.cast.some((q) => q !== p && q !== man && q.angry === n + 10));
            if (o < 0) {
              if (p.stepT > 4) this.do(p, G.folded);
              break;
            }
            p.angry = o + 10;
            p.hold = 1;
            const [a, b] = L.order[o];
            go(a, b, f ? Math.PI : -Math.PI / 2);
            break;
          }
          p.step = 1;
          p.stepT = 0;
          p.hold = this.rnd(1.6, 3);
          this.do(p, this.rnd() < 0.5 ? G.point : G.tell);
          this.gazeServer(p, man, wx(L.server[0], L.server[1]), wz(L.server[0], L.server[1]));
          if (i === sc.cast.length - 1) this.say('chai', p);
          break;
        case 1:
          if (p.stepT < p.hold) break;
          p.step = 2;
          p.stepT = 0;
          p.hold = this.rnd(3, 7);
          this.do(p, p.fem ? 0 : this.one([0, G.folded, G.behind]));
          break;
        case 2:
          waiting++;
          if (p.stepT < p.hold || giving) break;
          p.step = 3;
          p.stepT = 0;
          this.do(p, G.take);
          break;
        case 3:
          giving++;
          p.handX = wx(L.counter[0] + (f ? (p.angry === 10 ? -0.2 : 0.2) : 0), L.counter[2]);
          p.handY = p.y + L.counter[1];
          p.handZ = wz(L.counter[0] + (f ? (p.angry === 10 ? -0.2 : 0.2) : 0), L.counter[2]);
          if (p.stepT < 1.3) break;
          p.cup = f ? 1 : 2;
          p.step = 4;
          p.stepT = 0;
          p.angry = 0;
          this.do(p, f ? G.cup : G.eat);
          go(seat[0], seat[1], seat[2]);
          p.hold = this.rnd(14, 34);
          break;
        case 4: {
          if (!p.set) {
            p.gaze = 0;
            break;
          }
          const sits = !!seat[3];
          // A sip, a word to whoever is next to him, a look at the street.
          if (f) this.do(p, p.stepT % 5.2 < 3 ? (sits ? G.sitSip : G.sip) : sits ? G.sitCup : G.cup);
          const mate = sc.cast[first + ((i - first + 1) % (sc.cast.length - first))];
          if (p.stepT % 9 > 4 && mate !== p) this.face(p, mate);
          else p.gaze = 0;
          if (p.stepT > p.hold) {
            p.step = 5;
            p.stepT = 0;
            this.do(p, G.toss);
          }
          break;
        }
        default:
          if (p.stepT > 0.45 && p.cup) {
            p.cup = 0;
            c.litter(p);
          }
          if (p.stepT > 1) this.off(sc, p);
      }
    }
    if (man) {
      // He pours, hands it over, shouts his wares, wipes the counter.
      const g = giving ? G.take : waiting ? G.pour : 0;
      if (giving) {
        man.handX = wx(L.counter[0], -0.35);
        man.handY = man.y + L.counter[1];
        man.handZ = wz(L.counter[0], -0.35);
      }
      this.do(man, g);
      const to = sc.cast.find((q) => q !== man && q.step > 0 && q.step < 4);
      this.face(man, to ?? null);
    }
    const guests = sc.cast.length - first;
    if (sc.t < 1.2) return;
    sc.t = 0;
    // Someone passing feels like one.
    const h = this.hours, want = h < 7 || h > 22 ? 1 : (h > 7 && h < 11) || h > 16 ? L.seats.length : 3;
    if (guests < Math.min(want, L.seats.length)) this.invite(sc, wx, wz, yaw);
  }

  private gazeServer(p: Ped, man: Ped | null, x: number, z: number) {
    if (man) this.face(p, man);
    else this.lookTo(p, x, p.y + 1.5, z);
  }

  /** The nearest who will have a tea (or golgappas) comes over; out of sight, he is there with it already. */
  private invite(sc: Scene, wx: (a: number, b: number) => number, wz: (a: number, b: number) => number, yaw: number) {
    const c = this.crowd, L = sc.spot ? STALL : CART, first = sc.spot ? 1 : 0;
    let best: Ped | null = null, bd = 13 * 13;
    for (const p of c.peds) {
      if (p.met > 0 || p.age === 'child' || !this.free(p)) continue;
      const dd = (p.x - sc.x) ** 2 + (p.z - sc.z) ** 2;
      if (dd >= bd || (!p.edge.pedestrian && Math.abs(p.lat) < p.edge.halfW - 1.6)) continue;
      // Not over a road.
      const a = c.graph.nearest((p.x + sc.x) / 2, (p.z + sc.z) / 2, 9);
      if (a && !a.edge.pedestrian && a.edge.rank > 0 && a.d < a.edge.halfW - 1.5) continue;
      bd = dd;
      best = p;
    }
    if (!best) return;
    const p = best;
    let at = 0;
    while (at < L.seats.length && ((L.seats[at][3] && !sits(p)) || sc.cast.some((q, i) => i >= first && q.part === at))) at++;
    if (at >= L.seats.length) return;
    this.join(sc, p);
    p.part = at;
    p.hold = -1;
    p.angry = 0;
    const seat = L.seats[at];
    p.goY = (sc.spot ? sc.y + 0.02 : c.floor(wx(seat[0], seat[1]), wz(seat[0], seat[1])));
    // (A place to wait in: off to the side of the seats.)
    this.send(p, wx(seat[0], seat[1] + (seat[3] ? 0.55 : 0)), wz(seat[0], seat[1] + (seat[3] ? 0.55 : 0)), yaw + Math.PI);
  }

  /** One guest leaves; the others stay. */
  private off(sc: Scene, p: Ped) {
    sc.cast.splice(sc.cast.indexOf(p), 1);
    this.count.done.guest = (this.count.done.guest ?? 0) + 1;
    p.angry = 0;
    this.release(p, true);
  }

  /** The constable at a big crossing: one side stopped, the other waved on. */
  private police(sc: Scene) {
    const p = sc.cast[0], c = this.crowd;
    if (!p || Math.hypot(sc.x - c.car.x, sc.z - c.car.z) > FAR + 25) return this.end(sc, true);
    if (p.stepT < p.hold) return;
    p.stepT = 0;
    p.hold = this.rnd(3, 6);
    sc.turn = sc.turn > 0 ? -1 : 1;
    const y = sc.spot!.yaw + sc.turn * 0.7;
    p.goYaw = y;
    const r = this.rnd();
    this.do(p, r < 0.45 ? G.halt : r < 0.9 ? G.onward : G.behind);
    this.lookTo(p, p.x + Math.sin(y + (r < 0.45 ? 0 : 0.8)) * 15, p.y + 1.3, p.z + Math.cos(y + (r < 0.45 ? 0 : 0.8)) * 15);
  }

  private gather(sc: Scene) {
    const c = this.crowd, l = sc.cast;
    if (sc.stage === 0 && l.length < 7) {
      // Two more each time, the nearest ask first; not everyone stops.
      let n = 0;
      for (const p of c.peds) {
        if (n >= 2 || l.length >= 7) break;
        if (p.saw === sc.id || !this.free(p)) continue;
        const d2 = (p.x - sc.px) ** 2 + (p.z - sc.pz) ** 2;
        if (d2 > 24 * 24 || d2 < 4) continue;
        p.saw = sc.id;
        if (this.rnd() < (p.trait & TRAIT.hurry ? 0.7 : 0.35)) continue;
        this.join(sc, p);
        if (!this.ring(sc, p)) {
          l.pop();
          p.scene = null;
          continue;
        }
        n++;
        this.lookTo(p, sc.px, 0.9 + sc.y, sc.pz);
        this.do(p, this.rnd() < 0.4 ? G.shocked : 0, 2);
      }
      if (sc.t > 5) sc.stage = 1;
      if (sc.t > 4.4 && l.length) this.say('crowd', this.one(l));
    }
    for (const p of l) {
      if (!p.set || p.stepT < p.hold) continue;
      p.stepT = 0;
      p.hold = this.rnd(2.5, 6);
      const r = this.rnd(), next = l[(p.part + 1) % l.length];
      p.goYaw = Math.atan2(sc.px - p.x, sc.pz - p.z);
      this.lookTo(p, sc.px, 0.9 + sc.y, sc.pz);
      if (r < 0.26 && p.age === 'adult') this.do(p, G.film);
      else if (r < 0.4) this.do(p, G.point, 2);
      else if (r < 0.5 && p.age === 'adult') this.do(p, G.callTalk);
      else if (r < 0.62) this.do(p, G.shocked, 2.4);
      else if (r < 0.8) this.do(p, p.fem ? G.folded : G.hips);
      else if (next && next !== p) this.face(p, next), this.do(p, G.tell, 2.5);
    }
    if (sc.t > sc.len || (sc.stage === 1 && !l.length)) this.end(sc, true);
    // They leave one after the other.
    else if (sc.t > sc.len - 5 && l.length && this.rnd() < 0.12) this.off(sc, l[0]);
  }

  /** One or two go to somebody on the ground, once the car is out of the way, and help him up. */
  private help(sc: Scene) {
    const v = sc.victim, c = this.crowd, l = sc.cast;
    if (!v || v.removed || (sc.t > sc.len && sc.stage < 3)) return this.end(sc, false);
    const x = v.x, z = v.z, clear = Math.hypot(c.car.x - x, c.car.z - z) > 6 || c.car.speed < 1.5, gang = c.gangNear?.(x, z), bad = !clear || (gang && Math.hypot(gang.x - x, gang.z - z) < 25) || c.traffic(x, z);
    if (sc.stage === 0) {
      if (!v.landed || v.down <= 0 || Math.hypot(v.vx, v.vz) > 0.2) {
        if (v.landed && v.down <= 0) this.end(sc, false);
        return;
      }
      if (sc.t < 1.4 || bad) return;
      let best: Ped | null = null, bd = 15 * 15;
      for (const p of c.peds) {
        if (p === v || p.age === 'child' || p.stick) continue;
        const from = p.scene?.kind === 'gather' ? p.scene : null;
        if (!from && !this.free(p)) continue;
        const d2 = (p.x - x) ** 2 + (p.z - z) ** 2;
        if (d2 < bd) {
          bd = d2;
          best = p;
        }
      }
      if (!best) return;
      const from = best.scene;
      if (from) from.cast.splice(from.cast.indexOf(best), 1), (best.scene = null);
      this.join(sc, best);
      this.say('help', best);
      this.to(sc, 1, 24);
      sc.x = x;
      sc.z = z;
    }
    const p = l[0];
    if (!p) return this.end(sc, false);
    if (bad && sc.stage < 3) return this.end(sc, false);
    if (sc.stage === 1) {
      // Beside his chest, on the side he comes from.
      const a = Math.atan2(p.x - x, p.z - z);
      this.send(p, x + Math.sin(a) * 0.62, z + Math.cos(a) * 0.62, a + Math.PI);
      p.goY = v.gy;
      p.partner = v;
      this.lookTo(p, x, v.gy + 0.4, z);
      if (!p.set) return;
      this.do(p, G.help);
      this.to(sc, 2, 20);
      // With a hand to hold on to they are up sooner (not the ones the gangs hurt: they need their time).
      if (!v.wound) v.down = Math.min(v.down, 2.9);
      return;
    }
    if (sc.stage === 2) {
      if (v.down > 0) {
        this.lookTo(p, x, v.hipY + 0.4, z);
        // Up with him.
        if (v.down < 0.9) this.do(p, G.helpUp);
        return;
      }
      // All right? Nothing broken?
      v.idle = 3.2;
      p.partner = null;
      this.face(p, v);
      this.do(p, G.tell2);
      this.to(sc, 3, 3);
      return;
    }
    if (sc.t > sc.len) this.end(sc, true);
  }

  /** A line from somebody near a player who isn't roaring past; seldom, so that a street isn't a radio play. */
  private say(ev: 'greet' | 'bargain' | 'chai' | 'hail' | 'crowd' | 'help', p: Ped) {
    const c = this.crowd;
    if (this.hush > 0 || c.car.speed > 6 || (p.x - c.car.x) ** 2 + (p.z - c.car.z) ** 2 > 14 * 14) return;
    this.hush = ev === 'help' || ev === 'crowd' ? 5 : 11 + this.rnd() * 9;
    c.say(ev, p);
  }

  // ---- People on their own ------------------------------------------------------------------------------------

  /** What somebody walking or standing alone does with himself; asked about twice a second. */
  alone(p: Ped, dt: number) {
    if (p.met > 0) p.met -= dt;
    if (p.seen > 0) p.seen -= dt;
    if (p.g) return;
    p.pace = p.trait & TRAIT.hurry ? 1.22 : 1;
    if (p.crossing || p.wait > 0 || p.hurt > 0) return;
    if (p.lead !== null) return this.together(p, p.lead);
    if (p.leads > 0) return;
    const r = this.rnd(), phone = p.trait & TRAIT.phone && !p.stick;
    if (p.idle > 0) {
      p.stand = p.stand === p.stand ? p.stand : this.outward(p);
      if (p.edge.rank < 1 && !p.edge.pedestrian) return;
      if (r < (phone ? 0.3 : 0.04) && p.age !== 'child') this.do(p, G.text, this.rnd(4, 14));
      else if (r < (phone ? 0.4 : 0.05) && p.age !== 'child') this.do(p, G.callTalk, this.rnd(6, 18));
      else if (r > 0.93) this.do(p, p.fem ? G.folded : this.one([G.folded, G.hips, G.behind]), this.rnd(4, 11));
      else if (r > 0.9 && !p.stick && p.age !== 'child') this.do(p, G.watch, 2.3);
      return;
    }
    p.stand = NaN;
    // Talking slows them by about a sixth, typing by a third.
    if (phone && r < 0.03) this.do(p, G.call, this.rnd(12, 40)), (p.pace = 0.84);
    else if (phone && r < 0.06) this.do(p, G.text, this.rnd(5, 16)), (p.pace = 0.7);
    else if (r > 0.996 && !p.stick && p.age !== 'child') this.do(p, G.watch, 1.9);
  }

  /** Two who walk (or stand) together: a word, a look, a nod; more of it while they stand. */
  private together(p: Ped, L: Ped) {
    const r = this.rnd();
    if (r > (p.idle > 0 ? 0.6 : 0.16) || p.age === 'child' || L.g || L.wait > 0) return;
    const [a, b] = r < 0.08 || r > 0.35 ? [p, L] : [L, p], len = this.rnd(2, 4.5);
    this.do(a, a.hand || a.stick ? G.nod : this.rnd() < 0.7 ? G.tell : G.tell2, len);
    this.do(b, G.nod, len);
    this.face(a, b);
    this.face(b, a);
  }

  /** The way someone standing about faces: the street, more or less. */
  private outward(p: Ped) {
    const t = this.crowd.graph.sample(p.edge, p.s, this.crowd.spotAt), side = p.lat >= 0 ? 1 : -1;
    return Math.atan2(-t.dz * side, t.dx * side) + 0.9 * Math.sin(p.slot * 2.3);
  }

  /** Walking past someone coming the other way: a hello between those who know each other. */
  pass(p: Ped, q: Ped) {
    if (p.met > 0 || q.met > 0 || p.g || q.g || p.stick || q.stick || p.age === 'child' || q.age === 'child' || this.rnd() > 0.12) return;
    const g = p.age === 'old' || q.age === 'old' || this.rnd() < 0.5 ? G.namaste : G.wave;
    p.met = q.met = 30;
    this.do(p, g, 1.7);
    this.do(q, g, 1.7);
    p.gaze = q.gaze = 2;
    p.gazeAt = q;
    q.gazeAt = p;
  }

  /** Where a walker should go to get round a scene ahead: metres to the left of where he is heading (0: straight on). */
  steer(p: Ped, wl: number, wr: number) {
    for (const sc of this.scenes) {
      if (sc.edge !== p.edge || !sc.across || (sc.lat * p.lat < 0 && !p.edge.pedestrian)) continue;
      const on = (sc.s - p.s) * p.dir;
      if (on < -sc.along - 0.2 || on > sc.along + 3.4) continue;
      const need = sc.across + 0.6, off = p.lat - sc.lat;
      if (Math.abs(p.latTarget - sc.lat) >= need && Math.abs(off) >= need) continue;
      const side = sc.lat >= 0 ? 1 : -1, e = p.edge, sw = side > 0 ? e.swL : e.swR;
      const lo = e.pedestrian ? -(side > 0 ? wr : wl) : sw <= 0 ? 0.3 : e.halfW + 0.25, hi = side > 0 ? wl : wr, a = Math.abs(sc.lat) - need, b = Math.abs(sc.lat) + need;
      // On the side he is nearer to, if there is room; squeezed a little rather than off the kerb.
      const inner = a >= lo - 0.3, outer = b <= hi + 0.25;
      if (!inner && !outer) continue;
      const to = side * (inner && (!outer || off * side < 0) ? Math.max(a, lo) : Math.min(b, hi));
      return to - p.latTarget || 0.001;
    }
    return 0;
  }
}

/** Long skirts hang through bent knees: only those in trousers sit down. */
const sits = (p: Ped) => p.age === 'adult' && !p.fem && !p.kurta;

/** Who goes with whom in what. */
function suits(kind: KindName, q: Ped, lead: Ped) {
  if (q.trait & TRAIT.hurry && kind !== 'bus' && kind !== 'meet') return false;
  if (q.age === 'child') return kind === 'photo' || (kind === 'chat' && lead.age === 'child');
  if (kind === 'chat') return q.fem === lead.fem || (q.slot + lead.slot) % 3 === 0;
  if (kind === 'sit') return sits(q);
  if (kind === 'selfie') return q.age === 'adult' && lead.age === 'adult';
  return true;
}

/** Whether a point is inside a polygon (x, z pairs), or within `pad` of its corner-to-corner box and it is a small one. */
function inside(pts: readonly number[], x: number, z: number, pad: number) {
  let c = false, x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
  for (let i = 0, n = pts.length, j = n - 2; i < n; j = i, i += 2) {
    const xi = pts[i], zi = pts[i + 1], xj = pts[j], zj = pts[j + 1];
    if (xi < x0) x0 = xi;
    if (xi > x1) x1 = xi;
    if (zi < z0) z0 = zi;
    if (zi > z1) z1 = zi;
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) c = !c;
  }
  return c || (x > x0 - pad && x < x1 + pad && z > z0 - pad && z < z1 + pad && (x1 - x0) * (z1 - z0) < 90000);
}
