/**
 * The people of the city, as solids: each type is a list of pieces (skin, clothes, hair, shoes), each a
 * signed distance function. Metres, feet at y = 0, +z forward, +x the person's left. Legs stand straight,
 * hips at (±0.09, 0.86), knees 0.42 below; arms are modelled held out at ARM radians from the body (so
 * sleeves and armpits come out clean) and lowered by bake-people.ts. Neck pivot (0, 1.47).
 */
import { ball, block, clamp, cut, join, lerp, loft, ramp, rod, type Sdf, type V3 } from './sdf.ts';

/** How far the arms are held out while modelling (rad). */
export const ARM = 0.96;
/** Which of a person's six tints a vertex takes (see src/city/people.ts); FIXED: its own colour. */
export const SLOT = { skin: 0, top: 1, bottom: 2, hair: 3, accent: 4, shoes: 5, fixed: 6 } as const;
/** Optional parts, drawn only for people who have them (bits of `features` in src/city/people.ts). */
export const PART = { moustache: 1, glasses: 2, stick: 3, phone: 4, pistol: 5, lathi: 6, knife: 7, katta: 8, scarf: 9, band: 10, legs: 11 } as const;
/**
 * How a piece moves: body (legs below the waist, arms along the arms), skirt (a hem that swings with both
 * legs), wrap (a saree: one tube to the ankles), head, arm, foot, hand (rigid with the forearm), pole (a
 * long stick along y, gripped at its origin by the right hand and pointed on its own: People.aim()).
 */
export type Rig = 'body' | 'skirt' | 'wrap' | 'head' | 'arm' | 'foot' | 'hand' | 'pole';
export type RGB = [number, number, number];
/** A flat detail laid on a piece: outline seen from the front (or back), or a band round it (or, y0 and y1 m down it, round its arm: + left, − right). */
export type Decal =
  | { on: string; view: 'front' | 'back'; pts: [number, number][]; tris?: number[]; slot: number; c: RGB; lift?: number; rough?: number; lods?: number }
  | { on: string; view: 'ring'; y0: number; y1: number; seg: [number, number]; slot: number; c: RGB; lift?: number; rough?: number; arm?: boolean };
export interface Piece {
  name: string;
  f: Sdf;
  lo: V3;
  hi: V3;
  h: number;
  slot: number;
  rough: number;
  rig: Rig;
  /** Triangles near, mid and far (per side when mirrored). */
  tris: [number, number, number];
  /** Modelled on the left only and copied to the right. */
  mirror?: boolean;
  part?: number;
  /** Plain boxes instead of a meshed shape: centre, half sizes. */
  boxes?: [V3, V3][];
  /** A round pole along y instead: [y, radius] at each ring. */
  rings?: [number, number][];
  /** Below this height it isn't trimmed away under a skirt (the legs swing out of it). */
  keep?: number;
  /** Doesn't hide or shade what's under it. */
  thin?: boolean;
  shade?: (x: number, y: number, z: number) => RGB;
}
export interface Body {
  name: string;
  /** Shoulder pivot (left). */
  sh: [number, number];
  pieces: Piece[];
  decals: Decal[];
  /** What it can hold (HELD if left out). */
  held?: Piece[];
}

const cA = Math.cos(ARM), sA = Math.sin(ARM);
/** A shape given in the lowered left arm's frame (x out, y down from the shoulder, z front), in the raised one. */
const onArm = (sh: [number, number], g: Sdf): Sdf => (x, y, z) => {
  const X = Math.abs(x) - sh[0], Y = y - sh[1];
  return g(X * cA + Y * sA, -X * sA + Y * cA, z);
};

// ---- Head -----------------------------------------------------------------------------------------------

interface Face { fem: boolean; ears?: boolean }
const headShape = ({ fem, ears = true }: Face): Sdf => {
  const jw = fem ? 0.9 : 1;
  return (x0, y, z) => {
    const x = Math.abs(x0);
    let d = ball(x, y, z, [0, 1.642, -0.014], [0.076, 0.086, 0.095]);
    d = join(d, ball(x, y, z, [0, 1.592, 0.02], [0.063 * jw, 0.088, 0.07]), 0.03);
    // Jaw and chin.
    d = join(d, rod(x, y, z, [0.05 * jw, 1.56, 0.0], [0.012, 1.522, 0.064], 0.016, 0.018), 0.035);
    d = join(d, ball(x, y, z, [0, 1.519, 0.07], [0.02 * jw, 0.014, 0.014]), 0.02);
    // Cheekbones, brow.
    d = join(d, ball(x, y, z, [0.043, 1.588, 0.057], fem ? [0.021, 0.022, 0.017] : [0.02, 0.018, 0.018]), 0.035);
    d = join(d, rod(x, y, z, [0.012, 1.63, 0.087], [0.052, 1.632, 0.068], fem ? 0.004 : 0.0085), 0.018);
    // Eye sockets, then the eyes in them.
    d = cut(d, ball(x, y, z, [0.031, 1.612, 0.103], [0.02, 0.013, 0.018]), 0.016);
    d = join(d, ball(x, y, z, [0.031, 1.611, 0.074], [0.0145, 0.0125, 0.0135]), 0.004);
    // Nose.
    d = join(d, rod(x, y, z, [0, 1.624, 0.086], [0, fem ? 1.585 : 1.583, fem ? 0.1035 : 0.107], 0.0055, fem ? 0.0085 : 0.0115), 0.014);
    d = join(d, ball(x, y, z, [0.011, 1.579, 0.096], [0.008, 0.007, 0.01]), 0.008);
    // Mouth.
    d = join(d, ball(x, y, z, [0, 1.551, 0.082], [0.026, 0.017, 0.014]), 0.016);
    d = cut(d, rod(x, y, z, [0, 1.549, 0.1], [0.024, 1.5475, 0.09], 0.0025), 0.006);
    // Ears.
    if (ears) d = join(d, ball(x - (y - 1.6) * 0.15, y, z, [0.081, 1.603, -0.006], [0.0075, 0.03, 0.018]), 0.008);
    // Neck.
    const n = fem ? 0.043 : 0.053;
    d = join(d, rod(x, y, z, [0, 1.4, -0.02], [0, 1.55, -0.004], n * 1.08, n), 0.022);
    return d;
  };
};

/** Short hair: a shell over the skull above the hairline, thicker on top. */
const shortHair = (head: Sdf): Sdf => (x0, y, z) => {
  const x = Math.abs(x0);
  const top = ramp(y, 1.6, 1.71);
  let d = head(x, y, z) - lerp(0.005, 0.016, top) - 0.0022 * Math.sin(z * 210 + x * 60) * Math.sin(x * 170) * top;
  // Hairline: high on the forehead, down in front of the ears, across the nape.
  const line = z > 0.02 ? lerp(1.61, 1.672, ramp(z, 0.022, 0.06)) - 0.01 * ramp(x, 0.03, 0.06) : z > -0.035 ? 1.628 : lerp(1.628, 1.55, ramp(z, -0.035, -0.06));
  d = Math.max(d, line - y);
  return cut(d, ball(x, y, z, [0.09, 1.603, -0.005], [0.022, 0.034, 0.022]), 0.004);
};
/** Long hair: parted in the middle, drawn back over the ears; a bun or a plait down the back. */
const longHair = (head: Sdf, plait: boolean): Sdf => (x0, y, z) => {
  const x = Math.abs(x0);
  let d = head(x, y, z) - 0.013 + 0.005 * (1 - ramp(x, 0, 0.012)) * ramp(z, -0.08, 0.02) - 0.0015 * Math.sin((y * 0.7 - z) * 260);
  const line = z > 0.0 ? lerp(1.575, 1.668, ramp(z, 0.012, 0.075)) - 0.03 * ramp(x, 0.02, 0.07) * ramp(z, 0.03, 0.06) : lerp(1.575, 1.53, ramp(z, 0, -0.05));
  d = Math.max(d, line - y);
  if (plait) {
    const t = clamp((1.56 - y) / 0.42), w = 0.006 * Math.abs(Math.sin(y * 105));
    d = join(d, rod(x, y, z, [0, 1.57, -0.098], [0, 1.17, -0.135], 0.025, 0.015) - w * (1 - t * 0.5), 0.02);
    return d;
  }
  return join(d, ball(x, y, z, [0, 1.578, -0.112], [0.046, 0.04, 0.034]) + 0.002 * Math.sin(y * 330), 0.008);
};

