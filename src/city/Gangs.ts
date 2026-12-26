import * as THREE from 'three/webgpu';
import type { Game } from '../game/Game';
import type { Edge, RoadGraph, Sample } from '../world/delhi/RoadGraph';
import { buildCar, defaultLook, type BuiltCar } from '../cars/CarModel';
import { bakedCar, loadCar } from '../cars/baked';
import { Distant } from '../cars/distant';
import { carById } from '../cars/catalog';
import { fitToFight, FOLDED, J, LEG, lineBlocked, moveAmount, NJ, onFoot, phaseRate, runBlend, walkPose } from './crowdLogic';
import { buildSuvExtras } from './gangMeshes';
import { FACES, FEATURE, GANG_TYPES, makeLook, People, peopleLod, peopleShadow, type Look } from './people';
import { NpcBoxes, inertiaOf, satBoxes, sweeps, shareHit, type Body2, type HitTaker, type Share } from './contacts';
import type { GunTarget } from '../game/Weapons';

/** Men on foot at most, groups at once, and gang cars. */
const MEN = 18;
const GROUPS = 3;
const SUVS = 1; // (they only ever send one)
/** Men leaning out of each car. */
const GUNNERS = 2;
const FIGURES = MEN + SUVS * GUNNERS;

/** Where a group walks in, and how far off it is dropped (m). */
const SPAWN_MIN = 35;
const SPAWN_MAX = 90;
/** From here on a group may appear in plain sight, on the road ahead (m). */
const FAR_IN = 88;
const DESPAWN = 165;
/** The player is clear of a gang on foot past this (m), for GIVE_UP seconds. */
const AWAY = { posh: 58, street: 30 } as const;
const GIVE_UP = 1.2;
/** The most damage (0..1) one row with a gang can do to the player's car: tense, never a wreck. */
const DAMAGE_CAP = 0.07;
const BULLET_DAMAGE = 0.003;
const LATHI_DAMAGE = 0.004;
/** Least time between two rows the player did nothing to start (s). */
const UNPROVOKED_GAP = 45;
/** Longest chase by car (s), and how far ahead shakes it off (m). */
const CHASE_MAX = 38;
const CHASE_LOST = 130;
const SUV_KG = 2100;
const MAN_KG = 74;
/** Coins for putting a hostile one down, and for stopping their car. */
const REWARD = 100;
const REWARD_SUV = 300;

const HIP = 0.9;
const G = 9.81;
const GETUP = 1.6;
const SPARKS = 60;
const SKINS = [0xb07a55, 0x9a6845, 0x8a5a3c, 0x7d5236];

/** A man's colours and extras: skin at random, a gold pistol, silk scarf and rose for the posh boss. */
function dressed(posh: boolean, boss: boolean, band: boolean): Look {
  const l = makeLook();
  l.tints.set([SKINS[Math.floor(Math.random() * SKINS.length)], ...(posh ? [0x121217, 0x121217, 0x0f0c0b, boss ? 0xe0ae48 : 0x34363c, 0x08080a] : [0xfaf8f2, 0xf3efe3, 0x0f0c0b, 0xc22a2a, 0x4a2a16])]);
  // Hard faces: the boss has gone grey in the trade, some of the street men are bald.
  l.face = boss ? FACES.middle : Math.random() < 0.55 ? FACES.rough : !posh && Math.random() < 0.4 ? FACES.old : FACES.middle;
  l.fat = boss ? 0.06 : Math.random() ** 2 * 0.05;
  if (!posh && !band && l.face !== FACES.old && Math.random() < 0.6) l.features = FEATURE.mop;
  l.features |= (posh ? FEATURE.legs : 0) | (posh && boss ? FEATURE.scarf : 0) | (band ? FEATURE.band : 0);
  return l;
}
/** What each weapon is among the body's parts (Weapon). */
const ARMED = [FEATURE.pistol, FEATURE.lathi, FEATURE.knife, FEATURE.katta] as const;
const HELD = FEATURE.pistol | FEATURE.lathi | FEATURE.knife | FEATURE.katta;
/** How much of a direction lies along one axis (column at `c`) of a matrix with scale. */
const along = (p: THREE.Vector3, e: ArrayLike<number>, c: number) => (p.x * e[c] + p.y * e[c + 1] + p.z * e[c + 2]) / (e[c] * e[c] + e[c + 1] * e[c + 1] + e[c + 2] * e[c + 2]);
const leaning = (s: Suv) => s.on && s.lean > 0.02;

type Kind = 'posh' | 'street';
type Ped = Game['crowd']['peds'][number];
type Agent = Game['traffic']['agents'][number];
type Mode = 'roam' | 'loiter' | 'warn' | 'attack' | 'calm' | 'flee';
/** 0 pistol, 1 lathi, 2 knife, 3 katta (country pistol). */
type Weapon = 0 | 1 | 2 | 3;
const isGun = (w: Weapon) => w === 0 || w === 3;

interface Man extends GunTarget {
  g: Group;
  boss: boolean;
  weapon: Weapon;
  /** Place in the formation (left, ahead; m). */
  fx: number;
  fz: number;
  /** Idle habit: 0 arms folded, 1 hand in pocket, 2 hands on hips, 3 straightens his jacket / twirls his moustache. */
  habit: number;
  x: number;
  y: number;
  z: number;
  gy: number;
  yaw: number;
  /** Smoothed ground velocity, last position, gait (as the pedestrians'). */
  ox: number;
  oz: number;
  mvx: number;
  mvz: number;
  gs: number;
  gait: number;
  phase: number;
  bob: number;
  /** Heading to turn to (NaN: the way he walks). */
  want: number;
  size: number;
  build: number;
  look: Look;
  j: Float32Array;
  sprawl: Float32Array;
  /** Lathi: its direction in the body's frame, eased. */
  pole: THREE.Vector3;
  alpha: number;
  /** Weapon out: 0..1. */
  drawn: number;
  fire: number;
  recoil: number;
  /** A blow under way: time left, length, landed yet. */
  atk: number;
  atkLen: number;
  atkHit: boolean;
  /** Knocked down (seconds left), reeling (seconds left), out for good. */
  down: number;
  stagger: number;
  out: boolean;
  lie: number;
  landed: boolean;
  vx: number;
  vy: number;
  vz: number;
  hipY: number;
  ori: THREE.Quaternion;
  w: THREE.Vector3;
  rewarded: boolean;
  /** Seconds to the next look at the ground under him. */
  groundT: number;
  /** >0: someone who mustn't be hit was in his line of fire: he steps sideways. */
  held: number;
  foe: Man | null;
}

interface Group {
  kind: Kind;
  men: Man[];
  mode: Mode;
  t: number;
  /** The footway the leader follows. */
  edge: Edge;
  s: number;
  dir: 1 | -1;
  lat: number;
  avoid: number;
  avoidT: number;
  /** Who they're after: nobody, the player, a passer-by, the other gang. */
  after: 0 | 1 | 2 | 3;
  ped: Ped | null;
  rival: Group | null;
  /** The player started it. */
  provoked: boolean;
  /** Player hanging about / horn blasts / clear of them (s). */
  linger: number;
  horns: number;
  hornT: number;
  clear: number;
  /** Seconds before they'll start on anybody again, and before they pick on a passer-by. */
  cool: number;
  bully: number;
  /** Whether chance has been asked yet about picking on the player as he passes. */
  rolled: boolean;
  shout: number;
  backup: boolean;
}

interface Suv {
  car: BuiltCar;
  root: THREE.Group;
  /** Its simple body, for far off. */
  distant: Distant | null;
  lamps: THREE.MeshStandardMaterial;
  on: boolean;
  mode: 'roam' | 'tail' | 'chase' | 'leave' | 'dead';
  t: number;
  x: number;
  y: number;
  z: number;
  yaw: number;
  v: number;
  pitch: number;
  spin: number;
  /** Knocked: extra velocity and yaw rate dying away. */
  kx: number;
  kz: number;
  kw: number;
  route: number[] | null;
  ri: number;
  routeT: number;
  simId: number;
  body: Body2;
  /** How the guns see it. */
  target: GunTarget;
  /** The last knock between it and the player's car (m/s, before sharing), for tests. */
  lastHit: number;
  health: number;
  ramCd: number;
  reverse: number;
  stuck: number;
  /** Seconds it keeps to the roads after running into something. */
  roads: number;
  offX: number;
  offT: number;
  /** Shoving the car ahead out of the way: seconds left of it, and until the next. */
  barge: number;
  bargeCd: number;
  lateral: number;
  /** Road under it: half width and which side is left. */
  halfW: number;
  groundT: number;
  gy: number;
  lean: number;
  fire: number[];
  recoil: number[];
  j: Float32Array[];
  looks: Look[];
  rolled: boolean;
  horn: number;
  smoke: number;
  hidden: number;
}

/** The gang mark: a white skull on a dark disc with a coloured rim. */
export function skull(rim: string) {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d')!;
  const disc = (x: number, y: number, r: number, f: string) => {
    g.fillStyle = f;
    g.beginPath();
    g.arc(x, y, r, 0, Math.PI * 2);
    g.fill();
  };
  disc(64, 64, 62, rim);
  disc(64, 64, 52, '#120d0f');
  disc(64, 56, 30, '#fff');
  g.fillRect(48, 74, 32, 22);
  disc(52, 58, 8.5, '#120d0f');
  disc(76, 58, 8.5, '#120d0f');
  g.beginPath();
  g.moveTo(64, 68);
  g.lineTo(58, 78);
  g.lineTo(70, 78);
  g.fill();
  for (const x of [55, 63, 71]) g.fillRect(x, 84, 3, 12);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);

/**
 * The underworld, in the look of the old Bombay gangster pictures: small groups
 * of men in dinner jackets and dark glasses with pistols, and street toughs in
 * dhoti and banyan with lathis, knives and the odd katta; and their black
 * Royota Fortuner. They stroll in formation, stand about, now and then rough up
 * a passer-by or the other gang, and go for the player if he hits them, leans on
 * the horn, or crawls along next to them. There is always a warning first (they
 * turn, draw and shout), and driving off ends it. Nobody dies: men go down, and
 * get up or lie there and are gone once out of sight.
 *
 * Drawn by people.ts, a set of its own; with no gang about it draws nothing
 * and does no more than count down to the next one.
 */
export class Gangs implements HitTaker {
  readonly root = new THREE.Group();
  /** For tests and tuning. */
  readonly stats = { groups: 0, shots: 0, shotsOnPlayer: 0, lathi: 0, pedHits: 0, gangHits: 0, knocked: 0, suvRams: 0, suvTraffic: 0, damage: 0, warnings: 0 };
  groups: Group[] = [];
  readonly suvs: Suv[] = [];

  /** Everyone, drawn. */
  readonly people = new People(GANG_TYPES, FIGURES, { pole: true, receive: true });
  private idle = false;
  private sparks: THREE.InstancedMesh;
  private sp = new Float32Array(SPARKS * 7); // x y z vx vy vz life
  private spNext = 0;
  private fxLive = false;
  private warm = 0;

  private time = 0;
  /** Seconds to the next try at a group on foot / a car. */
  private nextGroup = 7;
  private nextSuv = 40;
  /** Seconds since the player was last hurt by a gang (the damage cap resets after a quiet spell). */
  private hurtAge = 99;
  private hurt = 0;
  private unprovoked = 30;
  private graph: RoadGraph;
  private walkOk = (e: Edge) => onFoot(this.graph).walk.has(e.id);
  private carOk = (e: Edge) => !e.pedestrian && e.cls !== 'footway' && e.halfW >= 2.6;
  /** Height a nearest-road lookup must be close to (so a flyover overhead isn't taken for the street). */
  private atY = 0;
  private level = (e: Edge) => Math.min(Math.abs(e.ys[0] - this.atY), Math.abs(e.ys[e.ys.length - 1] - this.atY)) < 3;
  private solid = (x: number, z: number) => this.graph.inBuilding(x, z);

  /** The player's car this frame. */
  private P = { x: 0, y: 0, z: 0, yaw: 0, vx: 0, vz: 0, sp: 0, hw: 0.9, hl: 2, mass: 1200 };

  private s0: Sample = { x: 0, y: 0, z: 0, dx: 0, dz: 0 };
  private pose = new Float32Array(NJ);
  private m = new THREE.Matrix4();
  private mA = new THREE.Matrix4();
  private mB = new THREE.Matrix4();
  private mR = new THREE.Matrix4();
  private mT = new THREE.Matrix4();
  private q = new THREE.Quaternion();
  private q2 = new THREE.Quaternion();
  private v = new THREE.Vector3();
  private v2 = new THREE.Vector3();
  private v3 = new THREE.Vector3();
  private vX = new THREE.Vector3();
  private vY = new THREE.Vector3();
  private vZ = new THREE.Vector3();
  private scl = new THREE.Vector3();
  private eul = new THREE.Euler();
  private up = new THREE.Vector3(0, 1, 0);
  private ax = new THREE.Vector3(1, 0, 0);
  private az = new THREE.Vector3(0, 0, 1);
  private muzzle = new THREE.Vector3();
  private zero = new THREE.Matrix4().makeScale(0, 0, 0);
  private sphere = new THREE.Sphere(new THREE.Vector3(), 1.4);
  private near = { x: 0, z: 0, d: 0, nx: 0, nz: 0 };
  private boxes: NpcBoxes;
  private struck = { dvx: 0, dvz: 0, spin: 0, mx: 0, mz: 0 };
  /** Whose shot is in the air (his own side doesn't stop it). */
  private shooter: Group | null = null;
  private local = new THREE.Vector3();
  /** Someone running from it all shouts, a moment after the one who was hit: seconds to go (0 none), and where. */
  private cry = { t: 0, x: 0, z: 0 };
  private nearest = { x: 0, z: 0 };

  /** A skull over the boss of each group and the car (amber: about, red: after you), so they stand out in a crowd. */
  private marks: THREE.Sprite[] = [];
  private markMats: THREE.SpriteMaterial[] = [];
  /** Where they are, for the radar. */
  readonly blips: { x: number; z: number; hot: boolean }[] = [];
  private edgeEl: HTMLDivElement;
  private edgeA = 0;

  constructor(private game: Game) {
    this.graph = game.graph;
    this.boxes = new NpcBoxes(game.sim);
    this.root.name = 'gangs';
    this.root.add(this.people.root);

    this.sparks = new THREE.InstancedMesh(
      new THREE.BoxGeometry(0.02, 0.02, 1),
      new THREE.MeshBasicMaterial({ color: new THREE.Color(4, 2.4, 0.9), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false }),
      SPARKS,
    );
    this.sparks.frustumCulled = false;
    this.sparks.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    for (let i = 0; i < SPARKS; i++) this.sparks.setMatrixAt(i, this.zero);
    this.root.add(this.sparks);

    this.markMats = ['#ffb020', '#ff2d2d'].map((c) => new THREE.SpriteMaterial({ map: skull(c), transparent: true, depthWrite: false, fog: false }));
    for (let i = 0; i < GROUPS + SUVS; i++) {
      const sp = new THREE.Sprite(this.markMats[0]);
      sp.visible = false;
      this.marks.push(sp);
      this.root.add(sp);
      this.blips.push({ x: 0, z: 0, hot: false });
    }
    this.blips.length = 0;

    // Being shot at: a red glow at the side of the screen it came from.
    this.edgeEl = document.createElement('div');
    this.edgeEl.className = 'gang-hit';
    this.edgeEl.style.cssText = 'position:fixed;inset:0;pointer-events:none;opacity:0;z-index:4';
    document.body.append(this.edgeEl);

    game.hitTakers.push(this);
    game.crowd.gangNear = (x, z) => this.nearTo(x, z);
  }

