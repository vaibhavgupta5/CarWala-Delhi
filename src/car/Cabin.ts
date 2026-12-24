import * as THREE from 'three/webgpu';
import {
  highpModelNormalViewMatrix,
  highpModelViewMatrix,
  context,
  Fn, If, Loop, abs, acos, atan, attribute, cos, dot, exp, float, floor, fract, fwidth, length, max, min, mix, mod, normalLocal, normalize, positionLocal, positionWorld, reflect,
  sin, smoothstep, step, texture, uniform, uniformArray, uv, vec2, vec3, vec4, int,
} from 'three/tsl';
import { S } from '../sim/SimBridge';
import type { BuiltCar } from '../cars/CarModel';
import type { CarDef } from '../cars/catalog';
import { ball, merge, pipe, rod, roundBox, turned, type P3 } from '../cars/models/surf';
import type { Seat, SeatKind } from './Seat';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type N = any;

/** What the cabin needs to know about the world each frame. */
export interface CabinView {
  /** 0 day … 1 night. */
  night: number;
  /** Falling rain 0..1. */
  rain: number;
  /** Colour of the haze at the horizon. */
  haze: THREE.Color;
  /** Vehicles near the car, for the mirror (world space). */
  traffic?: readonly { x: number; z: number; half: readonly number[]; color: number; gone?: unknown }[];
}

/** Top of the speedometer's scale (km/h); 220 for the rest. */
const SCALE: Record<string, number> = { chhotu: 140, dabba: 140, tuktuk: 120, bullet: 160, wagonr: 180, bijli: 180, toofan: 280, kitsune: 280, aandhi: 280, raftaar: 360, armado: 180, beast: 200, f1: 400, arjun: 100 };
/** Dials sweep three quarters of a turn, from lower left to lower right. */
const A0 = (225 * Math.PI) / 180, SWEEP = (270 * Math.PI) / 180;
const TW = 1024, TH = 512, STRIP = 80, FACE = TH - STRIP, GLYPHS = '0123456789RND- ';
/** The rim follows the road wheels up to about this far (hands stay on it). */
const TURN = 1.3;
const PERIOD = 1.45;

const col = new THREE.Color();
/** Plain-coloured parts merged into one vertex-coloured geometry (position, normal, colour). */
class Kit {
  private list: THREE.BufferGeometry[] = [];
  add(hex: number, ...geos: THREE.BufferGeometry[]) {
    const g = merge(geos), n = g.attributes.position.count, c = new Float32Array(n * 3);
    for (const k of Object.keys(g.attributes)) if (k !== 'position' && k !== 'normal') g.deleteAttribute(k);
    col.setHex(hex);
    for (let i = 0; i < n; i++) (c[i * 3] = col.r), (c[i * 3 + 1] = col.g), (c[i * 3 + 2] = col.b);
    g.setAttribute('color', new THREE.BufferAttribute(c, 3));
    this.list.push(g);
    return this;
  }
  done() {
    // (Already tidied: same attributes, so they join as they are.)
    const col3 = this.list.map((g) => (g.index ? g.toNonIndexed() : g)), out = new THREE.BufferGeometry();
    for (const k of ['position', 'normal', 'color']) {
      const a = col3.map((g) => g.attributes[k].array as Float32Array), all = new Float32Array(a.reduce((q, v) => q + v.length, 0));
      let o = 0;
      for (const v of a) all.set(v, o), (o += v.length);
      out.setAttribute(k, new THREE.BufferAttribute(all, 3));
    }
    return out;
  }
}

const SKIN = 0x8d5a3b, BLACK = 0x17181a, SOFT = 0x232427, SILVER = 0x9a9ea3;

/** A right hand round the rim at `a` (rad above three o'clock); mirrored for the left. Returns its wrist. */
function hand(k: Kit, r: number, a: number, side: 1 | -1, colour: number) {
  const g: THREE.BufferGeometry[] = [
    ball(0.021, 0.043, 0.031, 0.033, -0.002, 0.002, 12, 9),
    pipe([[0.03, 0.012, 0.02], [0.02, 0.036, 0.028], [0.004, 0.058, 0.023]], (t) => 0.0125 - t * 0.0035, { seg: 6, radial: 7 }),
    pipe([[0.036, -0.012, 0.004], [0.047, -0.038, 0.02], [0.056, -0.066, 0.04]], (t) => 0.029 - t * 0.004, { seg: 5, radial: 9 }),
  ];
  for (let i = 0; i < 4; i++) {
    const y = 0.031 - i * 0.0205;
    g.push(pipe([[0.036, y, -0.016], [0.014, y, -0.034], [-0.012, y, -0.029], [-0.026, y, -0.008], [-0.017, y, 0.013]], (t) => 0.0105 - t * 0.0025, { seg: 8, radial: 6 }));
  }
  const m = new THREE.Matrix4().makeRotationZ(a).multiply(new THREE.Matrix4().makeTranslation(r, 0, 0));
  if (side < 0) m.premultiply(new THREE.Matrix4().makeScale(-1, 1, 1));
  k.add(colour, ...g.map((q) => {
    q.applyMatrix4(m);
    if (side < 0 && q.index) for (let i = 0, ix = q.index.array; i < ix.length; i += 3) { const t = ix[i + 1]; ix[i + 1] = ix[i + 2]; ix[i + 2] = t; }
    return q;
  }));
  return new THREE.Vector3(0.055, -0.062, 0.037).applyMatrix4(m);
}