const facePaint = (fem: boolean): Decal[] => {
  const out: Decal[] = [];
  for (const s of [1, -1]) {
    const e = (pts: [number, number][]) => pts.map(([x, y]) => [s * x, y] as [number, number]);
    const cx = 0.0315, cy = 1.611;
    // The eye: white, iris, the dark line of the upper lid; the eyebrow.
    out.push({ on: 'head', view: 'front', lift: 0.0009, slot: SLOT.fixed, c: [0.86, 0.82, 0.78], rough: 0.35, pts: e([[cx - 0.0145, cy - 0.0015], [cx - 0.006, cy + 0.006], [cx + 0.005, cy + 0.0062], [cx + 0.015, cy + 0.0012], [cx + 0.005, cy - 0.0058], [cx - 0.006, cy - 0.006]]) });
    out.push({ on: 'head', view: 'front', lift: 0.0016, slot: SLOT.fixed, c: [0.13, 0.08, 0.06], rough: 0.25, pts: e([0, 1, 2, 3, 4, 5].map((i) => [cx + 0.0062 * Math.cos((i * Math.PI) / 3 + 0.5), cy + 0.0062 * Math.sin((i * Math.PI) / 3 + 0.5)])) });
    const lid = fem ? 0.0042 : 0.003;
    out.push({ on: 'head', view: 'front', lift: 0.002, slot: SLOT.fixed, c: [0.09, 0.06, 0.05], tris: [0, 1, 4, 1, 5, 4, 1, 2, 5, 2, 6, 5, 2, 3, 6, 3, 7, 6], pts: e([[cx - 0.0155, cy - 0.001], [cx - 0.006, cy + 0.0055], [cx + 0.006, cy + 0.0058], [cx + 0.017, cy + 0.0015], [cx - 0.0155, cy + 0.0005], [cx - 0.006, cy + 0.0055 + lid], [cx + 0.006, cy + 0.0058 + lid], [cx + 0.019, cy + 0.0035]]) });
    const b = fem ? 0.0035 : 0.0065;
    out.push({ on: 'head', view: 'front', lift: 0.0014, slot: SLOT.hair, c: [0.95, 0.95, 0.95], rough: 0.8, tris: [0, 1, 4, 1, 5, 4, 1, 2, 5, 2, 6, 5, 2, 3, 6], pts: e([[0.012, 1.6265], [0.024, 1.6305], [0.038, 1.632], [0.052, 1.626], [0.012, 1.6265 + b], [0.024, 1.6305 + b], [0.038, 1.632 + b * 0.8]]) });
  }
  const lip: RGB = fem ? [0.86, 0.4, 0.4] : [0.8, 0.58, 0.55];
  out.push({ on: 'head', view: 'front', lift: 0.0018, slot: SLOT.skin, c: lip, rough: 0.4, tris: [0, 1, 5, 1, 2, 5, 2, 3, 5, 3, 4, 5], pts: [[0.024, 1.5485], [0.009, 1.5565], [0, 1.5545], [-0.009, 1.5565], [-0.024, 1.5485], [0, 1.549]] });
  out.push({ on: 'head', view: 'front', lift: 0.0018, slot: SLOT.skin, c: lip.map((v) => Math.min(1, v * 1.06)) as RGB, rough: 0.4, pts: [[0.023, 1.5475], [0, 1.548], [-0.023, 1.5475], [-0.01, 1.5405], [0.01, 1.5405]] });
  if (fem) out.push({ on: 'head', view: 'front', lift: 0.0012, slot: SLOT.fixed, c: [0.62, 0.06, 0.1], pts: [0, 1, 2, 3, 4, 5].map((i) => [0.0042 * Math.cos((i * Math.PI) / 3), 1.641 + 0.0042 * Math.sin((i * Math.PI) / 3)]) });
  return out;
};

const skinShade = (x: number, y: number, z: number): RGB => {
  // A little redder on cheeks, nose and ears; darker round the eyes.
  const k = Math.max(ramp(Math.hypot(Math.abs(x) - 0.04, y - 1.58, z - 0.06), 0.035, 0.01), ramp(Math.abs(x), 0.076, 0.082)) * 0.6;
  const e = ramp(Math.hypot(Math.abs(x) - 0.031, (y - 1.612) * 1.4, z - 0.085), 0.03, 0.012) * 0.2;
  return [1 - e, 0.985 - k * 0.07 - e * 1.1, 0.975 - k * 0.1 - e * 1.15];
};

const headPieces = (fem: boolean, hair: 'short' | 'bun' | 'plait' | 'none', head = headShape({ fem }), skull = headShape({ fem, ears: false })): Piece[] => {
  const out: Piece[] = [{ name: 'head', f: (x, y, z) => Math.max(head(x, y, z), 1.41 - y), lo: [-0.1, 1.4, -0.13], hi: [0.1, 1.76, 0.13], h: 0.0036, slot: SLOT.skin, rough: 0.55, rig: 'head', tris: [440, 84, 22], shade: skinShade }];
  if (hair !== 'none') {
    const f = hair === 'short' ? shortHair(skull) : longHair(skull, hair === 'plait');
    out.push({ name: 'hair', f, lo: [-0.12, hair === 'plait' ? 1.12 : 1.48, -0.19], hi: [0.12, 1.78, 0.13], h: 0.0042, slot: SLOT.hair, rough: 0.5, rig: 'head', tris: hair === 'short' ? [170, 44, 16] : [200, 64, 20] });
  }
  return out;
};

const moustache: Piece = {
  name: 'moustache', part: PART.moustache, thin: true, slot: SLOT.hair, rough: 0.7, rig: 'head', h: 0.002, tris: [40, 0, 0], lo: [-0.045, 1.54, 0.05], hi: [0.045, 1.585, 0.125],
  f: (x, y, z) => rod(Math.abs(x), y, z, [0.004, 1.566, 0.097], [0.027, 1.555, 0.083], 0.0062, 0.0032),
};
const glasses: Piece = {
  name: 'glasses', part: PART.glasses, thin: true, slot: SLOT.fixed, rough: 0.3, rig: 'head', h: 0.0016, tris: [64, 0, 0], lo: [-0.095, 1.585, -0.02], hi: [0.095, 1.64, 0.125],
  shade: () => [0.09, 0.08, 0.08],
  f: (x0, y, z) => {
    const x = Math.abs(x0), zc = 0.108 - (x - 0.031) * 0.35;
    const q = Math.hypot((x - 0.034) / 1.25, y - 1.611);
    let d = Math.hypot(q - 0.0155, z - zc) - 0.0022;
    d = Math.min(d, rod(x, y, z, [0, 1.617, 0.117], [0.016, 1.615, 0.113], 0.002));
    return Math.min(d, rod(x, y, z, [0.053, 1.616, 0.1], [0.084, 1.612, 0.0], 0.002));
  },
};

// ---- Arms and feet --------------------------------------------------------------------------------------

/** Bare arm from the shoulder to the fingertips, in the arm's frame. */
const armShape = (r: number, fist = false): Sdf => (x, y, z) => {
  let d = rod(x, y, z, [0, 0, 0], [0, -0.3, -0.004], 0.047 * r, 0.037 * r);
  d = join(d, rod(x, y, z, [0, -0.3, -0.004], [0, -0.38, 0.002], 0.037 * r, 0.037 * r), 0.02);
  d = join(d, rod(x, y, z, [0, -0.38, 0.002], [0, -0.545, 0.006], 0.037 * r, 0.0255 * r), 0.03);
  if (fist) {
    // Shoulder cap and biceps of a strong man; the hand closed, knuckles down, thumb across.
    d = join(d, ball(x, y, z, [0.004, -0.13, 0.006], [0.056 * r, 0.09, 0.056 * r]), 0.03);
    d = join(d, block(x, y, z, [-0.006, -0.598, 0.012], [0.024, 0.042, 0.037], 0.017), 0.02);
    for (let i = 0; i < 4; i++) d = join(d, ball(x, y, z, [-0.01, -0.632, 0.04 - i * 0.019], [0.022, 0.014, 0.0098]), 0.004);
    return join(d, rod(x, y, z, [-0.014, -0.572, 0.044], [-0.032, -0.606, 0.03], 0.0125, 0.0105), 0.008);
  }
  // Palm, four fingers a little curled, thumb.
  d = join(d, block(x, y, z, [-0.002, -0.592, 0.008], [0.0125 * r, 0.042, 0.036 * r], 0.012), 0.02);
  for (let i = 0; i < 4; i++) {
    const fz = 0.008 + (1.5 - i) * -0.0185 * r, l = [0.072, 0.083, 0.078, 0.06][3 - i];
    const a: V3 = [-0.002, -0.628, fz], b: V3 = [-0.007, -0.63 - l * 0.52, fz + 0.001], c: V3 = [-0.021, -0.63 - l * 0.95, fz + 0.002];
    d = join(d, Math.min(rod(x, y, z, a, b, 0.0092 * r, 0.0085 * r), rod(x, y, z, b, c, 0.0085 * r, 0.0068 * r)), 0.004);
  }
  const t = Math.min(rod(x, y, z, [-0.004, -0.572, 0.036], [-0.012, -0.612, 0.056], 0.0125 * r, 0.0098 * r), rod(x, y, z, [-0.012, -0.612, 0.056], [-0.016, -0.643, 0.056], 0.0098 * r, 0.0072 * r));
  return join(d, t, 0.012);
};
const arms = (sh: [number, number], r: number, from: number, tris: [number, number, number], fist = false): Piece => ({
  name: 'arm', mirror: true, slot: SLOT.skin, rough: 0.55, rig: 'arm', h: 0.0042, tris,
  lo: [sh[0] - 0.05, sh[1] - 0.52, -0.08], hi: [sh[0] + 0.66, sh[1] + 0.09, 0.1],
  f: onArm(sh, ((g) => (x, y, z) => Math.max(g(x, y, z), y + from))(armShape(r, fist))),
  shade: (x) => (x > 9 ? [1, 1, 1] : [1, 0.985, 0.975]),
});

