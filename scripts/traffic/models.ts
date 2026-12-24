/**
 * The traffic that is not a car: auto-rickshaw, e-rickshaw, city bus, goods tempo, motorcycle,
 * cycle-rickshaw, vegetable cart, golgappa cart. Traced from street photos and published sizes;
 * drawn finely here and boiled down by build-traffic.ts. Frame: +z forward, +x left (the kerb side),
 * y = 0 at the ground, z = 0 at the middle of the physics box.
 */
import * as THREE from 'three/webgpu';
import { figure, type RiderOpts } from '../../src/cars/models/figure.ts';
import {
  ball, both, clamp, curve, cushion, dense, fill, hull, lerp, patch, pipe, place, raised, ring, rod, roundBox, rounded, rrect, trace, turned, v3,
  type P2, type P3, type Surf,
} from '../../src/cars/models/surf.ts';
import { ANIM, LAMP, PEDAL } from '../../src/city/vehicles.ts';
import { Model, plainFinish, type Finish, type PartOpts } from './kit.ts';

const TYRE: Finish = { c: 0x17171a, r: 0.9 }, BLACK: Finish = { c: 0x121316, r: 0.55 }, RUBBER: Finish = { c: 0x1a1a1b, r: 0.9 }, UNDER: Finish = { c: 0x141414, r: 0.95 };
const GLASS: Finish = { c: 0x1b252b, r: 0.08 }, CHROME: Finish = { c: 0xb9bec2, r: 0.25, m: 0.8 }, STEEL: Finish = { c: 0x9da2a6, r: 0.4, m: 0.55 }, ALLOY: Finish = { c: 0xa9adb1, r: 0.4, m: 0.4 }, IRON: Finish = { c: 0x3b3d40, r: 0.6, m: 0.3 };
const PAINT: Finish = { c: 0xffffff, r: 0.32, tint: true }, HEAD: Finish = { c: 0xfff4df, r: 0.15, lamp: LAMP.head }, TAIL: Finish = { c: 0xb00d12, r: 0.25, lamp: LAMP.tail }, AMBER: Finish = { c: 0xe07a12, r: 0.3 };
const PLATE: Finish = { c: 0xf0f0ea, r: 0.5 }, YPLATE: Finish = { c: 0xf2bf1c, r: 0.5 }, INK: Finish = { c: 0x15151a, r: 0.6 }, VINYL: Finish = { c: 0x1c1b1e, r: 0.5 };
const NEAR = [0], MIDUP = [0, 1], FARUP = [1, 2, 3], REST = [0, 1, 2, 3];
const flat = (c: number, r = 0.7, o: Partial<Finish> = {}): Finish => ({ c, r, ...o });

/** Number plate with two rows of characters, facing `dir` along z. */
function plateZ(m: Model, f: Finish, x: number, y: number, z: number, w: number, h: number, dir: 1 | -1) {
  m.add(f, {}, roundBox(w, h, 0.012, 0.003, x, y, z));
  const bits: THREE.BufferGeometry[] = [];
  for (const [r, n] of [[0.24, 4], [-0.22, 4]] as const) for (let i = 0; i < n; i++) bits.push(new THREE.PlaneGeometry(w * 0.13, h * 0.28).rotateY(dir > 0 ? 0 : Math.PI).translate(x + (i - (n - 1) / 2) * w * 0.2, y + r * h, z + dir * 0.0085));
  m.add(INK, { on: NEAR }, bits);
}

type WheelKind = 'steel' | 'alloy' | 'cycle';
/** A turning wheel: full near, a plain disc further off. `out` = the side its face shows on (0 both). */
function wheel(m: Model, x: number, z: number, r: number, w: number, kind: WheelKind, out = 0, hub: Finish = STEEL) {
  const o = (on: number[], k = 1): PartOpts => ({ mode: ANIM.wheel, py: r, pz: z, on, k }), ax: P3 = [1, 0, 0], at: P3 = [x, r, z], faces = out ? [out] : [1, -1];
  if (kind === 'cycle') {
    m.add(TYRE, o(NEAR, 0.5), turned([[r - 0.036, -w / 2], [r - 0.006, -w / 2], [r, 0], [r - 0.006, w / 2], [r - 0.036, w / 2], [r - 0.036, -w / 2]], at, ax, 22));
    m.add(CHROME, o(NEAR, 0.5), turned([[r - 0.036, w * 0.55], [r - 0.052, 0], [r - 0.036, -w * 0.55]], at, ax, 22), turned([[r - 0.036, -w * 0.55], [r - 0.052, 0], [r - 0.036, w * 0.55]], at, ax, 22), turned([[0, -0.045], [0.022, -0.04], [0.022, 0.04], [0, 0.045]], at, ax, 7));
    const s: THREE.BufferGeometry[] = [];
    for (let i = 0; i < 14; i++) {
      const a = (i / 14) * Math.PI * 2, b = a + (i % 2 ? 0.35 : -0.35), side = (i % 2 ? 1 : -1) * 0.03;
      s.push(pipe([[x + side, r + Math.cos(b) * 0.02, z + Math.sin(b) * 0.02], [x, r + Math.cos(a) * (r - 0.05), z + Math.sin(a) * (r - 0.05)]], 0.0028, { straight: true, radial: 3, caps: false }));
    }
    m.add(CHROME, o(NEAR, 0.01), s);
    for (const [on, seg] of [[[1], 16], [[2, 3], 9]] as const) {
      const ann = new THREE.RingGeometry(r - 0.04, r, seg, 1).rotateY(Math.PI / 2).translate(x, r, z);
      m.add({ ...TYRE, double: true }, o([...on], 0.05), ann);
      if (on[0] === 1) m.add({ ...CHROME, double: true }, o([1], 0.05), new THREE.RingGeometry(r - 0.05, r - 0.036, 12, 1).rotateY(Math.PI / 2).translate(x, r, z), ...[0, 1, 2].map((i) => new THREE.PlaneGeometry(0.007, r * 1.9).rotateY(Math.PI / 2).rotateX((i / 3) * Math.PI).translate(x, r, z)));
    }
    return;
  }
  const rim = r * (kind === 'steel' ? 0.62 : 0.72), h = w / 2;
  m.add(TYRE, o(NEAR, 0.4), turned([[rim, -h * 0.9], [r * 0.95, -h], [r, -h * 0.6], [r, h * 0.6], [r * 0.95, h], [rim, h * 0.9]], at, ax, 18));
  for (const s of faces) {
    const f = (p: P2[], seg: number) => turned(p, at, [s, 0, 0], seg);
    if (kind === 'steel') {
      m.add(hub, o(NEAR, 0.4), f([[rim, h * 0.9], [rim * 0.9, h * 0.8], [rim * 0.86, h * 0.35], [rim * 0.5, h * 0.55], [rim * 0.3, h * 0.6], [rim * 0.28, h * 0.95], [0, h]], 14));
      m.add(IRON, o(NEAR, 0.2), [0, 1, 2, 3, 4].map((i) => place(new THREE.CircleGeometry(rim * 0.1, 5).rotateY((s * Math.PI) / 2), x + s * h * 0.49, r + Math.cos((i / 5) * 6.283) * rim * 0.66, z + Math.sin((i / 5) * 6.283) * rim * 0.66)));
    } else {
      m.add(BLACK, o(NEAR, 0.4), f([[rim, h * 0.2], [0, h * 0.2]], 12));
      m.add(hub, o(NEAR, 0.4), f([[rim, h * 0.9], [rim * 0.9, h * 0.75], [rim * 0.88, h * 0.3]], 16), f([[rim * 0.26, h * 0.3], [rim * 0.24, h * 0.9], [0, h * 0.95]], 8));
      m.add(hub, o(NEAR, 0.1), [0, 1, 2, 3, 4].map((i) => place(new THREE.BoxGeometry(h * 0.35, rim * 0.72, rim * 0.2).translate(0, rim * 0.56, 0), x + s * h * 0.55, r, z, (i / 5) * 6.283)));
    }
    m.add(hub, o([1], 0.05), f([[rim, h + 0.004], [0, h + 0.004]], 9));
    m.add(hub, o([2], 0.05), f([[rim, h + 0.006], [0, h + 0.006]], 6));
  }
  for (const [on, seg] of [[[1], 12], [[2, 3], 8]] as const) m.add(TYRE, o([...on], 0.05), turned([[0, -h], [r, -h], [r, h], [0, h]], at, ax, seg));
}

/** A panel down each flank with wheel arches cut into its lower edge. */
function skirt(x: (y: number, z: number) => number, z0: number, z1: number, y0: number, y1: number, arches: { z: number; y: number; r: number }[], rows = 3) {
  const zs = new Set<number>();
  for (let i = 0; i <= 10; i++) zs.add(lerp(z0, z1, i / 10));
  for (const a of arches) for (let k = 0; k <= 12; k++) zs.add(clamp(a.z + a.r * Math.cos((k / 12) * Math.PI), Math.min(z0, z1), Math.max(z0, z1)));
  const col = [...zs].sort((a, b) => a - b), S: Surf = (z, y) => [x(y, z), y, z];
  const foot = (z: number) => Math.max(y0, ...arches.map((a) => (Math.abs(z - a.z) < a.r - 1e-6 ? a.y + Math.sqrt(a.r ** 2 - (z - a.z) ** 2) : y0)));
  return patch(S, -1, col.length - 1, rows, (a, b) => {
    const z = col[Math.round(a * (col.length - 1))];
    return [z, lerp(foot(z), y1, b)];
  });
}
/** The dark lining of a wheel arch, open below. */
const archIn = (x0: number, x1: number, z: number, y: number, r: number) => patch((a, x) => [x, y + r * Math.sin(a), z + r * Math.cos(a)], 1, 8, 1, (a, b) => [lerp(0, Math.PI, a), lerp(x0, x1, b)], 0, true);

const CLOTHED = 0xfefefe;
interface Person extends Omit<RiderOpts, 'hip' | 'hands' | 'feet' | 'shirt'> { hip: P3; hands: [P3, P3]; feet: [P3, P3]; shirt?: number; turban?: number; legs?: boolean }
/** A person in the pose given; without `shirt` the shirt takes the vehicle's cloth colour. */
function person(m: Model, o: Person, po: PartOpts = {}) {
  const g = figure({ ...o, hip: v3(o.hip), hands: o.hands.map(v3), feet: o.feet.map(v3), shirt: o.shirt ?? CLOTHED });
  // The figure's own order: pants, shirt, skin, head…; legs are the pants and shoe parts after the arms.
  let arms = 0;
  if (o.legs === false) for (const c of [...g.children]) {
    if ((c as THREE.Group).isGroup) arms++;
    else if (arms) g.remove(c);
    if (arms === 4) arms = 4;
  }
  m.addObject(g, po, (q) => {
    const f = plainFinish(q)!;
    return f.c === CLOTHED ? { c: 0xffffff, r: 0.85, cloth: true } : f;
  });
  if (o.turban !== undefined) {
    const T = o.torso ?? 0.58, y = o.hip[1] + Math.cos(o.lean) * T + 0.23, z = o.hip[2] + Math.sin(o.lean) * T + 0.05;
    m.add(flat(o.turban, 0.9), po, turned([[0.088, 0.02], [0.112, 0.04], [0.114, 0.09], [0.08, 0.135], [0, 0.15]], [o.hip[0], y, z - 0.012], [0, 1, -0.22], 10));
  }
}

