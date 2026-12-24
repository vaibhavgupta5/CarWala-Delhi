import * as THREE from 'three/webgpu';
import { ball, both, dense, fill, hull, merge, pipe, place, roundBox, smooth, turned, wall, rounded, type P2, type P3, type Surf } from './surf';

/**
 * The people who drive: a clothed figure whose arms and legs bend at real joints, in a helmet or
 * bare-headed. `rider()` gives the seated figure (cars, trucks, the F1 car); `driveArms` keeps a
 * figure's hands on a handlebar that turns.
 */

const skin = new THREE.MeshStandardMaterial({ color: 0x8d5a3b, roughness: 0.7 });
const black = new THREE.MeshStandardMaterial({ color: 0x0d0d0f, roughness: 0.5, metalness: 0.0 });
const visor = new THREE.MeshPhysicalMaterial({ color: 0x101820, roughness: 0.02, metalness: 0.4, clearcoat: 1 });

export interface RiderOpts {
  hip: THREE.Vector3;
  lean: number;
  hands: THREE.Vector3[];
  feet: THREE.Vector3[];
  shirt: number;
  pants: number;
  helmet: number | null;
  torso?: number;
  /** Bare forearms. */
  shortSleeves?: boolean;
  gloves?: number;
  shoes?: number;
  /** A jacket: collar, zip and a stripe across the chest in this colour. */
  jacket?: number;
}

/** One arm at rest (body space): where it hangs, where it bends and what it holds. */
export interface Arm { upper: THREE.Group; fore: THREE.Group; shoulder: THREE.Vector3; elbow: THREE.Vector3; hand: THREE.Vector3; pole: THREE.Vector3; l1: number; l2: number }

/** Where a two-bone limb bends: bones a and b long, bending towards `pole`. */
function bend(from: THREE.Vector3, to: THREE.Vector3, a: number, b: number, pole: THREE.Vector3) {
  const d = to.clone().sub(from), L = Math.min(d.length(), (a + b) * 0.9995);
  d.normalize();
  const x = (a * a - b * b + L * L) / (2 * L), h = Math.sqrt(Math.max(0, a * a - x * x));
  const p = pole.clone().addScaledVector(d, -pole.dot(d)).normalize();
  return from.clone().addScaledVector(d, x).addScaledVector(p, h);
}

const P = (v: THREE.Vector3): P3 => [v.x, v.y, v.z];
export const part = (g: THREE.Object3D, mat: THREE.Material, ...geo: THREE.BufferGeometry[]) => {
  const m = new THREE.Mesh(geo.length > 1 ? merge(geo) : geo[0], mat);
  m.castShadow = true;
  g.add(m);
};

/** A fist round a bar that runs along x. */
function fist(h: THREE.Vector3, side: number) {
  const g: THREE.BufferGeometry[] = [place(ball(0.042, 0.02, 0.036, 0, 0, 0, 10, 8), h.x, h.y + 0.02, h.z - 0.02, 0.5)];
  for (let i = 0; i < 4; i++) {
    const x = h.x + (i - 1.5) * 0.02;
    g.push(pipe([[x, h.y + 0.026, h.z - 0.018], [x, h.y + 0.026, h.z + 0.014], [x, h.y + 0.002, h.z + 0.029], [x, h.y - 0.02, h.z + 0.012]], (t) => 0.0108 - t * 0.002, { seg: 4, radial: 5 }));
  }
  g.push(pipe([[h.x - side * 0.036, h.y + 0.014, h.z - 0.03], [h.x - side * 0.045, h.y - 0.012, h.z - 0.012], [h.x - side * 0.04, h.y - 0.022, h.z + 0.012]], (t) => 0.0125 - t * 0.003, { seg: 4, radial: 5 }));
  return g;
}