const AX = 0.09;
const shoe: Piece = {
  name: 'shoe', mirror: true, slot: SLOT.shoes, rough: 0.45, rig: 'foot', h: 0.0045, tris: [110, 26, 9], lo: [0.02, -0.02, -0.12], hi: [0.17, 0.14, 0.23],
  f: (x, y, z) => {
    let d = rod(x, y, z, [AX, 0.05, -0.04], [AX + 0.004, 0.036, 0.1], 0.037, 0.04);
    d = join(d, ball(x, y, z, [AX + 0.003, 0.033, 0.14], [0.04, 0.03, 0.052]), 0.02);
    d = join(d, rod(x, y, z, [AX, 0.06, -0.022], [AX, 0.105, -0.018], 0.04, 0.036), 0.02);
    const w = 0.043 + 0.006 * ramp(z, 0, 0.09) - 0.006 * ramp(z, 0.0, -0.05);
    const sole = Math.max(Math.hypot(x - AX - 0.003, Math.max(0, Math.abs(z - 0.055) - 0.093) * 1.0) - w, Math.abs(y - 0.012) - 0.012);
    return Math.max(join(Math.max(d, 0.02 - y), sole, 0.004), -y);
  },
  shade: (_x, y) => (y < 0.02 ? [0.5, 0.47, 0.45] : [1, 1, 1]),
};
const foot: Piece = {
  name: 'foot', mirror: true, keep: 0.6, slot: SLOT.skin, rough: 0.6, rig: 'foot', h: 0.0042, tris: [90, 22, 8], lo: [0.02, 0.0, -0.11], hi: [0.17, 0.2, 0.2],
  f: (x, y, z) => {
    let d = rod(x, y, z, [AX, 0.05, -0.036], [AX, 0.052, -0.03], 0.031);
    d = join(d, rod(x, y, z, [AX, 0.18, -0.012], [AX, 0.07, -0.014], 0.036, 0.034), 0.03);
    d = join(d, rod(x, y, z, [AX, 0.058, 0.0], [AX + 0.004, 0.036, 0.1], 0.03, 0.019), 0.03);
    d = join(d, ball(x, y, z, [AX + 0.004, 0.032, 0.115], [0.042, 0.014, 0.046]), 0.02);
    return Math.max(d, 0.016 - y);
  },
  shade: () => [0.95, 0.92, 0.9],
};
/** Bare shins under a saree, up to below the knee: seen when she runs or falls. */
const shins: Piece = {
  name: 'shins', mirror: true, slot: SLOT.skin, rough: 0.6, rig: 'body', h: 0.006, tris: [24, 10, 0], lo: [0.02, 0.1, -0.1], hi: [0.17, 0.56, 0.1], keep: 0.6,
  f: (x, y, z) => Math.max(rod(x, y, z, [AX, 0.44, 0], [AX, 0.14, -0.012], 0.05, 0.036), 0.12 - y, y - 0.38),
};
const chappal: Piece = {
  name: 'chappal', mirror: true, slot: SLOT.shoes, rough: 0.6, rig: 'foot', h: 0.0042, tris: [64, 14, 6], lo: [0.02, -0.01, -0.12], hi: [0.17, 0.08, 0.2],
  f: (x, y, z) => {
    const w = 0.038 + 0.01 * ramp(z, 0, 0.09);
    const sole = Math.max(Math.hypot(x - AX - 0.003, Math.max(0, Math.abs(z - 0.045) - 0.088)) - w, Math.abs(y - 0.01) - 0.01);
    // The strap across the instep.
    const s = Math.max(ball(x, y, z, [AX + 0.004, 0.02, 0.085], [0.052, 0.042, 0.08]), Math.abs(z - 0.075 - Math.abs(x - AX) * -0.5) - 0.012);
    return Math.min(sole, s);
  },
};

// ---- Trousers -------------------------------------------------------------------------------------------

/** Two legs and a seat. `leg`: [y, half width, front, back, centre z] down one leg. */
const trousers = (hips: number[][], leg: number[][], fold: number, lo: number): Sdf => (x0, y, z) => {
  const x = Math.abs(x0);
  let d = loft(x - AX, y, z, leg, 2.1);
  // Creases gather at the ankle and behind the knee.
  d += fold * (ramp(y, 0.3, 0.1) * Math.sin(y * 130 + z * 30 + x0 * 25) + 0.7 * ramp(Math.abs(y - 0.45), 0.12, 0.02) * ramp(z, 0.02, -0.04) * Math.sin(y * 110));
  d = Math.max(d, lo - y, y - 0.9);
  const seat = Math.max(loft(x, y, z, hips, 2.3), 0.775 - y, y - 0.96);
  return join(d, seat, 0.045);
};
const LEG_M = [[0.05, 0.06, 0.066, 0.062, -0.004], [0.25, 0.062, 0.064, 0.066, -0.006], [0.45, 0.066, 0.068, 0.066, 0.008], [0.65, 0.079, 0.084, 0.086, 0.002], [0.82, 0.086, 0.1, 0.108, -0.002]];
const LEG_P = [[0.05, 0.058, 0.062, 0.062, -0.006], [0.25, 0.066, 0.07, 0.074, -0.006], [0.45, 0.074, 0.08, 0.078, 0.004], [0.65, 0.084, 0.092, 0.094, 0.0], [0.82, 0.088, 0.1, 0.11, -0.002]];
/** Salwar: full to the shin, gathered at the ankle. */
const LEG_S = [[0.07, 0.044, 0.046, 0.048, -0.008], [0.14, 0.062, 0.064, 0.068, -0.008], [0.3, 0.078, 0.084, 0.088, -0.004], [0.5, 0.084, 0.094, 0.094, 0.0], [0.82, 0.088, 0.1, 0.11, -0.002]];
const HIPS_M = [[0.76, 0.168, 0.108, 0.12], [0.86, 0.17, 0.11, 0.128], [0.95, 0.158, 0.106, 0.102]];

// ---- Upper bodies ---------------------------------------------------------------------------------------

/** [y, half width, front depth, back depth, centre z] */
const TORSO_M = [[0.76, 0.18, 0.12, 0.132], [0.86, 0.176, 0.118, 0.13], [0.96, 0.162, 0.114, 0.106], [1.07, 0.16, 0.115, 0.1], [1.2, 0.168, 0.121, 0.112], [1.3, 0.165, 0.112, 0.115], [1.38, 0.125, 0.08, 0.1], [1.43, 0.08, 0.062, 0.078], [1.48, 0.06, 0.055, 0.066]].map((r) => [...r.slice(0, 4), -0.006]);
const TORSO_F = [[0.78, 0.178, 0.112, 0.142], [0.88, 0.172, 0.11, 0.136], [0.97, 0.146, 0.102, 0.108], [1.05, 0.124, 0.094, 0.088], [1.14, 0.132, 0.1, 0.092], [1.23, 0.138, 0.106, 0.096], [1.3, 0.134, 0.095, 0.096], [1.36, 0.105, 0.07, 0.086], [1.41, 0.066, 0.05, 0.064], [1.46, 0.05, 0.046, 0.055]].map((r) => [...r, -0.006]);
const SH_M: [number, number] = [0.168, 1.36], SH_F: [number, number] = [0.146, 1.335];

/** Chest and shoulders in cloth (o: how loose), with sleeves to `t` down the arm, radius a at the shoulder to b at the cuff. */
const upper = (sh: [number, number], tab: number[][], fem: boolean, o: number, t: number, a: number, b: number, top = fem ? 1.415 : 1.455): Sdf => {
  const sleeve = onArm(sh, (x, y, z) => {
    const w = 0.0022 * Math.sin(y * 95 + z * 40) * ramp(-y, 0.05, 0.15);
    return Math.max(Math.min(rod(x, y, z, [0, 0.0, 0], [0, -Math.min(t, 0.3), -0.002], a, t > 0.3 ? lerp(a, b, 0.6) : b), t > 0.3 ? rod(x, y, z, [0, -0.3, -0.002], [0, -t, 0.005], lerp(a, b, 0.6), b) : 9) + w, -t - y);
  });
  return (x0, y, z) => {
    const x = Math.abs(x0);
    let d = loft(x, y, z, tab, 2.25) - o;
    if (fem) d = join(d, ball(x, y, z, [0.06, 1.205, 0.062], [0.056 + o, 0.052 + o, 0.05 + o]), 0.045);
    // From the neck out to the shoulder.
    d = join(d, rod(x, y, z, [0.045, sh[1] + 0.058, -0.014], [sh[0] - 0.01, sh[1] - 0.002, -0.006], fem ? 0.03 : 0.036, a * 0.9), 0.05);
    // Closed round the neck, lower in front.
    return Math.max(join(d, sleeve(x, y, z), 0.028), y - top + z * 0.22);
  };
};
/** Neck opening: a V (or round, flat = 1) cut into the front, and the hole for the neck. */
const neckline = (d: number, x: number, y: number, z: number, top: number, depth: number, w: number, r: number) => {
  const X = Math.abs(x);
  d = cut(d, rod(X, y, z, [0, top - 0.02, -0.012], [0, top + 0.1, -0.006], r, r * 1.05), 0.004);
  const v = Math.max((X - w * clamp((y - top + depth) / depth, 0, 1.4)) * 0.85, top - depth - y, 0.02 - z);
  return Math.max(d, -v);
};

