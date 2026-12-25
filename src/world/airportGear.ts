import * as THREE from 'three/webgpu';

/**
 * The airport's ground vehicles and the gear that stands round a parked plane, all made of plain
 * boxes in one material: a set of gear is one mesh, whatever is in it.
 */

/** [x, y, z, half sizes, colour]; +z forward, +x left, metres. */
export type Box = [number, number, number, number, number, number, number];

const INK = 0x111111, WHITE = 0xf1f1ee, GLASS = 0x1b222b, STEEL = 0xaeb3b8, ORANGE = 0xf0641e, YELLOW = 0xf2b01e;

/** A baggage cart, `z` along the train; `load` = colours of the bags on it. */
const cart = (z: number): Box[] => [[0, 0.95, z, 0.75, 0.55, 1.2, 0x3b6ea8], [0, 0.35, z, 0.7, 0.08, 1.3, 0x24262a], [0, 1.62, z, 0.8, 0.05, 1.3, 0xd9dde2], [0.62, 0.2, z + 0.8, 0.1, 0.2, 0.2, INK], [-0.62, 0.2, z + 0.8, 0.1, 0.2, 0.2, INK], [0.62, 0.2, z - 0.8, 0.1, 0.2, 0.2, INK], [-0.62, 0.2, z - 0.8, 0.1, 0.2, 0.2, INK]];
const wheels = (x: number, z: number[], r: number): Box[] => z.flatMap((q) => [[x, r, q, 0.14, r, r, INK], [-x, r, q, 0.14, r, r, INK]] as Box[]);
const tug = (z: number): Box[] => [[0, 0.6, z, 0.75, 0.35, 1.3, YELLOW], [0, 1.05, z + 0.7, 0.7, 0.12, 0.55, YELLOW], [0, 1.95, z - 0.4, 0.75, 0.05, 0.8, 0xf4f4f0], [0.68, 1.45, z + 0.3, 0.04, 0.5, 0.04, 0x222222], [-0.68, 1.45, z + 0.3, 0.04, 0.5, 0.04, 0x222222], [0, 1.15, z - 0.6, 0.5, 0.25, 0.2, 0x26282c], ...wheels(0.72, [z + 0.9, z - 0.9], 0.3)];
const fuel: Box[] = [[0, 1.45, 3.5, 1.2, 0.9, 1, WHITE], [0, 1.85, 4.51, 1.05, 0.38, 0.03, GLASS], [1.21, 1.85, 3.7, 0.02, 0.35, 0.55, GLASS], [-1.21, 1.85, 3.7, 0.02, 0.35, 0.55, GLASS], [0, 1.85, -1.1, 1.15, 0.95, 3.35, 0xe8eaed], [0, 1.85, -1.1, 1.17, 0.22, 3.36, 0xd8261c], [0, 0.75, -0.6, 0.9, 0.14, 4, 0x2a2c30], ...wheels(1.05, [3.3, -1.7, -3.1], 0.5)];