/** Full-face helmet: shell, chin bar, visor, vents and a painted band. */
function helmetOn(g: THREE.Object3D, c: THREE.Vector3, color: number) {
  const shell = new THREE.MeshPhysicalMaterial({ color, roughness: 0.22, clearcoat: 1, clearcoatRoughness: 0.04 });
  // u = turn from straight ahead, v = height angle; the lower half drops to a chin and neckline.
  const S: Surf = (u, v) => {
    const cv = Math.cos(v), sv = Math.sin(v), f = Math.max(0, Math.cos(u));
    const low = sv < 0 ? 1 - 0.2 * sv * sv : 1;
    return [c.x + Math.sin(u) * cv * 0.128 * low, c.y + 0.012 + sv * (sv < 0 ? 0.15 : 0.138), c.z + Math.cos(u) * cv * 0.152 * low + 0.042 * f * f * smooth(0.05, 0.6, -sv)];
  };
  const rows: P3[][] = [];
  for (let j = 0; j <= 14; j++) rows.push(Array.from({ length: 28 }, (_, i) => S((i / 28) * Math.PI * 2, Math.PI / 2 - 0.02 - (j / 14) * 2.55)));
  const pos = rows.flat(2), idx: number[] = [];
  for (let j = 0; j < 14; j++)
    for (let i = 0; i < 28; i++) {
      const a = j * 28 + i, b = j * 28 + ((i + 1) % 28);
      idx.push(a, a + 28, b, b, a + 28, b + 28);
    }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  // Visor: an oval window from cheek to cheek, in a black seal.
  const eye = dense(rounded([[-1.22, -0.2, 0.2], [0, -0.33, 0.5], [1.22, -0.2, 0.2], [1.25, 0.32, 0.25], [0, 0.44, 0.6], [-1.25, 0.32, 0.25]], 4), 0.2), seal = eye.map(([u, v]): P2 => [u * 1.05, 0.05 + (v - 0.05) * 1.13]);
  part(g, shell, geo);
  part(g, visor, fill(S, 1, eye, 4, 0.0065, [0, 0.05]));
  part(g, black, fill(S, 1, seal, 4, 0.0035, [0, 0.05]), wall(S, 1, seal, -0.003, 0.0035, [0, 0.05]), ...both(turned([[0.014, 0], [0.014, 0.006], [0.0, 0.008]], [c.x + 0.124, c.y + 0.02, c.z + 0.02], [1, 0, 0.12], 12)),
    fill(S, 1, rounded([[-0.24, -0.66, 0.05], [0.24, -0.66, 0.05], [0.2, -0.52, 0.05], [-0.2, -0.52, 0.05]], 3), 1, 0.004), place(turned([[0.06, -0.012], [0.086, -0.01], [0.09, 0.004], [0.08, 0.016]], [0, 0, 0], [0, 1, 0], 20), c.x, c.y - 0.112, c.z + 0.008, 0, 0, 0, [0.86, 1, 1.1]));
}

/** Bare head: skull, jaw, nose, ears, eyes, hair and a moustache. */
function headOn(g: THREE.Object3D, c: THREE.Vector3) {
  const [x, y, z] = P(c);
  part(g, skin,
    hull([{ c: [x, y - 0.118, z + 0.045], rx: 0.02, ry: 0.018 }, { c: [x, y - 0.104, z + 0.03], rx: 0.046, ry: 0.04 }, { c: [x, y - 0.07, z + 0.012], rx: 0.064, ry: 0.066 }, { c: [x, y - 0.02, z + 0.002], rx: 0.076, ry: 0.086 }, { c: [x, y + 0.04, z - 0.002], rx: 0.078, ry: 0.092 }, { c: [x, y + 0.09, z - 0.004], rx: 0.06, ry: 0.07 }, { c: [x, y + 0.112, z - 0.004], rx: 0.02, ry: 0.024 }], 16, 2),
    hull([{ c: [x, y + 0.018, z + 0.084], rx: 0.008, ry: 0.01 }, { c: [x, y - 0.012, z + 0.094], rx: 0.011, ry: 0.014 }, { c: [x, y - 0.03, z + 0.092], rx: 0.016, ry: 0.017 }, { c: [x, y - 0.037, z + 0.083], rx: 0.01, ry: 0.01 }], 8),
    ...both(place(ball(0.008, 0.027, 0.017, 0, 0, 0, 8, 6), 0.08, 0, 0, 0, -0.25, 0)).map((q) => q.translate(x, y - 0.01, z - 0.008)));
  part(g, black,
    // Hair: a cap down to the hairline and the nape.
    hull([{ c: [x, y - 0.045, z - 0.055], rx: 0.055, ry: 0.034 }, { c: [x, y, z - 0.032], rx: 0.079, ry: 0.066 }, { c: [x, y + 0.045, z - 0.012], rx: 0.084, ry: 0.092 }, { c: [x, y + 0.075, z - 0.004], rx: 0.08, ry: 0.092 }, { c: [x, y + 0.108, z - 0.004], rx: 0.055, ry: 0.066 }, { c: [x, y + 0.124, z - 0.006], rx: 0.016, ry: 0.02 }], 16, 2),
    ...both(ball(0.0075, 0.006, 0.005, 0.029, 0.008, 0.081, 8, 6), pipe([[0.014, 0.026, 0.086], [0.03, 0.031, 0.082], [0.045, 0.025, 0.07]], 0.0042, { seg: 4, radial: 5 }), pipe([[0.001, -0.047, 0.092], [0.016, -0.049, 0.088], [0.03, -0.058, 0.074]], (t) => 0.007 - t * 0.004, { seg: 4, radial: 5 })).map((q) => q.translate(x, y, z)));
}