const chestSkin = (sh: [number, number], tab: number[][], fem: boolean, lo: number, hi = 1.45): Piece => {
  const u = upper(sh, tab, fem, -0.012, 0.02, 0.036, 0.036, 9);
  return { name: 'chest', f: (x, y, z) => Math.max(u(x, y, z), lo - y, y - hi, Math.abs(x) - 0.1), lo: [-0.2, lo - 0.02, -0.14], hi: [0.2, 1.48, 0.15], h: 0.006, slot: SLOT.skin, rough: 0.55, rig: 'body', tris: [40, 6, 0] };
};

function man(sikh: boolean): Body {
  const sh = SH_M;
  const u = upper(sh, TORSO_M, false, 0.004, 0.23, 0.058, 0.059);
  const hem = sikh ? 0.908 : 0.775;
  const shirt: Sdf = (x, y, z) => {
    // Loose over the belt, dragged into folds at the waist and under the arms.
    const w = ramp(y, 1.2, 0.98);
    let d = u(x, y, z) - (sikh ? 0.012 * ramp(Math.abs(y - 0.985), 0.07, 0.0) : 0.017 * ramp(y, 1.05, 0.88));
    d += 0.0032 * w * Math.sin(y * 78 + Math.abs(x) * 34 + 5 * Math.sin(x * 11 + z * 8)) + 0.0022 * ramp(Math.abs(x), 0.1, 0.17) * Math.sin(y * 70 - Math.abs(x) * 60);
    d = Math.max(d, hem + (sikh ? 0 : 0.03 * ramp(Math.abs(x), 0.1, 0.18)) - y);
    // Collar: a stand round the neck, folded over.
    const X = Math.abs(x), cy = 1.437 + z * 0.12, q = Math.hypot(X / 1.0, (z + 0.008) / 1.05);
    const col = Math.max(Math.abs(q - 0.068 + (y - 1.44) * 0.5) - 0.0055, Math.abs(y - cy + z * 0.3) - 0.017, z > 0.02 ? 0.02 - X * 1.2 + (y - 1.42) * 0.2 : -1);
    d = neckline(d, x, y, z, 1.445, 0.075, 0.03, 0.058);
    return join(d, col, 0.006);
  };
  const p: Piece[] = [
    { name: 'shirt', f: shirt, lo: [-0.42, 0.75, -0.18], hi: [0.42, 1.5, 0.17], h: 0.0068, slot: SLOT.top, rough: 0.85, rig: 'body', tris: [500, 132, 46] },
    { name: 'trousers', f: trousers(HIPS_M, LEG_M, 0.003, 0.028), lo: [-0.2, 0.01, -0.16], hi: [0.2, 0.98, 0.15], h: 0.0068, slot: SLOT.bottom, rough: 0.85, rig: 'body', tris: [360, 124, 42] },
    arms(sh, 1, 0.18, [170, 38, 10]),
    shoe,
    chestSkin(sh, TORSO_M, false, 1.3),
  ];
  const decals = facePaint(false);
  if (sikh) {
    const base = headShape({ fem: false });
    p.push(...headPieces(false, 'none', base));
    p.push({
      name: 'beard', slot: SLOT.hair, rough: 0.75, rig: 'head', h: 0.0042, tris: [130, 34, 10], lo: [-0.1, 1.43, -0.05], hi: [0.1, 1.62, 0.14],
      f: (x0, y, z) => {
        const x = Math.abs(x0);
        let d = base(x, y, z) - lerp(0.008, 0.017, ramp(y, 1.57, 1.51)) + 0.0018 * Math.sin(x * 260 + y * 90);
        d = join(d, ball(x, y, z, [0, 1.503, 0.066], [0.046, 0.042, 0.034]), 0.03);
        // Up to the sideburns; clear of the lips, the cheeks and the neck.
        const line = lerp(1.545, 1.615, ramp(z, 0.075, 0.015));
        d = Math.max(d, y - line - (x < 0.04 ? 0.027 * ramp(x, 0.0, 0.004) * ramp(z, 0.06, 0.08) : 0), -0.012 - z, 1.455 - y);
        return cut(d, ball(x, y, z, [0, 1.5475, 0.105], [0.026, 0.0105, 0.03]), 0.004);
      },
    });
    p.push({
      name: 'turban', slot: SLOT.accent, rough: 0.9, rig: 'head', h: 0.0048, tris: [230, 62, 20], lo: [-0.15, 1.57, -0.17], hi: [0.15, 1.83, 0.15],
      f: (x0, y, z) => {
        // Wound layers rising to a peak over the forehead, each lap crossing at the front.
        const x = Math.abs(x0);
        let d = ball(x, y - z * 0.22, z, [0, 1.7, -0.012], [0.112, 0.088, 0.125]);
        d = join(d, ball(x, y - z * 0.22, z, [0, 1.735, -0.01], [0.088, 0.07, 0.1]), 0.03);
        const lap = (y - z * 0.1 - x * 0.75) * 34;
        d += 0.0042 * (Math.abs(lap - Math.round(lap)) * 2 - 0.5) * ramp(z, -0.1, 0.0);
        const line = 1.655 - 0.035 * ramp(z, 0.05, -0.04) - 0.02 * ramp(z, -0.05, -0.12) + 0.012 * ramp(x, 0.05, 0);
        return Math.max(d, line - y);
      },
    });
    p.push({ name: 'belt', slot: SLOT.fixed, rough: 0.5, rig: 'body', h: 0.006, tris: [60, 16, 0], lo: [-0.2, 0.86, -0.16], hi: [0.2, 0.96, 0.15], thin: true, f: (x, y, z) => Math.max(loft(x, y, z, HIPS_M, 2.3) - 0.013, Math.abs(y - 0.893) - 0.017), shade: () => [0.16, 0.11, 0.08] });
    decals.push({ on: 'belt', view: 'front', pts: [[-0.02, 0.878], [0.02, 0.878], [0.02, 0.908], [-0.02, 0.908]], slot: SLOT.fixed, c: [0.78, 0.76, 0.7], rough: 0.3, lift: 0.004 });
  } else {
    p.push(...headPieces(false, 'short'), moustache);
  }
  p.push(glasses);
  // Button band, buttons, a breast pocket.
  const a = sikh ? 0.93 : 0.8;
  decals.push({ on: 'shirt', view: 'front', lift: 0.0035, slot: SLOT.top, c: [0.9, 0.9, 0.9], rough: 0.85, tris: strip(9), pts: band(0.0, 0.013, 1.345, a, 9) });
  for (let i = 0; i < 5; i++) {
    const y = 1.33 - i * (sikh ? 0.08 : 0.105);
    decals.push({ on: 'shirt', view: 'front', lift: 0.0055, slot: SLOT.fixed, c: [0.9, 0.88, 0.82], pts: [[-0.005, y - 0.005], [0.005, y - 0.005], [0.005, y + 0.005], [-0.005, y + 0.005]] });
  }
  decals.push({ on: 'shirt', view: 'front', lift: 0.0045, slot: SLOT.top, c: [0.88, 0.88, 0.88], rough: 0.85, tris: [0, 1, 3, 1, 4, 3, 1, 2, 4, 2, 5, 4], pts: [[0.045, 1.2], [0.082, 1.193], [0.118, 1.2], [0.045, 1.29], [0.082, 1.29], [0.118, 1.29]] });
  return { name: sikh ? 'sikh' : 'man', sh, pieces: p, decals };
}

/** Points of a strip down the front: x ± w, from y0 to y1, n steps; and its triangles. */
const band = (x: number, w: number, y0: number, y1: number, n: number): [number, number][] =>
  Array.from({ length: n + 1 }, (_, i) => lerp(y0, y1, i / n)).flatMap((y) => [[x - w, y], [x + w, y]] as [number, number][]);
const strip = (n: number) => Array.from({ length: n }, (_, i) => [i * 2, i * 2 + 3, i * 2 + 1, i * 2, i * 2 + 2, i * 2 + 3]).flat();

