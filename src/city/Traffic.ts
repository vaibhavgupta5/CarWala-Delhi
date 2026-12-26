import * as THREE from 'three/webgpu';
import type { Edge, RoadGraph, Sample } from '../world/delhi/RoadGraph';
import type { SimBridge } from '../sim/SimBridge';
import { buildAnimals } from './animals';
import { Herd, newWalk, stepWalk, type Walk } from './herd';
import { buildKinds } from './meshes';
import { Fleet, newDrawn, type Drawn } from './vehicles';
import { NpcBoxes, contactPoint, give, inertiaOf, satBoxes, sweeps, shareHit, type Body2, type HitTaker, type Share } from './contacts';
import { advance, approach, drawnAt, junctionWindow, newPose, speedStep, turnSpeed, uturnAt, wrap, type Idm, type Legs } from './trafficPath';

/** Per-kind behaviour: top speed (m/s), acceleration, braking, how much it weaves. */
const BEHAVIOUR: Record<string, { vmax: number; acc: number; dec: number; weave: number; cap: number }> = {
  car: { vmax: 13, acc: 2.6, dec: 7, weave: 0.4, cap: 18 },
  hatch: { vmax: 13.5, acc: 2.8, dec: 7, weave: 0.6, cap: 18 },
  suv: { vmax: 13, acc: 2.4, dec: 6.5, weave: 0.4, cap: 10 },
  mpv: { vmax: 12.5, acc: 2.2, dec: 6.5, weave: 0.35, cap: 8 },
  van: { vmax: 11, acc: 1.8, dec: 6, weave: 0.7, cap: 10 },
  taxi: { vmax: 13, acc: 2.6, dec: 7, weave: 0.5, cap: 8 },
  auto: { vmax: 10, acc: 2.0, dec: 6, weave: 1.0, cap: 30 },
  erick: { vmax: 5.5, acc: 1.2, dec: 4, weave: 0.6, cap: 22 },
  bus: { vmax: 10, acc: 1.2, dec: 5, weave: 0.2, cap: 8 },
  tempo: { vmax: 9, acc: 1.6, dec: 5, weave: 0.4, cap: 10 },
  bike: { vmax: 14, acc: 3.2, dec: 8, weave: 1.6, cap: 40 },
  cyclerick: { vmax: 3.2, acc: 0.8, dec: 3, weave: 0.4, cap: 20 },
  thela: { vmax: 1.2, acc: 0.6, dec: 2, weave: 0.2, cap: 12 },
  cow: { vmax: 0.35, acc: 0.3, dec: 1, weave: 0, cap: 10 },
  dog: { vmax: 1.4, acc: 1, dec: 3, weave: 0.3, cap: 10 },
  /** Golgappa cart parked at the kerb: never moves. */
  chaat: { vmax: 0, acc: 0, dec: 5, weave: 0, cap: 8 },
};

/**
 * Mass with driver and typical load (kg). Kinds lighter than LIGHT_KG are not
 * physics walls: the game resolves their hits itself as a momentum exchange,
 * so a bike or a cart gets thrown and the car only loses its share of speed.
 */
const MASS: Record<string, number> = {
  car: 1150, hatch: 980, suv: 1750, mpv: 1800, van: 920, taxi: 1150, bus: 12000, tempo: 1900,
  auto: 520, erick: 560, bike: 190, cyclerick: 190, thela: 260, chaat: 220, cow: 380, dog: 22,
};
const LIGHT_KG = 700;
/** Kinds that fall onto their side when hit hard enough, and the Δv (m/s) that does it. */
const TIPS: Record<string, number> = { bike: 1.8, cyclerick: 2.2, thela: 3, chaat: 3, auto: 6.5, erick: 5.5, cow: 5, dog: 2 };
const G = 9.81;
/** Rolling resistance of a vehicle being pushed along, brakes off (g); a bus holds its ground. */
const roll = (m: number) => (m > 5000 ? 0.06 : 0.02);
/** Animals wander, stand about, ignore junction etiquette and never honk. */
const ANIMAL = new Set(['cow', 'dog']);
/** Allowed on pedestrianised streets. */
const PED_OK = new Set(['cyclerick', 'thela', 'erick', 'cow', 'dog']);
/** Can be a rough driver. */
const MEAN_KINDS = new Set(['car', 'hatch', 'suv', 'mpv', 'van', 'taxi', 'auto', 'bike', 'tempo']);
/** Share of those that drive rough (speeding, weaving, tailgating, jumping junctions). */
const MEAN_SHARE = 0.22;
/** Have a driver's door to open in a row. */
const DOOR_KINDS = new Set(['car', 'hatch', 'suv', 'mpv', 'van', 'taxi']);
/** Have hazard lamps. */
const HAZARD_KINDS = new Set(['car', 'hatch', 'suv', 'mpv', 'van', 'taxi', 'tempo', 'bus', 'auto', 'erick']);
/** Drivers who get out and argue. */
const FIGHT_KINDS = new Set(['car', 'hatch', 'suv', 'mpv', 'van', 'taxi', 'tempo', 'bus', 'auto', 'erick', 'bike']);
/** Lateral grip for turns (m/s²). */
const TURN_G: Record<string, number> = { bus: 1.6, tempo: 2.0, erick: 1.8, cyclerick: 1.2, bike: 3.6 };

/** Which kinds use which roads, with weights. */
const MIX_CACHE = new Map<string, [string, number][]>();
function mixFor(e: Edge): [string, number][] {
  const key = e.pedestrian ? 'p' : e.cls === 'motorway' ? 'm' : `r${Math.min(3, e.rank)}`;
  let m = MIX_CACHE.get(key);
  if (!m) MIX_CACHE.set(key, (m = splitCars(baseMix(e))));
  return m;
}

/** "car" in the road mixes is shared out between sedans, hatches, SUVs and vans. */
function splitCars(mix: [string, number][]): [string, number][] {
  return mix.flatMap(([k, w]): [string, number][] =>
    k === 'car' ? [['car', w * 0.28], ['hatch', w * 0.36], ['suv', w * 0.14], ['mpv', w * 0.1], ['van', w * 0.12]] : [[k, w]]);
}

function baseMix(e: Edge): [string, number][] {
  if (e.pedestrian) return [['cyclerick', 4], ['thela', 3], ['erick', 2], ['cow', 0.6], ['dog', 1], ['chaat', 0.8]];
  // Expressways: motor traffic only, no carts and no cattle.
  if (e.cls === 'motorway') return [['car', 8], ['bike', 2], ['taxi', 1.6], ['bus', 1.1], ['tempo', 1.6], ['auto', 0.5]];
  if (e.rank <= 1) return [['bike', 4], ['erick', 3], ['cyclerick', 2.5], ['thela', 1.6], ['auto', 1.5], ['car', 1.5], ['cow', 0.7], ['tempo', 0.5], ['dog', 0.8], ['chaat', 0.6]];
  if (e.rank === 2) return [['car', 4], ['bike', 4], ['auto', 3], ['erick', 1.5], ['cyclerick', 1], ['tempo', 1], ['cow', 0.4], ['thela', 0.5], ['taxi', 0.5], ['dog', 0.4], ['chaat', 0.3]];
  return [['car', 6], ['bike', 4], ['auto', 3], ['bus', 0.8], ['tempo', 1], ['taxi', 0.6], ['erick', 0.6], ['cow', 0.25], ['dog', 0.15]];
}

/** A junction being crossed: the first vehicle in, and any following it from the same road. */
interface Hold {
  a: Agent;
  from: Edge;
  dir: number;
  t: number;
  n: number;
}

export interface Agent {
  id: number;
  kind: string;
  slot: number;
  /** Animals only: the walk their model is posed from. */
  walk: Walk | null;
  /** What drawing remembers of it (see vehicles.ts). */
  draw: Drawn;
  half: [number, number, number];
  color: number;
  /** The map whose roads it drives, and where that map sits (its coordinates + off = the game's). */
  g: RoadGraph;
  offX: number;
  offZ: number;
  /** Route: the road it came from, the one it is on (s along it, travelling dir), the one it takes next. */
  edge: Edge;
  s: number;
  dir: 1 | -1;
  prev: Edge | null;
  prevDir: 1 | -1;
  next: Edge | null;
  nextDir: 1 | -1;
  /** How the current road ends: 0 a junction onto `next`, 1 a U-turn, 2 a seam into the next map. */
  endKind: 0 | 1 | 2;
  /** Smoothing window at the start and end of this road (m), and the speed for the turn at its end. */
  r0: number;
  r1: number;
  vTurn: number;
  /** Lane on the next road (so the car lines up through the turn). */
  nextHome: number;
  /** Offset from the centre line, left of travel (m), its rate, where it is heading and its usual lane. */
  lat: number;
  latV: number;
  latTarget: number;
  latHome: number;
  speed: number;
  vmax: number;
  idm: Idm;
  /** Drawn pose. */
  x: number;
  y: number;
  z: number;
  yaw: number;
  /** Drawn pose minus the route's pose: picked up when the route jumps (a rejoin, a hop), driven out over a few metres. */
  cx: number;
  cz: number;
  cyaw: number;
  /** Shortening and curvature of the drawn line here, so the car keeps its speed round corners. */
  k: number;
  curv: number;
  blocked: number;
  stun: number;
  honkCd: number;
  nearCd: number;
  simId: number;
  /** Removed (or to be removed once out of sight). */
  gone?: boolean;
  hold: Hold | null;
  holdNode: number;
  /** Seconds this cow keeps standing still. */
  idle: number;
  /** (Animals) how long a car has stood waiting right next to it (s). */
  crowded: number;
  /** >0: knocked off its path by a hit, sliding and spinning (seconds left before it may recover). */
  knock: number;
  kvx: number;
  kvz: number;
  /** Yaw rate while knocked, rad/s. */
  kspin: number;
  /** Roll onto its side (rad) and where it is heading. */
  tip: number;
  tipTo: number;
  /** Seconds since the player last hit it (stops double-counting a contact). */
  hitAge: number;
  /** Seconds left of being pushed along by the player's car (its brakes give). */
  lean: number;
  /** Rough driver: speeds, weaves, tailgates, jumps junctions, sometimes crashes. */
  mean: boolean;
  /** Going through the next junction whoever holds it. */
  jump: boolean;
  /** Seconds of not seeing what is ahead (a crash about to happen), and what it won't see. */
  blind: number;
  blindOn: Agent | null;
  blindPlayer: boolean;
  /** U-turn: angle so far (−1 = not turning), radius, start point, heading and lane. */
  ut: number;
  utR: number;
  utX: number;
  utY: number;
  utZ: number;
  utFx: number;
  utFz: number;
  utLat: number;
  /** Crashed: stopped with hazards for this long once it comes to rest. */
  crashed: boolean;
  wreck: number;
  /** Road rage: seconds left of the row (stopped, hazards, door open); waiting to start; with whom. */
  rage: number;
  ragePending: boolean;
  foe: Agent | null;
  ragePlayer: boolean;
  /** Next visibility check, and the last answer. */
  visT: number;
  seen: boolean;
  bumpCd: number;
  /** What it is waiting behind (agent id, −1 the player, 0 nothing), for how long, and seconds of squeezing past it. */
  lead: number;
  waitT: number;
  /** Metres still to go over a level crossing's tracks (0 or less: not on any). */
  overTracks: number;
  ghost: number;
  /** Seconds waiting behind an obstacle for oncoming traffic (the longer, the pushier). */
  obsWait: number;
  /**
   * Backing up: 0 no, 1 for `revOpp` in a head-on jam, 2 behind someone backing up, 3 aside,
   * waiting for it to pass, 4 a little, to give the stuck one ahead room to pull out.
   */
  rev: 0 | 1 | 2 | 3 | 4;
  revOpp: number;
  revT: number;
  /** Seconds face to face with something it can't get past. */
  jamT: number;
}

/** What the traffic needs to know about the player's car each frame. */
export interface PlayerBody {
  vx: number;
  vz: number;
  /** Half width and half length (m). */
  hw: number;
  hl: number;
  mass: number;
  /** What the engine is pushing with along the car's heading (N; negative in reverse). */
  push?: number;
}

/** A car driven by something else (a race rival): where it is and how it moves (m/s, world). */
export interface OtherBody {
  x: number;
  z: number;
  yaw: number;
  vx: number;
  vz: number;
  hw: number;
  hl: number;
}

export interface TrafficEvents {
  honk(kind: string, x: number, z: number): void;
  bark(ev: 'hit' | 'nearMiss' | 'honkedAt' | 'blocking' | 'cowHit' | 'dogHit' | 'thelaHit' | 'chaatHit', kind: string, x: number, z: number): void;
  nearMiss(a: Agent): void;
  thelaChase(x: number, z: number): void;
  /** The game resolved a hit on something light: an impulse (N·s) on the car at a point, and the car's Δv. */
  carImpulse(ix: number, iz: number, px: number, pz: number, dv: number): void;
  /** Two vehicles (or one and a wall) crashed here at this closing speed (m/s). */
  crash?(x: number, z: number, dv: number): void;
}

/** How far past the booms of a level crossing traffic must not appear (m). */
export const PAST_BOOM = 6;

/** A barrier over a road (a level crossing, a toll plaza). Its owner opens and shuts it; traffic obeys. */
export interface RoadGate {
  edge: number;
  /** Where vehicles stop (m along the road), and the direction of travel it is for. */
  s: number;
  dir: 1 | -1;
  shut: boolean;
  /** Fastest anyone goes through (m/s). */
  vmax: number;
  /** Tracks past the line to keep clear: nobody drives onto them without room to get off (m; 0: none). */
  beyond: number;
  /** The roads those tracks lie on (often others than the gate's own): nothing appears between s0 and s1 (PAST_BOOM outside the booms). A link between the carriageways is not for turning back over them. */
  tracks?: { edge: number; s0: number; s1: number; link?: boolean }[];
  /** Lanes between toll booths: offsets left of the centre line in travel direction. */
  lanes: number[] | null;
}

/** A map traffic can drive into across a seam: its roads, and where it sits. */
export interface NeighbourMap {
  graph: RoadGraph;
  frame: { x: number; z: number };
}

/** Spawn ring round the player (m); closer only while filling an empty city. */
const SPAWN_MIN = 70;
const SPAWN_MAX = 270;
const FILL_MIN = 25;
/** Drawn in full within NEAR (m), simpler within MID, then as a few hundred triangles; shadows within SHADOW_FAR, and from this far outside the picture. */
const NEAR = 30, MID = 80, SHADOW_FAR = 60, SHADOW_REACH = 8;
/** Out of sight and this far: removed. */
const DESPAWN = 290;
/** In view but past this, a vehicle is a few hazy pixels: it may appear or go there. */
const FAR_HIDE = 235;
const PHYS_IN = 38;
const PHYS_OUT = 46;
/** How long a row lasts (s), and the least time between two. */
const RAGE_T = 22;
const RAGE_GAP = 45;
const SPAWN_CELL = 64;

/** Least smoothing window (m): rounds the corners inside a road even where no junction sets one. */
const minWindow = (e: Edge) => Math.min(2.5, 0.45 * e.len);
const skey = (x: number, z: number) => (Math.floor(x / SPAWN_CELL) + 2048) * 4096 + (Math.floor(z / SPAWN_CELL) + 2048);

/**
 * Delhi traffic on the road graph: kinematic agents that keep left loosely,
 * follow and squeeze past each other, take junctions one road at a time, honk
 * when held up, make way when honked at, and stop dead for cows. Agents near
 * the player get physics boxes so they can be hit.
 *
 * Motion: each vehicle follows its road's centre line smoothed over a window (curves through
 * junctions, no corners), at a lane offset that changes at a speed-limited rate, with speed from
 * the Intelligent Driver Model (smooth approach to queues, junctions and turns). Anything that
 * moves it off that line (a rejoin after a knock, a shove) is kept as an offset it drives out.
 * Vehicles appear and go only out of the camera's sight (behind it, behind buildings or past
 * FAR_HIDE), and carry on into the neighbouring map across a seam.
 */
