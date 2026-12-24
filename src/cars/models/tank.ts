import * as THREE from 'three/webgpu';
import { floor, mix, mx_noise_float, positionLocal, step, vec3 } from 'three/tsl';
import type { CarDef } from '../catalog';
import type { BuiltCar, CarLook } from '../CarModel';
import { camoPaint, soldier, stencil } from './gunTruck';
import { V, box, decal, lamps, merge, Parts, pathTube, placed, restGround, shadowAndGlow, tube, wheelRig } from './kit';
import { block, bolts, cleanUV, flushPlain, frame, loops, mirrored, plateZ, prism, skin, slabB, treadUV, turned, type P2, type P3 } from './solid';

/**
 * The DRDO Arjun Mk1A main battle tank, laid out from profile and plan drawings and photographs of
 * the Mk1A (sizes in the catalogue entry): a long hull with a shallow tread-plate glacis sunk
 * between two high fenders with rounded noses, bolted side skirts, seven dual road wheels a side,
 * raised engine-deck boxes with the round exhaust port on the left, two fuel drums over a
 * beam across the stern; a low turret whose cheeks are arrow-shaped reactive-armour wedges either side
 * of a square mantlet in a canvas cover, gunner's sight doors, drum-shaped panoramic sight, remote
 * weapon station, laser-warning heads, swivelling smoke dischargers, bustle boxes in a tube
 * frame, and the long 120 mm gun with thermal sleeve, fume extractor and muzzle reference.
 *
 * Moving parts stay out of the draw-call merge (see models/index): the turret (turns to the
 * aim, the gun elevates and its barrel recoils; Weapons drives them by name) and the running gear,
 * whose wheels spin and whose track links run round by how far each side of the hull really
 * travelled, so they counter-rotate in a pivot turn. The sim's four wheels are hidden. Paint is
 * the body colour; stripes pick the camouflage (0 plain, 1 woodland, 2 the army's sand, green and
 * brown), both in the Mk1A's square-edged patches.
 */

const std = (color: number, roughness: number, metalness = 0) => new THREE.MeshStandardMaterial({ color, roughness, metalness });
const mats = {
  black: std(0x141517, 0.6, 0.2),
  rubber: std(0x1a1a1b, 1),
  steel: std(0x3d3f42, 0.4, 0.8),
  gunmetal: std(0x222426, 0.4, 0.8),
  canvas: std(0x17181a, 0.8),
  green: std(0x243a24, 0.6),
  sand: std(0xb9a480, 0.6),
  kit: std(0x56553a, 1),
  red: std(0x9c1512, 0.6),
  cable: std(0x8d9091, 0.4, 0.8),
  sight: new THREE.MeshPhysicalMaterial({ color: 0x0a1820, roughness: 0.05, metalness: 0.5, clearcoat: 1 }),
};
/** Road wheels are painted singly, whatever pot was open. */
const WHEEL_COLORS = [0x43231b, 0x26362a, 0xb09a74, 0x43231b, 0xb09a74, 0x26362a, 0x43231b, 0x26362a];

/** Track centre line (x), track width and thickness; deck, fender top, belly, half-width over the skirts. */
const XC = 1.55, TW = 0.58, TT = 0.08, DECK = 1.45, FEND = 1.42, BELLY = 0.45, SX = 1.925;
/** Turret ring (z), the gun's trunnion in turret space. */
const RING_Z = -0.25, TRUN = { y: 0.37, z: 1.45 };
/** The muzzle in the gun group's frame (10.6 m overall with the gun forward). */
export const TANK_MUZZLE = new THREE.Vector3(0, 0, 5.56);
/** Running gear (body space): road wheels, idler, sprocket, return rollers. */
const RW_R = 0.335, RW_Y = RW_R + TT;
const RW_Z = Array.from({ length: 7 }, (_, i) => 2.36 - i * 0.81);
const IDLER = { z: 3.24, y: 0.77, r: 0.27 };
const SPROCKET = { z: -3.12, y: 0.72, r: 0.31 };
const ROLLERS = [2.0, 0.72, -0.6, -1.95];
const ROLLER_R = 0.09, ROLLER_Y = 0.94;

const pair = (...g: THREE.BufferGeometry[]) => g.flatMap((q) => [q, mirrored(q)]);

// ---------------------------------------------------------------------------
// Tracks

/** Convex hull (monotone chain) of points in a plane; counter-clockwise. */
function hull2(pts: [number, number][]) {
  const p = pts.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cross = (o: [number, number], a: [number, number], b: [number, number]) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lo: [number, number][] = [], up: [number, number][] = [];
  for (const q of p) {
    while (lo.length >= 2 && cross(lo[lo.length - 2], lo[lo.length - 1], q) <= 0) lo.pop();
    lo.push(q);
  }
  for (let i = p.length - 1; i >= 0; i--) {
    const q = p[i];
    while (up.length >= 2 && cross(up[up.length - 2], up[up.length - 1], q) <= 0) up.pop();
    up.push(q);
  }
  return lo.slice(0, -1).concat(up.slice(0, -1));
}

/**
 * The belt's centre line in the side plane (z, y): wrapped round the road wheels, idler, sprocket
 * and return rollers, resampled evenly. Runs front to rear along the bottom (the way the links
 * move when driving forwards), so a scroll of +distance moves the links with the ground.
 */
function trackPath() {
  const circles: [number, number, number][] = [
    ...RW_Z.map((z) => [z, RW_Y, RW_R + TT / 2] as [number, number, number]),
    [IDLER.z, IDLER.y, IDLER.r + TT / 2],
    [SPROCKET.z, SPROCKET.y, SPROCKET.r + TT / 2],
    ...ROLLERS.map((z) => [z, ROLLER_Y, ROLLER_R + TT / 2] as [number, number, number]),
  ];
  const pts: [number, number][] = [];
  for (const [z, y, r] of circles) for (let i = 0; i < 48; i++) pts.push([z + Math.cos((i / 48) * Math.PI * 2) * r, y + Math.sin((i / 48) * Math.PI * 2) * r]);
  const poly = hull2(pts).reverse(); // clockwise in (z, y): along the bottom towards −z
  // Start at the bottom under the front road wheel.
  let start = 0, best = Infinity;
  poly.forEach(([z, y], i) => {
    const d = Math.abs(z - RW_Z[0]) + y * 4;
    if (d < best) {
      best = d;
      start = i;
    }
  });
  const ring = poly.slice(start).concat(poly.slice(0, start));
  ring.push(ring[0]);
  let total = 0;
  const seg: number[] = [];
  for (let i = 0; i < ring.length - 1; i++) {
    const l = Math.hypot(ring[i + 1][0] - ring[i][0], ring[i + 1][1] - ring[i][1]);
    seg.push(l);
    total += l;
  }
  const n = Math.round(total / 0.05);
  const out: [number, number][] = [];
  let k = 0, acc = 0;
  for (let i = 0; i < n; i++) {
    const s = (i / n) * total;
    while (k < seg.length - 1 && acc + seg[k] < s) acc += seg[k++];
    const t = seg[k] > 0 ? (s - acc) / seg[k] : 0;
    out.push([ring[k][0] + (ring[k + 1][0] - ring[k][0]) * t, ring[k][1] + (ring[k + 1][1] - ring[k][1]) * t]);
  }
  return { pts: out, total };
}

/** One link, running along z with its outer face down (−y): shoe with a rubber pad each side, end connectors, guide horn. */
function trackLink(pitch: number) {
  const l = pitch * 0.86, w = TW / 2, horn = new THREE.CylinderGeometry(0.014, 0.05, 0.09, 4, 1, true).rotateY(Math.PI / 4).scale(0.6, 1, 1.1).translate(0, 0.063, 0);
  const metal = [box(TW - 0.07, 0.036, l, 0, 0.004, 0), ...[1, -1].map((s) => box(0.05, 0.05, pitch * 0.62, s * (w - 0.025), 0.002, pitch / 2)), horn];
  return { metal: merge(metal), pads: merge([1, -1].map((s) => box(0.2, 0.03, l * 0.8, s * 0.135, -TT / 2 + 0.013, 0))) };
}

// ---------------------------------------------------------------------------
// Wheels (axle along x, outer face +x; the right side's are turned round)

/** Dual road wheel: two rubber-tyred halves, the outer a dished disc with a ring of twelve lightening holes and a big bolted hub. */
function roadWheel() {
  const rimR = 0.268, ax: P3 = [1, 0, 0], o: P3 = [0.16, 0, 0], ring = (n: number, r: number, x: number, off = 0) => Array.from({ length: n }, (_, i): P3 => [o[0] + x, Math.cos(((i + off) / n) * Math.PI * 2) * r, Math.sin(((i + off) / n) * Math.PI * 2) * r]);
  const band: P2[] = [[rimR, -0.1], [RW_R - 0.02, -0.1], [RW_R, -0.085], [RW_R, 0.085], [RW_R - 0.02, 0.1], [rimR, 0.1]];
  const rubber = [turned(band, o, ax, 30), turned(band.slice(1), [-0.16, 0, 0], ax, 24)];
  const disc = [
    turned([[rimR, 0.096], [rimR - 0.022, 0.1], [0.222, 0.03], [0.13, 0.022], [0.112, 0.05], [0.09, 0.052], [0.084, 0.102], [0.066, 0.12], [0, 0.122]], o, ax, 28),
    turned([[rimR - 0.03, -0.1], [rimR - 0.02, 0.1]], [-0.16, 0, 0], ax, 16), turned([[rimR, 0.03], [0.12, 0.05], [0, 0.05]], [-0.16, 0, 0], [-1, 0, 0], 16),
    bolts(ring(10, 0.101, 0.049, 0.5), ax, 0.011, 0.014),
  ];
  const dark = ring(12, 0.178, 0.0275).map((p) => placed(new THREE.CircleGeometry(0.026, 8).rotateY(Math.PI / 2), ...p));
  return { rubber: merge(rubber), disc: merge(disc), dark: merge(dark) };
}