/** The steering wheel, facing +z, its hub at the origin. */
function wheelGeo(k: Kit, kind: SeatKind, r: number) {
  const circle = (R: number, n: number, flat = -9): P3[] => Array.from({ length: n }, (_, i) => { const a = (i / n) * Math.PI * 2; return [Math.cos(a) * R, Math.max(Math.sin(a) * R, flat), 0]; });
  if (kind === 'f1') {
    k.add(0x0d0e10, roundBox(0.19, 0.118, 0.022, 0.01, 0, 0, 0), roundBox(0.2, 0.03, 0.02, 0.008, 0, 0.055, 0), roundBox(0.12, 0.03, 0.02, 0.008, 0, -0.068, 0));
    for (const s of [1, -1]) k.add(0x202225, pipe([[s * 0.098, 0.062, 0], [s * 0.122, 0.05, 0.002], [s * 0.128, 0, 0.004], [s * 0.12, -0.05, 0.002], [s * 0.09, -0.066, 0]], 0.0145, { seg: 18, radial: 9 }));
    for (const [x, y, c] of [[-0.077, 0.036, 0xd22a1e], [0.077, 0.036, 0x2a7de0], [-0.077, 0.012, 0xe5c21a], [0.077, 0.012, 0x2fae4a], [-0.077, -0.014, 0xf0f0ee], [0.077, -0.014, 0xe07a18]] as const) k.add(c, turned([[0.0075, 0], [0.007, 0.007], [0, 0.0075]], [x, y, 0.011], [0, 0, 1], 12));
    for (const x of [-0.05, 0, 0.05]) k.add(0x3a3d42, turned([[0.013, 0], [0.012, 0.01], [0, 0.011]], [x, -0.05, 0.011], [0, 0, 1], 16));
    k.add(0xe8e8e8, ...[-0.05, 0, 0.05].map((x) => roundBox(0.002, 0.009, 0.002, 0, x, -0.046, 0.0225)));
    k.add(SILVER, ...[1, -1].map((s) => roundBox(0.05, 0.026, 0.003, 0.001, s * 0.085, 0.034, -0.026)));
    return;
  }
  const flat = kind === 'sport' ? -r * 0.86 : -9, thin = kind === 'old' ? 0.0115 : kind === 'truck' ? 0.0135 : 0.0155;
  k.add(BLACK, pipe(circle(r, 28, flat), thin, { closed: true, seg: 64, radial: 10, section: [1, 1.12] }));
  if (kind === 'old') {
    // Two broad flat spokes and a wide padded horn bar.
    k.add(BLACK, ...[1, -1].map((s) => pipe([[s * 0.05, -0.008, -0.02], [s * 0.11, -0.012, -0.018], [s * r, -0.03, -0.001]], 0.012, { seg: 8, radial: 8, section: [0.6, 1.7] })), roundBox(0.17, 0.07, 0.04, 0.016, 0, -0.012, -0.012), pipe([[0, -0.03, -0.02], [0, -r * 0.6, -0.014], [0, -r, 0]], 0.009, { seg: 6, radial: 7, section: [1.3, 0.6] }));
    k.add(0x55585c, turned([[0.014, 0], [0.013, 0.003], [0, 0.0035]], [0, -0.01, 0.008], [0, 0, 1], 18));
    return;
  }
  const spokes: [number, number][] = kind === 'truck' ? [[0.05, 1], [Math.PI - 0.05, 1], [-Math.PI / 2 - 0.45, 0.8], [-Math.PI / 2 + 0.45, 0.8]] : [[-0.06, 1.15], [Math.PI + 0.06, 1.15], [-Math.PI / 2, 1.3]];
  for (const [a, w] of spokes) {
    const c = Math.cos(a), s = Math.max(Math.sin(a), flat / r), R = r * Math.hypot(c, s);
    k.add(SOFT, pipe([[c * 0.045, s * 0.04, -0.018], [c * R * 0.62, s * R * 0.62, -0.012], [c * R, s * R, -0.001]], (t) => 0.0125 - 0.003 * t, { seg: 8, radial: 8, section: [0.55, 1.6 * w] }));
    if (kind !== 'truck') k.add(SILVER, pipe([[c * 0.072, s * 0.066, -0.004], [c * R * 0.62, s * R * 0.62, -0.0035], [c * R * 0.88, s * R * 0.88, 0.0025]], (t) => 0.0065 - 0.0025 * t, { seg: 6, radial: 6, section: [0.35, 1.3] }));
  }
  // Airbag pad, its ring where the badge goes, thumb buttons, stitching on the sport wheel's top.
  k.add(BLACK, roundBox(kind === 'sport' ? 0.115 : 0.135, 0.105, 0.045, 0.024, 0, -0.004, -0.014), ball(0.055, 0.045, 0.02, 0, -0.004, 0.002, 18, 10));
  k.add(SILVER, pipe(circle(0.0145, 14).map(([x, y]): P3 => [x, y - 0.002, 0.0215]), 0.0014, { closed: true, seg: 20, radial: 5 }));
  if (kind !== 'truck') for (const s of [1, -1]) k.add(0x3a3c40, ...[0.012, -0.008].map((y) => roundBox(0.022, 0.013, 0.006, 0.002, s * 0.088, y, 0.001)));
  if (kind === 'sport') k.add(0xb5121b, pipe([[-0.012, 0, 0], [0, 0.0006, 0], [0.012, 0, 0]].map(([x, y, z]): P3 => [x, y + r - 0.0008, z]), thin * 1.06, { seg: 3, radial: 12, section: [1, 1.12] }));
}

/** Instrument hood round the origin (the face, w × h, looks along +z). */
function hoodGeo(k: Kit, w: number, h: number, deep: number) {
  const o = (gx: number, gt: number, gb: number, z: number): P3[] => {
    const X = w / 2 + gx, T = h / 2 + gt, B = -h / 2 - gb, q = Math.min(0.045, X * 0.4);
    return [[-X, B, z], [X, B, z], [X, T - q, z], [X - q * 0.35, T - q * 0.3, z], [X - q, T, z], [0, T + 0.008, z], [-X + q, T, z], [-X + q * 0.35, T - q * 0.3, z], [-X, T - q, z]];
  };
  const rows: P3[][] = [o(0.012, 0.006, 0.008, -deep), o(0.02, 0.018, 0.012, -deep * 0.4), o(0.021, 0.02, 0.012, 0.03), o(0.017, 0.017, 0.009, 0.038), o(0.009, 0.01, 0.004, 0.034), o(0.002, 0.003, 0.001, -0.004)];
  // The top reaches further towards the driver than the bottom: shade for the dials.
  for (const [i, r] of rows.entries()) if (i > 1 && i < 5) for (const p of r) p[2] += Math.max(0, p[1] / h) * 0.05 - (p[1] < 0 ? 0.022 : 0);
  const pos: number[] = [], n = rows[0].length, quad = (a: P3, b: P3, c: P3, d: P3) => pos.push(...a, ...b, ...c, ...a, ...c, ...d);
  for (let i = 0; i < rows.length - 1; i++) for (let j = 0; j < n; j++) quad(rows[i][j], rows[i][(j + 1) % n], rows[i + 1][(j + 1) % n], rows[i + 1][j]);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.computeVertexNormals();
  k.add(SOFT, g);
}

/** Frame of something tilted back by `t` and facing the driver: x to his right, y up, z to him. */
const facing = (p: THREE.Vector3, t: number) => new THREE.Matrix4().makeBasis(new THREE.Vector3(-1, 0, 0), new THREE.Vector3(0, Math.cos(t), Math.sin(t)), new THREE.Vector3(0, Math.sin(t), -Math.cos(t))).setPosition(p);

/**
 * The close-up cabin for the driver's-seat view of the player's car, in eight draws at most: a
 * steering wheel that turns with the hands on it, forearms, live dials, an interior mirror that
 * paints the street behind (no second render), the inside of the bodywork, and the windscreen
 * with its raindrops and wipers. Shown only from that view; the car's own static wheel, driver and
 * parked wipers step aside meanwhile.
 */
export class Cabin {
  readonly root = new THREE.Group();
  /** Showing now. */
  on = false;
  private seat: Seat | null = null;
  private car: BuiltCar | null = null;
  private tuck: THREE.Object3D[] = [];
  private was: THREE.Material | null = null;