export class Traffic implements HitTaker {
  readonly root = new THREE.Group();
  agents: Agent[] = [];
  density = 1;
  /** Set by the game before update(). */
  player: PlayerBody = { vx: 0, vz: 0, hw: 0.85, hl: 2.0, mass: 1100 };
  /**
   * Other cars on the road the traffic must not drive into (race rivals). Their owner adds an entry per
   * car, keeps it up to date and takes it out again; never replace the whole list (owners share it).
   */
  readonly others: OtherBody[] = [];
  /**
   * A row after a crash: where the drivers stand (beside their doors, facing each other or the
   * player's car). Set by the game to start the fight; the cars wait with hazards for RAGE_T s.
   */
  onRoadRage: ((spots: { x: number; z: number; yaw: number }[]) => void) | null = null;
  /** The map across the seam being approached, if loaded (set by the game). */
  neighbour: (() => NeighbourMap | null) | null = null;
  /** A pole, lamp or tree within `pad` of a point (set by the game): a sliding vehicle stops on it. */
  posts: ((x: number, z: number, pad: number) => boolean) | null = null;
  private kinds: Record<string, { half: [number, number, number]; colors: number[] }>;
  /** Slots nobody uses, per kind. */
  private free: Record<string, number[]> = {};
  private herds: Record<string, Herd> = {};
  private fleet: Fleet;
  private nextId = 1;
  private holds = new WeakMap<RoadGraph, Map<number, Hold>>();
  private widths = new WeakMap<RoadGraph, Float32Array>();
  private nodeRs = new WeakMap<RoadGraph, Float32Array>();
  private spawnIdx = new WeakMap<RoadGraph, Map<number, number[]>>();
  private tmp: Sample = { x: 0, y: 0, z: 0, dx: 0, dz: 0 };
  private tmp2: Sample = { x: 0, y: 0, z: 0, dx: 0, dz: 0 };
  private pose = newPose();
  /** Curvature of the last pathPose (rad/m). */
  private curv = 0;
  private legs: Legs = { l0: null, d0: 1, l1: null as unknown as Edge, d1: 1, l2: null, d2: 1 };
  private m4 = new THREE.Matrix4();
  private q = new THREE.Quaternion();
  private v = new THREE.Vector3();
  private one = new THREE.Vector3(1, 1, 1);
  private up = new THREE.Vector3(0, 1, 0);
  private fwd = new THREE.Vector3(0, 0, 1);
  private q2 = new THREE.Quaternion();
  private boxes: NpcBoxes;
  /** The camera's view (last frame's) and position, for spawning out of sight. */
  private view = new THREE.Frustum();
  private viewM = new THREE.Matrix4();
  private sphere = new THREE.Sphere(new THREE.Vector3(), 3);
  private hasView = false;
  private cam: THREE.Camera | null = null;
  /** The camera pose and view all this was last placed for; `moved`: something has moved since; `placedAt`: in which frame; `still`: nothing had moved. */
  private drawnFrom = new THREE.Matrix4();
  private eye = new THREE.Vector3();
  private drawView = new THREE.Frustum();
  private moved = true;
  private placedAt: unknown = -1;
  private still = false;
  private camX = 0;
  private camZ = 0;
  private time = 0;
  /** Seconds left in which vehicles may appear in view (an empty city filling up after a teleport). */
  private fill = 2.5;
  private crashCd = 12;
  private rageCd = 15;
  private nb: NeighbourMap | null = null;
  private byId = new Map<number, Agent>();
  private pX = 0;
  private pZ = 0;
  private pYaw = 0;
  private frame = 0;

  constructor(private graph: RoadGraph, private sim: SimBridge, readonly events: TrafficEvents) {
    this.boxes = new NpcBoxes(sim);
    this.kinds = { ...buildKinds() };
    const caps: Record<string, number> = {};
    for (const k of Object.keys(this.kinds)) caps[k] = BEHAVIOUR[k].cap;
    this.fleet = new Fleet(caps, { taxi: 'car' });
    this.root.add(this.fleet.root);
    for (const m of Object.values(buildAnimals())) {
      this.kinds[m.name] = m;
      this.herds[m.name] = new Herd(m.name as 'cow' | 'dog', m, BEHAVIOUR[m.name].cap, this.root);
    }
    for (const name of Object.keys(this.kinds)) this.free[name] = Array.from({ length: BEHAVIOUR[name].cap }, (_, i) => BEHAVIOUR[name].cap - 1 - i);
    // Placed as the picture is drawn, for the camera it is drawn with (it also moves while the game is paused).
    const settle = this.root.updateMatrixWorld;
    this.root.updateMatrixWorld = (force) => {
      this.place();
      settle.call(this.root, force);
    };
  }

  /** Last frame's camera: vehicles appear and go only where it can't see. Call before update(). */
  setView(cam: THREE.Camera) {
    this.viewM.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
    this.view.setFromProjectionMatrix(this.viewM);
    cam.getWorldPosition(this.v);
    this.camX = this.v.x;
    this.camZ = this.v.z;
    this.hasView = true;
    this.cam = cam;
  }

  /** Target agent count: busier at rush hour, quiet at night. */
  private target(hours: number, weather: string) {
    const h = hours;
    const day = h < 5 ? 0.25 : h < 7 ? 0.5 : h < 9 ? 0.85 : h < 11 ? 1.15 : h < 17 ? 0.9 : h < 20.5 ? 1.15 : h < 23 ? 0.7 : 0.35;
    const w = weather === 'rain' ? 0.75 : weather === 'fog' ? 0.6 : weather === 'dust' ? 0.8 : 1;
    return Math.round(100 * this.density * day * w);
  }

  private laneHome(e: Edge, kind: string, rnd = Math.random()) {
    // Keep left: two-way roads use the left half, one-ways the whole width.
    const hw = e.halfW;
    if (ANIMAL.has(kind)) return (rnd * 2 - 1) * hw * 0.7;
    // Stalls park against the left kerb.
    if (kind === 'chaat') return hw - this.kinds.chaat.half[0] - 0.15;
    if (e.oneway) return hw - 1.2 - rnd * Math.max(0, hw * 2 - 2.4);
    if (hw < 2.6) return hw * 0.25;
    const lanes = Math.max(1, Math.floor(e.lanes / 2));
    const lw = hw / lanes;
    const slow = kind === 'cyclerick' || kind === 'thela' || kind === 'erick' || kind === 'bus';
    const lane = slow ? 0 : Math.floor(rnd * lanes);
    return hw - lw * (lane + 0.5) - (kind === 'bike' ? (rnd - 0.5) * lw * 0.6 : 0);
  }

  private pickKind(e: Edge) {
    const mix = mixFor(e);
    let total = 0;
    for (const [k, w] of mix) if (this.free[k].length > 0) total += w;
    let r = Math.random() * total;
    for (const [k, w] of mix) if (this.free[k].length > 0 && (r -= w) <= 0) return k;
    return null;
  }

  // ---- Map helpers (per graph, cached) ----

  private holdsOf(g: RoadGraph) {
    let m = this.holds.get(g);
    if (!m) this.holds.set(g, (m = new Map()));
    return m;
  }

  /** Room for this kind along the whole edge (buildings overhanging narrow lanes can close it). */
  private fits(g: RoadGraph, e: Edge, kind: string) {
    let w = this.widths.get(g);
    if (!w) this.widths.set(g, (w = new Float32Array(g.edges.length).fill(-1)));
    if (w[e.id] < 0) w[e.id] = g.minWidth(e);
    return w[e.id] >= this.kinds[kind].half[0] * 2 + 0.25;
  }

  /** Size of a junction: the widest road at it (m from the node to its kerb). */
  private nodeR(g: RoadGraph, n: number) {
    let r = this.nodeRs.get(g);
    if (!r) this.nodeRs.set(g, (r = new Float32Array(g.adj.length).fill(-1)));
    if (r[n] < 0) {
      let m = 2;
      for (const id of g.adj[n]) m = Math.max(m, g.edges[id].halfW);
      r[n] = g.adj[n].length > 2 ? m : 0;
    }
    return r[n];
  }

  /** Spawn points every 25 m along the drivable roads, bucketed by 64 m cell (built once per map). */
  private spawnIndex(g: RoadGraph) {
    let idx = this.spawnIdx.get(g);
    if (idx) return idx;
    idx = new Map();
    for (const e of g.edges) {
      if (e.len < 12 || e.cls === 'footway') continue;
      for (let s = 6; s <= e.len - 6; s += 25) {
        g.sample(e, s, this.tmp);
        const k = skey(this.tmp.x, this.tmp.z);
        let l = idx.get(k);
        if (!l) idx.set(k, (l = []));
        l.push(e.id, s);
      }
    }
    this.spawnIdx.set(g, idx);
    return idx;
  }

  private inB(a: Agent, x: number, z: number) {
    return a.g.inBuilding(x - a.offX, z - a.offZ);
  }

  /**
   * Whether the camera can see a point: inside last frame's view, closer than FAR_HIDE and with
   * no building footprint on the line between (buildings stand taller than traffic).
   */
  private seenAt(x: number, y: number, z: number, g: RoadGraph, ox: number, oz: number) {
    if (!this.hasView) {
      // No camera given: assume it looks the way the car faces.
      const dx = x - this.pX, dz = z - this.pZ, d = Math.hypot(dx, dz);
      return d < FAR_HIDE && dx * Math.sin(this.pYaw) + dz * Math.cos(this.pYaw) > -0.3 * d;
    }
    this.sphere.center.set(x, y + 1, z);
    if (!this.view.intersectsSphere(this.sphere)) return false;
    const dx = x - this.camX, dz = z - this.camZ, d = Math.hypot(dx, dz);
    if (d > FAR_HIDE) return false;
    for (let t = 8; t < d - 5; t += 5) {
      const f = t / d;
      if (g.inBuilding(this.camX + dx * f - ox, this.camZ + dz * f - oz)) return false;
    }
    return true;
  }

  /** Inside the view and near enough to make out (no line-of-sight test: cheap). */
  private inView(a: Agent) {
    if (!this.hasView) return true;
    const dx = a.x - this.camX, dz = a.z - this.camZ;
    if (dx * dx + dz * dz > FAR_HIDE * FAR_HIDE) return false;
    this.sphere.center.set(a.x, a.y + 1, a.z);
    return this.view.intersectsSphere(this.sphere);
  }

  /** Visibility of an agent, rechecked every 0.25 s. */
  private seen(a: Agent) {
    if (this.time >= a.visT) {
      a.visT = this.time + 0.2 + Math.random() * 0.1;
      a.seen = this.seenAt(a.x, a.y, a.z, a.g, a.offX, a.offZ);
    }
    return a.seen;
  }

  // ---- Spawning ----

  private trySpawn(px: number, pz: number, minD: number, allowSeen: boolean) {
    const nb = this.nb;
    const useNb = !!nb && Math.random() < 0.5;
    const g = useNb ? nb!.graph : this.graph, ox = useNb ? nb!.frame.x : 0, oz = useNb ? nb!.frame.z : 0;
    const idx = this.spawnIndex(g);
    for (let tries = 0; tries < 10; tries++) {
      const ang = Math.random() * Math.PI * 2;
      const rho = Math.sqrt(Math.random() * (SPAWN_MAX * SPAWN_MAX - minD * minD) + minD * minD);
      const wx = px + Math.cos(ang) * rho, wz = pz + Math.sin(ang) * rho;
      const list = idx.get(skey(wx - ox, wz - oz));
      if (!list) continue;
      const k = Math.floor((Math.random() * list.length) / 2) * 2;
      const e = g.edges[list[k]];
      const s = Math.max(4, Math.min(e.len - 4, list[k + 1] + (Math.random() - 0.5) * 20));
      g.sample(e, s, this.tmp);
      const x = this.tmp.x + ox, z = this.tmp.z + oz;
      const d = Math.hypot(x - px, z - pz);
      if (d < minD || d > SPAWN_MAX) continue;
      let crowded = false;
      for (const o of this.agents) if ((o.x - x) ** 2 + (o.z - z) ** 2 < 81) { crowded = true; break; }
      for (const o of this.others) if ((o.x - x) ** 2 + (o.z - z) ** 2 < 144) { crowded = true; break; }
      if (crowded) continue;
      // Not on a one-way into a dead end.
      if (this.leadsNowhere(g, e)) continue;
      // Not on (or just before) a ramp.
      const obs = g === this.graph ? this.obstacles.get(e.id) : undefined;
      if (obs && obs.some((o) => s > o.s0 - 12 && s < o.s1 + 12)) continue;
      if (g === this.graph && this.byGate(e, s)) continue;
      if (!allowSeen && this.seenAt(x, this.tmp.y, z, g, ox, oz)) continue;
      const kind = this.pickKind(e);
      if (!kind) return;
      if ((kind === 'chaat' || ANIMAL.has(kind)) && g === this.graph && this.gateAt.some((q) => (q.x - x) ** 2 + (q.z - z) ** 2 < 3600)) continue;
      if (!this.fits(g, e, kind) || (e.pedestrian && !PED_OK.has(kind))) continue;
      this.make(g, ox, oz, e, s, kind);
      return;
    }
  }

  private make(g: RoadGraph, ox: number, oz: number, e: Edge, s: number, kind: string) {
    const slot = this.free[kind].pop()!;
    const k = this.kinds[kind];
    const b = BEHAVIOUR[kind];
    const color = k.colors[Math.floor(Math.random() * k.colors.length)];
    const home = this.laneHome(e, kind);
    const mean = MEAN_KINDS.has(kind) && Math.random() < MEAN_SHARE;
    const vmax = b.vmax * (0.8 + Math.random() * 0.35) * (mean ? 1.3 : 1);
    const a: Agent = {
      id: this.nextId++, kind, slot, walk: null, draw: null as unknown as Drawn, half: k.half, color, g, offX: ox, offZ: oz,
      edge: e, s, dir: e.oneway ? 1 : Math.random() < 0.5 ? 1 : -1, prev: null, prevDir: 1, next: null, nextDir: 1, endKind: 1,
      r0: minWindow(e), r1: 0, vTurn: 3, nextHome: home,
      lat: home, latV: 0, latTarget: home, latHome: home,
      speed: 0, vmax,
      idm: ANIMAL.has(kind)
        ? { a: Math.max(0.2, b.acc), b: Math.max(0.5, b.dec * 0.5), bMax: b.dec, T: 1, s0: 1 }
        : { a: b.acc * (mean ? 1.6 : 1), b: b.dec * 0.45, bMax: b.dec * 1.3, T: mean ? 0.45 : 1.3, s0: mean ? 0.7 : 1.8 },
      x: 0, y: 0, z: 0, yaw: 0, cx: 0, cz: 0, cyaw: 0, k: 1, curv: 0,
      blocked: 0, stun: 0, honkCd: Math.random() * 3, nearCd: 0, simId: 0, hold: null, holdNode: -1,
      idle: ANIMAL.has(kind) ? 5 + Math.random() * 30 : kind === 'chaat' ? 1e9 : 0, crowded: 0,
      knock: 0, kvx: 0, kvz: 0, kspin: 0, tip: 0, tipTo: 0, hitAge: 99, lean: 0,
      mean, jump: false, blind: 0, blindOn: null, blindPlayer: false,
      ut: -1, utR: 1, utX: 0, utY: 0, utZ: 0, utFx: 0, utFz: 1, utLat: 0,
      crashed: false, wreck: 0, rage: 0, ragePending: false, foe: null, ragePlayer: false,
      visT: 0, seen: false, bumpCd: 0, lead: 0, waitT: 0, overTracks: 0, ghost: 0, obsWait: 0, rev: 0, revOpp: 0, revT: 0, jamT: 0,
    };
    this.byId.set(a.id, a);
    this.setupNext(a);
    this.fitLat(a, 1, true);
    // Already moving, as traffic is.
    a.speed = Math.min(a.vmax * 0.6, a.vTurn + 4);
    const yaw = this.pathPose(a);
    a.x = this.pose.x;
    a.y = this.pose.y;
    a.z = this.pose.z;
    a.yaw = yaw;
    if (ANIMAL.has(kind)) a.walk = newWalk(a.id, color, a.x, a.z);
    a.draw = newDrawn(a.id, color, a.x, a.y, a.z, yaw);
    this.agents.push(a);
  }

