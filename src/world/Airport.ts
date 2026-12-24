import * as THREE from 'three/webgpu';
import { attribute, cameraPosition, cos, exp, float, Fn, mix, normalGeometry, normalLocal, positionGeometry, positionPrevious, positionWorld, select, sin, step, texture, uniform, uv, varying, vec2, vec3, vec4 } from 'three/tsl';
import type { SimBridge } from '../sim/SimBridge';
import { S } from '../sim/SimBridge';
import { NpcBoxes, type Body2, type HitTaker, type Share } from '../city/contacts';
import { noiseBuffer } from '../audio/CarAudio';
import { toWorld } from './zones';
import { LIVERIES, paintLiveries } from './planeLivery';

/**
 * Indira Gandhi International Airport's life: parked planes, flights that push back, taxi, take off
 * and land on the real taxiways and runways, ground vehicles, lights, signs, and the airfield seen
 * from afar. The ground and buildings are part of the city's tiles (scripts/map/airport.ts), which
 * also writes this class's data (public/maps/airport/airport.json).
 *
 * Nothing is fetched, moved or drawn until the car comes within NEAR of the airfield. The meshes
 * exist from the start, empty, so their shaders are compiled on the loading screen.
 */
const NEAR = 3000;
/** Planes: in full to here, simplified to FAR_PLANE (flying ones to SKY). */
const FULL = 190, FAR_PLANE = 1700, SKY = 6500;
const SOLID = 130;
const DEG = Math.PI / 180;

type N = any;
type P2 = [number, number];

/** What the airport needs of the game. */
export interface AirportHost {
  sim: SimBridge;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  renderer: THREE.WebGPURenderer;
  env: { night: number; fog: THREE.Fog };
  paused: boolean;
  frozen: boolean;
  hitTakers: HitTaker[];
  hooks: { step: (() => void)[] };
  audio: { onStart: ((ctx: AudioContext, out: GainNode) => void) | null | undefined };
}

interface AirportData {
  origin: P2;
  runways: { names: [string, string]; a: P2; b: P2; hw: number; thr: P2 }[];
  stands: number[][];
  flights: { runway: number; dir: number; stand: number; in: number[]; out: number[]; exit: number }[];
  taxiLights: number[];
  signs: [number, number, number, string][];
  windsocks: P2[];
  service: number[][];
  speedRun: SpeedRunSpot;
  ground: string;
}
export interface SpeedRunSpot { x: number; z: number; yaw: number; length: number; hw: number; name: string }

interface Lights { left: number[]; tail: number[]; top: number[]; bottom: number[]; nose: number[]; engine: number[] }
interface PlaneClass { id: string; length: number; span: number; top: number; R: number; height: number; lights: Lights }

/** Where a plane is drawn. */
interface Pose { x: number; y: number; z: number; yaw: number; pitch: number; roll: number; cls: number; livery: number; gear: number }

// --- Shaders --------------------------------------------------------------------------------------
/** The airport's own haze: things here are seen from much farther than the streets. */
const haze = { color: uniform(new THREE.Color(0xc9c2b4)), near: uniform(120), scale: uniform(900), max: uniform(0.8) };
const hazed = (rgb: N): N => {
  const d = (positionWorld as N).distance(cameraPosition).sub(haze.near).max(0);
  return mix(rgb, haze.color, haze.max.mul(float(1).sub(exp(d.negate().div(haze.scale)))));
};
class HazeMaterial extends THREE.MeshStandardNodeMaterial {
  constructor(p: THREE.MeshStandardMaterialParameters = {}) {
    super();
    this.setValues(p);
    this.fog = false;
  }
  setupOutput(builder: Parameters<THREE.NodeMaterial['setupOutput']>[0], out: Parameters<THREE.NodeMaterial['setupOutput']>[1]) {
    const o = out as N;
    return super.setupOutput(builder, vec4(hazed(o.rgb), o.a));
  }
}

/** Instance data of a plane: x y z yaw · pitch roll livery gear-up · last frame's x y z yaw. */
const STRIDE = 12;
const turned = (p: N, at: N, b: N): N => {
  const cr = cos(b.y), sr = sin(b.y), cp = cos(b.x), sp = sin(b.x), cy = cos(at.w), sy = sin(at.w);
  const x = p.x.mul(cr).sub(p.y.mul(sr)), y = p.x.mul(sr).add(p.y.mul(cr));
  const y2 = y.mul(cp).add(p.z.mul(sp)), z = p.z.mul(cp).sub(y.mul(sp));
  return vec3(x.mul(cy).add(z.mul(sy)), y2, z.mul(cy).sub(x.mul(sy)));
};
const planePosition = (shadow: boolean) => Fn((builder: N) => {
  const at = attribute('iA', 'vec4') as N, b = attribute('iB', 'vec4') as N, part = attribute('aPart', 'float') as N;
  // Wheels up: into the body, then gone.
  const up = part.mul(b.w), p = (positionGeometry as N).toVar();
  p.y.addAssign(up.mul(2.4));
  p.assign(select(up.greaterThan(0.97), vec3(0, 4, 0), p));
  if (!shadow) {
    normalLocal.assign(turned(normalGeometry, at, b));
    if (builder.needsPreviousData?.()) {
      const was = attribute('iC', 'vec4') as N;
      positionPrevious.assign(turned(p, was, b).add(was.xyz));
    }
  }
  return turned(p, at, b).add(at.xyz);
})();

/** Round glows that face the camera: position and size, then colour and blink (0 steady, 1 strobe, 2 beacon). */
const glowU = { right: uniform(new THREE.Vector3(1, 0, 0)), up: uniform(new THREE.Vector3(0, 1, 0)), level: uniform(0), time: uniform(0), reach: uniform(1500) };
function glowMaterial() {
  const m = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
  m.fog = false;
  const at = attribute('iA', 'vec4') as N, c = attribute('iB', 'vec4') as N;
  const d = at.xyz.distance(cameraPosition), q = positionGeometry as N;
  // Never thinner than a pixel or two, so a runway's edge is a line of lights to its far end.
  const size = at.w.max(d.mul(0.0024));
  m.positionNode = at.xyz.add(vec3(glowU.right).mul(q.x.mul(size))).add(vec3(glowU.up).mul(q.y.mul(size)));
  const t = glowU.time, strobe = step(0.93, t.mul(0.9).add(at.x.mul(0.013)).fract()), beacon = step(0.8, t.mul(0.8).add(at.z.mul(0.017)).fract());
  const blink = select(c.w.lessThan(0.5), float(1), select(c.w.lessThan(1.5), strobe.mul(1.6), beacon.mul(1.3)));
  const near = d.mul(-1).div(glowU.reach).exp();
  const lit = varying(vec4(c.rgb.mul(blink).mul(near).mul(glowU.level), 1)) as N;
  const r = varying(vec2(q.x, q.y)).length(), k = float(1).sub(r).max(0);
  m.colorNode = lit.rgb.mul(k.mul(k).mul(1.6).add(k.greaterThan(0.72).select(1.2, 0)));
  return m;
}

const tri = (names: Record<string, number>) => {
  // Stands in for a mesh until its file is in: same attributes, nothing to see.
  const g = new THREE.InstancedBufferGeometry();
  for (const [k, n] of Object.entries(names)) g.setAttribute(k, new THREE.BufferAttribute(new Float32Array(3 * n), n));
  g.setIndex(new THREE.BufferAttribute(new Uint16Array([0, 1, 2]), 1));
  return g;
};

