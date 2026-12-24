import * as THREE from 'three/webgpu';
import type { CarDef } from '../catalog';
import { paintMaterial, reflect, shared, type BuiltCar, type CarLook } from '../CarModel';
import { buildUnderglow } from '../underglow';
import { driveArms, figure, type Arm } from './figure';
import { contactShadow, rideRig, squarePlate, steerRig } from './rideRig';
import {
  ball, Bin, both, clamp, coil, curve, dense, fill, hull, ink, lerp, patch, pipe, place, raised, ridge, rod, roundBox, rounded, sheet, turned, v3,
  type P2, type P3, type Surf,
} from './surf';

/**
 * The 350 cc single (Royal Enfield Classic 350): lamp nacelle on shrouded forks, teardrop tank
 * with rubber knee pads, sprung saddle and pillion pad, valanced mudguards on stays, upright
 * finned engine with polished cases, long peashooter silencer on the right. Traced from side
 * photos scaled to the 1390 mm wheelbase. Body space: ground at y = 0, +z forward, +x left (the
 * exhaust side is -x), front axle at z = 0.695, rear at z = -0.695.
 */
const FZ = 0.695, RZ = -0.695, DEG = Math.PI / 180;

const std = (color: number, roughness: number, metalness = 0) => new THREE.MeshStandardMaterial({ color, roughness, metalness });
const M = {
  rubber: std(0x151516, 0.9), black: std(0x0e0f11, 0.5), frame: std(0x0c0d0f, 0.4), vinyl: std(0x141416, 0.5), alloy: std(0x8e9296, 0.4, 0.6), cast: std(0x6f7376, 0.4, 0.6), fins: std(0x1b1c1e, 0.5),
  steel: std(0xa4a8ab, 0.4, 0.6), dark: std(0x33363a, 0.4, 0.6), cream: std(0xeee6d0, 0.4), gold: std(0xa8803a, 0.4), dial: std(0xe8e4d6, 0.4), red: std(0xb01810, 0.4), under: std(0x0b0b0c, 0.9),
};
/** Stand-ins for the materials each bike has its own of. */
const K = { paint: new THREE.Material(), press: new THREE.Material(), chrome: new THREE.Material(), glass: new THREE.Material(), head: new THREE.Material(), tail: new THREE.Material(), indL: new THREE.Material(), indR: new THREE.Material(), plate: new THREE.Material() };

// ---- Tank: along t = -1 (seat) .. 1 (steering head), round a = -90 (keel) .. 90 degrees (crown), +x side for |a| < 90. ----
const T0 = 0.062, TL = 0.272;
const tankW = curve([-0.21, 0.098], [-0.1, 0.12], [0.05, 0.138], [0.18, 0.139], [0.335, 0.122]), tankUp = curve([-0.21, 0.078], [-0.1, 0.112], [0.02, 0.139], [0.15, 0.146], [0.335, 0.122]);
const tankDn = curve([-0.21, 0.055], [0, 0.085], [0.335, 0.088]), tankY = curve([-0.21, 0.8], [0.1, 0.824], [0.335, 0.82]);
const tank: Surf = (t, a) => {
  const z = T0 + TL * Math.sin((clamp(t, -1, 1) * Math.PI) / 2), k = Math.max(1e-4, Math.cos((clamp(t, -1, 1) * Math.PI) / 2)) ** 0.5, c = Math.cos(a), s = Math.sin(a), e = 2 / 2.25;
  return [tankW(z) * k * Math.sign(c) * Math.abs(c) ** e, tankY(z) + (s > 0 ? tankUp(z) : tankDn(z)) * k * Math.sign(s) * Math.abs(s) ** e, z];
};
/** Tank coordinates of a point on its side given by z and angle. */
const tz = (z: number) => (Math.asin(clamp((z - T0) / TL, -1, 1)) * 2) / Math.PI;

/** A valanced mudguard round an axle: a = angle (degrees up from `dir` along z), s = -1..1 across. */
const guardS = (cz: number, dir: number, R: number, r: number, w: (d: number) => number, depth: number): Surf => (a, s) => {
  const q = Math.abs(s), d = (a * Math.PI) / 180, rr = r - depth * (0.16 * q * q + 0.84 * q ** 5);
  return [w(a) * Math.sign(s) * q ** 0.8, R + rr * Math.sin(d), cz + dir * rr * Math.cos(d)];
};