export interface GroundKind { hw: number; hl: number; h: number; boxes: Box[] }
/** What drives about, and single things that stand by the runway (from CRASH on). */
export const GROUND_KINDS: GroundKind[] = [
  // Baggage tug with three carts.
  { hw: 0.85, hl: 6.3, h: 0.9, boxes: [...tug(5), ...cart(1.7), ...cart(-1.5), ...cart(-4.7)] },
  // Follow-me car.
  { hw: 0.9, hl: 2.2, h: 0.85, boxes: [[0, 0.72, 0, 0.88, 0.3, 2.15, 0xf6c915], [0, 1.25, -0.25, 0.78, 0.28, 1.25, GLASS], [0, 1.55, -0.25, 0.76, 0.04, 1.2, 0xf6c915], [0, 1.85, -0.5, 0.75, 0.24, 0.1, 0x121212], [0, 1.85, -0.61, 0.68, 0.17, 0.02, 0xffa51f], [0, 0.62, 2.16, 0.8, 0.08, 0.03, 0xf4f4f0], [0, 0.7, -2.16, 0.8, 0.07, 0.03, 0xb01515], ...wheels(0.8, [1.35, -1.35], 0.34)] },
  // Fuel truck.
  { hw: 1.25, hl: 4.6, h: 1.5, boxes: fuel },
  // Apron bus.
  { hw: 1.4, hl: 6.6, h: 1.5, boxes: [[0, 0.95, 0, 1.38, 0.6, 6.5, 0xf4f4f1], [0, 2.05, 0, 1.36, 0.55, 6.46, 0x1b232d], [0, 2.75, 0, 1.38, 0.16, 6.5, 0xf4f4f1], [0, 0.95, 0, 1.4, 0.14, 6.52, 0x1f7a4d], ...[-4, -1.2, 1.6, 4.4].flatMap((z) => [[1.385, 1.65, z, 0.01, 1, 0.06, 0xf4f4f1], [-1.385, 1.65, z, 0.01, 1, 0.06, 0xf4f4f1]] as Box[]), ...wheels(1.24, [4.3, -4.3], 0.48)] },
  // Crash tender.
  { hw: 1.5, hl: 5.6, h: 1.75, boxes: [[0, 1.75, -0.9, 1.45, 0.95, 4.6, 0xc4160f], [0, 1.75, -0.9, 1.47, 0.16, 4.62, 0xf6e24a], [0, 2.0, 4.6, 1.42, 1.0, 0.95, 0xc4160f], [0, 2.3, 5.56, 1.25, 0.55, 0.03, GLASS], [1.43, 2.35, 4.7, 0.02, 0.45, 0.65, GLASS], [-1.43, 2.35, 4.7, 0.02, 0.45, 0.65, GLASS], [0, 0.95, 5.6, 1.4, 0.22, 0.12, WHITE], [0, 3.05, 4.2, 0.28, 0.2, 0.3, 0x2a2c30], [0, 3.2, 5.0, 0.09, 0.09, 1.0, 0x2a2c30], [0.9, 3.05, 4.9, 0.3, 0.1, 0.12, 0x2f6fe0], [-0.9, 3.05, 4.9, 0.3, 0.1, 0.12, 0x2f6fe0], [0, 2.8, -1.2, 0.9, 0.12, 3.4, STEEL], [0, 0.75, 0, 1.0, 0.16, 5, 0x24262a], ...wheels(1.2, [3.7, -1.9, -3.7], 0.66)] },
  // Air cargo pallets on their dollies.
  { hw: 1.2, hl: 3.3, h: 1.2, boxes: [[0, 0.4, 0, 1.2, 0.1, 3.3, 0x3a3d42], [0, 1.35, 1.7, 1.1, 0.85, 1.4, 0xc9ccd0], [0, 1.2, -1.6, 1.1, 0.7, 1.4, 0xb08a52], [0, 1.25, -1.6, 1.12, 0.05, 1.42, 0x2c5fa8], [0, 1.35, 1.7, 1.12, 0.05, 1.42, 0x8f959b], ...wheels(1.0, [2.4, 0, -2.4], 0.22)] },
  // Cargo loader, its deck up at the hold.
  { hw: 1.6, hl: 4, h: 1.6, boxes: [[0, 0.7, 0, 1.5, 0.3, 4, 0xe9e6dc], [0, 2.7, -0.6, 1.5, 0.14, 3.3, STEEL], [1.2, 1.7, 1.6, 0.08, 1, 0.08, 0x55595e], [-1.2, 1.7, 1.6, 0.08, 1, 0.08, 0x55595e], [1.2, 1.7, -2.6, 0.08, 1, 0.08, 0x55595e], [-1.2, 1.7, -2.6, 0.08, 1, 0.08, 0x55595e], [1.2, 2.2, 3.2, 0.3, 0.9, 0.6, YELLOW], [0, 3.4, -1.2, 1.1, 0.6, 1.4, 0xc9ccd0], ...wheels(1.35, [2.8, -2.8], 0.42)] },
];
export const CRASH = 4;

// --- Round a plane ------------------------------------------------------------------------------------
/** Turns a set of boxes by quarter turns and moves it to (x, z). */
const put = (list: Box[], x: number, z: number, quarter = 0): Box[] =>
  list.map(([a, y, b, hx, hy, hz, c]) => {
    const k = ((quarter % 4) + 4) % 4, [p, q] = k === 0 ? [a, b] : k === 1 ? [b, -a] : k === 2 ? [-a, -b] : [-b, a];
    return [x + p, y, z + q, k % 2 ? hz : hx, hy, k % 2 ? hx : hz, c];
  });
