import * as THREE from 'three/webgpu';
import { normalView } from 'three/tsl';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { Edge, RoadGraph, Sample } from '../world/delhi/RoadGraph';
import { CLOTHES, SAREES, SCHOOL_BOTTOMS, SCHOOL_TOPS, SKIN_TONES, TROUSERS, TURBANS } from './meshes';
import { footing, G as GEST, GESTURES, gesturePose, handAt, reach, SHOULDER } from './gestures';
import { Social, TRAIT, type Scene } from './social';
import { flushInstances } from '../render/instancing';
import { FACES, FEATURE, makeLook, People, peopleLod, peopleShadow, TYPES, type Look as Figure } from './people';
import { distanceFade, fells, FightDirector, fitToFight, FOLDED, INJURY, injurable, J, LEG, lineBlocked, moveAmount, nextBeat, NJ, onFoot, packStain, paceHurt, phaseRate, runBlend, SHIN, THIGH, threatens, walkPose, woundFor, WOUNDS, type BlowKind, type Harm, type OnFoot } from './crowdLogic';

const CAP = 560;
/** Puffs of dust and flying chappals at once. */
const BITS = 96;
const SPAWN_MIN = 16;
const SPAWN_MAX = 105;
/** Beyond this, people leave as soon as nobody can see them. */
const DESPAWN = 140;
/** Faded out completely by here (and dropped): nobody vanishes at the edge of the crowd. */
const GONE = 152;
/** Seconds to fade someone in or out when it has to happen in plain view. */
const FADE = 0.55;
/** In plain view, new people only appear this far off (faded in); a bit nearer while the crowd is thin (open roads). */
const SPAWN_SEEN = 70;
const SPAWN_THIN = 50;
/** Line-of-sight tests per frame (each walks the line through the building grid). */
const LOS_BUDGET = 40;
/**
 * A zero that is a double (-0 is never a small integer to V8). Numeric fields that will hold
 * fractions start with it, so the object's shape is fixed from the start: a field first set to
 * integer 0 changes the shape of every person the first time it takes a fraction (the first
 * fight, the first person knocked down), which throws the crowd's code back to the slow
 * interpreter for a few frames: a visible hitch. -0 behaves as 0 in all the sums here.
 */
const D0 = -0;
/** Walkable edges looked at a frame when rebuilding the list of streets near the player. */
const SCAN_SLICE = 400;
/** People looked at a frame when searching for a street fight, and onlookers asked a time. */
const SEEK_SLICE = 12;
const RECRUIT_ASK = 5;

/** What a fight move is, as stored on the fighter. */
const BLOW: Record<BlowKind, number> = { shove: 0, punch: 1, swing: 2, point: 3 };

interface Fight {
  id: number;
  kind: 'street' | 'roadrage';
  /** Where it is: the ring of onlookers forms round this. */
  x: number;
  z: number;
  a: Ped;
  /** The other fighter, or null: a lone driver shouting at the player. */
  b: Ped | null;
  watchers: Ped[];
  /** Seconds in the current stage. */
  t: number;
  /** 0 closing in, 1 face-off (shouting, shoves), 2 brawl, 3 pulled apart. */
  stage: 0 | 1 | 2 | 3;
  faceoff: number;
  dur: number;
  beat: number;
  bark: number;
  recruit: number;
  /** Which way the pair circles. */
  orbit: number;
  /** Whose go it is. */
  turn: number;
}

export interface Ped {
  slot: number;
  edge: Edge;
  s: number;
  dir: 1 | -1;
  lat: number;
  latTarget: number;
  speed: number;
  walk: number;
  phase: number;
  x: number;
  y: number;
  z: number;
  yaw: number;
  /** >0: lying on the ground after being hit. */
  down: number;
  dodge: number;
  idle: number;
  crossing: boolean;
  /** >0: running after the player, shouting. */
  chase: number;
  /** Kurta and braid (else shirt and trousers). */
  fem: boolean;
  /** Man in kurta-pyjama instead of shirt and trousers. */
  kurta: boolean;
  /** Sikh man: beard and turban. */
  sikh: boolean;
  /** Woman in a saree (else kurta, when fem). */
  saree: boolean;
  /** child: schoolkid ~0.62 scale; old: grey hair, a stoop, sometimes a stick. */
  age: 'adult' | 'child' | 'old';
  stick: boolean;
  /** Height scale and body mass (kg). */
  size: number;
  kg: number;
  /** Thrown by a car: velocity, hip height (world y), ground height, tumble about the hips. Also a fighter's knock-back. */
  vx: number;
  vy: number;
  vz: number;
  hipY: number;
  gy: number;
  /** Thrown: body orientation and angular velocity (world, rad/s). */
  ori: THREE.Quaternion;
  w: THREE.Vector3;
  /** Joint angles now (see J), eased toward the pose of the moment. */
  j: Float32Array;
  /** The sprawl they end up in after a fall (picked at the hit). */
  sprawl: Float32Array;
  /** Body width: thin to heavy (scales x and, less, z). */
  build: number;
  /** >0: shoved by a slow car, stumbling back. */
  stagger: number;
  /** >0: limping after getting up. */
  hurt: number;
  /** Injured by a gangster: where (1 on, see WOUNDS; 0 not). The stain stays; the rest lasts as long as `hurt`. */
  wound: number;
  /** The stain: its spot (packStain), its radius now and once it has soaked in (m). */
  stain: number;
  soak: number;
  soakTo: number;
  /** How bent over they are with it (rad), eased. */
  hunch: number;
  /** Has touched the ground since being thrown. */
  landed: boolean;
  /** Left normal of the edge where they last walked (world), to turn sideways steps into offsets. */
  nx: number;
  nz: number;

  /** Drawn opacity (dithered), and whether it is rising (1), falling (-1, dropped at 0) or steady. */
  alpha: number;
  fadeDir: number;
  /** Last frame's position, smoothed velocity and ground speed: the legs move with what the body actually does. */
  ox: number;
  oz: number;
  mvx: number;
  mvz: number;
  gs: number;
  /** 0 walk … 1 run, eased. */
  gait: number;
  /** Hip drop from the walk cycle (m, ≤ 0), so the planted foot stays on the ground. */
  bob: number;
  /** Eased kerb height under them. */
  kerb: number;
  /** >0: at the kerb looking both ways before crossing; how long they've waited for a gap. */
  wait: number;
  waited: number;
  /** Crossing with traffic coming: hurry. */
  hurry: boolean;
  /** >0: has seen the car coming, about to jump aside. */
  react: number;
  /** Sidestep round a post or a parked car (added to the lateral target) and for how long. */
  avoid: number;
  avoidT: number;
  /** The street they turn into at the coming corner (picked a few metres early, to round the corner). */
  next: Edge | null;
  nextDir: 1 | -1;
  nextLat: number;
  corner: number;
  /** Heading to turn to when not walking anywhere (NaN: keep), and whether to face it even while moving. */
  want: number;
  face: boolean;

  /** In a fight: 1 fighting, 2 watching; 3: frozen and fading (lost their street at a map seam). */
  role: 0 | 1 | 2 | 3;
  fight: Fight | null;
  /** Onlooker's business: 0 hands on hips, 1 filming, 2 shouting, 3 arms folded, 4 pulling a fighter away. */
  act: number;
  /** 0/1: which fighter a puller holds back. */
  pull: number;
  ringA: number;
  ringR: number;
  /** The fight move under way: time left, length, kind (BLOW), when it lands (0..1), landed yet, which arm. */
  atk: number;
  atkLen: number;
  atkKind: number;
  atkAt: number;
  atkHit: boolean;
  atkSide: number;
  /** >0: reeling from a blow (knock-back in vx, vz); >0: ducking a swing. */
  struck: number;
  duck: number;
  /** >0: running away (the player drove at them), along (fleeX, fleeZ). */
  flee: number;
  fleeX: number;
  fleeZ: number;
  /** Road rage: their car door, where they go back to (and get in) when it's over. */
  home: { x: number; z: number; yaw: number } | null;
  homeT: number;
  homeRun: boolean;
  /** The last fight they decided about (so they're asked once). */
  seenFight: number;
  /** Ground height under them while off the footpath. */
  yT: number;
  removed: boolean;

  // --- With other people (social.ts) ---
  /** What sort of person (TRAIT bits). */
  trait: number;
  /** What they are part of, as which part, which of its steps they're at (and for how long; how long this one lasts). */
  scene: Scene | null;
  part: number;
  step: number;
  stepT: number;
  hold: number;
  /** The gesture they're making (gestures.ts, 0: none), for how long now, and until when. */
  g: number;
  gT: number;
  gLen: number;
  /** Their place in the scene and the way they face there; got there. */
  goX: number;
  goY: number;
  goZ: number;
  goYaw: number;
  set: boolean;
  /** Pushed off the straight line there by people in the way; a walker in company: pushed off their place in it. */
  shX: number;
  shZ: number;
  /** How long they've been on the way there. */
  late: number;
  /** Looking at: 0 nothing special, 1 a point, 2 a person, 3 the player's car. */
  gaze: number;
  gazeAt: Ped | null;
  gazeX: number;
  gazeY: number;
  gazeZ: number;
  /** Whose hand (or back, or feet) theirs goes to; or the point it goes to. */
  partner: Ped | null;
  handX: number;
  handY: number;
  handZ: number;
  /** In the hand: 1 a cup of tea, 2 a leaf bowl. */
  cup: number;
  /** >0: just startled; has just talked to somebody (asks for nothing yet); has just taken notice of the car. */
  shock: number;
  met: number;
  seen: number;
  /** Has a thing to say to the driver (1); at a counter: 10 + the place there. */
  angry: number;
  /** The last gathering they decided about. */
  saw: number;
  /** Walking slower or faster than usual (on the phone, late). */
  pace: number;
  /** Which way they stand while they stand about (NaN: as they stopped). */
  stand: number;
  /** In company: who they walk with (and which of them they are), how many walk with them; whose hand they hold. */
  lead: Ped | null;
  rank: number;
  leads: number;
  hand: Ped | null;
  /** Their place beside (left) and before the one they walk with, and until when they fall in behind (something in the way). */
  off: number;
  gap: number;
  fold: number;
  /** Eased: back bent (rad), shoulder turned in passing and to where, how far into sitting or crouching (0..1), and with it how far the hips are down and behind the feet (m). */
  bow: number;
  twist: number;
  twistTo: number;
  low: number;
  sink: number;
  back: number;
}

interface Look {
  fem: boolean;
  kurta: boolean;
  sikh: boolean;
  saree: boolean;
  age: Ped['age'];
  stick: boolean;
  size: number;
  build: number;
  kg: number;
}

/**
 * Made by a constructor, field by field: V8 keeps an object literal of more than 128 fields as a hash table,
 * and everything the crowd does with people then takes four times as long. Fractional fields start as D0
 * (see there); the rest are whole numbers, flags or objects.
 */
interface Person extends Ped {}
class Person {
  constructor(slot: number, edge: Edge, s: number, x: number, y: number, z: number, yaw: number, look: Look, walk: number, phase: number) {
    this.slot = slot; this.edge = edge; this.s = s; this.dir = 1; this.lat = D0; this.latTarget = D0; this.speed = walk; this.walk = walk;
    this.phase = phase; this.x = x; this.y = y; this.z = z; this.yaw = yaw; this.down = D0; this.dodge = D0; this.idle = D0; this.crossing = false;
    this.chase = D0; this.fem = look.fem; this.kurta = look.kurta; this.sikh = look.sikh; this.saree = look.saree; this.age = look.age;
    this.stick = look.stick; this.size = look.size; this.build = look.build; this.kg = look.kg; this.vx = D0; this.vy = D0; this.vz = D0;
    this.hipY = D0; this.gy = D0; this.ori = new THREE.Quaternion(); this.w = new THREE.Vector3(); this.j = new Float32Array(NJ);
    this.sprawl = new Float32Array(NJ); this.stagger = D0; this.hurt = D0; this.wound = 0; this.stain = 0; this.soak = D0; this.soakTo = D0;
    this.hunch = D0; this.landed = false; this.nx = D0; this.nz = D0; this.alpha = D0; this.fadeDir = 0; this.ox = x; this.oz = z; this.mvx = D0;
    this.mvz = D0; this.gs = D0; this.gait = D0; this.bob = D0; this.kerb = D0; this.wait = D0; this.waited = D0; this.hurry = false; this.react = D0;
    this.avoid = D0; this.avoidT = D0; this.next = null; this.nextDir = 1; this.nextLat = D0; this.corner = D0; this.want = NaN; this.face = false;
    this.role = 0; this.fight = null; this.act = 0; this.pull = D0; this.ringA = D0; this.ringR = D0; this.atk = D0; this.atkLen = D0;
    this.atkKind = 0; this.atkAt = 0.5; this.atkHit = false; this.atkSide = 1; this.struck = D0; this.duck = D0; this.flee = D0; this.fleeX = D0;
    this.fleeZ = D0; this.home = null; this.homeT = D0; this.homeRun = false; this.seenFight = -1; this.yT = y; this.removed = false; this.trait = 0;
    this.scene = null; this.part = 0; this.step = 0; this.stepT = D0; this.hold = D0; this.g = 0; this.gT = D0; this.gLen = Infinity; this.goX = x;
    this.goY = y; this.goZ = z; this.goYaw = yaw; this.set = false; this.late = D0; this.shX = D0; this.shZ = D0; this.gaze = 0; this.gazeAt = null; this.gazeX = D0;
    this.gazeY = D0; this.gazeZ = D0; this.partner = null; this.handX = D0; this.handY = D0; this.handZ = D0; this.cup = 0; this.shock = D0;
    this.met = D0; this.seen = D0; this.angry = 0; this.saw = -1; this.pace = 0.5; this.stand = NaN; this.lead = null; this.rank = 0; this.leads = 0;
    this.hand = null; this.off = D0; this.gap = D0; this.fold = D0; this.bow = D0; this.twist = D0; this.twistTo = D0; this.low = D0; this.sink = D0;
    this.back = D0;
  }
}

/** Sidesteps tried round something in the way. */
const AVOID = [0.7, -0.7, 1.3, -1.3];
/** How close (m, middle to middle) people come to each other on a footway. */
const PERSONAL = 0.62;
/** Colours the crowd's logic doesn't choose: hair, saree blouses, shoes, chappals. */
const HAIR = [0x17120f, 0x1d1512, 0x120f0e, 0x2a1c14];
const PACKS = [0x24305f, 0x8e2a2a, 0x2a4a3a, 0x1d1f22, 0xc05a1c], OFFICE = [0xdfe6f0, 0xf4f4f2, 0xbcd0e4, 0xe8dcc8, 0xc8b8d4], DARK = [0x2d3440, 0x1d1f22, 0x3a3a44, 0x4a4033];
const KHAKI = 0xb59a68, DENIM = [0x3a5078, 0x2c3c5c, 0x5a78a8], BOXES = [0xd8501c, 0xb8202c, 0x1f7a4a];
const BLOUSES = [0x1f4f3f, 0x6a1c2a, 0x15161a, 0xb8862b, 0x24305f, 0x8c2a6a, 0xe8d8b8];
const SHOES = [0x201612, 0x3a2418, 0x15161a, 0x4a3323, 0xc9c9c4];
const CHAPPALS = [0x4a2f1c, 0x6a4a2a, 0x2a1d16, 0x15161a, 0x8a5a2a];
/** Seconds of the down time spent getting up (sit, kneel, stand). */
const GETUP = 1.9;
/** An arm's joints: shoulder, elbow, splay. */
const LEFT = [J.shL, J.elL, J.asL] as const, RIGHT = [J.shR, J.elR, J.asR] as const;
/** Hurt by a gangster and not over it yet. */
const injured = (p: Ped) => p.wound > 0 && p.hurt > 0;
/** How long getting up takes this one. */
const rising = (p: Ped) => (injured(p) ? INJURY.rise : GETUP);
/** Injured people keep this far from the gang (m). */
const SHY = 25;

interface Bit {
  kind: 'dust' | 'chappal' | 'cup';
  x: number; y: number; z: number;
  vx: number; vy: number; vz: number;
  gy: number; yaw: number; roll: number; spin: number;
  age: number; life: number; size: number;
  c: THREE.Color;
}

/** A vehicle people step round or wait for (the traffic's agents). */
export interface CrowdVehicle {
  kind?: string;
  /** >0: held up for so many seconds (someone at the window of an auto). */
  stun?: number;
  crashed?: boolean;
  x: number;
  z: number;
  yaw: number;
  speed?: number;
  /** Half extents: width, height, length. */
  half: ArrayLike<number>;
}

const G = 9.81;
const HIP = 0.9;

export interface CrowdEvents {
  /** A shout from (x, z); `who` picks the voice (default: a passer-by). */
  bark(ev: 'pedDodge' | 'pedHit' | 'thelaHit' | 'fightShout' | 'fightCrowd' | 'fightScatter' | 'greet' | 'bargain' | 'chai' | 'hail' | 'crowd' | 'help', x: number, z: number, who?: string): void;
  hit(): void;
  /** Someone hit the ground hard (landing speed m/s), for a thud; also a punch or shove landing. */
  thud?(v: number, x: number, z: number): void;
  /** Impulse (N·s) on the car at a point from hitting someone, and the car's Δv. */
  carImpulse(ix: number, iz: number, px: number, pz: number, dv: number): void;
}

/**
 * Pedestrians: walk footpaths and lane edges (Old Delhi lanes have no
 * pavements), crowd the bazaars, cross at corners after a look both ways, step
 * round posts and parked cars, dive out of the way of a fast car and fall over
 * if hit. Now and then two of them get into a shouting match that turns into
 * a scuffle, with a ring of onlookers (some filming); road rage from the
 * traffic starts one too. They appear and leave where nobody is looking (or
 * fade, if it has to happen in view). Drawn by people.ts: one skinned body each,
 * less detailed further off; the walk cycle is matched to how fast they really
 * move, so feet stay planted.
 */
export class Crowd {
  readonly root = new THREE.Group();
  density = 1;
  peds: Ped[] = [];
  /** The player's car, set by the game before update(). */
  player = { vx: 0, vz: 0, hw: 0.85, hl: 2.0, mass: 1100 };
  /** Height of the player's bonnet edge: tall fronts throw people forward, low ones wrap them over the bonnet. */
  playerFront = 0.75;
  /** When update() last ran (ms) and how long the car was: tells that the car has just appeared here. */
  private lastUpdate = 0;
  private lastHl = 0;
  /** The camera's view volume and position (set by the game each frame): people appear and leave outside it, or behind buildings. */
  readonly view = new THREE.Frustum();
  readonly eye = new THREE.Vector3();
  cull = false;
  /** Traffic to step round and wait for when crossing (set by the game). */
  vehicles: (() => readonly CrowdVehicle[]) | null = null;
  /** Posts, lamps and trees: whether one stands within `pad` of (x, z) (set by the game). */
  posts: ((x: number, z: number, pad: number) => boolean) | null = null;
  /** Where the nearest gangster still about is, or null (set by Gangs): those they hurt keep away from him. */
  gangNear: ((x: number, z: number) => { x: number; z: number } | null) | null = null;
  /** Set by Gangs while one of its men fires, so that the round injures whoever it hits (see shot()). */
  gangFire = false;
  cars: readonly CrowdVehicle[] = [];
  private time = D0;
  frame = 0;
  private sphere = new THREE.Sphere(new THREE.Vector3(), 1.3);
  private toHip = new THREE.Matrix4().makeTranslation(0, -HIP, 0);
  /** Everyone, drawn. */
  readonly people = new People();
  private dust: THREE.InstancedMesh;
  private chappal: THREE.InstancedMesh;
  private bits: Bit[] = [];
  /** A recent accident bystanders turn to look at. */
  private incident = { x: D0, z: D0, t: D0 };
  car = { x: D0, z: D0, speed: D0, fx: D0, fz: D0 };
  private pose = new Float32Array(NJ);
  private mR = new THREE.Matrix4();
  private eul = new THREE.Euler(0, 0, 0, 'ZYX');
  private v2 = new THREE.Vector3();
  private v3 = new THREE.Vector3();
  private q3 = new THREE.Quaternion();
  private all: THREE.InstancedMesh[];
  private free: number[] = [];
  private tmp: Sample = { x: 0, y: 0, z: 0, dx: 0, dz: 0 };
  private tmp2: Sample = { x: 0, y: 0, z: 0, dx: 0, dz: 0 };
  private m4 = new THREE.Matrix4();
  private q = new THREE.Quaternion();
  private q2 = new THREE.Quaternion();
  private v = new THREE.Vector3();
  private scl = new THREE.Vector3(1, 1, 1);
  private up = new THREE.Vector3(0, 1, 0);
  private ax = new THREE.Vector3(1, 0, 0);
  private fwd = new THREE.Vector3(0, 0, 1);
  private color = new THREE.Color();
  /** Per slot: which body, and its colours and extras (people.ts). */
  private figures: Figure[] = Array.from({ length: CAP }, makeLook);
  private types = new Uint8Array(CAP);
  private walkable: Edge[];
  private walkSet = new Set<number>();
  /** Those edges, and which stretches of them run into a flyover's ramp. */
  foot: OnFoot;
  /** Bounding box of each walkable edge (minX, maxX, minZ, maxZ), for the scan below. */
  private box = new Float32Array(0);
  /**
   * Walkable edges within reach of the player, with their running length (to pick a spot by
   * length). Rebuilt a slice at a time (SCAN_SLICE edges a frame) around where the scan began,
   * so new people are tried only where they could go, and no frame pays for the whole map.
   */
  private local: Edge[] = [];
  private localCum: number[] = [];
  private nextLocal: Edge[] = [];
  private nextCum: number[] = [];
  private scanI = 0;
  private scanX = D0;
  private scanZ = D0;
  /** Player heading, so new people go where the camera is about to look. */
  private viewYaw = D0;
  private los = 0;
  private thin = false;
  private warm = false;
  /** What people do with each other. */
  readonly social = new Social(this);
  /** The streets fill up after a teleport: new people may appear in view. */
  filling = false;
  /** For the scenes' sums, so they don't disturb ours. */
  readonly spotAt: Sample = { x: 0, y: 0, z: 0, dx: 0, dz: 0 };
  readonly walks = (e: Edge) => this.walkSet.has(e.id);
  private feet = new Float32Array(2);
  private palm = new Float32Array(3);
  private toL = new Float32Array(3);
  private toR = new Float32Array(3);
  private cups: THREE.InstancedMesh;
  private solidB = (x: number, z: number) => this.graph.inBuilding(x, z);
  private fights: Fight[] = [];
  private fightId = 0;
  private director: FightDirector;
  /** The search for a street fight in progress (seekFight). */
  private seek = { on: false, i: 0, start: 0, a: null as Ped | null, b: null as Ped | null, lone: null as Ped | null, score: -1, loneScore: -1 };
  /** Random numbers (seeded in the headless tests, Math.random in the game). */
  rnd: () => number;
  private honkAge = 99.5;
  private honkX = D0;
  private honkZ = D0;