/** Planes of one class at one level of detail: one draw call. */
class Fleet {
  readonly mesh: THREE.Mesh<THREE.InstancedBufferGeometry>;
  readonly data: Float32Array;
  private buf: THREE.InstancedInterleavedBuffer;
  n = 0;
  constructor(readonly cap: number, mat: THREE.Material) {
    this.data = new Float32Array(cap * STRIDE);
    this.buf = new THREE.InstancedInterleavedBuffer(this.data, STRIDE);
    this.buf.setUsage(THREE.DynamicDrawUsage);
    this.mesh = new THREE.Mesh(this.attach(tri({ position: 3, normal: 3, uv: 2, aPart: 1 })), mat);
    this.mesh.frustumCulled = false;
  }
  private attach(g: THREE.InstancedBufferGeometry) {
    ['iA', 'iB', 'iC'].forEach((k, i) => g.setAttribute(k, new THREE.InterleavedBufferAttribute(this.buf, 4, i * 4)));
    g.instanceCount = 0;
    return g;
  }
  use(g: THREE.InstancedBufferGeometry) {
    const old = this.mesh.geometry;
    this.mesh.geometry = this.attach(g);
    old.dispose();
  }
  put(p: Pose, was: Pose | null) {
    if (this.n >= this.cap) return;
    const a = this.data, o = this.n++ * STRIDE, w = was ?? p;
    a[o] = p.x; a[o + 1] = p.y; a[o + 2] = p.z; a[o + 3] = p.yaw;
    a[o + 4] = p.pitch; a[o + 5] = p.roll; a[o + 6] = p.livery; a[o + 7] = p.gear;
    a[o + 8] = w.x; a[o + 9] = w.y; a[o + 10] = w.z; a[o + 11] = w.yaw;
  }
  flush() {
    this.mesh.geometry.instanceCount = this.n;
    this.mesh.visible = this.n > 0;
    if (!this.n) return;
    this.buf.clearUpdateRanges();
    this.buf.addUpdateRange(0, this.n * STRIDE);
    this.buf.needsUpdate = true;
  }
}