  /** The gangster on his feet, or gang car, nearest (x, z) (shared object), or null. */
  private nearTo(x: number, z: number) {
    const n = this.nearest;
    let bd = Infinity;
    for (const g of this.groups)
      for (const m of g.men) {
        const d = Math.hypot(m.x - x, m.z - z);
        if (d >= bd || m.down > 0 || m.out) continue;
        bd = d;
        n.x = m.x;
        n.z = m.z;
      }
    for (const s of this.suvs) {
      const d = Math.hypot(s.x - x, s.z - z);
      if (d >= bd || !s.on || s.mode === 'dead') continue;
      bd = d;
      n.x = s.x;
      n.z = s.z;
    }
    return bd < 60 ? n : null;
  }

  /** The car's parts still to be drawn for the first time (see readySuv). */
  private unseen: THREE.Object3D[] | null = null;

  /**
   * Builds the car after loading, not during it, in a menu or while the player is parked: never on the
   * move, for up to 45 s (the first one isn't due before 50).
   */
  suvSoon() {
    // Its body comes down the line now, so nothing waits for it later.
    if (!bakedCar('fortuner')) loadCar('fortuner').catch(() => {});
    let left = 45;
    const look = () => {
      if (this.suvs.length) return;
      if (!this.game.resting && --left > 0) setTimeout(look, 1000);
      else this.makeSuvs();
    };
    setTimeout(look, 300);
  }

  private suvAsked = false;

  private makeSuvs() {
    if (this.suvs.length) return;
    // Its body has to be in first.
    if (!bakedCar('fortuner') && !this.suvAsked) {
      this.suvAsked = true;
      loadCar('fortuner').then(() => this.makeSuvs(), () => this.makeSuvs());
      return;
    }
    this.unseen = [];
    for (let i = 0; i < SUVS; i++) {
      const s = this.buildSuv(i);
      s.root.traverse((o) => {
        if (!(o as THREE.Mesh).isMesh || !o.visible) return;
        o.visible = false;
        this.unseen!.push(o);
      });
      this.suvs.push(s);
    }
  }

  /**
   * Whether the car can be sent out. New, it is first drawn too small to see just ahead of the camera,
   * one more part each frame, so its shaders are ready before it drives into view.
   */
  private readySuv(now = false) {
    if (now) this.makeSuvs();
    const u = this.unseen;
    if (!u) return this.suvs.length > 0;
    if (now) for (const o of u.splice(0)) o.visible = true;
    const o = u.pop();
    if (o) {
      o.visible = true;
      const c = this.game.camera;
      for (const s of this.suvs) c.getWorldDirection(s.root.position).multiplyScalar(4).add(c.position);
      return false;
    }
    this.unseen = null;
    for (const s of this.suvs) this.park(s);
    return true;
  }