  private remove(a: Agent) {
    this.free[a.kind].push(a.slot);
    this.moved = true;
    if (a.simId) this.sim.removeNpc(a.simId);
    a.simId = 0;
    this.release(a);
    a.gone = true;
    this.byId.delete(a.id);
  }

  /** Clears everything (teleport, menu). */
  clear() {
    for (const a of this.agents) this.remove(a);
    this.agents = [];
    this.byId.clear();
    this.holds = new WeakMap();
    this.fill = 2.5;
  }

  /**
   * The car crossed a seam: `graph` is the map being driven now, and the game's coordinates moved
   * by `shift` (new = old + shift). Every vehicle keeps driving the roads it is on (the map left
   * behind stays loaded as the neighbour); only where those maps sit changes.
   */
  setGraph(graph: RoadGraph, shift: { x: number; z: number }, _px: number, _pz: number) {
    this.graph = graph;
    for (const a of this.agents) {
      a.x += shift.x;
      a.z += shift.z;
      if (a.g === graph) a.offX = a.offZ = 0;
      else {
        a.offX += shift.x;
        a.offZ += shift.z;
      }
    }
    // Physics boxes moved with the sim's origin.
    this.boxes.shift(shift.x, shift.z);
    this.camX += shift.x;
    this.camZ += shift.z;
    this.hasView = false;
  }

  // ---- Routes ----

  private endNode(a: Agent) {
    return a.dir > 0 ? a.edge.b : a.edge.a;
  }

  /** One-ways that end at a dead end, or lead only to such roads (worked out once for each). */
  private nowhere = new WeakMap<RoadGraph, Map<number, boolean>>();
  private leadsNowhere(g: RoadGraph, e: Edge): boolean {
    if (!e.oneway || g.seamNodes.has(e.b)) return false;
    let m = this.nowhere.get(g);
    if (!m) this.nowhere.set(g, (m = new Map()));
    const known = m.get(e.id);
    if (known !== undefined) return known;
    m.set(e.id, false);
    const dead = g.adj[e.b].every((id) => {
      const o = g.edges[id];
      return o === e || o.cls === 'footway' || o.pedestrian || (o.oneway && (o.a !== e.b || this.leadsNowhere(g, o)));
    });
    m.set(e.id, dead);
    return dead;
  }

  private chooseNext(a: Agent, node: number): Edge | null {
    const g = a.g;
    let total = 0;
    // Prefer going straight and bigger roads; avoid roads that only lead to a dead end.
    g.sample(a.edge, a.dir > 0 ? a.edge.len : 0, this.tmp);
    const hx = this.tmp.dx * a.dir, hz = this.tmp.dz * a.dir;
    const opts = this.opts, w = this.optW;
    opts.length = w.length = 0;
    for (const id of g.adj[node]) {
      const e = g.edges[id];
      if (e === a.edge || e.cls === 'footway' || (e.oneway && e.a !== node) || (e.pedestrian && !PED_OK.has(a.kind)) || !this.fits(g, e, a.kind)) continue;
      const fromStart = e.a === node;
      g.sample(e, fromStart ? 0 : e.len, this.tmp);
      const ox = this.tmp.dx * (fromStart ? 1 : -1), oz = this.tmp.dz * (fromStart ? 1 : -1);
      const straight = hx * ox + hz * oz;
      const far = fromStart ? e.b : e.a;
      const dead = g.adj[far].length === 1 && !g.seamNodes.has(far);
      // Never a one-way into a dead end (a road cut off at the map's edge): turning round in it
      // means meeting everyone coming the other way. (No other way: U-turn here instead.)
      if (this.leadsNowhere(g, e) || (g === this.graph && this.onTracks.get(e.id)?.[0].link)) continue;
      const v = (1.2 + straight) * (1 + e.rank * 0.4) * (dead ? 0.15 : 1);
      opts.push(e);
      w.push(v);
      total += v;
    }
    if (!opts.length) return null; // dead end: U-turn
    let r = Math.random() * total;
    for (let i = 0; i < opts.length; i++) if ((r -= w[i]) <= 0) return opts[i];
    return opts[0];
  }
  private opts: Edge[] = [];
  private optW: number[] = [];

  /** Decides how the current road ends: the next road and the curve onto it, a U-turn or a seam. */
  private setupNext(a: Agent) {
    const g = a.g, node = this.endNode(a);
    a.next = null;
    a.endKind = 1;
    a.r1 = minWindow(a.edge);
    a.vTurn = 2.5;
    a.nextHome = a.latHome;
    a.jump = a.mean && Math.random() < 0.7;
    if (ANIMAL.has(a.kind) || a.kind === 'chaat') a.vTurn = a.vmax;
    if (g.seamNodes.has(node)) {
      a.endKind = 2;
      a.vTurn = a.vmax;
      return;
    }
    const next = this.chooseNext(a, node);
    if (!next) return;
    a.next = next;
    a.nextDir = next.a === node ? 1 : -1;
    a.endKind = 0;
    g.sample(a.edge, a.dir > 0 ? a.edge.len : 0, this.tmp);
    g.sample(next, a.nextDir > 0 ? 0 : next.len, this.tmp2);
    const cos = (this.tmp.dx * this.tmp2.dx + this.tmp.dz * this.tmp2.dz) * a.dir * a.nextDir;
    a.r1 = Math.max(Math.min(minWindow(a.edge), minWindow(next)), junctionWindow(a.edge.halfW, next.halfW, a.edge.len, next.len));
    a.r1 = Math.min(a.r1, Math.max(0, a.edge.len * 0.9 - a.r0));
    a.vTurn = turnSpeed(cos, a.r1, (TURN_G[a.kind] ?? 2.8) + (a.mean ? 1.6 : 0), a.vmax);
    a.nextHome = this.laneHome(next, a.kind);
  }

  private fillLegs(a: Agent) {
    const L = this.legs;
    L.l0 = a.prev;
    L.d0 = a.prevDir;
    L.l1 = a.edge;
    L.d1 = a.dir;
    L.l2 = a.endKind === 0 ? a.next : null;
    L.d2 = a.nextDir;
    return L;
  }

  /** Where the route puts the vehicle now (into this.pose, world coordinates); returns its yaw. */
  private pathPose(a: Agent) {
    const p = this.pose;
    if (a.ut >= 0) {
      uturnAt(a.utX, a.utZ, a.utFx, a.utFz, a.utLat, a.utR, a.ut, p);
      p.y = a.utY;
      this.curv = 0;
    } else {
      const u = a.dir > 0 ? a.s : a.edge.len - a.s;
      this.curv = drawnAt(this.fillLegs(a), u, a.r0, a.r1, p);
      // Left of travel is (tz, −tx) in our x-west frame.
      p.x += p.tz * a.lat;
      p.z -= p.tx * a.lat;
    }
    p.x += a.offX;
    p.z += a.offZ;
    const crab = a.ut >= 0 ? 0 : Math.max(-0.4, Math.min(0.4, Math.atan2(a.latV, Math.max(2.5, a.speed))));
    return Math.atan2(p.tx, p.tz) + crab;
  }

  /** The route just changed under the vehicle: keep it where it is drawn and drive the difference out. */
  private rebase(a: Agent) {
    const yaw = this.pathPose(a);
    a.cx = a.x - this.pose.x;
    a.cz = a.z - this.pose.z;
    a.cyaw = wrap(a.yaw - yaw);
    const c2 = a.cx * a.cx + a.cz * a.cz;
    if (c2 > 100) {
      // Far off its route: out of sight it just goes there; in view it drives over (at most 10 m).
      const f = this.seenAt(a.x, a.y, a.z, a.g, a.offX, a.offZ) ? 10 / Math.sqrt(c2) : 0;
      a.cx *= f;
      a.cz *= f;
    }
  }

  /**
   * Keeps the whole footprint inside the free road width at this point, where a building
   * overhangs the carriageway (lat is relative to travel; the clearance is in the edge's a→b
   * frame). Moves towards the allowed band at a rate rather than jumping, unless `snap`.
   */
  private fitLat(a: Agent, dt: number, snap = false) {
    const g = a.g, e = a.edge, hx = a.half[0] + 0.3;
    let l = Infinity, r = Infinity;
    for (let i = -1; i <= 1; i++) {
      const s = Math.max(0, Math.min(e.len, a.s + i * a.half[2] * a.dir));
      l = Math.min(l, g.clearance(e, s, 1));
      r = Math.min(r, g.clearance(e, s, -1));
    }
    const lo = -(r - hx), hi = l - hx;
    const edgeLat = a.lat * a.dir;
    const fitted = lo > hi ? (l - r) / 2 : Math.max(lo, Math.min(hi, edgeLat));
    if (fitted === edgeLat) return;
    if (snap) {
      a.lat = fitted * a.dir;
      return;
    }
    const step = (0.8 * Math.abs(a.speed) + 0.2) * dt;
    const want = fitted * a.dir;
    a.lat += Math.max(-step, Math.min(step, want - a.lat));
    if ((want - a.lat) * a.latV < 0) a.latV = 0;
  }

  /** Fixed obstacles on the road (ramps), in each edge's a→b frame. */
  private obstacles = new Map<number, { s0: number; s1: number; l0: number; l1: number }[]>();

  /** The same obstacles as world boxes (centre, heading, half width, half length), for sliding vehicles. */
  private obsBoxes: { x: number; z: number; yaw: number; hw: number; hl: number }[] = [];

  setObstacles(list: { edge: number; s0: number; s1: number; l0: number; l1: number }[]) {
    this.obstacles.clear();
    this.obsBoxes.length = 0;
    for (const o of list) {
      let l = this.obstacles.get(o.edge);
      if (!l) this.obstacles.set(o.edge, (l = []));
      l.push(o);
      const e = this.graph.edges[o.edge];
      if (!e) continue;
      const t = this.graph.sample(e, (o.s0 + o.s1) / 2, this.tmp), lat = (o.l0 + o.l1) / 2;
      // (s is padded by 1 m at each end beyond the ramp itself)
      this.obsBoxes.push({ x: t.x + t.dz * lat, z: t.z - t.dx * lat, yaw: Math.atan2(t.dx, t.dz), hw: (o.l1 - o.l0) / 2, hl: Math.max(0.5, (o.s1 - o.s0) / 2 - 1) });
    }
  }

  private gates = new Map<number, RoadGate[]>();
  /** How far ahead the gate from gateAhead is (m, from the middle of the vehicle; negative: just passed). */
  private gateD = 0;

  setGates(list: RoadGate[]) {
    this.gates.clear();
    for (const g of list) {
      const l = this.gates.get(g.edge);
      if (l) l.push(g);
      else this.gates.set(g.edge, [g]);
    }
    this.onTracks.clear();
    for (const g of list)
      for (const t of g.tracks ?? []) {
        const l = this.onTracks.get(t.edge);
        if (l) l.push(t);
        else this.onTracks.set(t.edge, [t]);
      }
    this.gateAt = list.map((g) => {
      const p = this.graph.sample(this.graph.edges[g.edge], g.s, { x: 0, y: 0, z: 0, dx: 0, dz: 0 });
      return { x: p.x, z: p.z };
    });
  }
  /** The stretches of road among railway tracks, by road. */
  private onTracks = new Map<number, { s0: number; s1: number; link?: boolean }[]>();
  /** Where the gates are: no food stall or sleeping dog close by, for the queue to end up on the tracks. */
  private gateAt: { x: number; z: number }[] = [];

  /** The next gate on this vehicle's way (on its road or the next one), up to 110 m ahead or 12 m behind it. */
  private gateAhead(a: Agent, toEnd: number): RoadGate | null {
    let best: RoadGate | null = null;
    this.gateD = 110;
    for (let k = 0; k < 2; k++) {
      const e = k ? a.next : a.edge, dir = k ? a.nextDir : a.dir;
      if (!e || (k && (a.endKind !== 0 || toEnd > 110))) break;
      const list = this.gates.get(e.id);
      if (!list) continue;
      for (const g of list) {
        if (g.dir !== dir) continue;
        const d = k ? toEnd + (dir > 0 ? g.s : e.len - g.s) : (g.s - a.s) * dir;
        if (d > -12 && d < this.gateD) {
          best = g;
          this.gateD = d;
        }
      }
    }
    return best;
  }

  /** Between the booms of a level crossing? */
  private amongTracks(e: Edge, s: number) {
    const list = this.onTracks.get(e.id);
    if (list) for (const t of list) if (s > t.s0 + PAST_BOOM && s < t.s1 - PAST_BOOM) return true;
    return false;
  }

  /** Too close to a gate (or on the tracks behind it) for a vehicle to appear. */
  private byGate(e: Edge, s: number) {
    if (this.onTracks.get(e.id)?.some((t) => s > t.s0 && s < t.s1)) return true;
    const list = this.gates.get(e.id);
    if (!list) return false;
    for (const g of list) {
      const d = (g.s - s) * g.dir;
      if (d < (g.lanes ? 40 : 12) && d > -g.beyond - 20) return true;
    }
    return false;
  }

  /** Does a vehicle's footprint at (x, z, yaw) overlap a ramp? (This map's only.) */
  private onRamp(a: Agent, x: number, z: number, yaw: number) {
    if (a.offX !== 0 || a.offZ !== 0 || a.g !== this.graph) return false;
    for (const b of this.obsBoxes) {
      if (Math.abs(b.x - x) > b.hl + 8 || Math.abs(b.z - z) > b.hl + 8) continue;
      if (satBoxes(x, z, yaw, a.half[0], a.half[2], b.x, b.z, b.yaw, b.hw, b.hl)) return true;
    }
    return false;
  }

  /** Distance from the nose to the nearest fixed obstacle in the vehicle's current line (set by `avoid`). */
  private obsGap = 60;

  /**
   * Steers round fixed obstacles (ramps) up to 40 m ahead, on this edge and the next: returns the
   * lateral target (travel frame) that clears them, on the side nearer the current line (the other
   * half of the road if need be). Whatever is in the vehicle's line now sets `obsGap`, which it
   * brakes for like a stopped car: with no way past it stops behind and waits.
   */
  private obsWaiting = false;
  private leadGap = 60;
  private revSide = true;
  private besideObs = false;
  private dtNow = 0;

  private avoid(a: Agent, latTarget: number, room: number, toEnd: number) {
    this.obsGap = 60;
    this.obsWaiting = false;
    this.besideObs = false;
    if (a.g !== this.graph || a.ut >= 0) return latTarget;
    let t = this.avoidOn(a, a.edge, a.dir, a.s, 0, latTarget, room);
    if (a.endKind === 0 && a.next && toEnd < 40) t = this.avoidOn(a, a.next, a.nextDir, a.nextDir > 0 ? 0 : a.next.len, toEnd, t, room);
    a.obsWait = this.obsWaiting && a.speed < 1 ? a.obsWait + this.dtNow : 0;
    return t;
  }

