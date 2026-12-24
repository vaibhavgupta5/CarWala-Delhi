import * as THREE from 'three/webgpu';
import type { CarDef } from '../catalog';
import { paintMaterial, reflect, shared, type BuiltCar, type CarLook } from '../CarModel';
import { buildUnderglow } from '../underglow';
import { crew } from '../../car/Seat';
import { driveArms, figure, type Arm } from './figure';
import { contactShadow, rideRig, squarePlate, steerRig } from './rideRig';
import {
  ball, Bin, both, clamp, coil, curve, cushion, dense, fill, hull, ink, lerp, matching, normalOf, patch, pipe, place, raised, ridge, ring, rod, roundBox, rounded, rrect, smooth, trace, turned, v3,
  type P2, type P3, type Surf,
} from './surf';

/**
 * The CNG auto-rickshaw (Bajaj RE Compact in Delhi livery): one-piece front cowl in green up to
 * the waist and yellow above, black lamp mask with two round lamps, one-piece curved screen, single
 * front wheel on a one-sided trailing-link fork that turns with the handlebar, pressed-steel tub
 * with the low door openings, and the yellow vinyl hood on its bows. Traced from side, front and
 * rear photos scaled to 2635 x 1300 x 1710 mm. Body space: ground at y = 0, +z forward, +x left,
 * front axle at z = 1.02, rear at z = -0.98.
 */
const FZ = 1.02, RZ = -0.98, HALF = 0.6;
/** Height and position of the handlebar. */
const BY = 1.035, BZ = 0.6;

const std = (color: number, roughness: number, metalness = 0, side: THREE.Side = THREE.FrontSide) => new THREE.MeshStandardMaterial({ color, roughness, metalness, side });
const M = {
  rubber: std(0x151516, 0.9), mat: std(0x1d1e20, 0.9), black: std(0x101113, 0.6), plastic: std(0x1a1b1d, 0.6), vinyl: std(0x17181b, 0.4), piping: std(0x8f8b80, 0.6), under: std(0x0d0d0e, 0.9),
  steel: std(0xa9adb0, 0.4, 0.6), dark: std(0x3a3c3f, 0.4, 0.6), cast: std(0x6c7074, 0.4, 0.6), sticker: std(0xf2f3ef, 0.4), green: std(0x0f7a45, 0.4), dial: std(0xe9e9e2, 0.4), red: std(0x8a0d10, 0.4), rust: std(0x4a3d34, 0.9),
  hood: std(0xf6c800, 0.8, 0, THREE.DoubleSide), seam: std(0xb98d08, 0.6),
};

/** Stand-ins for the materials each auto has its own of. */
const K = { paint: new THREE.Material(), press: new THREE.Material(), yellow: new THREE.Material(), glass: new THREE.Material(), head: new THREE.Material(), tail: new THREE.Material(), reverse: new THREE.Material(), indL: new THREE.Material(), indR: new THREE.Material(), plate: new THREE.Material(), chrome: new THREE.Material(), mirror: new THREE.Material() };

// ---- Front cowl: one plan curve per height, from door edge round the nose to the other door edge. ----
const noseZ = curve([0.255, 0.66], [0.3, 0.725], [0.38, 0.79], [0.5, 0.86], [0.68, 0.918], [0.88, 0.95], [1.04, 0.958], [1.14, 0.945], [1.25, 0.88], [1.4, 0.785], [1.55, 0.692], [1.62, 0.645]);
const edgeZ = curve([0.255, 0.53], [0.6, 0.535], [1.05, 0.53], [1.62, 0.49]);
const cowlW = curve([0.255, 0.4], [0.29, 0.46], [0.36, 0.517], [0.5, 0.562], [0.7, 0.592], [0.95, 0.606], [1.08, 0.605], [1.3, 0.585], [1.55, 0.553], [1.62, 0.54]);
const N = 2.5;
const cowl: Surf = (u, y) => {
  const a = (clamp(u, -1.02, 1.02) * Math.PI) / 2, s = Math.sin(a), c = Math.max(0, Math.cos(a)), zr = edgeZ(y);
  return [cowlW(y) * Math.sign(s) * Math.abs(s) ** (2 / N), y, zr + (noseZ(y) - zr) * c ** (2 / N)];
};
/** The same surface by x and y: for everything fixed to the face. */
const uAt = (x: number, y: number) => ((Math.sign(x) * Math.asin(clamp(Math.abs(x) / cowlW(y)) ** (N / 2))) * 2) / Math.PI;
const face: Surf = (x, y) => cowl(uAt(x, y), y);

// ---- Tub: a wall that runs from the left door back round the tail to the right door. p = 0 in the middle of the tail. ----
const CORNER = 0.12, TAIL = -1.335, FLAT = HALF - CORNER, ARC = (Math.PI / 2) * CORNER;
const tubW = curve([0.3, 0.55], [0.36, 0.578], [0.46, 0.594], [0.62, 0.6], [0.86, 0.602]), tubZ = curve([0.3, 0.03], [0.4, 0.008], [0.6, 0], [0.86, 0]);
const path = (p: number): P2 => {
  const q = Math.abs(p), s = Math.sign(p) || 1;
  if (q < FLAT) return [p, TAIL];
  if (q < FLAT + ARC) return [s * (FLAT + CORNER * Math.sin((q - FLAT) / CORNER)), TAIL + CORNER * (1 - Math.cos((q - FLAT) / CORNER))];
  return [s * HALF, TAIL + CORNER + q - FLAT - ARC];
};
/** Distance along the wall of a point at z on the left side. */
const pAt = (z: number) => z - TAIL - CORNER + FLAT + ARC;
const tub: Surf = (p, y) => {
  const [x, z] = path(p);
  return [(x * tubW(y)) / HALF, y, z + tubZ(y) * smooth(-1.0, -1.3, z)];
};
/** The hood's wall above it: leans in, most at the back. */
const hoodIn = (y: number) => clamp((y - 0.86) / 0.56);
const wallS: Surf = (p, y) => {
  const [x, z] = path(p), k = hoodIn(y), w = 0.0035 * Math.sin(p * 9 + y * 7) * Math.sin(y * 11 + p * 3) * Math.sin(k * Math.PI);
  const back = smooth(-0.75, TAIL, z);
  return [x * (1.008 - 0.03 * k + w), y, z - 0.006 * back + 0.105 * back * k ** 1.25 + w * back];
};

// ---- Roof of the hood: across t = -1..1, back along b = 0..1 to the last bow, 1..2 over the tail. ----
const BOW = -0.93, END = TAIL + 0.095;
const roofTop = curve([-0.93, 1.682], [-0.6, 1.706], [-0.1, 1.71], [0.3, 1.695], [0.52, 1.677], [0.64, 1.648], [0.7, 1.617], [0.73, 1.595]);
const hem = curve([-1.3, 1.4], [-0.78, 1.405], [-0.6, 1.455], [-0.45, 1.472], [0.2, 1.485], [0.6, 1.555]);
const roofW = curve([END, 0.588], [-0.9, 0.592], [-0.3, 0.6], [0.3, 0.594], [0.62, 0.566]);
const BOWS = [0.28, -0.12, -0.56, BOW];
const roof: Surf = (t, b) => {
  const a = (clamp(t, -1.02, 1.02) * Math.PI) / 2, s = Math.sin(a), c = Math.max(0, Math.cos(a)), e = 2 / 2.5;
  const xs = Math.sign(s) * Math.abs(s) ** e, cs = c ** e;
  let z: number, h = 1;
  if (b <= 1) z = lerp(cowl(clamp(t * 0.98, -1, 1), 1.6)[2] + 0.028, BOW, b);
  else {
    const q = ((b - 1) * Math.PI) / 2;
    z = BOW + (END - BOW) * Math.sin(q) ** 0.86;
    h = Math.max(0, Math.cos(q)) ** 0.8;
  }
  const r = 0.11, dz = clamp(END + r - z, 0, r), w = roofW(z) - r + Math.sqrt(r * r - dz * dz), y0 = hem(z);
  // The vinyl stands proud on each bow and sags between them.
  let sag = 0;
  for (const m of BOWS) sag = Math.max(sag, Math.exp(-(((z - m) / 0.07) ** 2)));
  const loose = (1 - sag) * (0.012 + 0.003 * Math.sin(xs * 14 + z * 9)) * smooth(0, 0.35, h) * smooth(0, 0.2, b) * (0.3 + 0.7 * cs);
  return [xs * w, y0 + (roofTop(Math.max(z, BOW)) - y0) * h * cs - loose, z];
};