  private u = {
    night: uniform(0),
    /** The instruments' place in the world: their glow falls off round it. */
    lamp: uniform(new THREE.Vector3()),
    /** Height of the foot of the windows: dark trim below, pale lining above. */
    belt: uniform(1),
    speed: uniform(0), rev: uniform(0), red: uniform(0.85), bright: uniform(1),
    digits: uniformArray([10, 10, 0, 1], 'float'),
    aspect: uniform(2.37), c1: uniform(new THREE.Vector2()), c2: uniform(new THREE.Vector2()), len: uniform(new THREE.Vector2()),
    /** Number and gear: lower left corner, digit width and height. */
    num: uniform(new THREE.Vector4()), gear: uniform(new THREE.Vector4()), bar: uniform(new THREE.Vector4()), leds: uniform(0), ink: uniform(new THREE.Color(0xdfe9f2)),
    eye: uniform(new THREE.Vector3()), mirrorN: uniform(new THREE.Vector3(0, 0, -1)), mirrorP: uniform(new THREE.Vector3()), up: uniform(1), bend: uniform(1.5), dist: uniform(0), haze: uniform(new THREE.Color()),
    /** Cars behind: sideways (m), distance (m, 0 = none), half width, height; and their colours. */
    cars: uniformArray([new THREE.Vector4(), new THREE.Vector4(), new THREE.Vector4()]), paint: uniformArray([new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()]),
    /** Glass: bottom y, metres of glass per metre of height, length, half width. */
    glass: uniform(new THREE.Vector4(1, 1, 0.7, 0.6)), rain: uniform(0), wipe: uniform(0), cycle: uniform(PERIOD), clock: uniform(0), drop: uniform(new THREE.Color()),
  };
  private canvas: HTMLCanvasElement;
  private tex: THREE.CanvasTexture;
  private plain: THREE.MeshStandardNodeMaterial;
  private lining: THREE.MeshStandardNodeMaterial;
  private fixed: THREE.Mesh;
  private wheel: THREE.Mesh;
  private wheelAt = new THREE.Group();
  private dials: THREE.Mesh;
  private dialsAt = new THREE.Group();
  private glassIn: THREE.Mesh;
  private shellIn: THREE.Mesh;
  private mirror: THREE.Mesh;
  private arms: { mesh: THREE.Mesh; wrist: THREE.Vector3; shoulder: THREE.Vector3; pole: THREE.Vector3 }[] = [];
  private dialBase = new THREE.Matrix4();
  /** Shrinks wheel, hands and dials towards the eye (see Seat.near), and the wheel's place before that. */
  private toEye = new THREE.Matrix4();
  private wheelBase = new THREE.Matrix4();
  private own: THREE.BufferGeometry | null = null;
  private scale = 220;
  private redline = 7000;
  private electric = false;
  private angle = 0;
  private spd = 0;
  private rpm = 0;
  private wipeT = 0;
  private wiping = false;
  private v1 = new THREE.Vector3();
  private v2 = new THREE.Vector3();
  private v3 = new THREE.Vector3();
  private v4 = new THREE.Vector3();
  private m1 = new THREE.Matrix4();
  private near = [0, 0, 0].map(() => ({ d: 0, lat: 0, hw: 0, h: 0, c: 0 }));

  constructor() {
    this.root.name = 'cabin';
    this.root.visible = false;
    this.canvas = document.createElement('canvas');
    this.canvas.width = TW;
    this.canvas.height = TH;
    this.tex = new THREE.CanvasTexture(this.canvas);
    this.tex.colorSpace = THREE.SRGBColorSpace;
    this.tex.anisotropy = 4;

    // Every mesh starts on a dot of geometry with the right kinds of data, so its shader is built while the game loads.
    const dot3 = (...more: string[]) => {
      const g = new THREE.BufferGeometry();
      for (const k of ['position', 'normal', ...more]) g.setAttribute(k, new THREE.Float32BufferAttribute(new Float32Array(9), 3));
      return g;
    };
    this.plain = this.plainMaterial();
    this.lining = this.liningMaterial();
    const near = context({ modelViewMatrix: highpModelViewMatrix, modelNormalViewMatrix: highpModelNormalViewMatrix } as never) as unknown as THREE.NodeMaterial['contextNode'];
    const add = (g: THREE.BufferGeometry, m: THREE.NodeMaterial, to: THREE.Object3D = this.root) => {
      // At the airport, 11 km from the middle of the map, a graphics chip can only place things to the
      // nearest millimetre: enough to make a dashboard half a metre away tremble. Worked out here instead.
      m.contextNode ??= near;
      const o = new THREE.Mesh(g, m);
      o.castShadow = false;
      o.receiveShadow = true;
      o.frustumCulled = false;
      to.add(o);
      return o;
    };
    this.fixed = add(dot3('color'), this.plain);
    this.wheel = add(dot3('color'), this.plain, this.wheelAt);
    this.dials = add(new THREE.PlaneGeometry(1, 1), this.dialMaterial(), this.dialsAt);
    this.mirror = add(dot3(), this.mirrorMaterial());
    this.shellIn = add(dot3(), this.lining);
    this.glassIn = add(dot3(), this.glassMaterial());
    this.dials.receiveShadow = this.mirror.receiveShadow = this.glassIn.receiveShadow = false;
    this.glassIn.renderOrder = 3;
    for (const s of [-1, 1]) {
      const mesh = add(dot3('color'), this.plain);
      mesh.matrixAutoUpdate = false;
      this.arms.push({ mesh, wrist: new THREE.Vector3(), shoulder: new THREE.Vector3(), pole: new THREE.Vector3(-s * 0.8, -1, -0.15) });
    }
    this.wheelAt.matrixAutoUpdate = this.dialsAt.matrixAutoUpdate = false;
    this.root.add(this.wheelAt, this.dialsAt);
  }

  // ---- Fitting to a car ----

  /** Leaves the current car as it was found (before it is rebuilt or changed). */
  detach() {
    this.show(false);
    this.root.removeFromParent();
    this.seat = this.car = null;
  }

  get place() {
    return this.seat;
  }