// ---------------------------------------------------------------------------------------------
/** The player's own auto (src/cars/models/auto.ts), boiled down. `built` = buildAuto()'s result, standing on the ground. */
export function auto(built: { root: THREE.Object3D; spinners: THREE.Object3D[]; pivots: THREE.Object3D[]; groundY: number }, front: number) {
  const m = new Model('auto', [3000, 900, 300, 340]);
  const spun = new Set<THREE.Object3D>();
  built.spinners.forEach((s) => s.traverse((c) => spun.add(c)));
  built.root.updateMatrixWorld(true);
  const mv = new THREE.Matrix4().makeTranslation(0, -built.groundY, 1.07 - front);
  m.addObject(built.root, (q) => ({ on: REST, k: 1, ...(spun.has(q) ? { on: [] } : {}) }), (q, mesh) => {
    if (mesh.geometry.attributes.position.count < 3 || q.isMeshBasicMaterial || !mesh.visible) return null;
    const hex = q.color?.getHex() ?? 0xffffff, n = q.name as string;
    if (n === 'paint') return PAINT;
    if (n === 'glass') return GLASS;
    if (n === 'head') return HEAD;
    if (n === 'tail') return TAIL;
    if (n === 'plate' || q.map) return YPLATE;
    return q.transparent ? null : { c: hex, r: q.roughness, m: Math.min(0.6, q.metalness), double: q.side === THREE.DoubleSide };
  }, mv);
  // The hood's bows, thin black pipes under the vinyl, go: they can't be seen from outside, and their triangles are better spent elsewhere.
  for (const q of m.parts) {
    if (q.f.c !== 0x101113) continue;
    const under = (i: number) => q.p[i + 1] > 1.42 && q.p[i + 4] > 1.42 && q.p[i + 7] > 1.42;
    const keep = (_: number, i: number) => !under(i - (i % 9));
    [q.p, q.n] = [q.p.filter(keep), q.n.filter(keep)];
  }
  const R = 0.215;
  wheel(m, 0, 1.07, R, 0.11, 'steel');
  for (const s of [1, -1]) wheel(m, s * 0.575, -0.93, R, 0.11, 'steel', s);
  // A passenger on the bench, on some.
  person(m, { hip: [0.2, 0.8, -0.84], lean: -0.08, torso: 0.5, hands: [[0.3, 0.86, -0.42], [0.08, 0.86, -0.42]], feet: [[0.3, 0.45, -0.22], [0.1, 0.45, -0.22]], pants: 0x34302e, helmet: null, shoes: 0x2b1c12 }, { opt: true, on: MIDUP, k: 1.6 });
  return m;
}

/** Battery rickshaw: motorcycle front end, low tin tub with lockers, two benches face to face, canopy on posts. */
export function erick() {
  const m = new Model('erick', [3000, 900, 300, 190]);
  const FZ = 1.05, RZ = -0.92, W = 0.5, FR = 0.255, RR = 0.245;
  wheel(m, 0, FZ, FR, 0.085, 'alloy');
  for (const s of [1, -1]) wheel(m, s * 0.44, RZ, RR, 0.1, 'steel', s, ALLOY);
  // Tub: floor, stepped side panels, tail.
  m.add(UNDER, {}, roundBox(0.92, 0.05, 1.95, 0.01, 0, 0.32, -0.32));
  m.add(flat(0x3a3b3d, 0.8, { m: 0.2 }), {}, roundBox(0.94, 0.012, 1.0, 0.004, 0, 0.353, 0.02));
  const x = () => W;
  m.add({ ...PAINT, double: true }, {}, ...both(skirt(x, -1.32, -0.42, 0.34, 0.66, [{ z: RZ, y: RR, r: 0.29 }], 2)));
  // Rolled top edges and the mudguards over the back wheels.
  m.add(PAINT, {}, ...both(pipe([[W, 0.66, -1.32], [W, 0.66, -0.42]], 0.016, { straight: true, radial: 6 }), patch((a, xx) => [xx, RR + 0.3 * Math.sin(a), RZ + 0.3 * Math.cos(a)], 1, 9, 1, (a, b) => [lerp(0.12, Math.PI - 0.12, a), lerp(W - 0.12, W + 0.05, b)]), patch((a, r) => [W + 0.05, RR + r * Math.sin(a), RZ + r * Math.cos(a)], -1, 9, 1, (a, b) => [lerp(0.12, Math.PI - 0.12, a), lerp(0.272, 0.302, b)])));
  m.add(PAINT, {}, roundBox(1.0, 0.36, 0.025, 0.008, 0, 0.5, -1.325), roundBox(1.02, 0.06, 0.05, 0.015, 0, 0.36, -1.335));
  // Seat boxes under both benches, the locker panels, the driver's box.
  m.add(PAINT, {}, roundBox(0.97, 0.3, 0.4, 0.012, 0, 0.51, -1.1), roundBox(0.97, 0.3, 0.36, 0.012, 0, 0.51, -0.24), roundBox(0.8, 0.26, 0.4, 0.012, 0, 0.49, 0.33));
  m.add(flat(0x101113, 0.6), { on: NEAR }, ...both(...[-0.24, 0.33].map((z) => pipe(rrect(z - 0.13, 0.42, z + 0.13, 0.6, 0.02, 1).map(([a, b]): P3 => [z > 0 ? 0.402 : 0.487, b, a]), 0.004, { closed: true, straight: true, radial: 3 }))));
  m.add(CHROME, { on: NEAR }, ...both(roundBox(0.012, 0.02, 0.05, 0.004, 0.49, 0.6, -0.24), roundBox(0.012, 0.02, 0.05, 0.004, 0.405, 0.6, 0.33)));
  // Benches: patterned rexine.
  const REX = flat(0x7c2320, 0.55), REX2 = flat(0x2b2a55, 0.55);
  m.add(REX, {}, cushion(0.95, 0.09, 0.4, 0.03, 0.015).translate(0, 0.71, -1.1), place(cushion(0.95, 0.06, 0.4, 0.025, 0.012), 0, 0.98, -1.3, Math.PI / 2 - 0.12), cushion(0.95, 0.09, 0.36, 0.03, 0.015).translate(0, 0.71, -0.24), place(cushion(0.95, 0.06, 0.36, 0.025, 0.01), 0, 0.98, -0.03, -Math.PI / 2 + 0.1));
  m.add(REX2, {}, cushion(0.78, 0.09, 0.38, 0.03, 0.015).translate(0, 0.665, 0.32));
  // Front: floor sweeping up to a leg shield, headstock behind it.
  const shield: Surf = (xx, y) => [xx, y, 0.72 + 0.07 * (1 - (xx / 0.42) ** 2) - (y - 0.35) * 0.1];
  m.add({ ...PAINT, double: true }, {}, fill(shield, 1, dense(rounded([[-0.42, 0.33, 0.05], [0.42, 0.33, 0.05], [0.4, 0.72, 0.1], [0.14, 0.86, 0.06], [-0.14, 0.86, 0.06], [-0.4, 0.72, 0.1]], 3), 0.14), 3));
  m.add(CHROME, { on: MIDUP }, pipe(trace(shield, 1, rounded([[-0.43, 0.33, 0], [-0.41, 0.72, 0.1], [-0.14, 0.87, 0.06], [0.14, 0.87, 0.06], [0.41, 0.72, 0.1], [0.43, 0.33, 0]], 3), 0.004), 0.009, { straight: true, radial: 4 }));
  m.add(flat(0xe9c21d, 0.5), { on: NEAR }, ...both(roundBox(0.012, 0.05, 0.3, 0.003, 0.502, 0.56, -0.62), raised(shield, 1, rrect(0.12, 0.5, 0.3, 0.6, 0.02, 2), 0.004, 0.002, 1)));
  // Fork with red springs, mudguard, headlamp, bars, dials, mirrors, indicators.
  const top: P3 = [0, 0.9, 0.78], ax: P3 = [0, FR, FZ];
  m.add(CHROME, {}, ...both(rod([0.075, 0.88, 0.8], [0.075, FR, FZ], 0.018, 7)));
  m.add(flat(0xb5201c, 0.5), { on: MIDUP }, ...both(rod([0.075, 0.76, 0.85], [0.075, 0.56, 0.93], 0.03, 7)));
  m.add(BLACK, {}, rod([0, 0.6, 0.76], top, 0.03, 7), roundBox(0.2, 0.03, 0.06, 0.01, 0, 0.88, 0.8), roundBox(0.18, 0.03, 0.05, 0.01, 0, 0.62, 0.9));
  m.add(STEEL, {}, patch((a, xx) => [xx, FR + (0.3 - 2.2 * xx * xx) * Math.sin(a), FZ + (0.3 - 2.2 * xx * xx) * Math.cos(a)], 1, 9, 4, (a, b) => [lerp(0.35, 2.5, a), lerp(-0.075, 0.075, b)]));
  void ax;
  m.add(CHROME, {}, turned([[0.03, -0.1], [0.075, -0.05], [0.092, 0], [0.086, 0.008]], [0, 0.93, 0.88], [0, 0.02, 1], 14));
  m.add(HEAD, {}, turned([[0.086, 0.004], [0.05, 0.022], [0, 0.028]], [0, 0.93, 0.88], [0, 0.02, 1], 14));
  m.add(AMBER, {}, ...both(ball(0.032, 0.032, 0.03, 0.17, 0.93, 0.85, 7, 5)));
  m.add(BLACK, {}, pipe([[-0.36, 1.03, 0.58], [-0.2, 1.05, 0.68], [0, 1.0, 0.76], [0.2, 1.05, 0.68], [0.36, 1.03, 0.58]], 0.013, { seg: 10, radial: 6 }), ...both(rod([0.36, 1.03, 0.58], [0.25, 1.045, 0.65], 0.02, 6), ball(0.06, 0.04, 0.014, 0.4, 1.2, 0.66, 9, 6), rod([0.27, 1.05, 0.65], [0.38, 1.18, 0.66], 0.006, 4)), roundBox(0.14, 0.05, 0.08, 0.02, 0, 1.03, 0.78));
  // Frame, arm rails, roof.
  const FR2 = { ...PAINT, r: 0.4 };
  m.add(FR2, {}, ...both(
    rod([0.47, 0.66, -1.3], [0.48, 1.68, -1.33], 0.016, 6), rod([0.47, 0.66, -0.02], [0.48, 1.7, 0.0], 0.016, 6), rod([0.38, 0.6, 0.52], [0.46, 1.7, 0.62], 0.014, 6), rod([0.47, 0.66, -0.68], [0.48, 1.7, -0.7], 0.012, 6)));
  m.add(CHROME, { on: MIDUP }, ...both(pipe([[0.48, 0.72, -1.28], [0.49, 0.9, -1.27], [0.49, 0.92, -1.0], [0.49, 0.72, -0.94]], 0.011, { seg: 8, radial: 5 }), pipe([[0.48, 0.72, -0.08], [0.49, 0.9, -0.1], [0.49, 0.9, -0.36], [0.49, 0.72, -0.4]], 0.011, { seg: 8, radial: 5 })));
  const roof: Surf = (a, z) => [0.55 * a, 1.775 + 0.05 * (1 - a * a) + 0.02 * Math.cos(z * 2.4 + 0.9) - 0.05 * clamp((Math.abs(a) - 0.8) * 5) ** 2, z];
  m.add({ ...PAINT, r: 0.6, double: true }, {}, patch(roof, -1, 8, 6, (a, b) => [a * 2 - 1, lerp(-1.44, 0.86, b)]).translate(0, 0, 0));
  // Fringe along the edges.
  const edge: P3[] = [[0.55, 1.735, 0.86], [0.55, 1.735, -1.44]];
  m.add(flat(0xe8c12a, 0.7, { double: true }), { on: [0, 1, 2] }, ...both(new THREE.PlaneGeometry(2.3, 0.07).rotateY(Math.PI / 2).translate(0.552, 1.705, -0.29)), new THREE.PlaneGeometry(1.1, 0.07).translate(0, 1.7, 0.862), new THREE.PlaneGeometry(1.1, 0.07).translate(0, 1.7, -1.442));
  m.add(FR2, {}, ...both(rod(edge[0], edge[1], 0.014, 5)), rod([0.55, 1.74, 0.86], [-0.55, 1.74, 0.86], 0.014, 5), rod([0.55, 1.74, -1.44], [-0.55, 1.74, -1.44], 0.014, 5));
  // Small windscreen of clear plastic, tail lamps, plates.
  m.add(flat(0x93a4aa, 0.15), { on: MIDUP }, place(new THREE.BoxGeometry(0.8, 0.012, 0.012), 0, 1.24, 0.6), place(new THREE.BoxGeometry(0.8, 0.012, 0.012), 0, 1.62, 0.63));
  m.add(TAIL, {}, ...both(roundBox(0.1, 0.07, 0.03, 0.01, 0.38, 0.58, -1.345)));
  m.add(AMBER, { on: MIDUP }, ...both(roundBox(0.05, 0.07, 0.03, 0.01, 0.29, 0.58, -1.345)));
  plateZ(m, YPLATE, 0, 0.5, -1.345, 0.24, 0.13, -1);
  plateZ(m, YPLATE, 0, 0.73, 0.79, 0.2, 0.1, 1);
  person(m, { hip: [0, 0.78, 0.27], lean: 0.02, torso: 0.5, hands: [[0.3, 1.04, 0.61], [-0.3, 1.04, 0.61]], feet: [[0.24, 0.42, 0.6], [-0.24, 0.42, 0.6]], pants: 0x3a4152, helmet: null, shortSleeves: true, shoes: 0x2b1c12 });
  person(m, { hip: [0.22, 0.83, -1.08], lean: -0.08, torso: 0.5, hands: [[0.32, 0.88, -0.72], [0.12, 0.88, -0.72]], feet: [[0.32, 0.42, -0.6], [0.14, 0.42, -0.6]], shirt: 0xb5653a, pants: 0x4b3a5a, helmet: null }, { opt: true, on: MIDUP, k: 1.6 });
  person(m, { hip: [-0.22, 0.83, -1.08], lean: -0.08, torso: 0.5, hands: [[-0.12, 0.88, -0.72], [-0.32, 0.88, -0.72]], feet: [[-0.14, 0.42, -0.6], [-0.32, 0.42, -0.6]], pants: 0x2c2c30, helmet: null }, { opt: true, on: MIDUP, k: 1.6 });
  return m;
}