  private avoidOn(a: Agent, e: Edge, dir: 1 | -1, s: number, base: number, latTarget: number, room: number) {
    const obs = this.obstacles.get(e.id);
    if (!obs) return latTarget;
    // (A vehicle edging sideways is turned a little: its corners swing out.)
    // (And one still turned from a knock is turned by its yaw offset.)
    const crab = Math.min(1.4, Math.abs(a.latV) / Math.max(2.5, Math.abs(a.speed)) + Math.abs(a.cyaw));
    const hw = a.half[0] + 0.45, body = a.half[0] * Math.cos(crab) + 0.2 + a.half[2] * Math.sin(crab);
    for (const o of obs) {
      const ahead0 = base + (o.s0 - s) * dir, ahead1 = base + (o.s1 - s) * dir;
      const near = Math.min(ahead0, ahead1), far = Math.max(ahead0, ahead1);
      // (Backing up, it minds the ones behind too.)
      if (far < -a.half[2] - (a.rev > 0 && a.rev !== 3 ? 15 : 0) || near > 40) continue;
      // Obstacle band in the travel frame.
      const b0 = dir > 0 ? o.l0 : -o.l1, b1 = dir > 0 ? o.l1 : -o.l0;
      // In our line now: brake for it (unless already on it, e.g. shoved there: then drive off).
      const inLine = a.lat + body > b0 && a.lat - body < b1;
      // Close to it or alongside: no edging about (edging sideways turns a vehicle a little, and its corners swing).
      if (near < 6) this.besideObs = true;
      if (near > -0.5 && inLine) this.obsGap = Math.min(this.obsGap, Math.max(0, near - a.half[2]));
      // Alongside it but turned so a corner would swing in: wait while it straightens up.
      else if (inLine && far > 0 && !this.onRamp(a, a.x, a.z, a.yaw)) this.obsGap = 0;
      if (!inLine || near < 0) {
        // Clear of it on one side, or alongside: stay that side until past (no cutting across it).
        const b2 = a.half[0] + 0.25;
        if (a.lat >= (b0 + b1) / 2) latTarget = Math.max(latTarget, b1 + b2);
        else latTarget = Math.min(latTarget, b0 - b2);
      } else if (latTarget + hw > b0 && latTarget - hw < b1) latTarget = this.round(a, e, latTarget, room, b0, b1, hw, body, near, far);
      // Beside it there's room for one at a time: into the other half of a two-way road only with
      // nothing coming, and not into the gap while someone coming the other way is in it.
      // (Committed once at it; until then, back into our own half if something comes.)
      if (near > 1) {
        if (!e.oneway && latTarget - a.half[0] < 0 && (near > 3 || a.lat - a.half[0] >= -0.3) && (this.leadGap < near - 1 || this.comingAt(a, latTarget, near, far, true))) {
          this.obsWaiting = true;
          latTarget = Math.max(latTarget, Math.min(room, a.half[0] + 0.1));
          if (a.lat + body > b0 && a.lat - body < b1) this.obsGap = Math.min(this.obsGap, Math.max(0, near - a.half[2]));
        }
        if (near < 30 && this.comingAt(a, latTarget, near, far, false)) this.obsGap = Math.min(this.obsGap, Math.max(0, near - a.half[2] - 1));
      }
    }
    return latTarget;
  }

  /** The way round an obstacle in our line (travel frame band b0–b1): the nearer side that fits, or stay put. */
  private round(a: Agent, e: Edge, latTarget: number, room: number, b0: number, b1: number, hw: number, body: number, near: number, far: number) {
    let left = b1 + hw, right = b0 - hw;
    let okL = left <= room, okR = right >= -room;
    // A tight squeeze: closer to it, but not touching.
    if (!okL && !okR) {
      left = b1 + body + 0.05;
      right = b0 - body - 0.05;
      okL = left <= room;
      okR = right >= -room;
    }
    // Prefer the side that keeps to our own half of a two-way road when something's coming.
    if (!e.oneway && near > 1) {
      if (okL && left - a.half[0] < 0 && this.comingAt(a, left, near, far, true)) okL = false;
      if (okR && right - a.half[0] < 0 && this.comingAt(a, right, near, far, true)) okR = false;
    }
    if (okL && (!okR || Math.abs(left - a.lat) < Math.abs(right - a.lat))) latTarget = left;
    else if (okR) latTarget = right;
    // (No way past: keep the line and stop behind it.)
    return latTarget;
  }

  /** Pulling out to `lat` (travel frame) would put us in the other half of a two-way road with something coming. */
  private intoOncoming(a: Agent, lat: number, gap: number) {
    return !a.edge.oneway && lat - a.half[0] < 0 && this.comingAt(a, lat, 0, gap + 15, true);
  }

  /**
   * Something coming the other way at lateral `lat` (travel frame) beside an obstacle `near`–`far`
   * ahead: in that stretch now, or (`soon`) getting there before we'd be past it.
   */
  private comingAt(a: Agent, lat: number, near: number, far: number, soon: boolean) {
    const fx = Math.sin(a.yaw), fz = Math.cos(a.yaw);
    for (const o of this.agents) {
      if (o === a || o.gone) continue;
      const dx = o.x - a.x, dz = o.z - a.z;
      const f = dx * fx + dz * fz;
      // (Waited long enough: only what's close, as a Delhi driver noses out.)
      if (f < near - 2 || f > far + (soon ? (a.obsWait > 8 ? 6 + 2 * o.speed : 10 + 5 * o.speed) : 2)) continue;
      if (Math.sin(o.yaw) * fx + Math.cos(o.yaw) * fz > -0.3) continue;
      const ol = a.lat + dx * fz - dz * fx;
      if (Math.abs(ol - lat) < a.half[0] + o.half[0] + 0.5) return true;
    }
    // The player in that space (whichever way they're heading).
    const dx = this.pX - a.x, dz = this.pZ - a.z, f = dx * fx + dz * fz;
    return f > near - 2 && f < far + (soon ? 40 : 2) && Math.abs(a.lat + dx * fz - dz * fx - lat) < a.half[0] + this.player.hw + 0.5;
  }

  // ---- Head-on jams ----

  private startRev(a: Agent, kind: 1 | 2 | 4, opp: number) {
    a.rev = kind;
    a.revOpp = opp;
    a.revT = 0;
    this.release(a);
  }

  /** Free road behind (m), in our line: to the next vehicle (or the player), or the start of this road. */
  private backRoom(a: Agent, wide = false) {
    const fx = Math.sin(a.yaw), fz = Math.cos(a.yaw);
    const u = a.dir > 0 ? a.s : a.edge.len - a.s;
    // (Its tail may go back into the junction behind: that's road too.)
    let r = Math.min(30, u - 0.6);
    // (`wide`: the strip it would sweep moving over towards the kerb as well.)
    const side = wide ? 0.25 + Math.min(1.2, Math.abs(a.latTarget - a.lat)) : 0.25;
    for (const o of this.agents) {
      if (o === a) continue;
      const dx = o.x - a.x, dz = o.z - a.z;
      if (dx * dx + dz * dz > 1600) continue;
      const f = dx * fx + dz * fz;
      if (f >= 0 || Math.abs(dx * fz - dz * fx) > a.half[0] + o.half[0] + side) continue;
      r = Math.min(r, -f - a.half[2] - o.half[2]);
    }
    const dx = this.pX - a.x, dz = this.pZ - a.z, f = dx * fx + dz * fz;
    if (f < 0 && Math.abs(dx * fz - dz * fx) < a.half[0] + this.player.hw + 0.25) r = Math.min(r, -f - a.half[2] - this.player.hl);
    // A ramp behind, in our line.
    const obs = a.g === this.graph ? this.obstacles.get(a.edge.id) : undefined;
    if (obs)
      for (const o of obs) {
        const n = Math.max((o.s0 + 1 - a.s) * a.dir, (o.s1 - 1 - a.s) * a.dir);
        const b0 = a.dir > 0 ? o.l0 : -o.l1, b1 = a.dir > 0 ? o.l1 : -o.l0;
        if (n < 0 && a.lat + a.half[0] + 0.2 > b0 && a.lat - a.half[0] - 0.2 < b1) r = Math.min(r, -n - a.half[2] - 0.3);
      }
    return Math.max(0, r);
  }

  /** Speed (negative: backing up) while giving way in a head-on jam; ends it when it's over. */
  private reversing(a: Agent, u: number, v0: number, dt: number) {
    a.revT += dt;
    const o = this.byId.get(a.revOpp);
    let vt = 0;
    if (!o || o.gone || a.revT > 30) a.rev = 0;
    else {
      const fx = Math.sin(a.yaw), fz = Math.cos(a.yaw);
      const dx = o.x - a.x, dz = o.z - a.z, f = dx * fx + dz * fz, sd = dx * fz - dz * fx;
      if (a.rev === 1) {
        // Out of its way (it no longer waits on us, and has room to move; or it's by us): wait for it to pass.
        const br = this.backRoom(a);
        if ((o.lead !== a.id && Math.abs(sd) > a.half[0] + o.half[0] + 0.3) || f < 0) a.rev = 3;
        else if (br < 0.8 && a.revT > 2 && o.rev === 0 && (this.backRoom(o) > 1 || o.revOpp !== a.id)) {
          // Boxed in behind: the other one backs up instead (those behind it make room if need be).
          this.startRev(o, 1, a.id);
          a.rev = 3;
          a.revT = 0;
        } else vt = -Math.min(1.6, Math.sqrt(Math.max(0, br - 0.6)));
        // Over towards the kerb only where that's clear behind too.
        this.revSide = this.backRoom(a, true) > 1.5 || a.speed > -0.1;
      } else if (a.rev === 4) {
        if (f - a.half[2] - o.half[2] > 3 || a.revT > 5) a.rev = 0;
        else vt = -Math.min(1.2, Math.sqrt(Math.max(0, this.backRoom(a) - 0.6)));
      } else if (a.rev === 2) {
        // Behind someone backing up: keep the gap while it does.
        if (o.rev !== 1 && o.rev !== 2) a.rev = 0;
        else if (f - a.half[2] - o.half[2] < 3) vt = -Math.min(1.6, Math.sqrt(Math.max(0, this.backRoom(a) - 0.6)));
      } else if (f < -(a.half[2] + o.half[2]) || dx * dx + dz * dz > 400 || a.revT > 12 || Math.sin(o.yaw) * fx + Math.cos(o.yaw) * fz > 0.3) a.rev = 0;
      else if (o.lead === a.id && Math.abs(o.speed) < 0.3 && a.revT > 1.5 && f > 0) {
        // Still in its way after all: back up some more.
        a.rev = 1;
        a.revT = 0;
      }
    }
    if (u < 0.6) vt = Math.max(vt, 0);
    // Not back into a wall.
    if (vt < 0) {
      const fx = Math.sin(a.yaw), fz = Math.cos(a.yaw);
      if (this.cornersIn(a, a.x - fx * 0.8, a.z - fz * 0.8, a.yaw) > this.cornersIn(a, a.x, a.z, a.yaw)) vt = 0;
    }
    // Gently: ~1.5 m/s² either way.
    a.speed = v0 + Math.max(-1.5 * dt, Math.min(1.5 * dt, vt - v0));
    if (a.rev === 0 && a.speed < 0) a.speed = 0;
  }

  // ---- Junctions ----

  private release(a: Agent) {
    const h = a.hold;
    if (!h) return;
    a.hold = null;
    if (--h.n <= 0) {
      const m = this.holdsOf(a.g);
      if (m.get(a.holdNode) === h) m.delete(a.holdNode);
    }
    a.holdNode = -1;
  }

  /**
   * One road at a time through a junction: the first vehicle in claims it and those following
   * on the same road may tag along for a few seconds; the rest wait at the stop line. Returns
   * the gap to the stop line if this vehicle must wait, else Infinity.
   */
  private junctionGap(a: Agent, toEnd: number) {
    if (a.endKind !== 0 || ANIMAL.has(a.kind) || a.kind === 'chaat') return Infinity;
    const g = a.g, node = this.endNode(a);
    if (a.hold && a.holdNode === node) return Infinity;
    const R = this.nodeR(g, node);
    if (R <= 0 || toEnd > R + 45) return Infinity;
    const stop = toEnd - R - a.half[2] - 0.5;
    const m = this.holdsOf(g);
    let h = m.get(node);
    if (h && (this.time - h.t > 15 || h.a.gone)) {
      m.delete(node);
      h = undefined;
    }
    const claimAt = R + a.half[2] + 2 + a.speed * 0.6;
    if (!h) {
      if (toEnd < claimAt) {
        this.release(a);
        h = { a, from: a.edge, dir: a.dir, t: this.time, n: 1 };
        m.set(node, h);
        a.hold = h;
        a.holdNode = node;
      }
      return Infinity;
    }
    if (h.from === a.edge && h.dir === a.dir && this.time - h.t < 6) {
      if (toEnd < claimAt) {
        this.release(a);
        h.n++;
        a.hold = h;
        a.holdNode = node;
      }
      return Infinity;
    }
    // Already over the line: carry on through.
    if (stop < -0.5) return Infinity;
    if (a.jump) {
      // A rough driver goes unless the other is actually in the junction.
      const hx = g.nodes[node * 3] + a.offX, hz = g.nodes[node * 3 + 1] + a.offZ;
      if (Math.hypot(h.a.x - hx, h.a.z - hz) > R + h.a.half[2] + 1.5) return Infinity;
      // ...and now and then goes anyway, into the side of whoever is crossing.
      if (this.crashCd <= 0 && a.blind <= 0 && a.speed > 4 && stop < 12 && Math.random() < 0.02 && this.seen(a) && h.a.knock <= 0) {
        this.crashCd = 14 + Math.random() * 18;
        a.blind = 3;
        a.blindOn = h.a;
        return Infinity;
      }
    }
    return stop;
  }

  // ---- Player interaction ----

  /** The player honked: agents ahead make (some) way. */
  playerHonk(px: number, pz: number, fx: number, fz: number) {
    let barked = false;
    for (const a of this.agents) {
      const dx = a.x - px, dz = a.z - pz;
      const f = dx * fx + dz * fz;
      if (f < 2 || f > 26 || Math.abs(dx * fz - dz * fx) > 5) continue;
      // Shift towards their left edge (a rough driver doesn't budge).
      if (!a.mean) a.latTarget = Math.min(a.edge.halfW - a.half[0] - 0.2, a.latHome + 1.2);
      if (ANIMAL.has(a.kind)) a.idle = 0;
      if (!barked && Math.random() < (a.mean ? 0.9 : 0.5)) {
        this.events.bark('honkedAt', a.kind, a.x, a.z);
        if (a.mean) this.events.honk(a.kind, a.x, a.z);
        barked = true;
      }
    }
  }

  /** The car hit something hard: blame the nearest agent. */
  playerImpact(px: number, pz: number, dv: number) {
    let best: Agent | null = null, bd = 6;
    for (const a of this.agents) {
      const d = Math.hypot(a.x - px, a.z - pz) - a.half[2] * 0.6;
      if (d < bd) {
        bd = d;
        best = a;
      }
    }
    if (!best || dv < 1.5 || best.hitAge < 0.6) return null;
    // A physics-solid vehicle: the car bounced off it; push it by its share of the
    // car's momentum (m_car·Δv split by mass), with spin from where it was struck.
    const m = MASS[best.kind] ?? 1200, mc = this.player.mass;
    let nx = best.x - px, nz = best.z - pz;
    const l = Math.hypot(nx, nz) || 1;
    nx /= l;
    nz /= l;
    const J = (mc * dv * m) / (mc + m);
    this.knock(best, (J / m) * nx, (J / m) * nz, px + nx * this.player.hl, pz + nz * this.player.hl, J * nx, J * nz);
    this.blame(best);
    if (dv > 4) this.crashedBy(best, dv, null);
    return best;
  }

  /**
   * Whether a vehicle is thrown aside by the player's car as a weight against a weight, instead of
   * being a wall to it in the physics: bikes, carts and autos always; cars when a tank or a nine-tonne
   * limousine comes (a wall, even one that gives way a frame later, stopped it dead and threw it back).
   */
  private swept(a: Agent) {
    const m = MASS[a.kind] ?? 1200;
    return m < LIGHT_KG || sweeps(this.player, m);
  }

  /** Mass of a traffic vehicle (kg). */
  massOf(a: Agent) {
    return MASS[a.kind] ?? 1200;
  }

  stepBoxes() {
    this.boxes.step();
  }

  /**
   * The car's physics just stopped it against something: (dvx, dvz) is the car's own velocity
   * change over the hit (m/s; the NPC boxes are kinematic, so the car bounced as off a wall).
   * Finds the vehicle it was (the car's box, a little grown, touching it, on the side the push came
   * from) and gives it the momentum it should have taken. Null when it was something else (a wall,
   * a post, a rival).
   */
  hitBy(p: Body2, dvx: number, dvz: number): Share | null {
    const dv = Math.hypot(dvx, dvz);
    if (dv < 0.05) return null;
    let best: Agent | null = null, bd = -Infinity;
    for (const a of this.agents) {
      if (!a.simId || Math.abs(a.x - p.x) > 12 || Math.abs(a.z - p.z) > 12) continue;
      const h = satBoxes(p.x, p.z, p.yaw, p.hw + 0.3, p.hl + 0.3, a.x, a.z, a.yaw, a.half[0], a.half[2]);
      if (!h) continue;
      // The push on the car points away from what it hit.
      const facing = -(h.nx * dvx + h.nz * dvz) / dv;
      if (facing < 0.2) continue;
      const score = facing + h.depth;
      if (score > bd) {
        bd = score;
        best = a;
      }
    }
    if (!best) return null;
    const m = MASS[best.kind] ?? 1200;
    const sh = shareHit(p, best.x, best.z, best.yaw, best.half[0], best.half[2], m, dvx, dvz);
    const f = (-p.mass * (1 - sh.k)) / m;
    this.bump(best, dvx * f, dvz * f, sh.cx, sh.cz);
    if (dv > 1.5 && best.hitAge > 0.6) {
      this.blame(best);
      if (dv > 4) this.crashedBy(best, dv, null);
    }
    best.hitAge = 0;
    return sh;
  }