  /** Fits the cabin to a freshly built car. Hidden until the driver's view asks for it. */
  fit(def: CarDef, car: BuiltCar) {
    this.detach();
    this.car = car;
    const seat = (this.seat = car.seat?.() ?? null);
    if (!seat) return;
    // On a turret the instruments turn with it.
    (seat.mount ?? car.root).add(this.root);
    this.scale = SCALE[def.id] ?? 220;
    this.redline = def.params.redline ?? 7000;
    this.electric = def.id === 'bijli';
    const u = this.u, old = [this.fixed, this.wheel, ...this.arms.map((a) => a.mesh)].map((m) => m.geometry);
    this.root.updateMatrix();

    const fixed = new Kit();
    let some = false;
    const w = seat.wheel, d = seat.dials, q = seat.near ?? 1, to = this.toEye.makeScale(q, q, q).setPosition(seat.eye.x * (1 - q), seat.eye.y * (1 - q), seat.eye.z * (1 - q));
    this.wheel.visible = !!w;
    if (w) {
      const k = new Kit(), glove = seat.glove ?? SKIN, a = seat.kind === 'f1' ? 0 : 0.34;
      wheelGeo(k, seat.kind, w.r);
      this.arms.forEach((arm, i) => {
        const s = i ? 1 : -1;
        // (The wheel's x runs to the driver's right, the car's to his left.)
        arm.wrist.copy(hand(k, seat.kind === 'f1' ? 0.126 : w.r, a, s, glove));
        arm.shoulder.set(seat.eye.x - s * 0.18, seat.eye.y - 0.3, seat.eye.z - 0.14);
        const f = new Kit(), cloth = seat.sleeve ?? 0x3d4a3a;
        f.add(glove, pipe([[0, 0, 0], [0, 0, 0.09]], (t) => 0.0255 + t * 0.002, { straight: true, radial: 10 }));
        f.add(cloth, pipe([[0, 0, 0.05], [0, 0, 0.056], [0, 0, 0.1], [0, 0, 0.2], [0, 0, 0.3]], (t) => 0.033 + t * 0.016, { seg: 12, radial: 12 }));
        arm.mesh.geometry = f.done();
      });
      this.wheel.geometry = k.done();
      this.wheelBase.copy(facing(w.p, w.tilt));
      this.wheelAt.matrix.multiplyMatrices(to, this.wheelBase);
      if (seat.kind !== 'f1') {
        // Column with its cowl and two stalks behind the rim.
        const F = this.wheelAt.matrix, g = [rod([0, 0, -0.03], [0, -0.02, -0.28], 0.034, 10), roundBox(0.1, 0.085, 0.1, 0.025, 0, -0.008, -0.085)];
        fixed.add(BLACK, ...g.map((q) => q.applyMatrix4(F)));
        // (No room for stalks where the dials stand close behind the wheel.)
        if (d && seat.kind !== 'old' && d.p.z - w.p.z > 0.13) fixed.add(SOFT, ...[1, -1].map((s) => pipe([[s * 0.04, 0.0, -0.07], [s * 0.1, 0.012, -0.065], [s * 0.15, 0.02, -0.05]], (t) => 0.0055 + t * 0.003, { seg: 8, radial: 7 }).applyMatrix4(F)));
        some = true;
      }
    }
    for (const a of this.arms) a.mesh.visible = !!w;

    this.dials.visible = !!d;
    if (d) {
      if (seat.kind === 'f1') {
        this.wheel.add(this.dials);
        this.dials.position.set(0, 0.018, 0.0125);
      } else {
        this.dialsAt.add(this.dials);
        this.dials.position.set(0, 0, 0);
      }
      this.dials.scale.set(d.w, d.h, 1);
      this.dialBase.multiplyMatrices(to, facing(d.p, d.tilt));
      this.dialsAt.matrix.copy(this.dialBase);
      if (d.hood) {
        const h = new Kit();
        hoodGeo(h, d.w, d.h, seat.kind === 'tank' ? 0.05 : 0.15);
        const g = h.done().applyMatrix4(this.dialBase);
        g.deleteAttribute('color');
        fixed.add(seat.kind === 'tank' || seat.kind === 'truck' ? 0x2b3020 : SOFT, g);
        some = true;
      }
      this.drawFace(seat.kind, d.w / d.h);
    }

    const m = seat.mirror;
    this.mirror.visible = !!m;
    if (m) {
      // Turned so that its middle looks straight back past the driver's head.
      const p = this.v1.copy(m.p), to = this.v2.copy(seat.eye).sub(p).normalize(), n = this.v3.set(0, -0.035, -1).normalize().add(to).normalize().clone();
      const W = m.w, H = m.h, M4 = new THREE.Matrix4().lookAt(n, new THREE.Vector3(), new THREE.Vector3(0, 1, 0)).setPosition(p);
      const shape = new THREE.Shape(), a = W / 2, b = H / 2, r = b * 0.7;
      shape.moveTo(-a + r, -b).lineTo(a - r, -b).quadraticCurveTo(a, -b, a, -b + r).lineTo(a, b - r).quadraticCurveTo(a, b, a - r, b).lineTo(-a + r, b).quadraticCurveTo(-a, b, -a, b - r).lineTo(-a, -b + r).quadraticCurveTo(-a, -b, -a + r, -b);
      const g = new THREE.ShapeGeometry(shape, 4);
      g.deleteAttribute('uv');
      g.applyMatrix4(M4);
      this.mirror.geometry.dispose();
      this.mirror.geometry = g.toNonIndexed();
      u.mirrorN.value.copy(n);
      u.mirrorP.value.copy(p);
      u.up.value = p.y - car.groundY;
      u.bend.value = 0.33 / W;
      fixed.add(BLACK, roundBox(W * 1.07, H + W * 0.07, W * 0.13, W * 0.055, 0, 0, -W * 0.07).applyMatrix4(M4), rod([0, H * 0.3, -W * 0.1], [0, H * 1.5, -W * 0.3], W * 0.035, 8).applyMatrix4(M4));
      some = true;
    }
    // Borrowed geometry: the shell and the glass bend with the car's dents.
    this.shellIn.visible = !!(seat.lining ?? seat.shell);
    this.own?.dispose();
    this.own = seat.lining ?? null;
    if (seat.lining && seat.trim) {
      this.shellIn.geometry = seat.lining;
      this.borrow(this.shellIn, seat.trim, car.root);
    } else if (seat.shell) {
      this.shellIn.geometry = seat.shell.geometry;
      this.borrow(this.shellIn, seat.shell, car.root);
    }
    this.glassIn.visible = !!seat.screen;
    if (seat.screen) {
      this.glassIn.geometry = seat.screen.geometry;
      this.borrow(this.glassIn, seat.screen, car.root);
      const p = seat.screen.geometry.attributes.position.array;
      let y0 = 9, y1 = -9, z0 = 0, z1 = 0, hw = 0;
      for (let i = 0; i < p.length; i += 3) {
        // (Off the middle: a screen on the dash may share the glass.)
        if (Math.abs(p[i]) < 0.25) continue;
        if (p[i + 1] < y0) (y0 = p[i + 1]), (z0 = p[i + 2]);
        if (p[i + 1] > y1) (y1 = p[i + 1]), (z1 = p[i + 2]);
        hw = Math.max(hw, Math.abs(p[i]));
      }
      const l = Math.hypot(y1 - y0, z1 - z0);
      u.glass.value.set(y0, l / (y1 - y0), l, hw);
      u.belt.value = y0;
      // Scuttle: closes the gap from the foot of the glass down behind the dashboard.
      const foot: P3[] = [], ix = seat.screen.geometry.index, n = ix ? ix.count : p.length / 3, N = 22;
      for (let c = 0; c <= N; c++) {
        // The lowest point of the glass on this upright slice of the car.
        const x = hw * (c / N - 0.5) * 1.97;
        let q: P3 | null = null;
        for (let i = 0; i < n; i++) {
          const A = (ix ? ix.getX(i) : i) * 3, j = i % 3 === 2 ? i - 2 : i + 1, B = (ix ? ix.getX(j) : j) * 3, dx = p[B] - p[A], k = (x - p[A]) / (dx || 1e-9);
          if (k < 0 || k > 1) continue;
          const y = p[A + 1] + (p[B + 1] - p[A + 1]) * k, z = p[A + 2] + (p[B + 2] - p[A + 2]) * k;
          if (z > (z0 + z1) / 2 && y < y0 + l * 0.13 && (!q || y < q[1])) q = [x, y, z];
        }
        if (q) foot.push(q);
      }
      // (Smoothed: washer jets and notches in the glass aren't worth a step in the panel.)
      const mid = (c: number, k: number) => [c - 2, c - 1, c, c + 1, c + 2].map((i) => foot[Math.max(0, Math.min(foot.length - 1, i))][k]).sort((a, b) => a - b)[2];
      foot.splice(0, foot.length, ...foot.map((q, c): P3 => [q[0], mid(c, 1), mid(c, 2)]));
      if (foot.length > 2) {
        const a = foot[0], z = foot[foot.length - 1];
        foot.unshift([a[0] - 0.14, a[1] + 0.01, a[2] - 0.08]);
        foot.push([z[0] + 0.14, z[1] + 0.01, z[2] - 0.08]);
        // (And back along the doors, a little lower: hides the painted sill at the ends of the dash.)
        foot.unshift([a[0] - 0.15, a[1] - 0.05, a[2] - 0.5]);
        foot.push([z[0] + 0.15, z[1] - 0.05, z[2] - 0.5]);
        const pos: number[] = [];
        for (let i = 0; i < foot.length - 1; i++) {
          const A = foot[i], B = foot[i + 1], C: P3 = [A[0], A[1] - 0.4, A[2] - 0.06], D: P3 = [B[0], B[1] - 0.4, B[2] - 0.06], up = 0.013;
          pos.push(A[0], A[1] + up, A[2], D[0], D[1], D[2], C[0], C[1], C[2], A[0], A[1] + up, A[2], B[0], B[1] + up, B[2], D[0], D[1], D[2]);
        }
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
        g.computeVertexNormals();
        fixed.add(BLACK, g.applyMatrix4(this.glassIn.matrix));
        some = true;
      }
    }
    this.fixed.visible = some;
    if (some) this.fixed.geometry = fixed.done();
    for (const g of old) if (g !== seat.shell?.geometry) g.dispose();
    this.angle = this.spd = this.rpm = 0;
  }