/** Low-floor city bus: 12 m, black window band, CNG pod on the roof, one great windscreen, two doors on the kerb side. */
export function bus() {
  const m = new Model('bus', [4500, 1200, 350, 200]);
  const HW = 1.265, ZF = 5.93, ZR = -5.93, WR = 0.485, A = [{ z: 3.05, y: WR, r: 0.6 }, { z: -3.15, y: WR, r: 0.6 }];
  for (const w of A) for (const s of [1, -1]) wheel(m, s * 1.09, w.z, WR, 0.28, 'steel', s, flat(0xb9bcbe, 0.5, { m: 0.2 }));
  const BLK = flat(0x101215, 0.18), GRN = PAINT;
  // Plan of the ends: a rounded corner each side; the face leans back towards the top.
  const lean = curve([0.28, -0.05], [0.6, 0.0], [1.2, 0.0], [2.0, -0.07], [2.6, -0.17], [2.95, -0.29]);
  const end = (dir: 1 | -1, n: number, dep: number, k: number): Surf => (u, y) => {
    const a = (clamp(u, -1.02, 1.02) * Math.PI) / 2, s = Math.sin(a), c = Math.max(0, Math.cos(a));
    return [(HW - Math.max(0, y - 2.6) * 0.12) * Math.sign(s) * Math.abs(s) ** (2 / n), y, dir * (ZF - dep + dep * c ** (2 / n) + lean(y) * k * c ** 0.3)];
  };
  const nose = end(1, 4.2, 0.55, 1), tail = end(-1, 6, 0.3, 0.35), Z1 = ZF - 0.55, Z2 = ZR + 0.3;
  const row = (S: Surf, side: number, y0: number, y1: number, nu = 14, nv = 2, off = 0) => patch(S, side, nu, nv, (a, b) => [a * 2 - 1, lerp(y0, y1, b)], off);
  // Flanks: green below the windows, black band, green cove up to the roof.
  const sideX = (y: number) => HW - Math.max(0, 0.5 - y) * 0.12;
  m.add(GRN, {}, ...both(skirt(sideX, Z2, Z1, 0.27, 1.22, A, 2)));
  m.add(UNDER, {}, ...A.flatMap((w) => both(archIn(0.8, HW, w.z, w.y, 0.6))), roundBox(2.3, 0.1, 11.2, 0.02, 0, 0.36, 0));
  m.add(BLK, {}, ...both(patch((z, y) => [HW - 0.002, y, z], -1, 6, 1, (a, b) => [lerp(Z2, Z1, a), lerp(1.22, 2.42, b)])));
  const cove: P2[] = [[HW, 2.42], [HW - 0.015, 2.66], [HW - 0.09, 2.84], [HW - 0.28, 2.95], [HW - 0.7, 2.99], [0, 3.0]];
  const roofS: Surf = (z, t) => {
    const i = clamp(Math.floor(t), 0, 4), f = t - i;
    return [lerp(cove[i][0], cove[i + 1][0], f), lerp(cove[i][1], cove[i + 1][1], f), z];
  };
  m.add(GRN, {}, ...both(patch(roofS, -1, 6, 5, (a, b) => [lerp(Z2, Z1, a), b * 5])));
  // Yellow line under the glass, white guard rails outside it.
  m.add(flat(0xe9c21d, 0.5), { on: MIDUP }, ...both(new THREE.BoxGeometry(0.012, 0.045, Z1 - Z2).translate(HW, 1.2, (Z1 + Z2) / 2)));
  // Panes. Kerb side (+x): doors ahead of the front wheel and amidships.
  const pane = (z0: number, z1: number, y0: number, y1: number, s: number, f: Finish, k = 0.006) => m.add(f, { on: [0, 1, 2] }, raised((z, y) => [s * HW, y, z], -s, rrect(Math.min(z0, z1), y0, Math.max(z0, z1), y1, 0.05, 2), k, 0.003, 1));
  const WIN = flat(0x39474f, 0.06), bays = (s: number): [number, number][] => (s > 0 ? [[3.95, 2.35], [2.25, 0.8], [-0.95, -2.35], [-2.45, -3.85], [-3.95, -5.35]] : [[5.0, 3.75], [3.6, 2.25], [2.15, 0.8], [0.7, -0.65], [-0.75, -2.1], [-2.2, -3.55], [-3.65, -5.35]]);
  const rails: THREE.BufferGeometry[] = [], slides: THREE.BufferGeometry[] = [];
  for (const s of [1, -1])
    for (const [a, b] of bays(s)) {
      pane(b, a, 1.32, 2.32, s, WIN);
      slides.push(new THREE.BoxGeometry(0.014, 0.98, 0.03).translate(s * (HW + 0.004), 1.82, (a + b) / 2), new THREE.BoxGeometry(0.014, 0.025, Math.abs(a - b) - 0.06).translate(s * (HW + 0.004), 2.08, (a + b) / 2));
      for (const y of [1.42, 1.54]) rails.push(rod([s * (HW + 0.02), y, b + 0.02], [s * (HW + 0.02), y, a - 0.02], 0.011, 4));
    }
  m.add(BLACK, { on: NEAR }, slides);
  m.add(flat(0xd9dcdd, 0.5), { on: NEAR, k: 0.4 }, rails);
  // Heads behind the glass: dark shapes of passengers sit at the windows.
  for (const s of [1, -1]) m.add(flat(0x151a1e, 0.6), { on: NEAR }, bays(s).filter((_, i) => i % 2 === 0).map(([a, b]) => fill((z, y) => [s * (HW + 0.0066), y, z], -s, rounded([[(a + b) / 2 - 0.42, 1.33, 0], [(a + b) / 2 - 0.05, 1.33, 0], [(a + b) / 2 - 0.08, 1.52, 0.05], [(a + b) / 2 - 0.15, 1.75, 0.1], [(a + b) / 2 - 0.32, 1.75, 0.1], [(a + b) / 2 - 0.38, 1.52, 0.05]], 2), 1)));
  for (const [zc, w] of [[4.72, 1.1], [0.0, 1.25]] as const) {
    // Two folding leaves each, glazed almost to the floor.
    m.add(BLK, { on: [0, 1, 2] }, raised((z, y) => [HW, y, z], -1, rrect(zc - w / 2 - 0.05, 0.3, zc + w / 2 + 0.05, 2.4, 0.03, 1), 0.004, 0.002, 1));
    for (const s of [-1, 1]) m.add(WIN, { on: MIDUP }, raised((z, y) => [HW + 0.004, y, z], -1, rrect(zc + s * w * 0.25 - w * 0.2, 0.46, zc + s * w * 0.25 + w * 0.2, 2.3, 0.04, 2), 0.006, 0.003, 1));
    m.add(flat(0xe9c21d, 0.5), { on: NEAR }, rod([HW + 0.02, 0.9, zc - 0.05], [HW + 0.02, 1.6, zc - 0.05], 0.012, 5), rod([HW + 0.02, 0.9, zc + 0.05], [HW + 0.02, 1.6, zc + 0.05], 0.012, 5));
  }
  // Fuel flap, panel joints, side reflectors and repeaters.
  m.add(flat(0x3a4a3c, 0.8), { on: NEAR }, ...both(...[2.2, 1.0, -1.0, -2.3, -4.0, -4.9].map((z) => new THREE.BoxGeometry(0.004, 0.86, 0.012).translate(HW + 0.001, 0.77, z)), new THREE.BoxGeometry(0.004, 0.012, 1.0).translate(HW + 0.001, 0.62, -4.5)));
  m.add(AMBER, { on: MIDUP }, ...both(...[4.05, 1.6, -1.6, -4.45].map((z) => roundBox(0.02, 0.05, 0.11, 0.006, HW, 0.95, z))));
  m.add(flat(0x14161a, 0.7), { on: NEAR }, roundBox(0.02, 0.5, 1.1, 0.01, -HW, 0.82, -4.6), ...[0, 1, 2, 3, 4, 5].map((i) => new THREE.BoxGeometry(0.03, 0.03, 1.02).translate(-HW - 0.004, 0.62 + i * 0.08, -4.6)));

  // ---- Face. ----
  m.add(GRN, {}, row(nose, 1, 0.27, 1.12, 16, 3), row(nose, 1, 2.86, 2.95, 16, 1));
  m.add(BLK, {}, row(nose, 1, 1.12, 2.86, 16, 5, -0.004));
  const at = (x: number) => { const s = clamp(Math.abs(x) / HW) ** 2.1; return ((Math.sign(x) * Math.asin(s)) * 2) / Math.PI; }, face: Surf = (x, y) => nose(at(x), y);
  m.add(flat(0x2c3a42, 0.05), {}, fill(face, 1, dense(rounded([[-1.17, 1.3, 0.1], [0, 1.22, 0.5], [1.17, 1.3, 0.1], [1.14, 2.44, 0.08], [-1.14, 2.44, 0.08]], 3), 0.2), 4, 0.004));
  // Route board: amber dots in lines, no words.
  m.add(flat(0x0b0b0c, 0.3), {}, fill(face, 1, dense([[-0.95, 2.52], [0.95, 2.52], [0.93, 2.8], [-0.93, 2.8]], 0.25), 1, 0.006));
  const led = (S: Surf, side: number, x0: number, y0: number, w: number, h: number, seed: number) => {
    const g: THREE.BufferGeometry[] = [], n = 11;
    for (let i = 0; i < n; i++) {
      if (i === 3) continue;
      const x = x0 + (i / (n - 1) - 0.5) * w, k = (i * 7 + seed) % 5, ww = w / n * 0.36;
      g.push(fill(S, side, [[x - ww, y0 + h * 0.36], [x + ww, y0 + h * 0.36], [x + ww, y0 + h * 0.5], [x - ww, y0 + h * 0.5]], 1, 0.011), fill(S, side, [[x + (k % 2 ? -1 : 0.3) * ww, y0 - h * 0.5], [x + (k % 2 ? -0.3 : 1) * ww, y0 - h * 0.5], [x + (k % 2 ? -0.3 : 1) * ww, y0 + h * 0.4], [x + (k % 2 ? -1 : 0.3) * ww, y0 + h * 0.4]], 1, 0.011));
      if (k > 1) g.push(fill(S, side, [[x - ww, y0 - h * 0.1], [x + ww, y0 - h * 0.1], [x + ww, y0 + h * 0.05], [x - ww, y0 + h * 0.05]], 1, 0.011));
    }
    return g;
  };
  const LED: Finish = { c: 0xff7a1a, r: 0.5, lamp: LAMP.board };
  m.add(LED, { on: NEAR, k: 0.05 }, led(face, 1, 0.0, 2.66, 1.6, 0.17, 1));
  m.add(LED, { on: [1, 2], k: 0.2 }, fill(face, 1, [[-0.75, 2.61], [0.7, 2.61], [0.7, 2.71], [-0.75, 2.71]], 1, 0.012));
  // Lamp clusters, bumper strip, slots, wipers, badge-less grille.
  const LX = (s: number): P2[] => dense(rounded([[s * 0.72, 0.72, 0.04], [s * 1.2, 0.74, 0.03], [s * 1.22, 1.08, 0.05], [s * 1.0, 1.0, 0.1]], 2), 0.15);
  for (const s of [1, -1]) {
    m.add(flat(0xb8bdc1, 0.2, { m: 0.3 }), {}, raised(face, 1, LX(s), 0.012, 0.006, 1));
    m.add(HEAD, {}, turned([[0.085, 0.0], [0.06, 0.014], [0, 0.018]], trace(face, 1, [[s * 0.92, 0.82]], 0.014)[0], [s * 0.1, 0, 1], 10));
    m.add(AMBER, { on: MIDUP }, turned([[0.05, 0.0], [0.03, 0.012], [0, 0.014]], trace(face, 1, [[s * 1.12, 0.96]], 0.014)[0], [s * 0.35, 0, 1], 8));
    m.add(BLACK, { on: NEAR }, fill(face, 1, rrect(s * 0.42 - 0.09, 0.42, s * 0.42 + 0.09, 0.52, 0.02, 1), 1, 0.004), pipe(trace(face, 1, [[s * 0.15, 1.2], [s * 0.5, 1.32], [s * 0.85, 1.42]], 0.022), 0.008, { straight: true, radial: 4 }));
    // Mirrors on long arms.
    m.add(BLACK, {}, pipe([[s * 1.18, 2.5, 5.62], [s * 1.38, 2.52, 5.86], [s * 1.42, 2.3, 5.92]], 0.018, { seg: 6, radial: 5 }), roundBox(0.2, 0.36, 0.07, 0.03, s * 1.42, 2.08, 5.92));
  }
  m.add(flat(0xd4d8d6, 0.4), {}, ring(face, 1, dense([[-1.2, 0.6], [1.2, 0.6], [1.2, 0.605], [-1.2, 0.605]], 0.3), dense([[-1.2, 0.58], [1.2, 0.58], [1.2, 0.67], [-1.2, 0.67]], 0.3), 1, 0.008));
  m.add(BLACK, { on: MIDUP }, fill(face, 1, dense(rounded([[-0.62, 0.74, 0.05], [0.62, 0.74, 0.05], [0.8, 1.06, 0.05], [-0.8, 1.06, 0.05]], 2), 0.25), 1, 0.005));
  plateZ(m, YPLATE, 0, 0.44, ZF + 0.0, 0.36, 0.2, 1);
  // The driver behind the glass on the right, and the wheel.
  // ---- Tail: small window, engine door with louvres, lamps, ladder of reflectors. ----
  const tU = (x: number) => { const s = clamp(Math.abs(x) / HW) ** 3; return ((Math.sign(x) * Math.asin(s)) * 2) / Math.PI; }, back: Surf = (x, y) => tail(tU(x), y);
  m.add(GRN, {}, row(tail, -1, 0.27, 1.5, 12, 2), row(tail, -1, 2.42, 2.95, 12, 2));
  m.add(BLK, {}, row(tail, -1, 1.5, 2.42, 12, 1, -0.003));
  m.add(WIN, {}, fill(back, -1, dense(rounded([[-0.95, 1.6, 0.08], [0.95, 1.6, 0.08], [0.95, 2.32, 0.08], [-0.95, 2.32, 0.08]], 2), 0.4), 1, 0.005));
  m.add(LED, { on: MIDUP, k: 0.2 }, fill(back, -1, [[-0.3, 2.52], [0.3, 2.52], [0.3, 2.64], [-0.3, 2.64]], 1, 0.012));
  m.add(flat(0x23362a, 0.7), { on: MIDUP }, raised(back, -1, dense(rrect(-0.8, 0.56, 0.8, 1.32, 0.04, 2), 0.4), 0.008, 0.006, 1));
  m.add(BLACK, { on: NEAR }, [0, 1, 2, 3, 4, 5].map((i) => new THREE.BoxGeometry(1.4, 0.03, 0.03).translate(0, 0.7 + i * 0.1, ZR - 0.012)));
  m.add(TAIL, {}, ...both(raised(back, -1, rrect(0.98, 0.86, 1.16, 1.16, 0.03, 2), 0.02, 0.01, 1)));
  m.add(AMBER, { on: MIDUP }, ...both(raised(back, -1, rrect(0.98, 1.18, 1.16, 1.3, 0.03, 2), 0.02, 0.01, 1)));
  m.add(flat(0x2a2c2f, 0.7), {}, roundBox(2.4, 0.24, 0.1, 0.03, 0, 0.42, ZR - 0.01));
  plateZ(m, YPLATE, 0, 0.44, ZR - 0.07, 0.36, 0.2, -1);
  // CNG pod with its vents, roof hatches.
  m.add({ ...PAINT, r: 0.4 }, {}, hull([[-1.7, 0.7, 0.05], [-1.35, 0.92, 0.2], [0, 0.95, 0.25], [2.6, 0.95, 0.25], [3.0, 0.9, 0.18], [3.3, 0.66, 0.04]].map(([z, w, h]) => ({ c: [0, 2.96, z] as P3, x: [1, 0, 0] as P3, y: [0, 1, 0] as P3, rx: w, ry: h, ry2: 0.02, n: 4 })), 16, 1));
  m.add(flat(0x1a1c1e, 0.8), { on: NEAR }, ...both(...[0, 1, 2, 3, 4].map((i) => new THREE.BoxGeometry(0.02, 0.07, 0.3).translate(0.945, 3.08, -0.7 + i * 0.75))));
  m.add(flat(0xcfd3d2, 0.6), { on: MIDUP }, roundBox(0.7, 0.06, 0.7, 0.02, 0, 3.0, -3.2), roundBox(0.7, 0.06, 0.7, 0.02, 0, 3.0, 4.2));
  // Under the joints between the roof and the rounded ends.
  m.add(GRN, {}, roundBox(2.2, 0.06, 1.0, 0.02, 0, 2.9, 5.1), roundBox(2.2, 0.06, 0.7, 0.02, 0, 2.93, ZR + 0.45));
  // Its shadow: one closed body, so no light leaks between the panels.
  for (const p of m.parts) if (p.mode !== ANIM.wheel) p.on = p.on.filter((l) => l !== 3);
  const X: P3 = [1, 0, 0], Yv: P3 = [0, 1, 0];
  m.add(BLK, { on: [3] }, hull([[ZR + 0.02, 1.2], [ZR + 0.15, 1.27], [4.9, 1.27], [ZF - 0.35, 1.2], [ZF - 0.05, 0.95]].map(([z, w]) => ({ c: [0, 1.62, z] as P3, x: X, y: Yv, rx: w, ry: z > 5.5 ? 1.2 : 1.36, n: 9 })), 20, 1), hull([[-1.7, 0.7, 0.05], [-1.2, 0.95, 0.24], [2.7, 0.95, 0.24], [3.3, 0.66, 0.04]].map(([z, w, h]) => ({ c: [0, 2.93, z] as P3, x: X, y: Yv, rx: w, ry: h, ry2: 0.02, n: 4 })), 10, 1));
  return m;
}