/** Wire wheel: tyre with a block tread, chromed rim, spokes laced to a hub. `front` has the disc on its left. */
function wheel(R: number, front: boolean) {
  const b = new Bin(), rim = front ? 0.256 : 0.248, w = front ? 0.045 : 0.054, prof: P2[] = [];
  // Round-shouldered tyre with two grooves.
  const r = (x: number) => R - 0.026 * (Math.abs(x) / w) ** 2.4;
  prof.push([rim - 0.001, -0.026], [rim + 0.008, -0.034], [rim + 0.03, -w * 0.98], [rim + 0.045, -w]);
  for (const x of [-0.86, -0.62]) prof.push([r(x * w), x * w]);
  for (const g of [-0.3, 0.3]) prof.push([r(g * w) , g * w - 0.003], [R - 0.0075, g * w - 0.002], [R - 0.0075, g * w + 0.002], [r(g * w), g * w + 0.003]);
  for (const x of [0.62, 0.86]) prof.push([r(x * w), x * w]);
  prof.push([rim + 0.045, w], [rim + 0.03, w * 0.98], [rim + 0.008, 0.034], [rim - 0.001, 0.026]);
  b.add(M.rubber, turned(prof, [0, 0, 0], [1, 0, 0], 36));
  const lugs: THREE.BufferGeometry[] = [];
  for (let i = 0; i < 34; i++)
    for (const s of [1, -1]) {
      const a = ((i + (s > 0 ? 0 : 0.5)) / 34) * Math.PI * 2, x = s * w * 0.66, rr = r(x) - 0.0005;
      lugs.push(new THREE.BoxGeometry(w * 0.6, 0.006, 0.026).rotateY(s * 0.35).rotateZ(-s * Math.atan(((0.026 * 2.4) / w) * 0.66 ** 1.4)).translate(x, rr - 0.0015, 0).rotateX(a));
    }
  b.add(M.rubber, ...lugs);
  b.add(K.chrome, turned([[rim - 0.013, 0.006], [rim - 0.013, -0.006], [rim - 0.006, -0.02], [rim + 0.0, -0.027], [rim + 0.007, -0.031], [rim + 0.005, -0.026]], [0, 0, 0], [1, 0, 0], 36), turned([[rim + 0.005, 0.026], [rim + 0.007, 0.031], [rim, 0.027], [rim - 0.006, 0.02], [rim - 0.013, 0.006]], [0, 0, 0], [1, 0, 0], 36));
  // Rim bed facing the hub.
  b.add(K.chrome, turned([[rim - 0.006, 0.02], [rim - 0.013, 0.008], [rim - 0.013, -0.008], [rim - 0.006, -0.02]], [0, 0, 0], [1, 0, 0], 36));
  const hubR = front ? 0.045 : 0.07, hx = front ? 0.032 : 0.036, n = 36, sp: THREE.BufferGeometry[] = [];
  for (let i = 0; i < n; i++) {
    const s = i % 2 ? 1 : -1, a = (i / n) * Math.PI * 2, c = a + (i % 4 < 2 ? 1 : -1) * (front ? 0.62 : 0.42), q = (rad: number, t: number, x: number): P3 => [x, Math.cos(t) * rad, Math.sin(t) * rad];
    sp.push(pipe([q(hubR, c, s * hx), q(rim - 0.011, a, s * 0.006)], 0.0021, { straight: true, radial: 3, caps: false }));
  }
  b.add(M.steel, ...sp);
  if (front) {
    b.add(M.alloy, turned([[0, -0.052], [0.02, -0.052], [0.03, -0.046], [0.048, -0.036], [0.048, -0.029], [0.028, -0.024], [0.026, 0.024], [0.048, 0.029], [0.048, 0.036], [0.034, 0.042], [0.03, 0.05], [0, 0.05]], [0, 0, 0], [1, 0, 0], 24));
    // Drilled disc on its carrier.
    b.add(M.steel, turned([[0.092, 0.0545], [0.092, 0.0505], [0.14, 0.0505], [0.14, 0.0545], [0.092, 0.0545]], [0, 0, 0], [1, 0, 0], 36));
    b.add(M.dark, turned([[0.034, 0.05], [0.05, 0.049], [0.05, 0.054], [0.034, 0.056]], [0, 0, 0], [1, 0, 0], 20), ...Array.from({ length: 5 }, (_, i) => new THREE.BoxGeometry(0.004, 0.05, 0.02).translate(0.0515, 0.072, 0).rotateX((i / 5) * Math.PI * 2)));
    b.add(M.under, ...Array.from({ length: 30 }, (_, i) => new THREE.CircleGeometry(0.0042, 6).rotateY(Math.PI / 2).translate(0.0549, [0.103, 0.116, 0.129][i % 3], 0).rotateX((i / 30) * Math.PI * 2)));
  } else {
    // Full-width drum on the left, sprocket on the right.
    b.add(M.dark, turned([[0, 0.066], [0.02, 0.066]], [0, 0, 0], [-1, 0, 0], 12), turned([[0.0, -0.05], [0.05, -0.05], [0.09, -0.046], [0.09, -0.04], [0.07, -0.036], [0.066, 0.034], [0.09, 0.04], [0.094, 0.05], [0.088, 0.058], [0.05, 0.064], [0.022, 0.066], [0, 0.066]], [0, 0, 0], [1, 0, 0], 36));
    b.add(M.steel, turned([[0.055, -0.064], [0.092, -0.064], [0.092, -0.058], [0.055, -0.058]], [0, 0, 0], [1, 0, 0], 38), ...Array.from({ length: 19 }, (_, i) => new THREE.BoxGeometry(0.005, 0.008, 0.012).translate(-0.061, 0.094, 0).rotateX((i / 19) * Math.PI * 2)));
  }
  return b;
}