/** Drive sprocket: two toothed rings on a drum hub. */
function sprocket() {
  const teeth = 13, r = SPROCKET.r, root = r - 0.06;
  const s = new THREE.Shape();
  for (let i = 0; i < teeth; i++) {
    const a0 = (i / teeth) * Math.PI * 2, da = (Math.PI * 2) / teeth;
    const pt = (a: number, rr: number) => [Math.cos(a) * rr, Math.sin(a) * rr] as const;
    const steps: [number, number][] = [[a0, root], [a0 + da * 0.3, r], [a0 + da * 0.55, r], [a0 + da * 0.85, root]];
    steps.forEach(([a, rr], k) => {
      const [x, y] = pt(a, rr);
      if (i === 0 && k === 0) s.moveTo(x, y);
      else s.lineTo(x, y);
    });
  }
  s.closePath();
  const hole = new THREE.Path();
  hole.absarc(0, 0, 0.12, 0, Math.PI * 2, true);
  s.holes.push(hole);
  const geos: THREE.BufferGeometry[] = [];
  for (const sx of [1, -1]) geos.push(new THREE.ExtrudeGeometry(s, { depth: 0.05, bevelEnabled: false, curveSegments: 3 }).rotateY(Math.PI / 2).translate(sx * 0.17 - 0.025, 0, 0));
  geos.push(new THREE.CylinderGeometry(0.2, 0.2, 0.36, 18).rotateZ(Math.PI / 2));
  geos.push(new THREE.CylinderGeometry(0.1, 0.12, 0.5, 12).rotateZ(Math.PI / 2));
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    geos.push(placed(new THREE.CylinderGeometry(0.016, 0.016, 0.52, 6).rotateZ(Math.PI / 2), 0, Math.cos(a) * 0.15, Math.sin(a) * 0.15));
  }
  return merge(geos);
}

// ---------------------------------------------------------------------------

/**
 * Army paint in the Mk1A's square-edged patches: noise read once per cell of a coarse grid, so the
 * patches have stepped outlines; big enough to run over several panels.
 */
function tankPaint(color: number, finish: CarLook['finish'], pattern: number) {
  return camoPaint(color, finish, 0, {
    dust: [1.15, 0.5],
    most: 0.3,
    camo: (base) => {
      if (!pattern) return base;
      const cell = vec3(0.31, 0.19, 0.34), at = floor(positionLocal.add(vec3(20.07, 20.03, 20.11)).div(cell)).mul(cell);
      const f = vec3(0.75, 0.9, 0.62);
      const n1 = mx_noise_float(at.mul(f)), n2 = mx_noise_float(at.mul(f).mul(1.2).add(vec3(17.3, 4.1, 9.7)));
      const green = vec3(0.02, 0.04, 0.019), brown = vec3(0.062, 0.017, 0.013);
      return pattern === 1
        ? mix(mix(base, green, step(0.02, n1)), vec3(0.06, 0.036, 0.02), step(0.17, n2))
        : mix(mix(mix(base, vec3(0.5, 0.36, 0.21), 0.85), green, step(-0.02, n1)), brown, step(0.16, n2));
    },
  });
}

export interface Tank { car: BuiltCar; turret: THREE.Group; running: THREE.Group }