/** The seated figure in body space. `group.userData.arms` holds the arms for `driveArms`. */
export function figure(o: RiderOpts) {
  const g = new THREE.Group();
  const shirt = new THREE.MeshStandardMaterial({ color: o.shirt, roughness: 0.85 }), pants = new THREE.MeshStandardMaterial({ color: o.pants, roughness: 0.85 });
  const glove = o.gloves === undefined ? skin : new THREE.MeshStandardMaterial({ color: o.gloves, roughness: 0.85 });
  const { hip, lean } = o, T = o.torso ?? 0.58, up = new THREE.Vector3(0, Math.cos(lean), Math.sin(lean)), fw = new THREE.Vector3(0, -Math.sin(lean), Math.cos(lean));
  const chest = hip.clone().addScaledVector(up, T);
  // Spine: hollow of the back, belly and chest pushed fore and aft of the straight line from hip to shoulders.
  const at = (t: number, f = 0): P3 => P(hip.clone().addScaledVector(up, t * T).addScaledVector(fw, f));
  const X: P3 = [1, 0, 0], Y = P(fw);
  part(g, pants, hull([{ c: at(-0.2), x: X, y: Y, rx: 0.1, ry: 0.07 }, { c: at(-0.16), x: X, y: Y, rx: 0.15, ry: 0.115 }, { c: at(-0.02), x: X, y: Y, rx: 0.172, ry: 0.13 }, { c: at(0.13), x: X, y: Y, rx: 0.158, ry: 0.118 }], 16, 2));
  part(g, shirt, hull([
    { c: at(0.06), x: X, y: Y, rx: 0.166, ry: 0.124, n: 2.2 }, { c: at(0.16), x: X, y: Y, rx: 0.17, ry: 0.13, n: 2.2 }, { c: at(0.4), x: X, y: Y, rx: 0.165, ry: 0.122, n: 2.2 }, { c: at(0.68, 0.006), x: X, y: Y, rx: 0.186, ry: 0.128, n: 2.3 },
    { c: at(0.88, 0.0), x: X, y: Y, rx: 0.192, ry: 0.108, n: 2.3 }, { c: at(0.99, -0.004), x: X, y: Y, rx: 0.158, ry: 0.08, n: 2.1 }, { c: at(1.07, 0), x: X, y: Y, rx: 0.088, ry: 0.062 }, { c: at(1.12, 0.004), x: X, y: Y, rx: 0.06, ry: 0.056 },
  ], 18, 2),
    // Collar.
    turned([[0.052, -0.012], [0.066, -0.004], [0.062, 0.03], [0.054, 0.03]], [chest.x, chest.y + 0.055, chest.z + 0.006], [0, 1, 0.16], 14));
  if (o.jacket !== undefined) {
    const trim = new THREE.MeshStandardMaterial({ color: o.jacket, roughness: 0.8 });
    const band = (t: number, h: number) => hull([{ c: at(t - h, 0.004), x: X, y: Y, rx: 0.192, ry: 0.135, n: 2.3 }, { c: at(t + h, 0.004), x: X, y: Y, rx: 0.196, ry: 0.133, n: 2.3 }], 18, 1, false);
    part(g, trim, band(0.72, 0.028));
    part(g, black, pipe([at(0.1, 0.127), at(0.3, 0.13), at(0.6, 0.131), at(0.86, 0.113), at(1.0, 0.076)], 0.0035, { radial: 4 }));
  }
  const neck = chest.clone().add(new THREE.Vector3(0, 0.1, 0.02)), head = neck.clone().add(new THREE.Vector3(0, 0.13, 0.03));
  part(g, skin, pipe([P(chest), P(neck), [head.x, head.y - 0.05, head.z - 0.01]], 0.049, { seg: 4, radial: 12, caps: false }));
  if (o.helmet !== null) helmetOn(g, head, o.helmet);
  else headOn(g, head);

  const arms: Arm[] = [];
  for (let i = 0; i < 2; i++) {
    const side = i === 0 ? 1 : -1;
    // Arms: elbows down and a little out.
    const shoulder = chest.clone().add(new THREE.Vector3(side * 0.182, -0.045, 0)), hand = o.hands[i].clone(), grip = hand.clone().add(new THREE.Vector3(side * 0.004, 0.02, -0.055));
    const reach = shoulder.distanceTo(grip), l1 = Math.max(0.285, reach * 0.51), l2 = Math.max(0.26, reach * 0.495), pole = new THREE.Vector3(side * 0.75, -1, -0.25);
    const elbow = bend(shoulder, grip, l1, l2, pole);
    const upper = new THREE.Group(), fore = new THREE.Group();
    const cap = shoulder.clone().addScaledVector(elbow.clone().sub(shoulder).normalize(), -0.012), bare = o.shortSleeves;
    const m = (a: THREE.Vector3, b: THREE.Vector3, t: number) => P(a.clone().lerp(b, t));
    part(upper, shirt, ball(0.064, 0.064, 0.064, cap.x, cap.y, cap.z, 12, 8), pipe([P(shoulder), m(shoulder, elbow, 0.35), m(shoulder, elbow, 0.75), P(elbow)].slice(0, bare ? 3 : 4), (t) => 0.063 - t * 0.014 + (bare ? t * 0.01 : 0), { seg: 5, radial: 10 }));
    if (bare) part(upper, skin, pipe([m(shoulder, elbow, 0.5), P(elbow)], (t) => 0.046 - t * 0.006, { seg: 3, radial: 10 }));
    part(fore, bare ? skin : shirt, ball(0.047, 0.047, 0.047, elbow.x, elbow.y, elbow.z, 10, 7), pipe([P(elbow), m(elbow, grip, 0.35), m(elbow, grip, 0.93)], (t) => (bare ? 0.043 : 0.048) - t * (bare ? 0.015 : 0.01), { seg: 5, radial: 10 }));
    part(fore, glove, pipe([m(elbow, grip, 0.85), P(grip), P(hand.clone().add(new THREE.Vector3(0, 0.024, -0.03)))], (t) => 0.03 + (o.gloves === undefined ? 0 : 0.012 * (1 - t)), { seg: 4, radial: 8 }), ...fist(hand, side));
    g.add(upper, fore);
    arms.push({ upper, fore, shoulder, elbow, hand, pole, l1, l2 });

    // Legs: thigh, knee, shin, shoe.
    const h = hip.clone().add(new THREE.Vector3(side * 0.095, -0.02, 0.01)), foot = o.feet[i], ankle = foot.clone().add(new THREE.Vector3(0, 0.055, -0.03));
    const len = h.distanceTo(ankle), a = Math.max(0.42, len * 0.505), b = Math.max(0.41, len * 0.5);
    const knee = bend(h, ankle, a, b, new THREE.Vector3(side * 0.12 + (foot.x - h.x) * 0.6, 1, 0.75));
    part(g, pants, pipe([P(h), m(h, knee, 0.3), m(h, knee, 0.75), P(knee)], (t) => 0.088 - t * 0.024, { seg: 6, radial: 12 }), ball(0.0625, 0.0625, 0.0625, knee.x, knee.y, knee.z, 10, 8), pipe([P(knee), m(knee, ankle, 0.3), m(knee, ankle, 0.8), P(ankle)], (t) => 0.063 - Math.sin(t * Math.PI) * 0.002 - t * 0.012, { seg: 6, radial: 12 }));
    const F = (z: number, y: number, rx: number, ry: number) => ({ c: [foot.x, foot.y + y, foot.z + z] as P3, x: X, y: [0, 1, 0] as P3, rx, ry, ry2: 0.03, n: 2.6 });
    part(g, o.shoes === undefined ? black : new THREE.MeshStandardMaterial({ color: o.shoes, roughness: 0.6 }),
      hull([F(-0.085, -0.02, 0.025, 0.02), F(-0.075, -0.02, 0.036, 0.075), F(-0.03, -0.02, 0.041, 0.088), F(0.03, -0.02, 0.044, 0.062), F(0.1, -0.02, 0.048, 0.042), F(0.15, -0.022, 0.04, 0.03), F(0.17, -0.024, 0.018, 0.014)], 12, 2),
      roundBox(0.094, 0.018, 0.25, 0.008, foot.x, foot.y - 0.05, foot.z + 0.042));
  }
  g.userData.arms = arms;
  return g;
}