/** Everything but the rider, built once: the body, what slides and turns with the front wheel, what only turns. */
function parts(R: number) {
  const B = new Bin(), F = new Bin(), H = new Bin();

  // ---- Tank: pressing, seam, knee pads, lined panel, filler, tap. ----
  B.add(K.paint, patch(tank, -1, 22, 28, (a, b) => [a * 2 - 1, b * Math.PI * 2 - Math.PI / 2]));
  const side = (p: [number, number, number][], n = 6) => rounded(p.map(([z, d, r]): [number, number, number] => [tz(z), (d * Math.PI) / 180, r]), n);
  const pad = dense(side([[-0.005, -22, 0.1], [0.012, 12, 0.18], [-0.02, 42, 0.18], [-0.125, 36, 0.3], [-0.168, 4, 0.2], [-0.13, -20, 0.2]]), 0.09);
  B.add(M.rubber, ...both(raised(tank, -1, pad, 0.009, 0.007, 3)));
  const padS: Surf = (t, a) => {
    const p = tank(t, a);
    return [p[0] + 0.0085, p[1], p[2]];
  };
  for (let i = 0; i < 6; i++) B.add(M.rubber, ...both(ridge(padS, -1, (t) => [lerp(tz(-0.135 + Math.abs(i - 2.5) * 0.007), tz(-0.012), t), ((-10 + i * 8.4) * Math.PI) / 180], 0.006, 0.004, 4)));
  // Lined panel: straight behind, a half ellipse in front.
  const badge = (k: number): P2[] => dense([...rounded([[tz(0.15), (-24 - k * 500) * DEG, 0], [tz(0.026 - k), (-21 - k * 500) * DEG, 0.05], [tz(0.018 - k), (44 + k * 500) * DEG, 0.05], [tz(0.15), (50 + k * 500) * DEG, 0]], 4), ...Array.from({ length: 9 }, (_, i): P2 => {
    const q = ((i + 1) / 10) * Math.PI;
    return [tz(0.15 + (0.1 + k) * Math.sin(q)), (13 + (37 + k * 500) * Math.cos(q)) * DEG];
  })], 0.12);
  B.add(M.gold, ...both(fill(tank, -1, badge(0.006), 3, 0.0012)));
  B.add(M.cream, ...both(fill(tank, -1, badge(0), 3, 0.0042)));
  B.add(K.press, ...both(ridge((t, a) => tank(t, a), -1, (t) => [lerp(-0.8, 0.86, t), -1.06], 0.007, 0.004, 14)));
  B.add(K.chrome, turned([[0.036, -0.014], [0.038, 0.004], [0.034, 0.009], [0.02, 0.015], [0.012, 0.016], [0.011, 0.022], [0, 0.023]], [0, 0.967, 0.12], [0, 1, 0.02], 24));
  B.add(M.cast, ...both(rod([0.03, 0.735, -0.1], [0.05, 0.69, -0.1], 0.007, 6)));

  // ---- Frame. ----
  const tube = (r: number, ...p: P3[]) => pipe(p, r, { radial: 8 });
  B.add(M.frame,
    rod([0, 0.99, 0.292], [0, 0.8, 0.39], 0.03, 12), tube(0.02, [0, 0.93, 0.3], [0, 0.8, 0.2], [0, 0.755, 0.0], [0, 0.745, -0.2]), tube(0.0175, [0, 0.84, 0.345], [0, 0.62, 0.27], [0, 0.42, 0.215], [0, 0.31, 0.19]),
    ...both(tube(0.0135, [0.03, 0.75, -0.17], [0.08, 0.735, -0.24], [0.105, 0.72, -0.5], [0.105, 0.715, -0.66], [0.06, 0.692, -0.79], [0.03, 0.69, -0.85]), tube(0.0145, [0.03, 0.74, -0.18], [0.06, 0.6, -0.22], [0.07, 0.4, -0.27], [0.075, 0.28, -0.24]), tube(0.0125, [0.085, 0.35, -0.29], [0.105, 0.5, -0.46], [0.115, 0.665, -0.62], [0.11, 0.71, -0.66]),
      // Swinging arm.
      pipe([[0.085, 0.322, -0.25], [0.092, 0.325, -0.5], [0.092, 0.33, -0.74]], 0.0165, { radial: 8, section: [0.8, 1.3], up: [0, 1, 0] }), roundBox(0.012, 0.06, 0.09, 0.005, 0.085, 0.33, -0.7), roundBox(0.01, 0.11, 0.13, 0.006, 0.085, 0.31, -0.24),
      // Rear mudguard stay.
      tube(0.0065, [0.108, 0.36, -0.7], [0.1, 0.42, -0.86], [0.076, 0.5, -1.03])),
    rod([-0.1, 0.322, -0.25], [0.1, 0.322, -0.25], 0.017), roundBox(0.12, 0.02, 0.16, 0.006, 0, 0.225, -0.17));
  // Engine plates: front, rear and below.
  B.add(M.frame, ...both(sheet(rounded([[0.225, 0.42, 0.01], [0.21, 0.3, 0.012], [0.13, 0.27, 0.015], [0.12, 0.33, 0.015], [0.15, 0.41, 0.015]], 3), 0.005, 0.03, 0.001), sheet(rounded([[-0.19, 0.42, 0.015], [-0.285, 0.4, 0.015], [-0.285, 0.23, 0.02], [-0.17, 0.225, 0.02]], 3), 0.005, 0.06, 0.001)));
  // Twin shock absorbers: chromed top shroud, spring, damper body.
  for (const s of [1]) {
    const top: P3 = [s * 0.132, 0.668, -0.62], bot: P3 = [s * 0.132, 0.362, -0.69], at = (t: number): P3 => [top[0], lerp(top[1], bot[1], t), lerp(top[2], bot[2], t)], d: P3 = [0, top[1] - bot[1], top[2] - bot[2]];
    B.add(K.chrome, ...both(turned([[0.0225, -0.055], [0.0245, -0.052], [0.0245, 0.03], [0.02, 0.036], [0.01, 0.04], [0, 0.04]], at(0.12), d, 16), coil(at(0.24), at(0.76), 0.0215, 0.0038, 7, 3)));
    B.add(M.black, ...both(turned([[0.0, -0.05], [0.0165, -0.05], [0.0165, 0.03], [0.025, 0.034], [0.025, 0.042], [0.009, 0.044], [0.008, 0.2]], at(0.86), d, 14), rod([0.1, top[1], top[2]], [0.15, top[1], top[2]], 0.009, 8), rod([0.085, bot[1], bot[2]], [0.15, bot[1], bot[2]], 0.009, 8)));
    B.add(M.steel, ...both(rod([0.147, top[1], top[2]], [0.155, top[1], top[2]], 0.011, 6), rod([0.147, bot[1], bot[2]], [0.155, bot[1], bot[2]], 0.011, 6)));
  }

  // ---- Engine: cases, finned barrel, head with its rocker covers, pushrod tunnel, inlet. ----
  B.add(M.cast, roundBox(0.17, 0.2, 0.36, 0.03, 0, 0.335, -0.03), roundBox(0.14, 0.12, 0.18, 0.03, 0, 0.44, 0.075), roundBox(0.13, 0.1, 0.16, 0.02, 0, 0.42, -0.12), turned([[0.075, 0], [0.075, 0.02], [0.066, 0.03], [0.066, 0.05]], [0, 0.468, 0.078], [0, 1, 0], 20));
  const CZ = 0.078;
  const plate = (y: number, w: number, d: number, h: number) => roundBox(w, h, d, Math.min(0.0024, h * 0.45), 0, y, CZ);
  B.add(M.fins, roundBox(0.142, 0.2, 0.186, 0.03, 0, 0.6, CZ), ...Array.from({ length: 11 }, (_, i) => plate(0.503 + i * 0.0125, 0.182, 0.224, 0.0045)));
  B.add(M.fins, ...Array.from({ length: 4 }, (_, i) => plate(0.6455 + i * 0.0135, 0.196, 0.252, 0.005)));
  B.add(M.alloy, roundBox(0.12, 0.06, 0.15, 0.02, 0, 0.665, CZ), ...[0.062, -0.062].map((z) => roundBox(0.15, 0.036, 0.085, 0.016, 0, 0.71, CZ + z, 0, 0, 0, 2)));
  B.add(M.steel, ...both(...[-0.07, 0.07].map((z) => rod([0.055, 0.45, CZ + z], [0.055, 0.7, CZ + z], 0.005, 5))));
  B.add(M.alloy, pipe([[-0.088, 0.42, CZ + 0.02], [-0.084, 0.55, CZ + 0.015], [-0.078, 0.69, CZ + 0.01]], 0.016, { radial: 10, section: [1, 1.7], up: [0, 0, 1] }));
  // Polished side cases: timing side (right) and primary side (left).
  const lid = (o: [number, number, number][], t: number, x: number, b: number) => sheet(rounded(o, 7), t, x, b);
  B.add(M.alloy,
    lid([[0.135, 0.42, 0.05], [0.16, 0.33, 0.07], [0.12, 0.235, 0.06], [-0.13, 0.235, 0.08], [-0.215, 0.31, 0.08], [-0.17, 0.425, 0.06]], 0.055, -0.108, 0.02),
    lid([[0.12, 0.43, 0.06], [0.155, 0.33, 0.07], [0.09, 0.25, 0.06], [-0.1, 0.225, 0.1], [-0.235, 0.27, 0.09], [-0.225, 0.42, 0.09], [-0.09, 0.455, 0.1]], 0.05, 0.108, 0.02),
    turned([[0.06, 0], [0.058, 0.01], [0.05, 0.016], [0.022, 0.019], [0, 0.019]], [-0.134, 0.335, 0.075], [-1, 0, 0], 28), turned([[0.066, 0], [0.064, 0.008], [0.05, 0.013], [0.0, 0.015]], [-0.134, 0.325, -0.115], [-1, 0, 0], 28),
    turned([[0.084, 0], [0.081, 0.012], [0.068, 0.019], [0.03, 0.022], [0, 0.022]], [0.132, 0.34, -0.14], [1, 0, 0], 32), turned([[0.054, 0], [0.052, 0.008], [0.04, 0.013], [0, 0.014]], [0.132, 0.345, 0.075], [1, 0, 0], 26));
  B.add(M.dark, turned([[0.02, 0], [0.018, 0.003], [0, 0.004]], [-0.153, 0.335, 0.075], [-1, 0, 0], 16), turned([[0.024, 0], [0.022, 0.003], [0, 0.004]], [0.146, 0.345, 0.075], [1, 0, 0], 16));
  const screws: P2[] = [[0.13, 0.4], [0.145, 0.3], [0.05, 0.25], [-0.07, 0.25], [-0.19, 0.3], [-0.16, 0.4], [-0.03, 0.42]];
  B.add(M.steel, ...screws.map(([z, y]) => turned([[0.0055, 0], [0.0055, 0.004], [0, 0.005]], [-0.134, y, z], [-1, 0, 0], 6)), ...screws.map(([z, y]) => turned([[0.0055, 0], [0.0055, 0.004], [0, 0.005]], [0.132, y + 0.005, z - 0.01], [1, 0, 0], 6)));
  B.add(M.rubber, pipe([[0.0, 0.66, -0.03], [0.0, 0.655, -0.075], [-0.01, 0.65, -0.1]], 0.024, { radial: 10 }), pipe([[-0.02, 0.64, -0.15], [-0.05, 0.625, -0.19], [-0.08, 0.61, -0.2]], 0.026, { radial: 10 }), pipe([[-0.015, 0.68, -0.12], [0.0, 0.735, -0.06], [0.02, 0.76, 0.2], [0.03, 0.85, 0.33]], 0.0045, { radial: 5 }));
  B.add(M.cast, roundBox(0.06, 0.075, 0.055, 0.012, -0.012, 0.64, -0.125), rod([-0.012, 0.6, -0.125], [-0.012, 0.565, -0.125], 0.018, 10));
  B.add(M.black, rod([0.015, 0.56, 0.24], [0.015, 0.56, 0.285], 0.036, 16), roundBox(0.022, 0.06, 0.04, 0.006, 0.07, 0.53, -0.05));

  // ---- Exhaust: header from the port, round the front of the engine, back under it to the peashooter. ----
  B.add(K.chrome, pipe([[-0.04, 0.63, 0.18], [-0.055, 0.632, 0.235], [-0.085, 0.6, 0.293], [-0.108, 0.5, 0.308], [-0.122, 0.37, 0.292], [-0.132, 0.285, 0.235], [-0.139, 0.252, 0.13], [-0.143, 0.25, -0.02], [-0.148, 0.26, -0.18]], 0.0195, { seg: 30, radial: 10 }));
  B.add(K.chrome, turned([[0.03, -0.006], [0.03, 0.01], [0.021, 0.014]], [-0.048, 0.631, 0.2], [-0.2, 0, 1], 16));
  const S0: P3 = [-0.147, 0.257, -0.14], SD: P3 = [-0.012, 0.055, -0.86], at = (t: number): P3 => [S0[0] + SD[0] * t, S0[1] + SD[1] * t, S0[2] + SD[2] * t], L = Math.hypot(...SD);
  B.add(K.chrome, turned([[0.0205, 0], [0.0235, 0.004], [0.0235, 0.05], [0.0265, 0.054], [0.031, 0.1], [0.041, 0.2], [0.0455, 0.27], [0.0465, 0.4], [0.0465, 0.6], [0.0445, 0.655], [0.038, 0.71], [0.0275, 0.755], [0.0225, 0.775], [0.0225, L], [0.0195, L]], S0, SD, 22), turned([[0.0485, -0.008], [0.0485, 0.008]], at(0.52), SD, 22));
  B.add(M.under, turned([[0.0195, 0], [0.0195, -0.001], [0, -0.03]], at(1), SD, 14));
  B.add(M.frame, pipe([[-0.1, 0.33, -0.6], [-0.13, 0.32, -0.6], [-0.152, 0.3, -0.6]], 0.008, { radial: 6 }));

  // ---- Saddle on its springs, pillion pad, grab rail. ----
  const across = (z: number, y: number, rx: number, up: number, dn: number, n = 2.6) => ({ c: [0, y, z] as P3, y: [0, 1, 0] as P3, rx, ry: up, ry2: dn, n });
  B.add(M.vinyl, hull([across(-0.165, 0.812, 0.02, 0.008, 0.01), across(-0.17, 0.81, 0.045, 0.018, 0.02), across(-0.21, 0.806, 0.066, 0.028, 0.04), across(-0.3, 0.794, 0.096, 0.032, 0.046), across(-0.4, 0.788, 0.13, 0.038, 0.054), across(-0.48, 0.796, 0.14, 0.044, 0.06), across(-0.53, 0.806, 0.126, 0.042, 0.058), across(-0.552, 0.814, 0.085, 0.024, 0.026), across(-0.56, 0.816, 0.03, 0.008, 0.01)], 20, 2),
    hull([across(-0.55, 0.838, 0.05, 0.012, 0.012), across(-0.556, 0.838, 0.1, 0.038, 0.048, 4), across(-0.585, 0.838, 0.112, 0.048, 0.058, 4), across(-0.72, 0.84, 0.117, 0.051, 0.058, 4), across(-0.86, 0.842, 0.111, 0.051, 0.058, 4), across(-0.892, 0.842, 0.099, 0.04, 0.048, 4), across(-0.895, 0.842, 0.05, 0.012, 0.012)], 24, 2));
  B.add(M.under, roundBox(0.2, 0.012, 0.3, 0.005, 0, 0.777, -0.72), roundBox(0.16, 0.01, 0.2, 0.004, 0, 0.738, -0.44));
  const seam = (z0: number, z1: number, y: number, x: number, r: number) => pipe(rounded([[-x, z0, r], [x, z0, r], [x, z1, r], [-x, z1, r]], 4).map(([u, z]): P3 => [u, y, z]), 0.0022, { closed: true, seg: 36, radial: 4 });
  B.add(M.black, seam(-0.572, -0.88, 0.8785, 0.1, 0.03));
  B.add(K.chrome, ...both(coil([0.082, 0.712, -0.47], [0.082, 0.75, -0.462], 0.022, 0.0042, 4, 5)));
  B.add(M.frame, pipe([[0.112, 0.818, -0.76], [0.128, 0.83, -0.84], [0.125, 0.862, -0.915], [0.08, 0.895, -0.945], [0, 0.905, -0.952], [-0.08, 0.895, -0.945], [-0.125, 0.862, -0.915], [-0.128, 0.83, -0.84], [-0.112, 0.818, -0.76]], 0.0085, { seg: 34, radial: 8 }), ...both(rod([0.075, 0.8, -0.62], [0.104, 0.713, -0.63], 0.009, 6), rod([0.055, 0.8, -0.8], [0.058, 0.69, -0.795], 0.009, 6)));

  // ---- Side covers: battery box (left), air filter drum (right), triangular tool boxes. ----
  B.add(K.press, lid([[-0.35, 0.655, 0.02], [-0.42, 0.662, 0.05], [-0.612, 0.612, 0.028], [-0.49, 0.43, 0.035], [-0.43, 0.435, 0.03], [-0.35, 0.53, 0.04]], 0.045, 0.142, 0.012), lid([[-0.35, 0.655, 0.02], [-0.42, 0.662, 0.05], [-0.612, 0.612, 0.028], [-0.49, 0.43, 0.035], [-0.43, 0.435, 0.03], [-0.35, 0.53, 0.04]], 0.045, -0.142, 0.012),
    roundBox(0.075, 0.195, 0.15, 0.012, 0.108, 0.595, -0.222, 0, 0, 0, 2));
  B.add(M.gold, ...both(sheet(rounded([[-0.425, 0.598, 0.008], [-0.52, 0.598, 0.02], [-0.505, 0.566, 0.012], [-0.44, 0.572, 0.012]], 4), 0.0015, 0.1652)));
  B.add(M.cream, ...both(sheet(rounded([[-0.43, 0.594, 0.006], [-0.513, 0.594, 0.016], [-0.502, 0.57, 0.01], [-0.444, 0.576, 0.01]], 4), 0.0015, 0.1662)));
  B.add(K.chrome, ...both(turned([[0.011, 0], [0.011, 0.003], [0.006, 0.006], [0, 0.006]], [0.164, 0.63, -0.372], [1, 0, 0], 12)), ...[0.68, 0.51].map((y) => turned([[0.006, 0], [0.006, 0.003], [0, 0.004]], [0.1455, y, -0.16], [1, 0, 0], 8)));
  B.add(K.press, turned([[0, -0.045], [0.07, -0.045], [0.084, -0.03], [0.084, 0.02], [0.08, 0.03], [0.07, 0.036], [0.03, 0.041], [0, 0.042]], [-0.112, 0.592, -0.228], [-1, 0, 0], 32));
  B.add(K.chrome, turned([[0.008, 0], [0.008, 0.004], [0, 0.006]], [-0.153, 0.592, -0.228], [-1, 0, 0], 10));
  B.add(M.black, roundBox(0.16, 0.16, 0.18, 0.02, 0, 0.6, -0.43), roundBox(0.1, 0.16, 0.12, 0.02, 0, 0.58, -0.24));

  // ---- Rear mudguard, tail lamp housing, plate, indicators. ----
  const rg = guardS(RZ, -1, R, 0.412, curve([-14, 0.074], [40, 0.071], [110, 0.066], [152, 0.06]), 0.062);
  const edge = (S: Surf, a0: number, a1: number, n: number, m: number): P3[] => [...Array.from({ length: n }, (_, i) => S(lerp(a0, a1, i / n), 1)), ...Array.from({ length: m }, (_, i) => S(a1, 1 - (2 * i) / m)), ...Array.from({ length: n }, (_, i) => S(lerp(a1, a0, i / n), -1)), ...Array.from({ length: m }, (_, i) => S(a0, -1 + (2 * i) / m))];
  B.add(K.paint, patch(rg, 1, 28, 12, (a, b) => [lerp(-14, 152, a), b * 2 - 1]));
  B.add(K.press, pipe(edge(rg, -14, 152, 26, 6), 0.0042, { straight: true, closed: true, radial: 4 }), ridge(rg, 1, (t) => [lerp(24, 100, t), 0], 0.02, 0.004, 14));
  B.add(M.under, patch(rg, 1, 22, 6, (a, b) => [lerp(-14, 152, a), b * 2 - 1], -0.004, true));
  B.add(M.black, hull([{ c: [0, 0.63, -1.035], y: [0, 1, 0], rx: 0.05, ry: 0.04, ry2: 0.09, n: 3 }, { c: [0, 0.632, -1.07], y: [0, 1, 0], rx: 0.062, ry: 0.052, ry2: 0.1, n: 3 }, { c: [0, 0.632, -1.092], y: [0, 1, 0], rx: 0.062, ry: 0.052, ry2: 0.1, n: 3 }], 24, 1), roundBox(0.178, 0.118, 0.008, 0.004, 0, 0.525, -1.096, 0.05));
  B.add(K.plate, new THREE.PlaneGeometry(0.168, 0.105).rotateY(Math.PI).rotateX(0.05).translate(0, 0.525, -1.1008));
  B.add(K.chrome, turned([[0.042, 0], [0.042, 0.006], [0.037, 0.008]], [0, 0.636, -1.092], [0, 0, -1], 24));
  B.add(K.tail, turned([[0.038, 0.004], [0.036, 0.02], [0.028, 0.027], [0.014, 0.03], [0, 0.031]], [0, 0.636, -1.092], [0, 0, -1], 24));
  const blinker = (bin: Bin, x: number, y: number, z: number, d: number, inner: number) => {
    const m = x > 0 ? K.indL : K.indR;
    bin.add(M.black, rod([inner * Math.sign(x), y, z], [x, y, z], 0.0075, 6));
    bin.add(K.chrome, turned([[0, -0.052], [0.012, -0.048], [0.022, -0.034], [0.0295, -0.01], [0.031, 0.004], [0.028, 0.006]], [x, y, z], [0, 0, d], 16));
    bin.add(m, turned([[0.0285, 0.004], [0.027, 0.014], [0.018, 0.019], [0, 0.021]], [x, y, z], [0, 0, d], 16));
  };
  for (const s of [1, -1]) blinker(B, s * 0.115, 0.625, -1.058, -1, 0.05);

  // ---- Controls below: pegs, levers, kick-start, stands, chain and its case, crash guard. ----
  const peg = (y: number, z: number, x0: number, x1: number) => both(turned([[0, 0], [0.013, 0], [0.013, 0.004], [0.0105, 0.008], [0.0135, 0.02], [0.0105, 0.032], [0.0135, 0.044], [0.0105, 0.056], [0.0135, 0.068], [0.0125, x1 - x0 - 0.004], [0, x1 - x0]], [x0, y, z], [1, 0, -0.06], 9));
  B.add(M.rubber, ...peg(0.285, -0.135, 0.155, 0.25), ...peg(0.36, -0.5, 0.135, 0.215));
  B.add(M.frame, ...both(rod([0.06, 0.265, -0.16], [0.165, 0.285, -0.135], 0.0095, 7), rod([0.09, 0.34, -0.46], [0.14, 0.36, -0.5], 0.009, 7)));
  B.add(M.steel, pipe([[0.15, 0.285, -0.05], [0.158, 0.29, 0.03], [0.162, 0.3, 0.09]], 0.006, { radial: 6 }), pipe([[-0.155, 0.255, -0.08], [-0.17, 0.262, 0.0], [-0.172, 0.285, 0.07]], 0.0065, { radial: 6 }), roundBox(0.03, 0.01, 0.04, 0.004, -0.18, 0.293, 0.08));
  B.add(M.rubber, rod([0.158, 0.3, 0.09], [0.205, 0.3, 0.09], 0.0095, 8));
  B.add(K.chrome, turned([[0.017, 0], [0.017, 0.022], [0, 0.024]], [-0.142, 0.33, -0.165], [-1, 0, 0], 14), pipe([[-0.16, 0.33, -0.165], [-0.168, 0.4, -0.155], [-0.172, 0.5, -0.115], [-0.178, 0.54, -0.095]], (t) => 0.0085 - t * 0.002, { radial: 8 }));
  B.add(M.rubber, rod([-0.178, 0.54, -0.095], [-0.245, 0.55, -0.075], 0.0105, 9));
  B.add(M.frame, pipe([[0.09, 0.225, -0.12], [0.13, 0.2, -0.24], [0.14, 0.185, -0.36]], 0.009, { radial: 6 }), ...both(pipe([[0.07, 0.24, -0.27], [0.1, 0.195, -0.36], [0.105, 0.18, -0.46]], 0.0095, { radial: 6 })), rod([-0.1, 0.185, -0.42], [0.1, 0.185, -0.42], 0.008, 6));
  B.add(K.press, pipe([[-0.066, 0.412, -0.26], [-0.066, 0.44, -0.42], [-0.066, 0.452, -0.6], [-0.066, 0.443, -0.74], [-0.066, 0.4, -0.82]], 0.016, { radial: 8, section: [1.15, 0.8], up: [0, 1, 0] }));
  B.add(M.dark, pipe([[-0.061, 0.385, -0.17], [-0.061, 0.424, -0.69]], 0.0065, { straight: true, radial: 4, section: [1, 0.9] }), pipe([[-0.061, 0.29, -0.17], [-0.061, 0.236, -0.69]], 0.0065, { straight: true, radial: 4 }));
  B.add(M.steel, roundBox(0.01, 0.1, 0.018, 0.004, 0.098, 0.285, -0.665, 0.25), rod([0.1, 0.24, -0.66], [0.1, 0.262, -0.14], 0.004, 5), ...both(turned([[0.0125, 0], [0.0125, 0.012], [0, 0.014]], [0.096, 0.33, RZ], [1, 0, 0], 6)));
  B.add(K.chrome, pipe([[0.02, 0.735, 0.31], [0.12, 0.728, 0.318], [0.215, 0.68, 0.325], [0.245, 0.58, 0.325], [0.215, 0.44, 0.31], [0.12, 0.345, 0.265], [0.03, 0.325, 0.215]], 0.0115, { seg: 24, radial: 7 }), pipe([[-0.02, 0.735, 0.31], [-0.12, 0.728, 0.322], [-0.215, 0.68, 0.335], [-0.245, 0.58, 0.342], [-0.22, 0.44, 0.336], [-0.13, 0.345, 0.32], [-0.03, 0.325, 0.215]], 0.0115, { seg: 24, radial: 7 }));

  // ---- Front end. The fork legs run up at 27 degrees; sliders and mudguard move with the wheel. ----
  const leg = (y: number, x = 0.092, k = 0): P3 => [x, y, FZ - 0.012 - (y - R) * 0.518 + k], UP: P3 = [0, 0.888, -0.46];
  F.add(M.alloy, ...both(turned([[0.0, -0.03], [0.02, -0.03], [0.024, -0.016], [0.0265, 0.03], [0.0265, 0.22], [0.0295, 0.226], [0.0295, 0.246], [0.024, 0.25]], leg(R + 0.012), UP, 16), roundBox(0.03, 0.05, 0.05, 0.012, 0.088, R, FZ)));
  F.add(M.steel, rod([-0.118, R, FZ], [0.118, R, FZ], 0.0095, 8), ...both(turned([[0.016, 0], [0.016, 0.009], [0, 0.011]], [0.112, R, FZ], [1, 0, 0], 6)));
  const fg = guardS(FZ, 1, R, 0.374, curve([30, 0.05], [36, 0.062], [60, 0.0655], [150, 0.066], [204, 0.072]), 0.05), G0 = 32, G1 = 204;
  F.add(K.paint, patch(fg, -1, 28, 12, (a, b) => [lerp(G0, G1, a), b * 2 - 1]), pipe(edge(fg, G0, G1, 26, 6), 0.0042, { straight: true, closed: true, radial: 4 }));
  F.add(M.under, patch(fg, -1, 22, 6, (a, b) => [lerp(G0, G1, a), b * 2 - 1], -0.004, true));
  const stay = (a: number, y: number, z: number) => {
    const q = fg(a, 1);
    return pipe([[0.082, y, z], [0.079, lerp(y, q[1], 0.6), lerp(z, q[2], 0.6)], [q[0] + 0.001, q[1] + 0.012, q[2]]], 0.0058, { radial: 6 });
  };
  F.add(K.paint, ...both(stay(68, R + 0.03, FZ + 0.012), stay(150, R + 0.045, FZ - 0.03), stay(188, R, FZ - 0.025)));
  // Brake caliper and its hose, on the left.
  F.add(M.black, roundBox(0.045, 0.1, 0.052, 0.012, 0.062, R + 0.085, FZ - 0.108, -0.75), roundBox(0.014, 0.05, 0.05, 0.005, 0.078, R + 0.075, FZ - 0.07, -0.6), pipe([[0.075, R + 0.13, FZ - 0.14], [0.085, 0.58, 0.51], [0.075, 0.72, 0.42]], 0.0045, { radial: 5 }));

  // ---- What only turns: shrouds, nacelle with headlamp and pilots, instruments, handlebar. ----
  H.add(K.paint, ...both(turned([[0.0325, 0], [0.0345, 0.004], [0.0345, 0.2], [0.036, 0.25], [0.039, 0.34], [0.039, 0.5], [0.034, 0.515], [0.02, 0.522], [0, 0.523]], leg(0.535), UP, 18)));
  H.add(M.black, ...both(turned([[0.0365, 0], [0.0385, 0.003], [0.0385, 0.016], [0.0365, 0.019]], leg(0.79), UP, 18)), roundBox(0.2, 0.035, 0.075, 0.012, 0, 0.79, 0.425, -0.48));
  const LY = 0.93, Z = (z: number, y: number, rx: number, up: number, dn: number, n = 2) => ({ c: [0, y, z] as P3, y: [0, 1, 0] as P3, rx, ry: up, ry2: dn, n });
  H.add(K.paint, hull([Z(0.506, LY, 0.099, 0.099, 0.099), Z(0.49, LY + 0.001, 0.103, 0.104, 0.102), Z(0.45, LY + 0.004, 0.11, 0.107, 0.098, 2.1), Z(0.4, LY + 0.014, 0.124, 0.1, 0.086, 2.4), Z(0.345, LY + 0.03, 0.131, 0.085, 0.07, 2.8), Z(0.295, LY + 0.048, 0.122, 0.062, 0.052, 3), Z(0.262, LY + 0.06, 0.098, 0.042, 0.036, 3), Z(0.25, LY + 0.063, 0.05, 0.015, 0.012, 3)], 32, 3));
  const lamp: P3 = [0, LY, 0.522], fwd: P3 = [0, 0, 1];
  H.add(K.chrome, turned([[0.1005, -0.028], [0.1035, -0.024], [0.1035, -0.004], [0.101, -0.002], [0.1035, 0.0], [0.1045, 0.016], [0.1, 0.027], [0.092, 0.031], [0.087, 0.026]], lamp, fwd, 40));
  // Peak over the lens.
  const peak: Surf = (a, b) => {
    const k = b * Math.cos(clamp(a, -1, 1) * 1.25) ** 0.8;
    return [Math.sin(a * 1.05) * (0.104 + 0.004 * k), LY + Math.cos(a * 1.05) * (0.104 + 0.004 * k) + 0.001, 0.534 + 0.058 * k];
  };
  H.add(K.chrome, patch(peak, 1, 18, 4, (a, b) => [a * 2 - 1, b]), patch(peak, 1, 18, 4, (a, b) => [a * 2 - 1, b], -0.0025, true));
  H.add(K.head, turned([[0.088, 0.014], [0.06, 0.004], [0.03, -0.002], [0.0, -0.004]], lamp, fwd, 28), turned([[0.024, 0.0], [0.024, 0.018], [0.017, 0.024], [0, 0.026]], lamp, fwd, 16), ...both(turned([[0.0125, 0.012], [0.01, 0.018], [0, 0.021]], [0.105, 1.004, 0.452], [0.12, 0.1, 1], 12)));
  H.add(K.glass, turned([[0.0895, 0.025], [0.08, 0.034], [0.055, 0.043], [0.025, 0.047], [0, 0.048]], lamp, fwd, 28));
  H.add(K.paint, ...both(hull([{ c: [0.088, 0.995, 0.39], y: [0, 1, 0], rx: 0.012, ry: 0.012 }, { c: [0.099, 1.0, 0.42], y: [0, 1, 0], rx: 0.019, ry: 0.019 }, { c: [0.1045, 1.003, 0.441], y: [0, 1, 0], rx: 0.0195, ry: 0.0195 }], 12, 2)));
  H.add(K.chrome, ...both(turned([[0.0195, -0.004], [0.021, 0], [0.021, 0.01], [0.0165, 0.014], [0.013, 0.01]], [0.105, 1.004, 0.448], [0.12, 0.1, 1], 16)));
  // Speedometer and fuel gauge sunk in the nacelle, ignition switch.
  const N: P3 = [0, 0.97, -0.2], up = 1.053;
  H.add(K.chrome, turned([[0.049, -0.012], [0.051, 0.0], [0.048, 0.006], [0.043, 0.004]], [0.0, up, 0.356], N, 28), turned([[0.017, -0.01], [0.018, 0], [0.0155, 0.004], [0.014, 0.002]], [0.062, up - 0.008, 0.316], N, 16), turned([[0.017, -0.01], [0.018, 0], [0.0155, 0.004], [0.014, 0.002]], [-0.062, up - 0.008, 0.316], N, 16));
  H.add(M.dial, turned([[0.0435, 0.003], [0, 0.0032]], [0, up, 0.356], N, 24), turned([[0.0145, 0.0015], [0, 0.0016]], [0.062, up - 0.008, 0.316], N, 12));
  H.add(M.black, turned([[0.0145, 0.0015], [0, 0.0016]], [-0.062, up - 0.008, 0.316], N, 12), turned([[0.026, 0.0038], [0, 0.004]], [0, up, 0.356], N, 20));
  H.add(M.red, place(new THREE.BoxGeometry(0.0025, 0.0012, 0.034), 0.013, up + 0.0088, 0.348, 0.37, 0.8, 0));
  // Handlebar on two risers, grips, levers, switch boxes, reservoir, mirrors.
  const bar: P3[] = [[0, 1.062, 0.292], [0.075, 1.064, 0.29], [0.13, 1.08, 0.28], [0.19, 1.112, 0.258], [0.25, 1.122, 0.232], [0.32, 1.118, 0.195], [0.388, 1.112, 0.16]];
  H.add(K.chrome, pipe([...bar.slice(1).reverse().map(([x, y, z]): P3 => [-x, y, z]), ...bar], 0.0112, { seg: 32, radial: 8 }), ...both(turned([[0.016, 0], [0.016, 0.05], [0.012, 0.054], [0, 0.054]], [0.048, 1.022, 0.294], [0, 1, 0], 14)));
  const gd = (x: number): P3 => [x, lerp(1.12, 1.112, (x - 0.29) / 0.1), lerp(0.2115, 0.1595, (x - 0.29) / 0.1)];
  const grip: P2[] = [[0.0115, 0], [0.021, 0.002], [0.021, 0.007]];
  for (let i = 0; i < 6; i++) grip.push([0.0162, 0.011 + i * 0.017], [0.0178, 0.0185 + i * 0.017]);
  grip.push([0.0195, 0.115], [0.0195, 0.121], [0.017, 0.124], [0, 0.124]);
  H.add(M.rubber, ...both(turned(grip, gd(0.281), [0.1, -0.008, -0.052], 11)));
  H.add(M.black, ...both(place(roundBox(0.044, 0.046, 0.046, 0.008, 0, 0, 0), 0.258, 1.116, 0.226, 0, 0.45), place(roundBox(0.03, 0.026, 0.04, 0.006, 0, 0, 0), 0.228, 1.122, 0.252, 0, 0.45),
    pipe([[0.225, 1.12, 0.265], [0.26, 1.118, 0.278], [0.32, 1.112, 0.255], [0.375, 1.108, 0.218]], (t) => 0.0068 - 0.0015 * Math.sin(t * 3), { seg: 9, radial: 6, section: [1, 0.7] }), ball(0.0085, 0.0085, 0.0085, 0.378, 1.108, 0.216, 8, 6)),
    place(roundBox(0.055, 0.034, 0.042, 0.006, 0, 0, 0), -0.205, 1.15, 0.258, 0, -0.4), rod([-0.21, 1.12, 0.256], [-0.21, 1.14, 0.256], 0.012, 8));
  H.add(M.red, place(roundBox(0.01, 0.008, 0.012, 0.002, 0, 0, 0), -0.262, 1.141, 0.22, 0, -0.45));
  H.add(M.gold, place(roundBox(0.012, 0.008, 0.014, 0.002, 0, 0, 0), 0.262, 1.136, 0.208, 0, 0.45));
  H.add(M.rubber, pipe([[0.222, 1.12, 0.272], [0.17, 1.13, 0.335], [0.11, 1.07, 0.36], [0.1, 1.02, 0.345]], 0.0042, { radial: 5 }), pipe([[-0.21, 1.14, 0.278], [-0.17, 1.12, 0.335], [-0.12, 1.02, 0.345], [-0.12, 0.88, 0.37], [-0.03, 0.78, 0.44], [0.06, 0.72, 0.43]], 0.0045, { radial: 5 }), pipe([[-0.24, 1.105, 0.225], [-0.16, 1.06, 0.26], [-0.09, 0.98, 0.275], [-0.035, 0.86, 0.33]], 0.004, { radial: 5 }), pipe([[0.24, 1.105, 0.225], [0.16, 1.06, 0.262], [0.09, 0.985, 0.275], [0.035, 0.86, 0.33]], 0.004, { radial: 5 }));
  for (const s of [1, -1]) {
    H.add(K.chrome, pipe([[s * 0.228, 1.125, 0.252], [s * 0.236, 1.18, 0.256], [s * 0.262, 1.262, 0.245], [s * 0.302, 1.306, 0.226]], 0.0052, { radial: 7 }));
    const at: P3 = [s * 0.335, 1.325, 0.205], d: P3 = [-s * 0.16, 0.02, -1];
    H.add(K.chrome, turned([[0.0, -0.024], [0.02, -0.022], [0.04, -0.012], [0.05, 0], [0.0505, 0.005], [0.0475, 0.006]], at, d, 24));
    H.add(M.steel, turned([[0.0475, 0.004], [0, 0.0045]], at, d, 24));
    blinker(H, s * 0.158, 0.79, 0.455, 1, 0.09);
  }
  H.add(K.plate, new THREE.PlaneGeometry(0.15, 0.094).rotateX(-0.12).translate(0, 0.765, 0.5025));
  H.add(M.black, roundBox(0.158, 0.102, 0.006, 0.003, 0, 0.765, 0.498, -0.12), roundBox(0.03, 0.03, 0.06, 0.006, 0, 0.785, 0.467));
  return { B, F, H, front: wheel(R, true), rear: wheel(R, false) };
}
let made: { R: number; p: ReturnType<typeof parts> } | null = null;