function kurta(): Body {
  const sh = SH_M;
  const TAB = [[0.4, 0.206, 0.142, 0.15, -0.004], [0.55, 0.2, 0.136, 0.15, -0.004], [0.75, 0.188, 0.13, 0.144, -0.005], [0.92, 0.177, 0.124, 0.124, -0.006], ...TORSO_M.slice(3).map((r) => [r[0], r[1] + 0.003, r[2], r[3], r[4]])];
  const u = upper(sh, TAB, false, 0.006, 0.5, 0.06, 0.044);
  const f: Sdf = (x, y, z) => {
    const a = Math.atan2(x, z), low = ramp(y, 1.0, 0.5);
    let d = u(x, y, z);
    // Hanging folds that deepen towards the hem.
    d += low * (0.0065 * Math.sin(a * 9 + 1.3 * Math.sin(a * 3)) + 0.003 * Math.sin(a * 17 + 2)) + 0.0028 * ramp(Math.abs(y - 1.02), 0.14, 0.02) * Math.sin(y * 70 + Math.abs(x) * 40);
    d = Math.max(d, 0.46 - y);
    // Side slits.
    d = Math.max(d, -Math.max(Math.abs(z + 0.004) - 0.009 * ramp(y, 0.68, 0.5), y - 0.66, 0.12 - Math.abs(x)));
    const X = Math.abs(x), col = Math.max(Math.abs(Math.hypot(X, (z + 0.008) / 1.05) - 0.064) - 0.005, Math.abs(y - 1.444 - z * 0.12) - 0.017, z > 0.02 ? 0.008 - X : -1);
    return join(neckline(d, x, y, z, 1.44, 0.1, 0.017, 0.058), col, 0.005);
  };
  return {
    name: 'kurta', sh,
    pieces: [
      { name: 'kurta', f, lo: [-0.64, 0.43, -0.2], hi: [0.64, 1.5, 0.19], h: 0.0072, slot: SLOT.top, rough: 0.88, rig: 'skirt', tris: [760, 190, 64] },
      { name: 'pyjama', f: trousers(HIPS_M, LEG_P, 0.005, 0.045), lo: [-0.2, 0.02, -0.16], hi: [0.2, 0.62, 0.15], h: 0.0072, slot: SLOT.bottom, rough: 0.88, rig: 'body', tris: [240, 78, 30], keep: 0.6 },
      arms(sh, 1, 0.46, [140, 26, 8]),
      foot, chappal,
      ...headPieces(false, 'short'), moustache, glasses,
      chestSkin(sh, TORSO_M, false, 1.3),
    ],
    decals: [
      ...facePaint(false),
      { on: 'kurta', view: 'front', lift: 0.0035, slot: SLOT.top, c: [0.86, 0.85, 0.84], rough: 0.85, tris: strip(5), pts: band(0, 0.015, 1.335, 1.12, 5) },
      ...[0, 1, 2, 3].map((i): Decal => ({ on: 'kurta', view: 'front', lift: 0.0055, slot: SLOT.fixed, c: [0.75, 0.62, 0.36], rough: 0.4, pts: [[-0.005, 1.31 - i * 0.055], [0, 1.304 - i * 0.055], [0.005, 1.31 - i * 0.055], [0, 1.316 - i * 0.055]] })),
    ],
  };
}

function salwar(): Body {
  const sh = SH_F;
  const TAB = [[0.45, 0.225, 0.158, 0.17, -0.004], [0.6, 0.21, 0.145, 0.162, -0.004], [0.78, 0.19, 0.126, 0.152, -0.005], ...TORSO_F.slice(1)];
  const u = upper(sh, TAB, true, 0.004, 0.4, 0.046, 0.04);
  const cloth: Sdf = (x, y, z) => {
    const a = Math.atan2(x, z), low = ramp(y, 0.95, 0.52);
    const d = u(x, y, z) + low * (0.0085 * Math.sin(a * 8 + Math.sin(a * 3)) + 0.003 * Math.sin(a * 15 + 1)) + 0.002 * ramp(Math.abs(y - 1.05), 0.1, 0.02) * Math.sin(y * 85 + Math.abs(x) * 40);
    return neckline(Math.max(d, 0.5 - y), x, y, z, 1.42, 0.075, 0.045, 0.052);
  };
  // Dupatta: a loop across the chest, over both shoulders, two ends down the back.
  const dupatta: Sdf = (x0, y, z) => {
    const x = Math.abs(x0);
    const base = Math.min(u(x, y, z), ball(x, y, z, [0, 1.4, -0.01], [0.09, 0.06, 0.08]));
    const fold = 0.004 * Math.sin((z > 0 ? Math.hypot(x, (y - 1.42) * 0.8) : x) * 150);
    const sheet = base - 0.02 + fold;
    const q = Math.hypot(x / 0.125, (y - 1.42) / 0.19);
    const front = Math.max((Math.abs(q - 1) - 0.33) * 0.13, y - 1.42);
    const back = Math.max(Math.abs(x - 0.095 - 0.01 * Math.sin(y * 7)) - 0.045, 0.68 - y, y - 1.42);
    const over = Math.max(Math.abs(x - 0.095) - 0.045, 1.33 - y);
    const m = Math.min(z > -0.01 ? front : back, over);
    return -join(-sheet, -m, 0.016);
  };
  return {
    name: 'salwar', sh,
    pieces: [
      { name: 'kameez', f: cloth, lo: [-0.56, 0.47, -0.22], hi: [0.56, 1.46, 0.2], h: 0.007, slot: SLOT.top, rough: 0.85, rig: 'skirt', tris: [470, 160, 56] },
      { name: 'dupatta', f: dupatta, lo: [-0.2, 0.65, -0.22], hi: [0.2, 1.47, 0.2], h: 0.0062, slot: SLOT.accent, rough: 0.8, rig: 'body', tris: [270, 78, 24] },
      { name: 'salwar', f: trousers(HIPS_M, LEG_S, 0.005, 0.075), lo: [-0.2, 0.05, -0.16], hi: [0.2, 0.66, 0.15], h: 0.0072, slot: SLOT.bottom, rough: 0.85, rig: 'body', tris: [230, 76, 28], keep: 0.64 },
      arms(sh, 0.84, 0.36, [130, 26, 8]),
      foot, chappal,
      ...headPieces(true, 'plait'), glasses,
      chestSkin(sh, TORSO_F, true, 1.26),
    ],
    decals: [
      ...facePaint(true),
      { on: 'kameez', view: 'ring', y0: 0.507, y1: 0.538, seg: [26, 0], slot: SLOT.accent, c: [1, 1, 1], lift: 0.01 },
    ],
  };
}

function saree(): Body {
  const sh = SH_F;
  const WRAP = [[0.03, 0.165, 0.14, 0.15, 0.004], [0.2, 0.17, 0.135, 0.145, 0.002], [0.45, 0.176, 0.13, 0.145, 0], [0.7, 0.184, 0.126, 0.15, -0.003], [0.86, 0.182, 0.12, 0.146, -0.005], [0.97, 0.156, 0.11, 0.116, -0.006], [1.05, 0.132, 0.1, 0.094, -0.006]];
  const u = upper(sh, TORSO_F, true, 0.001, 0.17, 0.045, 0.044);
  const wrap: Sdf = (x, y, z) => {
    const a = Math.atan2(x, z);
    // Pleats down the front, a little to the left; soft folds round the rest.
    const front = z > 0 ? ramp(Math.abs(x - 0.012), 0.085, 0.045) * ramp(y, 0.96, 0.8) : 0;
    let d = loft(x, y, z, WRAP, 2.2) - 0.012 * front - 0.0075 * front * Math.sin(x * 190) * ramp(y, 0.98, 0.5);
    d += ramp(y, 0.9, 0.2) * (1 - front) * (0.005 * Math.sin(a * 9 + y * 5) + 0.0025 * Math.sin(a * 17));
    d += 0.004 * (1 - front) * ramp(Math.abs(y - 0.72), 0.25, 0.05) * Math.sin(y * 55 + x * 42);
    return Math.max(d, 0.035 - y, y - 1.0 + x * 0.05);
  };
  // The pallu: from the right hip across the chest, over the left shoulder, down the back.
  const pallu: Sdf = (x, y, z) => {
    const body = Math.min(u(x, y, z), loft(x, y, z, WRAP, 2.2) + (y > 1.06 ? 1 : 0));
    const c = (y - 0.98) * 0.66 - 0.115 - x; // distance across the diagonal
    const sheet = body - 0.018 + 0.004 * Math.sin((z > 0 ? c : x) * 150);
    const front = Math.max(Math.abs(c * 0.83) - 0.078, 0.955 - y, y - 1.44);
    const back = Math.max(Math.abs(x - 0.1 + (1.36 - y) * 0.045) - 0.072, 0.56 - y, y - 1.44);
    const over = Math.max(Math.abs(x - 0.1) - 0.055, 1.33 - y);
    return -join(-sheet, -Math.min(z > -0.01 ? front : back, over), 0.014);
  };
  const gold: RGB = [0.83, 0.62, 0.2];
  return {
    name: 'saree', sh,
    pieces: [
      { name: 'wrap', f: wrap, lo: [-0.23, 0.0, -0.2], hi: [0.23, 1.02, 0.2], h: 0.0068, slot: SLOT.top, rough: 0.7, rig: 'wrap', tris: [450, 150, 54] },
      { name: 'pallu', f: pallu, lo: [-0.22, 0.52, -0.21], hi: [0.22, 1.46, 0.2], h: 0.0062, slot: SLOT.top, rough: 0.7, rig: 'body', tris: [250, 80, 26], shade: (x, y, z) => { const c = Math.abs(((y - 0.98) * 0.66 - 0.115 - x) * 0.83); return z > 0 ? (c > 0.062 ? gold.map((v) => v * 1.05) as RGB : [0.93, 0.93, 0.93]) : y < 0.62 ? gold : [0.93, 0.93, 0.93]; } },
      { name: 'blouse', f: (x, y, z) => neckline(Math.max(u(x, y, z), 1.115 - y), x, y, z, 1.4, 0.085, 0.06, 0.056), lo: [-0.36, 1.08, -0.15], hi: [0.36, 1.45, 0.17], h: 0.0062, slot: SLOT.accent, rough: 0.7, rig: 'body', tris: [180, 60, 20] },
      { name: 'midriff', f: (x, y, z) => Math.max(loft(x, y, z, TORSO_F, 2.2) + 0.006, 0.95 - y, y - 1.17), lo: [-0.17, 0.93, -0.13], hi: [0.17, 1.19, 0.13], h: 0.007, slot: SLOT.skin, rough: 0.55, rig: 'body', tris: [44, 14, 8] },
      arms(sh, 0.84, 0.13, [150, 36, 10]),
      foot, chappal, shins,
      ...headPieces(true, 'bun'), glasses,
      chestSkin(sh, TORSO_F, true, 1.26),
    ],
    decals: [
      ...facePaint(true),
      { on: 'wrap', view: 'ring', y0: 0.045, y1: 0.09, seg: [30, 14], slot: SLOT.fixed, c: gold, lift: 0.009, rough: 0.45 },
      ...[1, -1].map((s): Decal => ({ on: 'arm', arm: true, view: 'ring', y0: s * 0.515, y1: s * 0.532, seg: [8, 0], slot: SLOT.fixed, c: gold, lift: 0.004, rough: 0.3 })),
    ],
  };
}