class Glows {
  readonly mesh: THREE.Mesh<THREE.InstancedBufferGeometry>;
  private a: THREE.InstancedBufferAttribute;
  private b: THREE.InstancedBufferAttribute;
  n = 0;
  constructor(readonly cap: number, mat: THREE.Material, dynamic: boolean) {
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    this.a = new THREE.InstancedBufferAttribute(new Float32Array(cap * 4), 4);
    this.b = new THREE.InstancedBufferAttribute(new Float32Array(cap * 4), 4);
    if (dynamic) for (const q of [this.a, this.b]) q.setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('iA', this.a);
    g.setAttribute('iB', this.b);
    g.instanceCount = 0;
    this.mesh = new THREE.Mesh(g, mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 6;
  }
  put(x: number, y: number, z: number, size: number, r: number, g: number, b: number, blink = 0) {
    if (this.n >= this.cap) return;
    const i = this.n++ * 4, a = this.a.array, c = this.b.array;
    a[i] = x; a[i + 1] = y; a[i + 2] = z; a[i + 3] = size;
    c[i] = r; c[i + 1] = g; c[i + 2] = b; c[i + 3] = blink;
  }
  flush() {
    this.mesh.geometry.instanceCount = this.n;
    if (this.n) this.a.needsUpdate = this.b.needsUpdate = true;
  }
}

/** A road to follow: points, and how far along each is. */
class Path {
  readonly at: number[] = [0];
  readonly len: number;
  constructor(readonly p: P2[]) {
    for (let i = 1; i < p.length; i++) this.at.push(this.at[i - 1] + Math.hypot(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1]));
    this.len = this.at[p.length - 1];
  }
  private i = 1;
  sample(s: number, out: { x: number; z: number }) {
    const { p, at } = this;
    s = Math.max(0, Math.min(this.len, s));
    while (this.i > 1 && at[this.i - 1] > s) this.i--;
    while (this.i < p.length - 1 && at[this.i] < s) this.i++;
    const a = p[this.i - 1], b = p[this.i], t = (s - at[this.i - 1]) / (at[this.i] - at[this.i - 1] || 1);
    out.x = a[0] + (b[0] - a[0]) * t;
    out.z = a[1] + (b[1] - a[1]) * t;
    return out;
  }
}
const pA = { x: 0, z: 0 }, pB = { x: 0, z: 0 };
const angle = (a: number) => ((((a + Math.PI) % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI)) - Math.PI;

type Stage = 'stand' | 'push' | 'out' | 'hold' | 'roll' | 'climb' | 'away' | 'final' | 'stop' | 'in' | 'dock';
interface Flight {
  pose: Pose;
  was: Pose;
  stage: Stage;
  t: number;
  s: number;
  v: number;
  /** Ground speed as x, z, for hits, sound and haze. */
  vx: number;
  vz: number;
  /** 0 off … 1 full. */
  thrust: number;
  runway: number;
  /** Runway start, direction, where to touch down and where to leave it. */
  from: P2;
  u: P2;
  thr: number;
  exit: number;
  out: Path;
  in: Path;
  push: Path;
  dock: Path;
  stand: { x: number; z: number; yaw: number };
  /** Kinematic boxes near the car: body, engines. */
  boxes: number[];
}

/** Kinds of ground vehicle, as boxes: [x, y, z, half sizes, colour]. */
type Box = [number, number, number, number, number, number, number];
const cart = (z: number): Box[] => [[0, 0.95, z, 0.75, 0.55, 1.2, 0x3b6ea8], [0, 0.35, z, 0.7, 0.08, 1.3, 0x24262a], [0, 1.62, z, 0.8, 0.05, 1.3, 0xd9dde2], [0.62, 0.2, z + 0.8, 0.1, 0.2, 0.2, 0x111111], [-0.62, 0.2, z + 0.8, 0.1, 0.2, 0.2, 0x111111], [0.62, 0.2, z - 0.8, 0.1, 0.2, 0.2, 0x111111], [-0.62, 0.2, z - 0.8, 0.1, 0.2, 0.2, 0x111111]];
const wheels = (x: number, z: number[], r: number): Box[] => z.flatMap((q) => [[x, r, q, 0.14, r, r, 0x111111], [-x, r, q, 0.14, r, r, 0x111111]] as Box[]);
const GROUND_KINDS: { hw: number; hl: number; h: number; boxes: Box[] }[] = [
  // Baggage tug with three carts.
  { hw: 0.85, hl: 6.3, h: 0.9, boxes: [[0, 0.6, 5, 0.75, 0.35, 1.3, 0xf2b01e], [0, 1.05, 5.7, 0.7, 0.12, 0.55, 0xf2b01e], [0, 1.95, 4.6, 0.75, 0.05, 0.8, 0xf4f4f0], [0.68, 1.45, 5.3, 0.04, 0.5, 0.04, 0x222222], [-0.68, 1.45, 5.3, 0.04, 0.5, 0.04, 0x222222], [0, 1.15, 4.4, 0.5, 0.25, 0.2, 0x26282c], ...wheels(0.72, [5.9, 4.1], 0.3), ...cart(1.7), ...cart(-1.5), ...cart(-4.7)] },
  // Follow-me car.
  { hw: 0.9, hl: 2.2, h: 0.85, boxes: [[0, 0.72, 0, 0.88, 0.3, 2.15, 0xf6c915], [0, 1.25, -0.25, 0.78, 0.28, 1.25, 0x1b222b], [0, 1.55, -0.25, 0.76, 0.04, 1.2, 0xf6c915], [0, 1.85, -0.5, 0.75, 0.24, 0.1, 0x121212], [0, 1.85, -0.61, 0.68, 0.17, 0.02, 0xffa51f], [0, 0.62, 2.16, 0.8, 0.08, 0.03, 0xf4f4f0], [0, 0.7, -2.16, 0.8, 0.07, 0.03, 0xb01515], ...wheels(0.8, [1.35, -1.35], 0.34)] },
  // Fuel truck.
  { hw: 1.25, hl: 4.6, h: 1.5, boxes: [[0, 1.45, 3.5, 1.2, 0.9, 1, 0xf1f1ee], [0, 1.85, 4.51, 1.05, 0.38, 0.03, 0x1b222b], [1.21, 1.85, 3.7, 0.02, 0.35, 0.55, 0x1b222b], [-1.21, 1.85, 3.7, 0.02, 0.35, 0.55, 0x1b222b], [0, 1.85, -1.1, 1.15, 0.95, 3.35, 0xe8eaed], [0, 1.85, -1.1, 1.17, 0.22, 3.36, 0xd8261c], [0, 0.75, -0.6, 0.9, 0.14, 4, 0x2a2c30], ...wheels(1.05, [3.3, -1.7, -3.1], 0.5)] },
  // Apron bus.
  { hw: 1.4, hl: 6.6, h: 1.5, boxes: [[0, 0.95, 0, 1.38, 0.6, 6.5, 0xf4f4f1], [0, 2.05, 0, 1.36, 0.55, 6.46, 0x1b232d], [0, 2.75, 0, 1.38, 0.16, 6.5, 0xf4f4f1], [0, 0.95, 0, 1.4, 0.14, 6.52, 0x1f7a4d], ...[-4, -1.2, 1.6, 4.4].flatMap((z) => [[1.385, 1.65, z, 0.01, 1, 0.06, 0xf4f4f1], [-1.385, 1.65, z, 0.01, 1, 0.06, 0xf4f4f1]] as Box[]), ...wheels(1.24, [4.3, -4.3], 0.48)] },
];

interface Truck { kind: number; x: number; z: number; yaw: number; v: number; s: number; dir: 1 | -1; path: Path | null; id: number }

export class Airport implements HitTaker {
  readonly root = new THREE.Group();
  /** The marked start for speed runs, in city metres; null until the airport's data is in. */
  speedRun: SpeedRunSpot | null = null;
  /** The car is near enough for the airport to be running. */
  active = false;
  private data: AirportData | null = null;
  private classes: PlaneClass[] = [];
  private loading = false;
  private ready = false;
  /** [class][near, far]. */
  private fleets: Fleet[][];
  private ground: THREE.Mesh;
  private fixed: Glows;
  private moving: Glows;
  private signs: THREE.Mesh;
  private signCanvas = Object.assign(document.createElement('canvas'), { width: 1024, height: 512 });
  private signTex: THREE.CanvasTexture;
  private socks: THREE.Mesh;
  private trucks: THREE.InstancedMesh[] = [];
  private cars: Truck[] = [];
  private parked: Pose[] = [];
  private statics = new Map<number, number[]>();
  private flights: Flight[] = [];
  private busy: (Flight | null)[] = [];
  private npc: NpcBoxes;
  private npcAt = new Map<number, Body2>();
  private centre = { x: 0, z: 0, r: 3000 };
  private frustum = new THREE.Frustum();
  private vp = new THREE.Matrix4();
  private ball = new THREE.Sphere();
  private m4 = new THREE.Matrix4();
  private glowNight = uniform(0);
  private solidT = 0;
  private voices: Voice[] = [];
  private eye = new THREE.Vector3();
  private eyeV = new THREE.Vector3();
  private last = new THREE.Vector3();

  constructor(private game: AirportHost) {
    this.root.name = 'airport';
    this.root.visible = false;
    // Only a rough idea of where it is until its data is in.
    const c = toWorld(28.556, 77.09);
    this.centre.x = c.x;
    this.centre.z = c.z;
    this.npc = new NpcBoxes(game.sim);

    const { color, glow } = paintLiveries();
    const map = new THREE.CanvasTexture(color), lit = new THREE.CanvasTexture(glow);
    for (const t of [map, lit]) {
      t.colorSpace = THREE.SRGBColorSpace;
      t.anisotropy = 8;
      t.flipY = false;
    }
    const plane = new HazeMaterial({ roughness: 0.34, metalness: 0.12 });
    const at = varying((uv() as N).add(vec2(0, (attribute('iB', 'vec4') as N).z)).mul(vec2(1, 1 / LIVERIES.length))) as N;
    plane.positionNode = planePosition(false);
    plane.castShadowPositionNode = planePosition(true);
    plane.colorNode = (texture(map, at) as N).rgb;
    plane.emissiveNode = (texture(lit, at) as N).rgb.mul(this.glowNight);
    this.fleets = [0, 1, 2].map(() => [new Fleet(12, plane), new Fleet(120, plane)]);
    for (const [a, b] of this.fleets) {
      a.mesh.castShadow = true;
      this.root.add(a.mesh, b.mesh);
    }

    // The airfield's ground out to the horizon: drawn after the streets' own ground and hidden by it.
    const far = new HazeMaterial({ vertexColors: true, roughness: 0.95, depthWrite: false, polygonOffset: true, polygonOffsetFactor: 1.5, polygonOffsetUnits: 1.5 });
    this.ground = new THREE.Mesh(tri({ position: 3, normal: 3, color: 3 }), far);
    this.ground.renderOrder = 0.5;
    this.ground.receiveShadow = false;

    const g = glowMaterial();
    this.fixed = new Glows(5200, g, false);
    this.moving = new Glows(96, g, true);

    this.signTex = new THREE.CanvasTexture(this.signCanvas);
    this.signTex.colorSpace = THREE.SRGBColorSpace;
    this.signTex.anisotropy = 4;
    const board = new HazeMaterial({ map: this.signTex, roughness: 0.6 });
    board.emissiveNode = (texture(this.signTex, uv()) as N).rgb.mul(this.glowNight.mul(0.7).add(0.12));
    this.signs = new THREE.Mesh(tri({ position: 3, normal: 3, uv: 2 }), board);

    const metal = new HazeMaterial({ vertexColors: true, roughness: 0.55 });
    this.socks = new THREE.Mesh(tri({ position: 3, normal: 3, color: 3 }), metal);
    for (const k of GROUND_KINDS) {
      const m = new THREE.InstancedMesh(boxes(k.boxes), metal, 14);
      m.count = 0;
      m.frustumCulled = false;
      m.castShadow = true;
      this.trucks.push(m);
    }
    for (const m of [this.ground, this.fixed.mesh, this.moving.mesh, this.signs, this.socks, ...this.trucks]) {
      m.frustumCulled = false;
      this.root.add(m);
    }
    this.root.traverse((o) => {
      o.matrixAutoUpdate = false;
    });

    game.scene.add(this.root);
    game.hitTakers.push(this);
    const before = game.audio.onStart;
    game.audio.onStart = (ctx, out) => {
      before?.(ctx, out);
      this.voices = [new Voice(ctx, out), new Voice(ctx, out)];
    };
  }

  /** Every frame, with the car's position. Does nothing while the airport is far away. */
  update(dt: number, carX: number, carZ: number) {
    const d = Math.hypot(carX - this.centre.x, carZ - this.centre.z) - this.centre.r;
    if (!this.data) {
      if (d < NEAR && !this.loading) void this.load();
      return;
    }
    const on = d < (this.active ? NEAR + 200 : NEAR);
    if (on !== this.active) this.switch(on);
    if (!on || !this.ready) return;
    if (this.game.paused || this.game.frozen) dt = 0;
    const { env, camera } = this.game;
    const f = env.fog;
    haze.color.value.copy(f.color);
    haze.near.value = Math.min(f.near, 120);
    haze.scale.value = f.far < 200 ? f.far : f.far * 2.2 + 300;
    haze.max.value = f.far < 200 ? 1 : 0.8;
    // Lamps come on at dusk, and in thick weather.
    const level = Math.max(env.night, f.far < 300 ? 0.55 : 0);
    this.glowNight.value = env.night * 1.5;
    glowU.level.value = level;
    glowU.reach.value = f.far < 300 ? f.far * 2 : 2200;
    glowU.time.value = (glowU.time.value + dt) % 1000;
    camera.updateMatrixWorld();
    const e = camera.matrixWorld.elements;
    glowU.right.value.set(e[0], e[1], e[2]);
    glowU.up.value.set(e[4], e[5], e[6]);
    this.eye.set(e[12], e[13], e[14]);
    if (dt > 0) this.eyeV.subVectors(this.eye, this.last).divideScalar(dt).clampLength(0, 120);
    this.last.copy(this.eye);
    this.vp.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    this.frustum.setFromProjectionMatrix(this.vp, camera.coordinateSystem, camera.reversedDepth);
    this.fixed.mesh.visible = level > 0.03;

    this.npc.begin(Math.max(dt, 1e-3));
    this.npcAt.clear();
    if (dt > 0) for (const fl of this.flights) this.fly(fl, dt);
    this.solid(dt, carX, carZ);
    this.drive(dt, carX, carZ);
    this.npc.end();
    this.draw();
    if (dt > 0) this.blast(dt, carX, carZ);
    this.sound(dt);
  }

  // --- Loading -----------------------------------------------------------------------------------
  private async load() {
    this.loading = true;
    try {
      const [d, bin] = await Promise.all([
        fetch('/maps/airport/airport.json').then((r) => (r.ok ? (r.json() as Promise<AirportData>) : Promise.reject(new Error(`airport.json ${r.status}`)))),
        fetch('/planes.bin').then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(`planes.bin ${r.status}`)))),
      ]);
      this.usePlanes(bin);
      this.place(d);
      this.data = d;
      this.ready = true;
    } catch (e) {
      console.warn('airport', e);
      // Another go later.
      setTimeout(() => (this.loading = false), 15000);
    }
  }

  private usePlanes(buf: ArrayBuffer) {
    const n = new DataView(buf).getUint32(4, true), at = 8 + n;
    const head = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 8, n))) as { step: number; classes: (PlaneClass & { lods: { verts: number; tris: number; pos: number; nrm: number; uv: number; idx: number }[] })[] };
    this.classes = head.classes;
    head.classes.forEach((c, k) => c.lods.forEach((l, i) => {
      const p = new Int16Array(buf, at + l.pos, l.verts * 4), q = new Int8Array(buf, at + l.nrm, l.verts * 4), t = new Uint16Array(buf, at + l.uv, l.verts * 2);
      const pos = new Float32Array(l.verts * 3), nrm = new Float32Array(l.verts * 3), st = new Float32Array(l.verts * 2), part = new Float32Array(l.verts);
      for (let v = 0; v < l.verts; v++) {
        for (let a = 0; a < 3; a++) {
          pos[v * 3 + a] = p[v * 4 + a] * head.step;
          nrm[v * 3 + a] = q[v * 4 + a] / 127;
        }
        part[v] = p[v * 4 + 3];
        st[v * 2] = t[v * 2] / 65535;
        st[v * 2 + 1] = t[v * 2 + 1] / 65535;
      }
      const g = new THREE.InstancedBufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      g.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
      g.setAttribute('uv', new THREE.BufferAttribute(st, 2));
      g.setAttribute('aPart', new THREE.BufferAttribute(part, 1));
      g.setIndex(new THREE.BufferAttribute(new Uint16Array(buf.slice(at + l.idx, at + l.idx + l.tris * 6)), 1));
      this.fleets[k][i].use(g);
    }));
  }

  /** Puts everything in the city's coordinates and in its place. */
  private place(d: AirportData) {
    const o = toWorld(d.origin[0], d.origin[1]);
    const mv = (p: P2): P2 => [p[0] + o.x, p[1] + o.z];
    for (const r of d.runways) {
      r.a = mv(r.a);
      r.b = mv(r.b);
    }
    d.windsocks = d.windsocks.map(mv);
    for (const s of [...d.stands, ...d.signs] as number[][]) {
      s[0] += o.x;
      s[1] += o.z;
    }
    d.speedRun.x += o.x;
    d.speedRun.z += o.z;
    this.speedRun = d.speedRun;
    const ends = d.runways.flatMap((r) => [r.a, r.b]);
    const x0 = Math.min(...ends.map((p) => p[0])), x1 = Math.max(...ends.map((p) => p[0])), z0 = Math.min(...ends.map((p) => p[1])), z1 = Math.max(...ends.map((p) => p[1]));
    this.centre = { x: (x0 + x1) / 2, z: (z0 + z1) / 2, r: Math.hypot(x1 - x0, z1 - z0) / 2 };

    // Parked planes. The stands flights use are theirs.
    const taken = new Set(d.flights.map((f) => f.stand));
    d.stands.forEach(([x, z, yaw, cls], i) => {
      const h = ((i * 2654435761) >>> 0) / 4294967296;
      // One in eight stands is free.
      if (taken.has(i) || (i * 5) % 8 === 3) return;
      const livery = cls === 2 ? 3 : cls === 1 ? (h < 0.7 ? 1 : 2) : h < 0.55 ? 0 : h < 0.8 ? 1 : 2;
      this.parked.push({ x, y: 0.03, z, yaw, pitch: 0, roll: 0, cls, livery, gear: 0 });
    });

    // Flights, each at a different point of its day.
    const start: Stage[] = ['out', 'final', 'push', 'in'];
    d.flights.forEach((f, i) => {
      const r = d.runways[f.runway], len = Math.hypot(r.b[0] - r.a[0], r.b[1] - r.a[1]), u: P2 = [(r.b[0] - r.a[0]) / len, (r.b[1] - r.a[1]) / len];
      const pts = (l: number[]): P2[] => Array.from({ length: l.length / 2 }, (_, k) => mv([l[k * 2], l[k * 2 + 1]]));
      const out = pts(f.out), into = pts(f.in), [x, z, yaw, cls] = d.stands[f.stand];
      const q = out[out.length - 1];
      out.push([q[0] + u[0] * 70, q[1] + u[1] * 70]);
      // From the stand back to the taxiway, the tail swinging round to face the way out.
      const bend = (to: P2, a: P2): Path => {
        const p: P2[] = [];
        for (let k = 0; k <= 16; k++) {
          const t = k / 16, m = 1 - t;
          p.push([m * m * x + 2 * m * t * a[0] + t * t * to[0], m * m * z + 2 * m * t * a[1] + t * t * to[1]]);
        }
        return new Path(p);
      };
      const back: P2 = [x - Math.sin(yaw) * 42, z - Math.cos(yaw) * 42];
      const pose: Pose = { x, y: 0.03, z, yaw, pitch: 0, roll: 0, cls, livery: cls === 1 ? 1 : i % 3, gear: 0 };
      const fl: Flight = {
        pose, was: { ...pose }, stage: 'stand', t: 20 + i * 25, s: 0, v: 0, vx: 0, vz: 0, thrust: 0, runway: f.runway, from: r.a, u, thr: r.thr[0], exit: f.exit,
        out: new Path(out), in: new Path(into), push: bend(out[0], back), dock: bend(into[into.length - 1], back), stand: { x, z, yaw }, boxes: [],
      };
      this.flights.push(fl);
      const st = start[i % start.length];
      if (st === 'out') this.enter(fl, 'out', Math.max(0, fl.out.len - 320));
      else if (st === 'final') this.enter(fl, 'final', -3800);
      else if (st === 'in') this.enter(fl, 'in', fl.in.len * 0.3);
      else fl.t = 12;
    });

    // Far view of the ground.
    const raw = Uint8Array.from(atob(d.ground), (c) => c.charCodeAt(0)), dv = new DataView(raw.buffer);
    d.ground = '';
    const nv = dv.getUint16(0, true), ni = dv.getUint32(4, true);
    const xz = new Int16Array(raw.buffer, 8, nv * 2), ci = new Uint8Array(raw.buffer, 8 + nv * 4, nv);
    const pos = new Float32Array(nv * 3), nrm = new Float32Array(nv * 3), col = new Float32Array(nv * 3), c = new THREE.Color();
    // Grass, apron, taxiway, runway, paint: as the streets' own materials look from here.
    const tint = [0x7d8052, 0xa39f94, 0x55575a, 0x47494d, 0xd9d9d4].map((h) => new THREE.Color(h));
    for (let i = 0; i < nv; i++) {
      pos.set([xz[i * 2] / 4 + o.x, 0.004, xz[i * 2 + 1] / 4 + o.z], i * 3);
      nrm[i * 3 + 1] = 1;
      c.copy(tint[ci[i]]).toArray(col, i * 3);
    }
    const start0 = 8 + nv * 4 + nv + (nv % 2);
    this.swap(this.ground, { position: pos, normal: nrm, color: col }, new Uint16Array(raw.buffer.slice(start0, start0 + ni * 2)));

    this.placeLights(d, o);
    this.placeSigns(d);
    this.placeTrucks(d, o);
    this.busy = d.runways.map(() => null);
    for (const f of this.flights) if (f.stage === 'final') this.busy[f.runway] = f;
  }

  private swap(m: THREE.Mesh, attrs: Record<string, Float32Array>, idx: Uint16Array | Uint32Array) {
    const g = new THREE.InstancedBufferGeometry();
    for (const [k, a] of Object.entries(attrs)) g.setAttribute(k, new THREE.BufferAttribute(a, k === 'uv' ? 2 : 3));
    g.setIndex(new THREE.BufferAttribute(idx, 1));
    g.instanceCount = 1;
    m.geometry.dispose();
    m.geometry = g;
  }

  private placeLights(d: AirportData, o: { x: number; z: number }) {
    const l = this.fixed;
    for (const r of d.runways) {
      const len = Math.hypot(r.b[0] - r.a[0], r.b[1] - r.a[1]), ux = (r.b[0] - r.a[0]) / len, uz = (r.b[1] - r.a[1]) / len;
      const put = (s: number, v: number, c: [number, number, number], size = 0.32, y = 0.35) => l.put(r.a[0] + ux * s + uz * v, y, r.a[1] + uz * s - ux * v, size, ...c);
      for (let s = 0; s <= len; s += 60) for (const v of [-1, 1]) put(s, v * (r.hw + 1.5), s < r.thr[0] || s > r.thr[1] ? [1, 0.25, 0.12] : [1, 0.86, 0.6]);
      for (let s = r.thr[0]; s < r.thr[1]; s += 30) put(s, 0, [0.75, 0.72, 0.62], 0.2, 0.12);
      [0, 1].forEach((e) => {
        const t = r.thr[e], q = e ? 1 : -1;
        // Threshold: green to those landing, red to those running out of runway.
        for (let v = -r.hw; v <= r.hw + 0.1; v += r.hw / 6) {
          put(t + q * 3, v, [0.1, 1, 0.35]);
          put(e ? len + 2 : -2, v, [1, 0.1, 0.06]);
        }
        // Approach lights leading in, and the four that show the right height.
        for (let k = 1; k <= 14; k++) for (const v of k === 5 || k === 10 ? [-12, -8, -4, 0, 4, 8, 12] : [-1.5, 0, 1.5]) put((e ? len : 0) + q * k * 30, v, [1, 0.93, 0.78], 0.4, 1.2);
        for (let k = 0; k < 4; k++) put(t - q * 320, -q * (r.hw + 15 + k * 9), k < 2 ? [1, 1, 0.95] : [1, 0.08, 0.05], 0.55, 0.7);
      });
    }
    const t = d.taxiLights;
    for (let i = 0; i < t.length; i += 2) l.put(t[i] / 10 + o.x, 0.3, t[i + 1] / 10 + o.z, 0.24, 0.12, 0.28, 1);
    d.taxiLights = [];
    l.flush();
  }

  private placeSigns(d: AirportData) {
    // One picture of every wording; a box per sign.
    const words = [...new Set(d.signs.map((s) => s[3]))], g = this.signCanvas.getContext('2d')!, cw = 256, ch = 64;
    g.fillStyle = '#1a1a1a';
    g.fillRect(0, 0, 1024, 512);
    const cell = (i: number) => [(i % 4) * cw, Math.floor(i / 4) * ch];
    words.slice(0, 31).forEach((w, i) => {
      const [x, y] = cell(i);
      g.fillStyle = '#b5121b';
      g.fillRect(x, y, cw, ch);
      g.fillStyle = '#fff';
      g.font = '700 46px "Barlow Condensed", Arial, sans-serif';
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.fillText(w, x + cw / 2, y + ch / 2 + 2);
    });
    this.signTex.needsUpdate = true;
    const pos: number[] = [], nrm: number[] = [], st: number[] = [], idx: number[] = [];
    const quad = (p: number[][], n: number[], t: number[][]) => {
      const b = pos.length / 3;
      p.forEach((q, i) => {
        pos.push(...q);
        nrm.push(...n);
        st.push(...t[i]);
      });
      idx.push(b, b + 1, b + 2, b, b + 2, b + 3);
    };
    for (const [x, z, yaw, w] of d.signs) {
      const [cx, cy] = cell(Math.min(31, words.indexOf(w)));
      // Yaw points to the runway's traffic... the face looks back at whoever taxies towards it.
      const fx = Math.sin(yaw), fz = Math.cos(yaw), W2 = 1.8, y0 = 0.35, y1 = 1.25;
      for (const s of [1, -1]) {
        const nx = fx * s, nz = fz * s, lx = -nz * W2, lz = nx * W2, ox = x + nx * 0.12, oz = z + nz * 0.12;
        const uvs = [[cx, cy + ch], [cx + cw, cy + ch], [cx + cw, cy], [cx, cy]].map(([u, v]) => [u / 1024, 1 - v / 512]);
        quad([[ox - lx, y0, oz - lz], [ox + lx, y0, oz + lz], [ox + lx, y1, oz + lz], [ox - lx, y1, oz - lz]].map(([a, b, c]) => [a, b, c]), [nx, 0, nz], uvs);
      }
    }
    if (idx.length) this.swap(this.signs, { position: new Float32Array(pos), normal: new Float32Array(nrm), uv: new Float32Array(st) }, new Uint16Array(idx));

    // Windsocks: a pole and a striped cone, all pointing with the day's wind.
    const parts: THREE.BufferGeometry[] = [];
    const paint = (q: THREE.BufferGeometry, hex: number) => {
      const c = new THREE.Color(hex), n = q.getAttribute('position').count, a = new Float32Array(n * 3);
      for (let i = 0; i < n; i++) c.toArray(a, i * 3);
      q.setAttribute('color', new THREE.BufferAttribute(a, 3));
      q.deleteAttribute('uv');
      return q;
    };
    for (const [x, z] of d.windsocks) {
      parts.push(paint(new THREE.CylinderGeometry(0.07, 0.1, 6, 6).translate(x, 3, z), 0xe8e8e4));
      for (let i = 0; i < 5; i++) {
        const c = new THREE.CylinderGeometry(0.42 - i * 0.055, 0.42 - (i + 1) * 0.055, 0.7, 10, 1, true);
        c.rotateZ(Math.PI / 2 + 0.16).translate(0.45 + i * 0.69, 5.9 - i * 0.11, 0).rotateY(0.7).translate(x, 0, z);
        parts.push(paint(c, i % 2 ? 0xf2f2ee : 0xf0641e));
      }
    }
    if (parts.length) {
      const m = merged(parts);
      this.swap(this.socks, m.attrs, m.idx);
    }
  }

  private placeTrucks(d: AirportData, o: { x: number; z: number }) {
    const roads = d.service.map((l) => new Path(Array.from({ length: l.length / 2 }, (_, k) => [l[k * 2] + o.x, l[k * 2 + 1] + o.z] as P2)));
    roads.slice(0, 9).forEach((p, i) => this.cars.push({ kind: [0, 3, 1, 2, 0, 0, 3, 2, 1][i], x: 0, z: 0, yaw: 0, v: 0, s: p.len * ((i * 0.37) % 1), dir: i % 2 ? 1 : -1, path: p, id: 0 }));
    // Some stand by the planes: a tug at the hold, a fuel truck under a wing.
    this.parked.forEach((p, i) => {
      if (p.cls === 2 || i % 4) return;
      const kind = i % 8 ? 2 : 0, h = [Math.sin(p.yaw), Math.cos(p.yaw)], side = i % 3 ? 1 : -1, off = p.cls ? 11 : 8, back = p.cls ? -12 : -7;
      this.cars.push({ kind, x: p.x + h[0] * back - h[1] * off * side, z: p.z + h[1] * back + h[0] * off * side, yaw: p.yaw + (kind ? 0.1 : 0), v: 0, s: 0, dir: 1, path: null, id: 0 });
    });
  }

  private switch(on: boolean) {
    this.active = this.root.visible = on;
    if (on) return;
    for (const ids of this.statics.values()) for (const id of ids) this.game.sim.removeStatic(id);
    this.statics.clear();
    for (const f of this.flights) this.loose(f);
    for (const c of this.cars) if (c.id) {
      this.game.sim.removeNpc(c.id);
      c.id = 0;
    }
    for (const v of this.voices) v.set(0, 1, 0, 0, 1);
  }

  // --- Flights -------------------------------------------------------------------------------------
  private enter(f: Flight, stage: Stage, s = 0) {
    f.stage = stage;
    f.s = s;
    f.t = 0;
    if (stage === 'final') f.v = 70;
  }

  /** On a path: the wheels follow it, the nose follows the wheels. `back` = going tail first. */
  private along(f: Flight, p: Path, yawFrom?: number, yawTo?: number) {
    const q = f.pose, c = this.classes[q.cls], half = c.length * 0.19;
    if (yawFrom === undefined) {
      p.sample(f.s + half, pA);
      p.sample(f.s - half, pB);
      const dx = pA.x - pB.x, dz = pA.z - pB.z;
      if (dx * dx + dz * dz > 1) q.yaw += angle(Math.atan2(dx, dz) - q.yaw) * 0.12;
    } else {
      const t = f.s / p.len, k = t * t * (3 - 2 * t);
      q.yaw = yawFrom + angle(yawTo! - yawFrom) * k;
    }
    p.sample(f.s, pA);
    q.x = pA.x;
    q.z = pA.z;
    q.y = 0.04;
    q.pitch = q.roll = 0;
    q.gear = 0;
  }

  private headingOf(p: Path, end: boolean) {
    const n = p.p.length, [a, b] = end ? [p.p[n - 2], p.p[n - 1]] : [p.p[0], p.p[1]];
    return Math.atan2(b[0] - a[0], b[1] - a[1]);
  }

  /** On or over the runway: `s` metres from its start, `y` up. */
  private onRunway(f: Flight, y: number, pitch: number) {
    const q = f.pose;
    q.x = f.from[0] + f.u[0] * f.s;
    q.z = f.from[1] + f.u[1] * f.s;
    q.y = 0.04 + y;
    q.yaw = Math.atan2(f.u[0], f.u[1]);
    q.pitch = pitch;
    q.roll = 0;
  }

  /** How fast to taxi here: slower in bends and before `end`. */
  private taxiSpeed(f: Flight, p: Path, end: number) {
    const q = f.pose;
    p.sample(f.s + 32, pA);
    const bend = Math.abs(angle(Math.atan2(pA.x - q.x, pA.z - q.z) - q.yaw));
    const want = Math.min(12 - 8 * Math.min(1, bend / 0.7), Math.sqrt(Math.max(0, 2 * 0.7 * (end - f.s))) + 0.25);
    return want;
  }

  private fly(f: Flight, dt: number) {
    Object.assign(f.was, f.pose);
    const q = f.pose, free = this.busy[f.runway] === null;
    f.t += dt;
    let want = 0;
    switch (f.stage) {
      case 'stand':
        f.thrust = 0;
        if ((f.s += dt) > 60) this.enter(f, 'push');
        break;
      case 'push': {
        f.v = Math.min(1.7, f.v + dt * 0.3);
        f.s += f.v * dt;
        f.thrust = Math.min(0.12, f.t * 0.004);
        this.along(f, f.push, f.stand.yaw, this.headingOf(f.out, false));
        if (f.s >= f.push.len) {
          f.v = 0;
          this.enter(f, 'out');
        }
        break;
      }
      case 'out': {
        // Waits short of the runway until it is free.
        const stop = f.out.len - 170, clear = this.busy[f.runway] === f || f.s > stop + 4;
        if (!clear && free && f.s > stop - 60) this.busy[f.runway] = f;
        want = f.t < 6 && f.s < 1 ? 0 : this.taxiSpeed(f, f.out, clear || this.busy[f.runway] === f ? f.out.len : stop);
        f.thrust += ((want > f.v ? 0.32 : 0.14) - f.thrust) * Math.min(1, dt);
        f.v += Math.max(-1.4 * dt, Math.min(0.6 * dt, want - f.v));
        f.s += f.v * dt;
        this.along(f, f.out);
        if (f.s >= f.out.len - 1.5) {
          this.busy[f.runway] = f;
          const s = (q.x - f.from[0]) * f.u[0] + (q.z - f.from[1]) * f.u[1];
          f.v = 0;
          this.enter(f, 'hold', s);
        }
        break;
      }
      case 'hold':
        q.yaw += angle(Math.atan2(f.u[0], f.u[1]) - q.yaw) * Math.min(1, dt * 1.5);
        f.thrust += (0.3 - f.thrust) * dt;
        if (f.t > 5) this.enter(f, 'roll', f.s);
        break;
      case 'roll': {
        f.thrust += (1 - f.thrust) * Math.min(1, dt * 0.7);
        f.v += 2.35 * f.thrust * dt;
        f.s += f.v * dt;
        const vr = [70, 78, 58][q.cls], nose = Math.max(0, Math.min(1, (f.v - vr) / 7));
        this.onRunway(f, 0, nose * 9 * DEG);
        this.tilt(q);
        if (nose >= 1) this.enter(f, 'climb', f.s);
        break;
      }
      case 'climb': {
        f.v = Math.min(98, f.v + dt * 0.9);
        f.s += f.v * dt;
        // The climb steepens over the first few seconds.
        const k = Math.min(1, f.t / 6), y = q.y - 0.04 + f.v * Math.sin(k * 8.5 * DEG) * dt;
        q.gear = Math.max(0, Math.min(1, (f.t - 5) / 5));
        this.onRunway(f, y, (9 + 5 * k) * DEG);
        if (f.t > 22) this.free(f);
        // Banks away once well clear of the field.
        q.roll = Math.min(1, Math.max(0, (f.t - 30) / 8)) * 0.06;
        f.thrust = 0.92;
        if (f.s > SKY + 2500) this.enter(f, 'away');
        break;
      }
      case 'away':
        q.y = -500;
        f.thrust = 0;
        if (f.t > 18 && free) {
          this.busy[f.runway] = f;
          this.enter(f, 'final', -6200);
        }
        break;
      case 'final': {
        // Three degrees down to the touchdown point, then the flare.
        const td = f.thr + 340, left = td - f.s;
        f.v = Math.max(66, f.v - dt * 0.12);
        f.s += f.v * dt;
        const slope = Math.max(0, left) * Math.tan(3 * DEG), fl = Math.max(0, 1 - Math.max(0, left) / 330);
        // Rounds out: the last stretch of the slope is flown ever flatter.
        const y = left > 330 ? slope : Math.max(0, left / 330) ** 1.7 * 330 * Math.tan(3 * DEG);
        this.onRunway(f, y, (2.5 + 3.5 * fl) * DEG);
        q.gear = 0;
        f.thrust = 0.34 - fl * 0.2;
        if (left <= 0) {
          this.enter(f, 'stop', f.s);
        }
        break;
      }
      case 'stop': {
        // Nose down, brakes and reverse thrust, off at the exit.
        const left = Math.max(1, f.exit - f.s), need = Math.max(0, (f.v * f.v - 81) / (2 * left));
        f.v = Math.max(9, f.v - Math.min(2.8, Math.max(need, f.v > 30 ? 1.2 : 0)) * dt);
        f.s += f.v * dt;
        f.thrust = f.t > 2 && f.v > 32 ? 0.7 : 0.12;
        const nose = Math.max(0, 1 - f.t / 3.5);
        this.onRunway(f, 0, 6 * DEG * nose);
        this.tilt(q);
        if (f.s >= f.exit) this.enter(f, 'in', 0);
        break;
      }
      case 'in': {
        want = this.taxiSpeed(f, f.in, f.in.len);
        f.thrust += (0.18 - f.thrust) * Math.min(1, dt);
        f.v += Math.max(-1.4 * dt, Math.min(0.6 * dt, want - f.v));
        f.s += f.v * dt;
        this.along(f, f.in);
        if (f.s > 190) this.free(f);
        if (f.s >= f.in.len - 1) {
          f.v = 1;
          f.was.yaw = q.yaw;
          f.push.p.length && this.enter(f, 'dock');
        }
        break;
      }
      case 'dock': {
        f.v = Math.min(2.4, f.v + dt * 0.3);
        f.s += f.v * dt;
        const p = f.dock, back = p.len - f.s;
        p.sample(back, pA);
        const from = this.headingOf(f.in, true), t = Math.min(1, f.s / p.len), k = t * t * (3 - 2 * t);
        q.yaw = from + angle(f.stand.yaw - from) * k;
        q.x = pA.x;
        q.z = pA.z;
        f.thrust = 0.1 * (1 - t);
        if (back <= 0) {
          Object.assign(q, f.stand);
          f.v = 0;
          this.enter(f, 'stand');
        }
        break;
      }
    }
    f.vx = (q.x - f.was.x) / dt;
    f.vz = (q.z - f.was.z) / dt;
    if (Math.hypot(q.x - f.was.x, q.z - f.was.z) > 60) Object.assign(f.was, q);
  }

  /** Nose up on the ground: turns about the main wheels, not its middle. */
  private tilt(q: Pose) {
    q.y += Math.sin(q.pitch) * this.classes[q.cls].length * 0.045;
  }

  private free(f: Flight) {
    if (this.busy[f.runway] === f) this.busy[f.runway] = null;
  }

  // --- Solid things -----------------------------------------------------------------------------------
  /** Boxes for the planes near the car: parked ones as walls, moving ones as moving walls. */
  private solid(dt: number, x: number, z: number) {
    const { sim } = this.game;
    if ((this.solidT -= dt) <= 0) {
      this.solidT = 0.3;
      this.parked.forEach((p, i) => {
        const near = Math.abs(p.x - x) < SOLID && Math.abs(p.z - z) < SOLID, has = this.statics.get(i);
        if (near && !has) {
          const quat: [number, number, number, number] = [0, Math.sin(p.yaw / 2), 0, Math.cos(p.yaw / 2)];
          this.statics.set(i, this.hull(p.cls).map((b) => sim.addBox([b[2], b[3], b[4]], [p.x + Math.sin(p.yaw) * b[1] + Math.cos(p.yaw) * b[0], b[5], p.z + Math.cos(p.yaw) * b[1] - Math.sin(p.yaw) * b[0]], quat)));
        } else if (!near && has) {
          for (const id of has) sim.removeStatic(id);
          this.statics.delete(i);
        }
      });
    }
    for (const f of this.flights) {
      const q = f.pose;
      if (Math.abs(q.x - x) > SOLID || Math.abs(q.z - z) > SOLID || q.y > 40) {
        if (f.boxes.length) this.loose(f);
        continue;
      }
      const hull = this.hull(q.cls);
      if (!f.boxes.length) f.boxes = hull.map((b) => sim.addNpc(b[2], b[3], b[4]));
      const sn = Math.sin(q.yaw), cs = Math.cos(q.yaw);
      hull.forEach((b, i) => {
        const bx = q.x + sn * b[1] + cs * b[0], bz = q.z + cs * b[1] - sn * b[0];
        // (A moving box is placed by its base, a fixed one by its middle.)
        this.npc.put(f.boxes[i], bx, q.y + b[5] - b[3], bz, q.yaw, f.vx, f.vz);
        this.npcAt.set(f.boxes[i], { x: bx, z: bz, yaw: q.yaw, vx: f.vx, vz: f.vz, hw: b[2], hl: b[4], mass: [60000, 200000, 12000][q.cls] });
      });
    }
  }

  private hulls: number[][][] = [];
  /** [x, z, half width, half height, half length, height of the middle]: body, engines, wheels. */
  private hull(cls: number) {
    return (this.hulls[cls] ??= (() => {
      const c = this.classes[cls], e = c.lights.engine, big = [1.15, 1.8, 0.5][cls], low = c.height - c.R * 0.86, top = c.height + c.R;
      const wheel = c.R * 0.35, y = (low + top) / 2, h = (top - low) / 2, gear = [3.4, 5, 1.5][cls], bogie = [0.6, 1.5, 0.4][cls];
      return [
        [0, 0, c.R * 0.8, h, c.length / 2 - 0.5, y],
        [e[0], e[2], big, big, big * 1.6, e[1]],
        [-e[0], e[2], big, big, big * 1.6, e[1]],
        [0, c.lights.nose[2], wheel * 0.6, low / 2, 0.5, low / 2],
        [gear, c.lights.top[2] - c.length * 0.035, wheel * 0.7, low / 2, bogie, low / 2],
        [-gear, c.lights.top[2] - c.length * 0.035, wheel * 0.7, low / 2, bogie, low / 2],
      ];
    })());
  }

  private loose(f: Flight) {
    for (const id of f.boxes) this.game.sim.removeNpc(id);
    f.boxes.length = 0;
  }

  stepBoxes() {
    if (this.active) this.npc.step();
  }

  hitBy(p: Body2): Share | null {
    if (!this.active) return null;
    // A plane gives nothing back: the car takes the whole blow, as off a wall.
    for (const b of this.npcAt.values()) if (Math.hypot(b.x - p.x, b.z - p.z) < b.hl + p.hl + 1) return { k: 0, cx: p.x, cz: p.z };
    return null;
  }

  // --- Ground vehicles --------------------------------------------------------------------------------
  private drive(dt: number, x: number, z: number) {
    const { sim } = this.game;
    for (const m of this.trucks) m.count = 0;
    for (const c of this.cars) {
      if (c.path) {
        // Stops for the car in front of it.
        const ax = x - c.x, az = z - c.z, fx = Math.sin(c.yaw), fz = Math.cos(c.yaw), ahead = ax * fx + az * fz, off = Math.abs(ax * fz - az * fx);
        const want = ahead > 0 && ahead < 16 && off < 3 ? 0 : 7;
        c.v += Math.max(-5 * dt, Math.min(2 * dt, want - c.v));
        c.s += c.v * c.dir * dt;
        if (c.s > c.path.len - 3 || c.s < 3) {
          c.dir = c.s < 3 ? 1 : -1;
          c.s = Math.max(3, Math.min(c.path.len - 3, c.s));
        }
        c.path.sample(c.s + 2.5 * c.dir, pA);
        c.path.sample(c.s - 2.5 * c.dir, pB);
        const w = Math.atan2(pA.x - pB.x, pA.z - pB.z);
        c.yaw += angle(w - c.yaw) * Math.min(1, dt * 4);
        // Keeps to the left.
        const lx = Math.cos(w) * 1.6, lz = -Math.sin(w) * 1.6;
        c.x = (pA.x + pB.x) / 2 + lx;
        c.z = (pA.z + pB.z) / 2 + lz;
      }
      const dx = c.x - x, dz = c.z - z, d2 = dx * dx + dz * dz, k = GROUND_KINDS[c.kind];
      if (d2 < 70 * 70) {
        if (!c.id) c.id = sim.addNpc(k.hw, k.h, k.hl);
        const vx = Math.sin(c.yaw) * c.v, vz = Math.cos(c.yaw) * c.v;
        this.npc.put(c.id, c.x, 0.1, c.z, c.yaw, vx, vz);
        this.npcAt.set(c.id, { x: c.x, z: c.z, yaw: c.yaw, vx, vz, hw: k.hw, hl: k.hl, mass: 9000 });
      } else if (c.id) {
        sim.removeNpc(c.id);
        c.id = 0;
      }
      const m = this.trucks[c.kind];
      if (d2 > 520 * 520 || m.count >= 14 || !this.sees(c.x, 1, c.z, k.hl)) continue;
      this.m4.makeRotationY(c.yaw).setPosition(c.x, 0.03, c.z);
      m.setMatrixAt(m.count++, this.m4);
    }
    for (const m of this.trucks) {
      m.visible = m.count > 0;
      if (m.count) m.instanceMatrix.needsUpdate = true;
    }
  }

  // --- Drawing -------------------------------------------------------------------------------------------
  private sees(x: number, y: number, z: number, r: number) {
    this.ball.center.set(x, y, z);
    this.ball.radius = r;
    return this.frustum.intersectsSphere(this.ball);
  }

  private draw() {
    for (const c of this.fleets) for (const l of c) l.n = 0;
    const e = this.eye, thick = this.game.env.fog.far < 200 ? this.game.env.fog.far * 5 : Infinity;
    const put = (p: Pose, was: Pose | null, reach: number) => {
      const d = Math.hypot(p.x - e.x, p.y - e.y, p.z - e.z), c = this.classes[p.cls], r = c.length * 0.62;
      if (d > reach || d > thick + r || (!this.sees(p.x, p.y + c.height, p.z, r) && d > 70)) return;
      const [near, far] = this.fleets[p.cls];
      if (d - r < FULL && near.n < near.cap) near.put(p, was);
      else far.put(p, was);
    };
    for (const p of this.parked) put(p, null, FAR_PLANE);
    const g = this.moving;
    g.n = 0;
    for (const f of this.flights) {
      if (f.stage === 'away') continue;
      put(f.pose, f.was, SKY);
      this.lamps(f, g);
    }
    for (const c of this.fleets) for (const l of c) l.flush();
    g.mesh.visible = g.n > 0;
    g.flush();
  }

  /** Red left, green right, white tail, strobes and the beacon; landing lights on and near the runway. */
  private lamps(f: Flight, g: Glows) {
    if (f.stage === 'stand' && f.thrust <= 0) return;
    const q = f.pose, l = this.classes[q.cls].lights;
    const cy = Math.cos(q.yaw), sy = Math.sin(q.yaw), cp = Math.cos(q.pitch), sp = Math.sin(q.pitch);
    const at = (p: number[], mx: number, size: number, r: number, gr: number, b: number, blink = 0) => {
      const x = p[0] * mx, y = p[1] * cp + p[2] * sp, z = p[2] * cp - p[1] * sp;
      g.put(q.x + x * cy + z * sy, q.y + y, q.z + z * cy - x * sy, size, r, gr, b, blink);
    };
    at(l.left, 1, 0.5, 1, 0.08, 0.05);
    at(l.left, -1, 0.5, 0.05, 1, 0.3);
    at(l.tail, 1, 0.4, 1, 0.95, 0.85);
    at(l.top, 1, 0.8, 1, 0.1, 0.05, 2);
    at(l.bottom, 1, 0.8, 1, 0.1, 0.05, 2);
    if (f.stage === 'push') return;
    at(l.left, 1, 1.1, 1, 1, 1, 1);
    at(l.left, -1, 1.1, 1, 1, 1, 1);
    // Landing lights only shine forwards.
    const dx = this.eye.x - q.x, dz = this.eye.z - q.z, d = Math.hypot(dx, dz) || 1, face = (dx * sy + dz * cy) / d;
    if (face > 0.5 && f.stage !== 'in' && f.stage !== 'dock') at(l.nose, 1, 1 + face * 1.6, 1.6 * face, 1.55 * face, 1.4 * face);
  }

  // --- Forces and sound -------------------------------------------------------------------------------------
  private vel = { x: 0, y: 0, z: 0 };
  /** Behind the engines the car is pushed away, hard at full power. */
  private blast(dt: number, x: number, z: number) {
    const { sim } = this.game, y = sim.curr[S.pos + 1];
    for (const f of this.flights) {
      if (f.thrust < 0.2) continue;
      const q = f.pose, c = this.classes[q.cls], dx = x - q.x, dz = z - q.z, fx = Math.sin(q.yaw), fz = Math.cos(q.yaw);
      const behind = -(dx * fx + dz * fz) - 2, off = Math.abs(dx * fz - dz * fx), reach = c.length * (0.6 + 2.4 * f.thrust);
      if (behind < 0 || behind > reach || off > c.lights.engine[0] + 3 + behind * 0.12 || Math.abs(y - q.y - 1) > 7) continue;
      const a = f.thrust * f.thrust * 11 * (1 - behind / reach);
      // Not past the speed of the air itself.
      const v = sim.carVelocity(this.vel);
      if (-(v.x * fx + v.z * fz) > 34) continue;
      const m = (sim.getParam(sim.paramIndex('mass')) || 1200) * a * dt;
      sim.applyCarImpulse(-fx * m, 0, -fz * m, x, y, z);
    }
  }

  private loud: { f: Flight | null; g: number }[] = [{ f: null, g: 0 }, { f: null, g: 0 }];
  private sound(dt: number) {
    if (!this.voices.length) return;
    // The two loudest engines get a voice each.
    const [a, b] = this.loud;
    a.f = b.f = null;
    a.g = b.g = 0;
    if (dt > 0) for (const f of this.flights) {
      if (f.thrust < 0.02) continue;
      const q = f.pose, d = Math.hypot(q.x - this.eye.x, q.y - this.eye.y, q.z - this.eye.z), g = (0.12 + f.thrust ** 1.5 * 1.5) * Math.min(1, 45 / (d + 12));
      if (g > a.g) {
        b.f = a.f;
        b.g = a.g;
        a.f = f;
        a.g = g;
      } else if (g > b.g) {
        b.f = f;
        b.g = g;
      }
    }
    this.loud.forEach((l, i) => {
      if (!l.f) return this.voices[i].set(0, 1, 0, 0, 1);
      const q = l.f.pose, dx = q.x - this.eye.x, dy = q.y - this.eye.y, dz = q.z - this.eye.z, d = Math.hypot(dx, dy, dz) || 1;
      const closing = -((l.f.vx - this.eyeV.x) * dx + (l.f.vz - this.eyeV.z) * dz) / d;
      const pitch = 343 / (343 - Math.max(-90, Math.min(90, closing)));
      const e = this.game.camera.matrixWorld.elements, pan = (dx * e[0] + dz * e[2]) / d;
      // Whine from the front, roar from behind.
      const ahead = -(dx * Math.sin(q.yaw) + dz * Math.cos(q.yaw)) / d;
      this.voices[i].set(l.g, pitch, l.f.thrust, pan * 0.8, d, ahead);
    });
  }
}