/** Tyre and pressed-steel wheel, 4.00-8, outer face towards +x. */
function wheel8(R: number) {
  const b = new Bin(), rubber: P2[] = [], w = 0.054, rim = 0.108;
  for (const x of [-w, w]) {
    const s = Math.sign(x), side: P2[] = [[rim, s * 0.043], [rim + 0.012, s * 0.05], [rim + 0.05, s * 0.056], [R - 0.03, s * 0.054], [R - 0.014, s * 0.047], [R - 0.008, s * 0.04]];
    rubber.push(...(s < 0 ? side : []));
    if (s < 0) {
      // Crown with three grooves round it.
      for (const g of [-0.016, 0.016]) {
        const r = (q: number) => R - 0.006 * (q / 0.04) ** 2;
        rubber.push([r(g - 0.0035), g - 0.0035], [R - 0.009, g - 0.0025], [R - 0.009, g + 0.0025], [r(g + 0.0035), g + 0.0035]);
      }
    } else rubber.push(...side.reverse());
  }
  const lugs: THREE.BufferGeometry[] = [];
  for (let i = 0; i < 22; i++)
    for (const s of [1, -1]) {
      const a = ((i + (s > 0 ? 0 : 0.5)) / 22) * Math.PI * 2;
      lugs.push(place(new THREE.BoxGeometry(0.022, 0.01, 0.02), s * 0.043, Math.cos(a) * (R - 0.0135), Math.sin(a) * (R - 0.0135), a, 0, s * -0.12));
    }
  b.add(M.rubber, turned(rubber, [0, 0, 0], [1, 0, 0], 26), ...lugs);
  b.add(M.steel,
    turned([[rim - 0.002, -0.05], [rim + 0.006, -0.046], [rim - 0.006, -0.036], [rim - 0.012, 0], [rim - 0.012, 0.03], [rim - 0.004, 0.038], [rim + 0.008, 0.047], [rim + 0.006, 0.052], [rim - 0.004, 0.048], [rim - 0.014, 0.034], [rim - 0.018, 0.016], [0.074, 0.013], [0.066, 0.02], [0.046, 0.027], [0.03, 0.027]], [0, 0, 0], [1, 0, 0], 22));
  const bolts: THREE.BufferGeometry[] = [], holes: THREE.BufferGeometry[] = [];
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2, at = (r: number, x: number, t = 0): P3 => [x, Math.cos(a + t) * r, Math.sin(a + t) * r];
    bolts.push(turned([[0.0085, 0], [0.0085, 0.009], [0.005, 0.012], [0, 0.012]], at(0.047, 0.026), [1, 0, 0], 6), turned([[0.0055, 0], [0.0055, 0.006], [0, 0.007]], at(0.083, 0.013, 0.6), [1, 0, 0], 6));
    holes.push(place(new THREE.CircleGeometry(0.0085, 10).scale(1, 1.4, 1).rotateY(Math.PI / 2), 0.0155, Math.cos(a) * 0.081, Math.sin(a) * 0.081, a - Math.PI / 2 + Math.PI / 2));
  }
  b.add(M.dark, ...bolts, turned([[0.032, 0.024], [0.029, 0.036], [0.024, 0.05], [0.016, 0.055], [0, 0.056]], [0, 0, 0], [1, 0, 0], 12), turned([[0.0, -0.062], [0.085, -0.062], [0.09, -0.054], [0.092, -0.01], [0.06, 0.006]], [0, 0, 0], [1, 0, 0], 12));
  b.add(M.under, ...holes);
  return b;
}