const eyeless = (d: Decal[]) => d.filter((q) => q.view !== 'front' || q.slot !== SLOT.fixed);
/** The same detail on every level of the body, not only the near one: it is what tells him apart far off. */
const far = (d: Decal, lods = 3): Decal => ({ ...d, lods }) as Decal;

/** Posh gangster: black dinner suit with satin lapels, white shirt front, bow tie, flared trousers, big dark glasses, hair oiled back. */
function suit(): Body {
  const sh: [number, number] = [0.2, 1.366];
  const TAB = [[0.66, 0.206, 0.138, 0.152], [0.8, 0.198, 0.13, 0.146], [0.95, 0.174, 0.12, 0.116], [1.05, 0.17, 0.12, 0.108], [1.2, 0.194, 0.13, 0.122], [1.3, 0.202, 0.124, 0.126], [1.38, 0.16, 0.092, 0.11], [1.43, 0.09, 0.066, 0.082], [1.48, 0.064, 0.057, 0.068]].map((r) => [...r, -0.006]);
  const LEG = [[0.02, 0.083, 0.104, 0.094, 0.006], [0.2, 0.07, 0.076, 0.074, 0], [0.45, 0.066, 0.07, 0.068, 0.008], [0.65, 0.081, 0.087, 0.088, 0.002], [0.82, 0.088, 0.1, 0.11, -0.002]];
  // Padded shoulders, long sleeves.
  const u = upper(sh, TAB, false, 0.006, 0.54, 0.067, 0.047, 1.45);
  const jacket: Sdf = (x, y, z) => {
    let d = u(x, y, z) + 0.0016 * ramp(Math.abs(y - 1.03), 0.1, 0.0) * Math.sin(y * 80 + Math.abs(x) * 45);
    d = Math.max(d, 0.69 + 0.02 * ramp(Math.abs(x), 0.07, 0) * ramp(z, 0, 0.05) - y);
    return neckline(d, x, y, z, 1.445, 0.045, 0.045, 0.06);
  };
  const skull = headShape({ fem: false, ears: false });
  const W: RGB = [0.96, 0.955, 0.93], SATIN: RGB = [0.2, 0.2, 0.235], INK: RGB = [0.035, 0.035, 0.045];
  const head = headPieces(false, 'none');
  const hair: Piece = {
    name: 'hair', slot: SLOT.hair, rough: 0.28, rig: 'head', h: 0.0042, tris: [170, 44, 16], lo: [-0.12, 1.48, -0.16], hi: [0.12, 1.78, 0.13],
    f: (x0, y, z) => {
      // Combed straight back, full on top, long at the nape, sideburns to the jaw.
      const x = Math.abs(x0), top = ramp(y, 1.6, 1.7);
      let d = skull(x, y, z) - lerp(0.007, 0.02, top) - 0.012 * ramp(z, -0.05, -0.1) + 0.0016 * Math.sin(x * 330) * top;
      const line = z > 0.02 ? lerp(1.6, 1.682, ramp(z, 0.026, 0.07)) : z > -0.03 ? (z > -0.012 ? 1.572 : 1.628) : lerp(1.62, 1.515, ramp(z, -0.03, -0.06));
      d = Math.max(d, line - y);
      return cut(d, ball(x, y, z, [0.09, 1.603, -0.014], [0.022, 0.034, 0.017]), 0.003);
    },
  };
  const shades: Piece = {
    name: 'shades', thin: true, slot: SLOT.fixed, rough: 0.12, rig: 'head', h: 0.0024, tris: [96, 36, 10], lo: [-0.1, 1.57, -0.03], hi: [0.1, 1.65, 0.13],
    shade: (x, y) => (Math.abs(x) > 0.066 || (Math.abs(x) < 0.009 && y > 1.61) ? [0.85, 0.66, 0.24] : [0.02, 0.02, 0.028]),
    f: (x0, y, z) => {
      const x = Math.abs(x0), zc = 0.108 - Math.max(0, x - 0.02) * 0.36;
      const lens = block(x, y, z, [0.036, 1.609 - x * 0.03, zc], [0.027, 0.0215, 0.0042], 0.004);
      return Math.min(lens, rod(x, y, z, [0, 1.62, 0.113], [0.012, 1.62, 0.111], 0.0035), rod(x, y, z, [0.062, 1.62, 0.094], [0.086, 1.613, -0.01], 0.0036));
    },
  };
  // Down to the button: the white shirt front, and the wide lapels either side of it.
  const open = (y: number) => 0.066 * ramp(y, 1.03, 1.33) + 0.001;
  const front: Piece = {
    name: 'front', slot: SLOT.fixed, rough: 0.75, rig: 'body', h: 0.0052, tris: [60, 26, 10], lo: [-0.1, 1.02, 0.02], hi: [0.1, 1.44, 0.2], shade: () => W,
    f: (x, y, z) => Math.max(Math.abs(u(x, y, z) + 0.002) - 0.0105, Math.abs(x) - open(y) - 0.012, 1.035 - y, y - 1.425, 0.03 - z),
  };
  const lapels: Piece = {
    name: 'lapels', thin: true, mirror: true, slot: SLOT.fixed, rough: 0.24, rig: 'body', h: 0.0048, tris: [36, 13, 0], lo: [-0.02, 1.0, 0.02], hi: [0.18, 1.44, 0.2], shade: () => SATIN,
    f: (x, y, z) => Math.max(Math.abs(u(x, y, z) - 0.004) - 0.01, open(y) - x, x - open(y) - (y > 1.278 ? lerp(0.078, 0.03, ramp(y, 1.285, 1.41)) : lerp(0.012, 0.05, ramp(y, 1.03, 1.26))), 1.02 - y, y - 1.42, 0.03 - z),
  };
  const bow: Piece = {
    name: 'bow', thin: true, slot: SLOT.fixed, rough: 0.35, rig: 'body', h: 0.004, tris: [36, 12, 0], lo: [-0.08, 1.37, 0.03], hi: [0.08, 1.45, 0.13], shade: () => INK,
    f: (x0, y, z) => {
      const x = Math.abs(x0);
      return Math.min(Math.max((Math.abs(y - 1.41) - lerp(0.009, 0.031, clamp(x / 0.06))) * 0.85, x - 0.06, Math.abs(z - 0.086 + x * 0.2) - 0.01), ball(x, y, z, [0, 1.41, 0.09], [0.012, 0.013, 0.013]));
    },
  };
  const collar: Piece = {
    name: 'collar', thin: true, slot: SLOT.fixed, rough: 0.7, rig: 'body', h: 0.0042, tris: [70, 22, 8], lo: [-0.1, 1.38, -0.1], hi: [0.1, 1.48, 0.12], shade: () => W,
    f: (x, y, z) => Math.max(Math.abs(Math.hypot(x, (z + 0.006) / 1.06) - 0.066 + (y - 1.44) * 0.4) - 0.0065, Math.abs(y - 1.432 + z * 0.22) - 0.024),
  };
  // The boss's white silk scarf, hanging long down both sides, and the rose in his lapel.
  const scarf: Piece = {
    name: 'scarf', part: PART.scarf, thin: true, slot: SLOT.fixed, rough: 0.45, rig: 'body', h: 0.006, tris: [150, 46, 16], lo: [-0.2, 0.74, -0.15], hi: [0.2, 1.5, 0.2],
    shade: (_x, y) => (y < 0.8 ? [0.82, 0.8, 0.74] : W),
    f: (x0, y, z) => {
      const x = Math.abs(x0), sheet = Math.min(u(x, y, z), rod(x, y, z, [0, 1.4, -0.01], [0, 1.445, -0.008], 0.076)) - 0.019 + 0.003 * Math.sin(x * 170);
      const strip = z > -0.005 ? Math.max(Math.abs(x - 0.1 + 0.02 * ramp(y, 1.3, 1.42)) - 0.034, 0.78 - y) : Math.max(1.36 - y, x - 0.13);
      return -join(-sheet, -Math.max(strip, y - 1.462), 0.012);
    },
  };
  const rose: Piece = { name: 'rose', part: PART.scarf, thin: true, slot: SLOT.fixed, rough: 0.7, rig: 'body', h: 0.005, tris: [24, 12, 0], lo: [0.1, 1.22, 0.05], hi: [0.21, 1.34, 0.18], shade: () => [0.78, 0.05, 0.1], f: (x, y, z) => ball(x, y, z, [0.158, 1.285, 0.106], [0.024, 0.024, 0.02]) };
  const mou: Piece = { ...moustache, part: undefined, tris: [30, 0, 0], f: (x, y, z) => rod(Math.abs(x), y, z, [0.003, 1.565, 0.097], [0.028, 1.559, 0.083], 0.0042, 0.0024) };
  return {
    name: 'suit', sh, held: [PISTOL],
    pieces: [
      { name: 'jacket', f: jacket, lo: [-0.62, 0.66, -0.2], hi: [0.62, 1.5, 0.18], h: 0.0072, slot: SLOT.top, rough: 0.62, rig: 'body', tris: [500, 140, 52] },
      { name: 'trousers', part: PART.legs, thin: true, f: trousers(HIPS_M, LEG, 0.0012, 0.022), lo: [-0.2, 0.005, -0.16], hi: [0.2, 0.98, 0.16], h: 0.0074, slot: SLOT.bottom, rough: 0.68, rig: 'body', tris: [260, 92, 36] },
      arms(sh, 1.1, 0.52, [84, 20, 6], true),
      { ...shoe, part: PART.legs, rough: 0.16, tris: [70, 18, 6] },
      ...head.map((p) => ({ ...p, tris: [380, 80, 22] as [number, number, number] })), hair, shades, mou, front, lapels, collar, bow, scarf, rose,
    ],
    decals: [
      ...eyeless(facePaint(false)),
      far({ on: 'jacket', view: 'front', slot: SLOT.fixed, c: W, rough: 0.6, lift: 0.0085, tris: [0, 1, 2, 0, 2, 3], pts: [[0.107, 1.215], [0.15, 1.22], [0.145, 1.25], [0.112, 1.255]] }, 2),
      ...[1.33, 1.25, 1.17].map((y): Decal => ({ on: 'front', view: 'front', slot: SLOT.fixed, c: INK, rough: 0.3, lift: 0.0062, pts: [[-0.005, y], [0, y - 0.005], [0.005, y], [0, y + 0.005]] })),
      { on: 'jacket', view: 'front', slot: SLOT.fixed, c: SATIN, rough: 0.2, lift: 0.0062, pts: [[-0.01, 1.0], [0, 0.99], [0.01, 1.0], [0, 1.01]] },
      // Shirt cuffs.
      ...[1, -1].map((s): Decal => ({ on: 'arm', arm: true, view: 'ring', y0: s * 0.536, y1: s * 0.558, seg: [8, 5], slot: SLOT.fixed, c: W, lift: 0.006, rough: 0.7 })),
    ],
  };
}