/** A jet engine: a low roar, a hiss, and the fan's whine. */
class Voice {
  private gain: GainNode;
  private roar: BiquadFilterNode;
  private roarG: GainNode;
  private hiss: GainNode;
  private noise: AudioBufferSourceNode;
  private whine: OscillatorNode[] = [];
  private whineG: GainNode;
  private pan: StereoPannerNode;
  private quiet = true;
  constructor(private ctx: AudioContext, out: AudioNode) {
    this.gain = ctx.createGain();
    this.gain.gain.value = 0;
    this.pan = ctx.createStereoPanner();
    this.gain.connect(this.pan).connect(out);
    this.noise = ctx.createBufferSource();
    this.noise.buffer = noiseBuffer(ctx, 3);
    this.noise.loop = true;
    this.roar = ctx.createBiquadFilter();
    this.roar.type = 'lowpass';
    this.roar.frequency.value = 300;
    this.roar.Q.value = 0.5;
    this.roarG = ctx.createGain();
    this.noise.connect(this.roar).connect(this.roarG).connect(this.gain);
    const band = ctx.createBiquadFilter();
    band.type = 'bandpass';
    band.frequency.value = 2600;
    band.Q.value = 0.6;
    this.hiss = ctx.createGain();
    this.hiss.gain.value = 0;
    this.noise.connect(band).connect(this.hiss).connect(this.gain);
    this.whineG = ctx.createGain();
    this.whineG.gain.value = 0;
    for (const [k, v] of [[1, 0.6], [1.51, 0.3], [2.02, 0.18]]) {
      const o = ctx.createOscillator(), g = ctx.createGain();
      o.type = 'sine';
      o.frequency.value = 1100 * k;
      g.gain.value = v;
      o.connect(g).connect(this.whineG);
      o.start();
      this.whine.push(o);
    }
    this.whineG.connect(this.gain);
    this.noise.start();
  }