  graph: RoadGraph;
  private events: CrowdEvents;

  constructor(graph: RoadGraph, events: CrowdEvents, rnd: () => number = Math.random) {
    // Plain fields rather than parameter properties, so scripts/crowd-sim.ts can run this file in Node.
    this.graph = graph;
    this.events = events;
    this.rnd = rnd;
    this.director = new FightDirector(rnd);
    this.root.add(this.people.root);
    const mk = (g: THREE.BufferGeometry, m: THREE.Material) => {
      const im = new THREE.InstancedMesh(g, m, BITS);
      im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      im.frustumCulled = false;
      // Create instanceColor up front: the node material is built once.
      for (let i = 0; i < BITS; i++) im.setColorAt(i, this.color.setRGB(1, 1, 1));
      im.instanceColor!.setUsage(THREE.DynamicDrawUsage);
      im.count = 0;
      this.root.add(im);
      return im;
    };
    // Kicked-up dust and the chappals that fly off on impact.
    // Soft balls: thick in the middle, nothing at the rim (a plain sphere showed as a hard-edged disc).
    const dustMat = new THREE.MeshStandardNodeMaterial({ color: 0xb9a98c, roughness: 1, transparent: true, depthWrite: false });
    dustMat.opacityNode = normalView.z.max(0).pow(2.2).mul(0.42);
    this.dust = mk(new THREE.IcosahedronGeometry(1, 2), dustMat);
    const sole = new THREE.BoxGeometry(0.095, 0.02, 0.25);
    const strap = new THREE.TorusGeometry(0.04, 0.008, 4, 10, Math.PI).rotateY(Math.PI / 2).translate(0, 0.01, 0.04);
    this.chappal = mk(mergeGeometries([sole, strap])!, new THREE.MeshStandardMaterial({ roughness: 0.75 }));
    // A clay cup; flattened, the leaf bowl golgappas come in.
    this.cups = mk(new THREE.LatheGeometry([[0, 0], [0.021, 0], [0.032, 0.07], [0.029, 0.07], [0.02, 0.012], [0, 0.012]].map(([x, y]) => new THREE.Vector2(x, y)), 9), new THREE.MeshStandardMaterial({ roughness: 0.9 }));
    this.all = [this.dust, this.chappal, this.cups];
    for (let i = CAP - 1; i >= 0; i--) this.free.push(i);
    this.foot = onFoot(graph);
    this.walkable = this.foot.list;
    this.walkSet = this.foot.walk;
    this.boxes();
    this.warmUp();
  }

  /**
   * Draws a few stand-ins (far below the ground, gone before the first real frame) in every pose
   * there is: walking, running, at the kerb, limping, flying through the air, lying, getting up,
   * staggering, each kind of blow, each kind of onlooker. The JIT then has seen every branch of
   * the drawing code before it compiles it, so the first person knocked down or the first fight
   * doesn't throw it back to the interpreter mid-game (a 3–6 ms hitch, several frames running).
   */
  private warmUp() {
    const e = this.walkable[0] ?? this.graph.edges[0];
    if (!e) return;
    const made: Ped[] = [];
    const add = (adult?: 'man' | 'woman') => {
      const slot = this.free.pop()!;
      // (Fractional numbers throughout, for the same reason as D0.)
      const p = this.make(slot, e, 0.5, made.length * 2 + 0.5, -500.5, 0.5, 0.5, this.look(slot, adult), 1.3);
      made.push(p);
      this.peds.push(p);
      return p;
    };
    add().gs = 1.3;
    const run = add();
    run.gs = 4.2;
    run.gait = 1;
    add().wait = 1;
    const limp = add();
    limp.hurt = 2;
    limp.stick = true;
    limp.gs = 0.8;
    const air = add();
    air.down = 3;
    const lying = add();
    lying.down = 3;
    lying.landed = true;
    add().down = GETUP * 0.4;
    add().stagger = 0.5;
    // Injured: each wound, reeling, lying, getting up and limping.
    for (let w = 1; w <= WOUNDS.length; w++)
      for (let k = 0; k < 4; k++) {
        const q = add('man');
        q.wound = w;
        q.stain = packStain(w, k === 1);
        q.hurt = 20.5;
        q.soakTo = 0.085;
        if (k === 0) q.stagger = 0.5;
        else if (k === 1) q.down = INJURY.rise + 3.5;
        else if (k === 2) q.down = INJURY.rise * 0.6;
        else q.gs = 0.7;
        q.landed = k === 1;
      }
    // A fight: two fighters per kind of blow (and one reeling, one ducking), and every kind of onlooker.
    const f = this.begin('street', add('man'), add('man'), 0.5, -500.5);
    f.stage = 2;
    for (let k = 0; k <= 4; k++) {
      const q = add('woman');
      this.enlist(q, f, 1);
      q.atk = 0.3;
      q.atkLen = 0.5;
      q.atkKind = k;
      q.struck = k === 1 ? 0.3 : 0;
      q.duck = k === 2 ? 0.3 : 0;
    }
    for (let act = 0; act <= 4; act++) {
      const q = add();
      this.enlist(q, f, 2);
      q.act = act;
      q.face = true;
      q.pull = act === 4 ? 1 : 0;
    }
    // Every gesture, alone and with somebody's hand to meet.
    for (let g = 1; g < GESTURES.length; g++) {
      const q = add(g & 1 ? 'man' : 'woman');
      q.g = g;
      q.gT = 0.5;
      q.gaze = 1 + (g % 3);
      q.gazeAt = q.partner = made[0];
      q.cup = g % 3;
    }
    made[1].hand = made[0];
    for (let i = 0; i < 3; i++) this.render();
    for (const p of made) this.hide(p);
    this.peds.length = 0;
    this.fights.length = 0;
    this.time = D0;
    this.frame = 0;
  }

  /** Bounding boxes of the walkable edges, and a fresh scan. */
  private boxes() {
    const b = (this.box = new Float32Array(this.walkable.length * 4));
    this.walkable.forEach((e, i) => {
      let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
      for (let k = 0; k < e.xs.length; k++) {
        x0 = Math.min(x0, e.xs[k]);
        x1 = Math.max(x1, e.xs[k]);
        z0 = Math.min(z0, e.zs[k]);
        z1 = Math.max(z1, e.zs[k]);
      }
      b.set([x0, x1, z0, z1], i * 4);
    });
    this.local.length = this.localCum.length = this.nextLocal.length = this.nextCum.length = 0;
    this.scanI = 0;
  }

  /**
   * Carries on the scan for edges within reach (SPAWN_MAX plus a margin for the car moving
   * meanwhile); when it gets through the map, the new list replaces the old. `all` runs it to
   * the end now (a teleport, the first frame).
   */
  private scan(px: number, pz: number, all: boolean) {
    const n = this.walkable.length, b = this.box, r = SPAWN_MAX + 35;
    if (this.scanI === 0) {
      this.scanX = px;
      this.scanZ = pz;
      this.nextLocal.length = this.nextCum.length = 0;
    }
    const end = all ? n : Math.min(n, this.scanI + SCAN_SLICE);
    const cx = this.scanX, cz = this.scanZ;
    let cum = this.nextCum.length ? this.nextCum[this.nextCum.length - 1] : 0;
    for (let i = this.scanI; i < end; i++) {
      const k = i * 4;
      const dx = Math.max(b[k] - cx, 0, cx - b[k + 1]), dz = Math.max(b[k + 2] - cz, 0, cz - b[k + 3]);
      if (dx * dx + dz * dz > r * r) continue;
      const e = this.walkable[i];
      cum += e.len;
      this.nextLocal.push(e);
      this.nextCum.push(cum);
    }
    this.scanI = end;
    if (end < n) return;
    this.scanI = 0;
    [this.local, this.nextLocal] = [this.nextLocal, this.local];
    [this.localCum, this.nextCum] = [this.nextCum, this.localCum];
  }