/** Small four-wheeled goods tempo: snub cab over the front axle, drop-side bed with a load, painted tailgate. */
export function tempo() {
  const m = new Model('tempo', [3000, 900, 300, 190]);
  const FZ = 1.15, RZ = -1.0, WR = 0.285, HW = 0.735, A = [{ z: FZ, y: WR, r: 0.35 }];
  for (const s of [1, -1]) {
    wheel(m, s * 0.64, FZ, WR, 0.16, 'steel', s, flat(0xb8bbbd, 0.5, { m: 0.2 }));
    wheel(m, s * 0.62, RZ, WR, 0.16, 'steel', s, flat(0xb8bbbd, 0.5, { m: 0.2 }));
  }
  // Cab: one plan curve per height; the screen starts above the lamps and rakes back.
  const zN = curve([0.34, 1.8], [0.5, 1.855], [0.8, 1.85], [0.95, 1.81], [1.02, 1.76], [1.4, 1.47], [1.68, 1.235], [1.76, 1.1]), wN = curve([0.34, 0.69], [0.5, 0.735], [0.95, 0.74], [1.1, 0.735], [1.68, 0.625], [1.76, 0.59]), zS = curve([0.34, 1.5], [0.95, 1.5], [1.08, 1.42], [1.68, 0.98], [1.76, 0.9]);
  const cab: Surf = (u, y) => {
    const a = (clamp(u, -1.02, 1.02) * Math.PI) / 2, s = Math.sin(a), c = Math.max(0, Math.cos(a)), n = 3.4;
    return [wN(y) * Math.sign(s) * Math.abs(s) ** (2 / n), y, zS(y) + (zN(y) - zS(y)) * c ** (2 / n)];
  };
  const face: Surf = (x, y) => cab(((Math.sign(x) * Math.asin(clamp(Math.abs(x) / wN(y)) ** 1.7)) * 2) / Math.PI, y);
  const BZ = 0.52;
  m.add(PAINT, {}, patch(cab, 1, 16, 8, (a, b) => [a * 2 - 1, lerp(0.5, 1.76, b)]));
  m.add(flat(0x1d1f22, 0.7), {}, patch(cab, 1, 14, 1, (a, b) => [a * 2 - 1, lerp(0.34, 0.5, b)], 0.006));
  // Doors and pillars, side glass, back wall, roof.
  const sx = (y: number) => wN(Math.max(0.5, y)), side: Surf = (z, y) => [sx(y), y, z];
  m.add(PAINT, {}, ...both(skirt((y) => sx(y), BZ, 1.5, 0.42, 0.98, A, 2)));
  const top = (z: number) => (z < 0.92 ? 1.74 : lerp(1.74, 1.0, (z - 0.92) / 0.56)), zs = [BZ, 0.7, 0.92, 1.05, 1.2, 1.35, 1.48];
  m.add(PAINT, {}, ...both(patch(side, -1, zs.length - 1, 3, (a, b) => { const z = zs[Math.round(a * (zs.length - 1))]; return [z, lerp(0.98, top(z), b)]; })));
  m.add(PAINT, {}, roundBox(1.32, 1.3, 0.03, 0.01, 0, 1.12, BZ), patch((x, z) => [x, 1.76 + 0.045 * (1 - (x / 0.62) ** 2) - 0.02 * clamp((z - 0.95) * 4), z], -1, 8, 3, (a, b) => [lerp(-0.62, 0.62, a), lerp(BZ - 0.02, 1.1, b)]));
  m.add(GLASS, {}, ...both(raised(side, -1, dense(rounded([[0.64, 1.04, 0.04], [1.36, 1.04, 0.05], [0.96, 1.6, 0.06], [0.64, 1.62, 0.05]], 3), 0.2), 0.004, 0.002, 2)), raised((x, y) => [x, y, BZ - 0.015], -1, rrect(-0.42, 1.22, 0.42, 1.58, 0.05, 2), 0.004, 0.002, 1));
  // (Further out where the cab under it gets coarser.)
  const screen = (k: number) => fill(face, 1, dense(rounded([[-0.67, 1.1, 0.08], [0.67, 1.1, 0.08], [0.55, 1.66, 0.06], [-0.55, 1.66, 0.06]], 3), 0.2), 4, k);
  m.add(GLASS, { on: NEAR }, screen(0.005));
  m.add(GLASS, { on: [1, 2] }, screen(0.035));
  m.add(RUBBER, { on: NEAR }, pipe(trace(face, 1, dense(rounded([[-0.68, 1.09, 0.08], [0.68, 1.09, 0.08], [0.56, 1.67, 0.06], [-0.56, 1.67, 0.06]], 3), 0.2), 0.004), 0.009, { closed: true, straight: true, radial: 4 }));
  // Door line, handle, mirrors, wipers.
  m.add(flat(0x6d6f70, 0.8), { on: NEAR }, ...both(new THREE.BoxGeometry(0.004, 0.56, 0.008).translate(HW + 0.004, 0.72, 0.62), new THREE.BoxGeometry(0.004, 0.008, 0.2).translate(HW + 0.004, 0.45, 0.72)));
  m.add(BLACK, { on: MIDUP }, ...both(roundBox(0.02, 0.03, 0.11, 0.006, HW + 0.006, 0.93, 0.72), roundBox(0.05, 0.2, 0.12, 0.025, 0.84, 1.2, 1.38), rod([0.71, 1.1, 1.36], [0.83, 1.16, 1.38], 0.01, 5)), ...[-0.3, 0.2].map((x) => pipe(trace(face, 1, [[x, 1.07], [x + 0.18, 1.18], [x + 0.36, 1.24]], 0.014), 0.006, { straight: true, radial: 3 })));
  // Face: black grille between square lamps, indicators, bumper, plate, a tricolour stripe above the screen.
  m.add(BLACK, {}, fill(face, 1, dense(rounded([[-0.38, 0.72, 0.04], [0.38, 0.72, 0.04], [0.42, 0.9, 0.04], [-0.42, 0.9, 0.04]], 2), 0.2), 1, 0.006));
  m.add(STEEL, { on: NEAR }, [0.76, 0.81, 0.86].map((y) => pipe(trace(face, 1, [[-0.36, y], [-0.12, y], [0.12, y], [0.36, y]], 0.01), 0.006, { straight: true, radial: 3 })));
  for (const s of [1, -1]) {
    m.add(flat(0xaab0b4, 0.25, { m: 0.4 }), {}, raised(face, 1, dense(rounded([[s * 0.44, 0.7, 0.03], [s * 0.68, 0.72, 0.03], [s * 0.7, 0.93, 0.04], [s * 0.48, 0.9, 0.04]], 2), 0.12), 0.01, 0.005, 1));
    m.add(HEAD, {}, turned([[0.075, 0], [0.05, 0.014], [0, 0.018]], trace(face, 1, [[s * 0.55, 0.805]], 0.01)[0], [s * 0.12, 0, 1], 9));
    m.add(AMBER, { on: MIDUP }, raised(face, 1, rrect(Math.min(s * 0.635, s * 0.69), 0.76, Math.max(s * 0.635, s * 0.69), 0.88, 0.01, 1), 0.014, 0.004, 1));
  }
  plateZ(m, YPLATE, 0, 0.6, 1.868, 0.32, 0.12, 1);
  m.add(flat(0xe07a12, 0.6), { on: MIDUP }, ring(face, 1, dense([[-0.5, 1.69], [0.5, 1.69], [0.5, 1.692], [-0.5, 1.692]], 0.25), dense([[-0.5, 1.68], [0.5, 1.68], [0.5, 1.72], [-0.5, 1.72]], 0.25), 1, 0.004));
  // Chassis, tank, arches.
  m.add(UNDER, {}, ...both(roundBox(0.08, 0.12, 3.3, 0.01, 0.34, 0.42, -0.2), archIn(0.42, HW, FZ, WR, 0.35)), roundBox(1.2, 0.05, 0.9, 0.01, 0, 0.5, 1.1), roundBox(1.0, 0.1, 0.1, 0.02, 0, WR, RZ));
  m.add(IRON, { on: MIDUP }, roundBox(0.24, 0.24, 0.5, 0.05, 0.5, 0.42, -0.1), turned([[0, -0.2], [0.09, -0.2], [0.09, 0.2], [0, 0.2]], [-0.5, 0.44, -0.05], [0, 0, 1], 9));
  // Bed: floor, ribbed boards, corner posts, chains, painted tailgate.
  const B0 = -1.86, B1 = 0.44, F = 0.66, T = 1.06, BW = 0.755, WOOD = flat(0x6a5236, 0.85);
  m.add(WOOD, {}, roundBox(BW * 2, 0.05, B1 - B0, 0.008, 0, F, (B0 + B1) / 2));
  m.add(PAINT, {}, ...both(roundBox(0.03, T - F, B1 - B0, 0.006, BW, (F + T) / 2, (B0 + B1) / 2)), roundBox(BW * 2, T - F + 0.1, 0.03, 0.006, 0, (F + T) / 2 + 0.05, B1));
  m.add(flat(0xe9c21d, 0.6), { on: MIDUP }, ...both(...[0.25, -0.33, -0.9, -1.48].map((z) => new THREE.BoxGeometry(0.016, T - F, 0.05).translate(BW + 0.02, (F + T) / 2, z)), new THREE.BoxGeometry(0.02, 0.035, B1 - B0).translate(BW + 0.018, T - 0.015, (B0 + B1) / 2)));
  m.add(flat(0xb5201c, 0.6), { on: MIDUP }, ...both(new THREE.BoxGeometry(0.02, 0.035, B1 - B0).translate(BW + 0.018, F + 0.0, (B0 + B1) / 2)));
  const g: Surf = (x, y) => [x, y, B0 - 0.018], art = (f: Finish, k: number, ...o: P2[][]) => m.add(f, { on: k > 1 ? [0, 1, 2] : NEAR }, o.map((q) => fill(g, -1, q, 1, 0.002 + k * 0.001)));
  m.add(flat(0xe07a12, 0.55), {}, roundBox(BW * 2 + 0.02, T - F + 0.02, 0.03, 0.005, 0, (F + T) / 2, B0 - 0.003));
  art(flat(0xf2ead2, 0.6), 2, [[-0.5, 0.74], [0.5, 0.74], [0.5, 0.98], [-0.5, 0.98]]);
  art(flat(0x1f5fa8, 0.6), 3, [[-0.7, 0.68], [0.7, 0.68], [0.7, 0.705], [-0.7, 0.705]], [[-0.7, 1.015], [0.7, 1.015], [0.7, 1.04], [-0.7, 1.04]]);
  // (Brush strokes, not letters.)
  art(flat(0xb5201c, 0.6), 4, ...[0, 1, 2, 3, 4, 5, 6].map((i): P2[] => { const x = -0.4 + i * 0.13; return i === 3 ? [[x, 0.86], [x + 0.02, 0.84], [x, 0.82], [x - 0.02, 0.84]] : [[x - 0.03, 0.8], [x - 0.01, 0.8], [x + 0.03, 0.92], [x + 0.01, 0.92]]; }));
  for (const x of [-0.61, 0.61]) art(flat(0x2e8a3c, 0.6), 4, [[x - 0.07, 0.86], [x, 0.76], [x + 0.07, 0.86], [x, 0.96]]), art(flat(0xe9c21d, 0.6), 5, [[x - 0.035, 0.86], [x, 0.81], [x + 0.035, 0.86], [x, 0.91]]);
  m.add(IRON, { on: NEAR }, ...both(roundBox(0.03, 0.06, 0.05, 0.005, 0.7, 1.0, B0 - 0.02)));
  m.add(BLACK, {}, roundBox(1.4, 0.08, 0.05, 0.01, 0, 0.5, B0 + 0.03), ...both(roundBox(0.2, 0.22, 0.012, 0.004, 0.6, 0.34, RZ - 0.42)));
  m.add(TAIL, {}, ...both(roundBox(0.14, 0.07, 0.03, 0.008, 0.6, 0.555, B0 - 0.005)));
  m.add(AMBER, { on: MIDUP }, ...both(roundBox(0.06, 0.07, 0.03, 0.008, 0.49, 0.555, B0 - 0.005)));
  plateZ(m, YPLATE, 0, 0.55, B0 - 0.005, 0.32, 0.12, -1);
  // Load: sacks and crates; a tarpaulin over the front.
  const JUTE = flat(0xa88a5a, 0.95), sack = (x: number, y: number, z: number, r = 0) => place(cushion(0.44, 0.2, 0.66, 0.09, 0.05, 2), x, y, z, 0, r, 0);
  m.add(JUTE, { k: 1.3 }, sack(-0.45, 0.8, -1.35), sack(0.02, 0.8, -1.4, 0.1), sack(0.48, 0.8, -1.33, -0.08), sack(-0.25, 1.0, -1.36, 0.05), sack(0.26, 1.0, -1.38, -0.1));
  m.add(flat(0x2f6fae, 0.55), { k: 1.3 }, hull([[-0.9, 0.62, 0.34], [-0.75, 0.68, 0.6], [-0.2, 0.7, 0.7], [0.28, 0.69, 0.64], [0.4, 0.66, 0.45]].map(([z, w, h], i) => ({ c: [0, 0.7, z] as P3, x: [1, 0, 0] as P3, y: [0, 1, 0] as P3, rx: w, ry: h + (i % 2) * 0.03, ry2: 0.02, n: 3.4 })), 14, 1));
  m.add(flat(0xd8d2be, 0.8), { on: NEAR }, ...[-0.55, 0.05].map((z) => pipe([[0.72, 0.9, z], [0.67, 1.25, z], [0.4, 1.4, z], [0, 1.42, z], [-0.4, 1.4, z], [-0.67, 1.25, z], [-0.72, 0.9, z]], 0.008, { straight: true, radial: 3 })));
  return m;
}