/** Builds the tank; turret and running gear come back separately (they move), see models/index. */
export function buildTank(def: CarDef, look: CarLook, mounts: [number, number, number][], wheelRadius: number, suspRest: number): Tank {
  const root = new THREE.Group();
  const groundY = restGround(def.params, mounts, wheelRadius, suspRest);
  const body = new THREE.Group();
  body.position.y = groundY;
  root.add(body);
  // The sim's four wheels: pivots for CarView, nothing drawn in them.
  const { pivots, spinners } = wheelRig(root, mounts);
  const paint = tankPaint(look.color, look.finish, look.stripes);
  const L = lamps();
  const parts = new Parts();
  const stencilMat = new THREE.MeshStandardMaterial({ map: stencil(look.plate), roughness: 0.6 });

  // ---- Hull between the tracks: shallow glacis from a sharp nose, belly, upright stern. ----
  const HX = 1.2, G0: P2 = [3.56, 1.02], G1: P2 = [1.72, DECK];
  parts.add(paint, prism([[G0[0], G0[1]], [2.72, BELLY], [-3.1, BELLY], [-3.56, 0.72], [-3.6, DECK - 0.02], [-1.2, DECK], [G1[0], G1[1]]], -HX, HX, 0.012));
  parts.add(mats.black, box(2.3, 0.02, 5.6, 0, BELLY - 0.008, -0.2));
  const sl = Math.hypot(G0[0] - G1[0], G1[1] - G0[1]), gn: P3 = [0, (G0[0] - G1[0]) / sl, (G1[1] - G0[1]) / sl];
  /** A point on the glacis: across x, `t` metres up from the nose, `d` proud. */
  const onG = (x: number, t: number, d = 0): P3 => [x, G0[1] + ((G1[1] - G0[1]) * t) / sl + gn[1] * d, G0[0] - ((G0[0] - G1[0]) * t) / sl + gn[2] * d];
  const tile = (x0: number, x1: number, t0: number, t1: number, h: number, b = 0.006, at = 0) =>
    loops([[onG(x0, t0, at), onG(x1, t0, at), onG(x1, t1, at), onG(x0, t1, at)], [onG(x0, t0, at + h), onG(x1, t0, at + h), onG(x1, t1, at + h), onG(x0, t1, at + h)]], b);
  // Reactive-armour boxes under tread plate: a wide pair of rows, the centre pair standing prouder at the nose.
  const era: [number, number, number, number, number][] = [[-0.56, 0.56, 0.02, 0.5, 0.075]];
  for (const s of [1, -1]) era.push([s * 0.6, s * 1.0, 0.56, 1.02, 0.055]);
  for (const [a, b] of [[-0.56, -0.005], [0.005, 0.56]]) era.push([a, b, 0.52, 1.02, 0.055]);
  for (const [a, b] of [[-1.0, -0.72], [0.05, 0.52], [0.53, 1.0]]) era.push([a, b, 1.035, 1.5, 0.05]);
  for (const [a, b, t0, t1, h] of era) {
    parts.add(paint, treadUV(tile(Math.min(a, b), Math.max(a, b), t0, t1, h)));
    // Square access covers let into each box, with their pull and corner screws.
    const w = Math.abs(b - a), n = w > 0.8 ? 2 : 1;
    for (let i = 0; i < n; i++) {
      const cx = Math.min(a, b) + (w * (i + 0.5)) / n, ct = (t0 + t1) / 2, q = 0.105;
      const loop = (k: number): P3[] => [onG(cx - k, ct - k, h - 0.001), onG(cx + k, ct - k, h - 0.001), onG(cx + k, ct + k, h - 0.001), onG(cx - k, ct + k, h - 0.001)];
      parts.add(mats.black, frame(loop(q + 0.006), loop(q), gn, 0.003, 0));
      parts.add(paint, tile(cx - q, cx + q, ct - q, ct + q, 0.006, 0.003, h), bolts([[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([i, j]) => onG(cx + i * (q - 0.02), ct + j * (q - 0.02), h + 0.006)), gn, 0.009, 0.006));
      parts.add(mats.black, block(0.07, 0.012, 0.014, ...onG(cx, ct + 0.06, h + 0.01), 0.003));
    }
  }
  // Toothed lip under the nose tile and the lower plate's bolted box with its round cover.
  for (let i = 0; i < 6; i++) parts.add(paint, block(0.03, 0.05, 0.05, -0.45 + i * 0.18, 1.035, 3.57, 0.006));
  const lw = Math.atan2(G0[0] - 2.72, G0[1] - BELLY), lp = (x: number, t: number, d: number): P3 => [x, G0[1] - t * Math.cos(lw) - d * Math.sin(lw), G0[0] - t * Math.sin(lw) + d * Math.cos(lw)];
  const lower = (x0: number, x1: number, t0: number, t1: number, h: number) => loops([0, h].map((d): P3[] => [lp(x0, t0, d), lp(x1, t0, d), lp(x1, t1, d), lp(x0, t1, d)]), 0.008);
  const ln: P3 = [0, -Math.sin(lw), Math.cos(lw)];
  parts.add(paint, lower(-0.48, 0.48, 0.1, 0.5, 0.07), bolts(Array.from({ length: 9 }, (_, i) => -0.44 + i * 0.11).flatMap((x) => [lp(x, 0.13, 0.07), lp(x, 0.47, 0.07)]), ln, 0.012, 0.009));
  parts.add(paint, turned([[0.1, 0], [0.1, 0.012], [0.09, 0.018], [0, 0.018]], lp(-0.32, 0.3, 0.07), ln, 24));
  parts.add(stencilMat, decal(0.56, 0.105, V(...lp(0.08, 0.3, 0.073)), V(...ln), V(1, 0, 0), [0, 0, 1, 1]));
  // Tow eyes with red shackles on the nose, one each side; red hooks on the glacis edges.
  for (const s of [1, -1]) {
    parts.add(paint, block(0.05, 0.16, 0.2, s * 0.66 - 0.06, 0.93, 3.52, 0.012), block(0.05, 0.16, 0.2, s * 0.66 + 0.06, 0.93, 3.52, 0.012));
    parts.add(mats.red, placed(new THREE.TorusGeometry(0.062, 0.021, 7, 12, Math.PI * 1.5), s * 0.66, 0.86, 3.61, 0.3, 0, Math.PI * 0.75), tube({ x: s * 0.66 - 0.1, y: 0.94, z: 3.58 }, { x: s * 0.66 + 0.1, y: 0.94, z: 3.58 }, 0.024, 10));
    parts.add(mats.red, block(0.06, 0.13, 0.12, s * 1.05, 1.2, 3.02, 0.016));
  }
  // Headlamps in open-fronted armoured boxes on the glacis, indicators beside them.
  for (const s of [1, -1]) {
    const x = s * 0.8, y = 1.165, z = 3.3;
    parts.add(paint, block(0.36, 0.022, 0.3, x, y + 0.12, z - 0.02, 0.006), ...[-1, 1].map((q) => block(0.022, 0.24, 0.3, x + q * 0.17, y, z - 0.02, 0.006)), block(0.36, 0.24, 0.03, x, y, z - 0.17, 0.006), block(0.36, 0.022, 0.3, x, y - 0.12, z - 0.02, 0.006));
    parts.add(mats.black, box(0.32, 0.2, 0.004, x, y, z - 0.152), turned([[0.05, -0.12], [0.086, -0.07], [0.09, 0.01], [0.082, 0.012]], [x + s * 0.05, y - 0.005, z], [0, 0, 1], 24));
    parts.add(mats.cable, turned([[0.03, -0.055], [0.06, -0.035], [0.082, 0]], [x + s * 0.05, y - 0.005, z], [0, 0, 1], 24));
    parts.add(L.headLamp, turned([[0.079, 0], [0.05, 0.012], [0, 0.018]], [x + s * 0.05, y - 0.005, z - 0.006], [0, 0, 1], 24));
    parts.add(s > 0 ? L.indL : L.indR, block(0.055, 0.055, 0.03, x - s * 0.11, y + 0.04, z, 0.012));
    parts.add(mats.black, block(0.055, 0.055, 0.03, x - s * 0.11, y - 0.05, z, 0.012));
  }
  // Driver: hatch right of centre just ahead of the ring, two periscopes, the big night-sight box.
  const dv: P3 = [-0.33, DECK - 0.012, 1.62];
  parts.add(paint, turned([[0.34, 0], [0.34, 0.03], [0.32, 0.04], [0.3, 0.04], [0.29, 0.062], [0.12, 0.085], [0, 0.088]], dv, [0, 1, 0], 32), block(0.12, 0.05, 0.22, dv[0] - 0.36, dv[1] + 0.03, dv[2], 0.012));
  parts.add(mats.black, tube({ x: dv[0] - 0.1, y: dv[1] + 0.115, z: dv[2] }, { x: dv[0] + 0.1, y: dv[1] + 0.115, z: dv[2] }, 0.01, 6));
  for (const [x, w] of [[-0.62, 0.17], [-0.33, 0.3], [-0.06, 0.17]]) {
    const y = 1.45, z = 2.02;
    parts.add(paint, prism([[z - 0.1, y - 0.05], [z + 0.06, y - 0.07], [z + 0.06, y + 0.05], [z + 0.03, y + 0.075], [z - 0.1, y + 0.065]], x - w / 2, x + w / 2, 0.008));
    parts.add(mats.sight, block(w - 0.045, 0.075, 0.006, x, y + 0.0, z + 0.062, 0.002));
  }

  // ---- Fenders: tread-plate tops over the tracks, rolled down at the nose, sloped at the stern. ----
  const f0 = 1.06, nose: P2[] = [[2.95, FEND], [3.3, 1.385], [3.54, 1.27], [3.68, 1.1], [3.72, 0.88]];
  const fender: P2[] = [[-3.5, FEND], ...nose, [3.68, 0.88], [3.64, 1.08], [3.51, 1.235], [3.28, 1.34], [2.95, FEND - 0.05], [-3.5, FEND - 0.05]];
  parts.add(paint, ...pair(prism(fender, f0, SX - 0.03, 0.01)));
  parts.add(paint, ...pair(prism([[2.9, 1.1], [2.9, FEND - 0.01], [3.28, 1.36], [3.52, 1.25], [3.66, 1.09], [3.7, 0.9]], f0, f0 + 0.025, 0.005), prism([[2.95, 1.13], [2.95, FEND - 0.03], [-3.5, FEND - 0.03], [-3.5, 1.13]], f0 + 0.02, HX + 0.02, 0)));
  parts.add(mats.black, ...pair(slabB([[HX, -3.5], [SX - 0.05, -3.5], [SX - 0.05, 2.9], [HX, 2.9]], FEND - 0.07, FEND - 0.052, 0)));
  // Fender panels forward of the engine boxes: hinge strips across, stiffening ribs along.
  for (const z of [2.86, 1.95, 1.04, 0.13, -0.78]) {
    parts.add(paint, ...pair(block(SX - f0 - 0.08, 0.012, 0.045, (SX + f0) / 2, FEND + 0.005, z, 0.004)));
    parts.add(mats.black, ...pair(...[1.2, 1.5, 1.8].map((x) => block(0.07, 0.02, 0.05, x, FEND + 0.012, z, 0.005))));
    if (z > 0) for (const x of [1.22, 1.38, 1.62, 1.78]) parts.add(paint, ...pair(block(0.026, 0.012, 0.72, x, FEND + 0.005, z - 0.45, 0.004)));
  }
  parts.add(paint, ...pair(bolts(Array.from({ length: 7 }, (_, i): P3 => [f0 + 0.08 + i * 0.12, 0.93, 3.72]), [0, 0, 1], 0.011, 0.007)));
  // Tow ropes along the inner fenders, red-painted eyes at both ends.
  for (const s of [1, -1]) {
    parts.add(mats.cable, pathTube([V(s * 1.3, FEND + 0.05, 2.45), V(s * 1.27, FEND + 0.04, 1.9), V(s * 1.36, FEND + 0.035, 0.9), V(s * 1.5, FEND + 0.035, 0.0), V(s * 1.52, FEND + 0.035, -0.55)], 0.021, 30, 7));
    for (const [x, z, a] of [[1.3, 2.52, 0], [1.52, -0.62, 0.1]]) {
      parts.add(mats.red, placed(new THREE.TorusGeometry(0.048, 0.018, 6, 12).rotateX(Math.PI / 2), s * x, FEND + 0.045, z + (z > 0 ? 0.07 : -0.07)), tube({ x: s * x, y: FEND + 0.046, z: z + (z > 0 ? 0.03 : -0.03) }, { x: s * (x - a * 0.1), y: FEND + 0.044, z: z - (z > 0 ? 0.13 : -0.13) }, 0.03, 9));
    }
  }

  // ---- Side skirts: bolted steel panels, a flange with bolts along the top, rolled nose, sloped tail. ----
  const zs = [2.62, 1.6, 0.58, -0.44, -1.46, -2.48], edge = (z: number): P2[] => [[z, 1.385], [z, 0.84]];
  const panels: P2[][] = [[...nose.map(([z, y]): P2 => [z - 0.005, y - 0.03]), [3.71, 0.84], [zs[0] + 0.006, 0.84], [zs[0] + 0.006, 1.385]]];
  zs.forEach((z, i) => panels.push(i + 1 < zs.length ? [...edge(z - 0.006), ...edge(zs[i + 1] + 0.006).reverse()] : [...edge(z - 0.006), [-3.72, 0.84], [-3.54, 1.385]]));
  for (const p of panels) parts.add(paint, ...pair(prism(p, SX - 0.032, SX, 0.007)));
  parts.add(mats.black, ...pair(...zs.map((z) => box(0.004, 0.54, 0.03, SX - 0.03, 1.11, z))));
  zs.concat(-3.5).forEach((z, i) => {
    const a = i ? zs[i - 1] : 3.02;
    parts.add(paint, ...pair(block(0.016, 0.085, a - z - 0.03, SX + 0.004, 1.34, (a + z) / 2, 0.005)));
    const at: P3[] = [];
    for (let k = 0; k < 4; k++) at.push([SX + 0.012, 1.335, z + ((a - z) * (k + 0.5)) / 4]);
    parts.add(paint, ...pair(bolts(at, [1, 0, 0], 0.014, 0.01), bolts([[SX, 1.21, z + 0.06], [SX, 1.21, a - 0.06], [SX, 0.9, z + 0.06 - (i === zs.length ? 0.12 : 0)], [SX, 0.9, a - 0.06], [SX, 0.9, (a + z) / 2]], [1, 0, 0], 0.013, 0.009)));
    parts.add(mats.black, ...pair(block(0.03, 0.05, 0.09, SX - 0.004, FEND + 0.005, z + 0.02, 0.008)));
  });
  parts.add(mats.rubber, ...pair(block(0.018, 0.09, 6.05, SX - 0.018, 0.815, -0.35, 0.004)));
  // Stern of each fender: sloped plate with the three-colour recognition panel, long mud flap.
  const tailAt = (x: number, t: number, d = 0): P3 => [x, FEND - t * 0.947, -3.5 - t * 0.32 - d];
  const tn: P3 = [0, 0.32, -0.947];
  const tailPlate = (x0: number, x1: number, t0: number, t1: number, d0: number, d1: number, b: number) =>
    loops([d0, d1].map((d): P3[] => [tailAt(x0, t0, d), tailAt(x1, t0, d), tailAt(x1, t1, d), tailAt(x0, t1, d)]), b);
  parts.add(paint, ...pair(tailPlate(f0, SX, 0, 0.6, -0.03, 0, 0.008), bolts([1.14, 1.32, 1.5, 1.68, 1.86].map((x) => tailAt(x, 0.57)), tn, 0.012, 0.008)));
  const navy = std(0x16233f, 0.6), yellow = std(0xc99a1c, 0.6), rose = std(0x8e2434, 0.6);
  parts.add(navy, ...pair(tailPlate(1.24, 1.82, 0.1, 0.5, 0, 0.005, 0)));
  parts.add(yellow, ...pair(tailPlate(1.3, 1.7, 0.1, 0.5, 0.004, 0.008, 0)));
  parts.add(rose, ...pair(tailPlate(1.3, 1.5, 0.1, 0.36, 0.007, 0.011, 0)));
  parts.add(mats.rubber, ...pair(loops([[[f0 + 0.04, 0.86, -3.7], [SX - 0.01, 0.86, -3.7], [SX - 0.01, 0.86, -3.685], [f0 + 0.04, 0.86, -3.685]], [[f0 + 0.04, 0.42, -3.86], [SX - 0.01, 0.42, -3.86], [SX - 0.01, 0.42, -3.845], [f0 + 0.04, 0.42, -3.845]]], 0.003)));

  // ---- Engine deck: raised boxes over the fenders, exhaust port through the left one, covers, louvres. ----
  const boxPlan: P2[] = [[1.12, -1.62], [1.36, -1.0], [1.8, -1.0], [1.8, -3.46], [1.12, -3.46]];
  parts.add(paint, mirrored(slabB(boxPlan, FEND - 0.01, 1.66, 0.012)));
  parts.add(paint, slabB([[1.12, -1.62], [1.36, -1.0], [1.8, -1.0], [1.8, -2.36], [1.12, -2.36]], FEND - 0.01, 1.66, 0.012), slabB([[1.12, -2.36], [1.45, -2.36], [1.45, -2.78], [1.12, -2.78]], FEND - 0.01, 1.655, 0.006), slabB([[1.12, -2.78], [1.8, -2.78], [1.8, -3.46], [1.12, -3.46]], FEND - 0.01, 1.66, 0.012));
  const ex = V(1.86, 1.545, -2.57);
  parts.add(mats.gunmetal, turned([[0.13, -0.42], [0.13, 0], [0.165, 0], [0.165, 0.025], [0.115, 0.025], [0.115, -0.2]], [ex.x - 0.02, ex.y, ex.z], [1, 0, 0], 28), bolts(Array.from({ length: 6 }, (_, i): P3 => [ex.x + 0.005, ex.y + Math.cos(i * 1.047) * 0.142, ex.z + Math.sin(i * 1.047) * 0.142]), [1, 0, 0], 0.012, 0.01));
  parts.add(mats.rubber, placed(new THREE.CircleGeometry(0.118, 24).rotateY(Math.PI / 2), ex.x - 0.1, ex.y, ex.z));
  for (const s of [1, -1]) {
    const g = (q: THREE.BufferGeometry) => (s > 0 ? q : mirrored(q));
    for (const z of [-1.1, -1.9, -2.3, -2.86, -3.38]) parts.add(paint, g(block(0.02, 0.05, 0.022, 1.807, 1.47, z, 0.004, 0.9)), g(bolts([[1.8, 1.49, z + 0.03], [1.8, 1.45, z - 0.03]], [1, 0, 0], 0.013, 0.009)));
    for (const z of [-1.55, -3.1]) parts.add(mats.black, g(box(0.004, 0.23, 0.01, 1.801, 1.54, z)), g(box(0.66, 0.004, 0.01, 1.46, 1.661, z)));
    parts.add(paint, g(bolts([-1.15, -1.45, -1.75, -2.1, -2.95, -3.3].flatMap((z): P3[] => [[1.75, 1.66, z], [1.2, 1.66, z - 0.03]]).filter(([x, , z]) => x > 1.3 || z < -1.7), [0, 1, 0], 0.013, 0.008)));
  }
  parts.add(paint, block(2.06, 0.03, 1.1, 0, DECK + 0.012, -2.0, 0.008), block(2.1, 0.045, 0.06, 0, DECK + 0.02, -2.6, 0.01), block(2.1, 0.035, 0.2, 0, DECK + 0.01, -3.44, 0.008));
  parts.add(paint, bolts(Array.from({ length: 11 }, (_, i) => -0.95 + i * 0.19).flatMap((x): P3[] => [[x, DECK + 0.027, -1.5], [x, DECK + 0.027, -2.5], [x, DECK + 0.027, -3.44]]), [0, 1, 0], 0.013, 0.009));
  for (const x of [-0.68, 0, 0.68]) {
    const q = (k: number, z0: number, z1: number): P3[] => [[x - k, DECK - 0.01, z0], [x + k, DECK - 0.01, z0], [x + k, DECK - 0.01, z1], [x - k, DECK - 0.01, z1]];
    parts.add(paint, frame(q(0.33, -3.32, -2.65), q(0.29, -3.28, -2.69), [0, 1, 0], 0.04, 0.005));
    parts.add(mats.rubber, box(0.6, 0.004, 0.6, x, DECK - 0.004, -2.985));
    for (let i = 0; i < 13; i++) parts.add(mats.steel, box(0.58, 0.022, 0.006, x, DECK + 0.012, -2.71 - i * 0.0455, 0.6));
  }
  for (const [x, z] of [[-0.5, -1.75], [0.5, -1.75], [-0.5, -2.25], [0.5, -2.25]]) parts.add(paint, turned([[0.09, 0], [0.09, 0.012], [0.075, 0.02], [0, 0.022]], [x, DECK + 0.027, z], [0, 1, 0], 20));
  parts.add(mats.red, ...[[-0.95, -1.5], [0.95, -1.5]].map(([x, z]) => placed(new THREE.TorusGeometry(0.045, 0.014, 6, 16), x, DECK + 0.06, z)));

  // ---- Stern: cross beam, two fuel drums in cradles, tail lamps, grille, tow gear. ----
  const beam = (x0: number, x1: number) => loops([x0, x1].map((x): P3[] => ([[-3.6, 1.1], [-3.82, 1.1], [-3.93, 1.17], [-3.95, 1.3], [-3.9, 1.42], [-3.8, 1.46], [-3.6, 1.46]] as P2[]).map(([z, y]) => [x, y, z])), 0.02);
  parts.add(paint, beam(-1.08, 1.08));
  for (const x of [-0.98, -0.35, 0.35, 0.98]) parts.add(paint, loops([x - 0.03, x + 0.03].map((q): P3[] => ([[-3.6, 0.98], [-3.8, 1.04], [-3.96, 1.14], [-3.985, 1.3], [-3.94, 1.45], [-3.82, 1.5], [-3.6, 1.5]] as P2[]).map(([z, y]) => [q, y, z])), 0.008));
  const DY = 1.86, DZ = -3.98, DR = 0.285;
  for (const s of [1, -1]) {
    const cx = s * 0.8;
    const prof: P2[] = [[0, 0], [0.262, 0], [0.27, -0.018], [DR + 0.006, -0.018], [DR + 0.006, 0.012], [DR, 0.02], [DR, 0.3], [DR + 0.014, 0.318], [DR + 0.014, 0.336], [DR, 0.354], [DR, 0.66], [DR + 0.014, 0.678], [DR + 0.014, 0.696], [DR, 0.714], [DR, 0.98], [DR + 0.006, 0.99], [DR + 0.006, 1.02], [0.27, 1.02], [0.262, 1.0], [0, 1.0]];
    parts.add(paint, turned(prof, [cx - 0.5, DY, DZ], [1, 0, 0], 28));
    parts.add(paint, turned([[0.036, 0], [0.036, 0.03], [0, 0.034]], [cx + s * 0.5, DY + 0.17, DZ], [s, 0, 0], 12));
    for (const q of [-0.3, 0.3]) {
      const x = cx + q;
      parts.add(mats.black, placed(new THREE.TorusGeometry(DR + 0.008, 0.007, 3, 28).rotateY(Math.PI / 2).scale(4, 1, 1), x, DY, DZ));
      // Cradle: upright from the beam, hooked arms under the drum.
      parts.add(paint, prism([[-3.66, 1.42], [-3.9, 1.42], [-4.1, 1.55], [-4.2, 1.62], [-4.17, 1.665], [-3.98, 1.578], [-3.8, 1.665], [-3.72, 1.74], [-3.66, 1.72]], x - 0.035, x + 0.035, 0.008), block(0.1, 0.07, 0.06, x, 1.63, -4.2, 0.012));
    }
    parts.add(mats.rubber, pathTube([V(cx + s * 0.52, DY + 0.17, DZ), V(s * 1.42, DY + 0.1, DZ + 0.1), V(s * 1.45, DY - 0.15, DZ + 0.3), V(s * 1.38, 1.62, -3.4)], 0.016, 20, 6));
    parts.add(L.tailLamp, block(0.1, 0.16, 0.04, s * 1.0, 0.98, -3.63, 0.012));
    parts.add(mats.red, block(0.05, 0.34, 0.16, s * 1.13, 1.0, -3.6, 0.012));
    parts.add(L.reverseLamp, block(0.08, 0.05, 0.03, s * 0.85, 0.98, -3.63, 0.01));
    parts.add(paint, block(0.05, 0.16, 0.2, s * 0.66 - 0.06, 0.8, -3.62, 0.012), block(0.05, 0.16, 0.2, s * 0.66 + 0.06, 0.8, -3.62, 0.012));
    parts.add(mats.red, placed(new THREE.TorusGeometry(0.062, 0.021, 7, 12, Math.PI * 1.5), s * 0.66, 0.73, -3.7, -0.3, 0, Math.PI * 0.75), tube({ x: s * 0.66 - 0.1, y: 0.81, z: -3.68 }, { x: s * 0.66 + 0.1, y: 0.81, z: -3.68 }, 0.024, 10));
  }
  // Lifting ring between the drums, radiator grille under the beam, pintle, number.
  parts.add(paint, placed(new THREE.TorusGeometry(0.1, 0.02, 8, 28), 0, 1.62, -3.76), block(0.07, 0.1, 0.04, 0, 1.5, -3.76, 0.01));
  for (let i = 0; i < 9; i++) parts.add(mats.black, block(0.9, 0.012, 0.03, 0, 0.85 + i * 0.026, -3.585, 0.003, 0.5));
  parts.add(paint, plateZ([[-0.45, 0.6], [0.45, 0.6], [0.45, 0.82], [-0.45, 0.82]], -3.6, -3.55, 0.006));
  parts.add(mats.steel, placed(new THREE.TorusGeometry(0.06, 0.018, 7, 18), 0, 0.62, -3.68, Math.PI / 2), block(0.09, 0.09, 0.1, 0, 0.62, -3.6, 0.012));
  parts.add(stencilMat, decal(0.6, 0.1125, V(0, 1.28, -3.953), V(0, 0.08, -1).normalize(), V(-1, 0, 0), [0, 0, 1, 1]));

  // ---- Suspension seen under the skirts: return rollers, swing arms, dampers, final drives. ----
  for (const s of [1, -1]) {
    for (const z of ROLLERS) parts.add(mats.rubber, placed(new THREE.CylinderGeometry(ROLLER_R, ROLLER_R, 0.3, 10, 1, true).rotateZ(Math.PI / 2), s * XC, ROLLER_Y, z));
    for (const z of RW_Z) {
      parts.add(mats.black, tube({ x: s * 1.22, y: 0.62, z: z + 0.36 }, { x: s * 1.24, y: RW_Y, z }, 0.055, 8), tube({ x: s * 1.2, y: RW_Y, z }, { x: s * 1.4, y: RW_Y, z }, 0.05, 10));
      parts.add(paint, tube({ x: s * 1.18, y: 0.62, z: z + 0.36 }, { x: s * 1.27, y: 0.62, z: z + 0.36 }, 0.1, 14));
    }
    parts.add(paint, tube({ x: s * 1.18, y: SPROCKET.y, z: SPROCKET.z }, { x: s * 1.34, y: SPROCKET.y, z: SPROCKET.z }, 0.2, 20));
    parts.add(paint, tube({ x: s * 1.16, y: IDLER.y - 0.05, z: IDLER.z - 0.3 }, { x: s * 1.36, y: IDLER.y, z: IDLER.z }, 0.07, 10), block(0.1, 0.36, 0.7, s * 1.15, 0.9, 2.95, 0.02));
  }
  parts.flush(body);

  // ---- Running gear: track links, road wheels, idlers and sprockets, all instanced. ----
  const running = new THREE.Group();
  running.position.y = groundY;
  const { pts, total } = trackPath();
  const links = Math.round(total / 0.165), pitch = total / links;
  const link = trackLink(pitch);
  const linkMeshes = ([[link.metal, std(0x35332f, 0.6, 0.6)], [link.pads, mats.rubber]] as const).map(([g, m]) => new THREE.InstancedMesh(g, m, links * 2));
  const rw = roadWheel();
  // Road wheels 0..13 (left then right), idlers 14, 15 (the same wheel, smaller).
  const wheelAt: { x: number; y: number; z: number; r: number; s: number; left: boolean }[] = [];
  for (const left of [true, false]) for (const z of RW_Z) wheelAt.push({ x: (left ? 1 : -1) * XC, y: RW_Y, z, r: RW_R, s: 1, left });
  for (const left of [true, false]) wheelAt.push({ x: (left ? 1 : -1) * XC, y: IDLER.y, z: IDLER.z, r: IDLER.r, s: IDLER.r / RW_R, left });
  const sprockets = [true, false].map((left) => ({ x: (left ? 1 : -1) * XC, y: SPROCKET.y, z: SPROCKET.z, r: SPROCKET.r, s: 1, left }));
  const discMat = std(0xffffff, 0.8, 0.1), sprMat = std(0x2b3c29, 0.6, 0.4);
  const wheelMeshes = ([[rw.rubber, mats.rubber], [rw.disc, discMat], [rw.dark, mats.black]] as const).map(([g, m]) => new THREE.InstancedMesh(g, m, wheelAt.length));
  // Camouflaged tanks wear mixed wheels; a plain one has them all in its own colour.
  const own = new THREE.Color(look.color).multiplyScalar(0.85), tint = new THREE.Color();
  wheelAt.forEach((_, i) => wheelMeshes[1].setColorAt(i, look.stripes === 2 ? tint.setHex(WHEEL_COLORS[(i * 3 + (i > 6 ? 1 : 0)) % 8]) : own));
  const sprMesh = new THREE.InstancedMesh(sprocket(), sprMat, 2);
  const spinning: [THREE.InstancedMesh, typeof wheelAt][] = [...wheelMeshes.map((m) => [m, wheelAt] as [THREE.InstancedMesh, typeof wheelAt]), [sprMesh, sprockets]];
  for (const m of [...linkMeshes, ...spinning.map(([q]) => q)]) {
    m.frustumCulled = false;
    m.castShadow = m === linkMeshes[0] || m === wheelMeshes[0] || m === sprMesh;
    m.receiveShadow = true;
    m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    running.add(m);
  }

  // How far each side has rolled, from how the hull actually moved between frames (so the
  // running gear turns in the garage too, and the tracks counter-rotate in a pivot turn).
  const mw = new THREE.Vector3(), fw = new THREE.Vector3(), lastP = new THREE.Vector3();
  const mtx = new THREE.Matrix4(), q = new THREE.Quaternion(), sc = new THREE.Vector3(), xAxis = new THREE.Vector3(1, 0, 0), at = new THREE.Vector3();
  let stamp = -1, lastYaw = 0, primed = false, sL = 0, sR = 0;
  const tick = (renderer: unknown) => {
    const f = (renderer as unknown as THREE.WebGPURenderer).info.frame;
    if (f === stamp) return false;
    stamp = f;
    const e = root.matrixWorld.elements;
    mw.set(e[12], e[13], e[14]);
    fw.set(e[8], e[9], e[10]).normalize();
    const yaw = Math.atan2(fw.x, fw.z);
    if (primed && mw.distanceToSquared(lastP) < 25) {
      const d = (mw.x - lastP.x) * fw.x + (mw.y - lastP.y) * fw.y + (mw.z - lastP.z) * fw.z;
      let dy = yaw - lastYaw;
      dy = Math.atan2(Math.sin(dy), Math.cos(dy));
      // Left side (+x) runs slower in a left turn (yaw increasing).
      sL += d - dy * XC;
      sR += d + dy * XC;
    }
    primed = true;
    lastP.copy(mw);
    lastYaw = yaw;
    return true;
  };
  const about = new THREE.Quaternion(0, 1, 0, 0);
  const place = (m: THREE.InstancedMesh, list: typeof wheelAt) => {
    for (let i = 0; i < list.length; i++) {
      const w = list[i];
      q.setFromAxisAngle(xAxis, (w.left ? sL : -sR) / w.r);
      if (!w.left) q.premultiply(about);
      m.setMatrixAt(i, mtx.compose(at.set(w.x, w.y, w.z), q, sc.setScalar(w.s)));
    }
    m.instanceMatrix.needsUpdate = true;
  };
  // The path runs front to rear along the ground, the way links move under a tank driving forwards.
  const step0 = total / pts.length;
  const placeLinks = (m: THREE.InstancedMesh) => {
    sc.setScalar(1);
    for (let side = 0; side < 2; side++)
      for (let i = 0; i < links; i++) {
        let d = (i * pitch + (side ? sR : sL)) % total;
        if (d < 0) d += total;
        const f = d / step0, k = Math.floor(f) % pts.length, t = f - Math.floor(f), a = pts[k], b = pts[(k + 1) % pts.length], o = pts[(k + pts.length - 1) % pts.length], e = pts[(k + 2) % pts.length];
        // Chord over three steps: links turn smoothly round the wheels.
        q.setFromAxisAngle(xAxis, Math.atan2(e[1] - o[1], -(e[0] - o[0])));
        m.setMatrixAt(side * links + i, mtx.compose(at.set(side ? -XC : XC, a[1] + (b[1] - a[1]) * t, a[0] + (b[0] - a[0]) * t), q, sc));
      }
    m.instanceMatrix.needsUpdate = true;
  };
  const movers: [THREE.InstancedMesh, () => void][] = [
    ...spinning.map(([m, list]) => [m, () => place(m, list)] as [THREE.InstancedMesh, () => void]),
    ...linkMeshes.map((m) => [m, () => placeLinks(m)] as [THREE.InstancedMesh, () => void]),
  ];
  for (const [m, put] of movers) {
    put();
    m.onBeforeRender = (renderer) => {
      tick(renderer);
      // Each mesh writes its own instances right before it is drawn (once a frame).
      if (m.userData.stamp === stamp) return;
      m.userData.stamp = stamp;
      put();
    };
  }

  // ---- Turret ----
  const turret = new THREE.Group();
  turret.name = 'tankTurret';
  turret.position.set(0, groundY + DECK + 0.05, RING_Z);
  const tp = new Parts();
  const tpaint = (...g: THREE.BufferGeometry[]) => tp.add(paint, ...g.map(cleanUV));
  tp.add(mats.black, turned([[1.12, -0.05], [1.12, 0.05], [0, 0.05]], [0, 0, 0], [0, 1, 0], 40));
  // Core between the cheeks: roof falling slightly to the front, bustle behind.
  const ROOF: (z: number) => number = (z) => (z > 0.5 ? 0.76 - (z - 0.5) * 0.075 : 0.76);
  const core = (x: number): P3[] => ([[1.34, 0.08], [1.34, ROOF(1.34)], [0.5, 0.76], [-1.5, 0.76], [-2.42, 0.72], [-2.42, 0.14], [-1.5, 0.08]] as P2[]).map(([z, y]) => [x, y, z]);
  tpaint(loops([core(-0.95), core(0.95)], 0.012));
  // Cheeks: arrow-headed in plan and in section, a sharp ridge at mid height; the right one stops at the sight.
  const ringAt = (y: (z: number) => number, plan: P2[], s: number): P3[] => plan.map(([x, z]) => [s * x, y(z), z]);
  const cheek = (s: number) => {
    const xi = s > 0 ? 0.55 : 0.94, zf = s > 0 ? 2.02 : 1.72;
    const lo: P2[] = [[xi, zf - 0.32], [1.3, 0.92], [1.4, 0.5], [1.4, -0.5], [1.26, -1.42], [xi, -1.42]];
    const mid: P2[] = [[xi, zf], [1.6, 1.08], [1.7, 0.56], [1.7, -0.5], [1.4, -1.42], [xi, -1.42]];
    const hi: P2[] = [[xi, zf - 0.62], [1.12, 0.92], [1.26, 0.5], [1.3, -0.45], [1.22, -1.42], [xi, -1.42]];
    // The arrow face and the flank are split into tiles, so every joint runs along an edge.
    const split = (p: P2[]) => p.flatMap((a, k): P2[] => {
      const n = [5, 1, 2, 1, 1, 1][k], e = p[(k + 1) % 6];
      return Array.from({ length: n }, (_, i): P2 => [a[0] + ((e[0] - a[0]) * i) / n, a[1] + ((e[1] - a[1]) * i) / n]);
    });
    return { lo: ringAt(() => 0.07, split(lo), s), mid: ringAt((z) => (z > 1.5 ? 0.37 : 0.4), split(mid), s), hi: ringAt((z) => ROOF(z) - 0.006, split(hi), s) };
  };
  for (const s of [1, -1]) {
    const c = cheek(s);
    tpaint(loops([c.lo, c.mid, c.hi], 0.007));
    // Tile joints, dark, each with a pair of clips.
    for (let k = 1; k <= 8; k++) {
      const m = c.mid[k], h = c.hi[k], l = c.lo[k];
      for (const e of [h, l]) tp.add(mats.black, tube(V(...m), V(...e), 0.0055, 4));
      for (const t of [0.12, 0.86]) tpaint(block(0.05, 0.02, 0.035, h[0] + (m[0] - h[0]) * t, h[1] + (m[1] - h[1]) * t + 0.004, h[2] + (m[2] - h[2]) * t, 0.005, 0, s * 0.6, -s * 0.5));
    }
    tpaint(...Array.from({ length: 9 }, (_, k) => tube(V(...c.hi[k]), V(...c.hi[k + 1]), 0.014, 5)));
    // Roof-edge rail, lifting eyes in red, laser-warning heads on posts front and rear.
    tpaint(pathTube([V(s * 1.0, 0.71, 1.02), V(s * 1.0, 0.8, 1.0), V(s * 1.1, 0.82, 0.6), V(s * 1.14, 0.82, 0.2), V(s * 1.14, 0.75, 0.16)], 0.013, 24, 6));
    for (const [x, z] of [[0.62, 1.22], [1.14, -1.3]]) tp.add(mats.red, prism([[z - 0.07, 0.7], [z - 0.045, 0.82], [z, 0.85], [z + 0.045, 0.82], [z + 0.07, 0.7]], s * x - 0.014, s * x + 0.014, 0.005), turned([[0.022, -0.016], [0.022, 0.016]], [s * x, 0.805, z], [1, 0, 0], 10));
    for (const [x, z, a] of [[1.06, 1.14, s * 0.55], [0.98, -1.62, Math.PI - s * 0.55]]) {
      const head: THREE.BufferGeometry[] = [], dark: THREE.BufferGeometry[] = [], redd: THREE.BufferGeometry[] = [];
      head.push(block(0.17, 0.26, 0.085, 0, 0.25, 0, 0.012), block(0.12, 0.12, 0.012, 0, 0.06, 0.03, 0.003), block(0.012, 0.12, 0.08, 0.055, 0.06, 0, 0.003), block(0.012, 0.12, 0.08, -0.055, 0.06, 0, 0.003), block(0.2, 0.014, 0.13, 0, 0.004, 0, 0.004));
      dark.push(block(0.15, 0.05, 0.01, 0, 0.35, 0.042, 0.003), ...[-0.055, 0.055].flatMap((q) => [0.2, 0.245, 0.29].map((y) => turned([[0.016, 0], [0.016, 0.006], [0, 0.006]], [q, y, 0.042], [0, 0, 1], 10))));
      redd.push(block(0.05, 0.13, 0.008, 0, 0.245, 0.044, 0.002));
      for (const [l, m] of [[head, mats.sand], [dark, mats.black], [redd, mats.red]] as const) tp.add(m, ...l.map((g) => g.rotateY(a).translate(s * x, ROOF(z) - 0.005, z)));
    }
  }
  // Gunner's sight housing right of the mantlet: two armoured doors with hinges and a handle.
  tpaint(prism([[0.6, 0.09], [1.6, 0.09], [1.66, 0.36], [1.6, 0.4], [1.6, 0.69], [1.5, 0.715], [0.6, 0.765]], -0.95, -0.54, 0.012));
  tpaint(block(0.36, 0.27, 0.022, -0.745, 0.55, 1.605, 0.006), block(0.05, 0.022, 0.03, -0.82, 0.6, 1.625, 0.004), block(0.03, 0.1, 0.02, -0.66, 0.55, 1.625, 0.004), ...[0.46, 0.64].map((y) => turned([[0.014, -0.035], [0.014, 0.035]], [-0.925, y, 1.61], [0, 1, 0], 8)));
  tp.add(mats.black, box(0.38, 0.29, 0.004, -0.745, 0.55, 1.6));
  tpaint(turned([[0.045, 0], [0.045, 0.014], [0, 0.018]], [-0.8, 0.28, 1.643], [0, 0.2, 1], 16));
  // Roof plate seams and the tray over the breech.
  tp.add(mats.black, box(1.0, 0.004, 0.012, 0, 0.7605, 0.42), box(0.012, 0.004, 1.9, 0.98, 0.7605, -0.5), box(0.012, 0.004, 1.9, -0.98, 0.7605, -0.5));
  tpaint(bolts(Array.from({ length: 9 }, (_, i): P3 => [-0.44 + i * 0.11, ROOF(1.2) + 0.002, 1.2]), [0, 1, 0], 0.013, 0.009));

  // Commander (right): ring of vision blocks, hatch lid stood open behind, the man up in it.
  const cup: P3 = [-0.55, 0.755, -0.42];
  tpaint(turned([[0.42, 0], [0.42, 0.025], [0.375, 0.04], [0.36, 0.13], [0.33, 0.145], [0.3, 0.145], [0.3, 0]], cup, [0, 1, 0], 36));
  tp.add(mats.black, turned([[0.302, 0.135], [0.3, 0.158], [0.29, 0.158], [0.288, 0]], cup, [0, 1, 0], 32));
  for (let i = 0; i < 7; i++) {
    const a = -1.65 + i * 0.55, x = cup[0] + Math.sin(a) * 0.37, z = cup[2] + Math.cos(a) * 0.37;
    tpaint(block(0.15, 0.075, 0.07, x, cup[1] + 0.09, z, 0.01, 0, a));
    tp.add(mats.sight, block(0.11, 0.045, 0.006, x + Math.sin(a) * 0.036, cup[1] + 0.092, z + Math.cos(a) * 0.036, 0.002, 0, a));
  }
  const lid = (x: number, y: number, z: number, tilt: number, inside: THREE.Material) => {
    const M = (g: THREE.BufferGeometry) => g.rotateX(tilt).translate(x, y, z);
    tpaint(M(turned([[0.335, 0], [0.335, 0.025], [0.3, 0.045], [0.1, 0.075], [0, 0.078]], [0, 0, 0], [0, 1, 0], 32)));
    tp.add(inside, M(turned([[0, -0.012], [0.26, -0.012], [0.285, 0], [0.335, 0]], [0, 0, 0], [0, 1, 0], 32)));
    tp.add(mats.black, M(block(0.2, 0.025, 0.02, 0, -0.035, 0.08, 0.006)), M(turned([[0.03, -0.03], [0.03, 0]], [0, 0, -0.12], [0, 1, 0], 10)));
  };
  lid(cup[0], cup[1] + 0.47, cup[2] - 0.42, -1.4, mats.green);
  tpaint(block(0.16, 0.1, 0.09, cup[0], cup[1] + 0.13, cup[2] - 0.4, 0.014));
  const crew = new Parts();
  crew.addObject(soldier({
    hip: V(cup[0], 0.56, cup[2] - 0.05), lean: 0.08,
    hands: [V(cup[0] + 0.29, cup[1] + 0.19, cup[2] + 0.17), V(cup[0] - 0.29, cup[1] + 0.19, cup[2] + 0.17)], feet: [V(cup[0] + 0.12, -0.3, cup[2]), V(cup[0] - 0.12, -0.3, cup[2])],
    shirt: 0x4a5130, pants: 0x4a5130,
  }, cup[1] + 0.04));
  // Loader (left): closed hatch with a periscope ahead of it.
  const ld: P3 = [0.6, 0.755, -0.78];
  tpaint(turned([[0.37, 0], [0.37, 0.03], [0.335, 0.045]], ld, [0, 1, 0], 32), turned([[0.33, 0.03], [0.33, 0.06], [0.3, 0.078], [0.1, 0.105], [0, 0.108]], ld, [0, 1, 0], 32), block(0.14, 0.05, 0.16, ld[0] + 0.36, ld[1] + 0.05, ld[2], 0.012));
  tp.add(mats.black, tube({ x: ld[0] - 0.09, y: ld[1] + 0.13, z: ld[2] + 0.05 }, { x: ld[0] + 0.09, y: ld[1] + 0.13, z: ld[2] + 0.05 }, 0.01, 6));
  for (const [x, z] of [[0.72, -0.3], [-0.18, 0.62]]) {
    tpaint(prism([[z - 0.07, 0.75], [z + 0.08, 0.74], [z + 0.08, 0.83], [z + 0.04, 0.86], [z - 0.07, 0.86]], x - 0.12, x + 0.12, 0.01));
    tp.add(mats.sight, block(0.18, 0.055, 0.006, x, 0.795, z + 0.081, 0.002));
  }

  // Panoramic sight: a drum on a yoke, head turned to the front, perforated shroud.
  {
    const x = -0.72, z = 0.72, y = ROOF(z) - 0.005;
    tpaint(turned([[0.2, 0], [0.2, 0.03], [0.17, 0.04], [0.16, 0.09], [0, 0.09]], [x, y, z], [0, 1, 0], 28), bolts(Array.from({ length: 10 }, (_, i): P3 => [x + Math.cos(i * 0.628) * 0.185, y + 0.03, z + Math.sin(i * 0.628) * 0.185]), [0, 1, 0], 0.01, 0.007));
    tp.add(mats.sand, turned([[0.12, -0.17], [0.165, -0.155], [0.165, 0.155], [0.12, 0.17], [0, 0.17]], [x, y + 0.25, z], [1, 0, 0], 28), turned([[0.12, -0.17], [0, -0.17]].reverse() as P2[], [x, y + 0.25, z], [1, 0, 0], 20), ...[-0.19, 0.19].map((q) => prism([[z - 0.09, y + 0.08], [z + 0.09, y + 0.08], [z + 0.06, y + 0.29], [z, y + 0.33], [z - 0.06, y + 0.29]], x + q - 0.014, x + q + 0.014, 0.005)));
    tp.add(mats.sand, block(0.26, 0.2, 0.06, x, y + 0.255, z + 0.15, 0.014));
    tp.add(mats.sight, block(0.12, 0.13, 0.01, x - 0.05, y + 0.255, z + 0.182, 0.004), turned([[0.035, 0], [0, 0.004]], [x + 0.07, y + 0.29, z + 0.182], [0, 0, 1], 14));
    for (let i = 0; i < 7; i++) for (const a of [0.5, 0.75, 1.0]) tp.add(mats.black, turned([[0.009, 0], [0, 0.0006]], [x - 0.12 + i * 0.04, y + 0.25 + Math.sin(a) * 0.1656, z - Math.cos(a) * 0.1656 + 0.0], [0, Math.sin(a), -Math.cos(a)], 6));
  }

  // Remote weapon station: ring, pedestal, armoured cradle, optics box on the left, 12.7 mm gun, belt box.
  {
    const x = 0.12, z = 0.02, y = 0.755, zAx: P3 = [0, 0, 1];
    const at0 = (g: THREE.BufferGeometry) => g.translate(x, y, z);
    tp.add(mats.green, ...[
      turned([[0.24, 0], [0.24, 0.05], [0.2, 0.06], [0.2, 0.11], [0.225, 0.115], [0.225, 0.17], [0, 0.17]], [0, 0, 0], [0, 1, 0], 32),
      bolts(Array.from({ length: 12 }, (_, i): P3 => [Math.cos(i * 0.5236) * 0.222, 0.05, Math.sin(i * 0.5236) * 0.222]), [0, 1, 0], 0.011, 0.01),
      prism([[-0.2, 0.17], [0.2, 0.17], [0.27, 0.26], [0.2, 0.42], [0.12, 0.52], [-0.1, 0.52], [-0.2, 0.36]], -0.15, 0.1, 0.014),
      // Cradle arms with the round elevation drives.
      ...[-0.17, 0.12].map((q) => prism([[-0.14, 0.42], [0.14, 0.42], [0.12, 0.62], [0.07, 0.68], [-0.02, 0.68], [-0.1, 0.62]], q - 0.018, q + 0.018, 0.006)),
      turned([[0.095, 0], [0.095, 0.05], [0.06, 0.06], [0.06, 0.1], [0, 0.1]], [0.135, 0.6, 0.02], [1, 0, 0], 24), turned([[0.085, 0], [0.085, 0.03], [0, 0.03]], [-0.185, 0.6, 0.02], [-1, 0, 0], 24),
      // Optics box under a hood, its cover bolted on.
      block(0.24, 0.28, 0.34, 0.3, 0.34, 0.02, 0.014), prism([[0.18, 0.49], [0.3, 0.46], [0.3, 0.448], [0.18, 0.46]], 0.18, 0.42, 0.003),
      bolts([[0.42, 0.44, -0.1], [0.42, 0.44, 0.13], [0.42, 0.24, -0.1], [0.42, 0.24, 0.13], [0.42, 0.38, 0.02], [0.42, 0.3, -0.03], [0.42, 0.3, 0.08]], [1, 0, 0], 0.011, 0.009),
      block(0.36, 0.03, 0.4, 0.26, 0.185, 0.0, 0.008),
      // Belt box on the right, feed chute.
      block(0.18, 0.24, 0.42, -0.31, 0.42, -0.06, 0.014), block(0.2, 0.02, 0.44, -0.31, 0.545, -0.06, 0.005), block(0.1, 0.05, 0.14, -0.16, 0.6, -0.02, 0.01),
      block(0.11, 0.06, 0.34, -0.03, 0.55, 0.22, 0.01),
    ].map(at0));
    tp.add(mats.sight, at0(turned([[0.058, 0], [0, 0.005]], [0.25, 0.37, 0.191], zAx, 20)), at0(turned([[0.035, 0], [0, 0.004]], [0.35, 0.39, 0.191], zAx, 16)), at0(turned([[0.03, 0], [0, 0.004]], [0.34, 0.27, 0.191], zAx, 16)));
    tp.add(mats.black, at0(turned([[0.07, 0], [0.07, 0.03], [0.06, 0.03]], [0.25, 0.37, 0.185], zAx, 20)));
    const gy = 0.63;
    tp.add(mats.gunmetal, ...[
      block(0.09, 0.12, 0.62, -0.025, gy, -0.24, 0.008), block(0.1, 0.03, 0.3, -0.025, gy + 0.065, -0.18, 0.006), block(0.05, 0.09, 0.06, -0.025, gy - 0.02, -0.57, 0.01),
      turned([[0.034, 0], [0.034, 0.16], [0.024, 0.2], [0.021, 0.62], [0.018, 0.98], [0.018, 1.0], [0.026, 1.0], [0.026, 1.05], [0.02, 1.06], [0.034, 1.2], [0.026, 1.2], [0.012, 1.1]], [-0.025, gy + 0.015, 0.06], zAx, 14),
      turned([[0.015, 0], [0.015, 0.46], [0, 0.47]], [-0.025, gy - 0.035, 0.06], zAx, 10), block(0.05, 0.075, 0.03, -0.025, gy - 0.008, 0.5, 0.005), block(0.014, 0.08, 0.02, -0.025, gy + 0.065, 0.9, 0.003),
      pathTube([V(0.15, 0.2, -0.16), V(0.2, 0.14, -0.26), V(0.08, 0.12, -0.27), V(-0.05, 0.2, -0.2)], 0.012, 14, 5),
    ].map(at0));
    tp.add(mats.steel, at0(placed(new THREE.TorusGeometry(0.03, 0.008, 6, 16), 0.12, 0.715, 0.05)));
  }

  // Smoke dischargers: eight big tubes a side, fanned forward and up from a swivelling base behind the cheek.
  for (const s of [1, -1]) {
    const x = s * 1.36, z = -1.68;
    tpaint(turned([[0.17, 0.12], [0.17, 0.26], [0.2, 0.27], [0.2, 0.31], [0.15, 0.33], [0.15, 0.4], [0, 0.42]], [x, 0, z], [0, 1, 0], 24), block(0.36, 0.05, 0.34, s * 1.18, 0.2, z, 0.01), prism([[z - 0.12, 0.4], [z + 0.1, 0.4], [z + 0.06, 0.56], [z - 0.12, 0.6]], x - 0.07, x + 0.07, 0.01));
    for (let r = 0; r < 2; r++)
      for (let k = 0; k < 4; k++) {
        const yaw = s * (0.12 + k * 0.17), el = 0.78, dir: P3 = [Math.sin(yaw) * Math.cos(el), Math.sin(el), Math.cos(yaw) * Math.cos(el)];
        const p: P3 = [x + (k - 1.5) * s * 0.112, 0.43 + r * 0.1, z + 0.09 - r * 0.115 - Math.abs(k - 1.5) * 0.02];
        tpaint(turned([[0.03, -0.02], [0.054, 0], [0.054, 0.1], [0.049, 0.108], [0.049, 0.3], [0.055, 0.302], [0.055, 0.33]], p, dir, 14));
        tp.add(mats.black, turned([[0.055, 0.33], [0.045, 0.342], [0, 0.345]], p, dir, 14));
      }
  }

  // Bustle: ammunition compartment with blow-off panels, green stowage boxes in a tube frame.
  for (const s of [1, -1]) {
    tpaint(block(0.76, 0.02, 0.8, s * 0.42, 0.755, -1.92, 0.006, -0.043));
    tpaint(bolts(Array.from({ length: 7 }, (_, i) => -1.56 - i * 0.12).flatMap((z): P3[] => [[s * 0.08, 0.77 + (z + 1.5) * 0.043, z], [s * 0.76, 0.77 + (z + 1.5) * 0.043, z]]), [0, 1, 0], 0.012, 0.009));
  }
  const bx = (x: number, y: number, z: number, w: number, h: number, d: number, m: THREE.Material = mats.green) => {
    const put = (...g: THREE.BufferGeometry[]) => (m === paint ? tpaint(...g) : tp.add(m, ...g));
    put(block(w, h, d, x, y, z, 0.012), block(w + 0.014, 0.035, d + 0.014, x, y + h / 2, z, 0.006));
  };
  for (const s of [1, -1]) {
    bx(s * 1.24, 0.42, -2.18, 0.5, 0.56, 0.44, s > 0 ? mats.green : paint);
    tp.add(mats.black, ...[-0.12, 0.12].map((q) => block(0.012, 0.07, 0.03, s * 1.498, 0.67, -2.18 + q, 0.004)));
  }
  // The right box carries the round filter cover, octagon-cornered.
  tpaint(turned([[0.21, 0], [0.21, 0.02], [0.19, 0.03], [0, 0.034]], [-1.49, 0.41, -2.18], [-1, 0, 0], 8).rotateX(0), bolts(Array.from({ length: 8 }, (_, i): P3 => [-1.51, 0.41 + Math.cos(i * 0.785 + 0.39) * 0.17, -2.18 + Math.sin(i * 0.785 + 0.39) * 0.17]), [-1, 0, 0], 0.011, 0.012));
  bx(0, 0.36, -2.72, 2.84, 0.46, 0.34);
  for (const x of [-1.05, -0.35, 0.35, 1.05]) {
    for (const r of [0.6, -0.6]) tp.add(mats.green, block(0.5, 0.014, 0.012, x, 0.34, -2.893, 0.004, 0, 0, r));
    tp.add(mats.black, block(0.035, 0.08, 0.012, x + 0.22, 0.56, -2.895, 0.004));
  }
  const fr: THREE.BufferGeometry[] = [];
  const rail = (y: number) => pathTube([V(1.0, y, -1.86), V(1.52, y, -1.9), V(1.52, y, -2.44), V(1.46, y, -2.92), V(0, y, -2.93), V(-1.46, y, -2.92), V(-1.52, y, -2.44), V(-1.52, y, -1.9), V(-1.0, y, -1.86)], 0.017, 44, 5);
  fr.push(rail(0.13), rail(0.64));
  for (const [x, z] of [[1.52, -1.94], [1.52, -2.46], [1.46, -2.9], [0.7, -2.93], [-0.7, -2.93], [-1.46, -2.9], [-1.52, -2.46], [-1.52, -1.94], [0, -2.93]]) fr.push(tube({ x, y: 0.13, z }, { x, y: 0.64, z }, 0.015, 6));
  tp.add(mats.green, ...fr);
  tp.add(mats.kit, turned([[0, -0.5], [0.1, -0.49], [0.12, -0.45], [0.12, 0.45], [0.1, 0.49], [0, 0.5]], [0.62, 0.71, -2.7], [1, 0, 0.04], 16));
  tp.add(mats.black, ...[0.35, 0.9].map((x) => placed(new THREE.TorusGeometry(0.122, 0.007, 5, 20).rotateY(Math.PI / 2), x, 0.71 + (x - 0.62) * 0.04, -2.7)));

  // Whip antennas on sprung bases, the crosswind mast.
  for (const [x, z, h] of [[0.86, -1.62, 2.3], [-0.86, -1.45, 2.3]]) {
    tpaint(turned([[0.06, 0], [0.06, 0.13], [0.045, 0.14]], [x, 0.75, z], [0, 1, 0], 14));
    tp.add(mats.black, turned([[0.035, 0.13], [0.03, 0.2], [0.022, 0.22], [0.024, 0.34], [0.012, 0.42]], [x, 0.75, z], [0, 1, 0], 12), tube({ x, y: 1.16, z }, { x: x * 1.02, y: 0.75 + h, z: z - 0.18 }, 0.0065, 5));
  }
  tp.add(mats.green, turned([[0.045, 0], [0.045, 0.06], [0.026, 0.07], [0.026, 0.34], [0.036, 0.35], [0.036, 0.44], [0, 0.45]], [0.1, 0.75, -1.38], [0, 1, 0], 14));
  tp.add(stencilMat, decal(0.5, 0.094, V(1.503, 0.42, -2.18), V(1, 0, 0), V(0, 0, -1), [0, 0, 1, 1]));

  // ---- Gun: square mantlet in a creased canvas cover (elevates) and the barrel (recoils), coaxial MG. ----
  const gun = new THREE.Group();
  gun.name = 'tankGun';
  gun.position.set(0, TRUN.y, TRUN.z);
  const gp = new Parts(), zA: P3 = [0, 0, 1];
  gp.add(paint, cleanUV(block(0.8, 0.5, 0.42, 0, 0, 0.2, 0.02)));
  const cover: P3[][] = [];
  const R2 = (n: number) => { const q = Math.sin(n * 127.1) * 43758.5; return q - Math.floor(q) - 0.5; };
  for (let i = 0; i < 6; i++) {
    const k = [0.02, 0.05, 0.075, 0.07, 0.03, 0.0][i], zc = [0.4, 0.35, 0.25, 0.1, -0.02, -0.1][i], row: P3[] = [];
    for (let j = 0; j < 44; j++) {
      const a = (j / 44) * Math.PI * 2, c = Math.cos(a), sn = Math.sin(a), e = 0.28;
      const w = 0.4 + k + R2(i * 50 + j) * 0.035 * (i % 5 ? 1 : 0), h = 0.25 + k * 0.8 + R2(i * 77 + j + 9) * 0.03 * (i % 5 ? 1 : 0);
      row.push([Math.sign(c) * Math.abs(c) ** e * w, Math.sign(sn) * Math.abs(sn) ** e * h, zc]);
    }
    row.push(row[0]);
    cover.push(row);
  }
  gp.add(mats.canvas, skin(cover, 2, 1));
  gp.add(paint, ...[turned([[0.075, 0], [0.075, 0.018], [0.06, 0.024], [0, 0.026]], [-0.27, -0.09, 0.41], zA, 20), bolts(Array.from({ length: 8 }, (_, i): P3 => [-0.27 + Math.cos(i * 0.785) * 0.066, -0.09 + Math.sin(i * 0.785) * 0.066, 0.428]), zA, 0.007, 0.006), turned([[0.04, 0], [0.04, 0.014], [0, 0.018]], [0.3, 0.1, 0.41], zA, 16)].map(cleanUV));
  gp.add(mats.black, ...([[-0.17, 0.17], [0.27, 0.18], [-0.17, -0.19], [0.17, -0.19]] as P2[]).map(([x, y]) => turned([[0.036, 0], [0.036, 0.01], [0, 0.014]], [x, y, 0.41], zA, 16)));
  // Rubber boot round the barrel's root.
  gp.add(mats.canvas, turned([[0.235, 0.4], [0.235, 0.44], [0.205, 0.455], [0.225, 0.48], [0.195, 0.5], [0.215, 0.53], [0.18, 0.55], [0.195, 0.58], [0.135, 0.62]], [0, 0, 0], zA, 28));
  gp.add(mats.gunmetal, turned([[0.03, 0.38], [0.03, 0.46], [0.018, 0.47], [0.018, 0.62], [0.01, 0.62], [0.01, 0.55]], [0.31, -0.06, 0], zA, 12));
  flushPlain(gp, gun);
  const barrel = new THREE.Group();
  barrel.name = 'tankBarrel';
  const bp = new Parts();
  // Thermal sleeve sections between clamp rings, fume extractor two thirds down, plain muzzle section.
  bp.add(paint, cleanUV(turned([[0.14, 0.5], [0.14, 1.32], [0.132, 1.34], [0.132, 2.5], [0.128, 2.52], [0.128, 2.72], [0.165, 2.8], [0.168, 2.84], [0.168, 3.5], [0.165, 3.54], [0.124, 3.62], [0.12, 3.64], [0.12, 4.5], [0.114, 4.52], [0.114, 5.18], [0.1, 5.22], [0.1, 5.3]], [0, 0, 0], zA, 28)));
  for (const [z, r] of [[0.94, 0.14], [1.33, 0.14], [1.92, 0.132], [2.5, 0.132], [4.08, 0.12], [4.5, 0.12], [5.1, 0.114]]) bp.add(paint, cleanUV(turned([[r, 0], [r + 0.013, 0.004], [r + 0.013, 0.046], [r, 0.05]], [0, 0, z], zA, 24)), cleanUV(block(0.05, 0.024, 0.04, 0, r + 0.018, z + 0.025, 0.005)));
  bp.add(mats.green, turned([[0.1, 5.24], [0.128, 5.26], [0.13, 5.52], [0.118, 5.56], [0.061, 5.56], [0.06, 5.1], [0, 5.1]], [0, 0, 0], zA, 28), block(0.075, 0.07, 0.15, 0, 0.155, 5.42, 0.012), block(0.03, 0.09, 0.02, 0, 0.19, 5.45, 0.005));
  flushPlain(bp, barrel);
  gun.add(barrel);
  const coax = new THREE.Group();
  coax.name = 'coax';
  coax.position.set(0.31, -0.06, 0.64);
  gun.add(coax);
  const muzzle = new THREE.Group();
  muzzle.name = 'tankMuzzle';
  muzzle.position.copy(TANK_MUZZLE);
  gun.add(muzzle);
  turret.add(gun);
  flushPlain(tp, turret, true, crew);

  const glow = shadowAndGlow(root, groundY, def.width, def.length, look.underglow, { sill: BELLY, half: 2.7, inset: 0.6 });
  const car: BuiltCar = {
    root, pivots, spinners, paint, dentable: [], headLamp: L.headLamp, tailLamp: L.tailLamp, reverseLamp: L.reverseLamp, indL: L.indL, indR: L.indR, glow,
    headPos: [V(0.85, groundY + 1.16, 3.36), V(-0.85, groundY + 1.16, 3.36)],
    exhaust: V(ex.x + 0.05, groundY + ex.y, ex.z), groundY,
    // The commander, head and shoulders out of his hatch; the view rides on the turret.
    seat: () => ({
      kind: 'tank', eye: V(cup[0], 1.46, cup[2] + 0.12), back: V(cup[0], 1.72, cup[2] + 0.1), pitch: 0.1, mount: turret,
      dials: { p: V(cup[0], cup[1] + 0.24, cup[2] + 0.5), tilt: 0.75, w: 0.24, h: 0.101, hood: true },
    }),
  };
  return { car, turret, running };
}