/** Green pressings and the yellow upper cowl. */
function shell(paint: Bin) {
  const P = K.paint, WAIST = 1.052;
  // Cowl below the waist, outside and in.
  for (const [off, back] of [[0, false], [-0.013, true]] as const) paint.add(back ? K.press : P, patch(cowl, 1, back ? 18 : 38, back ? 5 : 13, (a, b) => [a * 2 - 1, lerp(0.255, WAIST, b)], off, back));
  // Above it: the frame round the windscreen.
  const outer = dense([[-1, WAIST], [1, WAIST], [1, 1.53], [0.78, 1.6], [-0.78, 1.6], [-1, 1.53]], 0.09), g = glassOutline();
  for (const [off, back] of [[0, false], [-0.013, true]] as const) paint.add(K.yellow, ring(cowl, 1, matching(g, outer, [0, 1.35]), outer, back ? 2 : 4, off, back));

  // ---- Tub. Columns along the wall with the opening's edge above and the wheel arch below. ----
  const archR = 0.292, bot = (z: number) => Math.max(0.335, Math.abs(z - RZ) < archR ? 0.225 + Math.sqrt(archR * archR - (z - RZ) ** 2) : 0);
  const edge = doorEdge();
  const cols: P3[] = [];
  edge.forEach(([z, y], i) => {
    const n = edge[i + 1];
    const k = n ? Math.max(1, Math.ceil(Math.abs(n[0] - z) / 0.09)) : 1;
    for (let j = 0; j < k; j++) cols.push([n ? lerp(z, n[0], j / k) : z, n ? lerp(y, n[1], j / k) : y, 0]);
  });
  for (let a = 0; a <= 20; a++) {
    const z = RZ + archR * Math.cos((a / 20) * Math.PI);
    cols.push([z, 0.86, 1]);
  }
  cols.sort((a, b) => b[0] - a[0] || b[1] - a[1]);
  const side = (sx: 1 | -1, off: number, back: boolean) => patch(tub, -1, cols.length - 1, back ? 2 : 4, (a, b) => {
    const [z, top] = cols[Math.round(a * (cols.length - 1))];
    return [pAt(z) * sx, lerp(bot(z), top, b)];
  }, off, back);
  for (const sx of [1, -1] as const) {
    paint.add(P, side(sx, 0, false));
    paint.add(K.press, side(sx, -0.012, true));
  }
  const pEnd = pAt(-1.2), across = [pEnd, ...[0, 1, 2, 3, 4, 5, 6].map((i) => FLAT + ARC * (1 - i / 6)), FLAT * 0.6, FLAT * 0.2], cuts = [...across.map((q) => -q), ...across.slice().reverse()];
  for (const [off, back] of [[0, false], [-0.012, true]] as const) paint.add(back ? K.press : P, patch(tub, -1, cuts.length - 1, back ? 2 : 5, (a, b) => [cuts[Math.round(a * (cuts.length - 1))], lerp(0.335, 0.86, b ** 1.6)], off, back));
  // Rolled edge of the door opening and the post ahead of it.
  for (const sx of [1, -1]) paint.add(K.press, pipe(trace(tub, -1, edge.map(([z, y]): P2 => [pAt(z) * sx, y]), -0.006), 0.009, { straight: true, radial: 6 }));
  // Post between driver and passenger, and the step box in front of it.
  paint.add(K.press, ...both(
    patch(tub, -1, 3, 8, (a, b) => [pAt(lerp(0.0, -0.1, a)), lerp(0.335, 0.86, b)]), patch(tub, -1, 6, 6, (a, b) => [pAt(lerp(0.13, 0.0, a)), lerp(0.335, 0.6, b)]),
    roundBox(0.24, 0.262, 0.135, 0.012, 0.478, 0.466, 0.062), roundBox(0.07, 0.52, 0.1, 0.01, 0.558, 0.6, -0.05), roundBox(0.03, 0.03, 0.12, 0.01, 0.585, 0.855, -0.05),
    // Pressed panels on the step box.
    ridge(tub, -1, (t) => [pAt(lerp(0.115, 0.015, t)), 0.545], 0.012, 0.004, 5), ridge(tub, -1, (t) => [pAt(lerp(0.115, 0.015, t)), 0.49], 0.012, 0.004, 5), ridge(tub, -1, (t) => [pAt(lerp(0.115, 0.015, t)), 0.435], 0.012, 0.004, 5),
  ));
  // Bulkhead behind the driver, with its pressed panels.
  paint.add(P, roundBox(1.1, 0.54, 0.03, 0.01, 0, 0.6, -0.055));
  const front: Surf = (x, y) => [x, y, -0.04];
  for (const x of [-0.33, 0, 0.33]) paint.add(K.press, raised(front, 1, rounded([[x - 0.14, 0.68, 0.02], [x + 0.14, 0.68, 0.02], [x + 0.11, 0.83, 0.02], [x - 0.11, 0.83, 0.02]], 3), 0.008, 0.007, 1));
  const behind: Surf = (x, y) => [x, y, -0.07];
  for (const x of [-0.27, 0.27]) paint.add(K.press, raised(behind, -1, rrect(x - 0.2, 0.46, x + 0.2, 0.8, 0.04, 4), 0.008, 0.007, 1));

  // Swage lines: along the flank behind the door and round the corners.
  for (const [y, z0] of [[0.79, -0.67], [0.7, -0.65], [0.61, -0.63], [0.53, -0.57]] as const)
    for (const sx of [1, -1]) paint.add(K.press, ridge(tub, -1, (t) => [sx * lerp(pAt(z0), y < 0.56 ? pAt(-0.69) : 0.54, t), y], 0.016, 0.005, y < 0.56 ? 4 : 12));

  // ---- Tail: engine door with its louvres, hinges and lip. ----
  const door = rrect(-0.315, 0.455, 0.315, 0.825, 0.018, 4);
  paint.add(K.press, raised(tub, -1, dense(door, 0.1), 0.007, 0.006, 3));
  const doorS: Surf = (p, y) => {
    const q = tub(p, y);
    return [q[0], q[1], q[2] - 0.007];
  };
  for (const sx of [1, -1]) for (const y of [0.775, 0.745, 0.715, 0.685, 0.6, 0.57, 0.54, 0.51]) paint.add(K.press, ridge(doorS, -1, (t) => [sx * lerp(0.05, 0.255, t), y], 0.022, 0.011, 4));
  for (const y of [0.52, 0.765]) paint.add(K.press, roundBox(0.05, 0.026, 0.016, 0.006, 0.335, y, TAIL - 0.012));
  // Bumper: a pressed bar wrapped round the tail.
  const bump: P3[] = [];
  for (let i = 0; i <= 20; i++) {
    const p = lerp(-0.83, 0.83, i / 20), n = normalOf(tub, p, 0.385, -1), q = tub(p, 0.385), k = 0.02 * Math.min(1, (0.83 - Math.abs(p)) / 0.05 + 0.3);
    bump.push([q[0] + n[0] * k, 0.383, q[2] + n[2] * k]);
  }
  paint.add(K.press, pipe(bump, 0.03, { straight: true, radial: 8, section: [0.75, 1.25], up: [0, 1, 0] }), ...[-1, 1].map((s) => pipe(bump.map(([x, y, z]): P3 => [x * 1.022, y + s * 0.018, z + (z < -1.2 ? -0.0215 : -0.004)]), 0.006, { straight: true, radial: 5 })));

  // ---- Rear mudguards: a pressed hoop standing out from the flank over each wheel. ----
  const guard: Surf = (a, s) => {
    const q = clamp(s, 0, 1.4), th = Math.min(q, 1) * (Math.PI / 2), x = 0.592 + 0.056 * Math.sin(th), r = 0.352 - 0.052 * (1 - Math.cos(th)) - Math.max(0, q - 1) * 0.09;
    const flare = 0.018 * Math.max(0, Math.abs(Math.cos(a)) - 0.55);
    return [x, 0.215 + r * Math.sin(a), RZ + (r + flare) * Math.cos(a)];
  };
  paint.add(K.press, ...both(patch(guard, -1, 18, 6, (a, b) => [lerp(0.2, Math.PI - 0.2, a), b * 1.35]), patch(guard, -1, 14, 3, (a, b) => [lerp(0.2, Math.PI - 0.2, a), b * 1.35], -0.006, true)));

  // Sills below the driver's floor: from the foot of the cowl back to the step box.
  paint.add(K.press, ...both(pipe([[0.43, 0.268, 0.56], [0.5, 0.262, 0.46], [0.525, 0.268, 0.3], [0.54, 0.31, 0.1]], 0.02, { radial: 8, section: [1.7, 0.8], up: [0, 1, 0] })));
  // Shelf behind the cowl, under the handlebar, with a rolled front edge.
  const shelf: P2[] = [];
  for (let i = 0; i <= 16; i++) {
    const q = cowl(lerp(-0.99, 0.99, i / 16), 0.96);
    shelf.push([q[0] * 0.975, q[2] - 0.014]);
  }
  const lip: P2[] = [];
  for (let i = 0; i <= 12; i++) lip.push([lerp(0.585, -0.585, i / 12), 0.545 + 0.085 * Math.cos(((i / 12) * 2 - 1) * Math.PI * 0.5) ** 2]);
  paint.add(K.press, plan([...shelf, ...lip], 0.945, 0.957), pipe(lip.map(([x, z]): P3 => [x, 0.944, z]), 0.013, { radial: 8 }));
}

/** The door opening's edge on the flank, from the top of the front post round the sill to the back corner of the quarter. */
const doorEdge = () => rounded([[-0.1, 0.86, 0], [-0.1, 0.425, 0.13], [-0.5, 0.425, 0.17], [-0.605, 0.86, 0.1], [-1.2, 0.86, 0]], 7);

/** Windscreen outline in cowl coordinates. */
const glassOutline = () => dense(rounded([[-0.6, 1.172, 0.085], [0, 1.15, 0.6], [0.6, 1.172, 0.085], [0.605, 1.53, 0.09], [0, 1.548, 0.6], [-0.605, 1.53, 0.09]], 5).map(([x, y]): P2 => [x * 1.32, y]), 0.09);

/** A flat plate in plan from [x, z] points, between two heights. */
function plan(o: P2[], y0: number, y1: number) {
  const s = new THREE.Shape(o.map(([x, z]) => new THREE.Vector2(x, z)));
  return new THREE.ExtrudeGeometry(s, { depth: y1 - y0, bevelEnabled: false }).rotateX(Math.PI / 2).translate(0, y1, 0);
}