/** Commuter motorcycle, 100 cc class, with its rider; on some a pillion. */
export function bike() {
  const m = new Model('bike', [2500, 800, 250, 170]);
  const R = 0.3, FZ = 0.63, RZ = -0.61;
  wheel(m, 0, FZ, R, 0.075, 'alloy', 0, flat(0x2a2c2f, 0.4, { m: 0.3 }));
  wheel(m, 0, RZ, R, 0.085, 'alloy', 0, flat(0x2a2c2f, 0.4, { m: 0.3 }));
  const X: P3 = [1, 0, 0], sec = (y: number, z: number, rx: number, ry: number, n = 2.4) => ({ c: [0, y, z] as P3, x: X, y: [0, 1, 0] as P3, rx, ry, n });
  // Tank with a stripe, side panels, tail panel.
  m.add(PAINT, {}, hull([sec(0.8, -0.12, 0.06, 0.03), sec(0.82, -0.05, 0.11, 0.075), sec(0.845, 0.12, 0.15, 0.105, 2.7), sec(0.85, 0.26, 0.145, 0.1, 2.7), sec(0.83, 0.36, 0.1, 0.075), sec(0.81, 0.4, 0.04, 0.03)], 14, 2), hull([sec(0.73, -0.95, 0.035, 0.02), sec(0.725, -0.85, 0.075, 0.045), sec(0.7, -0.6, 0.1, 0.06), sec(0.67, -0.4, 0.1, 0.07)], 10, 2), ...both(hull([[-0.42, 0.62, 0.03, 0.05], [-0.3, 0.6, 0.035, 0.1], [-0.12, 0.6, 0.035, 0.09], [-0.04, 0.62, 0.02, 0.05]].map(([z, y, w, h]) => ({ c: [0.09, y, z] as P3, x: X, y: [0, 1, 0] as P3, rx: w, ry: h, n: 2.5 })), 10, 1)));
  m.add(flat(0xd9dde0, 0.35), { on: MIDUP }, ...both(place(new THREE.BoxGeometry(0.006, 0.03, 0.3), 0.149, 0.86, 0.16, 0.12, 0.02, 0.06), place(new THREE.BoxGeometry(0.006, 0.02, 0.22), 0.126, 0.62, -0.22, -0.2)));
  // Headlamp cowl with a small screen, lamp, mudguards.
  m.add(PAINT, {}, hull([[0.42, 0.95, 0.08, 0.07], [0.5, 0.96, 0.125, 0.115], [0.6, 0.945, 0.125, 0.11], [0.66, 0.92, 0.1, 0.085], [0.675, 0.91, 0.06, 0.05]].map(([z, y, w, h]) => ({ c: [0, y, z] as P3, x: X, y: [0, 1, 0] as P3, rx: w, ry: h, n: 2.6 })), 12, 1));
  m.add(GLASS, { on: MIDUP }, place(cushion(0.2, 0.012, 0.16, 0.005, 0.02, 1), 0, 1.08, 0.52, 1.0));
  m.add(HEAD, {}, hull([[0.655, 0.905, 0.09, 0.062], [0.685, 0.9, 0.075, 0.05], [0.693, 0.9, 0.03, 0.02]].map(([z, y, w, h]) => ({ c: [0, y, z] as P3, x: X, y: [0, 1, 0] as P3, rx: w, ry: h, n: 3 })), 10, 1));
  const guard = (z: number, r: number, a0: number, a1: number, w: number) => patch((a, x) => [x, R + (r - 3 * x * x) * Math.sin(a), z + (r - 3 * x * x) * Math.cos(a)], 1, 9, 4, (a, b) => [lerp(a0, a1, a), lerp(-w, w, b)]);
  m.add({ ...PAINT, double: true }, {}, guard(FZ, 0.335, 0.5, 2.5, 0.055));
  m.add({ ...BLACK, double: true }, {}, guard(RZ, 0.34, 0.9, 2.95, 0.065));
  // Frame, fork, shocks, swingarm, chain case, stands, pegs.
  m.add(BLACK, {}, pipe([[0, 0.9, 0.42], [0, 0.55, 0.34], [0, 0.28, 0.26], [0, 0.24, 0.05]], 0.02, { seg: 8, radial: 6 }), rod([0, 0.86, 0.4], [0, 0.72, -0.4], 0.02, 6), ...both(rod([0.075, R, RZ], [0.09, 0.32, -0.1], 0.016, 6), rod([0.09, 0.7, -0.45], [0.09, 0.42, -0.2], 0.012, 5), rod([0.02, 0.3, 0.02], [0.2, 0.29, 0.03], 0.012, 5), rod([0.06, 0.36, -0.36], [0.19, 0.37, -0.38], 0.011, 5)), roundBox(0.03, 0.07, 0.56, 0.02, 0.085, 0.32, -0.36));
  m.add(CHROME, {}, ...both(rod([0.075, 0.95, 0.44], [0.075, R, FZ - 0.01], 0.0175, 7), rod([0.105, 0.68, -0.47], [0.1, 0.34, RZ], 0.021, 7)));
  m.add(BLACK, { on: NEAR }, ...both(rod([0.075, 0.44, FZ - 0.05], [0.075, R - 0.02, FZ], 0.026, 7)));
  // Engine: cast cases, finned barrel leaning forward, header and silencer on the right.
  m.add(ALLOY, {}, hull([[-0.13, 0.36, 0.09, 0.08], [-0.08, 0.36, 0.115, 0.115], [0.06, 0.35, 0.12, 0.115], [0.15, 0.35, 0.09, 0.08]].map(([z, y, w, h]) => ({ c: [0, y, z] as P3, x: X, y: [0, 1, 0] as P3, rx: w, ry: h, n: 3 })), 12, 1), ...both(turned([[0.09, 0], [0.085, 0.018], [0.04, 0.026], [0, 0.026]], [0.115, 0.36, 0.02], X, 12)));
  m.add(IRON, {}, ...[0, 1, 2, 3, 4].map((i) => place(new THREE.BoxGeometry(0.17, 0.014, 0.16), 0, 0.47 + i * 0.032, 0.13 + i * 0.008, 0.25)), place(new THREE.BoxGeometry(0.13, 0.18, 0.12), 0, 0.53, 0.14, 0.25), roundBox(0.1, 0.1, 0.16, 0.03, 0, 0.62, -0.06));
  m.add(CHROME, {}, pipe([[-0.03, 0.55, 0.22], [-0.05, 0.44, 0.33], [-0.09, 0.27, 0.27], [-0.12, 0.24, 0.05], [-0.13, 0.27, -0.2]], 0.017, { seg: 12, radial: 6 }), turned([[0.02, 0], [0.04, 0.05], [0.045, 0.2], [0.045, 0.55], [0.036, 0.6], [0, 0.6]], [-0.135, 0.27, -0.2], [0, 0.17, -1], 10));
  // Seat, grab rail, tail lamp, plates, indicators.
  m.add(VINYL, {}, hull([[-0.83, 0.835, 0.07, 0.03], [-0.76, 0.835, 0.12, 0.05], [-0.45, 0.83, 0.135, 0.055], [-0.28, 0.8, 0.135, 0.055], [-0.05, 0.79, 0.12, 0.05], [0.03, 0.8, 0.07, 0.03]].map(([z, y, w, h]) => ({ c: [0, y, z] as P3, x: X, y: [0, 1, 0] as P3, rx: w, ry: h, n: 3 })), 12, 2));
  m.add(CHROME, { on: MIDUP }, pipe([[0.11, 0.76, -0.55], [0.13, 0.82, -0.8], [0.08, 0.85, -0.93], [-0.08, 0.85, -0.93], [-0.13, 0.82, -0.8], [-0.11, 0.76, -0.55]], 0.011, { seg: 14, radial: 5 }), pipe([[0.05, 0.62, 0.36], [0.17, 0.55, 0.33], [0.2, 0.35, 0.27], [0.1, 0.24, 0.22]], 0.012, { seg: 8, radial: 5 }), pipe([[-0.05, 0.62, 0.36], [-0.17, 0.55, 0.33], [-0.2, 0.35, 0.27], [-0.1, 0.24, 0.22]], 0.012, { seg: 8, radial: 5 }));
  m.add(TAIL, {}, roundBox(0.13, 0.06, 0.05, 0.02, 0, 0.71, -0.945));
  m.add(AMBER, { on: MIDUP }, ...both(ball(0.028, 0.02, 0.03, 0.15, 0.7, -0.88, 7, 5), ball(0.028, 0.02, 0.03, 0.17, 0.88, 0.58, 7, 5)));
  plateZ(m, PLATE, 0, 0.6, -0.965, 0.2, 0.11, -1);
  plateZ(m, PLATE, 0, 0.76, 0.655, 0.2, 0.06, 1);
  // Bars, grips, mirrors, clocks.
  m.add(BLACK, {}, pipe([[-0.34, 1.03, 0.34], [-0.2, 1.045, 0.4], [-0.08, 0.98, 0.43], [0.08, 0.98, 0.43], [0.2, 1.045, 0.4], [0.34, 1.03, 0.34]], 0.012, { seg: 12, radial: 5 }), ...both(rod([0.34, 1.03, 0.34], [0.23, 1.043, 0.39], 0.018, 6), rod([0.2, 1.05, 0.41], [0.27, 1.2, 0.41], 0.006, 4), ball(0.055, 0.036, 0.012, 0.29, 1.22, 0.41, 9, 6)), roundBox(0.18, 0.04, 0.08, 0.015, 0, 1.03, 0.45, 0.5));
  person(m, { hip: [0, 0.89, -0.2], lean: 0.16, torso: 0.53, hands: [[0.29, 1.035, 0.36], [-0.29, 1.035, 0.36]], feet: [[0.17, 0.36, 0.04], [-0.17, 0.36, 0.04]], pants: 0x2a3142, helmet: 0x17181c, shoes: 0x1c1613 }, { k: 1.1 });
  person(m, { hip: [0, 0.93, -0.56], lean: 0.1, torso: 0.52, hands: [[0.17, 1.08, -0.2], [-0.17, 1.08, -0.2]], feet: [[0.19, 0.43, -0.36], [-0.19, 0.43, -0.36]], shirt: 0xc9b99a, pants: 0x3f3a36, helmet: null, shoes: 0x2b1c12 }, { opt: true, on: [0, 1, 2], k: 1.4 });
  return m;
}