/** Street tough: white sleeveless banyan, dhoti tied to below the knee, red gamchha on the shoulder, thick turned-up moustache, bare strong arms. */
function vest(): Body {
  const sh: [number, number] = [0.198, 1.356];
  const TAB = [[0.86, 0.182, 0.126, 0.13], [0.96, 0.178, 0.13, 0.114], [1.07, 0.172, 0.124, 0.108], [1.2, 0.19, 0.136, 0.122], [1.3, 0.192, 0.126, 0.124], [1.38, 0.15, 0.09, 0.106], [1.43, 0.088, 0.066, 0.08], [1.48, 0.062, 0.056, 0.067]].map((r) => [...r, -0.006]);
  const bare = upper(sh, TAB, false, 0, 0.08, 0.066, 0.062, 1.45);
  const arm = onArm(sh, ((g) => (x: number, y: number, z: number) => Math.max(g(x, y, z), y))(armShape(1.24, true)));
  const LEG = [[0.33, 0.083, 0.098, 0.1, 0.002], [0.45, 0.086, 0.106, 0.104, 0.006], [0.65, 0.09, 0.11, 0.112, 0.002], [0.82, 0.092, 0.118, 0.124, -0.002]];
  const HIPS = [[0.76, 0.19, 0.126, 0.138], [0.86, 0.19, 0.126, 0.14], [0.96, 0.182, 0.13, 0.12]];
  const legs = trousers(HIPS, LEG, 0, 0.35);
  const dhoti: Sdf = (x, y, z) => {
    const a = Math.atan2(x, z), low = ramp(y, 0.9, 0.5);
    const d = legs(x, y, z) + low * (0.005 * Math.sin(a * 13 + y * 14) + 0.003 * Math.sin(Math.abs(x) * 120 + y * 30));
    // The cloth rolled over itself at the waist.
    return join(d, Math.max(Math.abs(loft(x, y, z, HIPS, 2.3) - 0.004) - 0.013, Math.abs(y - 0.925 + 0.004 * Math.sin(a * 12)) - 0.02), 0.01);
  };
  // The pleats bunched in front, hanging to a maroon border.
  const pleats: Sdf = (x, y, z) => {
    const w = lerp(0.045, 0.085, ramp(y, 0.9, 0.45)), front = legs(0.09, y, 0) < 9 ? lerp(0.128, 0.142, ramp(y, 0.9, 0.5)) : 0;
    return Math.max(Math.abs(z - front - 0.006 - 0.009 * Math.sin(x * 170)) - 0.011, Math.abs(x) - w, 0.4 + 0.02 * Math.sin(x * 40) - y, y - 0.915);
  };
  const banyan: Sdf = (x0, y, z) => {
    const x = Math.abs(x0), d = Math.max(bare(x, y, z) - 0.0095, 0.915 - y) + 0.0018 * ramp(y, 1.15, 0.95) * Math.sin(y * 75 + x * 40);
    // Deep scooped neck, wide armholes: only straps are left over the shoulders.
    const neck = (Math.hypot(x / 0.078, (y - 1.45) / (z > -0.01 ? 0.2 : 0.12)) - 1) * 0.075;
    const hole = (Math.hypot((x - 0.232) / 0.105, (y - 1.33) / 0.15) - 1) * 0.1;
    return Math.max(d, -neck, -hole, x - 0.2);
  };
  // Gamchha: over the left shoulder, long in front and behind.
  const gamcha: Sdf = (x, y, z) => {
    const sheet = bare(x, y, z) - 0.022 + 0.004 * Math.sin(x * 160);
    const over = Math.max(Math.abs(x - 0.118) - 0.056, y - 1.46, (z > 0 ? 0.92 : 1.0) - y);
    return -join(-sheet, -over, 0.012);
  };
  const band: Piece = {
    name: 'band', part: PART.band, thin: true, slot: SLOT.fixed, rough: 0.8, rig: 'head', h: 0.005, tris: [84, 28, 10], lo: [-0.15, 1.5, -0.16], hi: [0.13, 1.72, 0.13], shade: () => [0.8, 0.07, 0.11],
    f: (() => {
      const hd = shortHair(headShape({ fem: false, ears: false })), base = headShape({ fem: false, ears: false });
      return (x: number, y: number, z: number) => {
        const lap = Math.max(Math.min(hd(x, y, z), base(x, y, z)) - 0.0075, Math.abs(y - 1.668 - z * 0.12) - 0.0155);
        return Math.min(lap, rod(x, y, z, [-0.1, 1.655, -0.05], [-0.122, 1.545, -0.085], 0.012, 0.016));
      };
    })(),
  };
  const mou: Piece = {
    name: 'moustache', thin: true, slot: SLOT.hair, rough: 0.6, rig: 'head', h: 0.003, tris: [64, 22, 8], lo: [-0.085, 1.53, 0.03], hi: [0.085, 1.62, 0.13],
    f: (x0, y, z) => {
      const x = Math.abs(x0);
      let d = rod(x, y, z, [0.003, 1.567, 0.1], [0.032, 1.557, 0.086], 0.0098, 0.0085);
      d = join(d, rod(x, y, z, [0.032, 1.557, 0.086], [0.057, 1.568, 0.068], 0.0085, 0.0055), 0.004);
      return join(d, rod(x, y, z, [0.057, 1.568, 0.068], [0.064, 1.592, 0.062], 0.0055, 0.003), 0.004);
    },
  };
  const head = headPieces(false, 'short').map((p): Piece => (p.name === 'head'
    ? { ...p, tris: [380, 80, 22], shade: (x, y, z) => { const c = skinShade(x, y, z), k = 1 - 0.3 * ramp(y, 1.572, 1.55) * ramp(y, 1.49, 1.51) * ramp(z, -0.01, 0.03); return [c[0] * k, c[1] * k * 1.01, c[2] * k * 1.03]; } }
    : { ...p, tris: [150, 40, 14] }));
  const MAROON: RGB = [0.56, 0.08, 0.12], gold: RGB = [0.86, 0.66, 0.24];
  return {
    name: 'vest', sh, held: [LATHI, KNIFE, KATTA],
    pieces: [
      { name: 'torso', f: (x, y, z) => join(Math.max(bare(x, y, z), 0.9 - y), arm(x, y, z), 0.02), lo: [-0.8, 0.88, -0.17], hi: [0.8, 1.48, 0.17], h: 0.0058, slot: SLOT.skin, rough: 0.5, rig: 'body', tris: [440, 100, 26] },
      { name: 'banyan', f: banyan, lo: [-0.23, 0.89, -0.17], hi: [0.23, 1.48, 0.17], h: 0.0062, slot: SLOT.top, rough: 0.85, rig: 'body', tris: [230, 72, 26] },
      { name: 'dhoti', f: dhoti, lo: [-0.22, 0.32, -0.18], hi: [0.22, 0.97, 0.17], h: 0.0072, slot: SLOT.bottom, rough: 0.88, rig: 'body', tris: [300, 80, 26] },
      { name: 'pleats', f: pleats, thin: true, lo: [-0.11, 0.36, 0.08], hi: [0.11, 0.94, 0.18], h: 0.0066, slot: SLOT.bottom, rough: 0.88, rig: 'skirt', tris: [90, 20, 0], shade: (_x, y) => (y < 0.435 ? MAROON : [0.93, 0.92, 0.88]) },
      { name: 'gamcha', f: gamcha, thin: true, lo: [0.03, 0.88, -0.2], hi: [0.21, 1.49, 0.2], h: 0.0064, slot: SLOT.accent, rough: 0.85, rig: 'body', tris: [130, 36, 14] },
      { ...shins, tris: [30, 8, 5], f: (x, y, z) => Math.max(join(rod(x, y, z, [AX, 0.44, 0], [AX, 0.13, -0.012], 0.055, 0.037), ball(x, y, z, [AX, 0.32, -0.022], [0.052, 0.09, 0.05]), 0.03), 0.1 - y, y - 0.48) },
      { ...foot, tris: [64, 18, 7] }, { ...chappal, tris: [54, 12, 5] },
      ...head, mou, band,
    ],
    decals: [
      ...facePaint(false),
      // Checks on the gamchha, a taveez on a black thread, a steel kada.
      ...[0.95, 1.0, 1.1, 1.2].map((y) => far({ on: 'gamcha', view: 'front', slot: SLOT.fixed, c: [0.93, 0.88, 0.8], rough: 0.85, lift: 0.0055, tris: strip(3), pts: [0.068, 0.1, 0.134, 0.168].flatMap((x) => [[x, y], [x, y + 0.022]] as [number, number][]) }, 2)),
      ...[1, -1].map((s): Decal => ({ on: 'torso', view: 'front', slot: SLOT.fixed, c: [0.05, 0.05, 0.05], lift: 0.003, tris: strip(3), pts: ([[1.4, 0.058], [1.35, 0.04], [1.29, 0.02], [1.255, 0.002]] as const).flatMap(([y, x]) => [[s * x - 0.003, y], [s * x + 0.003, y]] as [number, number][]) })),
      { on: 'torso', view: 'front', slot: SLOT.fixed, c: gold, rough: 0.3, lift: 0.006, pts: [[-0.012, 1.262], [0.012, 1.262], [0.012, 1.235], [-0.012, 1.235]] },
      { on: 'torso', arm: true, view: 'ring', y0: -0.522, y1: -0.536, seg: [8, 0], slot: SLOT.fixed, c: [0.85, 0.86, 0.88], lift: 0.005, rough: 0.25 },
    ],
  };
}