/** Everything but the driver: the body, what moves with the front wheel, what only turns, and a wheel. Built once, copied per auto. */
function parts(R: number) {
  const B = new Bin(), ind = (sx: number) => (sx > 0 ? K.indL : K.indR);
  shell(B);
  // ---- Cowl: waist beading, rubber door edges, windscreen in its seal, wiper. ----
  const row = (y: number, u0: number, u1: number, n: number) => Array.from({ length: n + 1 }, (_, i): P2 => [lerp(u0, u1, i / n), y]);
  B.add(M.black, pipe(trace(cowl, 1, row(1.052, -1, 1, 36), 0.001), 0.0085, { straight: true, radial: 5 }));
  const ends = Array.from({ length: 16 }, (_, i): P2 => [1, lerp(0.262, 1.535, i / 15)]);
  B.add(M.rubber, ...both(pipe(trace(cowl, 1, ends, -0.006), 0.012, { straight: true, radial: 6 })));
  const screen = glassOutline();
  B.add(K.glass, fill(cowl, 1, screen, 5, 0.001, [0, 1.35]));
  B.add(M.rubber, pipe(trace(cowl, 1, screen, 0.002), 0.0145, { closed: true, seg: Math.round(screen.length * 1.2), radial: 5, section: [1, 0.75] }));
  // Wiper: spindle at the foot of the glass, arm and blade lying on it.
  const wa = trace(face, 1, [[0.03, 1.118], [0.03, 1.118]], 0.012)[0], onGlass = (x: number, y: number, k: number) => trace(face, 1, [[x, y]], k)[0];
  B.add(M.black, turned([[0.014, -0.012], [0.014, 0.006], [0.009, 0.014], [0, 0.015]], wa, [0, 0.3, 1], 12), pipe([wa, onGlass(-0.02, 1.18, 0.026), onGlass(-0.16, 1.305, 0.02)], 0.0045, { seg: 8, radial: 6 }));
  B.add(M.rubber, pipe(trace(face, 1, Array.from({ length: 9 }, (_, i): P2 => [lerp(-0.06, -0.26, i / 8), lerp(1.2, 1.41, i / 8)]), 0.01), 0.006, { straight: true, radial: 5, section: [0.7, 1.4] }));
  // Permit stickers inside the glass, and small chrome fixings on the pillars.
  B.add(M.green, fill(cowl, 1, dense([[0.44, 1.215], [0.5, 1.215], [0.5, 1.265], [0.44, 1.265]], 0.03), 1, 0.003));
  B.add(K.chrome, ...both(ball(0.012, 0.012, 0.012, 0.598, 1.17, 0.545, 7, 5), ball(0.012, 0.012, 0.012, 0.605, 0.93, 0.545, 7, 5), ball(0.011, 0.011, 0.011, 0.562, 1.5, 0.52, 7, 5)));

  // ---- Lamp mask: black moulding across the nose, with the two round lamps and a tail down the middle. ----
  const half: [number, number, number][] = [[0.13, 1.012, 0.03], [0.2, 0.985, 0.05], [0.525, 1.008, 0.035], [0.54, 0.8, 0.045], [0.3, 0.752, 0.09], [0.185, 0.69, 0.09], [0.14, 0.47, 0.03]];
  const mask = dense(rounded([...half, ...half.slice().reverse().map(([x, y, r]): [number, number, number] => [-x, y, r])], 6), 0.05), mid: P2 = [0, 0.845];
  B.add(M.plastic, raised(face, 1, mask, 0.024, 0.014, 3, mid));
  // Raised centre with a blank badge and three slots.
  const centre = dense(rounded([[-0.118, 1.0, 0.03], [0.118, 1.0, 0.03], [0.128, 0.9, 0.05], [0.088, 0.66, 0.04], [0.078, 0.5, 0.02], [-0.078, 0.5, 0.02], [-0.088, 0.66, 0.04], [-0.128, 0.9, 0.05]], 5), 0.05);
  const out = (k: number): Surf => (x, y) => {
    const p = face(x, y), n = normalOf(face, x, y, 1);
    return [p[0] + n[0] * k, p[1] + n[1] * k, p[2] + n[2] * k];
  };
  const mk = out(0.024), mc = out(0.038);
  B.add(M.plastic, raised(mk, 1, centre, 0.014, 0.012, 3));
  B.add(K.chrome, raised(mc, 1, rounded([[-0.034, 0.895, 0.012], [0.034, 0.895, 0.012], [0.026, 0.835, 0.012], [-0.026, 0.835, 0.012]], 4), 0.004, 0.003, 1));
  B.add(M.black, raised(mc, 1, rounded([[-0.029, 0.89, 0.01], [0.029, 0.89, 0.01], [0.022, 0.84, 0.01], [-0.022, 0.84, 0.01]], 4), 0.0055, 0.002, 1));
  B.add(M.under, ...[0.755, 0.735, 0.715].map((y, i) => ridge(mc, 1, (t) => [lerp(-0.05 + i * 0.004, 0.05 - i * 0.004, t), y], 0.009, 0.0025, 6)));
  const LX = 0.272, LY = 0.888, LZ = face(LX - 0.07, LY)[2] + 0.024 + 0.0165;
  for (const sx of [1, -1]) {
    const at: P3 = [sx * LX, LY, LZ], fwd: P3 = [0, 0, 1];
    const pod = turned([[0.128, -0.13], [0.112, -0.055], [0.096, -0.014], [0.087, 0.003], [0.083, 0.006], [0.077, 0.004]], at, fwd, 28), pp = pod.attributes.position;
    for (let i = 0; i < pp.count; i++) pp.setZ(i, Math.max(pp.getZ(i), face(pp.getX(i), pp.getY(i))[2] - 0.006));
    B.add(M.plastic, pod);
    B.add(K.chrome, turned([[0.078, 0.0], [0.0775, 0.008], [0.073, 0.0095], [0.07, 0.003], [0.062, -0.018], [0.04, -0.036], [0.022, -0.042]], at, fwd, 28));
    B.add(K.head, turned([[0.024, -0.041], [0.016, -0.022], [0.008, -0.013], [0, -0.011]], at, fwd, 16), turned([[0.0685, 0.0025], [0.0, 0.0028]], [at[0], at[1], at[2] - 0.016], fwd, 24));
    B.add(K.glass, turned([[0.0715, 0.004], [0.055, 0.0125], [0.03, 0.017], [0, 0.0185]], at, fwd, 24));
    // Screws at the wing's end, indicator above the waist.
    B.add(M.dark, ...[0.95, 0.86].map((y) => turned([[0.008, 0], [0.008, 0.003], [0, 0.004]], mk(sx * 0.505, y), normalOf(face, sx * 0.505, y, 1), 8)));
    const box = (x0: number, x1: number, y0: number, y1: number, r: number) => dense(rrect(x0, y0, x1, y1, r, 3), 0.06).map(([x, y]): P2 => [sx * x, y]);
    B.add(M.black, raised(face, 1, box(0.315, 0.505, 1.082, 1.138, 0.014), 0.012, 0.005, 3));
    B.add(ind(sx), raised(face, 1, box(0.378, 0.5, 1.087, 1.133, 0.008), 0.02, 0.006, 3));
    B.add(K.reverse, raised(face, 1, box(0.32, 0.375, 1.087, 1.133, 0.008), 0.02, 0.006, 2));
    // CNG diamond on the flank of the cowl (no lettering).
    const dia = (k: number) => dense([[0.445 - k, 0.6], [0.445, 0.6 - k * 1.05], [0.445 + k, 0.6], [0.445, 0.6 + k * 1.05]], 0.015).map(([x, y]): P2 => [sx * x, y]);
    B.add(M.sticker, fill(face, 1, dia(0.048), 3, 0.0015));
    B.add(M.green, ring(face, 1, dia(0.037), dia(0.042), 1, 0.0022), fill(face, 1, rrect(sx * 0.445 - 0.018, 0.594, sx * 0.445 + 0.018, 0.606, 0.004, 2), 1, 0.0022));
  }
  // Number plate on the nose, over the mask.
  const ny = 1.055, nz = face(0, ny)[2];
  B.add(K.plate, new THREE.PlaneGeometry(0.2, 0.125).translate(0, ny, nz + 0.047));
  B.add(M.black, roundBox(0.208, 0.133, 0.008, 0.004, 0, ny, nz + 0.0415), rod([0, ny, nz], [0, ny, nz + 0.04], 0.02));

  // ---- Floors, mats, underside. ----
  const foot: P2[] = [];
  for (let i = 0; i <= 18; i++) {
    const q = cowl(lerp(-1, 1, i / 18), 0.275);
    foot.push([q[0] * 0.98, q[2] - 0.01]);
  }
  B.add(M.under, plan([...foot, [0.5, 0.12], [0.5, -0.06], [-0.5, -0.06], [-0.5, 0.12]], 0.262, 0.29), roundBox(1.13, 0.03, 0.62, 0.01, 0, 0.345, -0.36), roundBox(1.1, 0.03, 0.62, 0.01, 0, 0.5, -0.99));
  B.add(M.mat, roundBox(0.86, 0.01, 0.5, 0.004, 0, 0.297, 0.3), roundBox(1.12, 0.01, 0.55, 0.004, 0, 0.366, -0.35));
  for (let i = 0; i < 14; i++) B.add(M.rubber, new THREE.BoxGeometry(0.8, 0.005, 0.012).translate(0, 0.304, 0.1 + i * 0.034), new THREE.BoxGeometry(1.06, 0.005, 0.012).translate(0, 0.373, -0.12 - i * 0.034));
  B.add(M.under, ...both(roundBox(0.06, 0.07, 1.5, 0.01, 0.3, 0.3, -0.45)), roundBox(0.9, 0.05, 0.06, 0.01, 0, 0.29, -0.1), roundBox(0.9, 0.05, 0.06, 0.01, 0, 0.29, -0.62));
  // Engine, gearbox, trailing arms, driveshafts, silencer across the tail.
  B.add(M.cast, roundBox(0.3, 0.22, 0.34, 0.04, 0.02, 0.3, -1.0), turned([[0.0, -0.1], [0.11, -0.1], [0.12, -0.08], [0.12, 0.08], [0.11, 0.1], [0, 0.1]], [0.04, 0.32, -0.88], [1, 0, 0], 20), roundBox(0.14, 0.13, 0.2, 0.02, -0.12, 0.36, -0.86));
  B.add(M.under, ...both(pipe([[0.32, 0.3, -0.62], [0.42, 0.25, -0.78], [0.5, R, RZ]], 0.028, { radial: 8 }), rod([0.16, 0.29, RZ], [0.5, R, RZ], 0.014), rod([0.46, 0.24, -0.93], [0.44, 0.46, -0.9], 0.02)));
  B.add(M.dark, ...both(coil([0.46, 0.25, -0.93], [0.44, 0.45, -0.9], 0.036, 0.007, 3)));
  B.add(M.rust, turned([[0.0, -0.2], [0.045, -0.2], [0.056, -0.185], [0.056, 0.185], [0.045, 0.2], [0, 0.2]], [-0.03, 0.262, -1.245], [1, 0, 0], 18), pipe([[0.17, 0.262, -1.245], [0.215, 0.262, -1.25], [0.235, 0.25, -1.285], [0.24, 0.243, -1.35]], 0.014, { radial: 9 }));
  B.add(M.under, turned([[0.013, 0], [0, 0.001]], [0.24, 0.243, -1.35], [0, -0.1, -1], 10));
  B.add(M.rubber, ...both(place(new THREE.BoxGeometry(0.17, 0.2, 0.008), 0.55, 0.265, -1.262, 0.08)));
  for (let i = 0; i < 5; i++) B.add(M.rubber, ...both(place(new THREE.BoxGeometry(0.008, 0.18, 0.006), 0.49 + i * 0.03, 0.262, -1.268, 0.08)));

  // ---- Driver's seat on its plastic tub, backrest on a tube frame, rails to the passengers. ----
  const sq = (y: number, rx: number, rz: number, z = 0.235) => ({ c: [0, y, z] as P3, rx, ry: rz, n: 5 });
  B.add(M.plastic, hull([sq(0.29, 0.2, 0.155), sq(0.31, 0.208, 0.162), sq(0.45, 0.218, 0.172), sq(0.565, 0.228, 0.18), sq(0.575, 0.22, 0.172)], 28, 2));
  const tubS: Surf = (x, y) => [x, y, 0.4 + (y - 0.31) * 0.05];
  for (const x of [-0.1, 0, 0.1]) B.add(M.plastic, ridge(tubS, 1, (t) => [x, lerp(0.34, 0.53, t)], 0.05, 0.007, 6));
  B.add(M.vinyl, cushion(0.47, 0.1, 0.4, 0.035, 0.018).translate(0, 0.625, 0.235));
  B.add(M.piping, pipe(rrect(-0.226, 0.045, 0.226, 0.425, 0.04, 4).map(([x, z]): P3 => [x, 0.655, z]), 0.004, { closed: true, seg: 32, radial: 4 }));
  B.add(M.vinyl, place(cushion(0.4, 0.075, 0.25, 0.032, 0.014), 0, 1.03, -0.01, Math.PI / 2 - 0.12));
  B.add(M.black, ...both(pipe([[0.14, 0.86, -0.055], [0.14, 0.93, -0.065], [0.13, 1.03, -0.062]], 0.01, { radial: 7 })));
  const POST = -0.055;
  B.add(K.chrome, rod([-0.565, 1.02, POST], [0.565, 1.02, POST], 0.0115), rod([-0.57, 1.2, POST], [0.57, 1.2, POST], 0.0115));
  B.add(M.black, ...both(rod([0.572, 0.86, POST], [0.578, 1.5, POST], 0.013), rod([0.588, 0.86, -0.612], [0.582, 1.44, -0.612], 0.012)));
  B.add(K.chrome, ...both(turned([[0.016, -0.03], [0.0185, -0.02], [0.0185, 0.02], [0.016, 0.03]], [0.573, 0.98, POST], [0, 1, 0], 12)));

  // ---- Passenger bench, backrest with stitched channels, side lining. ----
  B.add(M.vinyl, cushion(1.13, 0.13, 0.5, 0.045, 0.02).translate(0, 0.665, -0.87), roundBox(1.12, 0.24, 0.02, 0.008, 0, 0.49, -0.655), place(cushion(1.12, 0.09, 0.56, 0.035, 0.012), 0, 0.99, -1.155, Math.PI / 2 - 0.2));
  B.add(M.piping, pipe([[-0.53, 0.71, -0.628], [0, 0.72, -0.628], [0.53, 0.71, -0.628]], 0.004, { radial: 5 }));
  for (let i = -4; i <= 4; i++) B.add(M.black, rod([i * 0.115, 0.76, -1.066], [i * 0.115, 1.225, -1.158], 0.005, 5));
  B.add(M.vinyl, ...both(patch(wallS, -1, 6, 6, (a, b) => [lerp(pAt(-0.63), FLAT + ARC * 0.5, a), lerp(0.86, 1.34, b)], -0.014, true)).slice(0, 0));

  // ---- Fare meter on the left post. ----
  B.add(M.plastic, roundBox(0.13, 0.15, 0.085, 0.012, 0.47, 1.15, 0.0), roundBox(0.06, 0.13, 0.05, 0.01, 0.47, 1.03, -0.02), roundBox(0.02, 0.025, 0.08, 0.006, 0.47, 1.215, 0.055));
  B.add(M.dial, roundBox(0.092, 0.042, 0.004, 0.002, 0.47, 1.165, 0.0435));
  B.add(M.red, roundBox(0.084, 0.022, 0.003, 0.001, 0.47, 1.172, 0.0455), roundBox(0.022, 0.012, 0.006, 0.003, 0.5, 1.105, 0.043));
  B.add(M.black, pipe([[0.47, 0.98, -0.02], [0.46, 0.9, 0.02], [0.4, 0.78, -0.02], [0.41, 0.66, 0.0]], 0.005, { radial: 5 }));

  // ---- Mirrors: round, on arms from the cowl's top corners. ----
  for (const sx of [1, -1]) {
    B.add(M.black, pipe([[sx * 0.572, 1.4, 0.535], [sx * 0.62, 1.405, 0.56], [sx * 0.662, 1.43, 0.575], [sx * 0.668, 1.47, 0.575]], 0.007, { radial: 7 }));
    const at: P3 = [sx * 0.672, 1.5, 0.565], d: P3 = [-sx * 0.22, 0, -1];
    B.add(M.black, turned([[0.0, -0.032], [0.03, -0.028], [0.055, -0.014], [0.064, 0], [0.061, 0.004], [0.057, 0.002]], at, d, 20));
    B.add(K.mirror, turned([[0.058, 0.002], [0, 0.004]], at, d, 24));
  }

  // ---- Hood: roof, walls with rear and side windows, bows, piping, press studs. ----
  B.add(M.hood, patch(roof, 1, 26, 28, (a, b) => [a * 2 - 1, b]), patch(roof, 1, 26, 8, (a, b) => [a * 2 - 1, 1 + b]));
  // Header between the top of the cowl and the hood's front edge.
  const head: Surf = (t, b) => {
    const c = cowl(t * 0.985, 1.597), h = roof(t, 0.03);
    return [lerp(c[0], h[0], b), lerp(c[1], h[1] - 0.004, b), lerp(c[2] - 0.002, h[2], b)];
  };
  B.add(K.yellow, patch(head, 1, 22, 1, (a, b) => [(a * 2 - 1) * 0.8, b]));
  const pf = pAt(-0.6), pc = FLAT + ARC, Y0 = 0.852, Y1 = 1.425;
  const rear = rrect(-0.255, 1.04, 0.255, 1.275, 0.06, 6), rearOut = dense([[-FLAT, Y0], [FLAT, Y0], [FLAT, Y1], [-FLAT, Y1]], 0.07);
  const sideW = rounded([[pAt(-0.69), 0.975, 0.03], [pAt(-1.03), 0.955, 0.07], [pAt(-0.945), 1.22, 0.12], [pAt(-0.8), 1.345, 0.07], [pAt(-0.69), 1.345, 0.03]], 5), sideOut = dense([[pf, Y0], [pc, Y0], [pc, Y1], [pf, Y1]], 0.07);
  B.add(M.hood, ring(wallS, -1, matching(rear, rearOut), rearOut, 3), ...both(ring(wallS, -1, matching(sideW, sideOut), sideOut, 3), patch(wallS, -1, 8, 8, (a, b) => [lerp(FLAT, pc, a), lerp(Y0, Y1, b)])));
  B.add(K.glass, fill(wallS, -1, matching(rear, rearOut), 1), ...both(fill(wallS, -1, matching(sideW, sideOut), 1)));
  const loop = (o: P2[], k: number) => {
    const c: P2 = [o.reduce((a, q) => a + q[0], 0) / o.length, o.reduce((a, q) => a + q[1], 0) / o.length];
    return o.map(([u, v]): P2 => [u + Math.sign(u - c[0]) * k * Math.min(1, Math.abs(u - c[0]) * 12), v + Math.sign(v - c[1]) * k * Math.min(1, Math.abs(v - c[1]) * 12)]);
  };
  const hoop = (o: P2[], r: number, off: number) => pipe(trace(wallS, -1, o, off), r, { closed: true, seg: o.length, radial: 4 });
  B.add(M.black, hoop(rear, 0.0055, 0), ...both(hoop(sideW, 0.0055, 0)));
  B.add(M.seam, hoop(loop(rear, 0.034), 0.003, 0.0005), ...both(hoop(loop(sideW, 0.022), 0.003, 0.0005)));
  // Piping along the hems, corner seams, and over each bow.
  const wallRow = (y: number, a: number, b: number, n: number) => trace(wallS, -1, Array.from({ length: n + 1 }, (_, i): P2 => [lerp(a, b, i / n), y]), 0.002);
  B.add(M.piping, pipe(wallRow(Y0 + 0.004, pf, -pf, 44), 0.0055, { straight: true, radial: 4 }));
  B.add(M.seam, ...both(pipe(trace(wallS, -1, Array.from({ length: 9 }, (_, i): P2 => [FLAT + ARC * 0.35, lerp(Y0, Y1, i / 8)]), 0.001), 0.0035, { straight: true, radial: 5 })));
  B.add(M.piping, ...both(pipe(trace(wallS, -1, Array.from({ length: 9 }, (_, i): P2 => [pf, lerp(Y0, Y1 + 0.02, i / 8)]), 0), 0.007, { straight: true, radial: 6 })));
  const rim: P2[] = [...Array.from({ length: 27 }, (_, i): P2 => [1, i / 26]), ...Array.from({ length: 12 }, (_, i): P2 => [1, 1 + (i + 1) / 12])];
  const edgeL = trace(roof, 1, rim, 0).map(([x, y, z]): P3 => [x, y, z]), tail = trace(roof, 1, Array.from({ length: 13 }, (_, i): P2 => [lerp(1, -1, i / 12), 2]), 0);
  B.add(M.piping, ...both(pipe(edgeL, 0.0065, { straight: true, radial: 5 })), pipe(tail.map(([x, , z]): P3 => [x, hem(z), z]), 0.0065, { straight: true, radial: 5 }));
  const front = Array.from({ length: 29 }, (_, i): P2 => [i / 14 - 1, 0]);
  B.add(M.piping, pipe(trace(roof, 1, front, 0.0), 0.008, { straight: true, radial: 5 }));
  for (const m of [-0.56, BOW]) {
    const b = m === BOW ? 1 : (cowl(0, 1.6)[2] + 0.028 - m) / (cowl(0, 1.6)[2] + 0.028 - BOW);
    B.add(M.seam, pipe(trace(roof, 1, Array.from({ length: 25 }, (_, i): P2 => [i / 12 - 1, b]), 0.001), 0.0035, { straight: true, radial: 4 }));
  }
  for (const m of BOWS) {
    const b = (cowl(0, 1.6)[2] + 0.028 - m) / (cowl(0, 1.6)[2] + 0.028 - BOW);
    B.add(M.black, pipe(trace(roof, 1, Array.from({ length: 15 }, (_, i): P2 => [(i / 7 - 1) * 0.97, b]), -0.014), 0.009, { straight: true, radial: 5 }));
  }
  for (const t of [-0.5, 0.5]) B.add(M.black, pipe(trace(roof, 1, Array.from({ length: 9 }, (_, i): P2 => [t, lerp(0.09, 1, i / 8)]), -0.018), 0.007, { straight: true, radial: 5 }));
  B.add(M.black, ...both(pipe(edgeL.slice(5, 20).map(([x, y, z]): P3 => [x - 0.016, y + 0.012, z]), 0.01, { straight: true, radial: 6 })));
  // Valance at the front: the vinyl folds down over the yellow header.
  B.add(K.chrome, ...Array.from({ length: 13 }, (_, i) => {
    const p = lerp(-pf + 0.05, pf - 0.05, i / 12), q = wallS(p, Y0 + 0.022), n = normalOf(wallS, p, Y0 + 0.022, -1);
    return turned([[0.0075, 0], [0.0065, 0.003], [0, 0.0045]], q, n, 8);
  }));

  // ---- Tail: lamp clusters, hinges, latch, plate, reflectors, stickers. ----
  for (const sx of [1, -1]) {
    const q = (y0: number, y1: number, k = 0): P2[] => dense(rrect(0.372 - k, y0 - k, 0.462 + k, y1 + k, 0.01, 3), 0.05).map(([p, y]): P2 => [sx * p, y]);
    // One red lens block with amber and clear windows let into it, on a black gasket.
    B.add(M.black, raised(tub, -1, q(0.53, 0.775, 0.006), 0.01, 0.005, 1));
    B.add(K.tail, raised(tub, -1, q(0.532, 0.773), 0.036, 0.014, 2));
    B.add(ind(sx), raised(tub, -1, q(0.674, 0.734, -0.007), 0.039, 0.004, 1));
    B.add(K.reverse, raised(tub, -1, q(0.61, 0.671, -0.007), 0.039, 0.004, 1));
  }
  const gap = pipe(trace(tub, -1, dense(rrect(-0.322, 0.448, 0.322, 0.832, 0.02, 4), 0.1), 0.0), 0.0035, { closed: true, seg: 44, radial: 3 });
  B.add(M.black, gap, roundBox(0.034, 0.034, 0.01, 0.005, -0.27, 0.642, TAIL - 0.012));
  B.add(K.chrome, turned([[0.011, 0], [0.011, 0.012], [0.008, 0.016], [0, 0.017]], [-0.27, 0.642, TAIL - 0.015], [0, 0, -1], 12), ...[-0.42, 0, 0.42].map((x) => turned([[0.012, 0], [0.012, 0.004], [0.007, 0.009], [0, 0.01]], [x, 0.386, TAIL - 0.042], [0, 0, -1], 12)));
  B.add(M.steel, raised((p, y) => [p, y, TAIL - 0.007], -1, rrect(-0.034, 0.625, 0.034, 0.662, 0.008, 3), 0.004, 0.003, 1));
  B.add(K.plate, new THREE.PlaneGeometry(0.17, 0.106).rotateY(Math.PI).translate(-0.415, 0.472, TAIL - 0.0185));
  B.add(M.black, roundBox(0.178, 0.114, 0.008, 0.004, -0.415, 0.472, TAIL - 0.013));
  B.add(M.red, ...both(roundBox(0.05, 0.022, 0.008, 0.004, 0.3, 0.386, TAIL - 0.041)));
  const dia = (k: number) => dense([[-1, 0], [0, -1], [1, 0], [0, 1]], 0.5).map(([x, y]): P2 => [0.42 + x * k, 0.475 + y * k]);
  B.add(M.sticker, fill(tub, -1, dia(0.046), 2, 0.0035));
  B.add(M.green, ring(tub, -1, dia(0.035), dia(0.04), 1, 0.0045), fill(tub, -1, rrect(0.402, 0.469, 0.438, 0.481, 0.004, 2), 1, 0.0045));

  // ---- Front wheel, fork and handlebar: turn together about the raked steering column. ----
  const F = new Bin(), H = new Bin();
  const fg: Surf = (a, s) => {
    const q = Math.abs(s), w = guardW((a * 180) / Math.PI), r = 0.297 + 0.012 * smooth(1.2, 0.5, a) - 0.058 * q ** 2.7;
    return [w * Math.sign(s) * q ** 0.92, R + r * Math.sin(a), FZ + r * Math.cos(a)];
  };
  const g0 = (26 * Math.PI) / 180, g1 = (147 * Math.PI) / 180;
  // (Closer rows at the beak, where the edge curves in.)
  const swing = (t: number) => lerp(g0, g1, t ** 1.5);
  const guard = patch(fg, -1, 22, 12, (a, b) => [swing(a), b * 2 - 1]);
  F.add(K.paint, guard, pipe([...Array.from({ length: 23 }, (_, i) => fg(swing(1 - i / 22), 1)), ...Array.from({ length: 6 }, (_, i) => fg(g0, 1 - (i + 1) / 3.5)), ...Array.from({ length: 22 }, (_, i) => fg(swing((i + 1) / 22), -1))], 0.0055, { straight: true, radial: 5 }));
  F.add(M.under, patch(fg, -1, 12, 4, (a, b) => [swing(a), b * 2 - 1], -0.005, true));
  const fz = FZ + 0.29 * Math.cos(g1), fy = R + 0.29 * Math.sin(g1);
  F.add(M.rubber, place(roundBox(0.245, 0.21, 0.007, 0.003, 0, 0, 0), 0, fy - 0.085, fz - 0.012, 0.21), ...[-0.08, -0.04, 0, 0.04, 0.08].map((x) => place(new THREE.BoxGeometry(0.008, 0.18, 0.012), x, fy - 0.09, fz - 0.012, 0.21)));
  // One-sided fork: the stem crosses over the tyre and runs down the right, a trailing link, spring and damper.
  F.add(M.black, pipe([[0, 0.66, 0.79], [0, 0.545, 0.846], [-0.035, 0.525, 0.88], [-0.09, 0.49, 0.93], [-0.104, 0.4, 1.02], [-0.104, 0.28, 1.1]], (t) => 0.024 - t * 0.004, { seg: 18, radial: 10 }), rod([-0.104, 0.255, 1.105], [-0.104, 0.195, 0.93], 0.017), turned([[0.024, -0.02], [0.024, 0.02], [0, 0.02]], [-0.104, 0.255, 1.105], [-1, 0, 0], 14), rod([-0.135, R, FZ], [-0.05, R, FZ], 0.013), rod([-0.104, 0.2, 0.935], [-0.1, 0.45, 0.905], 0.0125));
  F.add(M.steel, coil([-0.104, 0.215, 0.933], [-0.1, 0.4, 0.911], 0.028, 0.0055, 5), turned([[0.018, -0.006], [0.018, 0.006], [0.01, 0.014], [0, 0.014]], [-0.135, R, FZ], [-1, 0, 0], 6));
  F.add(M.rubber, pipe([[-0.07, 0.24, 0.98], [-0.13, 0.3, 0.93], [-0.12, 0.42, 0.87], [-0.05, 0.52, 0.83]], 0.0045, { radial: 5 }));

  // Handlebar: painted casting with the speedometer, grips, levers, switches, column down to the fork.
  H.add(K.paint, hull([{ c: [-0.15, BY, BZ], x: [0, 1, 0], y: [0, 0, 1], rx: 0.019, ry: 0.019 }, { c: [-0.1, BY + 0.002, BZ + 0.004], x: [0, 1, 0], y: [0, 0, 1], rx: 0.026, ry: 0.028 }, { c: [-0.05, BY + 0.01, BZ + 0.012], x: [0, 1, 0], y: [0, 0, 1], rx: 0.045, ry: 0.046, n: 2.6 }, { c: [0.05, BY + 0.01, BZ + 0.012], x: [0, 1, 0], y: [0, 0, 1], rx: 0.045, ry: 0.046, n: 2.6 }, { c: [0.1, BY + 0.002, BZ + 0.004], x: [0, 1, 0], y: [0, 0, 1], rx: 0.026, ry: 0.028 }, { c: [0.15, BY, BZ], x: [0, 1, 0], y: [0, 0, 1], rx: 0.019, ry: 0.019 }], 14, 3));
  const sp: P3 = [0, BY + 0.045, BZ + 0.018], sd: P3 = [0, 0.86, -0.5];
  H.add(M.black, turned([[0.052, -0.02], [0.052, 0.022], [0.048, 0.026], [0.043, 0.022]], sp, sd, 24), roundBox(0.045, 0.045, 0.06, 0.008, 0.185, BY + 0.003, BZ), roundBox(0.045, 0.04, 0.05, 0.008, -0.185, BY + 0.003, BZ));
  H.add(M.dial, turned([[0.044, 0.02], [0, 0.021]], sp, sd, 20), rod([0.175, BY + 0.026, BZ - 0.018], [0.175, BY + 0.03, BZ - 0.032], 0.006, 6));
  H.add(M.red, place(new THREE.BoxGeometry(0.003, 0.03, 0.002), 0.008, BY + 0.066, BZ + 0.01, 0.5 - Math.PI / 2 + 0.55, 0, 0.5));
  H.add(M.steel, rod([-0.33, BY - 0.004, BZ - 0.012], [-0.14, BY, BZ], 0.0125), rod([0.14, BY, BZ], [0.33, BY - 0.004, BZ - 0.012], 0.0125));
  for (const sx of [1, -1]) {
    const rib: P2[] = [[0.012, 0], [0.024, 0.001], [0.024, 0.005]];
    for (let i = 0; i < 6; i++) rib.push([0.0185, 0.0075 + i * 0.0173], [0.0205, 0.0145 + i * 0.0173]);
    rib.push([0.021, 0.116], [0.019, 0.122], [0, 0.123]);
    H.add(M.rubber, turned(rib, [sx * 0.215, BY - 0.0015, BZ - 0.005], [sx, -0.02, -0.06], 9));
    H.add(M.steel, pipe([[sx * 0.2, BY, BZ + 0.026], [sx * 0.235, BY - 0.004, BZ + 0.05], [sx * 0.34, BY - 0.012, BZ + 0.046]], (t) => 0.0075 - Math.sin(t * 3) * 0.001, { radial: 6, section: [1, 0.6] }), ball(0.008, 0.008, 0.008, sx * 0.342, BY - 0.012, BZ + 0.045, 6, 4));
    H.add(M.rubber, pipe([[sx * 0.18, BY - 0.01, BZ + 0.03], [sx * 0.12, BY - 0.05, BZ + 0.06], [sx * 0.05, BY - 0.13, BZ + 0.07], [sx * 0.02, 0.72, BZ + 0.13]], 0.004, { radial: 5 }));
  }
  H.add(M.black, pipe([[0, BY, BZ + 0.005], [0, 0.82, 0.71], [0, 0.6, 0.815]], 0.022, { radial: 10 }));
  return { B, F, H, wheel: wheel8(R) };
}
let made: { R: number; p: ReturnType<typeof parts> } | null = null;