/** Pedal rickshaw: a bicycle's front half, two wheels behind, a sprung seat under a folding hood. */
export function cyclerick() {
  const m = new Model('cyclerick', [2500, 800, 250, 170]);
  const R = 0.34, FZ = 1.0, RZ = -0.72, X: P3 = [1, 0, 0];
  wheel(m, 0, FZ, R, 0.042, 'cycle');
  for (const s of [1, -1]) wheel(m, s * 0.5, RZ, R, 0.042, 'cycle');
  // Bicycle frame, fork and stays, chain, back axle, carrier rails.
  const FRM = { ...PAINT, r: 0.45 }, bb: P3 = [0, PEDAL.crankY, PEDAL.crankZ], seat: P3 = [0, 0.84, 0.2], headT: P3 = [0, 0.88, 0.78], headB: P3 = [0, 0.74, 0.82];
  m.add(FRM, {}, rod(bb, seat, 0.016, 6), rod(bb, headB, 0.017, 6), rod([0, 0.78, 0.22], headT, 0.015, 6), rod(headB, [0, 0.95, 0.76], 0.02, 6), ...both(rod([0.045, 0.74, 0.83], [0.045, R, FZ], 0.012, 5), rod([0.03, 0.29, 0.4], [0.3, 0.38, -0.3], 0.015, 5), rod([0.02, 0.76, 0.2], [0.3, 0.42, -0.2], 0.014, 5), rod([0.34, 0.42, -0.2], [0.34, 0.42, -1.05], 0.016, 5)), rod([-0.36, 0.42, -0.2], [0.36, 0.42, -0.2], 0.016, 5), rod([-0.34, 0.42, -1.05], [0.34, 0.42, -1.05], 0.016, 5));
  m.add(IRON, {}, rod([-0.5, R, RZ], [0.5, R, RZ], 0.018, 6), ...both(pipe([[0.34, 0.4, -0.4], [0.35, 0.36, -0.72], [0.34, 0.4, -1.03]], 0.015, { seg: 6, radial: 4 })));
  m.add(IRON, { on: NEAR }, new THREE.BoxGeometry(0.006, 0.012, 1.12).translate(-0.05, 0.375, -0.15), new THREE.BoxGeometry(0.006, 0.012, 1.12).translate(-0.05, 0.235, -0.15));
  // Cranks and pedals: turned in the shader (left arm down, right arm up).
  const cr: PartOpts = { mode: ANIM.crank, py: PEDAL.crankY, pz: PEDAL.crankZ, k: 0.3 };
  m.add(STEEL, { ...cr, on: MIDUP }, turned([[0, -0.004], [0.095, -0.004], [0.095, 0.004], [0, 0.004]], [-0.05, PEDAL.crankY, PEDAL.crankZ], X, 12), rod([0.07, PEDAL.crankY, PEDAL.crankZ], [0.085, PEDAL.crankY - PEDAL.r, PEDAL.crankZ], 0.01, 4), rod([-0.07, PEDAL.crankY, PEDAL.crankZ], [-0.085, PEDAL.crankY + PEDAL.r, PEDAL.crankZ], 0.01, 4));
  m.add(BLACK, { mode: ANIM.pedal, on: MIDUP, k: 0.3 }, ...both(new THREE.BoxGeometry(0.09, 0.02, 0.07).translate(0.13, 0, 0)));
  // Saddle, bars with a bell, chrome front mudguard, a cloth tied to the bar.
  m.add(VINYL, {}, hull([[0.05, 0.88, 0.09, 0.03], [0.12, 0.885, 0.1, 0.035], [0.22, 0.88, 0.06, 0.03], [0.36, 0.875, 0.025, 0.02]].map(([z, y, w, h]) => ({ c: [0, y, z] as P3, x: X, y: [0, 1, 0] as P3, rx: w, ry: h, n: 2.6 })), 10, 1));
  m.add(CHROME, {}, pipe([[0.26, 0.97, 0.52], [0.27, 0.985, 0.66], [0.2, 1.0, 0.78], [0, 0.98, 0.79], [-0.2, 1.0, 0.78], [-0.27, 0.985, 0.66], [-0.26, 0.97, 0.52]], 0.011, { seg: 14, radial: 5 }), rod([0, 0.88, 0.78], [0, 0.98, 0.785], 0.013, 5));
  m.add(CHROME, { on: NEAR }, ball(0.028, 0.02, 0.028, 0.12, 1.02, 0.8, 7, 5));
  m.add({ ...FRM, double: true }, { on: MIDUP }, patch((a, x) => [x, R + 0.365 * Math.sin(a), FZ + 0.365 * Math.cos(a)], 1, 8, 1, (a, b) => [lerp(1.0, 3.0, a), lerp(-0.03, 0.03, b)]));
  // Mudguards over the back wheels.
  m.add({ ...PAINT, double: true }, {}, ...both(patch((a, x) => [x, R + 0.385 * Math.sin(a), RZ + 0.385 * Math.cos(a)], 1, 8, 1, (a, b) => [lerp(0.35, 2.75, a), lerp(0.44, 0.56, b)])));
  // Coach: floor board, seat box, bench, back, side rails.
  m.add(PAINT, {}, roundBox(0.72, 0.03, 0.5, 0.008, 0, 0.45, -0.38, 0.06), roundBox(0.8, 0.26, 0.03, 0.008, 0, 0.6, -0.62), roundBox(0.84, 0.03, 0.46, 0.008, 0, 0.74, -0.84));
  m.add(flat(0xb3201f, 0.5), {}, cushion(0.84, 0.08, 0.44, 0.03, 0.02).translate(0, 0.795, -0.84), place(cushion(0.8, 0.05, 0.26, 0.02, 0.015), 0, 1.12, -1.11, Math.PI / 2 - 0.16));
  m.add(PAINT, {}, ...both(pipe([[0.43, 0.74, -0.62], [0.45, 0.98, -0.64], [0.46, 1.0, -0.9], [0.44, 0.98, -1.1]], 0.012, { seg: 8, radial: 5 }), rod([0.4, 0.74, -1.05], [0.42, 1.3, -1.16], 0.013, 5), rod([0.45, 0.98, -0.66], [0.46, 1.68, -0.5], 0.012, 5), rod([0.42, 1.28, -1.15], [0.46, 1.74, -1.1], 0.012, 5)), rod([-0.42, 1.28, -1.155], [0.42, 1.28, -1.155], 0.013, 5));
  // Hood: cloth over the bows, scalloped front edge.
  const hood: Surf = (a, z) => [0.49 * a, 1.68 + 0.1 * (1 - a * a) + 0.09 * clamp((z + 0.35) / -0.8), z];
  m.add(flat(0xffffff, 0.75, { tint: true, double: true }), {}, patch(hood, -1, 6, 4, (a, b) => [a * 2 - 1, lerp(-1.2, -0.34, b)]), ...both(patch((z, y) => [0.492, y, z], -1, 3, 1, (a, b) => [lerp(-1.2, -0.34, a), lerp(1.68 + 0.09 * (1 - a), 1.55 + 0.12 * (1 - a), b)])));
  m.add(flat(0xe8c12a, 0.7, { double: true }), { on: [0, 1, 2] }, patch((a, y) => [0.49 * a, 1.68 + 0.1 * (1 - a * a) + y, -0.335], -1, 6, 1, (a, b) => [a * 2 - 1, lerp(-0.07, 0, b)]));
  m.add(TAIL, { on: MIDUP }, roundBox(0.08, 0.05, 0.02, 0.008, 0, 0.66, -1.08));
  // Rider: the body still, the legs in their bones' own frames (posed by the shader; from far away they stand still in the mesh).
  const hip: P3 = [0, PEDAL.hipY + 0.02, PEDAL.hipZ - 0.02], look = { lean: 0.2, torso: 0.52, pants: 0x8a8069, helmet: null, shoes: 0x3a2a20, shortSleeves: true, turban: 0xe9e4d6, hands: [[0.265, 0.965, 0.56], [-0.265, 0.965, 0.56]] as [P3, P3] };
  const feet: [P3, P3] = [[0.13, PEDAL.crankY - PEDAL.r + 0.05, PEDAL.crankZ - 0.04], [-0.13, PEDAL.crankY + PEDAL.r + 0.05, PEDAL.crankZ - 0.04]];
  person(m, { hip, ...look, feet, legs: false }, { on: MIDUP });
  person(m, { hip, ...look, feet }, { on: [2, 3] });
  const leg = (mode: number, f: Finish, ...g: THREE.BufferGeometry[]) => m.add(f, { mode, on: MIDUP, k: 0.9 }, ...both(...g)), PANTS = flat(0x8a8069, 0.85), SKIN = flat(0x8d5a3b), hx = PEDAL.hipX + 0.01, fx = 0.13;
  const tube = (x0: number, x1: number, L: number, r: P2[]) => hull(r.map(([t, q]) => ({ c: [lerp(x0, x1, t), t * L, 0] as P3, x: X, y: [0, 0, 1] as P3, rx: q, ry: q })), 9, 1);
  leg(ANIM.thigh, PANTS, tube(hx, fx - 0.01, PEDAL.thigh, [[-0.1, 0.05], [0, 0.082], [0.35, 0.08], [0.8, 0.062], [1, 0.06], [1.1, 0.035]]));
  leg(ANIM.shin, PANTS, tube(fx - 0.01, fx, PEDAL.shin, [[-0.1, 0.03], [0, 0.058], [0.3, 0.06], [0.72, 0.05], [0.74, 0.03]]));
  leg(ANIM.shin, SKIN, tube(fx - 0.003, fx, PEDAL.shin, [[0.7, 0.034], [0.95, 0.029], [1.05, 0.03]]));
  leg(ANIM.foot, flat(0x3a2a20), hull([[-0.1, 0.05, 0.03, 0.03], [-0.06, 0.05, 0.038, 0.045], [0.05, 0.035, 0.045, 0.028], [0.13, 0.028, 0.04, 0.018]].map(([z, y, w, h]) => ({ c: [fx, y - 0.005, z] as P3, x: X, y: [0, 1, 0] as P3, rx: w, ry: h, n: 2.6 })), 8, 1));
  // A fare on the bench, on some.
  person(m, { hip: [0.03, 0.9, -0.86], lean: -0.08, torso: 0.5, hands: [[0.16, 0.95, -0.46], [-0.08, 0.95, -0.46]], feet: [[0.14, 0.52, -0.3], [-0.06, 0.52, -0.3]], shirt: 0xd8c25a, pants: 0x26272c, helmet: null }, { opt: true, on: [0, 1, 2], k: 1.6 });
  return m;
}