  private borrow(m: THREE.Mesh, from: THREE.Mesh, root: THREE.Object3D) {
    // Where the original stands in the car.
    m.matrixAutoUpdate = false;
    m.matrix.identity();
    for (let o: THREE.Object3D | null = from; o && o !== root; o = o.parent) {
      o.updateMatrix();
      m.matrix.premultiply(o.matrix);
    }
  }

  /** The dials' printed parts for this car, and the strip of digits below them. */
  private drawFace(kind: SeatKind, aspect: number) {
    const g = this.canvas.getContext('2d')!, H = FACE, W = Math.round(H * aspect), u = this.u, font = '"Barlow Condensed", "Arial Narrow", Arial, sans-serif';
    g.fillStyle = '#000';
    g.fillRect(0, 0, TW, TH);
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    u.aspect.value = aspect;
    u.leds.value = kind === 'f1' ? 1 : 0;
    u.ink.value.setHex(kind === 'old' || kind === 'auto' || kind === 'bike' ? 0xffd9a0 : 0xdfe9f2);
    const dial = (cx: number, cy: number, r: number, top: number, every: number, minor: number, red: number, label: string, size = 0.15) => {
      const grd = g.createRadialGradient(cx, cy, r * 0.2, cx, cy, r);
      grd.addColorStop(0, '#15171a');
      grd.addColorStop(1, '#0a0b0d');
      g.fillStyle = grd;
      g.beginPath();
      g.arc(cx, cy, r, 0, 7);
      g.fill();
      g.lineWidth = r * 0.035;
      g.strokeStyle = '#7d848b';
      g.stroke();
      const at = (v: number) => A0 - (v / top) * SWEEP;
      if (red < top) {
        g.strokeStyle = '#d8231c';
        g.lineWidth = r * 0.07;
        g.beginPath();
        g.arc(cx, cy, r * 0.88, -at(red), -at(top));
        g.stroke();
      }
      for (let v = 0; v <= top + 1e-6; v += minor) {
        const big = Math.abs(v / every - Math.round(v / every)) < 1e-6, a = at(v), c = Math.cos(a), s = -Math.sin(a), q = big ? 0.76 : 0.84;
        g.strokeStyle = v >= red - 1e-6 && red < top ? '#ff5a50' : '#f2f4f6';
        g.lineWidth = r * (big ? 0.04 : 0.018);
        g.beginPath();
        g.moveTo(cx + c * r * 0.92, cy + s * r * 0.92);
        g.lineTo(cx + c * r * q, cy + s * r * q);
        g.stroke();
        if (big) {
          g.fillStyle = '#f5f7f9';
          g.font = `600 ${r * size * 1.35}px ${font}`;
          g.fillText(String(Math.round(v)), cx + c * r * 0.57, cy + s * r * 0.57);
        }
      }
      g.fillStyle = '#aab2ba';
      g.font = `600 ${r * 0.15}px ${font}`;
      g.fillText(label, cx, cy + r * 0.62);
    };
    const step = this.scale > 240 ? 60 : this.scale > 120 ? 40 : 20;
    if (kind === 'f1') {
      g.fillStyle = '#07090b';
      g.fillRect(0, 0, W, H);
      g.strokeStyle = '#2f6f86';
      g.lineWidth = 4;
      g.strokeRect(W * 0.36, H * 0.24, W * 0.28, H * 0.7);
      g.fillStyle = '#7fd3ea';
      g.font = `600 ${H * 0.11}px ${font}`;
      g.fillText('KM/H', W * 0.18, H * 0.32);
      g.fillText('SF-25', W * 0.82, H * 0.32);
      g.fillStyle = '#35c25a';
      g.fillRect(W * 0.7, H * 0.46, W * 0.24, H * 0.13);
      g.fillStyle = '#d0a21c';
      g.fillRect(W * 0.7, H * 0.66, W * 0.17, H * 0.13);
      u.len.value.set(0, 0);
      u.num.value.set(0.055 * aspect, 0.3, 0.083 * aspect, 0.3);
      u.gear.value.set(0.4 * aspect, 0.1, 0.2 * aspect, 0.62);
      u.bar.value.set(0.05 * aspect, 0.83, 0.95 * aspect, 0.95);
    } else if (aspect < 1.5) {
      dial(H / 2, H / 2, H * 0.49, this.scale, step === 40 ? 40 : 20, 10, this.scale, 'km/h', 0.17);
      u.c1.value.set(0.5, 0.5);
      u.len.value.set(0.38, 0);
      u.num.value.set(0, 0, 0, 0);
      u.gear.value.set(0.43, 0.19, 0.14, 0.17);
      u.bar.value.set(0.33, 0.1, 0.67, 0.125);
    } else {
      const top = Math.ceil(this.redline / 1000) + 1;
      dial(H * 0.5, H * 0.5, H * 0.47, this.scale, step, step / 4, this.scale, 'km/h');
      if (this.electric) dial(W - H * 0.5, H * 0.5, H * 0.47, 100, 20, 10, 101, 'POWER %');
      else dial(W - H * 0.5, H * 0.5, H * 0.47, top, top > 9 ? 2 : 1, top > 9 ? 1 : 0.5, this.redline / 1000, 'x1000');
      g.fillStyle = '#8f98a1';
      g.font = `600 ${H * 0.075}px ${font}`;
      g.fillText('km/h', W / 2, H * 0.83);
      u.c1.value.set(0.5, 0.5);
      u.c2.value.set(aspect - 0.5, 0.5);
      u.len.value.set(0.37, 0.37);
      const mid = aspect / 2;
      u.gear.value.set(mid - 0.12, 0.5, 0.24, 0.32);
      u.num.value.set(mid - 0.19, 0.24, 0.127, 0.2);
      u.bar.value.set(0, 0, 0, 0);
    }
    this.u.red.value = this.electric ? 2 : this.redline / 1000 / (Math.ceil(this.redline / 1000) + 1);
    g.fillStyle = '#fff';
    g.font = `700 ${STRIP * 0.98}px ${font}`;
    [...GLYPHS].forEach((c, i) => g.fillText(c, (i + 0.5) * 64, FACE + STRIP * 0.53, 58));
    this.tex.needsUpdate = true;
  }