  /** A walkable edge near the player, picked by length (a long street gets more people), or null. */
  private pickLocal() {
    const n = this.local.length;
    if (!n) return null;
    const u = this.rnd() * this.localCum[n - 1];
    let lo = 0, hi = n - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (this.localCum[mid] < u) lo = mid + 1;
      else hi = mid;
    }
    return this.local[lo];
  }

  private target(hours: number, weather: string) {
    const h = hours;
    const day = h < 5 ? 0.1 : h < 7 ? 0.35 : h < 10 ? 0.8 : h < 21 ? 1 : h < 23 ? 0.6 : 0.2;
    const w = weather === 'rain' ? 0.45 : weather === 'fog' ? 0.7 : weather === 'dust' ? 0.6 : 1;
    // Midday: busy bazaars without a wall of people (the Pedestrians slider goes to 1.6× this).
    return Math.round(210 * this.density * day * w);
  }

  /** Where on an edge people walk: footpath centre, or the lane's edge. */
  private sideOffset(e: Edge, side: 1 | -1) {
    const sw = side > 0 ? e.swL : e.swR;
    if (e.pedestrian) return side * this.rnd() * e.halfW * 0.9;
    if (sw > 0) return side * (e.halfW + sw * (0.3 + this.rnd() * 0.4));
    return side * Math.max(0.6, e.halfW - 0.5 - this.rnd() * 0.4);
  }

  /** Whether the camera can see someone at (x, y, z): in the view and not behind a building. */
  visible(x: number, y: number, z: number) {
    if (!this.cull) return true;
    this.sphere.center.set(x, y + 0.9, z);
    if (!this.view.intersectsSphere(this.sphere)) return false;
    // Out of tests this frame: assume they'd be seen.
    if (this.los-- <= 0) return true;
    const e = this.eye.lengthSq() > 0 ? this.eye : this.v.set(this.car.x, 0, this.car.z);
    return !lineBlocked(e.x, e.z, x, z, this.solidB, 2.5);
  }

  /** A random look (clothes, age, build) for slot, dressed; `adult` forces a grown man or woman. */
  private look(slot: number, adult?: 'man' | 'woman'): Look {
    const r = this.rnd();
    const age: Ped['age'] = adult ? 'adult' : r < 0.14 ? 'child' : r < 0.27 ? 'old' : 'adult';
    const fem = adult ? adult === 'woman' : this.rnd() < 0.42;
    // Older women mostly wear sarees; younger ones mostly kurta-salwar.
    const saree = fem && age !== 'child' && this.rnd() < (age === 'old' ? 0.75 : 0.3);
    const kurta = !fem && age !== 'child' && this.rnd() < (age === 'old' ? 0.55 : 0.3);
    const sikh = !fem && age !== 'child' && this.rnd() < 0.12;
    const stick = age === 'old' && this.rnd() < 0.45;
    const pick = <T,>(a: T[]) => a[Math.floor(this.rnd() * a.length)];
    const school = age === 'child' && this.rnd() < 0.6;
    // Kurta-pyjama is mostly white or pale; pyjamas match.
    const top = school ? pick(SCHOOL_TOPS) : saree ? pick(SAREES) : kurta && this.rnd() < 0.6 ? pick([0xf4f1ea, 0xeae4d6, 0xdfe6ec]) : pick(CLOTHES);
    const bottom = school ? pick(SCHOOL_BOTTOMS) : saree ? top : fem ? pick(CLOTHES) : kurta ? 0xeeeae0 : pick(TROUSERS);
    // The fourth channel is the turban colour, or grey hair on the elderly.
    this.dress(slot, { fem, kurta, sikh, saree, age, stick }, top, bottom, pick(SKIN_TONES), age === 'old' && !sikh ? pick([0xd8d4cc, 0xbdb8b0, 0xeeeae4]) : pick(TURBANS));
    // Heights vary about ±5% within each group; builds from wiry to heavy.
    const size = (age === 'child' ? 0.6 + this.rnd() * 0.12 : (fem ? 0.93 : 1) * (age === 'old' ? 0.96 : 1)) * (0.95 + this.rnd() * 0.1);
    const build = age === 'child' ? 0.92 + this.rnd() * 0.12 : 0.88 + this.rnd() ** 2 * 0.36;
    return { fem, kurta, sikh, saree, age, stick, size, build, kg: Math.round((age === 'child' ? 25 + this.rnd() * 10 : fem ? 58 : 68) * build * build) };
  }

  private make(slot: number, edge: Edge, s: number, x: number, y: number, z: number, yaw: number, look: Look, walk: number): Ped {
    this.figures[slot].fat = look.age === 'child' ? -0 : Math.max(0, look.build - 0.97) * (look.fem ? 0.16 : 0.32);
    const p: Ped = new Person(slot, edge, s, x, y, z, yaw, look, walk, this.rnd() * 6);
    p.alpha = p.pace = 1;
    const u = this.rnd();
    p.trait = look.age === 'child' ? 0 : u < 0.16 ? TRAIT.hurry : (u < 0.42 ? TRAIT.chatty : 0) | (look.age === 'adult' && u > 0.3 && u < 0.62 ? TRAIT.phone : 0);
    p.ringR = 3;
    p.atkLen = 1;
    // The first person made: change every field once (and put it back), so V8 sees them all as
    // changing from the start. A field it thinks never changes, first written mid-game when
    // someone is knocked down or joins a fight, throws the crowd's code back to the interpreter
    // for a few frames. (Writing the same value back doesn't count: it has to differ.)
    if (!this.warm) {
      this.warm = true;
      const o = p as unknown as Record<string, unknown>;
      for (const k in o) {
        const v = o[k];
        o[k] = typeof v === 'number' ? (v === v ? v + 1 : 0) : typeof v === 'boolean' ? !v : typeof v === 'string' ? `${v}_` : v === null ? edge : null;
        o[k] = v;
      }
    }
    return p;
  }

  /** Someone who is with `lead` (or, for a scene, just there): an arm's length off, to and fro along the street. */
  private companion(lead: Ped, px: number, pz: number, fill: boolean, j: number) {
    const s = Math.min(lead.edge.len - 0.5, Math.max(0.5, lead.s + (j & 1 ? -1 : 1) * (0.7 + 0.75 * (j >> 1) + this.rnd() * 0.3)));
    const n = this.peds.length;
    this.spawn(px, pz, fill, { edge: lead.edge, s, lead });
    if (this.peds.length === n) return null;
    const p = this.peds[n];
    p.dir = lead.dir;
    p.idle = 0;
    return p;
  }

  /** Family or friends out together: a grown-up leads, the rest keep their places by them; a child is held by the hand. */
  private group(p: Ped, px: number, pz: number, fill: boolean) {
    const all = [p];
    for (let j = 0, k = 1 + Math.floor(this.rnd() ** 1.6 * 4); j < k; j++) {
      const q = this.companion(p, px, pz, fill, j);
      if (q) all.push(q);
    }
    if (all.length < 2) return;
    const L = all.find((q) => q.age === 'adult') ?? all[0];
    L.idle = p.idle;
    let slow = 9, r = 0;
    // (Children next to whoever leads.)
    for (const q of all.sort((a, b) => +(b.age === 'child') - +(a.age === 'child'))) {
      slow = Math.min(slow, q.age === 'child' ? 1.15 : q.walk);
      if (q === L) continue;
      q.lead = L;
      q.rank = ++r;
      L.leads++;
      if (r === 1 && q.age === 'child' && L.age === 'adult' && !L.stick) {
        q.hand = L;
        L.hand = q;
      }
    }
    L.trait &= ~(TRAIT.phone | TRAIT.hurry);
    // As fast as the slowest, and a little slower for each one more.
    L.walk = L.speed = Math.max(0.6, slow * (1 - 0.05 * all.length));
  }

  /** No longer with the others. */
  private leave(p: Ped) {
    if (p.lead) p.lead.leads--;
    p.lead = null;
    if (p.hand) p.hand = p.hand.hand = null;
  }

  /**
   * Someone new on a footway in range. Out of sight if possible (behind the camera, round a
   * corner, behind a building); in plain view only far off, or while the streets fill up after
   * a teleport, and then faded in.
   */
  private spawn(px: number, pz: number, fill: boolean, companion?: { edge: Edge; s: number; lead: Ped }) {
    for (let t = 0; t < (companion ? 1 : 16); t++) {
      // A street within reach (the scan's list), anywhere along it.
      let e = companion?.edge ?? this.pickLocal();
      if (!e) return;
      let s = companion?.s ?? this.rnd() * e.len;
      // Some of the time, fill the streets ahead of the player rather than anywhere in range.
      if (!companion && this.rnd() < 0.3) {
        const a = this.viewYaw + (this.rnd() - 0.5) * 2.2, r = SPAWN_MIN + 4 + this.rnd() * 80;
        const near = this.graph.nearest(px + Math.sin(a) * r, pz + Math.cos(a) * r, 22, (k) => this.walkSet.has(k.id));
        if (near) {
          e = near.edge;
          s = near.s;
        }
      }
      if (this.rails.size && this.onRails(e, s)) continue;
      this.graph.sample(e, s, this.tmp);
      const d = Math.hypot(this.tmp.x - px, this.tmp.z - pz);
      if (!companion && (d < SPAWN_MIN || d > SPAWN_MAX)) continue;
      // Not where a building sits over the whole street.
      if (this.graph.walkway(e, s, 1) + this.graph.walkway(e, s, -1) < 0.8) continue;
      // Bazaars (lanes, pedestrian streets) are much busier than main roads,
      // and built-up blocks much busier than parks and open ground.
      if (!companion && e.rank >= 3 && this.rnd() < 0.6) continue;
      if (!companion && this.rnd() > 0.3 + this.graph.builtUp(this.tmp.x, this.tmp.z) / 14) continue;
      // On the footway, short of any building that overhangs it; on a side that has one free.
      const wl = Math.max(0, this.graph.walkway(e, s, 1) - 0.3), wr = Math.max(0, this.graph.walkway(e, s, -1) - 0.3);
      const pathL = this.foot.ok(e, s, 1) && (e.pedestrian || e.swL <= 0 || wl > e.halfW + 0.4), pathR = this.foot.ok(e, s, -1) && (e.pedestrian || e.swR <= 0 || wr > e.halfW + 0.4);
      let side: 1 | -1 = this.rnd() < 0.5 ? 1 : -1;
      if (!companion && !(side > 0 ? pathL : pathR)) {
        side = side > 0 ? -1 : 1;
        if (!(side > 0 ? pathL : pathR)) continue;
      }
      const lat = Math.max(-wr, Math.min(wl, companion ? companion.lead.lat + (this.rnd() - 0.5) * 1.4 : this.sideOffset(e, side)));
      const x = this.tmp.x + this.tmp.dz * lat, z = this.tmp.z - this.tmp.dx * lat;
      // Everyone new fades in (it costs nothing out of sight, and covers someone placed just
      // behind a corner the camera is about to clear); in plain view, only far off.
      if (!companion && !fill && d < (this.thin ? SPAWN_THIN : SPAWN_SEEN) && this.visible(x, this.tmp.y, z)) continue;
      const slot = this.free.pop();
      if (slot === undefined) return;
      const lk = this.look(slot);
      const walk = (1.0 + this.rnd() * 0.6) * (lk.age === 'old' ? (lk.stick ? 0.55 : 0.75) : 1);
      const p = this.make(slot, e, s, x, this.tmp.y, z, 0, lk, walk);
      p.lat = p.latTarget = lat;
      p.ox = p.x;
      p.oz = p.z;
      p.dir = this.rnd() < 0.5 ? 1 : -1;
      p.yaw = Math.atan2(this.tmp.dx * p.dir, this.tmp.dz * p.dir);
      p.idle = this.rnd() < 0.25 ? 5 + this.rnd() * 25 : 0;
      p.alpha = companion ? companion.lead.alpha : 0;
      p.fadeDir = 1;
      this.peds.push(p);
      if (companion) return;
      // Something going on there already (friends talking, someone haggling); or families and friends on their way.
      let j = 0;
      if (this.social.scenes.length < this.peds.length * 0.17 && this.rnd() < 0.55 && this.social.seed(p, () => this.companion(p, px, pz, fill, j++))) return;
      if (this.rnd() < 0.27 && !p.scene) this.group(p, px, pz, fill);
      return;
    }
  }

  /** Moves someone freely (a chase, a sidestep, a fight), sliding along walls rather than into buildings. */
  step(p: Ped, mx: number, mz: number) {
    const g = this.graph;
    // Already inside one (the map's footprints overlap a footway): let them walk out.
    if (!g.inBuilding(p.x + mx, p.z + mz) || g.inBuilding(p.x, p.z)) {
      p.x += mx;
      p.z += mz;
    } else if (!g.inBuilding(p.x + mx, p.z)) p.x += mx;
    else if (!g.inBuilding(p.x, p.z + mz)) p.z += mz;
  }

  /** Walks towards (tx, tz) at up to v m/s, slowing on arrival; returns how far is left. */
  private walkTo(p: Ped, tx: number, tz: number, v: number, dt: number) {
    const dx = tx - p.x, dz = tz - p.z;
    const d = Math.hypot(dx, dz);
    if (d < 0.04) return d;
    const m = Math.min(d, Math.min(v, d * 2.5 + 0.15) * dt);
    this.step(p, (dx / d) * m, (dz / d) * m);
    return d;
  }

  /**
   * Back onto the nearest footway from wherever they are (after a fall, a chase, a fight):
   * picked up where they stand, so nothing jumps, and they walk the rest of the way to the
   * footpath (straight off the road if they're on it). `away`: walk on away from them.
   */
  rejoin(p: Ped, away?: { x: number; z: number } | null) {
    const near = this.graph.nearest(p.x, p.z, 40, (e) => this.walkSet.has(e.id));
    // (Up on a flyover the street below is no way back.)
    if (!near || Math.abs(this.graph.sample(near.edge, near.s, this.tmp).y - p.y) > 2.5) {
      p.fadeDir = -1;
      p.role = 3;
      return;
    }
    const e = near.edge;
    p.edge = e;
    p.s = near.s;
    // nearest() measures its offset positive to the right of a→b; ours is positive to the left.
    const lat = -near.lat;
    const wl = Math.max(0, this.graph.walkway(e, p.s, 1) - 0.3), wr = Math.max(0, this.graph.walkway(e, p.s, -1) - 0.3);
    p.lat = Math.max(-wr - 1, Math.min(wl + 1, lat));
    p.latTarget = this.sideOffset(e, lat >= 0 ? 1 : -1);
    p.crossing = !e.pedestrian && Math.abs(lat) < e.halfW;
    p.next = null;
    p.avoid = p.avoidT = 0;
    p.wait = 0;
    p.want = NaN;
    p.face = false;
    const t = this.graph.sample(e, p.s, this.tmp);
    p.dir = (away ? t.dx * (p.x - away.x) + t.dz * (p.z - away.z) : t.dx * Math.sin(p.yaw) + t.dz * Math.cos(p.yaw)) >= 0 ? 1 : -1;
    p.speed = p.walk;
  }

  /** An angry thelawala runs after the player for a while. */
  spawnChaser(x: number, z: number) {
    const slot = this.free.pop();
    if (slot === undefined) return;
    const near = this.graph.nearest(x, z, 30);
    if (!near) {
      this.free.push(slot);
      return;
    }
    this.dress(slot, { fem: false, kurta: true, sikh: false, saree: false, age: 'adult', stick: false }, 0xd6cdb4, 0x4a4033, SKIN_TONES[4], TURBANS[0]);
    const p = this.make(slot, near.edge, near.s, x, this.graph.sample(near.edge, near.s, this.tmp).y + 0.03, z, 0, {
      fem: false, kurta: true, sikh: false, saree: false, age: 'adult', stick: false, size: 1, build: 1.05, kg: 72,
    }, 5.5);
    p.chase = 12;
    // He comes out from behind his cart: faded in.
    p.alpha = 0;
    p.fadeDir = 1;
    this.peds.push(p);
  }

  /** The player sounded the horn at (x, z): fights nearby break up; anyone crossing hurries. */
  honk(x: number, z: number) {
    this.honkAge = 0;
    this.honkX = x;
    this.honkZ = z;
    for (const p of this.peds) if (p.crossing && Math.abs(p.x - x) < 25 && Math.abs(p.z - z) < 25) p.hurry = true;
  }

  /**
   * A fight at these spots (road rage: where the drivers get out of their cars). The first two
   * square up; anyone else shouts from the side. A lone road-rage driver shouts at the player
   * (it was their fault); a lone street brawler picks on a passer-by. Onlookers gather as in a street fight; when it's over, road-rage fighters
   * walk back to their spot and get in.
   */
  startFight(spots: { x: number; z: number; yaw: number }[], kind: 'roadrage' | 'street') {
    if (!spots.length || this.fights.length >= 2) return;
    const made: Ped[] = [];
    for (const sp of spots.slice(0, 4)) {
      const p = this.spawnFighter(sp.x, sp.z, sp.yaw);
      if (!p) break;
      if (kind === 'roadrage') {
        p.home = { x: sp.x, z: sp.z, yaw: sp.yaw };
        p.homeT = 7;
      }
      made.push(p);
    }
    if (!made.length) return;
    const a = made[0];
    let b: Ped | null = made[1] ?? null;
    let x = a.x + Math.sin(a.yaw) * 1.5, z = a.z + Math.cos(a.yaw) * 1.5;
    if (b) {
      x = (a.x + b.x) / 2;
      z = (a.z + b.z) / 2;
    } else if (kind === 'street') {
      let bd = 12 * 12;
      for (const q of this.peds) {
        if (q === a || !this.canFight(q)) continue;
        const d2 = (q.x - a.x) ** 2 + (q.z - a.z) ** 2;
        if (d2 < bd) {
          bd = d2;
          b = q;
        }
      }
      if (b) {
        x = (a.x + b.x) / 2;
        z = (a.z + b.z) / 2;
      }
    }
    const f = this.begin(kind, a, b, x, z);
    for (const p of made.slice(2)) {
      this.enlist(p, f, 2);
      p.act = 2;
      p.ringA = Math.atan2(p.x - x, p.z - z);
      p.ringR = Math.max(2.2, Math.min(4, Math.hypot(p.x - x, p.z - z)));
    }
  }

  /** A driver getting out at (x, z) (or a shopkeeper stepping out): an adult, mostly men, faded in. */
  private spawnFighter(x: number, z: number, yaw: number, sex: 'man' | 'woman' = this.rnd() < 0.92 ? 'man' : 'woman') {
    const slot = this.free.pop();
    if (slot === undefined) return null;
    const near = this.graph.nearest(x, z, 30);
    if (!near) {
      this.free.push(slot);
      return null;
    }
    const lk = this.look(slot, sex);
    const t = this.graph.sample(near.edge, near.s, this.tmp);
    const p = this.make(slot, near.edge, near.s, x, t.y + 0.03, z, yaw, lk, 1.2 + this.rnd() * 0.3);
    p.lat = p.latTarget = -near.lat;
    p.dir = t.dx * Math.sin(yaw) + t.dz * Math.cos(yaw) >= 0 ? 1 : -1;
    p.alpha = 0;
    p.fadeDir = 1;
    this.peds.push(p);
    return p;
  }

  /** For a scene: a man behind a counter, a constable by his booth. */
  enter(x: number, z: number, yaw: number, who: 'man' | 'police') {
    const p = this.spawnFighter(x, z, yaw, 'man');
    if (p && who === 'police') {
      p.kurta = p.sikh = false;
      this.dress(p.slot, p, 0, 0, SKIN_TONES[1], TURBANS[0], true);
    }
    return p;
  }

  /** Whether the railway is within `pad` m of this place on a road. */
  nearRails(e: Edge, s: number, pad: number) {
    if (!this.rails.size) return false;
    for (const r of this.rails.get(e.id) ?? []) if (s > r.s0 - pad && s < r.s1 + pad) return true;
    const t = this.graph.sample(e, s, this.tmp2);
    for (const c of this.noFights) if ((t.x - c.x) ** 2 + (t.z - c.z) ** 2 < (c.r - 34 + pad) ** 2) return true;
    return false;
  }

  /** The height people stand at here. */
  floor(x: number, z: number) {
    const near = this.graph.nearest(x, z, 12);
    if (!near) return 0.03;
    const lat = -near.lat, sw = lat >= 0 ? near.edge.swL : near.edge.swR;
    return this.graph.sample(near.edge, near.s, this.tmp2).y + 0.03 + (sw > 0 && Math.abs(lat) > near.edge.halfW + 0.05 ? 0.15 : 0);
  }

  /** Whether something is driving this way, close by. */
  traffic(x: number, z: number) {
    for (const v of this.cars) {
      const dx = x - v.x, dz = z - v.z, on = dx * Math.sin(v.yaw) + dz * Math.cos(v.yaw);
      if ((v.speed ?? 0) > 1.5 && on > 0 && on < 14 && Math.abs(dx * Math.cos(v.yaw) - dz * Math.sin(v.yaw)) < 2) return true;
    }
    return false;
  }

  /** The empty cup goes. */
  litter(p: Ped) {
    const c = Math.cos(p.yaw), k = Math.sin(p.yaw);
    this.bit('cup', p.x - c * 0.28 + k * 0.4, p.y + 1, p.z + k * 0.28 + c * 0.4, k * 1.3 - c * 0.7, 0.7, c * 1.3 + k * 0.7, p.y - 0.02, 14);
  }

  say(ev: Parameters<CrowdEvents['bark']>[0], p: Ped) {
    this.events.bark(ev, p.x, p.z, p.fem ? 'lady' : 'gent');
  }

  /**
   * Picks a slot's body and colours. `extra` is the turban, or grey hair on the elderly. What the
   * crowd's logic has no say in (face, hair, blouse, dupatta, shoes, bags; which men are office workers,
   * constables or riders with a delivery box) follows from the rest, so it takes no random numbers.
   */
  private dress(slot: number, who: Pick<Look, 'fem' | 'kurta' | 'sikh' | 'saree' | 'age' | 'stick'>, top: number, bottom: number, skin: number, extra: number, cop = false) {
    let h = (Math.imul(slot + 1, 0x9e3779b1) ^ Math.imul(top + skin, 0x85ebca6b) ^ extra) >>> 0;
    const next = () => {
      h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d) >>> 0;
      return (h ^= h >>> 13) >>> 0;
    };
    const pick = (a: readonly number[]) => a[next() % a.length];
    const chance = (percent: number) => next() % 100 < percent, F = FEATURE;
    const { fem, sikh, saree, age } = who, old = age === 'old', child = age === 'child', plain = !fem && !sikh && !who.kurta && !child;
    // In a tucked-in shirt with belt and trousers: a Sikh man, a constable, or on the way to the office.
    const police = cop || (plain && !old && chance(4)), office = plain && !police && chance(30);
    const type: (typeof TYPES)[number] = sikh || police || office ? 'sikh' : saree ? 'saree' : fem ? 'salwar' : who.kurta ? 'kurta' : 'man';
    this.types[slot] = TYPES.indexOf(type);
    const f = this.figures[slot], t = f.tints;
    t[0] = skin;
    t[1] = top;
    t[2] = bottom;
    t[3] = old && !sikh ? extra : old ? 0xc9c4bb : pick(HAIR);
    t[4] = sikh ? extra : saree ? pick(BLOUSES) : next() % 2 ? bottom : pick(SAREES);
    t[5] = pick(type === 'man' || type === 'sikh' ? SHOES : CHAPPALS);
    let bits = (chance(old ? 45 : child ? 4 : 12) ? F.glasses : 0) | (who.stick ? F.stick : 0);
    if (child) {
      // Off to school in uniform, or out to play.
      const school = SCHOOL_BOTTOMS.includes(bottom);
      f.face = FACES.child;
      bits |= (fem ? F.plait : chance(60) ? F.parted : 0) | (school ? F.pack : 0);
      if (school) t[4] = pick(PACKS);
      if (school && fem) t[2] = 0xf4f1ea;
    } else if (fem) {
      const young = !old && chance(saree ? 35 : 60);
      f.face = old ? FACES.granny : young ? FACES.girl : FACES.woman;
      bits |= old || chance(saree ? 75 : 35) ? F.bun : F.plait;
      if (!saree && (old || chance(young ? 50 : 85))) bits |= F.dupatta;
      else if (!saree) t[2] = pick(DENIM);
    } else {
      const face = old ? (chance(65) ? FACES.old : FACES.middle) : chance(40) ? FACES.young : chance(50) ? FACES.rough : FACES.middle, beard = sikh || (who.kurta && chance(old ? 45 : 22));
      f.face = face;
      bits |= (beard ? F.beard : 0) | (beard || chance(face === FACES.young ? 35 : 65) ? F.moustache : 0);
      if (sikh) bits |= F.turban;
      else if (police) {
        bits |= F.cap | F.moustache;
        t[1] = t[2] = t[4] = KHAKI;
        t[5] = 0x3a2418;
      } else if (face !== FACES.old) bits |= chance(50) ? F.parted : face === FACES.young && type === 'man' ? F.mop : 0;
      if (office) {
        t[1] = pick(OFFICE);
        t[2] = pick(DARK);
        t[5] = 0x15161a;
        if (chance(60)) bits |= F.bag;
      } else if (type === 'man' && !old && chance(5)) {
        bits |= F.box;
        t[4] = t[1] = pick(BOXES);
      }
    }
    f.features = bits;
    f.head = child ? 1.2 : 1;
  }

  clear() {
    this.social.clear();
    for (const p of this.peds) this.hide(p);
    this.peds = [];
    this.fights = [];
    this.seek.on = false;
  }

  /**
   * Walks another map's streets from now on (the car crossed a seam). People near the car carry
   * on along the matching footpath of the new map; `shift` takes their positions into its frame
   * (new = old + shift). Anyone who can't be placed stands still and fades out, and the new map
   * fills in around the car. Fights stop where they are.
   */
  setGraph(graph: RoadGraph, shift: { x: number; z: number }, px: number, pz: number) {
    for (const f of this.fights)
      for (const p of [f.a, f.b, ...f.watchers]) {
        if (!p || p.fight !== f) continue;
        p.role = 0;
        p.fight = null;
        p.face = false;
        p.atk = p.struck = 0;
        if (p.home) p.fadeDir = -1;
      }
    this.fights = [];
    this.seek.on = false;
    this.social.clear();
    for (const p of this.peds) {
      this.leave(p);
      p.leads = p.g = p.gaze = p.cup = p.angry = 0;
      p.partner = null;
    }
    this.car.x += shift.x;
    this.car.z += shift.z;
    this.graph = graph;
    this.foot = onFoot(graph);
    this.walkable = this.foot.list;
    this.walkSet = this.foot.walk;
    this.boxes();
    const keep: Ped[] = [];
    for (const p of this.peds) {
      const x = p.x + shift.x, z = p.z + shift.z;
      p.x = x;
      p.z = z;
      p.ox += shift.x;
      p.oz += shift.z;
      if (Math.hypot(x - px, z - pz) > 150) {
        this.hide(p);
        continue;
      }
      // Lying in the road or running: carries on (none of that follows a street).
      if (p.down > 0 || p.stagger > 0 || p.chase > 0 || p.flee > 0 || p.role === 3) {
        keep.push(p);
        continue;
      }
      const near = graph.nearest(x, z, 8, (e) => this.walkSet.has(e.id));
      if (!near || p.home) {
        p.role = 3;
        p.fadeDir = -1;
        keep.push(p);
        continue;
      }
      const t = graph.sample(near.edge, near.s, this.tmp);
      p.edge = near.edge;
      p.s = near.s;
      p.dir = Math.sin(p.yaw) * t.dx + Math.cos(p.yaw) * t.dz >= 0 ? 1 : -1;
      p.lat = (x - t.x) * t.dz - (z - t.z) * t.dx;
      p.latTarget = p.crossing ? p.latTarget : p.lat;
      p.crossing = p.crossing && Math.abs(p.lat) < near.edge.halfW;
      if (p.crossing) p.latTarget = this.sideOffset(near.edge, p.lat >= 0 ? -1 : 1);
      p.next = null;
      p.wait = 0;
      keep.push(p);
    }
    this.peds = keep;
  }

  private hide(p: Ped) {
    if (p.removed) return;
    p.removed = true;
    if (p.scene) this.social.drop(p);
    this.leave(p);
    this.free.push(p.slot);
  }

  /** Number of people near a point (for the crowd murmur). */
  nearby(x: number, z: number, r = 40) {
    let n = 0;
    for (const p of this.peds) if (Math.abs(p.x - x) < r && Math.abs(p.z - z) < r) n++;
    return n;
  }

  /** Nobody stands in, or within a metre of, a car that has just appeared at (px, pz). */
  private makeRoom(px: number, pz: number, fx: number, fz: number) {
    const hl = this.player.hl + 1, hw = this.player.hw + 1;
    for (let i = this.peds.length - 1; i >= 0; i--) {
      const p = this.peds[i], dx = p.x - px, dz = p.z - pz, side = dx * fz - dz * fx;
      if (Math.abs(dx * fx + dz * fz) > hl || Math.abs(side) > hw) continue;
      if (p.role === 0 && !p.fight && !p.home) {
        // Gone; the street fills up again by itself.
        this.hide(p);
        this.peds.splice(i, 1);
      } else {
        // Part of a fight: beside the car instead.
        const out = (side >= 0 ? hw : -hw) - side;
        this.step(p, fz * out, -fx * out);
      }
    }
  }

  update(dt: number, px: number, pz: number, pyaw: number, pspeed: number, hours: number, weather: string) {
    dt = Math.min(dt, 0.05);
    this.los = LOS_BUDGET;
    this.cars = this.vehicles?.() ?? [];
    const target = this.target(hours, weather);
    this.viewYaw = pyaw;
    // Nearly empty (a teleport, the game starting): fill the streets quickly, fading people in.
    const fill = this.peds.length < target * 0.6;
    this.filling = fill;
    this.thin = this.peds.length < target * 0.85;
    // The list of streets in reach: all at once after a teleport (or on the first frame), else a slice.
    const jumped = (px - this.scanX) ** 2 + (pz - this.scanZ) ** 2 > 60 * 60;
    if (jumped) this.scanI = 0;
    this.scan(px, pz, jumped || !this.local.length);
    // A few tries a frame; more while short (people just walked out of range together).
    const tries = this.peds.length < target - 12 ? 10 : 4;
    for (let i = 0; i < tries && this.peds.length < target; i++) this.spawn(px, pz, fill);
    const pfx = Math.sin(pyaw), pfz = Math.cos(pyaw);
    // Just arrived (fast travel, back on the road) or back from the garage, perhaps in a bigger car.
    const now = performance.now(), P0 = this.player;
    if (Math.hypot(px - this.car.x, pz - this.car.z) > 8 + Math.abs(pspeed) * dt * 3 || now - this.lastUpdate > 1500 || P0.hl !== this.lastHl) this.makeRoom(px, pz, pfx, pfz);
    this.lastUpdate = now;
    this.lastHl = P0.hl;
    this.car.x = px;
    this.car.z = pz;
    this.car.speed = Math.abs(pspeed);
    this.car.fx = pfx;
    this.car.fz = pfz;
    this.honkAge += dt;
    this.updateFights(dt, hours, weather);
    this.social.update(dt, hours, weather);
    for (let i = this.peds.length - 1; i >= 0; i--) {
      const p = this.peds[i];
      const dx = p.x - px, dz = p.z - pz;
      const dist = Math.hypot(dx, dz);
      // Fading in or out; dropped once faded away (or far past where distance has faded them).
      if (p.fadeDir > 0 && (p.alpha += dt / FADE) >= 1) {
        p.alpha = 1;
        p.fadeDir = 0;
      } else if (p.fadeDir < 0 && (p.alpha -= dt / FADE) <= 0) {
        this.hide(p);
        this.peds.splice(i, 1);
        continue;
      }
      if (dist > GONE) {
        this.hide(p);
        this.peds.splice(i, 1);
        continue;
      }
      // Too far, or too many (evening thins the crowd): leave when nobody's looking, or fade if far.
      const busy = p.role !== 0 || p.chase > 0 || p.home !== null || p.scene !== null;
      const excess = this.peds.length > target + 20 && dist > 60 && !busy;
      if ((dist > DESPAWN || excess) && p.fadeDir === 0 && ((this.frame + p.slot) & 7) === 0) {
        if (!this.visible(p.x, p.y, p.z)) {
          this.hide(p);
          this.peds.splice(i, 1);
          continue;
        }
        if (dist > DESPAWN || dist > 90) p.fadeDir = -1;
      }
      // Hit, running, in a fight: whatever they were doing with others is over.
      p.gT += dt;
      if (p.shock > 0) p.shock -= dt;
      if (p.role !== 0 || p.down > 0 || p.stagger > 0 || p.flee > 0 || p.chase > 0) {
        if (p.scene) this.social.drop(p);
        if (p.role !== 3) p.g = 0;
        p.gaze = p.cup = 0;
        p.partner = null;
      } else if (p.g !== 0 && p.gT > p.gLen) {
        p.g = 0;
        p.gT = 0;
        if (!p.scene) p.gaze = 0;
      }
      if (p.role === 3) continue;
      if (p.down > 0) {
        this.fly(p, dt);
        this.still(p);
        continue;
      }
      if (p.stagger > 0) {
        this.stumble(p, dt);
        this.still(p);
        continue;
      }
      // The car: get hit, or dive out of the way.
      const ahead = dx * pfx + dz * pfz; // >0: the ped is in front of the car
      const side = Math.abs(dx * pfz - dz * pfx);
      const spd = Math.abs(pspeed);
      const P = this.player;
      if (Math.abs(ahead) < P.hl + 0.2 && side < P.hw + 0.2) {
        // Closing speed: the car's velocity along the line to the person.
        const l = dist || 1;
        const vn = (P.vx * dx + P.vz * dz) / l;
        // Walking pace or a little more: shoved and stumbling (children and the old go down sooner).
        const frail = p.age !== 'adult' ? 1.5 : 0;
        if (vn > 2.2 && vn < 4.6 - frail && p.stagger <= 0) {
          this.shove(p, vn, dx / l, dz / l);
          this.still(p);
          continue;
        }
        if (vn > 2.2) {
          this.thrown(p, vn, dx / l, dz / l);
          this.still(p);
          continue;
        }
        // A slow nudge: they step out of the way.
        const push = (P.hw + 0.2 - side) * (dx * pfz - dz * pfx >= 0 ? 1 : -1);
        this.step(p, pfz * push * 0.5, -pfx * push * 0.5);
        if (p.role === 0) p.latTarget = p.lat + Math.sign(push * (pfz * p.nx - pfx * p.nz)) * 1.5;
      }
      // Seen the car coming fast: a moment to react, then jump aside.
      if (p.role === 0 && p.flee <= 0 && !p.home && p.chase <= 0 && ahead > 0 && ahead < spd * 1.3 + 4 && side < (p.scene ? P.hw + 0.55 : 2.4) && spd > 4 && p.dodge <= 0 && p.react <= 0) {
        if (p.scene) this.social.drop(p);
        p.react = 0.12 + this.rnd() * 0.22 + (p.age === 'adult' ? 0 : 0.15);
      }

      if (p.chase > 0) {
        p.chase -= dt;
        const l = dist || 1;
        this.step(p, -(dx / l) * p.speed * dt, -(dz / l) * p.speed * dt);
        p.face = false;
        p.want = NaN;
        if (this.rnd() < dt * 0.5) this.events.bark('thelaHit', p.x, p.z);
        if (p.chase <= 0) {
          p.walk = p.speed = 1.2;
          this.rejoin(p);
        }
      } else if (p.role !== 0 || p.flee > 0 || p.home) this.freeMove(p, dt);
      else if (p.scene) this.social.move(p, dt);
      else if (p.lead && p.react <= 0 && p.dodge <= 0) this.follow(p, dt, dist);
      else this.walk(p, dt, dist);
      this.motion(p, dt);
      if (p.hurt > 0) p.hurt -= dt;
    }
    this.incident.t -= dt;
    this.updateBits(dt);
    this.render();
  }

  /** Not walking (lying, stumbling): no gait speed, and nothing to catch up afterwards. */
  private still(p: Ped) {
    p.ox = p.x;
    p.oz = p.z;
    p.mvx = p.mvz = p.gs = 0;
  }

  /**
   * Ground speed and heading from how the body actually moved this frame, so the legs keep pace
   * with it (feet planted) and people face where they're going, turning at a human rate.
   */
  private motion(p: Ped, dt: number) {
    const mx = (p.x - p.ox) / dt, mz = (p.z - p.oz) / dt;
    p.ox = p.x;
    p.oz = p.z;
    // A jump (re-placed at a map seam) isn't walking.
    if (mx * mx + mz * mz < 15 * 15) {
      const k = Math.min(1, dt * 9);
      p.mvx += (mx - p.mvx) * k;
      p.mvz += (mz - p.mvz) * k;
    }
    p.gs = Math.hypot(p.mvx, p.mvz);
    p.gait += (runBlend(p.gs) - p.gait) * Math.min(1, dt * 4);
    p.phase += phaseRate(p.gs, LEG * p.size, this.short(p), p.gait, p.size) * dt;
    let want = p.want;
    if ((!p.face || want !== want) && p.gs > 0.35) want = Math.atan2(p.mvx, p.mvz);
    if (want === want) {
      let d = want - p.yaw;
      d = Math.atan2(Math.sin(d), Math.cos(d));
      const lim = dt * (p.gait > 0.5 || p.role === 1 ? 7 : 4.5);
      p.yaw += Math.max(-lim, Math.min(lim, d * Math.min(1, dt * 7)));
    }
  }

  private short(p: Ped) {
    return p.age === 'old' || p.saree ? 0.85 : 1;
  }

  /** Whether traffic (the player or anyone else) is coming along the road near them. */
  private roadBusy(p: Ped) {
    const P = this.player, c = this.car;
    const dx = p.x - c.x, dz = p.z - c.z;
    const d = Math.hypot(dx, dz) || 1;
    if (d < 35 && c.speed > 3 && (P.vx * dx + P.vz * dz) / d > 2) return true;
    for (const v of this.cars) {
      const ex = p.x - v.x, ez = p.z - v.z;
      if (ex * ex + ez * ez > 18 * 18 || (v.speed ?? 0) < 1.5) continue;
      if (Math.sin(v.yaw) * ex + Math.cos(v.yaw) * ez > -2) return true;
    }
    return false;
  }

  /** Something solid (a post, a vehicle) within `pad` of (x, z). */
  solid(x: number, z: number, pad: number) {
    if (this.posts?.(x, z, pad)) return true;
    for (const v of this.cars) {
      const dx = x - v.x, dz = z - v.z;
      if (dx * dx + dz * dz > 49) continue;
      const c = Math.cos(v.yaw), s = Math.sin(v.yaw);
      if (Math.abs(dx * c - dz * s) < v.half[0] + pad && Math.abs(dx * s + dz * c) < v.half[2] + pad) return true;
    }
    return false;
  }

  /** Whether to cross here: near a corner, in a lane (anywhere goes), or now and then mid-block (it's Delhi). */
  private crossHere(p: Ped) {
    return Math.min(p.s, p.edge.len - p.s) < 10 || p.edge.rank >= 3 || this.rnd() < 0.2;
  }

  /** Picks the street to turn into at the coming corner, and how to round it. */
  private planTurn(p: Ped) {
    const node = p.dir > 0 ? p.edge.b : p.edge.a;
    const adj = this.graph.adj[node].map((id) => this.graph.edges[id]).filter((e) => e !== p.edge && e.len > 6);
    // (Never up a ramp or into the lanes of a road without a footpath: with nowhere else to go they turn round.)
    const walkSide = (p.latTarget >= 0 ? 1 : -1) * p.dir;
    const opts = adj.filter((e) => this.walkSet.has(e.id) && (e.a === node ? this.foot.ok(e, 5, walkSide) || this.foot.ok(e, 5, -walkSide) : this.foot.ok(e, e.len - 5, walkSide) || this.foot.ok(e, e.len - 5, -walkSide)));
    if (!opts.length) {
      p.next = p.edge;
      return;
    }
    const n = opts[Math.floor(this.rnd() * opts.length)];
    p.next = n;
    p.nextDir = n.a === node ? 1 : -1;
    // Offsets are in each edge's a→b frame: keep to the same side of the walker.
    p.corner = Math.min(4, p.edge.len * 0.4, n.len * 0.4);
    const ns = p.nextDir > 0 ? p.corner : n.len - p.corner;
    let side = (walkSide * p.nextDir) as 1 | -1;
    if (!this.foot.ok(n, p.nextDir > 0 ? 5 : n.len - 5, side)) side = -side as 1 | -1;
    const room = Math.max(0, this.graph.walkway(n, ns, side) - 0.3);
    p.nextLat = side * Math.min(Math.abs(this.sideOffset(n, side)), room);
  }

  /** Stretches of road between the booms of level crossings, by road. */
  private rails = new Map<number, { s0: number; s1: number; gate: { shut: boolean } }[]>();

  setRails(list: { edge: number; s0: number; s1: number; gate: { shut: boolean } }[]) {
    this.rails.clear();
    for (const r of list) this.rails.set(r.edge, [...(this.rails.get(r.edge) ?? []), r]);
    this.noFights = list.map((r) => {
      const p = this.graph.sample(this.graph.edges[r.edge], (r.s0 + r.s1) / 2, this.tmp);
      return { x: p.x, z: p.z, r: (r.s1 - r.s0) / 2 + 34 };
    });
  }
  /** Round the level crossings: a fight's onlookers come from 30 m and would stand on the tracks. */
  private noFights: { x: number; z: number; r: number }[] = [];

  private onRails(e: Edge, s: number) {
    return this.rails.get(e.id)?.find((r) => s > r.s0 && s < r.s1);
  }

  /** How far this walker may still go: up to the boom of a crossing that is shut, each a little further back than the next. */
  private toBoom(p: Ped) {
    let d = Infinity;
    for (const r of this.rails.get(p.edge.id) ?? []) {
      const k = p.dir > 0 ? r.s0 - p.s : p.s - r.s1;
      if (r.gate.shut && k > -0.5) d = Math.min(d, k);
    }
    // (Round the corner and straight onto the tracks.)
    const n = p.next;
    if (n && n !== p.edge) {
      const rem = p.dir > 0 ? p.edge.len - p.s : p.s, from = p.nextDir > 0 ? p.corner : n.len - p.corner;
      for (const r of this.rails.get(n.id) ?? []) {
        const k = p.nextDir > 0 ? r.s0 - from : from - r.s1;
        // (The corner is cut: they are on the next street's path some metres before they are counted there.)
        if (r.gate.shut && k > r.s0 - r.s1 && rem + k > -0.5) d = Math.min(d, rem + k);
      }
    }
    return d - 0.3 - (p.slot % 5) * 0.6;
  }

  /** Waiting at a barrier: no crossing the road from there (the way on would be planned afresh, past the boom). */
  private held(p: Ped) {
    return this.rails.size > 0 && this.toBoom(p) < 6;
  }

  /** Walking a footway (or standing about on it). */
  private walk(p: Ped, dt: number, dist: number) {
    const g = this.graph;
    // Among the tracks nobody dawdles, and with the barriers coming down everybody runs.
    const rail = this.rails.size ? this.onRails(p.edge, p.s) : undefined;
    if (rail) p.idle = p.wait = 0;
    // Barely past the boom with a long way over still to go: back out.
    if (rail?.gate.shut && (p.dir > 0 ? rail.s0 > 0.5 && p.s - rail.s0 < 9 && rail.s1 - p.s > 25 : rail.s1 < p.edge.len - 0.5 && rail.s1 - p.s < 9 && p.s - rail.s0 > 25)) {
      p.dir = -p.dir as 1 | -1;
      p.next = null;
    }
    p.want = NaN;
    p.face = false;
    const bad = injured(p);
    let speed = p.walk * p.pace * (bad ? INJURY.walk : p.hurt > 0 ? 0.5 : 1);
    if (((this.frame + p.slot) & 31) === 0) this.social.alone(p, dt * 32);
    if (bad && ((this.frame + p.slot) & 63) === 0) this.shy(p);
    if (p.react > 0 && (p.react -= dt) <= 0) this.dodgeNow(p);
    if (p.dodge > 0) speed = p.walk * 0.4;
    p.dodge -= dt;
    // Left standing in the road (after jumping out of the way, or being nudged): step back up
    // onto the nearer footpath, rather than carry on down the carriageway.
    if (!p.crossing && p.dodge <= 0 && p.wait <= 0 && !p.edge.pedestrian && Math.abs(p.latTarget) < p.edge.halfW - 0.3 && ((this.frame + p.slot) & 15) === 0) {
      let side: 1 | -1 = p.lat >= 0 ? 1 : -1;
      if ((side > 0 ? p.edge.swL : p.edge.swR) <= 0) side = side > 0 ? -1 : 1;
      if ((side > 0 ? p.edge.swL : p.edge.swR) > 0) {
        p.latTarget = this.sideOffset(p.edge, side);
        p.crossing = true;
        p.next = null;
      }
    }
    // The footpath ahead runs into a ramp: turn back.
    if (!p.crossing && ((this.frame + p.slot) & 15) === 0 && !this.foot.ok(p.edge, p.s + p.dir * 5, p.latTarget) && this.foot.ok(p.edge, p.s, p.latTarget)) {
      p.dir = -p.dir as 1 | -1;
      p.next = null;
    }
    // Clear of the car, and with something to say to its driver.
    if (p.angry === 1 && p.dodge <= 0 && p.react <= 0 && !p.crossing) {
      p.angry = 0;
      if (p.shock > 0 && !bad) {
        this.social.do(p, this.rnd() < 0.5 ? GEST.fist : GEST.kya, 2.3);
        p.gaze = 3;
        p.idle = 2.4;
        p.stand = Math.atan2(this.car.x - p.x, this.car.z - p.z);
      }
    }
    if (p.idle > 0) {
      p.idle -= dt;
      speed = 0;
      p.want = p.stand;
    } else if (p.wait <= 0 && !p.crossing && this.rnd() < dt * 0.01 && !rail) p.idle = 4 + this.rnd() * 12;
    // Crossing the road: stop at the kerb, look both ways (and wait for a gap), then walk straight across.
    if (!p.crossing && p.wait <= 0 && p.dodge <= 0 && !p.edge.pedestrian && p.edge.rank >= 1 && this.rnd() < dt * 0.01 && !rail && !this.held(p) && this.crossHere(p) && this.foot.ok(p.edge, p.s, p.lat >= 0 ? -1 : 1)) {
      p.wait = 1.1 + this.rnd() * 1.4;
      p.waited = 0;
    }
    if (p.wait > 0) {
      speed = 0;
      const t0 = g.sample(p.edge, p.s, this.tmp);
      const across = p.lat >= 0 ? -1 : 1;
      p.want = Math.atan2(t0.dz * across, -t0.dx * across);
      if ((p.wait -= dt) <= 0) {
        if (p.waited < 6 && this.roadBusy(p)) {
          p.wait = 0.6;
          p.waited += 0.6;
        } else {
          p.crossing = true;
          p.hurry = false;
          p.latTarget = this.sideOffset(p.edge, p.lat >= 0 ? -1 : 1);
          p.avoid = p.avoidT = 0;
          p.next = null;
          this.bunch(p);
        }
      }
    }
    // Offsets are measured to the left of a→b (whichever way they walk), and kept off the
    // buildings: OSM often draws shop fronts over the footpath, or houses over a gali.
    const wl = Math.max(0, g.walkway(p.edge, p.s, 1) - 0.3), wr = Math.max(0, g.walkway(p.edge, p.s, -1) - 0.3);
    if (p.latTarget > wl) p.latTarget = wl;
    else if (p.latTarget < -wr) p.latTarget = -wr;
    if (p.avoidT > 0 && (p.avoidT -= dt) <= 0) p.avoid = 0;
    const goal = Math.max(-wr, Math.min(wl, p.latTarget + p.avoid));
    if (((this.frame + p.slot) & 7) === 0) {
      if (p.crossing) this.holdUp(p);
      else if (speed > 0 && dist < 100) {
        const by = this.social.steer(p, wl, wr);
        if (by) {
          p.avoid = by;
          p.avoidT = 0.7;
        }
      }
    }
    const rate = paceHurt(p.dodge > 0 ? 3.2 : p.crossing ? (p.hurry ? 2.6 : 1.35) : 0.9, bad);
    const dl = goal - p.lat;
    if (Math.abs(dl) > 0.03) {
      p.lat += Math.sign(dl) * Math.min(Math.abs(dl), rate * dt);
      if (p.crossing) speed *= 0.12;
    } else if (p.crossing) {
      p.crossing = false;
      p.hurry = false;
      if (p.g === GEST.stopL || p.g === GEST.stopR) this.social.do(p, 0);
    }
    // Squeezed by a building ahead: ease in (the body itself never enters one, see step()).
    if (p.lat > wl) p.lat = Math.max(wl, p.lat - 2 * dt);
    else if (p.lat < -wr) p.lat = Math.min(-wr, p.lat + 2 * dt);
    if (rail) speed = Math.max(speed, rail.gate.shut ? paceHurt(3.4, bad) : p.walk * (bad ? INJURY.walk : 1));
    else if (this.rails.size && speed > 0 && this.toBoom(p) <= 0) speed = 0;
    p.s += p.dir * speed * dt;
    let rem = p.dir > 0 ? p.edge.len - p.s : p.s;
    if (!p.next && rem < 5) this.planTurn(p);
    if (rem <= 0) {
      const over = -rem;
      const n = p.next;
      if (n && n !== p.edge) {
        p.edge = n;
        p.dir = p.nextDir;
        p.s = p.dir > 0 ? Math.min(n.len, p.corner + over) : Math.max(0, n.len - p.corner - over);
        p.lat = p.latTarget = p.nextLat;
      } else {
        // Dead end: turn round.
        p.dir = -p.dir as 1 | -1;
        p.s = Math.max(0, Math.min(p.edge.len, p.s));
        p.idle = Math.max(p.idle, 0.4);
      }
      p.next = null;
      rem = p.dir > 0 ? p.edge.len - p.s : p.s;
    }
    const t = g.sample(p.edge, p.s, this.tmp);
    let tx = t.x + t.dz * p.lat, tz = t.z - t.dx * p.lat, ty = t.y;
    // Rounding the corner: blend from this street's path into the next one's over the last few metres.
    if (p.next && p.next !== p.edge && rem < p.corner) {
      const u = 1 - Math.max(0, rem) / p.corner;
      const n = p.next;
      const b = g.sample(n, p.nextDir > 0 ? u * p.corner : n.len - u * p.corner, this.tmp2);
      const bx = b.x + b.dz * p.nextLat, bz = b.z - b.dx * p.nextLat;
      const w = u * u * (3 - 2 * u);
      tx += (bx - tx) * w;
      tz += (bz - tz) * w;
      ty += (b.y - ty) * w;
    }
    p.nx = t.dz;
    p.nz = -t.dx;
    const ex = tx - p.x, ez = tz - p.z;
    const e = Math.hypot(ex, ez);
    // Pushed well off the path somehow: pick it up again from here rather than slide back.
    if (e > 6) {
      this.rejoin(p);
      return;
    }
    // Follow the path point, never faster than a brisk step (no sliding across a corner).
    const k = Math.min(1, dt * 8);
    let mx = ex * k, mz = ez * k;
    const lim = paceHurt(speed + rate + 0.8, bad) * dt, ml = Math.hypot(mx, mz);
    if (ml > lim) {
      mx *= lim / ml;
      mz *= lim / ml;
    }
    this.step(p, mx, mz);
    const sw = p.lat >= 0 ? p.edge.swL : p.edge.swR;
    const kerb = sw > 0 && Math.abs(p.lat) > p.edge.halfW + 0.05 ? 0.15 : 0;
    p.kerb += (kerb - p.kerb) * Math.min(1, dt * 12);
    p.y = ty + 0.03 + p.kerb;
    // A post or a parked car in the way: step round it (or wait, or turn back).
    if (dist < 50 && speed > 0.2 && !p.crossing && p.dodge <= 0 && ((this.frame + p.slot) & 3) === 0 && (this.posts || this.cars.length)) this.probe(p, t, wl, wr);
    if (dist < 70 && !p.crossing && p.dodge <= 0 && ((this.frame + p.slot) & 3) === 0) this.makeSpace(p, t, wl, wr);
    // Bystanders near an accident stop and turn to stare.
    const inc = this.incident;
    if (inc.t > 0 && p.slot % 10 < 7) {
      const di = Math.hypot(inc.x - p.x, inc.z - p.z);
      if (di < 28 && di > 1.5) {
        p.idle = Math.max(p.idle, 0.5);
        p.want = Math.atan2(inc.x - p.x, inc.z - p.z);
      }
    }
  }

  /** Over they go: whoever waits by them goes along (nobody lets a bunch pass by himself). */
  private bunch(p: Ped) {
    for (const q of this.peds) {
      if (q === p || q.wait <= 0 || this.held(q) || q.edge !== p.edge || q.lead || q.lat * p.lat < 0 || Math.abs(q.s - p.s) > 5) continue;
      q.wait = 0.05 + this.rnd() * 0.5;
      q.waited = 9;
    }
  }

  /** Crossing with traffic coming: quicker, a palm held out to it (they drive on the left: first it comes from the right, past the middle from the left). */
  private holdUp(p: Ped) {
    if (!this.roadBusy(p)) return;
    p.hurry = true;
    if (p.age === 'child' || p.edge.rank < 1 || p.hurt > 0) return;
    const first = p.lat * p.latTarget < 0;
    if (!first || !p.stick) this.social.do(p, first ? GEST.stopR : GEST.stopL);
  }

  /** Walking with somebody: abreast where there is room, in twos and threes, behind each other where there isn't. */
  private follow(p: Ped, dt: number, dist: number) {
    const L = p.lead!, e = L.edge;
    p.want = NaN;
    p.face = false;
    if (L.removed || L.scene || L.role !== 0 || L.down > 0 || L.flee > 0 || L.chase > 0 || L.fadeDir < 0 || (L.x - p.x) ** 2 + (L.z - p.z) ** 2 > 14 * 14) {
      this.leave(p);
      this.rejoin(p);
      return;
    }
    const turn = this.frame + p.slot, t = this.graph.sample(e, L.s, this.tmp);
    if ((turn & 31) === 0) this.social.alone(p, dt * 32);
    if (p.fold > 0) p.fold -= dt;
    if ((turn & 15) === 0 && !L.crossing) this.placeBy(p, L);
    // Behind whoever leads, round people who stand there.
    if ((turn & 7) === 0 && dist < 100 && L.gs > 0.3 && (L.avoidT > 0 || this.social.steer(p, 9, 9))) p.fold = Math.max(p.fold, 1);
    const beside = p.fold > 0 ? 0 : p.nextLat, before = p.fold > 0 ? -0.85 * p.rank : p.corner, ease = 0.9 * dt;
    p.off += Math.max(-ease, Math.min(ease, beside - p.off));
    p.gap += Math.max(-ease, Math.min(ease, before - p.gap));
    const fx = t.dx * L.dir, fz = t.dz * L.dir;
    if ((turn & 3) === 0 && dist < 70) {
      // Not into anybody else, nor a post.
      p.shX = p.shZ = 0;
      for (const q of this.peds) {
        const dx = p.x - q.x, dz = p.z - q.z, d2 = dx * dx + dz * dz;
        if (d2 >= PERSONAL * PERSONAL || q === p || q === p.hand || q.down > 0 || d2 < 1e-4) continue;
        const d = Math.sqrt(d2), k = ((PERSONAL - d) / d) * (q.scene ? 2.2 : 1);
        p.shX += dx * k;
        p.shZ += dz * k;
      }
      if (dist < 50 && L.gs > 0.3 && this.solid(p.x + fx * 1.1, p.z + fz * 1.1, 0.3)) p.fold = 1.6;
    }
    const ex = L.x + t.dz * p.off + fx * p.gap + p.shX - p.x, ez = L.z - t.dx * p.off + fz * p.gap + p.shZ - p.z, k = Math.min(1, dt * 2.6);
    let mx = ex * k, mz = ez * k;
    if (L.gs > 0.25) {
      mx += L.mvx * dt * 0.9;
      mz += L.mvz * dt * 0.9;
    } else if (ex * ex + ez * ez < 0.004) mx = mz = 0;
    const lim = (L.gs + 0.75) * dt, m = Math.hypot(mx, mz);
    if (m > lim) {
      mx *= lim / m;
      mz *= lim / m;
    }
    this.step(p, mx, mz);
    p.edge = e;
    p.s = L.s;
    p.dir = L.dir;
    p.lat = p.latTarget = (p.x - t.x) * t.dz - (p.z - t.z) * t.dx;
    p.nx = t.dz;
    p.nz = -t.dx;
    p.crossing = L.crossing;
    p.hurry = L.hurry;
    p.wait = L.wait;
    p.idle = L.idle;
    if (L.wait > 0) p.want = L.want;
    else if (L.idle > 0) p.want = Math.atan2(L.x - p.x, L.z - p.z);
    const sw = p.lat >= 0 ? e.swL : e.swR;
    p.kerb += ((sw > 0 && Math.abs(p.lat) > e.halfW + 0.05 ? 0.15 : 0) - p.kerb) * Math.min(1, dt * 12);
    p.y = L.y - L.kerb + p.kerb;
  }

  /** The place by `L` that is this one's: into nextLat (to the left) and corner (ahead). */
  private placeBy(p: Ped, L: Ped) {
    const e = L.edge, side = L.lat >= 0 ? 1 : -1, s = Math.max(0.5, Math.min(e.len - 0.5, L.s + L.dir * 1.5));
    let lo = Math.abs(L.lat), hi = lo;
    if (this.social.band(e, s, side)) {
      lo = this.social.at.in - 0.1;
      hi = this.social.at.out + 0.1;
      if (e.pedestrian) lo = -hi;
    }
    // One on each side of whoever leads if there is room (four go two and two), a hand's width further for strangers than for a child.
    const w = p.hand ? 0.52 : 0.68, at = L.lat * side, most = L.leads === 3 ? 1 : 2, a = L.slot & 1 ? 1 : -1;
    let n = 0, first = 0, second = 0;
    for (const o of [a, -a]) {
      if (at + o * w < lo || at + o * w > hi || n >= most) continue;
      if (n++) second = o;
      else first = o;
    }
    const cols = n + 1, col = p.rank % cols, row = Math.floor(p.rank / cols);
    p.nextLat = col ? (col === 1 ? first : second) * w * side : 0;
    // (Three abreast: the one in the middle a little behind, so all of them can talk.)
    p.corner = -0.85 * row + (cols === 3 && col ? 0.18 : 0);
  }

  /** Injured, with the gang still about: no standing around, and not towards them. */
  private shy(p: Ped) {
    const g = this.gangNear?.(p.x, p.z);
    if (!g || Math.hypot(g.x - p.x, g.z - p.z) > SHY) return;
    p.idle = 0;
    const t = this.graph.sample(p.edge, p.s, this.tmp);
    if (((g.x - p.x) * t.dx + (g.z - p.z) * t.dz) * p.dir > 0 && !p.next) p.dir = -p.dir as 1 | -1;
  }

  /** Nobody stands in anybody else: whoever is closer than PERSONAL shuffles aside (those standing about, also along the path). */
  private makeSpace(p: Ped, t: Sample, wl: number, wr: number) {
    let ax = 0, az = 0;
    p.twistTo = 0;
    for (const q of this.peds) {
      const dx = p.x - q.x, dz = p.z - q.z, d2 = dx * dx + dz * dz;
      if (d2 >= 5.3) continue;
      // Someone coming the other way, and little room: a shoulder back to let them by; perhaps they know each other.
      if (p.gs > 0.5 && p.mvx * q.mvx + p.mvz * q.mvz < -0.3 && p.mvx * dx + p.mvz * dz < 0.1) {
        const by = (p.mvz * dx - p.mvx * dz) / p.gs;
        if (d2 < 1.9 && Math.abs(by) < 0.85) p.twistTo = by < 0 ? 0.42 : -0.42;
        else if (d2 > 4.4 && p.slot < q.slot && Math.abs(by) < 1.6 && !q.scene && !q.lead) this.social.pass(p, q);
      }
      if (d2 >= PERSONAL * PERSONAL || q === p || q.down > 0 || q === p.hand) continue;
      const d = Math.sqrt(d2);
      // (One right inside the other: which way each goes is settled by their numbers.)
      if (d < 0.02) {
        const k = p.slot > q.slot ? 1 : -1;
        ax += t.dz * k + t.dx * k;
        az += t.dz * k - t.dx * k;
      } else {
        // (More so round those who stand there for a reason: they don't budge.)
        const w = (1 - d / PERSONAL) * (q.scene ? 2 : 1);
        ax += (dx / d) * w;
        az += (dz / d) * w;
      }
    }
    if (!ax && !az) return;
    const push = (v: number) => Math.max(-0.1, Math.min(0.1, v * 0.25));
    const side = push(ax * t.dz - az * t.dx), l = p.latTarget + side, e = p.edge;
    // (Not off the footpath.)
    const on = l > 0 ? e.swL : e.swR, kerb = e.halfW + 0.25;
    if (l <= wl && l >= -wr && (e.pedestrian || on <= 0 || Math.abs(p.latTarget) < kerb || Math.abs(l) >= kerb)) p.latTarget = l;
    if (p.idle > 0) {
      const to = Math.max(0.2, Math.min(e.len - 0.2, p.s + push(ax * t.dx + az * t.dz)));
      // (Nobody waiting at a barrier is shoved past it.)
      if (!this.rails.size || !this.onRails(e, to)?.gate.shut || this.onRails(e, p.s)) p.s = to;
    }
  }

  /** Looks a step ahead along their line for something solid, and picks a sidestep round it. */
  private probe(p: Ped, t: Sample, wl: number, wr: number) {
    const fx = t.dx * p.dir, fz = t.dz * p.dir;
    const la = 0.9 + p.gs * 0.5;
    const qx = t.x + t.dz * p.lat + fx * la, qz = t.z - t.dx * p.lat + fz * la;
    if (!this.solid(qx, qz, 0.3)) return;
    for (const off of AVOID) {
      const l = p.lat + off;
      if (l > wl || l < -wr) continue;
      if (!this.solid(qx + t.dz * off, qz - t.dx * off, 0.3)) {
        p.avoid = l - p.latTarget;
        p.avoidT = 1.6;
        return;
      }
    }
    // Boxed in: wait for it to move, or turn back.
    if (this.rnd() < 0.5) {
      p.dir = -p.dir as 1 | -1;
      p.next = null;
    } else p.idle = Math.max(p.idle, 0.8);
  }

  /** Jumps aside from the player's car: to the side of its path they're already on. */
  private dodgeNow(p: Ped) {
    const c = this.car;
    p.dodge = 1.2;
    const left = (p.x - c.x) * c.fz - (p.z - c.z) * c.fx > 0 ? 1 : -1;
    p.latTarget = p.lat + Math.sign(left * (c.fz * p.nx - c.fx * p.nz)) * 2.2;
    p.crossing = false;
    p.wait = 0;
    p.idle = 0;
    p.next = null;
    this.social.nearMiss(p);
    if (this.rnd() < 0.3) this.events.bark('pedDodge', p.x, p.z);
  }

  /** Off the footway: fleeing, in a fight, or going back to their car. */
  private freeMove(p: Ped, dt: number) {
    p.want = NaN;
    if (p.flee > 0) {
      p.face = false;
      p.flee -= dt;
      const bad = injured(p), v = paceHurt(p.speed, bad);
      this.step(p, p.fleeX * v * dt, p.fleeZ * v * dt);
      if (p.flee <= 0) this.rejoin(p, bad ? this.gangNear?.(p.x, p.z) : null);
    } else if (p.role === 1) this.fighter(p, dt);
    else if (p.role === 2) this.watcher(p, dt);
    else if (p.home) {
      p.face = false;
      const h = p.home;
      const d = this.walkTo(p, h.x, h.z, paceHurt(p.homeRun ? 3.8 : p.walk * 1.1, injured(p)), dt);
      if (((p.homeT -= dt) <= 0 || d < 0.5) && p.fadeDir >= 0) {
        // Gets back in.
        p.fadeDir = -1;
        p.want = h.yaw;
      }
    }
    // Ground height (and the kerb) under them, now and then.
    if (((this.frame + p.slot) & 7) === 0) {
      const near = this.graph.nearest(p.x, p.z, 12);
      if (near) {
        const t = this.graph.sample(near.edge, near.s, this.tmp2);
        const lat = -near.lat;
        const sw = lat >= 0 ? near.edge.swL : near.edge.swR;
        p.yT = t.y + 0.03 + (sw > 0 && Math.abs(lat) > near.edge.halfW + 0.05 ? 0.15 : 0);
      }
    }
    p.y += (p.yT - p.y) * Math.min(1, dt * 10);
  }

  // ---------------------------------------------------------------------------
  // Fights.

  private canFight(p: Ped) {
    return p.role === 0 && p.age === 'adult' && !p.stick && fitToFight(p.hurt) && p.down <= 0 && p.stagger <= 0 && p.chase <= 0 && p.flee <= 0 && !p.home && p.fadeDir === 0 && p.alpha >= 1 && !p.crossing && p.wait <= 0 && !p.removed && !this.noFights.some((c) => Math.hypot(p.x - c.x, p.z - c.z) < c.r);
  }

  /**
   * Two people who bumped into each other start on each other: somewhere the player can see
   * (20–70 m off, in view, not behind a building), on the same stretch of footpath, and where
   * there are people about to gather round. The search looks at SEEK_SLICE people a frame (a
   * fight can wait a few frames; a hitch can't), keeping the busiest spot so far. If nobody is
   * near the best one, a shopkeeper steps out of his shop to have a go.
   */
  private seekFight() {
    const k = this.seek;
    const n = this.peds.length;
    if (!k.on) {
      if (n < 6) return false;
      k.on = true;
      k.i = 0;
      k.start = Math.floor(this.rnd() * n);
      k.a = k.b = k.lone = null;
      k.score = k.loneScore = -1;
    }
    const end = Math.min(Math.min(n, 200), k.i + SEEK_SLICE);
    for (; k.i < end; k.i++) {
      const a = this.peds[(k.start + k.i) % n];
      if (!this.canFight(a) || (a.fem && this.rnd() > 0.12)) continue;
      const d = Math.hypot(a.x - this.car.x, a.z - this.car.z);
      if (d < 20 || d > 70 || !this.visible(a.x, a.y, a.z)) continue;
      let b: Ped | null = null, bd = 14 * 14, around = 0;
      for (const q of this.peds) {
        if (q === a || q.removed) continue;
        const dd = (q.x - a.x) ** 2 + (q.z - a.z) ** 2;
        if (dd < 25 * 25 && q.role === 0) around++;
        if (q.fem !== a.fem || !this.canFight(q)) continue;
        if (dd < bd && dd > 0.3) {
          bd = dd;
          b = q;
        }
      }
      if (b && lineBlocked(a.x, a.z, b.x, b.z, this.solidB, 1, 0.4, 0.4)) b = null;
      if (b && around > k.score) {
        k.a = a;
        k.b = b;
        k.score = around;
      } else if (!b && around > k.loneScore) {
        k.lone = a;
        k.loneScore = around;
      }
      // Busy enough: no need to look further.
      if (k.score >= 8) {
        k.i = end;
        break;
      }
    }
    if (k.i < Math.min(n, 200)) return true;
    k.on = false;
    // Road rage broke out meanwhile: one fight at a time.
    if (this.fights.length) return false;
    // A pair (still free) where people are about; else a lone man and a shopkeeper; else nothing.
    if (k.a && k.b && this.canFight(k.a) && this.canFight(k.b) && k.score >= k.loneScore - 4) {
      this.begin('street', k.a, k.b, (k.a.x + k.b.x) / 2, (k.a.z + k.b.z) / 2);
      this.director.started();
      return true;
    }
    const a = k.lone;
    if (!a || !this.canFight(a)) return false;
    // From the building side of the footway, a few steps ahead of them.
    const e = a.edge;
    const s = Math.max(0, Math.min(e.len, a.s + a.dir * (3 + this.rnd() * 2)));
    const side = a.lat >= 0 ? 1 : -1;
    const lat = side * Math.max(0, this.graph.walkway(e, s, side) - 0.4);
    const t = this.graph.sample(e, s, this.tmp2);
    const x = t.x + t.dz * lat, z = t.z - t.dx * lat;
    if (this.graph.inBuilding(x, z)) return false;
    const b = this.spawnFighter(x, z, Math.atan2(a.x - x, a.z - z), a.fem ? 'woman' : 'man');
    if (!b) return false;
    this.begin('street', a, b, (a.x + x) / 2, (a.z + z) / 2);
    this.director.started();
    return true;
  }

  private begin(kind: Fight['kind'], a: Ped, b: Ped | null, x: number, z: number) {
    const rage = kind === 'roadrage';
    const f: Fight = {
      id: ++this.fightId, kind, x, z, a, b, watchers: [], t: D0, stage: 0,
      // Road rage is quicker: the traffic holds the cars about 22 s, and the drivers must be back in by then.
      faceoff: rage ? 1.5 + this.rnd() * 1.5 : 2.5 + this.rnd() * 2.5, dur: rage ? 6 + this.rnd() * 3 : 9 + this.rnd() * 6,
      beat: 0.5, bark: 0.3, recruit: 0.4, orbit: this.rnd() < 0.5 ? 1 : -1, turn: D0,
    };
    this.enlist(a, f, 1);
    if (b) this.enlist(b, f, 1);
    this.fights.push(f);
    return f;
  }

  private enlist(p: Ped, f: Fight, role: 1 | 2) {
    if (p.scene) this.social.drop(p);
    this.leave(p);
    p.role = role;
    p.fight = f;
    p.seenFight = f.id;
    p.idle = p.wait = p.dodge = p.react = p.atk = p.struck = p.duck = 0;
    p.crossing = false;
    p.next = null;
    p.avoid = p.avoidT = 0;
    p.yT = p.y;
    if (role === 2) f.watchers.push(p);
  }

  /** Anyone close enough to see it (and not too busy) comes over to watch. */
  private recruit(f: Fight) {
    // A few at a time (each needs a line of sight): the ring fills over a few seconds, as it does.
    let asked = 0;
    for (const p of this.peds) {
      if (f.watchers.length >= 9 || asked >= RECRUIT_ASK) return;
      if (p.seenFight === f.id || p.role !== 0 || !fitToFight(p.hurt) || p.down > 0 || p.stagger > 0 || p.chase > 0 || p.flee > 0 || p.home || p.fadeDir < 0 || p.crossing || p.removed) continue;
      const dx = p.x - f.x, dz = p.z - f.z;
      const d2 = dx * dx + dz * dz;
      if (d2 > 30 * 30 || d2 < 1) continue;
      p.seenFight = f.id;
      if (this.rnd() > (p.age === 'child' ? 0.75 : p.age === 'old' ? 0.35 : 0.6)) continue;
      asked++;
      if (lineBlocked(p.x, p.z, f.x, f.z, this.solidB, 2, 1, 1)) continue;
      this.enlist(p, f, 2);
      this.placeWatcher(f, p);
      const r = this.rnd();
      p.act = p.age === 'old' ? (r < 0.5 ? 3 : 0) : p.age === 'child' ? (r < 0.5 ? 2 : 0) : p.fem ? (r < 0.45 ? 1 : r < 0.7 ? 3 : 0) : r < 0.3 ? 1 : r < 0.6 ? 2 : r < 0.8 ? 3 : 0;
    }
  }

  /** A spot in the ring, on the side they came from, clear of walls and other onlookers. */
  private placeWatcher(f: Fight, p: Ped) {
    const base = Math.atan2(p.x - f.x, p.z - f.z);
    for (let tries = 0; tries < 2; tries++) {
      const r = (p.age === 'child' ? 2.5 : 3.0) + this.rnd() * 1.5 + tries;
      for (const off of [0, 0.45, -0.45, 0.9, -0.9, 1.35, -1.35, 1.8]) {
        const a = base + off;
        const x = f.x + Math.sin(a) * r, z = f.z + Math.cos(a) * r;
        if (this.graph.inBuilding(x, z) || lineBlocked(f.x, f.z, x, z, this.solidB, 1, 0.5, 0.2)) continue;
        let clash = false;
        for (const w of f.watchers) {
          if (w === p) continue;
          if ((f.x + Math.sin(w.ringA) * w.ringR - x) ** 2 + (f.z + Math.cos(w.ringA) * w.ringR - z) ** 2 < 0.8) {
            clash = true;
            break;
          }
        }
        if (clash) continue;
        p.ringA = a;
        p.ringR = r;
        return;
      }
    }
    // Nowhere better: watch from where they are.
    p.ringA = base;
    p.ringR = Math.hypot(p.x - f.x, p.z - f.z);
  }

  private updateFights(dt: number, hours: number, weather: string) {
    // A street fight due: look for a spot over the next few frames (seekFight carries on while it returns true).
    if ((this.seek.on || this.director.tick(dt, { hours, rain: weather === 'rain', active: this.fights.length })) && !this.seekFight()) this.director.none();
    const car = { x: this.car.x, z: this.car.z, vx: this.player.vx, vz: this.player.vz };
    for (let i = this.fights.length - 1; i >= 0; i--) {
      const f = this.fights[i];
      f.t += dt;
      // Hit by the car, gone, or the player drives at them or leans on the horn: everyone scatters.
      const out = (q: Ped | null) => q !== null && (q.removed || q.down > 0 || q.stagger > 0 || q.fight !== f);
      if (out(f.a) || out(f.b) || threatens(f.x, f.z, car, this.honkAge, this.honkX, this.honkZ) || f.t > 60) {
        this.endFight(f, true);
        continue;
      }
      const a = f.a, b = f.b;
      if (f.stage === 0) {
        if (!b || Math.hypot(a.x - b.x, a.z - b.z) < 1.25 || f.t > 6) {
          f.stage = 1;
          f.t = 0;
          f.beat = 0.6;
        }
      } else if (f.stage === 1 && f.t > f.faceoff) {
        f.stage = 2;
        f.beat = 0.2;
      } else if (f.stage === 2 && f.t > f.dur) {
        // A last big shove sends one of them staggering back, and the crowd pulls them apart.
        f.stage = 3;
        f.t = 0;
        if (b) {
          const att = this.rnd() < 0.5 ? a : b;
          this.attack(att, 'shove');
          att.atkKind = 4;
        }
        this.pullApart(f);
      } else if (f.stage === 3 && f.t > 3.2) {
        this.endFight(f, false);
        continue;
      }
      // Shoves and punches, mostly taking turns.
      if (f.stage === 1 || f.stage === 2) {
        f.beat -= dt;
        if (f.beat <= 0) {
          const nb = nextBeat(f.stage, this.rnd);
          const att = !b ? a : this.rnd() < 0.7 ? (f.turn ? b : a) : f.turn ? a : b;
          f.turn = att === a ? 1 : 0;
          if (att.struck <= 0 && att.atk <= 0) this.attack(att, b ? nb.kind : 'point', nb.len, nb.at);
          f.beat = nb.gap;
        }
      }
      // Shouting: the fighters (in their own words), and the crowd egging on or calling for calm.
      f.bark -= dt;
      if (f.bark <= 0 && f.stage > 0) {
        f.bark = 2.2 + this.rnd() * 1.8;
        const crowd = f.watchers.length > 0 && (f.stage === 3 ? this.rnd() < 0.7 : this.rnd() < 0.3);
        if (crowd) {
          const w = f.watchers[Math.floor(this.rnd() * f.watchers.length)];
          this.events.bark('fightCrowd', w.x, w.z);
        } else {
          const s = !b || this.rnd() < 0.5 ? a : b;
          // A voice to match: a man, a woman shouting at a woman, or a woman at a man (or at the player).
          const foe = s === a ? b : a;
          this.events.bark('fightShout', s.x, s.z, s.fem ? (foe && foe.fem ? 'brawlerF' : 'brawlerFM') : 'brawler');
        }
      }
      if (f.stage < 3 && (f.recruit -= dt) <= 0) {
        f.recruit = 0.5;
        this.recruit(f);
      }
    }
  }

  /** Starts a move: how long it takes and when in it the blow lands. */
  private attack(p: Ped, kind: BlowKind, len = 0.5, at = 0.45) {
    p.atk = p.atkLen = len;
    p.atkAt = at;
    p.atkHit = false;
    p.atkKind = BLOW[kind];
    p.atkSide = -p.atkSide;
  }

  /** Two onlookers (not the ones filming) step in and hold the fighters back. */
  private pullApart(f: Fight) {
    let n = 0;
    for (const w of f.watchers) {
      if (n >= (f.b ? 2 : 1)) break;
      if (w.age !== 'adult' || w.act === 1) continue;
      w.act = 4;
      w.pull = n++;
    }
  }

  /** A blow lands (or misses): the one hit reels back from it. */
  private blow(a: Ped, d: Ped) {
    const dx = d.x - a.x, dz = d.z - a.z, l = Math.hypot(dx, dz) || 1;
    const kind = a.atkKind;
    if (kind === BLOW.point) return;
    // A wild swing, or out of reach: they lean back from it.
    if (kind === BLOW.swing || l > 1.7) {
      d.duck = 0.45;
      return;
    }
    const big = kind === 4;
    const v = big ? 3.4 : kind === BLOW.shove ? 2.4 : 1.4;
    d.vx = (dx / l) * v;
    d.vz = (dz / l) * v;
    d.struck = big ? 0.95 : kind === BLOW.shove ? 0.6 : 0.45;
    d.atk = 0;
    this.events.thud?.(kind === BLOW.punch ? 3 : 2.2, d.x, d.z);
  }

  /** A fighter: squares up to the other one (circling slowly), shoves, punches, reels back. */
  private fighter(p: Ped, dt: number) {
    const f = p.fight!;
    const o = p === f.a ? f.b : f.a;
    p.face = true;
    if (p.struck > 0) {
      p.struck -= dt;
      this.step(p, p.vx * dt, p.vz * dt);
      const k = Math.max(0, 1 - dt * 4);
      p.vx *= k;
      p.vz *= k;
    }
    let lx: number, lz: number;
    if (o) {
      lx = o.x;
      lz = o.z;
      const gap = f.stage === 0 ? 0.95 : f.stage === 3 ? 3.2 : f.stage === 1 ? 1.0 : 0.9;
      // The middle of the pair, held near the fight's spot so they don't drift off down the road.
      let mx = (p.x + o.x) / 2, mz = (p.z + o.z) / 2;
      mx += (f.x - mx) * 0.15;
      mz += (f.z - mz) * 0.15;
      let ang = Math.atan2(p.x - mx, p.z - mz);
      if (f.stage === 1 || f.stage === 2) ang += f.orbit * 0.35 * dt;
      if (p.struck <= 0) this.walkTo(p, mx + (Math.sin(ang) * gap) / 2, mz + (Math.cos(ang) * gap) / 2, f.stage === 0 ? Math.max(1.2, p.walk) : 1.4, dt);
    } else {
      // On their own (the other driver stayed in the car): at the player's car, from a step away.
      lx = this.car.x;
      lz = this.car.z;
      const dx = lx - p.x, dz = lz - p.z, d = Math.hypot(dx, dz) || 1;
      if (p.struck <= 0 && d > 3.2 && d < 25 && this.car.speed < 2) this.walkTo(p, lx - (dx / d) * 3, lz - (dz / d) * 3, 1.3, dt);
    }
    p.want = Math.atan2(lx - p.x, lz - p.z);
    if (p.atk > 0) {
      p.atk -= dt;
      if (!p.atkHit && 1 - p.atk / p.atkLen >= p.atkAt) {
        p.atkHit = true;
        if (o) this.blow(p, o);
      }
      if (p.atk < 0) p.atk = 0;
    }
    if (p.duck > 0) p.duck -= dt;
  }

  /** An onlooker: to their spot in the ring, then watch (or film, or shout); pullers hold a fighter back. */
  private watcher(p: Ped, dt: number) {
    const f = p.fight!;
    let tx = f.x + Math.sin(p.ringA) * p.ringR, tz = f.z + Math.cos(p.ringA) * p.ringR;
    let lx = f.b ? (f.a.x + f.b.x) / 2 : f.a.x, lz = f.b ? (f.a.z + f.b.z) / 2 : f.a.z;
    if (p.act === 4 && f.stage === 3) {
      const mine = p.pull === 0 || !f.b ? f.a : f.b;
      const other = mine === f.a ? f.b : f.a;
      if (other) {
        const dx = other.x - mine.x, dz = other.z - mine.z, l = Math.hypot(dx, dz) || 1;
        tx = mine.x + (dx / l) * 0.55;
        tz = mine.z + (dz / l) * 0.55;
      }
      lx = mine.x;
      lz = mine.z;
    }
    const d = this.walkTo(p, tx, tz, p.act === 4 ? 2.2 : p.age === 'child' ? 1.9 : p.walk * 1.15, dt);
    p.face = d < 0.45;
    if (p.face) p.want = Math.atan2(lx - p.x, lz - p.z);
  }

  /** It's over: everyone scatters (the player drove at them), or walks off; drivers go back to their cars. */
  private endFight(f: Fight, scatter: boolean) {
    const i = this.fights.indexOf(f);
    if (i >= 0) this.fights.splice(i, 1);
    if (f.kind === 'street') this.director.ended();
    // No street fight straight after a road rage either.
    else this.director.wait = Math.max(this.director.wait, 40);
    const c = this.car;
    if (scatter && f.stage > 0) {
      const s = f.watchers.length ? f.watchers[Math.floor(this.rnd() * f.watchers.length)] : f.a;
      if (!s.removed) this.events.bark('fightScatter', s.x, s.z);
    }
    for (const p of [f.a, f.b, ...f.watchers]) {
      if (!p || p.fight !== f) continue;
      p.role = 0;
      p.fight = null;
      p.face = false;
      p.atk = p.struck = p.duck = 0;
      p.act = 0;
      if (p.removed || p.down > 0 || p.stagger > 0) continue;
      if (p.home) {
        p.homeRun = scatter;
        continue;
      }
      if (scatter) {
        // Away from the car, fanning out.
        const a = Math.atan2(p.x - c.x, p.z - c.z) + (this.rnd() - 0.5) * 1.4;
        p.fleeX = Math.sin(a);
        p.fleeZ = Math.cos(a);
        p.flee = 1.6 + this.rnd() * 2;
        p.speed = p.age === 'old' ? 2 : p.age === 'child' ? 4 : 3.4 + this.rnd() * 1.4;
      } else {
        // Walk on: the fighters in opposite directions, the crowd after a moment.
        const o = p === f.a ? f.b : p === f.b ? f.a : null;
        this.rejoin(p, o);
        if (!o) p.idle = this.rnd() * 2.5;
      }
    }
  }

  // ---------------------------------------------------------------------------
  // Hit by the car.

  /**
   * Hit at closing speed vn (m/s): momentum shared with the car (people barely
   * slow it), then thrown. A high front (SUV, van, auto) strikes above the hips
   * and throws them forward almost flat, falling away from the car; a low bonnet
   * takes the legs out, so the body wraps onto the bonnet head-first towards the
   * windscreen and is launched higher, spinning. Accident reconstruction puts the
   * throw speed at roughly 0.8–1.0 of the impact speed; they then slide on the
   * road at about 0.6–0.7 g. Off-centre hits add a spin about the vertical.
   */
  private thrown(p: Ped, vn: number, nx: number, nz: number) {
    const P = this.player;
    const J = vn / (1 / P.mass + 1 / p.kg);
    this.events.carImpulse(-J * nx, -J * nz, p.x, p.z, J / P.mass);
    const tall = this.playerFront > 0.95 * p.size;
    const ratio = tall ? 1 : 0.85;
    const angle = (tall ? 4 : 12) * (Math.PI / 180);
    const sp = Math.hypot(P.vx, P.vz) || 1;
    // Mostly along the car's travel, a little out to the side they were on.
    const dirx = P.vx / sp, dirz = P.vz / sp;
    const off = dirx * nz - dirz * nx;
    const lat = off * 0.35;
    const h = vn * ratio;
    p.vx = (dirx + dirz * lat) * h * Math.cos(angle);
    p.vz = (dirz - dirx * lat) * h * Math.cos(angle);
    p.vy = h * Math.sin(angle) + (tall ? 0.6 : 1.6);
    p.gy = p.y;
    p.hipY = p.y + HIP * p.size;
    p.ori.setFromAxisAngle(this.up, p.yaw);
    // Pitch about the horizontal axis across the car's path: a low bonnet sweeps the legs
    // forward (top towards the car), a tall front pushes the top away.
    const ax = this.v2.set(dirz, 0, -dirx); // = up × dir
    const pitch = Math.min(tall ? 7 : 13, vn * (tall ? 0.42 : 0.85)) * (tall ? 1 : -1);
    p.w.copy(ax).multiplyScalar(pitch);
    // Spin about the vertical from an off-centre hit, and a little roll about the travel line.
    p.w.y += -off * vn * 0.6 + (this.rnd() - 0.5) * 2;
    p.w.x += dirx * (this.rnd() - 0.5) * vn * 0.25;
    p.w.z += dirz * (this.rnd() - 0.5) * vn * 0.25;
    this.sprawlPose(p);
    p.landed = false;
    p.stagger = 0;
    p.down = 5 + this.rnd() * 3 + GETUP;
    p.chase = 0;
    p.idle = 0;
    p.flee = 0;
    p.wait = 0;
    p.crossing = false;
    // Chappals fly off (one, sometimes both), and the crowd turns to look.
    const n = vn > 9 ? 2 : vn > 5 && this.rnd() < 0.7 ? 1 : 0;
    for (let k = 0; k < n; k++) {
      const f = 0.5 + this.rnd() * 0.7;
      this.bit('chappal', p.x, p.y + 0.1, p.z, p.vx * f + (this.rnd() - 0.5) * 2, 2 + this.rnd() * vn * 0.4, p.vz * f + (this.rnd() - 0.5) * 2, p.gy, 25);
    }
    this.puff(p.x, p.y + 0.1, p.z, 3, 0.35);
    this.incident.x = p.x;
    this.incident.z = p.z;
    this.incident.t = 7;
    this.events.hit();
    this.events.bark('pedHit', p.x, p.z);
    this.social.accident(p.x, p.z, p);
  }

  /** The pose they come to rest in: legs apart and bent, arms flung, head turned. */
  private sprawlPose(p: Ped) {
    const r = (a: number, b: number) => a + this.rnd() * (b - a);
    const s = p.sprawl;
    // Limp limbs lie on the ground: spread in the body's plane (splay), arms by the side or flung
    // overhead, one knee often drawn up. Face-down, the same pose is flattened (see poseFor).
    s[J.hipL] = r(-0.75, 0.05);
    s[J.hipR] = this.rnd() < 0.5 ? r(-0.2, 0.05) : r(-0.75, -0.3);
    s[J.kneeL] = r(0.05, 1.4);
    s[J.kneeR] = r(0.05, 0.5);
    s[J.lsL] = r(0.05, 0.5);
    s[J.lsR] = r(0.05, 0.5);
    s[J.shL] = this.rnd() < 0.45 ? r(-3.05, -2.6) : r(-0.25, 0.3);
    s[J.shR] = this.rnd() < 0.45 ? r(-3.05, -2.6) : r(-0.25, 0.3);
    s[J.asL] = r(0.2, 1.3);
    s[J.asR] = r(0.2, 1.3);
    s[J.elL] = r(-1.2, -0.05);
    s[J.elR] = r(-1.2, -0.05);
    s[J.headY] = r(-0.9, 0.9);
    s[J.headP] = r(-0.25, 0.35);
  }

  /** Bumped at walking pace: shoved back, arms out, stumbling a few steps (and angry about it). */
  private shove(p: Ped, vn: number, nx: number, nz: number) {
    const P = this.player;
    const J = vn / (1 / P.mass + 1 / p.kg);
    this.events.carImpulse(-J * nx * 0.6, -J * nz * 0.6, p.x, p.z, (J * 0.6) / P.mass);
    p.vx = nx * vn * 0.9;
    p.vz = nz * vn * 0.9;
    p.stagger = 0.7 + vn * 0.12;
    p.idle = 0;
    p.crossing = false;
    p.wait = 0;
    p.flee = 0;
    this.events.bark(this.rnd() < 0.6 ? 'pedDodge' : 'pedHit', p.x, p.z);
  }

  /**
   * Struck by a round travelling along (dx, dz) (unit, on the ground plane). A graze sends them
   * reeling a few steps back (then they run off, hurt); a solid hit, or a second one while still
   * reeling, knocks them down backwards, away from the gun, and they lie there a while before
   * getting up and limping off. No harm beyond that: nobody is left lying for good.
   */
  shot(p: Ped, dx: number, dz: number, solid: boolean) {
    if (this.gangFire) {
      this.injure(p, dx, dz, 'bullet');
      return;
    }
    if (p.removed || p.role === 3 || p.down > 0) return;
    p.idle = 0;
    p.crossing = false;
    p.wait = 0;
    p.chase = 0;
    p.react = 0;
    if (!solid && p.stagger <= 0) {
      p.vx = dx * (1.4 + this.rnd() * 0.6);
      p.vz = dz * (1.4 + this.rnd() * 0.6);
      p.stagger = 0.55 + this.rnd() * 0.3;
      p.hurt = Math.max(p.hurt, 10 + this.rnd() * 8);
      p.flee = 0;
      this.events.bark('pedHit', p.x, p.z);
      return;
    }
    this.knockDown(p, dx, dz, 1.2 + this.rnd() * 1.2, 0.5 + this.rnd() * 0.4, 3.2 + this.rnd() * 1.6);
    this.puff(p.x, p.y + 0.1, p.z, 2, 0.3);
    this.events.bark('pedHit', p.x, p.z);
  }

  /**
   * Hit by a gangster along (dx, dz) (unit, on the ground plane): a blow sends them reeling, clutching the
   * place, and a second one drops them; a round or the gang's car (at `v` m/s) drops them at once. They lie
   * there in pain, get up slowly, and limp away from the gang holding the wound for about a minute, with a
   * small stain on their clothes (see INJURY). A child is never hurt: it runs. Returns whether it told.
   */
  injure(p: Ped, dx: number, dz: number, harm: Harm, v = 0): boolean {
    if (p.removed || p.role === 3 || p.down > 0) return false;
    p.idle = 0;
    p.crossing = false;
    p.wait = 0;
    p.chase = 0;
    p.react = 0;
    if (!injurable(p.age)) {
      if (p.role === 0 && !p.home) {
        p.fleeX = dx;
        p.fleeZ = dz;
        p.flee = 3 + this.rnd();
        p.speed = 3.8;
      }
      return false;
    }
    const again = p.stagger > 0 || injured(p);
    if (!p.wound) {
      p.wound = woundFor(harm, p.stick, this.rnd());
      p.stain = packStain(p.wound, dx * Math.sin(p.yaw) + dz * Math.cos(p.yaw) > 0.3);
    }
    p.soakTo = Math.max(p.soakTo, harm === 'blow' && !again ? 0.06 : 0.085);
    p.hurt = INJURY.hurt[0] + this.rnd() * (INJURY.hurt[1] - INJURY.hurt[0]);
    if (fells(harm, again)) {
      if (harm === 'car') this.knockDown(p, dx, dz, Math.min(8, 1.5 + v * 0.45), 1 + Math.min(2.2, v * 0.12), Math.min(8, 3 + v * 0.3));
      else this.knockDown(p, dx, dz, 1.2 + this.rnd() * 0.8, 0.5 + this.rnd() * 0.4, 3.2 + this.rnd() * 1.6);
      p.down = INJURY.lie[0] + this.rnd() * (INJURY.lie[1] - INJURY.lie[0]) + INJURY.rise;
      this.puff(p.x, p.y + 0.1, p.z, 2, 0.3);
    } else {
      p.vx = dx * (1.6 + this.rnd() * 0.6);
      p.vz = dz * (1.6 + this.rnd() * 0.6);
      p.stagger = INJURY.reel[0] + this.rnd() * (INJURY.reel[1] - INJURY.reel[0]);
      p.flee = 0;
    }
    // Passers-by further off stop and stare.
    this.incident.x = p.x;
    this.incident.z = p.z;
    this.incident.t = 7;
    this.events.bark('pedHit', p.x, p.z);
    return true;
  }

  /**
   * A blast at (x, z): everyone within r is thrown off their feet, away from it (harder the
   * closer they were); out to 2.5 r people run from it. Returns how many went down.
   */
  blast(x: number, z: number, r: number) {
    let n = 0, ran = 0;
    for (const p of this.peds) {
      if (p.removed || p.role === 3) continue;
      const dx = p.x - x, dz = p.z - z;
      const d = Math.hypot(dx, dz);
      if (!(d <= r * 2.5)) continue;
      const ux = d > 0.05 ? dx / d : 1, uz = d > 0.05 ? dz / d : 0;
      if (d < r && p.down <= 0) {
        const k = 1 - d / r;
        p.idle = 0;
        p.crossing = false;
        p.wait = 0;
        p.chase = 0;
        this.knockDown(p, ux, uz, 2 + k * 8, 1.2 + k * 4.5, 3 + k * 7);
        if (k > 0.3) this.bit('chappal', p.x, p.y + 0.1, p.z, ux * (2 + k * 6), 2 + k * 4, uz * (2 + k * 6), p.y, 25);
        n++;
      } else if (p.down <= 0 && p.stagger <= 0 && p.role === 0 && !p.home && p.fadeDir === 0) {
        if (p.crossing) p.hurry = true;
        const a = Math.atan2(ux, uz) + (this.rnd() - 0.5) * 1.1;
        p.fleeX = Math.sin(a);
        p.fleeZ = Math.cos(a);
        p.flee = 3 + this.rnd() * 3;
        p.speed = p.age === 'old' ? 2.2 : p.age === 'child' ? 3.8 : 3.8 + this.rnd() * 1.6;
        ran++;
      }
    }
    if (n) this.events.bark('pedHit', x, z);
    if (ran) this.events.bark('fightScatter', x, z);
    return n;
  }

  /** Off their feet along (ux, uz): ground speed, upward speed, and a tumble backwards about the hips (rad/s). */
  private knockDown(p: Ped, ux: number, uz: number, hv: number, vy: number, spin: number) {
    p.vx = ux * hv;
    p.vz = uz * hv;
    p.vy = vy;
    p.gy = p.y;
    p.hipY = p.y + HIP * p.size;
    p.ori.setFromAxisAngle(this.up, p.yaw);
    // About up × u: the top of the body goes the way the blow pushes.
    p.w.set(uz, 0, -ux).multiplyScalar(spin);
    p.w.y += (this.rnd() - 0.5) * 2.5;
    this.sprawlPose(p);
    p.landed = false;
    p.stagger = 0;
    p.down = 6 + this.rnd() * 4 + GETUP;
    p.chase = 0;
    p.idle = 0;
    p.flee = 0;
    p.wait = 0;
    p.crossing = false;
    p.hurt = Math.max(p.hurt, 12);
  }

  /** Stumbling back from a shove; some go after the driver afterwards. */
  private stumble(p: Ped, dt: number) {
    p.stagger -= dt;
    const v = Math.hypot(p.vx, p.vz);
    const nv = Math.max(0, v - 5 * dt);
    if (v > 1e-4) {
      p.vx *= nv / v;
      p.vz *= nv / v;
    }
    const nx = p.x + p.vx * dt, nz = p.z + p.vz * dt;
    if (this.graph.inBuilding(nx, nz)) {
      p.vx = p.vz = 0;
    } else {
      p.x = nx;
      p.z = nz;
    }
    // Feet scrabbling backwards.
    p.phase -= dt * (6 + v * 3);
    if (p.stagger <= 0) {
      p.stagger = 0;
      const v0 = Math.hypot(p.vx, p.vz);
      const fx = v0 > 1e-3 ? p.vx / v0 : 0, fz = v0 > 1e-3 ? p.vz / v0 : 0;
      p.vx = p.vz = 0;
      if (p.hurt > 0 && p.role === 0 && !p.home && (fx || fz)) {
        // Hurt (a round grazed them): no going after anyone, they run on the way they reeled.
        p.fleeX = fx;
        p.fleeZ = fz;
        p.flee = 3 + this.rnd() * 2;
        p.speed = p.age === 'adult' ? 3 + this.rnd() : 2.2;
      } else if (p.age === 'adult' && p.role === 0 && !p.home && fitToFight(p.hurt) && this.rnd() < 0.3) {
        p.chase = 3 + this.rnd() * 2;
        p.speed = 4.5;
      } else if (p.role === 0 && !p.home) this.rejoin(p);
    }
  }

  /** Flight, landing, sliding, lying there, then getting up (sit, kneel, stand) and limping on. */
  private fly(p: Ped, dt: number) {
    p.down -= dt;
    const u = this.v2.set(0, 1, 0).applyQuaternion(p.ori);
    const rest = p.gy + 0.15 + (HIP - 0.15) * Math.abs(u.y) * p.size;
    const sp = Math.hypot(p.vx, p.vz);
    // Stay down until they've stopped sliding.
    const bad = injured(p), rise = rising(p);
    if (p.down < rise && (!p.landed || sp > 0.15 || p.vy !== 0)) p.down = rise;
    if (p.down < rise) {
      this.getUp(p, dt);
      return;
    }
    // Into a wall: stop dead and drop.
    const nx = p.x + p.vx * dt, nz = p.z + p.vz * dt;
    if (this.graph.inBuilding(nx, nz)) {
      if (sp > 3) {
        this.events.thud?.(sp, p.x, p.z);
        this.puff(p.x, p.hipY, p.z, 2, 0.3);
      }
      p.vx *= -0.15;
      p.vz *= -0.15;
      p.w.multiplyScalar(0.4);
    } else {
      p.x = nx;
      p.z = nz;
    }
    const airborne = p.vy > 0 || p.hipY > rest + 0.02;
    if (airborne) {
      p.vy -= G * dt;
      p.hipY += p.vy * dt;
      const wl = p.w.length();
      if (wl > 1e-3) p.ori.premultiply(this.q3.setFromAxisAngle(this.v3.copy(p.w).divideScalar(wl), wl * dt));
      if (p.hipY <= rest) {
        p.hipY = rest;
        const impact = -p.vy;
        if (impact > 2) {
          this.events.thud?.(impact, p.x, p.z);
          this.puff(p.x, p.gy + 0.05, p.z, impact > 4 ? 4 : 2, 0.4);
        }
        // A heavy landing bounces a little, scrubs speed and most of the spin.
        p.vy = impact > 3 ? impact * 0.22 : 0;
        p.vx *= 0.8;
        p.vz *= 0.8;
        p.w.multiplyScalar(0.35);
        p.landed = true;
      }
      return;
    }
    p.hipY = rest;
    p.vy = 0;
    p.landed = true;
    // Sliding and rolling on the road at ~0.65 g, then settling flat on the back or front.
    const nv = Math.max(0, sp - 0.65 * G * dt);
    if (sp > 1e-4) {
      p.vx *= nv / sp;
      p.vz *= nv / sp;
    }
    if (sp > 2.5 && this.rnd() < dt * 6) this.puff(p.x, p.gy + 0.05, p.z, 1, 0.25);
    const f = this.v3.set(0, 0, 1).applyQuaternion(p.ori);
    // In pain they roll over onto their back, and from side to side.
    const faceUp = f.y >= 0 || (bad && sp < 1);
    const lie = this.lieQuat(u, faceUp);
    if (bad && faceUp) {
      const k = p.slot * 1.7, still = Math.min(1, (p.down - rise) / 1.5);
      lie.multiply(this.q3.setFromAxisAngle(this.up, still * (0.5 * Math.sin(this.time * 0.9 + k) + 0.22 * Math.sin(this.time * 2.3 + k))));
    }
    p.ori.slerp(lie, Math.min(1, dt * (bad ? 3 : 7)));
    p.w.multiplyScalar(Math.max(0, 1 - dt * 8));
    // Facing for getting up: the way the head points (on the front) or the feet (sitting up off the back).
    const hx = u.x, hz = u.z;
    if (Math.hypot(hx, hz) > 0.2) p.yaw = faceUp ? Math.atan2(-hx, -hz) : Math.atan2(hx, hz);
  }

  /** Lying flat: body axis along `u` projected on the ground, face up or down. */
  private lieQuat(u: THREE.Vector3, faceUp: boolean) {
    const Y = this.v.set(u.x, 0, u.z);
    if (Y.lengthSq() < 1e-4) Y.set(Math.sin(0), 0, 1);
    Y.normalize();
    const Z = this.q2Vec.set(0, faceUp ? 1 : -1, 0);
    const X = this.xVec.crossVectors(Y, Z);
    this.mR.makeBasis(X, Y, Z);
    return this.q2.setFromRotationMatrix(this.mR);
  }
  private q2Vec = new THREE.Vector3();
  private xVec = new THREE.Vector3();

  /** Up off the ground: roll to sitting, then a kneel, then stand; then rejoin the footway, limping. */
  private getUp(p: Ped, dt: number) {
    const bad = injured(p);
    const t = 1 - p.down / rising(p); // 0 → 1
    const upright = this.q3.setFromAxisAngle(this.up, p.yaw);
    p.ori.slerp(upright, Math.min(1, dt * (t < 0.5 ? 5 : 8) * (bad ? 0.55 : 1)));
    const kneel = p.gy + 0.5 * p.size, stand = p.gy + HIP * p.size;
    const want = t < 0.5 ? kneel : kneel + (stand - kneel) * Math.min(1, (t - 0.5) / 0.4);
    p.hipY += (want - p.hipY) * Math.min(1, dt * (bad ? 3.5 : 6));
    if (p.down > 0) return;
    // Back on their feet: rejoin the nearest footway, angrier than before.
    p.down = 0;
    p.vx = p.vy = p.vz = 0;
    p.w.set(0, 0, 0);
    p.y = p.gy;
    p.yT = p.gy;
    // (Injured: away from the gang.)
    if (!p.home) this.rejoin(p, bad ? this.gangNear?.(p.x, p.z) : null);
    p.walk = p.speed = 1.2;
    if (!bad) p.hurt = 8 + this.rnd() * 10;
    if (this.rnd() < 0.5) this.events.bark('pedHit', p.x, p.z);
  }

  private bit(kind: Bit['kind'], x: number, y: number, z: number, vx: number, vy: number, vz: number, gy: number, life: number, size = 1) {
    if (this.bits.length > 90) this.bits.shift();
    const c = new THREE.Color().setHex(kind === 'chappal' ? [0x3a2418, 0x15161a, 0x1f4f8f, 0x6a4a2a, 0x8a1c2a][Math.floor(this.rnd() * 5)] : kind === 'cup' ? 0xa65a38 : 0xffffff, THREE.SRGBColorSpace);
    this.bits.push({ kind, x, y, z, vx, vy, vz, gy, yaw: this.rnd() * 6.28, roll: D0, spin: (this.rnd() - 0.5) * 20, age: D0, life, size, c });
  }

  /** A few puffs of road dust. */
  private puff(x: number, y: number, z: number, n: number, size: number) {
    for (let i = 0; i < n; i++) {
      const a = this.rnd() * 6.28;
      this.bit('dust', x + Math.cos(a) * 0.2, y, z + Math.sin(a) * 0.2, Math.cos(a) * 0.7, 0.3 + this.rnd() * 0.4, Math.sin(a) * 0.7, y, 0.9 + this.rnd() * 0.6, size * (0.7 + this.rnd() * 0.6));
    }
  }

  private updateBits(dt: number) {
    for (let i = this.bits.length - 1; i >= 0; i--) {
      const b = this.bits[i];
      b.age += dt;
      if (b.age > b.life) {
        this.bits.splice(i, 1);
        continue;
      }
      if (b.kind === 'dust') {
        b.x += b.vx * dt;
        b.z += b.vz * dt;
        b.y += b.vy * dt;
        b.vx *= 1 - dt * 2;
        b.vz *= 1 - dt * 2;
        continue;
      }
      // Chappal: tumbles through the air, skids to a stop on the road.
      if (b.y > b.gy + 0.012 || b.vy > 0) {
        b.vy -= G * dt;
        b.x += b.vx * dt;
        b.y += b.vy * dt;
        b.z += b.vz * dt;
        b.roll += b.spin * dt;
        b.yaw += b.spin * 0.4 * dt;
        if (b.y <= b.gy + 0.012) {
          b.y = b.gy + 0.012;
          b.vy = b.vy < -2 ? -b.vy * 0.3 : 0;
          b.spin *= 0.4;
          if (b.vy === 0) b.roll = Math.round(b.roll / Math.PI) * Math.PI;
        }
      } else {
        const v = Math.hypot(b.vx, b.vz), nv = Math.max(0, v - 5 * dt);
        if (v > 1e-4) {
          b.vx *= nv / v;
          b.vz *= nv / v;
        }
        b.x += b.vx * dt;
        b.z += b.vz * dt;
      }
    }
  }

  /** Appends one instance to a mesh (refilled from 0 each frame). */
  private put(im: THREE.InstancedMesh, m: THREE.Matrix4, c: THREE.Color) {
    if (im.count >= BITS) return;
    const i = im.count++;
    im.setMatrixAt(i, m);
    im.setColorAt(i, c);
  }

  /** A hand on the wound (in this.pose), as long as it isn't the one with the stick. */
  private hold(p: Ped, o: Float32Array) {
    const w = WOUNDS[p.wound - 1];
    if (p.stick && !w.left && p.down <= 0) return;
    for (let i = 0; i < w.hold.length; i++) o[w.hold[i][0]] = w.hold[i][1];
  }

  /** Injured, on the ground: trying to push themselves up, 0..1 (every few seconds, and back down). */
  private heave(p: Ped) {
    const c = (this.time * 0.2 + p.slot * 0.37) % 1;
    return c < 0.34 ? Math.sin((Math.PI * c) / 0.34) : 0;
  }

  /** Target joint angles for what the person is doing right now (into this.pose), and how fast to ease there. */
  private poseFor(p: Ped, from: number): number {
    const o = this.pose;
    o.fill(0);
    const t = this.time, k = p.slot * 1.7;
    const bad = injured(p);
    if (p.down > 0) {
      const rise = rising(p);
      if (p.down < rise) {
        // Getting up: first a kneel (right knee down, left foot planted, hand on the knee), then stand.
        const g = 1 - p.down / rise;
        if (g < 0.62) {
          o[J.hipR] = 0.1;
          o[J.kneeR] = 1.55;
          o[J.hipL] = -1.45;
          o[J.kneeL] = 1.5;
          o[J.shL] = -0.7;
          o[J.elL] = -0.9;
          o[J.shR] = -0.25;
          o[J.elR] = -0.3;
          o[J.asR] = 0.15;
          o[J.headP] = 0.25;
        }
        if (bad) {
          this.hold(p, o);
          p.bob *= 0.9;
          return 4;
        }
        return 5;
      }
      const air = !p.landed || p.vy !== 0 || p.w.lengthSq() > 2;
      if (air) {
        // Limp, flailing: each limb on its own rhythm; the head whips.
        o[J.hipL] = -0.5 + 0.7 * Math.sin(t * 9 + k);
        o[J.hipR] = -0.4 + 0.7 * Math.sin(t * 8.3 + k * 2);
        o[J.kneeL] = 0.6 + 0.5 * Math.sin(t * 11 + k);
        o[J.kneeR] = 0.6 + 0.5 * Math.sin(t * 10 + k * 3);
        o[J.lsL] = 0.3 + 0.2 * Math.sin(t * 7 + k);
        o[J.lsR] = 0.3 + 0.2 * Math.sin(t * 6.5 + k);
        o[J.shL] = -1.8 + 1.1 * Math.sin(t * 8 + k * 4);
        o[J.shR] = -1.6 + 1.1 * Math.sin(t * 7.4 + k * 5);
        o[J.asL] = 0.9 + 0.45 * Math.sin(t * 9 + k);
        o[J.asR] = 0.9 + 0.45 * Math.sin(t * 9.6 + k);
        o[J.elL] = -0.7 + 0.4 * Math.sin(t * 12 + k);
        o[J.elR] = -0.7 + 0.4 * Math.sin(t * 11 + k);
        o[J.headP] = 0.5 * Math.sin(t * 7 + k);
        o[J.headY] = 0.4 * Math.sin(t * 5 + k);
        return 14;
      }
      if (bad) {
        // In pain, on their back: knees drawn up and shifting, a hand on the wound, the head rolling; now and
        // then they prop themselves on the other elbow, and sink back.
        const h = this.heave(p), w = WOUNDS[p.wound - 1];
        o[J.hipL] = -0.7 - 0.25 * Math.sin(t * 1.3 + k) - 0.2 * h;
        o[J.kneeL] = 0.3 - 2 * o[J.hipL];
        o[J.hipR] = -0.45 - 0.35 * Math.sin(t * 1.05 + k * 2);
        o[J.kneeR] = 0.3 - 2 * o[J.hipR];
        o[J.lsL] = o[J.lsR] = 0.14;
        const [sh, el, as] = w.left ? RIGHT : LEFT;
        o[sh] = 0.15 + 0.45 * h;
        o[el] = -0.4 - 0.8 * h;
        o[as] = 0.75 - 0.4 * h;
        this.hold(p, o);
        o[J.headY] = 0.55 * Math.sin(t * 1.7 + k) * (1 - h);
        o[J.headP] = 0.1 + 0.35 * h;
        // Rolled onto one side, the hips are higher off the ground.
        const e = Math.abs(this.v3.set(1, 0, 0).applyQuaternion(p.ori).y);
        p.bob += (0.13 * e - p.bob) * 0.15;
        return 4;
      }
      o.set(p.sprawl);
      // Face-down: nothing bends into the road — hips and elbows straighten, knees lift a little.
      if (this.v3.set(0, 0, 1).applyQuaternion(p.ori).y < 0) {
        o[J.hipL] = 0.06 - p.sprawl[J.hipL] * 0.15;
        o[J.hipR] = 0.06 - p.sprawl[J.hipR] * 0.15;
        o[J.kneeL] *= 0.3;
        o[J.kneeR] *= 0.3;
        o[J.shL] = o[J.shL] < -2 ? -3.0 : Math.abs(o[J.shL]) * 0.5;
        o[J.shR] = o[J.shR] < -2 ? -3.0 : Math.abs(o[J.shR]) * 0.5;
        o[J.elL] *= 0.15;
        o[J.elR] *= 0.15;
        o[J.headP] = -0.25;
      }
      // Sliding: limbs trail; then stillness.
      return 4;
    }
    if (p.stagger > 0) {
      const ph = p.phase;
      for (const [hip, knee, s] of [[J.hipL, J.kneeL, 0], [J.hipR, J.kneeR, Math.PI]] as const) {
        o[hip] = -0.55 * Math.sin(ph + s) + 0.1;
        o[knee] = 0.2 + 0.9 * Math.max(0, Math.cos(ph + s));
      }
      o[J.shL] = o[J.shR] = -1.7;
      o[J.asL] = o[J.asR] = 0.75;
      o[J.elL] = o[J.elR] = -0.7;
      o[J.headP] = -0.2;
      p.bob = 0;
      if (bad) {
        // Doubled up over it, the other arm out for balance.
        const [sh, el, as] = WOUNDS[p.wound - 1].left ? RIGHT : LEFT;
        o[sh] = -0.7;
        o[el] = -0.6;
        o[as] = 0.9;
        o[J.headP] = 0.3;
        this.hold(p, o);
      }
      return 16;
    }
    // Walking or running at the speed they're really moving (feet planted), or standing.
    const limp = p.hurt > 0;
    p.bob = walkPose(o, p.phase, p.gs, LEG * p.size, this.short(p), p.gait, limp);
    o[J.asL] = o[J.asR] = 0.07 + (p.build - 1) * 0.3;
    const still = 1 - moveAmount(p.gs);
    if (still > 0) {
      // Standing about: weight on one leg, a little sway, hands loose (some clasp them behind).
      const sw = Math.sin(t * 0.7 + k);
      o[J.hipL] += 0.04 * sw * still;
      o[J.kneeR] += (0.08 + 0.05 * sw) * still;
      if (p.slot % 5 === 0 && p.role === 0) {
        o[J.shL] += (0.35 - o[J.shL]) * still;
        o[J.shR] += (0.35 - o[J.shR]) * still;
        o[J.elL] += (-0.9 - o[J.elL]) * still;
        o[J.elR] += (-0.9 - o[J.elR]) * still;
        o[J.asL] = o[J.asR] = -0.05;
      }
    }
    if (bad) {
      this.hold(p, o);
      // A hurt arm hangs.
      if (p.wound === 1) {
        o[J.shL] *= 0.25;
        o[J.elL] = -0.3;
      }
    } else if (limp) {
      // Hand pressed to the hurt hip.
      o[J.shR] = 0.25;
      o[J.elR] = -1.4;
      o[J.asR] = 0.35;
    }
    if (p.stick) {
      o[J.shR] = -0.35 + 0.08 * Math.sin(p.phase);
      o[J.elR] = -0.25;
    }
    // What they are doing with others, or by themselves (not the hand on the stick).
    const plain = p.role === 0 && !bad && !limp;
    if (p.g && plain) {
      const sh = o[J.shR], el = o[J.elR];
      gesturePose(o, p.g, p.fem, p.gT, k);
      if (p.stick) {
        o[J.shR] = sh;
        o[J.elR] = el;
        o[J.asR] = 0.07;
      }
    }
    const nod = o[J.headP], shake = o[J.headY];
    o[J.headY] = 0;
    // Head: at the kerb, looking both ways; at whoever they are with; at the accident, or at the car if it comes close.
    let tx = NaN, tz = NaN, ty = NaN;
    if (p.wait > 0) o[J.headY] = 1.05 * Math.sin(t * 1.8 + k);
    else if (p.gaze === 1) {
      tx = p.gazeX;
      ty = p.gazeY;
      tz = p.gazeZ;
    } else if (p.gaze === 2 && p.gazeAt) {
      const q = p.gazeAt, b = Math.sin(q.bow) * 0.6 - q.back;
      tx = q.x + Math.sin(q.yaw) * b;
      ty = q.y + (1 + 0.58 * Math.cos(q.bow)) * q.size - q.sink;
      tz = q.z + Math.cos(q.yaw) * b;
    } else if (p.gaze === 3) {
      tx = this.car.x;
      ty = p.y + 0.9;
      tz = this.car.z;
    } else if (p.crossing && (p.g === GEST.stopL || p.g === GEST.stopR)) o[J.headY] = p.g === GEST.stopL ? 0.9 : -0.9;
    else if (p.role === 2 && p.fight) {
      const f = p.fight;
      tx = f.b ? (f.a.x + f.b.x) / 2 : f.a.x;
      tz = f.b ? (f.a.z + f.b.z) / 2 : f.a.z;
    } else if (p.role !== 1 && this.incident.t > 0 && Math.hypot(this.incident.x - p.x, this.incident.z - p.z) < 28) {
      tx = this.incident.x;
      tz = this.incident.z;
    } else if (p.role !== 1 && !p.scene && this.car.speed > 1 && Math.hypot(this.car.x - p.x, this.car.z - p.z) < 16) {
      tx = this.car.x;
      tz = this.car.z;
    }
    if (tx === tx) {
      let d = Math.atan2(tx - p.x, tz - p.z) - p.yaw - p.twist;
      d = Math.atan2(Math.sin(d), Math.cos(d));
      if (Math.abs(d) < 1.9 || p.gaze) o[J.headY] = Math.max(-1.15, Math.min(1.15, d));
    } else if (p.wait <= 0 && p.role !== 1 && !o[J.headY]) o[J.headY] = p.g ? 0 : 0.25 * Math.sin(t * 0.3 + k);
    // (The old look up out of their stoop.)
    o[J.headP] = p.age === 'old' ? -0.12 : bad ? 0.12 : 0;
    if (plain) {
      if (ty === ty) {
        const far = Math.hypot(tx - p.x, tz - p.z);
        o[J.headP] += Math.max(-0.45, Math.min(0.55, Math.atan2(p.y + 1.57 * p.size - p.sink - ty, Math.max(0.3, far)))) - p.bow * 0.5;
      }
      o[J.headP] += nod;
      o[J.headY] += shake;
      if (from < 24) this.meet(p, o);
    }
    if (p.role === 1) return this.fightPose(p, o);
    if (p.role === 2 && p.face) this.watchPose(p, o, k);
    return 14;
  }

  /** Up close: a hand that goes to something (another hand, a shoulder, a glass on the counter) goes just there. */
  private meet(p: Ped, o: Float32Array) {
    const live = p.g !== 0 && GESTURES[p.g]!.live, L = this.toL, R = this.toR;
    let l = false, r = false;
    if (live) {
      const q = p.partner, s = q ? Math.sin(q.yaw) : 0, c = q ? Math.cos(q.yaw) : 0;
      const on = (a: Float32Array, side: number, up: number, out: number) => this.toBody(p, a, q!.x + c * side + s * (out - q!.back), q!.y + up * q!.size - q!.sink, q!.z - s * side + c * (out - q!.back));
      switch (p.g) {
        case GEST.shake:
        case GEST.take:
          if (q) this.toBody(p, R, (p.x + q.x) / 2, p.y + (p.g === GEST.shake ? 1.03 + 0.035 * Math.sin(p.gT * 9) * Math.max(0, 1 - p.gT / 1.6) : 1.1), (p.z + q.z) / 2);
          else this.toBody(p, R, p.handX, p.handY, p.handZ);
          r = !p.stick;
          break;
        case GEST.hug:
          // (The other one's back: one hand high, one low.)
          if (!q) break;
          on(L, 0.07, 1.1, -0.11 * q.build);
          on(R, -0.03, 1.3 + 0.03 * Math.abs(Math.sin(p.gT * 6)), -0.12 * q.build);
          l = r = true;
          break;
        case GEST.pranam:
          if (!q) break;
          on(L, -0.1, 0.2, 0.13);
          on(R, 0.1, 0.2, 0.13);
          l = r = true;
          break;
        case GEST.bless:
          if (!q) break;
          on(R, 0, 1 + 0.72 * Math.cos(q.bow), 0.72 * Math.sin(q.bow));
          r = true;
          break;
        case GEST.help:
        case GEST.helpUp:
          if (!q) break;
          // Under his arms.
          for (const [a, d] of [[L, 0.14], [R, -0.14]] as const) this.toBody(p, a, q.x + Math.cos(p.yaw) * d, (q.down > 0 ? q.hipY + 0.2 : q.y + 1.15), q.z - Math.sin(p.yaw) * d);
          l = r = true;
          break;
      }
    } else if (p.hand && (p.g === 0 || p.g === GEST.nod) && !p.hand.removed) {
      const q = p.hand, dx = q.x - p.x, dz = q.z - p.z;
      if (dx * dx + dz * dz < 0.75 && q.down <= 0) {
        const left = dx * Math.cos(p.yaw) - dz * Math.sin(p.yaw) > 0, big = p.size > q.size ? p : q;
        this.toBody(p, left ? L : R, p.x + dx * 0.5, big.y + 0.7 * big.size, p.z + dz * 0.5);
        if (left) l = true;
        else r = true;
      }
    }
    if (!l && !r) return;
    const [sx, sy] = p.fem ? SHOULDER.woman : SHOULDER.man;
    // From where the arms are now.
    if (l) for (const i of LEFT) o[i] = p.j[i];
    if (r) for (const i of RIGHT) o[i] = p.j[i];
    o[J.fold] = p.j[J.fold];
    reach(o, l ? L : null, r ? R : null, sx, sy, this.stoop(p), 3);
  }

  /** A place in the world in the frame of someone's body (as gestures.ts has it: size 1, feet at 0). */
  private toBody(p: Ped, out: Float32Array, x: number, y: number, z: number) {
    const s = Math.sin(p.yaw), c = Math.cos(p.yaw), dx = x - p.x + s * p.back, dz = z - p.z + c * p.back, broad = 0.4 + 0.6 * p.build;
    out[0] = (dx * c - dz * s) / (p.size * broad);
    out[1] = (y - p.y + p.sink) / p.size;
    out[2] = (dx * s + dz * c) / (p.size * (0.4 + 0.6 * broad));
  }

  private stoop(p: Ped) {
    return (p.age === 'old' ? (p.stick ? 0.34 : 0.2) : 0) + p.hunch + p.bow;
  }

  /** A fighter's arms: guard up, finger jabbing, shoves, punches, haymakers, reeling from a blow. */
  private fightPose(p: Ped, o: Float32Array) {
    const f = p.fight!;
    const t = this.time + p.slot;
    if (f.stage === 2) {
      // Fists up.
      o[J.shL] = o[J.shR] = -0.55;
      o[J.elL] = o[J.elR] = -1.95;
      o[J.asL] = o[J.asR] = 0.3;
      o[J.headP] = 0.12;
    } else if (f.stage >= 1 || !f.b) {
      // Squaring up: a finger jabbing at them, the other hand out, palm up ("kya bola?").
      o[J.shR] = -1.3 + 0.18 * Math.sin(t * 7);
      o[J.elR] = -0.15;
      o[J.asR] = 0.1;
      o[J.shL] = -0.55;
      o[J.elL] = -0.95;
      o[J.asL] = 0.5;
      o[J.headP] = -0.12;
    }
    if (p.atk > 0) {
      const u = 1 - p.atk / p.atkLen, s = Math.sin(Math.PI * u);
      const [sh, el, as] = p.atkSide > 0 ? [J.shL, J.elL, J.asL] : [J.shR, J.elR, J.asR];
      switch (p.atkKind) {
        case BLOW.shove:
        case 4:
          // Both hands into the chest.
          o[J.shL] = o[J.shR] = -0.6 - 0.95 * s;
          o[J.elL] = o[J.elR] = -1.25 + 1.1 * s;
          o[J.asL] = o[J.asR] = 0.12;
          break;
        case BLOW.punch: {
          // Cocked back, then straight out.
          const strike = u < 0.4 ? 0 : Math.sin(Math.PI * ((u - 0.4) / 0.6));
          o[sh] = -0.35 - 1.25 * strike;
          o[el] = -2.25 + 2.1 * strike;
          o[as] = 0.15 - 0.1 * strike;
          break;
        }
        case BLOW.swing:
          // A wild round-arm swing.
          o[sh] = -0.8 - 0.6 * s;
          o[el] = -0.9 + 0.4 * s;
          o[as] = 0.4 + 0.9 * s;
          break;
        case BLOW.point:
          o[J.shR] = -1.45 + 0.2 * Math.sin(u * Math.PI * 6);
          o[J.elR] = -0.05;
          break;
      }
    }
    if (p.struck > 0) {
      // Rocked back: head snapped, arms thrown out.
      const k = Math.min(1, p.struck / 0.45);
      o[J.headP] = -0.45 * k;
      o[J.headY] = 0.35 * k * p.atkSide;
      o[J.shL] += (-1.0 - o[J.shL]) * k;
      o[J.shR] += (-0.8 - o[J.shR]) * k;
      o[J.elL] += (-0.4 - o[J.elL]) * k;
      o[J.elR] += (-0.5 - o[J.elR]) * k;
      o[J.asL] += 0.5 * k;
      o[J.asR] += 0.5 * k;
    } else if (p.duck > 0) o[J.headP] = 0.3;
    return 16;
  }

  /** What an onlooker is doing with their arms once they're in the ring. */
  private watchPose(p: Ped, o: Float32Array, k: number) {
    const t = this.time;
    switch (p.act) {
      case 0:
        // Hands on hips.
        o[J.shL] = o[J.shR] = 0.2;
        o[J.elL] = o[J.elR] = -1.7;
        o[J.asL] = o[J.asR] = 0.6;
        break;
      case 1:
        // Filming: phone held up in front with both hands.
        o[J.shR] = -1.25;
        o[J.elR] = -1.15;
        o[J.asR] = -0.15;
        o[J.shL] = -0.95;
        o[J.elL] = -1.4;
        o[J.asL] = -0.3;
        o[J.headP] = 0.05;
        break;
      case 2:
        // Shouting: a fist pumping in the air.
        o[J.shR] = -2.45 + 0.35 * Math.sin(t * 6 + k);
        o[J.elR] = -0.5;
        o[J.asR] = 0.2;
        o[J.headP] = -0.12;
        break;
      case 3:
        for (const [i, v] of p.fem ? FOLDED.woman : FOLDED.man) o[i] = v;
        break;
      case 4:
        // Holding a fighter back: arms out against their chest.
        o[J.shL] = o[J.shR] = -1.3;
        o[J.elL] = o[J.elR] = -0.4;
        o[J.asL] = o[J.asR] = 0.25;
        break;
    }
  }

  /**
   * Eases everyone's joints toward the pose of the moment and hands them to people.ts, with the
   * detail their distance from the camera calls for. Those out of view but near it still cast
   * their shadow into it.
   */
  private render() {
    const dt = 1 / 60;
    this.time += dt;
    this.frame++;
    for (const im of this.all) im.count = 0;
    this.people.begin();
    const cx = this.car.x, cz = this.car.z, eye = this.eye.lengthSq() > 0;
    for (const p of this.peds) {
      const dist = Math.hypot(p.x - cx, p.z - cz);
      // Faded by distance at the edge of the crowd, and in or out when appearing or leaving.
      const fade = p.alpha * distanceFade(dist, GONE - 2, 16);
      if (fade <= 0.01) continue;
      const from = eye ? Math.hypot(p.x - this.eye.x, p.y - this.eye.y, p.z - this.eye.z) : dist;
      const shadow = peopleShadow(from);
      let lod = peopleLod(from);
      if (this.cull) {
        this.sphere.center.set(p.x, (p.down > 0 ? p.hipY : p.y) + 0.8, p.z);
        if (!this.view.intersectsSphere(this.sphere)) {
          if (shadow <= 0) continue;
          this.sphere.radius = 4;
          const casts = this.view.intersectsSphere(this.sphere);
          this.sphere.radius = 1.3;
          if (!casts) continue;
          lod = -1;
        }
      }
      const sc = p.size;
      // (Heavy people are broader; the rest of it is in front, see `fat`.)
      const broad = 0.4 + 0.6 * p.build;
      this.scl.set(sc * broad, sc, sc * (0.4 + 0.6 * broad));
      const down = p.down > 0;
      // Ease the joints toward this moment's pose.
      // Far away, re-pose every other frame (at twice the step); nobody can tell at 45 m.
      const far = (from > 45 || lod < 0) && p.down <= 0;
      if (!far || ((this.frame + p.slot) & 1) === 0) {
        const rate = this.poseFor(p, from), each = dt * (far ? 2 : 1), at = p.role === 0 && !down && p.stagger <= 0, legs = at && p.g !== 0 && GESTURES[p.g]!.legs !== undefined;
        // Arms go into and out of a gesture, heads turn and knees fold at the speed people do that.
        const kl = Math.min(1, each * (at && (legs || p.low > 0.02) ? 5 : rate)), ka = Math.min(1, each * (at && (p.g || p.gT < 0.7) ? (p.gT < 0.4 ? 7 : 13) : rate)), kh = Math.min(1, each * (at ? 7.5 : rate));
        for (let i = 0; i < NJ; i++) p.j[i] += (this.pose[i] - p.j[i]) * (i < J.shL ? kl : i === J.headY || i === J.headP ? kh : ka);
        const ks = Math.min(1, each * 5);
        p.bow += ((at && p.g ? (GESTURES[p.g]!.stoop ?? 0) : 0) - p.bow) * ks;
        p.twist += ((at ? p.twistTo : 0) - p.twist) * ks;
        p.low += (+legs - p.low) * ks;
        // Sitting, crouching: the feet stay where they are, the hips go down and back.
        if (p.low > 0.004) {
          footing(p.j, this.feet);
          p.sink = Math.max(0, THIGH + SHIN - this.feet[0]) * p.size * p.low;
          p.back = this.feet[1] * p.size * p.low;
        } else p.sink = p.back = 0;
      }
      const bad = injured(p);
      if (p.wound > 0) {
        // The stain soaks in over a few seconds; they stay bent over the wound.
        p.soak += (p.soakTo - p.soak) * dt * 0.7;
        const want = !bad ? 0 : p.stagger > 0 ? 0.42 : !down ? 0.17 : p.down < INJURY.rise ? 0.25 : p.landed ? 0.06 + 0.5 * this.heave(p) : 0;
        p.hunch += (want - p.hunch) * dt * 5;
      }
      if (down) {
        this.v.set(p.x, p.hipY + (bad ? p.bob : 0), p.z);
        this.m4.compose(this.v, p.ori, this.scl).multiply(this.toHip);
      } else {
        const moving = p.gs > 0.3;
        // Twisting into a punch or a swing.
        let yaw = p.yaw + p.twist;
        if (p.role === 1 && p.atk > 0 && (p.atkKind === BLOW.punch || p.atkKind === BLOW.swing)) {
          yaw += p.atkSide * (p.atkKind === BLOW.swing ? 0.5 : 0.3) * Math.sin(Math.PI * (1 - p.atk / p.atkLen));
        }
        this.q.setFromAxisAngle(this.up, yaw);
        // Leaning: forward into a run, back when shoved or hit, into a shove.
        let lean = (p.age === 'old' ? 0.03 : 0) + p.gait * 0.14 - (p.stagger > 0 ? (bad ? 0.08 : 0.3) : 0);
        if (p.role === 1) {
          lean += 0.05;
          if (p.atk > 0 && (p.atkKind === BLOW.shove || p.atkKind === 4)) lean += 0.18 * Math.sin(Math.PI * (1 - p.atk / p.atkLen));
          if (p.struck > 0) lean -= 0.25 * Math.min(1, p.struck / 0.5);
          if (p.duck > 0) lean -= 0.15;
        }
        if (lean) this.q.multiply(this.q2.setFromAxisAngle(this.ax, lean));
        if (p.hurt > 0 && moving) this.q.multiply(this.q2.setFromAxisAngle(this.fwd, (bad ? 0.12 : 0.08) * Math.sin(p.phase)));
        const bob = moving || p.stagger > 0 ? p.bob : 0.004 * Math.sin(this.time * 1.6 + p.slot);
        this.v.set(p.x - Math.sin(yaw) * p.back, p.y + bob - p.sink, p.z - Math.cos(yaw) * p.back);
        this.m4.compose(this.v, this.q, this.scl);
      }
      // What they carry: a phone while filming the fight, a stick unless they've been knocked down.
      const fig = this.figures[p.slot], filming = (p.role === 2 && p.act === 1 && p.face) || (p.g !== 0 && p.gT > 0.15 && GESTURES[p.g]!.phone === true);
      fig.features = (fig.features & ~(FEATURE.phone | FEATURE.stick)) | (filming ? FEATURE.phone : 0) | (p.stick && !down ? FEATURE.stick : 0);
      fig.stain = p.stain;
      fig.soak = p.soak;
      this.people.put(this.types[p.slot], lod, shadow, this.m4.elements, p.j, this.stoop(p), fade, fig);
      if (p.cup && lod === 0 && !down) {
        // In the right hand; the leaf bowl in the left.
        const bowl = p.cup === 2, [sx, sy] = p.fem ? SHOULDER.woman : SHOULDER.man, a = bowl ? LEFT : RIGHT;
        handAt(this.palm, bowl ? 1 : -1, sx, sy, p.j[a[0]], p.j[a[2]], p.j[a[1]], p.j[J.fold], this.stoop(p));
        this.v.set(this.palm[0], this.palm[1], this.palm[2]).applyMatrix4(this.m4);
        this.v.x += Math.sin(p.yaw) * 0.035;
        this.v.z += Math.cos(p.yaw) * 0.035;
        this.v.y -= 0.025;
        this.scl.set(bowl ? 1.7 : 1, bowl ? 0.55 : 1, bowl ? 1.7 : 1);
        this.put(this.cups, this.m4.compose(this.v, this.q.identity(), this.scl), this.color.setHex(bowl ? 0x8a8a4a : 0xa65a38));
      }
    }
    this.people.end();
    // Dust and chappals.
    for (const b of this.bits) {
      if (b.kind === 'dust') {
        const k = b.age / b.life;
        const s = b.size * (0.5 + k * 1.6) * (1 - k * k);
        this.scl.set(s, s * 0.7, s);
        this.m4.compose(this.v.set(b.x, b.y, b.z), this.q.identity(), this.scl);
        this.put(this.dust, this.m4, b.c);
      } else {
        this.q.setFromEuler(this.eul.set(b.roll, b.yaw, 0, 'YXZ'));
        this.scl.set(1, 1, 1);
        this.m4.compose(this.v.set(b.x, b.y, b.z), this.q, this.scl);
        this.put(b.kind === 'cup' ? this.cups : this.chappal, this.m4, b.c);
      }
    }
    for (const im of this.all) {
      // Nothing flying about: no draw at all.
      im.visible = im.count > 0;
      flushInstances(im);
    }
  }
}