/** A standing man: weight on both feet, `hands` where they work. */
function standing(m: Model, x: number, z: number, hands: [P3, P3], o: Partial<Person>, stride = 0) {
  person(m, { hip: [x, 0.88, z], lean: 0.05, torso: 0.52, hands, feet: [[x + 0.1, 0.06, z + 0.03 + stride], [x - 0.1, 0.06, z + 0.03 - stride]], pants: 0x3a3a42, helmet: null, shoes: 0x3a2a20, shortSleeves: true, ...o }, { k: 1.1 });
}

/** Half-buried fruit in a heap over a tray: rows of domes near, one heap further off. */
function heap(m: Model, f: Finish, x: number, z: number, w: number, d: number, y: number, r: number, h: number, jitter = 0) {
  const g: THREE.BufferGeometry[] = [], nx = Math.max(1, Math.round(w / (r * 1.9))), nz = Math.max(1, Math.round(d / (r * 1.8)));
  const top = (a: number, b: number) => h * (1 - a * a * 0.8) * (1 - b * b * 0.8);
  for (let i = 0; i < nx; i++)
    for (let j = 0; j < nz; j++) {
      const a = nx > 1 ? (i / (nx - 1)) * 2 - 1 : 0, b = nz > 1 ? (j / (nz - 1)) * 2 - 1 : 0, k = Math.sin(i * 12.9 + j * 78.2) * jitter;
      g.push(new THREE.SphereGeometry(r * 1.12, 6, 3, k, Math.PI * 2, 0, Math.PI * 0.6).translate(x + a * (w / 2 - r) + (j % 2 ? r * 0.3 : -r * 0.3), y + top(a, b) + k * r * 0.4, z + b * (d / 2 - r)));
    }
  m.add(f, { on: NEAR, k: 0.6 }, g);
  m.add(f, { on: FARUP, k: 0.8 }, patch((a, b) => [x + (a * w) / 2, y + r * 0.7 + top(a, b), z + (b * d) / 2], -1, 4, 4, (a, b) => [a * 2 - 1, b * 2 - 1]));
}