  // ---- Each frame ----

  /** In or out of the driver's view: puts the car's own driver, wheel and wipers away, or back. */
  private show(on: boolean) {
    if (on === this.on) return;
    this.on = on;
    this.root.visible = on;
    const seat = this.seat, car = this.car;
    if (!seat || !car) return;
    if (on) {
      car.root.traverse((o) => {
        const m = o as THREE.Mesh, t = m.userData.tail as number | undefined;
        if (!t || !m.isMesh) return;
        const n = (m.geometry.index ?? m.geometry.attributes.position).count;
        if (t >= n) this.tuck.push(m);
        else m.geometry.setDrawRange(0, n - t);
      });
      for (const o of seat.hide ?? []) this.tuck.push(o);
      this.tuck = this.tuck.filter((o) => o.visible);
      for (const o of this.tuck) o.visible = false;
      if (seat.trim) {
        this.was = seat.trim.material as THREE.Material;
        seat.trim.material = this.plain;
      }
    } else {
      car.root.traverse((o) => {
        const m = o as THREE.Mesh;
        if (m.isMesh && m.userData.tail) m.geometry.setDrawRange(0, Infinity);
      });
      for (const o of this.tuck) o.visible = true;
      this.tuck.length = 0;
      if (seat.trim && this.was) seat.trim.material = this.was;
      this.was = null;
    }
  }

  /** After the camera has moved. `inside`: the camera is at the driver's eyes. */
  update(dt: number, inside: boolean, s: Float32Array, view: CabinView) {
    const seat = this.seat, car = this.car;
    if (!seat || !car) return;
    this.show(inside);
    const v = Math.abs(s[S.speed]) * 3.6, k = 1 - Math.exp(-dt * 14);
    this.spd += (v - this.spd) * k;
    this.rpm += (s[S.rpm] - this.rpm) * k;
    if (!inside) return;
    const u = this.u;
    u.night.value = view.night;
    u.bright.value = 0.78 - 0.18 * view.night;
    (u.haze.value as THREE.Color).copy(view.haze);

    // Quick near the middle, easing towards full lock, so small corrections show.
    const st = s[S.steer], want = Math.sign(st) * TURN * (1 - Math.exp(-Math.abs(st) * 3.4));
    this.angle += (want - this.angle) * (1 - Math.exp(-dt * 16));
    this.wheel.rotation.z = seat.kind === 'f1' ? this.angle * 0.8 : this.angle;
    if (seat.wheel) this.reach();

    if (seat.bars) {
      this.m1.makeTranslation(seat.bars.off).multiply(seat.bars.turn()).multiply(this.dialBase);
      this.dialsAt.matrix.copy(this.m1);
      this.dialsAt.matrixWorldNeedsUpdate = true;
    }

    const top = Math.ceil(this.redline / 1000) + 1, shown = Math.round(this.spd), dg = u.digits.array as number[], gear = Math.round(s[S.gear]);
    u.speed.value = Math.min(1.02, this.spd / this.scale);
    u.rev.value = this.electric ? Math.max(0.02, Math.abs(s[S.throttle]) * (0.25 + 0.75 * Math.min(1, this.spd / 90))) : Math.min(1.02, this.rpm / 1000 / top);
    dg[0] = shown > 99 ? Math.floor(shown / 100) % 10 : 14;
    dg[1] = shown > 9 ? Math.floor(shown / 10) % 10 : 14;
    dg[2] = shown % 10;
    dg[3] = gear < 0 ? 10 : gear === 0 ? 11 : this.electric ? 12 : Math.min(9, gear);
    if (seat.dials && seat.kind !== 'f1') u.lamp.value.setFromMatrixPosition(this.dialsAt.matrixWorld);
    else u.lamp.value.setFromMatrixPosition(this.wheelAt.matrixWorld);

    u.eye.value.copy(seat.eye);
    if (seat.mirror) this.behind(s, view);
    u.dist.value = (u.dist.value + s[S.speed] * dt + 6600) % 6600;

    // Wipers: steady in rain, slower in drizzle; they finish the stroke and park.
    if (view.rain > 0.08) this.wiping = true;
    if (this.wiping) {
      const cycle = view.rain > 0.5 ? PERIOD : PERIOD + 1.6;
      this.wipeT += dt;
      if (this.wipeT >= cycle) (this.wipeT = 0), (this.wiping = view.rain > 0.08);
      u.cycle.value = cycle;
    }
    u.wipe.value = this.wipeT;
    u.clock.value = (u.clock.value + dt) % 3600;
    u.rain.value += (Math.min(1, view.rain * 1.2) - u.rain.value) * (1 - Math.exp(-dt * 1.5));
    (u.drop.value as THREE.Color).copy(view.haze).multiplyScalar(1.15).addScalar(0.02);
  }

  /** Forearms from the hands on the rim to where the elbows hang. */
  private reach() {
    this.wheel.updateMatrix();
    for (const a of this.arms) {
      const w = this.v1.copy(a.wrist).applyMatrix4(this.wheel.matrix).applyMatrix4(this.wheelBase), sh = this.v2.copy(a.shoulder), d = this.v3.copy(w).sub(sh);
      const l1 = Math.max(0.29, d.length() * 0.53), l2 = Math.max(0.27, d.length() * 0.5), L = Math.min(d.length(), (l1 + l2) * 0.999);
      d.normalize();
      const x = (l1 * l1 - l2 * l2 + L * L) / (2 * L), h = Math.sqrt(Math.max(0, l1 * l1 - x * x)), out = this.v4.copy(a.pole).addScaledVector(d, -a.pole.dot(d)).normalize();
      // Elbow, then an arm laid from the wrist (its z) to it.
      const z = sh.addScaledVector(d, x).addScaledVector(out, h).sub(w), len = z.length();
      z.divideScalar(len);
      const X = d.set(0, 1, 0).cross(z).normalize(), Y = out.copy(z).cross(X);
      a.mesh.matrix.makeBasis(X, Y, z).setPosition(w).premultiply(this.toEye);
      a.mesh.matrixWorldNeedsUpdate = true;
    }
  }

  /** The three nearest vehicles behind, for the mirror. */
  private behind(s: Float32Array, view: CabinView) {
    const near = this.near;
    for (const n of near) n.d = 1e9;
    const qx = s[S.quat], qy = s[S.quat + 1], qz = s[S.quat + 2], qw = s[S.quat + 3], yaw = Math.atan2(2 * (qw * qy + qx * qz), 1 - 2 * (qy * qy + qx * qx)), fx = Math.sin(yaw), fz = Math.cos(yaw);
    if (view.traffic) for (const a of view.traffic) {
      if (a.gone) continue;
      const dx = a.x - s[S.pos], dz = a.z - s[S.pos + 2], d = -(dx * fx + dz * fz) - a.half[2], lat = dx * fz - dz * fx;
      if (d < 1.5 || d > 70 || Math.abs(lat) > 9) continue;
      let i = near.length - 1;
      if (d >= near[i].d) continue;
      const t = near[i];
      for (; i > 0 && near[i - 1].d > d; i--) near[i] = near[i - 1];
      near[i] = t;
      t.d = d;
      t.lat = lat;
      t.hw = a.half[0];
      t.h = a.half[1] * 2;
      t.c = a.color;
    }
    const cars = this.u.cars.array as THREE.Vector4[], paint = this.u.paint.array as THREE.Vector3[];
    near.forEach((n, i) => {
      cars[i].set(n.lat, n.d < 1e8 ? n.d + 2.2 : 0, n.hw, n.h);
      col.setHex(n.c || 0x8a8d90);
      paint[i].set(col.r, col.g, col.b);
    });
  }