/** CNG auto-rickshaw: green tub, yellow hood, single steered front wheel, driver up front. */
export function buildAuto(def: CarDef, look: CarLook, mounts: [number, number, number][], wheelRadius: number, suspRest: number): BuiltCar {
  const { root, body, pivots, spinners, groundY } = rideRig(mounts, wheelRadius, suspRest, mounts[0][2] - FZ);
  const paint = paintMaterial(look.color, look.finish), dent: THREE.Mesh[] = [];
  const yellow = reflect(new THREE.MeshPhysicalMaterial({ color: 0xf0a000, roughness: 0.32, clearcoat: 1, clearcoatRoughness: 0.04 }), 1);
  const glass = reflect(new THREE.MeshPhysicalMaterial({ color: new THREE.Color(0x24332f).lerp(new THREE.Color(0x030405), look.tint * 0.5), roughness: 0.012, transparent: true, opacity: 0.22 + look.tint * 0.2, depthWrite: false, side: THREE.DoubleSide }), 1.5);
  const headLamp = new THREE.MeshStandardMaterial({ color: 0xc9ced2, emissive: 0xfff3dc, emissiveIntensity: 0.4, roughness: 0.3, metalness: 0.5 });
  const tailLamp = new THREE.MeshPhysicalMaterial({ color: 0x7a0508, emissive: 0xff0a0a, emissiveIntensity: 0.6, roughness: 0.1, clearcoat: 1 });
  const reverseLamp = new THREE.MeshPhysicalMaterial({ color: 0xd2d5d8, emissive: 0xf4f7ff, emissiveIntensity: 0, roughness: 0.08, clearcoat: 1 });
  const indL = shared.amber.clone(), indR = shared.amber.clone();
  const swap = new Map<THREE.Material, THREE.Material>([
    [K.paint, paint], [K.yellow, yellow], [K.glass, glass], [K.head, headLamp], [K.tail, tailLamp], [K.reverse, reverseLamp], [K.indL, indL], [K.indR, indR],
    [K.plate, squarePlate(look.plate, true)], [K.chrome, shared.chrome], [K.mirror, shared.mirror],
  ]);
  if (made?.R !== wheelRadius) made = { R: wheelRadius, p: parts(wheelRadius) };
  const p = made.p;
  // Only the big surfaces throw a shadow worth drawing.
  const big = new Set<THREE.Material>([paint, yellow, M.hood]);
  const st = p.B.flush(body, { swap, shadow: (m) => big.has(m) });
  const press = st.get(K.press)!;
  press.material = paint;
  dent.push(st.get(paint)!, press, st.get(yellow)!);
  const rig = steerRig(pivots[0], body, [0, wheelRadius, FZ], [0, 1.02, 0.605], [0, 0.9, -0.436], 'up');
  dent.push(p.F.flush(rig.fork, { ink: true, swap }).get(paint)!);
  p.H.flush(rig.bars, { ink: true, swap, shadow: () => false });

  // ---- The driver: khaki shirt, hands on the grips whichever way the bar is turned. ----
  const man = figure({
    hip: v3([0, 0.765, 0.15]), lean: 0.12, torso: 0.455, hands: [v3([0.275, BY, BZ - 0.01]), v3([-0.275, BY, BZ - 0.01])],
    feet: [v3([0.17, 0.362, 0.475]), v3([-0.17, 0.362, 0.475])], shirt: 0x857a58, pants: 0x5b5243, helmet: null, shortSleeves: true, shoes: 0x2b1c12,
  });
  // (Under the hood: no shadow of its own to see.)
  man.traverse((m) => void (m.castShadow = false));
  body.add(man);
  const arms = man.userData.arms as Arm[];
  for (const a of arms) {
    ink(a.upper);
    ink(a.fore);
    pivots[0].add(a.upper, a.fore);
  }
  driveArms(arms, rig.steer, rig.intoPivot);
  crew(man);

  const w = new THREE.Group();
  p.wheel.flush(w, { ink: true });
  for (const i of [0, 2, 3]) {
    const g = w.clone(), x = Math.sign(mounts[i][0]) * 0.575;
    for (const m of [...g.children] as THREE.Mesh[]) {
      // (The steered pivot is centred by its rig; the rear track is the real one whatever the mounts say.)
      m.position.x = i === 0 ? 0 : x - mounts[i][0];
      if (i === 3) m.scale.x = -1;
      spinners[i].add(m);
    }
  }
  contactShadow(body, 1.7, def.length * 1.12, -0.04);
  const glow = look.underglow >= 0 ? buildUnderglow(root, look.underglow, { W: 1.2, L: 2.5, groundY, sill: 0.28, half: 0.42, zc: -0.2, inset: 0.12, cross: false }) : null;
  const dz = body.position.z;
  return {
    root, pivots, spinners, paint, dentable: dent, headLamp, tailLamp, reverseLamp, indL, indR, glow,
    headPos: [1, -1].map((sx) => new THREE.Vector3(sx * 0.272, groundY + 0.888, 1.02 + dz)),
    exhaust: new THREE.Vector3(0.24, groundY + 0.24, -1.38 + dz), groundY,
    seat: () => ({
      kind: 'auto', eye: new THREE.Vector3(0, groundY + 1.43, 0.2 + dz), back: new THREE.Vector3(0.3, groundY + 1.42, 0.24 + dz), pitch: 0.23,
      dials: { p: new THREE.Vector3(0, BY + 0.045 + 0.0222 * 0.8645, BZ + 0.018 - 0.0222 * 0.5026), tilt: Math.atan2(0.86, 0.5), w: 0.084, h: 0.084, hood: false },
      bars: { turn: rig.steer, off: body.position }, hide: arms.map((a) => a.upper),
    }),
  };
}
/** Front mudguard's half width by angle (degrees up from straight ahead): a rounded beak widening over the tyre. */
const guardW = curve([26, 0.045], [27.5, 0.07], [31, 0.092], [38, 0.109], [60, 0.119], [100, 0.124], [147, 0.128]);