  set(level: number, pitch: number, thrust: number, pan: number, dist: number, ahead = 0) {
    if (level <= 0.001 && this.quiet) return;
    this.quiet = level <= 0.001;
    const t = this.ctx.currentTime, k = 0.09;
    this.gain.gain.setTargetAtTime(Math.min(0.9, level) * 0.75, t, this.quiet ? 0.25 : k);
    if (this.quiet) return;
    // Far off only the rumble is left.
    const air = Math.exp(-dist / 700);
    this.noise.playbackRate.setTargetAtTime((0.65 + thrust * 0.5) * pitch, t, k);
    this.roar.frequency.setTargetAtTime(140 + (260 + thrust * 900) * air, t, k);
    this.roarG.gain.setTargetAtTime(0.7 + thrust * 1.1 * (1 - ahead * 0.35), t, k);
    this.hiss.gain.setTargetAtTime(0.32 * thrust * air, t, k);
    this.whineG.gain.setTargetAtTime(0.055 * air * air * (0.75 + ahead * 0.5) * (0.5 + thrust * 0.5), t, k);
    this.whine.forEach((o, i) => o.frequency.setTargetAtTime([1, 1.51, 2.02][i] * (620 + thrust * 1500) * pitch, t, k));
    this.pan.pan.setTargetAtTime(Math.max(-1, Math.min(1, pan)), t, k);
  }
}