  // ---- Materials ----

  /** Trim, leather, skin: vertex colours with a little grain, and at night the glow of the instruments. */
  private plainMaterial() {
    const m = new THREE.MeshStandardNodeMaterial({ vertexColors: false, roughness: 0.68 });
    const c = attribute('color', 'vec3') as N, p = positionLocal as N;
    // Leather grain: two crossing ripples, broken up; cheap enough for half a screen of dashboard.
    const q = vec2(p.x.add(p.z.mul(0.7)), p.y.add(p.z.mul(0.6))).mul(520), fine = smoothstep(1.6, 0.5, fwidth(q.x).add(fwidth(q.y))), g = sin(q.x.add(sin(q.y.mul(0.63)).mul(1.7))).mul(sin(q.y.add(sin(q.x.mul(0.57)).mul(1.9))));
    m.colorNode = c.mul(g.mul(fine).mul(smoothstep(0.25, 0.1, c.g)).mul(0.1).add(1)) as N;
    const d = length((positionWorld as N).sub(this.u.lamp)), glow = exp(d.mul(-3.2)).mul(0.5).add(exp(d.mul(-0.9)).mul(0.05));
    m.emissiveNode = c.add(0.012).mul(vec3(0.75, 0.88, 1.0)).mul(glow).mul(this.u.night) as N;
    return m;
  }

  /** The bodywork seen from inside: dark door cards, a paler roof lining. */
  private liningMaterial() {
    const m = new THREE.MeshStandardNodeMaterial({ roughness: 0.92, side: THREE.BackSide });
    const y = (positionLocal as N).y, k = smoothstep(this.u.belt.sub(0.01), this.u.belt.add(0.02), y), c = mix(vec3(0.018, 0.019, 0.021), vec3(0.33, 0.315, 0.29), k);
    m.colorNode = c as N;
    m.emissiveNode = c.mul(0.05).mul(this.u.night) as N;
    return m;
  }

  /** Dials: the printed face, needles and digits drawn over it. */
  private dialMaterial() {
    const u = this.u, m = new THREE.MeshBasicNodeMaterial({ transparent: true, fog: false });
    const map = this.tex;
    m.colorNode = Fn(() => {
      const t = uv() as N, q = vec2(t.x.mul(u.aspect), t.y).toVar();
      const face = texture(map, vec2(t.x.mul(u.aspect).mul(FACE / TW), t.y.mul(FACE / TH).add(STRIP / TH))) as N;
      const c = face.rgb.toVar();
      // Digits: which place this pixel falls in, then one look at the strip.
      const f = vec2(0).toVar() as N, g = float(14).toVar() as N;
      const place = (org: N, size: N, d: N) => {
        const r = q.sub(org).div(max(size, 1e-4));
        const on = step(0, r.x).mul(step(r.x, 1)).mul(step(0, r.y)).mul(step(r.y, 1)).mul(step(1e-3, size.x));
        f.assign(mix(f, r, on));
        g.assign(mix(g, d, on));
      };
      for (let i = 0; i < 3; i++) place(u.num.xy.add(vec2(u.num.z.mul(i), 0)), u.num.zw, u.digits.element(int(i)));
      place(u.gear.xy, u.gear.zw, u.digits.element(int(3)));
      const ink = (texture(map, vec2(g.add(f.x).div(16), f.y.mul(STRIP / TH))) as N).level(1).r;
      c.assign(mix(c, vec3(u.ink as N), ink));
      // Rev strip: a plain bar, or a row of shift lights.
      const b = q.sub(u.bar.xy).div(max(u.bar.zw.sub(u.bar.xy), 1e-4)), inBar = step(0, b.x).mul(step(b.x, 1)).mul(step(0, b.y)).mul(step(b.y, 1)).mul(step(1e-3, u.bar.z));
      const n = b.x.mul(15), led = smoothstep(0.5, 0.38, length(vec2(fract(n).sub(0.5), b.y.sub(0.5).mul(0.9)))), lit = step(floor(n).add(0.5).div(15), smoothstep(0.55, 0.95, u.rev));
      const hue = mix(mix(vec3(0.1, 1.6, 0.25), vec3(1.9, 0.12, 0.08), step(5, floor(n))), vec3(0.35, 0.4, 2.2), step(10, floor(n)));
      const strip = mix(mix(vec3(0.06), mix(vec3(u.ink as N), vec3(1, 0.1, 0.06), step(u.red, b.x)), step(b.x, u.rev)), mix(vec3(0.03), hue, lit).mul(led), u.leds);
      c.assign(mix(c, strip, inBar));
      const needle = (at: N, len: N, val: N) => {
        const a = float(A0).sub(val.mul(SWEEP)), p = q.sub(at), x = p.x.mul(cos(a)).add(p.y.mul(sin(a))), y = p.y.mul(cos(a)).sub(p.x.mul(sin(a)));
        const w = float(0.017).sub(x.mul(0.026)), on = smoothstep(w.add(0.006), w.sub(0.003), abs(y)).mul(step(-0.07, x)).mul(step(x, len)).mul(step(0.01, len));
        c.assign(mix(c, vec3(1.25, 0.2, 0.05), on));
        c.assign(mix(c, vec3(0.05), smoothstep(0.062, 0.054, length(p)).mul(step(0.01, len))));
      };
      needle(u.c1, u.len.x, u.speed);
      needle(u.c2, u.len.y, u.rev);
      // Round where the instrument is round.
      const round = smoothstep(0.5, 0.485, length(q.sub(0.5)));
      return vec4(c.mul(u.bright), mix(float(1), round, step(u.aspect, 1.5)));
    })() as N;
    return m;
  }