/** 350 cc single-cylinder motorcycle with its rider. */
export function buildBike(def: CarDef, look: CarLook, mounts: [number, number, number][], wheelRadius: number, suspRest: number): BuiltCar {
  const { root, body, pivots, spinners, groundY } = rideRig(mounts, wheelRadius, suspRest, mounts[0][2] - FZ);
  const paint = paintMaterial(look.color, look.finish), dent: THREE.Mesh[] = [];
  const glass = reflect(new THREE.MeshPhysicalMaterial({ color: 0xdfe6e8, roughness: 0.04, transparent: true, opacity: 0.2, depthWrite: false }), 1.2);
  const headLamp = new THREE.MeshStandardMaterial({ color: 0xc4c9cd, emissive: 0xfff3dc, emissiveIntensity: 0.4, roughness: 0.25, metalness: 0.6 });
  const tailLamp = new THREE.MeshPhysicalMaterial({ color: 0x7a0508, emissive: 0xff0a0a, emissiveIntensity: 0.6, roughness: 0.1, clearcoat: 1 });
  const indL = shared.amber.clone(), indR = shared.amber.clone();
  const swap = new Map<THREE.Material, THREE.Material>([[K.paint, paint], [K.chrome, shared.chrome], [K.glass, glass], [K.head, headLamp], [K.tail, tailLamp], [K.indL, indL], [K.indR, indR], [K.plate, squarePlate(look.plate, false)]]);
  if (made?.R !== wheelRadius) made = { R: wheelRadius, p: parts(wheelRadius) };
  const p = made.p, big = new Set<THREE.Material>([paint, M.vinyl, M.fins]);
  const st = p.B.flush(body, { swap, shadow: (m) => big.has(m) }), press = st.get(K.press)!;
  press.material = paint;
  dent.push(st.get(paint)!, press);
  const rig = steerRig(pivots[0], body, [0, wheelRadius, FZ], [0, 0.93, 0.335], [0, 0.888, -0.46], 'axis');
  dent.push(p.F.flush(rig.fork, { ink: true, swap }).get(paint)!, p.H.flush(rig.bars, { ink: true, swap, shadow: (m) => m === paint }).get(paint)!);

  // ---- Rider: hands on the grips, boots on the pegs. ----
  const man = figure({
    hip: v3([0, 0.913, -0.37]), lean: 0.2, hands: [v3([0.335, 1.117, 0.187]), v3([-0.335, 1.117, 0.187])], feet: [v3([0.2, 0.362, -0.1]), v3([-0.2, 0.362, -0.1])],
    shirt: 0x2d3a4f, pants: 0x2a2a30, helmet: 0x111111, jacket: 0x8a8f96,
  });
  const arms = man.userData.arms as Arm[];
  ink(man);
  for (const a of arms) {
    ink(a.upper);
    ink(a.fore);
  }
  body.add(man);
  driveArms(arms, rig.steer);

  for (const [i, w] of [[0, p.front], [2, p.rear]] as const) {
    w.flush(spinners[i], { ink: true, swap });
    for (const m of spinners[i].children) m.position.x = -mounts[i][0];
  }
  contactShadow(body, 0.8, def.length * 1.1);
  const glow = look.underglow >= 0 ? buildUnderglow(root, look.underglow, { W: 0.4, L: 1.9, groundY, sill: 0.24, half: 0.12, zc: 0, inset: 0.05, cross: false }) : null;
  const dz = body.position.z;
  return {
    root, pivots, spinners, paint, dentable: dent, headLamp, tailLamp, indL, indR, glow,
    headPos: [0.03, -0.03].map((x) => new THREE.Vector3(x, groundY + 0.93, 0.58 + dz)),
    exhaust: new THREE.Vector3(-0.159, groundY + 0.312, -1.01 + dz), groundY, rider: man,
    seat: () => ({
      kind: 'bike', eye: new THREE.Vector3(0, groundY + 1.56, -0.24 + dz), back: new THREE.Vector3(0, groundY + 1.68, -0.2 + dz), pitch: 0.27, fov: 66,
      dials: { p: new THREE.Vector3(0, 1.053 + 0.0045 * 0.979, 0.356 - 0.0045 * 0.202), tilt: Math.atan2(0.97, 0.2), w: 0.083, h: 0.083, hood: false },
      bars: { turn: rig.steer, off: body.position }, hide: man.children.filter((m) => (m as THREE.Mesh).isMesh),
    }),
  };
}