  /**
   * A velocity change (m/s) on a vehicle struck at (cx, cz) by something outside the traffic (the
   * player's car, a race rival), and (mx, mz) m to move it clear. A tap from behind or in front only
   * changes its speed; anything harder, or from the side, knocks it off its path.
   */
  bump(a: Agent, dvx: number, dvz: number, cx: number, cz: number, mx = 0, mz = 0) {
    if (a.gone) return;
    if (mx || mz) this.pushOff(a, mx, mz);
    if (a.knock <= 0 && a.tipTo === 0) {
      const fx = Math.sin(a.yaw), fz = Math.cos(a.yaw);
      const along = dvx * fx + dvz * fz, side = Math.abs(dvx * fz - dvz * fx);
      if (Math.abs(along) < 2.2 && side < 0.3) {
        a.speed = Math.max(0, a.speed + along);
        return;
      }
    }
    const m = MASS[a.kind] ?? 1200;
    this.knock(a, dvx, dvz, cx, cz, dvx * m, dvz * m);
  }

  /**
   * A car driven by something else (a race rival, `b`) against the traffic: never through it. What it
   * touches is pushed clear and knocked by its share of the momentum. Returns the hardest closing
   * speed (0: touched nothing) and leaves what `b` takes in `out`: a velocity change, spin (rad/s)
   * and the metres to move it clear. `push`: it's shoving its way through (what it touches rolls).
   */
  strike(b: Body2, out: { dvx: number; dvz: number; spin: number; mx: number; mz: number }, push = false) {
    out.dvx = out.dvz = out.spin = out.mx = out.mz = 0;
    let hard = 0;
    for (const a of this.agents) {
      if (a.gone || Math.abs(a.x - b.x) > 12 || Math.abs(a.z - b.z) > 12) continue;
      const h = satBoxes(b.x, b.z, b.yaw, b.hw, b.hl, a.x, a.z, a.yaw, a.half[0], a.half[2]);
      if (!h) continue;
      const { nx, nz, depth } = h, m = MASS[a.kind] ?? 1200, w = b.mass / (b.mass + m);
      const vn = (b.vx - this.velX(a)) * nx + (b.vz - this.velZ(a)) * nz;
      hard = Math.max(hard, 0.01, vn);
      out.mx -= nx * depth * (1 - w);
      out.mz -= nz * depth * (1 - w);
      const c = contactPoint(b.x, b.z, b.yaw, b.hw, b.hl, a.x, a.z, a.yaw, a.half[0], a.half[2]);
      const cx = c.x, cz = c.z;
      if (push && m < 5000) {
        if (a.knock <= 0) this.knock(a, 0, 0, a.x, a.z, 0, 0);
        a.lean = 0.3;
      }
      if (vn <= 0.2) {
        this.pushOff(a, nx * depth * w, nz * depth * w);
        continue;
      }
      const J = (1.2 * vn) / (give(b.mass, b.hw, b.hl, b.x, b.z, cx, cz, nx, nz) + give(m, a.half[0], a.half[2], a.x, a.z, cx, cz, nx, nz));
      this.bump(a, (J / m) * nx, (J / m) * nz, cx, cz, nx * depth * w, nz * depth * w);
      out.dvx -= (J / b.mass) * nx;
      out.dvz -= (J / b.mass) * nz;
      out.spin -= (J * ((cz - b.z) * nx - (cx - b.x) * nz)) / inertiaOf(b.mass, b.hw, b.hl);
      if (vn > 2.5 && a.bumpCd <= 0) {
        a.bumpCd = 0.4;
        this.events.crash?.(cx, cz, vn);
        if (vn > 4) {
          if (FIGHT_KINDS.has(a.kind)) a.crashed = true;
          if (!ANIMAL.has(a.kind)) this.events.honk(a.kind, a.x, a.z);
        }
      }
      a.hitAge = 0;
    }
    return hard;
  }

  /**
   * The player's car leaning on a vehicle with its engine (after the hit, or nose to tail): it's
   * pushed along together with the car. A hatch gives way, a bus hardly.
   */
  private leanOn(a: Agent, px: number, pz: number, pyaw: number, dt: number) {
    const P = this.player, F = P.push ?? 0;
    if (Math.abs(F) < 200) return;
    const h = satBoxes(px, pz, pyaw, P.hw + 0.08, P.hl + 0.08, a.x, a.z, a.yaw, a.half[0], a.half[2]);
    if (!h) return;
    const { nx, nz } = h, f = F * (Math.sin(pyaw) * nx + Math.cos(pyaw) * nz);
    const m = MASS[a.kind] ?? 1200;
    // Not enough to roll it, or it's pulling away already.
    if (f < m * roll(m) * G * 1.2 || this.velX(a) * nx + this.velZ(a) * nz > P.vx * nx + P.vz * nz + 0.6) return;
    const c = contactPoint(px, pz, pyaw, P.hw, P.hl, a.x, a.z, a.yaw, a.half[0], a.half[2]);
    const dv = (f / (P.mass + m)) * dt;
    a.lean = 0.15;
    this.knock(a, nx * dv, nz * dv, c.x, c.z, nx * dv * m, nz * dv * m);
    if (a.hitAge > 4 && !ANIMAL.has(a.kind)) {
      this.events.honk(a.kind, a.x, a.z);
      a.hitAge = 0;
    }
  }

  private blame(a: Agent) {
    a.stun = 3 + Math.random() * 3;
    a.hitAge = 0;
    const ev = a.kind === 'cow' ? 'cowHit' : a.kind === 'dog' ? 'dogHit' : a.kind === 'thela' ? 'thelaHit' : a.kind === 'chaat' ? 'chaatHit' : 'hit';
    this.events.bark(ev, a.kind, a.x, a.z);
    if (!ANIMAL.has(a.kind)) this.events.honk(a.kind, a.x, a.z);
    if (a.kind === 'thela' || a.kind === 'chaat') this.events.thelaChase(a.x, a.z);
  }

  /**
   * After a crash: the vehicle stops with hazards once it comes to rest, and sometimes its driver
   * gets out to have it out with the other one (`foe`) or the player (foe null).
   */
  /** Whether the player's car, a rival or a gang car stands within a few metres. */
  private waitedOn(a: Agent, px: number, pz: number) {
    if (Math.hypot(px - a.x, pz - a.z) < 5) return true;
    for (const o of this.others) if (Math.abs(o.x - a.x) < 5 && Math.abs(o.z - a.z) < 5 && Math.hypot(o.vx, o.vz) < 1.5) return true;
    return false;
  }

  private crashedBy(a: Agent, dv: number, foe: Agent | null) {
    if (!FIGHT_KINDS.has(a.kind)) return;
    a.crashed = true;
    if (!this.onRoadRage || this.rageCd > 0 || a.ragePending || a.rage > 0) return;
    if (foe && (!FIGHT_KINDS.has(foe.kind) || foe.ragePending || foe.rage > 0)) return;
    const near = Math.hypot(a.x - this.camX, a.z - this.camZ) < 140;
    if (!near || Math.random() > (foe ? 0.6 : dv > 6 ? 0.45 : 0.3)) return;
    this.rageCd = RAGE_GAP + RAGE_T;
    a.ragePending = true;
    a.foe = foe;
    a.ragePlayer = !foe;
    if (foe) {
      foe.crashed = true;
      foe.ragePending = true;
      foe.foe = a;
      foe.ragePlayer = false;
    }
  }

  /**
   * Beside the driver's door (right-hand drive), facing (tx, tz); out of the other door if that
   * side is against a wall, or in front of the vehicle.
   */
  private doorSpot(a: Agent, tx: number, tz: number) {
    const fx = Math.sin(a.yaw), fz = Math.cos(a.yaw), w = a.half[0] + 0.6, l = a.half[2] * 0.15;
    let x = a.x - fz * w + fx * l, z = a.z + fx * w + fz * l;
    if (this.inB(a, x, z)) {
      x = a.x + fz * w + fx * l;
      z = a.z - fx * w + fz * l;
    }
    if (this.inB(a, x, z)) {
      x = a.x + fx * (a.half[2] + 0.8);
      z = a.z + fz * (a.half[2] + 0.8);
    }
    return { x, z, yaw: Math.atan2(tx - x, tz - z) };
  }

  /** Both sides at rest: out they get. */
  private startRage(a: Agent, px: number, pz: number) {
    const o = a.foe;
    if (o && (o.gone || o.knock > 0)) {
      if (o.gone) a.ragePending = false;
      return;
    }
    a.ragePending = false;
    if (o) o.ragePending = false;
    const spots = o
      ? [this.doorSpot(a, o.x, o.z), this.doorSpot(o, a.x, a.z)]
      : [this.doorSpot(a, px, pz)];
    a.rage = RAGE_T;
    if (o) o.rage = RAGE_T;
    this.onRoadRage?.(spots);
    this.events.honk(a.kind, a.x, a.z);
  }

  private velX(a: Agent) {
    return a.knock > 0 ? a.kvx : Math.sin(a.yaw) * a.speed;
  }
  private velZ(a: Agent) {
    return a.knock > 0 ? a.kvz : Math.cos(a.yaw) * a.speed;
  }

  /**
   * The player's car against a light agent: an impulse from the closing speed
   * along the contact normal and the two masses (restitution e), applied to both.
   */
  private contact(a: Agent, px: number, pz: number, pyaw: number) {
    const P = this.player;
    const hit = satBoxes(px, pz, pyaw, P.hw, P.hl, a.x, a.z, a.yaw, a.half[0], a.half[2]);
    if (!hit) return;
    let { nx, nz } = hit;
    const { depth } = hit;
    if (a.tipTo !== 0 && a.hitAge > 0.25) {
      // Already down on the road: the car rides over it and shoves it out to the
      // side it is on, instead of bulldozing it along.
      const sx = Math.cos(pyaw), sz = -Math.sin(pyaw);
      const side = (a.x - px) * sx + (a.z - pz) * sz >= 0 ? 1 : -1;
      nx = sx * side;
      nz = sz * side;
      const v = Math.hypot(P.vx, P.vz);
      if (v > 2 && a.hitAge > 0.5) {
        a.kvx += nx * 2.5;
        a.kvz += nz * 2.5;
        a.knock = Math.max(a.knock, 2);
        a.hitAge = 0.26;
        const m = MASS[a.kind] ?? 300;
        this.events.carImpulse(-P.vx / v * m * 1.2, -P.vz / v * m * 1.2, a.x, a.z, (m * 1.2) / P.mass);
      }
      this.pushOff(a, nx * depth * 0.5, nz * depth * 0.5);
      return;
    }
    const avx = this.velX(a), avz = this.velZ(a);
    const vn = (P.vx - avx) * nx + (P.vz - avz) * nz;
    // Push it clear so the car never drives through it.
    this.pushOff(a, nx * depth, nz * depth);
    if (vn < 0.4) return;
    const m = MASS[a.kind] ?? 500, mc = P.mass;
    const e = ANIMAL.has(a.kind) ? 0.1 : 0.25;
    const c = contactPoint(px, pz, pyaw, P.hw, P.hl, a.x, a.z, a.yaw, a.half[0], a.half[2]);
    const cx = c.x, cz = c.z;
    const J = ((1 + e) * vn) / (give(mc, P.hw, P.hl, px, pz, cx, cz, nx, nz) + give(m, a.half[0], a.half[2], a.x, a.z, cx, cz, nx, nz));
    this.knock(a, (J / m) * nx, (J / m) * nz, cx, cz, J * nx, J * nz);
    const dvCar = J / mc;
    this.events.carImpulse(-J * nx, -J * nz, cx, cz, dvCar);
    if (a.hitAge > 0.6 && vn > 1.2) {
      this.blame(a);
      if (vn > 4) this.crashedBy(a, vn, null);
    }
    a.hitAge = 0;
  }

  /**
   * Two vehicles touching: pushed apart (the lighter one moves more) and the closing speed shared by
   * mass and by where they met (restitution 0.2), with the spin that gives. `min`: closing speed to
   * assume at least. Returns the closing speed (0: already parting); the contact point is left in `at`.
   */
  private collide(a: Agent, o: Agent, nx: number, nz: number, depth: number, min = 0) {
    const ma = MASS[a.kind] ?? 1200, mo = MASS[o.kind] ?? 1200, wa = mo / (ma + mo);
    const c = contactPoint(a.x, a.z, a.yaw, a.half[0], a.half[2], o.x, o.z, o.yaw, o.half[0], o.half[2]);
    const cx = (this.at.x = c.x), cz = (this.at.z = c.z);
    const vn = Math.max(min, (this.velX(a) - this.velX(o)) * nx + (this.velZ(a) - this.velZ(o)) * nz);
    const J = vn <= 0.2 ? 0 : (1.2 * vn) / (give(ma, a.half[0], a.half[2], a.x, a.z, cx, cz, nx, nz) + give(mo, o.half[0], o.half[2], o.x, o.z, cx, cz, nx, nz));
    this.pushOff(a, -nx * depth * wa, -nz * depth * wa);
    this.pushOff(o, nx * depth * (1 - wa), nz * depth * (1 - wa));
    if (!J) return 0;
    this.knock(a, (-J / ma) * nx, (-J / ma) * nz, cx, cz, -J * nx, -J * nz);
    // (A gentle touch on one driving along only changes its speed.)
    this.bump(o, (J / mo) * nx, (J / mo) * nz, cx, cz);
    return vn;
  }
  private at = { x: 0, z: 0 };

  /** Two vehicles collide (a rough driver didn't stop): momentum exchange, spin, hazards, maybe a row. */
  private crashPair(a: Agent, o: Agent, nx: number, nz: number, depth: number) {
    const vn = this.collide(a, o, nx, nz, depth, 2);
    const cx = this.at.x, cz = this.at.z;
    a.blind = 0;
    a.blindOn = null;
    this.events.crash?.(cx, cz, vn);
    this.events.honk(o.kind, o.x, o.z);
    this.events.bark('hit', o.kind, o.x, o.z);
    a.crashed = FIGHT_KINDS.has(a.kind);
    o.crashed = FIGHT_KINDS.has(o.kind);
    if (a.crashed && o.crashed) this.crashedBy(a, vn, o);
  }

  /**
   * Pushed: move it, but never into a building. Against a wall it slides along it, and if there
   * is nowhere to go it stays put (the player's car is the one that stops). On its route the push
   * becomes an offset it drives out of, so it doesn't spring back.
   */
  private pushOff(a: Agent, mx: number, mz: number) {
    const now = this.cornersIn(a, a.x, a.z, a.yaw);
    const ok = (x: number, z: number) => !this.inB(a, x, z) && this.cornersIn(a, x, z, a.yaw) <= now;
    let dx = 0, dz = 0;
    if (ok(a.x + mx, a.z + mz)) {
      dx = mx;
      dz = mz;
    } else if (ok(a.x + mx, a.z)) dx = mx;
    else if (ok(a.x, a.z + mz)) dz = mz;
    a.x += dx;
    a.z += dz;
    if (a.knock <= 0) {
      a.cx += dx;
      a.cz += dz;
      // Pushed well off its line: it's being shoved along now, not driving.
      if (a.cx * a.cx + a.cz * a.cz > 2.25) this.knock(a, 0, 0, a.x, a.z, 0, 0);
    }
  }

  /** How many of a footprint's corners (slightly inset) are inside buildings. */
  private cornersIn(a: Agent, x: number, z: number, yaw: number) {
    const fx = Math.sin(yaw), fz = Math.cos(yaw), l = a.half[2] * 0.95, w = a.half[0] * 0.95;
    let n = 0;
    for (let u = -1; u <= 1; u += 2)
      for (let v = -1; v <= 1; v += 2) if (this.inB(a, x + fx * l * u + fz * w * v, z + fz * l * u - fx * w * v)) n++;
    return n;
  }