/** Vegetable cart: a painted flatbed on four bicycle wheels, crates and heaps, scales, the vendor pushing behind. */
export function thela() {
  const m = new Model('thela', [2500, 800, 250, 170]);
  const R = 0.31, dz = 0.36, Y = 0.8, W = 0.53, L = 0.9;
  for (const x of [0.46, -0.46]) for (const z of [0.5, -0.5]) wheel(m, x, z, R, 0.04, 'cycle');
  // Frame: angle iron under planks, a painted box between the wheels.
  m.add(flat(0x2d6a4a, 0.6), {}, ...both(roundBox(0.045, 0.07, L * 2, 0.008, W - 0.03, Y - 0.05, 0), ...[0.5, -0.5].map((z) => rod([0.4, Y - 0.05, z], [0.42, R, z], 0.018, 5))), ...[0.5, -0.5].map((z) => rod([-0.46, R, z], [0.46, R, z], 0.017, 6)), roundBox(0.72, 0.3, 0.62, 0.01, 0, Y - 0.24, 0));
  m.add(flat(0x7d5a36, 0.85), {}, roundBox(W * 2, 0.045, L * 2, 0.008, 0, Y, 0));
  // Raised rim, painted, and a skirt of cloth on the front.
  m.add(flat(0x2f7a55, 0.6), {}, ...both(roundBox(0.03, 0.09, L * 2 + 0.03, 0.006, W, Y + 0.045, 0)), roundBox(W * 2 + 0.03, 0.09, 0.03, 0.006, 0, Y + 0.045, L), roundBox(W * 2 + 0.03, 0.09, 0.03, 0.006, 0, Y + 0.045, -L));
  m.add(flat(0xe0c53a, 0.7), { on: MIDUP }, ...both(new THREE.BoxGeometry(0.006, 0.02, L * 2).translate(W + 0.017, Y + 0.045, 0)));
  const T = Y + 0.03, crate = (x: number, z: number, w: number, d: number, c: number) => m.add(flat(c, 0.55), {}, new THREE.BoxGeometry(w, 0.13, 0.018).translate(x, T + 0.06, z + d / 2), new THREE.BoxGeometry(w, 0.13, 0.018).translate(x, T + 0.06, z - d / 2), new THREE.BoxGeometry(0.018, 0.13, d).translate(x + w / 2, T + 0.06, z), new THREE.BoxGeometry(0.018, 0.13, d).translate(x - w / 2, T + 0.06, z));
  // Crates at the front corners (tomatoes in the cart's own colour, potatoes), heaps between.
  crate(0.27, 0.62, 0.46, 0.44, 0x1f7f6c);
  crate(-0.27, 0.62, 0.46, 0.44, 0xc23a2c);
  heap(m, { c: 0xffffff, r: 0.45, tint: true }, 0.27, 0.62, 0.43, 0.42, T + 0.08, 0.04, 0.07);
  heap(m, flat(0xb08a56, 0.8), -0.27, 0.62, 0.43, 0.42, T + 0.08, 0.045, 0.06, 0.6);
  heap(m, flat(0xe2701c, 0.6), 0.32, 0.18, 0.36, 0.34, T, 0.04, 0.09, 0.7);
  heap(m, flat(0x4b1f4e, 0.35), -0.02, 0.18, 0.26, 0.34, T, 0.045, 0.08, 0.5);
  heap(m, flat(0xe8e3cf, 0.8), -0.33, 0.16, 0.32, 0.36, T, 0.075, 0.06, 0.3);
  // Greens: spinach and coriander in bundles.
  const GREEN = flat(0x3f7d28, 0.85), PALE = flat(0x8db54a, 0.7);
  for (const [x, z, r] of [[0.33, -0.22, 0.3], [0.05, -0.26, -0.2], [-0.24, -0.2, 0.15], [0.2, -0.52, -0.3], [-0.12, -0.55, 0.3]] as const) m.add(GREEN, { k: 1.1 }, place(new THREE.IcosahedronGeometry(1, 1).scale(0.15, 0.09, 0.19), x, T + 0.07, z, 0, r, 0));
  for (let i = 0; i < 5; i++) m.add(PALE, { on: MIDUP, k: 1 }, place(turned([[0, -0.17], [0.03, -0.14], [0.036, 0.08], [0.012, 0.17], [0, 0.18]], [0, 0, 0], [0, 0, 1], 6), -0.42 + i * 0.065, T + 0.05 + (i % 2) * 0.03, -0.5, 0, 0.1 * (i - 2), 0));
  // Scales: a beam on a post with two pans; a steel jug.
  m.add(IRON, { on: MIDUP }, rod([0.42, T, -0.72], [0.42, T + 0.5, -0.72], 0.011, 5), rod([0.42, T + 0.5, -0.72], [0.1, T + 0.5, -0.72], 0.009, 5), ...[0.36, 0.14].flatMap((x) => [0, 2.1, 4.2].map((a) => rod([x, T + 0.49, -0.72], [x + Math.cos(a) * 0.075, T + 0.24, -0.72 + Math.sin(a) * 0.075], 0.002, 3))));
  m.add({ ...STEEL, double: true }, { on: MIDUP }, ...[0.36, 0.14].map((x) => turned([[0, 0], [0.05, 0.005], [0.085, 0.025]], [x, T + 0.22, -0.72], [0, 1, 0], 10)));
  // Handles.
  m.add(flat(0x5a3f28, 0.8), {}, ...both(pipe([[0.4, Y, -0.9], [0.39, Y + 0.05, -1.05], [0.36, 0.98, -1.27]], 0.018, { seg: 5, radial: 5 })), rod([0.36, 0.98, -1.27], [-0.36, 0.98, -1.27], 0.018, 5));
  standing(m, 0, -1.56, [[0.24, 0.985, -1.29], [-0.24, 0.985, -1.29]], { lean: 0.14, turban: 0xb8322a, pants: 0xd9d2c0 }, 0.16);
  return m.move(0, 0, dz - 0.05);
}

/** Golgappa cart at the kerb: painted box on two wheels, glass case heaped with puris, steel pots, an umbrella, the vendor behind. */
export function chaat() {
  const m = new Model('chaat', [2500, 800, 250, 170]);
  const T = 0.92, W = 0.6, D = 0.33;
  for (const s of [1, -1]) wheel(m, s * 0.63, 0.02, 0.3, 0.04, 'cycle');
  m.add(IRON, {}, rod([-0.63, 0.3, 0.02], [0.63, 0.3, 0.02], 0.018, 6), ...both(rod([0.52, 0.5, -0.28], [0.52, 0.02, -0.3], 0.018, 5), rod([0.52, 0.5, 0.28], [0.52, 0.02, 0.3], 0.018, 5)));
  // Painted box: the cart's colour, yellow borders, a sunburst panel on the front.
  m.add(PAINT, {}, roundBox(W * 2, 0.42, D * 2, 0.01, 0, T - 0.23, 0));
  const front: Surf = (x, y) => [x, y, D], YEL = flat(0xf0c020, 0.6), CREAM = flat(0xf4ead0, 0.6), RED = flat(0xc02a22, 0.6);
  const frame = (o: P2[], i: P2[], k: number, f: Finish, on = MIDUP) => m.add(f, { on }, ring(front, 1, i, o, 1, k));
  frame([[-0.57, 0.5], [0.57, 0.5], [0.57, 0.88], [-0.57, 0.88]], [[-0.53, 0.54], [0.53, 0.54], [0.53, 0.84], [-0.53, 0.84]], 0.004, YEL);
  m.add(CREAM, { on: [0, 1, 2] }, fill(front, 1, dense(rounded([[-0.4, 0.57, 0.08], [0.4, 0.57, 0.08], [0.4, 0.81, 0.08], [-0.4, 0.81, 0.08]], 3), 0.3), 1, 0.003));
  m.add(RED, { on: NEAR }, [0, 1, 2, 3, 4, 5, 6].map((i) => { const x = -0.27 + i * 0.09; return fill(front, 1, i % 3 === 1 ? [[x - 0.025, 0.65], [x + 0.025, 0.65], [x + 0.025, 0.73], [x - 0.025, 0.73]] : [[x - 0.03, 0.63], [x - 0.008, 0.63], [x + 0.03, 0.75], [x + 0.008, 0.75]], 1, 0.006); }));
  m.add(YEL, { on: MIDUP }, ...both(ring((z, y) => [W, y, z], -1, [[-0.25, 0.55], [0.25, 0.55], [0.25, 0.83], [-0.25, 0.83]], [[-0.29, 0.51], [0.29, 0.51], [0.29, 0.87], [-0.29, 0.87]], 1, 0.004)));
  // Steel counter with a rim.
  m.add(STEEL, {}, roundBox(W * 2 + 0.08, 0.035, D * 2 + 0.08, 0.01, 0, T, 0));
  // Glass case: wooden posts and rails, puris heaped inside, two panes hinted by their edges.
  const C = { x: -0.22, z: 0.06, w: 0.3, d: 0.2, h: 0.46 }, WD = flat(0x7a2f1c, 0.5);
  const post = (sx: number, sz: number) => new THREE.BoxGeometry(0.024, C.h, 0.024).translate(C.x + sx * C.w, T + 0.02 + C.h / 2, C.z + sz * C.d);
  m.add(WD, {}, post(1, 1), post(-1, 1), post(1, -1), post(-1, -1), ...[1, -1].flatMap((s) => [new THREE.BoxGeometry(C.w * 2, 0.024, 0.024).translate(C.x, T + 0.03, C.z + s * C.d), new THREE.BoxGeometry(C.w * 2, 0.024, 0.024).translate(C.x, T + 0.02 + C.h, C.z + s * C.d)]), new THREE.BoxGeometry(C.w * 2 + 0.05, 0.02, C.d * 2 + 0.05).translate(C.x, T + 0.04 + C.h, C.z));
  const PURI = flat(0xd79a45, 0.6);
  m.add(flat(0xc98a3a, 0.7), {}, roundBox(C.w * 2 - 0.05, 0.24, C.d * 2 - 0.05, 0.03, C.x, T + 0.14, C.z));
  const pu: THREE.BufferGeometry[] = [];
  for (let i = 0; i < 8; i++) for (let j = 0; j < 3; j++) pu.push(ball(0.034, 0.03, 0.016, C.x - 0.24 + i * 0.068 + (j % 2) * 0.02, T + 0.07 + j * 0.065, C.z + C.d - 0.024, 6, 4));
  m.add(PURI, { on: NEAR, k: 0.5 }, pu);
  heap(m, PURI, C.x, C.z, 0.54, 0.34, T + 0.24, 0.036, 0.09, 0.5);
  // Pani in a steel drum, a clay matka in red cloth, small tins, leaf bowls.
  m.add(STEEL, {}, turned([[0, 0], [0.115, 0], [0.12, 0.02], [0.12, 0.25], [0.128, 0.26], [0.115, 0.262]], [0.44, T + 0.018, -0.1], [0, 1, 0], 14), ...[0.2, 0.34].map((x) => turned([[0, 0], [0.055, 0], [0.055, 0.09], [0, 0.092]], [x, T + 0.018, 0.2], [0, 1, 0], 9)));
  m.add(flat(0x5a7a2c, 0.2), { on: MIDUP }, turned([[0.116, 0], [0, 0.001]], [0.44, T + 0.25, -0.1], [0, 1, 0], 12));
  m.add(flat(0xa4532c, 0.8), {}, turned([[0, 0], [0.07, 0], [0.125, 0.07], [0.12, 0.14], [0.07, 0.19], [0.08, 0.21]], [0.2, T + 0.018, -0.06], [0, 1, 0], 12));
  m.add(RED, {}, turned([[0.128, 0.05], [0.13, 0.085], [0.126, 0.12]], [0.2, T + 0.018, -0.06], [0, 1, 0], 12));
  m.add(flat(0x8a9a4a, 0.8), { on: MIDUP }, turned([[0, 0], [0.04, 0], [0.065, 0.11], [0, 0.1]], [0.48, T + 0.018, 0.2], [0, 1, 0], 8));
  m.add(STEEL, { on: NEAR }, rod([0.44, T + 0.24, -0.1], [0.38, T + 0.42, -0.14], 0.006, 4));
  // Umbrella: eight panels in four colours over ribs.
  const PX = 0.5, PZ = -0.22, UY = 2.1, UR = 0.98, cols = [0xc9302a, 0x2f7f4a, 0x2a5fae, 0xe8bd2a];
  m.add(IRON, {}, rod([PX, 0.45, PZ], [PX, UY - 0.14, PZ], 0.014, 5));
  const cx = PX - 0.36, um = (a: number, r: number): P3 => [cx + Math.cos(a) * r * UR, UY - 0.02 - 0.3 * r ** 1.8, 0.0 + Math.sin(a) * r * UR];
  for (let i = 0; i < 8; i++) {
    const a0 = (i / 8) * Math.PI * 2;
    m.add(flat(cols[i % 4], 0.75, { double: true }), { k: 0.8 }, patch((a, r) => { const p = um(a, r), k = Math.sin(((a - a0) / (Math.PI / 4)) * Math.PI) * 0.02 * r; return [p[0], p[1] + k, p[2]]; }, -1, 2, 3, (a, b) => [a0 + (a * Math.PI) / 4, lerp(0.02, 1, b)]));
  }
  m.add(IRON, { on: MIDUP }, rod([PX, UY - 0.15, PZ], [cx, UY - 0.05, 0], 0.012, 5));
  standing(m, -0.05, -0.6, [[0.2, 1.12, -0.26], [-0.22, 1.12, -0.28]], { shirt: 0xefeadd, pants: 0x3a4152 });
  return m;
}

/** An open car door: hinge at the origin, a metre tall and long (scaled per car), painted below the glass. */
export function door() {
  const m = new Model('door', [200, 200, 200, 200]);
  m.add(PAINT, {}, roundBox(0.07, 0.42, 1, 0.015, 0, 0.42, -0.5));
  m.add(GLASS, {}, roundBox(0.05, 0.3, 0.9, 0.01, 0, 0.78, -0.47));
  return m;
}
/** A lit hazard lamp. */
export function hazard() {
  const m = new Model('hazard', [40, 40, 40, 40]);
  m.add({ c: 0xffa21a, lamp: LAMP.on }, {}, new THREE.BoxGeometry(0.16, 0.09, 0.06));
  return m;
}