const none: Sdf = () => 1;
const inHand = (name: keyof typeof PART, slot: number, rough: number, boxes: [V3, V3][], tris: [number, number, number], shade: Piece['shade']): Piece =>
  ({ name, part: PART[name], thin: true, slot, rough, rig: 'hand', h: 0, tris, boxes, lo: [-0.1, -1, -0.1], hi: [0.1, -0.5, 0.2], f: none, shade });
/** With the arm held out, −y points at the target and +z is up. The pistol takes the accent tint (steel, or the boss's gold). */
const PISTOL = inHand('pistol', SLOT.accent, 0.25, [[[-0.004, -0.715, 0.062], [0.017, 0.118, 0.021]], [[-0.004, -0.632, 0.01], [0.015, 0.025, 0.055]], [[-0.004, -0.685, 0.03], [0.006, 0.028, 0.012]]], [36, 24, 0], (_x, _y, z) => (z < 0.045 ? [0.55, 0.52, 0.5] : [1, 1, 1]));
const KATTA = inHand('katta', SLOT.fixed, 0.45, [[[-0.004, -0.77, 0.055], [0.016, 0.135, 0.016]], [[-0.004, -0.665, 0.052], [0.024, 0.045, 0.025]], [[-0.004, -0.622, 0.0], [0.017, 0.027, 0.06]]], [36, 24, 0], (_x, y, z) => (z < 0.026 ? [0.45, 0.26, 0.13] : y < -0.72 ? [0.4, 0.41, 0.43] : [0.24, 0.25, 0.27]));
/** A butcher's chopper: broad enough to be seen from across the road. */
const KNIFE = inHand('knife', SLOT.fixed, 0.22, [[[-0.004, -0.632, 0.014], [0.012, 0.055, 0.016]], [[-0.004, -0.807, 0.03], [0.003, 0.118, 0.034]]], [24, 24, 0], (_x, y) => (y > -0.688 ? [0.24, 0.15, 0.09] : [0.9, 0.92, 0.94]));
/** Brass-shod bamboo, 1.7 m, along y from the grip (pointed by People.aim()). */
const LATHI: Piece = {
  name: 'lathi', part: PART.lathi, thin: true, slot: SLOT.fixed, rough: 0.55, rig: 'pole', h: 0, tris: [80, 80, 20], f: none, lo: [-0.1, -0.5, -0.1], hi: [0.1, 1.3, 0.1],
  rings: [[-0.47, 0.022], [1.1, 0.024], [1.105, 0.029], [1.22, 0.029]],
  shade: (_x, y) => (y > 1.102 ? [0.8, 0.62, 0.28] : [0.74, 0.55, 0.3]),
};

/** Things people hold in the right hand, in the lowered arm's frame (see bake-people.ts: these skip the arm raise). */
export const HELD: Piece[] = [
  {
    name: 'stick', part: PART.stick, thin: true, slot: SLOT.fixed, rough: 0.6, rig: 'hand', h: 0.004, tris: [26, 14, 8], lo: [-0.05, -1.45, -0.45], hi: [0.05, -0.5, 0.12], shade: () => [0.42, 0.26, 0.15],
    // Slants back in the forearm's frame: held in front with the arm bent, it stands upright.
    f: (x, y, z) => Math.min(rod(x, y, z, [0, -0.585, 0.014], [0, -1.27, -0.4], 0.0115, 0.0095), rod(x, y, z, [0, -0.585, 0.014], [0, -0.555, 0.045], 0.0125)),
  },
  { name: 'phone', part: PART.phone, thin: true, slot: SLOT.fixed, rough: 0.25, rig: 'hand', h: 0.003, tris: [12, 12, 0], boxes: [[[-0.004, -0.655, 0.03], [0.035, 0.07, 0.0055]]], lo: [-0.06, -0.76, 0.0], hi: [0.06, -0.55, 0.07], shade: () => [0.1, 0.105, 0.12], f: (x, y, z) => block(x, y, z, [-0.004, -0.655, 0.03], [0.035, 0.07, 0.0055], 0.003) },
];

/** The head is drawn a little above where it sits: lowers it, with everything on it. */
const DROP = 0.018;
const seat = (b: Body): Body => ({
  ...b,
  pieces: b.pieces.map((p) => (p.rig !== 'head' ? p : { ...p, lo: [p.lo[0], p.lo[1] - DROP, p.lo[2]], hi: [p.hi[0], p.hi[1] - DROP, p.hi[2]], f: (x, y, z) => p.f(x, y + DROP, z), shade: p.shade && ((x, y, z) => p.shade!(x, y + DROP, z)) })),
  decals: b.decals.map((d) => (d.on !== 'head' || d.view === 'ring' ? d : { ...d, pts: d.pts.map(([x, y]) => [x, y - DROP] as [number, number]) })),
});

export const BODIES: (() => Body)[] = [() => man(false), kurta, salwar, saree, () => man(true), suit, vest].map((f) => () => seat(f()));