  /** Corners in buildings by side: +1 left side, +2 right side (front and back corners). */
  private wallSides(a: Agent) {
    const fx = Math.sin(a.yaw), fz = Math.cos(a.yaw), l = a.half[2] * 0.9, w = a.half[0] * 0.95;
    let m = 0;
    for (let u = -1; u <= 1; u += 2) {
      if (this.inB(a, a.x + fx * l * u + fz * w, a.z + fz * l * u - fx * w)) m |= 1;
      if (this.inB(a, a.x + fx * l * u - fz * w, a.z + fz * l * u + fx * w)) m |= 2;
    }
    return m;
  }

  /**
   * Knocks an agent off its path with a velocity change (m/s) from an impulse
   * (N·s) applied at a world point: spin from the lever arm, and a fall onto
   * its side for two-wheelers, carts and animals hit hard enough.
   */
  private knock(a: Agent, dvx: number, dvz: number, cx: number, cz: number, jx: number, jz: number) {
    const m = MASS[a.kind] ?? 1200;
    if (a.knock <= 0) {
      // Carry on with the motion it had.
      a.kvx = Math.sin(a.yaw) * a.speed;
      a.kvz = Math.cos(a.yaw) * a.speed;
      a.kspin = 0;
      this.release(a);
      a.ut = -1;
    }
    a.kvx += dvx;
    a.kvz += dvz;
    const rx = cx - a.x, rz = cz - a.z;
    a.kspin = Math.max(-6, Math.min(6, a.kspin + (rz * jx - rx * jz) / inertiaOf(m, a.half[0], a.half[2])));
    a.speed = 0;
    a.latV = 0;
    const dv = Math.hypot(dvx, dvz);
    a.knock = Math.max(a.knock, 1 + Math.min(3, dv * 0.25));
    const tipAt = TIPS[a.kind];
    // Falls away from the blow: which side depends on where the push points. (A three-wheeler goes
    // over from the side; shunted from behind it mostly rolls on.)
    const side = dvx * Math.cos(a.yaw) - dvz * Math.sin(a.yaw);
    const over = a.kind === 'auto' || a.kind === 'erick' ? Math.abs(side) + (dv - Math.abs(side)) * 0.4 : dv;
    if (tipAt !== undefined && over > tipAt && a.tipTo === 0) {
      a.tipTo = (side >= 0 ? -1 : 1) * Math.PI * 0.48;
      a.knock = Math.max(a.knock, 4 + Math.random() * 3);
    }
  }

  /** A sliding vehicle against the rest of the traffic: never through another one. */
  private slideInto(a: Agent) {
    for (const o of this.agents) {
      if (o === a || o.gone || o.g !== a.g || Math.abs(o.x - a.x) > 12 || Math.abs(o.z - a.z) > 12) continue;
      const h = satBoxes(a.x, a.z, a.yaw, a.half[0], a.half[2], o.x, o.z, o.yaw, o.half[0], o.half[2]);
      if (!h) continue;
      // Shoved along by someone: what it's pushed against is shoved too (a little less each time), else
      // the first one locks up against the next and the queue never gives.
      if (a.lean > 0.16 && a.lean * 0.9 > o.lean && (MASS[o.kind] ?? 1200) < 5000) {
        if (o.knock <= 0) this.knock(o, 0, 0, o.x, o.z, 0, 0);
        o.lean = a.lean * 0.9;
      }
      const vn = this.collide(a, o, h.nx, h.nz, h.depth);
      if (vn > 2.5 && a.bumpCd <= 0) {
        a.bumpCd = 0.4;
        this.events.crash?.(this.at.x, this.at.z, vn);
        if (vn > 4) {
          if (FIGHT_KINDS.has(o.kind)) o.crashed = true;
          if (!ANIMAL.has(o.kind)) this.events.honk(o.kind, o.x, o.z);
        }
      }
    }
  }

  /** Knocked: slide with friction, spin down, maybe lie on its side, then rejoin the road. */
  private knocked(a: Agent, dt: number) {
    a.knock -= dt;
    const v = Math.hypot(a.kvx, a.kvz);
    // Skidding tyres ~0.7 g; a bike or cart scraping on its side ~0.5 g; an animal rolling ~0.6 g.
    let mu = a.tipTo !== 0 ? 0.5 : ANIMAL.has(a.kind) ? 0.6 : 0.7;
    if (a.lean > 0) {
      a.lean -= dt;
      // Pushed along: it rolls the way it points, and scrubs its tyres sideways.
      if (a.tipTo === 0 && v > 1e-4) mu = roll(MASS[a.kind] ?? 1200) + 0.2 * Math.abs((a.kvx * Math.cos(a.yaw) - a.kvz * Math.sin(a.yaw)) / v);
    }
    const nv = Math.max(0, v - mu * G * dt);
    if (v > 1e-4) {
      a.kvx *= nv / v;
      a.kvz *= nv / v;
    }
    // A wall stops the slide: a front corner about to enter a building kills the
    // velocity into it (with a small bounce) instead of letting it pass through.
    // Checked at all four corners after the spin too, so a sideways slide or a spinning
    // tail can't swing into a wall either. (A corner already inside can still back out.)
    const nx = a.x + a.kvx * dt, nz = a.z + a.kvz * dt, nyaw = a.yaw + a.kspin * dt;
    const now = this.cornersIn(a, a.x, a.z, a.yaw);
    // A post in the way of the leading end (only on this map: the posts are the game's).
    let post = false;
    if (nv > 1.5 && this.posts && a.offX === 0 && a.offZ === 0) {
      const f = (a.kvx * Math.sin(nyaw) + a.kvz * Math.cos(nyaw) >= 0 ? 1 : -1) * a.half[2];
      post = this.posts(nx + Math.sin(nyaw) * f, nz + Math.cos(nyaw) * f, a.half[0]);
    }
    // (A ramp stops it like a wall, unless it's already on it.)
    const ramp = this.obsBoxes.length > 0 && !this.onRamp(a, a.x, a.z, a.yaw) && this.onRamp(a, nx, nz, nyaw);
    if (post || ramp || this.inB(a, nx, nz) || this.cornersIn(a, nx, nz, nyaw) > now) {
      if (nv > 3 && a.bumpCd <= 0) {
        this.events.crash?.(a.x, a.z, nv * 0.6);
        a.bumpCd = 0.5;
      }
      a.kvx *= -0.2;
      a.kvz *= -0.2;
      a.kspin *= -0.3;
    } else {
      a.x = nx;
      a.z = nz;
      a.yaw = nyaw;
    }
    if (a.lean > 0 && nv < 1) this.swing(a, dt);
    this.slideInto(a);
    a.kspin *= Math.max(0, 1 - dt * 2.5);
    // A bus or truck stands on its tyres at both ends: they hold it against being swung round.
    if ((MASS[a.kind] ?? 1200) > 5000) a.kspin -= Math.max(-1.7 * dt, Math.min(1.7 * dt, a.kspin));
    a.tip += (a.tipTo - a.tip) * Math.min(1, dt * 7);
    if (nv > 0.2) {
      // Still sliding: not over yet (its place on the route is still where it was hit).
      a.knock = Math.max(a.knock, 0.05);
      return;
    }
    if (a.knock > 0) return;
    // Back on its feet / wheels, then back onto the nearest road.
    if (a.tipTo !== 0) {
      a.tipTo = 0;
      a.knock = 1.2;
      return;
    }
    if (Math.abs(a.tip) > 0.05) {
      a.knock = 0.1;
      return;
    }
    a.tip = 0;
    this.rejoin(a);
  }

  /** Shoved but going nowhere (wedged across a lane): it swings round along the road, so it can roll on. */
  private swing(a: Agent, dt: number) {
    const near = a.g.nearest(a.x - a.offX, a.z - a.offZ, 12);
    if (!near) return;
    const t = a.g.sample(near.edge, near.s, this.tmp);
    // Whichever way along the road is nearer.
    let d = Math.atan2(t.dx, t.dz) - a.yaw;
    d -= Math.PI * Math.round(d / Math.PI);
    const yaw = a.yaw + Math.max(-dt, Math.min(dt, d));
    const now = this.cornersIn(a, a.x, a.z, a.yaw);
    if (this.cornersIn(a, a.x, a.z, yaw) <= now) a.yaw = yaw;
    else {
      // A corner scrapes the wall: towards the middle of the road first.
      const k = Math.min(1, dt * 0.8), x = a.x + (t.x + a.offX - a.x) * k, z = a.z + (t.z + a.offZ - a.z) * k;
      if (this.cornersIn(a, x, z, yaw) <= now) {
        a.x = x;
        a.z = z;
        a.yaw = yaw;
      }
    }
  }

  /** Back onto the nearest road where it lies, to drive off from there (no jump: see rebase). */
  private rejoin(a: Agent) {
    const g = a.g, kind = a.kind;
    const near = g.nearest(a.x - a.offX, a.z - a.offZ, 30, (e) => e.cls !== 'footway' && (!e.pedestrian || PED_OK.has(kind)) && this.fits(g, e, kind));
    if (!near) {
      a.knock = 2;
      a.gone = true;
      return;
    }
    const t = g.sample(near.edge, near.s, this.tmp);
    a.edge = near.edge;
    a.s = near.s;
    a.dir = Math.sin(a.yaw) * t.dx + Math.cos(a.yaw) * t.dz >= 0 || near.edge.oneway ? 1 : -1;
    // Where it lies, even off the carriageway: it steers back into lane as it drives off.
    // (nearest's lat is + to the right of a→b; ours is + to the left of travel.)
    a.lat = -near.lat * a.dir;
    a.latV = 0;
    a.latHome = a.latTarget = this.laneHome(near.edge, kind);
    a.prev = null;
    a.r0 = minWindow(a.edge);
    a.ut = -1;
    this.setupNext(a);
    a.speed = 0;
    a.kvx = a.kvz = a.kspin = 0;
    this.rebase(a);
    if (a.crashed) a.wreck = 6 + Math.random() * 6;
  }

  /**
   * At a seam: carry on along the same road in the neighbouring map. False if it isn't loaded
   * (or the road doesn't go on), and the vehicle turns round instead.
   */
  private transfer(a: Agent) {
    const nb = this.nb;
    if (!nb) return false;
    let h: RoadGraph, ox: number, oz: number;
    if (a.g === this.graph) {
      h = nb.graph;
      ox = nb.frame.x;
      oz = nb.frame.z;
    } else if (a.g === nb.graph) {
      h = this.graph;
      ox = oz = 0;
    } else return false;
    const kind = a.kind;
    // Just past the line, so the match is the road going on, not the one ending here.
    const fx = Math.sin(a.yaw), fz = Math.cos(a.yaw);
    const near = h.nearest(a.x + fx * 2 - ox, a.z + fz * 2 - oz, 8, (e) => e.cls !== 'footway' && (!e.pedestrian || PED_OK.has(kind)) && this.fits(h, e, kind));
    if (!near) return false;
    const t = h.sample(near.edge, near.s, this.tmp);
    const fwd = fx * t.dx + fz * t.dz >= 0;
    if (near.edge.oneway && !fwd) return false;
    this.release(a);
    a.g = h;
    a.offX = ox;
    a.offZ = oz;
    a.edge = near.edge;
    a.s = near.s;
    a.dir = fwd ? 1 : -1;
    a.lat = Math.max(-near.edge.halfW, Math.min(near.edge.halfW, -near.lat * a.dir));
    a.latHome = a.latTarget = this.laneHome(near.edge, kind);
    a.prev = null;
    a.r0 = minWindow(a.edge);
    this.setupNext(a);
    this.rebase(a);
    return true;
  }

  /** Starts a U-turn from here (to the right, across the road), radius to suit the road. */
  private beginUturn(a: Agent) {
    this.pathPose(a);
    const p = this.pose;
    const lx = p.tz, lz = -p.tx;
    // Centre line point and heading here.
    a.utX = p.x - a.offX - lx * a.lat;
    a.utZ = p.z - a.offZ - lz * a.lat;
    a.utY = p.y;
    a.utFx = p.tx;
    a.utFz = p.tz;
    const out = this.laneHome(a.edge, a.kind);
    a.utR = Math.max(1, Math.min((a.lat + out) / 2, (a.lat + a.edge.halfW - a.half[0]) / 2));
    a.utLat = a.lat;
    a.ut = 0;
    a.latV = 0;
    // The drawn pose stays put; rebase takes up the crab angle.
    this.rebase(a);
  }

  private endUturn(a: Agent) {
    a.ut = -1;
    a.dir = -a.dir as 1 | -1;
    a.lat = 2 * a.utR - a.utLat;
    a.latV = 0;
    a.latHome = a.latTarget = this.laneHome(a.edge, a.kind);
    a.prev = null;
    a.r0 = minWindow(a.edge);
    this.setupNext(a);
    this.rebase(a);
  }

  // ---- The frame ----