const cone = (x: number, z: number): Box[] => [[x, 0.03, z, 0.2, 0.03, 0.2, ORANGE], [x, 0.25, z, 0.11, 0.2, 0.11, ORANGE], [x, 0.34, z, 0.095, 0.06, 0.095, WHITE], [x, 0.53, z, 0.05, 0.1, 0.05, ORANGE]];
const chock = (x: number, z: number, r: number): Box[] => [[x, 0.1, z + r, 0.35, 0.1, 0.11, YELLOW], [x, 0.1, z - r, 0.35, 0.1, 0.11, YELLOW]];
/** A ramp of `n` steps along +z, from height y0 to y1. */
const ramp = (len: number, y0: number, y1: number, hw: number, n: number, colour: number, hy = 0.1): Box[] =>
  Array.from({ length: n }, (_, i) => [0, y0 + ((y1 - y0) * (i + 0.5)) / n, -len / 2 + (len * (i + 0.5)) / n, hw, hy + (y1 - y0) / n / 2, len / n / 2 + 0.02, colour] as Box);
/** A belt loader, its high end at +z. */
const belt = (top: number): Box[] => [[0, 0.55, -0.4, 0.95, 0.25, 2.6, WHITE], [0.62, 1.25, -1.6, 0.3, 0.5, 0.45, YELLOW], ...ramp(7.4, 0.85, top, 0.42, 7, 0x2a2c30), ...[0.46, -0.46].flatMap((x) => ramp(7.4, 1.05, top + 0.2, 0.04, 7, YELLOW, 0.03).map((b) => [x, ...b.slice(1)] as Box)), ...wheels(0.85, [1.2, -2.1], 0.36)];
/** Air stairs, the top at +z. */
const stairs = (top: number): Box[] => [...ramp(top * 1.55, 0.25, top, 0.95, 12, STEEL), [0, top, top * 0.775 + 0.9, 1, 0.09, 0.95, STEEL], ...[1, -1].flatMap((x) => [...ramp(top * 1.55, 1.25, top + 1, 0.04, 6, WHITE, 0.04).map((b) => [x, ...b.slice(1)] as Box), [x, top + 0.55, top * 0.775 + 0.9, 0.04, 0.5, 0.95, WHITE] as Box]), [0, 0.45, 0, 1.0, 0.18, top * 0.8, 0x2c5fa8], [0.8, top * 0.4, top * 0.55, 0.08, top * 0.4, 0.08, 0x55595e], [-0.8, top * 0.4, top * 0.55, 0.08, top * 0.4, 0.08, 0x55595e], ...wheels(0.95, [top * 0.5, -top * 0.5], 0.32)];
/** A catering truck, its box lifted to a door at +z. */
const lift = (floor: number): Box[] => [[0, 0.7, 0, 1.1, 0.16, 3.8, 0x2a2c30], [0, 1.4, -3.0, 1.15, 0.85, 0.85, WHITE], [0, 1.75, -3.86, 1.0, 0.38, 0.03, GLASS], [0, floor + 1.1, 0.7, 1.2, 1.15, 2.9, 0xf4f4f1], [0, floor + 1.1, 0.7, 1.22, 0.3, 2.92, 0x1f7a4d], [0, floor - 0.05, 4.0, 1.0, 0.06, 0.5, STEEL], [0.6, (floor + 0.8) / 2, 0.9, 0.07, (floor - 0.8) / 2, 0.9, 0x55595e], [-0.6, (floor + 0.8) / 2, 0.9, 0.07, (floor - 0.8) / 2, 0.9, 0x55595e], ...wheels(1.0, [-2.8, 2.3], 0.46)];
/** An air freight container. */
const uld = (y = 0): Box[] => [[0, y + 0.95, 0, 1, 0.78, 0.76, 0xc3c7cb], [0, y + 0.95, 0, 1.02, 0.05, 0.78, 0x8d9297], [0, y + 0.12, 0, 1.05, 0.06, 0.8, 0x6d7176]];
/** A ground power unit. */
const power: Box[] = [[0, 0.85, 0, 0.75, 0.5, 1.3, YELLOW], [0, 1.4, 0.2, 0.6, 0.06, 0.8, 0x2a2c30], [0.76, 0.9, 0.2, 0.02, 0.25, 0.6, 0x2a2c30], [-0.76, 0.9, 0.2, 0.02, 0.25, 0.6, 0x2a2c30], [0, 0.3, 1.9, 0.05, 0.05, 0.7, 0x55595e], ...wheels(0.7, [0.8, -0.8], 0.25)];
/** Suitcases thrown on the ground by a belt. */
const bags = (x: number, z: number): Box[] => [[x, 0.25, z, 0.2, 0.25, 0.32, 0x7a1f2b], [x + 0.55, 0.3, z + 0.2, 0.18, 0.3, 0.25, 0x24304a], [x + 0.2, 0.2, z + 0.75, 0.3, 0.2, 0.18, 0x2f5d4a]];