  /**
   * The interior mirror: each pixel's reflected ray is followed into a simple street (road with its
   * lines running away, two rows of houses, haze, sky) with the real vehicles behind standing on it.
   */
  private mirrorMaterial() {
    const u = this.u, m = new THREE.MeshBasicNodeMaterial({ fog: false });
    m.colorNode = Fn(() => {
      const P = positionLocal as N, D = normalize(P.sub(u.eye)), n = normalize(vec3(u.mirrorN as N).add(P.sub(u.mirrorP).mul(u.bend)));
      const r = (reflect(D as N, n as N) as N).toVar(), back = max(r.z.negate(), 0.05), rx = r.x.div(back), ry = r.y.div(back), day = float(1).sub(u.night), haze = vec3(u.haze as N);
      const sky = haze.mul(ry.mul(1.2).add(1).clamp(0.8, 1.5));
      const c = sky.toVar();
      // Houses along both sides, 10 m out.
      const side = r.x.sign(), dw = side.mul(8.5).sub(P.x).div(r.x.add(side.mul(1e-3))).mul(back), hw = u.up.add(ry.mul(dw)), id = floor(u.dist.sub(dw).div(11)), h = fract(sin(id.mul(12.99).add(side.mul(4.1))).mul(437.5));
      const win = step(0.35, fract(u.dist.sub(dw).div(2.2))).mul(step(0.45, fract(hw.div(3.1)))), wall = mix(vec3(0.3, 0.22, 0.16), vec3(0.34, 0.31, 0.27), h).mul(win.mul(-0.55).add(1)).mul(day.mul(0.9).add(0.05)).add(vec3(0.5, 0.33, 0.14).mul(win).mul(u.night).mul(step(0.55, fract(h.mul(7).add(floor(hw.div(3.1)).mul(0.37))))));
      const fogAt = (d: N) => float(1).sub(exp(d.mul(-0.008)));
      c.assign(mix(c, mix(wall, haze, fogAt(dw)), step(hw, h.mul(7).add(6)).mul(step(0, hw))));
      // The road, with a dashed line.
      const t = u.up.div(max(ry.negate(), 1e-4)), gx = P.x.add(rx.mul(t)), dash = step(abs(gx.add(1.9)), 0.08).mul(step(fract(u.dist.sub(t).div(6)), 0.45));
      const road = mix(vec3(0.115, 0.112, 0.108), vec3(0.24, 0.22, 0.19), step(6.2, abs(gx))).add(dash.mul(0.35)).mul(day.mul(0.85).add(0.06));
      c.assign(mix(c, mix(road, haze, fogAt(t)), step(ry, -1e-3).mul(step(abs(gx), 8.5))));
      // Vehicles, the farthest first.
      Loop(3, ({ i }: N) => {
        const k = int(2).sub(i), a = u.cars.element(k) as N, d = a.y;
        If(d.greaterThan(0.5), () => {
          const x = abs(P.x.add(rx.mul(d)).sub(a.x)), y = u.up.add(ry.mul(d)), v = y.div(a.w), w = mix(a.z, a.z.mul(0.72), smoothstep(0.5, 0.95, v));
          const on = step(x, w).mul(step(0.06, v)).mul(step(v, 1));
          const glass = smoothstep(0.53, 0.56, v).mul(smoothstep(0.93, 0.9, v)).mul(step(x, w.mul(0.9))), low = smoothstep(0.24, 0.2, v), lamp = smoothstep(0.16, 0.08, length(vec2(x.sub(a.z.mul(0.74)), y.sub(a.w.mul(0.42)).mul(1.4))));
          const body = mix(mix(vec3(u.paint.element(k) as N), vec3(0.03, 0.035, 0.04), glass), vec3(0.02), low).mul(day.mul(0.75).add(0.05)).add(lamp.mul(mix(vec3(0.35), vec3(3.2, 2.9, 2.3), u.night)));
          c.assign(mix(c, mix(body, haze, fogAt(d).mul(0.8)), on));
        });
      });
      // The rear window's frame.
      const frame = smoothstep(0.02, 0, max(abs(rx).sub(0.52), abs(ry.add(0.03)).sub(0.15)));
      return vec4(mix(vec3(0.012), c.mul(0.8), frame), 1);
    })() as N;
    return m;
  }

  /** The windscreen from inside: clear, with a sun band, wipers lying at its foot, and in rain drops that the wipers sweep off. */
  private glassMaterial() {
    const u = this.u, m = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, side: THREE.BackSide, fog: false });
    m.colorNode = Fn(() => {
      const L = positionLocal as N, g = u.glass, p = vec2(L.x, L.y.sub(g.x).mul(g.y)).toVar(), out = vec4(0).toVar();
      out.assign(vec4(0.01, 0.02, 0.04, smoothstep(g.z.mul(0.86), g.z, p.y).mul(0.5)));
      const top = float(1.72), phase = u.wipe.div(PERIOD).clamp(0, 1), now = float(0.5).sub(cos(phase.mul(Math.PI * 2)).mul(0.5)).mul(top);
      // How long since a blade last passed here (s).
      const dry = float(60).toVar(), blade = float(0).toVar();
      for (const at of [-0.42, 0.36]) {
        const q = p.sub(vec2(g.w.mul(at), 0.0)), r = length(q), a = atan(q.y, q.x), R = min(g.z.mul(0.93), g.w.mul(0.98));
        const reach = step(R.mul(0.24), r).mul(step(r, R)).mul(step(0, a)).mul(step(a, top));
        const t1 = acos(float(1).sub(a.div(top).mul(2)).clamp(-1, 1)).div(Math.PI * 2).mul(PERIOD), t2 = float(PERIOD).sub(t1);
        const since = min(mod(u.wipe.sub(t1).add(u.cycle), u.cycle), mod(u.wipe.sub(t2).add(u.cycle), u.cycle));
        dry.assign(min(dry, mix(float(60), since, reach)));
        // Blade and arm (they rest just above the foot of the glass).
        const th = now.add(0.035), off = abs(q.y.mul(cos(th)).sub(q.x.mul(sin(th)))), ahead = step(0, q.x.mul(cos(th)).add(q.y.mul(sin(th))));
        const rubber = smoothstep(0.0085, 0.006, off).mul(step(R.mul(0.24), r)).mul(step(r, R)), arm = smoothstep(0.0065, 0.0045, off.sub(0.004)).mul(step(r, R.mul(0.64)));
        blade.assign(max(blade, max(rubber, arm).mul(ahead)));
      }
      If(u.rain.greaterThan(0.01), () => {
        const light = vec3(u.drop as N);
        for (const [size, seed, big] of [[0.021, 3, 0.4], [0.0105, 41, 0.36]] as const) {
          const q = p.div(size), row = floor(q.x), cell = vec2(row, floor(q.y)), h1 = fract(sin(dot(cell, vec2(127.1, 311.7)).add(seed)).mul(43758.55)), h2 = fract(h1.mul(57.31)), h3 = fract(h1.mul(913.7));
          // Each place gets a drop at its own moment, again and again; it shows if it fell after the last sweep.
          const every = h2.mul(5).add(3), age = fract(u.clock.div(every).add(h3)).mul(every);
          const rad = float(big).mul(h2.mul(0.5).add(0.5)).mul(smoothstep(every, every.mul(0.75), age)), f = fract(q).sub(0.5).sub(vec2(h3.sub(0.5), h2.sub(0.5)).mul(0.3)), d = length(f);
          const on = smoothstep(rad, rad.mul(0.72), d).mul(step(age, dry)).mul(step(h1, u.rain.mul(0.75)));
          // A drop is a tiny lens: the sky at its foot, the road at its top.
          const s = f.y.div(max(rad, 0.01)), c = light.mul(smoothstep(0.7, -0.8, s).mul(1.1).add(0.18)).add(light.mul(smoothstep(0.35, 0.1, length(f.div(max(rad, 0.01)).sub(vec2(-0.3, 0.35))))).mul(0.9));
          out.assign(mix(out, vec4(c, 0.62), on));
        }
        // A film of water between sweeps.
        out.a.assign(max(out.a, 0));
        out.assign(mix(out, vec4(light, 1), smoothstep(0, 2.5, dry).mul(0.07).mul(u.rain)));
      });
      out.assign(mix(out, vec4(0.006, 0.006, 0.007, 0.97), blade));
      // (Outward-facing glass only: a dash screen of the same glass stays clear.)
      out.a.mulAssign(step(0.02, abs(normalLocal.y).add(abs(normalLocal.z))));
      return out;
    })() as N;
    return m;
  }
}