  update(dt: number, px: number, pz: number, pyaw: number, pspeed: number, hours: number, weather: string) {
    dt = Math.min(dt, 0.05);
    this.dtNow = dt;
    this.time += dt;
    this.frame++;
    this.fill -= dt;
    this.crashCd -= dt;
    this.rageCd -= dt;
    this.nb = this.neighbour?.() ?? null;
    this.pX = px;
    this.pZ = pz;
    this.pYaw = pyaw;
    const nb = this.nb;
    // Spawn / despawn, out of sight.
    const target = this.target(hours, weather);
    const filling = this.fill > 0;
    for (let i = 0; i < 3 && this.agents.length < target; i++) this.trySpawn(px, pz, filling ? FILL_MIN : SPAWN_MIN, filling);
    let trimmed = false;
    for (let i = this.agents.length - 1; i >= 0; i--) {
      const a = this.agents[i];
      // On a map that is no longer loaded: leave once nobody sees.
      if (a.g !== this.graph && (!nb || a.g !== nb.graph)) a.gone = true;
      else if (nb && a.g === nb.graph) {
        a.offX = nb.frame.x;
        a.offZ = nb.frame.z;
      }
      const d = Math.hypot(a.x - px, a.z - pz);
      let drop = false;
      if (d > DESPAWN) drop = !this.seen(a) || d > DESPAWN * 1.5;
      else if (a.gone) drop = !this.seen(a);
      else if (!trimmed && this.agents.length > target + 10 && d > SPAWN_MIN && a.rage <= 0 && !this.seen(a)) drop = trimmed = true;
      if (drop) {
        this.remove(a);
        this.agents.splice(i, 1);
      }
    }

    const pfx = Math.sin(pyaw), pfz = Math.cos(pyaw);
    const P = this.player;
    const n = this.agents.length;
    const dt0 = dt;
    for (let i = 0; i < n; i++) {
      const a = this.agents[i];
      // Far and outside the view: think every other frame (on a double step).
      const dpx = a.x - px, dpz = a.z - pz;
      const step = a.knock <= 0 && dpx * dpx + dpz * dpz > 140 * 140 && !this.inView(a) ? 2 : 1;
      if ((this.frame + a.id) % step) continue;
      const dt = dt0 * step;
      const b = BEHAVIOUR[a.kind];
      a.hitAge += dt;
      a.bumpCd -= dt;
      const light = this.swept(a);
      const near = Math.abs(a.x - px) < 11 && Math.abs(a.z - pz) < 11;
      if (light) {
        if (near) this.contact(a, px, pz, pyaw);
      } else if (a.simId) this.leanOn(a, px, pz, pyaw, dt);
      if (a.knock > 0) {
        this.knocked(a, dt);
        continue;
      }
      const fx = Math.sin(a.yaw), fz = Math.cos(a.yaw);
      a.honkCd -= dt;
      a.nearCd -= dt;
      a.blind -= dt;
      a.ghost -= dt;
      if (a.blind <= 0) {
        a.blindOn = null;
        a.blindPlayer = false;
      }
      const animal = ANIMAL.has(a.kind);

      // What is ahead in our path (agents and the player), and how much room either side.
      let gap = 60, vl = 0;
      let leader: Agent | null = null;
      let byPlayer = false;
      let roomL = 9, roomR = 9, oncoming = false, leadSd = 0;
      // Through a junction it holds, a vehicle doesn't wait for those waiting at its stop lines.
      const holdN = a.hold ? a.holdNode : -1;
      for (let j = 0; j < n; j++) {
        if (j === i) continue;
        const o = this.agents[j];
        const dx = o.x - a.x, dz = o.z - a.z;
        if (dx * dx + dz * dz > 1800) continue;
        const f = dx * fx + dz * fz, sd = dx * fz - dz * fx;
        // Its footprint in our frame (turned across us, it's wider and shorter).
        const along = Math.sin(o.yaw) * fx + Math.cos(o.yaw) * fz, across = Math.sqrt(Math.max(0, 1 - along * along));
        const ow = o.half[0] * Math.abs(along) + o.half[2] * across, ol = o.half[2] * Math.abs(along) + o.half[0] * across;
        const ws = a.half[0] + ow;
        if (Math.abs(f) < a.half[2] + ol + 0.5) {
          if (sd > 0.1) roomL = Math.min(roomL, sd - ws);
          else if (sd < -0.1) roomR = Math.min(roomR, -sd - ws);
        }
        if (f <= 0 || o === a.blindOn || (a.ghost > 0 && o.id === a.lead)) continue;
        if (Math.abs(sd) > ws + 0.25) continue;
        const g = f - a.half[2] - ol;
        if (g < gap) {
          if (holdN >= 0 && !o.hold && o.speed < 1.5 && o.endKind === 0 && o.g === a.g && along < 0.5 && g > 0.3 && this.endNode(o) === holdN) continue;
          gap = g;
          leader = o;
          leadSd = sd;
          vl = Math.max(0, this.velX(o) * fx + this.velZ(o) * fz);
          oncoming = along < -0.3 && o.knock <= 0;
        }
      }
      {
        const dx = px - a.x, dz = pz - a.z;
        const f = dx * fx + dz * fz, sd = dx * fz - dz * fx;
        if (Math.abs(f) < a.half[2] + P.hl + 0.5 && Math.abs(f) < 40) {
          if (sd > 0.1) roomL = Math.min(roomL, sd - a.half[0] - P.hw);
          else if (sd < -0.1) roomR = Math.min(roomR, -sd - a.half[0] - P.hw);
        }
        if (!a.blindPlayer && f > 0 && f < 45 && Math.abs(sd) < a.half[0] + P.hw + 0.25) {
          const g = f - a.half[2] - P.hl;
          if (g < gap) {
            gap = g;
            leader = null;
            leadSd = sd;
            byPlayer = true;
            vl = Math.max(0, pspeed * (pfx * fx + pfz * fz));
          }
        }
      }
      // Race rivals: driven by the race, not the traffic, but traffic sees them like any car.
      for (const o of this.others) {
        const dx = o.x - a.x, dz = o.z - a.z;
        if (dx * dx + dz * dz > 1800) continue;
        const f = dx * fx + dz * fz, sd = dx * fz - dz * fx;
        if (Math.abs(f) < a.half[2] + o.hl + 0.5) {
          if (sd > 0.1) roomL = Math.min(roomL, sd - a.half[0] - o.hw);
          else if (sd < -0.1) roomR = Math.min(roomR, -sd - a.half[0] - o.hw);
        }
        if (f > 0 && Math.abs(sd) < a.half[0] + o.hw + 0.25) {
          const g = f - a.half[2] - o.hl;
          if (g < gap) {
            gap = g;
            leader = null;
            leadSd = sd;
            byPlayer = false;
            vl = Math.max(0, o.vx * fx + o.vz * fz);
          }
        }
      }

      // Gridlock: waiting on something that is (through others) waiting on us. The one that has
      // waited longest squeezes past slowly; one stuck for long goes once nobody sees.
      if (a.ghost <= 0) a.lead = byPlayer ? -1 : leader ? leader.id : 0;
      if (a.speed < 0.3 && gap < 3 && a.wreck <= 0 && a.rage <= 0 && !animal && a.kind !== 'chaat') a.waitT += dt;
      else a.waitT = 0;
      if (a.waitT > 6 && a.ghost <= 0 && a.lead > 0 && !oncoming && a.rev === 0 && this.waitsOn(a)) {
        a.ghost = 3;
        a.waitT = 0;
      }
      if (a.waitT > 30 && !this.seen(a)) a.gone = true;

      const L = a.edge.len;
      const u = a.dir > 0 ? a.s : L - a.s;
      const toEnd = L - u;

      // Head-on in a narrow street: after 3 s one of the two backs up (to the kerb, a wider bit or
      // the junction behind) and waits for the other to pass. Both pick the same one: whoever has
      // more room behind, else the lower id. Still jammed after 15 s with both out of sight: one goes.
      const faceOff = oncoming && leader !== null && gap < 6 && Math.abs(a.speed) < 0.3 && Math.abs(leader.speed) < 0.3 && a.ut < 0 && leader.ut < 0;
      // (A nudge from something else doesn't start the wait all over.)
      a.jamT = faceOff || a.rev === 1 ? a.jamT + dt : Math.max(0, a.jamT - dt * 2);
      if (faceOff && a.rev === 0 && a.jamT > 3 && leader!.rev === 0) {
        const mine = this.backRoom(a), theirs = this.backRoom(leader!);
        // (Off the railway tracks first.)
        const me = a.overTracks > 0 !== leader!.overTracks > 0 ? leader!.overTracks > 0 : Math.abs(mine - theirs) > 1 ? mine > theirs : a.id < leader!.id;
        // (Even boxed in: those behind it back up first, see below.)
        if (me) this.startRev(a, 1, leader!.id);
        else this.startRev(leader!, 1, a.id);
      }
      // Something backing up towards us: back up too, if we can.
      // (Joined even with no room yet: the one at the back of the queue starts it moving.)
      if (a.rev === 0 && leader && !oncoming && (leader.rev === 1 || leader.rev === 2) && gap < 3) this.startRev(a, 2, leader.id);
      // Pulled up at an angle behind one that can't get out round its obstacle: give it room.
      else if (a.rev === 0 && leader && !oncoming && a.waitT > 5 && Math.abs(leader.speed) < 0.3 && Math.abs(leadSd) > (a.half[0] + leader.half[0]) * 0.4 && this.backRoom(a) > 1.5) this.startRev(a, 4, leader.id);
      if (a.jamT > 15 && leader && !this.seen(a) && !this.seen(leader)) (a.id < leader.id ? a : leader).gone = true;

      // A barrier ahead: stop at the line while it is shut (unless too close to), slow through a toll.
      const gate = a.ut < 0 && this.gates.size && a.g === this.graph ? this.gateAhead(a, toEnd) : null;
      const line = gate ? this.gateD - a.half[2] : 0;
      // (Behind it are tracks: from here until it is off them, it waits for nobody.)
      if (gate && gate.beyond > 0 && line <= 0) a.overTracks = gate.beyond + a.half[2] + this.gateD;
      // (Back over them by a link between the carriageways, past no gate: the same, until it is off them.)
      else if (a.overTracks <= 0 && this.onTracks.size && a.g === this.graph && this.amongTracks(a.edge, a.s)) a.overTracks = 1;
      const over = a.overTracks > 0;

      // Junction ahead: wait for whoever is crossing.
      if (a.ut < 0 && !over) gap = Math.min(gap, this.junctionGap(a, toEnd));

      let held = false;
      if (gate && line > -0.4) {
        // (Open, but someone slow is still on the far side: no driving onto the tracks to wait there.)
        // Nor onto a narrow one with someone coming over it: no meeting head on between the rails.
        const full = gate.beyond > 0 && !!leader && gap > line && (oncoming
          ? leader.overTracks > 0 && a.edge.halfW < 3.2
          : vl < 5 && gap < line + gate.beyond + a.half[2] * 2 + 1.5);
        if ((gate.shut || full) && line > (a.speed * a.speed) / (2 * b.dec) - 0.5 && line < gap) {
          gap = Math.max(0, line);
          vl = 0;
          held = line < 14;
        }
      }

      // Speed: the road's, slower into turns and U-turns, nothing while stopped for a reason.
      let want = a.vmax * (a.edge.rank <= 1 ? 0.6 : a.edge.cls === 'motorway' ? 1.7 : 1);
      const bc = a.idm.b;
      let cap = Infinity;
      if (a.ut >= 0) cap = a.kind === 'bike' ? 3.5 : 2.5;
      else if (a.endKind === 0) cap = approach(a.vTurn, toEnd, bc);
      else if (a.endKind === 1) cap = approach(2.5, this.uturnStart(a) - u, bc);
      if (gate) cap = Math.min(cap, approach(gate.vmax, line, bc * 0.6));
      if (animal) {
        a.idle -= dt;
        // Knocked, or with a car waiting on it for a few seconds, it moves on instead of blocking the lane.
        a.crowded = Math.max(0, a.crowded + (a.idle > 0 && this.waitedOn(a, px, pz) ? dt : -dt));
        if (a.crowded > 4 || a.stun > 0 || over) a.idle = Math.min(a.idle, 0);
        want = a.idle > 0 ? 0 : a.vmax;
        // Cows amble for a few seconds; dogs trot off further, then flop down again.
        if (a.idle < (a.kind === 'dog' ? -15 : -8)) a.idle = a.kind === 'dog' ? 6 + Math.random() * 25 : 10 + Math.random() * 40;
      } else if (a.kind === 'chaat') want = 0;
      // On the tracks everybody steps on it, a man with a handcart too.
      if (over && a.kind !== 'chaat') want = Math.max(want, animal ? 2 : 4);
      if (a.stun > 0) {
        a.stun -= dt;
        want = 0;
      }
      if (a.ghost > 0) want = Math.min(want, 2.5);
      if (a.wreck > 0 || a.rage > 0 || a.ragePending) {
        a.wreck -= dt;
        want = 0;
        if (a.rage > 0) a.rage -= dt;
        if (a.ragePending) this.startRage(a, px, pz);
        if (a.wreck <= 0 && a.rage <= 0 && !a.ragePending) a.crashed = false;
      }

      // A rough driver sometimes doesn't look: closing fast on the car ahead (or the player), in
      // view of the player, it fails to brake (a real crash follows: see below).
      if (a.mean && a.blind <= 0 && this.crashCd <= 0 && gap > 1.5 && gap < 30 && a.speed - vl > 2 && gap / (a.speed - vl) < 2.6 && Math.random() < dt * 2) {
        const dp = Math.hypot(a.x - px, a.z - pz);
        if (dp > 12 && dp < 160 && this.seen(a) && (leader || byPlayer)) {
          a.blind = 3;
          a.blindOn = leader;
          a.blindPlayer = byPlayer;
          this.crashCd = 14 + Math.random() * 18;
          gap = 60;
          vl = 0;
          want = Math.max(want, a.speed);
        }
      }
      // ...or takes a corner too fast and spins out.
      if (a.mean && a.endKind === 0 && this.crashCd <= 0 && toEnd < 8 && a.vTurn < 7 && a.speed > 6 && Math.random() < dt * 0.25) {
        const dp = Math.hypot(a.x - px, a.z - pz);
        if (dp > 15 && dp < 110 && this.seen(a)) {
          this.crashCd = 14 + Math.random() * 18;
          const side = Math.random() < 0.5 ? 1 : -1;
          this.knock(a, fz * side * 3, -fx * side * 3, a.x + fx * a.half[2], a.z + fz * a.half[2], fz * side * 5000, -fx * side * 5000);
          a.kspin += side * 1.5;
          a.crashed = true;
          this.events.honk(a.kind, a.x, a.z);
          this.events.crash?.(a.x, a.z, 3);
          continue;
        }
      }

      // Intelligent Driver Model: smooth starts, stops and queues.
      const v0 = a.speed;
      if (a.blind > 0 && a.blindOn) {
        // Not looking: keeps its speed.
        a.speed = Math.max(a.speed, speedStep(a.speed, want, cap, 60, 0, a.idm, dt));
      } else {
        a.speed = speedStep(a.speed, want, cap, gap, vl, a.idm, dt);
        if (gap <= 0) a.speed = Math.min(a.speed, vl * 0.9);
      }

      this.revSide = true;
      if (a.rev > 0) this.reversing(a, u, v0, dt);

      // Delhi lane discipline: squeeze past slow things on the right, drift back left after.
      const stuck = gap < 12 && a.speed < want * 0.6 && want > 1 && !held;
      a.blocked = stuck ? a.blocked + dt : Math.max(0, a.blocked - dt * 2);
      const room = a.edge.halfW - a.half[0] - 0.15;
      const nearEnd = a.endKind === 0 && toEnd < a.r1 + 3;
      const home = nearEnd ? a.nextHome : a.latHome;
      // Something stopped for good in the way (a wreck, a row, a stall, a cow, the player parked):
      // go round it on the right (or the left) if there's room, using the other half of the road
      // if need be; if not, wait behind it.
      const parked = vl < 0.5 && gap < 10 && a.blocked > 0.8 && (leader
        ? leader.crashed || leader.rage > 0 || leader.ragePending || leader.kind === 'chaat' || (ANIMAL.has(leader.kind) && leader.speed < 0.3)
        : byPlayer && Math.abs(pspeed) < 0.5 && a.blocked > 2);
      if (a.blocked > (a.mean ? 0.3 : 0.8) && (b.weave > 0 || parked) && a.edge.halfW > 2.2) {
        if (parked) {
          let lw = P.hw;
          if (leader) {
            const al = Math.abs(Math.sin(leader.yaw) * fx + Math.cos(leader.yaw) * fz);
            lw = leader.half[0] * al + leader.half[2] * Math.sqrt(Math.max(0, 1 - al * al));
          }
          const ws = a.half[0] + lw + 0.5;
          const cL = a.lat + leadSd + ws, cR = a.lat + leadSd - ws;
          const okL = cL <= room, okR = cR >= -room && !this.intoOncoming(a, cR, gap);
          if (okR && (!okL || Math.abs(cR - a.lat) <= Math.abs(cL - a.lat) + 1)) a.latTarget = cR;
          else if (okL) a.latTarget = cL;
        } else if (Math.abs(a.latTarget - home) < 0.5) {
          // Overtake on the right; bikes sometimes undertake on the left; rough drivers take either side.
          const left = a.mean ? roomL > roomR : a.kind === 'bike' && Math.random() < 0.3;
          const lt = home + (2.2 + b.weave) * (left ? 1 : -1);
          // (Not out into the other half with something coming: it would only meet it head on; nor
          // past a standing queue on a narrow road, where there'd be no way back in.)
          const queue = vl < 1 && a.edge.halfW < 4.5 && !a.edge.oneway && lt - a.half[0] < 0;
          if (left || (!queue && !this.intoOncoming(a, lt, gap))) a.latTarget = lt;
        }
      } else if (a.blocked === 0 && Math.random() < dt * (a.mean ? 1.2 : 0.4)) {
        a.latTarget = home + (Math.random() - 0.5) * b.weave * (a.mean ? 2.5 : 1);
      } else if (nearEnd && a.blocked === 0) a.latTarget = home;
      // Someone coming the other way in our path: both keep left to pass.
      if (oncoming && gap < 18) a.latTarget = Math.max(a.latTarget, home + 1);
      // Backing up out of the way: over to our kerb.
      if (a.rev === 1 || a.rev === 3) a.latTarget = room;
      // Between the booths of a toll: the nearest lane, and no changing it in the queue.
      if (gate?.lanes && this.gateD < 75) {
        let to = gate.lanes[0];
        for (const l of gate.lanes) if (Math.abs(l - a.lat) < Math.abs(to - a.lat)) to = l;
        a.latTarget = to;
      }
      a.latTarget = Math.max(-room, Math.min(room, a.latTarget));
      // (Following someone to it: round it only once first in line.)
      this.leadGap = leader && !oncoming ? gap : 60;
      let steer = this.avoid(a, a.latTarget, room, toEnd);
      // A fixed obstacle in our line: brake for it as for a stopped car (never into it).
      const og = this.obsGap;
      if (og < 40 && a.rev === 0) {
        a.speed = Math.min(a.speed, speedStep(v0, want, cap, og, 0, a.idm, dt));
        if (og <= 0.05) a.speed = 0;
      }
      if (!this.revSide) steer = a.lat;
      // Don't swerve into someone alongside (a rough driver cuts it fine).
      const margin = a.mean ? 0.05 : 0.35;
      if (steer > a.lat) steer = Math.min(steer, a.lat + Math.max(0, roomL - margin));
      else steer = Math.max(steer, a.lat - Math.max(0, roomR - margin));
      // Lateral speed in proportion to speed (no sliding sideways at a standstill), eased.
      // (Face to face, they edge aside even when stopped.)
      // (Face to face, or stopped behind an obstacle with a way round, they edge aside even when stopped.)
      const edge = (oncoming && gap < 10) || a.rev === 1 || a.rev === 3 || (og < 8 && Math.abs(steer - a.lat) > 0.1) || (parked && Math.abs(a.latTarget - a.lat) > 0.1);
      const maxR = Math.max(edge ? 0.6 : 0, Math.min(a.mean ? 3.5 : 2.2, Math.abs(a.speed) * (a.mean ? 0.35 : 0.25)));
      const mr = this.besideObs ? Math.min(maxR, 0.25) : maxR;
      const vDes = Math.max(-mr, Math.min(mr, (steer - a.lat) * 1.6));
      const la = (a.mean ? 6 : 3.5) * dt;
      a.latV += Math.max(-la, Math.min(la, vDes - a.latV));
      a.lat += a.latV * dt;
      if (a.ut < 0) this.fitLat(a, dt);

      // Horns: held up for a while, or a cow in the way; rough drivers at anything.
      const honky = a.mean ? a.blocked > 0.4 || (gap < 10 && vl < a.speed - 1) : a.blocked > 1.2;
      if (honky && a.honkCd <= 0 && !animal && a.kind !== 'thela' && a.kind !== 'chaat' && a.wreck <= 0) {
        a.honkCd = a.mean ? 0.8 + Math.random() * 1.5 : 1.5 + Math.random() * 3;
        this.events.honk(a.kind, a.x, a.z);
        if (byPlayer && Math.random() < (a.mean ? 0.7 : 0.4)) this.events.bark('blocking', a.kind, a.x, a.z);
      }

      // Advance along the route.
      const ds = a.speed * dt;
      if (over) a.overTracks -= ds;
      if (a.ut >= 0) {
        a.ut += ds / a.utR;
        if (a.ut >= Math.PI) {
          a.ut = Math.PI;
          this.pathPose(a);
          this.endUturn(a);
        }
      } else {
        a.s += a.dir * advance(ds, a.k, a.lat, a.curv);
        let u2 = a.dir > 0 ? a.s : L - a.s;
        // (Backing up: no further than the start of this road.)
        if (u2 < 0.3 && a.speed < 0) {
          a.s = a.dir > 0 ? 0.3 : L - 0.3;
          u2 = 0.3;
          a.speed = 0;
        }
        if (a.endKind === 1 && u2 >= this.uturnStart(a) && !animal) {
          a.s = a.dir > 0 ? Math.min(a.s, L) : Math.max(a.s, 0);
          this.beginUturn(a);
        } else if (u2 > L) {
          const over = u2 - L;
          if (a.endKind === 0 && a.next) {
            const node = this.endNode(a);
            a.prev = a.edge;
            a.prevDir = a.dir;
            a.edge = a.next;
            a.dir = a.nextDir;
            a.s = a.dir > 0 ? over : a.edge.len - over;
            a.r0 = a.r1;
            a.latHome = a.nextHome;
            if (a.hold && a.holdNode !== node) this.release(a);
            this.setupNext(a);
          } else {
            a.s = a.dir > 0 ? L : 0;
            if (a.endKind === 2 && this.transfer(a)) {
              // On the next map's road now.
            } else if (animal) {
              // Animals just turn round where they are.
              a.dir = -a.dir as 1 | -1;
              a.prev = null;
              a.r0 = minWindow(a.edge);
              this.setupNext(a);
              this.rebase(a);
            } else this.beginUturn(a);
          }
        }
      }
      // Release a junction once we're clear of it.
      if (a.hold && a.holdNode !== this.endNode(a)) {
        const fromStart = a.dir > 0 ? a.s : a.edge.len - a.s;
        const startNode = a.dir > 0 ? a.edge.a : a.edge.b;
        if (startNode !== a.holdNode || fromStart > this.nodeR(a.g, a.holdNode) + a.half[2] + 1) this.release(a);
      }

      // Drawn pose: the route plus what's left of any offset, driven out over a few metres.
      const yaw = this.pathPose(a);
      a.k = this.pose.k;
      a.curv = this.curv;
      if (a.cx !== 0 || a.cz !== 0 || a.cyaw !== 0) {
        // (Next to a ramp, a vehicle still turned from a knock straightens up even at a crawl.)
        // (Likewise a stall or an animal knocked askew: it's pushed straight / turns round.)
        let pivot = Math.abs(a.cyaw) > 0.03 && Math.abs(a.speed) < 1.5 && (this.besideObs || this.obsGap < 8 || a.kind === 'chaat' || animal);
        // (Not if turning would swing a corner onto the ramp.)
        if (pivot && this.obsBoxes.length && this.onRamp(a, a.x, a.z, yaw + a.cyaw * Math.exp(-dt / 0.8))) pivot = false;
        const fp = Math.exp(-Math.abs(ds) / 4.5), fy = Math.exp(-Math.abs(ds) / 3.5 - (pivot ? dt / 0.8 : 0));
        a.cx = Math.abs(a.cx) < 1e-3 ? 0 : a.cx * fp;
        a.cz = Math.abs(a.cz) < 1e-3 ? 0 : a.cz * fp;
        a.cyaw = Math.abs(a.cyaw) < 1e-4 ? 0 : a.cyaw * fy;
      }
      a.x = this.pose.x + a.cx;
      a.z = this.pose.z + a.cz;
      a.y = this.pose.y + 0.03;
      a.yaw = yaw + a.cyaw;

      // Walls: through a junction or a tight lane, a corner that would clip a building steers it off.
      const dp2 = (a.x - px) ** 2 + (a.z - pz) ** 2;
      const atJunction = u < a.r0 + a.half[2] + 3 || toEnd < a.r1 + a.half[2] + 3 || a.ut >= 0;
      if (dp2 < 150 * 150 && !animal && (this.frame + a.id) % (atJunction ? 2 : 6) === 0) {
        const w = this.wallSides(a);
        if (w === 1 || w === 2) {
          // (Never off the road: only as far as the carriageway goes.)
          const lim = Math.max(0, a.edge.halfW - a.half[0] - 0.1);
          let push = (w === 1 ? -1 : 1) * Math.min(3, 1 + Math.abs(a.speed) * 0.3) * dt * (a.ut >= 0 ? 0 : 1);
          push = Math.max(-lim - a.lat, Math.min(lim - a.lat, push));
          if (a.rev > 0) push = 0;
          a.lat += push;
          a.latTarget += push;
          a.x += fz * push;
          a.z -= fx * push;
        }
      }

      // A rough driver not looking: does it hit what it didn't see?
      if (a.blind > 0 && a.blindOn && !a.blindOn.gone) {
        const o = a.blindOn;
        const hit = satBoxes(a.x, a.z, a.yaw, a.half[0], a.half[2], o.x, o.z, o.yaw, o.half[0], o.half[2]);
        if (hit) this.crashPair(a, o, hit.nx, hit.nz, hit.depth);
      }

      // Near misses with the player.
      const dx = px - a.x, dz = pz - a.z;
      if (a.nearCd <= 0 && dx * dx + dz * dz < 36 && Math.abs(pspeed) > 11) {
        const f = Math.abs(dx * fx + dz * fz), sd = Math.abs(dx * fz - dz * fx);
        if (f < a.half[2] + 2.2 && sd < a.half[0] + 2.1 && sd > a.half[0] + 0.85) {
          a.nearCd = 4;
          this.events.nearMiss(a);
          if (Math.random() < 0.35) this.events.bark('nearMiss', a.kind, a.x, a.z);
        }
      }
    }
    for (let i = this.agents.length - 1; i >= 0; i--) {
      const a = this.agents[i];
      // Lost off the map (no road to rejoin): only once out of sight.
      if (a.gone && a.knock > 0 && !this.seen(a)) {
        this.remove(a);
        this.agents.splice(i, 1);
      }
    }

    this.syncPhysics(px, pz);
    this.track(hours < 6.4 || hours > 18.4 || weather === 'fog' || weather === 'rain' || weather === 'dust');
  }