export interface GearSet {
  /** Which kind of plane it goes with, and when: 1 on the left, 2 on the right, 4 on the left where there is no jet bridge. */
  cls: number;
  side: 1 | 2 | 4;
  boxes: Box[];
  /** Hard parts: x, z, half width, half height, half length. */
  solid: [number, number, number, number, number][];
  /** Crew: x, z, yaw. */
  crew: [number, number, number][];
}
export const GEAR: GearSet[] = [
  // Narrow-body, its right: bags in and out, fuel.
  {
    cls: 0, side: 2,
    boxes: [...put(belt(2.35), -5.6, 8.2, 1), ...put(belt(2.35), -5.6, -9.4, 1), ...put([...tug(4.8), ...cart(1.5), ...cart(-1.7)], -10.6, 9), ...put(fuel, -9.8, -3.4 - 9.2), ...bags(-9.2, -8), ...cone(-7.6, 1.6), ...cone(-11.8, -5.2), ...cone(-3, 15), ...chock(-3.4, -0.9, 0.62)],
    solid: [[-5.6, 8.2, 3.4, 0.8, 0.9], [-5.6, -9.4, 3.4, 0.8, 0.9], [-10.6, 8, 0.85, 0.9, 5], [-9.8, -12.6, 1.25, 1.5, 4.6]],
    crew: [[-9.3, 6.8, 1.6], [-8.4, -7.6, 2.4], [-7.9, -13.4, -1.4]],
  },
  // Its left: power, catering at the back door, containers.
  {
    cls: 0, side: 1,
    boxes: [...put(power, 4.4, 9.2), ...put(lift(2.7), 6.6, -13.2, 3), ...put(cart(0), 10.4, 4.4), ...put(cart(0), 10.4, 1.2), ...cone(7.6, 2), ...cone(11.8, -5.2), ...cone(3, 15), ...cone(4.4, -9.6), ...chock(3.4, -0.9, 0.62), ...chock(0, 13.5, 0.45)],
    solid: [[4.4, 9.2, 0.75, 0.7, 1.4], [6.6, -13.2, 3.9, 1.6, 1.2], [10.4, 2.8, 0.8, 0.9, 2.9]],
    crew: [[3.2, 10.8, -2.4], [5.2, 13.6, -2.2], [9, 5.4, 1.8]],
  },
  { cls: 0, side: 4, boxes: put(stairs(2.9), 5.35, 13.2, 3), solid: [[5.0, 13.2, 2.9, 0.7, 1]], crew: [[7.8, 11.4, -1.2]] },
  // Wide-body, its right: container loaders, fuel, a line of containers.
  {
    cls: 1, side: 2,
    boxes: [...put(GROUND_KINDS[6].boxes, -7.4, 15.2, 1), ...put(belt(3.2), -7.0, -19, 1), ...put([...uld(), ...put(uld(), 0, 2), ...put(uld(), 0, 4), ...put(uld(), 0, 6)], -14.4, 12), ...put([...tug(4.8), ...cart(1.5), ...cart(-1.7), ...cart(-4.9)], -14.6, -17), ...put(fuel, -13.6, -6.6), ...cone(-12.4, 5.2), ...cone(-16.4, -2), ...cone(-4, 26 - 2), ...bags(-11.6, -17.4), ...chock(-5, -1.7, 1.5)],
    solid: [[-7.4, 15.2, 4, 1.6, 1.6], [-7, -19, 3.4, 0.8, 0.9], [-14.4, 15, 1, 0.9, 3.8], [-14.6, -17.4, 0.85, 0.9, 6.3], [-13.6, -6.6, 1.25, 1.5, 4.6]],
    crew: [[-12, 14, 1.6], [-11.2, -15.6, 2.6], [-11.4, -9.8, 0.6], [-5.2, 21.6, 0.3]],
  },
  {
    cls: 1, side: 1,
    boxes: [...put(power, 5.2, 18.6), ...put(power, 7.4, 18.6), ...put(lift(4.5), 8.2, -20.6, 3), ...put(uld(), 14.6, 8), ...put(uld(), 14.6, 10), ...put(uld(1.7), 14.6, 8), ...put(cart(0), 14.6, 4), ...cone(12.4, 5.2), ...cone(16.4, -2), ...cone(4, 24), ...chock(5, -1.7, 1.5), ...chock(0, 23.4, 0.6)],
    solid: [[6.3, 18.6, 1.9, 0.7, 1.4], [8.2, -20.6, 3.9, 1.6, 1.2], [14.6, 7.6, 1, 1.6, 4.6]],
    crew: [[4, 21, -2.6], [8.6, 16.4, -1.1], [12.8, 8.4, 1.4]],
  },
  { cls: 1, side: 4, boxes: put(stairs(4.6), 7.6, 24 - 1.2, 3), solid: [[7.4, 22.8, 4.2, 0.9, 1]], crew: [[11, 20.6, -1]] },
  // Business jet: a tug, power and cones, a crew car behind.
  { cls: 2, side: 1, boxes: [...put(power, 4.3, 4.6), ...cone(2.2, 8.6), ...cone(5.6, -4.6)], solid: [[4.3, 4.6, 0.75, 0.7, 1.4]], crew: [[3, 6.4, -2]] },
  { cls: 2, side: 2, boxes: [...put(tug(0), -4.8, 3.8), ...cone(-2.2, 8.6), ...cone(-5.6, -4.6), ...bags(-3, 1.6)], solid: [[-4.8, 3.8, 0.8, 0.9, 1.35]], crew: [[-3.3, 2.8, 1.8]] },
];