  private buildSuv(i: number): Suv {
    const def = carById('fortuner');
    const look = { ...defaultLook(def), color: 0x050506, finish: 'gloss' as const, tint: 1, rimColor: 0x1a1b1e, plate: i ? 'DL 1C GG 0009' : 'DL 1C GG 0001' };
    const rest = 0.3, my = -0.2, t = def.track / 2, f = def.wheelbase * def.frontBias, r = def.wheelbase * (1 - def.frontBias);
    const car = buildCar(def, look, [[t, my, f], [-t, my, f], [t, my, -r], [-t, my, -r]], def.wheelRadius, rest);
    // Jet black: the clear coat mirrors the street, the paint under it adds next to nothing.
    car.paint.specularIntensity = 0.25;
    car.paint.roughness = 0.16;
    car.paint.envMapIntensity = 0.36;
    for (const p of car.pivots) p.position.y = car.groundY + def.wheelRadius;
    const x = buildSuvExtras(def.length, def.width, def.height), root = new THREE.Group();
    const lamps = new THREE.MeshStandardMaterial({ color: 0xfff4d8, emissive: 0xfff0cc, emissiveIntensity: 0.3 });
    const extra = (g: THREE.BufferGeometry, m: THREE.Material) => {
      const mesh = new THREE.Mesh(g, m);
      mesh.position.y = car.groundY;
      mesh.castShadow = m !== lamps;
      root.add(mesh); // (not on the car, which gives way to the simple body from afar)
    };
    extra(x.steel, new THREE.MeshStandardMaterial({ color: 0xc9ced4, metalness: 1, roughness: 0.18, vertexColors: true }));
    extra(x.rack, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.5 }));
    extra(x.lamps, lamps);
    root.add(car.root);
    const distant = Distant.of('fortuner', look.color, car, f, r);
    distant?.addTo(root);
    root.scale.setScalar(0.0001);
    this.root.add(root);
    const tone = () => dressed(true, false, false);
    const s: Suv = {
      car, root, distant, lamps, target: null!, lastHit: 0, on: false, mode: 'roam', t: 0, x: 0, y: 0, z: 0, yaw: 0, v: 0, pitch: 0, spin: 0, kx: 0, kz: 0, kw: 0, route: null, ri: 0, routeT: 0, simId: 0,
      body: { x: 0, z: 0, yaw: 0, vx: 0, vz: 0, hw: def.width / 2, hl: def.length / 2, mass: SUV_KG }, health: 1, ramCd: 0, reverse: 0, stuck: 0, roads: 0, offX: 0, offT: 0, barge: 0, bargeCd: 0, lateral: 0, halfW: 4, groundT: 0, gy: 0,
      lean: 0, fire: [1, 1.4], recoil: [0, 0], j: [new Float32Array(NJ), new Float32Array(NJ)], looks: [tone(), tone()], rolled: false, horn: 0, smoke: 0, hidden: 0,
    };
    // The guns' view of it (moved along with it in aimAt).
    s.target = {
      x: 0, y: 0, z: 0, r: 0.8, h: 1.8, alive: true,
      hit: (dx, dz, _solid, byPlayer) => {
        if (!byPlayer) return;
        s.kx += dx * 0.3;
        s.kz += dz * 0.3;
        this.sparksAt(s.target.x, s.y + 0.8 + Math.random() * 0.5, s.target.z, -dx, -dz, 5);
        this.damageSuv(s, 0.045);
      },
      blast: (dx, dz, k) => {
        s.kx += dx * k * 8;
        s.kz += dz * k * 8;
        s.kw += (Math.random() - 0.5) * k * 5;
        this.damageSuv(s, 0.35 + k);
      },
    };
    return s;
  }

  /** Men on foot (standing or down) and cars out now. */
  get count() {
    let n = 0;
    for (const g of this.groups) n += g.men.length;
    return n;
  }

  /** No trouble in events, or on the start line. */
  private get quiet() {
    const g = this.game;
    // (A race's rivals; the airport's planes are always there.)
    return g.holdCar || g.hitTakers.some((h) => h !== this && 'bots' in h) || g.minimap.checkpoints.length > 0;
  }

  // ---------------------------------------------------------------------------
  // Coming and going.

  /** Empties the streets of them (a teleport, a new map). */
  clear() {
    for (const g of this.groups) for (const m of g.men) this.game.weapons?.targets.delete(m);
    this.groups.length = 0;
    if (!this.unseen) for (const s of this.suvs) this.park(s);
    this.nextGroup = 5 + Math.random() * 6;
    this.nextSuv = 35 + Math.random() * 30;
    this.hurt = 0;
  }

  /** The car crossed into the next map: a fresh start on its streets. */
  setGraph(graph: RoadGraph) {
    this.graph = graph;
    this.clear();
  }

  /** Whether nobody can see (x, y, z): outside the camera's view, or behind a building. */
  private hidden(x: number, y: number, z: number, r = 1.4) {
    const c = this.game.crowd;
    if (!c.cull) return false;
    this.sphere.center.set(x, y + 0.9, z);
    this.sphere.radius = r;
    if (!c.view.intersectsSphere(this.sphere)) return true;
    return lineBlocked(c.eye.x, c.eye.z, x, z, this.solid, 2.5);
  }

  private trySpawnGroup() {
    const P = this.P, g = this.graph;
    const night = this.game.env.night > 0.4;
    for (let k = 0; k < 14; k++) {
      // First on the road ahead where the player can see them come, then in any street near by.
      const front = k < 9;
      const a = P.yaw + (Math.random() - 0.5) * (front ? 0.1 + k * 0.08 : k < 12 ? 2.2 : 6.28), r = front ? FAR_IN + Math.random() * 25 : SPAWN_MIN + Math.random() * (SPAWN_MAX - SPAWN_MIN);
      const n = g.nearest(P.x + Math.sin(a) * r, P.z + Math.cos(a) * r, 24, this.walkOk);
      if (!n) continue;
      const at = g.sample(n.edge, n.s, this.s0);
      const d = Math.hypot(at.x - P.x, at.z - P.z);
      // (Far down the road they can fade in without being noticed.)
      if (d < SPAWN_MIN || d > FAR_IN + 30 || (front ? d < FAR_IN - 4 || this.hidden(at.x, at.y, at.z, 3) : d < FAR_IN && !this.hidden(at.x, at.y, at.z, 3))) continue;
      // The dinner jackets keep to the big roads and the night; the toughs to the lanes.
      const posh = Math.random() < (n.edge.rank >= 2 ? 0.6 : 0.3) + (night ? 0.15 : 0);
      if (this.spawnGroup(posh ? 'posh' : 'street', n.edge, n.s, 3 + Math.floor(Math.random() * 4))) return true;
    }
    return false;
  }

  private spawnGroup(kind: Kind, edge: Edge, s: number, n: number, latWant?: number) {
    n = Math.min(n, 6, MEN - this.count);
    if (n < 2 || this.groups.length >= GROUPS) return null;
    const g = this.graph;
    const wl = g.walkway(edge, s, 1), wr = g.walkway(edge, s, -1);
    // On a side that doesn't run into a flyover's ramp.
    const foot = onFoot(g), left = foot.ok(edge, s, 1), right = foot.ok(edge, s, -1);
    if (latWant === undefined && !left && !right) return null;
    const side = left === right ? (wl > wr ? 1 : -1) : left ? 1 : -1;
    const sw = side > 0 ? edge.swL : edge.swR;
    const lat = latWant ?? side * clamp(edge.halfW + (sw > 0 ? sw * 0.5 : -0.9), 0.4, Math.max(0.5, (side > 0 ? wl : wr) - 0.6));
    const at = g.sample(edge, s, this.s0);
    if (wl + wr < 2) return null;
    // Mostly walking towards the player.
    const to = (this.P.x - at.x) * at.dx + (this.P.z - at.z) * at.dz > 0 ? 1 : -1;
    const dir = (Math.random() < 0.75 ? to : -to) as 1 | -1;
    const x = at.x + at.dz * lat, z = at.z - at.dx * lat, y = at.y + 0.03, yaw = Math.atan2(at.dx * dir, at.dz * dir);
    const grp: Group = {
      kind, men: [], mode: Math.random() < 0.6 ? 'roam' : 'loiter', t: 8 + Math.random() * 12, edge, s, dir, lat, avoid: 0, avoidT: 0,
      after: 0, ped: null, rival: null, provoked: false, linger: 0, horns: 0, hornT: 0, clear: 0, cool: 0, bully: 7 + Math.random() * 10, rolled: false, shout: 0, backup: false,
    };
    for (let i = 0; i < n; i++) grp.men.push(this.man(grp, i, x, y, z, yaw));
    this.groups.push(grp);
    this.stats.groups++;
    return grp;
  }

  private man(g: Group, i: number, x: number, y: number, z: number, yaw: number): Man {
    // A wedge: the boss in front, his men at each shoulder.
    const fx = [0, 0.95, -0.95, 0.1, 1.75, -1.75][i], fz = [0, -0.85, -1.05, -2, -2.1, -2.3][i];
    const posh = g.kind === 'posh';
    const px = x + Math.cos(yaw) * fx + Math.sin(yaw) * fz, pz = z - Math.sin(yaw) * fx + Math.cos(yaw) * fz;
    const ok = !this.graph.inBuilding(px, pz);
    const weapon: Weapon = posh ? 0 : i === 0 ? (Math.random() < 0.35 ? 3 : 1) : i === 1 ? 1 : i === 2 ? 2 : 1;
    const m: Man = {
      r: 0.27, h: 1.8, alive: true,
      hit: (dx, dz, solid, byPlayer) => {
        if (!byPlayer && this.shooter === g) return;
        if (!byPlayer) this.stats.gangHits++;
        this.strike(m, dx, dz, solid || m.stagger > 0, byPlayer);
        if (byPlayer) this.angered(g);
      },
      blast: (dx, dz, k) => {
        this.fell(m, dx, dz, 2 + k * 8, 1.2 + k * 4.5, 3 + k * 7, k > 0.35, true);
        this.angered(g);
      },
      g, boss: i === 0, weapon, fx, fz, habit: posh ? [3, 0, 1, 1, 0, 2][i] : [3, 2, 0, 2, 0, 2][i],
      x: ok ? px : x, y, z: ok ? pz : z, gy: y, yaw, ox: 0, oz: 0, mvx: 0, mvz: 0, gs: 0, gait: 0, phase: Math.random() * 6, bob: 0, want: NaN,
      size: (i === 0 ? 1.06 : 0.99) + Math.random() * 0.05, build: posh ? 1 + Math.random() * 0.12 : i === 1 ? 1.2 : 0.96 + Math.random() * 0.16,
      look: dressed(posh, i === 0, !posh && (i === 0 || Math.random() < 0.3)),
      j: new Float32Array(NJ), sprawl: new Float32Array(NJ), pole: new THREE.Vector3(0, 1, 0), alpha: 0, drawn: 0, fire: 0.4 + Math.random(), recoil: 0, atk: 0, atkLen: 0.6, atkHit: false,
      down: 0, stagger: 0, out: false, lie: 0, landed: false, vx: 0, vy: 0, vz: 0, hipY: 0, ori: new THREE.Quaternion(), w: new THREE.Vector3(), rewarded: false, groundT: Math.random() * 0.2, held: 0, foe: null,
    };
    m.ox = m.x;
    m.oz = m.z;
    m.h = 1.78 * m.size;
    this.game.weapons?.targets.add(m);
    return m;
  }

  /** Dev and tests: a group `dist` m ahead of the player (`ang` rad to the left), or a car behind him. */
  debug(what: Kind | 'suv', dist = 14, ang = 0, n = 3) {
    this.readPlayer();
    const P = this.P;
    if (what === 'suv') return this.spawnSuv(true, dist);
    const a = P.yaw + ang, x = P.x + Math.sin(a) * dist, z = P.z + Math.cos(a) * dist;
    const e = this.graph.nearest(x, z, 40, this.walkOk) ?? this.graph.nearest(x, z, 60);
    // (nearest() measures its offset to the right.)
    return e && this.spawnGroup(what, e.edge, e.s, n, -e.lat);
  }

  // ---------------------------------------------------------------------------
  // What the player does to them.

  /** The player sounded the horn. */
  honk(x: number, z: number) {
    for (const g of this.groups) {
      const b = this.lead(g);
      if (!b || Math.hypot(b.x - x, b.z - z) > 24) continue;
      g.hornT = 6;
      // They don't like it; the third blast is an insult.
      if (++g.horns >= 3 && (g.mode === 'roam' || g.mode === 'loiter')) this.provoke(g, 2);
      else if (g.horns === 2) this.bark(g, b);
    }
  }

  /** Goes for the player after a warning of `warn` seconds. */
  private provoke(g: Group, warn: number, provoked = true) {
    if (this.quiet || g.mode === 'flee' || g.after === 1) return;
    g.after = 1;
    g.ped = null;
    g.rival = null;
    g.mode = 'warn';
    g.t = warn;
    g.provoked = provoked;
    g.clear = 0;
    g.horns = 0;
    this.stats.warnings++;
    this.game.audio.menace();
    const b = this.lead(g);
    if (b) {
      this.bark(g, b, true);
      this.scare(b.x, b.z, 8);
    }
    this.game.hud.toast(g.kind === 'posh' ? 'Gangsters are drawing on you: drive off!' : 'Goondas are coming for you: drive off!', 2.4);
    if (!provoked) this.unprovoked = UNPROVOKED_GAP;
  }

  private lead(g: Group): Man | null {
    for (const m of g.men) if (m.down <= 0 && !m.out) return m;
    return null;
  }

  private bark(g: Group, m: Man, urgent = false) {
    if (g.shout > 0 && !urgent) return;
    g.shout = 4 + Math.random() * 3;
    if (Math.hypot(m.x - this.P.x, m.z - this.P.z) < 45) this.game.barks.say('fightShout', g.kind === 'posh' ? 'suv' : 'brawler', urgent, m.x, m.z);
  }

  /** One of them was hurt by the player: the rest go for him (a moment to take it in first). */
  private angered(g: Group) {
    if (g.after === 1 && (g.mode === 'warn' || g.mode === 'attack')) return;
    if (this.quiet || !this.lead(g)) return;
    this.provoke(g, 1.4);
  }

  stepBoxes() {
    this.boxes.step();
  }

  /** The player's car hit one of theirs (or was rammed by it): it takes its share of the momentum. */
  hitBy(p: Body2, dvx: number, dvz: number): Share | null {
    const dv = Math.hypot(dvx, dvz);
    if (dv < 0.05) return null;
    for (const s of this.suvs) {
      const b = s.body;
      if ((!s.simId && !sweeps(p, b.mass)) || Math.abs(s.x - p.x) > 8 || Math.abs(s.z - p.z) > 8) continue;
      const h = satBoxes(p.x, p.z, p.yaw, p.hw + 0.3, p.hl + 0.3, s.x, s.z, s.yaw, b.hw, b.hl);
      if (!h || -(h.nx * dvx + h.nz * dvz) / dv < 0.2) continue;
      const sh = shareHit(p, s.x, s.z, s.yaw, b.hw, b.hl, b.mass, dvx, dvz), f = (-p.mass * (1 - sh.k)) / b.mass;
      const vx = dvx * f, vz = dvz * f;
      this.pushSuv(s, vx, vz, (b.mass * ((sh.cz - s.z) * vx - (sh.cx - s.x) * vz)) / inertiaOf(b.mass, b.hw, b.hl));
      s.lastHit = dv;
      if (dv > 1.2) {
        this.stats.suvRams++;
        s.ramCd = Math.max(s.ramCd, 2.4 + Math.random() * 1.2);
        this.damageSuv(s, Math.hypot(vx, vz) * 0.05);
        if (s.mode === 'roam' && !this.quiet) this.suvAfter(s);
      }
      return sh;
    }
    return null;
  }

  // ---------------------------------------------------------------------------
  // Each frame.

  private readPlayer() {
    const g = this.game, P = this.P, b = g.traffic.player;
    P.x = g.car.position.x;
    P.y = g.car.position.y + (g.car.car?.groundY ?? -0.5);
    P.z = g.car.position.z;
    P.yaw = g.carYaw;
    P.vx = b.vx;
    P.vz = b.vz;
    P.hw = b.hw;
    P.hl = b.hl;
    P.mass = b.mass;
    P.sp = Math.hypot(P.vx, P.vz);
  }

  update(dt: number) {
    dt = Math.min(dt, 0.1);
    this.time += dt;
    // The first frames draw everything at zero size (see the constructor).
    if (this.warm < 3) {
      this.warm++;
      return;
    }
    if (this.unseen) this.readySuv();
    this.readPlayer();
    this.hurtAge += dt;
    if (this.hurtAge > 35) this.hurt = 0;
    this.unprovoked -= dt;
    if (this.cry.t > 0 && (this.cry.t -= dt) <= 0 && Math.hypot(this.cry.x - this.P.x, this.cry.z - this.P.z) < 45) this.game.barks.say('fightScatter', 'ped', false, this.cry.x, this.cry.z);
    const density = this.game.settings.crowdDensity;
    const quiet = this.quiet;
    this.nextGroup -= dt;
    if (this.nextGroup <= 0) {
      const night = this.game.env.night > 0.4;
      const most = density <= 0.05 ? 0 : night || density > 1.2 ? 3 : 2;
      this.nextGroup = 3;
      if (!quiet && this.groups.length < most && this.trySpawnGroup()) this.nextGroup = 16 + Math.random() * 18;
    }
    this.nextSuv -= dt;
    if (this.nextSuv <= 0) {
      this.nextSuv = 5;
      if (!quiet && density > 0.05 && this.game.settings.trafficDensity > 0.05 && !this.suvs.some((s) => s.on) && this.spawnSuv(false)) this.nextSuv = 60 + Math.random() * 60;
    }

    for (let i = this.groups.length - 1; i >= 0; i--) if (!this.updateGroup(this.groups[i], dt, quiet)) this.groups.splice(i, 1);
    this.boxes.begin(dt);
    for (const s of this.suvs) {
      if (!s.on) continue;
      this.updateSuv(s, dt, quiet);
      if (s.simId) this.boxes.put(s.simId, s.x, s.y, s.z, s.yaw, s.body.vx, s.body.vz, s.kw);
    }
    this.boxes.end();
    this.render();
    this.mark();
    this.effects(dt);
  }

  /** Skulls overhead and dots on the radar. */
  private mark() {
    let k = 0;
    const put = (x: number, y: number, z: number, hot: boolean) => {
      const sp = this.marks[k], b = (this.blips[k] ??= { x: 0, z: 0, hot: false });
      b.x = x;
      b.z = z;
      b.hot = hot;
      k++;
      const e = this.game.crowd.eye, d = Math.hypot(x - e.x, z - e.z);
      sp.visible = d < 110;
      sp.material = this.markMats[hot ? 1 : 0];
      // About the same size on screen from 12 m on; a hostile one beats.
      sp.scale.setScalar((0.34 + Math.max(0, d - 12) * 0.022) * (hot ? 1.15 + 0.15 * Math.sin(this.time * 9) : 1));
      sp.position.set(x, y + sp.scale.y * 0.5, z);
    };
    for (const g of this.groups) {
      const b = this.lead(g);
      if (b && g.mode !== 'flee' && b.alpha > 0.5 && k < GROUPS) put(b.x, b.y + 2.05, b.z, g.after === 1);
    }
    for (const s of this.suvs) if (s.on && s.mode !== 'dead' && k < this.marks.length) put(s.x, s.y + 2.25, s.z, s.mode === 'chase' || s.mode === 'tail');
    this.blips.length = k;
    for (; k < this.marks.length; k++) this.marks[k].visible = false;
  }

  // ---------------------------------------------------------------------------
  // On foot.

  /** False when the group is gone. */
  private updateGroup(g: Group, dt: number, quiet: boolean) {
    const P = this.P;
    const b = this.lead(g);
    g.t -= dt;
    g.cool -= dt;
    g.shout -= dt;
    if (g.hornT > 0 && (g.hornT -= dt) <= 0) g.horns = 0;

    // How near the player is to the nearest of them.
    let near = Infinity, up = 0;
    for (const m of g.men) {
      near = Math.min(near, Math.hypot(m.x - P.x, m.z - P.z));
      if (m.down <= 0 && !m.out) up++;
    }
    if (quiet && g.after === 1) this.calm(g);
    if (b && g.mode !== 'flee') {
      // More than half of them down: the rest have had enough.
      if (up * 2 < g.men.length && g.mode === 'attack') this.scatter(g);
      else if (g.mode === 'roam' || g.mode === 'loiter' || g.mode === 'calm') this.mindPlayer(g, b, near, dt, quiet);
      else if (g.mode === 'warn' && g.t <= 0) {
        g.mode = 'attack';
        g.t = g.after === 1 ? 20 : 9;
      } else if (g.mode === 'attack') this.press(g, b, near, dt);
    }
    if (g.mode === 'calm' && g.t <= 0) {
      g.mode = 'roam';
      g.t = 8 + Math.random() * 10;
    } else if (g.mode === 'roam' && g.t <= 0) {
      g.mode = 'loiter';
      g.t = 8 + Math.random() * 12;
    } else if (g.mode === 'loiter' && g.t <= 0) {
      g.mode = 'roam';
      g.t = 14 + Math.random() * 16;
    }

    if (b && g.mode === 'roam') this.leadWalk(g, b, dt);
    for (let i = g.men.length - 1; i >= 0; i--) {
      const m = g.men[i];
      if (!this.updateMan(g, m, b, dt)) {
        g.men.splice(i, 1);
        this.game.weapons?.targets.delete(m);
      } else m.alive = m.down <= 0 && m.alpha > 0.3;
    }
    return g.men.length > 0;
  }

  /** Strolling or standing about: do they take against the player, a passer-by, the other gang? */
  private mindPlayer(g: Group, b: Man, near: number, dt: number, quiet: boolean) {
    const P = this.P;
    // Crawling along next to them, or parked in their faces.
    if (near < 9 && P.sp < 2.6) g.linger += dt;
    else g.linger = Math.max(0, g.linger - dt * 1.5);
    if (quiet || g.cool > 0) return;
    if (g.linger > 2.2 && g.linger - dt <= 2.2) this.bark(g, b);
    if (g.linger > 5) {
      g.linger = 0;
      this.provoke(g, 2.4);
      return;
    }
    if (near < 20 && !g.rolled && P.sp < 13) {
      g.rolled = true;
      // Now and then they simply don't like the look of him.
      if (this.unprovoked <= 0 && Math.random() < 0.3) {
        this.provoke(g, 2.8, false);
        return;
      }
    }
    // Someone to push around, while there's somebody to see it.
    if ((g.bully -= dt) > 0 || near > 75 || g.mode === 'calm') return;
    g.bully = 3;
    for (const o of this.groups) {
      const ob = o !== g && o.kind !== g.kind && (o.mode === 'roam' || o.mode === 'loiter') && this.lead(o);
      if (!ob || Math.hypot(ob.x - b.x, ob.z - b.z) > 26 || lineBlocked(b.x, b.z, ob.x, ob.z, this.solid)) continue;
      // The other gang, on their street.
      for (const [x, y] of [[g, o], [o, g]] as const) {
        x.after = 3;
        x.rival = y;
        x.mode = 'warn';
        x.t = 1.8 + Math.random() * 0.5;
      }
      this.bark(g, b, true);
      return;
    }
    let best: Ped | null = null, bd = 11 * 11;
    for (const p of this.game.crowd.peds) {
      if (p.removed || p.role !== 0 || p.down > 0 || p.stagger > 0 || p.home || p.chase > 0 || p.flee > 0 || p.fadeDir !== 0 || p.age !== 'adult' || p.fem || !fitToFight(p.hurt)) continue;
      const d2 = (p.x - b.x) ** 2 + (p.z - b.z) ** 2;
      if (d2 < bd && d2 > 1) {
        bd = d2;
        best = p;
      }
    }
    if (!best) return;
    g.after = 2;
    g.ped = best;
    g.mode = 'warn';
    g.t = 1.7;
    this.bark(g, b, near < 30);
    this.scare(b.x, b.z, 7, best);
  }

  /** In a row: is it over? */
  private press(g: Group, b: Man, near: number, dt: number) {
    if (g.after === 1) {
      g.clear = near > AWAY[g.kind] ? g.clear + dt : 0;
      if (g.clear > GIVE_UP || g.t <= 0) {
        this.bark(g, b);
        this.calm(g);
        return;
      }
      // Hit first, they whistle up the car.
      if (g.provoked && !g.backup && g.t < 13) {
        g.backup = true;
        if (Math.random() < 0.5 && !this.suvs.some((s) => s.on)) {
          const s = this.spawnSuv(false);
          if (s) this.suvAfter(s);
        }
      }
      this.bark(g, b);
    } else if (g.after === 2) {
      const p = g.ped;
      if (!p || p.removed || g.t <= 0 || Math.hypot(p.x - b.x, p.z - b.z) > 26) this.calm(g);
      else if (p.down > 0) g.t = Math.min(g.t, 1.2);
    } else if (g.after === 3) {
      if (!g.rival || !this.lead(g.rival) || g.rival.mode === 'flee' || g.t <= -6) this.calm(g);
    } else this.calm(g);
  }

  private calm(g: Group) {
    g.mode = 'calm';
    g.t = 3.5;
    g.after = 0;
    g.ped = null;
    g.rival = null;
    g.cool = 22;
    g.linger = 0;
    g.backup = false;
    g.bully = 18 + Math.random() * 20;
    // Pick up the footway from where they are now.
    const b = this.lead(g);
    const n = b && this.graph.nearest(b.x, b.z, 40, this.walkOk);
    if (n) {
      g.edge = n.edge;
      g.s = n.s;
      const side = n.lat <= 0 ? 1 : -1, sw = side > 0 ? n.edge.swL : n.edge.swR;
      g.lat = side * Math.max(0.4, Math.min(n.edge.halfW + (sw > 0 ? sw * 0.5 : -0.9), this.graph.walkway(n.edge, n.s, side as 1 | -1) - 0.6));
    }
  }

  private scatter(g: Group) {
    g.mode = 'flee';
    g.after = 0;
    g.t = 30;
    const b = this.lead(g);
    if (b) this.game.barks.say('fightScatter', 'brawler', false, b.x, b.z);
  }

  /** The boss's stroll along the footway; the others keep station on him. */
  private leadWalk(g: Group, b: Man, dt: number) {
    const gr = this.graph;
    const v = g.kind === 'posh' ? 1.0 : 1.15;
    const foot = onFoot(gr);
    if (!foot.ok(g.edge, g.s + g.dir * 6, g.lat) && foot.ok(g.edge, g.s, g.lat)) g.dir = -g.dir as 1 | -1;
    let rem = g.dir > 0 ? g.edge.len - g.s : g.s;
    if (rem < 1.5) {
      const node = g.dir > 0 ? g.edge.b : g.edge.a;
      let pick: Edge | null = null, n = 0;
      for (const id of gr.adj[node]) {
        const e = gr.edges[id];
        if (e === g.edge || !this.walkOk(e) || !foot.ok(e, e.a === node ? 6 : e.len - 6, Math.sign(g.lat) * g.dir * (e.a === node ? 1 : -1))) continue;
        if (Math.random() < 1 / ++n) pick = e;
      }
      if (pick) {
        const side = Math.sign(g.lat) * g.dir;
        g.dir = pick.a === node ? 1 : -1;
        g.edge = pick;
        g.s = g.dir > 0 ? 2 : pick.len - 2;
        const s2 = (side * g.dir || 1) as 1 | -1, sw = s2 > 0 ? pick.swL : pick.swR;
        g.lat = s2 * (pick.halfW + (sw > 0 ? sw * 0.5 : -0.9));
      } else g.dir = -g.dir as 1 | -1;
      rem = 5;
    }
    // Somewhere solid just ahead: step round it.
    if (g.avoidT > 0) g.avoidT -= dt;
    else {
      g.avoid = 0;
      const fx = Math.sin(b.yaw), fz = Math.cos(b.yaw);
      if (this.game.postNear(b.x + fx * 1.1, b.z + fz * 1.1, 0.35)) {
        g.avoid = (Math.random() < 0.5 ? 1 : -1) * 1.1;
        g.avoidT = 1.8;
      }
    }
    const s = clamp(g.s + g.dir * 1.6, 0, g.edge.len);
    const side = (g.lat >= 0 ? 1 : -1) as 1 | -1;
    const room = Math.max(0.3, gr.walkway(g.edge, s, side) - 0.5);
    const lat = clamp(g.lat + g.avoid, side > 0 ? 0.3 : -room, side > 0 ? room : -0.3);
    const t = gr.sample(g.edge, s, this.s0);
    const left = this.walkTo(b, t.x + t.dz * lat, t.z - t.dx * lat, v, dt);
    // Along the road by as much as he gets on; far behind (a detour), he catches up first.
    if (left < 3.2) g.s += g.dir * v * dt;
    if (left > 9) this.calm(g);
  }

  /** Moves a man, sliding along walls. */
  private step(m: Man, mx: number, mz: number) {
    const g = this.graph;
    if (!g.inBuilding(m.x + mx, m.z + mz) || g.inBuilding(m.x, m.z)) {
      m.x += mx;
      m.z += mz;
    } else if (!g.inBuilding(m.x + mx, m.z)) m.x += mx;
    else if (!g.inBuilding(m.x, m.z + mz)) m.z += mz;
  }

  private walkTo(m: Man, tx: number, tz: number, v: number, dt: number) {
    const dx = tx - m.x, dz = tz - m.z, d = Math.hypot(dx, dz);
    if (d < 0.05) return d;
    const l = Math.min(d, Math.min(v, d * 2.5 + 0.1) * dt);
    this.step(m, (dx / d) * l, (dz / d) * l);
    return d;
  }

  private updateMan(g: Group, m: Man, b: Man | null, dt: number) {
    const P = this.P;
    const dx = m.x - P.x, dz = m.z - P.z, dist = Math.hypot(dx, dz);
    if (dist > DESPAWN || (dist > 135 && this.hidden(m.x, m.y, m.z))) return false;
    m.alpha = Math.min(1, m.alpha + dt * 2.5);
    m.recoil = Math.max(0, m.recoil - dt * 6);
    this.ground(m, dt);
    if (m.down > 0) {
      this.fall(m, dt);
      if (m.out && m.landed) {
        // Out cold: lies there a while, then is gone (unseen if possible).
        m.lie += dt;
        if (m.lie > 9 && (m.lie > 26 || dist > 60 || this.hidden(m.x, m.y, m.z))) {
          m.alpha -= dt * 4;
          if (m.alpha <= 0) return false;
        }
      }
      return true;
    }
    if (m.stagger > 0) {
      m.stagger -= dt;
      this.step(m, m.vx * dt, m.vz * dt);
      const k = Math.max(0, 1 - dt * 3.5);
      m.vx *= k;
      m.vz *= k;
      m.phase -= dt * 9;
      m.atk = 0;
      m.ox = m.x;
      m.oz = m.z;
      m.mvx = m.mvz = m.gs = 0;
      return this.struckByCars(m, dist);
    }
    m.want = NaN;
    const armed = g.mode === 'warn' || g.mode === 'attack';
    m.drawn += clamp((armed ? 1 : 0) - m.drawn, -dt * 1.6, dt * 3);
    if (g.mode === 'attack') this.fight(g, m, dt);
    else if (g.mode === 'warn') {
      const t = this.target(g, m);
      if (t) m.want = Math.atan2(t.x - m.x, t.z - m.z);
      const p = g.after === 2 ? g.ped : null;
      if (p && !p.removed && p.role === 0) {
        // He stops, facing them.
        p.idle = Math.max(p.idle, 0.5);
        p.want = Math.atan2(m.x - p.x, m.z - p.z);
      }
    } else if (g.mode === 'flee') {
      const a = Math.atan2(dx, dz) + m.fx * 0.5;
      this.step(m, Math.sin(a) * 4.6 * dt, Math.cos(a) * 4.6 * dt);
      if (dist > 50 && this.hidden(m.x, m.y, m.z)) return false;
    } else if (g.mode === 'roam') {
      if (b && m !== b) {
        const c = Math.cos(b.yaw), s = Math.sin(b.yaw);
        const tx = b.x + c * m.fx + s * m.fz, tz = b.z - s * m.fx + c * m.fz;
        const d = Math.hypot(tx - m.x, tz - m.z);
        this.walkTo(m, tx, tz, d > 4 ? 3.4 : 1.7, dt);
      }
    } else if (b) {
      // Standing about: the boss faces the street, the others half round him, eyes on the player if he is close.
      if (m !== b) {
        const c = Math.cos(b.yaw), s = Math.sin(b.yaw), ux = m.fx * 1.15, uz = m.fz * 0.75;
        const d = this.walkTo(m, b.x + c * ux + s * uz, b.z - s * ux + c * uz, 1.6, dt);
        if (d < 0.4) m.want = b.yaw + m.fx * 0.45;
      } else {
        const t = this.graph.sample(g.edge, clamp(g.s, 0, g.edge.len), this.s0);
        if (Math.hypot(t.x - m.x, t.z - m.z) > 0.6) m.want = Math.atan2(t.x - m.x, t.z - m.z);
      }
      if (dist < 14 && g.linger > 0.6) m.want = Math.atan2(-dx, -dz);
    }
    // Not on top of each other.
    for (const o of g.men) {
      if (o === m || o.down > 0) continue;
      const ex = m.x - o.x, ez = m.z - o.z, d = Math.hypot(ex, ez);
      if (d < 0.7 && d > 0.01) this.step(m, (ex / d) * (0.7 - d) * dt * 4, (ez / d) * (0.7 - d) * dt * 4);
    }
    this.motion(m, dt);
    return this.struckByCars(m, dist);
  }

  /** Who a man is after: the nearest point of the player's car, the passer-by, one of the other gang. */
  private target(g: Group, m: Man): { x: number; z: number } | null {
    if (g.after === 1) return this.hull(m.x, m.z);
    if (g.after === 2) return g.ped;
    if (g.after === 3 && g.rival) {
      if (!m.foe || m.foe.down > 0 || m.foe.out || m.foe.g !== g.rival) {
        m.foe = null;
        let bd = Infinity;
        for (const o of g.rival.men) {
          if (o.down > 0 || o.out) continue;
          const d = Math.hypot(o.x - m.x, o.z - m.z);
          if (d < bd) {
            bd = d;
            m.foe = o;
          }
        }
      }
      return m.foe;
    }
    return null;
  }

  /** The point of the player's car nearest (x, z), how far, and which way it faces. */
  private hull(x: number, z: number) {
    const P = this.P, n = this.near;
    const s = Math.sin(P.yaw), c = Math.cos(P.yaw);
    const lx = (x - P.x) * c - (z - P.z) * s, lz = (x - P.x) * s + (z - P.z) * c;
    const cx = clamp(lx, -P.hw, P.hw), cz = clamp(lz, -P.hl, P.hl);
    n.x = P.x + cx * c + cz * s;
    n.z = P.z - cx * s + cz * c;
    n.d = Math.hypot(x - n.x, z - n.z);
    const u = 1 / Math.max(0.01, n.d);
    n.nx = (x - n.x) * u;
    n.nz = (z - n.z) * u;
    return n;
  }

  /** One man's part in a fight. */
  private fight(g: Group, m: Man, dt: number) {
    const t = this.target(g, m);
    if (!t) return;
    let tx = t.x, tz = t.z;
    let sx = 0, sz = 0; // where he stands to hit the car, out from its side
    if (g.after === 1 && !isGun(m.weapon)) {
      // Spread along the side of the car, each at his own spot.
      const P = this.P, s = Math.sin(P.yaw), c = Math.cos(P.yaw);
      const side = (m.x - P.x) * c - (m.z - P.z) * s >= 0 ? P.hw : -P.hw, at = P.hl * (0.9 - (1.8 * g.men.indexOf(m)) / Math.max(1, g.men.length - 1));
      tx = P.x + side * c + at * s;
      tz = P.z - side * s + at * c;
      const out = Math.sign(side) * (m.weapon === 1 ? 0.95 : 0.6);
      sx = tx + out * c;
      sz = tz - out * s;
    }
    const dx = tx - m.x, dz = tz - m.z, d = Math.hypot(dx, dz) || 0.01;
    m.want = Math.atan2(dx, dz);
    if (g.after === 2 && g.ped) {
      // Once he's on the ground they leave off, and stand over him.
      if (g.ped.down > 0 && m.atk <= 0) return;
      // Cornered, until the first blow; then he limps off as best he can.
      if (g.ped.role === 0 && g.ped.flee <= 0 && fitToFight(g.ped.hurt)) g.ped.idle = Math.max(g.ped.idle, 0.4);
    }
    if (isGun(m.weapon)) {
      // Guns keep their distance: close in when far or blocked, else stand and fire.
      const blocked = lineBlocked(m.x, m.z, tx, tz, this.solid, 1.5, 0.5, 0.8);
      if (d > (m.weapon === 3 ? 16 : 28) || blocked) {
        const v = d > 34 ? 4.2 : 2.6;
        this.step(m, (dx / d) * v * dt, (dz / d) * v * dt);
        m.want = NaN;
      }
      m.fire -= dt;
      if (m.held > 0) {
        m.held -= dt;
        const v = m.fx < 0 ? -1.6 : 1.6;
        this.step(m, (dz / d) * v * dt, (-dx / d) * v * dt);
      }
      if (m.fire <= 0 && m.drawn > 0.9 && !blocked && d < 60) {
        m.fire = (m.weapon === 3 ? 2.2 : g.after === 1 ? 0.75 : 1.1) + Math.random() * 0.8;
        this.pending.push(m);
      }
      return;
    }
    // Lathis and knives: run at them and lay in. In a mugging one does the hitting while the rest look on.
    if (g.after === 2 && m !== this.striker(g)) {
      if (d > 3.2) this.walkTo(m, tx, tz, 2, dt);
      return;
    }
    const reach = m.weapon === 1 ? 1.35 : 0.8;
    if (m.atk <= 0) {
      m.fire -= dt;
      // To his own place first; if something is in the way, from wherever he can reach.
      if (g.after === 1 && Math.hypot(sx - m.x, sz - m.z) > 0.35 && !(d < reach && m.fire < -1.5)) this.walkTo(m, sx, sz, d > 3 ? 5.3 : 3.6, dt);
      else if (d > reach) this.walkTo(m, tx - (dx / d) * reach * 0.8, tz - (dz / d) * reach * 0.8, d > 3 ? 5.3 : 3.6, dt);
      else if (m.fire <= 0) {
        m.atk = m.atkLen = m.weapon === 1 ? 0.72 : 0.5;
        m.atkHit = false;
      }
      return;
    }
    m.atk -= dt;
    if (!m.atkHit && m.atk < m.atkLen * 0.45) {
      m.atkHit = true;
      if (d < reach + 0.55) this.land(g, m, dx / d, dz / d);
    }
    if (m.atk <= 0) m.fire = 0.4 + Math.random() * 0.9;
  }

  /** The one who does the hitting when they set on somebody. */
  private striker(g: Group) {
    for (const m of g.men) if (m.down <= 0 && !m.out && !isGun(m.weapon)) return m;
    return null;
  }

  /** A lathi or knife blow lands. */
  private land(g: Group, m: Man, nx: number, nz: number) {
    if (g.after === 1) {
      const n = this.hull(m.x, m.z);
      this.stats.lathi++;
      this.sparksAt(n.x, m.y + 0.9, n.z, n.nx, n.nz, 5);
      this.hurtCar(m.weapon === 1 ? LATHI_DAMAGE : LATHI_DAMAGE * 0.6, n.x, n.z, m.weapon === 1 ? 2.2 : 1.2, m.weapon === 1);
      this.game.audio.crash(m.weapon === 1 ? 2.6 : 1.4);
    } else if (g.after === 2 && g.ped) {
      // The first blow sends him reeling, the next one drops him.
      if (!this.game.crowd.injure(g.ped, nx, nz, 'blow')) return;
      this.stats.pedHits++;
      this.game.audio.bodyThud(3);
      this.scare(m.x, m.z, 14, g.ped, true);
    } else if (m.foe) {
      this.stats.gangHits++;
      this.game.audio.bodyThud(3);
      this.strike(m.foe, nx, nz, m.foe.stagger > 0 || Math.random() < 0.35, false);
    }
  }

  /** Men whose turn it is to fire, once this frame's poses (and so their muzzles) are known. */
  private pending: Man[] = [];

  /** Ground height under a man (looked up a few times a second), kerbs included. */
  private ground(m: Man, dt: number) {
    if ((m.groundT -= dt) <= 0) {
      m.groundT = 0.16 + Math.random() * 0.08;
      this.atY = m.gy;
      const n = this.graph.nearest(m.x, m.z, 16, this.level);
      if (n) {
        const t = this.graph.sample(n.edge, n.s, this.s0);
        const sw = n.lat <= 0 ? n.edge.swL : n.edge.swR;
        const road = t.y + 0.03 + (sw > 0 && Math.abs(n.lat) > n.edge.halfW + 0.05 ? 0.15 : 0);
        // Raised medians and steps: what's really there, unless that is a car roof or a hole.
        const down = this.game.sim.raycast(m.x, road + 1.3, m.z, 0, -1, 0, 2);
        const top = road + 1.3 - down;
        m.gy = down >= 0 && Math.abs(top - road) < 0.45 ? top : road;
      }
    }
    m.y += (m.gy - m.y) * Math.min(1, dt * 12);
  }

  /** Speed, gait and heading from how he really moved (as Crowd.motion). */
  private motion(m: Man, dt: number) {
    const vx = (m.x - m.ox) / Math.max(dt, 1e-3), vz = (m.z - m.oz) / Math.max(dt, 1e-3);
    m.ox = m.x;
    m.oz = m.z;
    const k = Math.min(1, dt * 9);
    if (vx * vx + vz * vz < 225) {
      m.mvx += (vx - m.mvx) * k;
      m.mvz += (vz - m.mvz) * k;
    }
    m.gs = Math.hypot(m.mvx, m.mvz);
    m.gait += (runBlend(m.gs) - m.gait) * Math.min(1, dt * 4);
    m.phase += phaseRate(m.gs, LEG * m.size, 1, m.gait, m.size) * dt;
    const want = m.want === m.want ? m.want : m.gs > 0.35 ? Math.atan2(m.mvx, m.mvz) : NaN;
    if (want === want) {
      const lim = dt * (m.gait > 0.5 || m.drawn > 0.3 ? 7 : 3.4);
      m.yaw += clamp(wrap(want - m.yaw) * Math.min(1, dt * 7), -lim, lim);
    }
  }

  /** Run into by the player, the traffic or their own driver: shoved, or thrown. Always true (he is still here). */
  private struckByCars(m: Man, dist: number) {
    const P = this.P;
    if (dist < P.hl + 1.5) {
      const h = this.hull(m.x, m.z);
      const s = Math.sin(P.yaw), c = Math.cos(P.yaw);
      const inside = h.d < 0.05;
      if (h.d < 0.32) {
        const dx = m.x - P.x, dz = m.z - P.z, l = Math.hypot(dx, dz) || 1;
        const vn = (P.vx * dx + P.vz * dz) / l;
        if (vn > 2.2) {
          const J2 = vn / (1 / P.mass + 1 / MAN_KG);
          const e = this.game.traffic.events;
          e.carImpulse((-J2 * dx) / l, (-J2 * dz) / l, m.x, m.z, J2 / P.mass);
          this.bowl(m, P.vx, P.vz, vn, true);
          this.angered(m.g);
          return true;
        }
        // Walking pace: he's pushed aside.
        const lx = dx * c - dz * s, side = lx >= 0 ? 1 : -1, push = P.hw + 0.32 - Math.abs(lx);
        if (inside || push > 0) this.step(m, c * side * push * 0.3, -s * side * push * 0.3);
      }
    }
    for (const a of this.game.traffic.agents) {
      const dx = m.x - a.x, dz = m.z - a.z;
      if (dx * dx + dz * dz > 49 || a.gone) continue;
      const s = Math.sin(a.yaw), c = Math.cos(a.yaw);
      const lx = dx * c - dz * s, lz = dx * s + dz * c;
      if (Math.abs(lx) > a.half[0] + 0.2 || Math.abs(lz) > a.half[2] + 0.2) continue;
      const v = a.knock > 0 ? Math.hypot(a.kvx, a.kvz) : a.speed;
      if (v > 2.8) {
        if (a.knock > 0) this.bowl(m, a.kvx, a.kvz, v, false);
        else this.bowl(m, s * v, c * v, v, false);
        return true;
      }
      const side = lx >= 0 ? 1 : -1;
      this.step(m, c * side * 0.05, -s * side * 0.05);
    }
    for (const u of this.suvs) {
      if (!u.on || u.v < 3) continue;
      const dx = m.x - u.x, dz = m.z - u.z;
      const s = Math.sin(u.yaw), c = Math.cos(u.yaw);
      const lx = dx * c - dz * s, lz = dx * s + dz * c;
      // Their own driver swerves round them: they step aside.
      if (Math.abs(lx) < u.body.hw + 0.6 && lz > 0 && lz < u.body.hl + 4) this.step(m, c * (lx >= 0 ? 0.12 : -0.12), -s * (lx >= 0 ? 0.12 : -0.12));
    }
    return true;
  }

  /** Thrown by a car moving at (vx, vz), closing at vn m/s. */
  private bowl(m: Man, vx: number, vz: number, vn: number, byPlayer: boolean) {
    const sp = Math.hypot(vx, vz) || 1;
    if (vn < 4) {
      m.vx = (vx / sp) * vn;
      m.vz = (vz / sp) * vn;
      m.stagger = 0.7 + vn * 0.1;
      return;
    }
    this.fell(m, vx / sp, vz / sp, vn * 0.9, 1 + vn * 0.16, Math.min(11, vn * 0.6), vn > 7, byPlayer);
  }

  /** Hit by a round or a blow along (nx, nz). */
  private strike(m: Man, nx: number, nz: number, solid: boolean, byPlayer: boolean) {
    if (m.down > 0) return;
    if (!solid) {
      m.vx = nx * 1.8;
      m.vz = nz * 1.8;
      m.stagger = 0.65;
      return;
    }
    this.fell(m, nx, nz, 1.6 + Math.random() * 1.2, 0.6, 3.5 + Math.random() * 1.5, Math.random() < 0.7, byPlayer);
  }

  /** Off his feet along (ux, uz). `out`: he won't be getting up. */
  private fell(m: Man, ux: number, uz: number, hv: number, vy: number, spin: number, out: boolean, byPlayer: boolean) {
    const hostile = m.g.after === 1 && (m.g.mode === 'attack' || m.g.mode === 'warn');
    m.vx = ux * hv;
    m.vz = uz * hv;
    m.vy = vy;
    m.hipY = m.y + HIP * m.size;
    m.ori.setFromAxisAngle(this.up, m.yaw);
    m.w.set(uz, (Math.random() - 0.5) * 2.5, -ux);
    m.w.x *= spin;
    m.w.z *= spin;
    const r = (a: number, b: number) => a + Math.random() * (b - a), s = m.sprawl;
    s[J.hipL] = r(-0.7, 0.05);
    s[J.hipR] = r(-0.6, 0.05);
    s[J.kneeL] = r(0.05, 1.3);
    s[J.kneeR] = r(0.05, 0.6);
    s[J.lsL] = r(0.05, 0.45);
    s[J.lsR] = r(0.05, 0.45);
    s[J.shL] = Math.random() < 0.5 ? r(-3, -2.6) : r(-0.2, 0.3);
    s[J.shR] = Math.random() < 0.5 ? r(-3, -2.6) : r(-0.2, 0.3);
    s[J.asL] = r(0.2, 1.2);
    s[J.asR] = r(0.2, 1.2);
    s[J.elL] = r(-1.1, -0.05);
    s[J.elR] = r(-1.1, -0.05);
    s[J.headY] = r(-0.8, 0.8);
    s[J.headP] = r(-0.2, 0.3);
    m.landed = false;
    m.stagger = 0;
    m.atk = 0;
    m.down = 5 + Math.random() * 3 + GETUP;
    m.out ||= out;
    this.stats.knocked++;
    if (byPlayer && hostile && !m.rewarded) {
      m.rewarded = true;
      this.pay('Gangster down', REWARD);
    }
  }

  private pay(what: string, n: number) {
    const d = this.game.save.data;
    d.coins += n;
    d.stats.earned += n;
    this.game.save.touch();
    this.game.hud.toast(`${what}  +₹${n}`, 1.8);
  }

  /** Through the air, sliding, lying, and (unless out cold) back up. */
  private fall(m: Man, dt: number) {
    m.down -= dt;
    if (m.out) m.down = Math.max(m.down, GETUP + 1);
    const u = this.v2.set(0, 1, 0).applyQuaternion(m.ori);
    const rest = m.y + 0.15 + (HIP - 0.15) * Math.abs(u.y) * m.size;
    const sp = Math.hypot(m.vx, m.vz);
    if (m.down < GETUP && (!m.landed || sp > 0.15 || m.vy !== 0)) m.down = GETUP;
    if (m.down < GETUP) {
      const t = 1 - m.down / GETUP;
      m.ori.slerp(this.q2.setFromAxisAngle(this.up, m.yaw), Math.min(1, dt * (t < 0.5 ? 5 : 8)));
      const kneel = m.y + 0.5 * m.size, stand = m.y + HIP * m.size;
      m.hipY += ((t < 0.5 ? kneel : kneel + (stand - kneel) * Math.min(1, (t - 0.5) / 0.4)) - m.hipY) * Math.min(1, dt * 6);
      if (m.down <= 0) {
        m.down = 0;
        m.vx = m.vy = m.vz = 0;
        m.ox = m.x;
        m.oz = m.z;
        m.fire = 1.2 + Math.random();
      }
      return;
    }
    const nx = m.x + m.vx * dt, nz = m.z + m.vz * dt;
    if (this.graph.inBuilding(nx, nz) && !this.graph.inBuilding(m.x, m.z)) {
      m.vx *= -0.15;
      m.vz *= -0.15;
      m.w.multiplyScalar(0.4);
    } else {
      m.x = nx;
      m.z = nz;
    }
    if (m.vy > 0 || m.hipY > rest + 0.02) {
      m.vy -= G * dt;
      m.hipY += m.vy * dt;
      const wl = m.w.length();
      if (wl > 1e-3) m.ori.premultiply(this.q2.setFromAxisAngle(this.v3.copy(m.w).divideScalar(wl), wl * dt));
      if (m.hipY <= rest) {
        m.hipY = rest;
        const hit = -m.vy;
        if (hit > 1.5 && Math.hypot(m.x - this.P.x, m.z - this.P.z) < 40) this.game.audio.bodyThud(hit);
        m.vy = hit > 3 ? hit * 0.22 : 0;
        m.vx *= 0.8;
        m.vz *= 0.8;
        m.w.multiplyScalar(0.35);
        m.landed = true;
      }
      return;
    }
    m.hipY = rest;
    m.vy = 0;
    m.landed = true;
    const nv = Math.max(0, sp - 0.65 * G * dt);
    if (sp > 1e-4) {
      m.vx *= nv / sp;
      m.vz *= nv / sp;
    }
    // Settle flat on his back or front.
    const faceUp = this.v3.set(0, 0, 1).applyQuaternion(m.ori).y >= 0;
    this.vY.set(u.x, 0, u.z);
    if (this.vY.lengthSq() < 1e-4) this.vY.set(0, 0, 1);
    this.vY.normalize();
    this.vZ.set(0, faceUp ? 1 : -1, 0);
    this.vX.crossVectors(this.vY, this.vZ);
    this.mR.makeBasis(this.vX, this.vY, this.vZ);
    m.ori.slerp(this.q2.setFromRotationMatrix(this.mR), Math.min(1, dt * 7));
    m.w.multiplyScalar(Math.max(0, 1 - dt * 8));
    if (Math.hypot(u.x, u.z) > 0.2) m.yaw = faceUp ? Math.atan2(-u.x, -u.z) : Math.atan2(u.x, u.z);
  }

  /** Passers-by within r of trouble at (x, z) run from it; if someone was `hurt`, one of them shouts. */
  private scare(x: number, z: number, r: number, not: Ped | null = null, hurt = false) {
    for (const p of this.game.crowd.peds) {
      const dx = p.x - x, dz = p.z - z;
      if (p === not || dx * dx + dz * dz > r * r || p.removed || p.role !== 0 || p.down > 0 || p.stagger > 0 || p.home || p.chase > 0 || p.fadeDir !== 0 || p.flee > 0.5) continue;
      if (p.crossing) {
        p.hurry = true;
        continue;
      }
      const a = Math.atan2(dx, dz) + (Math.random() - 0.5) * 1.2;
      p.fleeX = Math.sin(a);
      p.fleeZ = Math.cos(a);
      p.flee = 2.2 + Math.random() * 2.5;
      p.speed = p.age === 'old' ? 2.2 : p.age === 'child' ? 3.8 : 3.6 + Math.random() * 1.6;
      if (hurt && fitToFight(p.hurt)) {
        // (Once the one who was hit has had his say.)
        this.cry.t = 2.8;
        this.cry.x = p.x;
        this.cry.z = p.z;
      }
    }
    this.game.crowd.honk(x, z);
  }

  // ---------------------------------------------------------------------------
  // Shooting.

  /**
   * Whether a shot from `o` towards `t` may be fired: never with a child near the line, all the way out,
   * nor with one of his own men in it; and at a passer-by (`ped`), with nobody else in front of him.
   */
  private clearShot(o: THREE.Vector3, t: THREE.Vector3, ped: Ped | null, g: Group | null, own: GunTarget) {
    const dx = t.x - o.x, dz = t.z - o.z, l = Math.hypot(dx, dz) || 1, ux = dx / l, uz = dz / l;
    for (const p of this.game.crowd.peds) {
      if (p === ped || p.removed) continue;
      const x = p.x - o.x, z = p.z - o.z, f = x * ux + z * uz, child = p.age === 'child';
      if (f < 0 || f > (child ? 60 : ped ? l : 0)) continue;
      if (Math.abs(x * uz - z * ux) < (child ? 0.6 + f * 0.012 : 0.42) && (child || p.down <= 0)) return false;
    }
    if (g)
      for (const m of g.men) {
        const x = m.x - o.x, z = m.z - o.z, f = x * ux + z * uz;
        if (m !== own && m.down <= 0 && f > 0 && f < l && Math.abs(x * uz - z * ux) < 0.4) return false;
      }
    return true;
  }

  /**
   * One shot from `o` at the player (1), a passer-by (2) or a rival (3): a real round (see
   * Weapons.shotAt), so whatever is in the way takes it. Aim is poor, worse at range and at speed:
   * against the player about half miss and pass close by. False if he held his fire (see clearShot).
   */
  private shoot(o: THREE.Vector3, after: 1 | 2 | 3, ped: Ped | null, foe: Man | null, moving: boolean, from: Man | Suv) {
    const P = this.P, guns = this.game.weapons, t = this.v;
    if (!guns) return false;
    if (after === 1) {
      const n = this.hull(o.x, o.z);
      const on = Math.random() < clamp(0.6 - n.d / 80 - P.sp / 100 - (moving ? 0.06 : 0), 0.12, 0.55);
      // Somewhere along the side facing him; a miss goes past an end, or over.
      const along = on ? (Math.random() - 0.5) * 1.4 : (Math.random() < 0.5 ? 1 : -1) * (P.hl + 0.6 + Math.random());
      t.set(n.x + n.nz * along, P.y + 0.5 + Math.random() * (on ? 0.5 : 1.6), n.z - n.nx * along);
    } else {
      const m = after === 2 ? ped : foe;
      if (!m) return false;
      const off = Math.random() < 0.55 ? 0 : (Math.random() < 0.5 ? 1 : -1) * (0.6 + Math.random() * 0.6), dx = m.x - o.x, dz = m.z - o.z, l = Math.hypot(dx, dz) || 1;
      t.set(m.x + (dz / l) * off, m.y + 1.05 + (Math.random() - 0.5) * 0.4, m.z - (dx / l) * off);
    }
    const own = 'target' in from ? from.target : from, side = 'target' in from ? null : from.g;
    if (!this.clearShot(o, t, after === 2 ? ped : null, side, own)) return false;
    this.stats.shots++;
    this.shooter = side;
    const crowd = this.game.crowd;
    crowd.gangFire = true;
    const h = guns.shotAt(o.x, o.y, o.z, t.x, t.y, t.z, 0.006, own, 0.5);
    this.shooter = null;
    crowd.gangFire = false;
    if (h.kind === 'player') {
      this.stats.shotsOnPlayer++;
      this.hurtCar(BULLET_DAMAGE, h.x, h.z, 0.9, false);
      if (carById(this.game.save.data.current).armour) this.sparksAt(h.x, h.y, h.z, h.nx, h.nz, 7);
      else this.redEdge(h.nx, h.nz);
      this.game.audio.furnitureHit('lamp', 2.5, false);
    } else if (h.kind === 'ped') this.stats.pedHits++;
    this.scare(o.x, o.z, 16, ped, h.kind === 'ped');
    return true;
  }

  /** Damage to the player's car at (x, z), up to the cap for one row. Armour takes none: bullets and sticks bounce off. */
  private hurtCar(k: number, x: number, z: number, dent: number, shake: boolean) {
    const g = this.game, P = this.P, d = g.save.data;
    this.hurtAge = 0;
    const s = Math.sin(P.yaw), c = Math.cos(P.yaw), dx = x - P.x, dz = z - P.z;
    this.local.set(dx * c - dz * s, 0.25, dx * s + dz * c);
    const def = carById(d.current);
    if (shake && !def.armour) g.car.dent(this.local, dent);
    g.rig.shake = Math.max(g.rig.shake, shake ? 0.12 : 0.05);
    g.haptics.impact(dent);
    if (def.armour) return;
    const take = Math.min(DAMAGE_CAP - this.hurt, k / (0.5 + def.stats.toughness * 0.1));
    if (take <= 0) return;
    this.hurt += take;
    this.stats.damage += take;
    const own = d.owned[d.current];
    own.damage = Math.min(1, own.damage + take);
    g.save.touch();
  }

  private redEdge(dx: number, dz: number) {
    const f = this.v3;
    this.game.camera.getWorldDirection(f);
    const l = Math.hypot(f.x, f.z) || 1, ahead = (dx * f.x + dz * f.z) / l, left = (dx * f.z - dz * f.x) / l;
    const to = Math.abs(left) > Math.abs(ahead) ? (left > 0 ? 'right' : 'left') : ahead > 0 ? 'bottom' : 'top';
    this.edgeEl.style.background = `linear-gradient(to ${to}, rgba(190,20,12,.4), transparent 15%)`;
    this.edgeA = 1;
  }

  private sparksAt(x: number, y: number, z: number, nx: number, nz: number, n: number) {
    for (let k = 0; k < n; k++) {
      const i = this.spNext, b = i * 7, s = this.sp, v = 2.5 + Math.random() * 6;
      this.spNext = (i + 1) % SPARKS;
      s[b] = x;
      s[b + 1] = y;
      s[b + 2] = z;
      s[b + 3] = (nx + (Math.random() - 0.5) * 1.5) * v;
      s[b + 4] = (0.2 + Math.random() * 0.9) * v;
      s[b + 5] = (nz + (Math.random() - 0.5) * 1.5) * v;
      s[b + 6] = 0.15 + Math.random() * 0.22;
    }
    this.fxLive = true;
  }

  // ---------------------------------------------------------------------------
  // The black car.

  private spawnSuv(force: boolean, dist = 26): Suv | null {
    if (!this.suvs.length || this.unseen) {
      // Wanted already: built now, and it comes a few seconds later (at once for a test).
      if (force) this.readySuv(true);
      else this.makeSuvs();
      if (!force) return null;
    }
    const s = this.suvs.find((q) => !q.on);
    if (!s) return null;
    const P = this.P, g = this.graph;
    for (let k = 0; k < (force ? 40 : 8); k++) {
      const a = force ? P.yaw + Math.PI + (Math.random() - 0.5) * (0.3 + k * 0.15) : Math.random() * 6.28;
      const r = force ? dist + (k * dist) / 40 : 85 + Math.random() * 75;
      this.atY = P.y;
      const n = g.nearest(P.x + Math.sin(a) * r, P.z + Math.cos(a) * r, 25, this.carOk);
      if (!n || (force && !this.level(n.edge))) continue;
      const t = g.sample(n.edge, n.s, this.s0);
      const d = Math.hypot(t.x - P.x, t.z - P.z);
      if (d < (force ? dist * 0.6 : 75) || (!force && !this.hidden(t.x, t.y, t.z, 3))) continue;
      if (this.game.traffic.agents.some((q) => Math.hypot(q.x - t.x, q.z - t.z) < 7) && k < 30) continue;
      // Facing the way to the player.
      const way = g.route(t.x, t.z, P.x, P.z);
      let hx = P.x - t.x, hz = P.z - t.z;
      if (way) for (let i = 2; i < way.length; i += 2) if (Math.hypot(way[i] - way[0], way[i + 1] - way[1]) > 3) {
        hx = way[i] - way[0];
        hz = way[i + 1] - way[1];
        break;
      }
      const fwd = n.edge.oneway ? 1 : t.dx * hx + t.dz * hz >= 0 ? 1 : -1;
      const off = n.edge.oneway ? 0 : Math.min(1.8, n.edge.halfW * 0.4);
      s.on = true;
      s.mode = 'roam';
      s.t = 70 + Math.random() * 40;
      s.x = t.x + t.dz * fwd * off;
      s.z = t.z - t.dx * fwd * off;
      s.y = s.gy = t.y;
      s.yaw = Math.atan2(t.dx * fwd, t.dz * fwd);
      s.v = 9;
      s.health = 1;
      s.barge = 0;
      s.bargeCd = 4 + Math.random() * 5;
      s.kx = s.kz = s.kw = s.reverse = s.stuck = s.roads = s.ramCd = s.lateral = s.offX = s.lean = s.smoke = s.pitch = s.hidden = 0;
      s.route = null;
      s.routeT = 0;
      s.rolled = false;
      s.root.visible = true;
      s.root.scale.setScalar(1);
      if (!this.game.traffic.others.includes(s.body)) this.game.traffic.others.push(s.body);
      this.game.weapons?.targets.add(s.target);
      return s;
    }
    return null;
  }

  private park(s: Suv) {
    this.game.weapons?.targets.delete(s.target);
    s.on = false;
    s.root.visible = false;
    if (s.simId) {
      this.game.sim.removeNpc(s.simId);
      s.simId = 0;
    }
    const o = this.game.traffic.others, i = o.indexOf(s.body);
    if (i >= 0) o.splice(i, 1);
  }

  /** Its men have seen the player: a warning (horn, lamps, on his tail), then the chase. */
  private suvAfter(s: Suv) {
    if (s.mode !== 'roam') return;
    s.mode = 'tail';
    s.t = 3;
    s.horn = 0;
    this.stats.warnings++;
    this.game.hud.toast('A black Fortuner is after you: lose it!', 2.6);
    this.game.barks.say('fightShout', 'suv', true, s.x, s.z);
  }

  /** `own`: its own bad driving (a wall, other traffic), which it doesn't hold against the player or die of. */
  private damageSuv(s: Suv, k: number, own = false) {
    if (s.mode === 'dead') return;
    if (own) {
      s.health = Math.min(s.health, Math.max(0.2, s.health - k));
      return;
    }
    s.health -= k;
    if (s.health > 0) {
      if (s.mode === 'roam' && !this.quiet) this.suvAfter(s);
      return;
    }
    s.mode = 'dead';
    s.t = 0;
    this.pay('Gang car stopped', REWARD_SUV);
  }

  /** A velocity change and spin: along its heading it's its own speed, across it a slide. */
  private pushSuv(s: Suv, dvx: number, dvz: number, spin: number) {
    const fx = Math.sin(s.yaw), fz = Math.cos(s.yaw), f = dvx * fx + dvz * fz, side = dvx * fz - dvz * fx;
    s.v = clamp(s.v + f, -14, 32);
    s.kx += fz * side;
    s.kz -= fx * side;
    s.kw = clamp(s.kw + spin, -3, 3);
  }

  private updateSuv(s: Suv, dt: number, quiet: boolean) {
    const P = this.P, g = this.graph, tr = this.game.traffic;
    const dx = P.x - s.x, dz = P.z - s.z, dist = Math.hypot(dx, dz);
    s.t -= dt;
    s.ramCd -= dt;
    s.roads -= dt;
    // Gone once far off or out of sight for good.
    s.hidden = dist > 60 && this.hidden(s.x, s.y, s.z, 3) ? s.hidden + dt : 0;
    const done = s.mode === 'leave' || s.mode === 'dead' || s.stuck > 5 || s.t < -30;
    if (dist > 260 || (dist > 170 && s.hidden > 0) || (done && s.hidden > 1)) {
      this.park(s);
      return;
    }
    const hunting = s.mode === 'tail' || s.mode === 'chase';
    if (hunting && quiet) s.mode = 'leave';
    if (s.mode === 'roam') {
      if (!s.rolled && dist < 42 && !quiet) {
        s.rolled = true;
        if (this.unprovoked <= 0 && Math.random() < 0.25) {
          this.unprovoked = UNPROVOKED_GAP;
          this.suvAfter(s);
        }
      }
      if (s.t <= 0) s.mode = 'leave';
    } else if (s.mode === 'tail') {
      // On his bumper, horn and lamps going.
      if ((s.horn -= dt) <= 0 && dist < 80) {
        s.horn = 1.1;
        this.game.city.honk('suv', s.x, s.z, 3);
      }
      if (s.t <= 0 && dist < 60) {
        s.mode = 'chase';
        s.t = CHASE_MAX;
      } else if (s.t < -25) s.mode = 'leave';
    } else if (s.mode === 'chase' && (s.t <= 0 || dist > CHASE_LOST)) {
      s.mode = 'leave';
      this.game.hud.toast('You lost them', 1.8);
    }

    // Where to steer for: straight at him when there's a clear run, else along the roads.
    const chase = s.mode === 'tail' || s.mode === 'chase';
    const fx = Math.sin(s.yaw), fz = Math.cos(s.yaw);
    let tx = s.x + fx * 10, tz = s.z + fz * 10, vmax = 15;
    const direct = chase && dist < 45 && Math.abs(P.y - s.y) < 2.5 && s.roads <= 0 && this.clearRun(s.x, s.z, P.x, P.z, dist);
    if (s.mode === 'dead') vmax = 0;
    else if (direct) {
      // Ramming: at him, leading a little. Between rams: a car's length back and to one side, for the gunmen.
      const lead = clamp(dist / 25, 0, 0.8), pf = Math.sin(P.yaw), pc = Math.cos(P.yaw);
      const ram = s.mode === 'chase' && s.ramCd <= 0;
      const back = ram ? 0 : 7.5, side = ram ? 0 : this.roomBeside(s, pf, pc);
      tx = P.x + P.vx * lead - pf * back + pc * side;
      tz = P.z + P.vz * lead - pc * back - pf * side;
      const gap = Math.hypot(tx - s.x, tz - s.z);
      vmax = ram ? clamp(P.sp + Math.min(3.6, 1.2 + gap * 0.3), 5, 27) : clamp(P.sp + (gap - 2) * 0.7, 0, 26);
      s.routeT = Math.min(s.routeT, 0.5);
    } else {
      if ((s.routeT -= dt) <= 0) this.plan(s, chase);
      const r = s.route;
      let bend = 0;
      if (r) {
        const w = this.way, look = 5 + Math.max(0, s.v) * 0.4;
        this.ahead(s, r, look, w);
        // On the left of the road, but no closer to the wall than it can take.
        const off = Math.min(1.9, s.halfW * 0.38);
        tx = w.x + w.dz * off;
        tz = w.z - w.dx * off;
        const ux = w.dx, uz = w.dz;
        // Slow for the corner coming up.
        this.ahead(s, r, 8 + Math.max(0, s.v) * 1.3, w);
        bend = Math.acos(clamp(ux * w.dx + uz * w.dz, -1, 1));
        if (w.end && Math.hypot(w.x - s.x, w.z - s.z) < 12) s.routeT = Math.min(s.routeT, 0.2);
      }
      vmax = chase ? clamp(P.sp + 8, 14, 27) : 16;
      if (s.halfW < 3.2) vmax = Math.min(vmax, chase ? 18 : 11);
      vmax = Math.min(vmax, 6.5 + 22 * Math.max(0, 1 - bend / 1.1));
    }

    // Traffic in the way: round it if there's room, through it if there isn't.
    s.offT -= dt;
    s.bargeCd -= dt;
    s.barge -= dt;
    if (s.barge > 0) vmax = Math.max(vmax, Math.min(s.v + 4, 17));
    if (s.offT <= 0 && s.mode !== 'dead') {
      s.offT = 0.12;
      s.lateral = this.dodge(s, fx, fz, direct);
    }
    const c1 = Math.cos(s.yaw), s1 = Math.sin(s.yaw);
    const aim = wrap(Math.atan2(tx + c1 * s.lateral - s.x, tz - s1 * s.lateral - s.z) - s.yaw);
    vmax = Math.min(vmax, 5 + 24 * Math.max(0, 1 - Math.abs(aim) / 1.1));
    // Facing the wrong way in a narrow street: back round (the wheels the other way) and go again.
    if (Math.abs(aim) > 2 && s.v > 0 && s.reverse <= 0 && s.mode !== 'dead' && s.roads < 1) {
      s.reverse = 1.4;
      s.roads = 2.4;
    }

    if (s.reverse > 0) {
      s.reverse -= dt;
      s.v += clamp(-4 - s.v, -14 * dt, 9 * dt);
    } else {
      const acc = s.v < vmax ? 5.5 : 9;
      s.v += clamp(vmax - s.v, -acc * dt, acc * dt);
      if (vmax > 2 && Math.abs(s.v) < 0.7 && s.mode !== 'dead') s.stuck += dt;
      else s.stuck = Math.max(0, s.stuck - dt * 0.5);
      if (s.stuck > 1.2 && s.stuck - dt <= 1.2) {
        s.reverse = 1.3;
        s.routeT = 0;
      }
    }
    // Steering: a 5.8 m circle at best, and no more than the tyres hold.
    const lim = Math.min(Math.abs(s.v) / 5.8, 8 / Math.max(3, Math.abs(s.v)));
    const turn = clamp(aim * 2.6, -lim, lim);
    s.yaw += (turn + s.kw) * dt;
    const damp = Math.max(0, 1 - dt * 2.6);
    s.kx *= damp;
    s.kz *= damp;
    s.kw *= damp;
    const vx = Math.sin(s.yaw) * s.v + s.kx, vz = Math.cos(s.yaw) * s.v + s.kz;
    const nx = s.x + vx * dt, nz = s.z + vz * dt;
    // Walls: the four corners and the nose.
    if (this.wall(nx, nz, s.yaw, s.body) && !this.wall(s.x, s.z, s.yaw, s.body)) {
      if (Math.abs(s.v) > 4 && dist < 70) {
        this.game.audio.crash(Math.min(5, Math.abs(s.v) * 0.4));
        this.damageSuv(s, 0.02, true);
      }
      if (s.v > 0) s.reverse = 0.9;
      s.roads = 2.5;
      s.routeT = 0;
      s.v *= -0.2;
      s.kx *= -0.3;
      s.kz *= -0.3;
    } else {
      s.x = nx;
      s.z = nz;
    }
    s.body.vx = Math.sin(s.yaw) * s.v + s.kx;
    s.body.vz = Math.cos(s.yaw) * s.v + s.kz;

    // The road under it.
    if ((s.groundT -= dt) <= 0) {
      s.groundT = 0.1;
      this.atY = s.gy;
      const n = g.nearest(s.x, s.z, 18, this.level);
      if (n) {
        s.gy = g.sample(n.edge, n.s, this.s0).y;
        s.halfW = n.edge.halfW;
      }
    }
    const y0 = s.y;
    s.y += (s.gy - s.y) * Math.min(1, dt * 8);
    const slope = Math.abs(s.v) > 1 ? (s.y - y0) / (s.v * dt) : 0;
    s.pitch += (clamp(-slope, -0.2, 0.2) - s.pitch) * Math.min(1, dt * 6);

    this.suvContacts(s, dist, dt);
    const b = s.body;
    b.x = s.x;
    b.z = s.z;
    b.yaw = s.yaw;
    b.vx = Math.sin(s.yaw) * s.v + s.kx;
    b.vz = Math.cos(s.yaw) * s.v + s.kz;
    // Rounds come from the player: the guns' cylinder stands at the edge of the body facing them.
    const T = s.target, u = 1 / Math.max(0.1, dist), pf = Math.abs((dx * fx + dz * fz) * u), ps = Math.abs((dx * fz - dz * fx) * u);
    const edge = Math.min(b.hl / Math.max(pf, 0.01), b.hw / Math.max(ps, 0.01)) + 0.15;
    T.x = s.x + dx * u * edge;
    T.y = s.y;
    T.z = s.z + dz * u * edge;
    T.r = 0.5 + 0.35 * b.hw + ps * 1.1;
    if (!tr.others.includes(b)) tr.others.push(b);
    const swept = this.game.sweep(b, this);
    if (!s.simId && dist < 38 && !swept) s.simId = this.game.sim.addNpc(b.hw, 0.75, b.hl);
    else if (s.simId && (dist > 48 || swept)) {
      this.game.sim.removeNpc(s.simId);
      s.simId = 0;
    }

    // Men at the windows.
    const shooting = s.mode === 'chase' && dist < 48;
    s.lean += clamp((shooting || (s.mode === 'tail' && dist < 48) ? 1 : 0) - s.lean, -dt * 1.5, dt * 1.8);
    for (let i = 0; i < GUNNERS; i++) {
      s.recoil[i] = Math.max(0, s.recoil[i] - dt * 6);
      if (shooting && s.lean > 0.9 && (s.fire[i] -= dt) <= 0) {
        s.fire[i] = 0.9 + Math.random() * 1.1;
        s.recoil[i] = 2; // fires when its pose is drawn (see render)
      }
    }

    // Drawn pose and lamps.
    s.spin += (s.v / 0.388) * dt;
    for (const w of s.car.spinners) w.rotation.x = s.spin;
    for (let i = 0; i < 2; i++) s.car.pivots[i].rotation.y = clamp(aim * 0.9, -0.5, 0.5);
    s.root.position.set(s.x, s.y - s.car.groundY, s.z);
    s.root.rotation.set(s.pitch, s.yaw, clamp(turn * s.v * 0.006, -0.07, 0.07), 'YXZ');
    const night = this.game.env.lampsOn;
    s.distant?.update(s.x, s.y, s.z, this.game.camera.position, night);
    const flash = s.mode === 'tail' && this.time % 0.36 < 0.18;
    s.car.headLamp.emissiveIntensity = flash ? 14 : night && s.mode !== 'dead' ? 6 : 0.4;
    s.car.tailLamp.emissiveIntensity = night ? 2.5 : 0.6;
    s.lamps.emissiveIntensity = flash ? 12 : chase ? 6 : night ? 2.5 : 0.3;
    // Stopped for good: steam off the bonnet.
    if (s.mode === 'dead' && (s.smoke -= dt) <= 0 && dist < 60) {
      s.smoke = 0.25;
      this.sparksAt(s.x + fx * 1.7, s.y + 1.1, s.z + fz * 1.7, fx, fz, 1);
    }
  }

  /** The point `d` m on along a route from where the car is, and the way it runs there. */
  private ahead(s: Suv, r: number[], d: number, out: { x: number; z: number; dx: number; dz: number; end: boolean }) {
    const n = r.length / 2 - 1;
    let bi = s.ri, bu = 0, bd = Infinity;
    for (let i = s.ri; i < Math.min(n, s.ri + 5); i++) {
      const ax = r[i * 2], az = r[i * 2 + 1], ex = r[i * 2 + 2] - ax, ez = r[i * 2 + 3] - az;
      const u = clamp(((s.x - ax) * ex + (s.z - az) * ez) / (ex * ex + ez * ez || 1), 0, 1), q = Math.hypot(ax + ex * u - s.x, az + ez * u - s.z);
      if (q < bd - 0.01) {
        bd = q;
        bi = i;
        bu = u;
      }
    }
    s.ri = bi;
    out.end = false;
    for (let i = bi; ; i++) {
      const ax = r[i * 2], az = r[i * 2 + 1], ex = r[i * 2 + 2] - ax, ez = r[i * 2 + 3] - az, l = Math.hypot(ex, ez);
      if (l > 0.05) {
        out.dx = ex / l;
        out.dz = ez / l;
      }
      const from = i === bi ? bu * l : 0;
      if (from + d <= l || i >= n - 1) {
        const at = Math.min(l, from + d);
        out.x = ax + out.dx * at;
        out.z = az + out.dz * at;
        out.end = from + d > l;
        return;
      }
      d -= l - from;
    }
  }
  private way = { x: 0, z: 0, dx: 0, dz: 1, end: false };

  /** The way to the player, or on through the streets. */
  private plan(s: Suv, chase: boolean) {
    const P = this.P;
    s.routeT = chase ? 1.6 : 20;
    let tx = P.x, tz = P.z;
    if (!chase) {
      // Roaming takes it past the player first; leaving, away from him.
      const a = s.mode === 'leave' ? Math.atan2(s.x - P.x, s.z - P.z) + (Math.random() - 0.5) : Math.atan2(P.x - s.x, P.z - s.z) + (Math.random() - 0.5) * 0.6;
      const r = s.mode === 'leave' ? 260 : Math.hypot(P.x - s.x, P.z - s.z) + 60 + Math.random() * 80;
      tx = s.x + Math.sin(a) * r;
      tz = s.z + Math.cos(a) * r;
    }
    s.route = this.graph.route(s.x, s.z, tx, tz);
    s.ri = 0;
    if (s.route && s.route.length < 4) s.route = null;
  }

  /** Which side of the player's tail to hang off (m, + left): one that isn't up against a wall. */
  private roomBeside(s: Suv, pf: number, pc: number) {
    const P = this.P, clear = (o: number) => !this.solid(P.x - pf * 7.5 + pc * o * 1.6, P.z - pc * 7.5 - pf * o * 1.6);
    if (!s.offX) s.offX = Math.random() < 0.5 ? 2.4 : -2.4;
    if (!clear(s.offX)) s.offX = -s.offX;
    return clear(s.offX) ? s.offX : 0;
  }

  /** Room for the car's width all the way from a to b. */
  private clearRun(ax: number, az: number, bx: number, bz: number, d: number) {
    const ox = ((bz - az) / (d || 1)) * 1.25, oz = (-(bx - ax) / (d || 1)) * 1.25;
    return !lineBlocked(ax + ox, az + oz, bx + ox * 0.6, bz + oz * 0.6, this.solid, 1.2, 0, 1) && !lineBlocked(ax - ox, az - oz, bx - ox * 0.6, bz - oz * 0.6, this.solid, 1.2, 0, 1);
  }

  private wall(x: number, z: number, yaw: number, b: Body2) {
    const s = Math.sin(yaw), c = Math.cos(yaw), hw = b.hw * 0.85, hl = b.hl * 0.95, g = this.graph;
    return (
      g.inBuilding(x + c * hw + s * hl, z - s * hw + c * hl) || g.inBuilding(x - c * hw + s * hl, z + s * hw + c * hl) ||
      g.inBuilding(x + c * hw - s * hl, z - s * hw - c * hl) || g.inBuilding(x - c * hw - s * hl, z + s * hw - c * hl) || g.inBuilding(x + s * hl, z + c * hl)
    );
  }

  /** How far to pull out (m, + left) for the vehicle ahead; none in the last metres to the player. */
  private dodge(s: Suv, fx: number, fz: number, direct: boolean) {
    const reach = 7 + Math.max(0, s.v) * 1.1;
    let best: Agent | null = null, bf = reach, bs = 0;
    const pf = direct ? (this.P.x - s.x) * fx + (this.P.z - s.z) * fz : Infinity;
    for (const a of this.game.traffic.agents) {
      const dx = a.x - s.x, dz = a.z - s.z;
      if (Math.abs(dx) > 40 || Math.abs(dz) > 40 || a.gone) continue;
      const f = dx * fx + dz * fz - a.half[2] - s.body.hl, sd = dx * fz - dz * fx;
      if (f < -1 || f > bf || f > pf || Math.abs(sd) > s.body.hw + a.half[0] + 0.5) continue;
      best = a;
      bf = f;
      bs = sd;
    }
    if (!best) return s.lateral * 0.6;
    // Now and then a car that's in the way gets rammed instead (never a two-wheeler, a cart or a bus).
    if (s.barge > 0 || (s.bargeCd <= 0 && s.mode !== 'leave' && best.half[0] > 0.6)) {
      const m = this.game.traffic.massOf(best);
      if (m > 900 && m < 2500) {
        if (s.barge <= 0) {
          s.barge = 3;
          s.bargeCd = 11 + Math.random() * 9;
          this.game.city.honk('suv', s.x, s.z, 3);
        }
        return bs * 1.2;
      }
    }
    const need = s.body.hw + best.half[0] + 0.6;
    const left = bs + need, right = bs - need;
    // The shorter way round that isn't into a wall.
    const [a, b] = Math.abs(left) < Math.abs(right) ? [left, right] : [right, left];
    for (const o of [a, b]) if (!this.graph.inBuilding(s.x + fx * (bf + 3) + fz * o, s.z + fz * (bf + 3) - fx * o)) return clamp(o * 1.4, -5, 5);
    return 0;
  }

  /** Into traffic (both knocked by their share), into people (knocked down), and not through the player. */
  private suvContacts(s: Suv, dist: number, dt: number) {
    const P = this.P, b = s.body, o = this.struck;
    b.x = s.x;
    b.z = s.z;
    b.yaw = s.yaw;
    const hard = this.game.traffic.strike(b, o);
    if (hard > 0) {
      s.x += o.mx;
      s.z += o.mz;
      this.pushSuv(s, o.dvx, o.dvz, o.spin);
      if (hard > 2) {
        this.stats.suvTraffic++;
        s.barge = 0;
        const l = Math.hypot(o.dvx, o.dvz) || 1;
        this.sparksAt(s.x - (o.dvx / l) * b.hl, s.y + 0.6, s.z - (o.dvz / l) * b.hl, o.dvx / l, o.dvz / l, 6);
        if (hard > 5) this.damageSuv(s, 0.03, true);
      }
    }
    if (dist < 8) {
      // Only an overlap is worked loose, slowly (the blow itself comes through hitBy).
      const h = satBoxes(P.x, P.z, P.yaw, P.hw - 0.03, P.hl - 0.03, s.x, s.z, s.yaw, b.hw, b.hl);
      if (h) {
        const m = Math.min(h.depth, 0.25 * dt);
        s.x += h.nx * m;
        s.z += h.nz * m;
      }
    }
    if (Math.abs(s.v) > 3 && dist < 90) {
      const fx = Math.sin(s.yaw), fz = Math.cos(s.yaw);
      const way = s.v < 0 ? -1 : 1, crowd = this.game.crowd, ahead = Math.max(13, Math.abs(s.v) * 1.3);
      for (const p of crowd.peds) {
        const dx = p.x - s.x, dz = p.z - s.z;
        if (dx * dx + dz * dz > 30 * 30 || p.removed || p.down > 0) continue;
        const f = (dx * fx + dz * fz) * way, sd = dx * fz - dz * fx, side = sd >= 0 ? 1 : -1, child = p.age === 'child';
        if (Math.abs(f) < b.hl + 0.25 && Math.abs(sd) < b.hw + (child ? 0.5 : 0.25)) {
          if (child) {
            // Never a child: it is clear of the car in time.
            const out = Math.min(b.hw + 0.5 - Math.abs(sd), 9 * dt) * side;
            if (!this.solid(p.x + fz * out, p.z - fx * out)) {
              p.x += fz * out;
              p.z -= fx * out;
            }
            continue;
          }
          // Thrown ahead of the car and off to the side they were on, out from under it.
          const a = 0.35 + 0.4 * (Math.abs(sd) / b.hw), l = Math.hypot(1, a);
          if (!crowd.injure(p, (fx * way + fz * side * a) / l, (fz * way - fx * side * a) / l, 'car', Math.abs(s.v))) continue;
          this.stats.pedHits++;
          this.game.audio.bodyThud(4);
          this.scare(p.x, p.z, 12, p, true);
        } else if (f > 0 && f < (child ? ahead : 13) && Math.abs(sd) < 2 && p.role === 0 && !p.home && (child || p.flee <= 0)) {
          // Out of its way.
          p.fleeX = fz * side;
          p.fleeZ = -fx * side;
          p.flee = 0.9;
          p.speed = p.age === 'adult' ? 4.2 : child ? 5 : 2.6;
        }
      }
    }
  }

  // ---------------------------------------------------------------------------
  // Drawing.

  /** out = base · T(x, y, 0) · Rz(splay) · Rx(swing). */
  private joint(out: THREE.Matrix4, base: THREE.Matrix4, x: number, y: number, swing: number, splay: number) {
    this.mR.makeRotationFromEuler(this.eul.set(swing, 0, splay, 'ZYX'));
    this.mR.setPosition(x, y, 0);
    return out.multiplyMatrices(base, this.mR);
  }

  /** Joint angles for what a man is doing, into this.pose; returns how fast to ease there. */
  private poseFor(m: Man): number {
    const o = this.pose, g = m.g, t = this.time, k = m.phase * 0 + m.fx * 3 + m.size * 9;
    o.fill(0);
    if (m.down > 0) {
      if (m.down < GETUP) {
        if (m.down > GETUP * 0.4) {
          o[J.hipR] = 0.1;
          o[J.kneeR] = 1.55;
          o[J.hipL] = -1.45;
          o[J.kneeL] = 1.5;
          o[J.shL] = -0.7;
          o[J.elL] = -0.9;
        }
        return 5;
      }
      if (!m.landed || m.vy !== 0) {
        for (let i = 0; i < 4; i++) o[i] = (i < 2 ? -0.4 : 0.6) + 0.6 * Math.sin(t * (8 + i) + k * (i + 1));
        o[J.shL] = -1.8 + Math.sin(t * 8 + k);
        o[J.shR] = -1.6 + Math.sin(t * 7.4 + k * 2);
        o[J.asL] = o[J.asR] = 0.9;
        o[J.elL] = o[J.elR] = -0.7;
        return 14;
      }
      o.set(m.sprawl);
      if (this.v3.set(0, 0, 1).applyQuaternion(m.ori).y < 0) {
        o[J.hipL] = o[J.hipR] = 0.06;
        o[J.kneeL] *= 0.3;
        o[J.kneeR] *= 0.3;
        o[J.shL] = o[J.shL] < -2 ? -3 : 0.15;
        o[J.shR] = o[J.shR] < -2 ? -3 : 0.15;
        o[J.elL] *= 0.15;
        o[J.elR] *= 0.15;
        o[J.headP] = -0.25;
      }
      return 5;
    }
    if (m.stagger > 0) {
      o[J.hipL] = -0.5 * Math.sin(m.phase);
      o[J.hipR] = 0.5 * Math.sin(m.phase);
      o[J.kneeL] = o[J.kneeR] = 0.45;
      o[J.shL] = -1.5;
      o[J.shR] = 0.2;
      o[J.asL] = 0.9;
      o[J.asR] = 0.5;
      o[J.elL] = -0.6;
      o[J.elR] = -1.5;
      o[J.headP] = 0.25;
      m.bob = 0;
      return 16;
    }
    m.bob = walkPose(o, m.phase, m.gs, LEG * m.size, 1, m.gait, false);
    const go = moveAmount(m.gs), still = 1 - go, posh = g.kind === 'posh';
    // The swagger: arms held off the ribs, shoulders rolling, chin up.
    const sway = go * (1 - m.gait);
    o[J.asL] = o[J.asR] = 0.1 + 0.16 * sway + (m.build - 1) * 0.3;
    o[J.shL] *= 1 + 0.25 * sway;
    o[J.elL] -= 0.2 * sway;
    o[J.headP] = -0.07;
    // Feet apart, planted.
    o[J.lsL] = o[J.lsR] = 0.1 * still;
    const relax = (1 - m.drawn) * (1 - m.gait);
    if (relax > 0) {
      const mix = (i: number, v: number, w: number) => (o[i] += (v - o[i]) * w * relax);
      const h = m.habit;
      if (h === 0 && still > 0.3 && m.weapon !== 1) {
        for (const [i, v] of FOLDED[g.kind]) mix(i, v, still);
      } else if (h === 1) {
        // A hand in the trouser pocket, strolling or standing.
        mix(J.shR, 0.2, 1);
        mix(J.elR, -0.5, 1);
        mix(J.asR, 0.2, 1);
      } else if (h === 2 && still > 0.3) {
        mix(J.shL, 0.2, still);
        mix(J.elL, -1.7, still);
        mix(J.asL, 0.65, still);
        if (m.weapon !== 1) {
          mix(J.shR, 0.2, still);
          mix(J.elR, -1.7, still);
          mix(J.asR, 0.65, still);
        }
      } else if (h === 3 && Math.sin(t * 0.55 + k) > 0.35) {
        // The boss: shoots his cuffs and squares his lapels, or gives the moustache a twirl.
        const tw = Math.sin(t * 9) * 0.06;
        mix(J.shL, posh ? -0.75 : -1.05, 1);
        mix(J.elL, (posh ? -1.95 : -2.4) + tw, 1);
        mix(J.asL, posh ? -0.2 : -0.35, 1);
      }
      if (m.weapon === 1) {
        // Lathi carried over the right shoulder.
        mix(J.shR, -0.55, 1);
        mix(J.elR, -1.75, 1);
        mix(J.asR, 0.1, 1);
      }
    }
    // He looks at whoever they're after, or watches the player go by.
    const tg = g.after === 2 && g.ped ? g.ped : g.after === 3 && m.foe ? m.foe : this.P;
    const dx = tg.x - m.x, dz = tg.z - m.z, d = Math.hypot(dx, dz);
    if (d < 24) {
      const a = wrap(Math.atan2(dx, dz) - m.yaw);
      if (Math.abs(a) < 1.9) o[J.headY] = clamp(a, -1.15, 1.15);
    } else o[J.headY] = 0.3 * Math.sin(t * 0.4 + k);
    const w = m.drawn;
    if (w <= 0.01) return 9;
    const to = (i: number, v: number) => (o[i] += (v - o[i]) * w);
    if (isGun(m.weapon)) {
      if (g.mode === 'warn' && g.t > 0.9) {
        // Out of the jacket and held up by the shoulder, for all to see.
        to(J.shR, -0.75);
        to(J.elR, -2.05);
        to(J.asR, 0.35);
        to(J.shL, 0.15);
        to(J.elL, -0.5);
      } else {
        const kick = Math.max(0, Math.min(1, m.recoil));
        to(J.shR, -1.56 - kick * 0.35);
        to(J.elR, -0.06 - kick * 0.25);
        to(J.asR, -0.06);
        if (m.boss) {
          // One-handed, side on, the other arm out.
          to(J.shL, 0.35);
          to(J.elL, -0.4);
          to(J.asL, 0.55);
        } else {
          to(J.shL, -1.42 - kick * 0.3);
          to(J.elL, -0.35);
          to(J.asL, -0.42);
        }
      }
      return 16;
    }
    if (m.atk > 0) {
      const u = 1 - m.atk / m.atkLen;
      if (m.weapon === 1) {
        // Both hands: up over the head, then down hard.
        const s = u < 0.45 ? u / 0.45 : 1 - Math.min(1, (u - 0.45) / 0.18);
        for (const [sh, el, as] of [[J.shL, J.elL, J.asL], [J.shR, J.elR, J.asR]]) {
          o[sh] = -0.95 - 1.95 * s;
          o[el] = -0.25 - 0.8 * s;
          o[as] = -0.22;
        }
      } else {
        // Knife: a low lunge.
        const s = u < 0.35 ? 0 : Math.sin((Math.PI * (u - 0.35)) / 0.65);
        o[J.shR] = 0.45 - 1.75 * s;
        o[J.elR] = -1.4 + 1.3 * s;
        o[J.asR] = 0.05;
        o[J.shL] = -0.9;
        o[J.elL] = -1;
      }
      return 26;
    }
    if (m.gait < 0.6) {
      // Squaring up: lathi slapped into the palm / knife waved, the free hand beckoning.
      const b = Math.sin(t * 5 + k);
      to(J.shR, -0.75 - (m.weapon === 2 ? 0.25 * b : 0));
      to(J.elR, -1.25 + 0.2 * b);
      to(J.asR, -0.1);
      to(J.shL, m.weapon === 1 ? -0.7 : -1.25);
      to(J.elL, m.weapon === 1 ? -1.2 : -0.5 - 0.5 * Math.max(0, b));
      to(J.asL, m.weapon === 1 ? -0.3 : 0.25);
    } else {
      // Running at them, weapon up.
      to(J.shR, -2.3);
      to(J.elR, -0.7);
      to(J.asR, 0.25);
    }
    return 15;
  }

  private render() {
    const busy = this.groups.length > 0 || this.suvs.some(leaning);
    // (One more, empty, frame after the last of them is gone.)
    if (!busy && this.idle) return;
    this.idle = !busy && this.people.ready;
    this.people.begin();
    const C = this.game.crowd, dt = 1 / 60;
    for (const g of this.groups)
      for (const m of g.men) {
        const rate = this.poseFor(m), k = Math.min(1, dt * rate);
        for (let i = 0; i < NJ; i++) m.j[i] += (this.pose[i] - m.j[i]) * k;
        const fires = this.pending.includes(m);
        this.sphere.center.set(m.x, m.y + 0.9, m.z);
        this.sphere.radius = 1.8;
        const from = C.eye.distanceTo(this.sphere.center), shadow = peopleShadow(from);
        let lod = peopleLod(from);
        if (C.cull && !C.view.intersectsSphere(this.sphere)) {
          // Just out of view: only his shadow.
          this.sphere.radius = 4;
          if (!fires && (shadow <= 0 || !C.view.intersectsSphere(this.sphere))) continue;
          lod = -1;
        }
        this.scl.set(m.size * m.build, m.size, m.size * (0.5 + 0.5 * m.build));
        if (m.down > 0) {
          this.m.compose(this.v.set(m.x, m.hipY, m.z), m.ori, this.scl).multiply(this.mT.makeTranslation(0, -HIP, 0));
        } else {
          const sway = moveAmount(m.gs) * (1 - m.gait) * (1 - m.drawn * 0.7);
          const swing = m.atk > 0 ? Math.sin(Math.PI * (1 - m.atk / m.atkLen)) : 0;
          // Side on to aim one-handed; shoulders roll with each step.
          this.q.setFromAxisAngle(this.up, m.yaw + 0.11 * Math.sin(m.phase) * sway);
          this.q.multiply(this.q2.setFromAxisAngle(this.ax, -0.045 * sway + m.gait * 0.16 + swing * 0.22 - (m.stagger > 0 ? 0.28 : 0)));
          this.q.multiply(this.q2.setFromAxisAngle(this.az, 0.05 * Math.sin(m.phase) * sway));
          this.m.compose(this.v.set(m.x, m.y + m.bob, m.z), this.q, this.scl);
        }
        const armed = m.weapon === 1 || (m.drawn > 0.25 && !m.out);
        m.look.features = (m.look.features & ~HELD) | (armed ? ARMED[m.weapon] : 0);
        this.people.put(g.kind === 'posh' ? 0 : 1, lod, shadow, this.m.elements, m.j, 0, m.alpha, m.look);
        if (m.weapon === 1 || fires) this.forearm(g.kind === 'posh', this.m, m.j);
        if (m.weapon === 1) this.lathi(m);
        if (fires) {
          this.muzzle.set(0, m.weapon === 3 ? -0.62 : -0.55, 0.06).applyMatrix4(this.mB);
          if (g.mode === 'attack' && m.down <= 0 && g.after) {
            if (this.shoot(this.muzzle, g.after, g.ped, m.foe, m.gs > 1, m)) m.recoil = 1;
            else {
              m.fire = 0.3;
              m.held = 0.35;
            }
          }
        }
      }
    this.pending.length = 0;

    for (const s of this.suvs) if (s.on && s.lean > 0.02) this.gunners(s);
    this.people.end();
  }

  /** Leaves mB at the right forearm of a man at `m4` (feet at its origin): where his weapon is. */
  private forearm(posh: boolean, m4: THREE.Matrix4, j: Float32Array) {
    this.joint(this.mA, m4, posh ? -0.228 : -0.225, 1.355, j[J.shR], -j[J.asR]);
    this.joint(this.mB, this.mA, 0, -0.3, j[J.elR], 0);
  }

  /** The lathi, gripped in the right hand: over the shoulder, across the body, or swung. */
  private lathi(m: Man) {
    const d = this.v;
    if (m.down > 0) d.set(0.2, 0, 1);
    else if (m.atk > 0) {
      const u = 1 - m.atk / m.atkLen;
      if (u < 0.45) d.set(0.1, 0.55, -0.85);
      else d.set(0.05, -0.25, 1);
    } else if (m.drawn > 0.4) {
      if (m.gait > 0.6) d.set(-0.1, 0.9, 0.3);
      else d.set(0.75, 0.45 + 0.15 * Math.sin(this.time * 5 + m.fx * 3 + m.size * 9), 0.35);
    } else d.set(0.05, 0.62, -0.8);
    m.pole.lerp(d.normalize(), m.atk > 0 ? 0.4 : 0.15).normalize();
    // Its direction in the world, then in the frame of the body as drawn; on the ground once he is down.
    const p = this.v3.copy(m.pole).applyAxisAngle(this.up, m.yaw), e = this.m.elements;
    const drop = m.down > 0 ? this.v2.set(0, -0.31, 0.012).applyMatrix4(this.mB).y - m.y - 0.04 : 0;
    this.people.aim(along(p, e, 0), along(p, e, 4), along(p, e, 8), drop);
  }

  /** Two men leaning out of the windows, front left and rear right, aiming at the player: waist on the sill, hips and jacket tails inside. */
  private gunners(s: Suv) {
    const P = this.P, l = s.lean * s.lean * (3 - 2 * s.lean);
    for (let i = 0; i < GUNNERS; i++) {
      const side = i === 0 ? 1 : -1, j = s.j[i];
      const z = i === 0 ? 0.35 : -0.55;
      // Up off the seat and out through the window (sill 1.28 m up and 0.8 m out, roof at 1.7 m): head first, so it clears the roof.
      const out = Math.min(1, l / 0.4), tilt = 1.05 * out * out * (3 - 2 * out) - 0.35 * l * l;
      const x = side * (0.25 + 0.36 * l), y = 0.8 + 0.4 * out * out + 0.12 * l;
      this.m.compose(this.v.set(s.x, s.y, s.z), this.q.setFromEuler(this.eul.set(s.pitch, s.yaw, 0, 'YXZ')), this.scl.set(1, 1, 1));
      this.v2.set(x, y, z).applyMatrix4(this.m);
      const dx = P.x - this.v2.x, dz = P.z - this.v2.z;
      const rel = clamp(wrap(Math.atan2(dx, dz) - s.yaw), -2.4, 2.4);
      this.m.multiply(this.mT.makeTranslation(x, y, z));
      this.m.multiply(this.mR.makeRotationZ(-side * tilt)).multiply(this.mR.makeRotationY(rel)).multiply(this.mT.makeTranslation(0, -0.86, 0));
      const o = this.pose, kick = s.recoil[i] > 1 ? 0 : s.recoil[i];
      o.fill(0);
      // Leaning over tips his arms with him: down when he aims outwards (put right), up when across the car (mostly left, to clear the roof).
      const tip = Math.asin(Math.sin(rel) * Math.sin(side * tilt));
      const drop = Math.atan2(this.v2.y + 0.5 - (P.y + 0.8), Math.hypot(dx, dz)) - (tip < 0 ? tip * 0.4 : tip);
      o[J.shR] = -1.56 + drop - kick * 0.35;
      o[J.elR] = -0.06 - kick * 0.25;
      o[J.asR] = -0.06;
      o[J.shL] = -1.4 + drop;
      o[J.elL] = -0.35;
      o[J.asL] = -0.42;
      for (let k = 0; k < NJ; k++) j[k] += (o[k] - j[k]) * 0.3;
      const look = s.looks[i], from = this.game.crowd.eye.distanceTo(this.v2);
      // (Only the half of him that is out of the window.)
      look.features = FEATURE.pistol;
      this.people.put(0, peopleLod(from), peopleShadow(from), this.m.elements, j, 0, 1, look);
      this.forearm(true, this.m, j);
      if (s.recoil[i] > 1) {
        s.recoil[i] = 1;
        this.muzzle.set(0, -0.55, 0.06).applyMatrix4(this.mB);
        if (!lineBlocked(this.muzzle.x, this.muzzle.z, P.x, P.z, this.solid, 1.5, 0.5, 1)) this.shoot(this.muzzle, 1, null, null, true, s);
      }
    }
  }

  /** Sparks and the red edge. */
  private effects(dt: number) {
    if (this.edgeA > 0) {
      this.edgeA = Math.max(0, this.edgeA - dt * 2.6);
      this.edgeEl.style.opacity = String(Math.round(this.edgeA * 50) / 50);
    }
    if (!this.fxLive) {
      this.sparks.visible = false;
      return;
    }
    let live = 0;
    const q = this.q, v = this.v, m = this.m;
    for (let i = 0; i < SPARKS; i++) {
      const b = i * 7, s = this.sp;
      const on = s[b + 6] > 0;
      if (on) {
        s[b + 6] -= dt;
        s[b + 4] -= 9.8 * dt;
        for (let k = 0; k < 3; k++) s[b + k] += s[b + 3 + k] * dt;
        v.set(s[b + 3], s[b + 4], s[b + 5]);
        const sp = v.length() || 1;
        q.setFromUnitVectors(this.az, v.divideScalar(sp));
        m.compose(v.set(s[b], s[b + 1], s[b + 2]), q, this.scl.set(1, 1, Math.min(0.4, sp * 0.035)));
        live++;
      }
      this.sparks.setMatrixAt(i, on ? m : this.zero);
    }
    this.sparks.visible = true;
    this.sparks.instanceMatrix.needsUpdate = true;
    this.fxLive = live > 0;
  }
}