  /** Whether the chain of vehicles a waits behind comes back to it. */
  private waitsOn(a: Agent) {
    let o = this.byId.get(a.lead);
    for (let k = 0; k < 8 && o; k++) {
      if (o.lead === a.id) return true;
      if (o.speed > 0.5) return false;
      o = o.lead > 0 ? this.byId.get(o.lead) : undefined;
    }
    return false;
  }

  /** Where on this road a U-turn starts, so the nose never passes the end. */
  private uturnStart(a: Agent) {
    const out = this.laneHome(a.edge, a.kind, 0.5);
    const R = Math.max(1, (a.lat + out) / 2);
    return Math.max(0, a.edge.len - R - a.half[2] - 0.5);
  }

  private syncPhysics(px: number, pz: number) {
    const B = this.boxes;
    B.begin(this.dtNow);
    for (const a of this.agents) {
      if (this.swept(a)) {
        if (a.simId) this.sim.removeNpc(a.simId);
        a.simId = 0;
        continue;
      }
      const d = Math.hypot(a.x - px, a.z - pz);
      if (!a.simId && d < PHYS_IN) a.simId = this.sim.addNpc(a.half[0], a.half[1], a.half[2]);
      else if (a.simId && d > PHYS_OUT) {
        this.sim.removeNpc(a.simId);
        a.simId = 0;
      }
      if (a.simId) B.put(a.simId, a.x, a.y, a.z, a.yaw, this.velX(a), this.velZ(a), a.knock > 0 ? a.kspin : 0);
    }
    B.end();
  }

  /**
   * Puts what is in view into the meshes, for the camera as it stands: the nearer, the finer, and
   * shadows only near by (also of vehicles just outside the picture). Called each time the scene is drawn.
   */
  private place() {
    const cam = this.cam;
    if (!cam) return;
    // The scene is drawn more than once a frame (reflections): once is enough. A frame in which nothing
    // has moved is placed once more, so that the motion vectors come to rest.
    const now = document.timeline.currentTime;
    if (!this.moved && now === this.placedAt) return;
    cam.updateMatrixWorld();
    if (!this.moved && this.still && this.drawnFrom.equals(cam.matrixWorld)) return;
    this.still = !this.moved;
    this.moved = false;
    this.placedAt = now;
    this.drawnFrom.copy(cam.matrixWorld);
    this.eye.setFromMatrixPosition(cam.matrixWorld);
    const view = this.drawView.setFromProjectionMatrix(this.viewM.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse), cam.coordinateSystem, cam.reversedDepth);
    const F = this.fleet, S = this.sphere, ball = S.radius, blink = this.time % 0.8 < 0.45;
    F.begin();
    for (const a of this.agents) {
      const d = a.draw, y = a.y + Math.abs(Math.sin(a.tip)) * a.half[0] * 0.9;
      if (a.walk) {
        this.q.setFromAxisAngle(this.up, a.yaw);
        if (a.tip !== 0) this.q.multiply(this.q2.setFromAxisAngle(this.fwd, a.tip));
        this.herds[a.kind].put(a.walk, this.m4.compose(this.v.set(a.x, y, a.z), this.q, this.one), a.half, view, this.eye);
        continue;
      }
      // A little body bob for three-wheelers.
      const Y = a.kind === 'auto' || a.kind === 'erick' ? y + Math.sin(a.s * 2.3) * 0.015 * Math.min(1, a.speed) : y;
      const dist = Math.hypot(a.x - this.eye.x, Y - this.eye.y, a.z - this.eye.z);
      S.center.set(a.x, Y + a.half[1], a.z);
      S.radius = Math.hypot(a.half[0], a.half[1], a.half[2]) + 0.3;
      if (view.intersectsSphere(S)) {
        // A band around each change, so one at that distance doesn't flicker between two; big ones change further out.
        const far = dist / Math.max(1, a.half[2] / 2.4);
        d.level = far < NEAR * (d.level > 0 ? 0.92 : 1) ? 0 : far < MID * (d.level > 1 ? 0.92 : 1) ? 1 : 2;
        F.put(a.kind, d.level, d, a.x, Y, a.z, a.yaw, a.tip, d.brake > this.time);
        if ((a.crashed || a.rage > 0) && a.tip === 0 && HAZARD_KINDS.has(a.kind)) this.hazards(a, d, blink);
      }
      S.radius += SHADOW_REACH;
      if (dist < SHADOW_FAR && view.intersectsSphere(S)) F.put(a.kind, 3, d, a.x, Y, a.z, a.yaw, a.tip, false);
      d.x = a.x;
      d.y = Y;
      d.z = a.z;
      d.yaw = a.yaw;
    }
    S.radius = ball;
    F.end();
    for (const k in this.herds) this.herds[k].flush();
  }

  /** Stopped after a crash: hazard lamps at the corners and, during a row, the driver's door open. */
  private hazards(a: Agent, d: Drawn, blink: boolean) {
    const fx = Math.sin(a.yaw), fz = Math.cos(a.yaw);
    if (blink) {
      const w = a.half[0] - 0.14, y = a.y + a.half[1] * (a.kind === 'bus' ? 0.35 : 0.8);
      for (let u = -1; u <= 1; u += 2)
        for (let s = -1; s <= 1; s += 2) {
          const l = (a.half[2] - 0.01) * u;
          this.fleet.lamp(a.x + fx * l + fz * w * s, y, a.z + fz * l - fx * w * s, a.yaw);
        }
    }
    if (a.rage > 0 && DOOR_KINDS.has(a.kind)) {
      // Hinge at the front of the driver's door (right side), swung 60° open.
      const hz = a.half[2] * 0.3, hxo = -a.half[0];
      this.fleet.door(d, a.x + fz * hxo + fx * hz, a.y + 0.25, a.z - fx * hxo + fz * hz, a.yaw + 1.05, Math.max(0.9, (a.half[1] * 2 - 0.35) / 0.93), Math.min(1.15, a.half[2] * 0.48));
    }
  }

  /** Once per update: how far each has gone and whether it is braking (drawing waits for the camera, see place). */
  private track(lit: boolean) {
    this.moved = true;
    this.fleet.night = lit ? 1 : 0;
    for (const a of this.agents) {
      if (a.walk) {
        stepWalk(a.walk, a.x, a.z, a.speed, this.dtNow);
        continue;
      }
      const d = a.draw, go = (a.x - d.px) * Math.sin(a.yaw) + (a.z - d.pz) * Math.cos(a.yaw);
      // (A longer jump is the map's coordinates moving at a seam: the last pose moves with them.)
      if (Math.abs(go) < 3 && Math.abs(a.x - d.px) < 3 && Math.abs(a.z - d.pz) < 3) d.odo += go;
      else {
        d.x += a.x - d.px;
        d.z += a.z - d.pz;
      }
      d.px = a.x;
      d.pz = a.z;
      if (a.speed < 0.15 || a.speed < d.v - 1.2 * this.dtNow) d.brake = this.time + 0.25;
      d.v = a.speed;
    }
  }

  /**
   * Shoves one vehicle by (dvx, dvz) m/s, struck at (cx, cz), from outside the traffic's own
   * collisions (a tank's nose, a shell's blast). At most every 0.3 s per vehicle; `wreck` leaves
   * it crashed (stops with hazards on). False when it was skipped.
   */
  shove(a: Agent, dvx: number, dvz: number, cx: number, cz: number, wreck = false) {
    if (a.gone || a.hitAge < 0.3) return false;
    const m = MASS[a.kind] ?? 1200;
    this.knock(a, dvx, dvz, cx, cz, dvx * m, dvz * m);
    if (a.hitAge > 1.5) this.blame(a);
    else a.hitAge = 0;
    if (wreck && FIGHT_KINDS.has(a.kind)) a.crashed = true;
    return true;
  }
}