/** A luggage trolley with bags, pushed from behind; and a case pulled along. */
export const TROLLEY: Box[] = [[0, 0.22, 0, 0.3, 0.03, 0.45, STEEL], [0.27, 0.62, -0.42, 0.02, 0.42, 0.02, STEEL], [-0.27, 0.62, -0.42, 0.02, 0.42, 0.02, STEEL], [0, 1.02, -0.45, 0.29, 0.025, 0.025, 0xc8202a], [0, 0.42, 0.02, 0.25, 0.17, 0.36, 0x24304a], [0.02, 0.72, 0, 0.23, 0.13, 0.32, 0x8a2433], [-0.04, 0.93, 0.05, 0.16, 0.08, 0.22, 0x3d6b57], [0.24, 0.08, 0.35, 0.03, 0.08, 0.08, INK], [-0.24, 0.08, 0.35, 0.03, 0.08, 0.08, INK], [0.24, 0.08, -0.35, 0.03, 0.08, 0.08, INK], [-0.24, 0.08, -0.35, 0.03, 0.08, 0.08, INK]];
export const CASE: Box[] = [[0, 0.36, 0, 0.21, 0.29, 0.13, 0x2c4f7c], [0, 0.36, 0, 0.215, 0.02, 0.135, 0x1b2f4a], [0.13, 0.82, 0.08, 0.012, 0.19, 0.012, STEEL], [-0.13, 0.82, 0.08, 0.012, 0.19, 0.012, STEEL], [0, 1.0, 0.08, 0.14, 0.015, 0.02, INK], [0.16, 0.04, 0, 0.03, 0.04, 0.05, INK], [-0.16, 0.04, 0, 0.03, 0.04, 0.05, INK]];

// --- Meshes -------------------------------------------------------------------------------------------
export function boxes(list: Box[]): THREE.BufferGeometry {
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
export function merged(parts: THREE.BufferGeometry[]) {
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