function boxes(list: Box[]): THREE.BufferGeometry {
  const parts = list.map(([x, y, z, hx, hy, hz, hex]) => {
    const g = new THREE.BoxGeometry(hx * 2, hy * 2, hz * 2).translate(x, y, z), c = new THREE.Color(hex), n = g.getAttribute('position').count, a = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) c.toArray(a, i * 3);
    g.setAttribute('color', new THREE.BufferAttribute(a, 3));
    return g;
  });
  const m = merged(parts), g = new THREE.BufferGeometry();
  for (const [k, a] of Object.entries(m.attrs)) g.setAttribute(k, new THREE.BufferAttribute(a, 3));
  g.setIndex(new THREE.BufferAttribute(m.idx, 1));
  return g;
}

/** Position, normal and colour of several geometries as one. */
function merged(parts: THREE.BufferGeometry[]) {
  const names = ['position', 'normal', 'color'] as const, n = parts.reduce((s, g) => s + g.getAttribute('position').count, 0);
  const attrs: Record<string, Float32Array> = Object.fromEntries(names.map((k) => [k, new Float32Array(n * 3)])), idx: number[] = [];
  let at = 0;
  for (const g of parts) {
    for (const k of names) attrs[k].set(g.getAttribute(k).array as Float32Array, at * 3);
    const ix = g.index!;
    for (let i = 0; i < ix.count; i++) idx.push(ix.getX(i) + at);
    at += g.getAttribute('position').count;
    g.dispose();
  }
  return { attrs, idx: n < 65536 ? new Uint16Array(idx) : new Uint32Array(idx) };
}