/** A rider: helmet (or bare head), torso, arms reaching to `hands`, legs to `feet`. Body space. */
export const rider = (o: RiderOpts) => figure(o);

/**
 * Keeps the hands on a handlebar: `steer()` gives the bar's turn as a matrix in body space, asked
 * for once a frame. `into`, if the arms hang from something that itself moves, is that thing's
 * matrix from body space.
 */
export function driveArms(arms: Arm[], steer: () => THREE.Matrix4, into?: () => THREE.Matrix4) {
  const frame = (d: THREE.Vector3, pole: THREE.Vector3) => {
    const y = d.clone().normalize(), z = new THREE.Vector3().crossVectors(y, pole).normalize();
    return new THREE.Matrix4().makeBasis(new THREE.Vector3().crossVectors(y, z), y, z);
  };
  for (const a of arms) {
    const grip = a.hand.clone().add(new THREE.Vector3(Math.sign(a.hand.x) * 0.004, 0.02, -0.055));
    const restU = frame(a.elbow.clone().sub(a.shoulder), a.pole).invert(), restF = frame(grip.clone().sub(a.elbow), a.pole).invert();
    const U = new THREE.Matrix4(), F = new THREE.Matrix4();
    const solve = () => {
      const g = grip.clone().applyMatrix4(steer()), s = a.shoulder.clone(), d = g.distanceTo(s), max = (a.l1 + a.l2) * 0.995;
      // Out of reach at full lock: the shoulder comes along.
      if (d > max) s.lerp(g, (d - max) / d);
      const e = bend(s, g, a.l1, a.l2, a.pole);
      const bone = (M: THREE.Matrix4, from: THREE.Vector3, to: THREE.Vector3, rest: THREE.Matrix4, was: THREE.Vector3) =>
        M.multiplyMatrices(frame(to.clone().sub(from), a.pole), rest).setPosition(0, 0, 0).premultiply(new THREE.Matrix4().makeTranslation(from)).multiply(new THREE.Matrix4().makeTranslation(-was.x, -was.y, -was.z));
      bone(U, s, e, restU, a.shoulder);
      bone(F, e, g, restF, a.elbow);
      const w = into?.();
      if (w) U.premultiply(w), F.premultiply(w);
    };
    a.upper.updateMatrix = () => {
      solve();
      a.upper.matrix.copy(U);
      a.upper.matrixWorldNeedsUpdate = true;
    };
    a.fore.updateMatrix = () => {
      a.fore.matrix.copy(F);
      a.fore.matrixWorldNeedsUpdate = true;
    };
  }
}
